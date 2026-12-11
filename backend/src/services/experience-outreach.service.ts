// ══════════════════════════════════════════════════════
// 🎯 حملة «رأيك» لجمهورٍ محدّد عبر واتساب — برابطٍ شخصيّ بلا تسجيل دخول (2026-12-02)
// ══════════════════════════════════════════════════════
// أوّل استعمال: تقييم ليلة البنجو للاعبيها. قرارات المالك:
//   • القناة لكلّ شخصٍ لحظة الإرسال: نافذته على رقم ميتا مفتوحة ⟵ ميتا (بزرّ رابط)، وإلّا رقم الأعمال
//     (نصٌّ وبآخره الرابط، بمسار bulk وتباعده — لا تسريع: تقييد 2026-11-24).
//   • من طلب إيقاف التسويق يصله أيضاً: تقييمُ ليلةٍ حضرها ليس تسويقاً.
//   • الرابط شخصيّ يفتح التقييم بلا دخول: /f/<token> — HMAC لـ(الحملة، اللاعب، الانتهاء)، صالح ٧ أيّام.
//   • تذكيرٌ واحد بعد remind_after_hours لمن لم يقيّم، بالمنطق نفسه، بين ١١:٠٠ و٢١:٥٩ بتوقيت عمّان.
//   • إشعار التطبيق (الصندوق + الجهاز) للجمهور كلّه مع الدعوة، ولمن لم يقيّم مع التذكير.
//
// الطلبات أعلامٌ في experience_campaigns (wa_test_requested_at · wa_send_requested_at · remind_at)
// يلتقطها مؤقّتٌ في عملية الخادم وحدها — فطابور رقم الأعمال وتباعده يبقيان في عاملٍ واحد.
// كلّ علمٍ «يُحجز» بتحديثٍ مشروط قبل العمل، فلا يتكرّر إرسالٌ مع إعادة التشغيل أو تزامن نبضتين.
// ══════════════════════════════════════════════════════

import crypto from 'crypto';
import { sql, eq } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { env, publicBase } from '../config/env.js';
import { waConversations } from '../schemas/admin.schema.js';
import { normalizeAnyPhone } from '../utils/phone.util.js';
import { cloudConfigured } from './wa-transport/cloud.transport.js';
import { cloudWindowOpen, isWebReady } from './wa-transport/router.js';
import { getCampaign, notificationContent, type ExpCampaign } from './experience.service.js';

const rowsOf = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const LINK_TTL_DAYS = 7;
const CLOUD_MARGIN_MS = 15 * 60e3;       // لا نبدأ على ميتا إن بقي من نافذته أقلّ من ربع ساعة

// ── الرابط الشخصيّ ───────────────────────────────────
const linkKey = () => `exp-link:v1:${env.JWT_SECRET}`;
const signOf = (payload: string) => crypto.createHmac('sha256', linkKey()).update(payload).digest('base64url').slice(0, 22);

export function makeLinkToken(campaignId: number, playerId: number, ttlDays = LINK_TTL_DAYS): string {
  const exp = Math.floor(Date.now() / 1000) + ttlDays * 86400;
  const payload = `${campaignId}-${playerId}-${exp.toString(36)}`;
  return `${payload}-${signOf(payload)}`;
}

