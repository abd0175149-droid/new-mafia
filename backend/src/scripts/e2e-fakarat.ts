// 🎤 فحص الفقرات على الخادم بحسابات الاختبار — لعبة بنجو تجريبيّة، وبنود بنك مؤقّتة تنمسح بالآخر.
// docker compose exec -T backend npx tsx src/scripts/e2e-fakarat.ts
import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { connectDB } from '../config/db.js';
import { ensureBingoTables, startBingoTicker, createGame, hostAction, join, liveState, BingoError } from '../services/bingo.service.js';
import {
  ensureFakaratTables, addCategory, addQuestion, addEmoji, deleteCategory, deleteQuestion, deleteEmoji, saveGameConfig,
  hostView, hostAct, answer, rate, me, FqError, publicInterlude,
} from '../services/fakarat.service.js';

const db: any = await connectDB();
const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
let pass = 0, fail = 0;
const ok = (c: any, m: string) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function throws(fn: () => Promise<any>, m: string) {
  try { await fn(); ok(false, m + ' (ما انرفض)'); } catch (e: any) { ok(e instanceof FqError || e instanceof BingoError, `${m} — ${e.message}`); }
}

await ensureBingoTables(db); await ensureFakaratTables(db); startBingoTicker();
const testers = rows(await db.execute(sql`SELECT id, name, phone FROM players WHERE is_test_account = true AND deleted_at IS NULL ORDER BY id LIMIT 3`));
if (testers.length < 3) { console.error('يلزم ٣ حسابات اختبار'); process.exit(2); }
const [A, B, C] = testers.map(t => ({ playerId: t.id, name: t.name, phone: t.phone }));

const cat = (await addCategory({ name: 'فحص الفقرات — مؤقّت' })).id;
const q1 = (await addQuestion({ categoryId: cat, text: 'فحص: كم ٢+٢؟', answer: '٤', wrong: ['٣', '٥', '٦'], difficulty: 1, reveal: 'سطر الكشف' })).id;
const q2 = (await addQuestion({ categoryId: cat, text: 'فحص: سؤال بدون خيارات', answer: 'جواب', wrong: [], difficulty: 1 })).id;
const e1 = (await addEmoji({ categoryId: cat, clue: '🧪🔬', answer: 'فحص', kind: 'غيره', wrong: ['أ', 'ب', 'ج'] })).id;
await throws(() => addQuestion({ text: 'ناقص', answer: 'x', wrong: ['a', 'b'] }), 'خيارين بس مرفوضة (لازم ٠ أو ٣)');

