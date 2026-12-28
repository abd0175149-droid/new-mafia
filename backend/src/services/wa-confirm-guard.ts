// ══════════════════════════════════════════════════════
// 🎟️ حارس بطاقة التأكيد (2026-12-22)
// ══════════════════════════════════════════════════════
// النموذج يقرّر وحده متى يستدعي ask_confirmation (هي التي ترسل زرّ التأكيد). في محادثةٍ حقيقيّة
// فحص المقاعد ثمّ كتب «(يرجى الضغط على زر التأكيد)» نصّاً بلا بطاقة — ثلاث مرّات، ومرّةً سرّب
// الرمز الداخليّ [res_confirm_645_2] — فلم يُحجز شيء حتّى حُوّلت للإدارة. (٧ مرّات في ٣٠ يوماً.)
// هنا الفحوص الصافية؛ الإرسال الفعليّ في whatsapp-bot.service (guardConfirmCard).

export interface TraceItem { name: string; args: any; result: any }
export interface BookingArgs { activityId: number; people: number }

// رمز زرّ التأكيد بأيّ شكلٍ يكتبه النموذج: res_confirm:645:2 · [res_confirm_645_2] · [اختيار:res_confirm:645:2:s]
const CODE_SRC = String.raw`\[\s*(?:اختيار\s*:\s*)?(?:res_confirm|pair_solo)[:_][\w:]*\s*\]|(?:res_confirm|pair_solo)[:_][\w:]*`;
const CODE_ANY = new RegExp(CODE_SRC, 'i');          // للفحص (بلا g: لا lastIndex يتسرّب بين النداءات)
const CODE_ALL = new RegExp(CODE_SRC, 'gi');         // للحذف

const tidy = (s: string) => s.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** يحذف الرموز الداخليّة من ردٍّ خارج للعميل — لا يصل العميلَ رمزُ زرٍّ أبداً */
export function stripInternalCodes(text: string): string {
  const s = String(text || '');
  return CODE_ANY.test(s) ? tidy(s.replace(CODE_ALL, '')) : s;
}

// وعدٌ أو تعليمةٌ بزرّ تأكيد: «زر التأكيد» · «اضغطي على تأكيد الحجز» · «كبسة التأكيد» · الرمز نفسه
const CLAIM_RE = new RegExp([
  'زرّ?\\s*(?:ال)?(?:تأكيد|تثبيت)',
  '(?:اضغط|إضغط|الضغط|كبس|اكبس)\\S*\\s+(?:على\\s+)?(?:زرّ?\\s*|خيار\\s*|الخيار\\s*)?(?:«|")?\\s*(?:ال)?(?:تأكيد|تثبيت|ثبّت)',
  'كبسة\\s*(?:ال)?تأكيد',
  // «اضغطي على الخيار اللي مكتوب فيه «تأكيد حجز…»» — الفعل ثمّ كلمة التأكيد بين علامتَي اقتباس
  '(?:اضغط|إضغط|الضغط|كبس|اكبس)\\S*[^\\n.؟?]{0,40}[«"]\\s*(?:ال)?(?:تأكيد|تثبيت)',
  'res_confirm',
].join('|'));

/** هل يعد الردّ (أو يطلب ضغط) زرّ تأكيد؟ */
export function claimsConfirmCard(text: string): boolean {
  return CLAIM_RE.test(String(text || ''));
}

/** أقواس «اضغط على الزرّ…» تُحذف: البطاقة الحقيقيّة لها شرحها، ومن دونها تكون تعليمةً لزرٍّ غير موجود */
export function dropPressHints(text: string): string {
  const s = String(text || '');
  const out = s.replace(/\(([^()]*)\)/g, (m, inner: string) => (/(?:اضغط|الضغط|كبس|زرّ?\b|زر\s)/.test(inner) && /(?:تأكيد|تثبيت|الزر|زرّ)/.test(inner) ? '' : m));
  return out === s ? s : tidy(out);
}

/** خرجت بطاقة تأكيد في هذا الدور؟ (عاديّة أو بطاقة خيارات المقاعد) */
export function cardSentInTurn(trace: TraceItem[]): boolean {
  return trace.some(t => t.name === 'ask_confirmation' && (t.result?.sent === true || t.result?.capacityChoice === true));
}

/** الفعاليّة والعدد ممّا فحصه البوت في هذا الدور: آخر فحص مقاعد كافٍ */
export function bookingArgsFromTrace(trace: TraceItem[]): BookingArgs | null {
  for (let i = trace.length - 1; i >= 0; i--) {
    const t = trace[i];
    if (t.name !== 'check_seat_availability' || t.result?.enough !== true) continue;
    const activityId = parseInt(t.args?.activity_id);
    const people = Math.max(1, parseInt(t.args?.people_count) || 1);
    if (Number.isInteger(activityId) && activityId > 0) return { activityId, people };
  }
  return null;
}

/** فحص المقاعد الكافي يبقى صالحاً ربع ساعة: يكفي ليُرسل الحارس البطاقة في دورٍ لاحق */
export const SEAT_OK_TTL_MS = 15 * 60e3;

/**
 * 🎟️ ملاحظة النظام بعد حجزٍ أنشأه الخادم عند ضغطة التأكيد — يقرأها النموذج وحده ليكتب الردّ من النتيجة
 * الفعليّة (مؤكّد / انتظار / محجوز سلفاً / خطأ) بدل أن يدّعي حجزاً لم يقع.
 */
export function autoBookingNote(result: any): string {
  const r = result || {};
  const state = r.success && r.waitlist ? 'سُجّل بقائمة الانتظار (ليس مؤكّداً)'
    : r.success ? 'تمّ الحجز ومؤكّد'
    : r.alreadyBooked ? 'لم يُنشأ حجز: العميل محجوزٌ أصلاً لهذه الفعاليّة'
    : 'لم يُنشأ حجز';
  return '\n⚠️ تنبيه نظام داخلي (العميل لا يراه): ضغط العميل زرّ التأكيد، فنفّذ النظام الحجز بنفسه — '
    + `الحالة: ${state}. النتيجة: ${JSON.stringify(r).slice(0, 1200)}\n`
    + 'اكتب له ردّاً قصيراً يطابق هذه النتيجة حرفيّاً (الفعاليّة والموعد والعدد والتكلفة كما فيها، ولا تخترع وقتاً أو مكاناً). '
    + 'لا تقل «تمّ» إلّا إن كانت الحالة «تمّ الحجز ومؤكّد». لا تطلب منه الضغط ثانيةً.';
}
