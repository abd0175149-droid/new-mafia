// ══════════════════════════════════════════════════════
// 🎱 قواعد البنجو الصافية — بلا قاعدة بيانات ولا شبكة (تُختبر وحدها: scripts/test-bingo.ts)
//
// • الورقة ٥×٥، الأعمدة B I N G O من اليسار: B ١–١٥، I ١٦–٣٠، N ٣١–٤٥، G ٤٦–٦٠، O ٦١–٧٥.
//   الخانة الوسطى (الفهرس ١٢) مجّانيّة وقيمتها ٠. الفهرس = صفّ×٥ + عمود.
// • الفوز يُحسب من تعليمات اللاعب نفسه (قرار المالك: التعليم بيد الضيف، والتوهّج مساعدة فقط).
// • الفائز بلحظة الضغط لا بلحظة وصول الطلب (قرار المالك 2026-11-29): الجوّال يقيس فرق ساعته
//   عن الخادم ويرسل لحظة ضغطه بساعة الخادم، والخادم يقبلها ضمن حدود تمنع التلاعب:
//     – لا قبل ظهور الرقم الذي أكمل النمط (+ زمن ردّ إنسانيّ أدنى)،
//     – ولا بعد وصول الطلب،
//     – ولا أبكر من وصول الطلب بأكثر من زمن الشبكة المقيس + هامش إعادة المحاولة.
// ══════════════════════════════════════════════════════

import { randomInt } from 'crypto';

export const FREE = 12;
export const COLS = ['B', 'I', 'N', 'G', 'O'] as const;
export const letterOf = (n: number) => COLS[Math.min(4, Math.max(0, Math.floor((n - 1) / 15)))];

// ── الأنماط ─────────────────────────────────────────────
export const PATTERNS = ['line', 'two_lines', 'corners', 'x', 'frame', 'full'] as const;
export type Pattern = typeof PATTERNS[number];
export const PATTERN_LABEL: Record<Pattern, string> = {
  line: 'عمود', two_lines: 'عمودان', corners: 'الزوايا الأربع', x: 'شكل X', frame: 'الإطار', full: 'ورقة كاملة',
};

const ROWS = [0, 1, 2, 3, 4].map(r => [0, 1, 2, 3, 4].map(c => r * 5 + c));
const COLUMNS = [0, 1, 2, 3, 4].map(c => [0, 1, 2, 3, 4].map(r => r * 5 + c));
const DIAG1 = [0, 6, 12, 18, 24], DIAG2 = [4, 8, 12, 16, 20];
// قرار المالك 2026-11-30: «الخطّ» في البنجو عمودٌ رأسيّ فقط — لا صفّ أفقيّ ولا قطر.
// القطر لا يُحسب إلّا في نمط «شكل X» (القطران معاً).
export const LINES: number[][] = COLUMNS;
const CORNERS = [0, 4, 20, 24];
const XCELLS = [...new Set([...DIAG1, ...DIAG2])];
const FRAME = [...new Set([...ROWS[0], ...ROWS[4], ...COLUMNS[0], ...COLUMNS[4]])];
const ALL = Array.from({ length: 25 }, (_, i) => i);

/** كلّ مجموعات الخانات التي تحقّق النمط */
export function candidateSets(p: Pattern): number[][] {
  switch (p) {
    case 'line': return LINES;
    case 'two_lines': {
      const out: number[][] = [];
      for (let i = 0; i < LINES.length; i++) for (let j = i + 1; j < LINES.length; j++) out.push([...new Set([...LINES[i], ...LINES[j]])]);
      return out;
    }
    case 'corners': return [CORNERS];
    case 'x': return [XCELLS];
    case 'frame': return [FRAME];
    case 'full': return [ALL];
  }
}

// ── الورقة ──────────────────────────────────────────────
/** ورقة جديدة: خمسة أرقام بلا تكرار من مدى كلّ عمود، مرتّبة تصاعديّاً في العمود، والوسط ٠ */
export function newGrid(rnd: (n: number) => number = randomInt): number[] {
  const g = new Array<number>(25).fill(0);
  for (let c = 0; c < 5; c++) {
    const pool = Array.from({ length: 15 }, (_, i) => c * 15 + i + 1);
    const pick: number[] = [];
    for (let k = 0; k < 5; k++) pick.push(pool.splice(rnd(pool.length), 1)[0]);
    pick.sort((a, b) => a - b);
    for (let r = 0; r < 5; r++) g[r * 5 + c] = pick[r];
  }
  g[FREE] = 0;
  return g;
}
export const gridKey = (g: number[]) => g.join(',');

export function validGrid(g: unknown): g is number[] {
  if (!Array.isArray(g) || g.length !== 25) return false;
  const seen = new Set<number>();
  for (let i = 0; i < 25; i++) {
    const n = g[i];
    if (i === FREE) { if (n !== 0) return false; continue; }
    const c = i % 5;
    if (!Number.isInteger(n) || n < c * 15 + 1 || n > c * 15 + 15 || seen.has(n)) return false;
    seen.add(n);
  }
  return true;
}

