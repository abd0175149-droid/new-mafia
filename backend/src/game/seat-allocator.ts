// ══════════════════════════════════════════════════════
// 🪑 خوارزمية التوزيع التلقائي للمقاعد (Seat Allocator)
// المقاعد مرتبة على شكل مربع دائري: N مجاور لـ 1
// يدعم: النظام القديم + المحرك الذكي الجديد
// ══════════════════════════════════════════════════════

import { allocateSeatWithConstraints } from './seating/engine.js';
import type { PlayerSeatData, SeatingConfig, EvaluationContext, PinnedSeat } from './seating/types.js';

// ── الواجهات القديمة (Backward-compatible) ──────────
export interface SeatConstraints {
  genderSeparation: boolean;       // فصل الجنسين (ذكر لا يجلس بجانب أنثى)
  noAdjacentPairs: Array<{         // أزواج لا يجلسون بجانب بعض
    player1Phone: string;
    player1Name: string;
    player2Phone: string;
    player2Name: string;
    minDistance?: number | null; // مقاعدٌ بينهما لهذا الزوج وحده (blocked_pairs.min_distance)
  }>;
  // ── إعدادات المحرك الذكي (اختياري) ──
  engineEnabled?: boolean;
  strictness?: 'strict' | 'relaxed';
  constraints?: Array<{
    type: string;
    enabled: boolean;
    priority: number;
    params: Record<string, any>;
  }>;
}

export interface SeatPlayer {
  physicalId: number;
  phone: string | null;
  gender: string | null;
  seatHeld?: boolean;
  // ── بيانات إضافية للمحرك الذكي ──
  playerId?: number | null;
  name?: string;
  totalMatches?: number;
  activityCount?: number;
  rankRR?: number;
  rankTier?: string;
  hasPenalty?: boolean;
  genderConstraint?: string;
  /** 📸 لا يقبل التصوير */
  noPhoto?: boolean;
}

export interface AllocateParams {
  maxPlayers: number;
  players: SeatPlayer[];
  constraints: SeatConstraints | null;
  newPlayer: { phone: string; gender: string; playerId?: number | null; name?: string; totalMatches?: number; activityCount?: number; rankRR?: number; rankTier?: string; genderConstraint?: string; noPhoto?: boolean };
  preferredSeat?: number;
  // ── سياق المحرك الذكي ──
  penaltyNeighborHistory?: Map<string, number>;
  sessionId?: number;
  // ── بيانات القالب ──
  pinnedSeats?: PinnedSeat[];
  reservedTailSeats?: number;
  doorSeats?: number[];
  // ── قرارات المالك المقفلة ──
  /** 🤝 أوزان التقارب (الوصول المتزامن أثقلها) — يقرؤها SOCIAL_AFFINITY_SEPARATION */
  affinityPairs?: Map<string, number>;
  /** 🎲 كسر التعادل بالتباعد عن هذه المقاعد بدل «الأصغر رقماً» */
  spreadFromSeats?: number[];
  /** 👁️ للمتفرّج: يُفضَّل الذيل والأبعد عن الأحياء */
  preferTailSeats?: boolean;
  /** 📸 زاوية بلا تصوير — حين تُضبط يعمل المحرّك الذكيّ ولو بلا قيود */
  photoZone?: { anchor: number; pending: number };
  /** 🔒 كراسٍ أغلقها الليدر — تُستبعد في المحرّكَين (seat-locks.ts) */
  closedSeats?: number[];
  /** 🔒 مكافأة كراسٍ بعينها (المتفرّج ⟵ مقاعد الدفعات غير المفتوحة) */
  seatBonus?: Record<number, number>;
  /** 🤝 الأصحاب لا يتلاصقون (companions.ts) — حين يُضبط يعمل المحرّك الذكيّ دائماً */
  companions?: EvaluationContext['companions'];
}

