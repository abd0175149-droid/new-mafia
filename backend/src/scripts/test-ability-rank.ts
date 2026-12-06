// ══════════════════════════════════════════════════════
// 🧪 حكمُ القدرات والصفقات والرانك — قرارات المالك 2026-12-06
//
// تشغيل: npx tsx src/scripts/test-ability-rank.ts
// بلا قاعدة بيانات ولا Redis — تعاريفُ الإنتاج تُحقن في الكاش (_game-fixtures).
//
// يقفل:
//   • محرّكُ الليل الحاليّ يسجّل حكمَ كلّ قدرة ووفياتِ الليل (كان لا يسجّل شيئاً منذ آب)
//   • الشريف: مافيا كاملة، غير المافيا نصف، المكرَّر بلا أثر — الحرباية مافيا ولو ظهرت مواطنة
//   • الطبيب: صحيحٌ إن صدّ قتلاً عن غير مافيا، وغير ذلك صفر بلا خصم
//   • القنّاص والشرطيّة: بالاختيار ولو صُدّ — مافيا/محايد كاملة، مواطن ضرر
//   • الساحرة: غير مافيا يملك قدرةً يوقفها التعطيل = كاملة
//   • الاغتيال والإسكات = نصف القيمة · المُضلّل يخدع الشريف · الكفيل ينقذ
//   • العشوائيّ عند انتهاء الوقت بلا نقاط · المعطَّل لا حكم له
//   • الصفقات على المحايدين · مافيا على غير مافيا ليست «غدراً»
//   • السفّاحان الشريكان: موتٌ واحدٌ لا يُغلق عقدين، والعقدُ للاثنين
//   • المجموع = مجموع البنود · دليلُ الرانك يطابق الإعدادات
// ══════════════════════════════════════════════════════

import { primeTestDefs } from './_game-fixtures.js';
import { resolveNightDynamic, actionKey } from '../game/dynamic-night-resolver.js';
import { initAssassinStates } from '../game/assassin-engine.js';
import {
  judgeNight, abilityPointsFor, judgeDeal, dealIsRight, DEFAULT_ABILITY_RULES, abilityLineKey, recordAbility, ABILITY_RULE_DEFS,
} from '../game/ability-judge.js';
import { applyKafala, initGuarantorState, openKafalaWindow } from '../game/guarantor-engine.js';
import { computeMatchReward, computeMatchBreakdown } from '../services/progression.service.js';
import { buildRankGuide } from '../services/rank-guide.js';
import { DEFAULT_CONFIG } from '../routes/progression-settings.routes.js';

primeTestDefs();

let pass = 0, fail = 0; const failures: string[] = [];
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}
const section = (t: string) => console.log(`\n━━━ ${t} ━━━`);

function P(seat: number, role: string, alive = true): any {
  return { physicalId: seat, name: role + '#' + seat, phone: null, playerId: seat + 1000, role, isAlive: alive, isSilenced: false, justificationCount: 0 };
}
function mkState(players: any[], opts: any = {}): any {
  return {
    players, round: opts.round ?? 2,
    config: { witchDisableRounds: 3, useDynamicEngine: true, assassinContractCount: 2, jesterSurviveRounds: 2, ...(opts.config || {}) },
    performanceTracking: { dealOutcomes: [], abilityResults: [], eliminationLog: [] },
    witchPreviousTargets: [], twinState: null,
    assassinState: null, assassinRivals: null,
    nurseActivated: false, winner: null,
    dynamicNightState: { actions: {}, lastTargets: {} },
  };
}
function bag(list: Array<{ by: number; ab: string; t: number | null; random?: boolean }>) {
  const actions: any = {};
  for (const a of list) {
    const action: any = { abilityId: a.ab, performerPhysicalId: a.by, targetPhysicalId: a.t, skipped: a.t == null };
    if (a.random) action.random = true;
    actions[actionKey(action)] = action;
  }
  return { actions, lastTargets: {} };
}
const results = (s: any, seat: number) => s.performanceTracking.abilityResults.filter((e: any) => e.physicalId === seat);
const one = (s: any, seat: number, ability: string) => results(s, seat).find((e: any) => e.ability === ability);
const alive = (s: any, id: number) => s.players.find((p: any) => p.physicalId === id)?.isAlive;
const rrOf = (entries: any[]) => abilityPointsFor(entries, DEFAULT_CONFIG).rrTotal;

