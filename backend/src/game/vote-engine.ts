// ══════════════════════════════════════════════════════
// 🗳️ محرك التصويت (Vote Engine)
// المرجع: docs/03_DAY_PHASE_ENGINE.md - القسم 2 و 3
// ══════════════════════════════════════════════════════

import { type GameState, type Candidate, CandidateType, getAlivePlayers, type PlayerCandidate } from './state.js';
import { getGameState, setGameState } from '../config/redis.js';
import { checkWinCondition, WinResult } from './win-checker.js';
import { isMafiaRole, teamOfRole } from './roles.js';
import { stampConfrontationOutcome } from './confrontation-engine.js';
import { checkPolicewomanTrigger } from './night-resolver.js';
import { armAshCurse } from './phoenix-engine.js';
import { checkNeutralVoteWin, type NeutralResult } from './dynamic-win-checker.js';
import { processTwinBond, applySuicide, applyTransform } from './twin-engine.js';
import { isProphecyDeal, prophecyOwnerSeat, recordProphecyPassed } from './oracle-engine.js';
import { cupOnCityExecution, sealVoteSeat, settleSealVote, type CupHit } from './cup-engine.js';
import { takeKafalaDeath } from './guarantor-engine.js';

// ── 🎩 درعُ العمدة ──────────────────────────────

/** مقعدُ مَن أنقذه فيتو العمدة إن كان الدرعُ نافذاً في هذا النهار، وإلّا null. */
export function activeMayorShield(state: GameState): number | null {
  const s = state.mayorShield;
  return s && s.round === (state.round || 0) ? s.physicalId : null;
}

/**
 * مرشّحو التصويت — مصدرٌ واحدٌ لكلّ بناءٍ كامل (بداية التصويت، إلغاء الحصر، إعادة السحب،
 * إعادة العمدة): كرتُ صفقةٍ لكلّ صفقة، وكرتٌ لكلّ حيٍّ ليس هدفَ صفقة.
 *
 * 🔴 مَن أنقذه العمدة لا يُرشَّح في بقيّة تصويت ذلك النهار، لا بكرته ولا بصفقةٍ عليه.
 *    كانت كلُّ دالّةٍ تبني قائمتها بنفسها، فلو حُرس مسارٌ واحد لعاد المُنقَذ مرشّحاً
 *    من «إلغاء الحصر» أو من إعادةٍ بعد السحب.
 */
export function buildVotingCandidates(state: GameState): { candidates: Candidate[]; hidden: number[] } {
  // ☕ يومُ قدر الغد: ورقةٌ بمرشّحٍ واحد هو المختوم — بلا صفقاتٍ ولا درعِ عمدة (يخرج حتماً)
  const sealed = sealVoteSeat(state);
  if (sealed != null) {
    return { candidates: [{ type: CandidateType.PLAYER as const, targetPhysicalId: sealed, votes: 0, voters: 0 }], hidden: [] };
  }
  const shielded = activeMayorShield(state);
  const deals = (state.votingState.deals || []).filter(d => d.targetPhysicalId !== shielded);
  const dealTargets = deals.map(d => d.targetPhysicalId);

  const dealCandidates: Candidate[] = deals.map(d => ({
    type: CandidateType.DEAL as const,
    id: d.id,
    initiatorPhysicalId: d.initiatorPhysicalId,
    targetPhysicalId: d.targetPhysicalId,
    votes: 0,
    voters: 0,
    ...(d.kind === 'PROPHECY' ? { kind: 'PROPHECY' as const } : {}),
  }));

  // المسكت يظهر كمرشح (يمكن التصويت ضده) ويمكنه التصويت — فقط لا يتكلم في النقاش والتبرير
  const playerCandidates: Candidate[] = getAlivePlayers(state)
    .filter(p => !p.penaltyKicked && !dealTargets.includes(p.physicalId) && p.physicalId !== shielded)
    .map(p => ({
      type: CandidateType.PLAYER as const,
      targetPhysicalId: p.physicalId,
      votes: 0,
      voters: 0,
    }));

  return { candidates: [...dealCandidates, ...playerCandidates], hidden: dealTargets };
}

// ── تهيئة ساحة التصويت ──────────────────────────

/**
 * تهيئة ساحة التصويت لجولة جديدة
 * - يضاف كارت عادي لكل لاعب حي غير مُسكت
 */
