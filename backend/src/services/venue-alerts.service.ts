/**
 * 🔔 تذكير حدّ الطلب (المرحلة ٢ من تنبيهات المكان — قرارات المالك 2026-12-11).
 *
 * الموظّف يرسل من الكونسول تذكيراً داخل التطبيق لمن عليه تكملة حدّ الطلب وهو جالسٌ في غرفةٍ حيّة:
 * لاعبٌ واحد أو مجموعة أو الكلّ. مرّتان كحدٍّ أقصى لكلّ لاعبٍ في الليلة.
 * - «عليه تكملة» = سطرٌ مفتوح في دفتر الليلة بتكملةٍ > 0 (لا ضيافة كاملة) — نفس حساب الفاتورة،
 *   فمن أُسقط عنه الحدّ أو غطّى حدّه الخاصّ أو دفع التكملة لا يظهر.
 * - الهاتف يقرأ تذكيره (pendingForPlayer) وينتظر انتهاء المراحل الممنوعة بنفسه، ثمّ يعلّم «ظهر» و«قرأه».
 * - طلب بما يكفي قبل أن يراه ⟵ يُلغى وحده.
 * - المفتاح «venue_min_reminder» مطفأ افتراضاً؛ موقع الاختبار يعمل دائماً (لا واتساب هنا، ولاعبوه مختبِرون).
 * النصوص كلّها من venue-alerts-copy.ts.
 */
import { sql } from 'drizzle-orm';
import type { Database } from '../config/db.js';
import { readVenueFlag, setVenueFlag, venueFlagActiveFor, REMINDER_FLAG, type VenueFlag } from './venue-flags.js';
import { nightLedger } from './fnb-ledger.service.js';
import { buildInvoiceData, minChargeOverrides, playersWhoPlayed, minWaivedPlayers } from './fnb-invoice.service.js';
import { reminderCopy, consoleStatus, cashierProof, flashCopy, type ReminderCopy, type FlashCopy } from './venue-alerts-copy.js';
import { activeOffer, offerUsedBy, flashActiveFor } from './flash-offers.service.js';

export const MAX_REMINDERS = 2;
/** التذكير المنتظر يخصّ الليلة: ما أُرسل قبل أكثر من هذا لا يظهر */
const PENDING_MAX_AGE_MS = 8 * 3600_000;
/** نفس «الغرفة الحيّة» في /room-attendance */
const LIVE_SESSION_MAX_AGE_MS = 18 * 3600_000;

const rowsOf = (r: any): any[] => r?.rows ?? r ?? [];
const n = (x: unknown) => parseFloat(String(x ?? '0')) || 0;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** المفتاح نفسه بشكله الجديد (الكلّ أو أماكن بعينها) — venue-flags.ts */
export async function reminderFlag(): Promise<VenueFlag> { return readVenueFlag(REMINDER_FLAG); }
export async function setReminderFlag(patch: { enabled?: boolean; locations?: number[] }, by: string): Promise<VenueFlag> {
  return setVenueFlag(REMINDER_FLAG, patch, by);
}
/** هل يعمل التذكير في هذا المكان الآن؟ موقع الاختبار دائماً، وغيره بالمفتاح أو بقائمة الأماكن */
export const reminderActiveFor = (locId: number) => venueFlagActiveFor(REMINDER_FLAG, locId);

export interface AlertRow {
  id: number; activityId: number; playerId: number; sentAt: Date; liveAtSend: boolean;
  shownAt: Date | null; ackAt: Date | null; cancelledAt: Date | null; cancelReason: string | null;
}
const toAlert = (x: any): AlertRow => ({
  id: Number(x.id), activityId: Number(x.activity_id), playerId: Number(x.player_id),
  sentAt: new Date(x.sent_at), liveAtSend: x.live_at_send === true,
  shownAt: x.shown_at ? new Date(x.shown_at) : null, ackAt: x.ack_at ? new Date(x.ack_at) : null,
  cancelledAt: x.cancelled_at ? new Date(x.cancelled_at) : null, cancelReason: x.cancel_reason ?? null,
});

