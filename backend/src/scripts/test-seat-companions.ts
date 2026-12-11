// ══════════════════════════════════════════════════════
// 🧪 الأصحاب لا يتلاصقون (2026-12-11) — نقيّ بلا DB ولا Redis
// ══════════════════════════════════════════════════════
// يغطّي:
//   ① companionKind: الدائمان، الجديدان معاً ضمن النافذة وخارجها، «لا يُفصلان»
//   ② إعادة تمثيل ليلةٍ حقيقيّة (أرقامٌ لا أسماء): ٣١ داخلاً، ٣٦ كرسيّاً، تثبيت، مجموعة السبعة
//   ③ مثبَّتان متلاصقان مسموحان، وغير المثبَّت لا يلاصق مثبَّتاً غائباً
//   ④ «لا يُفصلان»: الثاني بجانب الأوّل، والأوّل يُترك له جارٌ فارغ
//   ⑤ المستحيل: الجميع يجلسون، أقلّ ضرر، ويُعلَّم الخرق
//   ⑥ كرسيّ العائد السابق: يُحترم سليماً، ويُتجاهل ملاصقاً
//   ⑦ «رتّب» بالأصحاب: صفر تلاصق حين يتّسع
//   ⑧ الزمن: داخلٌ واحد بحساب ١٥ متوقَّعاً
//
// تشغيل: npx tsx src/scripts/test-seat-companions.ts
// ══════════════════════════════════════════════════════

import { allocateSeatWithConstraints, reshuffleSeating } from '../game/seating/engine.js';
import type { PlayerSeatData, EvaluationContext, SeatingConfig, PinnedSeat } from '../game/seating/types.js';
import { circularDistance } from '../game/seating/types.js';
import {
  buildCompanionIndex, emptyCompanionIndex, companionKind, isTogether, companionTouches, type CompanionIndex,
} from '../game/seating/companions.js';

let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}
function section(t: string) { console.log(`\n━━━ ${t} ━━━`); }

let seed = 20261211;
Math.random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

const phone = (id: number) => `079${String(id).padStart(7, '0')}`;
const P = (id: number, over: Partial<PlayerSeatData> = {}): PlayerSeatData => ({
  playerId: id, phone: phone(id), name: `p${id}`, gender: 'MALE',
  totalMatches: 10, activityCount: 5, rankRR: 100, rankTier: 'SOLDIER', genderConstraint: 'NONE', ...over,
});
const baseCtx = (n: number, over: Partial<EvaluationContext> = {}): EvaluationContext =>
  ({ maxPlayers: n, penaltyNeighborHistory: new Map(), constraintParams: {}, ...over });
const relaxed: SeatingConfig = { engineEnabled: true, strictness: 'relaxed' };

function indexOf(regulars: number[], extra: Partial<CompanionIndex> = {}): CompanionIndex {
  const idx = emptyCompanionIndex();
  for (const id of regulars) idx.regulars.add(`p${id}`);
  return Object.assign(idx, extra);
}