let gid = 0;
try {
  const g = await createGame({ title: 'فحص — الفقرات', isTest: true, stages: [{ pattern: 'full', newCard: true }], settings: { drawMode: 'press', requireCode: false } }, null);
  gid = g.id;
  await saveGameConfig(gid, { config: { types: ['quiz', 'emoji', 'duel'], categoryIds: [cat] } });
  await throws(() => hostAct(gid, null, { action: 'open', type: 'quiz', itemId: q1 }), 'لا فقرة قبل فتح الأبواب');
  await hostAction(gid, 'open');
  for (const [p, d] of [[A, 'a'], [B, 'b'], [C, 'c']] as const) await join(gid, p as any, { deviceId: `e2e-fq-${d}-${gid}-000000` });
  await hostAction(gid, 'deal'); await hostAction(gid, 'start'); await wait(300);

  let v = await hostView(gid);
  ok(v.items.quiz.some((x: any) => x.id === q1) && v.items.quiz.every((x: any) => [q1, q2].includes(x.id)), 'القائمة حسب تصنيف الليلة');
  ok(v.players.length === 3 && v.players.every((p: any) => p.cards), 'الحضور مع أرقام أوراقهم');

  // ١) سؤال من التطبيق: A صح أبطأ، B صح أسرع، C غلط
  const o = await hostAct(gid, null, { action: 'open', type: 'quiz', itemId: q1, mode: 'app' });
  const runId = o.result.runId;
  await throws(() => hostAction(gid, 'draw'), 'لا سحب وقت الفقرة');
  let pub: any = await publicInterlude(gid);
  ok(pub && pub.stage === 'title' && !pub.item.answer && pub.item.options?.length === 4, 'الشاشة: الخيارات بلا الجواب قبل الكشف');
  const live = (await liveState(gid)) as any; ok(live.interlude?.id === runId, 'الفقرة تطلع مع حالة البنجو الحيّة');
  await throws(() => answer(A.playerId, { runId, choice: 0 }), 'لا جواب قبل البداية');
  await hostAct(gid, null, { action: 'live' }); await wait(4500); // لحظات الضغط بالماضي (الخادم يقصّ أي لحظة بعد الوصول)
  const run = rows(await db.execute(sql`SELECT item, t0 FROM fq_runs WHERE id = ${runId}`))[0];
  const right = run.item.answerIdx, wrong = (right + 1) % 4, t0 = new Date(run.t0).getTime();
  await answer(A.playerId, { runId, choice: right, pressAt: t0 + 3000 });
  await answer(B.playerId, { runId, choice: right, pressAt: t0 + 1200 });
  await answer(C.playerId, { runId, choice: wrong, pressAt: t0 + 900 });
  await throws(() => answer(A.playerId, { runId, choice: wrong }), 'جواب ثاني مرفوض');
  pub = await publicInterlude(gid); ok(pub.answers === 3 && !pub.item.answer, 'عدد الأجوبة بدون كشف');
  await hostAct(gid, null, { action: 'reveal' });
  v = await hostView(gid); ok(v.run.suggestion?.playerId === B.playerId, 'الاقتراح: أسرع جواب صح (B)');
  const mB = await me(B.playerId, gid), mC = await me(C.playerId, gid); ok(mB.correct === true && mC.correct === false, 'كلّ لاعب بيعرف إذا جوابه صح بعد الكشف');
  pub = await publicInterlude(gid); ok(pub.item.answer === '٤' && pub.item.reveal === 'سطر الكشف' && pub.item.answerIdx === right, 'بعد الكشف: الجواب وسطر الكشف');
  await hostAct(gid, null, { action: 'winner', playerId: B.playerId });
  await hostAct(gid, null, { action: 'prize', prizeText: 'قهوة' });
  const mB2 = await me(B.playerId, gid); ok(mB2.won && mB2.voucher?.code, 'القسيمة وصلت للفائز');
  const vc = rows(await db.execute(sql`SELECT source, is_test FROM club_vouchers WHERE code = ${mB2.voucher!.code}`))[0]; ok(vc?.source === 'fakarat' && vc.is_test === true, 'القسيمة من الفقرات ومعلّمة تجربة');
  await hostAct(gid, null, { action: 'close' });
  ok(!(await publicInterlude(gid)), 'بعد السكّر: ما في فقرة');
  await hostAction(gid, 'draw'); ok(true, 'السحب رجع بعد الفقرة');

  // ٢) سؤال بدون خيارات: بصوت عالي غصباً، والفائز بالبحث
  const o2 = await hostAct(gid, null, { action: 'open', type: 'quiz', itemId: q2, mode: 'app', showOpts: true });
  pub = await publicInterlude(gid); ok(pub.mode === 'aloud' && !pub.item.options, 'بدون خيارات ⇒ بصوت عالي');
  await hostAct(gid, null, { action: 'live' }); await throws(() => answer(A.playerId, { runId: o2.result.runId, choice: 0 }), 'لا جواب من التطبيق بالصوت العالي');
  await hostAct(gid, null, { action: 'reveal' }); await hostAct(gid, null, { action: 'winner', playerId: C.playerId }); await hostAct(gid, null, { action: 'close' });

  // ٣) إيموجي بصوت عالي والخيارات مخفيّة/ظاهرة
  await hostAct(gid, null, { action: 'open', type: 'emoji', itemId: e1, mode: 'aloud', showOpts: false });
  pub = await publicInterlude(gid); ok(pub.mode === 'aloud' && !pub.item.options, 'بصوت عالي والخيارات مخفيّة');
  await hostAct(gid, null, { action: 'close' });
  await hostAct(gid, null, { action: 'open', type: 'emoji', itemId: e1, mode: 'aloud', showOpts: true });
  pub = await publicInterlude(gid); ok(pub.item.options?.length === 4, 'بصوت عالي والخيارات ظاهرة');
  await hostAct(gid, null, { action: 'close' });

  // ٤) مبارزة: قرعة اثنين ونقاط لـ٣
  await hostAct(gid, null, { action: 'open', type: 'duel', showOpts: true });
  await throws(() => hostAct(gid, null, { action: 'live' }), 'المبارزة بدها قرعة أول');
  const sp = await hostAct(gid, null, { action: 'spin' }); ok(sp.result.people.length === 2, 'القرعة طلّعت اثنين');
  await hostAct(gid, null, { action: 'live' });
  for (let k = 0; k < 3; k++) await hostAct(gid, null, { action: 'point', i: 0 });
  pub = await publicInterlude(gid); ok(pub.stage === 'winner' && pub.winner === sp.result.people[0].name, 'أول واحد بيوصل ٣ نقاط بيفوز');
  await hostAct(gid, null, { action: 'close' });

  // ٥) التقييم (كاريوكي بدون أغنية جاهزة: نفحص الرفض بس)
  await throws(() => hostAct(gid, null, { action: 'open', type: 'karaoke', itemId: 999999 }), 'كاريوكي لأغنية مش جاهزة مرفوض');
  ok(typeof rate === 'function', 'التقييم موجود');
} finally {
  // تنظيف
  if (gid) {
    await db.execute(sql`UPDATE club_vouchers SET cancelled_at = now() WHERE source = 'fakarat' AND source_ref IN (SELECT id FROM fq_runs WHERE game_id = ${gid}) AND redeemed_at IS NULL`);
    await db.execute(sql`DELETE FROM fq_answers WHERE run_id IN (SELECT id FROM fq_runs WHERE game_id = ${gid})`);
    await db.execute(sql`DELETE FROM fq_runs WHERE game_id = ${gid}`);
    await db.execute(sql`DELETE FROM fq_game_config WHERE game_id = ${gid}`);
    await hostAction(gid, 'end').catch(() => {});
    for (const tb of ['bingo_winners', 'bingo_claims', 'bingo_draws', 'bingo_cards', 'bingo_offers', 'bingo_players']) await db.execute(sql`DELETE FROM ${sql.raw(tb)} WHERE game_id = ${gid}`);
    await db.execute(sql`DELETE FROM bingo_games WHERE id = ${gid}`);
  }
  await deleteQuestion(q1); await deleteQuestion(q2); await deleteEmoji(e1); await deleteCategory(cat);
}
console.log(`\nالنتيجة: ${pass} نجح، ${fail} فشل`);
process.exit(fail ? 1 : 0);
