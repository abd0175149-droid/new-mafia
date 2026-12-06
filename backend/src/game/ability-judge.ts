// ══════════════════════════════════════════════════════
// ⚖️ حكمُ القدرات والصفقات — المصدرُ الواحد لـ«هل أصاب اللاعب؟» ولـ«كم يأخذ؟»
//
// قرارات المالك (2026-12-06) — «كلّ قدرةٍ صحيحةٍ لكلّ كرتٍ لازم ياخذ عليها رانك»:
//   • الشريف: سؤالٌ عن مافيا = قيمةٌ كاملة، وعن غير المافيا = نصفها (الحكمُ بحقيقة الكرت:
//     الحرباية مافيا ولو ظهرت مواطنة، والمحايدُ «غير مافيا» = نصف). السؤالُ عن مقعدٍ سُئل عنه
//     قبلاً لا يُحسب ثانيةً (لا حصادَ بتكرار السؤال عن صديقٍ مؤكَّد).
//   • الطبيب والممرّضة: صحيحٌ إن صدّت الحمايةُ قتلاً كان سيضرّ المدينة، وغير ذلك صفر بلا خصم.
//   • القنّاص: يُحكم على اختياره ولو صدّه الطبيب — مافيا أو محايد = صحيح، مواطن = ضررٌ بالفريق.
//   • الشرطيّة: مثل القنّاص تماماً.
//   • الساحرة: صحيحٌ إن عطّلت لاعباً من غير المافيا يملك قدرةً يوقفها التعطيل فعلاً.
//   • القدرات شبه التلقائيّة (اغتيال المافيا الناجح، والإسكات) = نصف القيمة (القيمةُ في الإعدادات).
//   • المُضلّل: صحيحٌ حين يخدع قناعُه الشريفَ فعلاً. الكفيل: صحيحٌ حين يكفل مواطناً فينقذه.
//   • القدرةُ الخاطئة لا تخصم شيئاً — إلّا من أضرّ بفريقه (قنصُ مواطن، أو شرطيّةٌ تُعدم مواطناً).
//   • الهدفُ العشوائيّ عند انتهاء الوقت لا يأخذ ولا يخسر (لم يختره اللاعب).
//   • صفقةُ مواطنٍ على محايد: ناجحةٌ على السفّاح، وعلى المهرّج وقارئة الفنجان ما لم يفز
//     المُستهدَف — فإن فاز بها فهي صفقةٌ فاشلة. وصفقةُ المافيا لا تُحسب «غدراً» إلّا على مافيا.
//   • صفقةُ المحايد (المهرّج، السفّاح، قارئة الفنجان) تُحسب كصفقة أيّ لاعب — على مافيا يأخذ،
//     وعلى مواطنٍ يخسر (قرار المالك 2026-12-06 مساءً؛ كانت قبلها «لا شيء»).
//
// 🔴 الحكمُ هنا والقيمُ في الإعدادات (abilityRules): المحرّكُ يسجّل «ماذا حدث» بدرجةٍ
//    (كاملة/نصف/ضرر/لا شيء)، والنقاطُ تُحسب عند ختم المباراة من الإعدادات وحدها.
//    فتعديلُ قيمةٍ لا يحتاج كوداً، وسجلُّ الليل المحفوظ يكفي لإعادة الحساب لاحقاً.
// ══════════════════════════════════════════════════════

import type { GameState } from './state.js';
import { Role, isMafiaRole, isNeutralRole, teamOfRole } from './roles.js';

export type AbilityRuleId =
  | 'INVESTIGATE' | 'PROTECT' | 'SNIPE' | 'POLICE_SHOT' | 'DISABLE_ABILITY'
  | 'KILL' | 'SILENCE' | 'MASK' | 'GUARANTEE';

/** كاملة · نصف · ضررٌ بالفريق · بلا أثر */
export type AbilityGrade = 'FULL' | 'HALF' | 'HARM' | 'MISS';

