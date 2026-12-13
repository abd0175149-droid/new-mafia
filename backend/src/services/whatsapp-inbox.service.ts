// ══════════════════════════════════════════════════════
// 💬 WhatsApp Inbox Service — قلب مركز المحادثات
// ══════════════════════════════════════════════════════
// المسؤوليات:
//   • استقبال أحداث webhook (رسائل واردة + حالات تسليم) وتخزينها
//   • الربط التلقائي بالعملاء (players) عبر توحيد الأرقام
//   • أنبوب الإرسال الموحّد (موظف / بوت / نظام) عبر Cloud API
//   • البث اللحظي لغرفة wa:inbox + إشعارات push للأدمنية (عبر تطبيق اللاعب)
//   • تمرير الرسائل للبوت (n8n) عندما يكون مفعّلاً وغير موقوف مؤقتاً
//
// قاعدة ذهبية: الهاتف داخل قاعدة البيانات دائماً بصيغة 07XXXXXXXX،
// والتحويل إلى 962... يتم فقط عند حدود Cloud API.

import { eq, sql, inArray } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { env } from '../config/env.js';
import { waConversations, waMessages, waOptouts, staff, reservations } from '../schemas/admin.schema.js';
import { players } from '../schemas/player.schema.js';
import { normalizeLocalPhone, toWaPhone, samePhone, normalizeAnyPhone, isMissingName } from '../utils/phone.util.js';
import { sendPushToPlayers } from './fcm.service.js';

import { WA_CAPTION_MAX as CLOUD_CAPTION_MAX, uploadCloudMedia, cloudConfigured, sendCloud } from './wa-transport/cloud.transport.js';
import {
  suspendSending as _suspend, resumeSending as _resume, loadSendingSuspension as _load,
  sendingSuspendedReason as _reason,
} from './wa-transport/locks.js';
import { pickChannel, cloudWindowOpen, webConfigured, isWebReady, webLaneBlockedReason } from './wa-transport/router.js';
import { transportSettings } from './wa-transport/settings.js';
import type { Channel, Lane, ConvLineWarmth, PickResult } from './wa-transport/types.js';
import { cloudLine, resolveWebLine, lineById, LEGACY_LINE_ID } from './wa-transport/lines.js';
import { personaOfLine, wrapForPersona } from './wa-transport/persona.js';
export { isUnreachable } from './wa-transport/types.js';

/** حدّ ميتا لتعليق الصورة (حرفاً) — يُتحقّق منه عند المعاينة وعند الإرسال */
export const WA_CAPTION_MAX = CLOUD_CAPTION_MAX;

// مدة إيقاف البوت المؤقت بعد رد بشري (قرار المالك: 30 دقيقة)
export const BOT_PAUSE_AFTER_HUMAN_MS = 30 * 60 * 1000;

// ── تفعيل الميزة: أيّ قناةٍ مهيّأة ───────────────────
export function waEnabled(): boolean {
  return cloudConfigured() || webConfigured();
}

// ── بث لحظي لغرفة الإنبوكس (أدمن فقط — الانضمام في index.ts) ──
export function emitInbox(event: string, payload: any) {
  try {
    const io = (global as any).io;
    if (io) io.to('wa:inbox').emit(event, payload);
  } catch { /* البث ليس حرجاً */ }
}

// 🖼️ رفعُ صورةٍ إلى مكتبة وسائط ميتا — انتقل إلى wa-transport/cloud.transport.ts
export const uploadWaMedia = uploadCloudMedia;

// ══════════════════════════════════════════════════════
// المحادثات: إيجاد/إنشاء + ربط اللاعب
// ══════════════════════════════════════════════════════

/**
 * اللاعب صاحب الرقم — بعد التوحيد لا بمطابقة النصّ: أرقام لاعبين مخزّنة بأرقامٍ عربيّة-هنديّة (٠٧٨…)، أو
 * «+962 7 …» بمسافات وعلامات اتّجاه، أو بلا صفر — كانت لا تُطابق أبداً فتبقى محادثاتهم «غير مربوطة».
 * المطابقة التامّة أوّلاً (الغالب)، ثمّ مرشّحون بآخر ٩ أرقام يُحسم كلٌّ منهم بالتوحيد نفسه.
 */
export async function findPlayerByPhone(db: any, phone: string) {
  const [p] = await db
    .select({ id: players.id, name: players.name })
    .from(players)
    .where(eq(players.phone, phone))
    .limit(1);
  if (p) return p;
  const target = normalizeAnyPhone(phone)?.local;
  const last9 = String(target || '').replace(/\D/g, '').slice(-9);
  if (!target || last9.length < 9) return null;
  const r: any = await db.execute(sql`SELECT id, name, phone FROM players
    WHERE deleted_at IS NULL
      AND regexp_replace(translate(COALESCE(phone, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '[^0-9]', '', 'g') LIKE ${'%' + last9}
    LIMIT 5`);
  const hits = (r?.rows ?? r ?? []).filter((x: any) => normalizeAnyPhone(x.phone)?.local === target);
  return hits.length === 1 ? { id: Number(hits[0].id), name: hits[0].name } : null;   // تكرار ⟵ لا ربط تخميناً
}

export async function getOrCreateConversation(
  rawPhone: string,
  profileName?: string,
  opts: { channel?: Channel; webChatId?: string; phoneVerified?: boolean } = {},
) {
  const db = getDB();
  if (!db) throw new Error('DB unavailable');

  // الأردني يُطبَّع محلياً (07…) كما كان دائماً؛ غير الأردني يُخزَّن بصيغته الدولية.
  // قبل هذا كان أي رقم غير أردني يرمي استثناءً يبتلعه معالج الويبهوك، فتختفي
  // رسالة الزائر الخليجي أو السائح بلا أثر — لا تُخزَّن ولا تظهر ولا يردّ عليها أحد.
  //
  // 🕶️ الجلسة قد تُخفي الرقم خلف معرّف خصوصيّة (…@lid) لم يُحلّ بعد: يُخزَّن بمفتاح
  //    «lid:<digits>» مؤقّتاً، بلا ربطٍ بلاعب، وبـ phone_verified=false — فلا أداة أدمن
  //    ولا كتابة على حساب من محادثةٍ لا نعرف رقمها (web.inbound يدمجها عند الحلّ).
  let localPhone: string, waPhone: string, isJordanian: boolean;
  const isLidKey = /^lid:\d{5,20}$/.test(rawPhone);
  if (isLidKey) {
    localPhone = rawPhone; waPhone = ''; isJordanian = false;
  } else {
    const norm = normalizeAnyPhone(rawPhone);
    if (!norm) throw new Error(`رقم غير صالح: ${rawPhone}`);
    ({ local: localPhone, wa: waPhone, isJordanian } = norm);
  }
  const verified = isLidKey ? false : opts.phoneVerified !== false;

  const [existing] = await db
    .select()
    .from(waConversations)
    .where(eq(waConversations.phone, localPhone))
    .limit(1);

  if (existing) {
    // تحديثات خفيفة: ربط لاعب إن ظهر لاحقاً، أو اسم بروفايل إن كان فارغاً
    const patch: any = {};
    if (!existing.playerId && verified) {
      const player = await findPlayerByPhone(db, localPhone);
      if (player) {
        patch.playerId = player.id;
        if (!existing.displayName) patch.displayName = player.name;
      }
    }
    // اسمٌ حقيقيّ يحلّ محلّ الفراغ أو الرقم المنسّق — ولا يُكتب رقمٌ اسماً
    if (!isMissingName(profileName) && isMissingName(existing.displayName)) patch.displayName = profileName;
    if (opts.channel === 'web' && opts.webChatId && existing.webChatId !== opts.webChatId) patch.webChatId = opts.webChatId;
    if (Object.keys(patch).length > 0) {
      patch.updatedAt = new Date();
      const [updated] = await db
        .update(waConversations)
        .set(patch)
        .where(eq(waConversations.id, existing.id))
        .returning();
      return updated;
    }
    return existing;
  }

  // إنشاء جديد — مع مطابقة اللاعب فوراً (اللاعبون يُخزَّنون بأرقام محلية، فلا معنى
  // للبحث عن رقم أجنبي: يربط نفسه لاحقاً برمز تحقق عبر request_account_link)
  const player = verified ? await findPlayerByPhone(db, localPhone) : null;
  // 📇 رقم الأعمال فيه محادثات قديمة لموردين ومعارف (استيراد التاريخ يعلّمهم في wa_web_known):
  //    من كان «معروفاً وليس لاعباً» تُفتح محادثته والبوت مطفأ — الأدمن يفعّله بضغطة إن شاء.
  //    ومفتاح «القنوات» webBotKnown يلغي ذلك: هم عملاء مهتمّون — تُفتح والبوت يعمل.
  let knownNonPlayer = false;
  if (opts.channel === 'web' && !player && !transportSettings().webBotKnown) {
    const r: any = await db.execute(sql`SELECT 1 FROM wa_web_known WHERE phone = ${localPhone} LIMIT 1`).catch(() => null);
    knownNonPlayer = !!(r?.rows ?? r ?? [])[0];
  }
  await db
    .insert(waConversations)
    .values({
      phone: localPhone,
      waPhone,
      playerId: player?.id || null,
      displayName: player?.name || (isMissingName(profileName) ? '' : profileName) || '',
      ...(knownNonPlayer ? { botEnabled: false } : {}),
      channel: opts.channel || 'cloud',
      webChatId: opts.channel === 'web' ? (opts.webChatId || null) : null,
      phoneVerified: verified,
    } as any)
    .onConflictDoNothing({ target: waConversations.phone });

  const [conv] = await db
    .select()
    .from(waConversations)
    .where(eq(waConversations.phone, localPhone))
    .limit(1);
  return conv;
}

// ── هل البوت نشط لهذه المحادثة الآن؟ ─────────────────
export function isBotActive(conv: { botEnabled: boolean; botPausedUntil: Date | null }): boolean {
  if (!conv.botEnabled) return false;
  if (conv.botPausedUntil && new Date(conv.botPausedUntil).getTime() > Date.now()) return false;
  return true;
}

