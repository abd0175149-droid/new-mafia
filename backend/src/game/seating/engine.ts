// ══════════════════════════════════════════════════════
// 🪑 محرك الجلوس الذكي — Seating Engine
// الوضع التفاعلي: يعيّن مقعد أمثل للاعب عند دخوله
// الوضع الدُفعي: إعادة ترتيب كامل (فقط عند ضغط الليدر)
// ══════════════════════════════════════════════════════

import type {
  PlayerSeatData,
  SeatingConstraint,
  EvaluationContext,
  ConstraintResult,
  SeatAllocationResult,
  ReshuffleResult,
  SeatingConfig,
  ConstraintConfig,
  PinnedSeat,
} from './types.js';
import { getCircularNeighborSeats, minCircularDistance, personKey } from './types.js';
import { seatCompanionScore, lookAheadCost, isRelated, KIND_AR } from './companions.js';
import { zoneRank, segmentsOf, noPhotoSeatsOf } from './photo-zone.js';

// ── تطبيع رقم الهاتف ──
function normalizePhone(phone: string): string {
  if (!phone) return '';
  // إزالة المسافات والرموز الزائدة
  let cleaned = phone.replace(/[\s\-\(\)\+]/g, '');
  // التعامل مع مفتاح الأردن الدولي
  if (cleaned.startsWith('00962')) {
    cleaned = cleaned.substring(5);
  } else if (cleaned.startsWith('962')) {
    cleaned = cleaned.substring(3);
  }
  // التأكد من البدء بـ 0
  return cleaned.startsWith('0') ? cleaned : '0' + cleaned;
}
import { buildConstraints, buildDefaultConstraints, migrateOldConstraints } from './constraint-registry.js';
import { NoAdjacentPairsConstraint } from './constraints/no-adjacent-pairs.constraint.js';

