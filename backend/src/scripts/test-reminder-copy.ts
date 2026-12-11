/**
 * 🧪 نصوص تذكير حدّ الطلب (المرحلة ٢، 2026-12-11) — بلا قاعدة بيانات:
 *    npx tsx src/scripts/test-reminder-copy.ts
 * النصوص بالعامّيّة كما اعتمدها المالك في المحاكي، بأرقامٍ تُحسب لا تُكتب.
 */
import { reminderCopy, consoleStatus, cashierProof, reminderLine, stripText, flashCopy, nightEnd } from '../services/venue-alerts-copy.js';

let pass = 0, fail = 0;
function ok(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + extra : ''}`); }
}
// 22:06 بتوقيت عمّان = 20:06 UTC (شتاءً +02:00)… الأردن على +03:00 ثابتة منذ 2022
const at = (hhmm: string) => new Date(`2026-12-11T${hhmm}:00+03:00`);

// ١ · العنوان بحسب الحدّ
let c = reminderCopy({ venue: 'The Hub', minimum: 2, ordered: 0, remaining: 2, sentAt: at('22:06'), liveAtSend: true });
ok('حدّ 2 ⟵ «الدينارين محسوبين…»', c.title === 'الدينارين محسوبين… خلّيهم بإشي بتحبّه', c.title);
ok('حدّ 1 ⟵ «الدينار محسوب…»', reminderCopy({ venue: 'X', minimum: 1, ordered: 0, remaining: 1, sentAt: at('22:06'), liveAtSend: true }).title === 'الدينار محسوب… خلّيه بإشي بتحبّه');
ok('حدّ 3 ⟵ «الـ3 دنانير محسوبين…»', reminderCopy({ venue: 'X', minimum: 3, ordered: 0, remaining: 3, sentAt: at('22:06'), liveAtSend: true }).title === 'الـ3 دنانير محسوبين… خلّيهم بإشي بتحبّه');
ok('حدّ 2.5 ⟵ «الـ2.50 دينار محسوبين…»', reminderCopy({ venue: 'X', minimum: 2.5, ordered: 0, remaining: 2.5, sentAt: at('22:06'), liveAtSend: true }).title === 'الـ2.50 دينار محسوبين… خلّيهم بإشي بتحبّه');

// ٢ · لم يطلب شيئاً
ok('لم يطلب: النصّ', c.body === 'بـ The Hub في حدّ أدنى للطلب 2 دينار للشخص، وإنت لسّا ما طلبت إشي.', c.body);
ok('لم يطلب: القاعدة', c.rule === 'اطلب بـ2.00 أو أكثر وما بينضاف عليك ولا قرش. وإذا ما طلبت بتنضاف 2.00 على فاتورتك.', c.rule);
ok('كان التطبيق مفتوحاً ⟵ بلا سطر «برّا التطبيق»', c.back === null);
ok('الأزرار والمساعدة', c.go === 'شوف المنيو' && c.ok === 'تمام' && c.help === 'مش عارف كيف تطلب؟ الموجّه بساعدك.');

// ٣ · طلب جزءاً، والتطبيق كان مغلقاً
c = reminderCopy({ venue: 'The Hub', minimum: 2, ordered: 1, remaining: 1, sentAt: at('22:06'), liveAtSend: false });
ok('طلب جزءاً: النصّ', c.body === 'بـ The Hub في حدّ أدنى للطلب 2 دينار للشخص، وطلباتك لحدّ هسّا 1.00.', c.body);
ok('طلب جزءاً: الباقي فقط', c.rule === 'كمّل بـ1.00 أو أكثر وما بينضاف عليك ولا قرش. وإذا لا، بتنضاف 1.00 على فاتورتك.', c.rule);
ok('التطبيق كان مغلقاً ⟵ «وصلتك الساعة 22:06 وإنت برّا التطبيق»', c.back === 'وصلتك الساعة 22:06 وإنت برّا التطبيق', String(c.back));

// ٤ · حالته في الكونسول
const sent = { sentAt: at('22:06'), shownAt: null, ackAt: null, liveAtSend: true };
ok('بلا تذكير، لم يطلب', consoleStatus(null, 0) === 'ما طلب شي');
ok('بلا تذكير، طلب جزءاً', consoleStatus(null, 1) === 'طلب بـ1.00 فقط');
ok('أُرسل لهاتفٍ مفتوح', consoleStatus(sent, 0) === 'أُرسل 22:06 · لم يظهر بعد', consoleStatus(sent, 0));
ok('أُرسل والتطبيق مغلق', consoleStatus({ ...sent, liveAtSend: false }, 0) === 'أُرسل 22:06 · التطبيق مغلق');
ok('ظاهر على شاشته', consoleStatus({ ...sent, shownAt: at('22:08') }, 0) === 'ظاهر على شاشته منذ 22:08');
ok('قرأه', consoleStatus({ ...sent, shownAt: at('22:08'), ackAt: at('22:09') }, 0) === 'قرأه 22:09 · ما طلب شي');

// ٥ · دليل الكاشير
ok('الكاشير: لم يُرسل', cashierProof(null) === 'لم يُرسل له تذكير بعد');
ok('الكاشير: لم يره', cashierProof(sent) === 'ذُكّر 22:06 · لم يره بعد، اشرح له بنفسك');
ok('الكاشير: ظهر ولم يضغط', cashierProof({ ...sent, shownAt: at('22:08') }) === 'ذُكّر 22:06 · ظهر 22:08، لم يضغط بعد');
ok('الكاشير: قرأه', cashierProof({ ...sent, shownAt: at('22:08'), ackAt: at('22:09') }) === 'ذُكّر 22:06 · قرأه 22:09');

// ٦ · سطر الفاتورة والشريط
ok('سطر الفاتورة بساعة الظهور', reminderLine(at('22:08')) === 'وصلك تذكير بحدّ الطلب الساعة 22:08');
ok('الشريط: عليه باقٍ', stripText(2, 0.5, 1.5) === 'حدّ الطلب الليلة 2 · طلبت 0.50');
ok('الشريط: غطّاه', stripText(2, 2.5, 0) === 'غطّيت حدّ الطلب الليلة');

// ٧ · العرض السريع (المرحلة ٣) — نصوص المحاكي
let fc = flashCopy({ venue: 'The Hub', itemName: 'كراميل فرابيه', basePrice: 3.25, offerPrice: 2, endsAt: at('23:00'), covers: false });
ok('العرض: العنوان الصغير', fc.label === 'عرض هسّا بـ The Hub', fc.label);
ok('العرض: الاسم والسعران', fc.name === 'كراميل فرابيه' && fc.was === '3.25' && fc.now === '2.00', JSON.stringify(fc));
ok('العرض: السطر بالساعة', fc.line === 'الليلة بس، لحدّ الساعة 23:00 · وحدة لكل لاعب', fc.line);
ok('العرض: الزرّان', fc.go === 'اطلبها بـ2.00' && fc.no === 'مش هسّا', fc.go + ' / ' + fc.no);
ok('العرض: بلا «بتغطّي» لمن لا حدّ عليه', fc.covers === null);
fc = flashCopy({ venue: 'The Hub', itemName: 'كراميل فرابيه', basePrice: 3.25, offerPrice: 2, endsAt: at('23:00'), covers: true });
ok('العرض: «وبتغطّي حدّ الطلب كامل»', fc.covers === 'وبتغطّي حدّ الطلب كامل', String(fc.covers));
const rt = reminderCopy({ venue: 'The Hub', minimum: 2, ordered: 0, remaining: 2, sentAt: at('22:06'), liveAtSend: true, tie: { itemName: 'كراميل فرابيه', offerPrice: 2 } });
ok('التذكير مع عرضٍ يغطّي: سطر الربط', rt.tie === 'كراميل فرابيه هسّا بـ2.00، وبتغطّي حدّك كامل', String(rt.tie));
ok('التذكير بلا عرض: بلا سطر ربط', reminderCopy({ venue: 'X', minimum: 2, ordered: 0, remaining: 2, sentAt: at('22:06'), liveAtSend: true }).tie === null);
// «لنهاية الليلة» = الخامسة فجراً بتوقيت عمّان التالية
ok('نهاية الليلة من 21:30 ⟵ 05:00 الغد', nightEnd(at('21:30')).toISOString() === new Date('2026-12-12T05:00:00+03:00').toISOString(), nightEnd(at('21:30')).toISOString());
ok('نهاية الليلة من 01:10 ⟵ 05:00 اليوم نفسه', nightEnd(new Date('2026-12-12T01:10:00+03:00')).toISOString() === new Date('2026-12-12T05:00:00+03:00').toISOString());

console.log(`\n${pass} ✅ · ${fail} ❌`);
process.exit(fail ? 1 : 0);
