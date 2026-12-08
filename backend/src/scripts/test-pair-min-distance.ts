// ══════════════════════════════════════════════════════
// 🧪 مسافةٌ خاصّة بكلّ زوجٍ ممنوع (blocked_pairs.min_distance) — نقيّ بلا DB ولا Redis
// ══════════════════════════════════════════════════════
// يغطّي:
//   ① القيد: الزوج بلا مسافة يبقى كما كان (مقعدان بينهما)، وذو المسافة ٣ يطلب ثلاثة
//   ② أسوأ مخالفة لا أوّلها: لاعبٌ في عدّة أزواج يُقاس بأقرب شريك
//   ③ ليالٍ عشوائيّة: مجموعة من ٧ (٢١ زوجاً بمسافة ٣) تصل بترتيبٍ عشوائيّ بين غيرهم
//   ④ «رتّب» (reshuffle) يحترم المسافة الخاصّة
//
// تشغيل: npx tsx src/scripts/test-pair-min-distance.ts
// ══════════════════════════════════════════════════════

import { allocateSeatWithConstraints, reshuffleSeating } from '../game/seating/engine.js';
import type { PlayerSeatData, EvaluationContext, SeatingConfig } from '../game/seating/types.js';
import { circularDistance } from '../game/seating/types.js';
import { NoAdjacentPairsConstraint } from '../game/seating/constraints/no-adjacent-pairs.constraint.js';

let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}
function section(t: string) { console.log(`\n━━━ ${t} ━━━`); }

let seed = 20261208;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
Math.random = rnd;

let uid = 0;
const P = (over: Partial<PlayerSeatData> = {}): PlayerSeatData => {
  const id = ++uid;
  return {
    playerId: id, phone: `078${String(1000000 + id).slice(-7)}`, name: `لاعب${id}`, gender: 'MALE',
    totalMatches: 10, activityCount: 5, rankRR: 100, rankTier: 'SOLDIER', genderConstraint: 'NONE', ...over,
  };
};
const ctx = (n: number): EvaluationContext => ({ maxPlayers: n, penaltyNeighborHistory: new Map(), constraintParams: {} });
const pair = (a: PlayerSeatData, b: PlayerSeatData, minDistance?: number) =>
  ({ player1Phone: a.phone, player1Name: a.name, player2Phone: b.phone, player2Name: b.name, minDistance });

// ══════════════════════════════════════════════════════
section('1) القيد وحده');
{
  const n = 20;
  const a = P(), b = P();
  const occ = new Map<number, PlayerSeatData>([[1, { ...a, physicalId: 1 }]]);
  const plain = new NoAdjacentPairsConstraint({ params: { pairs: [pair(a, b)] } });
  check('بلا مسافة: ٣ مسموح (مقعدان بينهما) — كما كان', plain.evaluate(occ, 4, b, ctx(n)).satisfied);
  check('بلا مسافة: ٢ ممنوع — كما كان', !plain.evaluate(occ, 3, b, ctx(n)).satisfied);
  check('بلا مسافة: الالتفاف (٢٠ ملاصق لـ١) ممنوع', !plain.evaluate(occ, 20, b, ctx(n)).satisfied);

  const wide = new NoAdjacentPairsConstraint({ params: { pairs: [pair(a, b, 3)] } });
  check('بمسافة ٣: البُعد ٣ ممنوع (مقعدان فقط بينهما)', !wide.evaluate(occ, 4, b, ctx(n)).satisfied);
  check('بمسافة ٣: البُعد ٤ مسموح (ثلاثة مقاعد بينهما)', wide.evaluate(occ, 5, b, ctx(n)).satisfied);
  check('بمسافة ٣: الالتفاف ١٨ (بُعد ٣) ممنوع', !wide.evaluate(occ, 18, b, ctx(n)).satisfied);
  check('بمسافة ٣: الالتفاف ١٧ (بُعد ٤) مسموح', wide.evaluate(occ, 17, b, ctx(n)).satisfied);

  // الطرف الآخر من الزوج (b جالس، a يصل) — التناظر
  const occB = new Map<number, PlayerSeatData>([[10, { ...b, physicalId: 10 }]]);
  check('التناظر: الطرف الأوّل يصل والثاني جالس', !wide.evaluate(occB, 13, a, ctx(n)).satisfied && wide.evaluate(occB, 14, a, ctx(n)).satisfied);

  // قيمٌ تالفة تعود للافتراضيّ
  const junk = new NoAdjacentPairsConstraint({ params: { pairs: [pair(a, b, 0), { ...pair(a, b), minDistance: null }] } });
  check('مسافة ٠ / null ⇒ الافتراضيّ (٢)', junk.evaluate(occ, 4, b, ctx(n)).satisfied && !junk.evaluate(occ, 3, b, ctx(n)).satisfied);
}

section('2) أسوأ مخالفة لا أوّلها');
{
  const n = 20;
  const a = P(), b = P(), c = P();
  const occ = new Map<number, PlayerSeatData>([[1, { ...a, physicalId: 1 }], [10, { ...b, physicalId: 10 }]]);
  const k = new NoAdjacentPairsConstraint({ params: { pairs: [pair(c, a, 3), pair(c, b, 3)] } });
  const near = k.evaluate(occ, 11, c, ctx(n)); // بعيدٌ عن a (١٠)، ملاصقٌ لـb (١)
  const mid = k.evaluate(occ, 13, c, ctx(n));  // بُعد ٣ عن b
  check('الملاصق للشريك الثاني يُقاس به لا بالأوّل', !near.satisfied && (near.score ?? 1) < (mid.score ?? 0),
    `ملاصق=${near.score?.toFixed(2)} بُعد٣=${mid.score?.toFixed(2)}`);
}

