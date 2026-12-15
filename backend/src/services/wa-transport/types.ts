// ══════════════════════════════════════════════════════
// 🔀 طبقة النقل — قناتان خلف sendMessage / processWebhookPayload
// ══════════════════════════════════════════════════════
// cloud = Cloud API الرسميّ (رقم ميتا) · web = جلسة رقم الأعمال عبر بوّابة OpenWA.
//
// القاعدة الذهبيّة: الشكل القانونيّ داخل النظام هو **حمولة ميتا**. ما يصل من الجلسة
// يُترجَم إليها، وما يُرسَل يُخزَّن بها — فلا يعرف البوت ولا التحليلات ولا الواجهة
// من أيّ قناة جاءت الرسالة إلّا من عمود `channel`.

export type Channel = 'cloud' | 'web';
export const CHANNELS: Channel[] = ['cloud', 'web'];

/**
 * مسار الإرسال — يحدّد التباعد والسقف في طابور الجلسة، والبديل بين القناتين.
 *   reply  : ردّ على وارد (البوت، الموظّف، النظام)
 *   timely : مقيّد بوقت (تذكير، مقعد متحرّر، تنبيه أدمن، رسالة حجز)
 *   bulk   : جماعيّ (بثّ، متابعة، استبيان، عروض، فئات التحليلات)
 *   invoice: فواتير المنيو وأختام التحصيل وتحويل الحوالات للمكان (2026-10-30) — بلا سقفٍ ولا فاصل،
 *            ولا تُحسب مع أيّ مسارٍ آخر. ⚠️ منذ 2026-12-05 تخضع لساعات الخدمة (guard) كالمقيّد بوقت —
 *            ما بعد ٠٠:١٥ ينتظر الصباح — إلّا رمز تأكيد الرقم (phoneOtp)
 */
export type Lane = 'reply' | 'timely' | 'bulk' | 'invoice';

/** أوضاع التشغيل — تُبدَّل من «الإدارة ← القنوات» بلا نشر.
 *  family (العيلة 2026-12-11): كلّ رقمٍ فرد، ولا رقم يبدأ محادثةً مع من لم يراسله — إلّا فترة الانتقال
 *  والبارد المحدود. الترتيب: نافذة ميتا (لا للبثّ) ⟵ الأساسيّ ⟵ خطٌّ آخر راسله ⟵ الإشعار ⟵ البارد المحدود ⟵ الموظّف. */
export type TransportMode = 'cloud_only' | 'dual' | 'web_primary' | 'web_final' | 'family';
export const TRANSPORT_MODES: TransportMode[] = ['cloud_only', 'dual', 'web_primary', 'web_final', 'family'];

