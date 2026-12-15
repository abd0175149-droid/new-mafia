// ══════════════════════════════════════════════════════
// 📱 قناة رقم الأعمال — الإرسال عبر طابور wa_outbox
// ══════════════════════════════════════════════════════
// ميتا تحدّ الإرسال بسقفٍ معلن؛ الجلسة لا سقف معلناً لها والعقوبة حظر الرقم. فكلّ صادرٍ
// عبر الجلسة يمرّ بطابورٍ بثلاثة مسارات (قرار المالك 2026-10-20):
//   reply  : ردّ على وارد — فوريّ («يكتب…» من البوّابة)، دائماً
//   timely : مقيّد بوقت (تذكير، مقعد، تنبيه أدمن، رسائل الحجز) — ٣–٨ث، سقفٌ خدميّ مستقلّ
//   bulk   : جماعيّ — ١٥–٤٥ث، ٢٥٠/يوم، ١٠:٠٠–٢٣:٣٠ بتوقيت عمّان، يكمل غداً ما زاد
// لا نافذة ولا شرط محادثة سابقة: الضبط كلّه هنا، بقيمٍ يعدّلها المالك من «القنوات».
//
// عاملٌ متسلسل لكلّ خطّ (الترتيب داخل المحادثة محفوظ)، والمسار الأعلى أولويّة يُخدم أوّلاً.
// Idempotency-Key = معرّف صفّنا ⇒ إعادة المحاولة بعد خطأ شبكةٍ غامض لا تُرسل مرّتين.
// 👨‍👩‍👦 2026-12-11: لكلّ رقم أعمالٍ طابوره (wa_outbox.line_id) وفاصله وسقوفه وتسخينه — الخطوط تعمل بالتوازي،
//    ورسائل خطٍّ لا تنتظر خلف خطٍّ آخر. صفٌّ بلا خطّ (قبل الترحيل) يخدمه الخطّ الأوّل.

import fs from 'fs';
import path from 'path';
import { and, eq, sql } from 'drizzle-orm';
import { getDB } from '../../config/db.js';
import { waMessages, waConversations } from '../../schemas/admin.schema.js';
import { buildCloudBody, WA_CAPTION_MAX } from './cloud.transport.js';
import { transportSettings, stageFreeCap } from './settings.js';
import { channelSuspendedReason } from './locks.js';
import { isLineReady, webConfigured, webLaneBlockedReason, replyOnlyUntil, wroteRecently } from './router.js';
import { renderInteractive, renderPoll, saveMenu } from './menu-emulation.js';
import { pollVotesReady } from './web.health.js';
import * as gw from './openwa.client.js';
import { clientFor, resolveWebLine, webLinesOrLegacy, isHomeLine, LEGACY_LINE_ID, lineById, webLines, type WaLine } from './lines.js';
import type { Lane, OutboundContent } from './types.js';

const LANE_PRIORITY: Record<Lane, number> = { reply: 1, invoice: 1, timely: 2, bulk: 5 };
const MAX_ATTEMPTS = 5;
const JO_OFFSET_MS = 3 * 3600e3;   // الأردن +3 ثابت (أُلغي التوقيت الصيفيّ 2022)

/** معرّف المحادثة عند واتساب: المحفوظ من الوارد، أو الرقم */
export function webChatIdOf(conv: { webChatId?: string | null; waPhone?: string | null }): string {
  if (conv.webChatId) return conv.webChatId;
  const d = String(conv.waPhone || '').replace(/\D/g, '');
  return d ? `${d}@c.us` : '';
}

/** الحمولة المخزَّنة: شكل ميتا نفسه — فتبقى الواجهة والتحليلات كما هي */
export function buildWebStoredPayload(conv: { waPhone?: string | null; webChatId?: string | null }, c: OutboundContent): any {
  return buildCloudBody(conv.waPhone || conv.webChatId || '', c);
}

/** صورةٌ (أو فيديو) من رابطنا العامّ (PUBLIC_URL/uploads/…) ⟵ ملفّها المحلّيّ. لا نقبل ما سواه (لا وكيل تحميل للغير) */
function localImagePath(img: OutboundContent['image'] | OutboundContent['video']): string | null {
  if (!img) return null;
  if (img.localPath) return img.localPath;
  const link = String(img.link || '');
  const m = link.match(/\/(uploads\/wa-out\/[\w.-]+)$/);
  return m ? m[1] : null;
}

interface OutboxContent {
  kind: gw.SendKind;
  chatId: string;
  text?: string;
  imagePath?: string;
  videoPath?: string;
  caption?: string;
  location?: { latitude: number; longitude: number; description?: string; address?: string };
  menu?: { kind: 'button' | 'list'; items: any[]; labels?: string[] } | null;
  menuKey?: string;
  // 📊 الاستفتاء (خطّة التوحيد م١ج): نصٌّ قبله إن طال، والسؤال والخيارات، والنصّ المرقّم احتياطاً
  pollPre?: string;
  pollName?: string;
  pollOptions?: string[];
  pollMulti?: boolean;
  fallbackText?: string;
  /** ⏳ لا تُرسل بعد هذا الوقت (ISO): تذكيرُ لعبةٍ حُجز خارج ساعات الخدمة لا يخرج صباحاً بعد أن مضت */
  expiresAt?: string;
  /** 🎙️ ب٢/ب٣: نسخة البثّ لكلّ رقم — النقل عند التعطّل يأخذ نسخة الرقم البديل */
  voices?: Record<string, string>;
}

/** الخيارات تُرسل استفتاءً؟ المفتاح في «القنوات» مفعّل، وبوّابة الخطّ قبلت الاشتراك في الأصوات */
export function pollMenusOn(lineId?: number | null): boolean {
  return transportSettings().menus === 'poll' && pollVotesReady(lineId);
}

/** يحوّل محتوى رسالة إلى ما ترسله البوّابة (والأزرار إلى قائمة مرقّمة) */
export function toOutboxContent(conv: any, c: OutboundContent, lineId?: number | null): { content: OutboxContent; rendered: string } {
  const chatId = webChatIdOf(conv);
  if (c.interactive) {
    // 📊 حتّى ١٢ خياراً ⟵ استفتاءٌ يُضغط بدل «اكتب رقم الخيار»
    if (pollMenusOn(lineId)) {
      const p = renderPoll(c.interactive);
      if (p) {
        const rendered = `${p.pre ? p.pre + '\n\n' : ''}📊 ${p.name}\n${p.options.join('\n')}`;
        return {
          content: { kind: 'poll', chatId, pollPre: p.pre || undefined, pollName: p.name, pollOptions: p.options, pollMulti: p.multi,
            fallbackText: p.fallbackText, menu: p.menu, menuKey: conv.phone },
          rendered,
        };
      }
    }
    const r = renderInteractive(c.interactive);
    return { content: { kind: 'text', chatId, text: r.text, menu: r.menu, menuKey: conv.phone }, rendered: r.text };
  }
  if (c.location) {
    return {
      content: { kind: 'location', chatId, location: { latitude: c.location.latitude, longitude: c.location.longitude, description: c.location.name || '', address: c.location.address || '' } },
      rendered: `📍 ${c.location.name || 'موقع'}`,
    };
  }
  const videoPath = localImagePath(c.video);
  if (c.video && videoPath) {
    const caption = (c.video.caption || '').slice(0, WA_CAPTION_MAX);
    return { content: { kind: 'video', chatId, videoPath, caption }, rendered: caption || '🎬 فيديو' };
  }
  const imagePath = localImagePath(c.image);
  if (c.image && imagePath) {
    const caption = (c.image.caption || '').slice(0, WA_CAPTION_MAX);
    return { content: { kind: 'image', chatId, imagePath, caption }, rendered: caption };
  }
  const text = String(c.text || '').trim();
  return { content: { kind: 'text', chatId, text }, rendered: text };
}

/** يُدخل الصفّ (المكتوب بحالة queued) إلى طابور الخطّ. يعيد الصفّ بعد إضافة _rendered/_lane.
 *  route (العيلة): primary/warm/transition/cold — سقوف المراحل والبارد تُعدّ به (ق٦/ق١٠) */