// ── دالة الجوار الدائري (مربع) ──
function getAdjacentSeats(seat: number, maxPlayers: number): number[] {
  if (maxPlayers <= 1) return [];
  const left = seat === 1 ? maxPlayers : seat - 1;
  const right = seat === maxPlayers ? 1 : seat + 1;
  return [left, right];
}

// ── خلط عشوائي (Fisher-Yates) ──
function shuffle<T>(arr: T[]): T[] {
  const result = [...arr];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * تخصيص مقعد للاعب بشكل تلقائي مع مراعاة القيود.
 * يدعم: الوضع القديم + المحرك الذكي الجديد
 */
export function allocateSeat(params: AllocateParams): { seat: number; constraintViolation: boolean; violations?: string[] } {
  const { maxPlayers, players, constraints, newPlayer, preferredSeat } = params;

  // ═══ المحرك الذكي الجديد ═══
  // يُفعَّل إذا: engineEnabled = true أو توفرت بيانات إضافية أو وجود مقاعد مثبتة في التمبلت
  const useNewEngine = constraints?.engineEnabled ||
    (constraints?.constraints && constraints.constraints.length > 0) ||
    params.penaltyNeighborHistory ||
    (params.pinnedSeats && params.pinnedSeats.length > 0) ||
    (params.doorSeats && params.doorSeats.length > 0) ||
    !!params.photoZone ||
    !!params.companions;

  if (useNewEngine) {
    // تحويل بيانات اللاعبين للصيغة الجديدة
    const occupiedSeats = new Map<number, PlayerSeatData>();
    for (const p of players) {
      occupiedSeats.set(p.physicalId, {
        playerId: p.playerId ?? null,
        phone: p.phone || '',
        name: p.name || `لاعب #${p.physicalId}`,
        gender: p.gender || 'MALE',
        totalMatches: p.totalMatches ?? 0,
        activityCount: p.activityCount ?? 0,
        rankRR: p.rankRR ?? 0,
        rankTier: p.rankTier || 'INFORMANT',
        hasPenalty: p.hasPenalty,
        physicalId: p.physicalId,
        seatHeld: p.seatHeld,
        genderConstraint: p.genderConstraint || 'NONE',
        noPhoto: p.noPhoto === true,
      });
    }

    const newPlayerData: PlayerSeatData = {
      playerId: newPlayer.playerId ?? null,
      phone: newPlayer.phone || '',
      name: newPlayer.name || 'لاعب جديد',
      gender: newPlayer.gender || 'MALE',
      totalMatches: newPlayer.totalMatches ?? 0,
      activityCount: newPlayer.activityCount ?? 0,
      rankRR: newPlayer.rankRR ?? 0,
      rankTier: newPlayer.rankTier || 'INFORMANT',
      genderConstraint: newPlayer.genderConstraint || 'NONE',
      noPhoto: newPlayer.noPhoto === true,
    };

    const seatingConfig: SeatingConfig = {
      engineEnabled: constraints?.engineEnabled,
      strictness: constraints?.strictness || 'relaxed',
      constraints: constraints?.constraints,
      genderSeparation: constraints?.genderSeparation,
      noAdjacentPairs: constraints?.noAdjacentPairs,
    };

    const context: EvaluationContext = {
      maxPlayers,
      sessionId: params.sessionId,
      penaltyNeighborHistory: params.penaltyNeighborHistory || new Map(),
      constraintParams: {},
      pinnedSeats: params.pinnedSeats || [],
      reservedTailSeats: params.reservedTailSeats ?? 0,
      doorSeats: params.doorSeats || [],
      affinityPairs: params.affinityPairs,
      spreadFromSeats: params.spreadFromSeats,
      preferTailSeats: params.preferTailSeats,
      photoZone: params.photoZone,
      closedSeats: params.closedSeats,
      seatBonus: params.seatBonus,
      companions: params.companions,
    };

    const result = allocateSeatWithConstraints({
      maxPlayers,
      occupiedSeats,
      newPlayer: newPlayerData,
      seatingConfig,
      context,
      preferredSeat,
    });

    return { seat: result.seat, constraintViolation: result.constraintViolation, violations: result.violations };
  }

  // ═══ الوضع القديم (Legacy) ═══
  const occupiedSet = new Set(players.map(p => p.physicalId));
  const closedSet = new Set<number>(params.closedSeats || []);   // 🔒 ما أغلقه الليدر ليس مقعداً
  const allEmpty: number[] = [];
  for (let i = 1; i <= maxPlayers; i++) {
    if (!occupiedSet.has(i) && !closedSet.has(i)) allEmpty.push(i);
  }

  if (allEmpty.length === 0) {
    throw new Error(`الغرفة ممتلئة (${maxPlayers} لاعب كحد أقصى)`);
  }

  // 🔒 الأعلى مكافأةً أوّلاً (مقاعد الدفعات للمتفرّج) — بلا مكافأة: القائمة كما هي
  const bonusOf = (seat: number): number => Number(params.seatBonus?.[seat]) || 0;
  const preferBonus = (seats: number[]): number[] => {
    const top = Math.max(...seats.map(bonusOf));
    return top > 0 ? seats.filter(s => bonusOf(s) === top) : seats;
  };

  // 1. المقعد المفضل (rejoin)
  if (preferredSeat && allEmpty.includes(preferredSeat)) {
    if (!constraints || isSeatValid(preferredSeat, players, constraints, newPlayer, maxPlayers)) {
      return { seat: preferredSeat, constraintViolation: false };
    }
  }

  // 2. فلترة حسب القيود
  if (constraints) {
    const validSeats = allEmpty.filter(seat =>
      isSeatValid(seat, players, constraints, newPlayer, maxPlayers)
    );

    if (validSeats.length > 0) {
      const shuffled = shuffle(preferBonus(validSeats));
      return { seat: shuffled[0], constraintViolation: false };
    }

    console.warn(`⚠️ Seat constraints couldn't be fully satisfied — assigning random seat`);
  }

  const shuffled = shuffle(preferBonus(allEmpty));
  return { seat: shuffled[0], constraintViolation: !!constraints };
}

/**
 * فحص صلاحية مقعد معين حسب القيود (الوضع القديم)
 */
function isSeatValid(
  seat: number,
  players: SeatPlayer[],
  constraints: SeatConstraints,
  newPlayer: { phone: string; gender: string },
  maxPlayers: number,
): boolean {
  const adjacent = getAdjacentSeats(seat, maxPlayers);
  const neighbors = players.filter(p => adjacent.includes(p.physicalId));

  // ── قيد 1: فصل الجنسين ──
  if (constraints.genderSeparation) {
    const newGender = (newPlayer.gender || 'MALE').toUpperCase();
    for (const neighbor of neighbors) {
      const neighborGender = (neighbor.gender || 'MALE').toUpperCase();
      if (newGender !== neighborGender) {
        return false;
      }
    }
  }

  // ── قيد 2: أزواج ممنوعة ──
  if (constraints.noAdjacentPairs && constraints.noAdjacentPairs.length > 0) {
    const normalizedNewPhone = normalizePhone(newPlayer.phone);

    for (const pair of constraints.noAdjacentPairs) {
      const p1 = normalizePhone(pair.player1Phone);
      const p2 = normalizePhone(pair.player2Phone);

      if (normalizedNewPhone === p1) {
        if (neighbors.some(n => normalizePhone(n.phone || '') === p2)) {
          return false;
        }
      } else if (normalizedNewPhone === p2) {
        if (neighbors.some(n => normalizePhone(n.phone || '') === p1)) {
          return false;
        }
      }
    }
  }

  return true;
}

/**
 * توحيد صيغة رقم الهاتف للمقارنة
 */
function normalizePhone(phone: string): string {
  if (!phone) return '';
  return phone.startsWith('0') ? phone : '0' + phone;
}