export interface AbilityResultEntry {
  physicalId: number;
  role: string;
  /** توافقٌ مع القرّاء القدامى: كاملة أو نصف */
  correct: boolean;
  ability?: AbilityRuleId;
  grade?: AbilityGrade;
  targetPhysicalId?: number | null;
  targetRole?: string | null;
  round?: number;
  /** هدفٌ عشوائيّ عند انتهاء الوقت ⇒ لا نقاط */
  random?: boolean;
  /** سببٌ مقروء للحالات الخاصّة (repeat · blocked · late-immune …) */
  note?: string;
}

/** قيمُ كلّ قدرة — كاملة/نصف/ضرر × خبرة/رانك */
export interface AbilityRuleValues {
  fullXp: number; fullRr: number;
  halfXp?: number; halfRr?: number;
  harmXp?: number; harmRr?: number;
}

export const DEFAULT_ABILITY_RULES: Record<AbilityRuleId, AbilityRuleValues> = {
  INVESTIGATE:     { fullXp: 10, fullRr: 10, halfXp: 5, halfRr: 5 },
  PROTECT:         { fullXp: 10, fullRr: 10 },
  SNIPE:           { fullXp: 10, fullRr: 10, harmXp: -5, harmRr: -10 },
  POLICE_SHOT:     { fullXp: 10, fullRr: 10, harmXp: -5, harmRr: -10 },
  DISABLE_ABILITY: { fullXp: 10, fullRr: 10 },
  KILL:            { fullXp: 5, fullRr: 5 },
  SILENCE:         { fullXp: 5, fullRr: 5 },
  MASK:            { fullXp: 10, fullRr: 10 },
  GUARANTEE:       { fullXp: 10, fullRr: 10 },
};

/**
 * وصفُ كلّ قاعدة — يقرؤه دليلُ اللاعب ولوحةُ الإعدادات وأسماءُ بنود التفصيل.
 * نصٌّ واحدٌ في مكانٍ واحد كي لا يقول الدليلُ غيرَ ما يُحسب.
 */
export const ABILITY_RULE_DEFS: Array<{
  id: AbilityRuleId; who: string; icon: string;
  full: string; half?: string; harm?: string;
}> = [
  { id: 'INVESTIGATE', who: 'الشريف', icon: '🕵️', full: 'سأل عن لاعبٍ من المافيا', half: 'سأل عن لاعبٍ من غير المافيا' },
  { id: 'PROTECT', who: 'الطبيب والممرّضة', icon: '🩺', full: 'حمايةٌ صدّت قتلاً عن لاعبٍ من غير المافيا' },
  { id: 'SNIPE', who: 'القنّاص', icon: '🎯', full: 'قنص مافيا أو محايداً (ولو صدّه الطبيب)', harm: 'قنص مواطناً من فريقه' },
  { id: 'POLICE_SHOT', who: 'الشرطيّة', icon: '👮‍♀️', full: 'أعدمت مافيا أو محايداً', harm: 'أعدمت مواطناً من فريقها' },
  { id: 'DISABLE_ABILITY', who: 'الساحرة', icon: '🧙‍♀️', full: 'عطّلت لاعباً من غير المافيا يملك قدرة' },
  { id: 'KILL', who: 'حامل اغتيال المافيا', icon: '🔪', full: 'اغتيالٌ نجح' },
  { id: 'SILENCE', who: 'قصّ المافيا', icon: '🤐', full: 'أسكت لاعباً من غير المافيا' },
  { id: 'MASK', who: 'المُضلّل', icon: '🎭', full: 'قناعُه خدع الشريف' },
  { id: 'GUARANTEE', who: 'الكفيل', icon: '🤝', full: 'كفل مواطناً صالحاً فأنقذه' },
];

/**
 * أدوارٌ من غير المافيا يوقف التعطيلُ قدرتَها فعلاً (فحص 2026-12-06 لكلّ موضعٍ يقرأ التعطيل):
 * قدرةٌ ليليّة (الشريف، الطبيب، الممرّضة، القنّاص، السفّاح، القارئة) · صوتُ العمدة المضاعف ·
 * نبوءةُ العرّاف · بعثُ العنقاء. الشرطيّةُ خارج أهداف الساحرة أصلاً. الكفيل والمنقسم
 * والمواطن والمهرّج والأخ الأصغر بلا قدرةٍ يمسّها التعطيل.
 */