export interface TransportSettings {
  mode: TransportMode;
  /** البديل حين تتعطّل القناة المختارة — لكلّ مسار (قرار المالك: timely وحده) */
  failover: Record<Lane, boolean>;
  /** البوت يردّ على قناة الجلسة؟ (مطفأ في مرحلة «الظلّ») */
  webBot: boolean;
  /** البوت يردّ على غير اللاعبين «المعروفين» لرقم الأعمال (محادثاته القديمة)؟ مطفأ = تُفتح والبوت مطفأ (موردون ومعارف).
   *  قرار المالك 2026-10-24: هؤلاء عملاء مهتمّون — المفتاح من «القنوات» يشغّله ويطفئه عليهم دفعةً، والاختيار اليدويّ لكلّ محادثة يُحترم. */
  webBotKnown: boolean;
  /** سقوف طابور الجلسة الجماعيّ: سقف يوميّ + سقف بالساعة + تباعد + ساعات العمل */
  bulk: { dailyCap: number; hourlyCap: number; gapMinSec: number; gapMaxSec: number; from: string; to: string };
  /** confirmDailyCap: رسائل تثبيت الحجز تُعدّ وحدها ولا تأكل من سقف الخدمة (قرار المالك 2026-10-30) */
  timely: { gapMinSec: number; gapMaxSec: number; serviceDailyCap: number; confirmDailyCap: number };
  /** المحادثة الباردة (لم يراسلنا صاحبها على رقم الأعمال قطّ) — أخطر ما يُحظر عليه الرقم،
   *  فسقفها أصغر وتباعدها أوسع، وتُنثر على أيّام بدل أن تُرسل دفعةً واحدة. */
  cold: { dailyCap: number; gapMinSec: number; gapMaxSec: number };
  /** تسخين الجلسة: سقفٌ يوميّ متدرّج يُحسب من يوم ربط الرقم (كلّ ربطٍ جديد يبدأ من الصفر).
   *  schedule سقف اليوم ٠،١،٢… · coldSchedule سقف المحادثات الباردة بالتدرّج نفسه. */
  /** warmExempt: الدافئ (له محادثة معنا) لا يخضع لتدرّج عمر الجلسة — يبقى سقفا اليوم والساعة المضبوطان. البارد يبقى بتدرّجه */
  warmup: { enabled: boolean; schedule: number[]; coldSchedule: number[]; warmExempt: boolean };
  /** استراحةٌ بشريّة: بعد كلّ عددٍ من الرسائل الجماعيّة، توقّفٌ أطول (ثوانٍ) */
  longPause: { everyN: number; seconds: number };
  /** ردود ميتا تعرّف برقم الأعمال (مرّة في اليوم لكلّ محادثة).
   *  chatLink: رابط محادثة الرقم المختصر (wa.me/message/…) — يفتحه زرّ واتساب في واجهة اللاعب (قرار المالك 2026-12-11) */
  cloudRedirect: { enabled: boolean; businessNumber: string; oncePerDay: boolean; chatLink: string };
  /** الإرسال المباشر من صفحات الحجوزات والتحليلات والمستكشف */
  outreach: { direct: boolean; cohortFreqDays: number };
  /** المتابعات على الجلسة: أقصى عمرٍ لآخر وارد يُتابَع (لا نافذة على الجلسة، لكن لا نوقظ محادثات قديمة) */
  followupMaxAgeHours: number;
  /** فلتر الجمهور الافتراضيّ في كلّ الصفحات: all | warm (له محادثة) | two_way (راسلَنا) */
  lineDefault: LineFilter;
  /** 📊 خيارات الدون على رقم الأعمال: استفتاءٌ يُضغط (المعتمد 2026-11-21) أو قائمةٌ مرقّمة.
   *  الاستفتاء يُرسل فقط حين تقبل البوّابة الاشتراك في الأصوات — وإلّا أرقام (خطّة التوحيد م١ج). */
  menus: 'poll' | 'numbers';
  /** 🛡️ حماية رقم الأعمال بعد مراجعة واتساب (قرار المالك 2026-12-05):
   *  webBulk        — الجماعيّ من رقم الأعمال (بثّ، فئات، متابعة، استبيان، عروض). مطفأ = لا يخرج منه جماعيٌّ أبداً؛
   *                   الترويج من قناة واتساب أو قوالب ميتا.
   *  serviceFrom/To — ساعات غير الردود (المقيّد بوقت والفواتير). ما يأتي بعدها ينتظر الصباح؛ تعبر منتصف الليل (٠٩:٠٠–٠٠:١٥).
   *  replyOnlyDays  — بعد كلّ ربطٍ جديد: أيّامٌ لا يخرج فيها من الرقم إلّا الردود (رمز تأكيد الرقم مستثنى). */
  /** bulkLines (ب١، العيلة): مفتاح البثّ لكلّ رقم بالرمز (don، lucia، meta…) — غير المضبوط يتبع webBulk */
  /** stageFree (قرار المالك 2026-12-15): رقمٌ رُفعت عنه قيود المراحل بالرمز ⟵ سقف بثّه اليوميّ. يخرج منه البثّ والخدمة
   *  لمن راسله وحده بلا مرحلةٍ ولا «أيّام بلا حادثة» ولا تدرّج عمر — والفاصل والساعات والقفل والحجز اليدويّ كما هي */
  guard: { webBulk: boolean; serviceFrom: string; serviceTo: string; replyOnlyDays: number; bulkLines?: Record<string, boolean>; stageFree?: Record<string, number> };
  /** 👨‍👩‍👦 العيلة (الأرقام المتعدّدة — context/WA_MULTI_LINE_PLAN.md):
   *  transition     — فترة الانتقال: رسائل الخدمة (المقيّد بوقت والفواتير) تخرج من الرقم الأساسيّ ولو لم يراسله
   *                   اللاعب، كما اليوم. auto = تنتهي وحدها حين يبلغ الدفء transitionPct٪ ممّن حجزوا خلال ٣٠ يوماً.
   *  transitionEndedAt — متى انتهت (auto). يُمسح بإعادتها on/auto من الإعدادات.
   *  push           — حين لا رقم يصل اللاعب: إشعار التطبيق بدل الرسالة (للمقيّد بوقت والفواتير).
   *  cold           — البارد المحدود (ق١٠): من رقمٍ ناضج بلا حادثةٍ منذ cleanDays يوماً، base يوميّاً يزيد ١ أسبوعيّاً
   *                   حتّى max، ورسالةٌ واحدة للشخص كلّ perPersonDays يوماً، تأكيدٌ أو فاتورة فقط.
   *  reward         — مكافأة «تعرّف على العيلة»: رقائق لمن راسل كلّ الأرقام (مرّة واحدة).
   *  announce       — حين ينضمّ فرد: الأساسيّ يكتب لكلّ لاعب بصوته ومعه رابط الفرد الجديد، وإشعارٌ في التطبيق.
   *  salvoIntro     — ن١: سالفو يعرّف بالعيلة من يكتب له ولم يراسل أرقام الأعمال كلّها (مرّة للشخص، داخل نافذته).
   *  confirmFooter  — ن١: رسالة التثبيت تحمل سطراً يعرّف بمن لم يراسله من أرقام الأعمال. */
  family: {
    transition: 'auto' | 'on' | 'off'; transitionPct: number; transitionEndedAt: string | null;
    push: boolean;
    announce: boolean;
    salvoIntro: boolean;
    confirmFooter: boolean;
    cold: { enabled: boolean; base: number; max: number; perPersonDays: number; cleanDays: number };
    reward: { enabled: boolean; chips: number };
  };
}