/** كلّ تذكيرات الليلة لكلّ لاعب (الأقدم أوّلاً) */
async function alertsOfNight(db: Database, activityId: number): Promise<Map<number, AlertRow[]>> {
  const out = new Map<number, AlertRow[]>();
  try {
    const rs = rowsOf(await db.execute(sql`SELECT * FROM venue_alerts WHERE activity_id = ${activityId} AND kind = 'min_reminder' ORDER BY id`));
    for (const x of rs) { const a = toAlert(x); out.set(a.playerId, [...(out.get(a.playerId) || []), a]); }
  } catch { /* الجدول غير موجود بعد */ }
  return out;
}

/** آخر تذكيرٍ لكلّ لاعب في الليلة — للكاشير */
export async function remindersOfNight(db: Database, activityId: number): Promise<Map<number, AlertRow>> {
  const all = await alertsOfNight(db, activityId);
  return new Map([...all].map(([pid, l]) => [pid, l[l.length - 1]]));
}

/** ساعة آخر ظهورٍ لتذكيرٍ على شاشته — لسطر الفاتورة */
export async function shownReminderOf(db: Database, activityId: number, playerId: number): Promise<Date | null> {
  try {
    const [r] = rowsOf(await db.execute(sql`SELECT shown_at FROM venue_alerts WHERE activity_id = ${activityId} AND player_id = ${playerId}
      AND kind = 'min_reminder' AND shown_at IS NOT NULL ORDER BY shown_at DESC LIMIT 1`));
    return r?.shown_at ? new Date(r.shown_at) : null;
  } catch { return null; }
}

/** الجالسون الآن في غرفٍ حيّة لهذا المكان (الأحدث جلوساً لكلّ مقعد) */
async function liveSeats(db: Database, locId: number): Promise<Map<number, { activityId: number; activityName: string; seats: { playerId: number; seat: number; name: string }[] }>> {
  const since = new Date(Date.now() - LIVE_SESSION_MAX_AGE_MS).toISOString();
  const rs = rowsOf(await db.execute(sql`
    SELECT s.activity_id, a.name AS activity_name, sp.player_id, sp.physical_id, sp.player_name, sp.joined_at
    FROM sessions s JOIN activities a ON a.id = s.activity_id
    JOIN session_players sp ON sp.session_id = s.id
    WHERE s.status = 'active' AND s.created_at >= ${since}::timestamptz AND s.deleted_at IS NULL
      AND a.location_id = ${locId} AND a.deleted_at IS NULL AND (a.status IS NULL OR a.status <> 'cancelled')
      AND a.menu_ordering_enabled = true
    ORDER BY sp.joined_at`));
  const out = new Map<number, { activityId: number; activityName: string; bySeat: Map<number, any> }>();
  for (const x of rs) {
    const aid = Number(x.activity_id);
    if (!out.has(aid)) out.set(aid, { activityId: aid, activityName: x.activity_name, bySeat: new Map() });
    out.get(aid)!.bySeat.set(Number(x.physical_id), x);   // الأحدث يكتب فوق الأقدم
  }
  return new Map([...out].map(([aid, v]) => [aid, {
    activityId: aid, activityName: v.activityName,
    seats: [...v.bySeat.values()].filter(s => s.player_id != null)
      .map(s => ({ playerId: Number(s.player_id), seat: Number(s.physical_id), name: String(s.player_name || '') })),
  }]));
}

async function nightOrdered(db: Database, activityId: number, locId: number): Promise<Map<number, number>> {
  const rs = rowsOf(await db.execute(sql`SELECT player_id, SUM(total)::numeric AS t FROM orders
    WHERE activity_id = ${activityId} AND location_id = ${locId} AND status <> 'cancelled' AND player_id IS NOT NULL GROUP BY player_id`));
  return new Map(rs.map(x => [Number(x.player_id), r2(n(x.t))]));
}

