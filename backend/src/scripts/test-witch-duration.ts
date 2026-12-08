// ══════════════════════════════════════════════════════
// 🧪 تعطيل الساحرة جولتان بالضبط — جولة التعطيل والتي تليها (قرار المالك 2026-12-08)
//
// تشغيل: npx tsx src/scripts/test-witch-duration.ts
// بلا قاعدة بيانات ولا Redis — المحرّك الحقيقيّ (resolveNightDynamic) بتعريفات الإنتاج.
// الحالة التي كشفته: المباراة 1004 — عُطّل القنّاص في الجولة ٤ فأُلغيت طلقته في ٥ و٦.
// ══════════════════════════════════════════════════════

import { primeTestDefs } from './_game-fixtures.js';
import { resolveNightDynamic, createDynamicNightState, actionKey } from '../game/dynamic-night-resolver.js';
import { WITCH_DISABLE_ROUNDS, witchDisabledUntil } from '../game/roles.js';

let pass = 0, fail = 0; const failures: string[] = [];
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}
const section = (t: string) => console.log(`\n━━━ ${t} ━━━`);

function P(seat: number, role: string): any {
  return { physicalId: seat, name: role + '#' + seat, phone: null, playerId: seat + 1000, role, isAlive: true, isSilenced: false, justificationCount: 0 };
}
// ١ الشيخ · ٢ الساحرة · ٣ الشريف · ٤ القنّاص · ٥ مواطن · ٦ مواطن · ٧ مواطن · ٨ مواطن · ٩ مواطن · ١٠ مافيا
const table = () => [P(1, 'GODFATHER'), P(2, 'WITCH'), P(3, 'SHERIFF'), P(4, 'SNIPER'), P(5, 'CITIZEN'), P(6, 'CITIZEN'), P(7, 'CITIZEN'), P(8, 'CITIZEN'), P(9, 'CITIZEN'), P(10, 'MAFIA_REGULAR')];
function mkState(configRounds?: number): any {
  return {
    players: table(), round: 1,
    // إعدادٌ قديم بـ٣ (أو أيّ رقم) يجب ألّا يغيّر شيئاً
    config: { ...(configRounds !== undefined ? { witchDisableRounds: configRounds } : {}), useDynamicEngine: true, jesterSurviveRounds: 2 },
    performanceTracking: { dealOutcomes: [], abilityResults: [], eliminationLog: [] },
    witchPreviousTargets: [], twinState: null, assassinState: null, assassinRivals: null,
    nurseActivated: false, winner: null, dynamicNightState: { actions: {}, lastTargets: {} },
  };
}
function bag(list: Array<{ by: number; ab: string; t: number | null }>) {
  const n = createDynamicNightState();
  for (const a of list) {
    const action = { abilityId: a.ab, performerPhysicalId: a.by, targetPhysicalId: a.t, skipped: a.t == null };
    n.actions[actionKey(action)] = action;
  }
  return n;
}
const sheriffSpoke = (ev: any[]) => ev.some((e) => e.type === 'SHERIFF_RESULT');

(async () => {
  primeTestDefs();

  section('الثابت');
  check('جولتان', WITCH_DISABLE_ROUNDS === 2);
  check('تعطيلٌ في الجولة ٤ ⇒ آخر جولةٍ معطّلة ٥', witchDisabledUntil(4) === 5);

  for (const cfg of [undefined, 1, 3, 6]) {
    section(`إعداد الطاولة = ${cfg ?? 'بلا'} — لا أثر له`);
    const s = mkState(cfg);
    // الجولة ٤: الساحرة تعطّل الشريف، والشريف يحقّق في الليلة نفسها
    s.round = 4;
    const ev4 = await resolveNightDynamic(s, bag([{ by: 2, ab: 'DISABLE_ABILITY', t: 3 }, { by: 3, ab: 'INVESTIGATE', t: 1 }]));
    const sheriff = s.players.find((p: any) => p.physicalId === 3);
    check('آخر جولةٍ معطّلة = ٥', sheriff.disabledUntilRound === 5, String(sheriff.disabledUntilRound));
    check('جولة التعطيل (٤): التحقيق يُلغى', !sheriffSpoke(ev4));

    s.round = 5;
    const ev5 = await resolveNightDynamic(s, bag([{ by: 3, ab: 'INVESTIGATE', t: 1 }]));
    check('الجولة التي تليها (٥): ما زال معطّلاً', !sheriffSpoke(ev5));

    s.round = 6;
    const ev6 = await resolveNightDynamic(s, bag([{ by: 3, ab: 'INVESTIGATE', t: 1 }]));
    check('الجولة الثالثة (٦): عادت قدرته', sheriffSpoke(ev6), JSON.stringify(ev6.map((e: any) => e.type)));
  }

  console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} نجح · ${fail} فشل`);
  if (fail) { for (const f of failures) console.log('  ❌ ' + f); process.exit(1); }
  process.exit(0);
})();