// ══════════════════════════════════════════════════════
section('1) من هم الأصحاب');
{
  const t0 = Date.UTC(2026, 11, 10, 20, 5);
  const idx = buildCompanionIndex({
    appearances: [
      ...Array.from({ length: 10 }, (_, m) => ({ matchId: m, playerId: 1 })),
      ...Array.from({ length: 9 }, (_, m) => ({ matchId: m + 10, playerId: 2 })),
      ...Array.from({ length: 5 }, (_, m) => ({ matchId: m, playerId: 3 })),
      ...Array.from({ length: 5 }, (_, m) => ({ matchId: m, playerId: 4 })),
      ...Array.from({ length: 6 }, (_, m) => ({ matchId: m + 10, playerId: 5 })),
      ...Array.from({ length: 6 }, (_, m) => ({ matchId: m + 12, playerId: 6 })),
    ],
    // ٣ و٤ وصلا معاً ليلتين (بفارق دقيقة ثمّ ٩٠ ثانية) ⇒ لصيقان
    // ٥ و٦ معاً ليلةً واحدة، وفي الثانية بفارق ٥ دقائق ⇒ ليسا لصيقين
    arrivals: [
      { sessionId: 1, playerId: 3, atMs: t0 }, { sessionId: 1, playerId: 4, atMs: t0 + 60_000 },
      { sessionId: 2, playerId: 4, atMs: t0 }, { sessionId: 2, playerId: 3, atMs: t0 + 90_000 },
      { sessionId: 1, playerId: 5, atMs: t0 + 30 * 60_000 }, { sessionId: 1, playerId: 6, atMs: t0 + 31 * 60_000 },
      { sessionId: 2, playerId: 5, atMs: t0 + 30 * 60_000 }, { sessionId: 2, playerId: 6, atMs: t0 + 35 * 60_000 },
    ],
    together: [['p20', 'p21']],
    newAccounts: [{ playerId: 30, createdAtMs: t0 }, { playerId: 31, createdAtMs: t0 + 8 * 60_000 }, { playerId: 32, createdAtMs: t0 + 19 * 60_000 }],
  });
  check('٩ ظهورات وأكثر ⇒ دائمان', companionKind(idx, P(1), P(2)) === 'REGULAR');
  check('٨ ظهورات ليس دائماً', !idx.regulars.has('p3'));
  check('وصلا معاً ليلتين ⇒ لصيقان', companionKind(idx, P(3), P(4)) === 'CLOSE');
  check('معاً ليلةً واحدة فقط ليسا لصيقين', companionKind(idx, P(5), P(6)) === null);
  check('الحضور في المباريات نفسها لا يصنع لصيقين', companionKind(idx, P(1), P(3)) === null);
  check('حسابان بفارق ٨ دقائق ⇒ جديدان معاً', companionKind(idx, P(30), P(31)) === 'NEW_TOGETHER');
  check('بفارق ١١ دقيقة ليسا صاحبين', companionKind(idx, P(31), P(32)) === null);
  check('«لا يُفصلان» ليسا صاحبين', companionKind(idx, P(20), P(21)) === null && isTogether(idx, P(20), P(21)));
  check('لاعب بلا حساب لا يرمي ولا يُعدّ دائماً', companionKind(idx, { playerId: null, phone: '0790000001', name: 'x' }, P(1)) === null);
}