// ── هل يمكن مراسلة هذه المحادثة الآن؟ ─────────────────
// كانت «نافذة الـ24 ساعة» وحدها. صارت تسأل الموجِّه: على ميتا النافذةُ قيدٌ تفرضه ميتا،
// وعلى رقم الأعمال (الجلسة) لا قيد ولا شرط (قرار المالك 2026-10-20).
// الاسم باقٍ لأنّ عشرين مستدعياً يستعملونه؛ والصفّ الجزئيّ ({lastInboundAt}) يُعامَل كما كان.
export function isFreeWindowOpen(conv: any, lane: Lane = 'reply'): boolean {
  if (conv && conv.id !== undefined && conv.waPhone !== undefined) return pickChannel(conv, lane).channel !== null;
  // صفٌّ جزئيّ ({lastInboundAt}): نافذة ميتا كما كانت، أو رقم الأعمال إن كان الوضع يرسل منه
  if (cloudWindowOpen(conv || {})) return true;
  return webConfigured() && transportSettings().mode !== 'cloud_only' && !webLaneBlockedReason(lane);
}

// ══════════════════════════════════════════════════════
// ⛔ قفل الإرسال — لكلّ قناة قفلها (wa-transport/locks.ts)
// ══════════════════════════════════════════════════════
// مصدران يُغلقانه: قرار تشغيليّ (WA_SUSPENDED في البيئة) وإشارة من ميتا
// نفسها تصل عبر webhook. الثاني هو ما كان ناقصاً يوم ٣١ يوليو: وصل
// DISABLED_UPDATE فأوقفنا «الحملات» فقط، بينما كان يجب أن يتوقّف كل شيء.
// 🔒 القفل يُحفظ في القاعدة ويُرفع يدويّاً حصراً (resumeSending).
export function suspendSending(reason: string, channel: Channel = 'cloud'): void { _suspend(reason, channel); }
export async function loadSendingSuspension(): Promise<void> { await _load(); }
export async function resumeSending(channel: Channel = 'cloud'): Promise<void> { await _resume(channel); }
/** بلا قناة: سببٌ إن كانت كلّ قنوات الوضع الحاليّ مقفلة. مع قناة: قفلها وحدها. */
export function sendingSuspendedReason(channel?: Channel, lineId?: number | null): string | null { return _reason(channel, lineId); }

// ══════════════════════════════════════════════════════
// إشعار الأدمنية — عبر تطبيق اللاعب (قرار المالك):
// كل حساب أدمن مرتبط بحساب لاعب (players.linked_staff_id)
// ══════════════════════════════════════════════════════

export async function notifyAdmins(title: string, body: string, data: Record<string, any> = {}) {
  try {
    const db = getDB();
    if (!db) return;
    const admins = await db
      .select({ id: staff.id })
      .from(staff)
      .where(eq(staff.role, 'admin' as any));
    if (admins.length === 0) return;
    const adminIds = admins.map((a: any) => a.id);
    const linkedPlayers = await db
      .select({ id: players.id })
      .from(players)
      .where(inArray(players.linkedStaffId, adminIds));
    const playerIds = linkedPlayers.map((p: any) => p.id);
    if (playerIds.length === 0) return;
    await sendPushToPlayers(playerIds, title, body, 'whatsapp', { route: '/admin/whatsapp', ...data });
  } catch (err: any) {
    console.warn('⚠️ WA notifyAdmins:', err.message);
  }
}

// ══════════════════════════════════════════════════════
// تمرير الرسالة للبوت (n8n) — fire & forget
// ══════════════════════════════════════════════════════

// المحرك الأصلي في whatsapp-bot.service — استيراد ديناميكي لتفادي الاستيراد الدائري
// (البوت يستورد sendMessage/notifyAdmins من هذا الملف)
function forwardToBot(conv: any) {
  import('./whatsapp-bot.service.js')
    .then(({ handleBotIncoming }) => handleBotIncoming(conv.id))
    .catch((err) => console.warn('⚠️ WA forwardToBot:', err.message));
}

// ══════════════════════════════════════════════════════
// استخراج نص/نوع الرسالة الواردة من حمولة Meta
// ══════════════════════════════════════════════════════

export function extractInbound(msg: any): { msgType: string; body: string } {
  const t = msg.type || 'unknown';
  switch (t) {
    case 'text':
      return { msgType: 'text', body: msg.text?.body || '' };
    case 'button':
      return { msgType: 'button', body: msg.button?.text || '' };
    case 'interactive': {
      const i = msg.interactive || {};
      if (i.button_reply) return { msgType: 'interactive', body: i.button_reply.title || '' };
      if (i.list_reply) return { msgType: 'interactive', body: i.list_reply.title || '' };
      return { msgType: 'interactive', body: '' };
    }
    case 'image': return { msgType: 'image', body: msg.image?.caption || '📷 صورة' };
    case 'video': return { msgType: 'video', body: msg.video?.caption || '🎥 فيديو' };
    case 'audio': return { msgType: 'audio', body: '🎤 رسالة صوتية' };
    case 'document': return { msgType: 'document', body: msg.document?.filename || '📄 ملف' };
    case 'sticker': return { msgType: 'sticker', body: '🩵 ملصق' };
    case 'location': return { msgType: 'location', body: '📍 موقع' };
    case 'contacts': return { msgType: 'contacts', body: '👤 جهة اتصال' };
    // تفاعل (إيموجي) على رسالة — يُعالج بمسار خاص: لا يفتح نافذة ولا يُمرر للبوت
    case 'reaction': return { msgType: 'reaction', body: msg.reaction?.emoji || '' };
    case 'unsupported': return { msgType: 'unsupported', body: '⚠️ رسالة غير مدعومة من واتساب' };
    default: return { msgType: t, body: '' };
  }
}

// هل هذه الرسالة طلب إيقاف للرسائل التسويقية؟
function isOptoutMessage(msgType: string, body: string): boolean {
  const b = (body || '').trim();
  if (msgType === 'interactive' || msgType === 'button') {
    return b === 'إيقاف الرسائل';
  }
  return ['إيقاف', 'ايقاف', 'إيقاف الرسائل', 'ايقاف الرسائل', 'stop', 'STOP', 'Stop'].includes(b);
}

// ══════════════════════════════════════════════════════
// معالجة حمولة الـ Webhook (رسائل + حالات)
// ══════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════
// ⚠️ صحّة حساب واتساب — الجودة والحدّ والقيود
// ══════════════════════════════════════════════════════
// FLAGGED = هبط التقييم (بلاغات/حظر من المستقبلين) — إنذار مبكّر قبل التعطيل.
// انخفاض الحدّ (downgrade) يعني تقليص عدد من نراسلهم يومياً.
// account_update يحمل الأشدّ: مخالفات وتقييد وحظر.
const QUALITY_EVENT_AR: Record<string, string> = {
  FLAGGED: '🔴 هبط تقييم الجودة — وصلتنا بلاغات أو حظر من مستقبلين',
  UNFLAGGED: '🟢 عاد تقييم الجودة سليماً',
  ONBOARDING: 'ℹ️ الرقم في مرحلة التهيئة',
  DOWNGRADE: '🔻 انخفض حدّ الإرسال اليوميّ',
  UPGRADE: '🔼 ارتفع حدّ الإرسال اليوميّ',
};
const ACCOUNT_EVENT_AR: Record<string, string> = {
  ACCOUNT_VIOLATION: '🚨 مخالفة على الحساب',
  ACCOUNT_RESTRICTION: '🚨 قيد على الحساب — الإرسال قد يتوقف',
  DISABLED_UPDATE: '⛔ عُطِّل الحساب',
  ACCOUNT_DELETED: '⛔ حُذف الحساب',
  PARTNER_ADDED: 'ℹ️ أُضيف شريك للحساب',
};

async function handleAccountHealthUpdate(field: string, value: any): Promise<void> {
  const event = String(value?.event || value?.ban_info?.waba_ban_state || '').toUpperCase();
  const isQuality = field === 'phone_number_quality_update';
  const label = (isQuality ? QUALITY_EVENT_AR[event] : ACCOUNT_EVENT_AR[event])
    || `تحديث على حساب واتساب (${event || field})`;

  const bits: string[] = [];
  if (value?.display_phone_number) bits.push(`الرقم: ${value.display_phone_number}`);
  if (value?.current_limit) bits.push(`الحدّ الحاليّ: ${value.current_limit}`);
  if (value?.new_limit) bits.push(`الحدّ الجديد: ${value.new_limit}`);
  if (value?.reason) bits.push(`السبب: ${value.reason}`);

  // خطير = يستحق إيقاظ الجميع: هبوط جودة، أو أي حدث على مستوى الحساب
  const severe = event === 'FLAGGED' || event === 'DOWNGRADE' || !isQuality;

  console.log(`${severe ? '🚨' : 'ℹ️'} WA account health [${field}] ${event}:`, JSON.stringify(value).slice(0, 300));

  await notifyAdmins(
    label,
    bits.join(' · ') || 'راجع WhatsApp Manager للتفاصيل',
    { url: '/admin/whatsapp', tag: `wa-health-${field}` },
  ).catch(() => {});

  emitInbox('wa:account:health', { field, event, value, severe });

  // أي حدث يمسّ القدرة على الإرسال يوقف الحملات فوراً.
  // ⚠️ النسخة الأولى غطّت الإنذار (FLAGGED/DOWNGRADE) وأهملت الكارثة نفسها —
  //    يوم 2026-07-31 وصل DISABLED_UPDATE + ACCOUNT_VIOLATION(SPAM) وبقيت
  //    الحملة `running`. أي حدث على مستوى الحساب يُعامَل الآن كإيقاف فوريّ.
  if (event === 'FLAGGED' || event === 'DOWNGRADE' || !isQuality) {
    suspendSending(label);
    await notifyAdmins(
      '⛔ أُوقف الإرسال تلقائياً',
      `${label} — كل إرسال صادر مقفل حتى يُرفع القفل يدوياً بعد معالجة السبب.`,
      { url: '/admin/whatsapp', tag: 'wa-health-autostop' },
    ).catch(() => {});
  }
}