export async function initVoting(roomId: string): Promise<GameState> {
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  const { candidates: allCandidates, hidden } = buildVotingCandidates(state);

  const oldDuration = state.votingState?.durationSeconds;

  state.votingState = {
    totalVotesCast: 0,
    deals: state.votingState.deals, // نحتفظ بها لغايات المرجعية
    candidates: allCandidates,
    hiddenPlayersFromVoting: hidden,
    tieBreakerLevel: 0,
    playerVotes: {},
    leaderProxyVotes: {},
  };

  if (oldDuration) {
    state.votingState.durationSeconds = oldDuration;
    state.votingState.votingStartTime = Date.now();
  }

  // تصفير بيانات الجولة السابقة
  state.withdrawalState = null;
  state.justificationData = null;

  await setGameState(roomId, state);
  return state;
}

// ── تسجيل صوت ──────────────────────────────────

/**
 * تسجيل صوت (+1 أو -1)
 * - delta: +1 لإضافة صوت، -1 لإزالة صوت
 * - weight: وزن الصوت على عدّاد المرشّح (🎩 العمدة المكشوف = 2).
 *   totalVotesCast يبقى عدّاد «مصوّتين» (±1 دائماً) حتى يصحّ فحص الاكتمال ضدّ عدد الأحياء.
 */
export async function castVote(
  roomId: string,
  candidateIndex: number,
  delta: 1 | -1,
  weight: number = 1
): Promise<GameState> {
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  const candidate = state.votingState.candidates[candidateIndex];
  if (!candidate) throw new Error(`Candidate at index ${candidateIndex} not found`);

  // منع الأصوات السالبة
  if (candidate.votes + delta * weight < 0) {
    throw new Error('Cannot have negative votes');
  }

  // منع تجاوز الحد الأقصى للأصوات
  // المسكت يمكنه التصويت — الحد = كل الأحياء
  if (delta === 1) {
    const maxVotes = getAlivePlayers(state).length;
    if (state.votingState.totalVotesCast >= maxVotes) {
      throw new Error('Maximum votes reached');
    }
  }

  candidate.votes += delta * weight;
  candidate.voters = Math.max(0, (candidate.voters || 0) + delta);
  state.votingState.totalVotesCast += delta;

  await setGameState(roomId, state);
  return state;
}

// ── إلغاء الحصر يدوياً (الليدر يقرر) ──────────────
/**
 * إلغاء حصر التصويت والعودة لجميع المرشحين الأحياء
 * يُستدعى يدوياً من الليدر عبر day:un-narrow
 */
export async function unNarrowVoting(roomId: string): Promise<GameState> {
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  if (state.votingState.tieBreakerLevel < 1) {
    throw new Error('Voting is not in tiebreaker mode');
  }

  // إعادة البناء من المصدر الواحد — فلا يعود مَن أنقذه العمدة مرشّحاً
  const { candidates, hidden } = buildVotingCandidates(state);
  state.votingState.candidates = candidates;
  state.votingState.hiddenPlayersFromVoting = hidden;
  state.votingState.totalVotesCast = 0;
  state.votingState.tieBreakerLevel = 0;
  state.votingState.playerVotes = {};
  state.votingState.leaderProxyVotes = {};

  if (state.votingState.durationSeconds) {
    state.votingState.votingStartTime = Date.now();
  }

  // مسح بيانات الجولة السابقة
  state.withdrawalState = null;
  state.justificationData = null;

  await setGameState(roomId, state);
  return state;
}

// ── فحص اكتمال التصويت ──────────────────────────

/**
 * الإقفال الآلي: عندما (مجموع الأصوات == عدد الأحياء)
 * المسكت يصوت — لذا الحد = كل الأحياء
 */
export function isVotingComplete(state: GameState): boolean {
  const aliveCount = getAlivePlayers(state).length;
  return state.votingState.totalVotesCast >= aliveCount;
}

// ── فرز نتائج التصويت (بدون إقصاء) ──────────────

/**
 * فرز النتائج فقط — بدون تغيير أي حالة أو إقصاء.
 * تُستخدم لتحديد المتهم/المتعادلين لمرحلة التبرير.
 */
export interface VoteSortResult {
  type: 'SINGLE_WINNER' | 'TIE';
  topCandidates: Candidate[];     // المرشح الفائز أو المتعادلين
  topVotes: number;
}

export async function getVoteResult(roomId: string): Promise<VoteSortResult> {
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  const sorted = [...state.votingState.candidates].sort((a, b) => b.votes - a.votes);

  if (sorted.length === 0) {
    return { type: 'TIE', topCandidates: [], topVotes: 0 };
  }

  const topVotes = sorted[0].votes;
  const tied = sorted.filter(c => c.votes === topVotes);

  if (tied.length > 1) {
    return { type: 'TIE', topCandidates: tied, topVotes };
  }

  return { type: 'SINGLE_WINNER', topCandidates: [sorted[0]], topVotes };
}

