// 🎤 تعبئة بنك الفقرات من ملفّات خاصّة (لا تُرفع للمستودع — فيها أسماء لاعبين):
//   docker compose exec -T backend npx tsx src/scripts/fakarat-seed.ts uploads/private/fakarat/bank.json [uploads/private/fakarat/songs.json]
// bank.json: { quiz:[{q,a,w,pos,reveal,src}] (أسئلة العنقاء), quick:[{cat,q,a,w,d}], emoji:[{clue,a,kind}] }
// songs.json: [{ url, title, artist, tags?, uses? }] → تدخل الدور، وخدمة fakarat-worker تعالجها.
// يتخطّى المكرّر (نفس نصّ السؤال، نفس الرموز، نفس رابط الأغنية)، فإعادة التشغيل آمنة.
import 'dotenv/config';
import fs from 'fs';
import { sql } from 'drizzle-orm';
import { connectDB, getDB } from '../config/db.js';
import { ensureFakaratTables, addCategory, importQuestions, addSong } from '../services/fakarat.service.js';

const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);

async function main() {
  const [bankPath, songsPath] = process.argv.slice(2);
  if (!bankPath) throw new Error('usage: fakarat-seed.ts bank.json [songs.json]');
  await connectDB();
  const db = getDB(); if (!db) throw new Error('no db');
  await ensureFakaratTables(db);
  const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'));

  // أسئلة العنقاء: ترتيب الخيارات بالجوّال يُخلط، فالموضع pos لا يلزم هنا
  if (Array.isArray(bank.quiz)) {
    const r = await importQuestions({ categoryName: 'موسم العنقاء', items: bank.quiz.map((q: any) => ({ q: q.q, a: q.a, w: q.w, reveal: q.reveal, difficulty: 2 })) });
    console.log('موسم العنقاء:', r.added);
  }
  if (Array.isArray(bank.quick)) {
    const cats = [...new Set(bank.quick.map((q: any) => String(q.cat || 'عامّة')))] as string[];
    for (const c of cats) {
      const r = await importQuestions({ categoryName: c, items: bank.quick.filter((q: any) => String(q.cat || 'عامّة') === c).map((q: any) => ({ q: q.q, a: q.a, w: q.w, difficulty: q.d })) });
      console.log(c + ':', r.added);
    }
  }
  if (Array.isArray(bank.emoji)) {
    const cat = (await addCategory({ name: 'إيموجي' })).id;
    let n = 0;
    for (const e of bank.emoji) {
      const [dup] = rows(await db.execute(sql`SELECT id FROM fq_emoji WHERE clue = ${String(e.clue)} LIMIT 1`)); if (dup) continue;
      await db.execute(sql`INSERT INTO fq_emoji (category_id, clue, answer, kind) VALUES (${cat}, ${String(e.clue).slice(0, 80)}, ${String(e.a).slice(0, 120)}, ${String(e.kind || 'أغنية').slice(0, 30)})`);
      n++;
    }
    console.log('إيموجي:', n);
  }
  if (songsPath) {
    const songs = JSON.parse(fs.readFileSync(songsPath, 'utf8'));
    let n = 0;
    for (const s of songs) {
      const [dup] = rows(await db.execute(sql`SELECT id FROM fq_songs WHERE url = ${String(s.url)} LIMIT 1`)); if (dup) continue;
      await addSong(s, null); n++;
    }
    console.log('أغاني بالدور:', n);
  }
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
