/**
 * 🎛️ مفاتيح تنبيهات المكان (2026-12-11): «تذكير حدّ الطلب» و«العرض السريع».
 *
 * القيمة في wa_runtime_flags: { enabled, locations: number[], by, at }
 * - enabled = يعمل في كلّ الأماكن.
 * - locations = يعمل في هذه الأماكن وحدها (الإطلاق في The Hub أوّلاً، ثمّ الباقي).
 * - موقع الاختبار يعمل دائماً بلا مفتاح: لاعبوه مختبِرون ولا واتساب هنا.
 * القراءة مخبّأة ١٥ ثانية لكلّ مفتاح — تُستدعى مع كلّ سؤالٍ عن تنبيهٍ منتظر.
 */
import { sql } from 'drizzle-orm';
import { getDB } from '../config/db.js';

export const REMINDER_FLAG = 'venue_min_reminder';
export const FLASH_FLAG = 'venue_flash_sale';

export interface VenueFlag { enabled: boolean; locations: number[]; by?: string; at?: string }

const rowsOf = (r: any): any[] => r?.rows ?? r ?? [];
const cache = new Map<string, { v: VenueFlag; at: number }>();
const testCache = new Map<number, { t: boolean; at: number }>();

export async function readVenueFlag(key: string): Promise<VenueFlag> {
  const db = getDB(); if (!db) return { enabled: false, locations: [] };
  try {
    const [r] = rowsOf(await db.execute(sql`SELECT value FROM wa_runtime_flags WHERE key = ${key} LIMIT 1`));
    const v = r?.value || {};
    const locations = Array.isArray(v.locations) ? v.locations.map(Number).filter((x: number) => Number.isInteger(x) && x > 0) : [];
    return { enabled: v.enabled === true, locations, by: v.by, at: v.at };
  } catch { return { enabled: false, locations: [] }; }
}

/** تغييرٌ جزئيّ: ما لم يُرسل يبقى كما هو */
export async function setVenueFlag(key: string, patch: { enabled?: boolean; locations?: number[] }, by: string): Promise<VenueFlag> {
  const db = getDB(); if (!db) return { enabled: false, locations: [] };
  const cur = await readVenueFlag(key);
  const next: VenueFlag = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
    locations: Array.isArray(patch.locations)
      ? [...new Set(patch.locations.map(Number).filter(x => Number.isInteger(x) && x > 0))]
      : cur.locations,
    by, at: new Date().toISOString(),
  };
  await db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at)
    VALUES (${key}, ${JSON.stringify(next)}::jsonb, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`);
  cache.delete(key);
  return next;
}

async function isTestLocation(locId: number): Promise<boolean> {
  const hit = testCache.get(locId);
  if (hit && Date.now() - hit.at < 60_000) return hit.t;
  const db = getDB(); if (!db) return false;
  const [l] = rowsOf(await db.execute(sql`SELECT is_test_location FROM locations WHERE id = ${locId} LIMIT 1`));
  const t = l?.is_test_location === true;
  testCache.set(locId, { t, at: Date.now() });
  return t;
}

/** هل يعمل هذا التنبيه في هذا المكان الآن؟ */
export async function venueFlagActiveFor(key: string, locId: number): Promise<boolean> {
  if (!locId) return false;
  if (await isTestLocation(locId)) return true;
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > 15_000) { hit = { v: await readVenueFlag(key), at: Date.now() }; cache.set(key, hit); }
  return hit.v.enabled || hit.v.locations.includes(locId);
}
