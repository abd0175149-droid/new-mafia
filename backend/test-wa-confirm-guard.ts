// 🎟️ حارس بطاقة التأكيد + اسم الأمسية في الاستبيان — npx tsx test-wa-confirm-guard.ts (بلا قاعدة)
import { claimsConfirmCard, stripInternalCodes, dropPressHints, cardSentInTurn, bookingArgsFromTrace, autoBookingNote } from './src/services/wa-confirm-guard.js';

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { if (cond) pass++; else { fail++; console.log('❌', name); } };

// ── نصوص حقيقيّة من محادثة (2026-12-22)، والاسم مُبدَّل ──
const a1 = 'أكيد يا مُخبرة سلمى، في متسع إلك ولصاحبك، نوّرتوا! 🌹\n\nخلّيني أثبّتلك الحجز، بس قبل ما نعتمد، أكّدي لي الطلب عشان يوصل للإدارة:\n\n(يرجى الضغط على زر التأكيد)\n\n*ملاحظة: الدفع بالمكان.*';
const a2 = 'أبشري يا مُخبرة سلمى، ولا يهمّك! 🌹\n\n(يرجى الضغط على زر التأكيد أدناه لإتمام حجز شخصين في فعالية The hub)\n\n[res_confirm_645_2]';
const a3 = 'أكيد وصلك «استفتاء» أو رسالة فيها خيارات مرقّمة، اضغطي على الخيار اللي مكتوب فيه «تأكيد حجز شخصين» أو ما يشابهه';
ok('حالة ١: وعدٌ بالزرّ', claimsConfirmCard(a1));
ok('حالة ٢: وعدٌ بالزرّ + رمز', claimsConfirmCard(a2));
ok('حالة ٣: اضغطي على «تأكيد…»', claimsConfirmCard(a3));
ok('اضغط على تأكيد الحجز', claimsConfirmCard('اضغط على تأكيد الحجز تحت'));
ok('كبسة التأكيد', claimsConfirmCard('بس كبسة التأكيد وبتكون معنا'));

// ── لا يُطلق على ردود سليمة ──
ok('تأكيد حجز تمّ', !claimsConfirmCard('تمّ تأكيد حجزك ✅ نشوفك الليلة'));
ok('سؤال عن العدد', !claimsConfirmCard('كم شخص حابة تحجزي؟'));
ok('اكتب 1 أو تأكيد', !claimsConfirmCard('اكتبي الرقم 1 أو كلمة «تأكيد»'));
ok('في متّسع', !claimsConfirmCard('في متّسع إلكم، نوّرتوا 🌹'));
ok('نصّ فارغ', !claimsConfirmCard(''));

// ── الرموز الداخليّة لا تصل العميل ──
ok('رمز بين قوسين', !/res_confirm/.test(stripInternalCodes(a2)));
ok('رمز بنقطتين', stripInternalCodes('اضغط هون res_confirm:645:2 تمام') === 'اضغط هون تمام');
ok('نداءان متتاليان (لا lastIndex عالق)', stripInternalCodes('أ [res_confirm_1_2]') === 'أ' && stripInternalCodes('ب [res_confirm_1_2]') === 'ب');
ok('رمز اختيار', !/res_confirm/.test(stripInternalCodes('[اختيار:res_confirm:524:5:s] تمام')));
ok('نصّ بلا رمز يبقى كما هو', stripInternalCodes('يا هلا\n\n\nسلمى') === 'يا هلا\n\n\nسلمى');
ok('ما قبل الرمز باقٍ', stripInternalCodes(a2).startsWith('أبشري يا مُخبرة سلمى'));

// ── أقواس «اضغط على الزرّ» تُحذف، وغيرها يبقى ──
ok('قوس الضغط يُحذف', !/يرجى الضغط/.test(dropPressHints(a1)) && dropPressHints(a1).includes('خلّيني أثبّتلك الحجز'));
ok('قوس عاديّ يبقى', dropPressHints('الدخوليّة (٢ دينار) بالمكان') === 'الدخوليّة (٢ دينار) بالمكان');
ok('قوس فيه زرّ بلا تأكيد يبقى', dropPressHints('(زرّ المشاركة فوق)') === '(زرّ المشاركة فوق)');