export async function processWebhookPayload(payload: any): Promise<void> {
  const db = getDB();
  if (!db) return;

  for (const entry of payload?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value;
      if (!value) continue;

      // ── ⚠️ صحّة الرقم: تقييم الجودة وحدّ الإرسال والقيود ──
      // ميتا لا تكشف عدد البلاغات إطلاقاً — تقييم الجودة هو الإشارة الوحيدة،
      // والبلاغات والحظر هي ما يهبطه. بدون هذا المعالج لا تُعرف الأزمة إلا
      // بفحص يدويّ، وقد يمرّ يومان قبل أن ينتبه أحد.
      if (change.field === 'phone_number_quality_update' || change.field === 'account_update') {
        try {
          await handleAccountHealthUpdate(change.field, value);
        } catch (err: any) {
          console.warn('⚠️ WA account health webhook:', err.message);
        }
        continue;
      }

      // ── موافقات القوالب (استوديو القوالب) ──────────
      if (change.field === 'message_template_status_update') {
        try {
          const { handleTemplateStatusUpdate } = await import('./whatsapp-templates.service.js');
          await handleTemplateStatusUpdate(value);
        } catch (err: any) {
          console.warn('⚠️ WA template status webhook:', err.message);
        }
        continue;
      }

      // ── 1) الرسائل الواردة ──────────────────────────
      const contacts = value.contacts || [];
      for (const msg of value.messages || []) {
        try {
          await handleInboundMessage(db, msg, contacts, 'cloud');
        } catch (err: any) {
          console.error('❌ WA inbound message:', err.message);
        }
      }

      // ── 2) حالات التسليم للرسائل الصادرة ────────────
      for (const st of value.statuses || []) {
        try {
          await handleStatusUpdate(db, st);
        } catch (err: any) {
          console.error('❌ WA status update:', err.message);
        }
      }
    }
  }
}

// ══════════════════════════════════════════════════════
// 📥 مدخل الوارد الموحّد — لكلّ قناة
// ══════════════════════════════════════════════════════
// ميتا تمرّر رسالتها كما هي. الجلسة (web.inbound.ts) تترجم حدث OpenWA إلى الشكل نفسه
// ثمّ تدخل من هنا، فيمرّ الوارد من القناتين بمسارٍ واحد: منع التكرار، المحادثة،
// الوسائط، النافذة، الإيقاف، الإشعار، الأزرار، المتابعة، المكافآت، البوت.
export interface InboundOpts {
  /** محادثة الجلسة: معرّفها عند واتساب (9627…@c.us أو …@lid) لتوجيه الردّ */
  webChatId?: string;
  /** false ⇒ الرقم لم يُحلّ من @lid — تُعطَّل الأدوات الحسّاسة */
  phoneVerified?: boolean;
  /** مستورد من سجلّ الهاتف: يُخزَّن بلا إشعار ولا بوت ولا تحديث للنافذة */
  imported?: boolean;
  /** البوت لا يردّ على هذه القناة الآن (الظلّ) */
  suppressBot?: boolean;
  /** 👨‍👩‍👦 رقم الأعمال الذي وصلت عليه (wa_lines.id) — بلا قيمة: الخطّ الأوّل */
  lineId?: number;
}

/** الخطّ الذي وصلت عليه رسالةٌ أو يخرج منه صادر: ميتا ⟵ صفّها، الجلسة ⟵ المحدَّد أو الأوّل. null قبل السجلّ */
function lineIdFor(channel: Channel, lineId?: number | null): number | null {
  if (channel === 'cloud') return cloudLine()?.id ?? null;
  const l = resolveWebLine(lineId);
  return l && l.id !== LEGACY_LINE_ID ? l.id : null;
}

/** «راسل هذا الرقم»: يُحدَّث مع كلّ وارد (والمستورد بوقته الأصليّ) — تعريف الدفء في الموجِّه.
 *  🧭 ن١: كلمة أوّل رسالةٍ لهذا الرقم (greet_source) تكشف الباب الذي جاء منه — تُكتب مرّة، مع أوّل وارد وحده. */
async function noteConvLineInbound(db: any, convId: number, lineId: number | null, at: Date, source: string | null = null): Promise<void> {
  if (lineId == null) return;
  await db.execute(sql`INSERT INTO wa_conv_lines (conversation_id, line_id, first_inbound_at, last_inbound_at, inbound_count, greet_source)
    VALUES (${convId}, ${lineId}, ${at}, ${at}, 1, ${source})
    ON CONFLICT (conversation_id, line_id) DO UPDATE SET
      greet_source = CASE WHEN wa_conv_lines.first_inbound_at IS NULL THEN EXCLUDED.greet_source ELSE wa_conv_lines.greet_source END,
      first_inbound_at = LEAST(COALESCE(wa_conv_lines.first_inbound_at, EXCLUDED.first_inbound_at), EXCLUDED.first_inbound_at),
      last_inbound_at = GREATEST(COALESCE(wa_conv_lines.last_inbound_at, EXCLUDED.last_inbound_at), EXCLUDED.last_inbound_at),
      inbound_count = wa_conv_lines.inbound_count + 1`).catch((e: any) => console.warn('⚠️ wa_conv_lines:', e?.message));
}

/** الخطوط التي راسلها (للموجِّه) */
export async function loadConvLines(db: any, convId: number): Promise<ConvLineWarmth[]> {
  try {
    const r: any = await db.execute(sql`SELECT line_id, first_inbound_at, last_inbound_at FROM wa_conv_lines
      WHERE conversation_id = ${convId} AND first_inbound_at IS NOT NULL`);
    return (r?.rows ?? r ?? []).map((x: any) => ({ lineId: Number(x.line_id), firstInboundAt: x.first_inbound_at, lastInboundAt: x.last_inbound_at }));
  } catch { return []; }
}

export async function ingestInbound(msg: any, contacts: any[], channel: Channel, opts: InboundOpts = {}): Promise<void> {
  const db = getDB();
  if (!db) return;
  await handleInboundMessage(db, msg, contacts, channel, opts);
}