export interface Target {
  playerId: number; seat: number; name: string; ordered: number; remaining: number;
  sends: number; canSend: boolean; status: string;
}
export interface BoardRoom {
  activityId: number; activityName: string; minimum: number;
  targets: Target[]; excluded: { seat: number; name: string; why: string }[];
}

/** لوحة الكونسول: من في الغرفة عليه تكملة، وحالة تذكيره، ومن لا يصله ولماذا */
export async function reminderBoard(db: Database, locId: number): Promise<{ enabled: boolean; rooms: BoardRoom[] }> {
  if (!(await reminderActiveFor(locId))) return { enabled: false, rooms: [] };
  const live = await liveSeats(db, locId);
  const rooms: BoardRoom[] = [];
  for (const room of live.values()) {
    const L = await nightLedger(db, locId, room.activityId);
    if (!L) continue;
    const owing = new Map(L.rows.filter(x => x.kind === 'open' && !x.fullComp && x.minTopup > 0).map(x => [x.playerId, x]));
    const waived = new Set(L.rows.filter(x => x.kind === 'open' && x.minWaived).map(x => x.playerId));
    const ordered = await nightOrdered(db, room.activityId, locId);
    const alerts = await alertsOfNight(db, room.activityId);
    const targets: Target[] = []; const excluded: BoardRoom['excluded'] = [];
    for (const s of room.seats) {
      const row = owing.get(s.playerId);
      const got = ordered.get(s.playerId) || 0;
      if (!row) {
        const why = waived.has(s.playerId) ? 'أُسقط عنه الحدّ'
          : got >= L.minimumCharge - 0.004 && L.minimumCharge > 0 ? 'طلب'
          : L.rows.some(x => x.playerId === s.playerId && x.kind !== 'open' && x.minTopup > 0) ? 'دفع الحدّ'
          : got > 0 ? 'طلب' : 'ما لعب بعد';
        excluded.push({ seat: s.seat, name: s.name, why });
        continue;
      }
      const list = (alerts.get(s.playerId) || []);
      const last = list.length ? list[list.length - 1] : null;
      targets.push({
        playerId: s.playerId, seat: s.seat, name: s.name, ordered: got, remaining: row.minTopup,
        sends: list.length, canSend: list.length < MAX_REMINDERS,
        status: consoleStatus(last && !last.cancelledAt ? last : null, got),
      });
    }
    targets.sort((a, b) => a.seat - b.seat);
    excluded.sort((a, b) => a.seat - b.seat);
    rooms.push({ activityId: room.activityId, activityName: room.activityName, minimum: L.minimumCharge, targets, excluded });
  }
  return { enabled: true, rooms };
}

/** الإرسال: كلّ معرّفٍ يُفحص من جديد على اللوحة — الواجهة قد تكون قديمة */
export async function sendReminders(db: Database, io: any, p: { locId: number; activityId: number; staffId: number | null; playerIds: number[] }) {
  const board = await reminderBoard(db, p.locId);
  if (!board.enabled) return { enabled: false, sent: [] as number[], skipped: [] as { playerId: number; reason: string }[] };
  const room = board.rooms.find(r => r.activityId === p.activityId);
  const sent: number[] = []; const skipped: { playerId: number; reason: string }[] = [];
  for (const pid of [...new Set(p.playerIds.map(Number).filter(Number.isFinite))]) {
    const t = room?.targets.find(x => x.playerId === pid);
    if (!t) { skipped.push({ playerId: pid, reason: 'ما عليه تكملة' }); continue; }
    if (!t.canSend) { skipped.push({ playerId: pid, reason: 'أُرسل مرّتين' }); continue; }
    let live = false;
    try { live = io ? (await io.in(`player:${pid}`).fetchSockets()).length > 0 : false; } catch { /* يُعدّ مغلقاً */ }
    const [row] = rowsOf(await db.execute(sql`INSERT INTO venue_alerts (location_id, activity_id, player_id, kind, remaining, sent_by, live_at_send)
      VALUES (${p.locId}, ${p.activityId}, ${pid}, 'min_reminder', ${t.remaining.toFixed(2)}, ${p.staffId}, ${live}) RETURNING id`));
    sent.push(Number(row.id));
    try { io?.to(`player:${pid}`).emit('venue:alert', { id: Number(row.id) }); } catch { /* يقرؤه عند الفتح */ }
  }
  if (sent.length) { try { io?.to(`location:${p.locId}`).emit('fnb:min-reminder', { activityId: p.activityId }); } catch { /* */ } }
  return { enabled: true, sent, skipped };
}