// ══════════════════════════════════════════════════════
section('2) إعادة تمثيل ليلة ١٠/١٢ (٣١ داخلاً، ٣٦ كرسيّاً)');
const S = 36, START = 20 * 60 + 47;
// [رقم، وقت الدخول، ظهورات آخر ٢٠، دقيقة إنشاء الحساب للجديد]
const NIGHT: Array<[number, string, number, string?]> = [
  [1079, '19:59:20', 20], [794, '20:01:24', 15], [725, '20:01:26', 9], [1142, '20:02:18', 9], [70, '20:02:59', 15],
  [1046, '20:05:44', 12], [524, '20:06:00', 18], [1247, '20:07:39', 9], [1249, '20:10:26', 14], [1217, '20:11:25', 15],
  [19, '20:13:05', 11], [1030, '20:13:17', 20], [131, '20:14:10', 7], [50, '20:18:12', 17], [1246, '20:21:20', 9],
  [1018, '20:25:46', 15], [71, '20:27:52', 15], [1061, '21:34:17', 2], [756, '21:38:01', 2], [754, '21:38:12', 2],
  [1052, '21:38:21', 5], [1561, '23:09:30', 1, '23:05'], [1562, '23:09:56', 1, '23:07'], [1564, '23:12:08', 1, '23:09'],
  [769, '23:12:31', 1], [1565, '23:15:04', 1, '23:13'], [1566, '23:15:48', 1, '23:14'], [1008, '23:16:43', 6],
  [1563, '23:18:01', 1, '23:08'], [753, '23:22:40', 2], [1567, '23:28:01', 1, '23:20'],
];
const mins = (t: string) => { const [h, m, s] = t.split(':').map(Number); return h * 60 + m + (s || 0) / 60; };
const PINS: PinnedSeat[] = [[13, 1079], [33, 70], [34, 71], [9, 19]].map(([s, id]) => ({ seatNumber: s, playerId: id, phone: phone(id), playerName: `p${id}` }));
const G7 = [19, 50, 524, 794, 1030, 1079];
const g7Config: SeatingConfig = {
  engineEnabled: true, strictness: 'relaxed',
  constraints: [{ type: 'NO_ADJACENT_PAIRS', enabled: true, priority: 1, params: {
    pairs: G7.flatMap((a, i) => G7.slice(i + 1).map(b => ({ player1Phone: phone(a), player1Name: `p${a}`, player2Phone: phone(b), player2Name: `p${b}`, minDistance: 3 }))),
  } }],
};
function nightIndex(): CompanionIndex {
  const idx = indexOf(NIGHT.filter(r => r[2] >= 9).map(r => r[0]));
  for (const r of NIGHT) if (r[3]) idx.newAccounts.set(`p${r[0]}`, mins(r[3]) * 60_000);
  return idx;
}
function replayNight(withLook: boolean) {
  const idx = nightIndex();
  const placed = new Map<number, PlayerSeatData>();
  const flags: boolean[] = [];
  let maxMs = 0;
  for (let i = 0; i < NIGHT.length; i++) {
    const [id, t] = NIGHT[i];
    const occ = new Map(placed);
    for (const pin of PINS) if (!occ.has(pin.seatNumber) && pin.playerId !== id && !NIGHT.slice(0, i).some(r => r[0] === pin.playerId)) occ.set(pin.seatNumber, { ...P(pin.playerId!), physicalId: pin.seatNumber });
    const expected = withLook && mins(t) < START ? NIGHT.slice(i + 1).filter(r => mins(r[1]) < START).map(r => P(r[0])) : [];
    const t0 = Date.now();
    const r = allocateSeatWithConstraints({
      maxPlayers: S, occupiedSeats: occ, newPlayer: P(id), seatingConfig: g7Config,
      context: baseCtx(S, { pinnedSeats: PINS, companions: { index: idx, expected } }),
    });
    maxMs = Math.max(maxMs, Date.now() - t0);
    placed.set(r.seat, { ...P(id), physicalId: r.seat });
    flags.push(r.constraintViolation);
  }
  let g7 = 0;
  const seatOf = new Map([...placed].map(([s, p]) => [p.playerId!, s]));
  for (let i = 0; i < G7.length; i++) for (let j = i + 1; j < G7.length; j++) {
    const a = seatOf.get(G7[i]), b = seatOf.get(G7[j]);
    if (a && b && circularDistance(a, b, S) < 4) g7++;
  }
  return { touches: companionTouches(idx, placed, S, PINS), seatOf, flags, g7, maxMs };
}
{
  const r = replayNight(true);
  check('صفر أصحاب متلاصقين', r.touches.length === 0, JSON.stringify(r.touches));
  check('لا خرق مُعلَن لأيّ داخل', r.flags.every(f => !f));
  check('مسافة مجموعة السبعة سليمة', r.g7 === 0, `خروق ${r.g7}`);
  check('المثبَّتون في كراسيّهم', r.seatOf.get(1079) === 13 && r.seatOf.get(70) === 33 && r.seatOf.get(71) === 34 && r.seatOf.get(19) === 9);
  check('أبطأ داخل أقلّ من ٣٠٠ ملّي ثانية', r.maxMs < 300, `${r.maxMs}ms`);
  const late = NIGHT.filter(x => x[3]).map(x => r.seatOf.get(x[0])!);
  const newTouch = late.some((a, i) => late.some((b, j) => i !== j && circularDistance(a, b, S) === 1));
  check('السبعة الجدد لا يتلاصقون', !newTouch, late.join(','));
}

