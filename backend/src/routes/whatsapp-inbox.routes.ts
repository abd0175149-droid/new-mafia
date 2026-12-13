// ══════════════════════════════════════════════════════
// 💬 WhatsApp Inbox Routes — الاستقبال والإرسال والمحادثات
// ══════════════════════════════════════════════════════
// يُركَّب على /api/whatsapp بجانب whatsapp.routes.ts (الصادر القديم):
//   • GET/POST /webhook            — عام (تحقق Meta + استقبال الأحداث)
//   • POST     /send               — أدمن (JWT) أو البوت (x-api-key)
//   • GET      /conversations      — أدمن فقط (قرار المالك)
//   • GET      /conversations/:id/messages · POST /read · /bot-toggle — أدمن

import { Router, type Request, type Response, type NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { eq, desc, and, sql, or, ilike, isNull, inArray } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { env } from '../config/env.js';
import { waConversations, waMessages, waCustomerNotes, waOptouts, waMessageTemplates, bookings, locations, reservations, activities } from '../schemas/admin.schema.js';
import { players } from '../schemas/player.schema.js';
import { normalizeLocalPhone } from '../utils/phone.util.js';
import { pickChannel, cloudWindowOpen } from '../services/wa-transport/router.js';
import { lineById } from '../services/wa-transport/lines.js';
import { authenticate, adminOnly } from '../middleware/auth.js';
import {
  processWebhookPayload,
  sendMessage,
  isBotActive,
  isFreeWindowOpen,
} from '../services/whatsapp-inbox.service.js';

const router = Router();

// 🔀 من أيّ رقمٍ سيخرج الردّ الآن، وهل يمكن الردّ أصلاً — يغني الواجهة عن حساب النافذة بنفسها
//    (على رقم الأعمال لا نافذة، فحسابها من lastInboundAt في المتصفّح يكذب)
function routeInfo(c: any): { windowOpen: boolean; sendVia: 'cloud' | 'web' | null; cloudWindowOpen: boolean; sendLineId: number | null } {
  const p = pickChannel(c, 'reply');
  return { windowOpen: p.channel !== null, sendVia: p.channel, cloudWindowOpen: cloudWindowOpen(c), sendLineId: p.lineId ?? null };
}

// 🔀 تعابير العرض لكلّ رقم: غير المقروء، آخر وارد (النافذة)، آخر رسالة.
//    مؤهّلةٌ نصّاً لأنّها تُستعمل داخل استعلاماتٍ فرعيّة (فخّ الأعمدة غير المؤهّلة في Drizzle)
// ⏱️ «آخر رسالة» تُحسب من الرسائل نفسها في العروض الثلاثة — لا من عمود last_message_at: العمود انحرف
//    (استيرادٌ قديم أخذ وقت نشاط المحادثة على الهاتف — مكالمة أو إشعار نظام — ورسائل لم تعد في سجلّنا)
//    فكانت ١٣٤ محادثة تتقدّم بوقتٍ أحدث من آخر رسائلها بما يصل ١٥٥ يوماً. التفاعل (رياكشن) ليس رسالة.
// ⏳ وما لم يخرج بعد (في طابور رقم الأعمال) أو فشل ليس «آخر رسالة» — وإلّا قفز البثّ بكلّ مستلميه إلى الأعلى
const lastMsgFilter = sql`m.deleted_at IS NULL AND m.msg_type <> 'reaction' AND m.status NOT IN ('queued', 'sending', 'failed')`;
/** وقتٌ من استعلامٍ خام (نصّ بلا منطقة: «2026-10-24 05:03:02») ⟵ ISO بتوقيت UTC — وإلّا قرأه المتصفّح محلّيّاً فتأخّر ٣ ساعات */
const isoUtc = (v: any): string | null => v instanceof Date ? v.toISOString()
  : v ? new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(String(v)) ? String(v) : String(v).replace(' ', 'T') + 'Z').toISOString() : null;
/**
 * 👨‍👩‍👦 فلتر رقمٍ من العيلة (?line=<id>): محادثاتٌ ورسائلُ على ذلك الخطّ وحده.
 * غير المقروء لا يُعدّ لكلّ خطّ (يُحسب للمحادثة كلّها)، فعرضُ الخطّ يستعمل العدّاد الكلّيّ.
 */
function lineView(req: Request): { id: number; kind: 'cloud' | 'web' } | null {
  const id = parseInt(String(req.query.line || ''));
  if (!id) return null;
  const l = lineById(id);
  return l ? { id: l.id, kind: l.kind === 'cloud' ? 'cloud' : 'web' } : null;
}
function lineViewSql(lineId: number) {
  return {
    unread: sql`"wa_conversations"."unread_count"`,
    inbound: sql`(SELECT MAX(m.created_at) FROM wa_messages m WHERE m.conversation_id = "wa_conversations"."id" AND m.line_id = ${lineId} AND m.direction = 'in')`,
    lastAt: sql`(SELECT MAX(m.created_at) FROM wa_messages m WHERE m.conversation_id = "wa_conversations"."id" AND m.line_id = ${lineId} AND ${lastMsgFilter})`,
  };
}

function viewSql(ch: string) {
  const lastAt = ch
    ? sql`(SELECT MAX(m.created_at) FROM wa_messages m WHERE m.conversation_id = "wa_conversations"."id" AND m.channel = ${ch} AND ${lastMsgFilter})`
    : sql`(SELECT MAX(m.created_at) FROM wa_messages m WHERE m.conversation_id = "wa_conversations"."id" AND ${lastMsgFilter})`;
  if (!ch) return { unread: sql`"wa_conversations"."unread_count"`, inbound: sql`"wa_conversations"."last_inbound_at"`, lastAt };
  return {
    unread: ch === 'web' ? sql`"wa_conversations"."unread_web"` : sql`("wa_conversations"."unread_count" - "wa_conversations"."unread_web")`,
    inbound: ch === 'web' ? sql`"wa_conversations"."web_last_inbound_at"` : sql`"wa_conversations"."cloud_last_inbound_at"`,
    lastAt,
  };
}

// ══════════════════════════════════════════════════════
// حُرّاس المصادقة
// ══════════════════════════════════════════════════════

// مقارنة آمنة زمنياً لمفاتيح API
function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// n8n (البوت) عبر x-api-key، أو موظف أدمن عبر JWT
function botOrAdmin(req: Request, res: Response, next: NextFunction) {
  const apiKey = req.headers['x-api-key'];
  if (typeof apiKey === 'string' && apiKey.length > 0) {
    if (env.N8N_API_KEY && safeEqual(apiKey, env.N8N_API_KEY)) {
      (req as any).waCaller = 'bot';
      return next();
    }
    return res.status(401).json({ error: 'مفتاح API غير صالح' });
  }
  // لا مفتاح ⇒ مسار الموظفين: JWT + أدمن فقط
  authenticate(req, res, () => adminOnly(req, res, () => {
    (req as any).waCaller = 'staff';
    next();
  }));
}

// ══════════════════════════════════════════════════════
// GET /api/whatsapp/webhook — تحقق Meta (hub.challenge)
// ══════════════════════════════════════════════════════

router.get('/webhook', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && env.WA_WEBHOOK_VERIFY_TOKEN && token === env.WA_WEBHOOK_VERIFY_TOKEN) {
    console.log('✅ WA webhook verified by Meta');
    return res.status(200).send(String(challenge || ''));
  }
  return res.sendStatus(403);
});

// ══════════════════════════════════════════════════════
// POST /api/whatsapp/hooks/openwa — أحداث بوّابة رقم الأعمال (OpenWA)
// ══════════════════════════════════════════════════════
// تصل من الشبكة الداخليّة (http://backend:4000) لا من الإنترنت، ومع ذلك تُرفض بلا توقيعٍ سليم.
// نردّ 200 فوراً كمسار ميتا؛ منع التكرار بمفتاح idempotencyKey ثمّ wamid، وما يضيع
// (انقطاعٌ أطول من محاولات البوّابة) يُسترجع من سجلّ المحادثات عند عودة الجلسة.
router.post('/hooks/openwa', async (req: Request, res: Response) => {
  const { verifyOpenWaSignature, handleOpenWaEvent } = await import('../services/wa-transport/web.inbound.js');
  // 👨‍👩‍👦 كلّ رقم أعمالٍ يخاطبنا بلاحقته ?line=<code> وبسرّه (الدون بلا لاحقة كما كان)
  const lineCode = typeof req.query.line === 'string' ? req.query.line.slice(0, 24) : '';
  if (!verifyOpenWaSignature((req as any).rawBody, req.headers['x-openwa-signature'], lineCode)) {
    console.warn(`🚫 WA web hook${lineCode ? `[${lineCode}]` : ''}: توقيع غير صالح — تم الرفض`);
    return res.sendStatus(403);
  }
  res.sendStatus(200);
  handleOpenWaEvent(req.body, lineCode).catch((err: any) =>
    console.error(`❌ WA web hook${lineCode ? `[${lineCode}]` : ''} (${req.body?.event}):`, err?.message || err),
  );
});

// ══════════════════════════════════════════════════════
// POST /api/whatsapp/webhook — استقبال الأحداث
// ══════════════════════════════════════════════════════
// نرد 200 فوراً (وإلا تعيد Meta الإرسال وقد تعطّل الـ webhook)،
// والمعالجة تتم بعد الرد. dedupe بالـ wamid يحمي من التكرار.

router.post('/webhook', (req: Request, res: Response) => {
  // ── التحقق من التوقيع (إن كان App Secret مضبوطاً) ──
  if (env.WA_APP_SECRET) {
    const signature = req.headers['x-hub-signature-256'];
    const rawBody: Buffer | undefined = (req as any).rawBody;
    if (typeof signature !== 'string' || !rawBody) {
      return res.sendStatus(403);
    }
    const expected = 'sha256=' + crypto.createHmac('sha256', env.WA_APP_SECRET).update(rawBody).digest('hex');
    if (!safeEqual(signature, expected)) {
      console.warn('🚫 WA webhook: توقيع غير صالح — تم الرفض');
      return res.sendStatus(403);
    }
  }

  res.sendStatus(200);

  // معالجة غير متزامنة بعد الرد
  processWebhookPayload(req.body).catch((err) =>
    console.error('❌ WA processWebhookPayload:', err.message),
  );
});