export async function enqueueWeb(saved: any, conv: any, c: OutboundContent, lane: Lane, priority?: number,
  lineId?: number | null, route?: 'primary' | 'warm' | 'transition' | 'cold'): Promise<any> {
  const db = getDB(); if (!db) throw new Error('DB unavailable');
  const line = resolveWebLine(lineId);
  if (!line || !webConfigured(line.id)) {
    const err: any = new Error('رقم الأعمال غير مهيّأ'); err.code = 'CHANNEL_UNAVAILABLE'; throw err;
  }
  // 🛡️ حماية الرقم (المنفذ الوحيد إلى الطابور): الموجِّه وsendMessage يفحصانها قبل كتابة الصفّ — هذا حزامٌ ثانٍ
  //    من راسل هذا الخطّ خلال ٢٤ ساعة: الحكم نفسه الذي أخرجه الموجّه (تثبيت حجزٍ طلبه للتوّ — 2026-12-11)
  const recentInbound = !!conv && wroteRecently({ ...conv, webLastInboundAt: conv.webLastInboundAt ?? conv.web_last_inbound_at,
    lastLineId: conv.lastLineId ?? conv.last_line_id }, line.id);
  const block = webLaneBlockedReason(lane, { otp: !!saved?.payload?.phoneOtp, recentInbound }, line.id);
  if (block) {
    await db.update(waMessages).set({ status: 'failed', errorMessage: block.slice(0, 300) } as any).where(eq(waMessages.id, saved.id)).catch(() => {});
    const err: any = new Error(block); err.code = 'CHANNEL_UNAVAILABLE'; throw err;
  }
  const { content, rendered } = toOutboxContent(conv, c, line.id);
  if (!content.chatId) {
    const err: any = new Error('لا معرّف محادثة لرقم الأعمال'); err.code = 'CHANNEL_UNAVAILABLE'; throw err;
  }
  const exp = saved?.payload?._expiresAt;
  if (exp && Number.isFinite(Date.parse(String(exp)))) content.expiresAt = new Date(String(exp)).toISOString();
  if (c.voices && (content.kind === 'text' || content.kind === 'image' || content.kind === 'video')) content.voices = c.voices;
  // ❄️ محادثةٌ باردة = ليست دافئةً في سجلّ جهات الخطّ (لا راسلَنا ولا خيطٌ قائم). أخطر ما يُحظر
  //    عليه الرقم، فتُعامَل بسقفٍ أصغر وتباعدٍ أوسع في المسار الجماعيّ. مصدرٌ واحد للحقيقة.
  //    👨‍👩‍👦 لكلّ خطّ: الأوّل يسأل سجلّ جهاته (التاريخ قبلنا)، وغيره «راسل هذا الرقم» من wa_conv_lines.
  let cold = false;
  if (lane === 'bulk') {
    try { cold = await isColdOnLine(conv, line); }
    catch { cold = !conv?.webLastInboundAt && !conv?.web_last_inbound_at; }
  }
  // _pre/_pollName: صدى رسالتَي الاستفتاء يُعرف بهما فلا يُحسب كتابةً من هاتف الرقم (توقف البوت)
  const payload = { ...(saved.payload || {}), _rendered: rendered, _lane: lane, ...(cold ? { _cold: true } : {}),
    ...(route ? { _route: route } : {}),
    ...(content.kind === 'poll' ? { _pollName: content.pollName, ...(content.pollPre ? { _pre: content.pollPre } : {}) } : {}) };
  const realLine = line.id === LEGACY_LINE_ID ? null : line.id;
  const [row] = await db.update(waMessages).set({ payload, lineId: realLine } as any).where(eq(waMessages.id, saved.id)).returning();
  await db.execute(sql`INSERT INTO wa_outbox (message_id, lane, cold, priority, not_before, content, line_id)
    VALUES (${saved.id}, ${lane}, ${cold}, ${priority ?? LANE_PRIORITY[lane]}, NOW(), ${JSON.stringify(content)}::jsonb, ${realLine})
    ON CONFLICT (message_id) DO NOTHING`);
  kick();
  return row || saved;
}

/** بارد على هذا الخطّ؟ الأوّل: سجلّ جهاته (راسلَنا أو خيطٌ قائم). غيره: لم يراسله قطّ (wa_conv_lines) */
async function isColdOnLine(conv: any, line: WaLine): Promise<boolean> {
  if (isHomeLine(line)) { const { isColdLocal } = await import('./line-roster.js'); if (!(await isColdLocal(conv.phone))) return false; }
  const db = getDB(); if (!db || line.id === LEGACY_LINE_ID) return true;
  const r: any = await db.execute(sql`SELECT 1 FROM wa_conv_lines WHERE conversation_id = ${conv.id} AND line_id = ${line.id} AND first_inbound_at IS NOT NULL LIMIT 1`);
  return !(r?.rows ?? r ?? []).length;
}

// ══════════════════════════════════════════════════════
// ⚙️ العامل
// ══════════════════════════════════════════════════════
let timer: NodeJS.Timeout | null = null;
/** 🚦 آخر رفضٍ من حاكم البوّابة لكلّ مسار — كان الطابور يسكت ساعاتٍ بلا سبب ظاهر (بثّ #24: «حدّ المحادثات الجديدة» عند البوّابة) */
interface GatewayRefusal { at: number; rule: string; reason: string; resumeAt: number }
/** حالة عامل الخطّ: كلّ خطٍّ بفواصله ورفوضه واستراحته */
interface LineRun {
  running: boolean;
  nextAllowed: Record<Lane, number>;
  lastRefusal: Partial<Record<Lane, GatewayRefusal>>;
  bulkSinceLongPause: number;
}
const runs = new Map<number, LineRun>();
function runOf(lineId: number): LineRun {
  let r = runs.get(lineId);
  if (!r) { r = { running: false, nextAllowed: { reply: 0, invoice: 0, timely: 0, bulk: 0 }, lastRefusal: {}, bulkSinceLongPause: 0 }; runs.set(lineId, r); }
  return r;
}
/** شرط «صفوف هذا الخطّ» على جدولٍ له عمود line_id: الأوّل يأخذ ما بلا خطّ أيضاً، والموروث كلّ شيء */
/** طابور مسارٍ مقيّد بوقت في أيّام «الردود فقط»: رسائل من راسل هذا الخطّ خلال ٢٤ ساعة (ورمز تأكيد الرقم في الفواتير).
 *  نفس حكم الموجّه wroteRecently: صفّ الخطّ في wa_conv_lines، وإلّا آخر واردٍ على رقم الأعمال إن كان من هذا الخطّ */
export function warmLaneJob(lane: Lane, l: WaLine, mineO: ReturnType<typeof sql>): ReturnType<typeof sql> {
  const otp = lane === 'invoice' ? sql`m.payload->>'phoneOtp' = 'true' OR ` : sql``;
  return sql`SELECT o.* FROM wa_outbox o JOIN wa_messages m ON m.id = o.message_id JOIN wa_conversations c ON c.id = m.conversation_id
    WHERE o.lane = ${lane} AND ${mineO} AND o.not_before <= NOW() AND (o.lease_until IS NULL OR o.lease_until < NOW())
      AND (${otp}EXISTS (SELECT 1 FROM wa_conv_lines cl WHERE cl.conversation_id = c.id AND cl.line_id = ${l.id} AND cl.last_inbound_at > NOW() - INTERVAL '24 hours')
        OR ((c.last_line_id = ${l.id} OR c.last_line_id IS NULL) AND c.web_last_inbound_at > NOW() - INTERVAL '24 hours'))
    ORDER BY o.priority ASC, o.message_id ASC LIMIT 1`;
}

function lineCond(l: WaLine, alias = ''): ReturnType<typeof sql> {
  const col = sql.raw(alias ? `${alias}.line_id` : 'line_id');
  if (l.id === LEGACY_LINE_ID) return sql`TRUE`;
  return isHomeLine(l) ? sql`(${col} = ${l.id} OR ${col} IS NULL)` : sql`${col} = ${l.id}`;
}
const REFUSAL_AR: Record<string, string> = {
  cold_daily_cap: 'حدّ البوّابة اليوميّ لـ«المحادثات الجديدة» — تعدّ جديدةً كلّ محادثةٍ بلا رسائل عبرها منذ ربطها (٢٠ تشرين)، ولو كان بيننا تاريخٌ أقدم',
  daily_cap: 'حدّ البوّابة اليوميّ لكلّ الرسائل الصادرة — يشمل ردود البوت والموظّفين والتذكيرات',
  breaker: 'قاطع البوّابة بعد إخفاقاتٍ متتالية',
};