/** فلتر القرب من خطّ الأعمال — مشترَكٌ عبر كلّ الصفحات */
export type LineFilter = 'all' | 'warm' | 'two_way';
export const LINE_FILTERS: LineFilter[] = ['all', 'warm', 'two_way'];

export const DEFAULT_TRANSPORT_SETTINGS: TransportSettings = {
  mode: 'cloud_only',
  failover: { reply: false, timely: true, bulk: false, invoice: true },
  webBot: false,
  webBotKnown: false,
  // سقوفٌ متحفّظة بعد تقييد 2026-10-20: ٤٥–١٢٠ث بدل ١٥–٤٥، وسقفٌ بالساعة، وساعاتٌ أضيق
  bulk: { dailyCap: 150, hourlyCap: 20, gapMinSec: 45, gapMaxSec: 120, from: '11:00', to: '21:00' },
  timely: { gapMinSec: 5, gapMaxSec: 15, serviceDailyCap: 120, confirmDailyCap: 300 },
  cold: { dailyCap: 20, gapMinSec: 120, gapMaxSec: 300 },
  warmup: { enabled: true, schedule: [20, 30, 40, 60, 90, 120, 160, 200, 250], coldSchedule: [10, 15, 20, 25, 30, 40, 50], warmExempt: false },
  longPause: { everyN: 12, seconds: 240 },
  cloudRedirect: { enabled: true, businessNumber: '', oncePerDay: true, chatLink: '' },
  outreach: { direct: true, cohortFreqDays: 3 },
  followupMaxAgeHours: 48,
  lineDefault: 'all',   // يُبدَّل إلى warm من «القنوات» للفترة الحسّاسة
  menus: 'poll',
  guard: { webBulk: false, serviceFrom: '09:00', serviceTo: '00:15', replyOnlyDays: 3 },
  family: {
    transition: 'auto', transitionPct: 60, transitionEndedAt: null,
    push: true,
    announce: true,
    salvoIntro: true,
    confirmFooter: true,
    cold: { enabled: true, base: 3, max: 8, perPersonDays: 30, cleanDays: 30 },
    reward: { enabled: true, chips: 50 },
  },
};