/** ما يحسبه الهاتف لنصّ التذكير والشريط: الحدّ، ما طلبه، الباقي */
async function minFigures(db: Database, locId: number, activityId: number, playerId: number) {
  const data = await buildInvoiceData(db, locId, activityId, playerId);
  if ('error' in data) return null;
  const [l] = rowsOf(await db.execute(sql`SELECT name, min_charge_enabled, minimum_charge FROM locations WHERE id = ${locId}`));
  const base = l?.min_charge_enabled === true ? n(l.minimum_charge) : 0;
  const minimum = (await minChargeOverrides(db, activityId)).get(playerId) ?? base;
  const ordered = (await nightOrdered(db, activityId, locId)).get(playerId) || 0;
  return { venue: String(l?.name || ''), minimum, ordered, remaining: data.minTopup, fullComp: data.fullComp === true };
}

/** تذكير اللاعب المنتظر (آخر واحدٍ لم يُقرأ ولم يُلغَ) — ويُلغى هنا إن غطّى حدّه */
/** تنبيه اللاعب المنتظر: تذكير حدّ الطلب أوّلاً (أرسله موظّفٌ بعينه)، ثمّ العرض السريع الشغّال في مكانه */
export type PendingAlert =
  | { kind: 'min_reminder'; id: number; sentAt: string; copy: ReminderCopy }
  | { kind: 'flash'; id: number; sentAt: string; itemId: number; copy: FlashCopy };

export async function pendingForPlayer(db: Database, io: any, playerId: number): Promise<PendingAlert | null> {
  return (await pendingReminder(db, io, playerId)) ?? (await pendingFlash(db, playerId));
}

async function pendingReminder(db: Database, io: any, playerId: number): Promise<PendingAlert | null> {
  let rs: any[] = [];
  try {
    // آخر تذكيرٍ وحده: الثاني يحلّ محلّ الأوّل، فقراءته تُنهي الاثنين
    rs = rowsOf(await db.execute(sql`SELECT * FROM venue_alerts WHERE player_id = ${playerId} AND kind = 'min_reminder'
      AND sent_at >= ${new Date(Date.now() - PENDING_MAX_AGE_MS).toISOString()}::timestamptz
      ORDER BY id DESC LIMIT 1`));
  } catch { return null; }
  const x = rs[0]; if (!x || x.ack_at || x.cancelled_at) return null;
  const a = toAlert(x); const locId = Number(x.location_id);
  if (!(await reminderActiveFor(locId))) return null;
  const f = await minFigures(db, locId, a.activityId, playerId);
  if (!f || f.fullComp || f.remaining <= 0.004) {
    await cancelRow(db, io, a.id, locId, a.activityId, 'طلب');
    return null;
  }
  // 🏷️ عرضٌ شغّال يغطّي الباقي ولم يستعمله ⟵ سطرٌ يربط التذكير به
  let tie: { itemName: string; offerPrice: number } | null = null;
  if (await flashActiveFor(locId)) {
    const o = await activeOffer(db, locId);
    if (o && o.offerPrice >= f.remaining - 0.004 && !(await offerUsedBy(db, o.id, playerId))) tie = { itemName: o.itemName, offerPrice: o.offerPrice };
  }
  return { kind: 'min_reminder', id: a.id, sentAt: a.sentAt.toISOString(), copy: reminderCopy({ ...f, sentAt: a.sentAt, liveAtSend: a.liveAtSend, tie }) };
}