/**
 * كم ينقص الورقة لتكمل النمط بالأرقام المسحوبة (بلا نظر إلى تعليم اللاعب — تعليمه في جوّاله):
 * left = أقلّ عدد خانات ناقصة، need = الأرقام التي تكمل أقرب صيغة (أيّها يكفي حين left = 1)
 */
export function nearness(grid: number[], drawn: Set<number>, p: Pattern): { left: number; need: number[] } {
  let left = Infinity; const need = new Set<number>();
  for (const set of candidateSets(p)) {
    const miss = set.filter(i => i !== FREE && !drawn.has(grid[i])).map(i => grid[i]);
    if (miss.length < left) { left = miss.length; need.clear(); }
    if (miss.length === left) for (const n of miss) need.add(n);
  }
  return { left: Number.isFinite(left) ? left : 25, need: [...need].sort((a, b) => a - b) };
}

/** الضغطات الصحيحة القريبة من الأولى (ضمن tieMs) — تُعرض على الليدر ليحسم: الأوّل وحده أم أكثر من فائز */
export function closeClaims<T extends WindowClaim>(ranked: T[], tieMs: number): T[] {
  if (!ranked.length) return [];
  if (!(tieMs > 0)) return [ranked[0]];
  return ranked.filter(c => c.pressAt - ranked[0].pressAt <= tieMs);
}

/** أوراقٌ مقترحة يختار اللاعب منها واحدة (مختلفة فيما بينها) */
export function offerGrids(count: number, rnd: (n: number) => number = randomInt): number[][] {
  const out: number[][] = [], seen = new Set<string>();
  for (let k = 0; out.length < count && k < count * 20; k++) { const g = newGrid(rnd); if (!seen.has(gridKey(g))) { seen.add(gridKey(g)); out.push(g); } }
  return out;
}

/** رقم عشوائيّ لم يُسحب بعد (null إن نفدت الأرقام) */
export function nextNumber(drawn: Iterable<number>, max = 75, rnd: (n: number) => number = randomInt): number | null {
  const used = new Set(drawn);
  const left: number[] = [];
  for (let n = 1; n <= max; n++) if (!used.has(n)) left.push(n);
  return left.length ? left[rnd(left.length)] : null;
}

// ── الفحص ───────────────────────────────────────────────
/**
 * أبكر لحظة اكتمل فيها النمط بتعليمات اللاعب.
 * @param grid الورقة
 * @param marks الأرقام التي علّمها (يُتجاهل ما ليس في الورقة)
 * @param revealAt متى ظهر كلّ رقم مسحوب (ms بساعة الخادم) — غير المسحوب أو الذي لم يظهر بعد غائب
 * @returns الخانات المستعملة ولحظة اكتمالها، أو null إن لم يكتمل النمط
 */
export function completion(grid: number[], marks: Iterable<number>, revealAt: Map<number, number>, p: Pattern):
  { cells: number[]; at: number } | null {
  const marked = new Set(marks);
  const at = (idx: number): number | null => {
    if (idx === FREE) return -Infinity;
    const n = grid[idx];
    if (!marked.has(n)) return null;
    const t = revealAt.get(n);
    return t === undefined ? null : t;
  };
  let best: { cells: number[]; at: number } | null = null;
  for (const set of candidateSets(p)) {
    let mx = -Infinity, ok = true;
    for (const idx of set) { const t = at(idx); if (t === null) { ok = false; break; } if (t > mx) mx = t; }
    if (ok && (!best || mx < best.at)) best = { cells: set, at: mx };
  }
  return best;
}

// ── لحظة الضغط ─────────────────────────────────────────
export const MIN_REACT_MS = 150;     // أسرع ردّ إنسانيّ يُقبل بعد ظهور الرقم
export const MAX_RTT_MS = 2000;      // زمن الشبكة الذي يصدّقه الخادم من الجوّال، لا أكثر
export const RETRY_GRACE_MS = 3000;  // هامش إعادة المحاولة بعد انقطاع قصير (٥٠٢ من النفق)

export interface PressInput {
  /** لحظة الضغط كما يرسلها الجوّال، بساعة الخادم (ms) — قد تغيب أو تفسد */
  pressAt: number | null | undefined;
  /** لحظة وصول الطلب إلى الخادم (ms) */
  arrival: number;
  /** زمن الذهاب والإياب الذي قاسه الجوّال (ms) */
  rtt: number | null | undefined;
  /** لحظة اكتمال النمط (ظهور آخر رقم فيه) */
  completeAt: number;
}
export interface PressResult { at: number; clamped: '' | 'early' | 'future' | 'stale' | 'missing' }

