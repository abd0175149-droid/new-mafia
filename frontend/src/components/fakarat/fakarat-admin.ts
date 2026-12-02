'use client';
// 🎤 «بنك الفقرات» — أدوات لوحة التحكّم المشتركة: الطلب إلى /api/fakarat، والأنواع، والتسميات.
// يستعملها /admin/fakarat و«فقرات الليلة» داخل محرّر لعبة البنجو.

export const FK_API = process.env.NEXT_PUBLIC_API_URL || '';
const auth = () => ({ Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('token') : ''}` });

export async function fk<T = any>(path: string, method = 'GET', body?: any): Promise<T> {
  const r = await fetch(`${FK_API}/api/fakarat${path}`, {
    method, cache: 'no-store',
    headers: { ...auth(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'تعذّر الطلب');
  return d as T;
}

/** مسار ملف عامّ (/uploads/…) → رابط يعمل من الواجهة */
export const fileUrl = (p?: string | null) => (!p ? '' : /^https?:\/\//.test(p) ? p : `${FK_API}${p}`);

export interface FkCategory { id: number; name: string; sort: number; active: boolean; questions: number; emoji: number }
export interface FkQuestion { id: number; categoryId: number | null; text: string; answer: string; wrong: string[]; difficulty: number; reveal: string; active: boolean; usedCount: number; lastUsedAt: string | null }
export interface FkEmoji { id: number; categoryId: number | null; clue: string; answer: string; kind: string; wrong: string[]; difficulty: number; active: boolean; usedCount: number }
export type FkUseKey = 'rev' | 'intro' | 'complete' | 'karaoke';
export type FkUses = Partial<Record<FkUseKey, boolean>>;
export interface FkSong {
  id: number; title: string; artist: string; status: string; step: string; progress: number; paused: boolean; error: string;
  duration: number | null; tags: string[]; uses: FkUses; active: boolean; official: string; usedCount: number; hasLyrics: boolean; createdAt: string;
}
export interface FkLyric { s: number; e: number; t: string; c: number }
export interface FkSongFull extends FkSong {
  url: string; videoId: string | null; channel: string; hookStart: number | null; introStart: number | null; karaokeStart: number | null;
  files: Partial<Record<FkFileKey, string>>; lyrics: FkLyric[]; lyricsEdited: boolean; timings: Record<string, any>; wrong: string[];
}
export type FkFileKey = 'master' | 'rev' | 'ans' | 'intro' | 'lead' | 'inst';
export interface FkBank { categories: FkCategory[]; questions: FkQuestion[]; emoji: FkEmoji[]; songs: FkSong[]; tags: string[] }

export type FkType = 'quiz' | 'rev' | 'intro' | 'karaoke' | 'complete' | 'duel' | 'emoji';
/** جائزة مقترحة لكلّ نوع فقرة (من الكتالوج أو نصّ حرّ) */
export type FkPrize = { prizeId: number | null; prizeText: string };
export interface FkGameConfig { types: FkType[]; categoryIds: number[]; difficulty: [number, number]; songTags: string[]; emojiCategoryIds: number[]; prizes: Partial<Record<FkType, FkPrize>> }

export const TYPES: ReadonlyArray<readonly [FkType, string]> = [
  ['quiz', 'أسئلة'], ['rev', 'الأغنية بالعكس'], ['intro', 'خمّن من المقدّمة'], ['karaoke', 'كاريوكي'],
  ['complete', 'كمّل الكلمة'], ['duel', 'مبارزة'], ['emoji', 'إيموجي'],
];
export const USES: ReadonlyArray<readonly [FkUseKey, string]> = [['rev', 'بالعكس'], ['intro', 'المقدّمة'], ['complete', 'كمّل الكلمة'], ['karaoke', 'كاريوكي']];
export const DIFF: Record<number, string> = { 1: 'سهل', 2: 'متوسّط', 3: 'صعب' };
export const KINDS = ['أغنية', 'فيلم', 'مسلسل', 'غيره'] as const;

/** حالة الأغنية → [نصّ، لون] */
export const SONG_STATUS: Record<string, [string, 'ok' | 'warn' | 'danger' | 'info' | undefined]> = {
  queued: ['بالدور', 'info'], downloading: ['تنزيل', 'warn'], clipping: ['تقطيع', 'warn'], separating: ['فصل الصوت', 'warn'],
  transcribing: ['كتابة الكلمات', 'warn'], ready: ['جاهزة', 'ok'], failed: ['فشلت', 'danger'],
  reclip: ['إعادة تقطيع', 'warn'], relyrics: ['إعادة كتابة الكلمات', 'warn'],
};
export const songBusy = (s: { status: string }) => s.status !== 'ready' && s.status !== 'failed';

/** مطابقة بحث عربيّ: بلا تشكيل، والألف والياء والتاء المربوطة موحّدة */
export const norm = (s: string) => (s || '').toLowerCase()
  .replace(/[ً-ٰٟـ]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/\s+/g, ' ').trim();

/** ثوانٍ → د:ثث */
export const mmss = (sec?: number | null) => {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const m = Math.floor(sec / 60); const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};
