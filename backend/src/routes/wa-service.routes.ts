// ══════════════════════════════════════════════════════
// 📮 رسائل الخدمات — /api/whatsapp/service-messages (أدمن فقط) — ق٨ (context/WA_MULTI_LINE_PLAN.md)
// ══════════════════════════════════════════════════════
// كلّ ما يرسله النادي بنفسه (تثبيت، تذكير، فاتورة، إلغاء، مقعد من الانتظار…) في مكانٍ واحد:
// في الطابور أم خرج، وصل أم قُرئ أم فشل — و«لم تصل» حين لم يجد الموجّه رقماً يصل اللاعب،
// و«إشعار التطبيق» حين ذهبت بديلاً عن واتساب. التجميع بالفعاليّة والنوع والوقت.
// المصدر: wa_messages.kind الذي يسمه كلّ مستدعٍ (اختبار test-wa-service-kinds يحرس الوسم).

import { Router, type Request, type Response } from 'express';
import { sql } from 'drizzle-orm';
import { authenticate, adminOnly } from '../middleware/auth.js';
import { getDB } from '../config/db.js';

const router = Router();
const rowsOf = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);

/** أنواع رسائل الخدمات وعناوينها — ما ليس هنا (bot، staff، broadcast) له شاشته */
export const SERVICE_KINDS: Record<string, { ar: string; emoji: string; group: 'booking' | 'money' | 'offers' | 'family' | 'other' }> = {
  res_confirm: { ar: 'تثبيت الحجز', emoji: '📌', group: 'booking' },
  reminder: { ar: 'تذكير قبل اللعبة', emoji: '⏰', group: 'booking' },
  arrival: { ar: 'متابعة الوصول', emoji: '🚪', group: 'booking' },
  cancel_notice: { ar: 'إلغاء فعاليّة', emoji: '🚫', group: 'booking' },
  waitlist_offer: { ar: 'مقعد من الانتظار', emoji: '🪑', group: 'booking' },
  invoice: { ar: 'فاتورة', emoji: '🧾', group: 'money' },
  cliq: { ar: 'رقم كليك', emoji: '💳', group: 'money' },
  group_offer: { ar: 'جيب صحابك', emoji: '👥', group: 'offers' },
  offer_notify: { ar: 'إعلان عرض', emoji: '📣', group: 'offers' },
  early_price: { ar: 'السعر المبكّر', emoji: '⏳', group: 'offers' },
  reward: { ar: 'نقاط ومكافآت', emoji: '🎁', group: 'offers' },
  survey: { ar: 'استبيان', emoji: '📝', group: 'other' },
  family_intro: { ar: 'تعارف العيلة', emoji: '👨‍👩‍👦', group: 'family' },
  otp: { ar: 'رمز تأكيد', emoji: '🔐', group: 'other' },
  outreach: { ar: 'رسالة من الصفحات', emoji: '📨', group: 'other' },
  admin_confirm: { ar: 'تأكيد إداريّ', emoji: '🛡️', group: 'other' },
  system_ack: { ar: 'ردّ آليّ', emoji: '✔️', group: 'other' },
  system: { ar: 'آليّة أخرى', emoji: '⚙️', group: 'other' },
};
const KIND_KEYS = Object.keys(SERVICE_KINDS);

export const STATUS_BUCKETS = ['queued', 'sent', 'delivered', 'read', 'failed', 'undelivered', 'push'] as const;
type Bucket = typeof STATUS_BUCKETS[number];

/** حالة الصفّ للشاشة: «لم تصل» و«إشعار» قبل حالة واتساب */
export function bucketOf(r: { status?: string | null; channel?: string | null; undelivered?: boolean | null }): Bucket {
  if (r.undelivered) return 'undelivered';
  if (r.channel === 'push') return 'push';
  const s = String(r.status || '');
  if (s === 'queued') return 'queued';
  if (s === 'delivered') return 'delivered';
  if (s === 'read' || s === 'played') return 'read';
  if (s === 'failed') return 'failed';
  return 'sent';
}

