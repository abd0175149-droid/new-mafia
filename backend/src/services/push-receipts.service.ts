// ══════════════════════════════════════════════════════
// 📬 متابعة الإشعارات — ق٩ (context/WA_MULTI_LINE_PLAN.md)
// ══════════════════════════════════════════════════════
// «أُرسل» وحده لا يكفي: FCM يقبل الرسالة ولا يقول إن وصلت الهاتف. لكلّ إشعارٍ فرديّ
// (sendPushToPlayer) إيصالٌ بأربع لحظات:
//   sent_at       — قبله مزوّد الإشعارات (FCM أو Web Push)
//   delivered_at  — الجهاز استلمه (عامل الخدمة في الويب، أو التطبيق في الخلفية والواجهة)
//   opened_at     — اللاعب ضغطه
//   read_at       — قرأه في «إشعاراتي» (أو حذفه منها بعد أن رآه)
// الإيصال جدولٌ مستقلّ لا عمود في player_notifications: إشعارات المحادثات تُحذف عند فتحها،
// والمتابعة يجب أن تبقى بعدها.
// الجهاز يردّ بلا جلسة (عامل الخدمة لا يملك رمز الدخول، ومعالج الخلفية في أندرويد كذلك)،
// فيحمل الإشعار توقيعاً قصيراً لرقمه (HMAC) — لا يؤكّد إشعاراً إلّا من استلمه.

import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { env } from '../config/env.js';

const rowsOf = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const KEY = () => `${env.JWT_SECRET}:push-ack:v1`;

/** توقيع رقم الإشعار — ٢٢ حرفاً (١٣٢ بت) يكفي ويبقى صغيراً في الحمولة */
export function ackSig(nid: number): string {
  return crypto.createHmac('sha256', KEY()).update(String(Math.trunc(nid))).digest('base64url').slice(0, 22);
}

