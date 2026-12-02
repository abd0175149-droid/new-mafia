// ══════════════════════════════════════════════════════
// 🎤 الفقرات — فقرات قصيرة بين أرقام البنجو (قرارات المالك 2026-12-01)
// • بنك مشترك (البنجو والمافيا لاحقاً)، تعديله للإدارة: تصنيفات، أسئلة (٠ أو ٣ خيارات غلط)، إيموجي، أغاني.
// • الأغاني تُضاف برابط، وخدمة fakarat-worker تنزّلها وتقطّعها وتفصل الصوت وتكتب الكلمات (Whisper).
// • الفقرة يفتحها الليدر وقت ما بدّه بين الأرقام: السحب يتوقّف (والتلقائيّ يرجع بعدها)، ولا فقرة والضغطات تُقارَن.
// • الجواب من التطبيق (أسرع جواب صح بلحظة الضغط) أو بصوت عالي (الليدر يبحث عن الفائز بالاسم أو رقم الورقة)،
//   والليدر يقرّر لكلّ فقرة إذا الخيارات تظهر على الشاشة. الجائزة قسيمة من البار (club_vouchers، source='fakarat').
// • الصوت من لابتوب الصوت (/bingo/sound)، والشاشة والجوّالات تقرأ الفقرة من /api/bingo/live (interlude).
// ══════════════════════════════════════════════════════
import fs from 'fs';
import path from 'path';
import { randomInt } from 'crypto';
import { sql } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { touchBingo, setInterludeHooks } from './bingo.service.js';
import { voucherCode } from './bingo-rules.js';