// ── خلط عشوائي (Fisher-Yates) ──
function shuffle<T>(arr: T[]): T[] {
  const result = [...arr];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// ── فحص هل المقعد مثبت للاعب آخر ──
function isPinnedToSomeoneElse(
  seatNumber: number,
  newPlayer: PlayerSeatData,
  pinnedSeats: PinnedSeat[]
): boolean {
  const pin = pinnedSeats.find(p => p.seatNumber === seatNumber);
  if (!pin) return false;

  const normalizedNewPhone = normalizePhone(newPlayer.phone);
  const normalizedPinPhone = normalizePhone(pin.phone || '');
  
  const matchesPlayer =
    (pin.playerId && newPlayer.playerId && String(pin.playerId) === String(newPlayer.playerId)) ||
    (normalizedPinPhone && normalizedNewPhone && normalizedPinPhone === normalizedNewPhone) ||
    (pin.playerName && newPlayer.name && pin.playerName.trim().toLowerCase() === newPlayer.name.trim().toLowerCase());

  return !matchesPlayer;
}

// ══════════════════════════════════════════════════════
// 📍 الوضع التفاعلي (Incremental) — مقعد واحد لكل لاعب
// ══════════════════════════════════════════════════════

/**
 * تخصيص أفضل مقعد للاعب جديد مع مراعاة القيود.
 * 
 * الأولوية:
 * 1. المقعد المفضل (إن حقق القيود)
 * 2. أفضل مقعد يحقق كل القيود
 * 3. أقل المقاعد مخالفةً (الوضع المرن)
 * 4. مقعد عشوائي (fallback نهائي)
 */
export function allocateSeatWithConstraints(params: {
  maxPlayers: number;
  occupiedSeats: Map<number, PlayerSeatData>;
  newPlayer: PlayerSeatData;
  seatingConfig: SeatingConfig | null;
  context: EvaluationContext;
  preferredSeat?: number;
}): SeatAllocationResult {
  const { maxPlayers, occupiedSeats, newPlayer, seatingConfig, context, preferredSeat } = params;

  // ═══ 0. فحص المقاعد المثبتة (Pinned Seats) — شرط ابتدائي ═══
  if (context.pinnedSeats && context.pinnedSeats.length > 0) {
    const normalizedNewPhone = normalizePhone(newPlayer.phone);
    console.log(`🔍 Seating check: player ${newPlayer.name} has phone: "${newPlayer.phone}" (normalized: "${normalizedNewPhone}"), ID: "${newPlayer.playerId}". Pinned seats list:`, JSON.stringify(context.pinnedSeats));
    const pinned = context.pinnedSeats.find(p => {
      const pPhone = normalizePhone(p.phone || '');
      return (p.playerId && newPlayer.playerId && String(p.playerId) === String(newPlayer.playerId)) ||
             (pPhone && normalizedNewPhone && pPhone === normalizedNewPhone) ||
             (p.playerName && newPlayer.name && p.playerName.trim().toLowerCase() === newPlayer.name.trim().toLowerCase());
    });
    if (pinned) {
      if (!occupiedSeats.has(pinned.seatNumber)) {
        console.log(`📌 MATCH: Pinned seat #${pinned.seatNumber} assigned to ${newPlayer.name}`);
        return { seat: pinned.seatNumber, constraintViolation: false, violations: [], score: 1.0 };
      } else {
        console.log(`⚠️ MATCH FOUND: Pinned seat #${pinned.seatNumber} is ALREADY OCCUPIED by another player.`);
      }
    } else {
      console.log(`🔍 Player ${newPlayer.name} is NOT pinned to any seat in the template.`);
    }
  }

  // حساب المقاعد الفارغة — 🔒 ما أغلقه الليدر ليس مقعداً (يُستبعد قبل أيّ قاعدة)
  const closedSet = new Set<number>(context.closedSeats || []);
  const bonusOf = (seat: number): number => Number(context.seatBonus?.[seat]) || 0;
  let allEmpty: number[] = [];
  for (let i = 1; i <= maxPlayers; i++) {
    if (!occupiedSeats.has(i) && !closedSet.has(i)) allEmpty.push(i);
  }

  // تصفية المقاعد الفارغة: استبعاد المقاعد المثبتة للاعبين آخرين لم ينضموا بعد
  if (context.pinnedSeats && context.pinnedSeats.length > 0) {
    console.log(`🪑 Empty seats before reservation filtering: ${allEmpty.join(', ')}`);
    const unreservedEmpty = allEmpty.filter(seat => !isPinnedToSomeoneElse(seat, newPlayer, context.pinnedSeats));
    if (unreservedEmpty.length > 0) {
      allEmpty = unreservedEmpty;
      console.log(`🪑 Empty seats after reserving pinned seats: ${allEmpty.join(', ')}`);
    } else {
      console.log(`⚠️ No unreserved empty seats left! Forcing allocation to remaining empty seats: ${allEmpty.join(', ')}`);
    }
  }

  if (allEmpty.length === 0) {
    throw new Error(`الغرفة ممتلئة (${maxPlayers} لاعب كحد أقصى)`);
  }

  // ── بناء القيود ──
  const constraints = resolveConstraints(seatingConfig);
  const activeConstraints = constraints.filter(c => c.enabled);

  // إذا لا قيود مفعّلة → عشوائي (إلّا إن كانت زاوية التصوير مفعّلة: الجمع ليس قيداً في القائمة)
  const zone = context.photoZone;
  const comp = context.companions;
  if (activeConstraints.length === 0 && !zone && !comp) {
    if (preferredSeat && allEmpty.includes(preferredSeat)) {
      return { seat: preferredSeat, constraintViolation: false, violations: [], score: 1.0 };
    }
    // 🔒 بلا قيود: الأعلى مكافأةً أوّلاً (مقاعد الدفعات للمتفرّج)، والتعادل عشوائيّ
    const top = Math.max(...allEmpty.map(bonusOf));
    const pool = top > 0 ? allEmpty.filter(s => bonusOf(s) === top) : allEmpty;
    return { seat: shuffle(pool)[0], constraintViolation: false, violations: [], score: 1.0 };
  }

  // ── 🤝 الأصحاب: كرسيّ العائد السابق أوّلاً إن كان سليماً، ثمّ المتوقَّعون ──
  const pins = context.pinnedSeats || [];
  let expected: PlayerSeatData[] = [];
  if (comp) {
    const prev = comp.previousSeat;
    if (prev && allEmpty.includes(prev)) {
      const ev = evaluateSeat(occupiedSeats, prev, newPlayer, activeConstraints, context);
      const sc = seatCompanionScore(comp.index, prev, newPlayer, occupiedSeats, maxPlayers, pins);
      if (!ev.hardFail && sc.cost === 0) {
        return { seat: prev, constraintViolation: false, violations: ev.violations, score: ev.totalScore };
      }
    }
    const here = new Set<string>([personKey(newPlayer)]);
    for (const p of occupiedSeats.values()) here.add(personKey(p));
    expected = (comp.expected || []).filter(e => !here.has(personKey(e)) && isRelated(comp.index, e));
  }

  // ── حساب نطاق المقاعد المؤخرة ──
  const tailCount = context.reservedTailSeats ?? 0;
  const tailStart = tailCount > 0 ? maxPlayers - tailCount + 1 : maxPlayers + 1;
  // هل المقاعد الأمامية ممتلئة؟ (كل المقاعد < tailStart مشغولة)
  const frontSeats = allEmpty.filter(s => s < tailStart);
  const frontFull = frontSeats.length === 0;

  // ── تقييم كل مقعد فارغ ──
  type ScoredSeat = { seat: number; totalScore: number; hardFail: boolean; hardScore: number; violations: string[]; spread: number; zone: number;
    otherHardFail: boolean; compCost: number; virt: number; near: number };
  const scored: ScoredSeat[] = [];

  // 🎲 ترتيبٌ عشوائيّ للمدخلات: فرزُ JS مستقرّ، فالمقاعد المتساوية تماماً في كلّ
  //    شيء تبقى بترتيبها العشوائيّ بدل أن تُحسم دوماً لصالح الرقم الأصغر.
  for (const seat of shuffle(allEmpty)) {
    let { totalScore, hardFail, violations, hardScore, otherHardFail } = evaluateSeat(
      occupiedSeats, seat, newPlayer, activeConstraints, context
    );
    let compCost = 0, virt = 0, near = Infinity;
    if (comp) {
      const sc = seatCompanionScore(comp.index, seat, newPlayer, occupiedSeats, maxPlayers, pins);
      compCost = sc.cost; near = sc.near;
      if (sc.touching.length) violations = [...violations, ...sc.touching.map(t => `بجانب صاحبه على ${t.seat} (${KIND_AR[t.kind]})`)];
      if (expected.length) virt = lookAheadCost(comp.index, seat, newPlayer, occupiedSeats, expected, allEmpty, maxPlayers, pins);
    }

    // مقاعد المؤخرة: خصمٌ للاعب العاديّ (تُملأ الأماميّة أوّلاً)،
    // ومكافأةٌ للمتفرّج المتأخّر (القرار المقفل ١ — يجلس في الحلقة لكن بعيداً).
    if (tailCount > 0 && seat >= tailStart) {
      if (context.preferTailSeats) totalScore += 2.0;
      else if (!frontFull) totalScore -= 2.0;
    }
    totalScore += bonusOf(seat);

    scored.push({
      seat,
      totalScore,
      hardFail,
      hardScore,
      violations,
      spread: minCircularDistance(seat, context.spreadFromSeats, maxPlayers),
      zone: zone ? zoneRank(seat, newPlayer.noPhoto === true, occupiedSeats, zone, maxPlayers) : 0,
      otherHardFail, compCost, virt, near,
    });
  }

  // ── 🤝 بالأصحاب: ترتيبٌ خاصّ (المستند §٥.٢)، والقديم يبقى حرفيّاً بدونهم ──
  if (comp) {
    const nearFirst = !context.preferTailSeats; // المتفرّج المتأخّر: الذيل (قرار مقفل ١) قبل البُعد
    scored.sort((a, b) => {
      if (a.otherHardFail !== b.otherHardFail) return a.otherHardFail ? 1 : -1;
      if (a.compCost !== b.compCost) return a.compCost - b.compCost;
      if (a.hardFail !== b.hardFail) return a.hardFail ? 1 : -1;
      if (a.hardFail && b.hardFail && a.hardScore !== b.hardScore) return b.hardScore - a.hardScore;
      if (a.virt !== b.virt) return a.virt - b.virt;
      if (a.zone !== b.zone) return a.zone - b.zone;
      if (nearFirst && a.near !== b.near) return b.near - a.near;
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      if (!nearFirst && a.near !== b.near) return b.near - a.near;
      if (b.spread !== a.spread) return b.spread - a.spread;
      return 0;
    });
    if (preferredSeat && allEmpty.includes(preferredSeat)) {
      const pref = scored.find(s => s.seat === preferredSeat);
      if (pref && !pref.hardFail && pref.compCost === 0) {
        return { seat: preferredSeat, constraintViolation: false, violations: pref.violations, score: pref.totalScore };
      }
    }
    const best = scored[0];
    const bad = best.hardFail || best.compCost > 0;
    if (bad) console.warn(`⚠️ Seating: no clean seat for ${newPlayer.name} — least harm #${best.seat} (companions ${best.compCost})`);
    if (bad && best.hardFail && (seatingConfig?.strictness || 'relaxed') === 'strict' && best.compCost === 0) {
      return { seat: shuffle(allEmpty)[0], constraintViolation: true, violations: ['CONSTRAINTS_UNSATISFIABLE'], score: 0 };
    }
    return { seat: best.seat, constraintViolation: bad, violations: best.violations, score: best.totalScore };
  }

  // ترتيب: الأفضل أولاً (غير الفاشلين → الأعلى نقاطاً → الأبعد عن مقاعد التباعد)
  // ⚠️ لا تُعِد كسر التعادل إلى `a.seat - b.seat`: كان يُجلس كلَّ من يصل في اللحظة
  //    نفسها (الأصدقاء) في مقاعد متتالية 1,2,3 حتماً — وهو سببُ إعادة التوزيع اليدويّة.
  // 📸 الزاوية بعد الصلبة مباشرةً وقبل كلّ نقاط القواعد الليّنة (قرار مقفل ٤)
  scored.sort((a, b) => {
    if (a.hardFail !== b.hardFail) return a.hardFail ? 1 : -1;
    // كلاهما يخالف قيداً صلباً ⇒ الأخفّ مخالفةً للصلب أوّلاً (بُعد ٣ عن زوجٍ ممنوع خيرٌ
    // من ملاصقته)، لا مجموع النقاط الذي قد تقلبه القيود الليّنة فتُلصقهما.
    if (a.hardFail && b.hardFail && a.hardScore !== b.hardScore) return b.hardScore - a.hardScore;
    if (a.zone !== b.zone) return a.zone - b.zone;
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.spread !== a.spread) return b.spread - a.spread; // الأبعد أوّلاً
    return 0; // تعادلٌ تامّ → يحسمه الترتيب العشوائيّ المستقرّ
  });

  // 1. المقعد المفضل (إذا حقق القيود)
  if (preferredSeat && allEmpty.includes(preferredSeat)) {
    const prefResult = scored.find(s => s.seat === preferredSeat);
    if (prefResult && !prefResult.hardFail) {
      return {
        seat: preferredSeat,
        constraintViolation: false,
        violations: prefResult.violations,
        score: prefResult.totalScore,
      };
    }
  }

  // 2. أفضل مقعد بدون مخالفات صارمة
  const bestValid = scored.find(s => !s.hardFail);
  if (bestValid) {
    return {
      seat: bestValid.seat,
      constraintViolation: false,
      violations: bestValid.violations,
      score: bestValid.totalScore,
    };
  }

  // 3. الوضع المرن: اختر أقل مقعد مخالفةً
  const strictness = seatingConfig?.strictness || 'relaxed';
  if (strictness === 'relaxed') {
    const least = scored[0]; // مرتبة بالأفضل أولاً حتى لو فيها مخالفات
    console.warn(`⚠️ Seating: No perfect seat for ${newPlayer.name}, using least-violating seat #${least.seat}`);
    return {
      seat: least.seat,
      constraintViolation: true,
      violations: least.violations,
      score: least.totalScore,
    };
  }

  // 4. الوضع الصارم: fallback عشوائي
  console.warn(`⚠️ Seating (strict): All seats violate constraints for ${newPlayer.name}`);
  return {
    seat: shuffle(allEmpty)[0],
    constraintViolation: true,
    violations: ['CONSTRAINTS_UNSATISFIABLE'],
    score: 0,
  };
}