export const DISABLEABLE_ROLES: ReadonlySet<string> = new Set([
  Role.SHERIFF, Role.DOCTOR, Role.NURSE, Role.SNIPER, Role.MAYOR, Role.ORACLE, Role.PHOENIX,
  Role.ASSASSIN, Role.CUP_READER,
]);

const mafia = (r: string | null | undefined) => !!r && isMafiaRole(r as Role);
const neutral = (r: string | null | undefined) => !!r && isNeutralRole(r);

/** يضيف حكماً إلى سجلّ الأداء — `correct` يُشتقّ من الدرجة. */
export function recordAbility(state: GameState, e: Omit<AbilityResultEntry, 'correct'>): AbilityResultEntry {
  if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] };
  const entry: AbilityResultEntry = { ...e, correct: e.grade === 'FULL' || e.grade === 'HALF' };
  (state.performanceTracking.abilityResults as AbilityResultEntry[]).push(entry);
  return entry;
}

/** حكمُ رصاصةٍ بالاختيار (القنّاص والشرطيّة): مافيا أو محايد ⇒ كاملة، وإلّا ضرر. */
export function shotGrade(targetRole: string | null | undefined): AbilityGrade {
  return mafia(targetRole) || neutral(targetRole) ? 'FULL' : 'HARM';
}

// ── حكمُ الليل ────────────────────────────────────────

export interface NightJudgeAction {
  abilityId: string;
  performerPhysicalId: number;
  targetPhysicalId: number | null;
  random?: boolean;
}

export interface NightJudgeInput {
  round: number;
  /** دورُ كلّ مقعدٍ عند بداية الليل — الحكمُ على ما كان حين اختار، لا بعد تحوّلات الفجر */
  roleAtStart: Map<number, string>;
  actions: NightJudgeAction[];
  keyOf: (a: NightJudgeAction) => string;
  /** أفعالُ مَن عطّلته الساحرة — لم تحدث، فلا حكم */
  voided: Set<string>;
  /** أفعالٌ أبطلتها الحماية */
  cancelled: Set<string>;
  /** كلُّ صدٍّ: هجومٌ أُبطل ومَن أبطله */
  blocks: Array<{ attackerKey: string; attackAbility: string; protectorSeat: number; targetSeat: number }>;
  /** هجماتٌ وقعت على داخلٍ متأخّر في ليلته المحصّنة */
  lateImmune: Set<string>;
  isAliveAfter: (seat: number) => boolean;
  /** مقاعدُ المُضلّلين الذين أحرق الشريفُ قناعهم الليلة (مرّةً لكلّ حرق) */
  maskBurnedBySheriff: number[];
  /** `شريف:هدف` سُئل عنه في ليلةٍ سابقة */
  priorInvestigations: Set<string>;
}

/** هجومٌ لو نجح لأضرّ المدينة — صدُّه هو الحمايةُ الصحيحة. */
function blockHelpedCity(attackAbility: string, targetRole: string | null | undefined): boolean {
  if (attackAbility === 'KILL' || attackAbility === 'ASSASSINATE') return !mafia(targetRole);
  if (attackAbility === 'SNIPE') return teamOfRole(targetRole) === 'CITIZEN';
  return false;
}