// 🔒 العامل يعمل في عمليّة الخادم وحدها (startWebOutbox). سكربتٌ يُشغَّل بـtsx داخل الحاوية يستورد
//    هذا الملفّ ويُدخل رسائله الطابور، لكنّ kick() فيه كان يشغّل عاملاً ثانياً يلتقط الصفّ نفسه مع عامل
//    الخادم — فخرجت صورٌ مرّتين لرقم المالك في الاختبار الحيّ (2026-10-30). الآن: يُدخل ولا يُرسل.
let workerOn = false;
function kick(): void { if (workerOn) setImmediate(() => { void stepAll(); }); }

const rand = (a: number, b: number) => a + Math.random() * Math.max(0, b - a);

/** دقائق اليوم بتوقيت عمّان، وبداية يوم عمّان (UTC) */
function joNow(): { minutes: number; dayStartUtc: Date } {
  const jo = new Date(Date.now() + JO_OFFSET_MS);
  const minutes = jo.getUTCHours() * 60 + jo.getUTCMinutes();
  const dayStartUtc = new Date(Date.UTC(jo.getUTCFullYear(), jo.getUTCMonth(), jo.getUTCDate()) - JO_OFFSET_MS);
  return { minutes, dayStartUtc };
}
const hm = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

/** متى تُفتح نافذةٌ يوميّة بتوقيت عمّان: ٠ إن كنّا داخلها، وإلّا المدّة إلى بدايتها. تعبر منتصف الليل (٠٩:٠٠–٠٠:١٥) */
function windowDelayMs(fromS: string, toS: string): number {
  const { minutes, dayStartUtc } = joNow();
  const from = hm(fromS), to = hm(toS);
  if (from === to) return 0;
  const inside = from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
  if (inside) return 0;
  let target = dayStartUtc.getTime() + from * 60e3;
  if (target <= Date.now()) target += 24 * 3600e3;
  return target - Date.now();
}
/** متى يجوز الجماعيّ التالي: الآن، أو بداية النافذة القادمة */
function bulkWindowDelayMs(): number {
  const s = transportSettings().bulk;
  return windowDelayMs(s.from, s.to);
}
/** 🕘 ساعات الخدمة لغير الردود (المقيّد بوقت والفواتير) — قرار المالك 2026-12-05: ما بعد ٠٠:١٥ ينتظر الصباح */
export function serviceWindowDelayMs(): number {
  const g = transportSettings().guard;
  return windowDelayMs(g.serviceFrom, g.serviceTo);
}

/** رسائل تثبيت الحجز (reservation-confirm.service) — في المسار المقيّد بوقت بسقفٍ مستقلّ */
export const CONFIRM_KIND = 'res_confirm';

/** kind: 'confirm' = رسائل التثبيت وحدها · 'service' = المقيّد بوقت بدونها (سقف الخدمة) · بلا = المسار كلّه. لكلّ خطّ */
async function sentToday(l: WaLine, lane: Lane, kind?: 'confirm' | 'service'): Promise<number> {
  const db = getDB(); if (!db) return 0;
  const kindSql = kind === 'confirm' ? sql`AND payload->>'kind' = ${CONFIRM_KIND}`
    : kind === 'service' ? sql`AND COALESCE(payload->>'kind', '') <> ${CONFIRM_KIND}` : sql``;
  const r: any = await db.execute(sql`SELECT COUNT(*)::int AS n FROM wa_messages
    WHERE channel = 'web' AND direction = 'out' AND ${lineCond(l)} AND payload->>'_lane' = ${lane} ${kindSql}
      AND (payload->>'_sentAt')::timestamptz >= ${joNow().dayStartUtc.toISOString()}::timestamptz`);
  return Number((r?.rows ?? r ?? [])[0]?.n || 0);
}

/** عدّادات الجماعيّ للخطّ: اليوم (كلّه + البارد) والساعة الأخيرة — لسقوف اليوم والساعة والبارد */
async function bulkCounts(l: WaLine): Promise<{ today: number; coldToday: number; lastHour: number }> {
  const db = getDB(); if (!db) return { today: 0, coldToday: 0, lastHour: 0 };
  const dayStart = joNow().dayStartUtc.toISOString();
  const r: any = await db.execute(sql`SELECT
      COUNT(*) FILTER (WHERE (payload->>'_sentAt')::timestamptz >= ${dayStart}::timestamptz)::int AS today,
      COUNT(*) FILTER (WHERE (payload->>'_sentAt')::timestamptz >= ${dayStart}::timestamptz AND payload->>'_cold' = 'true')::int AS cold_today,
      COUNT(*) FILTER (WHERE (payload->>'_sentAt')::timestamptz >= NOW() - INTERVAL '1 hour')::int AS last_hour
    FROM wa_messages WHERE channel = 'web' AND direction = 'out' AND ${lineCond(l)} AND payload->>'_lane' = 'bulk' AND payload ? '_sentAt'`);
  const x = (r?.rows ?? r ?? [])[0] || {};
  return { today: Number(x.today || 0), coldToday: Number(x.cold_today || 0), lastHour: Number(x.last_hour || 0) };
}

/** السقف اليوميّ للتدرّج بحسب عمر جلسة الخطّ — schedule[min(age, len-1)] */
function warmupCap(l: WaLine, schedule: number[]): number {
  if (!schedule.length) return Infinity;
  const age = webSessionAge(l.id);
  if (!Number.isFinite(age)) return 0;     // غير مربوط ⟵ لا إرسال
  return schedule[Math.min(age, schedule.length - 1)];
}
let webSessionAge = (_lineId?: number | null): number => Infinity;   // يُربط بـ web.health عند الإقلاع لتفادي الاستيراد الدائريّ
/** 🌱 سقوف المراحل (ق٦): يربطها stages.ts — سقف الجماعيّ اليوميّ للخطّ في مرحلته (∞ = بلا سقف مرحلة) */
let stageBulkCap = (_lineId: number): number => Infinity;
export function bindStageBulkCap(fn: (lineId: number) => number): void { stageBulkCap = fn; }
/** سقف الجماعيّ اليوميّ للخطّ: المضبوط، ومعه تدرّج عمر الجلسة ما لم يُعفَ الدافئ منه، وسقف مرحلته */
function bulkDayCap(l: WaLine, ageOffset = 0): number {
  const s = transportSettings();
  // 🔓 قيود المراحل مرفوعة عنه: سقفه المضبوط وحده (بلا تدرّج العمر ولا سقف المرحلة) — قرار المالك 2026-12-15
  const free = stageFreeCap(l.code);
  if (free != null) return Math.min(s.bulk.dailyCap, free);
  const stage = transportSettings().mode === 'family' ? stageBulkCap(l.id) : Infinity;
  if (!s.warmup.enabled || s.warmup.warmExempt) return Math.min(s.bulk.dailyCap, stage);
  if (!ageOffset) return Math.min(s.bulk.dailyCap, warmupCap(l, s.warmup.schedule), stage);
  const age = webSessionAge(l.id);
  if (!Number.isFinite(age) || !s.warmup.schedule.length) return Math.min(s.bulk.dailyCap, stage);
  return Math.min(s.bulk.dailyCap, s.warmup.schedule[Math.min(age + ageOffset, s.warmup.schedule.length - 1)], stage);
}

/**
 * 📡 حالة المسار الجماعيّ الآن لخطٍّ (الأوّل إن لم يُحدَّد) — لِمَ يُرسل أو لا يُرسل، ومتى يستأنف.
 * نفس شروط step() بترتيبها، لتقول صفحة البثّ «متوقّف: وصل حدّ اليوم ٤٠ — يستأنف غداً ١٠:٠٠ بحدّ ٦٠» بدل الصمت.
 */