async function handleInboundMessage(db: any, msg: any, contacts: any[], channel: Channel = 'cloud', opts: InboundOpts = {}) {
  const wamid: string = msg.id;
  if (!wamid) return;

  // dedupe — Meta تعيد الإرسال عند عدم الرد بـ200
  const [dup] = await db.select({ id: waMessages.id }).from(waMessages).where(eq(waMessages.wamid, wamid)).limit(1);
  if (dup) return;

  const profileName = contacts.find((c: any) => c.wa_id === msg.from)?.profile?.name || '';
  const conv = await getOrCreateConversation(msg.from, profileName, { channel, webChatId: opts.webChatId, phoneVerified: opts.phoneVerified });
  if (!conv) return;

  const { msgType, body } = extractInbound(msg);
  const inLine = lineIdFor(channel, opts.lineId);

  const [saved] = await db
    .insert(waMessages)
    .values({
      conversationId: conv.id,
      wamid,
      channel,
      direction: 'in',
      source: 'customer',
      msgType,
      body,
      payload: opts.imported ? { ...msg, imported: true } : msg,
      status: 'received',
      lineId: inLine,
      ...(opts.imported && msg.timestamp ? { createdAt: new Date(Number(msg.timestamp) * 1000) } : {}),
    } as any)
    .onConflictDoNothing({ target: waMessages.wamid })
    .returning();
  if (!saved) return; // سباق dedupe
  // 👨‍👩‍👦 راسل هذا الخطّ (التفاعل ليس رسالة — لا يُحسب)، وكلمة التحيّة تكشف بابه (المستورد قديمٌ بلا باب)
  if (msgType !== 'reaction') {
    let src: string | null = null;
    if (!opts.imported && inLine != null) {
      try { const F = await import('./wa-transport/family.js'); src = F.greetingSource(String(body || ''), lineById(inLine)?.persona, msgType); } catch { /* بلا باب */ }
    }
    await noteConvLineInbound(db, conv.id, inLine, saved.createdAt ? new Date(saved.createdAt) : new Date(), src);
  }

  // 📥 الصور والملصقات والفيديو والملفّات: تُنزَّل الآن لتبقى بعد حذف ميتا لها
  if (channel === 'cloud' && ['image', 'sticker', 'video', 'document'].includes(msgType)) {
    import('./wa-bot-ext.service.js').then(m => m.cacheInboundMedia(msg)).catch(() => {});
  }
  // الجلسة تحفظ وسائطها قبل الوصول إلى هنا (web.inbound.ts) — لا جلب لاحقاً بالمعرّف

  // 🗄️ المستورد من سجلّ الهاتف: سياقٌ للبوت والموظّف، لا حدثٌ جديد
  if (opts.imported) return;

  // ── التفاعلات (رياكشن): تُلصق بالرسالة الهدف ولا تدخل مسار الرسائل ──
  // لا تفتح نافذة الـ24 ساعة، لا unread، لا push، ولا تمرير للبوت — كانت
  // تصل كرسالة فارغة فتُشغّل البوت بلا دور user جديد ويفشل نداء Gemini
  if (msgType === 'reaction') {
    await handleReactionMessage(db, conv, msg, saved);
    return;
  }

  const now = new Date();
  const [updatedConv] = await db
    .update(waConversations)
    .set({
      lastInboundAt: now,
      // قناة آخر وارد = قناة الردّ (لاصقة)، ونافذة ميتا تُحسب من وارد ميتا وحده
      channel,
      // 👨‍👩‍👦 خطّ آخر وارد (الردّ منه)، والأساسيّ = أوّل رقم أعمالٍ راسله
      ...(inLine != null ? { lastLineId: inLine } : {}),
      ...(inLine != null && channel === 'web' ? { primaryLineId: sql`COALESCE(${waConversations.primaryLineId}, ${inLine})` } : {}),
      ...(channel === 'cloud' ? { cloudLastInboundAt: now } : { webLastInboundAt: now }),
      ...(channel === 'web' && opts.webChatId ? { webChatId: opts.webChatId } : {}),
      lastMessageAt: now,
      lastMessagePreview: body.slice(0, 120),
      unreadCount: sql`${waConversations.unreadCount} + 1`,
      ...(channel === 'web' ? { unreadWeb: sql`${waConversations.unreadWeb} + 1` } : {}),
      status: 'open',
      updatedAt: now,
    } as any)
    .where(eq(waConversations.id, conv.id))
    .returning();

  // ── إيقاف الرسائل التسويقية ──
  if (isOptoutMessage(msgType, body)) {
    await db
      .insert(waOptouts)
      .values({ phone: conv.phone, reason: 'طلب العميل عبر واتساب' } as any)
      .onConflictDoNothing({ target: waOptouts.phone });
    // تأكيد للعميل (رسالة نظام — ضمن نافذة الرد المفتوحة للتو)
    sendMessage({ kind: 'system_ack',
      conversationId: conv.id,
      text: 'تم إيقاف الرسائل التسويقية عن رقمك ✅\nيمكنك دائماً مراسلتنا هنا وسنرد عليك.',
      source: 'system',
    }).catch((err) => console.warn('⚠️ WA optout ack:', err.message));
  }

  // ── بث لحظي للإنبوكس ──
  emitInbox('wa:message:new', { conversation: updatedConv, message: saved });

  // ── push للأدمنية على تطبيق اللاعب — لكل رسالة واردة (قرار المالك) ──
  // تجميع لكل محادثة: tag ثابت يستبدل الإشعار السابق، والعنوان يحمل عدد غير المقروء،
  // والنقر يفتح المحادثة مباشرة عبر url (يدعمها sw.js وبنية FCM الحالية)
  const who = updatedConv.displayName || updatedConv.phone;
  const unread = updatedConv.unreadCount || 1;
  notifyAdmins(
    unread > 1 ? `💬 ${who} (${unread} رسائل)` : `💬 ${who}`,
    body.slice(0, 140) || `رسالة ${msgType}`,
    {
      conversationId: conv.id,
      url: `/admin/whatsapp?conv=${conv.id}`,
      tag: `wa-conv-${conv.id}`,
    },
  );

  // ── 🔔 ردّ زرّ التذكير — معالجة حتميّة (بلا بوت/LLM) ──
  const remindBtnId: string | undefined = msg?.interactive?.button_reply?.id;
  if (remindBtnId && remindBtnId.startsWith('wa_remind:')) {
    try { await handleReminderButton(db, updatedConv, remindBtnId); }
    catch (err: any) { console.warn('⚠️ WA reminder button:', err.message); }
    return; // لا نمرّر ضغطة زرّ التذكير للبوت
  }
  // ── 👥 «انضمام XXXXXX» — مقعدٌ باسم المرسل في حجز صاحب الرمز (ق٢٥) — حتميّ بلا نموذج ──
  if (msgType === 'text') {
    const jm = /^\s*(?:انضمام|انضم|join)\s*[:：\-]?\s*([A-Za-z0-9]{6})\s*$/i.exec(String(body || ''));
    if (jm) {
      try {
        const F = await import('./friends.service.js');
        const r = await F.claimJoinCode(jm[1], { phone: updatedConv.phone, name: String(updatedConv.displayName || updatedConv.phone), playerId: updatedConv.playerId ?? null });
        await sendMessage({ kind: 'system_ack', conversationId: updatedConv.id, source: 'system', text: r.text }).catch(() => {});
        if (r.ok && r.ownerPhone) {
          const [oc] = await db.select({ id: waConversations.id }).from(waConversations).where(eq(waConversations.phone, r.ownerPhone)).limit(1);
          if (oc) await sendMessage({ kind: 'system_ack', conversationId: oc.id, source: 'system', text: `👥 ${updatedConv.displayName || 'صديقك'} أخذ مقعده باسمه في «${r.activityName}» ✅` }).catch(() => {});
        }
      } catch (err: any) { console.warn('⚠️ join code claim:', err?.message); }
      return;
    }
  }
  // ── 👨‍👩‍👦 العيلة (ق٥) — حتميّ بلا نموذج: رمز تأكيد رقمٍ يرسله اللاعب (كلّ الأوضاع) · تحيّة بطاقة التعارف
  //    ⟵ رسالة تعارف الفرد · من راسل الكلّ ⟵ هديّته. عولج ⟵ لا بوت ──
  try {
    const F = await import('./wa-transport/family.js');
    if (await F.onFamilyInbound(updatedConv, String(body || ''), inLine, msgType)) return;
  } catch (err: any) { console.warn('⚠️ family inbound:', err?.message); }

  // ── 👤 جهة اتّصال مُشارَكة (ق٢٦): تُحفظ في «أصحابي» ويُعرض «ضيفه لحجزي» ──
  if (msgType === 'contacts') {
    try { if (await handleSharedContact(db, updatedConv, msg)) return; }
    catch (err: any) { console.warn('⚠️ shared contact:', err?.message); }
  }

  // ── 🎟️ زرّ زيارة الولاء (ق٦) — معالجة حتميّة ──
  if (remindBtnId && remindBtnId.startsWith('wa_lv:')) {
    try { await handleLoyaltyVisitButton(db, updatedConv, remindBtnId); }
    catch (err: any) { console.warn('⚠️ WA loyalty visit button:', err.message); }
    return;
  }

  // ── ⏱️ رفضٌ صريح للمتابعة («مش مهتمّ»، «بعدين») ⟵ لا متابعة أخرى لهذه المحادثة ──
  import('./wa-followup.service.js')
    .then(m => m.noteInboundForFollowup(conv.id, body))
    .catch(() => { /* تكميليّ */ });

  // ── 🎁 عرضُ الحديث مع البوت (إن كان هناك عرضٌ نشط) ──
  // fire-and-forget: صامتٌ تماماً بلا عرض (نداءُ كاشٍ واحد)، ولا يؤخّر الردّ ولا يُفشله.
  import('./wa-reward.service.js')
    .then(m => m.onInboundMessage({ id: updatedConv.id, phone: updatedConv.phone, playerId: updatedConv.playerId }))
    .catch((err: any) => console.warn('⚠️ WA reward hook:', err?.message || err));

  // ── 💳 صورة حوالة لفاتورةٍ مفتوحة ⟵ تُقرأ وتُحوَّل للمكان قبل البوت (2026-10-30) ──
  //    القراءة بالذكاء تأخذ ثوانٍ: لا تُنتظر هنا (الويبهوك يعود فوراً)، والبوت يُمرَّر بعدها إن لم تكن حوالة.
  if (msgType === 'image') {
    void import('./invoice-wa.service.js')
      .then(m => m.handleTransferImage(updatedConv, msg))
      .catch((err: any) => { console.warn('⚠️ invoice-wa transfer:', err?.message); return false; })
      .then(handled => { if (!handled && isBotActive(updatedConv) && !opts.suppressBot) forwardToBot(updatedConv); });
    return;
  }

  // ── 🧾 «شو حسابي؟» لمن له ليلةٌ اليوم ⟵ ملفّه صورةً مباشرةً بلا نموذج (2026-10-30) ──
  if (msgType === 'text' && isBotActive(updatedConv) && !opts.suppressBot) {
    void import('./invoice-wa.service.js')
      .then(m => m.handleBillQuestion(updatedConv, body))
      .catch((err: any) => { console.warn('⚠️ invoice-wa bill:', err?.message); return false; })
      .then(handled => { if (!handled) forwardToBot(updatedConv); });
    return;
  }

  // ── تمرير للبوت إن كان نشطاً ──
  if (isBotActive(updatedConv) && !opts.suppressBot) {
    forwardToBot(updatedConv);
  }
}

/** جهة اتّصال من ميتا ({name, phones}) أو من رقم الأعمال (vcard) ⟵ اسمٌ ورقمٌ محلّيّ */
function parseSharedContacts(msg: any): Array<{ name: string; phone: string }> {
  const out: Array<{ name: string; phone: string }> = [];
  for (const c of (Array.isArray(msg?.contacts) ? msg.contacts : [])) {
    if (c?.vcard) {
      const v = String(c.vcard);
      const fn = /\nFN[^:]*:(.+)/i.exec(v)?.[1]?.trim() || /\nN[^:]*:([^;\n]+)/i.exec(v)?.[1]?.trim() || '';
      const tel = /(?:waid=(\d+))|TEL[^:]*:([+\d\s\-()]+)/i.exec(v);
      const ph = (tel?.[1] || tel?.[2] || '').replace(/\D/g, '');
      if (fn && ph) out.push({ name: fn.slice(0, 100), phone: ph });
    } else {
      const nm = String(c?.name?.formatted_name || c?.name?.first_name || '').trim();
      const ph = String(c?.phones?.[0]?.wa_id || c?.phones?.[0]?.phone || '').replace(/\D/g, '');
      if (nm && ph) out.push({ name: nm.slice(0, 100), phone: ph });
    }
  }
  return out;
}
async function handleSharedContact(db: any, conv: any, msg: any): Promise<boolean> {
  const { normalizeLocalPhone } = await import('../utils/phone.util.js');
  const list = parseSharedContacts(msg).map((c) => ({ name: c.name, phone: normalizeLocalPhone(c.phone) || '' })).filter((c) => c.phone);
  if (!list.length) return false;
  const c = list[0];
  if (conv.playerId) { try { const F = await import('./friends.service.js'); await F.addFriend(Number(conv.playerId), { name: c.name, phone: c.phone, source: 'contact' }); } catch { /* تكميليّ */ } }
  const up = await db.execute(sql`SELECT r.id, r.activity_id, a.name, a.date FROM reservations r JOIN activities a ON a.id = r.activity_id
     WHERE r.deleted_at IS NULL AND a.date > NOW() AND (r.phone = ${conv.phone} ${conv.playerId ? sql`OR r.player_id = ${conv.playerId}` : sql``}) ORDER BY a.date LIMIT 2`);
  const rows: any[] = (up as any).rows ?? up;
  if (rows.length !== 1) {
    await sendMessage({ kind: 'system_ack', conversationId: conv.id, source: 'system', text: `👤 وصلني «${c.name}»${conv.playerId ? ' وحفظته بأصحابك ✅' : ''}.${rows.length ? ' عندك أكثر من حجز قادم — احكيلي أيّ فعاليّة بدك تضيفه عليها.' : ''}` }).catch(() => {});
    return true;
  }
  const crypto = await import('crypto');
  const key = crypto.randomBytes(6).toString('hex');
  const { setAux } = await import('../config/redis.js');
  await setAux(`wa-ctadd:${conv.id}:${key}`, { name: c.name, phone: c.phone, activityId: Number(rows[0].activity_id), at: Date.now() });
  await sendMessage({ kind: 'system_ack', conversationId: conv.id, source: 'bot', interactive: {
    type: 'button', body: { text: `👤 وصلني «${c.name}»${conv.playerId ? ' وحفظته بأصحابك' : ''}.\nبتحب أضيفه لحجزك في «${rows[0].name}»؟` },
    action: { buttons: [{ type: 'reply', reply: { id: `ctadd:${key}`, title: 'ضيفه لحجزي ✓' } }, { type: 'reply', reply: { id: 'chg_keep', title: 'لا، بس احفظه' } }] },
  } }).catch(() => {});
  return true;
}