export function readLinkToken(token: string): { ok: true; campaignId: number; playerId: number } | { ok: false; code: 'BAD' | 'EXPIRED' } {
  const m = /^(\d{1,9})-(\d{1,9})-([0-9a-z]{1,10})-([A-Za-z0-9_-]{22})$/.exec(String(token || ''));
  if (!m) return { ok: false, code: 'BAD' };
  const want = Buffer.from(signOf(`${m[1]}-${m[2]}-${m[3]}`));
  const got = Buffer.from(m[4]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return { ok: false, code: 'BAD' };
  if (parseInt(m[3], 36) * 1000 < Date.now()) return { ok: false, code: 'EXPIRED' };
  return { ok: true, campaignId: Number(m[1]), playerId: Number(m[2]) };
}

export const linkUrl = (campaignId: number, playerId: number) => `${publicBase()}/f/${makeLinkToken(campaignId, playerId)}`;

/** الاسم الأوّل للتحيّة: أوّل كلمةٍ فيها حرف، بلا رموز — «🚧👷‍♂️ Tamer» ⟵ Tamer، «basem al…» ⟵ Basem */
export function greetName(name: string): string {
  const w = String(name || '').split(/\s+/).find(x => /\p{L}/u.test(x)) || '';
  const clean = w.replace(/[^\p{L}\p{M}'’-]/gu, '').replace(/[︀-️‌‍]/g, '');   // محدِّدات الإيموجي علاماتٌ (\p{M}) لا حروف
  return /^[a-z]/.test(clean) ? clean[0].toUpperCase() + clean.slice(1) : clean;
}

export function fillBody(tpl: string, name: string): string {
  const g = greetName(name);
  // «أهلاً {الاسم} 🎱» بلا اسم ⟵ «أهلاً 🎱» (لا فراغين)
  return String(tpl || '').replace(/ ?\{الاسم\}/g, g ? ` ${g}` : '').trim();
}

// ── الجمهور ──────────────────────────────────────────
interface Target { playerId: number; name: string; phone: string }
interface OutreachRow { audience: any; wa_body: string | null; wa_button: string | null; wa_reminder_body: string | null; remind_after_hours: number | null }

async function outreachRow(id: number): Promise<OutreachRow | null> {
  const db = getDB(); if (!db) return null;
  const [r] = rowsOf(await db.execute(sql`SELECT audience, wa_body, wa_button, wa_reminder_body, remind_after_hours FROM experience_campaigns WHERE id = ${id}`));
  return r || null;
}

async function audienceOf(o: OutreachRow): Promise<Target[]> {
  const db = getDB(); if (!db) return [];
  const gid = Number(o.audience?.bingoGameId);
  if (!gid) return [];
  // من أخذ ورقةً فعلاً (لعب) — لا من دخل الغرفة فقط
  return rowsOf(await db.execute(sql`
    SELECT p.id, p.name, p.phone FROM players p
     WHERE p.deleted_at IS NULL AND p.anonymized_at IS NULL
       AND EXISTS (SELECT 1 FROM bingo_cards c WHERE c.game_id = ${gid} AND c.player_id = p.id)
     ORDER BY p.id`)).map(r => ({ playerId: Number(r.id), name: String(r.name || ''), phone: String(r.phone || '') }));
}

// ── الإرسال لشخصٍ واحد ───────────────────────────────
interface SendOne { channel: 'cloud' | 'web' | null; messageId: number | null; error: string | null }

async function sendOne(c: ExpCampaign, o: OutreachRow, t: Target, body: string, kind: 'invite' | 'reminder' | 'test', only?: 'cloud' | 'web'): Promise<SendOne> {
  const db = getDB(); if (!db) return { channel: null, messageId: null, error: 'DB unavailable' };
  const norm = normalizeAnyPhone(t.phone);
  if (!norm) return { channel: null, messageId: null, error: 'رقمٌ غير صالح' };
  const { sendMessage } = await import('./whatsapp-inbox.service.js');
  const [conv] = await db.select().from(waConversations).where(eq(waConversations.phone, norm.local)).limit(1) as any[];
  const url = linkUrl(c.id, t.playerId);
  const meta = { experienceCampaign: c.id, kind };
  const tryCloud = only !== 'web' && !!conv && cloudConfigured() && cloudWindowOpen(conv, CLOUD_MARGIN_MS);
  if (tryCloud) {
    try {
      const res: any = await sendMessage({ kind: 'survey',
        conversationId: conv.id, source: 'outreach', lane: 'reply', forceChannel: 'cloud', meta,
        interactive: {
          type: 'cta_url',
          body: { text: body.slice(0, 1024) },
          action: { name: 'cta_url', parameters: { display_text: String(o.wa_button || 'قيّم التجربة').slice(0, 20), url } },
        },
      });
      return { channel: 'cloud', messageId: res?.message?.id ?? null, error: null };
    } catch (e: any) {
      if (only === 'cloud') return { channel: null, messageId: null, error: `ميتا: ${e?.message || e}` };
      console.warn(`⚠️ experience #${c.id} ميتا فشلت لـ${t.playerId}، إلى رقم الأعمال:`, e?.message);
    }
  } else if (only === 'cloud') {
    return { channel: null, messageId: null, error: 'نافذة ميتا مغلقة' };
  }
  if (!isWebReady()) return { channel: null, messageId: null, error: 'رقم الأعمال غير متّصل' };
  try {
    const res: any = await sendMessage({ kind: 'survey',
      ...(conv ? { conversationId: conv.id } : { phone: norm.local }),
      text: `${body}\n\n${url}`, source: 'outreach', lane: 'bulk', forceChannel: 'web', priority: 4, meta,
    });
    return { channel: 'web', messageId: res?.message?.id ?? null, error: null };
  } catch (e: any) {
    return { channel: null, messageId: null, error: String(e?.message || e).slice(0, 300) };
  }
}

async function logOutreach(id: number, entry: Record<string, any>): Promise<void> {
  const db = getDB(); if (!db) return;
  await db.execute(sql`UPDATE experience_campaigns
    SET outreach_log = COALESCE(outreach_log, '[]'::jsonb) || ${JSON.stringify([{ at: new Date().toISOString(), ...entry }])}::jsonb
    WHERE id = ${id}`).catch(() => {});
}

// ── التجربة: للمالك قبل الإرسال للكلّ ────────────────
async function runTest(id: number, phone: string): Promise<void> {
  const db = getDB(); if (!db) return;
  let c = await getCampaign(id); const o = await outreachRow(id);
  if (!c || !o?.wa_body) return;
  const norm = normalizeAnyPhone(phone);
  const [p] = norm ? rowsOf(await db.execute(sql`SELECT id, name, phone FROM players WHERE phone = ${norm.local} AND deleted_at IS NULL LIMIT 1`)) : [];
  if (!p) { await logOutreach(id, { test: true, error: 'لا لاعب بهذا الرقم', phone }); return; }
  // الرابط يحتاج حملةً غير مسوّدة؛ والموجّهة لا تظهر لغير جمهورها فلا ضرر من فتحها الآن
  if (c.status === 'draft') { await db.execute(sql`UPDATE experience_campaigns SET status = 'open', updated_at = NOW() WHERE id = ${id}`); c = (await getCampaign(id))!; }
  const t: Target = { playerId: Number(p.id), name: String(p.name || ''), phone: String(p.phone) };
  const body = fillBody(o.wa_body, t.name);
  // النسختان: ميتا (إن كانت نافذته مفتوحة) ورقم الأعمال — ليرى المالك الشكلين
  const cloud = await sendOne(c, o, t, body, 'test', 'cloud');
  const web = await sendOne(c, o, t, body, 'test', 'web');
  let reminderWeb: SendOne | null = null;
  if (o.wa_reminder_body) reminderWeb = await sendOne(c, o, t, fillBody(o.wa_reminder_body, t.name), 'test', 'web');
  const n = notificationContent(c);
  const { sendPushToPlayers } = await import('./fcm.service.js');
  await sendPushToPlayers([t.playerId], n.title, n.body, 'experience_review', { ...n.data, test: 1 }).catch(() => {});
  await logOutreach(id, { test: true, to: t.playerId, cloud, web, reminderWeb });
  console.log(`🧪 experience #${id} تجربة إلى ${t.playerId}: ميتا=${cloud.channel || cloud.error} · الأعمال=${web.channel || web.error}`);
}

// ── الإرسال للجمهور ──────────────────────────────────
async function runSend(id: number): Promise<void> {
  const db = getDB(); if (!db) return;
  let c = await getCampaign(id); const o = await outreachRow(id);
  if (!c || !o?.wa_body) { await logOutreach(id, { error: 'لا حملة أو لا نصّ واتساب' }); return; }
  if (c.status !== 'open') { await db.execute(sql`UPDATE experience_campaigns SET status = 'open', updated_at = NOW() WHERE id = ${id}`); c = (await getCampaign(id))!; }
  const targets = await audienceOf(o);
  // ميتا أوّلاً: نوافذها تُغلق مع الوقت، ورقم الأعمال يدخل طابوراً متباعداً على أيّ حال
  const convOpen = new Map<number, boolean>();
  for (const t of targets) {
    const norm = normalizeAnyPhone(t.phone);
    const [conv] = norm ? await db.select().from(waConversations).where(eq(waConversations.phone, norm.local)).limit(1) as any[] : [];
    convOpen.set(t.playerId, !!conv && cloudWindowOpen(conv, CLOUD_MARGIN_MS));
  }
  targets.sort((a, b) => Number(convOpen.get(b.playerId)) - Number(convOpen.get(a.playerId)));
  let cloud = 0, web = 0, failed = 0;
  for (const t of targets) {
    const done = rowsOf(await db.execute(sql`SELECT 1 FROM experience_recipients WHERE campaign_id = ${id} AND player_id = ${t.playerId} AND sent_at IS NOT NULL`));
    if (done.length) continue;
    const r = await sendOne(c, o, t, fillBody(o.wa_body, t.name), 'invite');
    if (r.channel === 'cloud') cloud++; else if (r.channel === 'web') web++; else failed++;
    await db.execute(sql`INSERT INTO experience_recipients (campaign_id, player_id, phone, channel, message_id, sent_at, error)
      VALUES (${id}, ${t.playerId}, ${t.phone}, ${r.channel}, ${r.messageId}, ${r.channel ? sql`NOW()` : null}, ${r.error})
      ON CONFLICT (campaign_id, player_id) DO UPDATE SET channel = EXCLUDED.channel, message_id = EXCLUDED.message_id,
        sent_at = EXCLUDED.sent_at, error = EXCLUDED.error`);
    if (r.channel === 'cloud') await new Promise(x => setTimeout(x, 1300 + Math.random() * 500));
  }
  const n = notificationContent(c);
  const { sendPushToPlayers } = await import('./fcm.service.js');
  await sendPushToPlayers(targets.map(t => t.playerId), n.title, n.body, 'experience_review', n.data).catch(e => console.warn('⚠️ experience push:', e?.message));
  const hours = Number(o.remind_after_hours || 0);
  await db.execute(sql`UPDATE experience_campaigns SET sent_at = NOW(), sent_count = ${targets.length}, sent_by = 'wa-outreach',
    remind_at = ${hours > 0 ? sql`NOW() + (${hours} * INTERVAL '1 hour')` : null}, updated_at = NOW() WHERE id = ${id}`);
  await logOutreach(id, { send: true, total: targets.length, cloud, web, failed });
  console.log(`🎯 experience #${id} أُرسلت: ${targets.length} (ميتا ${cloud} · الأعمال ${web} · فشل ${failed})`);
}

// ── التذكير ──────────────────────────────────────────
async function runReminder(id: number): Promise<void> {
  const db = getDB(); if (!db) return;
  const c = await getCampaign(id); const o = await outreachRow(id);
  if (!c || c.status !== 'open' || !o) return;
  const tpl = o.wa_reminder_body || o.wa_body;
  if (!tpl) return;
  const rows = rowsOf(await db.execute(sql`
    SELECT r.player_id, r.phone, p.name FROM experience_recipients r JOIN players p ON p.id = r.player_id
     WHERE r.campaign_id = ${id} AND r.sent_at IS NOT NULL AND r.reminded_at IS NULL
       AND p.deleted_at IS NULL AND p.anonymized_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM experience_responses x WHERE x.campaign_id = r.campaign_id AND x.player_id = r.player_id)`));
  let cloud = 0, web = 0, failed = 0;
  for (const row of rows) {
    const t: Target = { playerId: Number(row.player_id), name: String(row.name || ''), phone: String(row.phone || '') };
    const r = await sendOne(c, o, t, fillBody(tpl, t.name), 'reminder');
    if (r.channel === 'cloud') cloud++; else if (r.channel === 'web') web++; else failed++;
    await db.execute(sql`UPDATE experience_recipients SET reminder_channel = ${r.channel}, reminder_message_id = ${r.messageId},
      reminded_at = NOW(), reminder_error = ${r.error} WHERE campaign_id = ${id} AND player_id = ${t.playerId}`);
    if (r.channel === 'cloud') await new Promise(x => setTimeout(x, 1300 + Math.random() * 500));
  }
  if (rows.length) {
    const n = notificationContent(c);
    const { sendPushToPlayers } = await import('./fcm.service.js');
    await sendPushToPlayers(rows.map(r => Number(r.player_id)), `⏰ ${n.title}`, n.body, 'experience_review', n.data).catch(() => {});
  }
  await logOutreach(id, { reminder: true, total: rows.length, cloud, web, failed });
  console.log(`⏰ experience #${id} تذكير: ${rows.length} (ميتا ${cloud} · الأعمال ${web} · فشل ${failed})`);
}

// ── المؤقّت ──────────────────────────────────────────
let busy = false;
export async function experienceOutreachTick(): Promise<void> {
  const db = getDB(); if (!db || busy) return;
  busy = true;
  try {
    for (const r of rowsOf(await db.execute(sql`UPDATE experience_campaigns SET wa_test_requested_at = NULL
        WHERE wa_test_requested_at IS NOT NULL RETURNING id, wa_test_phone`))) {
      await runTest(Number(r.id), String(r.wa_test_phone || '')).catch(e => console.error('❌ experience test:', e?.message));
    }
    for (const r of rowsOf(await db.execute(sql`UPDATE experience_campaigns SET wa_sent_at = NOW()
        WHERE wa_send_requested_at IS NOT NULL AND wa_sent_at IS NULL RETURNING id`))) {
      await runSend(Number(r.id)).catch(e => console.error('❌ experience send:', e?.message));
    }
    // التذكير في ساعات النهار فقط — ميتا تخرج فوراً، فلا تذكير منتصف الليل
    for (const r of rowsOf(await db.execute(sql`UPDATE experience_campaigns SET reminded_at = NOW()
        WHERE remind_at IS NOT NULL AND remind_at <= NOW() AND reminded_at IS NULL AND status = 'open'
          AND EXTRACT(HOUR FROM NOW() AT TIME ZONE 'Asia/Amman') BETWEEN 11 AND 21 RETURNING id`))) {
      await runReminder(Number(r.id)).catch(e => console.error('❌ experience reminder:', e?.message));
    }
  } catch (e: any) {
    console.error('❌ experience tick:', e?.message);
  } finally { busy = false; }
}

export function startExperienceOutreach(): void {
  setInterval(() => { void experienceOutreachTick(); }, 30_000);
}

/** حالة الإرسال للوحة: المستلمون وقنواتهم ومن قيّم */
export async function outreachStatus(id: number) {
  const db = getDB(); if (!db) return null;
  const [s] = rowsOf(await db.execute(sql`SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE r.channel = 'cloud')::int AS cloud,
      COUNT(*) FILTER (WHERE r.channel = 'web')::int AS web,
      COUNT(*) FILTER (WHERE r.channel IS NULL)::int AS failed,
      COUNT(*) FILTER (WHERE m.status IN ('queued', 'sending'))::int AS queued,
      COUNT(*) FILTER (WHERE m.status IN ('delivered', 'read'))::int AS delivered,
      COUNT(*) FILTER (WHERE m.status = 'read')::int AS read,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM experience_responses x WHERE x.campaign_id = r.campaign_id AND x.player_id = r.player_id))::int AS responded,
      COUNT(*) FILTER (WHERE r.reminded_at IS NOT NULL)::int AS reminded
    FROM experience_recipients r LEFT JOIN wa_messages m ON m.id = r.message_id WHERE r.campaign_id = ${id}`));
  const [c] = rowsOf(await db.execute(sql`SELECT wa_sent_at, remind_at, reminded_at, outreach_log FROM experience_campaigns WHERE id = ${id}`));
  return { ...s, sentAt: c?.wa_sent_at ?? null, remindAt: c?.remind_at ?? null, remindedAt: c?.reminded_at ?? null, log: c?.outreach_log ?? [] };
}