export async function bulkLaneState(lineId?: number | null): Promise<any> {
  const l = resolveWebLine(lineId);
  const s = transportSettings();
  const now = Date.now();
  if (!l) return { state: 'paused', code: 'not_configured', reason: 'رقم الأعمال غير مهيّأ', queued: 0, todaySent: 0, dayCap: null, hourSent: 0, hourCap: s.bulk.hourlyCap, window: `${s.bulk.from}–${s.bulk.to}`, resumeAt: null };
  const run = runOf(l.id);
  const counts = await bulkCounts(l);
  const age = webSessionAge(l.id);
  const dayCap = bulkDayCap(l);
  const base: any = {
    lineId: l.id, lineCode: l.code, persona: { name: l.persona.name, emoji: l.persona.emoji, color: l.persona.color },
    todaySent: counts.today, dayCap: Number.isFinite(dayCap) ? dayCap : null, tomorrowCap: bulkDayCap(l, 1),
    hourSent: counts.lastHour, hourCap: s.bulk.hourlyCap, window: `${s.bulk.from}–${s.bulk.to}`,
    warmup: s.warmup.enabled && !s.warmup.warmExempt, ageDays: Number.isFinite(age) ? age : null,
    queued: 0, resumeAt: null as string | null,
  };
  const db = getDB();
  if (db) { const q: any = await db.execute(sql`SELECT COUNT(*)::int AS n FROM wa_outbox WHERE lane = 'bulk' AND ${lineCond(l)}`); base.queued = Number((q?.rows ?? q ?? [])[0]?.n || 0); }
  const at = (t: number) => new Date(t).toISOString();
  const tomorrowWindow = () => joNow().dayStartUtc.getTime() + 24 * 3600e3 + hm(s.bulk.from) * 60e3;
  if (!webConfigured(l.id)) return { ...base, state: 'paused', code: 'not_configured', reason: 'رقم الأعمال غير مهيّأ' };
  const guard = webLaneBlockedReason('bulk', {}, l.id);
  if (guard) return { ...base, state: 'paused', code: 'guard', reason: guard };
  const lock = channelSuspendedReason('web', l.id);
  if (lock) return { ...base, state: 'paused', code: 'locked', reason: `الإرسال من رقم الأعمال مقفل: ${lock}` };
  if (!isLineReady(l.id)) return { ...base, state: 'paused', code: 'offline', reason: 'رقم الأعمال غير متّصل الآن — يستأنف وحده حين يعود' };
  if (!base.queued) return { ...base, state: 'idle', code: 'empty', reason: 'لا رسائل جماعيّة في الطابور' };
  const { bulkPausedUntil } = await import('./web.health.js');
  const bp = bulkPausedUntil(l.id);
  if (bp > now) return { ...base, state: 'paused', code: 'timelock', reason: 'استراحة حماية: واتساب قيّد التواصل مؤقّتاً', resumeAt: at(bp) };
  const wait = bulkWindowDelayMs();
  if (wait > 0) return { ...base, state: 'paused', code: 'window', reason: `خارج ساعات الإرسال الجماعيّ (${base.window} بتوقيت عمّان)`, resumeAt: at(now + wait) };
  if (counts.today >= dayCap) {
    const why = base.warmup && base.ageDays != null ? ` — تسخين الرقم: اليوم ${base.ageDays + 1} من عمر ربطه` : '';
    return { ...base, state: 'paused', code: 'daily_cap', reason: `وصل حدّ اليوم (${dayCap})${why}`, resumeAt: at(tomorrowWindow()) };
  }
  if (counts.lastHour >= s.bulk.hourlyCap) {
    let resume = now + 5 * 60e3;
    if (db) {
      const r: any = await db.execute(sql`SELECT MIN((payload->>'_sentAt')::timestamptz) AS t FROM wa_messages
        WHERE channel = 'web' AND direction = 'out' AND ${lineCond(l)} AND payload->>'_lane' = 'bulk' AND (payload->>'_sentAt')::timestamptz >= NOW() - INTERVAL '1 hour'`);
      const t = (r?.rows ?? r ?? [])[0]?.t; if (t) resume = new Date(t).getTime() + 3600e3;
    }
    return { ...base, state: 'paused', code: 'hourly_cap', reason: `وصل حدّ الساعة (${s.bulk.hourlyCap})`, resumeAt: at(resume) };
  }
  const next = Math.max(run.nextAllowed.bulk, now);
  const ref = run.lastRefusal.bulk;
  if (ref && ref.resumeAt > now && run.nextAllowed.bulk > now) {
    return { ...base, state: 'paused', code: 'gateway', reason: `رفضت البوّابة: ${REFUSAL_AR[ref.rule] || ref.rule} (${ref.reason})`, resumeAt: at(Math.max(ref.resumeAt, run.nextAllowed.bulk)), gatewayRule: ref.rule };
  }
  if (next - now > 10 * 60e3) return { ...base, state: 'paused', code: 'deferred', reason: 'مؤجَّل', resumeAt: at(next) };
  return { ...base, state: 'sending', code: 'sending', reason: `يُرسل — رسالةٌ كلّ ${s.bulk.gapMinSec}–${s.bulk.gapMaxSec} ثانية`, resumeAt: next > now + 1000 ? at(next) : null };
}
/** 👨‍👩‍👦 حالة الجماعيّ لكلّ الخطوط — صفحة البثّ الموزّع */
export async function bulkLaneStates(): Promise<any[]> {
  const out: any[] = [];
  for (const l of webLinesOrLegacy()) out.push(await bulkLaneState(l.id).catch((e: any) => ({ lineId: l.id, lineCode: l.code, state: 'paused', code: 'error', reason: e?.message })));
  return out;
}
export function bindWebSessionAge(fn: (lineId?: number | null) => number): void { webSessionAge = fn; }

/** ⏳ ب١: سبب سقوط رسالة بثٍّ انتهت صلاحيّتها في الطابور (يُعرض في السجلّ والشريط) */
export const EXPIRED_BULK = 'انتهت صلاحيّة البثّ قبل أن يخرج — لم يُرسل';
/** يُسقط ما فاتت صلاحيّته من بثٍّ ينتظر — ولو كان رقمه مطفأ البثّ أو خارج ساعاته (العامل لا يلتقطه حينها) */
export async function expireStaleBulk(): Promise<number> {
  const db = getDB(); if (!db) return 0;
  const r: any = await db.execute(sql`SELECT message_id FROM wa_outbox WHERE lane = 'bulk' AND content ? 'expiresAt'
    AND (content->>'expiresAt')::timestamptz <= NOW() AND (lease_until IS NULL OR lease_until < NOW()) ORDER BY message_id LIMIT 500`);
  const ids = (r?.rows ?? r ?? []).map((x: any) => Number(x.message_id));
  for (const id of ids) await finalizeFailure(id, EXPIRED_BULK);
  return ids.length;
}

async function finalizeFailure(id: number, reason: string): Promise<void> {
  const db = getDB(); if (!db) return;
  await db.execute(sql`DELETE FROM wa_outbox WHERE message_id = ${id}`);
  const [u] = await db.update(waMessages).set({ status: 'failed', errorMessage: reason.slice(0, 300) } as any)
    .where(eq(waMessages.id, id)).returning({ id: waMessages.id, conversationId: waMessages.conversationId, status: waMessages.status, errorMessage: waMessages.errorMessage });
  if (u) { const { emitInbox } = await import('../whatsapp-inbox.service.js'); emitInbox('wa:status:update', u); }
}