// ══════════════════════════════════════════════════════
// 🔄 الوضع الدُفعي (Batch Reshuffle) — إعادة ترتيب الكل
// يُستدعى فقط عند ضغط الليدر "إعادة ترتيب"
// ══════════════════════════════════════════════════════

export function reshuffleSeating(params: {
  maxPlayers: number;
  players: PlayerSeatData[];
  seatingConfig: SeatingConfig | null;
  context: EvaluationContext;
  /**
   * 🔒 مقاعد لا تتحرّك: المثبَّتون الحاضرون، المقاعد المحجوزة (seatHeld)،
   * المتفرّجون، ومن قفلهم الليدر. تُحجز أصحابها ويُقيَّم الباقون ضدّها.
   */
  lockedSeats?: Map<number, PlayerSeatData>;
}): ReshuffleResult {
  const { maxPlayers, players, seatingConfig, context } = params;
  const lockedSeats = params.lockedSeats ?? new Map<number, PlayerSeatData>();
  const constraints = resolveConstraints(seatingConfig).filter(c => c.enabled);

  if (players.length === 0) {
    return { success: true, arrangement: [], totalScore: 1.0, violations: [], relaxedConstraints: [] };
  }

  // ── Greedy constructive: ضع اللاعبين واحداً تلو الآخر ──
  // رتّب اللاعبين: الأكثر تقييداً أولاً (MRV)
  const sortedPlayers = [...players].sort((a, b) => {
    // الأزواج الممنوعة → أولاً
    // الرتب العالية → ثانياً
    // الجدد → ثالثاً
    let scoreA = 0, scoreB = 0;
    if (a.rankRR >= 500) scoreA += 3;
    if (b.rankRR >= 500) scoreB += 3;
    if (a.activityCount < 3) scoreA += 2;
    if (b.activityCount < 3) scoreB += 2;
    if (a.hasPenalty) scoreA += 4;
    if (b.hasPenalty) scoreB += 4;
    return scoreB - scoreA;
  });
  // الأزواج الممنوعة أوّلاً فعلاً (كان التعليق أعلاه يعد بها ولا يفعل): الأكثر أزواجاً
  // يجلس والطاولة فارغة، فتصطفّ المجموعة قبل أن يأخذ غيرُها المقاعد التي تحتاجها.
  const nap = constraints.find(c => c.type === 'NO_ADJACENT_PAIRS') as NoAdjacentPairsConstraint | undefined;
  const pairDeg = nap ? nap.pairDegreeByPhone() : new Map<string, number>();
  const degOf = (p: PlayerSeatData) => pairDeg.get(NoAdjacentPairsConstraint.normalize(p.phone)) ?? 0;
  const pairsFirst = (list: PlayerSeatData[]) => pairDeg.size === 0
    ? list
    : [...list].sort((a, b) => degOf(b) - degOf(a)); // فرزٌ مستقرّ: يبقى ترتيب المحاولة داخل كلّ درجة
  sortedPlayers.splice(0, sortedPlayers.length, ...pairsFirst(sortedPlayers));
  // 🤝 الأصحاب أوّلاً (فرزٌ مستقرّ): يتوزّعون والطاولة فارغة فيتّسع التناوب
  const rComp = context.companions;
  if (rComp) {
    const rel = (p: PlayerSeatData) => Number(isRelated(rComp.index, p));
    sortedPlayers.sort((a, b) => rel(b) - rel(a));
  }

  let bestArrangement: Map<number, PlayerSeatData> | null = null;
  let bestScore = -Infinity;
  let bestViolations: string[] = [];
  // 📸 عدد قطع الكتلة يسبق مجموع النقاط في المفاضلة بين المحاولات
  const zone = context.photoZone;
  let bestSegments = Infinity;
  let bestComp = Infinity;   // 🤝 مجموع كلفة تلاصق الأصحاب في المحاولة — يسبق كلّ شيء
  const zoneFirst = (list: PlayerSeatData[]) => zone
    ? [...list.filter(p => p.noPhoto === true), ...list.filter(p => p.noPhoto !== true)]
    : list;

  // ── عدة محاولات بترتيب مختلف ──
  const MAX_ATTEMPTS = 50;

  const pins = context.pinnedSeats ?? [];

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // 📸 الرافضون أوّلاً: تُبنى الكتلة عند مرساتها ثمّ يُوزَّع الباقون حولها
    const reordered = attempt === 0 ? sortedPlayers : pairsFirst(shuffle(sortedPlayers));
    if (rComp && attempt > 0) {
      const rel = (p: PlayerSeatData) => Number(isRelated(rComp.index, p));
      reordered.sort((a, b) => rel(b) - rel(a));
    }
    const candidatePlayers = zoneFirst(reordered);
    let compTotal = 0;
    // المقاعد المقفلة تدخل التقييم شاغلةً منذ البداية ولا تُمنح لأحد
    const arrangement = new Map<number, PlayerSeatData>(lockedSeats);
    let totalScore = 0;
    let violations: string[] = [];
    let success = true;

    for (const player of candidatePlayers) {
      // 📌 مقعدٌ مثبّت لهذا اللاعب ولم يُشغل → يأخذه بلا تقييم (كالوضع التفاعليّ)
      const ownPin = pins.find(pin => !isPinnedToSomeoneElse(pin.seatNumber, player, pins));
      if (ownPin && !arrangement.has(ownPin.seatNumber)) {
        arrangement.set(ownPin.seatNumber, { ...player, physicalId: ownPin.seatNumber, originSeat: player.physicalId });
        totalScore += 10;
        continue;
      }

      // أفضل مقعد فارغ لهذا اللاعب (باستثناء المثبَّت لغيره ما دام ثمّة بديل)
      let allEmpty: number[] = [];
      for (let i = 1; i <= maxPlayers; i++) {
        if (!arrangement.has(i)) allEmpty.push(i);
      }
      if (pins.length > 0) {
        const unreserved = allEmpty.filter(s => !isPinnedToSomeoneElse(s, player, pins));
        if (unreserved.length > 0) allEmpty = unreserved;
      }
      // 🔒 «رتّب» لا يُجلس أحداً على كرسيّ مغلق ما دام في المفتوح متّسع
      //    (الجالسون أكثر من المفتوح ⇒ يُستعمل المغلق: لا يُترك لاعبٌ بلا مقعد)
      if (context.closedSeats && context.closedSeats.length > 0) {
        const open = allEmpty.filter(s => !context.closedSeats!.includes(s));
        if (open.length > 0) allEmpty = open;
      }

      if (allEmpty.length === 0) { success = false; break; }

      let bestSeat = allEmpty[0];
      let bestSeatScore = -Infinity;
      let bestSeatViolations: string[] = [];
      let bestSeatZone = Infinity;
      let bestSeatHardFail = true;
      let bestSeatHardScore = -Infinity;
      let bestKey: number[] | null = null;   // 🤝 مفتاح المقارنة حين يُضبط الأصحاب
      let bestSeatComp = 0;

      // ترتيب عشوائيّ + مقارنة صارمة ⇒ التعادل يُحسم عشوائيّاً لا بأصغر رقم
      // داخل رتبة الزاوية نفسها: المقعد السليم من الصلبة أوّلاً، ثمّ الأخفّ مخالفةً لها،
      // ثمّ المجموع — كي لا تشتري القيودُ الليّنة مخالفةَ زوجٍ ممنوع.
      for (const seat of shuffle(allEmpty)) {
        const result = evaluateSeat(arrangement, seat, player, constraints, context);
        const zr = zone ? zoneRank(seat, player.noPhoto === true, arrangement, zone, maxPlayers) : 0;
        if (rComp) {
          const sc = seatCompanionScore(rComp.index, seat, player, arrangement, maxPlayers, pins);
          const key = [result.otherHardFail ? 1 : 0, sc.cost, result.hardFail ? 1 : 0,
            result.hardFail ? -result.hardScore : 0, zr, -Math.min(sc.near, maxPlayers), -result.totalScore];
          if (!bestKey || lexLess(key, bestKey)) {
            bestKey = key; bestSeatComp = sc.cost;
            bestSeatZone = zr; bestSeatHardFail = result.hardFail; bestSeatHardScore = result.hardScore;
            bestSeatScore = result.totalScore; bestSeat = seat; bestSeatViolations = result.violations;
          }
          continue;
        }
        const better = zr !== bestSeatZone ? zr < bestSeatZone
          : result.hardFail !== bestSeatHardFail ? !result.hardFail
          : (result.hardFail && result.hardScore !== bestSeatHardScore) ? result.hardScore > bestSeatHardScore
          : result.totalScore > bestSeatScore;
        if (better) {
          bestSeatZone = zr;
          bestSeatHardFail = result.hardFail;
          bestSeatHardScore = result.hardScore;
          bestSeatScore = result.totalScore;
          bestSeat = seat;
          bestSeatViolations = result.violations;
        }
      }

      arrangement.set(bestSeat, { ...player, physicalId: bestSeat, originSeat: player.physicalId });
      compTotal += bestSeatComp;
      totalScore += bestSeatScore;
      violations.push(...bestSeatViolations);
    }

    const segs = zone ? segmentsOf(noPhotoSeatsOf(arrangement), maxPlayers).length : 0;
    const betterAttempt = rComp
      ? (compTotal < bestComp || (compTotal === bestComp && (segs < bestSegments || (segs === bestSegments && totalScore > bestScore))))
      : (segs < bestSegments || (segs === bestSegments && totalScore > bestScore));
    if (success && betterAttempt) {
      bestComp = compTotal;
      bestSegments = segs;
      bestScore = totalScore;
      bestArrangement = arrangement;
      bestViolations = violations;
    }
  }

  if (!bestArrangement) {
    // fallback: ترتيب عشوائي
    const shuffled = shuffle(players);
    return {
      success: false,
      arrangement: shuffled.map((p, i) => ({
        playerId: p.playerId,
        phone: p.phone,
        seatNumber: i + 1,
      })),
      totalScore: 0,
      violations: ['RESHUFFLE_FAILED'],
      relaxedConstraints: [],
    };
  }

  const result: ReshuffleResult = {
    success: true,
    arrangement: [],
    totalScore: bestScore / Math.max(players.length, 1),
    violations: bestViolations,
    relaxedConstraints: [],
  };

  for (const [seatNum, player] of bestArrangement.entries()) {
    result.arrangement.push({
      playerId: player.playerId,
      phone: player.phone,
      seatNumber: seatNum,
      // 🔑 المقعد الأصليّ — الهويّة الوحيدة الصالحة للاعبٍ أضافه الليدر بلا حساب
      //    ولا هاتف. بدونه كان التطبيق يطابق بالهاتف فيترك مثل هؤلاء بأرقامهم
      //    القديمة بينما يُمنح مقعدهم لغيرهم ⇒ رقمان متطابقان.
      fromSeat: player.originSeat ?? seatNum,
      name: player.name,
    });
  }

  // ترتيب حسب رقم المقعد
  result.arrangement.sort((a, b) => a.seatNumber - b.seatNumber);

  return result;
}