/** غرفة اللاعب الحيّة الآن (آخر جلوس) — العرض يصل من يجلس في غرفةٍ حيّة بالمكان */
export async function liveRoomOf(db: Database, playerId: number): Promise<{ locId: number; activityId: number } | null> {
  const since = new Date(Date.now() - LIVE_SESSION_MAX_AGE_MS).toISOString();
  const [x] = rowsOf(await db.execute(sql`SELECT a.location_id, s.activity_id FROM session_players sp
    JOIN sessions s ON s.id = sp.session_id JOIN activities a ON a.id = s.activity_id
    WHERE sp.player_id = ${playerId} AND s.status = 'active' AND s.created_at >= ${since}::timestamptz AND s.deleted_at IS NULL
      AND a.deleted_at IS NULL AND a.menu_ordering_enabled = true
    ORDER BY sp.joined_at DESC LIMIT 1`));
  return x ? { locId: Number(x.location_id), activityId: Number(x.activity_id) } : null;
}

async function pendingFlash(db: Database, playerId: number): Promise<PendingAlert | null> {
  let room: { locId: number; activityId: number } | null = null;
  try { room = await liveRoomOf(db, playerId); } catch { return null; }
  if (!room || !(await flashActiveFor(room.locId))) return null;
  const o = await activeOffer(db, room.locId);
  if (!o || (await offerUsedBy(db, o.id, playerId))) return null;
  // صفٌّ واحد لكلّ لاعبٍ لكلّ عرض — يحمل «ظهر» و«قرأه»
  await db.execute(sql`INSERT INTO venue_alerts (location_id, activity_id, player_id, kind, offer_id, live_at_send)
    VALUES (${room.locId}, ${room.activityId}, ${playerId}, 'flash', ${o.id}, true)
    ON CONFLICT (offer_id, player_id) WHERE kind = 'flash' DO NOTHING`);
  const [x] = rowsOf(await db.execute(sql`SELECT id, sent_at, ack_at FROM venue_alerts WHERE kind = 'flash' AND offer_id = ${o.id} AND player_id = ${playerId}`));
  if (!x || x.ack_at) return null;
  const f = await minFigures(db, room.locId, room.activityId, playerId);
  const covers = !!f && !f.fullComp && f.remaining > 0.004 && o.offerPrice >= f.remaining - 0.004;
  const [l] = rowsOf(await db.execute(sql`SELECT name FROM locations WHERE id = ${room.locId}`));
  return {
    kind: 'flash', id: Number(x.id), sentAt: new Date(x.sent_at).toISOString(), itemId: o.menuItemId,
    copy: flashCopy({ venue: String(l?.name || ''), itemName: o.itemName, basePrice: o.basePrice, offerPrice: o.offerPrice, endsAt: o.endsAt, covers }),
  };
}

/** إطلاق عرضٍ أو إيقافه ⟵ كلّ جالسٍ في غرفةٍ حيّة بالمكان يسأل عن تنبيهه فوراً */
export async function notifyLivePlayers(db: Database, io: any, locId: number): Promise<number> {
  if (!io) return 0;
  const live = await liveSeats(db, locId);
  const ids = new Set<number>();
  for (const room of live.values()) for (const s of room.seats) ids.add(s.playerId);
  for (const pid of ids) { try { io.to(`player:${pid}`).emit('venue:alert', { kind: 'flash' }); } catch { /* يقرؤه بالمسح */ } }
  try { io.to(`location:${locId}`).emit('fnb:flash', {}); } catch { /* */ }
  return ids.size;
}

