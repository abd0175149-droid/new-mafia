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
}

export async function recordSent(db: any, nid: number, playerId: number, type: string, kind = ''): Promise<void> {
  await db.execute(sql`INSERT INTO push_receipts (notification_id, player_id, type, kind)
    VALUES (${nid}, ${playerId}, ${String(type || '').slice(0, 30)}, ${String(kind || '').slice(0, 24)})
    ON CONFLICT (notification_id) DO NOTHING`);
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
