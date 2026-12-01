// 🗳️ فحص تصويت الجمهور على الكروت الخمسة (عرض الإطلاق) — يحفظ حالة العرض ويرجّعها كما كانت تماماً.
// يرفض العمل إن وُجدت أصوات حقيقيّة. docker compose exec -T backend npx tsx src/scripts/e2e-launch-cvote.ts
import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { connectDB } from '../config/db.js';
import { ensureLaunchTables, control, cardVote, publicState, staffState } from '../services/launch-show.service.js';

const db: any = await connectDB(); await ensureLaunchTables(db);
const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c: any, m: string) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
async function throws(fn: () => Promise<any>, m: string) { try { await fn(); ok(false, m + ' (ما انرفض)'); } catch (e: any) { ok(true, `${m} — ${e.message}`); } }

const [orig] = rows(await db.execute(sql`SELECT stage, seq, stage_at, card_index, extra FROM launch_show WHERE id = 1`));
const [{ n: real }] = rows(await db.execute(sql`SELECT count(*)::int n FROM launch_card_votes`));
if (real > 0) { console.error('في أصوات على الكروت — ما بجرّب'); process.exit(2); }
const D = (i: number) => `e2e-cv-device-${String(i).padStart(4, '0')}`;
try {
  if (orig.stage !== 'lineup') await throws(() => control('cvote', { open: true }), 'ما بينفتح إلا وقت «الكروت معاً»');
  await db.execute(sql`UPDATE launch_show SET stage = 'lineup', card_index = 4 WHERE id = 1`); await wait(300);
  const st0: any = await staffState();
  const keys: string[] = (st0.content?.cards || []).map((c: any) => String(c.key));
  ok(keys.length === 5, `٥ كروت بالمحتوى (${keys.length})`);
  await throws(() => cardVote(D(1), keys[0]), 'صوت قبل الفتح مرفوض');
  await control('cvote', { open: true, question: 'سؤال فحص؟' });
  await cardVote(D(1), keys[0]); await cardVote(D(2), keys[1]); await cardVote(D(3), keys[1]);
  await cardVote(D(1), keys[1]);   // غيّر رأيه
  await throws(() => cardVote(D(4), 'not-a-card'), 'كرت غير معروف مرفوض');
  await wait(1100);
  let pub: any = await publicState('', { admin: true });
  ok(pub.cardVote?.open === true && pub.cardVote.question === 'سؤال فحص؟', 'الشاشة: مفتوح بالسؤال');
  ok(pub.cardVote?.counts?.[keys[1]] === 3 && pub.cardVote.counts[keys[0]] === 0 && pub.cardVote.total === 3, 'تغيير الرأي بيحرّك الصوت مش بيزيده');
  ok(Array.isArray(pub.cardVote?.top) && pub.cardVote.top.length === 0, 'ما في «أعلى» قبل التسكير');
  const seqBefore = (await staffState() as any).seq;
  await control('cvote', { open: false });
  ok((await staffState() as any).seq === seqBefore, 'التسكير ما بيرفع seq (الكروت ما بتنعاد رسمتها)');
  await wait(1100);
  pub = await publicState('', { admin: true });
  ok(pub.cardVote?.closed === true && pub.cardVote.open === false && pub.cardVote.top?.[0] === keys[1], 'بعد التسكير: الأعلى معلن');
  await throws(() => cardVote(D(5), keys[2]), 'صوت بعد التسكير مرفوض');
  ok(typeof (await staffState() as any).cvote?.closedAt === 'number', 'لحظة التسكير محفوظة (لصوت الفوز)');
  await control('cvote_clear', {});
  const after: any = await staffState();
  const [{ n: left }] = rows(await db.execute(sql`SELECT count(*)::int n FROM launch_card_votes`));
  ok(after.cvote == null && left === 0, 'المسح بيرجّع لما قبل التصويت');
} finally {
  await db.execute(sql`DELETE FROM launch_card_votes WHERE device_id LIKE 'e2e-cv-%'`);
  await db.execute(sql`UPDATE launch_show SET stage = ${orig.stage}, seq = ${orig.seq}, stage_at = ${orig.stage_at}, card_index = ${orig.card_index},
    extra = ${JSON.stringify(orig.extra || {})}::jsonb WHERE id = 1`);
  const [back] = rows(await db.execute(sql`SELECT stage, seq FROM launch_show WHERE id = 1`));
  console.log(`  ↩︎ رجعت حالة العرض: ${back.stage} · ${back.seq}`);
}
console.log(`\nالنتيجة: ${pass} نجح، ${fail} فشل`);
process.exit(fail ? 1 : 0);