async function cancelRow(db: Database, io: any, id: number, locId: number, activityId: number, reason: string) {
  const r = rowsOf(await db.execute(sql`UPDATE venue_alerts SET cancelled_at = NOW(), cancel_reason = ${reason}
    WHERE id = ${id} AND cancelled_at IS NULL AND ack_at IS NULL RETURNING id`));
  if (r.length) { try { io?.to(`location:${locId}`).emit('fnb:min-reminder', { activityId }); } catch { /* */ } }
}

/** طلبٌ جديد ⟵ ما غطّى حدّه يُلغى تذكيره المنتظر فوراً (لا ينتظر فتح الهاتف) */
export async function cancelSatisfied(db: Database, io: any, activityId: number, playerId: number): Promise<void> {
  let rs: any[] = [];
  try {
    rs = rowsOf(await db.execute(sql`SELECT id, location_id FROM venue_alerts WHERE activity_id = ${activityId} AND player_id = ${playerId}
      AND kind = 'min_reminder' AND ack_at IS NULL AND cancelled_at IS NULL`));
  } catch { return; }
  if (!rs.length) return;
  const locId = Number(rs[0].location_id);
  const f = await minFigures(db, locId, activityId, playerId);
  if (f && !f.fullComp && f.remaining > 0.004) return;
  for (const x of rs) await cancelRow(db, io, Number(x.id), locId, activityId, 'طلب');
}

/** التذكير: «شوف المنيو» menu / «تمام» ok · العرض: «اطلبها» order / «مش هسّا» later */
const ACK_ACTIONS = ['menu', 'ok', 'order', 'later'];
async function touch(db: Database, io: any, playerId: number, id: number, set: 'shown' | 'ack', action?: string): Promise<boolean> {
  const r = rowsOf(set === 'shown'
    ? await db.execute(sql`UPDATE venue_alerts SET shown_at = COALESCE(shown_at, NOW()) WHERE id = ${id} AND player_id = ${playerId} RETURNING location_id, activity_id, kind`)
    : await db.execute(sql`UPDATE venue_alerts SET shown_at = COALESCE(shown_at, NOW()), ack_at = COALESCE(ack_at, NOW()),
        ack_action = COALESCE(ack_action, ${ACK_ACTIONS.includes(String(action)) ? String(action) : 'ok'})
        WHERE id = ${id} AND player_id = ${playerId} RETURNING location_id, activity_id, kind`));
  if (!r.length) return false;
  const ev = r[0].kind === 'flash' ? 'fnb:flash' : 'fnb:min-reminder';
  try { io?.to(`location:${Number(r[0].location_id)}`).emit(ev, { activityId: Number(r[0].activity_id) }); } catch { /* */ }
  return true;
}
export const markShown = (db: Database, io: any, playerId: number, id: number) => touch(db, io, playerId, id, 'shown');
export const markAck = (db: Database, io: any, playerId: number, id: number, action: string) => touch(db, io, playerId, id, 'ack', action);

/** شريط المنيو: يظهر لمن يسري عليه الحدّ الليلة والتذكير يعمل في مكانه */
export async function minStatus(db: Database, locId: number, activityId: number, playerId: number) {
  if (!(await reminderActiveFor(locId))) return { active: false };
  const f = await minFigures(db, locId, activityId, playerId);
  if (!f || f.fullComp || f.minimum <= 0) return { active: false };
  // الحدّ يسري على من لعب ولم يُسقَط عنه — قبل ذلك لا شريط («غطّيت» كانت ستكذب)
  if (!(await playersWhoPlayed(db, activityId)).includes(playerId)) return { active: false };
  if ((await minWaivedPlayers(db, activityId)).has(playerId)) return { active: false };
  const { stripText } = await import('./venue-alerts-copy.js');
  return { active: true, minimum: f.minimum, ordered: f.ordered, remaining: f.remaining, text: stripText(f.minimum, f.ordered, f.remaining) };
}

/** دليل الكاشير تحت سطرٍ فيه تكملة */
export function proofOf(r: AlertRow | undefined | null): string {
  return cashierProof(r && !r.cancelledAt ? r : null);
}