// طاولةٌ قياسيّة: 1 شيخ · 2 قصّ · 3 ساحرة · 4 حرباية · 5 شريف · 6 طبيب · 7 قنّاص · 8 مواطن · 9 مواطن · 10 مهرّج · 11 كفيل
const TABLE = () => [P(1, 'GODFATHER'), P(2, 'SILENCER'), P(3, 'WITCH'), P(4, 'CHAMELEON'), P(5, 'SHERIFF'), P(6, 'DOCTOR'),
  P(7, 'SNIPER'), P(8, 'CITIZEN'), P(9, 'CITIZEN'), P(10, 'JESTER'), P(11, 'GUARANTOR')];

async function main() {
  console.log('🧪 حكمُ القدرات والصفقات والرانك\n');

  section('1) الشريف — كاملة / نصف / مكرَّر');
  {
    const s = mkState(TABLE());
    await resolveNightDynamic(s, bag([{ by: 5, ab: 'INVESTIGATE', t: 1 }]));
    check('سؤالٌ عن الشيخ ⇒ كاملة', one(s, 5, 'INVESTIGATE')?.grade === 'FULL');
    s.round = 3;
    await resolveNightDynamic(s, bag([{ by: 5, ab: 'INVESTIGATE', t: 8 }]));
    check('سؤالٌ عن مواطن ⇒ نصف', results(s, 5)[1]?.grade === 'HALF');
    s.round = 4;
    await resolveNightDynamic(s, bag([{ by: 5, ab: 'INVESTIGATE', t: 4 }]));
    check('الحرباية (تظهر مواطنة) ⇒ كاملة بالحقيقة', results(s, 5)[2]?.grade === 'FULL');
    s.round = 5;
    await resolveNightDynamic(s, bag([{ by: 5, ab: 'INVESTIGATE', t: 8 }]));
    check('السؤالُ عن المواطن نفسِه ثانيةً ⇒ بلا أثر', results(s, 5)[3]?.grade === 'MISS' && results(s, 5)[3]?.note === 'repeat');
    s.round = 6;
    await resolveNightDynamic(s, bag([{ by: 5, ab: 'INVESTIGATE', t: 10 }]));
    check('سؤالٌ عن محايد ⇒ نصف', results(s, 5)[4]?.grade === 'HALF');
    check('نقاطُ الشريف: 10+5+10+0+5 = 30', rrOf(results(s, 5)) === 30, `got ${rrOf(results(s, 5))}`);
  }

  section('2) الطبيب — صدٌّ صحيح، وبلا خصم إن لم يصدّ');
  {
    const s = mkState(TABLE());
    await resolveNightDynamic(s, bag([{ by: 1, ab: 'KILL', t: 8 }, { by: 6, ab: 'PROTECT', t: 8 }]));
    check('صدّ اغتيالاً عن مواطن ⇒ كاملة', one(s, 6, 'PROTECT')?.grade === 'FULL');
    check('الاغتيالُ المصدود ⇒ بلا أثر (لا خصم)', one(s, 1, 'KILL')?.grade === 'MISS' && one(s, 1, 'KILL')?.note === 'blocked');
    check('المحميّ حيّ', alive(s, 8) === true);

    const s2 = mkState(TABLE());
    await resolveNightDynamic(s2, bag([{ by: 1, ab: 'KILL', t: 9 }, { by: 6, ab: 'PROTECT', t: 8 }]));
    check('حمى غير المقتول ⇒ بلا أثر (لا يُعاقب الطبيب)', one(s2, 6, 'PROTECT')?.grade === 'MISS');
    check('اغتيالٌ نجح ⇒ كاملة (قيمة النصف 5)', one(s2, 1, 'KILL')?.grade === 'FULL' && rrOf(results(s2, 1)) === 5);
    check('موتُ الليل في سجلّ الإقصاء', s2.performanceTracking.eliminationLog.some((e: any) => e.physicalId === 9 && e.eliminatedBy === 'NIGHT_KILL' && e.team === 'CITIZEN'));

    const s3 = mkState(TABLE());
    await resolveNightDynamic(s3, bag([{ by: 7, ab: 'SNIPE', t: 1 }, { by: 6, ab: 'PROTECT', t: 1 }]));
    check('حمى مافيا من القنّاص ⇒ بلا أثر', one(s3, 6, 'PROTECT')?.grade === 'MISS');
    check('القنّاصُ المصدود يُحكم باختياره ⇒ كاملة', one(s3, 7, 'SNIPE')?.grade === 'FULL' && one(s3, 7, 'SNIPE')?.note === 'blocked');

    const s4 = mkState(TABLE());
    await resolveNightDynamic(s4, bag([{ by: 7, ab: 'SNIPE', t: 9 }, { by: 6, ab: 'PROTECT', t: 9 }]));
    check('صدّ قنصاً عن مواطن ⇒ كاملة للطبيب', one(s4, 6, 'PROTECT')?.grade === 'FULL');
    check('والقنّاصُ اختار مواطناً ⇒ ضرر ولو صُدّ', one(s4, 7, 'SNIPE')?.grade === 'HARM' && rrOf(results(s4, 7)) === -10);
  }

  section('3) القنّاص — بالاختيار');
  {
    const s = mkState(TABLE());
    await resolveNightDynamic(s, bag([{ by: 7, ab: 'SNIPE', t: 10 }]));
    check('قنص المهرّج (محايد) ⇒ كاملة', one(s, 7, 'SNIPE')?.grade === 'FULL');
    check('سجلُّ الإقصاء: بالقنّاص', s.performanceTracking.eliminationLog.some((e: any) => e.physicalId === 10 && e.eliminatedBy === 'SNIPER'));
    const s2 = mkState(TABLE());
    await resolveNightDynamic(s2, bag([{ by: 7, ab: 'SNIPE', t: 8 }]));
    check('قنص مواطن ⇒ ضرر −10', one(s2, 7, 'SNIPE')?.grade === 'HARM' && rrOf(results(s2, 7)) === -10);
    check('القنّاص والمواطن خرجا ويسجَّلان', !alive(s2, 7) && !alive(s2, 8)
      && s2.performanceTracking.eliminationLog.filter((e: any) => e.eliminatedBy === 'SNIPER').length === 2);
  }

  section('4) الساحرة والقصّ');
  {
    const s = mkState(TABLE());
    await resolveNightDynamic(s, bag([{ by: 3, ab: 'DISABLE_ABILITY', t: 5 }, { by: 2, ab: 'SILENCE', t: 9 }]));
    check('عطّلت الشريف ⇒ كاملة', one(s, 3, 'DISABLE_ABILITY')?.grade === 'FULL' && rrOf(results(s, 3)) === 10);
    check('أسكت مواطناً ⇒ كاملة بقيمة 5', one(s, 2, 'SILENCE')?.grade === 'FULL' && rrOf(results(s, 2)) === 5);
    const s2 = mkState(TABLE());
    await resolveNightDynamic(s2, bag([{ by: 3, ab: 'DISABLE_ABILITY', t: 8 }]));
    check('عطّلت مواطناً بلا قدرة ⇒ بلا أثر', one(s2, 3, 'DISABLE_ABILITY')?.grade === 'MISS');
    const s3 = mkState(TABLE());
    await resolveNightDynamic(s3, bag([{ by: 3, ab: 'DISABLE_ABILITY', t: 11 }]));
    check('عطّلت الكفيل (لا يمسّه التعطيل) ⇒ بلا أثر', one(s3, 3, 'DISABLE_ABILITY')?.grade === 'MISS');
    // الشريف المعطَّل: فعلُه لم يحدث ⇒ لا حكم
    const s4 = mkState(TABLE());
    s4.players.find((p: any) => p.physicalId === 5).disabledUntilRound = 3;
    await resolveNightDynamic(s4, bag([{ by: 5, ab: 'INVESTIGATE', t: 1 }]));
    check('الشريف المعطَّل ⇒ لا حكم له', results(s4, 5).length === 0);
  }

  section('5) العشوائيّ عند انتهاء الوقت');
  {
    const s = mkState(TABLE());
    await resolveNightDynamic(s, bag([{ by: 5, ab: 'INVESTIGATE', t: 1, random: true }]));
    const e = one(s, 5, 'INVESTIGATE');
    check('يُسجَّل بعلامة العشوائيّ', e?.grade === 'FULL' && e?.random === true);
    check('ولا نقاط له', rrOf(results(s, 5)) === 0);
  }

  section('6) سجلُّ الليلة الخام');
  {
    const s = mkState(TABLE());
    await resolveNightDynamic(s, bag([{ by: 1, ab: 'KILL', t: 8 }, { by: 6, ab: 'PROTECT', t: 8 }, { by: 5, ab: 'INVESTIGATE', t: 2, random: true }]));
    const n = s.performanceTracking.nightLog?.[0];
    check('ليلةٌ واحدة مسجّلة', s.performanceTracking.nightLog?.length === 1 && n.round === 2);
    check('الأفعال الثلاثة بأدوارها', n.actions.length === 3 && n.actions.some((a: any) => a.ability === 'KILL' && a.role === 'GODFATHER' && a.cancelled));
    check('الصدُّ مسجَّل', n.blocks.length === 1 && n.blocks[0].protector === 6 && n.blocks[0].attacker === 1);
    check('العشوائيّ موسوم', n.actions.some((a: any) => a.ability === 'INVESTIGATE' && a.random));
    check('لا وفيات', n.deaths.length === 0);
  }

  section('7) السفّاحان الشريكان — الهدفُ نفسُه في الليلة نفسها');
  {
    const s = mkState([P(1, 'GODFATHER'), P(2, 'SNIPER'), P(3, 'ASSASSIN'), P(4, 'ASSASSIN'), P(5, 'SNIPER'), P(6, 'CITIZEN')],
      { config: { assassinMode: 'PARTNERS' } });
    initAssassinStates(s);
    const a = s.assassinState;
    a.contracts = [
      { id: 1, type: 'KILL_ROLE', targetRole: 'SNIPER', description: '', completed: false },
      { id: 2, type: 'KILL_ROLE', targetRole: 'SNIPER', description: '', completed: false },
      { id: 3, type: 'KILL_ROLE', targetRole: 'GODFATHER', description: '', completed: false },
    ];
    a.totalRequired = 3; a.completedCount = 0; a.won = false; a.firstNightPassed = true;
    await resolveNightDynamic(s, bag([{ by: 3, ab: 'ASSASSINATE', t: 2 }, { by: 4, ab: 'ASSASSINATE', t: 2 }]));
    check('قتلٌ واحد ⇒ عقدٌ واحد (لا عقدان بجثّةٍ واحدة)', a.completedCount === 1, `completed=${a.completedCount}`);
    const done = a.contracts.find((c: any) => c.completed);
    check('المنفّذ والهدف مسجّلان', done?.completedBySeat === 3 && done?.completedTargetSeat === 2);
    s.winner = 'ASSASSIN';
    const r3 = computeMatchReward({ role: 'ASSASSIN', winner: null, survivedToEnd: true, roundsSurvived: 2, successfulDealsCount: 0, failedDealsCount: 0,
      mafiaDealOnMafiaCount: 0, abilityCorrectCount: 0, abilityIncorrectCount: 0, teamEliminationBonus: 0, assassinContractsCompleted: a.completedCount, neutralWon: false }, DEFAULT_CONFIG);
    check('العقدُ يُحسب للشريكين (العدّادُ مشترك): خسارة −15 + عقد 10 = −5', r3.rrChange === -5);
  }

  section('8) المُضلّل والكفيل');
  {
    const s = mkState([P(1, 'GODFATHER'), P(2, 'DECEIVER'), P(5, 'SHERIFF'), P(8, 'CITIZEN')]);
    (s as any).deceiverState = { deceiverPhysicalId: 2, masksLeft: 1, masks: [] };
    const out = judgeNight({
      round: 2, roleAtStart: new Map([[1, 'GODFATHER'], [2, 'DECEIVER'], [5, 'SHERIFF'], [8, 'CITIZEN']]),
      actions: [], keyOf: actionKey as any, voided: new Set(), cancelled: new Set(), blocks: [], lateImmune: new Set(),
      isAliveAfter: () => true, maskBurnedBySheriff: [2], priorInvestigations: new Set(),
    });
    check('قناعٌ خدع الشريف ⇒ كاملة للمُضلّل', out.length === 1 && out[0].ability === 'MASK' && out[0].grade === 'FULL' && out[0].physicalId === 2);

    const g = mkState([P(1, 'GODFATHER'), P(8, 'CITIZEN'), P(11, 'GUARANTOR')]);
    (g as any).guarantorState = { guarantorPhysicalId: 11, used: false, window: null, passedKey: null, pendingDeath: null, result: null };
    openKafalaWindow(g, { type: 'PLAYER', targetPhysicalId: 8 }, 5);
    const k = applyKafala(g);
    check('كفل مواطناً ⇒ أنقذه', k.ok && (k as any).outcome === 'SAVED');
    check('⇒ قدرةٌ كاملة للكفيل (+10)', one(g, 11, 'GUARANTEE')?.grade === 'FULL' && rrOf(results(g, 11)) === 10);
    const g2 = mkState([P(1, 'GODFATHER'), P(8, 'CITIZEN'), P(11, 'GUARANTOR')]);
    (g2 as any).guarantorState = { guarantorPhysicalId: 11, used: false, window: null, passedKey: null, pendingDeath: null, result: null };
    openKafalaWindow(g2, { type: 'PLAYER', targetPhysicalId: 1 }, 5);
    applyKafala(g2);
    check('كفل مافيا ⇒ بلا أثر (يكفيه موتُه)', one(g2, 11, 'GUARANTEE')?.grade === 'MISS' && rrOf(results(g2, 11)) === 0);
    void initGuarantorState;
  }

  section('9) الصفقات — قرار المالك');
  {
    check('مواطن على مافيا ⇒ ناجحة', judgeDeal({ initiatorRole: 'CITIZEN', targetRole: 'GODFATHER', targetWon: false }) === 'SUCCESS');
    check('مواطن على حرباية ⇒ ناجحة', judgeDeal({ initiatorRole: 'SHERIFF', targetRole: 'CHAMELEON', targetWon: false }) === 'SUCCESS');
    check('مواطن على سفّاح ⇒ ناجحة', judgeDeal({ initiatorRole: 'CITIZEN', targetRole: 'ASSASSIN', targetWon: false }) === 'SUCCESS');
    check('مواطن على مهرّج لم يفز ⇒ ناجحة', judgeDeal({ initiatorRole: 'CITIZEN', targetRole: 'JESTER', targetWon: false }) === 'SUCCESS');
    check('مواطن على مهرّج ففاز بها ⇒ فاشلة', judgeDeal({ initiatorRole: 'CITIZEN', targetRole: 'JESTER', targetWon: true }) === 'FAILED');
    check('مواطن على قارئةٍ فازت ⇒ فاشلة', judgeDeal({ initiatorRole: 'CITIZEN', targetRole: 'CUP_READER', targetWon: true }) === 'FAILED');
    check('مواطن على مواطن ⇒ فاشلة', judgeDeal({ initiatorRole: 'DOCTOR', targetRole: 'CITIZEN', targetWon: false }) === 'FAILED');
    check('مافيا على مافيا ⇒ غدر', judgeDeal({ initiatorRole: 'SILENCER', targetRole: 'GODFATHER', targetWon: false }) === 'MAFIA_ON_MAFIA');
    check('مافيا على مواطن ⇒ لا شيء (ليس غدراً)', judgeDeal({ initiatorRole: 'SILENCER', targetRole: 'CITIZEN', targetWon: false }) === 'NONE');
    // قرار المالك 2026-12-06 مساءً: صفقةُ المحايد تُحسب كصفقة أيّ لاعب
    check('محايد على مافيا ⇒ ناجحة (كأيّ لاعب)', judgeDeal({ initiatorRole: 'JESTER', targetRole: 'GODFATHER', targetWon: false }) === 'SUCCESS');
    check('محايد على مواطن ⇒ فاشلة (كأيّ لاعب)', judgeDeal({ initiatorRole: 'ASSASSIN', targetRole: 'DOCTOR', targetWon: false }) === 'FAILED');
    check('محايد على مهرّجٍ فاز بها ⇒ فاشلة', judgeDeal({ initiatorRole: 'CUP_READER', targetRole: 'JESTER', targetWon: true }) === 'FAILED');
    // 🟢 صحّة الصفقة المعروضة ≠ نقاطها (مباراة 998: قارئة الفنجان على الحرباية ظهرت «فاشلة — الهدف مواطن»)
    check('مستقلّة على حرباية ⇒ صحيحة وناجحة (مباراة 998)', dealIsRight({ initiatorRole: 'CUP_READER', targetRole: 'CHAMELEON', targetWon: false }) === true
      && judgeDeal({ initiatorRole: 'CUP_READER', targetRole: 'CHAMELEON', targetWon: false }) === 'SUCCESS');
    check('مهرّج على سفّاح ⇒ صحيحة', dealIsRight({ initiatorRole: 'JESTER', targetRole: 'ASSASSIN', targetWon: false }) === true);
    check('مستقلّ على مواطن ⇒ خاطئة', dealIsRight({ initiatorRole: 'ASSASSIN', targetRole: 'DOCTOR', targetWon: false }) === false);
    check('مواطن على مهرّجٍ فاز ⇒ خاطئة', dealIsRight({ initiatorRole: 'CITIZEN', targetRole: 'JESTER', targetWon: true }) === false);
    check('مواطن على مافيا ⇒ صحيحة', dealIsRight({ initiatorRole: 'DOCTOR', targetRole: 'GODFATHER', targetWon: false }) === true);
    check('مافيا على مافيا ⇒ لا تُعرض صحيحة', dealIsRight({ initiatorRole: 'SILENCER', targetRole: 'GODFATHER', targetWon: false }) === false);
    check('مافيا على مواطن ⇒ لا تُعرض صحيحة', dealIsRight({ initiatorRole: 'SILENCER', targetRole: 'CITIZEN', targetWon: false }) === false);
  }

  section('10) النقاط — المجموع = البنود، والقيم من الإعدادات');
  {
    const entries: any[] = [];
    const fake: any = { performanceTracking: { dealOutcomes: [], abilityResults: entries, eliminationLog: [] } };
    recordAbility(fake, { physicalId: 5, role: 'SHERIFF', ability: 'INVESTIGATE', grade: 'FULL' });
    recordAbility(fake, { physicalId: 5, role: 'SHERIFF', ability: 'INVESTIGATE', grade: 'FULL' });
    recordAbility(fake, { physicalId: 5, role: 'SHERIFF', ability: 'INVESTIGATE', grade: 'HALF' });
    const ap = abilityPointsFor(entries, DEFAULT_CONFIG);
    check('بنودٌ بمفتاح القدرة والدرجة', ap.rr[abilityLineKey('INVESTIGATE', 'FULL')] === 20 && ap.rr[abilityLineKey('INVESTIGATE', 'HALF')] === 5);
    const opts: any = { role: 'SHERIFF', winner: 'CITIZEN', survivedToEnd: true, roundsSurvived: 4, successfulDealsCount: 0, failedDealsCount: 0,
      mafiaDealOnMafiaCount: 0, abilityCorrectCount: 3, abilityIncorrectCount: 0, teamEliminationBonus: 0, assassinContractsCompleted: 0, abilityPoints: ap };
    const r = computeMatchReward(opts, DEFAULT_CONFIG);
    const b = computeMatchBreakdown(opts, DEFAULT_CONFIG);
    const sum = Object.values(b.rr).reduce((x, y) => x + y, 0);
    check('مثال المالك: شريفٌ فاز وبقي وسأل مرّتين عن مافيا ومرّة عن مواطن = 50', r.rrChange === 50, `got ${r.rrChange}`);
    check('مجموعُ البنود = المجموع', sum === r.rrChange, `${sum} vs ${r.rrChange}`);
    const cfg2 = { ...DEFAULT_CONFIG, abilityRules: { ...DEFAULT_CONFIG.abilityRules, INVESTIGATE: { fullXp: 10, fullRr: 12, halfXp: 5, halfRr: 6 } } };
    check('تعديلُ القيمة في الإعدادات يغيّر الحساب', abilityPointsFor(entries, cfg2).rrTotal === 30);
    const legacy = abilityPointsFor([{ physicalId: 1, role: 'DOCTOR', correct: true } as any], DEFAULT_CONFIG);
    check('حكمٌ قديمٌ بلا درجة يُقرأ بقدرة دوره', legacy.rrTotal === DEFAULT_ABILITY_RULES.PROTECT.fullRr);

    // 🤝 نقاطُ صفقة المحايد = نقاطُ صفقة أيّ لاعب، فوق نتيجته (قرار المالك 2026-12-06 مساءً)
    const cr: any = DEFAULT_CONFIG.rr;
    const nOpts = (role: string, ok: number, bad: number, won: boolean): any => ({ role, winner: null, survivedToEnd: false, roundsSurvived: 1,
      successfulDealsCount: ok, failedDealsCount: bad, mafiaDealOnMafiaCount: 0, abilityCorrectCount: 0, abilityIncorrectCount: 0,
      teamEliminationBonus: 0, assassinContractsCompleted: 0, neutralWon: won });
    const both = (o: any) => { const r = computeMatchReward(o, DEFAULT_CONFIG), b = computeMatchBreakdown(o, DEFAULT_CONFIG);
      return { rr: r.rrChange, sum: Object.values(b.rr).reduce((x, y) => x + y, 0) }; };
    const cup = both(nOpts('CUP_READER', 1, 0, false));
    const cupLoss = cr.cupReaderLoss ?? cr.jesterLoss ?? -10;
    check('قارئةٌ خسرت وصفقتها على مافيا = خسارتها + صفقةٌ ناجحة', cup.rr === cupLoss + cr.citizenDealOnMafia, `got ${cup.rr}`);
    check('…وبنودُ تفصيلها = مجموعها', cup.sum === cup.rr, `${cup.sum} vs ${cup.rr}`);
    const jes = both(nOpts('JESTER', 0, 1, false));
    check('مهرّجٌ خسر وصفقته على مواطن = خسارته + صفقةٌ فاشلة', jes.rr === (cr.jesterLoss ?? -10) + cr.failedDeal, `got ${jes.rr}`);
    check('…وبنودُ تفصيله = مجموعه', jes.sum === jes.rr);
    const asn = both(nOpts('ASSASSIN', 1, 0, true));
    check('سفّاحٌ فاز وصفقته على مافيا = فوزه + صفقةٌ ناجحة', asn.rr === (cr.assassinWin ?? 30) + cr.citizenDealOnMafia, `got ${asn.rr}`);
    check('…وبنودُ تفصيله = مجموعه', asn.sum === asn.rr);
    check('محايدٌ بلا صفقة ⇒ نتيجته كما كانت', both(nOpts('JESTER', 0, 0, true)).rr === (cr.jesterWin ?? 30));
  }

  section('11) دليلُ الرانك يطابق الإعدادات');
  {
    const g = buildRankGuide(DEFAULT_CONFIG, { rankNames: { INFORMANT: 'مُخبر', SOLDIER: 'جندي', CAPO: 'كابو', UNDERBOSS: 'أندربوس', GODFATHER: 'الأب الروحي' }, absenceRr: 10 });
    const ab = g.sections.find(x => x.id === 'abilities')!;
    check('سطرٌ لكلّ قدرة', ABILITY_RULE_DEFS.every(d => ab.lines.some(l => l.label.includes(d.full))));
    check('نصفُ الشريف = 5', ab.lines.find(l => l.label.includes('من غير المافيا') && l.label.startsWith('الشريف'))?.value === 5);
    const absence = g.sections.find(x => x.id === 'absence')!;
    check('الغياب −10 مذكور', absence.lines[0].value === -10);
    const tiers = g.sections.find(x => x.id === 'tiers')!;
    check('لا ذكر للرانك بالسالب إلّا نفيه', tiers.notes!.some(n => n.includes('لا يوجد رانك بالسالب')));
    check('عتباتُ الرتب من الإعدادات (100/200/300/400)', tiers.lines.map(l => l.text).join('|') === '100 نقطة|200 نقطة|300 نقطة|400 نقطة');
    const team = g.sections.find(x => x.id === 'team')!;
    check('فوز/خسارة/بقاء = 20/−20/5', team.lines[0].value === 20 && team.lines[1].value === -20 && team.lines[3].value === 5);
  }

  console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`);
  if (fail) { console.log(failures.map(f => '  • ' + f).join('\n')); process.exit(1); }
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
