// ══════════════════════════════════════════════════════
// 🚫 قيد الأزواج الممنوعة — No Adjacent Pairs
// أزواج محددة يدوياً لا يجلسون قريبين من بعض
// minDistance = أقصى مسافةٍ دائريّة ممنوعة (افتراضي 2 ⇒ مقعدان بينهما على الأقلّ)
// ولكلّ زوجٍ أن يحمل minDistance خاصّاً به (blocked_pairs.min_distance) يغلب الافتراضيّ.
// ══════════════════════════════════════════════════════

import type { SeatingConstraint, PlayerSeatData, EvaluationContext, ConstraintResult } from '../types.js';
import { circularDistance, normalizeSeatPhone } from '../types.js';

interface BlockedPair {
  player1Phone: string;
  player1Name: string;
  player2Phone: string;
  player2Name: string;
  /** أقصى مسافةٍ ممنوعة لهذا الزوج وحده — المقاعد بينهما = minDistance */
  minDistance?: number | null;
}

// 🔴 التطبيع الموحَّد (يزيل +962/00962): نسخة «أضف 0» القديمة كانت تُسقط زوجاً
//    مسجّلاً بصيغةٍ دوليّة فيجلس الممنوعان متجاورَين بلا أيّ مخالفة.
const normalizePhone = (phone: string): string => normalizeSeatPhone(phone);

// 🧲 الرصّ (للأزواج بمسافةٍ صريحة فقط): خصمٌ أقصاه 0.2 من 1.0 حين يزيد البُعد
//    عن الحدّ بـ PACK_SLACK_CAP مقاعد فأكثر. صغيرٌ عمداً: تفضيلٌ بين مقاعد كلّها
//    مسموحة، لا يقلب مقعداً مسموحاً إلى مخالف ولا يمسّ الأزواج القديمة.
const PACK_PENALTY_MAX = 0.2;
const PACK_SLACK_CAP = 8;
// 🪑 الحجز الليّن: غريبٌ عن المجموعة يجلس في مقعدٍ ما زال صالحاً لعضوٍ لم يصل بعد
//    ⇒ خصمٌ صغير، فيُملأ ما حول الجالسين منها (الذي لا ينفعهم) أوّلاً. ليّن: إن
//    لم يبقَ غيره جلس فيه.
const RESERVE_PENALTY = 0.15;

export class NoAdjacentPairsConstraint implements SeatingConstraint {
  type = 'NO_ADJACENT_PAIRS';
  nameAr = 'أزواج ممنوعة';
  priority: number;
  enabled: boolean;
  private pairs: BlockedPair[];
  private minDistance: number;

  constructor(config: { enabled?: boolean; priority?: number; params?: Record<string, any> } = {}) {
    this.enabled = config.enabled ?? true;
    this.priority = config.priority ?? 1; // أعلى أولوية — لا يُخفَّف
    this.pairs = config.params?.pairs || [];
    this.minDistance = config.params?.minDistance ?? 2; // الحد الأدنى: مقعدين بينهم
  }

  /** تحديث قائمة الأزواج الممنوعة */
  setPairs(pairs: BlockedPair[]) {
    this.pairs = pairs;
  }

  /** مسافة الزوج: الخاصّة به إن وُجدت (عددٌ موجب)، وإلّا افتراضيّ القيد */
  private distanceOf(pair: BlockedPair): number {
    const own = Number(pair.minDistance);
    return Number.isFinite(own) && own > 0 ? Math.floor(own) : this.minDistance;
  }