// ══════════════════════════════════════════════════════
// POST /api/whatsapp/send — أنبوب الإرسال الموحد
// ══════════════════════════════════════════════════════
// Body: { conversationId? | phone?, text? | interactive? }

router.post('/send', botOrAdmin, async (req: Request, res: Response) => {
  try {
    const caller = (req as any).waCaller as 'bot' | 'staff';
    const { conversationId, phone, text, interactive, raw, approved, imageUrl } = req.body || {};
    // 👨‍👩‍👦 الموظّف اختار الرقم (العيلة): wa_lines.id — والموجِّه يرفض رقماً لم يراسله اللاعب
    const lineId = req.body?.lineId != null && Number.isFinite(Number(req.body.lineId)) ? Number(req.body.lineId) : null;
    // 🖼️ صورةٌ صادرة: رابطُنا نحن فقط. قبولُ رابطٍ خارجيّ يجعل رقمَنا وكيلَ تحميلٍ للغير
    //    (SSRF وإساءةٌ باسمنا)، فيُشترط أن يكون من `/uploads/wa-out/` الذي كتبناه في الرفع.
    let image: { link: string; caption?: string } | undefined;
    if (imageUrl) {
      const rel = String(imageUrl);
      if (!/^\/uploads\/wa-out\/[\w.-]+$/.test(rel)) {
        return res.status(400).json({ error: 'رابط صورة غير مقبول — ارفع الصورة أوّلاً', code: 'BAD_IMAGE' });
      }
      if (!env.PUBLIC_URL) {
        // ميتا تسحب الصورة بالرابط؛ رابطٌ نسبيّ لا يعني لها شيئاً (نفس درس fcm.service)
        return res.status(500).json({ error: 'PUBLIC_URL غير مضبوط — لا يمكن إرسال صور', code: 'NO_PUBLIC_URL' });
      }
      image = { link: `${env.PUBLIC_URL}${rel}` };
    }
    const convId = conversationId ? parseInt(conversationId) : undefined;
    const staffId = caller === 'staff' ? (req as any).user?.id : undefined;
    const staffName = caller === 'staff' ? (req as any).user?.displayName : undefined;

    // ══════════════════════════════════════════════════════
    // ✨ ردّ الموظّف يمرّ بالدون قبل واتساب
    // ══════════════════════════════════════════════════════
    // ليسمع العميل صوتاً واحداً مهما تعدّد من يكتب. ثلاثة لا تمرّ من هنا:
    // ردّ البوت (هو صاحب الصوت أصلاً)، والرسائل التفاعليّة (لا نصّ حرّ)،
    // و`raw` حين يطفئها الموظّف لرسالةٍ بعينها — للروابط وأرقام الحوالات
    // ورموز التحقّق حيث الحرفُ الواحد مقدَّس.
    let finalText: string = typeof text === 'string' ? text : '';
    const meta: Record<string, any> = {};
    if (caller === 'staff' && finalText.trim() && !interactive && convId) {   // يشمل تعليقَ الصورة: صوتٌ واحد مهما تعدّد الكاتب
      const { getBotSettings } = await import('../services/whatsapp-bot.service.js');
      const settings: any = await getBotSettings().catch(() => null);
      const rs = await import('../services/wa-restyle.service.js');
      const cfg = rs.getRestyleSettings(settings);

      // 🎭 العيلة: الصياغة بصوت الرقم الذي تخرج منه (المختار أو خطّ المحادثة)، والتوقيع لا يكون — الشخصيّة وحدها تتكلّم
      //    والكاتب الفعليّ محفوظٌ في payload.by ويظهر في المركز (قرار المحاكي ٤)
      const { transportSettings } = await import('../services/wa-transport/settings.js');
      const familyVoice = transportSettings().mode === 'family';
      let voiced: any = settings;
      if (familyVoice && settings) {
        const { personaPrompt } = await import('../services/wa-transport/persona.js');
        const [c] = await getDB()!.select().from(waConversations).where(eq(waConversations.id, convId)).limit(1);
        if (c) voiced = { ...settings, systemPrompt: personaPrompt(settings.systemPrompt || '', lineId != null ? { ...c, lastLineId: lineId } : c) };
      }
      if (!raw && settings) {
        const out = await rs.restyleStaffText(finalText, voiced);
        if (out.review) {
          // لا تُرسل: الحارس رأى رقماً تغيّر. النسختان تعودان للموظّف ليحكم،
          // ثمّ يُعيد الإرسال بـ`raw:true` بما اختاره.
          return res.status(409).json({
            error: 'الصياغة غيّرت تفصيلاً — راجعها',
            code: 'RESTYLE_REVIEW',
            original: out.original,
            styled: out.text,
            reason: out.reason,
          });
        }
        finalText = out.text;
        if (out.styled) { meta.styled = true; meta.original = out.original; }
        else if (out.reason && !['off', 'unchanged'].includes(out.reason)) meta.styleSkipped = out.reason;
      } else if (raw) {
        meta.styleSkipped = approved === 'styled' ? 'approved-styled' : approved === 'mine' ? 'approved-mine' : 'bypass';
        if (approved === 'styled') meta.styled = true;
      }

      // ✍️ توقيعُ أوّل ردٍّ بشريّ في الجلسة — ثمّ صمت.
      // مشروطٌ بتفعيل الصياغة (الواجهة تعرضهما معاً)، ويسقط حين يطفئ الموظّف
      // ✳ يدويّاً لهذه الرسالة: «أرسل نصّي حرفيّاً» تعني ألّا يُضاف إليه شيء.
      // أمّا اختيارُه بعد اعتراض الحارس فليس تعطيلاً، فيبقى التوقيع.
      const manualBypass = !!raw && !approved;
      if (cfg.enabled && !familyVoice && !manualBypass && await rs.shouldSign(convId, staffId, cfg)) {
        finalText = rs.applySignature(finalText, staffName || '', cfg);
        meta.signed = true;
      }
    }
    if (caller === 'staff' && staffName) meta.by = staffName;

    const result = await sendMessage({
      conversationId: convId,
      phone,
      // مع صورة: النصّ (بعد الصياغة والتوقيع) يصير تعليقَها — رسالةٌ واحدة لا رسالتان
      text: image ? '' : finalText,
      image: image ? { ...image, caption: finalText } : undefined,
      interactive,
      source: caller === 'bot' ? 'bot' : 'staff',
      staffId,
      staffName,
      lineId,
      meta: Object.keys(meta).length ? meta : undefined,
    });

    res.json({ success: true, ...result });
  } catch (err: any) {
    const status = ['WINDOW_EXPIRED', 'CHANNEL_UNAVAILABLE', 'SENDING_SUSPENDED'].includes(err.code) ? 409 : 500;
    console.error('❌ whatsapp/send:', err.message);
    res.status(status).json({ error: err.message, code: err.code || 'SEND_FAILED' });
  }
});

// ══════════════════════════════════════════════════════
// GET /api/whatsapp/conversations — قائمة المحادثات (أدمن)
// ══════════════════════════════════════════════════════
// ?q=بحث (اسم/رقم) &filter=all|unread|bot|human &limit &offset