export function judgeNight(input: NightJudgeInput): Array<Omit<AbilityResultEntry, 'correct'>> {
  const out: Array<Omit<AbilityResultEntry, 'correct'>> = [];
  const asked = new Set(input.priorInvestigations);

  for (const a of input.actions) {
    if (a.targetPhysicalId == null) continue;
    const key = input.keyOf(a);
    if (input.voided.has(key)) continue;
    const seat = a.performerPhysicalId;
    const t = a.targetPhysicalId;
    const role = input.roleAtStart.get(seat) || 'UNKNOWN';
    const tRole = input.roleAtStart.get(t) ?? null;
    const base = { physicalId: seat, role, targetPhysicalId: t, targetRole: tRole, round: input.round, ...(a.random ? { random: true } : {}) };

    switch (a.abilityId) {
      case 'INVESTIGATE': {
        const k = `${seat}:${t}`;
        if (asked.has(k)) { out.push({ ...base, ability: 'INVESTIGATE', grade: 'MISS', note: 'repeat' }); break; }
        asked.add(k);
        out.push({ ...base, ability: 'INVESTIGATE', grade: mafia(tRole) ? 'FULL' : 'HALF' });
        break;
      }
      case 'PROTECT': {
        const saved = input.blocks.some(b => b.protectorSeat === seat && b.targetSeat === t
          && blockHelpedCity(b.attackAbility, input.roleAtStart.get(b.targetSeat)));
        out.push({ ...base, ability: 'PROTECT', grade: saved ? 'FULL' : 'MISS' });
        break;
      }
      case 'SNIPE': {
        const blocked = input.cancelled.has(key);
        out.push({ ...base, ability: 'SNIPE', grade: shotGrade(tRole), ...(blocked ? { note: 'blocked' } : {}) });
        break;
      }
      case 'KILL': {
        const landed = !input.cancelled.has(key) && !input.lateImmune.has(key) && !input.isAliveAfter(t);
        out.push({ ...base, ability: 'KILL', grade: landed ? 'FULL' : 'MISS',
          ...(input.cancelled.has(key) ? { note: 'blocked' } : input.lateImmune.has(key) ? { note: 'late-immune' } : {}) });
        break;
      }
      case 'SILENCE':
        out.push({ ...base, ability: 'SILENCE', grade: mafia(tRole) ? 'MISS' : 'FULL' });
        break;
      case 'DISABLE_ABILITY':
        out.push({ ...base, ability: 'DISABLE_ABILITY', grade: !mafia(tRole) && !!tRole && DISABLEABLE_ROLES.has(tRole) ? 'FULL' : 'MISS' });
        break;
      default:
        break;   // الاغتيالُ بالعقود، والقراءةُ والقناعُ لا يُحكم عليهما لحظةَ الفعل
    }
  }

  for (const seat of input.maskBurnedBySheriff) {
    out.push({ physicalId: seat, role: input.roleAtStart.get(seat) || Role.DECEIVER, ability: 'MASK', grade: 'FULL', round: input.round });
  }
  return out;
}

/** `شريف:هدف` لكلّ تحقيقٍ مسجَّلٍ سابقاً. */
export function priorInvestigationsOf(state: GameState): Set<string> {
  const s = new Set<string>();
  for (const e of (state.performanceTracking?.abilityResults || []) as AbilityResultEntry[]) {
    if (e.ability === 'INVESTIGATE' && e.targetPhysicalId != null) s.add(`${e.physicalId}:${e.targetPhysicalId}`);
  }
  return s;
}

// ── النقاط ───────────────────────────────────────────

/** القدرةُ المفترضة لحكمٍ قديمٍ بلا درجة (المحرّك القديم قبل 2026-12-06). */
const LEGACY_ABILITY_OF_ROLE: Record<string, AbilityRuleId> = {
  SHERIFF: 'INVESTIGATE', DOCTOR: 'PROTECT', NURSE: 'PROTECT', SNIPER: 'SNIPE', POLICEWOMAN: 'POLICE_SHOT',
  WITCH: 'DISABLE_ABILITY', SILENCER: 'SILENCE',
};

export function abilityRulesOf(cfg: any): Record<AbilityRuleId, AbilityRuleValues> {
  const stored = cfg?.abilityRules || {};
  const out = {} as Record<AbilityRuleId, AbilityRuleValues>;
  for (const id of Object.keys(DEFAULT_ABILITY_RULES) as AbilityRuleId[]) {
    out[id] = { ...DEFAULT_ABILITY_RULES[id], ...(stored[id] || {}) };
  }
  return out;
}

export const abilityLineKey = (ability: AbilityRuleId, grade: AbilityGrade) => `ab_${ability}_${grade}`;

/**
 * نقاطُ قدرات لاعبٍ في مباراة — بنودٌ مسمّاةٌ بمفتاح `ab_<القدرة>_<الدرجة>`.
 * العشوائيّ والدرجةُ «بلا أثر» لا بنودَ لهما.
 */
