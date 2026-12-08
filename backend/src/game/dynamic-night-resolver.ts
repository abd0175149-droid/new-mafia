// ══════════════════════════════════════════════════════
// 🌙 المحرك الديناميكي لتسوية الليل — Dynamic Night Resolver
// يقرأ قواعد التفاعل من DB ويطبقها بدلاً من if/else
// ══════════════════════════════════════════════════════

import type { GameState, MorningEvent, Player } from './state.js';
import {
  getAbilityDefs,
  getInteractionRuleDefs,
  getAbilitiesForRole,
  getRoleById,
  type AbilityDef,
  type InteractionRuleDef,
} from './definition-service.js';
import { isNeutralRole, Role, teamOfRole, witchDisabledUntil } from './roles.js';
import { processTwinBond, applySuicide, applyTransform, detectTwinDeaths } from './twin-engine.js';
import { applySheriffRevenge } from './sheriff-revenge.js';
import { applyPhoenix, isPhoenixDisabled, BURNING_ABILITIES, PHOENIX_SUPERSEDED, type PhoenixAttempt } from './phoenix-engine.js';
import { checkPolicewomanTrigger } from './night-resolver.js';
import { killHolderSeat } from './night-plan.js';
import { canSeatAssassinate, assassinStateFor, checkContractCompletion, completeContract, checkAssassinWin } from './assassin-engine.js';
import { canSeatMask, placeMask, readThroughMask } from './deceiver-engine.js';
import { openProphecyAtNightStart, settleProphecyAtNightEnd, expireProphecyIfUnresolved } from './oracle-engine.js';
import { recordCupRead, applyCupSeal } from './cup-engine.js';
import { settleDividedAtNightEnd } from './divided-engine.js';
import { judgeNight, recordAbility, priorInvestigationsOf } from './ability-judge.js';

// ── أنواع ────────────────────────────────────────────

export interface DynamicNightAction {
  abilityId: string;
  performerPhysicalId: number;
  targetPhysicalId: number | null;
  skipped: boolean;
  /** 🎲 هدفٌ عشوائيّ عند انتهاء الوقت (لم يختره اللاعب) — لا رانك له */
  random?: boolean;
}

export interface DynamicNightState {
  /**
   * مفتاحُ الإجراء: `مقعد الفاعل:معرّف القدرة`.
   *
   * 🔴 كان معرّفَ القدرة وحده — فلاعبان يحملان القدرةَ نفسَها يمحو ثانيهما أوّلَهما
   *    بصمت (الشيخُ والأخُ الأكبر كلاهما يحمل KILL في تعريف دوره). والقراءةُ هنا
   *    `Object.values` فلا يتأثّر المحرّك بشكل المفتاح — يتأثّر مَن يكتب فقط.
   */
  actions: Record<string, DynamicNightAction>;   // key = `${seat}:${abilityId}`
  lastTargets: Record<string, number>;            // abilityId → آخر هدف
}

/** مفتاحُ الإجراء المركّب — يُستعمل في الكتابة وفي الإلغاء معاً. */
export const actionKey = (a: { performerPhysicalId: number; abilityId: string }) =>
  `${a.performerPhysicalId}:${a.abilityId}`;

// ── بناء طابور الليل ─────────────────────────────────

/**
 * يبني قائمة القدرات النشطة لهذا الليل
 * يقرأ من الأدوار الحية في اللعبة الحالية
 */