async function sendOne(l: WaLine, job: any): Promise<void> {
  const db = getDB(); if (!db) return;
  const gwc = clientFor(l);
  const c: OutboxContent = job.content;
  const idem = `mafia-${job.message_id}`;
  let wamid: string | null;
  if (c.kind === 'image' && c.imagePath) {
    const abs = path.resolve(c.imagePath);
    if (!abs.startsWith(path.resolve('uploads')) || !fs.existsSync(abs)) throw Object.assign(new Error('ملفّ الصورة غير موجود'), { fatal: true });
    const base64 = (await fs.promises.readFile(abs)).toString('base64');
    const mimetype = /\.png$/i.test(abs) ? 'image/png' : 'image/jpeg';
    wamid = await gwc.send('image', { chatId: c.chatId, base64, mimetype, ...(c.caption ? { caption: c.caption } : {}) }, idem);
  } else if (c.kind === 'video' && c.videoPath) {
    const abs = path.resolve(c.videoPath);
    if (!abs.startsWith(path.resolve('uploads')) || !fs.existsSync(abs)) throw Object.assign(new Error('ملفّ الفيديو غير موجود'), { fatal: true });
    const base64 = (await fs.promises.readFile(abs)).toString('base64');
    wamid = await gwc.send('video', { chatId: c.chatId, base64, mimetype: 'video/mp4', ...(c.caption ? { caption: c.caption } : {}) }, idem);
  } else if (c.kind === 'location' && c.location) {
    wamid = await gwc.send('location', { chatId: c.chatId, ...c.location }, idem);
  } else if (c.kind === 'poll' && c.pollOptions?.length) {
    // 📊 النصّ الطويل أوّلاً (مفتاح منع التكرار خاصّ به فلا يُعاد عند إعادة المحاولة)، ثمّ الاستفتاء
    if (c.pollPre) await gwc.send('text', { chatId: c.chatId, text: c.pollPre }, `${idem}-pre`);
    try {
      wamid = await gwc.send('poll', { chatId: c.chatId, name: c.pollName || 'اختار:', options: c.pollOptions, allowMultipleAnswers: !!c.pollMulti }, idem);
    } catch (e: any) {
      // رفضت البوّابة الاستفتاء ⟵ القائمة المرقّمة نفسها، كي لا يبقى العميل بلا خيارات
      if (!(e instanceof gw.GatewayError) || e.status < 400 || e.status >= 500) throw e;
      console.warn('⚠️ WA poll refused — numbered fallback:', e.message);
      wamid = await gwc.send('text', { chatId: c.chatId, text: c.fallbackText || c.pollName || '' }, `${idem}-num`);
      if (c.menu) delete c.menu.labels;
    }
  } else {
    wamid = await gwc.send('text', { chatId: c.chatId, text: c.text || '' }, idem);
  }

  // ردٌّ على وارد: علّم المحادثة مقروءة (✓✓ زرقاء عند العميل) — كما يفعل موظّفٌ على الهاتف
  if (job.lane === 'reply') void gwc.markRead(c.chatId);
  if (c.menu && c.menuKey) await saveMenu(c.menuKey, c.menu as any, wamid);

  await db.execute(sql`DELETE FROM wa_outbox WHERE message_id = ${job.message_id}`);
  const [row] = await db.select({ payload: waMessages.payload, status: waMessages.status }).from(waMessages).where(eq(waMessages.id, job.message_id)).limit(1);
  const payload = { ...((row?.payload as any) || {}), _sentAt: new Date().toISOString() };
  const status = row && ['delivered', 'read'].includes(String(row.status)) ? row.status : 'sent';
  const [u] = await db.update(waMessages).set({ wamid: wamid || null, status, payload } as any)
    .where(eq(waMessages.id, job.message_id))
    .returning();
  if (u) {
    const { emitInbox } = await import('../whatsapp-inbox.service.js');
    emitInbox('wa:status:update', { id: u.id, conversationId: u.conversationId, status: u.status, errorMessage: u.errorMessage, createdAt: u.createdAt });
    // خرجت فعلاً ⟵ الآن صارت «آخر رسالة» في المحادثة، والوارد يقدّمها ويخرجها من شريط الطابور
    const [cv] = await db.update(waConversations).set({
      lastMessageAt: sql`GREATEST(${waConversations.lastMessageAt}, ${u.createdAt})`,
      lastMessagePreview: String(u.body || '').slice(0, 120), updatedAt: new Date(),
    } as any).where(eq(waConversations.id, u.conversationId)).returning();
    if (cv) emitInbox('wa:message:new', { conversation: cv, message: u });
    // 👨‍👩‍👦 آخر صادرٍ من هذا الخطّ لهذه المحادثة
    if (l.id !== LEGACY_LINE_ID) {
      await db.execute(sql`INSERT INTO wa_conv_lines (conversation_id, line_id, last_outbound_at) VALUES (${u.conversationId}, ${l.id}, NOW())
        ON CONFLICT (conversation_id, line_id) DO UPDATE SET last_outbound_at = NOW()`).catch(() => {});
    }
  }
  if (wamid) { const { flushPendingAcks } = await import('./web.inbound.js'); await flushPendingAcks(wamid); }
  // 📇 أوّل صادرٍ نجح ⟵ خيطٌ قائم (لم يعُد بارداً) — بالرقم المحلّيّ من معرّف المحادثة،
  //    ولمعرّف ‏@lid من رقم المحادثة نفسها (لا من أرقام المعرّف المستعار). سجلّ الجهات للخطّ الأوّل وحده.
  if (isHomeLine(l)) try {
    const { localFromChatId } = await import('./number-check.js');
    let local = localFromChatId(c.chatId);
    if (!local && u?.conversationId) {
      const r: any = await db.execute(sql`SELECT phone FROM wa_conversations WHERE id = ${u.conversationId} AND phone NOT LIKE 'lid:%' LIMIT 1`);
      local = (r?.rows ?? r)?.[0]?.phone || null;
    }
    if (local) { const { noteOutbound } = await import('./line-roster.js'); await noteOutbound(local, c.chatId); }
  } catch { /* تكميليّ */ }
  // 📤 رسالة حجزٍ من صفحة الحجوزات: «أُرسلت» تُضبط الآن — عند خروجها فعلاً لا عند النقر
  if ((payload as any).reservationId) {
    const { markReservationSent } = await import('../wa-outreach.service.js');
    await markReservationSent(Number((payload as any).reservationId), String((payload as any).staffName || ''));
  }
}

/** خطوة كلّ الخطوط بالتوازي — رسالةٌ واحدة لكلّ خطٍّ في الخطوة */
async function stepAll(): Promise<void> {
  await Promise.all(webLinesOrLegacy().map(l => step(l)));
}

