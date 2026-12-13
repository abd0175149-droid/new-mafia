// ══════════════════════════════════════════════════════
// 🧭 الموجِّه — من أيّ رقم تخرج هذه الرسالة؟
// ══════════════════════════════════════════════════════
// الأهليّة:
//   cloud : مهيّأة + نافذة ميتا (٢٤ ساعة من آخر وارد عبر ميتا) — قيدٌ تفرضه ميتا نفسها
//   web   : مهيّأة — **بلا أيّ شرط** على نافذةٍ أو محادثةٍ سابقة (قرار المالك 2026-10-20) — في الأوضاع القديمة
// ثمّ الوضع يحدّد المسموح، واللصوق يحدّد المفضّل، والبديل يُستعمل للمسار المسموح فقط.
// طلب العميل إيقاف التسويق (wa_optouts) يفحصه المستدعون كما كانوا — ليس من شأن الموجِّه.
//
// 👨‍👩‍👦 العيلة (2026-12-11 — context/WA_MULTI_LINE_PLAN.md): أكثر من رقم أعمال، لكلّ رقمٍ جاهزيّته وقفله
// وأيّام ردوده. النتيجة تحمل lineId: الخطّ الذي تخرج منه. في الوضع family لا رقم يبدأ محادثةً مع من
// لم يراسله (عدا فترة الانتقال والبارد المحدود)، والترتيب:
//   الموظّف اختار ⟵ الردّ من خطّ الوارد ⟵ نافذة ميتا (لا للبثّ) ⟵ الأساسيّ ⟵ خطٌّ آخر راسله
//   ⟵ فترة الانتقال (الخدمة من الأساسيّ) ⟵ الإشعار ⟵ البارد المحدود ⟵ الموظّف.
// والبثّ يتوزّع متوازناً على الخطوط التي راسلها كلّ لاعب.

import { sql, type SQL } from 'drizzle-orm';
import type { Channel, ConvRoutingRow, Lane, PickResult } from './types.js';
import { transportSettings } from './settings.js';
import { channelSuspendedReason } from './locks.js';
import { cloudConfigured } from './cloud.transport.js';
import { webLinesOrLegacy, resolveWebLine, lineConfigured, cloudLine, LEGACY_LINE_ID, type WaLine } from './lines.js';

export const CLOUD_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface PickOpts {
  /** رمز تأكيد الرقم: مستثنى من أيّام «الردود فقط» */
  otp?: boolean;
  /** الموظّف اختار الخطّ (أو مستدعٍ يفرضه) */
  lineId?: number | null;
  /** معاينة البثّ: توزيعٌ محلّيّ يُضاف لحمل اليوم — يحاكي التوازن بلا تحريك العدّاد الحقيقيّ */
  bulkLoad?: Map<number, number>;
  /** (داخليّ) العميل راسل هذا الخطّ خلال ٢٤ ساعة — يحسبه الموجّه لكلّ خطّ، لا يمرّره المستدعي */
  recentInbound?: boolean;
  /** 🎩 ب١: البثّ (وحده) يخرج من سالفو أوّلاً حين يتّسع مجلسه — المستدعي يطلبه صراحةً (لا العروض ولا المتابعات) */
  salvo?: boolean;
  /** 🎙️ أرقامٌ استبعدها الإداريّ من هذا البثّ وحده (البثّ فقط) */
  skip?: number[];
}

/** بلا خطّ: هل يوجد رقم أعمالٍ مهيّأ؟ مع خطّ: هذا الخطّ وحده */
export function webConfigured(lineId?: number | null): boolean {
  if (lineId != null) return lineConfigured(resolveWebLine(lineId));
  return webLinesOrLegacy().some(lineConfigured);
}