router.get('/conversations', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });

    const q = String(req.query.q || '').trim();
    const filter = String(req.query.filter || 'all');
    const sort = String(req.query.sort || 'recent');
    const limit = Math.min(parseInt(String(req.query.limit)) || 50, 200);
    const offset = parseInt(String(req.query.offset)) || 0;
    // 🔀 فلتر الرقم: محادثاتٌ فيها رسائل على ميتا / على رقم الأعمال (الكلّ = بلا شرط)
    const lv = lineView(req);
    const ch = lv ? '' : ['cloud', 'web'].includes(String(req.query.channel)) ? String(req.query.channel) : '';
    const v = lv ? lineViewSql(lv.id) : viewSql(ch);

    const conds: any[] = [];
    if (ch) conds.push(sql`EXISTS (SELECT 1 FROM wa_messages m WHERE m.conversation_id = "wa_conversations"."id" AND m.channel = ${ch})`);
    if (lv) conds.push(sql`EXISTS (SELECT 1 FROM wa_messages m WHERE m.conversation_id = "wa_conversations"."id" AND m.line_id = ${lv.id})`);
    if (q) {
      conds.push(or(
        ilike(waConversations.displayName, `%${q}%`),
        ilike(waConversations.phone, `%${q}%`),
      ));
    }

    // ══════════════════════════════════════════════════════
    // 🔴 الفلاتر شروطُ استعلامٍ لا تصفيةٌ بعد القصّ
    // ══════════════════════════════════════════════════════
    // كانت bot/human/attn تُطبَّق على الصفحة المقطوعة (100 صفّ) بعد ترتيبها
    // بالأحدث — فمحادثةٌ تحتاج تدخّلاً وترتيبها 101 لا تظهر في فلتر «تدخّل»
    // إطلاقاً. الفلتر الذي يُخفي ما يبحث عنه المستخدم أسوأ من غيابه.
    const botActiveSql = sql`${waConversations.botEnabled} = true
      AND (${waConversations.botPausedUntil} IS NULL OR ${waConversations.botPausedUntil} < NOW())`;
    if (filter === 'unread') conds.push(sql`${v.unread} > 0`);
    else if (filter === 'bot') conds.push(botActiveSql);
    else if (filter === 'human') conds.push(sql`NOT (${botActiveSql})`);
    else if (filter === 'attn') conds.push(eq(waConversations.needsAttention, true));
    else if (filter === 'open') conds.push(sql`${v.inbound} > NOW() - INTERVAL '24 hours'`);

    // ── الترتيب ──
    // نافذة الخدمة أهمّ حقيقةٍ زمنيّة في واتساب، ولا سبيل لترتيب الناس بها
    // في المتصفّح: الترتيب هناك يرتّب المئة المحمَّلة فقط فيبدو صحيحاً وهو كاذب.
    // وفي عرض رقمٍ واحد: آخر وارد وآخر رسالة وغير المقروء كلّها من ذلك الرقم وحده.
    const openWindow = sql`${v.inbound} > NOW() - INTERVAL '24 hours'`;
    let orderBy: any = sql`${v.lastAt} DESC NULLS LAST, "wa_conversations"."id" DESC`;
    if (sort === 'closing') {
      // الأقرب إغلاقاً أوّلاً = الأقدم رسالةً واردة — والمغلقة تُستبعد لا تُذيَّل
      conds.push(openWindow);
      orderBy = sql`${v.inbound} ASC`;
    } else if (sort === 'fresh') {
      conds.push(openWindow);
      orderBy = sql`${v.inbound} DESC`;
    } else if (sort === 'waiting') {
      // «الأطول انتظاراً للردّ» تقريبٌ مقصود: غير المقروءة مرتّبةً بالأقدم.
      // الدقّة التامّة تحتاج آخر صادرٍ لكلّ محادثة، وهو استعلامٌ أثقل بلا فائدةٍ تُذكر.
      conds.push(sql`${v.unread} > 0`);
      orderBy = sql`${v.lastAt} ASC`;
    }

    let query: any = db.select().from(waConversations);
    if (conds.length > 0) query = query.where(and(...conds));

    const rows = await query
      .orderBy(orderBy)
      .limit(limit)
      .offset(offset);

    // 🖼️ صورة الملفّ: واتساب لا يرسل صورة المتواصل إطلاقاً (الويبهوك يحمل الاسم فقط،
    //    ولا endpoint لصورة رقمٍ آخر) — فالمصدر الوحيد الممكن هو صورة حسابه في تطبيق
    //    اللاعب إن كانت المحادثة مربوطة. استعلامٌ واحد بالجملة، لا واحدٌ لكلّ صفّ.
    const pids = [...new Set(rows.map((c: any) => c.playerId).filter(Boolean))] as number[];
    const avatars = new Map<number, string>();
    const pnames = new Map<number, string>();   // 🔗 اسم اللاعب المربوط يُعرض أيّاً كان اسم المحادثة المخزّن
    if (pids.length) {
      const prs = await db.select({ id: players.id, avatarUrl: players.avatarUrl, name: players.name })
        .from(players).where(inArray(players.id, pids));
      for (const p of prs) { if (p.avatarUrl) avatars.set(p.id, p.avatarUrl); if (p.name) pnames.set(p.id, p.name); }
    }

    // المعاينة والوقت من آخر رسالةٍ فعليّة (وفي عرض رقمٍ واحد: على ذلك الرقم) — نفس مصدر الترتيب أعلاه
    const lastOnCh = new Map<number, { at: any; preview: string }>();
    if (rows.length) {
      const ids = sql.join(rows.map((c: any) => sql`${c.id}`), sql`, `);
      const lr: any = await db.execute(sql`SELECT DISTINCT ON (conversation_id) conversation_id, created_at, body
        FROM wa_messages WHERE conversation_id IN (${ids}) ${ch ? sql`AND channel = ${ch}` : sql``} ${lv ? sql`AND line_id = ${lv.id}` : sql``} AND deleted_at IS NULL AND msg_type <> 'reaction'
          AND status NOT IN ('queued', 'sending', 'failed')
        ORDER BY conversation_id, created_at DESC, id DESC`);
      for (const r of (lr.rows || lr)) lastOnCh.set(Number(r.conversation_id), { at: r.created_at, preview: String(r.body || '').slice(0, 120) });
    }
    // 👨‍👩‍👦 أيّ أرقامٍ راسلها كلّ عميل (رموزها في صفّ القائمة)
    const lineIdsOf = new Map<number, number[]>();
    if (rows.length) {
      const ids = sql.join(rows.map((c: any) => sql`${c.id}`), sql`, `);
      const li: any = await db.execute(sql`SELECT conversation_id, array_agg(DISTINCT line_id) AS line_ids
        FROM wa_messages WHERE conversation_id IN (${ids}) AND direction = 'in' AND line_id IS NOT NULL GROUP BY conversation_id`);
      for (const r of (li.rows || li)) lineIdsOf.set(Number(r.conversation_id), (r.line_ids || []).map(Number));
    }

    // حقول محسوبة للواجهة (الفلترة صارت في الاستعلام أعلاه)
    const list = rows.map((c: any) => {
      const l = lastOnCh.get(c.id);
      return {
        ...c,
        // محادثةٌ بلا رسائل: لا وقت (تُرتَّب في الذيل) — لا عمودٌ منحرف يدّعي نشاطاً
        lastMessageAt: l ? isoUtc(l.at) : null, lastMessagePreview: l ? l.preview : (c.lastMessagePreview || ''),
        avatarUrl: c.playerId ? (avatars.get(c.playerId) || null) : null,
        playerName: c.playerId ? (pnames.get(c.playerId) || null) : null,
        botActive: isBotActive(c),
        lineIds: lineIdsOf.get(c.id) || [],
        ...routeInfo(c),
      };
    });
    res.json({ success: true, conversations: list });
  } catch (err: any) {
    console.error('❌ whatsapp/conversations:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// GET /api/whatsapp/conversations/counts — عدّادات الفلاتر
// ══════════════════════════════════════════════════════
// استعلامٌ واحد بـ FILTER بدل ستّة: الرقم على الشارة يجعل الفلتر قراراً
// («في ثلاث تحتاج تدخّلاً») لا تجربةً بالضغط.
router.get('/conversations/counts', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const lv = lineView(req);
    const ch = lv ? '' : ['cloud', 'web'].includes(String(req.query.channel)) ? String(req.query.channel) : '';
    const chWhere = lv ? sql`WHERE EXISTS (SELECT 1 FROM wa_messages m WHERE m.conversation_id = c.id AND m.line_id = ${lv.id})`
      : ch ? sql`WHERE EXISTS (SELECT 1 FROM wa_messages m WHERE m.conversation_id = c.id AND m.channel = ${ch})` : sql``;
    const unread = ch === 'web' ? sql`c.unread_web` : ch === 'cloud' ? sql`(c.unread_count - c.unread_web)` : sql`c.unread_count`;
    const inbound = lv ? sql`(SELECT MAX(m.created_at) FROM wa_messages m WHERE m.conversation_id = c.id AND m.line_id = ${lv.id} AND m.direction = 'in')`
      : ch === 'web' ? sql`c.web_last_inbound_at` : ch === 'cloud' ? sql`c.cloud_last_inbound_at` : sql`c.last_inbound_at`;
    const r: any = await db.execute(sql`
      SELECT
        COUNT(*)::int AS "all",
        COUNT(*) FILTER (WHERE ${unread} > 0)::int AS "unread",
        COUNT(*) FILTER (WHERE ${inbound} > NOW() - INTERVAL '24 hours')::int AS "open",
        COUNT(*) FILTER (WHERE needs_attention = true)::int AS "attn",
        COUNT(*) FILTER (WHERE bot_enabled = true
          AND (bot_paused_until IS NULL OR bot_paused_until < NOW()))::int AS "bot",
        COUNT(*) FILTER (WHERE NOT (bot_enabled = true
          AND (bot_paused_until IS NULL OR bot_paused_until < NOW())))::int AS "human"
      FROM wa_conversations c ${chWhere}`);
    const row = (r.rows || r)[0] || {};
    res.json({ success: true, counts: row });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// GET /api/whatsapp/conversations/:id/messages — رسائل محادثة
// ══════════════════════════════════════════════════════
// ?limit=50 &before=<messageId>  (الأحدث أولاً — الواجهة تعكس الترتيب)

router.get('/conversations/:id/messages', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });

    const convId = parseInt(req.params.id);
    if (isNaN(convId)) return res.status(400).json({ error: 'معرّف غير صالح' });

    const [conv] = await db.select().from(waConversations).where(eq(waConversations.id, convId)).limit(1);
    if (!conv) return res.status(404).json({ error: 'المحادثة غير موجودة' });

    const limit = Math.min(parseInt(String(req.query.limit)) || 50, 200);
    const before = parseInt(String(req.query.before)) || 0;

    // ⏱️ الترتيب بالزمن لا بالمعرّف: تاريخ رقم الأعمال المستورد أُدرج بعد رسائل ميتا الأحدث منه،
    //    فترتيب المعرّف كان يضعه أسفل «كلا الرقمين» بتواريخ قديمة. والمؤشّر (الوقت، المعرّف) معاً.
    const conds: any[] = [eq(waMessages.conversationId, convId)];
    if (before > 0) conds.push(sql`(${waMessages.createdAt}, ${waMessages.id}) < (SELECT b.created_at, b.id FROM wa_messages b WHERE b.id = ${before})`);
    // 🔀 رسائل رقمٍ واحد فقط (ميتا أو رقم الأعمال) — الكلّ بلا شرط
    const lv = lineView(req);
    const chF = lv ? '' : ['cloud', 'web'].includes(String(req.query.channel)) ? String(req.query.channel) : '';
    const viewConds = [...(chF ? [eq(waMessages.channel, chF)] : []), ...(lv ? [eq(waMessages.lineId, lv.id)] : [])];
    conds.push(...viewConds);
    // ⏳ ما في الطابور لم يخرج بعد: لا يدخل الخيط (يضع نفسه قبل ردودٍ تصل بعده) — يُعاد وحده شريطاً تحت الخيط
    conds.push(sql`${waMessages.status} NOT IN ('queued', 'sending')`);
    const pending = before > 0 ? [] : await db.select().from(waMessages)
      .where(and(eq(waMessages.conversationId, convId), sql`${waMessages.status} IN ('queued', 'sending')`, ...viewConds))
      .orderBy(waMessages.id).limit(50);

    const messages = await db
      .select()
      .from(waMessages)
      .where(and(...conds))
      .orderBy(desc(waMessages.createdAt), desc(waMessages.id))
      .limit(limit);

    let avatarUrl: string | null = null;
    let playerName: string | null = null;
    if (conv.playerId) {
      const [pl] = await db.select({ avatarUrl: players.avatarUrl, name: players.name })
        .from(players).where(eq(players.id, conv.playerId)).limit(1);
      avatarUrl = pl?.avatarUrl || null;
      playerName = pl?.name || null;
    }

    // 👨‍👩‍👦 الأرقام التي راسلها (منتقي الموظّف) والرقم الذي سيخرج منه الردّ
    const { loadConvLines } = await import('../services/whatsapp-inbox.service.js');
    const warmLines = await loadConvLines(db, conv.id);
    res.json({
      success: true,
      conversation: { ...conv, avatarUrl, playerName, botActive: isBotActive(conv), ...routeInfo({ ...conv, lines: warmLines }), warmLines },
      messages, // الأحدث أولاً
      pending,  // في الطابور — الأقدم أولاً
      hasMore: messages.length === limit,
    });
  } catch (err: any) {
    console.error('❌ whatsapp/messages:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// POST /api/whatsapp/conversations/:id/read — تصفير غير المقروء
// ══════════════════════════════════════════════════════

// 🎭 حقن رسالة بلسان العميل — الدون يردّ عليها ردّاً حقيقياً يصل العميل.
//    لا تُرسل نص الأدمن للعميل؛ تُرسل ردّ الدون عليه.
router.post('/conversations/:id/inject', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const { injectCustomerMessage } = await import('../services/whatsapp-inbox.service.js');
    await injectCustomerMessage({
      conversationId: parseInt(req.params.id),
      text: String(req.body?.text || ''),
      staffName: (req as any).user?.displayName || '',
      force: req.body?.force === true,
    });
    res.json({ success: true });
  } catch (err: any) {
    res.status(err.code === 'BOT_PAUSED' ? 409 : 400)
      .json({ error: err.message, code: err.code, pausedUntil: err.pausedUntil });
  }
});

router.post('/conversations/:id/read', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const convId = parseInt(req.params.id);
    // 🔀 عرض رقمٍ واحد يقرأ رسائل ذلك الرقم وحده — غير المقروء على الرقم الآخر يبقى
    //    (عرض خطٍّ من العيلة يقرأ قناته: خطوط الويب تتشارك عدّاد unread_web)
    const ch = lineView(req)?.kind || String(req.query.channel || '');
    const patch: any = ch === 'web'
      ? { unreadCount: sql`GREATEST(${waConversations.unreadCount} - ${waConversations.unreadWeb}, 0)`, unreadWeb: 0 }
      : ch === 'cloud'
        ? { unreadCount: sql`${waConversations.unreadWeb}` }
        : { unreadCount: 0, unreadWeb: 0 };

    const [updated] = await db
      .update(waConversations)
      .set({ ...patch, updatedAt: new Date() } as any)
      .where(eq(waConversations.id, convId))
      .returning();
    if (!updated) return res.status(404).json({ error: 'المحادثة غير موجودة' });

    // 📌 فتح المحادثة = انتهاء دورة إشعارها (قرار المالك): يُحذف إشعارها المجمّع
    // من صناديق كل الأدمن تلقائياً — والرسائل التالية تبدأ دورة بإشعار جديد
    // (ما دام فيها غير مقروءٍ على الرقم الآخر فالإشعار باقٍ)
    if (updated.unreadCount === 0) try {
      const { playerNotifications } = await import('../schemas/notification.schema.js');
      await db.delete(playerNotifications).where(sql`${playerNotifications.data}->>'tag' = ${`wa-conv-${convId}`}`);
    } catch (err: any) {
      console.warn('⚠️ WA read notif cleanup:', err.message);
    }

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// POST /api/whatsapp/conversations/:id/bot-toggle — تشغيل/إيقاف البوت
// ══════════════════════════════════════════════════════
// Body: { enabled: boolean }

router.post('/conversations/:id/bot-toggle', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const convId = parseInt(req.params.id);
    const enabled = !!req.body?.enabled;

    // 🔴 تفعيلُ البوت يمسح شارة «بحاجة تدخّل» — وكان يمسحها بصمت: عاصم #442 حُوِّل للإدارة
    //    (2026-09-27)، ثمّ فُعِّل البوت على محادثته بلا ردّ فاختفت من قائمة المتابعة ولم يكلّمه أحد.
    //    فالآن: محادثةٌ تنتظر ردّاً بشريّاً لا يُفعَّل بوتها إلّا بتأكيدٍ صريح يرى فيه الموظّف السبب.
    const [cur] = await db.select({ needsAttention: waConversations.needsAttention, displayName: waConversations.displayName, phone: waConversations.phone })
      .from(waConversations).where(eq(waConversations.id, convId)).limit(1);
    if (!cur) return res.status(404).json({ error: 'المحادثة غير موجودة' });
    const pendingAttention = enabled && cur.needsAttention === true;
    if (pendingAttention && req.body?.force !== true) {
      const lastHo: any = await db.execute(sql`
        SELECT flags->>'handoff' AS reason, created_at FROM wa_bot_usage
        WHERE conversation_id = ${convId} AND flags ? 'handoff' ORDER BY id DESC LIMIT 1`);
      const ho = (lastHo?.rows ?? lastHo ?? [])[0];
      return res.status(409).json({
        code: 'PENDING_ATTENTION',
        error: 'هذه المحادثة بانتظار ردّ من الإدارة ولم يردّ عليها أحد بعد',
        reason: ho?.reason || null, since: ho?.created_at || null,
      });
    }

    const patch: any = {
      botEnabled: enabled,
      botPausedUntil: null, // التفعيل/الإيقاف الصريح يلغي أي إيقاف مؤقت
      updatedAt: new Date(),
    };
    if (enabled) patch.needsAttention = false; // إعادة تفعيل البوت تزيل شارة «بحاجة تدخل»
    const [updated] = await db
      .update(waConversations)
      .set(patch)
      .where(eq(waConversations.id, convId))
      .returning();
    if (!updated) return res.status(404).json({ error: 'المحادثة غير موجودة' });

    // كلّ ضغطةٍ تُسجَّل باسم صاحبها — مسحُ الشارة خصوصاً
    try {
      const { logStaffAction } = await import('../services/staff-action-log.service.js');
      const u = (req as any).user;
      void logStaffAction({
        staffId: u?.id, staffUsername: u?.username, staffRole: u?.role, source: 'rest', action: 'rest:wa-bot-toggle',
        category: 'WHATSAPP_ADMIN',
        labelAr: enabled ? (pendingAttention ? 'تفعيل البوت ومسح شارة «بحاجة تدخّل» (مؤكَّد)' : 'تفعيل البوت لمحادثة') : 'إيقاف البوت لمحادثة',
        targetName: cur.displayName || cur.phone,
        details: { conversationId: convId, phone: cur.phone, enabled, clearedAttention: pendingAttention },
      });
    } catch { /* غير حاجب */ }

    res.json({ success: true, conversation: { ...updated, botActive: isBotActive(updated), ...routeInfo(updated) } });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// ✅ POST /api/whatsapp/conversations/:id/attention-done — الموظّف تعامل مع التحويل
// ══════════════════════════════════════════════════════
// يُسقط شارة «بحاجة تدخّل» وحدها — لا يمسّ البوت ولا إيقافه. يُسجَّل باسم صاحبه.
router.post('/conversations/:id/attention-done', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const convId = parseInt(req.params.id);
    const [updated] = await db.update(waConversations)
      .set({ needsAttention: false, updatedAt: new Date() } as any)
      .where(eq(waConversations.id, convId)).returning();
    if (!updated) return res.status(404).json({ error: 'المحادثة غير موجودة' });
    try {
      const { logStaffAction } = await import('../services/staff-action-log.service.js');
      const u = (req as any).user;
      void logStaffAction({
        staffId: u?.id, staffUsername: u?.username, staffRole: u?.role, source: 'rest', action: 'rest:wa-attention-done',
        category: 'WHATSAPP_ADMIN', labelAr: 'تمّ التعامل مع تحويل للإدارة',
        targetName: updated.displayName || updated.phone,
        details: { conversationId: convId, phone: updated.phone },
      });
    } catch { /* غير حاجب */ }
    res.json({ success: true, conversation: { ...updated, botActive: isBotActive(updated), ...routeInfo(updated) } });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// 📣 POST /api/whatsapp/conversations/:id/marketing — تشغيل/إيقاف الرسائل التسويقية لهذا الرقم
// ══════════════════════════════════════════════════════
// جدولٌ واحد (wa_optouts) يحترمه البثّ والمتابعة وعروض الحجز — فهذا الزرّ يكفيها كلَّها.
// 🔴 إعادةُ التشغيل لمن كتب «إيقاف» بنفسه تنقض طلبه الصريح: ميتا تحاسب على البلاغات، وهو
//    مَن سيبلّغ. لا تُمنع (قرار المالك: الأدمن يملكها) لكن لا تمرّ إلّا بتأكيدٍ ثانٍ (force)
//    يرى فيه الموظّف أنّ العميل طلبها بنفسه ومتى. ولا رسالةَ تُرسل للعميل في الاتّجاهين.
const OPTOUT_CUSTOMER_REASON = 'طلب العميل عبر واتساب';
function isCustomerOptout(reason: string | null | undefined): boolean {
  return String(reason || '').trim() === OPTOUT_CUSTOMER_REASON;
}
router.post('/conversations/:id/marketing', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const convId = parseInt(req.params.id);
    const enabled = !!req.body?.enabled;
    const [conv] = await db.select({ phone: waConversations.phone, displayName: waConversations.displayName })
      .from(waConversations).where(eq(waConversations.id, convId)).limit(1);
    if (!conv) return res.status(404).json({ error: 'المحادثة غير موجودة' });
    const u = (req as any).user;
    const [cur] = await db.select().from(waOptouts).where(eq(waOptouts.phone, conv.phone)).limit(1);

    if (enabled) {
      if (cur && isCustomerOptout(cur.reason) && req.body?.force !== true) {
        return res.status(409).json({
          code: 'CUSTOMER_OPTOUT',
          error: 'العميل أوقف الرسائل التسويقية بنفسه',
          since: cur.createdAt,
        });
      }
      if (cur) await db.delete(waOptouts).where(eq(waOptouts.phone, conv.phone));
    } else if (!cur) {
      await db.insert(waOptouts)
        .values({ phone: conv.phone, reason: `أوقفها ${u?.displayName || u?.username || 'الإدارة'} من لوحة الواتساب` } as any)
        .onConflictDoNothing({ target: waOptouts.phone });
    }

    try {
      const { logStaffAction } = await import('../services/staff-action-log.service.js');
      void logStaffAction({
        staffId: u?.id, staffUsername: u?.username, staffRole: u?.role, source: 'rest', action: 'rest:wa-marketing-toggle',
        category: 'WHATSAPP_ADMIN',
        labelAr: enabled
          ? (cur && isCustomerOptout(cur.reason) ? 'إعادة تشغيل التسويق لعميلٍ أوقفه بنفسه (مؤكَّد)' : 'تشغيل الرسائل التسويقية لرقم')
          : 'إيقاف الرسائل التسويقية لرقم',
        targetName: conv.displayName || conv.phone,
        details: { conversationId: convId, phone: conv.phone, enabled, previousReason: cur?.reason ?? null },
      });
    } catch { /* غير حاجب */ }

    const [now] = await db.select({ reason: waOptouts.reason, createdAt: waOptouts.createdAt }).from(waOptouts).where(eq(waOptouts.phone, conv.phone)).limit(1);
    res.json({ success: true, optedOut: !!now, optout: now ? { reason: now.reason || '', createdAt: now.createdAt, byCustomer: isCustomerOptout(now.reason) } : null });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// 🤖 إعدادات البوت الذكي — تُدار من تبويب «البوت» (أدمن فقط)
// ══════════════════════════════════════════════════════

router.get('/bot/settings', authenticate, adminOnly, async (_req: Request, res: Response) => {
  try {
    const { getBotSettings, maskApiKey } = await import('../services/whatsapp-bot.service.js');
    const s: any = await getBotSettings();
    res.json({ success: true, settings: { ...s, geminiApiKey: maskApiKey(s.geminiApiKey || ''), hasKey: !!s.geminiApiKey } });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/bot/settings', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const { updateBotSettings, maskApiKey } = await import('../services/whatsapp-bot.service.js');
    const updatedBy = (req as any).user?.displayName || (req as any).user?.username || '';
    const s: any = await updateBotSettings(req.body || {}, updatedBy);
    res.json({ success: true, settings: { ...s, geminiApiKey: maskApiKey(s.geminiApiKey || ''), hasKey: !!s.geminiApiKey } });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// اختبار المفتاح + جلب قائمة النماذج المتاحة حياً من Google
router.post('/bot/test-key', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const { testGeminiKey } = await import('../services/whatsapp-bot.service.js');
    const result = await testGeminiKey(req.body?.apiKey);
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ساحة الاختبار — نفس المحرك بلا إرسال واتساب ولا كتابة بيانات
router.post('/bot/playground', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const { runPlayground } = await import('../services/whatsapp-bot.service.js');
    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    // وضع الحملة: يحاكي محادثة بدأت من قالب تسويقي (لاختبار باب ٨ قبل أي رقم حقيقي)
    // asAdmin: الافتراضيّ true للتوافق مع اللوحة (تعرض كلّ الأدوات)؛ اختبارات الانحدار تحدّده صراحةً
    const result = await runPlayground(history, { asAdmin: req.body?.asAdmin !== false });
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// 📍 أماكن النادي — تفعيل/تعطيل لإجابات البوت
router.get('/bot/locations', authenticate, adminOnly, async (_req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const rows = await db
      .select({ id: locations.id, name: locations.name, mapUrl: locations.mapUrl, isActive: locations.isActive, isTestLocation: locations.isTestLocation })
      .from(locations)
      .where(isNull(locations.deletedAt))
      .orderBy(locations.id);
    res.json({ success: true, locations: rows.filter((l: any) => !l.isTestLocation) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/bot/locations/:id/toggle', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const id = parseInt(req.params.id);
    const isActive = !!req.body?.isActive;
    const [updated] = await db.update(locations).set({ isActive } as any).where(eq(locations.id, id)).returning({ id: locations.id, isActive: locations.isActive });
    if (!updated) return res.status(404).json({ error: 'المكان غير موجود' });
    res.json({ success: true, location: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// نبض البوت — إحصاءات سريعة
// 📈 جودة الدون
router.get('/bot/quality', authenticate, adminOnly, async (req: Request, res: Response) => {
  try { const { getBotQuality } = await import('../services/wa-bot-ext.service.js'); res.json(await getBotQuality(Number(req.query.days) || 30)); }
  catch (e: any) { console.error('❌ bot/quality:', e.message); res.status(500).json({ error: e.message }); }
});

// 📢 بثّ النوافذ المفتوحة — أدمن فقط. كلّ رسالة تمرّ من sendMessage (حارس النافذة وقفل الإرسال يسريان)
router.get('/open-window-broadcast/audience', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const B = await import('../services/whatsapp-broadcast.service.js');
    const ch = ['cloud', 'web'].includes(String(req.query.channel)) ? (String(req.query.channel) as any) : 'all';
    const aud = await B.previewAudience({ filter: String(req.query.filter || 'all') as any, activityId: req.query.activityId ? Number(req.query.activityId) : null, playedActivityIds: String(req.query.played || '').split(',').map(Number).filter(Boolean), playedNotBooked: req.query.notBooked === '1', excludeBroadcastIds: String(req.query.excludeBroadcasts || '').split(',').map(Number).filter(Boolean), channel: ch, lineFilter: ['all','warm','two_way'].includes(String(req.query.line)) ? req.query.line as any : undefined, lineSince: req.query.lineSince ? String(req.query.lineSince) : null, skipLines: req.query.skip ? String(req.query.skip).split(',').map(Number).filter(Boolean) : null });
    res.json({ ...aud, status: await B.broadcastStatus(), history: await B.listBroadcasts(15), activities: await B.upcomingActivities() });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
// 🗂️ منتقي «لعبوا معنا»: الفعاليّات السابقة بصفحات + بحث + تصفية بالمكان (?q&location&before&ids=1,2)
router.get('/open-window-broadcast/past-activities', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const B = await import('../services/whatsapp-broadcast.service.js');
    res.json({ success: true, ...(await B.pastActivities({
      q: req.query.q ? String(req.query.q) : '',
      locationId: req.query.location ? Number(req.query.location) : null,
      before: req.query.before ? String(req.query.before) : null,
      ids: String(req.query.ids || '').split(',').map(Number).filter(Boolean),
    })) });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
// 📡 البثوث الجارية: يُرسل أم متوقّف ولماذا، وآخر رسالةٍ خرجت ومتى يستأنف
router.get('/open-window-broadcast/live', authenticate, adminOnly, async (_req: Request, res: Response) => {
  try {
    const B = await import('../services/whatsapp-broadcast.service.js');
    res.json({ success: true, ...(await B.liveBroadcasts()) });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ▶ استئناف الجماعيّ الآن — يمسح انتظار البوّابة/التأجيل المعلّق (قيودنا تبقى سارية)
router.post('/open-window-broadcast/resume-lane', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const { resumeBulkNow } = await import('../services/wa-transport/web.transport.js');
    const r = await resumeBulkNow();
    try {
      const { logStaffAction } = await import('../services/staff-action-log.service.js');
      const u: any = (req as any).user;
      void logStaffAction({ staffId: u?.id, staffUsername: u?.username, staffRole: u?.role, source: 'rest', action: 'rest:wa-bulk-resume', category: 'WHATSAPP_ADMIN', labelAr: 'استئناف الإرسال الجماعيّ الآن', details: r });
    } catch { /* غير حاجب */ }
    res.json({ success: true, ...r });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// 🧪 اختبار البثّ قبل اعتماده — إلى أرقام الإداريّين من رقم الأعمال (إلزاميّ قبل الإرسال)
router.get('/open-window-broadcast/test-recipients', authenticate, adminOnly, async (_req: Request, res: Response) => {
  try {
    const B = await import('../services/whatsapp-broadcast.service.js');
    const list = await B.broadcastTestRecipients();
    res.json({ success: true, recipients: list.map(x => ({ name: x.name, phone: x.phone.length > 6 ? `${x.phone.slice(0, 4)}•••${x.phone.slice(-2)}` : x.phone })) });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});
// 🎙️ ب٢: «اكتبها بأصوات العيلة» — مسوّدةٌ لكلّ رقمٍ مشارك مع فحوصها (لا يُرسل شيء)
router.post('/open-window-broadcast/voices', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const body = String(req.body?.body || '').trim();
    if (body.length < 5) return res.status(400).json({ error: 'اكتب نصّ الرسالة أوّلاً' });
    if (body.length > 900) return res.status(400).json({ error: 'النصّ طويل — الحدّ ٩٠٠ حرف' });
    const B = await import('../services/whatsapp-broadcast.service.js');
    const V = await import('../services/wa-transport/voices.js');
    const codes = B.participatingCodes(req.body?.codes);
    const drafts = await V.writeVoices(body, codes);
    res.json({ success: true, drafts: drafts.map(d => ({ ...d, name: V.voiceLine(d.code)?.persona.name || d.code })) });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});
router.post('/open-window-broadcast/test', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const B = await import('../services/whatsapp-broadcast.service.js');
    const u = (req as any).user;
    const r = await B.testBroadcast({ body: req.body?.body, imageUrl: req.body?.imageUrl ?? null, videoUrl: req.body?.videoUrl ?? null, appendOptout: req.body?.appendOptout !== false, activityId: req.body?.activityId ?? null, voices: req.body?.voices ?? null, voiceCodes: req.body?.voiceCodes ?? null, createdBy: u?.displayName || u?.username || '' });
    if (!r.ok) return res.status(400).json({ error: r.error, sentTo: r.sentTo });
    res.json({ success: true, ...r });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

router.post('/open-window-broadcast', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const B = await import('../services/whatsapp-broadcast.service.js');
    const u: any = (req as any).user;
    const r = await B.startBroadcast({ body: req.body?.body, imageUrl: req.body?.imageUrl ?? null, videoUrl: req.body?.videoUrl ?? null, filter: req.body?.filter || 'all', activityId: req.body?.activityId ?? null, playedActivityIds: Array.isArray(req.body?.playedActivityIds) ? req.body.playedActivityIds.map(Number) : [], playedNotBooked: req.body?.playedNotBooked === true, excludeIds: Array.isArray(req.body?.excludeIds) ? req.body.excludeIds : [], templateId: req.body?.templateId ? Number(req.body.templateId) : null, excludeBroadcastIds: Array.isArray(req.body?.excludeBroadcastIds) ? req.body.excludeBroadcastIds.map(Number) : [], appendOptout: req.body?.appendOptout !== false, voices: req.body?.voices ?? null, voiceCodes: req.body?.voiceCodes ?? null, skipLines: Array.isArray(req.body?.skipLines) ? req.body.skipLines.map(Number) : null, channel: ['cloud', 'web'].includes(req.body?.channel) ? req.body.channel : 'all', lineFilter: ['all','warm','two_way'].includes(String(req.body?.lineFilter)) ? req.body.lineFilter : undefined, lineSince: req.body?.lineSince ? String(req.body.lineSince) : null, createdBy: u?.displayName || u?.username || '' });
    if (!r.ok) return res.status(400).json({ error: r.error, code: r.code });
    try { const { logStaffAction } = await import('../services/staff-action-log.service.js'); void logStaffAction({ staffId: u?.id, staffUsername: u?.username, staffRole: u?.role, source: 'rest', action: 'rest:wa-broadcast', category: 'WHATSAPP_ADMIN', labelAr: 'بثّ واتساب للنوافذ المفتوحة', details: { broadcastId: r.id, targets: r.total, filter: req.body?.filter || 'all', playedActivityIds: req.body?.playedActivityIds || undefined, activityId: req.body?.activityId ?? undefined, body: String(req.body?.body || '').slice(0, 200) } }); } catch { /* غير حاجب */ }
    res.json({ success: true, id: r.id, total: r.total });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
// 🎙️ ب٣: رقمٌ واحد من بثٍّ جارٍ — إيقافه وحده، أو نقل رسائله لمن راسل رقماً آخر (بنسخة ذلك الرقم)
router.post('/open-window-broadcast/:id/line/:lineId/stop', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const B = await import('../services/whatsapp-broadcast.service.js');
    const n = await B.stopBroadcastLine(parseInt(req.params.id), parseInt(req.params.lineId));
    res.json({ success: true, cancelled: n });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
router.post('/open-window-broadcast/:id/line/:lineId/move', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const W = await import('../services/wa-transport/web.transport.js');
    const r = await W.moveBulkOff(parseInt(req.params.lineId), { broadcastId: parseInt(req.params.id) });
    res.json({ success: true, ...r });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
router.post('/open-window-broadcast/:id/stop', authenticate, adminOnly, async (req: Request, res: Response) => {
  const B = await import('../services/whatsapp-broadcast.service.js'); await B.stopBroadcast(parseInt(req.params.id)); res.json({ success: true });
});
// 📜 سجلّ البثّ بصفحات — ?page&pageSize&sort=created|sent|targets|failed|read&order=asc|desc&status&q
router.get('/open-window-broadcast/history', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const B = await import('../services/whatsapp-broadcast.service.js');
    res.json({ success: true, ...(await B.pageBroadcasts(req.query as any)) });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});
// 👁 تقرير القراءة لبثٍّ واحد — قرأها / وصلت ولم تُقرأ / لم تصل / رفضها واتساب
router.get('/open-window-broadcast/:id/report', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const B = await import('../services/whatsapp-broadcast.service.js');
    const r = await B.broadcastReadReport(parseInt(req.params.id));
    if (!r) return res.status(404).json({ error: 'البثّ غير موجود' });
    res.json({ success: true, ...r });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// 🩺 صحّة واتساب عند ميتا (آخر فحص للمراقب؛ ?force=1 يفحص الآن)
router.get('/health', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const H = await import('../services/wa-health.service.js');
    const cached = H.getWaHealth();
    res.json(req.query.force || !cached ? await H.checkWaHealth() : cached);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// 🔔 إشعار تجريبيّ — للتأكّد أنّ تنبيهات الصحّة تصل هاتف الأدمن فعلاً
router.post('/health/test-alert', authenticate, adminOnly, async (_req: Request, res: Response) => {
  try { const H = await import('../services/wa-health.service.js'); res.json({ success: true, ...(await H.notify('🔔 تجربة تنبيه واتساب', 'هذا إشعار تجريبيّ من مراقب صحّة واتساب — إن وصلك فالتنبيهات تعمل.')) }); }
  catch (e: any) { res.status(500).json({ error: e.message }); }
});

// ⛔ قفل الإرسال (يُغلقه حدث صحّة الحساب من ميتا أو WA_SUSPENDED) — حالته ورفعه اليدويّ
router.get('/sending-status', authenticate, adminOnly, async (_req: Request, res: Response) => {
  const { sendingSuspendedReason } = await import('../services/whatsapp-inbox.service.js');
  const { allLocks } = await import('../services/wa-transport/locks.js');
  const reason = sendingSuspendedReason();
  res.json({ suspended: !!reason, reason, envLocked: !!env.WA_SUSPENDED, channels: allLocks() });
});
router.post('/sending-resume', authenticate, adminOnly, async (req: Request, res: Response) => {
  if (env.WA_SUSPENDED) return res.status(409).json({ error: 'القفل مضبوط في البيئة (WA_SUSPENDED=1) — يُرفع من ملفّ البيئة وإعادة التشغيل' });
  const { resumeSending } = await import('../services/whatsapp-inbox.service.js');
  await resumeSending();
  try { const { logStaffAction } = await import('../services/staff-action-log.service.js'); void logStaffAction({ staffId: (req as any).user?.id, staffUsername: (req as any).user?.username, staffRole: (req as any).user?.role, source: 'rest', action: 'rest:wa-sending-resume', category: 'WHATSAPP_ADMIN', labelAr: 'رفع قفل إرسال واتساب يدويّاً' }); } catch { /* غير حاجب */ }
  res.json({ success: true });
});

router.get('/bot/usage', authenticate, adminOnly, async (_req: Request, res: Response) => {
  try {
    const { getBotUsage } = await import('../services/whatsapp-bot.service.js');
    res.json({ success: true, usage: await getBotUsage() });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// 🎧 وسائط الرسائل الواردة — تشغيلُ الصوت من اللوحة
// ══════════════════════════════════════════════════════
// المفتاح هو **معرّف الرسالة** لا معرّف الوسيط: كي لا يصير المسار وكيلاً مفتوحاً
// يجلب أيّ ملفٍّ من Graph بتوكننا. لا يُخدَم إلّا ما وصلنا فعلاً وخُزّن عندنا.
// ══════════════════════════════════════════════════════
// 🖼️ رفعُ صورةٍ صادرة (محادثةٌ أو بثّ)
// ══════════════════════════════════════════════════════
// الرفعُ لا يرسل شيئاً — يُنتج رابطاً فقط. الإرسالُ يبقى في `sendMessage` وحدها كي
// تبقى `isFreeWindowOpen` البوّابةَ الوحيدة للصادر، فلا يُفتح بابٌ خلفيّ.
//
// 🔒 تحصينٌ لا يرثه من مسارات الرفع الأخرى: الامتدادُ يُشتقّ من **النوع المُتحقَّق منه**
//    لا من اسم الملفّ الذي يرسله العميل. المسارات القديمة (fnb.routes.ts:240 وغيرها)
//    تأخذ `path.extname(originalname)` بينما تفحص `mimetype` وحده — و`express.static`
//    يحدّد نوعَ الاستجابة بالامتداد، والتطبيق بلا CSP، فاسمُ `x.html` بنوعٍ معلَنٍ
//    `image/png` يُخدَم صفحةً من أصلِ التطبيق نفسه.
//
// ⚠️ الملفّ يقع تحت `uploads/` المخدوم عامّاً بلا مصادقة — وهذا مقصود: ميتا تسحبه
//    بالرابط. لذلك: لا يُرسَل بهذه الطريقة ما يخصّ شخصاً (فاتورة، بطاقة لاعب).
const WA_OUT_DIR = path.resolve(process.cwd(), 'uploads/wa-out');
if (!fs.existsSync(WA_OUT_DIR)) fs.mkdirSync(WA_OUT_DIR, { recursive: true });
/** حدّ ميتا للصورة الواحدة ٥ م.ب — نقبل ٨ ونضغط تحت الحدّ، فالرفض يأتي منّا لا منها */
const WA_IMG_MAX_BYTES = 8 * 1024 * 1024;
const WA_MIME_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png' };

const waImageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, WA_OUT_DIR),
    // الامتدادُ من النوع لا من الاسم؛ والاسمُ عشوائيٌّ غير قابل للتخمين (الرابط عامّ)
    filename: (_req, file, cb) => cb(null, `w${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${WA_MIME_EXT[file.mimetype] || 'jpg'}`),
  }),
  limits: { fileSize: WA_IMG_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    // واتساب لا يقبل WEBP في رسالة صورة (هي للملصقات) — الرفضُ هنا أوضح من رفض ميتا
    if (WA_MIME_EXT[file.mimetype]) cb(null, true);
    else cb(new Error(`صيغة غير مدعومة: ${file.mimetype} — واتساب يقبل JPG أو PNG فقط في رسالة الصورة`));
  },
});

router.post('/media/upload', authenticate, adminOnly, (req: Request, res: Response) => {
  waImageUpload.single('image')(req, res, async (err: any) => {
    if (err) {
      const msg = err?.code === 'LIMIT_FILE_SIZE' ? 'الصورة أكبر من ٨ م.ب' : (err?.message || 'فشل رفع الصورة');
      return res.status(400).json({ error: msg });
    }
    const f = (req as any).file;
    if (!f) return res.status(400).json({ error: 'لا يوجد ملف' });
    const full = path.join(WA_OUT_DIR, f.filename);
    try {
      // ── الضغط: يضمن دخولَ حدّ ميتا (٥ م.ب)، ويحذف EXIF (فيه موقعُ التصوير) ──
      //    ويحوّل PNG إلى JPEG فينزل الحجم كثيراً. الفشلُ لا يُسقط الرفع: الأصل يكفي إن كان تحت الحدّ.
      const sharp = (await import('sharp')).default;
      const meta = await sharp(full).metadata();
      const tmp = path.join(WA_OUT_DIR, `t-${f.filename}.jpg`);
      await sharp(full).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82, mozjpeg: true }).toFile(tmp);
      const outName = f.filename.replace(/\.[^.]+$/, '') + '.jpg';
      const outFull = path.join(WA_OUT_DIR, outName);
      await fs.promises.rename(tmp, outFull);
      if (outFull !== full) await fs.promises.unlink(full).catch(() => {});
      const st = await fs.promises.stat(outFull);
      const out = await sharp(outFull).metadata();
      return res.json({
        success: true,
        url: `/uploads/wa-out/${outName}`,
        bytes: st.size,
        width: out.width || null,
        height: out.height || null,
        original: { bytes: f.size, width: meta.width || null, height: meta.height || null },
      });
    } catch (e: any) {
      console.warn('🖼️ تعذّر ضغط صورة واتساب — تُستعمل كما هي:', e?.message);
      const st = await fs.promises.stat(full).catch(() => null);
      if (st && st.size > 5 * 1024 * 1024) {
        await fs.promises.unlink(full).catch(() => {});
        return res.status(400).json({ error: 'الصورة أكبر من ٥ م.ب وتعذّر ضغطها — صغّرها قبل الرفع' });
      }
      return res.json({ success: true, url: `/uploads/wa-out/${f.filename}`, bytes: st?.size || f.size, width: null, height: null });
    }
  });
});

// ══════════════════════════════════════════════════════
// 🎬 رفع فيديو لرسالة واتساب (البثّ) — MP4 حتّى ١٦ م.ب
// ══════════════════════════════════════════════════════
// ١٦ م.ب حدّ واتساب لميتا وللجلسة معاً. لا تحويل ولا ضغط (لا ffmpeg على الخادم) — فالصيغة MP4 وحدها
// (H.264): ‎.mov من الآيفون يُرفض هنا أوضح من رفض ميتا وسط البثّ. الاسمُ عشوائيّ والامتداد ثابت،
// والتحقّق بتوقيع الملفّ (ftyp) لا بالنوع المعلَن وحده — الرابط عامّ تحت uploads/.
const WA_VID_MAX_BYTES = 16 * 1024 * 1024;
const waVideoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, WA_OUT_DIR),
    filename: (_req, _file, cb) => cb(null, `v${Date.now()}-${crypto.randomBytes(8).toString('hex')}.mp4`),
  }),
  limits: { fileSize: WA_VID_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'video/mp4') cb(null, true);
    else cb(new Error(`صيغة غير مدعومة: ${file.mimetype} — واتساب يقبل MP4 فقط (فيديو الآيفون ‎.mov يُحوَّل أوّلاً)`));
  },
});

router.post('/media/upload-video', authenticate, adminOnly, (req: Request, res: Response) => {
  waVideoUpload.single('video')(req, res, async (err: any) => {
    if (err) {
      const msg = err?.code === 'LIMIT_FILE_SIZE' ? 'الفيديو أكبر من ١٦ م.ب — حدّ واتساب. قصّره أو صغّر دقّته' : (err?.message || 'فشل رفع الفيديو');
      return res.status(400).json({ error: msg });
    }
    const f = (req as any).file;
    if (!f) return res.status(400).json({ error: 'لا يوجد ملف' });
    const full = path.join(WA_OUT_DIR, f.filename);
    try {
      const fh = await fs.promises.open(full, 'r');
      const head = Buffer.alloc(12);
      await fh.read(head, 0, 12, 0);
      await fh.close();
      if (head.subarray(4, 8).toString('latin1') !== 'ftyp') {
        await fs.promises.unlink(full).catch(() => {});
        return res.status(400).json({ error: 'الملفّ ليس فيديو MP4 صالحاً' });
      }
      return res.json({ success: true, url: `/uploads/wa-out/${f.filename}`, bytes: f.size });
    } catch (e: any) {
      await fs.promises.unlink(full).catch(() => {});
      return res.status(500).json({ error: e?.message || 'فشل رفع الفيديو' });
    }
  });
});

router.get('/messages/:id/media', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const id = parseInt(req.params.id);
    const [m] = await db.select().from(waMessages).where(eq(waMessages.id, id)).limit(1);
    if (!m) return res.status(404).json({ error: 'الرسالة غير موجودة' });
    const p: any = m.payload || {};
    const mediaId = p?.audio?.id || p?.image?.id || p?.sticker?.id || p?.video?.id || p?.document?.id || p?.voice?.id;
    // المستورد من أرشيف الهاتف (مزامنة التاريخ) نُقل نصّاً بلا ملفّاته — فلا شيء يُجلب
    if (!mediaId) return res.status(404).json({ error: p?.imported ? 'من أرشيف الهاتف المستورد — ملفّها لم يُنقل' : 'لا يوجد ملفّ في هذه الرسالة' });

    const { fetchWaMedia } = await import('../services/wa-bot-ext.service.js');
    const media = await fetchWaMedia(String(mediaId));
    if (!media) return res.status(404).json({ error: 'تعذّر جلب الملفّ — قد تكون ميتا حذفته (٣٠ يوماً)' });

    res.setHeader('Content-Type', media.mime || 'application/octet-stream');
    res.setHeader('Content-Length', String(media.bin.length));
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(media.bin);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── 📝 تفريغ رسالةٍ صوتيّة عند الطلب (يعمل حتّى لو كان البوت مطفأً أو مرّ وقتٌ طويل) ──
router.post('/messages/:id/transcribe', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const { transcribeMessageOnDemand } = await import('../services/wa-bot-ext.service.js');
    const out = await transcribeMessageOnDemand(parseInt(req.params.id));
    if (!out.ok) return res.status(400).json(out);
    res.json({ success: true, ...out });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── ⏱️ أثر متابعة المحادثات الصامتة ──
router.get('/bot/followup-stats', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const { getFollowupStats } = await import('../services/wa-followup.service.js');
    res.json({ success: true, stats: await getFollowupStats(Number(req.query.days) || 7) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/bot/stats', authenticate, adminOnly, async (_req: Request, res: Response) => {
  try {
    const { getBotStats } = await import('../services/whatsapp-bot.service.js');
    res.json({ success: true, stats: await getBotStats() });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// GET /api/whatsapp/unread-count — مجموع غير المقروء (لشارة القائمة الجانبية)
// ══════════════════════════════════════════════════════

router.get('/unread-count', authenticate, adminOnly, async (_req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const [row] = await db
      .select({ total: sql<number>`COALESCE(SUM(${waConversations.unreadCount}), 0)` })
      .from(waConversations);
    res.json({ success: true, total: Number(row?.total || 0) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// GET /api/whatsapp/conversations/:id/context — لوحة العميل
// اللاعب المربوط + آخر الحجوزات + الملاحظات + حالة إيقاف التسويق
// ══════════════════════════════════════════════════════

router.get('/conversations/:id/context', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const convId = parseInt(req.params.id);

    const [conv] = await db.select().from(waConversations).where(eq(waConversations.id, convId)).limit(1);
    if (!conv) return res.status(404).json({ error: 'المحادثة غير موجودة' });

    // ── اللاعب المربوط — من المصدر القانوني getPlayerProfile ──
    // (يبني الإحصاءات من سجل المباريات الفعلي مع fallback بالاسم، لا من الأعمدة الخام
    //  التي تتصفّر مع المواسم — نفس مصدر صفحة ملف اللاعب بالضبط)
    let player: any = null;
    if (conv.playerId) {
      try {
        const { getPlayerProfile } = await import('../services/player.service.js');
        const profile: any = await getPlayerProfile(conv.playerId);
        if (profile?.player) {
          const p = profile.player;
          const s = profile.stats || {};
          const prog = profile.progression || {};
          // ⚠️ أرقام الموسم = أعمدة players الخام حصراً — نفس مصدر صفحة التصنيف
          // بواجهة اللاعب بالضبط (تُصفَّر مع كل موسم ويحدّثها محرك التقدم).
          // نسبة الفوز تُحسب من نفس العمودين لتبقى متسقة ذاتياً.
          // لا نستخدم نسب profile.stats المحسوبة من سجل المباريات لأنها عابرة للمواسم.
          const seasonMatches = p.totalMatches || 0;
          const seasonWins = p.totalWins || 0;
          player = {
            id: p.id,
            name: p.name,
            phone: p.phone,
            avatarUrl: p.avatarUrl || '',
            gender: p.gender || null,
            createdAt: p.createdAt,
            lastActiveAt: p.lastActiveAt || null,
            isFree: !!p.isFreeAccount,
            // التقدم (أعمدة الموسم الحالي)
            rankTier: p.rankTier || 'INFORMANT',
            rankRR: p.rankRR || 0,
            level: p.level || 1,
            xp: p.xp || 0,
            nextLevelXP: prog.nextLevelXP || null,
            xpProgress: prog.xpProgress ?? null,
            rrRequired: prog.rrRequired || null,
            // أداء الموسم الحالي (مطابق لصفحة التصنيف)
            totalMatches: seasonMatches,
            totalWins: seasonWins,
            winRate: seasonMatches > 0 ? Math.round((seasonWins / seasonMatches) * 100) : 0,
            // معلومات تاريخية (كل المواسم) — موسومة كذلك بالواجهة
            favoriteRole: s.favoriteRole || null,
            // مدى الحياة الحقيقي: الأكبر من (العمود، الموسم، عدد سجلات المباريات)
            // — العمود أُضيف لاحقاً فقد يكون أقل من عدد الموسم نفسه
            lifetimeMatches: await (await import('../services/whatsapp-bot.service.js'))
              .computeLifetimeMatches(db, conv.playerId, seasonMatches, p.lifetimeMatches || 0),
          };
        }
      } catch (e: any) {
        console.warn('⚠️ WA context getPlayerProfile:', e.message);
        // fallback خفيف على الأعمدة الخام إن فشل البروفايل
        const [p] = await db.select().from(players).where(eq(players.id, conv.playerId)).limit(1);
        if (p) player = { id: p.id, name: p.name, phone: p.phone, avatarUrl: p.avatarUrl || '', rankTier: p.rankTier, rankRR: p.rankRR, level: p.level, xp: p.xp, totalMatches: p.totalMatches, totalWins: p.totalWins, winRate: p.totalMatches ? Math.round((p.totalWins / p.totalMatches) * 100) : 0, lifetimeMatches: (p as any).lifetimeMatches || 0 };
      }
    }

    // ── آخر الحجوزات (بمعرّف اللاعب أو بالهاتف) ──
    const bkConds = conv.playerId
      ? or(eq(bookings.playerId, conv.playerId), eq(bookings.phone, conv.phone))
      : eq(bookings.phone, conv.phone);
    const lastBookings = await db
      .select({
        id: bookings.id, name: bookings.name, count: bookings.count,
        isPaid: bookings.isPaid, isFree: bookings.isFree,
        activityId: bookings.activityId, createdAt: bookings.createdAt,
      })
      .from(bookings)
      .where(and(bkConds, isNull(bookings.deletedAt)))
      .orderBy(desc(bookings.createdAt))
      .limit(3);

    // ── آخر حجز قابل للتعديل من لوحة العميل ──
    // مصدر الحقيقة صفّ المتابعة (reservations): فيه العدد الكلّيّ والحالة، وتعديله يعكس نفسه على صفّ الحجز.
    // صفّ الحجز (bookings) يُعدَّل مباشرةً فقط حين لا صفّ متابعة له (حجوزات قديمة).
    let latest: any = null;
    try {
      const phoneKey = String(conv.phone || "").trim();
      const resWho = or(
        conv.playerId ? eq(reservations.playerId, conv.playerId) : sql`false`,
        phoneKey ? eq(reservations.phone, phoneKey) : sql`false`,
      );
      const resCols = {
        id: reservations.id, activityId: reservations.activityId, name: reservations.contactName,
        count: reservations.peopleCount, status: reservations.status, notes: reservations.notes, createdAt: reservations.createdAt,
      };
      const [rLatest] = await db.select(resCols).from(reservations)
        .where(and(resWho, isNull(reservations.deletedAt))).orderBy(desc(reservations.createdAt)).limit(1);
      const bLatest = lastBookings[0];
      let pick: any = rLatest ? { kind: "reservation", ...rLatest } : null;
      if (bLatest && (!rLatest || new Date(bLatest.createdAt as any).getTime() > new Date(rLatest.createdAt as any).getTime())) {
        const [rMirror] = bLatest.activityId
          ? await db.select(resCols).from(reservations)
              .where(and(resWho, isNull(reservations.deletedAt), eq(reservations.activityId, bLatest.activityId)))
              .orderBy(desc(reservations.createdAt)).limit(1)
          : [];
        if (rMirror) pick = { kind: "reservation", ...rMirror };
        else {
          const [bFull] = await db.select({ notes: bookings.notes }).from(bookings).where(eq(bookings.id, bLatest.id)).limit(1);
          pick = { kind: "booking", id: bLatest.id, activityId: bLatest.activityId, name: bLatest.name, count: bLatest.count, status: null, notes: bFull?.notes || "", createdAt: bLatest.createdAt };
        }
      }
      if (pick) {
        const [act] = pick.activityId
          ? await db.select({ name: activities.name, date: activities.date }).from(activities).where(eq(activities.id, pick.activityId)).limit(1)
          : [];
        latest = { ...pick, notes: pick.notes || "", activityName: act?.name || "", activityDate: act?.date || null };
      }
    } catch (e: any) {
      console.warn("⚠️ WA context latest booking:", e.message);
    }

    // ── الملاحظات الدائمة ──
    const notes = await db
      .select().from(waCustomerNotes)
      .where(eq(waCustomerNotes.phone, conv.phone))
      .orderBy(desc(waCustomerNotes.createdAt))
      .limit(10);

    // ── إيقاف التسويق؟ ── (ومَن أوقفه ومتى: العميلُ بنفسه أم الإدارة)
    const [opt] = await db.select({ id: waOptouts.id, reason: waOptouts.reason, createdAt: waOptouts.createdAt })
      .from(waOptouts).where(eq(waOptouts.phone, conv.phone)).limit(1);

    res.json({ success: true, player, bookings: lastBookings, latestBooking: latest, notes, optedOut: !!opt, optout: opt ? { reason: opt.reason || '', createdAt: opt.createdAt, byCustomer: isCustomerOptout(opt.reason) } : null });
  } catch (err: any) {
    console.error('❌ whatsapp/context:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// POST /api/whatsapp/conversations/:id/note — ملاحظة يدوية من الإدارة
// ══════════════════════════════════════════════════════

router.post('/conversations/:id/note', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const convId = parseInt(req.params.id);
    const note = String(req.body?.note || '').trim();
    if (!note) return res.status(400).json({ error: 'الملاحظة فارغة' });

    const [conv] = await db.select().from(waConversations).where(eq(waConversations.id, convId)).limit(1);
    if (!conv) return res.status(404).json({ error: 'المحادثة غير موجودة' });

    const [saved] = await db
      .insert(waCustomerNotes)
      .values({ phone: conv.phone, playerId: conv.playerId, note, source: 'staff' } as any)
      .returning();
    res.json({ success: true, note: saved });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// POST /api/whatsapp/conversations/:id/link-player — ربط/فك ربط يدوي
// Body: { playerId: number | null }
// ══════════════════════════════════════════════════════

router.post('/conversations/:id/link-player', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const convId = parseInt(req.params.id);
    const playerId = req.body?.playerId === null ? null : parseInt(req.body?.playerId);
    if (playerId !== null && isNaN(playerId)) return res.status(400).json({ error: 'playerId غير صالح' });

    const patch: any = { playerId, updatedAt: new Date() };
    if (playerId !== null) {
      const [p] = await db.select({ name: players.name }).from(players).where(eq(players.id, playerId)).limit(1);
      if (!p) return res.status(404).json({ error: 'اللاعب غير موجود' });
      patch.displayName = p.name;
    }

    const [updated] = await db
      .update(waConversations).set(patch)
      .where(eq(waConversations.id, convId)).returning();
    if (!updated) return res.status(404).json({ error: 'المحادثة غير موجودة' });

    res.json({ success: true, conversation: { ...updated, botActive: isBotActive(updated), ...routeInfo(updated) } });

    // 🎁 الموضع الثالث لصرف مطالبةٍ معلَّقة من عرضِ الحديث (بعد الردّ — لا يؤخّر الواجهة)
    if (playerId !== null) {
      import('../services/wa-reward.service.js')
        .then(m => m.settlePendingForConversation(convId, playerId, 'manual-link'))
        .catch(() => { /* تكميليّ */ });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// GET /api/whatsapp/player-search?q= — بحث لاعبين للربط اليدوي
// ══════════════════════════════════════════════════════

router.get('/player-search', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ success: true, players: [] });

    const conds: any[] = [ilike(players.name, `%${q}%`)];
    const localPhone = normalizeLocalPhone(q);
    if (localPhone) conds.push(eq(players.phone, localPhone));
    else if (/^\d{3,}$/.test(q.replace(/\D/g, ''))) conds.push(ilike(players.phone, `%${q.replace(/\D/g, '')}%`));

    const results = await db
      .select({ id: players.id, name: players.name, phone: players.phone, rankTier: players.rankTier, rankRR: players.rankRR })
      .from(players)
      .where(or(...conds))
      .limit(10);
    res.json({ success: true, players: results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// 🗑️ حذف رسالة (ناعم — من سجلنا فقط؛ واتساب لا يدعم السحب عبر API)
// ══════════════════════════════════════════════════════

router.delete('/messages/:id', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const id = parseInt(req.params.id);
    const [updated] = await db
      .update(waMessages)
      .set({ deletedAt: new Date(), deletedBy: (req as any).user?.displayName || 'أدمن' } as any)
      .where(eq(waMessages.id, id))
      .returning({ id: waMessages.id, conversationId: waMessages.conversationId, deletedAt: waMessages.deletedAt, deletedBy: waMessages.deletedBy });
    if (!updated) return res.status(404).json({ error: 'الرسالة غير موجودة' });
    try {
      const io = (global as any).io;
      if (io) io.to('wa:inbox').emit('wa:message:deleted', updated);
    } catch { /* السوكيت تكميلي */ }
    res.json({ success: true, message: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// 📋 قوالب الرسائل المحلية (للبث — ليست قوالب ميتا)
// ══════════════════════════════════════════════════════

// ⚠️ المسار ليس /templates: الراوتر الأقدم whatsapp.routes (مركَّب قبل هذا على /api/whatsapp) يملك /templates لجدول آخر
//    (whatsapp_templates بحقل template لا body) فكان يحجب هذه المسارات كلّها — حفظ قالب البثّ رجع 400.
router.get('/open-window-broadcast/templates', authenticate, adminOnly, async (_req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const rows = await db.select().from(waMessageTemplates).orderBy(desc(waMessageTemplates.updatedAt));
    res.json({ success: true, templates: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/open-window-broadcast/templates', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const { name, body } = req.body || {};
    if (!name?.trim() || !body?.trim()) return res.status(400).json({ error: 'الاسم والنص مطلوبان' });
    const [row] = await db.insert(waMessageTemplates).values({
      name: name.trim().slice(0, 100), body: body.trim(),
      createdBy: (req as any).user?.displayName || '',
    } as any).returning();
    res.json({ success: true, template: row });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/open-window-broadcast/templates/:id', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    const { name, body } = req.body || {};
    const [row] = await db.update(waMessageTemplates)
      .set({ ...(name?.trim() ? { name: name.trim().slice(0, 100) } : {}), ...(body?.trim() ? { body: body.trim() } : {}), updatedAt: new Date() } as any)
      .where(eq(waMessageTemplates.id, parseInt(req.params.id)))
      .returning();
    if (!row) return res.status(404).json({ error: 'القالب غير موجود' });
    res.json({ success: true, template: row });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/open-window-broadcast/templates/:id', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'DB unavailable' });
    await db.delete(waMessageTemplates).where(eq(waMessageTemplates.id, parseInt(req.params.id)));
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// 📋 استوديو قوالب ميتا (الحملات — دفعة 1)
// ══════════════════════════════════════════════════════

router.get('/meta-templates', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const svc = await import('../services/whatsapp-templates.service.js');
    const templates = req.query.sync === '0'
      ? await svc.listTemplatesLocal()
      : await svc.syncTemplates();
    res.json({ success: true, templates });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/meta-templates/:name', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const { deleteTemplate } = await import('../services/whatsapp-templates.service.js');
    await deleteTemplate(String(req.params.name));
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════
// 🚫 لا حملات ولا بثّ جماعيّ — مُزالة بالكامل
// ════════════════════════════════════════════════════
// كان هنا مسارات: معاينة الشرائح، ورفع ملفّ أرقام (إكسل/CSV)،
// وإنشاء حملة وتشغيلها، وبثّ حرّ إلى كل نافذة مفتوحة.
//
// حُذفت في ١ أغسطس ٢٠٢٦ بعد تعطيل ميتا للمحفظة بتهمة الرسائل
// غير المرغوبة. لم تُعطّل بمفتاح بل أُزيلت — لأنّ المفتاح يُعاد
// تشغيله، ولأنّ ما نقوله في التظلّم يجب أن يكون صحيحاً حرفيّاً.
//
// الصادر الوحيد الباقي: ردّ على محادثة بدأها العميل، عبر sendMessage
// وحده، مشروطاً بنافذة خدمة مفتوحة.

export default router;