// ══════════════════════════════════════════════════════
type NightStats = { ok: number; minDistHist: Map<number, number> };
function simulateNights(n: number, nights: number, attendance = n, present = 7, groupSize = 7, gap = 3): NightStats {
  const stats: NightStats = { ok: 0, minDistHist: new Map() };
  for (let t = 0; t < nights; t++) {
    const group = Array.from({ length: groupSize }, () => P());
    const others = Array.from({ length: attendance - present }, () => P());
    const pairs: any[] = [];
    for (let i = 0; i < group.length; i++)
      for (let j = i + 1; j < group.length; j++) pairs.push(pair(group[i], group[j], gap));
    // زوجٌ قديم بلا مسافة بين لاعبَين آخرَين — يجب ألّا يتأثّر
    pairs.push(pair(others[0], others[1]));
    const cfg: SeatingConfig = { engineEnabled: true, noAdjacentPairs: pairs };

    // الأزواج لكلّ السبعة، والحاضر منهم `present` فقط (الغائبون يبقون «منتظَرين» طوال الليلة)
    const arrivals = [...group.slice(0, present), ...others].sort(() => rnd() - 0.5);
    const occ = new Map<number, PlayerSeatData>();
    for (const p of arrivals) {
      const r = allocateSeatWithConstraints({ maxPlayers: n, occupiedSeats: occ, newPlayer: p, seatingConfig: cfg, context: ctx(n) });
      occ.set(r.seat, { ...p, physicalId: r.seat });
    }
    const seatOf = new Map<string, number>();
    for (const [s, p] of occ) seatOf.set(p.phone, s);
    let minD = Infinity;
    for (let i = 0; i < present; i++)
      for (let j = i + 1; j < present; j++)
        minD = Math.min(minD, circularDistance(seatOf.get(group[i].phone)!, seatOf.get(group[j].phone)!, n));
    if (minD > gap) stats.ok++;
    stats.minDistHist.set(minD, (stats.minDistHist.get(minD) ?? 0) + 1);
  }
  return stats;
}
const hist = (s: NightStats) => Array.from(s.minDistHist.entries()).sort((a, b) => a[0] - b[0]).map(([d, c]) => `${d}:${c}`).join(' ');

section('3) ليالٍ عشوائيّة: ٧ لاعبين، ثلاثة مقاعد بين كلّ اثنين (بُعد ≥ ٤)');
// [مقاعد الغرفة، الحاضرون، الحاضرون من السبعة، أدنى نسبة نجاحٍ مقبولة]
const SCENARIOS: Array<[number, number, number, number]> = [
  [37, 37, 7, 0], [37, 33, 7, 0.8], [37, 30, 7, 0.9], [37, 26, 7, 0.9],
  [32, 32, 7, 0], [30, 30, 7, 0], [30, 26, 7, 0.5], [28, 28, 7, 0],
  [30, 30, 5, 0.8], [26, 26, 5, 0.6], [24, 24, 5, 0.5], [20, 20, 5, 0], [20, 20, 4, 0.5], [24, 24, 7, 0], [20, 20, 7, 0],
];
for (const [n, att, present, minRate] of SCENARIOS) {
  const nights = 150;
  const s = simulateNights(n, nights, att, present);
  const label = `غرفة ${n} بحضور ${att} (منهم ${present} من السبعة)`;
  console.log(`  · ${label}: نجاح ${s.ok}/${nights} — أقلّ بُعد بين اثنين منهم [بُعد:ليالٍ] ${hist(s)}`);
  if (minRate > 0) check(`${label}: نجاح ≥ ${Math.round(minRate * 100)}٪`, s.ok >= nights * minRate, `${s.ok}/${nights}`);
}

section('4) «رتّب» (reshuffle) يحترم المسافة الخاصّة');
for (const n of [37, 30, 28]) {
  let ok = 0; const runs = 60;
  for (let t = 0; t < runs; t++) {
    const group = Array.from({ length: 7 }, () => P());
    const others = Array.from({ length: n - 7 }, () => P());
    const pairs: any[] = [];
    for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) pairs.push(pair(group[i], group[j], 3));
    const res = reshuffleSeating({ maxPlayers: n, players: [...group, ...others].sort(() => rnd() - 0.5), seatingConfig: { engineEnabled: true, noAdjacentPairs: pairs }, context: ctx(n) });
    const seatOf = new Map<string, number>();
    for (const a of res.arrangement) seatOf.set(a.phone, a.seatNumber);
    let minD = Infinity;
    for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) {
      const si = seatOf.get(group[i].phone), sj = seatOf.get(group[j].phone);
      if (si && sj) minD = Math.min(minD, circularDistance(si, sj, n));
    }
    if (minD >= 4) ok++;
  }
  console.log(`  · غرفة ${n}: «رتّب» حقّق البُعد ≥ ٤ في ${ok}/${runs}`);
  check(`«رتّب» غرفة ${n}: يحقّق المسافة في أغلب المرّات`, ok >= runs * 0.8, `${ok}/${runs}`);
}

console.log(`\n═══ ${pass} نجح · ${fail} فشل ═══`);
if (fail > 0) { for (const f of failures) console.log('  ❌ ' + f); process.exit(1); }