// 🎟️ زيارة الولاء من الدون (wa_lv:use|keep:<reservationId>) — الحجز يخصّ رقم المحادثة أو حسابها
async function handleLoyaltyVisitButton(db: any, conv: any, id: string): Promise<void> {
  const [, act, rid] = id.split(':');
  const resId = parseInt(rid);
  if (!resId) return;
  const [res] = await db.select({ id: reservations.id, phone: reservations.phone, playerId: reservations.playerId })
    .from(reservations).where(eq(reservations.id, resId)).limit(1);
  if (!res || !(samePhone(res.phone, conv.phone) || (conv.playerId && res.playerId === conv.playerId))) return;
  if (act !== 'use') {
    await sendMessage({ kind: 'system_ack', conversationId: conv.id, source: 'system', text: 'تمام 👌 زيارتك المجّانيّة محفوظة لمرّة جاية.' }).catch(() => {});
    return;
  }
  const C = await import('./booking-commands.service.js');
  const r = await C.setLoyaltyVisit(resId, true, { channel: 'bot', actor: String(conv.displayName || conv.phone).slice(0, 120) }, 'اختارها العميل من الدون');
  await sendMessage({ kind: 'system_ack',
    conversationId: conv.id, source: 'system',
    text: r.ok
      ? `تمّ 🎟️ طبّقنا زيارتك المجّانيّة — دخولك هالمرّة علينا.${r.removedOffer ? '\n(السعر المبكّر ما بينجمع معها، فمرافقوك بالسعر العاديّ.)' : ''}`
      : `ما قدرت أطبّقها 🙏 ${r.error || ''}`.trim(),
  }).catch(() => {});
}

// 🔔 تفعيل/إلغاء تذكير الحجز عبر زرّ العميل (wa_remind:on|off:<reservationId>)
async function handleReminderButton(db: any, conv: any, id: string): Promise<void> {
  const parts = id.split(':');           // ['wa_remind','on'|'off','<resId>']
  const optIn = parts[1] === 'on';
  const resId = parseInt(parts[2]);
  if (!resId) return;
  const [res] = await db.select({ id: reservations.id, phone: reservations.phone })
    .from(reservations).where(eq(reservations.id, resId)).limit(1);
  if (!res || !samePhone(res.phone, conv.phone)) return; // أمان: الحجز يخصّ رقم هذه المحادثة
  await db.update(reservations)
    .set({ remindOptIn: optIn, updatedAt: new Date() } as any)
    .where(eq(reservations.id, resId));
  await sendMessage({ kind: 'system_ack',
    conversationId: conv.id,
    source: 'system',
    text: optIn
      ? 'تمام يا غالي 👌🔔 رح أذكّرك قبل موعد اللعبة بساعة.'
      : 'تمام، ما رح أزعجك بتذكير 🙏 نستنّاك على الموعد!',
  }).catch(() => {});
}

// تفاعل العميل على رسالة: يُخزَّن على الرسالة الهدف (payload.customerReaction)
// ويحدَّث شريط المحادثة — بدون فتح نافذة ولا إشعارات ولا بوت
async function handleReactionMessage(db: any, conv: any, msg: any, saved: any) {
  const targetWamid: string | undefined = msg.reaction?.message_id;
  const emoji: string = msg.reaction?.emoji || '';
  let target: any = null;
  if (targetWamid) {
    const [t] = await db.select().from(waMessages).where(eq(waMessages.wamid, targetWamid)).limit(1);
    if (t) {
      const payload: any = { ...(t.payload || {}) };
      if (emoji) payload.customerReaction = { emoji, at: new Date().toISOString() };
      else delete payload.customerReaction; // أزال تفاعله
      await db.update(waMessages).set({ payload } as any).where(eq(waMessages.id, t.id));
      target = { ...t, payload };
    }
  }
  // التفاعل ليس رسالة: لا يقدّم المحادثة في القائمة ولا يغيّر معاينتها (الترتيب بآخر رسالةٍ فعليّة)
  const now = new Date();
  const [updatedConv] = await db
    .update(waConversations)
    .set({ updatedAt: now } as any)
    .where(eq(waConversations.id, conv.id))
    .returning();
  emitInbox('wa:reaction', { conversationId: conv.id, message: target, emoji, reactionRowId: saved?.id });
  if (updatedConv) emitInbox('wa:conversation:update', { conversation: updatedConv });
}

async function handleStatusUpdate(db: any, st: any) {
  const wamid: string = st.id;
  if (!wamid) return;

  const patch: any = { status: st.status || '' };
  if (st.status === 'failed') {
    const firstErr = Array.isArray(st.errors) && st.errors[0];
    patch.errorMessage = firstErr ? `${firstErr.code || ''} ${firstErr.title || ''} ${firstErr.message || ''}`.trim() : 'فشل غير معروف';
  }

  // سجل زمني للحالات (وصلت/قُرئت متى) — لعرضه في «معلومات الرسالة»
  try {
    const [row] = await db.select({ payload: waMessages.payload }).from(waMessages).where(eq(waMessages.wamid, wamid)).limit(1);
    if (row) {
      const payload: any = { ...(row.payload || {}) };
      const at = st.timestamp ? new Date(parseInt(st.timestamp) * 1000).toISOString() : new Date().toISOString();
      payload.statusHistory = [...(payload.statusHistory || []), { status: st.status || '', at }];
      patch.payload = payload;
    }
  } catch { /* السجل الزمني تكميلي */ }

  const [updated] = await db
    .update(waMessages)
    .set(patch)
    .where(eq(waMessages.wamid, wamid))
    .returning({ id: waMessages.id, conversationId: waMessages.conversationId, status: waMessages.status, errorMessage: waMessages.errorMessage });

  if (updated) {
    emitInbox('wa:status:update', updated);
  }
}