async function step(l: WaLine): Promise<void> {
  const run = runOf(l.id);
  if (run.running) return;
  run.running = true;
  const nextAllowed = run.nextAllowed;
  try {
    const db = getDB();
    if (!db || !webConfigured(l.id)) return;
    // لا إرسال وجلسةٌ غير جاهزة أو مقفلة — الرسائل تنتظر (لا تفشل)
    if (channelSuspendedReason('web', l.id) || !isLineReady(l.id)) return;

    const s = transportSettings();
    const now = Date.now();
    const { bulkPausedUntil } = await import('./web.health.js');
    const mine = lineCond(l);
    const mineO = lineCond(l, 'o');
    // invoice بلا سقفٍ ولا فاصل — لا شرط عليه في الحلقة (قرار المالك 2026-10-30)
    const lanes: Lane[] = ['reply', 'invoice', 'timely', 'bulk'];
    for (const lane of lanes) {
      if (nextAllowed[lane] > now) continue;
      let coldJob = false;
      let jobSql = sql`SELECT * FROM wa_outbox WHERE lane = ${lane} AND ${mine} AND not_before <= NOW() AND (lease_until IS NULL OR lease_until < NOW()) ORDER BY priority ASC, message_id ASC LIMIT 1`;

      // 🛡️ حماية الرقم: الجماعيّ موقوف، وبعد ربطٍ جديد الردود فقط (رمز تأكيد الرقم مستثنى). الموجِّه يمنع دخولها
      //    الطابور أصلاً؛ هذا لما دخل قبل تفعيلها — ينتظر ولا يخرج.
      const otpOnly = sql`SELECT o.* FROM wa_outbox o JOIN wa_messages m ON m.id = o.message_id
            WHERE o.lane = 'invoice' AND ${mineO} AND o.not_before <= NOW() AND (o.lease_until IS NULL OR o.lease_until < NOW()) AND m.payload->>'phoneOtp' = 'true'
            ORDER BY o.priority ASC, o.message_id ASC LIMIT 1`;
      if (lane === 'bulk' && webLaneBlockedReason('bulk', {}, l.id)) continue;
      if ((lane === 'timely' || lane === 'invoice') && (replyOnlyUntil(l.id) || webLaneBlockedReason(lane, {}, l.id))) {
        // 💬 أيّام «الردود فقط» و«الحضانة» (لا الحجز اليدويّ ولا غيرهما): يخرج ما كان لمن راسل هذا الخطّ خلال ٢٤ ساعة —
        //    تثبيت حجزٍ طلبه للتوّ أو فاتورةٌ سأل عنها امتدادٌ للحديث (الموجّه يسمح به؛ كان ينتظر هنا حتّى يكبر الرقم).
        //    الحضانة أُضيفت 2026-12-14 (قرار المالك) — الحكم كلّه في webLaneBlockedReason بـrecentInbound، لا يُكرَّر هنا
        const warmOnly = !webLaneBlockedReason(lane, { recentInbound: true }, l.id);
        if (warmOnly) jobSql = warmLaneJob(lane, l, mineO);
        else if (lane === 'timely') continue;
        else jobSql = otpOnly;
      }
      // 🕘 ساعات الخدمة: المقيّد بوقت والفواتير بعد ٠٠:١٥ تنتظر الصباح (رمز التأكيد يخرج دائماً — صاحبه ينتظره الآن)
      if ((lane === 'timely' || lane === 'invoice') && serviceWindowDelayMs() > 0) {
        if (lane === 'timely') { nextAllowed.timely = now + Math.min(serviceWindowDelayMs(), 10 * 60e3); continue; }
        jobSql = otpOnly;
      }

      if (lane === 'bulk') {
        if (bulkPausedUntil(l.id) > now) continue;
        const wait = bulkWindowDelayMs();
        if (wait > 0) { nextAllowed.bulk = now + Math.min(wait, 10 * 60e3); continue; }
        const counts = await bulkCounts(l);
        // سقف الساعة: يمنع إرسال اليوم كلّه في ساعتين (طلب المالك 2026-10-20)
        if (counts.lastHour >= s.bulk.hourlyCap) { nextAllowed.bulk = now + 5 * 60e3; continue; }
        // السقف اليوميّ الفعليّ = الأصغر بين المضبوط وتدرّج تسخين الجلسة (إلّا إن أُعفي الدافئ منه) وسقف المرحلة
        const dayCap = bulkDayCap(l);
        if (counts.today >= dayCap) { nextAllowed.bulk = now + 30 * 60e3; continue; }
        // سقف البارد منفصلٌ وأصغر: أوّل رسالةٍ منّا لأشخاصٍ جدد أخطر ما يُحظر عليه الرقم
        // 👨‍👩‍👦 في العيلة لا بثّ لبارد أصلاً (الموجِّه يمنعه) — السقف صفر احتياطاً
        const coldCap = s.mode === 'family' ? 0 : s.warmup.enabled ? Math.min(s.cold.dailyCap, warmupCap(l, s.warmup.coldSchedule)) : s.cold.dailyCap;
        const coldFull = counts.coldToday >= coldCap;
        // نفضّل الدافئ (من راسلنا) أوّلاً؛ والبارد يُؤخَّر لغدٍ إن امتلأ سقفه
        if (coldFull) {
          jobSql = sql`SELECT * FROM wa_outbox WHERE lane = 'bulk' AND ${mine} AND cold = false AND not_before <= NOW() AND (lease_until IS NULL OR lease_until < NOW()) ORDER BY priority ASC, message_id ASC LIMIT 1`;
        } else {
          jobSql = sql`SELECT * FROM wa_outbox WHERE lane = 'bulk' AND ${mine} AND not_before <= NOW() AND (lease_until IS NULL OR lease_until < NOW()) ORDER BY cold ASC, priority ASC, message_id ASC LIMIT 1`;
        }
      }
      if (lane === 'timely' || lane === 'invoice') {
        const conds: ReturnType<typeof sql>[] = [];
        if (jobSql === otpOnly) conds.push(sql`m.payload->>'phoneOtp' = 'true'`);
        if (lane === 'timely') {
          // 📨 سقفان في المسار نفسه: الخدمة (تذكيرات وتنبيهات) ورسائل تثبيت الحجز — امتلاء أحدهما لا يوقف الآخر
          const serviceFull = (await sentToday(l, 'timely', 'service')) >= s.timely.serviceDailyCap;
          const confirmFull = (await sentToday(l, 'timely', 'confirm')) >= s.timely.confirmDailyCap;
          if (serviceFull && confirmFull) { nextAllowed.timely = now + 15 * 60e3; continue; }
          if (serviceFull) conds.push(sql`m.payload->>'kind' = ${CONFIRM_KIND}`);
          if (confirmFull) conds.push(sql`COALESCE(m.payload->>'kind', '') <> ${CONFIRM_KIND}`);
        }
        // 🌱 العيلة: «البديل» (خطٌّ راسله وليس أساسيّه) بسقف مرحلته، والبارد المحدود بسقفه — ما زاد ينتظر الغد
        //    (وما يحمل expiresAt يسقط حين يفوت وقته). الأساسيّ وفترة الانتقال بسقوف الخدمة أعلاه كما اليوم.
        if (s.mode === 'family' && l.id !== LEGACY_LINE_ID) {
          const st = await import('./stages.js');
          if (st.failoverRoom(l.id) <= 0) conds.push(sql`COALESCE(m.payload->>'_route', '') <> 'warm'`);
          if (st.coldRoom(l.id) <= 0) conds.push(sql`COALESCE(m.payload->>'_route', '') <> 'cold'`);
        }
        if (conds.length) {
          jobSql = sql`SELECT o.* FROM wa_outbox o JOIN wa_messages m ON m.id = o.message_id
            WHERE o.lane = ${lane} AND ${mineO} AND o.not_before <= NOW() AND (o.lease_until IS NULL OR o.lease_until < NOW()) AND ${sql.join(conds, sql` AND `)}
            ORDER BY o.priority ASC, o.message_id ASC LIMIT 1`;
        }
      }

      const r: any = await db.execute(jobSql);
      const job = (r?.rows ?? r ?? [])[0];
      if (!job) {
        // لا دافئ متاحٌ والبارد ممتلئ ⟵ البارد المتبقّي ينتظر سقف الغد (الاستعلام نفسه يستبعده ما دام ممتلئاً).
        // 🔴 كانت ٣٠ دقيقة تحبس المسار كلّه: رسالةٌ دافئة تدخل بعدها تنتظر نصف ساعة خلف باردٍ لن يخرج اليوم
        //    (2026-12-02: تجربة تقييم البنجو علقت ٣٠ دقيقة بعد إعادة التشغيل). إعادة فحصٍ كلّ دقيقة رخيصة.
        if (lane === 'bulk') { const w = await db.execute(sql`SELECT 1 FROM wa_outbox WHERE lane='bulk' AND ${mine} AND cold=true LIMIT 1`); if ((w as any)?.rows?.length ?? (w as any)?.length) nextAllowed.bulk = now + 60e3; }
        continue;
      }
      coldJob = !!job.cold;
      // ⏳ فات وقتها وهي تنتظر ساعات الخدمة (تذكير لعبةٍ مضت) ⟵ لا تخرج متأخّرة
      const expAt = job.content?.expiresAt ? Date.parse(String(job.content.expiresAt)) : NaN;
      if (Number.isFinite(expAt) && expAt <= Date.now()) {
        await finalizeFailure(job.message_id, lane === 'bulk' ? EXPIRED_BULK : 'فات وقتها قبل أن تفتح ساعات الإرسال — لم تُرسل');
        break;
      }
      // 🔒 حجزٌ ذرّيّ: عاملٌ آخر سبق إليه ⟵ لا يُرسل مرّتين (كان التحديث بلا شرط والاختيار لا ينظر للحجز)
      const claimed: any = await db.execute(sql`UPDATE wa_outbox SET lease_until = NOW() + INTERVAL '2 minutes', attempts = attempts + 1
        WHERE message_id = ${job.message_id} AND (lease_until IS NULL OR lease_until < NOW()) RETURNING message_id`);
      if (!(claimed?.rows ?? claimed ?? []).length) continue;
      // ⏱️ وقت الرسالة = لحظة خروجها لا لحظة دخولها الطابور: الجماعيّ ينتظر ساعاتٍ وأيّاماً (التسخين)، ووقتُ
      //    الدخول كان يضعها في الخيط قبل ردودٍ وصلت بعدها، ويخرجها من نافذة مطابقة الصدى (٣ دقائق)
      await db.update(waMessages).set({ status: 'sending', createdAt: sql`NOW()` } as any).where(and(eq(waMessages.id, job.message_id), eq(waMessages.status, 'queued')));
      try {
        await sendOne(l, job);
        if (s.mode === 'family' && l.id !== LEGACY_LINE_ID) {
          const route = await db.execute(sql`SELECT payload->>'_route' AS r FROM wa_messages WHERE id = ${job.message_id}`);
          const rv = ((route as any)?.rows ?? route ?? [])[0]?.r;
          if (rv === 'cold' || rv === 'warm') { const st = await import('./stages.js'); rv === 'cold' ? st.noteColdSent(l.id) : st.noteFailoverSent(l.id); }
        }
        if (lane === 'timely') nextAllowed.timely = Date.now() + rand(s.timely.gapMinSec, s.timely.gapMaxSec) * 1000;
        if (lane === 'bulk') {
          // البارد تباعدُه أوسع؛ وبعد كلّ عددٍ من الرسائل استراحةٌ بشريّة أطول
          const base = coldJob ? rand(s.cold.gapMinSec, s.cold.gapMaxSec) : rand(s.bulk.gapMinSec, s.bulk.gapMaxSec);
          let gap = base;
          if (s.longPause.everyN > 0 && ++run.bulkSinceLongPause >= s.longPause.everyN) {
            run.bulkSinceLongPause = 0;
            gap += s.longPause.seconds * (0.7 + Math.random() * 0.6);
          }
          nextAllowed.bulk = Date.now() + gap * 1000;
        }
        // ردٌّ حيٌّ خرج ⟵ أخّر البثّ قليلاً فوقه (أقلّ شبهاً بالبوت)
        if (lane === 'reply') nextAllowed.bulk = Math.max(nextAllowed.bulk, Date.now() + 20_000);
      } catch (e: any) {
        const ge = e as gw.GatewayError;
        if (ge?.status === 429) {
          // البوّابة نفسها قالت «تمهّل» — لا تُحسب محاولة. الجماعيّ يحترم مهلتها (حتّى ٦ ساعات)؛ أمّا الردود
          // والمقيّد بوقت فلا يُحبسان ساعاتٍ خلف حدٍّ استهلكه البثّ — العميل ينتظر جواباً: إعادةٌ خلال دقيقتين
          const asked = Math.max(60, Number(ge.body?.retryAfterSeconds) || 300);
          const after = lane === 'bulk' ? Math.min(6 * 3600, asked) : Math.min(120, asked);
          await db.execute(sql`UPDATE wa_outbox SET attempts = GREATEST(attempts - 1, 0), lease_until = NULL, not_before = NOW() + (${after} * INTERVAL '1 second'), last_error = ${String(ge.message).slice(0, 300)} WHERE message_id = ${job.message_id}`);
          nextAllowed[lane] = Date.now() + after * 1000;
          // حاكم البوّابة يردّ code=SEND_PACING_LIMITED بلا اسم القاعدة — تُعرف من نصّه
          const gm = String(ge.body?.message || ge.message || '');
          const rule = /new (conversation|contact)/i.test(gm) ? 'cold_daily_cap' : /daily send allowance/i.test(gm) ? 'daily_cap' : /breaker|circuit|consecutive/i.test(gm) ? 'breaker' : String(ge.body?.code || 'gateway');
          run.lastRefusal[lane] = { at: Date.now(), rule, reason: String(ge.body?.reason || ge.message || '').slice(0, 300), resumeAt: nextAllowed[lane] };
          console.warn(`🚦 WA gateway[${l.code}] refused ${lane}: ${rule} — retry in ${after}s`);
        } else if (e?.fatal || (ge?.status >= 400 && ge?.status < 500 && ge?.status !== 408 && ge?.status !== 409)) {
          // 🔎 «لا يمكن الوصول للمستلم» ⟵ الرقم بلا واتساب: يُسجَّل فتستبعده المعاينات القادمة
          const notOnWa = ge?.status === 400 && /could not resolve the recipient|not on WhatsApp/i.test(String(e?.message || ''));
          if (notOnWa) {
            const { recordCheck, localFromChatId } = await import('./number-check.js');
            const local = localFromChatId(job.content?.chatId);
            if (local) await recordCheck(local, false);
          }
          await finalizeFailure(job.message_id, notOnWa ? 'الرقم ليس على واتساب' : `${ge?.status ? `HTTP ${ge.status} — ` : ''}${e?.message || 'فشل'}`);
        } else if ((job.attempts + 1) >= MAX_ATTEMPTS) {
          await finalizeFailure(job.message_id, `تعذّر الإرسال بعد ${MAX_ATTEMPTS} محاولات: ${e?.message || ''}`);
        } else {
          await db.execute(sql`UPDATE wa_outbox SET lease_until = NULL, not_before = NOW() + (${(job.attempts + 1) * 30} * INTERVAL '1 second'), last_error = ${String(e?.message || '').slice(0, 300)} WHERE message_id = ${job.message_id}`);
        }
        await db.update(waMessages).set({ status: 'queued' } as any).where(and(eq(waMessages.id, job.message_id), eq(waMessages.status, 'sending')));
      }
      break;   // رسالةٌ واحدة لكلّ خطوة — الخطوة التالية بعد ثانية
    }
  } catch (e: any) {
    console.warn(`⚠️ WA web outbox[${l.code}]:`, e?.message);
  } finally {
    run.running = false;
  }
}

