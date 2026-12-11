// ══════════════════════════════════════════════════════
// 🤝 الأصحاب لا يتلاصقون (طلب المالك 2026-12-11) — منطقٌ نقيّ بلا DB
// ══════════════════════════════════════════════════════
// من هم الأصحاب:
//   • الدائمون: ≥٩ ظهوراً في آخر ٢٠ مباراة منتهية حضوريّة في مدينة الفعاليّة — كلّ اثنين منهم صاحبان.
//   • اللصيقان: معاً ≥٤ مرّات وفي ≥٨٠٪ من مباريات أقلّهما حضوراً.
//   • الجديدان معاً: حسابان بلا أيّ مباراة أُنشئا بفارق ≤١٠ دقائق.
//   • «لا يُفصلان» (استثناء المالك): يُعفيان من الفصل بينهما ويجلسان متجاورين.
// القاعدة: لا يتلاصق صاحبان (البُعد ١) إلّا مثبَّتَين في كرسيّيهما؛ ثمّ أبعد ما يمكن.
// والداخل يُقارَن بالجالسين وبمن حجز ولم يصل (lookAheadCost) — المستند:
// docs/superpowers/specs/2026-12-11-seat-companions-design.md
// ══════════════════════════════════════════════════════

import type { PlayerSeatData, PinnedSeat } from './types.js';
import { personKey, pairKey, circularDistance, normalizeSeatPhone } from './types.js';

export const COMPANION_DEFAULTS = {
  windowMatches: 20,
  regularMinApps: 9,
  closeMinTogether: 4,
  closeMinShare: 0.8,
  newWindowMin: 10,
};

export type CompanionKind = 'REGULAR' | 'CLOSE' | 'NEW_TOGETHER';
export const KIND_AR: Record<CompanionKind, string> = {
  REGULAR: 'دائمان',
  CLOSE: 'لصيقان',
  NEW_TOGETHER: 'جديدان معاً',
};

export interface CompanionIndex {
  regulars: Set<string>;            // personKey
  close: Set<string>;               // pairKey
  together: Set<string>;            // pairKey — الاستثناء: يجلسان متجاورين
  newAccounts: Map<string, number>; // personKey → وقت إنشاء الحساب (ms) لمن لا مباراة له
  newWindowMin: number;
  pairMembers: Set<string>;         // كلّ من له زوجٌ لصيق أو استثناء
  apps?: Map<string, number>;       // ظهورات آخر ٢٠ (للعرض)
}

type Who = { playerId?: number | null; phone?: string | null; name?: string };

export function emptyCompanionIndex(): CompanionIndex {
  return { regulars: new Set(), close: new Set(), together: new Set(), newAccounts: new Map(), newWindowMin: COMPANION_DEFAULTS.newWindowMin, pairMembers: new Set() };
}

/** يبني الفهرس من صفوف آخر المباريات + قواعد «لا يُفصلان» + الحسابات الجديدة */
export function buildCompanionIndex(input: {
  appearances: Array<{ matchId: number; playerId: number }>;
  together?: Array<[string, string]>;
  newAccounts?: Array<{ playerId: number; createdAtMs: number }>;
  opts?: Partial<typeof COMPANION_DEFAULTS>;
}): CompanionIndex {
  const o = { ...COMPANION_DEFAULTS, ...(input.opts || {}) };
  const idx = emptyCompanionIndex();
  idx.newWindowMin = o.newWindowMin;

  const byMatch = new Map<number, Set<number>>();
  for (const r of input.appearances) {
    if (!r.playerId) continue;
    if (!byMatch.has(r.matchId)) byMatch.set(r.matchId, new Set());
    byMatch.get(r.matchId)!.add(r.playerId);
  }
  const apps = new Map<number, number>();
  for (const set of byMatch.values()) for (const id of set) apps.set(id, (apps.get(id) || 0) + 1);
  idx.apps = new Map([...apps].map(([id, n]) => [`p${id}`, n]));
  for (const [id, n] of apps) if (n >= o.regularMinApps) idx.regulars.add(`p${id}`);

  const co = new Map<string, number>();
  for (const set of byMatch.values()) {
    const ids = [...set].filter(id => (apps.get(id) || 0) >= o.closeMinTogether).sort((a, b) => a - b);
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = `${ids[i]}|${ids[j]}`;
      co.set(k, (co.get(k) || 0) + 1);
    }
  }
  for (const [k, n] of co) {
    const [a, b] = k.split('|').map(Number);
    const fewer = Math.min(apps.get(a) || 0, apps.get(b) || 0);
    if (n >= o.closeMinTogether && fewer > 0 && n >= o.closeMinShare * fewer) {
      idx.close.add(pairKey(`p${a}`, `p${b}`));
      idx.pairMembers.add(`p${a}`); idx.pairMembers.add(`p${b}`);
    }
  }
  for (const [a, b] of input.together || []) {
    if (!a || !b || a === b) continue;
    idx.together.add(pairKey(a, b));
    idx.pairMembers.add(a); idx.pairMembers.add(b);
  }
  for (const n of input.newAccounts || []) if (n.playerId && Number.isFinite(n.createdAtMs)) idx.newAccounts.set(`p${n.playerId}`, n.createdAtMs);
  return idx;
}

export function isTogether(idx: CompanionIndex, a: Who, b: Who): boolean {
  const ka = personKey(a), kb = personKey(b);
  return ka !== kb && idx.together.has(pairKey(ka, kb));
}