// ══════════════════════════════════════════════════════
// أنبوب الإرسال الموحّد — كل صادر يمر من هنا
// ══════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════
// 🎭 الحقن: أن تتكلّم بلسان العميل ليردّ الدون عليه فعلاً
// ══════════════════════════════════════════════════════
// الحالة: العميل اتصل هاتفياً أو سأل حضورياً، والموظف يريد أن يتولّى الدون
// الجواب في الواتساب — أو يريد دفع الدون لسؤال محدّد بلا أن يكتبه بنفسه.
//
// نُدخل رسالة واردة اصطناعية فيراها المحرّك دور «user» (buildHistory يعتمد
// على direction)، ثم يردّ الدون بردّ حقيقي يصل العميل.
//
// ثلاثة أشياء لا نلمسها عمداً:
//   • lastInboundAt — مرساة نافذة الـ24 ساعة. تزويرها يعني ادّعاء أن العميل
//     راسلنا؛ ميتا تفرض النافذة من طرفها فالإرسال سيفشل، ويفسد حساب الالتزام.
//   • unreadCount — الأدمن هو من كتبها، لا شيء ليقرأه.
//   • إشعارات الأدمن — لا داعي لتنبيه من فعلها للتوّ.
/** الساعة بتوقيت الأردن (+3 ثابت — أُلغي التوقيت الصيفي 2022) */
function joClock(d: Date): string {
  const jo = new Date(d.getTime() + 3 * 3600e3);
  const h = jo.getUTCHours(), m = jo.getUTCMinutes();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'صباحاً' : 'مساءً'}`;
}

export async function injectCustomerMessage(input: {
  conversationId: number;
  text: string;
  staffName?: string;
  force?: boolean;          // تجاهل إيقاف البوت المؤقت (بعد رد بشري)
}): Promise<{ ok: true }> {
  const db = getDB();
  if (!db) throw new Error('DB unavailable');
  const text = String(input.text || '').trim();
  if (!text) throw new Error('اكتب نص الرسالة');

  const [conv] = await db.select().from(waConversations)
    .where(eq(waConversations.id, input.conversationId)).limit(1);
  if (!conv) throw new Error('المحادثة غير موجودة');

  // فحص مسبق صريح: الصمت أسوأ خيار — الأدمن يجب أن يعرف لماذا لم يردّ الدون
  const { getBotSettings } = await import('./whatsapp-bot.service.js');
  const settings = await getBotSettings();
  if (!settings.enabled) throw Object.assign(new Error('البوت مطفأ من إعدادات الدون — شغّله أولاً'), { code: 'BOT_OFF' });
  if (!settings.geminiApiKey) throw Object.assign(new Error('مفتاح Gemini غير مضبوط في إعدادات الدون'), { code: 'BOT_NO_KEY' });
  if (!conv.botEnabled) throw Object.assign(new Error('البوت موقوف لهذه المحادثة تحديداً — فعّله من رأس المحادثة'), { code: 'BOT_OFF_CONV' });
  if (!isFreeWindowOpen(conv)) {
    throw Object.assign(
      new Error('نافذة الـ24 ساعة منتهية — لا يمكن للدون إرسال رسالة حرة. انتظر أن يراسلك العميل، أو استخدم قالباً معتمداً'),
      { code: 'WINDOW_EXPIRED' },
    );
  }

  const pausedUntil = conv.botPausedUntil ? new Date(conv.botPausedUntil) : null;
  if (pausedUntil && pausedUntil.getTime() > Date.now()) {
    if (!input.force) {
      throw Object.assign(
        new Error(`البوت موقوف مؤقتاً حتى ${joClock(pausedUntil)} (بسبب رد بشري قبل قليل)`),
        { code: 'BOT_PAUSED', pausedUntil: pausedUntil.toISOString() },
      );
    }
    await db.update(waConversations).set({ botPausedUntil: null, updatedAt: new Date() } as any)
      .where(eq(waConversations.id, conv.id));
  }

  // رسالة واردة اصطناعية — source='injected' يبقي السجل صادقاً:
  // المحرّك يعاملها كدور user، والواجهة تعرضها موسومة بأنها من الإدارة
  const [saved] = await db.insert(waMessages).values({
    conversationId: conv.id,
    wamid: null,
    direction: 'in',
    source: 'injected',
    msgType: 'text',
    body: text,
    payload: { injected: true, by: input.staffName || '' },
    status: 'received',
  } as any).returning();

  const now = new Date();
  const [updatedConv] = await db.update(waConversations)
    .set({ lastMessageAt: now, updatedAt: now } as any)   // بلا lastInboundAt وبلا unread
    .where(eq(waConversations.id, conv.id)).returning();

  emitInbox('wa:message:new', { conversation: updatedConv, message: saved });
  forwardToBot(updatedConv);
  return { ok: true };
}

export interface SendMessageInput {
  conversationId?: number;
  phone?: string;                       // بديل عن conversationId (أي صيغة)
  text?: string;                        // رسالة نصية
  interactive?: any;                    // كائن interactive جاهز (قوائم/أزرار — للبوت)
  location?: { latitude: number; longitude: number; name?: string; address?: string };  // 📍 رسالة موقع
  /** 🖼️ صورة مع تعليق — رسالةٌ واحدة لا رسالتان. `link` رابطٌ عامّ على خادمنا (يُبنى في
   *  الخادم من ملفٍّ رفعناه، لا من نصٍّ يكتبه المستخدم)، أو `mediaId` من `uploadWaMedia`.
   *  إن جاء الاثنان (البثّ): يُرسَل بالمعرّف، ويُحفظ الرابط في السجلّ ليعرض الانبوكس الصورة.
   *  التعليق يُقصّ عند 1024 حرفاً (حدّ ميتا). */
  image?: { link?: string; mediaId?: string; localPath?: string; caption?: string };
  /** 🎬 فيديو MP4 بتعليق — بنفس قواعد الصورة (رابطنا أو معرّف ميتا، والتعليق ١٠٢٤) */
  video?: { link?: string; mediaId?: string; caption?: string };
  /** outreach = من صفحات الحجوزات/التحليلات/المستكشف — لا يوقف البوت */
  source: 'staff' | 'bot' | 'system' | 'broadcast' | 'outreach';
  staffId?: number;
  staffName?: string;
  /** مسار الإرسال (التباعد والسقف والبديل). الافتراضيّ: broadcast ⇒ bulk، وغيره ⇒ reply */
  lane?: Lane;
  /** ترتيبٌ داخل المسار في طابور الجلسة (أصغر = أسبق). إشعار الإلغاء يسبق البثّ */
  priority?: number;
  /** 🧪 'web' يُجبر الخروج من رقم الأعمال (اختبار البثّ قبل اعتماده) — لا موجّه ولا بديل ميتا.
   *  'cloud' يُجبر رقم ميتا ما دامت نافذته مفتوحة (بهامش ١٠ دقائق) وإلّا يرمي WINDOW_EXPIRED — يتجاوز
   *  منعَ الوضع لميتا في غير الردود (طلب المالك 2026-12-02: من نافذته مفتوحة على ميتا يصله منها). */
  forceChannel?: 'web' | 'cloud';
  /** يُدمج في `payload` المحفوظ: اسم الموظّف ونصّه قبل الصياغة — كان الاسم
   *  يُمرَّر ولا يُخزَّن، فلا يُعرف لاحقاً مَن كتب الردّ إلّا برقمٍ في عمود. */
  meta?: Record<string, any>;
  /** 👨‍👩‍👦 الموظّف اختار الرقم الذي تخرج منه (wa_lines.id — رقم أعمال أو صفّ ميتا) */
  lineId?: number | null;
  /** نوع الرسالة لـ«رسائل الخدمات»: res_confirm، reminder، invoice، cliq، arrival، … (افتراضاً من المصدر) */
  kind?: string;
}

/** أنواعٌ يجوز لها البارد المحدود (ق١٠): تأكيدٌ أو فاتورة — تطلب ردّاً */
export const COLD_KINDS = ['res_confirm', 'admin_confirm', 'invoice', 'cliq'];
const COLD_ASK = 'ردّ عليّ بكلمة واحدة حتّى أعرف إنّها وصلتك 🙏';

function kindOf(input: SendMessageInput): string {
  const k = String(input.kind || input.meta?.kind || '').trim();
  if (k) return k.slice(0, 24);
  // نظاميٌّ بلا وسم على مسار الردّ = ردٌّ آليّ على ضغطة الشخص (أزرار الأدمن، رسائل التعذّر) — لا «آليّة أخرى»
  if (input.source === 'system' && laneFor(input) === 'reply') return 'system_ack';
  return input.source === 'bot' ? 'bot' : input.source === 'staff' ? 'staff' : input.source === 'broadcast' ? 'broadcast'
    : input.source === 'outreach' ? 'outreach' : 'system';
}

function laneFor(input: SendMessageInput): Lane {
  if (input.lane) return input.lane;
  return input.source === 'broadcast' ? 'bulk' : 'reply';
}

function codeErr(code: string, message: string): Error {
  const err: any = new Error(message);
  err.code = code;
  return err;
}

export async function sendMessage(input: SendMessageInput) {
  const db = getDB();
  if (!db) throw new Error('DB unavailable');
  if (!waEnabled()) throw new Error('إرسال واتساب غير مفعّل (لا Cloud API ولا جلسة)');

  // ── إيجاد المحادثة ──
  let conv: any = null;
  if (input.conversationId) {
    [conv] = await db.select().from(waConversations).where(eq(waConversations.id, input.conversationId)).limit(1);
  } else if (input.phone) {
    conv = await getOrCreateConversation(input.phone);
  }
  if (!conv) throw new Error('المحادثة غير موجودة');

  const hasInteractive = !!input.interactive;
  const hasLocation = !!input.location;
  const hasVideo = !!(input.video && (input.video.link || input.video.mediaId));
  const hasImage = !hasVideo && !!(input.image && (input.image.link || input.image.mediaId || input.image.localPath));
  const text = (input.text || '').trim();
  if (!hasInteractive && !hasLocation && !hasImage && !hasVideo && !text) throw new Error('لا يوجد محتوى للإرسال');
  // 🖼️ التعليق يُقصّ هنا لا عند ميتا: رفضُها يأتي بعد أن يكون الصفّ قد كُتب في بثٍّ نصفِ منفَّذ
  const caption = hasImage ? (input.image!.caption || '').slice(0, WA_CAPTION_MAX)
    : hasVideo ? (input.video!.caption || '').slice(0, WA_CAPTION_MAX) : '';

  // ══════════════════════════════════════════════════════
  // 🔒 البوّابة الوحيدة للصادر: الموجِّه
  // ══════════════════════════════════════════════════════
  // ميتا: لا نراسل إلا مَن راسلنا خلال ٢٤ ساعة — قيدٌ تفرضه ميتا وشرطٌ في طبقة الإرسال.
  // رقم الأعمال (الجلسة): لا قيد ولا شرط (قرار المالك) — الضبط بالطابور وسقوفه.
  const lane = laneFor(input);
  const otp = !!input.meta?.phoneOtp;
  const kind = kindOf(input);
  const family = transportSettings().mode === 'family';
  // 👨‍👩‍👦 الخطوط التي راسلها — يحكم بها الموجِّه في وضع العيلة
  const routingConv = { ...conv, lines: family ? await loadConvLines(db, conv.id) : undefined };
  const reqLine = input.lineId != null ? Number(input.lineId) : null;
  let pick: PickResult;
  if (input.forceChannel === 'web') {
    if (family) {
      // رقم الأعمال حصراً: الموجِّه نفسه بلا نافذة ميتا (الدفء والحماية كما هي)
      pick = pickChannel({ ...routingConv, cloudLastInboundAt: null, channel: 'web' }, lane, { otp, lineId: reqLine });
      if (pick.channel === 'cloud') pick = { channel: null, code: 'CHANNEL_UNAVAILABLE', reason: 'لا رقم أعمالٍ يصل هذا اللاعب' };
    } else {
      // 🛡️ حماية الرقم تسري على الإجبار أيضاً: «رقم الأعمال حصراً» لا يتجاوز منع الجماعيّ ولا أيّام الردود فقط
      const wl = resolveWebLine(reqLine ?? conv.lastLineId ?? conv.primaryLineId ?? null) || resolveWebLine(null);
      const forcedWebBlock = webLaneBlockedReason(lane, { otp }, wl?.id);
      pick = forcedWebBlock ? { channel: null, code: 'CHANNEL_UNAVAILABLE', reason: forcedWebBlock }
        : isWebReady(wl?.id) ? { channel: 'web', lineId: wl?.id ?? null } : { channel: null, code: 'CHANNEL_UNAVAILABLE', reason: 'رقم الأعمال غير متّصل الآن' };
    }
  } else if (input.forceChannel === 'cloud') {
    pick = cloudConfigured() && cloudWindowOpen(conv, 10 * 60e3) ? { channel: 'cloud', lineId: cloudLine()?.id ?? null } : { channel: null, code: 'WINDOW_EXPIRED', reason: 'نافذة ميتا مغلقة مع هذا الرقم' };
  } else {
    // 🎩 ب١: البثّ وحده يطلب سالفو أوّلاً (meta.salvoBulk) — العروض والمتابعات على أرقام الأعمال كما كانت
    pick = pickChannel(routingConv, lane, { otp, lineId: reqLine, salvo: lane === 'bulk' && input.meta?.salvoBulk === true,
      skip: lane === 'bulk' && Array.isArray(input.meta?.skipLines) ? input.meta.skipLines.map(Number) : undefined });
  }

  // 👨‍👩‍👦 لا رقم يصل اللاعب: الإشعار ⟵ البارد المحدود ⟵ الموظّف (العيلة وحدها تعيد push)
  if (!pick.channel && family && (pick.push || pick.coldLineId != null)) {
    const fb = await familyFallback(db, conv, input, pick, { lane, kind, text, hasImage, caption, hasInteractive, hasLocation, hasVideo });
    if (fb) return fb;
  }
  if (!pick.channel) {
    if (family && (lane === 'timely' || lane === 'invoice')) await recordUndelivered(db, conv, input, kind, lane, pick.reason || 'لا رقم يصل اللاعب');
    throw codeErr(pick.code || 'WINDOW_EXPIRED', pick.reason || 'لا قناة متاحة');
  }
  const channel: Channel = pick.channel;
  const lineId = pick.lineId ?? lineIdFor(channel, null);
  // ⚖️ البثّ المتوازن: ما أُسند لكلّ خطّ اليوم (الموجِّه يختار الأقلّ حملاً)
  if (family && lane === 'bulk' && channel === 'web' && lineId != null) {
    const { noteBulkAssigned } = await import('./wa-transport/router.js');
    noteBulkAssigned(lineId);
  }
  const route: 'primary' | 'warm' | 'transition' | 'cold' | undefined = !family || channel !== 'web' ? undefined
    : pick.cold ? 'cold' : pick.transition ? 'transition'
    : (lineId === conv.primaryLineId || (conv.primaryLineId == null && lineId === resolveWebLine(null)?.id)) ? 'primary' : 'warm';

  const blocked = sendingSuspendedReason(channel, channel === 'web' ? lineId : undefined);
  if (blocked) throw codeErr('SENDING_SUSPENDED', `الإرسال مقفل: ${blocked}`);

  // 🧭 ن١: رسالة التثبيت تعرّف بمن لم يراسله الشخص من أرقام الأعمال، عدا الرقم الذي تخرج منه
  //    (من يحكي مع الدون يُعرَّف بلوتشيا). نصٌّ وحده، ولا في البارد — أوّل رسالةٍ من رقمٍ لا تحمل أرقاماً أخرى.
  let bodyText = text;
  if (family && input.meta?.familyFooter && !pick.cold && text && !hasInteractive && !hasLocation && !hasImage && !hasVideo) {
    try {
      const { familyFooterFor } = await import('./wa-transport/family.js');
      const warm = new Set<number>((routingConv.lines || []).map((x: any) => Number(x.lineId)));
      const foot = familyFooterFor(channel === 'web' ? lineId : null, warm);
      if (foot) bodyText = `${text}\n\n${foot}`;
    } catch { /* الرسالة كما هي */ }
  }

  // 🎭 العيلة: رسائل النظام والحملات تتكلّم بصوت الرقم الذي تخرج منه — تحيّته وختامه حول النصّ (لا تمسّ المحتوى)
  let voiceText = bodyText, voiceCaption = caption;
  // 🎙️ ب٢: البثّ يحمل نسخةً لكلّ رقم (مملوءةً لهذا الشخص) ⟵ نسخة الرقم الذي اختاره الموجّه، بلا لفّ
  const voices: Record<string, string> | null = family && input.meta?.voices && typeof input.meta.voices === 'object' ? input.meta.voices : null;
  let voiced = false;
  if (voices && !hasInteractive && !hasLocation) {
    const code = channel === 'cloud' ? cloudLine()?.code : lineById(lineId)?.code;
    const v = code ? String(voices[code] || '') : '';
    if (v) {
      voiced = true;
      if (hasImage || hasVideo) voiceCaption = v.slice(0, WA_CAPTION_MAX);
      else voiceText = v;
    }
  }
  //    ما يبدأه النادي وحده (خدمة، فاتورة، بثّ) — الردّ داخل حديثٍ جارٍ (lane=reply) يبقى كما هو بلا تحيّةٍ وختام
  if (family && !voiced && lane !== 'reply' && ['system', 'outreach', 'broadcast'].includes(input.source) && !otp && !input.meta?.noWrap && !input.meta?.broadcastTest) {
    const { wrapForPersona, personaOfLine, isDonPersona } = await import('./wa-transport/persona.js');
    const p = personaOfLine(channel === 'cloud' ? (cloudLine()?.id ?? null) : lineId);
    const who = conv.displayName || '';
    // الدون: نصوص النظام مكتوبةٌ بصوته أصلاً — لا لفّ (رسائل الرقم الأساسيّ كما هي اليوم)
    if (p && !isDonPersona(p)) {
      if (hasImage || hasVideo) voiceCaption = wrapForPersona(caption, p, who).slice(0, CLOUD_CAPTION_MAX);
      else if (!hasInteractive && !hasLocation && text) voiceText = wrapForPersona(bodyText, p, who);
    }
  }

  const content: { text: string; interactive?: any; location?: any; image?: any; video?: any; voices?: Record<string, string> } = {
    ...(voiced && voices ? { voices } : {}),   // تبقى مع الرسالة في الطابور: إن تعطّل رقمها تنتقل بنسخة الرقم الآخر (ب٣)
    text: voiceText,
    interactive: input.interactive,
    location: input.location,
    image: hasImage ? { ...input.image!, caption: voiceCaption } : undefined,
    video: hasVideo ? { ...input.video!, caption: voiceCaption } : undefined,
  };
  const preview = hasInteractive
    ? (input.interactive?.body?.text || '📋 رسالة تفاعلية')
    : hasLocation ? `📍 ${input.location?.name || 'موقع'}`
    : hasImage ? (voiceCaption || '📷 صورة')
    : hasVideo ? (voiceCaption || '🎬 فيديو')
    : voiceText;
  const msgType = hasInteractive ? 'interactive' : hasLocation ? 'location' : hasImage ? 'image' : hasVideo ? 'video' : 'text';
  const meta: Record<string, any> = { ...(input.meta || {}), ...(pick.failover ? { failover: true } : {}) };
  if (meta.voices) { delete meta.voices; if (voiced) meta.voice = channel === 'cloud' ? cloudLine()?.code : lineById(lineId)?.code; }   // النسخ في الطابور لا في السجلّ

  // 📲 التحويل إلى رقم الأعمال (قرار المالك): في «الجلسة أوّلاً» و«الجلسة + ميتا للتحويل» يحمل
  //    أوّلُ ردٍّ من ميتا في اليوم لكلّ محادثة سطراً برقم الأعمال. رابط wa.me **بلا** ?text=
  //    (wa.me يُتلف الإيموجي في النصّ — lib/whatsapp.ts). البوت يردّ كاملاً ولا يكتفي بالتحويل.
  if (channel === 'cloud') {
    const ts = transportSettings();
    const num = String(ts.cloudRedirect.businessNumber || '').replace(/\D/g, '');
    if ((ts.mode === 'web_primary' || ts.mode === 'web_final') && ts.cloudRedirect.enabled && num.length >= 9
        && ['bot', 'staff', 'system'].includes(input.source) && !hasImage && !hasVideo && !hasLocation) {
      try {
        const { getAux, setAux } = await import('../config/redis.js');
        const day = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
        const k = `wa-redirect:${conv.id}:${ts.cloudRedirect.oncePerDay ? day : 'once'}`;
        if (!(await getAux(k))) {
          const intl = num.startsWith('0') ? '962' + num.slice(1) : num;
          const line = `\n\n📲 رقمنا للحجز والتواصل: +${intl}\nhttps://wa.me/${intl}`;
          if (hasInteractive && content.interactive?.body?.text) {
            content.interactive = { ...content.interactive, body: { ...content.interactive.body, text: String(content.interactive.body.text).slice(0, 1024 - line.length) + line } };
          } else if (!hasInteractive) {
            content.text = content.text + line;
          }
          await setAux(k, { at: Date.now() });
          meta.redirectLine = true;
        }
      } catch { /* التحويل تكميليّ */ }
    }
  }

  let saved: any;
  if (channel === 'cloud') {
    // 🧾 ملفٌّ خاصّ (فاتورة): ميتا لا تصل القرص — يُرفع ويُرسل بالمعرّف، ولا رابط عامّ له
    if (content.image?.localPath && !content.image.mediaId && !content.image.link) {
      const mime = /\.png$/i.test(content.image.localPath) ? 'image/png' : 'image/jpeg';
      content.image = { ...content.image, mediaId: await uploadCloudMedia(content.image.localPath, mime) };
    }
    // ── ميتا: كما كان حرفيّاً — أرسل ثمّ خزّن ──
    const r = await sendCloud(conv.waPhone, content);
    [saved] = await db
      .insert(waMessages)
      .values({
        conversationId: conv.id,
        wamid: r.wamid,
        channel: 'cloud',
        direction: 'out',
        source: input.source,
        msgType,
        body: preview,
        payload: Object.keys(meta).length ? { ...r.storedPayload, ...meta } : r.storedPayload,
        status: 'sent',
        staffId: input.staffId || null,
        lineId, kind,
      } as any)
      .returning();
    if (lineId != null) {
      await db.execute(sql`INSERT INTO wa_conv_lines (conversation_id, line_id, last_outbound_at) VALUES (${conv.id}, ${lineId}, NOW())
        ON CONFLICT (conversation_id, line_id) DO UPDATE SET last_outbound_at = NOW()`).catch(() => {});
    }
  } else {
    // ── رقم الأعمال: يُكتب الصفّ أوّلاً (queued) ثمّ يدخل الطابور ──
    // الصفّ قبل الإرسال يمنع ازدواج الصدى (message.sent يصل قبل ردّ الـHTTP أحياناً)
    // ويُظهر «في الطابور» في الواجهة للجماعيّ المتباعد.
    const { enqueueWeb, buildWebStoredPayload } = await import('./wa-transport/web.transport.js');
    // 🧹 رقم الأعمال بلا أزرار: نصوص البوت والنظام تُصاغ لقائمةٍ مرقّمة («من الأزرار تحت» ⟵ «بكتابة رقم الخيار»)
    if (!hasInteractive && (input.source === 'bot' || input.source === 'system') && content.text) {
      const { adaptForTextMenus } = await import('./wa-transport/menu-emulation.js');
      const { pollMenusOn } = await import('./wa-transport/web.transport.js');
      content.text = adaptForTextMenus(content.text, pollMenusOn(lineId) ? 'poll' : 'numbers');
    }
    const stored = buildWebStoredPayload(conv, content);
    [saved] = await db
      .insert(waMessages)
      .values({
        conversationId: conv.id,
        wamid: null,
        channel: 'web',
        direction: 'out',
        source: input.source,
        msgType,
        body: preview,
        payload: Object.keys(meta).length ? { ...stored, ...meta } : stored,
        status: 'queued',
        staffId: input.staffId || null,
        lineId, kind,
      } as any)
      .returning();
    saved = await enqueueWeb(saved, routingConv, content, lane, input.priority, lineId, route);   // بخطوطه: حكم «راسل هذا الخطّ» كالموجّه
  }

  // ── تحديث المحادثة (+ إيقاف البوت 30 دقيقة عند رد بشري) ──
  const now = new Date();
  // ⏳ رقم الأعمال: الرسالة الآن في الطابور لا عند العميل — «آخر رسالة» تُضبط حين تخرج فعلاً (web.transport)،
  //    وإلّا قفزت كلّ محادثات البثّ إلى أعلى الوارد ساعاتٍ قبل أن يصلهم شيء
  const patch: any = channel === 'cloud'
    ? { lastMessageAt: now, lastMessagePreview: preview.slice(0, 120), updatedAt: now }
    : { updatedAt: now };
  if (input.source === 'staff') {
    // مدة الإيقاف من إعدادات البوت (قابلة للتعديل من الداشبورد) — الافتراضي 30 دقيقة
    let pauseMs = BOT_PAUSE_AFTER_HUMAN_MS;
    try {
      const { getBotSettings } = await import('./whatsapp-bot.service.js');
      const s = await getBotSettings();
      if (s?.pauseMinutes) pauseMs = s.pauseMinutes * 60_000;
    } catch { /* نبقى على الافتراضي */ }
    patch.botPausedUntil = new Date(now.getTime() + pauseMs);
    patch.unreadCount = 0;        // الموظف ردّ ⇒ شاف المحادثة (على الرقمين)
    patch.unreadWeb = 0;
    patch.needsAttention = false; // الرد البشري يزيل شارة «بحاجة تدخل»
  }
  const [updatedConv] = await db
    .update(waConversations)
    .set(patch)
    .where(eq(waConversations.id, conv.id))
    .returning();

  emitInbox('wa:message:new', { conversation: updatedConv, message: saved });

  return { message: saved, conversation: updatedConv };
}
// ═══════════════════════════════════════════════════════
// 👨‍👩‍👦 حين لا رقم يصل اللاعب (وضع العيلة): الإشعار ⟵ البارد المحدود ⟵ الموظّف
// ═══════════════════════════════════════════════════════
interface FallbackCtx { lane: Lane; kind: string; text: string; hasImage: boolean; caption: string; hasInteractive: boolean; hasLocation: boolean; hasVideo: boolean }