// ── حسم النتيجة (مع إقصاء فعلي) ──────────────────

/** 🎬 سببُ كلّ خروجٍ في هذا الإقصاء — تحتاجه شاشةُ القاعة لتعرف مَن سقط عند الجدار ومَن سقط من بين الحشد */
export type EliminationCause = 'DAY_VOTE' | 'DEAL' | 'DEAL_BACKFIRE' | 'TWIN_SUICIDE' | 'ELIMINATE_ALL' | 'CUP_DEPARTED' | 'KAFALA';
export interface VoteResolution {
  type: 'ELIMINATION' | 'DEAL_ELIMINATION' | 'TIE';
  eliminated: number[];        // physicalIds المقصيين
  revealedRoles: { physicalId: number; role: string }[];
  causes: { physicalId: number; by: EliminationCause }[];
  deal?: {
    initiatorPhysicalId: number; targetPhysicalId: number; success: boolean;
    /** 🔮 صفقة النبوءة — والوصيّة إن كذبت والمفتاح مفعّل: رقمُ الصندوق الآخر يُعرض على الشاشة */
    kind?: 'PROPHECY'; testamentPhysicalId?: number | null;
  } | null;
  winResult: WinResult;
  tiedCandidates?: Candidate[]; // في حال التعادل
  neutralWin?: NeutralResult | null; // 🎭 فوز محايد (مثل المهرج)
  /** ☕ صدق فنجانُ القارئة في هذا الإعدام (يُعلن بعد قلب الكرت)، وهل رحلت فائزة */
  cup?: CupHit | null;
}

/**
 * حسم نتيجة التصويت
 */