export function startWebOutbox(): void {
  if (timer || !webConfigured()) return;
  workerOn = true;
  // تدرّج التسخين يُحسب من عمر ربط جلسة كلّ خطّ (web.health) — يُربط هنا لتفادي الاستيراد الدائريّ
  import('./web.health.js').then(m => bindWebSessionAge(m.webSessionAgeDays)).catch(() => {});
  // ⏱ الدفعات «يُرسَل» تُحدَّث كلّ دقيقة وتُغلق متى فرغ طابورها
  const rec = setInterval(() => {
    // ⏳ ب١: ما فاتت صلاحيّته يسقط أوّلاً، فتُغلق الدفعة التي لم يبقَ فيها غيره
    void expireStaleBulk().catch(() => 0)
      .then(() => failoverDownLines()).catch(() => {})
      .then(() => import('../whatsapp-broadcast.service.js')).then(m => m.reconcileSendingBatches()).catch(() => {});
  }, 60_000);
  rec.unref?.();
  timer = setInterval(() => { void stepAll(); }, 1000);
  timer.unref?.();
  console.log(`📤 WA web outbox worker started (${webLinesOrLegacy().map(l => l.code).join(', ')})`);
}

/** إحصاء طابور الخطّ (الأوّل إن لم يُحدَّد) وسقوفه للواجهة */
export async function outboxStats(lineId?: number | null): Promise<any> {
  const l = resolveWebLine(lineId);
  const db = getDB();
  const queued: Record<Lane, number> = { reply: 0, invoice: 0, timely: 0, bulk: 0 };
  let coldQueued = 0;
  if (!l) return { queued: { ...queued, coldBulk: 0 }, sentToday: {}, sentLastHour: 0, caps: {}, warmup: {}, guard: {}, next: {} };
  const run = runOf(l.id);
  if (db) {
    const r: any = await db.execute(sql`SELECT lane, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE cold)::int AS c FROM wa_outbox WHERE ${lineCond(l)} GROUP BY lane`);
    for (const x of (r?.rows ?? r ?? [])) { if (x.lane in queued) queued[x.lane as Lane] = Number(x.n); if (x.lane === 'bulk') coldQueued = Number(x.c || 0); }
  }
  const s = transportSettings();
  const [bc, t, cf, rp] = await Promise.all([bulkCounts(l), sentToday(l, 'timely', 'service'), sentToday(l, 'timely', 'confirm'), sentToday(l, 'reply')]);
  const iso = (n: number) => (n > Date.now() ? new Date(n).toISOString() : null);
  const age = webSessionAge(l.id);
  const dayCap = bulkDayCap(l);
  const coldCap = s.warmup.enabled ? Math.min(s.cold.dailyCap, warmupCap(l, s.warmup.coldSchedule)) : s.cold.dailyCap;
  return {
    lineId: l.id, lineCode: l.code, persona: { name: l.persona.name, emoji: l.persona.emoji, color: l.persona.color },
    queued: { ...queued, coldBulk: coldQueued },
    sentToday: { reply: rp, timely: t, confirm: cf, bulk: bc.today, coldBulk: bc.coldToday },
    sentLastHour: bc.lastHour,
    caps: { bulkDaily: Number.isFinite(dayCap) ? dayCap : null, coldDaily: Number.isFinite(coldCap) ? coldCap : null, bulkHourly: s.bulk.hourlyCap },
    warmup: { enabled: s.warmup.enabled, ageDays: Number.isFinite(age) ? age : null, linked: Number.isFinite(age) },
    guard: { webBulk: s.guard.webBulk, service: `${s.guard.serviceFrom}–${s.guard.serviceTo}`, serviceOpen: serviceWindowDelayMs() === 0, replyOnlyUntil: iso(replyOnlyUntil(l.id)) },
    next: { reply: null, invoice: null, timely: iso(run.nextAllowed.timely), bulk: iso(run.nextAllowed.bulk) },
  };
}
/** 👨‍👩‍👦 إحصاء كلّ الخطوط */
export async function outboxStatsAll(): Promise<any[]> {
  const out: any[] = [];
  for (const l of webLinesOrLegacy()) out.push(await outboxStats(l.id));
  return out;
}

