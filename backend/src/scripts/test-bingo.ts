// 🎱 اختبار قواعد البنجو الصافية (بلا قاعدة بيانات): npx tsx src/scripts/test-bingo.ts
import {
  newGrid, validGrid, completion, effectivePress, rankClaims, nextNumber, cleanStages, cleanSettings, candidateSets,
  MIN_REACT_MS, MAX_RTT_MS, RETRY_GRACE_MS, FREE, LINES, offerGrids, nearness, closeClaims,
} from '../services/bingo-rules.js';

let pass = 0, failN = 0;
const ok = (c: any, m: string) => { if (c) pass++; else { failN++; console.log('  ✗ ' + m); } };
const eq = (a: any, b: any, m: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${m} — got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);

// ── الورقة
for (let i = 0; i < 200; i++) { const g = newGrid(); ok(validGrid(g), 'ورقة صالحة'); }
const g0 = newGrid();
eq(g0[FREE], 0, 'الوسط مجّانيّ');
ok(g0[0] >= 1 && g0[0] <= 15 && g0[4] >= 61 && g0[4] <= 75, 'B يسار و O يمين');
ok(!validGrid([...g0.slice(0, 24), 99]), 'رقم خارج مداه مرفوض');
const dup = [...g0]; dup[5] = dup[0]; ok(!validGrid(dup), 'تكرار مرفوض');