  evaluate(
    occupiedSeats: Map<number, PlayerSeatData>,
    candidateSeat: number,
    player: PlayerSeatData,
    context: EvaluationContext,
  ): ConstraintResult {
    if (this.pairs.length === 0) {
      return { satisfied: true, score: 1.0 };
    }

    const normalizedPlayerPhone = normalizePhone(player.phone);
    // بلا هاتف لا طرفَ في أيّ زوج — وإلّا طابق الفارغُ الفارغَ في زوجٍ ناقص
    if (!normalizedPlayerPhone) return { satisfied: true, score: 1.0 };

    // مقعدُ كلّ هاتفٍ جالس (للبحث عن الشريك مرّةً واحدة)
    const seatByPhone = new Map<string, number>();
    for (const [seatNum, occupant] of occupiedSeats.entries()) {
      const ph = normalizePhone(occupant.phone);
      if (ph) seatByPhone.set(ph, seatNum);
    }

    // 🔴 أسوأ مخالفةٍ لا أوّلُها: لاعبٌ في عدّة أزواج (مجموعةٌ تُفصل كلّها عن بعض)
    //    يحتاج الوضعُ المرن أن يقارن المقاعد بأقربِ شريك، وإلّا اختار مقعداً بعيداً
    //    عن الشريك الأوّل في القائمة ملاصقاً لغيره.
    let worst: { score: number; violation: string } | null = null;
    // 🧲 الرصّ: أقلّ فائضٍ عن الحدّ بين المقعد وأقرب شريكٍ بمسافةٍ صريحة (انظر أدناه)
    let packSlack: number | null = null;
    for (const pair of this.pairs) {
      const p1 = normalizePhone(pair.player1Phone);
      const p2 = normalizePhone(pair.player2Phone);

      // هل اللاعب الحالي طرف في هذا الزوج؟
      let partnerPhone: string | null = null;
      if (normalizedPlayerPhone === p1) partnerPhone = p2;
      else if (normalizedPlayerPhone === p2) partnerPhone = p1;
      if (!partnerPhone) continue;

      const partnerSeat = seatByPhone.get(partnerPhone);
      if (partnerSeat === undefined) continue;

      const maxForbidden = this.distanceOf(pair);
      const dist = circularDistance(candidateSeat, partnerSeat, context.maxPlayers);
      if (dist > maxForbidden) {
        // المسافة كافية. لزوجٍ بمسافةٍ صريحة (مجموعةٌ يُفصل أفرادها كلّهم عن بعض)
        // نسجّل كم يزيد البُعد عن الحدّ: الأقرب إلى الحدّ أفضل، فتصطفّ المجموعة
        // على مسافاتٍ منتظمة بدل أن تتبعثر فتأكل الطاولة ولا يبقى للمتأخّر منها مقعد.
        if (Number(pair.minDistance) > 0) {
          const slack = dist - (maxForbidden + 1);
          if (packSlack === null || slack < packSlack) packSlack = slack;
        }
        continue;
      }

      // كلما كان أقرب كان أسوأ
      const score = Math.max(0, dist / (maxForbidden + 1));
      if (!worst || score < worst.score) {
        worst = {
          score,
          violation: `زوج ممنوع على بُعد ${dist} مقعد فقط (المطلوب ${maxForbidden} مقاعد بينهما على الأقلّ): ${pair.player1Name} و ${pair.player2Name}`,
        };
      }
    }

    if (worst) return { satisfied: false, score: worst.score, violation: worst.violation };
    // الأزواج بلا مسافةٍ صريحة (كلّ ما في الصفحة قبل 2026-12-08) لا يمسّها الرصّ: 1.0 كما كانت
    if (packSlack !== null) {
      return { satisfied: true, score: 1.0 - PACK_PENALTY_MAX * Math.min(packSlack, PACK_SLACK_CAP) / PACK_SLACK_CAP };
    }
    if (!this.isExplicitMember(normalizedPlayerPhone)
        && this.keepsSeatForPending(seatByPhone, normalizedPlayerPhone, candidateSeat, context.maxPlayers)) {
      return { satisfied: true, score: 1.0 - RESERVE_PENALTY };
    }
    return { satisfied: true, score: 1.0 };
  }

  /** هل للهاتف زوجٌ بمسافةٍ صريحة؟ (عضوٌ في مجموعةٍ تُرصّ) */
  private isExplicitMember(phone: string): boolean {
    for (const pair of this.pairs) {
      if (!(Number(pair.minDistance) > 0)) continue;
      if (normalizePhone(pair.player1Phone) === phone || normalizePhone(pair.player2Phone) === phone) return true;
    }
    return false;
  }

  /**
   * هل المقعد ما زال صالحاً لعضوٍ لم يجلس بعد، وله شريكٌ جالس؟ (أزواجٌ بمسافةٍ صريحة فقط)
   * من لا شريك جالساً له يصلح له كلّ مقعد ⇒ لا يُحجز له شيء.
   */
  private keepsSeatForPending(seatByPhone: Map<string, number>, arriving: string, seat: number, n: number): boolean {
    // لكلّ عضوٍ غائب: قيوده من شركائه الجالسين
    const limits = new Map<string, Array<{ seat: number; gap: number }>>();
    for (const pair of this.pairs) {
      const gap = Number(pair.minDistance);
      if (!(gap > 0)) continue;
      const a = normalizePhone(pair.player1Phone), b = normalizePhone(pair.player2Phone);
      for (const [pending, partner] of [[a, b], [b, a]] as const) {
        if (!pending || pending === arriving || seatByPhone.has(pending)) continue;
        const partnerSeat = seatByPhone.get(partner);
        if (partnerSeat === undefined) continue;
        const list = limits.get(pending) ?? [];
        list.push({ seat: partnerSeat, gap: Math.floor(gap) });
        limits.set(pending, list);
      }
    }
    for (const list of limits.values()) {
      if (list.every(l => circularDistance(seat, l.seat, n) > l.gap)) return true;
    }
    return false;
  }

  /** كم زوجاً يخصّ كلّ هاتف — يرتّب «رتّب» الأكثر تقييداً أوّلاً */
  pairDegreeByPhone(): Map<string, number> {
    const deg = new Map<string, number>();
    for (const pair of this.pairs) {
      for (const ph of [normalizePhone(pair.player1Phone), normalizePhone(pair.player2Phone)]) {
        if (ph) deg.set(ph, (deg.get(ph) ?? 0) + 1);
      }
    }
    return deg;
  }

  /** هاتفٌ مطبَّع — ليقارن «رتّب» بالصيغة نفسها */
  static normalize(phone: string): string {
    return normalizePhone(phone);
  }

  getDescription(): string {
    return `${this.pairs.length} زوج ممنوع من الجلوس قريبين (حد أدنى: ${this.minDistance} مقاعد بينهم، ما لم يُحدَّد للزوج غيره)`;
  }
}
