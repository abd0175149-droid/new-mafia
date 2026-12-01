// 🎵 استيراد أغاني معالَجة جاهزة (من `fakarat-worker/worker.py` على جهاز آخر) إلى بنك الفقرات:
//   docker compose exec -T backend npx tsx src/scripts/fakarat-import.ts uploads/private/fakarat/songs-in
// كلّ مجلد فرعيّ فيه result.json والملفات الستّة. تُنسخ إلى uploads/fakarat/songs/<id>/ بأسماء عشوائيّة جديدة،
// والسطر يدخل fq_songs جاهزاً (ready). يتخطّى الرابط الموجود مسبقاً، فإعادة التشغيل آمنة.
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';
import { sql } from 'drizzle-orm';
import { connectDB, getDB } from '../config/db.js';
import { ensureFakaratTables, SONGS_DIR, cleanLyricEcho, karaokeFrom } from '../services/fakarat.service.js';

const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const KEYS = ['master', 'rev', 'ans', 'intro', 'lead', 'inst'];

async function main() {
  const dir = process.argv[2]; if (!dir) throw new Error('usage: fakarat-import.ts <dir> | --fix-lyrics');
  await connectDB(); const db = getDB(); if (!db) throw new Error('no db');
  await ensureFakaratTables(db);
  // --fix-lyrics: نظّف تكرار التلميح من كلمات الأغاني الجاهزة اللي ما انعدّلت باليد
  if (dir === '--fix-lyrics') {
    let n = 0;
    for (const s of rows(await db.execute(sql`SELECT id, title, artist, lyrics FROM fq_songs WHERE status = 'ready' AND NOT COALESCE(lyrics_edited, false)`))) {
      const before = Array.isArray(s.lyrics) ? s.lyrics : [], after = cleanLyricEcho(before, s.artist);
      if (JSON.stringify(after) === JSON.stringify(before)) continue;
      await db.execute(sql`UPDATE fq_songs SET lyrics = ${JSON.stringify(after)}::jsonb, karaoke_start = ${karaokeFrom(after)} WHERE id = ${s.id}`);
      n++; console.log('✓', s.id, s.title, before.length, '→', after.length, 'سطر');
    }
    console.log(`\nتنظّفت ${n}`); process.exit(0);
  }
  let added = 0, skipped = 0;
  for (const sub of fs.readdirSync(dir).sort()) {
    const folder = path.join(dir, sub), rp = path.join(folder, 'result.json');
    if (!fs.existsSync(rp)) continue;
    const r = JSON.parse(fs.readFileSync(rp, 'utf8'));
    r.lyrics = cleanLyricEcho(r.lyrics || [], r.artist || ''); r.karaoke_start = karaokeFrom(r.lyrics) ?? r.karaoke_start;
    // ملفّ محلّي (url = local:…): التكرار بالاسم والفنّان، ورابطه يصير ملفّه الأصليّ على الخادم بعد النسخ (للقصّ/الكلمات من جديد)
    const local = String(r.url || '').startsWith('local:');
    const [dup] = rows(await db.execute(local
      ? sql`SELECT id FROM fq_songs WHERE title = ${String(r.title || '').slice(0, 160)} AND artist = ${String(r.artist || '').slice(0, 160)} AND status = 'ready' LIMIT 1`
      : sql`SELECT id FROM fq_songs WHERE url = ${String(r.url || '')} AND status = 'ready' LIMIT 1`));
    if (dup) { skipped++; continue; }
    if (!KEYS.every(k => r.files?.[k] && fs.existsSync(path.join(folder, r.files[k])))) { console.log('ناقص ملفات:', sub, r.title); skipped++; continue; }
    const [row] = rows(await db.execute(sql`INSERT INTO fq_songs (url, video_id, title, artist, channel, official, status, step, progress, duration, hook_start, intro_start,
        karaoke_start, lyrics, tags, uses, timings, processed_at)
      VALUES (${String(r.url || '')}, ${r.video_id || null}, ${String(r.title || '').slice(0, 160)}, ${String(r.artist || '').slice(0, 160)}, ${String(r.channel || '').slice(0, 160)},
        ${String(r.official || '').slice(0, 160)}, 'ready', 'جاهزة', 100, ${r.duration ?? null}, ${r.hook_start ?? null}, ${r.intro_start ?? null}, ${r.karaoke_start ?? null},
        ${JSON.stringify(r.lyrics || [])}::jsonb, ${JSON.stringify(r.tags || [])}::jsonb, ${JSON.stringify(r.uses || { rev: true, intro: true, complete: true, karaoke: true })}::jsonb,
        ${JSON.stringify({ ...(r.timings || {}), importedFrom: 'local' })}::jsonb, now()) RETURNING id`));
    const dest = path.join(SONGS_DIR, String(row.id));
    fs.mkdirSync(dest, { recursive: true });
    const files: Record<string, string> = {};
    for (const k of KEYS) {
      const name = `${k}-${randomBytes(4).toString('hex')}.mp3`;
      fs.copyFileSync(path.join(folder, r.files[k]), path.join(dest, name));
      files[k] = `/uploads/fakarat/songs/${row.id}/${name}`;
    }
    await db.execute(local
      ? sql`UPDATE fq_songs SET files = ${JSON.stringify(files)}::jsonb, url = ${files.master} WHERE id = ${row.id}`
      : sql`UPDATE fq_songs SET files = ${JSON.stringify(files)}::jsonb WHERE id = ${row.id}`);
    added++; console.log('✓', row.id, r.title, '·', (r.lyrics || []).length, 'سطر');
  }
  console.log(`\nانضافت ${added}، وتخطّيت ${skipped}`);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
