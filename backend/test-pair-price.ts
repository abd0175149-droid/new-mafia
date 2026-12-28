// 🧪 عرض «سعر الاثنين» — القواعد النقيّة بلا قاعدة: npx tsx test-pair-price.ts
import { decidePairs, splitPrice, pairStatusText, type PairPerson } from './src/services/pair-price.service.js';
import { ruleText } from './src/services/booking-offers.service.js';
import { isSoloWord, isYesWord } from './src/services/wa-transport/menu-emulation.js';
import { stripInternalCodes } from './src/services/wa-confirm-guard.js';
import { parseResConfirm } from './src/services/whatsapp-bot.service.js';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x: any = '') => { if (c) { pass++; console.log(`  ✅ ${n}`); } else { fail++; console.log(`  ❌ ${n}`, x); } };
const T = { N: 2, K: 1, repeat: true };
const P = (key: string, o: Partial<PairPerson> = {}): PairPerson => ({ key, confirmed: true, eligible: true, present: false, ...o });
const run = (ps: PairPerson[], judged = false, t = T) => [...decidePairs(t, ps, judged).values()].join(',');

ok('٣ د.أ ⟵ ١٫٥ لكلّ واحد', splitPrice(3, T) === 1.5);
ok('٥ د.أ ⟵ ٢٫٥', splitPrice(5, T) === 2.5);
ok('ثلاثة بسعر اثنين ⟵ تقريب لقرشين', splitPrice(5, { N: 3, K: 2 }) === 3.33);
ok('أكّد الاثنان ⟵ نصف لكلّ واحد', run([P('a'), P('b')]) === 'half,half');
ok('صاحبه لم يؤكّد ⟵ ينتظر', run([P('a'), P('b', { confirmed: false })]) === 'waiting,unconfirmed');
ok('وحده ⟵ ينتظر', run([P('a')]) === 'waiting');
ok('ثلاثة ⟵ الثالث كامل', run([P('a'), P('b'), P('c')]) === 'half,half,odd');
ok('أربعة ⟵ الكلّ نصف', run([P('a'), P('b'), P('c'), P('d')]) === 'half,half,half,half');
ok('أربعة بلا تكرار ⟵ زوجٌ واحد', run([P('a'), P('b'), P('c'), P('d')], false, { ...T, repeat: false }) === 'half,half,odd,odd');
ok('حساب مجّانيّ لا يُكمل زوجاً', run([P('a'), P('b', { eligible: false })]) === 'waiting,ineligible');
ok('مجّانيّ + اثنان ⟵ الاثنان زوج', run([P('a', { eligible: false }), P('b'), P('c')]) === 'ineligible,half,half');
ok('بعد البداية وحضر الاثنان ⟵ نصف', run([P('a', { present: true }), P('b', { present: true })], true) === 'half,half');
ok('حضر واحد ⟵ الحاضر كامل', run([P('a', { present: true }), P('b')], true) === 'partner_absent,absent');
ok('حضر من لم يؤكّد ⟵ لا عرض', run([P('a', { present: true }), P('b', { confirmed: false, present: true })], true) === 'waiting,unconfirmed');
ok('أربعة حضر منهم ثلاثة ⟵ زوجٌ وواحد كامل', run([P('a', { present: true }), P('b', { present: true }), P('c', { present: true }), P('d')], true) === 'half,half,odd,absent');
ok('الغياب لا يُحكم قبل المهلة', run([P('a'), P('b')], false) === 'half,half');

for (const w of ['لحالي', 'لا', 'لأ']) ok(`«${w}» = وحده`, isSoloWord(w));
for (const w of ['الغاء', 'إلغاء', 'نعم', 'معي صاحبي', 'كم السعر']) ok(`«${w}» ليست «لحالي»`, !isSoloWord(w));
for (const w of ['اه', 'نعم', 'أيوه']) ok(`«${w}» = نعم`, isYesWord(w));
ok('«لا» ليست نعم', !isYesWord('لا'));
const pr = parseResConfirm('pair_solo:7:1');
ok('زرّ «لحالي» يثبّت شخصاً', pr?.activityId === 7 && pr?.people === 1 && pr?.mode === 'normal', pr);
ok('زرّ «معي صاحبي» لا يثبّت', parseResConfirm('grp_add:7') === null);
ok('الرمز الداخليّ لا يظهر للعميل', !stripInternalCodes('تمام [اختيار: pair_solo:7:1]').includes('pair_solo'));
const rt = ruleText({ ...T, split: true });
ok('نصّ القاعدة: كلّ واحد نصّ، ولا «مجاناً»', /نصّ/.test(rt) && /أكّدوا/.test(rt) && !/مجان|ببلاش/.test(rt), rt);
ok('العرض القديم نصّه كما كان', ruleText(T).includes('واحد بيدفع والثاني مجاناً'), ruleText(T));
const seat = (name: string, why: any) => ({ key: name, role: 'member', memberId: 1, name, phone: null, playerId: null, bookingId: 1, status: 'joined', why, price: 1.5, paid: false, present: false } as any);
const g: any = { half: 1.5, base: 3, seats: [seat('سامي', 'half'), seat('ليث', 'half')] };
ok('سطر الحالة بالأرقام', pairStatusText(g, g.seats[0]).includes('١٫٥') && pairStatusText(g, g.seats[0]).includes('ليث'), pairStatusText(g, g.seats[0]));

console.log(`\nنجح ${pass} · فشل ${fail}`);
process.exit(fail ? 1 : 0);
