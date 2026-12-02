// 🎱 فحص البنجو على الخادم بحسابات الاختبار (is_test_account) — لا يمسّ لاعباً حقيقيّاً، ويمسح أثره كلّه.
// docker compose exec -T backend npx tsx src/scripts/e2e-bingo.ts
import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { connectDB } from '../config/db.js';
import {
  ensureBingoTables, startBingoTicker, createGame, hostAction, join, claim, meState, liveState, hostState, pickOffer,
  savePrize, redeemVoucher, findVoucher, BingoError,
} from '../services/bingo.service.js';
import { LINES } from '../services/bingo-rules.js';

const db: any = await connectDB();
const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
let pass = 0, fail = 0;
const ok = (c: any, m: string) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function throws(fn: () => Promise<any>, code: string, m: string) {
  try { await fn(); ok(false, m + ' (لم يُرفض)'); } catch (e: any) { ok(e instanceof BingoError && (!code || e.code === code), `${m} — ${e.message}`); }
}

await ensureBingoTables(db);
startBingoTicker();
const testers = rows(await db.execute(sql`SELECT id, name, phone FROM players WHERE is_test_account = true AND deleted_at IS NULL ORDER BY id LIMIT 3`));
if (testers.length < 3) { console.error(`يلزم ٣ حسابات اختبار (is_test_account) — وُجد ${testers.length}. أوقفت الفحص.`); process.exit(2); }
const [A, B, C] = testers.map(t => ({ playerId: t.id, name: t.name, phone: t.phone }));
console.log('حسابات الاختبار:', testers.map(t => `${t.id}`).join('، '));