export async function buildNightQueue(state: GameState): Promise<{abilityId: string; performerPhysicalId: number; nameAr: string; isDisabled?: boolean; disabledRoleName?: string}[]> {
  const alivePlayers = state.players.filter(p => p.isAlive && p.role);
  const allAbilities = await getAbilityDefs();

  const queue: {abilityId: string; performerPhysicalId: number; priority: number; nameAr: string; isDisabled?: boolean; disabledRoleName?: string}[] = [];

  const isDisabledNow = (p: Player) => p.disabledUntilRound != null && p.disabledUntilRound >= (state.round || 1);

  // 🔪 الاغتيالُ لحامل السلسلة وحده (MAFIA_KILL_PRIORITY) — كما في الليلة الواحدة والليل الآليّ.
  // 🔴 كان يُعطى لكلّ حيٍّ يحمل KILL في تعريف دوره، وفي الإنتاج لا يحمله إلّا الشيخ والأخ الأكبر:
  //    فإن مات الشيخ بلا توأمين لم تبقَ خطوةُ اغتيالٍ في الطابور (الحرباية والعاديّ بلا قدرة)،
  //    وإن عاش الشيخ والأخ الأكبر معاً أخذ كلٌّ منهما خطوة — والمفتاحُ المركّب يحفظهما فتقتل
  //    المافيا مرّتين في ليلة.
  const holder = killHolderSeat(state);
  const killDef = allAbilities.find(a => a.id === 'KILL');
  if (holder != null && killDef) {
    const hp = state.players.find(p => p.physicalId === holder)!;
    const dis = isDisabledNow(hp);
    queue.push({
      abilityId: 'KILL',
      performerPhysicalId: holder,
      priority: killDef.priority,
      nameAr: killDef.nameAr,
      isDisabled: dis || undefined,
      disabledRoleName: dis ? (hp.disabledRoleName || (hp.role as string)) : undefined,
    });
  }

  for (const player of alivePlayers) {
    const roleId = player.role as string;
    const abilities = await getAbilitiesForRole(roleId);

    // 🧙‍♀️ فحص التعطيل
    const isPlayerDisabled = isDisabledNow(player);

    for (const ability of abilities) {
      if (ability.id === 'KILL') continue; // للحامل وحده أعلاه
      if (ability.phase === 'NIGHT' || ability.phase === 'BOTH') {
        // معالجة خاصة: الممرضة تُفعّل فقط بعد موت الطبيب
        if (roleId === 'NURSE' && ability.id === 'PROTECT') {
          if (!state.nurseActivated) continue;
        }

        // 🔪 السفّاح: يقتل من أوّل ليلة (قرار المالك 2026-12-08) — مَن أكمل عقودَه لا يقتل
        // 🔪 بالمقعد — لكلّ سفّاحٍ حالتُه (أوّلَ ليلةٍ لا قتل، ومَن أكمل عقودَه لا يقتل)
        if (roleId === 'ASSASSIN' && ability.id === 'ASSASSINATE' && !canSeatAssassinate(state, player.physicalId)) continue;
        // 🎭 القناعُ ما دام له قناعٌ باقٍ (مرّةً، أو مرّتين من ٢٤)
        if (ability.id === 'MASK' && !canSeatMask(state, player.physicalId)) continue;

        queue.push({
          abilityId: ability.id,
          performerPhysicalId: player.physicalId,
          priority: ability.priority,
          nameAr: ability.nameAr,
          isDisabled: isPlayerDisabled || undefined,
          disabledRoleName: isPlayerDisabled ? (player.disabledRoleName || roleId) : undefined,
        });
      }
    }
  }

  // ترتيب حسب الأولوية
  queue.sort((a, b) => a.priority - b.priority);

  return queue.map(q => ({
    abilityId: q.abilityId,
    performerPhysicalId: q.performerPhysicalId,
    nameAr: q.nameAr,
    isDisabled: q.isDisabled,
    disabledRoleName: q.disabledRoleName,
  }));
}

// ── حساب الأهداف المتاحة ────────────────────────────

export async function getAvailableTargets(
  state: GameState,
  abilityId: string,
  performerPhysicalId: number,
  dynamicNight: DynamicNightState,
): Promise<Player[]> {
  const allAbilities = await getAbilityDefs();
  const ability = allAbilities.find(a => a.id === abilityId);
  if (!ability) return [];

  const performer = state.players.find(p => p.physicalId === performerPhysicalId);
  if (!performer) return [];

  const performerRole = await getRoleById(performer.role as string);
  const isMafia = performerRole?.team === 'MAFIA';

  // بناء قائمة أدوار كل فريق ديناميكياً من DB
  const { getRoleDefs } = await import('./definition-service.js');
  const allRoles = await getRoleDefs();
  const mafiaRoleIds = new Set(allRoles.filter(r => r.team === 'MAFIA').map(r => r.id));

  let candidates = state.players.filter(p => p.isAlive);

  // استثناء النفس
  if (ability.excludeSelf) {
    candidates = candidates.filter(p => p.physicalId !== performerPhysicalId);
  }

  // تصفية حسب نوع الهدف
  switch (ability.targetType) {
    case 'ENEMY':
      candidates = candidates.filter(p => {
        const role = p.role as string;
        if (isMafia) return !mafiaRoleIds.has(role);
        return mafiaRoleIds.has(role);
      });
      break;
    case 'ALLY':
      candidates = candidates.filter(p => {
        const role = p.role as string;
        if (isMafia) return mafiaRoleIds.has(role);
        return !mafiaRoleIds.has(role);
      });
      break;
    case 'ANY':
      // كل الأحياء (بعد استثناء النفس)
      break;
    case 'SELF':
      candidates = [performer];
      break;
    case 'NONE':
      return [];
  }

  // استثناء آخر هدف (قيد الطبيب) — «لا تكرار جولتين متتاليتين»، والنفسُ هدفٌ كأيّ هدف
  // 🔴 بمفتاح **اللاعب والقدرة** لا القدرةِ وحدها: كان المفتاح `PROTECT` مشتركاً، فحين
  //    يموت الطبيب وتصحو الممرّضة ترث آخرَ هدفٍ حماه هو ويُحذف من قائمتها بلا سبب.
  //    والاحتياطُ على المفتاح القديم للعبةٍ بدأت قبل هذا التغيير.
  if (ability.excludeLastTarget) {
    const lastTarget = dynamicNight.lastTargets[actionKey({ performerPhysicalId, abilityId })]
      ?? dynamicNight.lastTargets[abilityId];
    if (lastTarget !== undefined) {
      candidates = candidates.filter(p => p.physicalId !== lastTarget);
    }
  }

  // 🧙‍♀️ قيودُ الساحرة — لاعبٌ مختلفٌ كلَّ مرّة، والشرطيّةُ محرّمة
  if (abilityId === 'DISABLE_ABILITY') {
    const previousTargets = state.witchPreviousTargets || [];
    candidates = candidates.filter(p => !previousTargets.includes(p.physicalId));
    // 🔴 الشرطيّةُ كانت مُسقَطةً في المحرّك القديم وحده، فالطاولةُ الواحدة تسمح
    //    بتعطيلها في وضعِ ليلٍ وتمنعه في آخر. القيدُ واحدٌ الآن في المحرّكين.
    candidates = candidates.filter(p => p.role !== Role.POLICEWOMAN);
  }

  return candidates;
}

