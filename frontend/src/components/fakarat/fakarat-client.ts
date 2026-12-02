// 🎤 الفقرات — أنواع الحالة الحيّة ونداءات /api/fakarat (الليدر واللاعب)
import { API, playerToken, staffToken, ApiError } from '../bingo/bingo-client';

export type FqType = 'quiz' | 'rev' | 'intro' | 'karaoke' | 'complete' | 'duel' | 'emoji';
export type FqStage = 'title' | 'spun' | 'live' | 'rating' | 'reveal' | 'winner' | 'prize';
export interface LyricLine { s: number; e: number; t: string; c?: number }
/** ما تراه الشاشة والجوّالات ومصدر الصوت (شاشة العرض أو جوّال الليدر) */
export interface Interlude {
  id: number; type: FqType; mode: 'app' | 'aloud'; showOpts: boolean; stage: FqStage; stageAt: number | null; t0: number | null; liveSec: number;
  item: { kind?: string | null; src?: string; text?: string; clue?: string; answer?: string; reveal?: string; artist?: string; title?: string;
    lyrics?: LyricLine[]; karaokeStart?: number; options?: string[]; answerIdx?: number };
  dq: { text: string; options: string[] | null } | null;
  people: string[]; score: [number, number]; answers: number; ratings: { n: number; avg: number };
  winner: string | null; prize: string | null; audio: { url: string; at: number | null; offset: number } | null;
  /** مصدر الصوت بيحمّله قبل «ابدأ» (موسيقى الكاريوكي ومقاطع التخمين) */
  preload?: string | null;
}

export const TYPE_LABEL: Record<FqType, string> = {
  quiz: 'أسئلة', rev: 'الأغنية بالعكس', intro: 'خمّن من المقدّمة', karaoke: 'كاريوكي', complete: 'كمّل الكلمة', duel: 'مبارزة', emoji: 'إيموجي',
};
export const OPT_TYPES: FqType[] = ['quiz', 'emoji', 'rev', 'intro', 'duel'];
export const LETTERS = ['أ', 'ب', 'ج', 'د'];

export async function fq<T = any>(path: string, opts: { method?: string; body?: any; as?: 'player' | 'staff' } = {}): Promise<T> {
  const h: Record<string, string> = {};
  const tok = opts.as === 'player' ? playerToken() : staffToken();
  if (tok) h.Authorization = `Bearer ${tok}`;
  if (opts.body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(`${API}/api/fakarat${path}`, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers: h, cache: 'no-store',
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(b?.error || 'تعذّر الطلب', r.status);
  return b as T;
}

/** مكان الكلمات بالكاريوكي: الثانية الحاليّة من الأغنية حسب لحظة البداية المشتركة */
export const songSec = (iv: Interlude, now: number) => (iv.t0 ? (now - iv.t0) / 1000 + (iv.item.karaokeStart || 0) : 0);
export const secsLeft = (iv: Interlude, now: number) => (iv.t0 ? Math.max(0, Math.ceil(iv.liveSec - (now - iv.t0) / 1000)) : iv.liveSec);
export const AR = (v: number | string) => String(v).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
export const API_BASE = API;