// ══════════════════════════════════════════════════════
section('3) التثبيت');
{
  const idx = indexOf([1, 2, 3]);
  const pins: PinnedSeat[] = [{ seatNumber: 5, playerId: 1, phone: phone(1), playerName: 'p1' }, { seatNumber: 6, playerId: 2, phone: phone(2), playerName: 'p2' }];
  const bySeat = new Map<number, PlayerSeatData>([[5, { ...P(1), physicalId: 5 }], [6, { ...P(2), physicalId: 6 }]]);
  check('مثبَّتان متلاصقان لا يُحسبان', companionTouches(idx, bySeat, 20, pins).length === 0);
  // ٣ دائم غير مثبَّت، و١ مثبَّت غائب على ٥ (شاغلٌ افتراضيّ)
  const occ = new Map<number, PlayerSeatData>([[5, { ...P(1), physicalId: 5 }]]);
  let bad = 0;
  for (let k = 0; k < 40; k++) {
    const r = allocateSeatWithConstraints({ maxPlayers: 8, occupiedSeats: occ, newPlayer: P(3), seatingConfig: relaxed,
      context: baseCtx(8, { pinnedSeats: [pins[0]], companions: { index: idx } }) });
    if (r.seat === 4 || r.seat === 6) bad++;
  }
  check('غير المثبَّت لا يلاصق مثبَّتاً غائباً (٤٠ محاولة)', bad === 0, `ملاصق ${bad}`);
}

// ══════════════════════════════════════════════════════
section('4) «لا يُفصلان»');
{
  const idx = indexOf([1, 2, 3, 668, 669]);
  idx.together.add('p668|p669'); idx.pairMembers.add('p668'); idx.pairMembers.add('p669');
  const occ = new Map<number, PlayerSeatData>([[1, { ...P(1), physicalId: 1 }], [10, { ...P(2), physicalId: 10 }]]);
  const a = allocateSeatWithConstraints({ maxPlayers: 20, occupiedSeats: occ, newPlayer: P(668), seatingConfig: relaxed,
    context: baseCtx(20, { companions: { index: idx, expected: [P(669), P(3)] } }) });
  occ.set(a.seat, { ...P(668), physicalId: a.seat });
  const left = a.seat === 1 ? 20 : a.seat - 1, right = a.seat === 20 ? 1 : a.seat + 1;
  check('الأوّل يُترك له جارٌ فارغ', !occ.has(left) || !occ.has(right), `#${a.seat}`);
  const b = allocateSeatWithConstraints({ maxPlayers: 20, occupiedSeats: occ, newPlayer: P(669), seatingConfig: relaxed,
    context: baseCtx(20, { companions: { index: idx } }) });
  check('الثاني بجانب الأوّل', circularDistance(a.seat, b.seat, 20) === 1, `${a.seat}↔${b.seat}`);
  check('ولا يُعلَّم خرقاً', !b.constraintViolation);
}

// ══════════════════════════════════════════════════════
section('5) المستحيل: ٨ دائمين في ١٠ كراسٍ');
function packTen(withLook: boolean) {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8];
  const idx = indexOf(ids);
  const placed = new Map<number, PlayerSeatData>();
  const flags: boolean[] = [];
  let threw = false;
  try {
    for (let i = 0; i < ids.length; i++) {
      const expected = withLook ? ids.slice(i + 1).map(id => P(id)) : [];
      const r = allocateSeatWithConstraints({ maxPlayers: 10, occupiedSeats: new Map(placed), newPlayer: P(ids[i]), seatingConfig: relaxed,
        context: baseCtx(10, { companions: { index: idx, expected } }) });
      placed.set(r.seat, { ...P(ids[i]), physicalId: r.seat }); flags.push(r.constraintViolation);
    }
  } catch { threw = true; }
  return { threw, placed, flags, t: companionTouches(idx, placed, 10).length };
}
{
  const a = packTen(false);
  check('الجميع جلسوا بلا استثناء', !a.threw && a.placed.size === 8);
  check('بلا علمٍ بالقادمين: الأربعة الأوائل بلا خرق', a.flags.slice(0, 4).every(f => !f), a.flags.join(','));
  check('الأخير مُعلَّم بخرق (ينبَّه الليدر)', a.flags[7] === true);
  check('أقلّ ضرر: ٦ تلاصقات (الحدّ الأدنى رياضيّاً)', a.t === 6, `${a.t}`);
  const b = packTen(true);
  // المجموع النهائيّ ثابتٌ (٦) أيّاً كان ترتيب الأوائل، فالمعتبر هو الضرر الكلّيّ لا موعده
  check('بالعلم بالقادمين: الجميع جلسوا وأقلّ ضرر كذلك', !b.threw && b.placed.size === 8 && b.t === 6, `${b.t}`);
}