const BUCKET_SQL: Record<Bucket, string> = {
  undelivered: `(m.payload->>'undelivered') = 'true'`,
  push: `m.channel = 'push'`,
  queued: `m.status = 'queued' AND COALESCE(m.payload->>'undelivered','') <> 'true'`,
  delivered: `m.status = 'delivered'`,
  read: `m.status IN ('read','played')`,
  failed: `m.status = 'failed' AND COALESCE(m.payload->>'undelivered','') <> 'true'`,
  sent: `m.status NOT IN ('queued','delivered','read','played','failed') AND m.channel <> 'push'`,
};

const num = (k: string) => `CASE WHEN (m.payload->>'${k}') ~ '^[0-9]+$' THEN (m.payload->>'${k}')::int END`;
/** فعاليّة الرسالة: مباشرةً من الحمولة، أو عبر الحجز، أو عبر مهمّة التثبيت */
const ACTIVITY_EXPR = `COALESCE(${num('activityId')}, ${num('cancelNotice')}, ${num('arrivalLateReminder')}, r.activity_id, j.activity_id)`;

/** قلب الشاشة: يُستدعى من المسار، ومن اختبار القاعدة الحقيقيّة (test-wa-service-sql) بقاعدةٍ مؤقّتة */
export async function loadServiceMessages(db: any, query: Record<string, any>) {
  {
    const hours = Math.min(720, Math.max(1, Math.round(Number(query.hours) || 24)));
    const kind = KIND_KEYS.includes(String(query.kind || '')) ? String(query.kind) : '';
    const bucket = (STATUS_BUCKETS as readonly string[]).includes(String(query.status || '')) ? String(query.status) as Bucket : '';
    const activityId = Number(query.activityId) > 0 ? Math.round(Number(query.activityId)) : 0;
    const q = String(query.q || '').trim().slice(0, 40);
    const qDigits = q.replace(/[^0-9]/g, '');

    const kinds = sql.raw(KIND_KEYS.map(k => `'${k}'`).join(','));
    const base = sql`FROM wa_messages m
      JOIN wa_conversations c ON c.id = m.conversation_id
      LEFT JOIN reservations r ON r.id = (${sql.raw(num('reservationId'))})
      LEFT JOIN reservation_confirm_jobs j ON j.id = (${sql.raw(num('resConfirmJob'))})
      WHERE m.direction = 'out' AND m.deleted_at IS NULL AND m.kind IN (${kinds})
        AND m.created_at > NOW() - make_interval(hours => ${hours})`;

    // الملخّص على النافذة كلّها (بلا فلاتر الحالة والنوع) — الأرقام فوق الشاشة لا تتبدّل مع كلّ نقرة
    const sumRows = rowsOf(await db.execute(sql`SELECT m.kind,
        COUNT(*)::int AS total,
        ${sql.raw(STATUS_BUCKETS.map(b => `COUNT(*) FILTER (WHERE ${BUCKET_SQL[b]})::int AS "${b}"`).join(', '))}
      ${base} GROUP BY m.kind`));
    const byKind = sumRows.map(x => ({ kind: x.kind, ...SERVICE_KINDS[x.kind], total: x.total,
      ...Object.fromEntries(STATUS_BUCKETS.map(b => [b, Number(x[b]) || 0])) }))
      .sort((a: any, b: any) => b.total - a.total);
    const totals: Record<string, number> = { total: 0 };
    for (const b of STATUS_BUCKETS) totals[b] = 0;
    for (const k of byKind as any[]) { totals.total += k.total; for (const b of STATUS_BUCKETS) totals[b] += k[b]; }

    const actRows = rowsOf(await db.execute(sql`SELECT a.id, a.name, a.date, COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE ${sql.raw(BUCKET_SQL.failed)} OR ${sql.raw(BUCKET_SQL.undelivered)})::int AS bad
      FROM (SELECT ${sql.raw(ACTIVITY_EXPR)} AS aid, m.status, m.channel, m.payload ${base}) m
      JOIN activities a ON a.id = m.aid
      GROUP BY a.id, a.name, a.date ORDER BY a.date DESC LIMIT 30`));

    const filters = [
      kind ? sql`AND m.kind = ${kind}` : sql``,
      bucket ? sql`AND ${sql.raw(BUCKET_SQL[bucket])}` : sql``,
      activityId ? sql`AND ${sql.raw(ACTIVITY_EXPR)} = ${activityId}` : sql``,
      q ? (qDigits.length >= 4
        ? sql`AND (c.phone LIKE ${'%' + qDigits.slice(-9) + '%'})`
        : sql`AND (c.display_name ILIKE ${'%' + q + '%'} OR m.body ILIKE ${'%' + q + '%'})`) : sql``,
    ];
    const rows = rowsOf(await db.execute(sql`SELECT m.id, m.conversation_id, m.kind, m.status, m.channel, m.line_id,
        m.created_at, m.error_message, LEFT(m.body, 220) AS body, m.payload->>'_route' AS route,
        (m.payload->>'undelivered') = 'true' AS undelivered,
        c.display_name, c.phone, c.player_id, ${sql.raw(ACTIVITY_EXPR)} AS activity_id,
        o.not_before AS due_at, o.attempts, o.last_error,
        pr.delivered_at AS push_delivered, pr.opened_at AS push_opened, pr.read_at AS push_read
      FROM wa_messages m
      JOIN wa_conversations c ON c.id = m.conversation_id
      LEFT JOIN reservations r ON r.id = (${sql.raw(num('reservationId'))})
      LEFT JOIN reservation_confirm_jobs j ON j.id = (${sql.raw(num('resConfirmJob'))})
      LEFT JOIN wa_outbox o ON o.message_id = m.id
      LEFT JOIN push_receipts pr ON m.channel = 'push'
        AND pr.notification_id = (CASE WHEN (m.payload->'push'->>'notificationId') ~ '^[0-9]+$' THEN (m.payload->'push'->>'notificationId')::int END)
      WHERE m.direction = 'out' AND m.deleted_at IS NULL AND m.kind IN (${kinds})
        AND m.created_at > NOW() - make_interval(hours => ${hours})
        ${filters[0]} ${filters[1]} ${filters[2]} ${filters[3]}
      ORDER BY m.created_at DESC, m.id DESC LIMIT 400`));

    const actName = new Map(actRows.map(a => [Number(a.id), a]));
    return {
      success: true, hours, kinds: SERVICE_KINDS, totals, byKind,
      activities: actRows.map(a => ({ id: Number(a.id), name: a.name, date: a.date, total: a.total, bad: a.bad })),
      rows: rows.map(x => ({
        id: Number(x.id), conversationId: Number(x.conversation_id), kind: x.kind, bucket: bucketOf(x),
        status: x.status || '', channel: x.channel, lineId: x.line_id == null ? null : Number(x.line_id),
        at: x.created_at, dueAt: x.status === 'queued' ? x.due_at : null, attempts: Number(x.attempts) || 0,
        error: x.error_message || x.last_error || '', body: x.body || '', cold: x.route === 'cold',
        name: x.display_name || '', phone: x.phone || '', playerId: x.player_id == null ? null : Number(x.player_id),
        activityId: x.activity_id == null ? null : Number(x.activity_id),
        activityName: x.activity_id == null ? null : (actName.get(Number(x.activity_id))?.name ?? null),
        // 📬 الإشعار بديلاً: هل وصل الهاتف، فُتح، قُرئ (ق٩)
        push: x.channel === 'push' ? { deliveredAt: x.push_delivered || null, openedAt: x.push_opened || null, readAt: x.push_read || null } : null,
      })),
      truncated: rows.length >= 400,
    };
  }
}

router.get('/service-messages', authenticate, adminOnly, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ success: false, message: 'DB unavailable' });
  try {
    res.json(await loadServiceMessages(db, req.query as any));
  } catch (e: any) {
    console.error('service-messages:', e?.message);
    res.status(500).json({ success: false, message: 'تعذّر جلب رسائل الخدمات' });
  }
});

// ── 📬 متابعة الإشعارات (ق٩): لكلّ نوع — أُرسل، وصل الجهاز، فُتح، قُرئ ──
router.get('/push-receipts', authenticate, adminOnly, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ success: false, message: 'DB unavailable' });
  try {
    const { receiptStats, batchStats } = await import('../services/push-receipts.service.js');
    const days = Number(req.query.days) || 7;
    // الإرسالات الجماعيّة (صفحة الإشعارات والتلقائيّ) — كلّ واحدة بأعدادها
    res.json({ success: true, ...(await receiptStats(db, days)), batches: await batchStats(db, days) });
  } catch (e: any) {
    console.error('push-receipts:', e?.message);
    res.status(500).json({ success: false, message: 'تعذّر جلب متابعة الإشعارات' });
  }
});

export default router;