export async function resolveVoting(roomId: string): Promise<VoteResolution> {
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  // ترتيب المرشحين حسب الأصوات (تنازلي)
  const sorted = [...state.votingState.candidates].sort((a, b) => b.votes - a.votes);

  if (sorted.length === 0) {
    return { type: 'TIE', eliminated: [], revealedRoles: [], causes: [], winResult: WinResult.GAME_CONTINUES };
  }

  const topVotes = sorted[0].votes;
  const tied = sorted.filter(c => c.votes === topVotes);

  // ── حالة التعادل ──
  if (tied.length > 1) {
    return {
      type: 'TIE',
      eliminated: [],
      revealedRoles: [],
      causes: [],
      winResult: WinResult.GAME_CONTINUES,
      tiedCandidates: tied,
    };
  }

  // ── فوز مرشح واحد ──
  const winner = sorted[0];
  const eliminated: number[] = [];
  const revealedRoles: { physicalId: number; role: string }[] = [];
  const causes: { physicalId: number; by: EliminationCause }[] = [];
  let deal: VoteResolution['deal'] = null;
  let cup: CupHit | null = null;
  // 🤝 كفالةٌ فشلت على هذا المحكوم (مافيا/مستقلّ): الكفيل يموت معه — قبل أيّ إعدام، فلا تختاره
  //    قنبلةُ الشيخ وهو ميّتٌ أصلاً. بلا كفيلٍ في الطاولة: null دائماً ولا شيء يتغيّر.
  const kafalaDead = takeKafalaDeath(state, winner.targetPhysicalId);
  /** ☕ إعدامٌ بيد المدينة: هل صدق الفنجان؟ إن رحلت القارئة يُقلب كرتُها مع المُعدَم */
  const cupCheck = (seat: number) => {
    const h = cupOnCityExecution(state, seat);
    if (!h) return;
    cup = h;
    if (h.departed) {
      const readerSeat = (state as any).cupState?.readerPhysicalId as number;
      const reader = state.players.find(p => p.physicalId === readerSeat);
      if (reader && !eliminated.includes(readerSeat)) {
        eliminated.push(readerSeat);
        revealedRoles.push({ physicalId: readerSeat, role: reader.role || 'CUP_READER' });
        causes.push({ physicalId: readerSeat, by: 'CUP_DEPARTED' as any });
      }
    }
  };

  // ☕ تصويتُ قدر الغد: المختوم يخرج حتماً — لا قنبلة ولا لعنة رماد ولا فوز للمهرّج ولا صدقَ فنجان (قرار ١١)
  const sealedSeat = winner.type === CandidateType.PLAYER && sealVoteSeat(state) === winner.targetPhysicalId
    ? winner.targetPhysicalId : null;
  if (sealedSeat != null) {
    const player = state.players.find(p => p.physicalId === sealedSeat)!;
    player.isAlive = false;
    eliminated.push(player.physicalId);
    revealedRoles.push({ physicalId: player.physicalId, role: player.role || 'UNKNOWN' });
    causes.push({ physicalId: player.physicalId, by: 'DAY_VOTE' });
    checkPolicewomanTrigger(state, player.physicalId);
    if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] };
    state.performanceTracking.eliminationLog.push({
      physicalId: player.physicalId, eliminatedBy: 'CUP_SEAL', round: state.round || 1, team: teamOfRole(player.role),
    });
    stampConfrontationOutcome(state, player.physicalId);
    settleSealVote(state, player.physicalId);
  } else if (winner.type === CandidateType.PLAYER) {
    // فوز لاعب عادي: يُقصى وتكشف هويته
    const player = state.players.find(p => p.physicalId === winner.targetPhysicalId);
    if (player) {
      player.isAlive = false;
      eliminated.push(player.physicalId);
      revealedRoles.push({ physicalId: player.physicalId, role: player.role || 'UNKNOWN' });
      causes.push({ physicalId: player.physicalId, by: 'DAY_VOTE' });
      checkPolicewomanTrigger(state, player.physicalId);

      // ── تتبع الإقصاء ──
      if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] };
      state.performanceTracking.eliminationLog.push({
        physicalId: player.physicalId,
        eliminatedBy: 'DAY_VOTE',
        round: state.round || 1,
        team: teamOfRole(player.role), // المحايد NEUTRAL — لا مكافأة إقصاء لأحد
      });
      // ⚔️ مواجهةُ الجولة نفسها على هذا المقعد تُختم نتيجتها (أثرها للطالب عند finalizeMatch)
      stampConfrontationOutcome(state, player.physicalId);
      // ☕ قبل القنبلة عمداً: القارئة التي رحلت الآن لا تُصيبها قنبلة الشيخ
      cupCheck(player.physicalId);

      // 🜂 لعنةُ الرماد — إن أعدمت المدينةُ العنقاء أخذ معه واحداً ممّن رفعوا أيديهم
      // 🔴 على الإعدام المباشر وحده لا على الصفقة: العنقاءُ مواطنٌ صالحٌ في الصفقة،
      //    فارتدادُها يُخرج صاحبَها أصلاً — واللعنةُ فوقها تجعلها ثلاثةً بضربةٍ واحدة.
      if (player.role === 'PHOENIX') armAshCurse(state, player.physicalId);

      // 💣 قدرة القنبلة — إذا المُقصى شيخ المافيا بالتصويت + القنبلة مفعلة
      if (player.role === 'GODFATHER' && state.config.bombEnabled !== false) {
        const gfId = player.physicalId;
        // اللاعبون الأحياء (بعد إقصاء شيخ المافيا) مرتبين بالرقم
        const alive = state.players
          .filter(p => p.isAlive && p.physicalId !== gfId)
          .sort((a, b) => a.physicalId - b.physicalId);

        if (alive.length > 0) {
          // أول لاعب حي رقمه أعلى (مع التفاف دائري)
          let abovePlayer = alive.find(p => p.physicalId > gfId);
          if (!abovePlayer) abovePlayer = alive[0]; // التفاف → أصغر رقم

          // أول لاعب حي رقمه أقل (مع التفاف دائري)
          let belowPlayer = [...alive].reverse().find(p => p.physicalId < gfId);
          if (!belowPlayer) belowPlayer = alive[alive.length - 1]; // التفاف → أكبر رقم

          // تجنب التكرار إذا لاعب واحد فقط
          const above = abovePlayer ? { physicalId: abovePlayer.physicalId, name: abovePlayer.name, role: abovePlayer.role || 'UNKNOWN' } : null;
          const below = belowPlayer && belowPlayer.physicalId !== abovePlayer?.physicalId
            ? { physicalId: belowPlayer.physicalId, name: belowPlayer.name, role: belowPlayer.role || 'UNKNOWN' }
            : null;

          state.pendingBomb = {
            godfatherPhysicalId: gfId,
            godfatherPlayerId: player.playerId || null,
            above,
            below,
          };
          console.log(`💣 Bomb ability triggered for Godfather #${gfId} — above: ${above?.physicalId || 'none'}, below: ${below?.physicalId || 'none'}`);
        }
      }
    }
  } else if (winner.type === CandidateType.DEAL) {
    // فوز اتفاقية
    const target = state.players.find(p => p.physicalId === winner.targetPhysicalId);
    // 🔮 صفقة النبوءة: صاحبُها العرّاف (من حالته السرّيّة)، وصاحبُها العلنيّ صفر
    const prophecy = isProphecyDeal(winner as any);
    const ownerSeat = prophecy ? prophecyOwnerSeat(state) : winner.initiatorPhysicalId;
    const initiator = state.players.find(p => p.physicalId === ownerSeat);

    if (target) {
      target.isAlive = false;
      eliminated.push(target.physicalId);
      revealedRoles.push({ physicalId: target.physicalId, role: target.role || 'UNKNOWN' });
      causes.push({ physicalId: target.physicalId, by: 'DEAL' });
      checkPolicewomanTrigger(state, target.physicalId);

      // إذا الدور غير معروف (null) → يُعامل كمواطن (الأسوأ للمُبادر)
      const targetIsMafia = target.role ? isMafiaRole(target.role) : false;
      // 🔴 ارتداد الصفقة يقع على **المواطن الصالح وحده** لا على كلّ من ليس مافيا.
      //    كان الشرط ثنائيّاً (مافيا / ليس مافيا)، فالمهرّج والسفّاح — وهما محايدان
      //    لا مواطنان — كانا يُسقطان صاحب الصفقة معهما. وفي حالة المهرّج
      //    كانت الخسارة مزدوجة: يفوز المهرّج بإقصائه **و** يخرج المواطن معه.
      //    المحايد لا يكسِب صاحب الصفقة ولا يُخرجه — نفس مذهب المحايد في بقيّة المحرّك.
      //    ودورٌ null يبقى مواطناً (teamOfRole(null) = CITIZEN) فلا يتغيّر الاحتياط أعلاه.
      const targetIsPlainCitizen = teamOfRole(target.role) === 'CITIZEN';
      const initiatorIsMafia = initiator && initiator.role ? isMafiaRole(initiator.role) : false;
      
      // الديل يعتبر ناجحاً ومستحقاً للنقاط فقط إذا كان المبادر (مواطن) وأخرج (مافيا).
      // إذا قام مافيا بعمل ديل على مافيا، فهو يعتبر ديل فاشل (لأنه أضر بفريقه) ولن يحصل على نقاط.
      // ⚖️ قرار المالك 2026-12-06: صفقةُ مواطنٍ على محايد ناجحة (السفّاح دائماً، والمهرّج والقارئة
      //    ما لم يفوزا بها — يُحسم ذلك عند الختم في ability-judge.judgeDeal، وهنا تقديرٌ للعرض).
      // 🟢 صفقةُ المحايد تُحسب كصفقة أيّ لاعب (قرار المالك 2026-12-06 مساءً) — على مافيا ناجحة.
      //    كانت تُعلَّم فاشلةً فيظهر للاعب «الهدف كان مواطناً» وهدفُه حرباية (مباراة 998).
      const isSuccessfulDeal = !initiatorIsMafia && (targetIsMafia || teamOfRole(target.role) === 'NEUTRAL');
      deal = { initiatorPhysicalId: winner.initiatorPhysicalId!, targetPhysicalId: winner.targetPhysicalId, success: isSuccessfulDeal };

      // ── تتبع نتيجة الاتفاقية ──
      if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] };
      // 🔮 صفقة النبوءة ليست صفقةً اختارها لاعب: لا تُحسب في صفقاته (لا مكسب ولا خصم — قرار ٤)،
      //    ونتيجتُها في حالة العرّاف (صادقة/كاذبة + الوصيّة) وتُكافأ في مرحلة الرانك.
      if (prophecy) {
        recordProphecyPassed(state, targetIsMafia);
        Object.assign(deal, { kind: 'PROPHECY', testamentPhysicalId: (state as any).oracleState?.testamentPhysicalId ?? null });
      }
      if (!prophecy) state.performanceTracking.dealOutcomes.push({
        initiatorPhysicalId: winner.initiatorPhysicalId!,
        targetPhysicalId: winner.targetPhysicalId,
        targetRole: target.role || 'UNKNOWN',
        success: isSuccessfulDeal,
        initiatorRole: initiator?.role ?? null,
      });
      state.performanceTracking.eliminationLog.push({
        physicalId: target.physicalId,
        eliminatedBy: 'DEAL',
        round: state.round || 1,
        team: teamOfRole(target.role), // المحايد NEUTRAL — لا مكافأة إقصاء لأحد
      });
      // ☕ هدفُ الصفقة إعدامٌ بيد المدينة — يُحسب لفنجانها (صاحبُ الصفقة المرتدّ لا يُحسب)
      cupCheck(target.physicalId);

      if (targetIsPlainCitizen && initiator) {
        initiator.isAlive = false;
        eliminated.push(initiator.physicalId);
        checkPolicewomanTrigger(state, initiator.physicalId);
        revealedRoles.push({ physicalId: initiator.physicalId, role: initiator.role || 'UNKNOWN' });
        causes.push({ physicalId: initiator.physicalId, by: 'DEAL_BACKFIRE' });
        // 🃏 سقوط صاحب الاتفاقية الخاطئة يُسجَّل بطريقةٍ مميّزة (قرار 2026-08-11):
        //    المدينة صوّتت على **هدفه** لا عليه — فمهرجٌ أسقط نفسه بديلٍ خاطئ
        //    لا يُحتسب «مُقصىً بالتصويت» ولا يفوز. فوزه حين يكون هو الهدف وحده.
        state.performanceTracking.eliminationLog.push({
          physicalId: initiator.physicalId,
          eliminatedBy: 'DEAL_BACKFIRE',
          round: state.round || 1,
          team: teamOfRole(initiator.role), // المحايد NEUTRAL — لا مكافأة إقصاء لأحد
        });
      }

      // 💣 قدرة القنبلة — إذا المُقصى شيخ المافيا بالديل + القنبلة مفعلة
      if (target.role === 'GODFATHER' && state.config.bombEnabled !== false) {
        const gfId = target.physicalId;
        const alive = state.players
          .filter(p => p.isAlive && p.physicalId !== gfId)
          .sort((a, b) => a.physicalId - b.physicalId);

        if (alive.length > 0) {
          let abovePlayer = alive.find(p => p.physicalId > gfId);
          if (!abovePlayer) abovePlayer = alive[0];

          let belowPlayer = [...alive].reverse().find(p => p.physicalId < gfId);
          if (!belowPlayer) belowPlayer = alive[alive.length - 1];

          const above = abovePlayer ? { physicalId: abovePlayer.physicalId, name: abovePlayer.name, role: abovePlayer.role || 'UNKNOWN' } : null;
          const below = belowPlayer && belowPlayer.physicalId !== abovePlayer?.physicalId
            ? { physicalId: belowPlayer.physicalId, name: belowPlayer.name, role: belowPlayer.role || 'UNKNOWN' }
            : null;

          state.pendingBomb = {
            godfatherPhysicalId: gfId,
            godfatherPlayerId: target.playerId || null,
            above,
            below,
          };
          console.log(`💣 Bomb ability triggered (DEAL) for Godfather #${gfId} — above: ${above?.physicalId || 'none'}, below: ${below?.physicalId || 'none'}`);
        }
      }
    }
  }

  // 🤝 الكفيل الذي مات مع مكفوله — يُقلب كرتُه معه
  if (kafalaDead != null) {
    eliminated.push(kafalaDead);
    revealedRoles.push({ physicalId: kafalaDead, role: 'GUARANTOR' });
    causes.push({ physicalId: kafalaDead, by: 'KAFALA' });
    checkPolicewomanTrigger(state, kafalaDead);
  }

  // 👥 معالجة ارتباط التوأمين بعد الإقصاء بالتصويت (قبل فحص الفوز)
  if (state.twinState && eliminated.length > 0) {
    for (const elId of eliminated) {
      const twinResult = processTwinBond(state, elId, 'DAY_VOTE');
      if (twinResult.triggered) {
        if (twinResult.type === 'SUICIDE') {
          const suicideEvent = applySuicide(state, twinResult);
          if (suicideEvent) {
            checkPolicewomanTrigger(state, twinResult.suicidePhysicalId!);
            // إضافة المنتحر لقائمة المُقصين لتظهر في الواجهة
            eliminated.push(twinResult.suicidePhysicalId!);
            revealedRoles.push({ physicalId: twinResult.suicidePhysicalId!, role: 'OLDER_BROTHER' });
            causes.push({ physicalId: twinResult.suicidePhysicalId!, by: 'TWIN_SUICIDE' });
            console.log(`👥 Twin suicide triggered in vote: Older Brother #${twinResult.suicidePhysicalId}`);
          }
        } else if (twinResult.type === 'TRANSFORM') {
          applyTransform(state, twinResult);
          console.log(`👥 Twin transform triggered in vote: Younger Brother #${twinResult.transformPhysicalId} → ${twinResult.newRole}`);
        }
        break;
      }
    }
  }

  // 🎭 فحص فوز محايد فوري (مثل المهرج — يفوز عند إقصائه بواسطة المدينة)
  // 🔴 الطريقة تُمرَّر **لكلّ مُقصىً على حدة**: في الاتفاقية هدفُ التصويت وحده
  //    طريقتُه DEAL — صاحبها الساقط معه (ديل خاطئ) طريقتُه DEAL_BACKFIRE فلا
  //    يفوز مهرجٌ أسقط نفسه باتفاقيةٍ على بريء. كانت تُمرَّر DEAL للجميع.
  let neutralWin: NeutralResult | null = null;
  const eliminationType = winner.type === CandidateType.DEAL ? 'DEAL' : 'DAY_VOTE';
  for (const elId of eliminated) {
    if (elId === sealedSeat) continue;   // ☕ المختوم لا يفوز بخروجه (لا مهرّج ولا غيره)
    try {
      const method = winner.type === CandidateType.DEAL && elId !== winner.targetPhysicalId
        ? 'DEAL_BACKFIRE'
        : eliminationType;
      const nw = await checkNeutralVoteWin(state, elId, method);
      if (nw) { neutralWin = nw; break; }
    } catch { /* المحرك الديناميكي غير متاح — نتجاهل */ }
  }

  // ⚖️ صفقةٌ أخرجت محايداً ففاز بخروجه = فاشلة (قرار المالك 2026-12-06) — يطابق judgeDeal عند الختم
  if (deal && neutralWin?.won && neutralWin.physicalId === deal.targetPhysicalId) {
    deal.success = false;
    const outs = state.performanceTracking?.dealOutcomes || [];
    for (let i = outs.length - 1; i >= 0; i--) {
      if (outs[i].targetPhysicalId === deal.targetPhysicalId && outs[i].initiatorPhysicalId === deal.initiatorPhysicalId) { outs[i].success = false; break; }
    }
  }

  // 🤡🔪 فوز محايد = اللعبة تنتهي فوراً
  let winResult: WinResult;
  if (neutralWin?.won) {
    state.winner = neutralWin.roleId === 'ASSASSIN' ? 'ASSASSIN' : 'JESTER';
    winResult = WinResult.GAME_CONTINUES; // لن يُستخدم — winner يُنهي اللعبة
  } else {
    // فحص شرط الفوز بعد الإقصاء (MAFIA/CITIZEN)
    winResult = checkWinCondition(state);
    if (winResult !== WinResult.GAME_CONTINUES) {
      state.winner = winResult === WinResult.MAFIA_WIN ? 'MAFIA' : 'CITIZEN';
    }
  }

  await setGameState(roomId, state);

  return { type: winner.type === CandidateType.DEAL ? 'DEAL_ELIMINATION' : 'ELIMINATION', eliminated, revealedRoles, causes, deal, winResult, neutralWin, cup };
}