// ══════════════════════════════════════════════════════
section('6) كرسيّ العائد السابق');
{
  const idx = indexOf([1, 2]);
  const occ = new Map<number, PlayerSeatData>([[5, { ...P(1), physicalId: 5 }]]);
  const ok = allocateSeatWithConstraints({ maxPlayers: 20, occupiedSeats: occ, newPlayer: P(2), seatingConfig: relaxed,
    context: baseCtx(20, { companions: { index: idx, previousSeat: 12 } }) });
  check('سليم ⇒ يعود إليه', ok.seat === 12);
  const no = allocateSeatWithConstraints({ maxPlayers: 20, occupiedSeats: occ, newPlayer: P(2), seatingConfig: relaxed,
    context: baseCtx(20, { companions: { index: idx, previousSeat: 6 } }) });
  check('ملاصقٌ لصاحب ⇒ يُتجاهل', no.seat !== 6 && circularDistance(no.seat, 5, 20) > 1, `#${no.seat}`);
}

// ══════════════════════════════════════════════════════
section('7) «رتّب» بالأصحاب');
{
  const regs = Array.from({ length: 16 }, (_, i) => 100 + i);
  const others = Array.from({ length: 16 }, (_, i) => 200 + i);
  const idx = indexOf(regs);
  const players = [...regs, ...others].map((id, i) => ({ ...P(id), physicalId: i + 1 }));
  const r = reshuffleSeating({ maxPlayers: 36, players, seatingConfig: relaxed, context: baseCtx(36, { companions: { index: idx } }) });
  const bySeat = new Map<number, PlayerSeatData>(r.arrangement.map(a => [a.seatNumber, P(a.playerId!)]));
  const t = companionTouches(idx, bySeat, 36).length;
  check('١٦ دائماً في ٣٦ كرسيّاً ⇒ صفر تلاصق', t === 0, `${t}`);
  check('كلّهم في الترتيب', r.arrangement.length === 32);
}

// ══════════════════════════════════════════════════════
section('8) الزمن');
{
  const regs = Array.from({ length: 20 }, (_, i) => 300 + i);
  const idx = indexOf(regs);
  const occ = new Map<number, PlayerSeatData>();
  for (let i = 0; i < 18; i++) occ.set(i * 2 + 1, P(i < 10 ? regs[i] : 400 + i, { physicalId: i * 2 + 1 }));
  const expected = [...regs.slice(10), 500, 501, 502, 503, 504].map(id => P(id));
  const t0 = Date.now();
  allocateSeatWithConstraints({ maxPlayers: 36, occupiedSeats: occ, newPlayer: P(999), seatingConfig: relaxed,
    context: baseCtx(36, { companions: { index: idx, expected } }) });
  const ms = Date.now() - t0;
  check('داخلٌ بحساب ١٥ متوقَّعاً أقلّ من ٣٠٠ ملّي ثانية', ms < 300, `${ms}ms`);
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} نجح، ${fail} فشل`);
if (fail) { for (const f of failures) console.log('   • ' + f); process.exit(1); }