/** نوع الصحبة بين اثنين (null = غريبان، أو زوج «لا يُفصلان») */
export function companionKind(idx: CompanionIndex, a: Who, b: Who): CompanionKind | null {
  const ka = personKey(a), kb = personKey(b);
  if (ka === kb) return null;
  const pk = pairKey(ka, kb);
  if (idx.together.has(pk)) return null;
  if (idx.close.has(pk)) return 'CLOSE';
  if (idx.regulars.has(ka) && idx.regulars.has(kb)) return 'REGULAR';
  const na = idx.newAccounts.get(ka), nb = idx.newAccounts.get(kb);
  if (na !== undefined && nb !== undefined && Math.abs(na - nb) <= idx.newWindowMin * 60_000) return 'NEW_TOGETHER';
  return null;
}

/** هل لهذا الشخص أيّ صلةٍ تجعل مكانه مهمّاً في الحساب المسبق؟ */
export function isRelated(idx: CompanionIndex, p: Who): boolean {
  const k = personKey(p);
  return idx.regulars.has(k) || idx.newAccounts.has(k) || idx.pairMembers.has(k);
}

function pinMatches(pin: PinnedSeat, p: Who): boolean {
  if (pin.playerId && p.playerId && String(pin.playerId) === String(p.playerId)) return true;
  const a = normalizeSeatPhone(pin.phone), b = normalizeSeatPhone(p.phone);
  if (a && b && a === b) return true;
  return !!(pin.playerName && p.name && pin.playerName.trim().toLowerCase() === p.name.trim().toLowerCase());
}
export function isPinnedAt(p: Who, seat: number, pins: PinnedSeat[] | undefined): boolean {
  return !!pins && pins.some(pin => pin.seatNumber === seat && pinMatches(pin, p));
}

const TOUCH_COST: Record<CompanionKind, number> = { REGULAR: 100, CLOSE: 120, NEW_TOGETHER: 120 };
const APART_COST = 50; // زوج «لا يُفصلان» وشريكه جالس بعيداً

/**
 * كلفة إجلاس player في seat: +100/120 لكلّ صاحبٍ ملاصق (إلّا مثبَّتَين في كرسيّيهما)،
 * و+50 إن كان شريك «لا يُفصلان» جالساً على غير الكرسيّ المجاور. near = أقرب صاحب.
 */
export function seatCompanionScore(
  idx: CompanionIndex, seat: number, player: Who,
  occupied: Map<number, PlayerSeatData | Who>, maxPlayers: number, pins?: PinnedSeat[],
): { cost: number; near: number; touching: Array<{ seat: number; kind: CompanionKind }> } {
  let cost = 0, near = Infinity;
  const touching: Array<{ seat: number; kind: CompanionKind }> = [];
  let selfPinned: boolean | null = null;
  for (const [s, q] of occupied) {
    if (s === seat) continue;
    const d = circularDistance(seat, s, maxPlayers);
    if (isTogether(idx, player, q)) { if (d !== 1) cost += APART_COST; continue; }
    const k = companionKind(idx, player, q);
    if (!k) continue;
    if (d < near) near = d;
    if (d === 1) {
      if (selfPinned === null) selfPinned = isPinnedAt(player, seat, pins);
      if (selfPinned && isPinnedAt(q, s, pins)) continue; // القالب أعلى سلطة
      cost += TOUCH_COST[k];
      touching.push({ seat: s, kind: k });
    }
  }
  return { cost, near, touching };
}

/**
 * كلفة المتوقَّعين (حجزوا ولم يصلوا) لو جلس الداخل في seat: يُوضعون افتراضياً
 * بجشع (الدائمون أوّلاً، ثلاث محاولات) ويُعاد أقلّ مجموع. لا يُحجز لهم شيء.
 */
export function lookAheadCost(
  idx: CompanionIndex, seat: number, player: Who,
  occupied: Map<number, PlayerSeatData | Who>, expected: Who[], free: number[],
  maxPlayers: number, pins?: PinnedSeat[], rnd: () => number = Math.random,
): number {
  if (!expected.length) return 0;
  const base = new Map<number, PlayerSeatData | Who>(occupied);
  base.set(seat, player);
  const freeLeft = free.filter(s => s !== seat);
  const order0 = [...expected].sort((a, b) => Number(idx.regulars.has(personKey(b))) - Number(idx.regulars.has(personKey(a))));
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const ord = r === 0 ? order0 : shuffleWith(order0, rnd);
    const sim = new Map(base);
    const left = new Set(freeLeft);
    let tot = 0;
    for (const e of ord) {
      let bc = Infinity, bs = -1, bn = -1;
      for (const q of left) {
        const z = seatCompanionScore(idx, q, e, sim, maxPlayers, pins);
        if (z.cost < bc || (z.cost === bc && z.near > bn)) { bc = z.cost; bs = q; bn = z.near; }
      }
      if (bs < 0) break;
      tot += bc; sim.set(bs, e); left.delete(bs);
      if (tot >= best) break;
    }
    if (tot < best) best = tot;
    if (best === 0) break;
  }
  return best;
}

/** أزواج الأصحاب المتلاصقون الآن في ترتيبٍ كامل (للّيدر والقياس) */
export function companionTouches(
  idx: CompanionIndex, bySeat: Map<number, PlayerSeatData | Who>, maxPlayers: number, pins?: PinnedSeat[],
): Array<{ a: number; b: number; kind: CompanionKind }> {
  const out: Array<{ a: number; b: number; kind: CompanionKind }> = [];
  for (const [s, p] of bySeat) {
    const right = s === maxPlayers ? 1 : s + 1;
    if (right === s) continue;
    const q = bySeat.get(right);
    if (!q) continue;
    const k = companionKind(idx, p, q);
    if (!k) continue;
    if (isPinnedAt(p, s, pins) && isPinnedAt(q, right, pins)) continue;
    out.push({ a: s, b: right, kind: k });
  }
  return out;
}

function shuffleWith<T>(arr: T[], rnd: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
