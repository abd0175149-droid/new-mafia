'use client';
// 🎱 أدوات البنجو المشتركة في الواجهة: الطلبات، الرموز، معرّف الجهاز، وساعة الخادم.
//
// ⏱️ الفائز بلحظة الضغط (قرار المالك 2026-11-29): الجوّال يسأل الخادم عن ساعته عدّة مرّات،
//    ويأخذ أقصر رحلة ذهاب وإياب، فيعرف فرق ساعته عن ساعة الخادم بدقّة نصف تلك الرحلة.
//    ثمّ يرسل لحظة ضغطه «بينجو!» بساعة الخادم، والخادم يقارن لحظات الضغط لا لحظات الوصول.
//    نستعمل performance.now() (ساعة لا تتغيّر لو عدّل أحدٌ ساعة جوّاله أثناء اللعب).
import { getDeviceId } from '@/lib/deviceId';

export const API = process.env.NEXT_PUBLIC_API_URL || '';
export const LET = (n: number) => (n <= 15 ? 'B' : n <= 30 ? 'I' : n <= 45 ? 'N' : n <= 60 ? 'G' : 'O');
export const AR = (v: number | string) => String(v).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
export const FREE = 12;

export const playerToken = () => { try { return localStorage.getItem('mafia_player_token') || ''; } catch { return ''; } };
export const staffToken = () => { try { return localStorage.getItem('token') || localStorage.getItem('leader_token') || ''; } catch { return ''; } };
export const staffUser = () => { try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch { return null; } };
export const deviceId = () => getDeviceId();

