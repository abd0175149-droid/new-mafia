// 🔊 فحص صوت الفقرات من أوّلها لآخرها: لعبة بنجو تجريبيّة، وكلّ أنواع الفقرات واحدة ورا الثانية،
// والصوت من «شاشة العرض». شاشة حقيقيّة (متصفّح) بتفتح /bingo/tv?game=<id> وبتسجّل كلّ صوت بيطلع منها،
// وهالسكربت بيطبع لحظة كلّ ضغطة (JSON بسطر) لتنقارن بالأصوات.
//   docker compose exec -T backend npx tsx src/scripts/e2e-fakarat-sound.ts
// بيستنّى لحدّ دقيقتين إنّ شاشة تضغط «🔊 الصوت من هاي الشاشة»، وبالآخر بيحذف اللعبة التجريبيّة.
import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { connectDB } from '../config/db.js';
import { ensureBingoTables, startBingoTicker, createGame, hostAction, join, deleteGame } from '../services/bingo.service.js';
import { ensureFakaratTables, saveGameConfig, hostView, hostAct } from '../services/fakarat.service.js';

const db: any = await connectDB();
const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const log = (step: string, extra: any = {}) => console.log(JSON.stringify({ step, at: Date.now(), ...extra }));

await ensureBingoTables(db); await ensureFakaratTables(db); startBingoTicker();
const testers = rows(await db.execute(sql`SELECT id, name, phone FROM players WHERE is_test_account = true AND deleted_at IS NULL ORDER BY id LIMIT 3`));
if (testers.length < 3) { console.error('يلزم ٣ حسابات اختبار'); process.exit(2); }
const [A] = testers.map(t => ({ playerId: t.id, name: t.name, phone: t.phone }));

// العدّادات (used_count) بترجع مثل ما كانت بالآخر — الفحص ما بيغيّر ترتيب البنك
const snap = {
  songs: rows(await db.execute(sql`SELECT id, used_count, last_used_at FROM fq_songs`)),
  qs: rows(await db.execute(sql`SELECT id, used_count, last_used_at FROM fq_questions`)),
  em: rows(await db.execute(sql`SELECT id, used_count, last_used_at FROM fq_emoji`)),
};
let gid = 0;
try {
  const g = await createGame({ title: 'فحص — صوت الفقرات', isTest: true, stages: [{ pattern: 'full', newCard: true }], settings: { drawMode: 'press', requireCode: false } }, null);
  gid = g.id;
  await saveGameConfig(gid, { config: { types: ['quiz', 'emoji', 'rev', 'intro', 'complete', 'karaoke', 'duel'], categoryIds: [], emojiCategoryIds: [], songTags: [] } });
  await hostAction(gid, 'open');
  for (const [i, t] of testers.entries()) await join(gid, { playerId: t.id, name: t.name, phone: t.phone } as any, { deviceId: `e2e-snd-${i}-${gid}-000000` });
  await hostAction(gid, 'deal'); await hostAction(gid, 'start'); await wait(500);
  await hostAction(gid, 'sound', { src: 'tv' });
  log('GAME', { gid });

  // الشاشة بتضغط زرّ الصوت
  let dev: string | null = null;
  for (let i = 0; i < 240 && !dev; i++) { await wait(500); dev = rows(await db.execute(sql`SELECT sound->>'dev' AS d FROM bingo_games WHERE id = ${gid}`))[0]?.d || null; }
  if (!dev) { log('NO_TV'); throw new Error('ما في شاشة ضغطت زرّ الصوت'); }
  log('TV_CLAIMED', { dev }); await wait(3000);

  const v = await hostView(gid);
  const first = (k: string) => (v.items as any)[k]?.[0]?.id;
  const act = async (body: any, note = '') => { const r = await hostAct(gid, null, body); log(body.action, { type: body.type, note }); return r; };
  const runOf = async () => rows(await db.execute(sql`SELECT id, t0, item FROM fq_runs WHERE game_id = ${gid} AND ended_at IS NULL`))[0];

  for (const type of ['rev', 'intro', 'complete', 'karaoke', 'quiz', 'emoji', 'duel']) {
    const itemId = type === 'duel' ? null : first(type);
    if (type !== 'duel' && !itemId) { log('SKIP', { type, why: 'no item' }); continue; }
    await act({ action: 'open', type, itemId, mode: ['rev', 'intro', 'quiz', 'emoji'].includes(type) ? 'app' : 'aloud' }); await wait(2500);
    if (type === 'karaoke' || type === 'duel') { await act({ action: 'spin' }); await wait(4000); }
    await act({ action: 'live' });
    const r = await runOf(); log('T0', { type, t0: new Date(r.t0).getTime(), title: r.item?.title || r.item?.text || r.item?.clue || '' });
    if (type === 'duel') {
      await wait(3000);
      for (let k = 0; k < 3; k++) { await act({ action: 'point', i: 0 }); await wait(1500); }
      await wait(3000); await act({ action: 'close' }); await wait(2000); continue;
    }
    await wait(type === 'rev' ? 10_500 : type === 'intro' ? 4500 : type === 'complete' ? 15_000 : type === 'karaoke' ? 12_000 : 6000);
    if (type === 'karaoke') { await act({ action: 'rateopen' }); await wait(4000); }
    await act({ action: 'reveal' }); await wait(3000);
    // الأغنية الأصليّة بعد إعلان الفائز (مش بالكشف)
    await act({ action: 'winner', playerId: A.playerId }); await wait(['rev', 'intro', 'complete'].includes(type) ? 12_000 : 4000);
    await act({ action: 'close' }); await wait(2500);
  }

  // تبديل المصدر: الشاشة لازم تسكت، وأمر التجربة ما بيوصلها وهي مش المصدر
  await act({ action: 'open', type: 'quiz', itemId: rows(await db.execute(sql`SELECT id FROM fq_questions WHERE active ORDER BY id DESC LIMIT 1`))[0]?.id, mode: 'aloud' }); await wait(2000);
  await act({ action: 'live' }); await wait(3000);
  await hostAction(gid, 'sound', { src: 'leader' }); log('SRC_LEADER'); await wait(4000);
  await hostAction(gid, 'sound', { cmd: 'test' }); log('CMD_TEST_WHILE_LEADER'); await wait(3000);
  await act({ action: 'close' }); await wait(1500);
  await hostAction(gid, 'sound', { src: 'tv' }); log('SRC_TV'); await wait(4000);
  await hostAction(gid, 'sound', { cmd: 'test' }); log('CMD_TEST'); await wait(3000);
  log('DONE');
} catch (e: any) {
  log('ERROR', { msg: e?.message || String(e) });
} finally {
  if (gid) { await wait(1500); try { await deleteGame(gid); log('DELETED', { gid }); } catch (e: any) { log('DELETE_FAILED', { msg: e?.message }); } }
  for (const [t, list] of [['fq_songs', snap.songs], ['fq_questions', snap.qs], ['fq_emoji', snap.em]] as const)
    for (const r of list) await db.execute(sql`UPDATE ${sql.raw(t)} SET used_count = ${r.used_count}, last_used_at = ${r.last_used_at} WHERE id = ${r.id} AND used_count <> ${r.used_count}`);
  log('COUNTS_RESTORED');
  process.exit(0);
}