const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const ms = (t: any) => (t ? new Date(t).getTime() : null);
export class FqError extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const err = (m: string, s = 400) => new FqError(m, s);
const db0 = () => { const d = getDB(); if (!d) throw err('قاعدة البيانات غير متاحة', 503); return d; };
const str = (v: any, n: number) => String(v ?? '').trim().slice(0, n);
const shuffle = <T,>(a: T[]) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = randomInt(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const wrong3 = (w: any): string[] => { const a = (Array.isArray(w) ? w : []).map((x: any) => str(x, 200)).filter(Boolean); return a.length >= 3 ? a.slice(0, 3) : []; };

export const TYPES = ['quiz', 'rev', 'intro', 'karaoke', 'complete', 'duel', 'emoji'] as const;
export type FqType = typeof TYPES[number];
const SONG_TYPES: Record<string, 'rev' | 'intro' | 'complete' | 'karaoke'> = { rev: 'rev', intro: 'intro', complete: 'complete', karaoke: 'karaoke' };
export const LIVE_SEC = 15;          // مدّة الجواب من التطبيق
const LEAD_MS = 1500;                // الشاشة والصوت يبدآن معاً بعد ثانية ونصف من ضغطة الليدر
const WIN_SONG_MS = 1800;            // الأغنية الأصليّة بعد إعلان الفائز: بعد موسيقى الفوز
export const SONGS_DIR = path.resolve('uploads/fakarat/songs');

// ── الجداول ─────────────────────────────────────────────
export async function ensureFakaratTables(db: any) {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fq_categories (id SERIAL PRIMARY KEY, name VARCHAR(80) NOT NULL UNIQUE, sort INTEGER NOT NULL DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fq_questions (id SERIAL PRIMARY KEY, category_id INTEGER REFERENCES fq_categories(id) ON DELETE SET NULL,
    text TEXT NOT NULL, answer VARCHAR(200) NOT NULL, wrong JSONB NOT NULL DEFAULT '[]'::jsonb, difficulty SMALLINT NOT NULL DEFAULT 2, reveal TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT true, used_count INTEGER NOT NULL DEFAULT 0, last_used_at TIMESTAMPTZ, source VARCHAR(60) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fq_emoji (id SERIAL PRIMARY KEY, category_id INTEGER REFERENCES fq_categories(id) ON DELETE SET NULL,
    clue VARCHAR(80) NOT NULL, answer VARCHAR(120) NOT NULL, kind VARCHAR(30) NOT NULL DEFAULT 'أغنية', wrong JSONB NOT NULL DEFAULT '[]'::jsonb,
    difficulty SMALLINT NOT NULL DEFAULT 2, active BOOLEAN NOT NULL DEFAULT true, used_count INTEGER NOT NULL DEFAULT 0, last_used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fq_songs (id SERIAL PRIMARY KEY, title VARCHAR(160) NOT NULL DEFAULT '', artist VARCHAR(160) NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '', video_id VARCHAR(40), channel VARCHAR(160) NOT NULL DEFAULT '', official VARCHAR(160) NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'queued', step VARCHAR(80) NOT NULL DEFAULT '', progress SMALLINT NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '',
    paused BOOLEAN NOT NULL DEFAULT false, duration REAL, hook_start REAL, intro_start REAL, karaoke_start REAL,
    files JSONB NOT NULL DEFAULT '{}'::jsonb, lyrics JSONB NOT NULL DEFAULT '[]'::jsonb, lyrics_edited BOOLEAN NOT NULL DEFAULT false,
    tags JSONB NOT NULL DEFAULT '[]'::jsonb, uses JSONB NOT NULL DEFAULT '{"rev":true,"intro":true,"complete":true,"karaoke":true}'::jsonb,
    wrong JSONB NOT NULL DEFAULT '[]'::jsonb, active BOOLEAN NOT NULL DEFAULT true, used_count INTEGER NOT NULL DEFAULT 0, last_used_at TIMESTAMPTZ,
    timings JSONB NOT NULL DEFAULT '{}'::jsonb, created_by INTEGER, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_fq_songs_status ON fq_songs (status)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fq_game_config (game_id INTEGER PRIMARY KEY, config JSONB NOT NULL DEFAULT '{}'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fq_runs (id SERIAL PRIMARY KEY, game_id INTEGER NOT NULL, type VARCHAR(20) NOT NULL, item_id INTEGER,
    item JSONB NOT NULL DEFAULT '{}'::jsonb, mode VARCHAR(10) NOT NULL DEFAULT 'app', show_opts BOOLEAN NOT NULL DEFAULT false,
    stage VARCHAR(20) NOT NULL DEFAULT 'title', stage_at TIMESTAMPTZ NOT NULL DEFAULT now(), t0 TIMESTAMPTZ, people JSONB NOT NULL DEFAULT '[]'::jsonb,
    score JSONB NOT NULL DEFAULT '[0,0]'::jsonb, dq JSONB NOT NULL DEFAULT '[]'::jsonb, dqi INTEGER NOT NULL DEFAULT 0,
    winner_player_id INTEGER, winner_name VARCHAR(80), prize JSONB, voucher_id INTEGER, resume_auto BOOLEAN NOT NULL DEFAULT false,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(), ended_at TIMESTAMPTZ, created_by INTEGER)`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_fq_runs_active ON fq_runs (game_id) WHERE ended_at IS NULL`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS fq_answers (run_id INTEGER NOT NULL, player_id INTEGER NOT NULL, choice SMALLINT, stars SMALLINT,
    press_ms INTEGER, correct BOOLEAN, at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (run_id, player_id))`);
  setInterludeHooks({ live: publicInterlude, active: interludeActive });
}

// ── البنك: الإدارة ──────────────────────────────────────
const qOut = (q: any) => ({ id: q.id, categoryId: q.category_id, text: q.text, answer: q.answer, wrong: q.wrong || [], difficulty: q.difficulty, reveal: q.reveal,
  active: q.active, usedCount: q.used_count, lastUsedAt: ms(q.last_used_at) });
const eOut = (e: any) => ({ id: e.id, categoryId: e.category_id, clue: e.clue, answer: e.answer, kind: e.kind, wrong: e.wrong || [], difficulty: e.difficulty,
  active: e.active, usedCount: e.used_count });
const sSum = (s: any) => ({ id: s.id, title: s.title, artist: s.artist, status: s.status, step: s.step, progress: s.progress, paused: s.paused, error: s.error,
  duration: s.duration, tags: s.tags || [], uses: s.uses || {}, active: s.active, official: s.official, usedCount: s.used_count,
  hasLyrics: Array.isArray(s.lyrics) && s.lyrics.length > 0, createdAt: ms(s.created_at) });

export async function bank() {
  const db = db0();
  const cats = rows(await db.execute(sql`SELECT c.*, (SELECT COUNT(*)::int FROM fq_questions q WHERE q.category_id = c.id) AS questions,
    (SELECT COUNT(*)::int FROM fq_emoji e WHERE e.category_id = c.id) AS emoji FROM fq_categories c ORDER BY c.sort, c.id`));
  const qs = rows(await db.execute(sql`SELECT * FROM fq_questions ORDER BY id DESC`)).map(qOut);
  const es = rows(await db.execute(sql`SELECT * FROM fq_emoji ORDER BY id DESC`)).map(eOut);
  const ss = rows(await db.execute(sql`SELECT * FROM fq_songs ORDER BY id DESC`)).map(sSum);
  const tags = [...new Set(ss.flatMap(s => s.tags as string[]))].sort();
  return { categories: cats.map(c => ({ id: c.id, name: c.name, sort: c.sort, active: c.active, questions: c.questions, emoji: c.emoji })), questions: qs, emoji: es, songs: ss, tags };
}

export async function addCategory(input: any) {
  const name = str(input?.name, 80); if (!name) throw err('اكتب اسم التصنيف');
  const [r] = rows(await db0().execute(sql`INSERT INTO fq_categories (name, sort) VALUES (${name}, ${Number(input?.sort) || 0})
    ON CONFLICT (name) DO UPDATE SET active = true RETURNING id`));
  return { id: r.id };
}
export async function updateCategory(id: number, input: any) {
  const sets: any[] = [];
  if (input?.name !== undefined) { const n = str(input.name, 80); if (!n) throw err('اكتب اسم التصنيف'); sets.push(sql`name = ${n}`); }
  if (input?.sort !== undefined) sets.push(sql`sort = ${Number(input.sort) || 0}`);
  if (input?.active !== undefined) sets.push(sql`active = ${!!input.active}`);
  if (!sets.length) return { id };
  try { await db0().execute(sql`UPDATE fq_categories SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`); }
  catch { throw err('في تصنيف بنفس الاسم'); }
  return { id };
}
export async function deleteCategory(id: number) { await db0().execute(sql`DELETE FROM fq_categories WHERE id = ${id}`); return { deleted: true }; }

function qFields(input: any, partial = false) {
  const f: Record<string, any> = {};
  if (!partial || input?.text !== undefined) { f.text = str(input?.text, 600); if (!f.text) throw err('اكتب السؤال'); }
  if (!partial || input?.answer !== undefined) { f.answer = str(input?.answer, 200); if (!f.answer) throw err('اكتب الجواب الصح'); }
  if (!partial || input?.wrong !== undefined) {
    const w = (Array.isArray(input?.wrong) ? input.wrong : []).map((x: any) => str(x, 200)).filter(Boolean);
    if (w.length && w.length !== 3) throw err('الخيارات الغلط لازم تكون ٣، أو ولا واحد للسؤال بدون خيارات');
    f.wrong = w;
  }
  if (!partial || input?.difficulty !== undefined) f.difficulty = Math.min(3, Math.max(1, Math.round(Number(input?.difficulty) || 2)));
  if (!partial || input?.reveal !== undefined) f.reveal = str(input?.reveal, 600);
  if (!partial || input?.active !== undefined) f.active = input?.active !== false;
  if (!partial || input?.categoryId !== undefined) f.category_id = Number(input?.categoryId) || null;
  return f;
}
const setList = (f: Record<string, any>) => sql.join(Object.entries(f).map(([k, v]) => k === 'wrong' ? sql`${sql.raw(k)} = ${JSON.stringify(v)}::jsonb` : sql`${sql.raw(k)} = ${v}`), sql`, `);
export async function addQuestion(input: any) {
  const f = qFields(input);
  const [r] = rows(await db0().execute(sql`INSERT INTO fq_questions (category_id, text, answer, wrong, difficulty, reveal, active)
    VALUES (${f.category_id}, ${f.text}, ${f.answer}, ${JSON.stringify(f.wrong)}::jsonb, ${f.difficulty}, ${f.reveal}, ${f.active}) RETURNING id`));
  return { id: r.id };
}
export async function updateQuestion(id: number, input: any) {
  const f = qFields(input, true); if (!Object.keys(f).length) return { id };
  await db0().execute(sql`UPDATE fq_questions SET ${setList(f)}, updated_at = now() WHERE id = ${id}`);
  return { id };
}
export async function deleteQuestion(id: number) { await db0().execute(sql`DELETE FROM fq_questions WHERE id = ${id}`); return { deleted: true }; }
export async function importQuestions(input: any) {
  const name = str(input?.categoryName, 80);
  const cat = name ? (await addCategory({ name })).id : null;
  const items = Array.isArray(input?.items) ? input.items.slice(0, 2000) : [];
  let added = 0;
  for (const it of items) {
    try {
      const f = qFields({ text: it.q ?? it.text, answer: it.a ?? it.answer, wrong: it.w ?? it.wrong ?? [], difficulty: it.difficulty ?? it.d, reveal: it.reveal, categoryId: cat });
      const [dup] = rows(await db0().execute(sql`SELECT id FROM fq_questions WHERE text = ${f.text} LIMIT 1`));
      if (dup) continue;
      await db0().execute(sql`INSERT INTO fq_questions (category_id, text, answer, wrong, difficulty, reveal, active, source)
        VALUES (${f.category_id}, ${f.text}, ${f.answer}, ${JSON.stringify(f.wrong)}::jsonb, ${f.difficulty}, ${f.reveal}, true, 'import')`);
      added++;
    } catch { /* سطر ناقص: يتخطّى */ }
  }
  return { added };
}

function eFields(input: any, partial = false) {
  const f: Record<string, any> = {};
  if (!partial || input?.clue !== undefined) { f.clue = str(input?.clue, 80); if (!f.clue) throw err('اكتب الرموز'); }
  if (!partial || input?.answer !== undefined) { f.answer = str(input?.answer, 120); if (!f.answer) throw err('اكتب الجواب'); }
  if (!partial || input?.kind !== undefined) f.kind = str(input?.kind, 30) || 'أغنية';
  if (!partial || input?.wrong !== undefined) {
    const w = (Array.isArray(input?.wrong) ? input.wrong : []).map((x: any) => str(x, 120)).filter(Boolean);
    if (w.length && w.length !== 3) throw err('الخيارات الغلط لازم تكون ٣ أو ولا واحد');
    f.wrong = w;
  }
  if (!partial || input?.difficulty !== undefined) f.difficulty = Math.min(3, Math.max(1, Math.round(Number(input?.difficulty) || 2)));
  if (!partial || input?.active !== undefined) f.active = input?.active !== false;
  if (!partial || input?.categoryId !== undefined) f.category_id = Number(input?.categoryId) || null;
  return f;
}
export async function addEmoji(input: any) {
  const f = eFields(input);
  const [r] = rows(await db0().execute(sql`INSERT INTO fq_emoji (category_id, clue, answer, kind, wrong, difficulty, active)
    VALUES (${f.category_id}, ${f.clue}, ${f.answer}, ${f.kind}, ${JSON.stringify(f.wrong)}::jsonb, ${f.difficulty}, ${f.active}) RETURNING id`));
  return { id: r.id };
}
export async function updateEmoji(id: number, input: any) {
  const f = eFields(input, true); if (!Object.keys(f).length) return { id };
  await db0().execute(sql`UPDATE fq_emoji SET ${setList(f)}, updated_at = now() WHERE id = ${id}`);
  return { id };
}
export async function deleteEmoji(id: number) { await db0().execute(sql`DELETE FROM fq_emoji WHERE id = ${id}`); return { deleted: true }; }

// ── الأغاني ─────────────────────────────────────────────
const ytId = (u: string) => { const m = String(u).match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{11})/); return m ? m[1] : null; };
export async function previewSong(url: string) {
  const u = str(url, 500); if (!/^https?:\/\//.test(u)) throw err('الرابط لازم يبدأ بـ https://');
  const vid = ytId(u);
  let meta: any = {};
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u)}`, { signal: AbortSignal.timeout(8000) });
    if (r.ok) meta = await r.json();
  } catch { /* بدون معاينة */ }
  const [dup] = vid ? rows(await db0().execute(sql`SELECT id FROM fq_songs WHERE video_id = ${vid} LIMIT 1`)) : [];
  return { title: meta.title || '', author: meta.author_name || '', thumbnail: meta.thumbnail_url || (vid ? `https://i.ytimg.com/vi/${vid}/mqdefault.jpg` : ''), videoId: vid, duplicateOf: dup?.id || null };
}
const cleanUses = (u: any) => ({ rev: u?.rev !== false, intro: u?.intro !== false, complete: u?.complete !== false, karaoke: u?.karaoke !== false });
const cleanTags = (t: any) => [...new Set((Array.isArray(t) ? t : []).map((x: any) => str(x, 40)).filter(Boolean))].slice(0, 12);
export async function addSong(input: any, staffId: number | null) {
  const url = str(input?.url, 500); if (!/^https?:\/\//.test(url)) throw err('الرابط لازم يبدأ بـ https://');
  const vid = ytId(url);
  const [r] = rows(await db0().execute(sql`INSERT INTO fq_songs (url, video_id, title, artist, tags, uses, status, step, created_by)
    VALUES (${url}, ${vid}, ${str(input?.title, 160)}, ${str(input?.artist, 160)}, ${JSON.stringify(cleanTags(input?.tags))}::jsonb,
      ${JSON.stringify(cleanUses(input?.uses))}::jsonb, 'queued', 'بالدور', ${staffId}) RETURNING id`));
  return { id: r.id };
}
const pubFiles = (f: any) => Object.fromEntries(Object.entries(f || {}).filter(([, v]) => typeof v === 'string' && String(v).startsWith('/uploads/fakarat/')));
export async function getSong(id: number) {
  const [s] = rows(await db0().execute(sql`SELECT * FROM fq_songs WHERE id = ${id}`)); if (!s) throw err('الأغنية مش موجودة', 404);
  return { ...sSum(s), url: s.url, videoId: s.video_id, channel: s.channel, hookStart: s.hook_start, introStart: s.intro_start, karaokeStart: s.karaoke_start,
    files: pubFiles(s.files), lyrics: Array.isArray(s.lyrics) ? s.lyrics : [], lyricsEdited: s.lyrics_edited, timings: s.timings || {}, wrong: s.wrong || [] };
}
export async function updateSong(id: number, input: any) {
  const [s] = rows(await db0().execute(sql`SELECT * FROM fq_songs WHERE id = ${id}`)); if (!s) throw err('الأغنية مش موجودة', 404);
  const sets: any[] = [sql`updated_at = now()`];
  if (input?.title !== undefined) sets.push(sql`title = ${str(input.title, 160)}`);
  if (input?.artist !== undefined) sets.push(sql`artist = ${str(input.artist, 160)}`);
  if (input?.tags !== undefined) sets.push(sql`tags = ${JSON.stringify(cleanTags(input.tags))}::jsonb`);
  if (input?.uses !== undefined) sets.push(sql`uses = ${JSON.stringify(cleanUses(input.uses))}::jsonb`);
  if (input?.active !== undefined) sets.push(sql`active = ${!!input.active}`);
  if (input?.wrong !== undefined) sets.push(sql`wrong = ${JSON.stringify(wrong3(input.wrong))}::jsonb`);
  let reclip = false;
  const num = (v: any) => (v === null || v === '' || v === undefined ? null : Math.max(0, Number(v)));
  if (input?.hookStart !== undefined && Number.isFinite(num(input.hookStart) as number) && num(input.hookStart) !== s.hook_start) { sets.push(sql`hook_start = ${num(input.hookStart)}`); reclip = true; }
  if (input?.introStart !== undefined && Number.isFinite(num(input.introStart) as number) && num(input.introStart) !== s.intro_start) { sets.push(sql`intro_start = ${num(input.introStart)}`); reclip = true; }
  if (input?.lyrics !== undefined) {
    const ly = (Array.isArray(input.lyrics) ? input.lyrics : []).slice(0, 400).map((l: any) => ({ s: Math.max(0, Number(l?.s) || 0), e: Math.max(0, Number(l?.e) || Number(l?.s) || 0), t: str(l?.t, 300), c: Number(l?.c) || 1 }))
      .filter((l: any) => l.t).sort((a: any, b: any) => a.s - b.s);
    sets.push(sql`lyrics = ${JSON.stringify(ly)}::jsonb`, sql`lyrics_edited = true`);
    if (ly.length) sets.push(sql`karaoke_start = ${Math.max(0, ly[0].s - 5)}`);
  }
  if (reclip && s.status === 'ready') sets.push(sql`status = 'reclip'`, sql`step = 'بالدور: إعادة التقطيع'`, sql`progress = 0`);
  await db0().execute(sql`UPDATE fq_songs SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`);
  return getSong(id);
}
export async function retrySong(id: number) {
  await db0().execute(sql`UPDATE fq_songs SET status = 'queued', step = 'بالدور', progress = 0, error = '', paused = false, updated_at = now() WHERE id = ${id} AND status IN ('failed','ready')`);
  return getSong(id);
}
export async function relyricsSong(id: number) {
  await db0().execute(sql`UPDATE fq_songs SET status = 'relyrics', step = 'بالدور: كتابة الكلمات', progress = 0, lyrics_edited = false, updated_at = now() WHERE id = ${id} AND status IN ('ready','failed')`);
  return getSong(id);
}
export async function deleteSong(id: number) {
  await db0().execute(sql`DELETE FROM fq_songs WHERE id = ${id}`);
  try { fs.rmSync(path.join(SONGS_DIR, String(Number(id))), { recursive: true, force: true }); } catch { /* المجلّد مش موجود */ }
  return { deleted: true };
}

// ── تنظيف كلمات النموذج ────────────────────────────────
/** النموذج أحياناً بيعيد نصّ التلميح («أغنية «العنوان» لـالفنّان.») كأنّه من الكلمات — منشيله. الكلمات الحقيقيّة ما فيها «». */
export function cleanLyricEcho(lines: any[], artist: string) {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const a = String(artist || '').trim();
  const pats: RegExp[] = [/أغنية\s*«[^»]{0,40}»?/g, /[^\s«»]{0,20}(?:\s[^\s«»]{1,20}){0,3}»\s*لـ\s*[^.،«»]{1,30}\.?/g];
  if (a) pats.push(new RegExp(`لـ\\s*${esc(a)}\\.?`, 'g'));
  const out: any[] = [];
  for (const l of Array.isArray(lines) ? lines : []) {
    if (!l || typeof l.t !== 'string') { out.push(l); continue; }
    let t = l.t;
    for (const p of pats) t = t.replace(p, ' ');
    t = t.replace(/[«»]/g, '').replace(/\s+/g, ' ').replace(/^[\s.،]+/, '').trim();
    if (!t || /^[.،\s]*$/.test(t) || /^(أغنية\s*)+$/.test(t)) continue;
    out.push(t === l.t ? l : { ...l, t });
  }
  return out;
}
export const karaokeFrom = (lines: any[]) => { const ss = (lines || []).map((l: any) => l?.s).filter((n: any) => typeof n === 'number'); return ss.length ? Math.max(0, Math.round((Math.min(...ss) - 5) * 100) / 100) : null; };

// ── إعداد الليلة ────────────────────────────────────────
/** 🎁 جائزة كلّ نوع فقرة (من كتالوج الجوائز أو نصّ حرّ) — تطلع مقترحة لليدر عند إعلان الفائز (قرار المالك 2026-12-02) */
export type FqPrize = { prizeId: number | null; prizeText: string };
export interface FqConfig { types: FqType[]; categoryIds: number[]; difficulty: [number, number]; songTags: string[]; emojiCategoryIds: number[]; prizes: Partial<Record<FqType, FqPrize>> }
const cleanPrizes = (p: any): Partial<Record<FqType, FqPrize>> => {
  const out: Partial<Record<FqType, FqPrize>> = {};
  for (const t of TYPES) {
    const x = p?.[t]; if (!x || typeof x !== 'object') continue;
    const id = Number(x.prizeId); const text = String(x.prizeText || '').trim().slice(0, 120);
    if (Number.isInteger(id) && id > 0) out[t] = { prizeId: id, prizeText: '' };
    else if (text) out[t] = { prizeId: null, prizeText: text };
  }
  return out;
};
export const cleanFqConfig = (c: any): FqConfig => cleanConfig(c);
const cleanConfig = (c: any): FqConfig => ({
  types: (Array.isArray(c?.types) ? c.types : TYPES).filter((t: any) => (TYPES as readonly string[]).includes(t)) as FqType[],
  categoryIds: (Array.isArray(c?.categoryIds) ? c.categoryIds : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0),
  difficulty: [Math.min(3, Math.max(1, Number(c?.difficulty?.[0]) || 1)), Math.min(3, Math.max(1, Number(c?.difficulty?.[1]) || 3))] as [number, number],
  songTags: cleanTags(c?.songTags),
  emojiCategoryIds: (Array.isArray(c?.emojiCategoryIds) ? c.emojiCategoryIds : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0),
  prizes: cleanPrizes(c?.prizes),
});
export async function gameConfig(gameId: number) {
  const [r] = rows(await db0().execute(sql`SELECT config FROM fq_game_config WHERE game_id = ${gameId}`));
  return { config: cleanConfig(r?.config || {}) };
}
export async function saveGameConfig(gameId: number, input: any) {
  const c = cleanConfig(input?.config ?? input);
  await db0().execute(sql`INSERT INTO fq_game_config (game_id, config) VALUES (${gameId}, ${JSON.stringify(c)}::jsonb)
    ON CONFLICT (game_id) DO UPDATE SET config = EXCLUDED.config, updated_at = now()`);
  return { config: c };
}

// ── الفقرة الحيّة ────────────────────────────────────────
async function activeRun(t: any, gameId: number, lock = false) {
  const [r] = rows(await t.execute(lock
    ? sql`SELECT * FROM fq_runs WHERE game_id = ${gameId} AND ended_at IS NULL FOR UPDATE`
    : sql`SELECT * FROM fq_runs WHERE game_id = ${gameId} AND ended_at IS NULL`));
  return r || null;
}
export async function interludeActive(gameId: number): Promise<boolean> {
  const d = getDB(); if (!d) return false;
  const [r] = rows(await d.execute(sql`SELECT 1 AS x FROM fq_runs WHERE game_id = ${gameId} AND ended_at IS NULL`));
  return !!r;
}
const reached = (stage: string, s: string) => ['title', 'spun', 'live', 'rating', 'reveal', 'winner', 'prize'].indexOf(stage) >= ['title', 'spun', 'live', 'rating', 'reveal', 'winner', 'prize'].indexOf(s);

/** ما تراه الشاشة والجوّالات ولابتوب الصوت (لا جواب قبل الكشف، والمقطع المناسب للمرحلة فقط) */
export async function publicInterlude(gameId: number) {
  const d = getDB(); if (!d) return null;
  const r = await activeRun(d, gameId); if (!r) return null;
  const it = r.item || {}, rev = reached(r.stage, 'reveal');
  const showOpts = r.mode === 'app' || r.show_opts;
  const [cnt] = rows(await d.execute(sql`SELECT COUNT(choice)::int AS answers, COUNT(stars)::int AS ratings, COALESCE(AVG(stars), 0)::float AS avg FROM fq_answers WHERE run_id = ${r.id}`));
  const item: any = { kind: it.kind || null, src: it.src || '' };
  if (r.type === 'quiz') { item.text = it.text; if (rev) { item.answer = it.answer; item.reveal = it.reveal || ''; } }
  if (r.type === 'emoji') { item.clue = it.clue; if (rev) item.answer = it.answer; }
  if (r.type === 'rev' || r.type === 'intro' || r.type === 'complete') { if (rev) { item.answer = it.title; item.artist = it.artist; } }
  if (r.type === 'karaoke') { item.title = it.title; item.artist = it.artist; item.lyrics = it.lyrics || []; item.karaokeStart = it.karaokeStart || 0; }
  if (it.options && showOpts) item.options = it.options;
  if (it.options && showOpts && rev) item.answerIdx = it.answerIdx;
  let dq: any = null;
  if (r.type === 'duel') { const q = (r.dq || [])[r.dqi]; if (q) dq = { text: q.text, options: r.show_opts ? q.options : null }; }
  // الصوت: مقطع المرحلة فقط
  const f = it.files || {};
  let audio: any = null;
  if (r.stage === 'live') {
    const key = r.type === 'rev' ? 'rev' : r.type === 'intro' ? 'intro' : r.type === 'complete' ? 'lead' : r.type === 'karaoke' ? 'inst' : null;
    if (key && f[key]) audio = { url: f[key], at: ms(r.t0), offset: r.type === 'karaoke' ? (it.karaokeStart || 0) : 0 };
  } else if (r.stage === 'winner' && ['rev', 'intro', 'complete'].includes(r.type) && f.ans) {
    // 🎵 الأغنية الأصليّة بتشتغل لمّا الليدر يعلن الفائز — بعد موسيقى الفوز (قرار المالك 2026-12-02)، مش لمّا يخلص الوقت
    audio = { url: f.ans, at: (ms(r.stage_at) || Date.now()) + WIN_SONG_MS, offset: 0 };
  }
  // تحميل مسبق للابتوب الصوت قبل «ابدأ» (موسيقى الكاريوكي أغنية كاملة ~٦ ميغا). مقطع الجواب لا يُسبق تحميله أبداً: بيكشف الجواب.
  let preload: string | null = null;
  if (r.stage === 'title' || r.stage === 'spun') {
    const key = r.type === 'rev' ? 'rev' : r.type === 'intro' ? 'intro' : r.type === 'complete' ? 'lead' : r.type === 'karaoke' ? 'inst' : null;
    if (key && f[key]) preload = f[key];
  }
  // بعد الكشف الجواب صار معروف: الأغنية الأصليّة بتتحمّل من هلّق، فبتكون جاهزة لحظة إعلان الفائز
  if (r.stage === 'reveal' && ['rev', 'intro', 'complete'].includes(r.type) && f.ans) preload = f.ans;
  return {
    id: r.id, type: r.type, mode: r.mode, showOpts, stage: r.stage, stageAt: ms(r.stage_at), t0: ms(r.t0), liveSec: LIVE_SEC,
    item, dq, people: (r.people || []).map((p: any) => p.name), score: r.score || [0, 0],
    answers: cnt?.answers || 0, ratings: { n: cnt?.ratings || 0, avg: Math.round((cnt?.avg || 0) * 10) / 10 },
    winner: r.winner_name || null, prize: r.prize?.title || null, audio, preload,
  };
}

async function bumpGame(t: any, gameId: number) { await t.execute(sql`UPDATE bingo_games SET seq = seq + 1, updated_at = now() WHERE id = ${gameId}`); }

// ما يراه الليدر: القائمة حسب إعداد الليلة، والفقرة الحاليّة كاملة، والحضور مع أرقام أوراقهم
export async function hostView(gameId: number) {
  const db = db0();
  const [g] = rows(await db.execute(sql`SELECT id, status, phase, deal_no, is_test FROM bingo_games WHERE id = ${gameId}`)); if (!g) throw err('اللعبة مش موجودة', 404);
  const { config } = await gameConfig(gameId);
  const usedHere = new Set(rows(await db.execute(sql`SELECT type, item_id FROM fq_runs WHERE game_id = ${gameId}`)).map(r => `${r.type}:${r.item_id}`));
  const catF = config.categoryIds.length ? sql`AND q.category_id IN (${sql.join(config.categoryIds.map(n => sql`${n}`), sql`, `)})` : sql``;
  const quiz = rows(await db.execute(sql`SELECT q.*, c.name AS cat FROM fq_questions q LEFT JOIN fq_categories c ON c.id = q.category_id
    WHERE q.active AND q.difficulty BETWEEN ${config.difficulty[0]} AND ${config.difficulty[1]} ${catF} ORDER BY q.used_count, q.id`))
    .map(q => ({ id: q.id, text: q.text, answer: q.answer, hasChoices: (q.wrong || []).length === 3, difficulty: q.difficulty, cat: q.cat || '', reveal: q.reveal, usedHere: usedHere.has(`quiz:${q.id}`), usedCount: q.used_count }));
  const ecatF = config.emojiCategoryIds.length ? sql`AND category_id IN (${sql.join(config.emojiCategoryIds.map(n => sql`${n}`), sql`, `)})` : sql``;
  const emoji = rows(await db.execute(sql`SELECT * FROM fq_emoji WHERE active ${ecatF} ORDER BY used_count, id`))
    .map(e => ({ id: e.id, clue: e.clue, answer: e.answer, kind: e.kind, usedHere: usedHere.has(`emoji:${e.id}`), usedCount: e.used_count }));
  const songs = rows(await db.execute(sql`SELECT id, title, artist, tags, uses, hook_start, files, lyrics, used_count FROM fq_songs WHERE active AND status = 'ready' ORDER BY used_count, id`))
    .filter(s => !config.songTags.length || (s.tags || []).some((t: string) => config.songTags.includes(t)));
  const songList = (use: 'rev' | 'intro' | 'complete' | 'karaoke') => songs.filter(s => (s.uses || {})[use] !== false && (use !== 'karaoke' || (s.files?.inst && (s.lyrics || []).length)))
    .map(s => ({ id: s.id, title: s.title, artist: s.artist, hookStart: s.hook_start, usedHere: usedHere.has(`${use}:${s.id}`), usedCount: s.used_count }));
  const run = await activeRun(db, gameId);
  let runOut: any = null;
  if (run) {
    const ans = rows(await db.execute(sql`SELECT a.player_id, a.choice, a.stars, a.press_ms, a.correct, b.name FROM fq_answers a
      LEFT JOIN bingo_players b ON b.game_id = ${gameId} AND b.player_id = a.player_id WHERE a.run_id = ${run.id} ORDER BY a.press_ms NULLS LAST`));
    const fastest = ans.find(a => a.correct);
    runOut = { id: run.id, type: run.type, mode: run.mode, showOpts: run.show_opts, stage: run.stage, t0: ms(run.t0), stageAt: ms(run.stage_at), item: run.item,
      people: run.people || [], score: run.score || [0, 0], dq: run.dq || [], dqi: run.dqi, winner: run.winner_name, winnerPlayerId: run.winner_player_id, prize: run.prize,
      answers: ans.filter(a => a.choice != null).map(a => ({ playerId: a.player_id, name: a.name || 'لاعب', choice: a.choice, correct: a.correct, ms: a.press_ms })),
      ratings: ans.filter(a => a.stars != null).map(a => a.stars), suggestion: fastest ? { playerId: fastest.player_id, name: fastest.name, ms: fastest.press_ms } : null };
  }
  const players = rows(await db.execute(sql`SELECT b.player_id, b.name, COALESCE(string_agg(c.no::text, '،' ORDER BY c.no), '') AS cards
    FROM bingo_players b LEFT JOIN bingo_cards c ON c.game_id = b.game_id AND c.player_id = b.player_id AND c.deal_no = ${g.deal_no}
    WHERE b.game_id = ${gameId} GROUP BY b.player_id, b.name, b.joined_at ORDER BY b.joined_at`)).map(p => ({ playerId: p.player_id, name: p.name, cards: p.cards }));
  const prizes = rows(await db.execute(sql`SELECT id, kind, title FROM bingo_prizes WHERE active ORDER BY kind = 'drink' DESC, title LIMIT 60`));
  const history = rows(await db.execute(sql`SELECT id, type, item, winner_name, prize, mode FROM fq_runs WHERE game_id = ${gameId} AND ended_at IS NOT NULL ORDER BY id DESC LIMIT 30`))
    .map(r => ({ id: r.id, type: r.type, title: r.item?.text || r.item?.title || r.item?.clue || '', winner: r.winner_name, prize: r.prize?.title || null, mode: r.mode }));
  return { game: { id: g.id, phase: g.phase, status: g.status }, config, items: { quiz, emoji, rev: songList('rev'), intro: songList('intro'), complete: songList('complete'), karaoke: songList('karaoke') },
    run: runOut, players, prizes, history, liveSec: LIVE_SEC };
}

async function otherTitles(t: any, songId: number, n = 3) {
  return rows(await t.execute(sql`SELECT title FROM fq_songs WHERE id <> ${songId} AND status = 'ready' AND active AND title <> '' ORDER BY random() LIMIT ${n}`)).map(r => r.title);
}
function withOptions(answer: string, wrong: string[]) {
  if (wrong.length !== 3) return { options: null, answerIdx: null };
  const options = shuffle([answer, ...wrong]);
  return { options, answerIdx: options.indexOf(answer) };
}
async function issueFqVoucher(t: any, gameId: number, isTest: boolean, playerId: number, prize: any, runId: number): Promise<number | null> {
  for (let k = 0; k < 5; k++) {
    const [v] = rows(await t.execute(sql`INSERT INTO club_vouchers (code, player_id, kind, title, detail, value, sponsor, source, source_ref, expires_at, is_test)
      VALUES (${voucherCode()}, ${playerId}, ${prize.kind || 'gift'}, ${String(prize.title).slice(0, 120)}, ${prize.detail || ''}, ${prize.value ?? null}, ${prize.sponsor || ''},
        'fakarat', ${runId}, now() + make_interval(days => ${Number(prize.validDays) || 30}), ${isTest}) ON CONFLICT (code) DO NOTHING RETURNING id`));
    if (v?.id) return v.id;
  }
  return null;
}

export type FqAction = 'open' | 'spin' | 'live' | 'rateopen' | 'reveal' | 'point' | 'next' | 'winner' | 'prize' | 'close';
export async function hostAct(gameId: number, staffId: number | null, body: any) {
  const action = String(body?.action || '') as FqAction;
  const db = db0();
  const out = await db.transaction(async (t: any) => {
    const [g] = rows(await t.execute(sql`SELECT * FROM bingo_games WHERE id = ${gameId} FOR UPDATE`));
    if (!g) throw err('اللعبة مش موجودة', 404);
    const run = await activeRun(t, gameId, true);
    const setRun = async (sets: any[]) => { await t.execute(sql`UPDATE fq_runs SET ${sql.join(sets, sql`, `)} WHERE id = ${run.id}`); };
    if (action !== 'open' && !run) throw err('ما في فقرة شغّالة');
    switch (action) {
      case 'open': {
        if (run) throw err('في فقرة شغّالة. سكّرها أول');
        if (!['doors', 'live'].includes(g.status)) throw err('الفقرات وقت اللعب بس');
        if (['checking', 'tie'].includes(g.phase)) throw err('في ضغطة «بينجو» قيد التحقق. استنّى النتيجة أول');
        const type = String(body?.type || '') as FqType;
        if (!(TYPES as readonly string[]).includes(type)) throw err('نوع الفقرة مش معروف');
        // إعداد الليلة (القالب) هو المرجع: نوع مش مفعّل ما بينفتح
        { const { config } = await gameConfig(gameId); if (!config.types.includes(type)) throw err('هالنوع من الفقرات مش مفعّل لهالليلة'); }
        const itemId = Number(body?.itemId) || null;
        let mode: 'app' | 'aloud' = body?.mode === 'aloud' ? 'aloud' : 'app';
        let item: any = {}, dq: any[] = [];
        if (type === 'quiz') {
          const [q] = rows(await t.execute(sql`SELECT q.*, c.name AS cat FROM fq_questions q LEFT JOIN fq_categories c ON c.id = q.category_id WHERE q.id = ${itemId}`));
          if (!q) throw err('السؤال مش موجود');
          const o = withOptions(q.answer, wrong3(q.wrong));
          item = { text: q.text, answer: q.answer, reveal: q.reveal || '', src: q.cat || '', ...o };
          await t.execute(sql`UPDATE fq_questions SET used_count = used_count + 1, last_used_at = now() WHERE id = ${q.id}`);
        } else if (type === 'emoji') {
          const [e] = rows(await t.execute(sql`SELECT * FROM fq_emoji WHERE id = ${itemId}`)); if (!e) throw err('اللغز مش موجود');
          let w = wrong3(e.wrong);
          if (!w.length) w = rows(await t.execute(sql`SELECT answer FROM fq_emoji WHERE id <> ${e.id} AND active ORDER BY (kind = ${e.kind}) DESC, random() LIMIT 3`)).map(r => r.answer);
          item = { clue: e.clue, answer: e.answer, kind: e.kind, src: e.kind, ...withOptions(e.answer, w) };
          await t.execute(sql`UPDATE fq_emoji SET used_count = used_count + 1, last_used_at = now() WHERE id = ${e.id}`);
        } else if (SONG_TYPES[type]) {
          const [s] = rows(await t.execute(sql`SELECT * FROM fq_songs WHERE id = ${itemId} AND status = 'ready'`)); if (!s) throw err('الأغنية مش جاهزة');
          const f = pubFiles(s.files);
          const need = type === 'rev' ? 'rev' : type === 'intro' ? 'intro' : type === 'complete' ? 'lead' : 'inst';
          if (!f[need]) throw err('مقطع هالأغنية مش جاهز');
          item = { title: s.title, artist: s.artist, files: f, src: s.artist };
          if (type === 'rev' || type === 'intro') { let w = wrong3(s.wrong); if (!w.length) w = await otherTitles(t, s.id); Object.assign(item, withOptions(s.title, w)); }
          if (type === 'karaoke') { item.lyrics = Array.isArray(s.lyrics) ? s.lyrics : []; item.karaokeStart = s.karaoke_start || 0; }
          await t.execute(sql`UPDATE fq_songs SET used_count = used_count + 1, last_used_at = now() WHERE id = ${s.id}`);
        } else if (type === 'duel') {
          const qs = rows(await t.execute(sql`SELECT * FROM fq_questions WHERE active AND jsonb_array_length(wrong) = 3 ORDER BY difficulty, random() LIMIT 9`));
          dq = qs.map(q => { const o = withOptions(q.answer, wrong3(q.wrong)); return { text: q.text, answer: q.answer, options: o.options }; });
          item = { title: 'مبارزة' };
        }
        if (!item.options && ['quiz', 'emoji', 'rev', 'intro'].includes(type)) mode = 'aloud';
        if (type === 'complete' || type === 'duel') mode = 'aloud';
        const showOpts = mode === 'app' || (!!body?.showOpts && (!!item.options || type === 'duel'));
        const resume = !!g.auto && g.phase === 'drawing';
        if (g.auto) await t.execute(sql`UPDATE bingo_games SET auto = false, next_auto_at = NULL WHERE id = ${gameId}`);
        const [r] = rows(await t.execute(sql`INSERT INTO fq_runs (game_id, type, item_id, item, mode, show_opts, dq, resume_auto, created_by)
          VALUES (${gameId}, ${type}, ${itemId}, ${JSON.stringify(item)}::jsonb, ${mode}, ${showOpts}, ${JSON.stringify(dq)}::jsonb, ${resume}, ${staffId}) RETURNING id`));
        return { runId: r.id };
      }
      case 'spin': {
        const n = run.type === 'duel' ? 2 : 1;
        const pool = rows(await t.execute(sql`SELECT player_id, name FROM bingo_players WHERE game_id = ${gameId}`));
        if (pool.length < n) throw err('ما في لاعبين كفاية بالقاعة');
        const pick = shuffle(pool).slice(0, n).map(p => ({ playerId: p.player_id, name: p.name }));
        await setRun([sql`people = ${JSON.stringify(pick)}::jsonb`, sql`stage = 'spun'`, sql`stage_at = now()`]);
        return { people: pick };
      }
      case 'live': {
        if (!['title', 'spun'].includes(run.stage)) throw err('الفقرة بلّشت');
        if ((run.type === 'karaoke' || run.type === 'duel') && !(run.people || []).length) throw err('اختار بالقرعة أول');
        await setRun([sql`stage = 'live'`, sql`stage_at = now()`, sql`t0 = ${new Date(Date.now() + LEAD_MS).toISOString()}::timestamptz`]);
        return { live: true };
      }
      case 'rateopen': {
        if (run.type !== 'karaoke' || run.stage !== 'live') throw err('التقييم بعد الغنا');
        await setRun([sql`stage = 'rating'`, sql`stage_at = now()`]);
        return { rating: true };
      }
      case 'reveal': {
        if (!['live', 'rating'].includes(run.stage)) throw err('الكشف بعد ما تبلّش الفقرة');
        await setRun([sql`stage = 'reveal'`, sql`stage_at = now()`]);
        return { revealed: true };
      }
      case 'point': case 'next': {
        if (run.type !== 'duel' || run.stage !== 'live') throw err('للمبارزة بس');
        const score = (run.score || [0, 0]).slice();
        if (action === 'point') { const i = Number(body?.i) === 1 ? 1 : 0; score[i]++;
          if (score[i] >= 3) { const p = (run.people || [])[i];
            await setRun([sql`score = ${JSON.stringify(score)}::jsonb`, sql`dqi = dqi + 1`, sql`stage = 'winner'`, sql`stage_at = now()`, sql`winner_player_id = ${p?.playerId ?? null}`, sql`winner_name = ${p?.name ?? null}`]);
            return { winner: p?.name };
          } }
        await setRun([sql`score = ${JSON.stringify(score)}::jsonb`, sql`dqi = dqi + 1`]);
        return { score };
      }
      case 'winner': {
        if (!['reveal', 'rating', 'live', 'winner'].includes(run.stage)) throw err('اكشف الجواب أول');
        const pid = Number(body?.playerId);
        const [p] = rows(await t.execute(sql`SELECT player_id, name FROM bingo_players WHERE game_id = ${gameId} AND player_id = ${pid}`));
        if (!p) throw err('اللاعب مش بهاللعبة');
        await setRun([sql`stage = 'winner'`, sql`stage_at = now()`, sql`winner_player_id = ${p.player_id}`, sql`winner_name = ${p.name}`]);
        return { winner: p.name };
      }
      case 'prize': {
        if (run.stage !== 'winner' || !run.winner_player_id) throw err('اختار الفائز أول');
        let prize: any = null;
        const prizeId = Number(body?.prizeId);
        if (prizeId > 0) { const [p] = rows(await t.execute(sql`SELECT id, kind, title, detail, value, valid_days, sponsor FROM bingo_prizes WHERE id = ${prizeId}`));
          if (p) prize = { id: p.id, kind: p.kind, title: p.title, detail: p.detail, value: p.value, validDays: p.valid_days, sponsor: p.sponsor }; }
        const text = str(body?.prizeText, 120);
        if (!prize && text) prize = { id: null, kind: 'drink', title: text, detail: '', value: null, validDays: 30, sponsor: '' };
        if (!prize) throw err('اختار الهدية');
        prize = { ...prize, detail: [prize.detail, 'هدية فقرة من البار'].filter(Boolean).join(' — ') };
        const vid = await issueFqVoucher(t, gameId, !!g.is_test, run.winner_player_id, prize, run.id);
        await setRun([sql`stage = 'prize'`, sql`stage_at = now()`, sql`prize = ${JSON.stringify(prize)}::jsonb`, sql`voucher_id = ${vid}`]);
        return { prize: prize.title };
      }
      case 'close': {
        await setRun([sql`ended_at = now()`]);
        if (run.resume_auto) {
          const [gg] = rows(await t.execute(sql`SELECT phase, settings FROM bingo_games WHERE id = ${gameId}`));
          if (gg?.phase === 'drawing') { const sec = Number(gg.settings?.autoSeconds) || 8;
            await t.execute(sql`UPDATE bingo_games SET auto = true, next_auto_at = now() + make_interval(secs => ${sec}) WHERE id = ${gameId}`); }
        }
        return { closed: true };
      }
      default: throw err('فعل غير معروف');
    }
  }).then(async (r: any) => { await bumpGame(db, gameId); touchBingo(gameId); return r; });
  return { result: out, state: await hostView(gameId) };
}

// ── اللاعب ──────────────────────────────────────────────
async function playerRun(t: any, runId: number, playerId: number) {
  const [r] = rows(await t.execute(sql`SELECT r.*, (SELECT 1 FROM bingo_players b WHERE b.game_id = r.game_id AND b.player_id = ${playerId}) AS joined
    FROM fq_runs r WHERE r.id = ${runId} AND r.ended_at IS NULL`));
  if (!r) throw err('الفقرة خلصت');
  if (!r.joined) throw err('لازم تكون داخل لعبة البنغو');
  return r;
}
export async function answer(playerId: number, body: any) {
  const db = db0(); const runId = Number(body?.runId);
  const r = await playerRun(db, runId, playerId);
  if (r.stage !== 'live' || r.mode !== 'app' || !r.item?.options) throw err('الجواب مش مفتوح هلّق');
  const now = Date.now(), t0 = ms(r.t0)!;
  if (now > t0 + LIVE_SEC * 1000 + 2500) throw err('خلص الوقت');
  const choice = Math.round(Number(body?.choice));
  if (!(choice >= 0 && choice < r.item.options.length)) throw err('اختيار مش صحيح');
  // لحظة الضغط بساعة الخادم (من الجوّال)، ضمن حدود: لا قبل البداية ولا بعد الوصول
  let press = Number(body?.pressAt); if (!Number.isFinite(press)) press = now;
  press = Math.min(now, Math.max(t0 + 250, press));
  const correct = choice === r.item.answerIdx;
  const [ins] = rows(await db.execute(sql`INSERT INTO fq_answers (run_id, player_id, choice, press_ms, correct) VALUES (${runId}, ${playerId}, ${choice}, ${Math.round(press - t0)}, ${correct})
    ON CONFLICT (run_id, player_id) DO NOTHING RETURNING run_id`));
  if (!ins) throw err('جاوبت قبل');
  await bumpGame(db, r.game_id); touchBingo(r.game_id);
  return { ok: true, ms: Math.round(press - t0) };
}
export async function rate(playerId: number, body: any) {
  const db = db0(); const runId = Number(body?.runId);
  const r = await playerRun(db, runId, playerId);
  if (r.stage !== 'rating') throw err('التقييم مش مفتوح');
  const stars = Math.min(5, Math.max(1, Math.round(Number(body?.stars) || 0)));
  if ((r.people || []).some((p: any) => p.playerId === playerId)) throw err('ما بتقدر تقيّم حالك');
  await db.execute(sql`INSERT INTO fq_answers (run_id, player_id, stars) VALUES (${runId}, ${playerId}, ${stars}) ON CONFLICT (run_id, player_id) DO UPDATE SET stars = EXCLUDED.stars`);
  await bumpGame(db, r.game_id); touchBingo(r.game_id);
  return { ok: true, stars };
}
export async function me(playerId: number, gameId: number) {
  const db = db0();
  const r = await activeRun(db, gameId); if (!r) return { runId: null };
  const [a] = rows(await db.execute(sql`SELECT choice, stars, press_ms, correct FROM fq_answers WHERE run_id = ${r.id} AND player_id = ${playerId}`));
  const rev = reached(r.stage, 'reveal');
  let voucher: any = null;
  if (r.winner_player_id === playerId && r.voucher_id) {
    const [v] = rows(await db.execute(sql`SELECT code, title FROM club_vouchers WHERE id = ${r.voucher_id}`)); if (v) voucher = { code: v.code, title: v.title };
  }
  return { runId: r.id, answered: a?.choice != null, choice: a?.choice ?? null, ms: a?.press_ms ?? null, correct: rev ? (a?.correct ?? null) : null,
    stars: a?.stars ?? null, won: r.winner_player_id === playerId, singer: (r.people || []).some((p: any) => p.playerId === playerId), voucher };
}