/** محتوى رسالة صادرة — نفس حقول SendMessageInput */
export interface OutboundContent {
  text?: string;
  interactive?: any;
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  /** localPath: ملفٌّ خاصّ على القرص (فاتورة) — ميتا تُرفع له وتُرسل بالمعرّف، والجلسة تقرؤه base64؛ لا رابط عامّ */
  image?: { link?: string; mediaId?: string; localPath?: string; caption?: string };
  /** 🎬 فيديو MP4 بتعليق — مثل الصورة تماماً (رابطنا العامّ أو معرّف ميتا)، حدّ واتساب ١٦ م.ب */
  video?: { link?: string; mediaId?: string; localPath?: string; caption?: string };
  /** 🎙️ ب٢: نسخة البثّ لكلّ رقم (رمز الخطّ ⟵ النصّ المملوء) — تبقى في الطابور فينتقل البثّ بصوت الرقم البديل */
  voices?: Record<string, string>;
}

export interface SendResult {
  /** wamid.HBg… لميتا · true_9627…@c.us_3EB0… للجلسة · null إن بقيت في الطابور */
  wamid: string | null;
  /** حمولة ميتا القانونيّة التي تُخزَّن في wa_messages.payload */
  storedPayload: any;
  /** الجلسة: الرسالة في الطابور ولم تخرج بعد */
  queued?: boolean;
}

/** ما يكفي من صفّ المحادثة لاختيار القناة */
export interface ConvRoutingRow {
  id: number;
  phone: string;
  waPhone: string;
  channel?: string | null;
  channelPin?: string | null;
  cloudLastInboundAt?: Date | string | null;
  webLastInboundAt?: Date | string | null;
  lastInboundAt?: Date | string | null;
  webChatId?: string | null;
  /** 👨‍👩‍👦 خطّ آخر وارد (الردّ يخرج منه) والرقم الأساسيّ للاعب */
  lastLineId?: number | null;
  primaryLineId?: number | null;
  /** الخطوط التي راسلها (wa_conv_lines) — يحمّلها sendMessage. غيابها = لا حكم دفء (السلوك القديم) */
  lines?: ConvLineWarmth[];
}

/** «راسل هذا الرقم»: صفٌّ لكلّ خطّ أرسل له اللاعب ولو مرّة */
export interface ConvLineWarmth {
  lineId: number;
  firstInboundAt?: Date | string | null;
  lastInboundAt?: Date | string | null;
}

export interface PickResult {
  channel: Channel | null;
  /** عند غياب القناة: WINDOW_EXPIRED (ميتا وحدها والنافذة مغلقة) أو CHANNEL_UNAVAILABLE */
  code?: 'WINDOW_EXPIRED' | 'CHANNEL_UNAVAILABLE';
  reason?: string;
  /** اختيرت بديلاً عن القناة الأصليّة */
  failover?: boolean;
  /** 👨‍👩‍👦 الخطّ: رقم الأعمال الذي يخرج منه (web)، أو صفّ ميتا (cloud) */
  lineId?: number | null;
  /** خرجت لمن لم يراسل هذا الخطّ: فترة الانتقال، أو البارد المحدود */
  transition?: boolean;
  cold?: boolean;
  /** لا رقم يصل: يجوز إشعار التطبيق بدلها (sendMessage يقرّر)، ومعه خطّ البارد المحدود إن جاز */
  push?: boolean;
  coldLineId?: number | null;
}

/** أخطاء «تعذّر الوصول» التي يصنّفها المستدعون «تخطّى» لا «فشل» */
export const UNREACHABLE_CODES = ['WINDOW_EXPIRED', 'OPTED_OUT', 'CHANNEL_UNAVAILABLE'] as const;
export function isUnreachable(e: any): boolean {
  return UNREACHABLE_CODES.includes(e?.code);
}
