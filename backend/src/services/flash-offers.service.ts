/**
 * 🏷️ العرض السريع (المرحلة ٣ من تنبيهات المكان — قرارات المالك 2026-12-11).
 *
 * من يدير الطلبات يختار صنفاً من منيو الليلة وسعراً أقلّ ومدّة؛ يصل لكلّ من في الغرف الحيّة بالمكان.
 * - عرضٌ واحد شغّال لكلّ مكان. لا باقات. السعر < سعر المنيو و≥ حصّة النادي (الفرق على المكان).
 * - وحدةٌ واحدة لكلّ لاعب بسعر العرض (الثانية بالعاديّ)، والإلغاء يعيد الحقّ، والسعر يُثبَّت لحظة الطلب.
 * - البند يُحفظ باسم «… (عرض)» ومعه flash_offer_id — المطبخ والفاتورة وواتساب يرونه بلا تعديل.
 * - المفتاح «venue_flash_sale» (venue-flags.ts): مطفأ افتراضاً، وموقع الاختبار يعمل دائماً.
 * لا يستورد venue-alerts.service (هو من يستورد هذا الملفّ لنافذة اللاعب).
 */
import { sql } from 'drizzle-orm';
import type { Database } from '../config/db.js';
import { venueFlagActiveFor, FLASH_FLAG } from './venue-flags.js';
import { nightEnd } from './venue-alerts-copy.js';

export const FLASH_DURATIONS = [15, 30, 60] as const;   // دقائق، أو null = «لنهاية الليلة»
export const OFFER_SUFFIX = ' (عرض)';

const rowsOf = (r: any): any[] => r?.rows ?? r ?? [];
const n = (x: unknown) => parseFloat(String(x ?? '0')) || 0;
const r2 = (x: number) => Math.round(x * 100) / 100;

export const flashActiveFor = (locId: number) => venueFlagActiveFor(FLASH_FLAG, locId);

export interface Offer {
  id: number; locationId: number; menuItemId: number; itemName: string;
  basePrice: number; offerPrice: number; startedAt: Date; endsAt: Date;
}
const toOffer = (x: any): Offer => ({
  id: Number(x.id), locationId: Number(x.location_id), menuItemId: Number(x.menu_item_id), itemName: String(x.item_name),
  basePrice: n(x.base_price), offerPrice: n(x.offer_price), startedAt: new Date(x.started_at), endsAt: new Date(x.ends_at),
});

/** منيو المكان الفعّال: موقع الاختبار قد يستعير منيو مكانٍ آخر (نفس effectiveMenuLocation) */
async function menuLocOf(db: Database, locId: number): Promise<number> {
  const [l] = rowsOf(await db.execute(sql`SELECT l.is_test_location, l.menu_source_location_id AS src, s.id AS src_ok
    FROM locations l LEFT JOIN locations s ON s.id = l.menu_source_location_id AND s.deleted_at IS NULL WHERE l.id = ${locId}`));
  return l?.is_test_location === true && l?.src_ok ? Number(l.src_ok) : locId;
}

/** العرض الشغّال الآن في المكان (لم يُوقف ولم تنتهِ مدّته) */
export async function activeOffer(db: Database, locId: number): Promise<Offer | null> {
  try {
    const [x] = rowsOf(await db.execute(sql`SELECT * FROM flash_offers WHERE location_id = ${locId}
      AND stopped_at IS NULL AND ends_at > NOW() ORDER BY id DESC LIMIT 1`));
    return x ? toOffer(x) : null;
  } catch { return null; }
}

/** وحداتٌ طُلبت بسعر العرض في طلباتٍ غير ملغاة */
export async function offerUnits(db: Database, offerId: number): Promise<number> {
  const [x] = rowsOf(await db.execute(sql`SELECT COALESCE(SUM(oi.quantity), 0)::int AS u FROM order_items oi
    JOIN orders o ON o.id = oi.order_id WHERE oi.flash_offer_id = ${offerId} AND o.status <> 'cancelled'`));
  return Number(x?.u || 0);
}

export async function offerUsedBy(db: Database, offerId: number, playerId: number): Promise<boolean> {
  const [x] = rowsOf(await db.execute(sql`SELECT 1 AS y FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE oi.flash_offer_id = ${offerId} AND o.player_id = ${playerId} AND o.status <> 'cancelled' LIMIT 1`));
  return !!x;
}

/** أصناف الإطلاق: منيو الليلة المتاح، بلا باقات */
export async function launchableItems(db: Database, locId: number): Promise<{ id: number; name: string; price: number; clubShare: number }[]> {
  const menuLoc = await menuLocOf(db, locId);
  const rs = rowsOf(await db.execute(sql`SELECT id, name, price, club_share FROM menu_items
    WHERE location_id = ${menuLoc} AND is_available = true AND deleted_at IS NULL AND COALESCE(is_bundle, false) = false
    ORDER BY name`));
  return rs.map(x => ({ id: Number(x.id), name: String(x.name), price: n(x.price), clubShare: n(x.club_share) }));
}