// ── الأنماط (قرار المالك 2026-11-30: الخطّ عمودٌ رأسيّ فقط، والقطر في «شكل X» وحده)
eq(LINES.length, 5, 'خمسة خطوط: الأعمدة الخمسة وحدها');
eq(candidateSets('line').length, 5, 'نمط الخطّ = عمود');
eq(candidateSets('two_lines').length, 10, 'عشرة أزواج من الأعمدة');
// ورقة ثابتة للفحص — العمود B = 1..5، I = 16..20، N = 31 32 (0) 34 35، G = 46..50، O = 61..65
const G = [1, 16, 31, 46, 61, 2, 17, 32, 47, 62, 3, 18, 0, 48, 63, 4, 19, 34, 49, 64, 5, 20, 35, 50, 65];
ok(validGrid(G), 'ورقة الفحص صالحة');
const rev = (pairs: [number, number][]) => new Map<number, number>(pairs);
// العمود B: 1..5 ظهرت في 100..500
const R1 = rev([[1, 100], [2, 200], [3, 300], [4, 400], [5, 500]]);
eq(completion(G, [1, 2, 3, 4, 5], R1, 'line')?.at, 500, 'عمود يكتمل بظهور آخر رقم');
eq(completion(G, [1, 2, 3, 4, 5], R1, 'line')?.cells, [0, 5, 10, 15, 20], 'خانات العمود رأسيّة');
eq(completion(G, [1, 2, 3, 4], R1, 'line'), null, 'عمود ناقص');
eq(completion(G, [1, 2, 3, 4, 5, 99], R1, 'line')?.at, 500, 'تعليم خارج الورقة يُتجاهل');
eq(completion(G, [1, 2, 3, 4, 5], rev([[1, 100], [2, 200], [3, 300], [4, 400]]), 'line'), null, 'رقم غير مسحوب لا يكمل');
// الصفّ الأفقيّ لا يُحسب خطّاً
const RR = rev([[1, 100], [16, 200], [31, 300], [46, 400], [61, 500]]);
eq(completion(G, [1, 16, 31, 46, 61], RR, 'line'), null, 'الصفّ الأفقيّ لا يُحسب');
// الوسط مجّانيّ: العمود N = 31 32 (0) 34 35
const RN = rev([[31, 10], [32, 20], [34, 30], [35, 40]]);
eq(completion(G, [31, 32, 34, 35], RN, 'line')?.at, 40, 'عمود N بالوسط المجّانيّ');
// القطر: لا يُحسب خطّاً، ويحتاج «شكل X» القطرين معاً
const RD = rev([[1, 5], [17, 6], [49, 7], [65, 8]]);
eq(completion(G, [1, 17, 49, 65], RD, 'line'), null, 'القطر لا يُحسب خطّاً');
eq(completion(G, [1, 17, 49, 65], RD, 'x'), null, 'قطر واحد لا يكفي لشكل X');
const RX = rev([[1, 5], [17, 6], [49, 7], [65, 8], [61, 9], [47, 10], [19, 11], [5, 12]]);
eq(completion(G, [1, 17, 49, 65, 61, 47, 19, 5], RX, 'x')?.at, 12, 'شكل X بالقطرين');
// أفضل عمود = الأبكر اكتمالاً
const RB = rev([[1, 100], [2, 200], [3, 300], [4, 400], [5, 900], [16, 10], [17, 20], [18, 30], [19, 40], [20, 50]]);
eq(completion(G, [1, 2, 3, 4, 5, 16, 17, 18, 19, 20], RB, 'line')?.at, 50, 'يُختار العمود الأبكر');
eq(completion(G, [1, 2, 3, 4, 5, 16, 17, 18, 19, 20], RB, 'two_lines')?.at, 900, 'عمودان: الأبكر لاكتمال الاثنين');
eq(completion(G, [1, 16, 31, 46, 61, 2, 17, 32, 47, 62], rev([[1, 1], [16, 2], [31, 3], [46, 4], [61, 5], [2, 6], [17, 7], [32, 8], [47, 9], [62, 10]]), 'two_lines'), null, 'صفّان أفقيّان لا يُحسبان');
// الأوراق المقترحة
const offs = offerGrids(4);
eq(offs.length, 4, 'أربع أوراق مقترحة');
ok(offs.every(validGrid), 'كلّها صالحة');
eq(new Set(offs.map(x => x.join(','))).size, 4, 'مختلفة فيما بينها');
eq(cleanSettings({}).cardChoices, 4, 'الاختيار من أربع افتراضيّاً');
eq(cleanSettings({ cardChoices: 99 }).cardChoices, 6, 'حدّ أعلى للاختيار');
// القريبون من الفوز (للّيدر)
eq(nearness(G, new Set([1, 2, 3, 4]), 'line'), { left: 1, need: [5] }, 'ينقصه رقم واحد لعمود B');
eq(nearness(G, new Set([1, 2, 3, 16, 17, 18]), 'line'), { left: 2, need: [4, 5, 19, 20] }, 'ينقصه رقمان في عمودين');
eq(nearness(G, new Set([31, 32, 34]), 'line'), { left: 1, need: [35] }, 'الوسط المجّانيّ يُحسب');
eq(nearness(G, new Set([1, 2, 3, 4, 5]), 'line').left, 0, 'اكتمل');
eq(nearness(G, new Set([1, 61, 5]), 'corners'), { left: 1, need: [65] }, 'زاوية ناقصة');
eq(nearness(G, new Set([1, 16, 31, 46]), 'line').left, 3, 'الصفّ لا يكمل عموداً: أقربها N بثلاثة ناقصة');
// الضغطات المتقاربة
const rk = [{ id: 1, valid: true, pressAt: 1000, arrival: 1 }, { id: 2, valid: true, pressAt: 1600, arrival: 1 }, { id: 3, valid: true, pressAt: 2400, arrival: 1 }];
eq(closeClaims(rk, 1000).map(c => c.id), [1, 2], 'المتقاربة ضمن ثانية');
eq(closeClaims(rk, 0).map(c => c.id), [1], 'صفر = الأوّل وحده');
eq(closeClaims(rk, 1500).map(c => c.id), [1, 2, 3], 'مدى أوسع يضمّ الثالث');
eq(cleanSettings({}).tieMs, 1000, 'التقارب ثانية افتراضيّاً');
const RC = rev([[1, 1], [61, 2], [5, 3], [65, 4]]);
eq(completion(G, [1, 61, 5, 65], RC, 'corners')?.at, 4, 'الزوايا الأربع');
eq(completion(G, [1, 61, 5], RC, 'corners'), null, 'ثلاث زوايا لا تكفي');
const all = G.filter(n => n); const RA = new Map(all.map((n, i) => [n, i + 1] as [number, number]));
eq(completion(G, all, RA, 'full')?.at, 24, 'ورقة كاملة');
eq(completion(G, all.slice(1), RA, 'full'), null, 'ورقة ناقصة');
ok(completion(G, all, RA, 'x') !== null && completion(G, all, RA, 'frame') !== null, 'X والإطار من ورقة كاملة');