// ── 📒 دفترُ «إقصاء المتعادلين» ──────────────────
// مسارُ إقصاء الكلّ (day.socket) كان يُقصي ولا يسجّل شيئاً: صفقةُ مواطنٍ ناجحة على الساحرة
// (مباراة 1075، 2026-12-11) لم تُحسب لصاحبها، ولم يدخل سقوطُ المتعادلين سجلَّ الإقصاء — ففاتت
// مكافأةُ إقصاء الخصم وجولاتُ البقاء، ولا يرى فاحصُ الفوز المهرّجَ مُقصىً بيد المدينة.
// القواعد نفسُها في resolveVoting أعلاه — لو اختلفا لاختلفت النقاط باختلاف المسار.

function ensureTracking(state: GameState) {
  if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] } as any;
  return state.performanceTracking!;
}
function logEliminationOnce(state: GameState, physicalId: number, eliminatedBy: string): void {
  const t = ensureTracking(state);
  if (t.eliminationLog.some(e => e.physicalId === physicalId)) return;   // النبض سجّل خاسره قبلنا
  const p = state.players.find(x => x.physicalId === physicalId);
  t.eliminationLog.push({ physicalId, eliminatedBy, round: state.round || 1, team: teamOfRole(p?.role) });
}

/** متعادلٌ سقط بإقصاء الكلّ: سجلُّ الإقصاء، ونتيجةُ صفقته إن كان هدفَ صفقة (لا صفقة النبوءة — قرار ٤) */
export function trackTieElimination(state: GameState, opts: { targetPhysicalId: number; viaDeal: boolean; ownerSeat?: number | null; prophecy?: boolean }): void {
  const target = state.players.find(p => p.physicalId === opts.targetPhysicalId);
  if (!target) return;
  logEliminationOnce(state, target.physicalId, opts.viaDeal ? 'DEAL' : 'DAY_VOTE');
  if (!opts.viaDeal || !opts.ownerSeat || opts.prophecy) return;
  const t = ensureTracking(state);
  if (t.dealOutcomes.some(d => d.initiatorPhysicalId === opts.ownerSeat && d.targetPhysicalId === target.physicalId)) return;
  const owner = state.players.find(p => p.physicalId === opts.ownerSeat);
  const ownerIsMafia = owner?.role ? isMafiaRole(owner.role) : false;
  const targetIsMafia = target.role ? isMafiaRole(target.role) : false;
  t.dealOutcomes.push({
    initiatorPhysicalId: opts.ownerSeat,
    targetPhysicalId: target.physicalId,
    targetRole: target.role || 'UNKNOWN',
    success: !ownerIsMafia && (targetIsMafia || teamOfRole(target.role) === 'NEUTRAL'),
    initiatorRole: owner?.role ?? null,
  });
}