// جاهزيّة كلّ جلسة يضبطها مراقب الصحّة (ready + آخر فحص حقيقيّ ناجح). قبل أوّل فحص نفترضها جاهزة:
// الطابور ينتظر الجلسة على أيّ حال، والبديل وحده يحتاج هذا الحكم.
const readyMap = new Map<number, boolean>();
const keyOf = (lineId?: number | null): number => resolveWebLine(lineId)?.id ?? LEGACY_LINE_ID;
export function setWebReady(v: boolean, lineId?: number | null): void { readyMap.set(keyOf(lineId), v); }
/** خطٌّ بعينه (أو الأوّل) مهيّأ وجاهز */
export function isLineReady(lineId?: number | null): boolean {
  const l = resolveWebLine(lineId);
  return !!l && lineConfigured(l) && readyMap.get(l.id) !== false;
}
/** بلا خطّ: أيّ رقم أعمالٍ جاهز. مع خطّ: هذا الخطّ */
export function isWebReady(lineId?: number | null): boolean {
  if (lineId != null) return isLineReady(lineId);
  return webLinesOrLegacy().some(l => isLineReady(l.id));
}

const ts = (v: any): number => (v ? new Date(v).getTime() : 0);

// ══════════════════════════════════════════════════════
// 🛡️ حماية رقم الأعمال (قرار المالك 2026-12-05، بعد التقييد والمراجعة) — لكلّ خطّ
// ══════════════════════════════════════════════════════
// ليست قفلاً: القفل يُبقي الرسالة تنتظر، أمّا الحماية فتجعل المسار «غير متاح» من الرقم — فيُتخطّى المستلم
// (أو يذهب لميتا حيث يجوز البديل) بدل أن تتكدّس رسائل تخرج دفعةً واحدة حين تنتهي الحماية.
const linkedMap = new Map<number, number | null>();
/** يوم ربط جلسة الخطّ — يضبطه مراقب الصحّة (web.health) عند كلّ تغيّر */
export function setWebLinkedAt(iso: string | null, lineId?: number | null): void {
  const t = iso ? new Date(iso).getTime() : NaN;
  linkedMap.set(keyOf(lineId), Number.isFinite(t) ? t : null);
}

/** نهاية أيّام «الردود فقط» بعد ربطٍ جديد للخطّ (ms)، أو 0 إن انتهت أو لا ربط */
export function replyOnlyUntil(lineId?: number | null): number {
  const days = transportSettings().guard.replyOnlyDays;
  const at = linkedMap.get(keyOf(lineId));
  if (!days || !at) return 0;
  const end = at + days * 86400e3;
  return end > Date.now() ? end : 0;
}

/** 🌱 حارس المراحل (ق٦): يربطه stages.ts — سببٌ يمنع المسار من هذا الخطّ في مرحلته، أو null */
type StageGuard = (lane: Lane, lineId: number, opts?: { recentInbound?: boolean }) => string | null;
let stageGuard: StageGuard = () => null;
export function bindStageGuard(fn: StageGuard): void { stageGuard = fn; }
/** ❄️ خطّ البارد المحدود (ق١٠) الآن: ناضجٌ بلا حادثة وسقف يومه لم يمتلئ — يربطه stages.ts */
let coldPicker: () => number | null = () => null;
export function bindColdPicker(fn: () => number | null): void { coldPicker = fn; }