// ── الأثر: خرجت البطاقة؟ وما الفعاليّة والعدد؟ ──
const seat = { name: 'check_seat_availability', args: { activity_id: 645, people_count: 2 }, result: { enough: true } };
ok('بطاقةٌ خرجت', cardSentInTurn([seat, { name: 'ask_confirmation', args: {}, result: { sent: true } }]));
ok('بطاقة خيارات المقاعد', cardSentInTurn([{ name: 'ask_confirmation', args: {}, result: { sent: true, capacityChoice: true } }]));
ok('ask_confirmation رُفضت (محجوز)', !cardSentInTurn([{ name: 'ask_confirmation', args: {}, result: { alreadyBooked: true } }]));
ok('لا بطاقة', !cardSentInTurn([seat]));
const b = bookingArgsFromTrace([seat]);
ok('الفعاليّة والعدد من فحص المقاعد', !!b && b.activityId === 645 && b.people === 2);
ok('فحص غير كافٍ لا يُعتمد', bookingArgsFromTrace([{ name: 'check_seat_availability', args: { activity_id: 645, people_count: 9 }, result: { enough: false } }]) === null);
ok('الأحدث أوّلاً', bookingArgsFromTrace([{ ...seat, args: { activity_id: 600, people_count: 1 } }, seat])?.activityId === 645);
ok('عددٌ مفقود ⟵ ١', bookingArgsFromTrace([{ ...seat, args: { activity_id: 645 } }])?.people === 1);
ok('بلا فحص ⟵ لا شيء', bookingArgsFromTrace([{ name: 'get_available_activities', args: {}, result: {} }]) === null);

// ── ملاحظة الحجز الآليّ عند ضغطة التأكيد ──
const nOk = autoBookingNote({ success: true, reservation: { id: 1, activity: 'The hub', people: 2 } });
ok('مؤكّد ⟵ الحالة مؤكّد', nOk.includes('تمّ الحجز ومؤكّد') && nOk.includes('The hub'));
ok('انتظار ⟵ ليس مؤكّداً', autoBookingNote({ success: true, waitlist: true }).includes('قائمة الانتظار') && !autoBookingNote({ success: true, waitlist: true }).includes('الحالة: تمّ'));
ok('محجوز سلفاً', autoBookingNote({ alreadyBooked: true }).includes('محجوزٌ أصلاً'));
ok('خطأ ⟵ لم يُنشأ', autoBookingNote({ error: 'x' }).includes('الحالة: لم يُنشأ حجز'));
ok('بلا نتيجة لا ينهار', autoBookingNote(null).includes('لم يُنشأ حجز'));

// ── الاستبيان يسمّي الأمسية ──
(async () => {
  const { surveyFirstText } = await import('./src/services/wa-bot-ext.service.js');
  ok('سطر الأمسية قبل السؤال', surveyFirstText('تجربتي في هذه الفعالية كانت ممتازة', 'The hub 15 كانون الأوّل') === '📝 عن أمسية «The hub 15 كانون الأوّل»:\nتجربتي في هذه الفعالية كانت ممتازة');
  ok('المتغيّر يُملأ', surveyFirstText('كيف كانت {الفعاليّة}؟', 'The hub') === 'كيف كانت The hub؟');
  ok('بلا اسم ⟵ النصّ كما هو', surveyFirstText('تجربتي ممتازة', null) === 'تجربتي ممتازة');
  ok('متغيّر بلا اسم ⟵ الأمسية', surveyFirstText('كيف كانت {الفعاليّة}؟', '') === 'كيف كانت الأمسية؟');
  console.log(`\n${fail ? '❌' : '✅'} confirm-guard ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