const plainOf = (input: SendMessageInput, ctx: FallbackCtx): string =>
  String(ctx.hasInteractive ? (input.interactive?.body?.text || '') : ctx.hasImage || ctx.hasVideo ? ctx.caption : ctx.text || '')
    .replace(/[*_~`]/g, '').trim();

async function familyFallback(db: any, conv: any, input: SendMessageInput, pick: PickResult, ctx: FallbackCtx): Promise<any | null> {
  // ١) إشعار التطبيق: لاعبٌ مربوط له جهاز — الرسالة تصله في «إشعاراتي» ويُسجَّل الصفّ بقناة push
  if (pick.push && conv.playerId) {
    const body = plainOf(input, ctx);
    if (body) {
      try {
        const { sendPushToPlayer } = await import('./fcm.service.js');
        const home = resolveWebLine(conv.primaryLineId ?? null);
        const title = home && home.id !== LEGACY_LINE_ID ? `${home.persona.emoji} ${home.persona.name}` : 'نادي المافيا';
        const r: any = await sendPushToPlayer(Number(conv.playerId), title, body.slice(0, 900), 'wa_fallback', { kind: ctx.kind, conversationId: conv.id });
        if (r?.delivered) {
          const [saved] = await db.insert(waMessages).values({
            conversationId: conv.id, wamid: null, channel: 'push', direction: 'out', source: input.source,
            msgType: 'text', body: body.slice(0, 1000),
            payload: { ...(input.meta || {}), push: { notificationId: r.id ?? null, at: new Date().toISOString() }, _lane: ctx.lane },
            status: 'sent', staffId: input.staffId || null, lineId: null, kind: ctx.kind,
          } as any).returning();
          const now = new Date();
          const [updatedConv] = await db.update(waConversations).set({ updatedAt: now } as any).where(eq(waConversations.id, conv.id)).returning();
          emitInbox('wa:message:new', { conversation: updatedConv, message: saved });
          return { message: saved, conversation: updatedConv, push: true };
        }
      } catch (e: any) { console.warn('⚠️ WA push fallback:', e?.message); }
    }
  }
  // ٢) البارد المحدود (ق١٠): تأكيدٌ أو فاتورة، من رقمٍ ناضج، مرّةً للشخص كلّ perPersonDays يوماً، ويطلب ردّاً
  if (pick.coldLineId != null && COLD_KINDS.includes(ctx.kind) && !ctx.hasInteractive) {
    const days = transportSettings().family.cold.perPersonDays;
    const r: any = await db.execute(sql`SELECT 1 FROM wa_messages WHERE conversation_id = ${conv.id} AND direction = 'out'
      AND payload->>'_route' = 'cold' AND created_at > NOW() - make_interval(days => ${days}) LIMIT 1`);
    if (!(r?.rows ?? r ?? []).length) {
      return sendColdFromLine(db, conv, coldVoiced(input, ctx, conv, Number(pick.coldLineId)), ctx, Number(pick.coldLineId));
    }
  }
  return null;
}

/** 🧊 نصّ البارد (ق١٠): رقمٌ لم يراسله اللاعب قطّ — يعرّف بنفسه أوّلاً (من هو وأنّه من النادي)،
 *  ثمّ تحيّة الشخصيّة، والمحتوى كما هو، وطلب الردّ، والختام. الدون أيضاً: البارد غريبٌ مهما كان المرسِل.
 *  noWrap يُبقي النصّ وطلبَ الردّ وحدهما. */
export function coldVoiced(input: SendMessageInput, ctx: { text: string; caption: string; hasImage: boolean }, conv: any, lineId: number): SendMessageInput {
  const p = input.meta?.noWrap ? null : personaOfLine(lineId);
  const intro = p ? `${p.emoji} ${p.name}، ${p.title} في نادي المافيا.` : '';
  const body = (t: string) => {
    const core = `${String(t || '').trim()}\n\n${COLD_ASK}`;
    // ختامٌ يعيد لقبها (لوتشيا: «🌹 لوتشيا، سيّدة الصالة») يكرّر سطر التعريف أعلاه ⟵ يُكتفى بالتعريف
    const wp = p && p.title && p.sign?.includes(p.title) ? { ...p, sign: '' } : p;
    const wrapped = wp ? wrapForPersona(core, wp, conv?.displayName || '') : core;
    return [intro, wrapped].filter(Boolean).join('\n\n');
  };
  return ctx.hasImage
    ? { ...input, image: { ...input.image!, caption: body(ctx.caption).slice(0, 1024) } }
    : { ...input, text: body(ctx.text) };
}

/** صادرٌ بارد من خطٍّ بعينه — الصفّ ثمّ طابور الخطّ بوسم cold (سقفه في الطابور، ق١٠) */
async function sendColdFromLine(db: any, conv: any, input: SendMessageInput, ctx: FallbackCtx, lineId: number): Promise<any> {
  const { enqueueWeb, buildWebStoredPayload } = await import('./wa-transport/web.transport.js');
  const content: any = {
    text: (input.text || '').trim(),
    image: ctx.hasImage ? { ...input.image!, caption: (input.image!.caption || '').slice(0, CLOUD_CAPTION_MAX) } : undefined,
    location: input.location,
    video: ctx.hasVideo ? { ...input.video! } : undefined,
  };
  const stored = buildWebStoredPayload(conv, content);
  const [row] = await db.insert(waMessages).values({
    conversationId: conv.id, wamid: null, channel: 'web', direction: 'out', source: input.source,
    msgType: ctx.hasImage ? 'image' : ctx.hasLocation ? 'location' : ctx.hasVideo ? 'video' : 'text',
    body: ctx.hasImage ? (content.image.caption || '📷 صورة') : content.text,
    payload: { ...stored, ...(input.meta || {}) }, status: 'queued', staffId: input.staffId || null, lineId, kind: ctx.kind,
  } as any).returning();
  const saved = await enqueueWeb(row, conv, content, ctx.lane, input.priority, lineId, 'cold');
  const [updatedConv] = await db.update(waConversations).set({ updatedAt: new Date() } as any).where(eq(waConversations.id, conv.id)).returning();
  emitInbox('wa:message:new', { conversation: updatedConv, message: saved });
  return { message: saved, conversation: updatedConv, cold: true };
}

/** رسالة خدمةٍ لم تجد طريقاً: تُسجَّل فاشلةً بسببها — تظهر في المحادثة وفي «رسائل الخدمات» للموظّف */
async function recordUndelivered(db: any, conv: any, input: SendMessageInput, kind: string, lane: Lane, reason: string): Promise<void> {
  try {
    const body = String(input.text || input.image?.caption || input.interactive?.body?.text || '').slice(0, 1000);
    const [saved] = await db.insert(waMessages).values({
      conversationId: conv.id, wamid: null, channel: 'web', direction: 'out', source: input.source,
      msgType: 'text', body, payload: { ...(input.meta || {}), _lane: lane, undelivered: true },
      status: 'failed', errorMessage: `لم تصل: ${reason}`.slice(0, 300), staffId: input.staffId || null, lineId: null, kind,
    } as any).returning();
    emitInbox('wa:status:update', { id: saved.id, conversationId: conv.id, status: 'failed', errorMessage: saved.errorMessage });
  } catch { /* تكميليّ */ }
}

// ═══════════════════════════════════════════════════════
// 🚫 لا يوجد إرسال قوالب — ولا يُعاد
// ═══════════════════════════════════════════════════════
// كانت sendTemplateMessage هنا: ترسل قالباً إلى أي رقم **متجاوزةً حارس
// النافذة عمداً** — وهي الأداة التي نفّذت المخالفة يوم ً١٣ يوليو.
// حُذفت مع محرّك الحملات والبثّ. المسار الوحيد إلى Cloud API الآن
// هو sendMessage أعلاه، وهو مشروط بنافذة خدمة مفتوحة.
//
// إن عاد الحساب ولزم قالب خدميّ (تذكير حجز مثلاً) فيُبنى حينها
// مقيّداً بمن له حجز قائم — لا كبديل عامّ لمراسلة من لم يراسلنا.

