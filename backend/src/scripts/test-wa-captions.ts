/**
 * 🧪 نصوص فاتورة واتساب (قرار المالك 2026-12-11) — بلا قاعدة بيانات:
 *    npx tsx src/scripts/test-wa-captions.ts
 * - الملفّ المفتوح يذكر ما حُصّل قبله ثمّ «المطلوب الآن».
 * - التحديث «حدّثنا ملفّك» بلا «بعد طلبك الجديد» (قد يكون خصماً أو إلغاء).
 * - خصم التكملة المدفوعة سطرٌ مستقلّ.
 * - فاتورة «لم يطلب» تشرح التكملة بالعامّية، بلا «يفرضه المكان».
 */
import { openCaption, zeroCaption } from '../services/invoice-wa.service.js';
import type { InvoiceData } from '../services/fnb-invoice.service.js';

let pass = 0, fail = 0;
function ok(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + extra : ''}`); }
}

const base: InvoiceData = {
  locationId: 3, locationName: 'مكان', activityId: 1, activityName: 'ليلة', activityDate: new Date(),
  playerId: 7, playerName: 'رند علي', bookingId: null, lines: [], ordersCount: 1, ordersTotal: 3,
  minTopup: 0, minCredit: 0, waterCharge: 0, loyaltyDiscount: 0, loyaltyRewardId: null, loyaltyItemName: null,
  serviceRate: 0, serviceAmount: 0, gameFeeApplied: false, gameFeeAmount: 0, grandTotal: 3,
  orderIds: [], seat: null, snapshotInvoiceId: null, paidAt: null,
  payment: { cash: true, card: false, cliq: null }, venueDiscount: 0,
};

// ١ · أوّل ملفّ بلا محصَّلٍ قبله — كما هو اليوم
let c = openCaption('open', base, 13);
ok('أوّل ملفّ: «طلبك وصل الطاولة» والمبلغ', c.includes('طلبك وصل الطاولة') && c.includes('3.00') && c.includes('#0013'), c);

// ٢ · دفع قبل ثمّ طلب ⟵ سطر ما حُصّل ثمّ «المطلوب الآن»
c = openCaption('open', { ...base, grandTotal: 1.24 }, 13, { paidBefore: [{ no: 12, total: 5 }] });
ok('بعد دفعٍ سابق: «حصّلنا منك 5.00» بملفّه المغلق', c.includes('• حصّلنا منك 5.00 د.أ — ملفّ #0012 (مغلق)'), c);
ok('بعد دفعٍ سابق: «المطلوب الآن 1.24 د.أ — ملفّك #0013»', c.includes('المطلوب الآن 1.24 د.أ — ملفّك #0013'), c);

// ٣ · التحديث: بلا «بعد طلبك الجديد»
c = openCaption('open', { ...base, grandTotal: 2.5 }, 13, { updated: true });
ok('التحديث: «حدّثنا ملفّك #0013.»', c.includes('حدّثنا ملفّك #0013.'), c);
ok('التحديث لا يدّعي «طلبك الجديد»', !c.includes('بعد طلبك الجديد'), c);
ok('التحديث: «المطلوب الآن 2.50 د.أ»', c.includes('المطلوب الآن 2.50 د.أ'), c);

// ٤ · خصم التكملة المدفوعة
c = openCaption('open', { ...base, minCredit: 2, grandTotal: 1.24 }, 13, { paidBefore: [{ no: 12, total: 5 }] });
ok('سطر الخصم بالعامّية', c.includes('انخصم منه 2.00 د.أ من تكملة حدّ الطلب اللي دفعتها قبل.'), c);
c = openCaption('open', base, 13);
ok('بلا خصم ⟵ لا سطر خصم', !c.includes('انخصم'), c);

// ٥ · فاتورة من لعب ولم يطلب
c = openCaption('auto', { ...base, ordersTotal: 0, minTopup: 2, grandTotal: 2 }, 14);
ok('التكملة بالعامّية', c.includes('فيها 2.00 د.أ تكملة حدّ الطلب.') && c.includes('اطلب من التطبيق بـ2.00 أو أكثر وبتنشال من فاتورتك.'), c);
ok('لا «يفرضه المكان»', !c.includes('يفرضه'), c);

// ٦ · صار المطلوب صفراً بعد ملفٍّ وصله
c = zeroCaption(13);
ok('«حدّثنا ملفّك #0013.» ثمّ «ما عليك شي»', c.includes('حدّثنا ملفّك #0013.') && c.includes('ما عليك شي'), c);
ok('بلا طرق دفع ولا مبلغ', !c.includes('طرق الدفع') && !c.includes('د.أ'), c);

// ٧ · ظهر له تذكير حدّ الطلب قبل الفاتورة ⟵ سطرٌ يذكّره بالوقت
const shown = new Date('2026-12-11T19:40:00Z'); // 22:40 بتوقيت عمّان
c = openCaption('auto', { ...base, ordersTotal: 0, minTopup: 2, grandTotal: 2, reminderShownAt: shown }, 14);
ok('سطر «وصلك تذكير بحدّ الطلب الساعة 22:40»', c.includes('وصلك تذكير بحدّ الطلب الساعة 22:40.'), c);
c = openCaption('auto', { ...base, ordersTotal: 0, minTopup: 2, grandTotal: 2 }, 14);
ok('بلا تذكير ⟵ بلا السطر', !c.includes('وصلك تذكير'), c);
c = openCaption('open', { ...base, minTopup: 0, reminderShownAt: shown }, 13);
ok('غطّى الحدّ ⟵ بلا السطر ولو ظهر له', !c.includes('وصلك تذكير'), c);

console.log(`\n${pass} ✅ · ${fail} ❌`);
process.exit(fail ? 1 : 0);