/** صاحبُ صفقةٍ خابت سقط معها — ليس إقصاءً بالتصويت فلا يفوز به مهرّج */
export function trackTieBackfire(state: GameState, initiatorPhysicalId: number): void {
  logEliminationOnce(state, initiatorPhysicalId, 'DEAL_BACKFIRE');
}

// ── كسر التعادل ──────────────────────────────────

export enum TieBreakerAction {
  REVOTE = 'REVOTE',               // تصفير وإعادة
  NARROW = 'NARROW',               // حصر التصويت بين المتعادلين
  CANCEL = 'CANCEL',               // إلغاء التصويت
  ELIMINATE_ALL = 'ELIMINATE_ALL',  // إقصاء الجميع
}

export async function handleTieBreaker(
  roomId: string,
  action: TieBreakerAction,
  tiedCandidates?: Candidate[]
): Promise<GameState> {
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  switch (action) {
    case TieBreakerAction.REVOTE:
      // تصفير العدادات وإعادة الجولة لنفس الكروت
      state.votingState.totalVotesCast = 0;
      state.votingState.candidates.forEach(c => { c.votes = 0; c.voters = 0; });
      state.votingState.tieBreakerLevel = 1;
      state.votingState.playerVotes = {};
      state.votingState.leaderProxyVotes = {};
      if (state.votingState.durationSeconds) state.votingState.votingStartTime = Date.now();
      // مسح بيانات الجولة السابقة
      state.withdrawalState = null;
      state.justificationData = null;
      break;

    case TieBreakerAction.NARROW:
      // إخفاء الكل وإبقاء المتعادلين فقط
      if (tiedCandidates) {
        // 🔴 حقولُ المرشّح وحدها: العميل يرسل كائنات `justificationData.accused` وفيها
        //    `role` و`name` — وكانت تُحفظ كما هي وتُبثّ في day:voting-started لكلّ هاتف.
        state.votingState.candidates = tiedCandidates.map((c: any) => (c.type === CandidateType.DEAL
          ? { type: CandidateType.DEAL, id: c.id, initiatorPhysicalId: c.initiatorPhysicalId, targetPhysicalId: c.targetPhysicalId, votes: 0, voters: 0, ...(isProphecyDeal(c) ? { kind: 'PROPHECY' } : {}) }
          : { type: CandidateType.PLAYER, targetPhysicalId: c.targetPhysicalId, votes: 0, voters: 0 }) as Candidate);
        state.votingState.totalVotesCast = 0;
        state.votingState.tieBreakerLevel = 2;
        state.votingState.playerVotes = {};
        state.votingState.leaderProxyVotes = {};
        if (state.votingState.durationSeconds) state.votingState.votingStartTime = Date.now();
        // مسح بيانات الجولة السابقة
        state.withdrawalState = null;
        state.justificationData = null;
      }
      break;

    case TieBreakerAction.CANCEL:
      // إلغاء التصويت بدون إقصاء
      state.votingState.totalVotesCast = 0;
      state.votingState.candidates = [];
      state.votingState.tieBreakerLevel = 0;
      state.votingState.playerVotes = {};
      state.votingState.leaderProxyVotes = {};
      // مسح بيانات الجولة السابقة
      state.withdrawalState = null;
      state.justificationData = null;
      break;

    case TieBreakerAction.ELIMINATE_ALL:
      // إقصاء جميع المتعادلين
      if (tiedCandidates) {
        for (const candidate of tiedCandidates) {
          const physicalId = candidate.type === CandidateType.DEAL
            ? candidate.targetPhysicalId
            : candidate.targetPhysicalId;
          const player = state.players.find(p => p.physicalId === physicalId);
          if (player) {
            player.isAlive = false;
            checkPolicewomanTrigger(state, physicalId);
          }
        }
      }
      state.votingState.tieBreakerLevel = 0;
      break;
  }

  await setGameState(roomId, state);
  return state;
}