let gameId = 0, prizeId = 0;
const extraGames: number[] = [];
// لعبة صغيرة: A و B يكملان العمود B ويضغطان بفارق ٣٠٠ مللي ث، ثمّ يحسم الليدر بالطريقة المطلوبة
async function tieRound(mode: 'shared' | 'draw' | null) {
  const g = await createGame({ title: 'فحص — ضغطات متقاربة', isTest: true,
    settings: { claimWindowSec: 5, revealDelayMs: 500, countdownSec: 0, tieMs: 1000, cardChoices: 1 }, stages: [{ pattern: 'line', prizeText: 'فحص — قسمة', newCard: true }] }, null);
  extraGames.push(g.id);
  const code = (await hostAction(g.id, 'open')).state.host.hallCode;
  await join(g.id, A, { deviceId: `e2e-tA-${g.id}-00000`, code });
  await join(g.id, B, { deviceId: `e2e-tB-${g.id}-00000`, code });
  await hostAction(g.id, 'deal'); await hostAction(g.id, 'start');
  const a = (await meState(g.id, A.playerId)).cards[0], b = (await meState(g.id, B.playerId)).cards[0];
  const colA = LINES[0].map(i => a.grid[i]), colB = LINES[0].map(i => b.grid[i]);
  const order = Array.from(new Set([...colA, ...colB]));
  await db.execute(sql`DELETE FROM bingo_draws WHERE game_id = ${g.id}`);
  const t0 = Date.now() - 20_000;
  for (let i = 0; i < order.length; i++) await db.execute(sql`INSERT INTO bingo_draws (game_id, deal_no, seq, number, reveal_at) VALUES (${g.id}, 1, ${i + 1}, ${order[i]}, ${new Date(t0 + i * 1000).toISOString()}::timestamptz)`);
  const now = Date.now();
  const ra: any = await claim(g.id, A.playerId, { cardId: a.id, marks: colA, pressAt: now - 1200, rtt: 80 });
  const rb: any = await claim(g.id, B.playerId, { cardId: b.id, marks: colB, pressAt: now - 900, rtt: 80 });
  await wait(6200);
  const st = await hostState(g.id);
  if (st.game!.phase !== 'tie') throw new Error(`المتوقّع انتظار القرار، والحالة ${st.game!.phase}`);
  if (mode) await hostAction(g.id, 'decide', { mode, claimIds: [ra.claimId, rb.claimId] });
  return { ...(await hostState(g.id)), claimIds: [ra.claimId, rb.claimId], gid: g.id };
}
async function tieDecideOne() {
  const r = await tieRound(null);
  await hostAction(r.gid, 'decide', { mode: 'shared', claimIds: [r.claimIds[0]] });
}
try {
  prizeId = (await savePrize({ kind: 'drink', title: 'فحص — مشروب', validDays: 3, active: false })).id;
  const g = await createGame({
    title: 'فحص البنجو الآليّ', isTest: true,
    settings: { claimWindowSec: 5, revealDelayMs: 500, countdownSec: 0, joinUntilDraw: 3, maxStrikes: 2, lockSec: 5, autoSeconds: 4 },
    stages: [{ pattern: 'line', prizeId }, { pattern: 'two_lines', newCard: false, prizeText: 'فحص — هديّة' }, { pattern: 'full', newCard: true }],
  }, null);
  gameId = g.id;
  ok(g.status === 'setup' && g.stages.length === 3 && g.stages[1].newCard === false && g.stages[2].newCard === true, 'لعبة بثلاث مراحل: نفس الورقة ثمّ ورقة جديدة');

  // ── الأبواب والدخول
  await throws(() => join(gameId, A, { deviceId: 'e2e-dev-A-000000' }), 'CLOSED', 'لا دخول قبل فتح الأبواب');
  const opened = await hostAction(gameId, 'open');
  const code = opened.state.host.hallCode;
  ok(/^\d{4}$/.test(code), `رمز القاعة ${code}`);
  // 🎟️ 2026-12-02: لا رمز قاعة بعد اليوم — لعبة الاختبار لحسابات الاختبار وحدها (بلا رمز)، واللاعب العادي ما بيدخلها حتّى برمزها.
  //    (الدخول بالحجز للعبة الحقيقيّة مفحوص بـ test-entry-gate-socket.ts وبفحص البيانات الحقيقيّة.)
  ok(!(await liveState(gameId) as any).game?.hallCode, 'رمز القاعة مش منشور بالحالة العامّة');
  const outsider = rows(await db.execute(sql`SELECT id FROM players WHERE NOT is_test_account AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`))[0];
  if (outsider) {
    try { await join(gameId, { playerId: outsider.id }, { deviceId: 'e2e-dev-X-000000', code } as any); ok(false, 'لاعب عادي ما بيدخل لعبة الاختبار (لم يُرفض)'); }
    catch (e: any) { ok(e instanceof BingoError && e.status === 404, `لاعب عادي ما بيدخل لعبة الاختبار حتّى برمزها — ${e.message}`); }
  }
  await join(gameId, A, { deviceId: 'e2e-dev-A-000000' });
  await join(gameId, B, { deviceId: 'e2e-dev-B-000000' });
  // حسابات الاختبار بتتشارك جوّال واحد بالتجربة (المالك بيجرّب بأكثر من حساب) — القاعدة «جوّال لكلّ حساب» للعبة الحقيقيّة
  await join(gameId, C, { deviceId: 'e2e-dev-A-000000' });
  ok(true, 'حسابات الاختبار بتتشارك جوّال واحد بلعبة الاختبار');
  let live = await liveState(gameId);
  ok(live.joined === 3 && live.names.length === 3, 'ثلاثة دخلوا، والشاشة ترى أسماءهم الأولى');
  ok(!JSON.stringify(live).includes(String(A.phone)), 'لا أرقام هواتف في الحالة العامّة');

  // ── اختيار الورقة من أربع (قرار المالك 2026-11-30)
  const oA = (await meState(gameId, A.playerId)).offers!, oB = (await meState(gameId, B.playerId)).offers!, oC = (await meState(gameId, C.playerId)).offers!;
  ok(oA?.grids.length === 4 && oA.deal === 1 && !oA.picked, 'أربع أوراق مقترحة لكلّ داخل قبل التوزيع');
  ok(JSON.stringify((await meState(gameId, A.playerId)).offers!.grids) === JSON.stringify(oA.grids), 'الأوراق المقترحة ثابتة بين القراءات');
  await pickOffer(gameId, A.playerId, 2, true);            // A اعتمد الثالثة
  await pickOffer(gameId, A.playerId, 0, false);           // ثمّ تصفّح الأولى بلا اعتماد: يبقى اعتماده
  await pickOffer(gameId, B.playerId, 3, false);           // B يتصفّح الرابعة ولم يعتمد: تُعتمد الظاهرة
  await throws(() => pickOffer(gameId, C.playerId, 7, true), '', 'ورقة خارج الأربع مرفوضة');
  const hs0 = await hostState(gameId);
  ok(hs0.host.choosing && hs0.host.players.find((p: any) => p.playerId === A.playerId)?.picked === true
    && hs0.host.players.find((p: any) => p.playerId === B.playerId)?.picked === false, 'الليدر يرى من اعتمد ومن يتصفّح');

  // ── التوليد والسحب
  await throws(() => hostAction(gameId, 'start'), '', 'لا سحب قبل توليد الأوراق');
  await hostAction(gameId, 'deal');
  const meA = await meState(gameId, A.playerId), meB = await meState(gameId, B.playerId), meC = await meState(gameId, C.playerId);
  ok(meA.cards.length === 1 && meB.cards.length === 1 && meC.cards.length === 1, 'ورقة لكلّ داخل');
  ok(JSON.stringify(meA.cards[0].grid) === JSON.stringify(oA.grids[2]), 'ورقة A هي التي اعتمدها');
  ok(JSON.stringify(meB.cards[0].grid) === JSON.stringify(oB.grids[3]), 'ورقة B هي الظاهرة أمامه حين وُزّعت');
  ok(JSON.stringify(meC.cards[0].grid) === JSON.stringify(oC.grids[0]), 'C لم يتصفّح: الأولى');
  ok(meA.offers === null, 'لا أوراق مقترحة بعد التوزيع');
  await throws(() => pickOffer(gameId, A.playerId, 1, true), 'DEALT', 'لا تغيير بعد التوزيع');
  ok(JSON.stringify(meA.cards[0].grid) !== JSON.stringify(meB.cards[0].grid), 'ورقتان مختلفتان');
  await hostAction(gameId, 'start');
  live = await liveState(gameId);
  ok(live.game!.phase === 'drawing' && live.draws.length === 1, 'بدأ السحب برقم أوّل');

  // نرتّب الأرقام بأنفسنا: صفّ A الأوّل وصفّ B الأوّل ظهرا قبل ثوانٍ (لنتحكّم بمن اكتمل ومتى)
  const gA: number[] = meA.cards[0].grid, gB: number[] = meB.cards[0].grid;
  const rowA = LINES[0].map(i => gA[i]).filter(Boolean), rowB = LINES[0].map(i => gB[i]).filter(Boolean);
  const order = Array.from(new Set([...rowA, ...rowB]));
  await db.execute(sql`DELETE FROM bingo_draws WHERE game_id = ${gameId}`);
  const t0 = Date.now() - 20_000;
  for (let i = 0; i < order.length; i++) {
    await db.execute(sql`INSERT INTO bingo_draws (game_id, deal_no, seq, number, reveal_at) VALUES (${gameId}, 1, ${i + 1}, ${order[i]}, ${new Date(t0 + i * 1000).toISOString()}::timestamptz)`);
  }
  const completeA = t0 + (order.indexOf(rowA[rowA.length - 1]) >= 0 ? Math.max(...rowA.map(n => order.indexOf(n))) * 1000 : 0);
  const completeB = t0 + Math.max(...rowB.map(n => order.indexOf(n))) * 1000;

  // ── ضغطة خاطئة: نمط غير مكتمل
  const bad: any = await claim(gameId, C.playerId, { cardId: meC.cards[0].id, marks: [], pressAt: Date.now(), rtt: 80 });
  ok(bad.outcome === 'invalid' && bad.strikes === 1, 'ضغطة بلا نمط مكتمل: خاطئة، والإنذار ١');
  const bad2: any = await claim(gameId, C.playerId, { cardId: meC.cards[0].id, marks: [], pressAt: Date.now(), rtt: 80 });
  ok(bad2.outcome === 'invalid' && bad2.lockedUntil, 'الخاطئة الثانية تقفل الزرّ');
  await throws(() => claim(gameId, C.playerId, { cardId: meC.cards[0].id, marks: [], pressAt: Date.now(), rtt: 80 }), 'LOCKED', 'الزرّ مقفل');
  ok((await liveState(gameId)).game!.phase === 'drawing', 'الخاطئة لا تفتح نافذة المقارنة');

  // ── الفوز بلحظة الضغط: B يصل أوّلاً، و A ضغط قبله ووصل بعده
  const now = Date.now();
  const pressB = Math.max(completeB + 2000, now - 900), pressA = Math.max(completeA + 1500, now - 1600);
  const rB: any = await claim(gameId, B.playerId, { cardId: meB.cards[0].id, marks: rowB, pressAt: pressB, rtt: 90 });
  ok(rB.outcome === 'pending' && rB.closesAt > Date.now(), 'أوّل ضغطة صحيحة تفتح نافذة المقارنة');
  ok((await liveState(gameId)).game!.phase === 'checking', 'السحب متوقّف أثناء المقارنة');
  await throws(() => hostAction(gameId, 'draw'), '', 'الليدر لا يسحب أثناء المقارنة');
  await wait(400);
  const rA: any = await claim(gameId, A.playerId, { cardId: meA.cards[0].id, marks: rowA, pressAt: pressA, rtt: 120 });
  ok(rA.outcome === 'pending', 'الضغطة الثانية تُجمع في النافذة نفسها');
  const dup: any = await claim(gameId, A.playerId, { cardId: meA.cards[0].id, marks: rowA, pressAt: pressA, rtt: 120 });
  ok(dup.dup === true, 'إعادة الإرسال لا تكرّر الضغطة');
  await wait(6500);
  // الضغطتان بينهما أقلّ من ثانية: لا حسم آليّ — الليدر يقرّر (قرار المالك 2026-11-30)
  ok((await liveState(gameId)).game!.phase === 'tie', 'ضغطتان متقاربتان: اللعبة تنتظر قرار الليدر');
  const hsT = await hostState(gameId);
  const nA = hsT.host.near.find((x: any) => x.playerId === A.playerId), nB = hsT.host.near.find((x: any) => x.playerId === B.playerId);
  ok(nA?.left === 0 && nA.pressed && nB?.left === 0 && nB.pressed, 'الليدر يرى من اكتملت ورقته وضغط');
  const lateT: any = await claim(gameId, C.playerId, { cardId: meC.cards[0].id, marks: [], pressAt: Date.now(), rtt: 80 }).catch(e => ({ outcome: e.code }));
  ok(['late', 'LOCKED'].includes(lateT.outcome), 'لا ضغطات جديدة أثناء انتظار القرار');
  await hostAction(gameId, 'decide', { mode: 'first' });
  live = await liveState(gameId);
  const hs = await hostState(gameId);
  const w = hs.host.winners[0];
  ok(live.game!.phase === 'won' && hs.host.winners.filter((x: any) => x.kind === 'win').length === 1, 'الليدر اعتمد الأوّل وحده');
  ok(w?.playerId === A.playerId, `الفائز من ضغط أوّلاً لا من وصل أوّلاً (فاز ${w?.playerId}، والمتوقّع ${A.playerId})`);
  ok(!!w?.code, `قسيمة صدرت للفائز: ${w?.code}`);
  const late: any = await claim(gameId, C.playerId, { cardId: meC.cards[0].id, marks: [], pressAt: Date.now(), rtt: 80 }).catch(e => ({ outcome: e.code }));
  ok(['late', 'LOCKED'].includes(late.outcome), 'ضغطة بعد الحسم لا تُقبل');
  const meA2 = await meState(gameId, A.playerId);
  ok(meA2.vouchers.length === 1 && meA2.vouchers[0].title === 'فحص — مشروب', 'القسيمة في حساب الفائز');

  // ── جائزة ترضية من الليدر
  await throws(() => hostAction(gameId, 'console', { playerId: C.playerId }), '', 'الترضية تحتاج جائزة');
  await hostAction(gameId, 'console', { playerId: C.playerId, prizeText: 'فحص — ترضية' });
  const meC2 = await meState(gameId, C.playerId);
  ok(meC2.vouchers.some((v: any) => v.title === 'فحص — ترضية') && meC2.awards.some((a: any) => a.kind === 'consolation'), 'جائزة الترضية في حساب اللاعب');
  await throws(() => hostAction(gameId, 'console', { playerId: C.playerId, prizeText: 'فحص — ترضية' }), '', 'لا ترضيتان للاعب في المرحلة نفسها');
  ok((await liveState(gameId)).winners.filter((x: any) => x.stage === 0 && x.kind === 'win').length === 1, 'الترضية لا تُحسب فائزاً');

  // ── المرحلة الثانية بالورقة نفسها، والسحب التلقائيّ
  await hostAction(gameId, 'next');
  live = await liveState(gameId);
  ok(live.game!.stageIdx === 1 && live.game!.phase === 'drawing' && live.game!.dealNo === 1, 'المرحلة الثانية تكمل بالأوراق والأرقام نفسها');
  const before = live.draws.length;
  await hostAction(gameId, 'auto', { on: true });
  await wait(5600);
  ok((await liveState(gameId)).draws.length > before, 'السحب التلقائيّ يسحب وحده');
  await hostAction(gameId, 'auto', { on: false });

  // ── الصرف مرّة واحدة
  const v = await redeemVoucher(w.code, { id: 0, name: 'فحص آليّ' });
  ok(!!v.redeemedAt, 'صُرفت القسيمة');
  await throws(() => redeemVoucher(w.code, { id: 0, name: 'فحص آليّ' }), '', 'لا تُصرف مرّتين');
  ok(!!(await findVoucher(w.code)).redeemedAt, 'الصرف محفوظ');

  // ── أكثر من فائز: تقاسم الجائزة، ثمّ قرعة بين المتقاربين
  const shared = await tieRound('shared');
  const sw = shared.host.winners.filter((x: any) => x.kind === 'win');
  ok(sw.length === 2 && sw.every((x: any) => x.how === 'shared' && x.shareOf === 2 && x.code), 'التقاسم: قسيمة لكلّ فائز');
  ok(sw.every((x: any) => String(x.prize?.title || '').includes('مقسومة على 2')), 'القسيمة تقول إنّها مقسومة');
  const drawn = await tieRound('draw');
  const dw = drawn.host.winners.filter((x: any) => x.kind === 'win');
  ok(dw.length === 1 && dw[0].how === 'draw' && dw[0].pool?.length === 2 && dw[0].code, 'القرعة: فائز واحد من اثنين، والجائزة كاملة');
  await throws(() => tieDecideOne(), '', 'التقاسم يحتاج فائزَين على الأقلّ');

  // ── الإنهاء ثمّ الإعادة من الصفر (للتجارب)
  await hostAction(gameId, 'end');
  ok((await liveState(gameId)).game!.status === 'ended', 'انتهت اللعبة');
  await hostAction(gameId, 'reset');
  live = await liveState(gameId);
  ok(live.game!.status === 'setup' && live.joined === 0 && live.draws.length === 0, 'الإعادة من الصفر تمسح الداخلين والأرقام');
} catch (e: any) {
  fail++; console.error('✗ توقّف الفحص:', e?.message, e?.stack?.split('\n').slice(0, 3).join(' | '));
} finally {
  if (gameId) {
    await db.execute(sql`DELETE FROM club_vouchers WHERE source = 'bingo' AND source_ref = ${gameId} AND is_test = true`);
    await db.execute(sql`DELETE FROM bingo_games WHERE id = ${gameId}`);
  }
  for (const id of extraGames) {
    await db.execute(sql`DELETE FROM club_vouchers WHERE source = 'bingo' AND source_ref = ${id} AND is_test = true`);
    await db.execute(sql`DELETE FROM bingo_games WHERE id = ${id}`);
  }
  if (prizeId) await db.execute(sql`DELETE FROM bingo_prizes WHERE id = ${prizeId}`);
  console.log(`\n🎱 e2e-bingo: ${pass} ✓ ${fail ? fail + ' ✗' : ''} — مُسح أثر الفحص`);
  process.exit(fail ? 1 : 0);
}