// ── تسوية الليل ──────────────────────────────────────

export async function resolveNightDynamic(
  state: GameState,
  dynamicNight: DynamicNightState,
): Promise<MorningEvent[]> {
  const events: MorningEvent[] = [];
  const actions = Object.values(dynamicNight.actions).filter(a => !a.skipped && a.targetPhysicalId !== null);
  const allAbilities = await getAbilityDefs();
  const rules = await getInteractionRuleDefs();

  // ترتيب حسب أولوية القدرة
  actions.sort((a, b) => {
    const aPrio = allAbilities.find(ab => ab.id === a.abilityId)?.priority ?? 99;
    const bPrio = allAbilities.find(ab => ab.id === b.abilityId)?.priority ?? 99;
    return aPrio - bPrio;
  });

  // تتبع الإجراءات الملغاة
  const cancelledActions = new Set<string>();

  // ⚖️ ما يلزم حكمَ القدرات بعد الحسم (game/ability-judge) — يُلتقط أثناء الحلقات ولا يغيّر شيئاً فيها.
  //    الأدوارُ والأحياءُ كما كانوا عند بداية الليل: يُحكم على اللاعب بما كان حين اختار.
  const roleAtStart = new Map<number, string>(state.players.map(p => [p.physicalId, (p.role as string) || 'UNKNOWN']));
  const aliveAtStart = new Set<number>(state.players.filter(p => p.isAlive).map(p => p.physicalId));
  const voidedActions = new Set<string>();
  const lateImmuneActions = new Set<string>();
  const blocks: Array<{ attackerKey: string; attackAbility: string; protectorSeat: number; targetSeat: number }> = [];
  const priorInvestigations = priorInvestigationsOf(state);

  // ═══ 🧙‍♀️ معالجة التعطيل أولاً (قبل قواعد التفاعل) ═══
  // يجب تعطيل اللاعب وإلغاء إجراؤه قبل تقييم قواعد التفاعل — وإلا قد تُلغي حمايةٌ
  // مُعطَّلة اغتيالاً صحيحاً (مثال: الساحرة تُعطّل الطبيب، لكن قاعدة KILL+PROTECT كانت
  // تُلغي الاغتيال قبل أن يُلغى PROTECT المُعطَّل → كان التعطيل بلا أثر).
  for (const action of actions) {
    const ability = allAbilities.find(a => a.id === action.abilityId);
    if ((ability?.effectType as string) !== 'DISABLE') continue;

    const target = state.players.find(p => p.physicalId === action.targetPhysicalId);
    if (!target) continue;

    // جولتان بالضبط (جولة التعطيل والتي تليها) — ثابتٌ لا يقرأ إعداد الطاولة
    target.disabledUntilRound = witchDisabledUntil(state.round || 1);
    target.disabledRoleName = target.role || 'UNKNOWN';

    // تسجيل الهدف لمنع التكرار
    if (!state.witchPreviousTargets) state.witchPreviousTargets = [];
    if (!state.witchPreviousTargets.includes(target.physicalId)) {
      state.witchPreviousTargets.push(target.physicalId);
    }

    events.push({
      type: 'ABILITY_DISABLED' as any,
      targetPhysicalId: target.physicalId,
      targetName: target.name,
      extra: {
        disabledRole: target.role,
        disabledUntilRound: target.disabledUntilRound,
      },
      revealed: false,
    });
    console.log(`🧙‍♀️ Witch disabled ${target.name} (${target.role}) until round ${target.disabledUntilRound}`);
  }

  // ═══ إلغاء إجراءات اللاعبين المعطّلين (قبل قواعد التفاعل) ═══
  // 🔴 يُلغى فعلُ المعطَّل هو، لا كلُّ فعلٍ من نوع قدرته: مقعدٌ آخر يحمل القدرةَ
  //    نفسَها ولم يُعطَّل يبقى فعلُه قائماً.
  for (const action of actions) {
    const performer = state.players.find(p => p.physicalId === action.performerPhysicalId);
    if (performer?.disabledUntilRound != null && performer.disabledUntilRound >= (state.round || 1)) {
      cancelledActions.add(actionKey(action));
      voidedActions.add(actionKey(action));
      // 🔒 للموجّه وحده (2026-11-22): القنّاصُ المعطَّل يقنص على هاتفه ولا يحدث شيء —
      //    فيرى الموجّهُ في المراجعة قنصاً ثمّ لا يجده في الصباح. السطرُ يقول لماذا.
      //    لا يُعرض على الشاشة ولا يصل الهواتف (displayable:false في الواجهات).
      const target = state.players.find(p => p.physicalId === action.targetPhysicalId);
      events.push({
        type: 'ABILITY_VOIDED' as any,
        targetPhysicalId: action.targetPhysicalId as number,
        targetName: target?.name,
        performerPhysicalId: performer.physicalId,
        performerName: performer.name,
        revealed: false,
        extra: { abilityId: action.abilityId, performerRole: performer.role, disabledUntilRound: performer.disabledUntilRound },
      } as any);
    }
  }

  // ═══ 🔮 العرّاف: نبوءةُ نهارٍ مضى ولم تُحسم تنطفئ، ثمّ يُفتح الصندوقان من أحياء البداية (قبل أيّ قتل) ═══
  //    بعد التعطيل عمداً: عرّافٌ عطّلته الساحرة الليلة يُلغى طلبه ولا تُستهلك نبوءته.
  expireProphecyIfUnresolved(state);
  openProphecyAtNightStart(state, events);

  // ═══ فحص قواعد التفاعل (تتجاهل الإجراءات المُلغاة مسبقاً، كحماية مُعطَّلة بالساحرة) ═══
  // 🔴 كلُّ زوجٍ مطابقٍ لا أوّلُ زوجٍ: كانت `find` تأخذ أوّل إجراءٍ بكلّ قدرة، فلو
  //    حمى طبيبان هدفين مختلفين لَفُحص أحدُهما وأُهمل الآخر.
  for (const rule of rules) {
    const listA = actions.filter(a => a.abilityId === rule.abilityA);
    const listB = actions.filter(a => a.abilityId === rule.abilityB);

    for (const actionA of listA) {
      for (const actionB of listB) {
        if (actionA === actionB) continue;
        // إن كان أحد الإجراءين مُلغى أصلاً (مثلاً PROTECT مُعطَّل) فالقاعدة لا تنطبق
        if (cancelledActions.has(actionKey(actionA)) || cancelledActions.has(actionKey(actionB))) continue;

        let applies = false;
        switch (rule.condition) {
          case 'SAME_TARGET':
            applies = actionA.targetPhysicalId === actionB.targetPhysicalId;
            break;
          case 'ALWAYS':
            applies = true;
            break;
        }

        if (!applies) continue;

        switch (rule.resolution) {
          case 'B_CANCELS_A': {
            cancelledActions.add(actionKey(actionA));
            blocks.push({ attackerKey: actionKey(actionA), attackAbility: actionA.abilityId, protectorSeat: actionB.performerPhysicalId, targetSeat: actionA.targetPhysicalId as number });
            const targetA = state.players.find(p => p.physicalId === actionA.targetPhysicalId);
            if (targetA) {
              // 🛡️ مَن أُبطل فعلُه ومَن أبطله — بالشكل الذي يكتبه المحرّك القديم
              //    (`blockedAbility` + الحامي فاعلاً). بلاهما يتساوى في الملخّص اغتيالٌ
              //    محبَط وقنصٌ محبَط على المقعد نفسه.
              const protector = state.players.find(p => p.physicalId === actionB.performerPhysicalId);
              const attacker = state.players.find(p => p.physicalId === actionA.performerPhysicalId);
              events.push({
                type: rule.resultEvent as any,
                targetPhysicalId: targetA.physicalId,
                targetName: targetA.name,
                performerPhysicalId: protector?.physicalId,
                performerName: protector?.name,
                revealed: false,
                extra: {
                  blockedAbility: actionA.abilityId,
                  attackerPhysicalId: attacker?.physicalId,
                  attackerName: attacker?.name,
                },
              });
            }
            break;
          }
          case 'A_CANCELS_B':
            cancelledActions.add(actionKey(actionB));
            break;
          case 'BOTH_CANCEL':
            cancelledActions.add(actionKey(actionA));
            cancelledActions.add(actionKey(actionB));
            break;
        }
      }
    }
  }

  // 🔥 مقعدُ العنقاء ومحاولاتُ إخراجه — تُجمع أثناء الحلقة ويُحكم فيها بعدها
  const phoenixSeatNow = state.phoenixState?.seat ?? null;
  const phoenixLive = phoenixSeatNow != null
    && state.players.find(p => p.physicalId === phoenixSeatNow)?.isAlive !== false
    && !isPhoenixDisabled(state);
  const phoenixAttempts: PhoenixAttempt[] = [];

  // تطبيق التأثيرات للإجراءات غير الملغاة
  for (const action of actions) {
    if (cancelledActions.has(actionKey(action))) continue;
    // 🔥 تسجيلُ المحاولة قبل تنفيذها — الحكمُ يجري بعد استقرار الوفيات كلِّها
    if (phoenixLive && action.targetPhysicalId === phoenixSeatNow && BURNING_ABILITIES.has(action.abilityId)) {
      phoenixAttempts.push({ performerSeat: action.performerPhysicalId, abilityId: action.abilityId });
    }

    const ability = allAbilities.find(a => a.id === action.abilityId);
    if (!ability) continue;

    const target = state.players.find(p => p.physicalId === action.targetPhysicalId);
    if (!target) continue;

    // 🚪 حصانة ليلة الدخول (القرار 21): الداخلُ المتأخّر لا يُقتل في ليلته الأولى
    if ((ability.effectType === 'ELIMINATE' || ability.effectType === 'CONDITIONAL_ELIMINATE')
        && (target as any).lateImmuneRound != null && Number((target as any).lateImmuneRound) === Number(state.round)) {
      lateImmuneActions.add(actionKey(action));
      events.push({ type: 'ASSASSINATION_BLOCKED', targetPhysicalId: target.physicalId, targetName: target.name, revealed: false, extra: { lateImmune: true } } as any);
      continue;
    }

    switch (ability.effectType) {
      case 'ELIMINATE': {
        // 🔪 فحص: هل المنفذ هو السفّاح؟
        const performer = state.players.find(p => p.physicalId === action.performerPhysicalId);
        const isAssassinAction = performer?.role === 'ASSASSIN';
        // 🔪🔪 عقودُ هذا السفّاح بعينه — المتنافسون لا يُكمل أحدُهم عقودَ الآخر
        const myAssassin = isAssassinAction ? assassinStateFor(state, action.performerPhysicalId) : null;

        if (isAssassinAction && myAssassin) {
          // ── منطق السفّاح (أولوية: يُحتسب العقد حتى لو استهدف القناص و/أو المافيا نفس اللاعب) ──
          const mafiaKillAction = actions.find(a =>
            a.abilityId === 'KILL' && a.targetPhysicalId === action.targetPhysicalId && !cancelledActions.has(actionKey(a))
          );
          const alsoKilledByMafia = !!mafiaKillAction;
          const sniperAction = actions.find(a => {
            if (cancelledActions.has(actionKey(a))) return false;
            if (a.targetPhysicalId !== action.targetPhysicalId) return false;
            const ab = allAbilities.find(x => x.id === a.abilityId);
            return ab?.effectType === 'CONDITIONAL_ELIMINATE'; // القنص
          });
          const alsoSniped = !!sniperAction;

          target.isAlive = false;

          // 🔥 هدفٌ سيُبعَث ⇒ لا عقدَ يُحتسب: العقدُ مشروطٌ بخروج الهدف، والعنقاءُ لا يخرج.
          //    والسفّاحُ يحترق في المرحلة ٤٫٥ فيخسر فوراً.
          const willRebirth = phoenixLive && target.physicalId === phoenixSeatNow
            && (state.phoenixState?.rebirthsLeft ?? 0) > 0;

          // ✅ فحص إنجاز العقد — أولوية السفّاح: لا يُلغى الإنجاز عند مشاركة الهدف مع القناص/المافيا
          const seat = action.performerPhysicalId;
          const result = willRebirth
            ? { completed: false, contractId: -1, contractIndex: -1 }
            : checkContractCompletion(state, target.physicalId, false, seat);
          let assassinWon = false;
          if (result.completed) {
            completeContract(state, result.contractIndex, state.round || 1, seat, target.physicalId);
            if (checkAssassinWin(state, seat)) { myAssassin.won = true; assassinWon = true; }
          }

          events.push({
            type: 'ASSASSIN_KILL' as any,
            targetPhysicalId: target.physicalId,
            targetName: target.name,
            performerPhysicalId: action.performerPhysicalId,
            performerName: performer?.name,
            revealed: false,
            extra: {
              targetRole: target.role,
              contractCompleted: result.completed,
              contractId: result.completed ? result.contractId : undefined,
              assassinWon,
              alsoKilledByMafia,
              alsoSniped,
              sharedTarget: alsoKilledByMafia || alsoSniped,
            },
          });
          break;
        }

        // ── المنطق العادي (مافيا) ──
        target.isAlive = false;
        events.push({
          type: (ability.effectOnSuccess || 'ASSASSINATION') as any,
          targetPhysicalId: target.physicalId,
          targetName: target.name,
          revealed: false,
          extra: { targetRole: target.role },
        });
        break;
      }

      case 'SILENCE':
        target.isSilenced = true;
        events.push({
          type: 'SILENCED',
          targetPhysicalId: target.physicalId,
          targetName: target.name,
          revealed: false,
        });
        break;

      case 'REVEAL_TEAM': {
        const targetRole = await getRoleById(target.role as string);
        // خداع الحرباية (إلا إذا معطّلة بالساحرة)
        let revealedTeam = targetRole?.team || 'CITIZEN';
        const isChameleonDisabled = target.disabledUntilRound != null && target.disabledUntilRound >= (state.round || 1);
        if (target.role === 'CHAMELEON' && !isChameleonDisabled) {
          revealedTeam = 'CITIZEN'; // يظهر كمواطن
        }
        // 🔪 خداع السفّاح — يظهر كمواطن
        if (target.role === 'ASSASSIN') {
          revealedTeam = 'CITIZEN';
        }
        // 🎭 قناعُ المُضلّل: أوّلُ قراءةٍ تلمسه تنقلب ويحترق (ثأرُ الشريف يبقى بالحقيقة)
        const masked = readThroughMask(state, target.physicalId, revealedTeam, 'SHERIFF');
        revealedTeam = masked.shown;
        if (masked.mask) {
          const decSeat = (state as any).deceiverState?.deceiverPhysicalId as number | undefined;
          events.push({
            type: 'MASK_BURNED',
            targetPhysicalId: target.physicalId,
            targetName: target.name,
            performerPhysicalId: decSeat,
            performerName: state.players.find(p => p.physicalId === decSeat)?.name,
            revealed: false,
            extra: { shownAs: masked.shown, burnedBy: 'SHERIFF', placedRound: masked.mask.placedRound },
          } as any);
        }

        events.push({
          type: 'SHERIFF_RESULT',
          targetPhysicalId: target.physicalId,
          targetName: target.name,
          // 🔴 المفتاحان معاً — و`result` هو الذي تقرؤه الواجهات كلُّها (الموجّه
          //    والمضيف وفلاتر). كان هذا المحرّك يكتب `team` وحده والمحرّك القديم
          //    يكتب `result` وحده، فكلُّ تحقيقٍ يمرّ من هنا كان يُعرَض **«مواطن»**
          //    مهما كان الهدف: القارئ يجد `undefined` ويقع على فرع المواطن.
          //    عطلٌ صامتٌ تماماً — لا خطأ ولا سجلّ، ونتيجةٌ معكوسةٌ في يد الشريف.
          extra: { result: revealedTeam, team: revealedTeam, performerPhysicalId: action.performerPhysicalId },
          revealed: false,
        });
        break;
      }

      case 'CONDITIONAL_ELIMINATE': {
        // القنص — إذا أصاب مافيا أو محايد يموت الهدف، وإلا يموت القناص معه
        const targetRole = await getRoleById(target.role as string);
        const sniper = state.players.find(p => p.physicalId === action.performerPhysicalId);

        if (targetRole?.team === 'MAFIA' || targetRole?.team === 'NEUTRAL' || (target.role && isNeutralRole(target.role as string))) {
          target.isAlive = false;
          events.push({
            type: 'SNIPE_MAFIA',
            targetPhysicalId: target.physicalId,
            targetName: target.name,
            // 🃏 دورُ الهدف — بلا هذا الحقل لا كرتَ في كشف الصباح إطلاقاً:
            //    كلُّ حدثِ خروجٍ في الواجهة مشروطٌ بـ`extra.targetRole`.
            //    المحرّكُ القديم يحمله (night-resolver) وهذا أسقطه عند إعادة الكتابة.
            extra: { sniperName: sniper?.name, targetRole: target.role },
            revealed: false,
          });
        } else if (phoenixLive && target.physicalId === phoenixSeatNow) {
          // 🔥 العنقاء: يُخرَج مبدئيّاً ويُردّ في المرحلة ٤٫٥ إن كان له رصيد.
          //    ولا يُطبَّق ارتدادُ «إصابة مواطنٍ صالح» فوقه — القنّاصُ يحترق بالبعث
          //    والإخراجُ واحدٌ لا اثنان. ولا حدثَ قنصٍ يُنشَر: الحدثُ حدثُ احتراق.
          target.isAlive = false;
        } else {
          target.isAlive = false;
          if (sniper) sniper.isAlive = false;
          events.push({
            type: 'SNIPE_CITIZEN',
            targetPhysicalId: target.physicalId,
            targetName: target.name,
            // 🃏 `targetRole` شرطُ ظهور الكرتين معاً (كرتُ القنّاص وكرتُ هدفه)
            extra: { sniperPhysicalId: action.performerPhysicalId, sniperName: sniper?.name, targetRole: target.role },
            revealed: false,
          });
        }
        break;
      }

      case 'BLOCK_ELIMINATE':
        // الحماية — لا تأثير مباشر، التأثير يأتي من قواعد التفاعل
        break;

      case 'PASSIVE': {
        // ☕ قراءة الفنجان: مَن ستعدمه المدينة غداً
        if (action.abilityId === 'READ_CUP') { recordCupRead(state, action.performerPhysicalId, target.physicalId, events); break; }
        // 🎭 القناع (أولويّته قبل التحقيق): قراءةُ الليلة نفسها تلمسه إن وقعت عليه
        if (action.abilityId !== 'MASK') break;
        const mask = placeMask(state, action.performerPhysicalId, target.physicalId);
        if (mask) {
          const performer = state.players.find(p => p.physicalId === action.performerPhysicalId);
          events.push({
            type: 'MASK_PLACED',
            targetPhysicalId: target.physicalId,
            targetName: target.name,
            performerPhysicalId: action.performerPhysicalId,
            performerName: performer?.name,
            revealed: false,
            extra: { targetRole: target.role, masksLeft: (state as any).deceiverState?.masksLeft ?? 0 },
          } as any);
        }
        break;
      }
    }

    // تحديث آخر هدف — بمفتاح اللاعب والقدرة (انظر قيد excludeLastTarget أعلاه)
    dynamicNight.lastTargets[actionKey(action)] = action.targetPhysicalId!;
  }

  // ═══ 🔥 العنقاء — المرحلة ٤٫٥ ═══
  // 🔴 بعد استقرار وفيات الليل كلِّها وقبل الشرطيّة والتوأمين: الحكمُ داخل حلقة
  //    الآثار كان سيُحرق أوّلَ مُنفّذٍ وحده وينجو الباقيان لأنّ الهدفَ صار ميّتاً.
  //    والمحترقُ يجب أن يُحسب في عتبة الشرطيّة ورابط الأخوين.
  if (phoenixAttempts.length > 0) {
    const out = applyPhoenix(state, phoenixAttempts);
    // 🔴 مَن نجا لا يُعلَن مقتولاً: أحداثُ الإخراج التي وقعت عليه تُحذف ويحلّ
    //    محلَّها حدثُ النهوض. تركُها كان يجعل ملخّصَ الصباح يعلن «اغتيالاً
    //    ناجحاً» على مقعدٍ يقف حيّاً أمام الطاولة — والموجّه يكشفه بيده.
    if (out.survived) {
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i];
        if (e.targetPhysicalId === phoenixSeatNow && PHOENIX_SUPERSEDED.has(e.type)) {
          events.splice(i, 1);
        }
      }
    }
    events.push(...out.events);
  }

  // ═══ 🕵️ ثأرُ الشريف — مَن سأل عنه يموت معه ═══
  // 🔴 هنا لا في حلقة التأثيرات: القاعدة معلَّقةٌ بموت الشريف، وموتُه قد يقع
  //    بأيّ قدرةٍ لاحقة في الترتيب (اغتيالٌ أو قنصٌ أو سفّاح). الحكمُ قبل
  //    استقرار الوفيات كلِّها حكمٌ على حالةٍ عابرة.
  // 🔴 وقبل الشرطية والتوأمين عمداً: الخارجُ بهذه القاعدة قد يكون الأخَ الأكبر
  //    فينقلب أخوه، وقد تكون وفاتُه هي التي تُكمل عتبة الشرطية.
  for (const ev of [...events]) {
    if (ev.type !== 'SHERIFF_RESULT') continue;
    const revenge = await applySheriffRevenge(state, {
      sheriffPhysicalId: (ev.extra?.performerPhysicalId as number) ?? ev.performerPhysicalId,
      investigatedPhysicalId: ev.targetPhysicalId,
    });
    if (revenge) events.push(revenge);
  }

  // ═══ ☕ قدرُ الغد: يُفتح الختمُ بعد أفعال الليلة كلّها (يحترق إن مات صاحبه الليلة) ═══
  //    المختوم لا يموت هنا: يخرج بتصويت النهار الإجباريّ (تصحيح المالك 2026-12-04) — فالشرطيّة
  //    والتوأمان يُحسبان له في resolveVoting لا هنا.
  applyCupSeal(state, events);

  // ═══ 👮‍♀️ فحص تفعيل الشرطية لكل من مات هذه الليلة (مطابق للمحرك القديم) ═══
  // (كان مفقوداً في المحرك الديناميكي — فلم تكن تُفعّل الشرطية عند قتلها ليلاً ولا تُحتسب
  //  وفيات المواطنين نحو عتبتها. هذا إصلاح لتطابق سلوك المحرك القديم.)
  const deadThisNight: number[] = [];
  for (const ev of events) {
    if (['ASSASSINATION', 'SNIPE_MAFIA', 'SNIPE_CITIZEN', 'ASSASSIN_KILL', 'SHERIFF_REVENGE', 'PHOENIX_BURN'].includes(ev.type)) {
      // إزالة التكرار: قد يظهر نفس اللاعب في حدثين (اغتيال المافيا + اغتيال السفّاح على نفس الهدف)
      if (!deadThisNight.includes(ev.targetPhysicalId)) deadThisNight.push(ev.targetPhysicalId);
      if (ev.type === 'SNIPE_CITIZEN' && ev.extra?.sniperPhysicalId) {
        const sid = ev.extra.sniperPhysicalId as number;
        if (!deadThisNight.includes(sid)) deadThisNight.push(sid);
      }
    }
  }
  // الشرطية أولاً كي تُفعّل صلاحيتها وتُحسب وفيات نفس الليلة
  deadThisNight.sort((a, b) => {
    const ra = state.players.find(p => p.physicalId === a)?.role;
    const rb = state.players.find(p => p.physicalId === b)?.role;
    if (ra === Role.POLICEWOMAN) return -1;
    if (rb === Role.POLICEWOMAN) return 1;
    return 0;
  });
  for (const pid of deadThisNight) checkPolicewomanTrigger(state, pid);

  // ═══ 👥 معالجة ارتباط التوأمين (قبل الإرجاع) ═══
  if (state.twinState) {
    // كشف موت الأخوين بالحالة الفعلية (isAlive) لا بنوع الحدث — مستقل عن effect_on_success
    const nightDeaths = detectTwinDeaths(state);

    for (const deadId of nightDeaths) {
      const twinResult = processTwinBond(state, deadId, 'NIGHT_DYNAMIC');
      if (twinResult.triggered) {
        if (twinResult.type === 'SUICIDE') {
          const suicideEvent = applySuicide(state, twinResult);
          if (suicideEvent) {
            events.push(suicideEvent);
            checkPolicewomanTrigger(state, twinResult.suicidePhysicalId!);
          }
        } else if (twinResult.type === 'TRANSFORM') {
          const transformEvent = applyTransform(state, twinResult);
          if (transformEvent) events.push(transformEvent);
        }
        break;
      }
    }
  }

  // ═══ 🔮 العرّاف: تحترق النبوءة إن مات هو أو صاحب الاسم قبل الصباح ═══
  settleProphecyAtNightEnd(state, events);

  // ═══ ⚖️ المنقسم: من لم يختر في ليلته بقي مع المدينة، وإعلانُ الجانب صباحاً بلا رقمه ═══
  settleDividedAtNightEnd(state, events);

  // ═══ ⚖️ حكمُ القدرات + سجلُّ الليلة + وفياتُ الليل (2026-12-06) ═══
  // 🔴 هذا المحرّك لم يكن يسجّل شيئاً منذ آب: لا قدرة ولا موتاً ليليّاً — فلم يأخذ
  //    أحدٌ رانكاً على قدرته طوال الموسم. والحكمُ بعد استقرار كلّ شيء (العنقاء والتوأمان)
  //    كي يُعرف مَن مات فعلاً. لا يمسّ نتيجةَ الليل: يقرأ فقط ويكتب في سجلّ الأداء.
  try {
    recordNightPerformance(state, {
      actions, roleAtStart, aliveAtStart, voidedActions, cancelledActions, lateImmuneActions, blocks,
      priorInvestigations, events,
    });
  } catch (e: any) {
    console.warn(`⚠️ [night-judge] round ${state.round}:`, e?.message);
  }

  return events;
}