export function abilityPointsFor(entries: AbilityResultEntry[], cfg: any): {
  xp: Record<string, number>; rr: Record<string, number>; xpTotal: number; rrTotal: number;
} {
  const rules = abilityRulesOf(cfg);
  const xp: Record<string, number> = {}, rr: Record<string, number> = {};
  for (const e of entries) {
    if (e.random) continue;
    const ability = e.ability ?? (LEGACY_ABILITY_OF_ROLE[e.role] || (mafia(e.role) ? 'KILL' : null));
    if (!ability) continue;
    const grade: AbilityGrade = e.grade ?? (e.correct ? 'FULL' : 'MISS');
    if (grade === 'MISS') continue;
    const r = rules[ability];
    const px = grade === 'FULL' ? r.fullXp : grade === 'HALF' ? (r.halfXp ?? Math.floor(r.fullXp / 2)) : (r.harmXp ?? 0);
    const pr = grade === 'FULL' ? r.fullRr : grade === 'HALF' ? (r.halfRr ?? Math.floor(r.fullRr / 2)) : (r.harmRr ?? 0);
    const k = abilityLineKey(ability, grade);
    xp[k] = (xp[k] || 0) + (px || 0);
    rr[k] = (rr[k] || 0) + (pr || 0);
  }
  const sum = (m: Record<string, number>) => Object.values(m).reduce((s, v) => s + v, 0);
  return { xp, rr, xpTotal: sum(xp), rrTotal: sum(rr) };
}

/** أسماءُ بنود القدرات للتفصيل المعروض. */
export function abilityLineMeta(): Record<string, { label: string; icon: string }> {
  const m: Record<string, { label: string; icon: string }> = {};
  for (const d of ABILITY_RULE_DEFS) {
    m[abilityLineKey(d.id, 'FULL')] = { label: `${d.who}: ${d.full}`, icon: d.icon };
    if (d.half) m[abilityLineKey(d.id, 'HALF')] = { label: `${d.who}: ${d.half}`, icon: d.icon };
    if (d.harm) m[abilityLineKey(d.id, 'HARM')] = { label: `${d.who}: ${d.harm}`, icon: '❌' };
  }
  return m;
}

// ── حكمُ الصفقة ───────────────────────────────────────

export type DealVerdict = 'SUCCESS' | 'FAILED' | 'MAFIA_ON_MAFIA' | 'NONE';

/**
 * حكمُ صفقةٍ لصاحبها — يُستدعى عند الختم حين يُعرف مَن فاز.
 * `targetWon`: هل فاز المُستهدَف نفسُه بالمباراة (يُهمّ للمهرّج وقارئة الفنجان).
 */
export function judgeDeal(p: { initiatorRole: string | null | undefined; targetRole: string | null | undefined; targetWon: boolean }): DealVerdict {
  const ir = p.initiatorRole, tr = p.targetRole;
  if (mafia(ir)) return mafia(tr) ? 'MAFIA_ON_MAFIA' : 'NONE';
  // المواطنُ والمحايدُ سواء من هنا: صفقةُ المحايد تُحسب كصفقة أيّ لاعب (قرار المالك 2026-12-06 مساءً)
  if (mafia(tr)) return 'SUCCESS';
  if (neutral(tr)) {
    if (tr === Role.ASSASSIN) return 'SUCCESS';
    return p.targetWon ? 'FAILED' : 'SUCCESS';
  }
  return 'FAILED';
}

/**
 * هل كانت الصفقة **صحيحة** — ما يُعرض للاعب في سجلّ مبارياته (deal_success).
 * منذ أن صارت صفقةُ المحايد تُحسب كصفقة أيّ لاعب، الصحّةُ = النجاح بالنقاط تماماً.
 * المافيا: لا تُعرض صحيحةً أبداً (غدرٌ أو لا شيء).
 */
export function dealIsRight(p: { initiatorRole: string | null | undefined; targetRole: string | null | undefined; targetWon: boolean }): boolean {
  return judgeDeal(p) === 'SUCCESS';
}