// ── لحظة الضغط
const base = { arrival: 10_000, rtt: 100, completeAt: 5_000 };
eq(effectivePress({ ...base, pressAt: 9_950 }), { at: 9_950, clamped: '' }, 'ضغطة عاديّة تُقبل كما هي');
eq(effectivePress({ ...base, pressAt: 5_050 }).at, Math.max(5_000 + MIN_REACT_MS, 10_000 - (100 + RETRY_GRACE_MS)), 'ضغطة قبل الاكتمال+ردّ تُرفع');
eq(effectivePress({ ...base, pressAt: 6_000 }).clamped, 'stale', 'أقدم من هامش الشبكة: تُرفع (stale)');
eq(effectivePress({ arrival: 6_000, rtt: 100, completeAt: 5_000, pressAt: 5_010 }), { at: 5_000 + MIN_REACT_MS, clamped: 'early' }, 'أسرع من ردّ إنسانيّ');
eq(effectivePress({ ...base, pressAt: 12_000 }), { at: 10_000, clamped: 'future' }, 'لا بعد الوصول');
eq(effectivePress({ ...base, pressAt: undefined }).clamped, 'missing', 'بلا لحظة: تُقدَّر');
eq(effectivePress({ arrival: 10_000, rtt: 99_999, completeAt: 0, pressAt: 1 }).at, 10_000 - (MAX_RTT_MS + RETRY_GRACE_MS), 'زمن شبكة مبالغ فيه يُقصّ');
ok(effectivePress({ arrival: 5_100, rtt: 0, completeAt: 5_000, pressAt: 5_090 }).at <= 5_100, 'لا تتجاوز الوصول حتّى مع حدّ الردّ');

// ── الحسم: الأسرع ضغطاً لا الأسبق وصولاً
const cl = [
  { id: 1, valid: true, pressAt: 1_400, arrival: 1_500 },   // وصل أوّلاً لكنّه ضغط بعد الثاني
  { id: 2, valid: true, pressAt: 1_300, arrival: 1_900 },   // ضغط أوّلاً وشبكته أبطأ
  { id: 3, valid: false, pressAt: 1_000, arrival: 1_100 },  // خاطئة لا تُحسب
  { id: 4, valid: true, pressAt: 1_300, arrival: 1_800 },   // تعادل في اللحظة: الأسبق وصولاً
];
eq(rankClaims(cl).map(c => c.id), [4, 2, 1], 'الترتيب بلحظة الضغط ثمّ الوصول');

// ── السحب
const drawn: number[] = []; for (let i = 0; i < 75; i++) drawn.push(nextNumber(drawn)!);
eq(new Set(drawn).size, 75, '٧٥ رقماً بلا تكرار'); eq(nextNumber(drawn), null, 'تنفد الأرقام');

// ── الإعدادات والمراحل
eq(cleanSettings({ claimWindowSec: 999 }).claimWindowSec, 60, 'النافذة لا تتجاوز ٦٠ ثانية');
eq(cleanSettings({}).claimWindowSec, 20, 'النافذة ٢٠ ثانية افتراضيّاً');
const st = cleanStages([{ pattern: 'line', newCard: false }, { pattern: 'two_lines', newCard: false }, { pattern: 'full', newCard: true }, { pattern: 'nope' }]);
eq(st.map(s => s.pattern), ['line', 'two_lines', 'full', 'line'], 'نمط مجهول ⇒ عمود');
eq(st.map(s => s.newCard), [true, false, true, false], 'المرحلة الأولى بورقة جديدة دائماً');
eq(cleanStages([]).length, 1, 'لعبة بلا مراحل ⇒ مرحلة خطّ واحدة');

console.log(`\n🎱 test-bingo: ${pass} ✓ ${failN ? failN + ' ✗' : ''}`);
process.exit(failN ? 1 : 0);
