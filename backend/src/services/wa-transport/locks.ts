// ══════════════════════════════════════════════════════
// ⛔ قفل الإرسال — لكلّ قناة قفلها، ولكلّ رقم أعمالٍ قفله
// ══════════════════════════════════════════════════════
// كان قفلاً واحداً لميتا (wa_runtime_flags.sending_suspended). صار مفتاحاً لكلّ قناة:
// حظرُ ميتا لا يوقف رقم الأعمال، وحظرُ الجلسة لا يوقف ميتا.
//   sending_suspended:cloud       — يضعه callWaApi وأحداث صحّة ميتا ومراقب الصحّة، أو WA_SUSPENDED
//   sending_suspended:web         — الدون (الخطّ الأوّل): فصل الجلسة أو قيد tos_block أو تجمّدها
//   sending_suspended:web:<code>  — كلّ رقم أعمالٍ آخر بمفتاحه (العيلة 2026-12-11): حظرُ رقمٍ لا يوقف إخوته
// كلّها محفوظة في القاعدة (إعادة التشغيل لا ترفعها)، وتُرفع يدويّاً حصراً أو بقاعدة المراقب.

import { sql } from 'drizzle-orm';
import { getDB } from '../../config/db.js';
import { env } from '../../config/env.js';
import type { Channel } from './types.js';
import { transportSettings } from './settings.js';
import { resolveWebLine, flagSuffix, webLinesOrLegacy, lineConfigured } from './lines.js';

/** المفتاح: 'cloud' أو 'web' (الدون) أو 'web:<code>' */
const locks = new Map<string, string>();
const slot = (channel: Channel, lineId?: number | null): string =>
  channel === 'cloud' ? 'cloud' : `web${flagSuffix(resolveWebLine(lineId))}`;
const key = (s: string) => `sending_suspended:${s}`;

export function suspendSending(reason: string, channel: Channel = 'cloud', lineId?: number | null): void {
  const s = slot(channel, lineId);
  locks.set(s, reason);
  console.warn(`⛔ WA[${s}] sending suspended: ${reason}`);
  const db = getDB();
  if (db) db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at) VALUES (${key(s)}, ${JSON.stringify({ reason, at: new Date().toISOString() })}::jsonb, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`).catch(() => {});
}

export async function resumeSending(channel: Channel = 'cloud', lineId?: number | null): Promise<void> {
  const s = slot(channel, lineId);
  locks.delete(s);
  const db = getDB();
  if (db) await db.execute(sql`DELETE FROM wa_runtime_flags WHERE key = ${key(s)}`).catch(() => {});
  console.warn(`✅ WA[${s}] sending resumed`);
}

export async function loadSendingSuspension(): Promise<void> {
  try {
    const db = getDB(); if (!db) return;
    // المفتاح القديم (قبل القناتين) يخصّ ميتا — يُنقل إن بقي
    await db.execute(sql`UPDATE wa_runtime_flags SET key = 'sending_suspended:cloud'
      WHERE key = 'sending_suspended' AND NOT EXISTS (SELECT 1 FROM wa_runtime_flags WHERE key = 'sending_suspended:cloud')`).catch(() => {});
    const r: any = await db.execute(sql`SELECT key, value FROM wa_runtime_flags WHERE key LIKE 'sending_suspended:%'`);
    for (const row of (r?.rows ?? r ?? [])) {
      const s = String(row.key).slice('sending_suspended:'.length);
      if (row.value?.reason && (s === 'cloud' || s === 'web' || s.startsWith('web:'))) {
        locks.set(s, String(row.value.reason));
        console.warn(`⛔ WA[${s}] sending still suspended (persisted): ${row.value.reason}`);
      }
    }
  } catch { /* الجدول قد لا يكون موجوداً بعد */ }
}

/** سبب قفل قناة (ولرقم الأعمال: خطٍّ بعينه، والأوّل إن لم يُحدَّد)، أو null */
export function channelSuspendedReason(channel: Channel, lineId?: number | null): string | null {
  if (channel === 'cloud' && env.WA_SUSPENDED) return 'إجراء إنفاذ قائم من ميتا (WA_SUSPENDED=1)';
  return locks.get(slot(channel, lineId)) ?? null;
}

/** هل كلّ أرقام الأعمال مقفلة؟ سبب أوّلها إن كانت كلّها، وإلّا null */
function allWebLocked(): string | null {
  const ls = webLinesOrLegacy();
  if (!ls.length) return channelSuspendedReason('web');
  const rs = ls.map(l => channelSuspendedReason('web', l.id));
  return rs.every(Boolean) ? rs[0] : null;
}

/** القنوات التي يُرسَل منها الجماعيّ في الوضع الحاليّ — أساس «هل الإرسال متوقّف كلّيّاً؟» */
function bulkChannels(): Channel[] {
  const m = transportSettings().mode;
  const webReady = webLinesOrLegacy().some(lineConfigured);
  if (m === 'cloud_only' || !webReady) return ['cloud'];
  if (m === 'web_final' || m === 'family') return ['web'];
  return ['cloud', 'web'];
}

/**
 * بلا وسيط: سببٌ إن كان **كلّ** ما يُرسل منه الوضعُ الحاليّ مقفلاً، وإلّا null.
 * هكذا يتوقّف البثّ والجدولة حين لا قناة متاحة، ويستمرّان إن بقيت واحدة.
 * مع قناة: قفل تلك القناة وحدها (ورقم الأعمال: الخطّ المحدَّد أو الأوّل).
 */
export function sendingSuspendedReason(channel?: Channel, lineId?: number | null): string | null {
  if (channel) return channelSuspendedReason(channel, lineId);
  const chs = bulkChannels();
  const reasons = chs.map(ch => (ch === 'web' ? allWebLocked() : channelSuspendedReason(ch)));
  if (reasons.every(Boolean)) return reasons.length === 1 ? reasons[0] : reasons.map((r, i) => `${chs[i] === 'cloud' ? 'ميتا' : 'الجلسة'}: ${r}`).join(' · ');
  return null;
}

/** حالة القفلين معاً — للواجهة (web = الخطّ الأوّل كما كان)، و lines لكلّ رقم أعمال */
export function allLocks(): Record<Channel, string | null> & { lines: Record<string, string | null> } {
  const lines: Record<string, string | null> = {};
  for (const l of webLinesOrLegacy()) lines[l.code] = channelSuspendedReason('web', l.id);
  return { cloud: channelSuspendedReason('cloud'), web: channelSuspendedReason('web'), lines };
}