export function effectivePress(x: PressInput): PressResult {
  const rtt = Math.min(MAX_RTT_MS, Math.max(0, Number.isFinite(Number(x.rtt)) ? Number(x.rtt) : MAX_RTT_MS));
  const floorReact = x.completeAt + MIN_REACT_MS;
  const floorStale = x.arrival - (rtt + RETRY_GRACE_MS);
  const lo = Math.min(x.arrival, Math.max(floorReact, floorStale));
  const raw = Number(x.pressAt);
  if (!Number.isFinite(raw) || raw <= 0) return { at: Math.max(lo, x.arrival - rtt / 2), clamped: 'missing' };
  if (raw > x.arrival) return { at: x.arrival, clamped: 'future' };
  if (raw < lo) return { at: lo, clamped: raw < floorReact ? 'early' : 'stale' };
  return { at: raw, clamped: '' };
}

// ── الحسم ───────────────────────────────────────────────
export interface WindowClaim { id: number; valid: boolean; pressAt: number; arrival: number }
/** الأسرع ضغطاً يفوز؛ التعادل بالجزء من الألف يحسمه الأسبق وصولاً ثمّ الأقدم رقماً */
export function rankClaims<T extends WindowClaim>(claims: T[]): T[] {
  return claims.filter(c => c.valid).sort((a, b) => (a.pressAt - b.pressAt) || (a.arrival - b.arrival) || (a.id - b.id));
}

// ── رموز ────────────────────────────────────────────────
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function voucherCode(len = 8): string {
  let s = ''; for (let i = 0; i < len; i++) s += CODE_ABC[randomInt(CODE_ABC.length)]; return s;
}
export const hallCode = () => String(randomInt(1000, 10000));
export const runId = () => Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);

// ── الإعدادات الافتراضيّة ───────────────────────────────
export interface BingoSettings {
  drawMode: 'press' | 'auto';
  autoSeconds: number;
  claimWindowSec: number;
  revealDelayMs: number;
  joinUntilDraw: number;
  glowDelaySec: number;
  maxStrikes: number;
  lockSec: number;
  cardsPerPlayer: number;
  countdownSec: number;
  requireCode: boolean;
  /** كم ورقة تُعرض على اللاعب ليختار منها قبل التوزيع (١ = بلا اختيار) */
  cardChoices: number;
  /** ضغطتان صحيحتان بينهما أقلّ من هذا (مللي ث) تُعرضان على الليدر ليحسم؛ ٠ = الأوّل دائماً */
  tieMs: number;
}
export const DEFAULT_SETTINGS: BingoSettings = {
  drawMode: 'press', autoSeconds: 8, claimWindowSec: 20, revealDelayMs: 1500, joinUntilDraw: 3,
  glowDelaySec: 5, maxStrikes: 3, lockSec: 30, cardsPerPlayer: 1, countdownSec: 3, requireCode: true, cardChoices: 4, tieMs: 1000,
};
const clampInt = (v: any, lo: number, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export function cleanSettings(s: any): BingoSettings {
  const d = DEFAULT_SETTINGS; s = s && typeof s === 'object' ? s : {};
  return {
    drawMode: s.drawMode === 'auto' ? 'auto' : 'press',
    autoSeconds: clampInt(s.autoSeconds, 4, 60, d.autoSeconds),
    claimWindowSec: clampInt(s.claimWindowSec, 5, 60, d.claimWindowSec),
    revealDelayMs: clampInt(s.revealDelayMs, 500, 4000, d.revealDelayMs),
    joinUntilDraw: clampInt(s.joinUntilDraw, 0, 20, d.joinUntilDraw),
    glowDelaySec: clampInt(s.glowDelaySec, 0, 30, d.glowDelaySec),
    maxStrikes: clampInt(s.maxStrikes, 1, 10, d.maxStrikes),
    lockSec: clampInt(s.lockSec, 0, 600, d.lockSec),
    cardsPerPlayer: clampInt(s.cardsPerPlayer, 1, 3, d.cardsPerPlayer),
    countdownSec: clampInt(s.countdownSec, 0, 10, d.countdownSec),
    requireCode: s.requireCode !== false,
    cardChoices: clampInt(s.cardChoices, 1, 6, d.cardChoices),
    tieMs: clampInt(s.tieMs, 0, 5000, d.tieMs),
  };
}

export interface Stage { pattern: Pattern; prizeId: number | null; prizeText: string; newCard: boolean; label: string }
export function cleanStages(a: any): Stage[] {
  const arr = Array.isArray(a) ? a : [];
  const out: Stage[] = [];
  for (const x of arr.slice(0, 20)) {
    const pattern: Pattern = (PATTERNS as readonly string[]).includes(x?.pattern) ? x.pattern : 'line';
    const pid = Number(x?.prizeId);
    out.push({
      pattern,
      prizeId: Number.isInteger(pid) && pid > 0 ? pid : null,
      prizeText: String(x?.prizeText ?? '').trim().slice(0, 120),
      newCard: out.length === 0 ? true : !!x?.newCard,
      label: String(x?.label ?? '').trim().slice(0, 60),
    });
  }
  if (!out.length) out.push({ pattern: 'line', prizeId: null, prizeText: '', newCard: true, label: '' });
  return out;
}