// ══════════════════════════════════════════════════════
// 🔧 دوال مساعدة
// ══════════════════════════════════════════════════════

function lexLess(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/**
 * تقييم مقعد معين حسب كل القيود المفعّلة
 */
function evaluateSeat(
  occupiedSeats: Map<number, PlayerSeatData>,
  seat: number,
  player: PlayerSeatData,
  constraints: SeatingConstraint[],
  context: EvaluationContext,
): { totalScore: number; hardFail: boolean; violations: string[]; hardScore: number; otherHardFail: boolean } {
  let totalScore = 0;
  let hardFail = false;
  let otherHardFail = false; // صلبٌ غير الأزواج الممنوعة (الجنس، جار المعاقَب) — يسبق الأصحاب
  let hardScore = 0; // مجموع نقاط القيود الصلبة وحدها — يحسم «أقلّ مخالفة» حين تخالف كلّ المقاعد
  const violations: string[] = [];

  for (const constraint of constraints) {
    const result = constraint.evaluate(occupiedSeats, seat, player, context);

    // القيود ذات الأولوية ≤ 2 → صارمة (Hard)
    if (!result.satisfied && constraint.priority <= 2) {
      hardFail = true;
      if (constraint.type !== 'NO_ADJACENT_PAIRS') otherHardFail = true;
    }

    if (!result.satisfied && result.violation) {
      violations.push(result.violation);
    }

    // الوزن: أولوية أعلى = وزن أكبر
    const weight = 10 - constraint.priority;
    totalScore += result.score * weight;
    if (constraint.priority <= 2) hardScore += result.score * weight;
  }

  return { totalScore, hardFail, violations, hardScore, otherHardFail };
}

/**
 * بناء القيود من الإعدادات (مع دعم الوضع القديم).
 *
 * 🔴 دمجٌ مع الافتراضيّ، لا استبدال (2026-11-01): كانت أيّ قائمةٍ غير فارغة تحلّ محلّ
 *    القيود الافتراضيّة كلّها. فحين يحقن الجلوس قيدَ الباب وحده (قالبٌ بأبواب) أو
 *    زوجاً ممنوعاً واحداً، تسقط «أبعد الأصحاب» و«الجدد» و«قيد الجنس» و«العقوبة» بصمت،
 *    وقالبُ الفعاليّة الأسبوعيّ كان بلا «الأصحاب» ولا «قيد الجنس» للسبب نفسه.
 *    الآن: الافتراضيّ أساس، وكلّ نوعٍ مذكور يُغلّب بإعداده (بما فيه الإطفاء الصريح)،
 *    وأزواج NO_ADJACENT_PAIRS تُجمع من كلّ المصادر (الإعداد + الحقل القديم + المحقون).
 */
export function resolveConstraintConfigs(config: SeatingConfig | null): ConstraintConfig[] {
  const base = new Map<string, ConstraintConfig>();
  for (const c of buildDefaultConstraints()) {
    base.set(c.type, { type: c.type, enabled: c.enabled, priority: c.priority, params: {} });
  }
  if (!config) return Array.from(base.values());

  const pairs: any[] = [];
  const take = (c: ConstraintConfig) => {
    if (!c || !c.type) return;
    if (c.type === 'NO_ADJACENT_PAIRS') pairs.push(...((c.params?.pairs as any[]) || []));
    const prev = base.get(c.type);
    base.set(c.type, {
      type: c.type,
      enabled: c.enabled ?? prev?.enabled ?? true,
      priority: c.priority ?? prev?.priority ?? 5,
      params: { ...(prev?.params || {}), ...(c.params || {}) },
    });
  };

  // الوضع القديم أوّلاً (فصل الجنسين + الأزواج)، ثمّ قائمة المحرّك فوقه
  if (config.genderSeparation !== undefined || (config.noAdjacentPairs && config.noAdjacentPairs.length > 0)) {
    for (const c of migrateOldConstraints({ genderSeparation: config.genderSeparation, noAdjacentPairs: config.noAdjacentPairs })) {
      // migrateOldConstraints يعيد الافتراضيّ أيضاً — يكفي ما يخصّ الوضع القديم
      if (c.type === 'NO_ADJACENT_PAIRS' || c.type === 'GENDER_SEPARATION') take(c);
    }
  }
  if (config.constraints && config.constraints.length > 0) for (const c of config.constraints) take(c);

  const nap = base.get('NO_ADJACENT_PAIRS');
  if (nap) {
    nap.params = { ...(nap.params || {}), pairs };
    // زوجٌ ممنوع موجود ⇒ القيد مفعّل مهما قالت القائمة (قيدٌ صلب من صفحة اللاعبين)
    if (pairs.length > 0) nap.enabled = true;
  }
  return Array.from(base.values());
}

function resolveConstraints(config: SeatingConfig | null): SeatingConstraint[] {
  return buildConstraints(resolveConstraintConfigs(config));
}