export async function offerBoard(db: Database, locId: number) {
  if (!(await flashActiveFor(locId))) return { enabled: false, active: null, items: [] as Awaited<ReturnType<typeof launchableItems>> };
  const o = await activeOffer(db, locId);
  return {
    enabled: true,
    active: o ? { ...o, ordered: await offerUnits(db, o.id) } : null,
    items: await launchableItems(db, locId),
  };
}

export async function launchOffer(db: Database, p: { locId: number; staffId: number | null; menuItemId: number; price: number; minutes: number | null }):
  Promise<{ ok: true; offer: Offer } | { ok: false; status: number; error: string }> {
  if (!(await flashActiveFor(p.locId))) return { ok: false, status: 409, error: 'العرض السريع مطفأ' };
  if (p.minutes !== null && !(FLASH_DURATIONS as readonly number[]).includes(p.minutes)) {
    return { ok: false, status: 400, error: 'المدّة: 15 أو 30 دقيقة أو ساعة أو لنهاية الليلة' };
  }
  const item = (await launchableItems(db, p.locId)).find(i => i.id === p.menuItemId);
  if (!item) return { ok: false, status: 400, error: 'الصنف غير متاح في منيو الليلة (أو باقة)' };
  const price = r2(p.price);
  if (!(price > 0) || price >= item.price) return { ok: false, status: 400, error: `سعر العرض لازم يكون أقلّ من ${item.price.toFixed(2)}` };
  if (price < item.clubShare) return { ok: false, status: 400, error: `أقلّ سعر ممكن ${item.clubShare.toFixed(2)} (حصّة النادي من الصنف)` };
  if (await activeOffer(db, p.locId)) return { ok: false, status: 409, error: 'في عرض شغّال — أوقفه أوّلاً' };
  const ends = p.minutes === null ? nightEnd(new Date()) : new Date(Date.now() + p.minutes * 60_000);
  const [x] = rowsOf(await db.execute(sql`INSERT INTO flash_offers (location_id, menu_item_id, item_name, base_price, offer_price, ends_at, created_by)
    VALUES (${p.locId}, ${item.id}, ${item.name}, ${item.price.toFixed(2)}, ${price.toFixed(2)}, ${ends.toISOString()}::timestamptz, ${p.staffId})
    RETURNING *`));
  return { ok: true, offer: toOffer(x) };
}

export async function stopOffer(db: Database, locId: number, staffId: number | null): Promise<boolean> {
  const r = rowsOf(await db.execute(sql`UPDATE flash_offers SET stopped_at = NOW(), stopped_by = ${staffId}, stop_reason = 'staff'
    WHERE location_id = ${locId} AND stopped_at IS NULL AND ends_at > NOW() RETURNING id`));
  return r.length > 0;
}

/** ما يقرؤه المنيو: العرض الشغّال، وهل استعمله هذا اللاعب */
export async function menuOffer(db: Database, locId: number, playerId: number) {
  if (!(await flashActiveFor(locId))) return null;
  const o = await activeOffer(db, locId);
  if (!o) return null;
  return {
    id: o.id, itemId: o.menuItemId, itemName: o.itemName, price: o.offerPrice, basePrice: o.basePrice,
    endsAt: o.endsAt.toISOString(), used: await offerUsedBy(db, o.id, playerId),
  };
}

/** بندٌ مبنيّ في POST /orders — الحقلان الأخيران يضيفهما العرض وحده */
export interface PricedLine {
  item: { id: number; name: string; price: string };
  quantity: number; unitPrice: number; options: any[]; components: any[];
  offerId?: number; name?: string;
}

/**
 * التسعير بالعرض: أوّل بندٍ من صنف العرض (ليس باقة) تُفصل منه وحدةٌ بسعر العرض + فروق خياراتها،
 * وما زاد يبقى بالسعر العاديّ. لاعبٌ استعمل العرض في طلبٍ غير ملغى لا يحصل عليه ثانيةً.
 * سباق طلبين في اللحظة نفسها قد يعطي وحدتين — مقبول (نادر، والفرق على المكان).
 */
export async function applyOfferToLines<T extends PricedLine>(db: Database, locId: number, playerId: number, lines: T[]): Promise<T[]> {
  if (!(await flashActiveFor(locId))) return lines;
  const o = await activeOffer(db, locId);
  if (!o) return lines;
  const i = lines.findIndex(l => l.item.id === o.menuItemId && l.components.length === 0);
  if (i < 0) return lines;
  if (await offerUsedBy(db, o.id, playerId)) return lines;
  const l = lines[i];
  const delta = l.unitPrice - n(l.item.price);   // فروق الخيارات تبقى للاعب كما هي
  const offerLine = { ...l, quantity: 1, unitPrice: r2(o.offerPrice + delta), offerId: o.id, name: l.item.name + OFFER_SUFFIX } as T;
  const out = [...lines];
  out.splice(i, 1, offerLine, ...(l.quantity > 1 ? [{ ...l, quantity: l.quantity - 1 } as T] : []));
  return out;
}