export class ApiError extends Error { constructor(msg: string, public status: number, public code = '') { super(msg); } }
export async function api<T = any>(path: string, opts: { method?: string; body?: any; as?: 'player' | 'staff' | 'none'; signal?: AbortSignal } = {}): Promise<T> {
  const h: Record<string, string> = {};
  const tok = opts.as === 'staff' ? staffToken() : opts.as === 'player' ? playerToken() : '';
  if (tok) h.Authorization = `Bearer ${tok}`;
  if (opts.body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(`${API}/api/bingo${path}`, {
    method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers: h, cache: 'no-store',
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, signal: opts.signal,
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(b?.error || (r.status === 502 ? 'الشبكة متقطّعة، نحاول مجدّداً' : 'تعذّر الطلب'), r.status, b?.code || '');
  return b as T;
}

// ── ساعة الخادم ─────────────────────────────────────────
const mono = () => (typeof performance !== 'undefined' ? performance.timeOrigin + performance.now() : Date.now());
const CLOCK = { offset: 0, rtt: Infinity, at: 0, busy: false as boolean };
/** لحظة الآن بساعة الخادم (ms) */
export const serverNow = () => mono() + CLOCK.offset;
export const clockInfo = () => ({ offset: Math.round(CLOCK.offset), rtt: Number.isFinite(CLOCK.rtt) ? Math.round(CLOCK.rtt) : null, at: CLOCK.at });

async function sample(): Promise<{ off: number; rtt: number } | null> {
  const t0 = mono();
  try {
    const r = await fetch(`${API}/api/bingo/time?_=${Math.random()}`, { cache: 'no-store' });
    const t1 = mono();
    if (!r.ok) return null;
    const { now } = await r.json();
    if (typeof now !== 'number') return null;
    return { off: now - (t0 + t1) / 2, rtt: t1 - t0 };
  } catch { return null; }
}
/** يأخذ عدّة عيّنات ويحتفظ بأقصر رحلة (أدقّها). تُعاد كلّ دقيقة وعند رجوع الصفحة للواجهة */
export async function syncClock(n = 6) {
  if (CLOCK.busy) return clockInfo();
  CLOCK.busy = true;
  try {
    let best: { off: number; rtt: number } | null = null;
    for (let i = 0; i < n; i++) {
      const s = await sample();
      if (s && (!best || s.rtt < best.rtt)) best = s;
      await new Promise(r => setTimeout(r, 120));
    }
    // عيّنة اليوم أدقّ من القديمة إن كانت رحلتها أقصر، أو إن مرّ وقتٌ طويل
    if (best && (CLOCK.at <= 1 || best.rtt <= CLOCK.rtt * 1.5 || Date.now() - CLOCK.at > 120_000)) {
      CLOCK.offset = best.off; CLOCK.rtt = best.rtt; CLOCK.at = Date.now();
    }
  } finally { CLOCK.busy = false; }
  return clockInfo();
}
/** تقدير أوّليّ من حقل now في أيّ ردّ، يُستعمل حتّى تكتمل المزامنة الدقيقة */
export function roughClock(now: number, t0: number, t1: number) {
  if (CLOCK.at > 1) return; // المزامنة الدقيقة تمّت
  const rtt = t1 - t0;
  if (rtt < CLOCK.rtt) { CLOCK.offset = now - (t0 + t1) / 2; CLOCK.rtt = rtt; CLOCK.at = 1; }
}
export const monoNow = mono;

// ── أنماط الفوز (للأيقونات الصغيرة) ─────────────────────
const ROWS = [0, 1, 2, 3, 4].map(r => [0, 1, 2, 3, 4].map(c => r * 5 + c));
const COLS = [0, 1, 2, 3, 4].map(c => [0, 1, 2, 3, 4].map(r => r * 5 + c));
// الخطّ في البنجو عمودٌ رأسيّ فقط (قرار المالك 2026-11-30)
export const PATTERN_ICON: Record<string, number[]> = {
  line: COLS[1], two_lines: [...COLS[1], ...COLS[3]], corners: [0, 4, 20, 24],
  x: [0, 6, 12, 18, 24, 4, 8, 16, 20], frame: [...ROWS[0], ...ROWS[4], 5, 10, 15, 9, 14, 19], full: Array.from({ length: 25 }, (_, i) => i),
};
export const PATTERN_HINT: Record<string, string> = {
  line: 'أيّ عمود كامل من أعلى الورقة إلى أسفلها', two_lines: 'أيّ عمودين كاملين في الورقة نفسها', corners: 'الخانات الأربع في الأطراف',
  x: 'القطران معاً', frame: 'الحافّة كلّها', full: 'كلّ خانات الورقة',
};
export const PRIZE_ICON: Record<string, string> = { entry: '🎟️', drink: '🥤', discount: '💸', gift: '🎁' };

// ── الأنواع ─────────────────────────────────────────────
export interface LiveStage { i: number; pattern: string; patternLabel: string; label: string; newCard: boolean; prize: { kind: string; title: string; sponsor: string } | null }
export interface LiveGame {
  id: number; title: string; theme: 'club' | 'launch'; status: string; phase: string; phaseAt: number; seq: number; run: string;
  stageIdx: number; dealNo: number; stages: LiveStage[]; auto: boolean; windowClosesAt: number | null; isTest: boolean; hallCode: string | null;
  settings: { claimWindowSec: number; glowDelaySec: number; countdownSec: number; joinUntilDraw: number; revealDelayMs: number; drawMode: string; autoSeconds: number };
  /** 🔊 مصدر صوت الفقرات: src = شاشة العرض أو جوّال الليدر · dev = الشاشة اللي عليها الصوت · tvReady = متّصلة وصوتها مفعّل */
  sound?: { src: 'tv' | 'leader'; dev: string | null; tvReady: boolean; tvSeen: boolean; cmd: { k: 'test' | 'hush'; at: number } | null };
}
export interface LiveWinner {
  stage: number; name: string; cardNo: number; grid: number[] | null; cells: number[]; afterMs: number | null; prize: string | null;
  /** win | consolation — how: first | shared | draw | leader — pool: أسماء من دخلوا القرعة */
  kind?: string; how?: string; shareOf?: number; pool?: string[] | null;
}
export interface LiveState {
  now: number; game: LiveGame | null; draws: { n: number; at: number; s: number }[]; joined: number; cards: number; pending: number; names: string[]; winners: LiveWinner[];
  /** الفقرة الشغّالة بين الأرقام (fakarat) أو null */
  interlude?: import('../fakarat/fakarat-client').Interlude | null;
}