export function verifyAck(nid: number, sig: unknown): boolean {
  if (!Number.isInteger(nid) || nid <= 0 || typeof sig !== 'string' || sig.length !== 22) return false;
  const a = Buffer.from(ackSig(nid)), b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** حقول تُضاف لحمولة الجهاز وحدها (لا تُخزَّن في صندوق اللاعب) */
export function ackFields(nid: number | null | undefined): Record<string, string> {
  return nid ? { nid: String(nid), ack: ackSig(nid) } : {};
}

export async function ensurePushReceipts(db: any): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS push_receipts (
      notification_id INTEGER PRIMARY KEY,
      player_id INTEGER NOT NULL,
      type VARCHAR(30) NOT NULL DEFAULT '',
      kind VARCHAR(24) NOT NULL DEFAULT '',
      sent_at TIMESTAMP DEFAULT NOW() NOT NULL,
      delivered_at TIMESTAMP,
      opened_at TIMESTAMP,
      read_at TIMESTAMP,
      platform VARCHAR(12)
    )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_push_receipts_sent ON push_receipts(sent_at DESC)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_push_receipts_player ON push_receipts(player_id, read_at)`);
  // 📣 الإرسال الجماعيّ: صفٌّ لكلّ إرسالة (من صفحة الإشعارات أو تلقائيّ)، وإيصال كلّ لاعب يحمل رقمها
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS push_batches (
      id SERIAL PRIMARY KEY,
      type VARCHAR(30) NOT NULL DEFAULT '',
      title VARCHAR(200) NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      source VARCHAR(10) NOT NULL DEFAULT 'auto',
      target VARCHAR(120) NOT NULL DEFAULT '',
      created_by VARCHAR(80) NOT NULL DEFAULT '',
      recipients INTEGER NOT NULL DEFAULT 0,
      with_device INTEGER NOT NULL DEFAULT 0,
      sent INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW() NOT NULL,
      finished_at TIMESTAMP
    )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_push_batches_time ON push_batches(created_at DESC)`);
  await db.execute(sql`ALTER TABLE push_receipts ADD COLUMN IF NOT EXISTS batch_id INTEGER`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_push_receipts_batch ON push_receipts(batch_id) WHERE batch_id IS NOT NULL`);
}

export async function recordSent(db: any, nid: number, playerId: number, type: string, kind = ''): Promise<void> {
  await db.execute(sql`INSERT INTO push_receipts (notification_id, player_id, type, kind)
    VALUES (${nid}, ${playerId}, ${String(type || '').slice(0, 30)}, ${String(kind || '').slice(0, 24)})
    ON CONFLICT (notification_id) DO NOTHING`);
}

// ── الإرسال الجماعيّ ─────────────────────────────────
export type BatchSource = 'admin' | 'auto';
export interface BatchOpts { source?: BatchSource; target?: string; by?: string }

/** يفتح صفّ إرسالةٍ جماعيّة ويعيد رقمها (null عند الفشل — الإرسال لا يتوقّف لأجل المتابعة) */
export async function startBatch(db: any, b: { type: string; title: string; body: string; recipients: number } & BatchOpts): Promise<number | null> {
  try {
    const r = rowsOf(await db.execute(sql`INSERT INTO push_batches (type, title, body, source, target, created_by, recipients)
      VALUES (${String(b.type || '').slice(0, 30)}, ${String(b.title || '').slice(0, 200)}, ${String(b.body || '').slice(0, 2000)},
        ${b.source === 'admin' ? 'admin' : 'auto'}, ${String(b.target || '').slice(0, 120)}, ${String(b.by || '').slice(0, 80)},
        ${Math.max(0, Math.trunc(b.recipients) || 0)})
      RETURNING id`));
    return r[0]?.id ? Number(r[0].id) : null;
  } catch (e: any) { console.warn('⚠️ push batch:', e?.message); return null; }
}

/** إيصالات من قبله المزوّد في إرسالةٍ واحدة — إدراجٌ واحد لكلّ ٥٠٠.
 *  إشعارٌ مدموجٌ بالوسم يعود برقمه القديم: الإيصال يبدأ من جديد لأنّه إشعارٌ جديدٌ على الهاتف */
export async function recordSentMany(db: any, rows: Array<{ nid: number; playerId: number }>, type: string, kind = '', batchId: number | null = null): Promise<number> {
  const t = String(type || '').slice(0, 30), k = String(kind || '').slice(0, 24);
  const clean = rows.filter(r => Number.isInteger(r.nid) && r.nid > 0 && Number.isInteger(r.playerId) && r.playerId > 0);
  for (let off = 0; off < clean.length; off += 500) {
    const part = clean.slice(off, off + 500);
    await db.execute(sql`INSERT INTO push_receipts (notification_id, player_id, type, kind, batch_id)
      VALUES ${sql.join(part.map(r => sql`(${r.nid}, ${r.playerId}, ${t}, ${k}, ${batchId})`), sql`, `)}
      ON CONFLICT (notification_id) DO UPDATE SET sent_at = NOW(), delivered_at = NULL, opened_at = NULL, read_at = NULL,
        platform = NULL, type = EXCLUDED.type, kind = EXCLUDED.kind, batch_id = EXCLUDED.batch_id`);
  }
  return clean.length;
}

/** الإيصال يُكتب قبل الإرسال (الهاتف يردّ «وصل» خلال ثوانٍ، والإرسال الكبير يطول) —
 *  ومن لم يقبله المزوّد لأيٍّ من أجهزته يُرفع إيصاله بعد الإرسال (لم يُرسَل فلا يُحسب) */
export async function dropUnsent(db: any, nids: number[]): Promise<void> {
  const ids = nids.filter(n => Number.isInteger(n) && n > 0);
  for (let off = 0; off < ids.length; off += 500) {
    const part = ids.slice(off, off + 500);
    await db.execute(sql`DELETE FROM push_receipts WHERE notification_id IN (${sql.join(part.map(n => sql`${n}`), sql`, `)})
      AND delivered_at IS NULL AND opened_at IS NULL AND read_at IS NULL`);
  }
}

export async function finishBatch(db: any, id: number | null, c: { withDevice: number; sent: number }): Promise<void> {
  if (!id) return;
  await db.execute(sql`UPDATE push_batches SET with_device = ${Math.max(0, c.withDevice | 0)}, sent = ${Math.max(0, c.sent | 0)}, finished_at = NOW()
    WHERE id = ${id}`).catch((e: any) => console.warn('⚠️ push batch finish:', e?.message));
}

/** الإرسالات الجماعيّة في النافذة، ولكلّ واحدة: كم وصل وفُتح وقُرئ (من إيصالات لاعبيها) */
export async function batchStats(db: any, days: number, limit = 60) {
  const d = Math.min(90, Math.max(1, Math.round(days) || 7));
  const rows = rowsOf(await db.execute(sql`SELECT b.id, b.type, b.title, b.body, b.source, b.target, b.created_by,
      b.recipients, b.with_device, b.sent, b.created_at, b.finished_at,
      COUNT(pr.notification_id)::int AS tracked,
      COUNT(pr.delivered_at)::int AS delivered,
      COUNT(pr.opened_at)::int AS opened,
      COUNT(pr.read_at)::int AS read
    FROM push_batches b LEFT JOIN push_receipts pr ON pr.batch_id = b.id
    WHERE b.created_at > NOW() - make_interval(days => ${d})
    GROUP BY b.id ORDER BY b.created_at DESC LIMIT ${Math.min(200, Math.max(1, limit))}`));
  // عمود TIMESTAMP بلا منطقة = توقيت UTC (الخادم يكتب NOW() بـUTC) — نرسله ISO صريحاً وإلّا أزاحه المتصفّح ٣ ساعات
  const iso = (v: any): string | null => v instanceof Date ? v.toISOString()
    : v ? new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(String(v)) ? String(v) : String(v).replace(' ', 'T') + 'Z').toISOString() : null;
  return rows.map(r => ({
    id: Number(r.id), type: r.type, title: r.title, body: r.body, source: r.source, target: r.target, by: r.created_by,
    recipients: Number(r.recipients) || 0, withDevice: Number(r.with_device) || 0, sent: Number(r.sent) || 0,
    tracked: Number(r.tracked) || 0, delivered: Number(r.delivered) || 0, opened: Number(r.opened) || 0, read: Number(r.read) || 0,
    createdAt: iso(r.created_at), finishedAt: iso(r.finished_at),
  }));
}

export type AckEvent = 'delivered' | 'opened';
const PLATFORMS = ['web', 'ios', 'android'];

/** ردّ الجهاز. الفتح يعني الاستلام أيضاً (قد يُفتح ولم يصل ردّ الاستلام: خلفيّة مقتولة). يُعيد هل وُجد الإيصال */
export async function recordAck(db: any, nid: number, event: AckEvent, platform?: string): Promise<boolean> {
  const p = PLATFORMS.includes(String(platform)) ? String(platform) : null;
  const r = rowsOf(await db.execute(sql`UPDATE push_receipts SET
      delivered_at = COALESCE(delivered_at, NOW()),
      opened_at = CASE WHEN ${event} = 'opened' THEN COALESCE(opened_at, NOW()) ELSE opened_at END,
      platform = COALESCE(platform, ${p})
    WHERE notification_id = ${nid} RETURNING notification_id`));
  return r.length > 0;
}

/** قرأه في «إشعاراتي» — nid=null: كلّها (اقرأ الكلّ) */
export async function markRead(db: any, playerId: number, nid: number | null): Promise<void> {
  if (nid) {
    await db.execute(sql`UPDATE push_receipts SET read_at = COALESCE(read_at, NOW()), delivered_at = COALESCE(delivered_at, NOW())
      WHERE notification_id = ${nid} AND player_id = ${playerId}`);
  } else {
    await db.execute(sql`UPDATE push_receipts SET read_at = NOW(), delivered_at = COALESCE(delivered_at, NOW())
      WHERE player_id = ${playerId} AND read_at IS NULL`);
  }
}

/** ملخّص لشاشة المتابعة: لكلّ نوع، كم أُرسل ووصل وفُتح وقُرئ في النافذة */
export async function receiptStats(db: any, days: number) {
  const d = Math.min(90, Math.max(1, Math.round(days) || 7));
  const rows = rowsOf(await db.execute(sql`SELECT type,
      COUNT(*)::int AS sent,
      COUNT(delivered_at)::int AS delivered,
      COUNT(opened_at)::int AS opened,
      COUNT(read_at)::int AS read,
      ROUND(EXTRACT(EPOCH FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY delivered_at - sent_at)))::int AS med_deliver_sec
    FROM push_receipts WHERE sent_at > NOW() - make_interval(days => ${d})
    GROUP BY type ORDER BY sent DESC LIMIT 40`));
  const platforms = rowsOf(await db.execute(sql`SELECT COALESCE(platform, 'unknown') AS platform, COUNT(*)::int AS n
    FROM push_receipts WHERE sent_at > NOW() - make_interval(days => ${d}) AND delivered_at IS NOT NULL
    GROUP BY 1 ORDER BY n DESC`));
  const total = { sent: 0, delivered: 0, opened: 0, read: 0 };
  for (const r of rows) for (const k of Object.keys(total) as Array<keyof typeof total>) total[k] += Number(r[k]) || 0;
  return { days: d, total, byType: rows.map(r => ({ ...r, med_deliver_sec: r.med_deliver_sec == null ? null : Number(r.med_deliver_sec) })), platforms };
}