const joStamp = (ms: number) => new Date(ms + 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');

// ══════════════════════════════════════════════════════
// 📢 ب١: مفتاح البثّ لكلّ رقم · سالفو في البثّ (قرار المالك 2026-12-13)
// ══════════════════════════════════════════════════════
/** مفتاح البثّ لرقمٍ بعينه (العيلة): guard.bulkLines[code] إن ضُبط، وإلّا المفتاح العامّ webBulk */
export function bulkOnFor(l: WaLine | null | undefined): boolean {
  const g = transportSettings().guard;
  const v = l ? g.bulkLines?.[l.code] : undefined;
  return typeof v === 'boolean' ? v : g.webBulk;
}
/** سالفو داخل مجلسه = «رسالة عاديّة لمن بيننا وبينه نافذة» لا بثّ ولا قالب: في ساعاته (عمّان ١١–٢١) وفي مجلسه ساعتان على الأقلّ */
export const SALVO_HOURS = { from: 11, to: 21 };
export const SALVO_MARGIN_MS = 2 * 3600e3;
export function inSalvoHours(ms = Date.now()): boolean {
  const h = new Date(ms + 3 * 3600e3).getUTCHours();
  return h >= SALVO_HOURS.from && h < SALVO_HOURS.to;
}
/** سالفو يحمل هذه الرسالة الجماعيّة الآن؟ (مفتاحه، ميتا مهيّأة وغير مقفلة، ساعاته، ومجلسٌ يتّسع) */
export function salvoBulkOk(conv: Pick<ConvRoutingRow, 'cloudLastInboundAt' | 'lastInboundAt' | 'channel'>): boolean {
  const cl = cloudLine();
  return !!cl && bulkOnFor(cl) && cloudConfigured() && !channelSuspendedReason('cloud') && inSalvoHours() && cloudWindowOpen(conv, SALVO_MARGIN_MS);
}
const nameOf = (l: WaLine | null) => (l && webLinesOrLegacy().length > 1 ? `«${l.persona.name}»` : 'رقم الأعمال');

/** لماذا لا يخرج هذا المسار من رقم الأعمال (الخطّ المحدَّد أو الأوّل) الآن؟ null = يخرج.
 *  otp: رمز تأكيد الرقم مستثنى من أيّام الردود فقط */
export function webLaneBlockedReason(lane: Lane, opts: { otp?: boolean; recentInbound?: boolean } = {}, lineId?: number | null): string | null {
  if (lane === 'reply') return null;
  const g = transportSettings().guard;
  const l = resolveWebLine(lineId);
  if (lane === 'bulk') {
    // 👨‍👩‍👦 العيلة: مفتاحٌ لكلّ رقم (ب١) — والأوضاع القديمة على المفتاح العامّ كما كانت
    const fam = transportSettings().mode === 'family';
    if (fam ? !bulkOnFor(l) : !g.webBulk) {
      return fam && l ? `البثّ من ${nameOf(l)} مطفأ — مفتاحه في شاشة الأرقام` : 'الرسائل الجماعيّة من رقم الأعمال موقوفة لحماية الرقم — الترويج من قناة واتساب أو قوالب ميتا';
    }
  }
  if (opts.otp) return null;
  const until = replyOnlyUntil(lineId);
  // 💬 من راسل الخطّ خلال ٢٤ ساعة في حديثٍ قائم: رسالة الخدمة له (تثبيت حجزٍ طلبه، فاتورته) امتدادٌ للردّ لا مبادرة —
  //    كان التثبيت يسقط «لا قناة متاحة» لمن حجز عبر البوت للتوّ (قرار المالك 2026-12-11). البثّ يبقى محجوباً فوق.
  if (until && !(opts.recentInbound && lane !== 'bulk')) return `${nameOf(l)} رُبط حديثاً: الردود فقط حتّى ${joStamp(until)} بتوقيت عمّان (حماية الرقم)`;
  // 🌱 مراحل التسخين تخصّ وضع العيلة وحده (الأوضاع القديمة على حمايتها كما كانت)
  //    ومن راسل الخطّ خلال ٢٤ ساعة يعبر «الحضانة» أيضاً بفاتورته وتثبيته (قرار المالك 2026-12-14) — يقرّره الحارس
  if (l && transportSettings().mode === 'family') { const st = stageGuard(lane, l.id, { recentInbound: !!opts.recentInbound }); if (st) return st; }
  return null;
}

/** نافذة ميتا مفتوحة لهذه المحادثة؟ (صفوف قديمة بلا العمود الجديد تقع على last_inbound_at) */
export function cloudWindowOpen(conv: Pick<ConvRoutingRow, 'cloudLastInboundAt' | 'lastInboundAt' | 'channel'>, marginMs = 0): boolean {
  const at = conv.cloudLastInboundAt !== undefined
    ? ts(conv.cloudLastInboundAt)
    : (conv.channel === 'web' ? 0 : ts(conv.lastInboundAt));
  return !!at && Date.now() - at < CLOUD_WINDOW_MS - marginMs;
}

// ══════════════════════════════════════════════════════
// 📌 أيّ رقم أعمال؟ (حالة كلّ خطّ لهذا المسار)
// ══════════════════════════════════════════════════════
type LineSt = 'ok' | 'down' | 'blocked' | 'locked';
const DAY_MS = 24 * 3600e3;
/** راسل العميلُ هذا الخطّ خلال ٢٤ ساعة؟ (من wa_conv_lines إن حُمّلت، وإلّا آخر واردٍ على رقم الأعمال إن كان من هذا الخطّ) */
export function wroteRecently(conv: ConvRoutingRow, lineId: number): boolean {
  let at = 0;
  if (Array.isArray(conv.lines)) at = ts(conv.lines.find(x => Number(x.lineId) === Number(lineId))?.lastInboundAt);
  if (!at && (conv.lastLineId == null || Number(conv.lastLineId) === Number(lineId))) at = ts(conv.webLastInboundAt);
  return !!at && Date.now() - at < DAY_MS;
}
function lineState(l: WaLine, lane: Lane, opts: PickOpts, conv?: ConvRoutingRow): { st: LineSt; reason?: string } {
  const lock = channelSuspendedReason('web', l.id);
  if (lock) return { st: 'locked', reason: lock };
  const b = webLaneBlockedReason(lane, { ...opts, recentInbound: !!conv && wroteRecently(conv, l.id) }, l.id);
  if (b) return { st: 'blocked', reason: b };
  return { st: isLineReady(l.id) ? 'ok' : 'down' };
}
const configuredWebLines = (): WaLine[] => webLinesOrLegacy().filter(lineConfigured);

/** الأساسيّ: صفّ المحادثة إن كان خطّاً عاملاً، وإلّا الخطّ الأوّل */
function homeOf(conv: ConvRoutingRow, lines: WaLine[]): WaLine | null {
  return lines.find(l => l.id === conv.primaryLineId) || lines[0] || null;
}

/** الأوضاع القديمة: الخطّ الذي يخرج منه «رقم الأعمال» لهذه الرسالة */
function legacyWebLine(conv: ConvRoutingRow, lane: Lane, opts: PickOpts): WaLine | null {
  const lines = configuredWebLines();
  if (!lines.length) return null;
  const free = (l?: WaLine | null) => !!l && !channelSuspendedReason('web', l.id);
  const forced = opts.lineId != null ? lines.find(l => l.id === opts.lineId) : null;
  if (forced) return forced;
  if (lane === 'reply') { const st = lines.find(l => l.id === conv.lastLineId); if (free(st)) return st!; }
  const home = homeOf(conv, lines);
  if (free(home)) return home;
  return lines.find(free) || home;
}

/** هل يسمح الوضع بإرسال هذه القناة لهذا المسار؟ (بلا البديل) */
function modeAllows(ch: Channel, lane: Lane, conv: ConvRoutingRow): boolean {
  const m = transportSettings().mode;
  if (ch === 'cloud') {
    if (m === 'web_final') return lane === 'reply' && (conv.channel || 'cloud') === 'cloud';
    return true;
  }
  return m !== 'cloud_only';
}

/** المفضّل بحسب الوضع واللصوق — قبل فحص القفل */
function preferenceOrder(conv: ConvRoutingRow, lane: Lane): Channel[] {
  const m = transportSettings().mode;
  const sticky: Channel = conv.channel === 'web' ? 'web' : 'cloud';
  const other: Channel = sticky === 'web' ? 'cloud' : 'web';
  const pin = conv.channelPin === 'web' || conv.channelPin === 'cloud' ? (conv.channelPin as Channel) : null;
  let order: Channel[];
  if (m === 'cloud_only') order = ['cloud'];
  else if (m === 'web_final') order = lane === 'reply' && sticky === 'cloud' ? ['cloud', 'web'] : ['web'];
  // 🧾 الفاتورة: آخر رقمٍ حكى منه اللاعب أوّلاً في كلّ وضع (قرار المالك 2026-10-30)، والآخر بديلاً
  else if (lane === 'reply' || lane === 'invoice' || m === 'dual') order = [sticky, other];
  else order = ['web', 'cloud'];                    // web_primary: ما يبادر به النادي يفضّل رقم الأعمال
  if (pin) order = [pin, ...order.filter(c => c !== pin)];
  return order;
}

/** الأوضاع الأربعة القديمة — كما كانت، والخطّ يُختار لرقم الأعمال */
function legacyPick(conv: ConvRoutingRow, lane: Lane, opts: PickOpts): PickResult {
  const s = transportSettings();
  const wl = legacyWebLine(conv, lane, opts);
  const cloudId = cloudLine()?.id ?? null;
  const eligible = (ch: Channel) => (ch === 'cloud' ? cloudConfigured() && cloudWindowOpen(conv) : !!wl);
  const usable = (ch: Channel) => (ch === 'cloud' ? !channelSuspendedReason('cloud') : !!wl && !channelSuspendedReason('web', wl.id) && isLineReady(wl.id));
  const result = (ch: Channel, extra: Partial<PickResult> = {}): PickResult =>
    ({ channel: ch, lineId: ch === 'web' ? wl?.id ?? null : cloudId, ...extra });

  const candidates = preferenceOrder(conv, lane).filter(ch => modeAllows(ch, lane, conv) && eligible(ch));
  if (!candidates.length) {
    const onlyCloud = s.mode === 'cloud_only' || !wl;
    return onlyCloud
      ? { channel: null, code: 'WINDOW_EXPIRED', reason: 'لا توجد نافذة خدمة مفتوحة مع هذا الرقم — لا نبدأ محادثة مع أحد. انتظر أن يراسلك العميل، فتُفتح نافذة الـ24 ساعة.' }
      : { channel: null, code: 'CHANNEL_UNAVAILABLE', reason: 'لا قناة متاحة لهذه المحادثة الآن (نافذة ميتا مغلقة ورقم الأعمال غير متاح).' };
  }
  const webBlock = wl ? webLaneBlockedReason(lane, { ...opts, recentInbound: wroteRecently(conv, wl.id) }, wl.id) : null;
  const ok = (ch: Channel) => usable(ch) && !(ch === 'web' && webBlock);
  const first = candidates[0];
  if (ok(first)) return result(first);

  // البديل: المسار مسموحٌ له، والقناة الأخرى مؤهّلة وغير مقفلة. في web_final يجوز البديل إلى ميتا
  // للمسار المقيّد بوقت (قرار المالك) ما دامت نافذتها مفتوحة — ولو منع الوضعُ ميتا أصلاً.
  if (s.failover[lane] && s.mode !== 'cloud_only') {
    const alt: Channel = first === 'web' ? 'cloud' : 'web';
    if (eligible(alt) && ok(alt)) return result(alt, { failover: true });
  }
  // 🛡️ رقم الأعمال محجوبٌ عن هذا المسار ولا بديل ⟵ «غير متاح» (يُتخطّى)، لا طابورٌ يتكدّس أيّاماً
  if (first === 'web' && webBlock) {
    const other = candidates.find(c => c !== 'web' && ok(c));
    if (other) return result(other);
    return { channel: null, code: 'CHANNEL_UNAVAILABLE', reason: webBlock };
  }
  return result(first);
}

// ══════════════════════════════════════════════════════
// 👨‍👩‍👦 وضع العيلة
// ══════════════════════════════════════════════════════
/** فترة الانتقال قائمة؟ (رسائل الخدمة من الأساسيّ لمن لم يراسله، كما قبل العيلة) */
export function transitionActive(): boolean {
  const f = transportSettings().family;
  if (f.transition === 'on') return true;
  if (f.transition === 'off') return false;
  return !f.transitionEndedAt;
}

/** الخطوط التي راسلها: من wa_conv_lines إن حُمّلت، وإلّا من الأساسيّ وخطّ آخر وارد (كلاهما راسله حتماً) */
export function warmLineIds(conv: ConvRoutingRow): Set<number> {
  if (Array.isArray(conv.lines)) return new Set(conv.lines.filter(x => x.firstInboundAt || x.lastInboundAt).map(x => Number(x.lineId)));
  const out = new Set<number>();
  if (conv.primaryLineId != null) out.add(Number(conv.primaryLineId));
  if (conv.lastLineId != null && conv.webLastInboundAt) out.add(Number(conv.lastLineId));
  return out;
}

// ⚖️ البثّ المتوازن: ما أُسند لكلّ خطّ اليوم (توقيت عمّان) — يختار الأقلّ حملاً بين ما راسله اللاعب
//    ب١: العدّاد كان في الذاكرة وحدها فيعود صفراً مع كلّ إعادة تشغيل — الآن له أرضيّةٌ من القاعدة (stages كلّ ١٠ دقائق)
const bulkLoad = new Map<number, { day: string; n: number }>();
const joDay = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
export function loadOf(id: number): number { const x = bulkLoad.get(id); return x && x.day === joDay() ? x.n : 0; }
/** يُستدعى عند كتابة رسالة بثٍّ فعلاً (sendMessage) — المعاينة لا تحرّك التوزيع */
export function noteBulkAssigned(id: number): void { const d = joDay(); const x = bulkLoad.get(id); bulkLoad.set(id, { day: d, n: (x && x.day === d ? x.n : 0) + 1 }); }
/** أرضيّة اليوم من القاعدة (ما كُتب من بثٍّ لكلّ خطّ منذ منتصف ليل عمّان) — لا ينزل العدّاد عنها */
export function setBulkLoadFloor(id: number, n: number): void { const d = joDay(); if (n > loadOf(id)) bulkLoad.set(id, { day: d, n }); }
/** للاختبارات: تصفير التوزيع */
export function __resetBulkLoad(): void { bulkLoad.clear(); }

const unavailable = (reason: string, extra: Partial<PickResult> = {}): PickResult => ({ channel: null, code: 'CHANNEL_UNAVAILABLE', reason, ...extra });

function familyPick(conv: ConvRoutingRow, lane: Lane, opts: PickOpts): PickResult {
  const s = transportSettings();
  const lines = configuredWebLines();
  const cl = cloudLine();
  const cloudId = cl?.id ?? null;
  const cloudOpen = cloudConfigured() && cloudWindowOpen(conv) && !channelSuspendedReason('cloud');
  const warm = warmLineIds(conv);
  const service = lane !== 'bulk';
  const home = homeOf(conv, lines);
  const web = (l: WaLine, extra: Partial<PickResult> = {}): PickResult => ({ channel: 'web', lineId: l.id, ...extra });
  const cloud = (): PickResult => ({ channel: 'cloud', lineId: cloudId });

  // ١) الموظّف (أو مستدعٍ) اختار الخطّ
  if (opts.lineId != null) {
    if (cloudId != null && Number(opts.lineId) === cloudId) {
      return cloudOpen ? cloud() : { channel: null, code: 'WINDOW_EXPIRED', reason: `مجلس ${cl?.persona.name || 'ميتا'} مغلق: لم يكتب له خلال ٢٤ ساعة` };
    }
    const l = lines.find(x => x.id === Number(opts.lineId));
    if (!l) return unavailable('هذا الرقم غير متاح');
    const st = lineState(l, lane, opts, conv);
    if (st.st === 'locked') return unavailable(`${l.persona.name}: الإرسال مقفل — ${st.reason}`);
    if (st.st === 'blocked') return unavailable(st.reason!);
    if (!warm.has(l.id) && !(service && transitionActive() && l.id === home?.id)) {
      return unavailable(`لم يراسل ${l.persona.name} بعد — لا يبدأ رقمٌ محادثةً مع من لم يراسله`);
    }
    return web(l, warm.has(l.id) ? {} : { transition: true });
  }

  // ٢) الردّ يخرج من الخطّ الذي وصلت عليه الرسالة (المعطّل مؤقّتاً ينتظر فيه، لا يُبدَّل الصوت وسط الحديث)
  if (lane === 'reply') {
    if ((conv.channel || 'cloud') === 'cloud' && cloudOpen && (conv.lastLineId == null || conv.lastLineId === cloudId)) return cloud();
    const sticky = lines.find(l => l.id === conv.lastLineId) || (conv.channel === 'web' ? home : null);
    if (sticky && warm.has(sticky.id)) {
      const st = lineState(sticky, lane, opts, conv);
      if (st.st === 'ok' || st.st === 'down') return web(sticky);
    }
  }

  // ٣) نافذة ميتا مفتوحة — لكلّ ما ليس بثّاً
  if (service && cloudOpen) return cloud();

  // ٣ب) 🎩 البثّ من سالفو أوّلاً حين يتّسع مجلسه (ب١) — لمن طلبه المستدعي وحده (البثّ لا العروض)
  if (lane === 'bulk' && opts.salvo && !(cloudId != null && opts.skip?.includes(cloudId)) && salvoBulkOk(conv)) return cloud();

  // ٤) الدافئ: الأساسيّ أوّلاً ثمّ من راسله أحدث
  const lastIn = new Map<number, number>((conv.lines || []).map(x => [Number(x.lineId), ts(x.lastInboundAt || x.firstInboundAt)]));
  const warmLines = lines.filter(l => warm.has(l.id))
    .sort((a, b) => (a.id === conv.primaryLineId ? -1 : b.id === conv.primaryLineId ? 1 : (lastIn.get(b.id) || 0) - (lastIn.get(a.id) || 0)));
  const states = new Map(warmLines.map(l => [l.id, lineState(l, lane, opts, conv)]));
  if (lane === 'bulk') {
    const open = warmLines.filter(l => !opts.skip?.includes(l.id) && ['ok', 'down'].includes(states.get(l.id)!.st));
    if (open.length) {
      const ld = (id: number) => loadOf(id) + (opts.bulkLoad?.get(id) || 0);
      const pick = open.reduce((a, b) => (ld(b.id) < ld(a.id) ? b : a));
      return web(pick);
    }
    const why = warmLines.length ? (warmLines.every(l => opts.skip?.includes(l.id)) ? 'راسل أرقاماً استبعدتَها من هذا البثّ' : states.get(warmLines[0].id)!.reason) : null;
    return unavailable(why || 'لم يراسل أيّ رقمٍ من أرقام العيلة — البثّ لمن راسل الرقم فقط');
  }
  for (const l of warmLines) if (states.get(l.id)!.st === 'ok') return web(l);
  for (const l of warmLines) if (states.get(l.id)!.st === 'down') return web(l);   // ينتظر في طابور خطّه

  // ٥) فترة الانتقال: رسائل الخدمة من الأساسيّ لمن لم يراسله — كما قبل العيلة
  if (transitionActive() && home) {
    const st = lineState(home, lane, opts, conv);
    if (st.st === 'ok' || st.st === 'down') return web(home, { transition: true });
  }

  // ٦) لا رقم يصل: الإشعار ثمّ البارد المحدود ثمّ الموظّف — يقرّر sendMessage بما يعرفه (اللاعب، النوع)
  const timed = lane === 'timely' || lane === 'invoice';
  const coldLineId = timed && s.family.cold.enabled ? coldPicker() : null;
  return unavailable('لم يراسل أيّ رقمٍ من أرقام العيلة — لا يبدأ رقمٌ محادثةً مع من لم يراسله', {
    push: timed && s.family.push, coldLineId,
  });
}

/**
 * يختار القناة (والخطّ). القناة المختارة قد تكون مقفلة (ولا بديل مسموح) — حينها تعود هي نفسها
 * فيرمي sendMessage «الإرسال مقفل» كما كان يفعل دائماً، بدل أن تختفي الرسالة صامتة.
 */
export function pickChannel(conv: ConvRoutingRow, lane: Lane, opts: PickOpts = {}): PickResult {
  return transportSettings().mode === 'family' ? familyPick(conv, lane, opts) : legacyPick(conv, lane, opts);
}

/** خطوط الأعمال التي يخرج منها هذا المسار الآن (غير مقفلة ولا محجوبة) — لاستعلامات الجمهور */
function openLineIds(lane: Lane): number[] {
  return configuredWebLines().filter(l => {
    const st = lineState(l, lane, {}).st;
    return st === 'ok' || st === 'down';
  }).map(l => l.id);
}

/**
 * شرط SQL «يمكن الوصول إليه» لاستعلامات الجمهور (البثّ، الاستبيان، المتابعة، تنبيه الأدمن…).
 * `alias` اسم جدول wa_conversations في الاستعلام. `marginMin` هامش أمانٍ قبل إغلاق نافذة ميتا.
 * على الجلسة (الأوضاع القديمة) لا شرط ⇒ TRUE — والمستدعي يضيف شروطه الخاصّة (إيقاف التسويق، الحضور…).
 * العيلة: نافذة ميتا (لا للبثّ)، أو راسل خطّاً يخرج منه المسار، أو فترة الانتقال لرسائل الخدمة.
 */
export function reachableSql(alias: string, lane: Lane, marginMin = 15, o: { salvo?: boolean; skip?: number[] } = {}): SQL {
  const a = sql.raw(alias);
  const m = transportSettings().mode;
  const cloudCond = sql`(COALESCE(${a}.cloud_last_inbound_at, ${a}.last_inbound_at) > NOW() - (${1440 - marginMin} * INTERVAL '1 minute'))`;
  if (m === 'family') {
    const parts: SQL[] = [];
    if (lane !== 'bulk' && cloudConfigured() && !channelSuspendedReason('cloud')) parts.push(cloudCond);
    // 🎩 البثّ عبر سالفو (ب١): مجلسٌ فيه ساعتان، في ساعاته، ومفتاحه شغّال
    const cl = cloudLine();
    if (lane === 'bulk' && o.salvo && cl && !o.skip?.includes(cl.id) && bulkOnFor(cl) && cloudConfigured() && !channelSuspendedReason('cloud') && inSalvoHours()) {
      parts.push(sql`(${a}.cloud_last_inbound_at > NOW() - (${1440 - Math.round(SALVO_MARGIN_MS / 60e3)} * INTERVAL '1 minute'))`);
    }
    const ids = openLineIds(lane).filter(i => !(lane === 'bulk' && o.skip?.includes(i)));
    if (ids.length) {
      parts.push(sql`EXISTS (SELECT 1 FROM wa_conv_lines wcl WHERE wcl.conversation_id = ${a}.id AND wcl.first_inbound_at IS NOT NULL
        AND wcl.line_id IN (${sql.join(ids.map(i => sql`${i}`), sql`, `)}))`);
    }
    if (lane !== 'bulk' && transitionActive() && ids.length) parts.push(sql`TRUE`);
    return parts.length ? sql`(${sql.join(parts, sql` OR `)})` : sql`FALSE`;
  }
  if (!webConfigured() || m === 'cloud_only') return cloudCond;
  // الجلسة تصل الجميع في كلّ الأوضاع غير cloud_only، فيكفي «صحيح» — ما لم تحجبها حماية الرقم عن هذا المسار
  if (!webLaneBlockedReason(lane)) return sql`TRUE`;
  // 🛡️ محجوبة ⟵ ميتا وحدها حيث يجوز لها (وضعٌ يسمح بها، أو البديل في الوضع النهائيّ)
  return m !== 'web_final' || transportSettings().failover[lane] ? cloudCond : sql`FALSE`;
}

/** 📢 ب١: الخطوط التي يخرج منها البثّ الآن — أرقام الأعمال المفتوحة للبثّ، وسالفو إن جاز (للفلتر «راسلَنا منذ» وأسباب من لا يصله) */
export function bulkLineIds(o: { salvo?: boolean; skip?: number[] } = {}): { web: number[]; cloud: number | null } {
  const cl = cloudLine();
  const cloudOk = !!o.salvo && !!cl && !o.skip?.includes(cl.id) && bulkOnFor(cl) && cloudConfigured() && !channelSuspendedReason('cloud') && inSalvoHours();
  return { web: openLineIds('bulk').filter(i => !o.skip?.includes(i)), cloud: cloudOk ? cl!.id : null };
}

/** هل يمكن الوصول إلى هذه المحادثة الآن عبر أيّ قناة؟ (للفحوص قبل الإرسال) */
export function isReachable(conv: ConvRoutingRow, lane: Lane): boolean {
  return pickChannel(conv, lane).channel !== null;
}