/**
 * ▶ استئناف الجماعيّ الآن (زرّ في حالة البثّ): يمسح انتظاراً فرضته البوّابة أو تأجيلاً معلّقاً في الذاكرة، ويفكّ
 * الصفوف المؤجَّلة برفض البوّابة. لا يتجاوز قيودنا (الساعات/السقوف/التباعد تُفحص في الخطوة التالية كالعادة)،
 * ولا يمسّ المحتجَز يدويّاً (HELD) ولا صفوفاً أجّلها غير البوّابة. بلا خطّ: كلّ الخطوط.
 */
export async function resumeBulkNow(lineId?: number | null): Promise<{ released: number }> {
  // (يُستدعى من مسارات الخادم — العامل يعمل هناك)
  const targets = lineId != null ? [resolveWebLine(lineId)].filter(Boolean) as WaLine[] : webLinesOrLegacy();
  let released = 0;
  const db = getDB();
  for (const l of targets) {
    const run = runOf(l.id);
    run.nextAllowed.bulk = 0;
    delete run.lastRefusal.bulk;
    if (db) {
      const r: any = await db.execute(sql`UPDATE wa_outbox SET not_before = NOW(), last_error = ''
        WHERE lane = 'bulk' AND ${lineCond(l)} AND not_before > NOW() AND last_error NOT LIKE 'HELD%'
          AND (last_error ILIKE '%allowance%' OR last_error ILIKE '%Too Many%' OR last_error ILIKE '%pacing%')
        RETURNING message_id`);
      released += (r?.rows ?? r ?? []).length;
    }
  }
  kick();
  return { released };
}

/** إيقاف دفعةٍ جماعيّة: حذف ما لم يُرسل بعد من صفوفها */
// ══════════════════════════════════════════════════════
// 🔀 ب٣: تعطّل رقمٌ وسط البثّ ⟵ رسائله لمن راسل رقماً آخر تنتقل إليه بنسخته (صوته)، ومن راسله وحده ينتظر
//    عودته حتّى صلاحيّة البثّ. تلقائيّ بعد ١٠ دقائق من الانقطاع (لا يطارد انقطاعاً عابراً)، ويدويّ من شريط البثّ.
//    لا ينقل رسالةً بلا نسخةٍ للرقم البديل: تحيّة رقمٍ وختامه لا يخرجان من رقمٍ آخر.
// ══════════════════════════════════════════════════════
export const FAILOVER_AFTER_MS = 10 * 60e3;
const downSince = new Map<number, number>();

/** أهداف النقل: أرقام العيلة المفتوحة للبثّ، المتّصلة، غير المقفلة — عدا الرقم المتعطّل */
async function failoverTargets(fromId: number): Promise<number[]> {
  const { bulkLineIds } = await import('./router.js');
  return bulkLineIds().web.filter(id => id !== fromId && isLineReady(id) && !channelSuspendedReason('web', id) && !webLaneBlockedReason('bulk', {}, id));
}

export async function moveBulkOff(fromId: number, o: { broadcastId?: number | null } = {}): Promise<{ moved: number; waiting: number }> {
  const db = getDB(); if (!db) return { moved: 0, waiting: 0 };
  const from = lineById(fromId);
  if (!from || from.kind !== 'web') return { moved: 0, waiting: 0 };
  const targets = await failoverTargets(from.id);
  const { loadOf, noteBulkAssigned } = await import('./router.js');
  const r: any = await db.execute(sql`SELECT o.message_id, o.content, m.conversation_id,
      ARRAY(SELECT w.line_id FROM wa_conv_lines w WHERE w.conversation_id = m.conversation_id AND w.first_inbound_at IS NOT NULL) AS warm
    FROM wa_outbox o JOIN wa_messages m ON m.id = o.message_id
   WHERE o.lane = 'bulk' AND o.line_id = ${from.id} AND (o.lease_until IS NULL OR o.lease_until < NOW())
     ${o.broadcastId ? sql`AND m.payload->>'broadcastId' = ${String(o.broadcastId)}` : sql``}
   ORDER BY o.message_id LIMIT 2000`);
  let moved = 0, waiting = 0;
  for (const row of (r?.rows ?? r ?? []) as any[]) {
    const c: OutboxContent = row.content || {};
    const warm = (Array.isArray(row.warm) ? row.warm : []).map(Number).filter((id: number) => targets.includes(id));
    const opts = warm.map((id: number) => ({ id, l: lineById(id) })).filter((x: any) => x.l && c.voices?.[x.l.code]);
    if (!opts.length) { waiting++; continue; }
    opts.sort((a: any, b: any) => loadOf(a.id) - loadOf(b.id));
    const to = opts[0].l as WaLine;
    const v = String(c.voices![to.code]);
    const next: OutboxContent = { ...c, ...(c.kind === 'text' ? { text: v } : { caption: v.slice(0, WA_CAPTION_MAX) }) };
    const u: any = await db.execute(sql`UPDATE wa_outbox SET line_id = ${to.id}, content = ${JSON.stringify(next)}::jsonb, not_before = NOW(), cold = false
      WHERE message_id = ${row.message_id} AND line_id = ${from.id} AND (lease_until IS NULL OR lease_until < NOW()) RETURNING message_id`);
    if (!((u?.rows ?? u ?? []).length)) continue;
    await db.execute(sql`UPDATE wa_messages SET line_id = ${to.id}, body = ${v.slice(0, 4000)},
        payload = COALESCE(payload, '{}'::jsonb) || ${JSON.stringify({ _rendered: v, _route: 'warm', _movedFrom: from.code, voice: to.code })}::jsonb
      WHERE id = ${row.message_id}`).catch(() => {});
    noteBulkAssigned(to.id);
    moved++;
  }
  if (moved) kick();
  return { moved, waiting };
}

/** كلّ دقيقة: رقمٌ منقطعٌ منذ ١٠ دقائق وفي طابوره بثّ ⟵ انقل */
export async function failoverDownLines(now = Date.now()): Promise<void> {
  if (transportSettings().mode !== 'family') return;
  for (const l of webLines()) {
    if (isLineReady(l.id)) { downSince.delete(l.id); continue; }
    const since = downSince.get(l.id);
    if (since == null) { downSince.set(l.id, now); continue; }
    if (now - since < FAILOVER_AFTER_MS) continue;
    const r = await moveBulkOff(l.id).catch(() => ({ moved: 0, waiting: 0 }));
    if (r.moved) console.log(`🔀 WA failover: ${l.code} down ${Math.round((now - since) / 60e3)}m — moved ${r.moved}, waiting ${r.waiting}`);
  }
}
export const __failoverTest = { downSince };

export async function cancelQueued(messageIds: number[]): Promise<number> {
  const db = getDB(); if (!db || !messageIds.length) return 0;
  const r: any = await db.execute(sql`DELETE FROM wa_outbox WHERE message_id IN (${sql.join(messageIds.map(i => sql`${i}`), sql`, `)}) RETURNING message_id`);
  const ids = (r?.rows ?? r ?? []).map((x: any) => Number(x.message_id));
  if (ids.length) await db.execute(sql`UPDATE wa_messages SET status = 'failed', error_message = 'أُلغي قبل الإرسال' WHERE id IN (${sql.join(ids.map((i: number) => sql`${i}`), sql`, `)})`);
  return ids.length;
}