function recordNightPerformance(state: GameState, c: {
  actions: DynamicNightAction[]; roleAtStart: Map<number, string>; aliveAtStart: Set<number>;
  voidedActions: Set<string>; cancelledActions: Set<string>; lateImmuneActions: Set<string>;
  blocks: Array<{ attackerKey: string; attackAbility: string; protectorSeat: number; targetSeat: number }>;
  priorInvestigations: Set<string>; events: MorningEvent[];
}): void {
  if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] };
  const pt = state.performanceTracking;
  const round = state.round || 1;
  const isAliveAfter = (seat: number) => state.players.find(p => p.physicalId === seat)?.isAlive !== false;

  const maskBurnedBySheriff = c.events
    .filter(e => e.type === 'MASK_BURNED' && (e.extra as any)?.burnedBy === 'SHERIFF' && e.performerPhysicalId != null)
    .map(e => e.performerPhysicalId as number);

  for (const entry of judgeNight({
    round, roleAtStart: c.roleAtStart, actions: c.actions, keyOf: actionKey,
    voided: c.voidedActions, cancelled: c.cancelledActions, blocks: c.blocks, lateImmune: c.lateImmuneActions,
    isAliveAfter, maskBurnedBySheriff, priorInvestigations: c.priorInvestigations,
  })) recordAbility(state, entry);

  // 💀 وفياتُ الليل — كانت غائبةً عن سجلّ الإقصاء: لا مكافأةَ إقصاءٍ للفريق، وخبرةُ نجاةٍ كاملة للمقتول
  const sniped = new Set<number>();
  for (const e of c.events) {
    if (e.type === 'SNIPE_MAFIA' || e.type === 'SNIPE_CITIZEN') sniped.add(e.targetPhysicalId);
    if (e.type === 'SNIPE_CITIZEN' && (e.extra as any)?.sniperPhysicalId != null) sniped.add((e.extra as any).sniperPhysicalId);
  }
  const deaths: number[] = [];
  for (const seat of c.aliveAtStart) {
    if (isAliveAfter(seat)) continue;
    deaths.push(seat);
    if (pt.eliminationLog.some(x => x.physicalId === seat)) continue;
    pt.eliminationLog.push({
      physicalId: seat, eliminatedBy: sniped.has(seat) ? 'SNIPER' : 'NIGHT_KILL', round,
      team: teamOfRole(c.roleAtStart.get(seat)),
    });
  }

  // 🌙 السجلّ الخام — يُحفظ مع المباراة فتُعاد القواعد عليه لاحقاً بلا تخمين
  if (!pt.nightLog) pt.nightLog = [];
  pt.nightLog.push({
    round,
    actions: c.actions.filter(a => a.targetPhysicalId != null).map(a => ({
      seat: a.performerPhysicalId, role: c.roleAtStart.get(a.performerPhysicalId) || 'UNKNOWN', ability: a.abilityId,
      target: a.targetPhysicalId, targetRole: a.targetPhysicalId != null ? (c.roleAtStart.get(a.targetPhysicalId) ?? null) : null,
      ...(a.random ? { random: true } : {}),
      ...(c.voidedActions.has(actionKey(a)) ? { voided: true } : c.cancelledActions.has(actionKey(a)) ? { cancelled: true } : {}),
    })),
    blocks: c.blocks.map(b => ({ attacker: Number(b.attackerKey.split(':')[0]), ability: b.attackAbility, protector: b.protectorSeat, target: b.targetSeat })),
    deaths,
  });
}

// ── إنشاء حالة ليل فارغة ────────────────────────────

export function createDynamicNightState(prevState?: DynamicNightState): DynamicNightState {
  return {
    actions: {},
    lastTargets: prevState?.lastTargets || {},
  };
}
