// ══════════════════════════════════════════════════════
// 💰 دفتر المكان — F&B Ledger (إعادة بناء الكونسول 2026-10-30)
//
// نموذج المال (قرارات المالك المقفلة 2026-10-30):
//   • الطلبات وفروق الخيارات وتكملة الحدّ الأدنى والماء ⟵ للمكان كاملةً.
//   • ضريبة الخدمة (2026-11-13) ⟵ للمكان كاملةً: تدخل «للمكان» ولا تدخل حساب النادي إطلاقاً.
//   • دخوليّة اللعبة ⟵ للنادي (وخصم مشروب الولاء على حسابه). حصّة النادي من المنيو صفر.
//   • ما في صندوق المكان = الفواتير المحصّلة = للمكان + للنادي.
//   • باقٍ على المكان للنادي = دخوليّاتٌ حصّلها − ما سلّمه (تراكميّ، لا يتبع الفترة).
//   • لم يُحصَّل = فواتير مفتوحة + طلباتٌ بلا فاتورة + تكملة من لعب ولم يُفوتَر.
//
// المصدر الوحيد لكلّ رقم: لقطات order_invoices المحصّلة، والحساب الحيّ للجزء المفتوح
// بنفس قواعد buildInvoiceData — فما يراه الكاشير سطراً هو ما يجمعه «الحساب».
// ══════════════════════════════════════════════════════

import { eq, and, ne, inArray, isNull, sql, desc } from 'drizzle-orm';
import type { Database } from '../config/db.js';
import { orders, orderInvoices, venueHandovers } from '../schemas/fnb.schema.js';
import { activities, bookings, locations, staff } from '../schemas/admin.schema.js';
import { players } from '../schemas/player.schema.js';
import { playersWhoPlayed, playersPresent, waterItemOf, SEAT_SOURCES, serviceRateOf, serviceChargeOf, venueDiscountOf, minWaivedPlayers, minChargeOverrides, minCreditOf } from './fnb-invoice.service.js';

const n = (x: unknown) => { const v = parseFloat(String(x ?? '0')); return Number.isFinite(v) ? v : 0; };
const r2 = (x: number) => Math.round(x * 100) / 100;
const rows = (r: any): any[] => r?.rows ?? r ?? [];
/** تاريخ الفعاليّة من استعلامٍ خام يصل نصّاً بلا منطقة («2026-10-29 16:30:00») — والعمود UTC.
 *  بلا هذا يقرؤه متصفّح الهاتف بتوقيت عمّان (الساعة تتأخّر ٣) أو يرفضه سفاري القديم. */
const isoUtc = (d: unknown): string => d instanceof Date ? d.toISOString()
  : typeof d === 'string' && !/[zZ]|[+-]\d\d:?\d\d$/.test(d) ? d.replace(' ', 'T') + 'Z' : String(d ?? '');

/** مهلة التراجع عن التحصيل — التوست يعرض الزرّ ٦ ثوانٍ، والخادم يتسامح دقيقتين */
export const UNDO_WINDOW_MS = 120_000;

export interface LedgerRow {
  key: string;
  /** open لم يُحصَّل · paid محصَّل · writeoff «لم يدفع» (دين/خسارة) · debt دينٌ قائم من ليلةٍ سابقة */
  kind: 'open' | 'paid' | 'writeoff' | 'debt';
  playerId: number;
  playerName: string;
  seat: number | null;
  bookingId: number | null;
  invoiceId: number | null;
  invoiceNo: number | null;
  printedAt: Date | null;
  isPaid: boolean;
  paidAt: Date | null;
  paidById: number | null;
  paidByName: string;
  canUndoUntil: string | null;
  ordersCount: number;
  ordersTotal: number;
  minTopup: number;
  /** 💳 تكملةٌ مدفوعة سابقاً تُطرح من هذا الصفّ (المحصَّلة من لقطتها) */
  minCredit: number;
  waterCharge: number;
  loyaltyDiscount: number;
  /** 🧾 ضريبة الخدمة: النسبة (٪) والمبلغ — المحصَّلة من لقطتها، والمفتوحة بنسبة المكان الآن */
  serviceRate: number;
  serviceAmount: number;
  gameFee: number;
  grandTotal: number;
  isFree: boolean;
  /** 💳 أُسقط عنه الحدّ الأدنى في هذه الليلة (min_charge_waivers) */
  minWaived?: boolean;
  /** طلبٌ مفتوح لم تُصدَر له فاتورة بعد (تُصدَر عند التحصيل) */
  noInvoice: boolean;
  /** 💵 (2026-11-01) المحصَّلة: cash | card | cliq، ورقم الدفعة، واسم من دفعها إن لم يكن صاحبها */
  payMethod: string | null;
  paymentId: number | null;
  paidForBy: string | null;
  /** 👥 المفتوحة: مجموعته في «جيب صحابك» — زرّ «مجموعته» في الدفع يختارها معاً */
  groupId: number | null;
  /** 🎁 ضيافة كاملة: المستحقّ صفر وcompAmount قيمة ما قُدّم (يتحمّلها المكان) */
  fullComp: boolean;
  compAmount: number;
  /** 🏷️ خصم المكان: المحصَّلة من لقطتها، والمفتوحة من فاتورتها بسقف قيمة المكان */
  venueDiscount: number;
  venueDiscountReason: string | null;
  /** 🧾 «لم يدفع»: السبب، ولصفّ الدين القديم تاريخ ليلته */
  writeoffReason: string | null;
  debtFrom: Date | null;
  /** 🔔 المفتوح بتكملة: ما جرى لتذكير حدّ الطلب («ذُكّر 22:40 · قرأه 22:41») — حين التذكير مفعّل للمكان */
  reminderProof?: string | null;
}

export interface NightLedger {
  activityId: number;
  activityName: string;
  activityDate: Date;
  gameFeeEnabled: boolean;
  minChargeEnabled: boolean;
  minimumCharge: number;
  autoWaterEnabled: boolean;
  waterPrice: number;
  /** 🧾 نسبة ضريبة الخدمة في المكان الآن (٪) — صفر = بلا */
  serviceRate: number;
  rows: LedgerRow[];
  totals: { collected: number; due: number; total: number; paidCount: number; dueCount: number;
    writtenOff?: { debt: number; loss: number; count: number }; oldDebt?: number; comp?: number };
}

/**
 * دفتر ليلةٍ واحدة: كلّ فاتورةٍ محصَّلة سطر، ولكلّ لاعبٍ عليه مستحقٌّ سطرٌ مفتوح.
 * استعلاماتٌ مجمّعة (لا استعلاماً لكلّ لاعب) إلا خصم الولاء — لاعبون قلائل.
 */
export async function nightLedger(db: Database, locId: number, activityId: number): Promise<NightLedger | null> {
  const [act] = await db.select({
    id: activities.id, name: activities.name, date: activities.date,
    addGameFee: activities.addGameFeeToBill, basePrice: activities.basePrice,
  }).from(activities)
    .where(and(eq(activities.id, activityId), eq(activities.locationId, locId), isNull(activities.deletedAt))).limit(1);
  if (!act) return null;

  const [locRow] = await db.select({
    minChargeEnabled: locations.minChargeEnabled, minimumCharge: locations.minimumCharge, autoWater: locations.autoWater,
    serviceRate: locations.serviceRate,
  }).from(locations).where(eq(locations.id, locId)).limit(1);
  const serviceRate = serviceRateOf(locRow?.serviceRate);
  const minCharge = locRow?.minChargeEnabled === true ? n(locRow.minimumCharge) : 0;
  const water = locRow?.autoWater === true ? await waterItemOf(db, locId) : null;

  const ords = await db.select({
    id: orders.id, playerId: orders.playerId, playerName: orders.playerName, bookingId: orders.bookingId,
    total: orders.total, invoiceId: orders.invoiceId,
  }).from(orders)
    .where(and(eq(orders.activityId, activityId), eq(orders.locationId, locId), ne(orders.status, 'cancelled')));

  const invs = await db.select().from(orderInvoices)
    .where(and(eq(orderInvoices.locationId, locId), eq(orderInvoices.activityId, activityId)));

  const playedIds = (minCharge > 0 || water) ? new Set(await playersWhoPlayed(db, activityId)) : new Set<number>();
  // 💳 من أُسقط عنه الحدّ الأدنى الليلة — نفس قاعدة buildInvoiceData
  const minWaivedIds = minCharge > 0 ? await minWaivedPlayers(db, activityId) : new Set<number>();
  // 💳 حدٌّ أدنى خاصّ بلاعبٍ الليلة (2026-12-11) — يحلّ محلّ حدّ المكان
  const minOverrides = minCharge > 0 ? await minChargeOverrides(db, activityId) : new Map<number, number>();
  // 🎟️ كلّ من جلس في غرف الليلة — يظهر بما عليه (رسم الدخول على الأقلّ) ولو لم يطلب ولم يلعب بعد،
  //    فيُرسل الموظّف فاتورته لمن يغادر مبكّراً (2026-10-30)
  const presentIds = new Set(await playersPresent(db, activityId));

  // من وصله ماءٌ من طلبه (في أيّ فاتورة) لا يُحمَّل ماءً تلقائيّاً
  const waterOwners = water
    ? new Set(rows(await db.execute(sql`
        SELECT DISTINCT o.player_id FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        WHERE o.activity_id = ${activityId} AND o.location_id = ${locId} AND o.status != 'cancelled'
          AND (oi.name_snapshot = ${water.name}
               OR oi.components_snapshot @> ${JSON.stringify([{ name: water.name }])}::jsonb)
      `)).map((x: any) => Number(x.player_id)))
    : new Set<number>();

  const playerIds = [...new Set([
    ...ords.map(o => o.playerId),
    ...invs.map(i => i.playerId),
    ...(minCharge > 0 || water ? [...playedIds] : []),
    ...presentIds,
  ])];
  if (playerIds.length === 0) {
    return {
      activityId, activityName: act.name, activityDate: act.date,
      gameFeeEnabled: act.addGameFee === true, minChargeEnabled: minCharge > 0, minimumCharge: minCharge,
      autoWaterEnabled: water !== null, waterPrice: water?.price ?? 0, serviceRate, rows: [],
      totals: { collected: 0, due: 0, total: 0, paidCount: 0, dueCount: 0 },
    };
  }

  const pRows = await db.select({ id: players.id, name: players.name, fullComp: players.fullComp })
    .from(players).where(inArray(players.id, playerIds));
  const names = new Map(pRows.map(p => [p.id, p.name]));
  const compIds = new Set(pRows.filter(p => p.fullComp === true).map(p => p.id));
  const bks = await db.select({ id: bookings.id, playerId: bookings.playerId, isPaid: bookings.isPaid, isFree: bookings.isFree })
    .from(bookings).where(and(eq(bookings.activityId, activityId), inArray(bookings.playerId, playerIds), isNull(bookings.deletedAt)));
  const bkById = new Map(bks.map(b => [b.id, b]));
  const bkByPlayer = new Map(bks.map(b => [b.playerId, b]));

  // آخر مقعدٍ لكلّ لاعب — من طلباته وإلّا من لعبه
  const seatRows = rows(await db.execute(sql`
    SELECT DISTINCT ON (player_id) player_id, physical_id FROM (${SEAT_SOURCES(activityId)}) x ORDER BY player_id, t DESC
  `));
  const seatBy = new Map(seatRows.map((x: any) => [Number(x.player_id), Number(x.physical_id)]));

  const paidByIds = [...new Set(invs.map(i => i.paidBy).filter((x): x is number => !!x))];
  const staffNames = new Map(paidByIds.length
    ? (await db.select({ id: staff.id, displayName: staff.displayName, username: staff.username })
        .from(staff).where(inArray(staff.id, paidByIds))).map(s => [s.id, s.displayName || s.username || ''])
    : []);

  let lockedFee = new Map<number, { price: number; promoId: number | null }>();
  const bookingIds = bks.map(b => b.id);
  try { const { lockedPricesFor } = await import('./early-price.service.js'); lockedFee = await lockedPricesFor(bookingIds); } catch { /* سعر الفعاليّة */ }

  let drinkDiscountFor: ((...a: any[]) => Promise<{ discount: number }>) | null = null;
  try { ({ drinkDiscountFor } = await import('./loyalty.service.js') as any); } catch { /* بلا ولاء */ }

  // 👥 من دفع عن غيره (الدفعات الحيّة) ومجموعات «جيب صحابك» في الليلة
  const payRows = rows(await db.execute(sql`SELECT id, payer_player_id, payer_name FROM venue_payments
    WHERE activity_id = ${activityId} AND location_id = ${locId} AND undone_at IS NULL`));
  const payById = new Map(payRows.map((x: any) => [Number(x.id), { payer: x.payer_player_id ? Number(x.payer_player_id) : null, name: String(x.payer_name || '') }]));
  const groupRows = rows(await db.execute(sql`
    SELECT g.id AS gid, g.owner_player_id AS pid FROM booking_groups g
     WHERE g.activity_id = ${activityId} AND g.status <> 'void' AND g.owner_player_id IS NOT NULL
    UNION
    SELECT m.group_id AS gid, m.player_id AS pid FROM booking_group_members m JOIN booking_groups g ON g.id = m.group_id
     WHERE g.activity_id = ${activityId} AND g.status <> 'void' AND m.player_id IS NOT NULL AND m.status IN ('booked', 'joined')`));
  const groupOf = new Map<number, number>();
  for (const x of groupRows) if (!groupOf.has(Number(x.pid))) groupOf.set(Number(x.pid), Number(x.gid));

  const now = Date.now();
  const out: LedgerRow[] = [];
  for (const pid of playerIds) {
    const pOrders = ords.filter(o => o.playerId === pid);
    const pInvs = invs.filter(i => i.playerId === pid);
    const paid = pInvs.filter(i => i.isPaid === true);
    const unpaidRow = pInvs.find(i => i.isPaid !== true) ?? null;
    const name = pOrders[0]?.playerName || names.get(pid) || `لاعب #${pid}`;
    const bookingId = pOrders[0]?.bookingId ?? bkByPlayer.get(pid)?.id ?? null;
    const bk = bookingId ? bkById.get(bookingId) ?? bkByPlayer.get(pid) : bkByPlayer.get(pid);
    const seat = seatBy.get(pid) ?? null;

    for (const i of paid) {
      const paidAt = i.paidAt ? new Date(i.paidAt) : null;
      const wo = (i as any).payMethod === 'debt' || (i as any).payMethod === 'loss';
      out.push({
        key: `paid-${i.id}`, kind: wo ? 'writeoff' : 'paid', playerId: pid, playerName: name, seat, bookingId: i.bookingId ?? bookingId,
        invoiceId: i.id, invoiceNo: i.invoiceNo, printedAt: i.printedAt, isPaid: true, paidAt,
        paidById: i.paidBy ?? null, paidByName: (i.paidBy && staffNames.get(i.paidBy)) || '',
        canUndoUntil: paidAt && now - paidAt.getTime() < UNDO_WINDOW_MS ? new Date(paidAt.getTime() + UNDO_WINDOW_MS).toISOString() : null,
        ordersCount: pOrders.filter(o => o.invoiceId === i.id).length,
        ordersTotal: n(i.ordersTotal), minTopup: n(i.minTopup), minCredit: n((i as any).minCredit), waterCharge: n(i.waterCharge),
        loyaltyDiscount: n((i as any).loyaltyDiscount),
        serviceRate: n((i as any).serviceRate), serviceAmount: n((i as any).serviceAmount),
        gameFee: n(i.gameFeeAmount), grandTotal: n(i.grandTotal),
        isFree: bk?.isFree === true, noInvoice: false,
        payMethod: (i as any).payMethod ?? null, paymentId: (i as any).paymentId ?? null,
        paidForBy: (() => { const pay = (i as any).paymentId ? payById.get(Number((i as any).paymentId)) : null; return pay && pay.payer !== pid ? pay.name : null; })(),
        groupId: null,
        fullComp: n((i as any).compAmount) > 0, compAmount: n((i as any).compAmount),
        venueDiscount: n((i as any).venueDiscount), venueDiscountReason: (i as any).venueDiscountReason ?? null,
        writeoffReason: (i as any).writeoffReason ?? null, debtFrom: null,
      });
    }

    // ── الجزء المفتوح: نفس قواعد buildInvoiceData ──
    const openOrders = pOrders.filter(o => o.invoiceId == null);
    const openTotal = openOrders.reduce((s, o) => s + n(o.total), 0);
    const nightTotal = pOrders.reduce((s, o) => s + n(o.total), 0);
    const priorWater = paid.reduce((s, i) => s + n(i.waterCharge), 0);
    const priorTopup = paid.reduce((s, i) => s + n(i.minTopup), 0);
    const played = playedIds.has(pid);
    const waterOpen = water && priorWater === 0 && !waterOwners.has(pid) && (openOrders.length > 0 || played || !!unpaidRow) ? water.price : 0;
    const minWaived = minWaivedIds.has(pid);
    const required = minCharge > 0 && played && !minWaived ? Math.max(0, (minOverrides.get(pid) ?? minCharge) - (nightTotal + waterOpen + priorWater)) : 0;
    const topupOpen = Math.max(0, required - priorTopup);
    // الدخوليّة مرّةً في الليلة: فاتورة «لم يدفع» حملتها ⟵ لا تُحسب ثانيةً على حجزه غير المدفوع
    const feeWrittenOff = paid.some(i => i.gameFeeApplied === true && ['debt', 'loss'].includes(String((i as any).payMethod)));
    const fee = act.addGameFee === true && !feeWrittenOff && bk && bk.isPaid !== true && bk.isFree !== true
      ? (lockedFee.get(bk.id)?.price ?? n(act.basePrice)) : 0;
    let loyalty = 0;
    if (openOrders.length > 0 && drinkDiscountFor) {
      try { loyalty = (await drinkDiscountFor(db, pid, locId, activityId)).discount || 0; } catch { /* بلا خصم */ }
    }
    // 🎁 ضيافة كاملة: البنود بأسعارها والمستحقّ صفر — لا دخوليّة ولا حدّ ولا ماء ولا ولاء (كبناء الفاتورة)
    const comp = compIds.has(pid);
    // 🧾 ضريبة الخدمة: نفس دالّة الفاتورة — على (الطلبات + الماء − الولاء) فقط، لا على التكملة ولا الدخوليّة
    // 🏷️ خصم المكان — من الفاتورة المفتوحة، بالسقف نفسه الذي تطبّقه الفاتورة
    const vdisc = comp ? 0 : venueDiscountOf((unpaidRow as any)?.venueDiscount, openTotal, waterOpen, loyalty);
    const serviceOpen = comp ? 0 : serviceChargeOf(serviceRate, openTotal, waterOpen, loyalty, vdisc);
    // 💳 التكملة المحصَّلة الزائدة عن حاجة الليلة الآن ⟵ تُطرح (كبناء الفاتورة: minCreditOf بالمدخلات نفسها)
    const collectedTopup = paid.filter(i => !['debt', 'loss'].includes(String((i as any).payMethod))).reduce((s, i) => s + n(i.minTopup), 0);
    const priorCredit = paid.reduce((s, i) => s + n((i as any).minCredit), 0);
    const credit = comp ? 0 : minCreditOf(collectedTopup, required, priorCredit, openTotal + waterOpen - loyalty - vdisc);
    const openGrand = comp ? 0 : r2(Math.max(0, openTotal + waterOpen + topupOpen + fee - loyalty - vdisc - credit) + serviceOpen);
    const hasOpen = comp ? (openOrders.length > 0 || !!unpaidRow)
      : (openOrders.length > 0 || !!unpaidRow || ((minCharge > 0 || !!water) && played && openGrand > 0)
        || (presentIds.has(pid) && openGrand > 0));
    if (hasOpen) {
      out.push({
        key: `open-${pid}`, kind: 'open', playerId: pid, playerName: name, seat, bookingId,
        invoiceId: unpaidRow?.id ?? null, invoiceNo: unpaidRow?.invoiceNo ?? null, printedAt: unpaidRow?.printedAt ?? null,
        isPaid: false, paidAt: null, paidById: null, paidByName: '', canUndoUntil: null,
        ordersCount: openOrders.length, ordersTotal: r2(openTotal), minTopup: comp ? 0 : r2(topupOpen), minCredit: credit, waterCharge: comp ? 0 : r2(waterOpen),
        loyaltyDiscount: comp ? 0 : r2(loyalty),
        serviceRate: comp ? 0 : serviceRate, serviceAmount: serviceOpen,
        gameFee: comp ? 0 : r2(fee), grandTotal: r2(openGrand),
        isFree: bk?.isFree === true, minWaived: minCharge > 0 && played && minWaived, noInvoice: !unpaidRow,
        payMethod: null, paymentId: null, paidForBy: null, groupId: groupOf.get(pid) ?? null,
        fullComp: comp, compAmount: comp ? r2(openTotal) : 0,
        venueDiscount: vdisc, venueDiscountReason: vdisc > 0 ? ((unpaidRow as any)?.venueDiscountReason ?? null) : null,
        writeoffReason: null, debtFrom: null,
      });
    }
  }

  // 💳 ديونٌ قائمة من لياليٍ سابقة على من حضر الليلة — تُسدَّد الآن (قرار المالك: «دين عليه» يظهر في زيارته القادمة)
  const debtRows = playerIds.length ? rows(await db.execute(sql`
    SELECT i.id, i.player_id, i.invoice_no, i.grand_total, i.writeoff_reason, i.paid_at, a.date AS act_date
    FROM order_invoices i JOIN activities a ON a.id = i.activity_id
    WHERE i.location_id = ${locId} AND i.pay_method = 'debt' AND i.activity_id <> ${activityId}
      AND i.player_id IN (${sql.join(playerIds.map(x => sql`${x}`), sql`, `)})
    ORDER BY a.date`)) : [];
  for (const d of debtRows) {
    const pid = Number(d.player_id);
    out.push({
      key: `debt-${d.id}`, kind: 'debt', playerId: pid, playerName: names.get(pid) || `لاعب #${pid}`, seat: seatBy.get(pid) ?? null,
      bookingId: null, invoiceId: Number(d.id), invoiceNo: Number(d.invoice_no), printedAt: null, isPaid: false, paidAt: d.paid_at,
      paidById: null, paidByName: '', canUndoUntil: null, ordersCount: 0, ordersTotal: 0, minTopup: 0, minCredit: 0, waterCharge: 0,
      loyaltyDiscount: 0, serviceRate: 0, serviceAmount: 0, gameFee: 0, grandTotal: n(d.grand_total), isFree: false, noInvoice: false,
      payMethod: 'debt', paymentId: null, paidForBy: null, groupId: null, fullComp: false, compAmount: 0,
      venueDiscount: 0, venueDiscountReason: null,
      writeoffReason: d.writeoff_reason ?? null, debtFrom: d.act_date,
    });
  }

  // 🔔 إثبات التذكير تحت تكملة المفتوح — يرجع له الكاشير حين يستغرب الزبون التكملة.
  //    استيرادٌ متأخّر (venue-alerts.service يستورد هذا الملفّ)، وفشله لا يكسر الدفتر.
  if (out.some(x => x.kind === 'open' && x.minTopup > 0)) {
    try {
      const va = await import('./venue-alerts.service.js');
      if (await va.reminderActiveFor(locId)) {
        const sent = await va.remindersOfNight(db, activityId);
        for (const x of out) if (x.kind === 'open' && x.minTopup > 0) x.reminderProof = va.proofOf(sent.get(x.playerId));
      }
    } catch { /* زينة للكاشير */ }
  }

  // المفتوح أوّلاً بالمقعد ثمّ الاسم، ثمّ الديون القديمة، ثمّ المحصَّل بالأحدث، ثمّ «لم يدفع»
  const ORDER: Record<string, number> = { open: 0, debt: 1, paid: 2, writeoff: 3 };
  out.sort((a, b) => {
    if (a.kind !== b.kind) return ORDER[a.kind] - ORDER[b.kind];
    if (a.kind === 'paid' || a.kind === 'writeoff') return (b.paidAt?.getTime() ?? 0) - (a.paidAt?.getTime() ?? 0);
    return (a.seat ?? 999) - (b.seat ?? 999) || a.playerName.localeCompare(b.playerName, 'ar');
  });

  const collected = out.filter(x => x.kind === 'paid').reduce((s, x) => s + x.grandTotal, 0);
  const due = out.filter(x => x.kind === 'open').reduce((s, x) => s + x.grandTotal, 0);
  return {
    activityId, activityName: act.name, activityDate: act.date,
    gameFeeEnabled: act.addGameFee === true, minChargeEnabled: minCharge > 0, minimumCharge: minCharge,
    autoWaterEnabled: water !== null, waterPrice: water?.price ?? 0, serviceRate,
    rows: out,
    totals: {
      collected: r2(collected), due: r2(due), total: r2(collected + due),
      paidCount: out.filter(x => x.kind === 'paid').length,
      dueCount: out.filter(x => x.kind === 'open' && x.grandTotal > 0).length,
      // 🧾 «لم يدفع» الليلة (لا تدخل المحصَّل ولا المستحقّ) · 💳 ديونٌ قديمة على حاضري الليلة
      writtenOff: {
        debt: r2(out.filter(x => x.kind === 'writeoff' && x.payMethod === 'debt').reduce((s, x) => s + x.grandTotal, 0)),
        loss: r2(out.filter(x => x.kind === 'writeoff' && x.payMethod === 'loss').reduce((s, x) => s + x.grandTotal, 0)),
        count: out.filter(x => x.kind === 'writeoff').length,
      },
      oldDebt: r2(out.filter(x => x.kind === 'debt').reduce((s, x) => s + x.grandTotal, 0)),
      comp: r2(out.filter(x => x.fullComp).reduce((s, x) => s + x.compAmount, 0)),
    },
  };
}

export interface NightSummary {
  activityId: number; activityName: string; activityDate: Date;
  collected: number; due: number; total: number; paidCount: number; dueCount: number;
}

/**
 * ليالي التحصيل: آخر ٧ أيّام دائماً، وما قبلها حتّى ٦٠ يوماً إن بقي فيها مستحقّ.
 * كان التبويب يقف عند ٧ أيّام فيصير مال الليالي الأقدم طريقاً مسدوداً.
 */
export async function collectionNights(db: Database, locId: number): Promise<NightSummary[]> {
  const acts = rows(await db.execute(sql`
    SELECT a.id, a.date,
      (a.date >= NOW() - INTERVAL '7 days') AS recent,
      EXISTS (SELECT 1 FROM order_invoices i WHERE i.activity_id = a.id AND i.location_id = ${locId} AND i.is_paid = false) AS has_unpaid,
      EXISTS (SELECT 1 FROM orders o WHERE o.activity_id = a.id AND o.location_id = ${locId}
                AND o.status <> 'cancelled' AND o.invoice_id IS NULL) AS has_open
    FROM activities a
    WHERE a.location_id = ${locId} AND a.menu_ordering_enabled = true AND a.deleted_at IS NULL
      AND (a.status IS NULL OR a.status <> 'cancelled')
      AND a.date >= NOW() - INTERVAL '60 days' AND a.date <= NOW() + INTERVAL '1 day'
    ORDER BY a.date DESC
    LIMIT 40
  `));
  const picked = acts.filter((a: any) => a.recent || a.has_unpaid || a.has_open).slice(0, 14);
  const out: NightSummary[] = [];
  for (const a of picked) {
    const L = await nightLedger(db, locId, Number(a.id));
    if (!L) continue;
    // الليالي الأقدم تظهر فقط إن بقي فيها مال — الحديثة تظهر دائماً
    if (!a.recent && L.totals.due <= 0) continue;
    out.push({
      activityId: L.activityId, activityName: L.activityName, activityDate: L.activityDate,
      collected: L.totals.collected, due: L.totals.due, total: L.totals.total,
      paidCount: L.totals.paidCount, dueCount: L.totals.dueCount,
    });
  }
  return out;
}

/** تاريخ عمّان اليوم بصيغة YYYY-MM-DD */
function ammanToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function addDays(ymd: string, d: number): string {
  const t = new Date(ymd + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + d);
  return t.toISOString().slice(0, 10);
}
/** حدود الفترة بتواريخ عمّان: الأسبوع من السبت، والشهر من أوّله */
export function periodRange(period: string): { from: string; to: string } {
  const today = ammanToday();
  if (period === 'week') {
    const dow = new Date(today + 'T00:00:00Z').getUTCDay(); // 0=أحد … 6=سبت
    const back = (dow + 1) % 7;                              // السبت = 0
    return { from: addDays(today, -back), to: today };
  }
  if (period === 'month') return { from: today.slice(0, 8) + '01', to: today };
  return { from: today, to: today };
}

/** 🧾 «محصَّل» = مدفوعة فعلاً: لا «دين عليه» قائم ولا «خسارة» (2026-11-01) — كلّ مجموع مالٍ يمرّ من هنا */
const COLLECTED = sql`i.is_paid AND COALESCE(i.pay_method, '') NOT IN ('debt', 'loss')`;

/** مجاميع الفواتير المحصّلة لكلّ فعاليّة في المدى (تاريخ الفعاليّة) */
async function paidByActivity(db: Database, locId: number, from: string, to: string) {
  return rows(await db.execute(sql`
    SELECT a.id, a.name, a.date,
      COALESCE(SUM(i.grand_total) FILTER (WHERE ${COLLECTED}), 0)::numeric AS collected,
      COALESCE(SUM(i.orders_total) FILTER (WHERE ${COLLECTED}), 0)::numeric AS orders,
      COALESCE(SUM(i.comp_amount) FILTER (WHERE ${COLLECTED}), 0)::numeric AS comp,
      -- 💳 التكملة صافيةً: ما انخصم منها لاحقاً من طلبٍ (min_credit) دخل في orders_total فلا يُعدّ مرّتين
      COALESCE(SUM(i.min_topup - COALESCE(i.min_credit, 0)) FILTER (WHERE ${COLLECTED}), 0)::numeric AS topup,
      COALESCE(SUM(i.water_charge) FILTER (WHERE ${COLLECTED}), 0)::numeric AS water,
      COALESCE(SUM(i.service_amount) FILTER (WHERE ${COLLECTED}), 0)::numeric AS service,
      COALESCE(SUM(i.game_fee_amount) FILTER (WHERE ${COLLECTED}), 0)::numeric AS fees,
      COALESCE(SUM(i.loyalty_discount) FILTER (WHERE ${COLLECTED}), 0)::numeric AS loyalty,
      COALESCE(SUM(i.venue_discount) FILTER (WHERE ${COLLECTED}), 0)::numeric AS venue_discount,
      COUNT(i.id) FILTER (WHERE ${COLLECTED} AND i.game_fee_applied AND i.game_fee_amount > 0)::int AS fee_count,
      COUNT(i.id) FILTER (WHERE ${COLLECTED})::int AS paid_count,
      (SELECT COUNT(*)::int FROM bookings b WHERE b.activity_id = a.id AND b.deleted_at IS NULL AND b.is_free = true) AS free_count
    FROM activities a
    LEFT JOIN order_invoices i ON i.activity_id = a.id AND i.location_id = ${locId}
    WHERE a.location_id = ${locId} AND a.deleted_at IS NULL AND (a.status IS NULL OR a.status <> 'cancelled')
      AND a.date::date BETWEEN ${from}::date AND ${to}::date
    GROUP BY a.id, a.name, a.date
    ORDER BY a.date ASC
  `));
}

/** حساب النادي مع المكان منذ أوّل ليلة: دخوليّاتٌ (− خصم ولاء) حصّلها، والمسلَّم.
 *  🧾 ضريبة الخدمة لا تدخل هنا: مال المكان كاملاً — لا يُطالَب المكان بتسليم شيءٍ منها. */
export async function clubAccount(db: Database, locId: number) {
  const [c] = rows(await db.execute(sql`
    SELECT COALESCE(SUM(i.game_fee_amount - COALESCE(i.loyalty_discount, 0)), 0)::numeric AS club
    FROM order_invoices i WHERE i.location_id = ${locId} AND ${COLLECTED}
  `));
  const hs = await db.select().from(venueHandovers)
    .where(eq(venueHandovers.locationId, locId)).orderBy(desc(venueHandovers.declaredAt)).limit(30);
  const confirmed = hs.filter(h => h.status === 'confirmed').reduce((s, h) => s + n(h.amount), 0);
  const pending = hs.filter(h => h.status === 'pending').reduce((s, h) => s + n(h.amount), 0);
  // الإجماليّ المؤكَّد لا يُقصّ بحدّ الـ30 سجلّاً
  const [allConf] = rows(await db.execute(sql`
    SELECT COALESCE(SUM(amount), 0)::numeric AS v FROM venue_handovers WHERE location_id = ${locId} AND status = 'confirmed'`));
  const confirmedAll = n(allConf?.v);
  const ids = [...new Set(hs.flatMap(h => [h.declaredBy, h.resolvedBy]).filter((x): x is number => !!x))];
  const nm = new Map(ids.length ? (await db.select({ id: staff.id, d: staff.displayName, u: staff.username })
    .from(staff).where(inArray(staff.id, ids))).map(s => [s.id, s.d || s.u || '']) : []);
  const club = n(c?.club);
  return {
    collected: r2(club),
    confirmed: r2(confirmedAll),
    pending: r2(pending),
    /** ما يراه المكان: الباقي بعد كلّ ما صرّح بتسليمه (المؤكَّد والمنتظر) */
    remainingForVenue: r2(Math.max(0, club - confirmedAll - pending)),
    /** ما تراه الإدارة: الباقي بعد المؤكَّد فقط — المنتظر لم يصل يدها بعد */
    heldForAdmin: r2(club - confirmedAll),
    handovers: hs.map(h => ({
      id: h.id, amount: n(h.amount), toLabel: h.toLabel || '', note: h.note || '', status: h.status,
      declaredAt: h.declaredAt, declaredByName: (h.declaredBy && nm.get(h.declaredBy)) || '',
      resolvedAt: h.resolvedAt, resolvedByName: (h.resolvedBy && nm.get(h.resolvedBy)) || '',
      byAdmin: !h.declaredBy,
    })),
    _confirmedRecent: confirmed,
  };
}

/** «الحساب» في كونسول المكان */
export async function moneySummary(db: Database, locId: number, period: string, activityId?: number) {
  let nightsRows: any[];
  let range: { from: string; to: string };
  if (period === 'night') {
    // الليلة = الفعاليّة المحدّدة، وإلّا أحدث فعاليّة بدأت (أو تبدأ خلال ١٢ ساعة)
    let actId = activityId;
    if (!actId) {
      const [last] = rows(await db.execute(sql`
        SELECT id FROM activities WHERE location_id = ${locId} AND deleted_at IS NULL
          AND (status IS NULL OR status <> 'cancelled') AND date <= NOW() + INTERVAL '12 hours'
        ORDER BY date DESC LIMIT 1`));
      actId = last ? Number(last.id) : undefined;
    }
    if (!actId) { nightsRows = []; range = periodRange('night'); }
    else {
      const [a] = rows(await db.execute(sql`SELECT date::date::text AS d FROM activities WHERE id = ${actId} AND location_id = ${locId}`));
      range = { from: a?.d, to: a?.d };
      nightsRows = a ? (await paidByActivity(db, locId, a.d, a.d)).filter((x: any) => Number(x.id) === actId) : [];
    }
  } else {
    range = periodRange(period);
    nightsRows = await paidByActivity(db, locId, range.from, range.to);
  }

  const nights = [];
  for (const x of nightsRows) {
    const L = await nightLedger(db, locId, Number(x.id));
    nights.push({
      activityId: Number(x.id), activityName: x.name, activityDate: isoUtc(x.date),
      collected: r2(n(x.collected)),
      // 🏷️ خصم المكان يتحمّله المكان ⟵ يُطرح من حصّته (2026-12-11) — فيبقى المحصَّل = المكان + النادي
      venue: r2(n(x.orders) - n(x.comp) + n(x.topup) + n(x.water) + n(x.service) - n(x.venue_discount)),
      club: r2(n(x.fees) - n(x.loyalty)),
      orders: r2(n(x.orders)), topup: r2(n(x.topup)), water: r2(n(x.water)), service: r2(n(x.service)), venueDiscount: r2(n(x.venue_discount)),
      fees: r2(n(x.fees)), loyalty: r2(n(x.loyalty)),
      feeCount: Number(x.fee_count) || 0, paidCount: Number(x.paid_count) || 0, freeCount: Number(x.free_count) || 0,
      due: L?.totals.due ?? 0, dueCount: L?.totals.dueCount ?? 0,
    });
  }
  const sum = (k: string) => r2(nights.reduce((s, x: any) => s + (x[k] as number), 0));
  const totals = {
    collected: sum('collected'), venue: sum('venue'), club: sum('club'),
    orders: sum('orders'), topup: sum('topup'), water: sum('water'), service: sum('service'), venueDiscount: sum('venueDiscount'), fees: sum('fees'), loyalty: sum('loyalty'),
    feeCount: nights.reduce((s, x) => s + x.feeCount, 0), paidCount: nights.reduce((s, x) => s + x.paidCount, 0),
    freeCount: nights.reduce((s, x) => s + x.freeCount, 0),
  };
  const account = await clubAccount(db, locId);
  const uncollected = (await collectionNights(db, locId)).filter(x => x.due > 0);
  return { period, range, totals, nights, account, uncollected };
}

/**
 * الفعاليّات التي مرّت — قائمة الاختيار في «الحساب» (2026-10-30).
 * مجاميع المحصَّل من اللقطات (رخيصة)، وعلامة «فيها مالٌ مفتوح» بفحص وجودٍ لا بالدفتر.
 */
export async function pastNights(db: Database, locId: number) {
  const list = rows(await db.execute(sql`
    SELECT a.id, a.name, a.date,
      COALESCE(SUM(i.grand_total) FILTER (WHERE ${COLLECTED}), 0)::numeric AS collected,
      COUNT(i.id) FILTER (WHERE ${COLLECTED})::int AS paid_count,
      (SELECT COUNT(*)::int FROM orders o WHERE o.activity_id = a.id AND o.location_id = ${locId} AND o.status <> 'cancelled') AS orders_count,
      (EXISTS (SELECT 1 FROM order_invoices u WHERE u.activity_id = a.id AND u.location_id = ${locId} AND NOT u.is_paid)
        OR EXISTS (SELECT 1 FROM orders o WHERE o.activity_id = a.id AND o.location_id = ${locId}
                     AND o.status <> 'cancelled' AND o.invoice_id IS NULL)) AS has_open
    FROM activities a
    LEFT JOIN order_invoices i ON i.activity_id = a.id AND i.location_id = ${locId}
    WHERE a.location_id = ${locId} AND a.deleted_at IS NULL AND (a.status IS NULL OR a.status <> 'cancelled')
      AND a.date <= NOW() AND a.date >= NOW() - INTERVAL '180 days'   -- بدأت فعلاً: فعاليّة الليلة تظهر من ساعة بدئها
    GROUP BY a.id, a.name, a.date
    ORDER BY a.date DESC
    LIMIT 80
  `));
  return list.map((x: any) => ({
    activityId: Number(x.id), activityName: x.name, activityDate: isoUtc(x.date),
    collected: r2(n(x.collected)), paidCount: Number(x.paid_count) || 0,
    ordersCount: Number(x.orders_count) || 0, hasOpen: x.has_open === true,
  }));
}

/**
 * حساب فعاليّةٍ واحدة كاملاً: الملخّص والتقسيم، وكلّ فاتورة، وما لم يُحصَّل،
 * والأصناف المباعة، والملغى، والمجّانيّات المسقطة، وعدد من حجز ومن لعب.
 * نفس مصادر «الحساب» و«الفواتير» — لا رقم يُحسب هنا بقاعدةٍ ثانية.
 */
export async function nightAccount(db: Database, locId: number, activityId: number) {
  const L = await nightLedger(db, locId, activityId);
  if (!L) return null;
  const [d] = rows(await db.execute(sql`SELECT date::date::text AS d FROM activities WHERE id = ${activityId}`));
  const [p] = (await paidByActivity(db, locId, d.d, d.d)).filter((x: any) => Number(x.id) === activityId);

  const items = rows(await db.execute(sql`
    SELECT oi.name_snapshot AS name, SUM(oi.quantity)::int AS qty,
           SUM(oi.unit_price_snapshot * oi.quantity)::numeric AS amount
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.activity_id = ${activityId} AND o.location_id = ${locId} AND o.status <> 'cancelled'
    GROUP BY oi.name_snapshot
    ORDER BY amount DESC, qty DESC
  `)).map((x: any) => ({ name: x.name, qty: Number(x.qty) || 0, amount: r2(n(x.amount)) }));

  const [cx] = rows(await db.execute(sql`
    SELECT COUNT(*)::int AS cnt, COALESCE(SUM(total), 0)::numeric AS total
    FROM orders WHERE activity_id = ${activityId} AND location_id = ${locId} AND status = 'cancelled'`));

  // آخر قرارٍ لكلّ لاعب هو النافذ: إسقاطٌ ثمّ إعادة احتساب = لا إسقاط
  const waivers = rows(await db.execute(sql`
    SELECT * FROM (
      SELECT DISTINCT ON (w.player_id) w.player_id, w.waived, w.reason, w.created_at,
             COALESCE(p.name, '') AS player_name, COALESCE(NULLIF(s.display_name, ''), s.username, '') AS staff_name
      FROM fee_waivers w
      LEFT JOIN players p ON p.id = w.player_id
      LEFT JOIN staff s ON s.id = w.staff_id
      WHERE w.activity_id = ${activityId} AND w.location_id = ${locId}
      ORDER BY w.player_id, w.created_at DESC
    ) x WHERE x.waived = true ORDER BY x.created_at
  `)).map((x: any) => ({
    playerId: Number(x.player_id), playerName: x.player_name, reason: x.reason || '',
    staffName: x.staff_name, at: x.created_at,
  }));

  const [bk] = rows(await db.execute(sql`
    SELECT COUNT(*)::int AS booked,
      COUNT(*) FILTER (WHERE b.is_free = true)::int AS free,
      COUNT(*) FILTER (WHERE b.is_paid = true AND COALESCE(b.is_free, false) = false AND b.paid_amount > 0
        AND b.id NOT IN (SELECT booking_id FROM order_invoices
                          WHERE is_paid = true AND game_fee_applied = true AND booking_id IS NOT NULL))::int AS direct
    FROM bookings b WHERE b.activity_id = ${activityId} AND b.deleted_at IS NULL`));
  const played = (await playersWhoPlayed(db, activityId)).length;

  const ordersT = r2(n(p?.orders)), topup = r2(n(p?.topup)), water = r2(n(p?.water)), comp = r2(n(p?.comp));
  const service = r2(n(p?.service)), venueDiscount = r2(n(p?.venue_discount));
  const fees = r2(n(p?.fees)), loyalty = r2(n(p?.loyalty));
  // 💵 كيف دُفع المحصَّل (2026-11-01) — كم يجب أن يكون في الدرج نقداً. «غير مسجَّل» = حُصّل قبل تسجيل الطريقة
  const [bm] = rows(await db.execute(sql`SELECT
      COALESCE(SUM(grand_total) FILTER (WHERE pay_method = 'cash'), 0) AS cash,
      COALESCE(SUM(grand_total) FILTER (WHERE pay_method = 'card'), 0) AS card,
      COALESCE(SUM(grand_total) FILTER (WHERE pay_method = 'cliq'), 0) AS cliq,
      COALESCE(SUM(grand_total) FILTER (WHERE pay_method IS NULL), 0) AS unknown,
      COALESCE(SUM(grand_total) FILTER (WHERE pay_method = 'debt'), 0) AS debt,
      COALESCE(SUM(grand_total) FILTER (WHERE pay_method = 'loss'), 0) AS loss
    FROM order_invoices WHERE activity_id = ${activityId} AND location_id = ${locId} AND is_paid = true`));
  const byMethod = { cash: r2(n(bm?.cash)), card: r2(n(bm?.card)), cliq: r2(n(bm?.cliq)), unknown: r2(n(bm?.unknown)) };
  // 🧾 «لم يدفع»: الأسماء والأسباب ومن سجّلها
  const writeoffs = rows(await db.execute(sql`SELECT i.id, i.player_id, pl.name, i.grand_total, i.pay_method, i.writeoff_reason, i.paid_at, s.display_name AS staff
    FROM order_invoices i LEFT JOIN players pl ON pl.id = i.player_id LEFT JOIN staff s ON s.id = i.paid_by
    WHERE i.activity_id = ${activityId} AND i.location_id = ${locId} AND i.is_paid AND i.pay_method IN ('debt', 'loss')
    ORDER BY i.paid_at`)).map((x: any) => ({ invoiceId: Number(x.id), playerId: Number(x.player_id), playerName: x.name || '', total: r2(n(x.grand_total)),
      kind: x.pay_method, reason: x.writeoff_reason || '', at: x.paid_at, staffName: x.staff || '' }));
  const uncollected = { debt: r2(n(bm?.debt)), loss: r2(n(bm?.loss)), list: writeoffs };
  return {
    activity: { id: L.activityId, name: L.activityName, date: L.activityDate },
    rules: {
      gameFeeEnabled: L.gameFeeEnabled, minChargeEnabled: L.minChargeEnabled, minimumCharge: L.minimumCharge,
      autoWaterEnabled: L.autoWaterEnabled, waterPrice: L.waterPrice, serviceRate: L.serviceRate,
    },
    totals: {
      collected: r2(n(p?.collected)), venue: r2(ordersT - comp + topup + water + service - venueDiscount), club: r2(fees - loyalty),
      orders: r2(ordersT - comp), comp, topup, water, service, venueDiscount, fees, loyalty,
      feeCount: Number(p?.fee_count) || 0, paidCount: Number(p?.paid_count) || 0,
      due: L.totals.due, dueCount: L.totals.dueCount,
    },
    byMethod,
    uncollected,
    prep: await prepStats(db, locId, activityId),
    counts: {
      booked: Number(bk?.booked) || 0, played, free: Number(bk?.free) || 0, directPaid: Number(bk?.direct) || 0,
      cancelledOrders: Number(cx?.cnt) || 0, cancelledTotal: r2(n(cx?.total)),
    },
    rows: L.rows,
    items,
    waivers,
    // 💳 من أُسقط عنه الحدّ الأدنى الليلة — آخر قرارٍ لكلّ لاعب هو النافذ
    minWaivers: rows(await db.execute(sql`
      SELECT * FROM (
        SELECT DISTINCT ON (w.player_id) w.player_id, w.waived, w.min_amount, w.reason, w.created_at,
               COALESCE(p.name, '') AS player_name, COALESCE(NULLIF(s.display_name, ''), s.username, '') AS staff_name
        FROM min_charge_waivers w
        LEFT JOIN players p ON p.id = w.player_id
        LEFT JOIN staff s ON s.id = w.staff_id
        WHERE w.activity_id = ${activityId} AND w.location_id = ${locId}
        ORDER BY w.player_id, w.created_at DESC, w.id DESC
      ) x WHERE x.waived = true ORDER BY x.created_at
    `)).map((x: any) => ({
      playerId: Number(x.player_id), playerName: x.player_name, reason: x.reason || '',
      staffName: x.staff_name, at: x.created_at,
      // 💳 حدٌّ خاصّ لا إسقاطٌ كامل (null = أُسقط كاملاً)
      minAmount: x.min_amount == null ? null : Number(x.min_amount),
    })),
  };
}

/** تسويات كلّ الأماكن — صفحة الإدارة */
export async function settlementsOverview(db: Database, from: string, to: string) {
  const locs = rows(await db.execute(sql`
    SELECT id, name FROM locations WHERE deleted_at IS NULL AND COALESCE(is_test_location, false) = false ORDER BY id`));
  const venues = [];
  for (const l of locs) {
    const locId = Number(l.id);
    const acts = await paidByActivity(db, locId, from, to);
    const [direct] = rows(await db.execute(sql`
      SELECT COALESCE(SUM(b.paid_amount), 0)::numeric AS amount, COUNT(*)::int AS cnt
      FROM bookings b JOIN activities a ON a.id = b.activity_id
      WHERE a.location_id = ${locId} AND a.deleted_at IS NULL AND b.deleted_at IS NULL
        AND b.is_paid = true AND COALESCE(b.is_free, false) = false AND b.paid_amount > 0
        AND a.date::date BETWEEN ${from}::date AND ${to}::date
        AND b.id NOT IN (SELECT booking_id FROM order_invoices
                          WHERE is_paid = true AND game_fee_applied = true AND booking_id IS NOT NULL)
    `));
    const [ordersIn] = rows(await db.execute(sql`
      SELECT COALESCE(SUM(o.total), 0)::numeric AS total, COUNT(DISTINCT o.activity_id)::int AS nights
      FROM orders o JOIN activities a ON a.id = o.activity_id
      WHERE o.location_id = ${locId} AND o.status <> 'cancelled' AND a.date::date BETWEEN ${from}::date AND ${to}::date`));
    const [lastInv] = rows(await db.execute(sql`SELECT MAX(paid_at) AS t FROM order_invoices WHERE location_id = ${locId} AND is_paid`));
    // المستحقّ من الليالي التي فيها مالٌ مفتوح فقط (فحصٌ رخيص قبل الدفتر).
    // 🔴 مكانٌ لا يحصّل بالنظام (مزاج: طلباتٌ تُسجَّل بلا فواتير منذ آب) لا «مستحقّ» له هنا:
    //    كلّ طلباته ستبدو ديناً وهي محصَّلةٌ نقداً خارج النظام — فتتضخّم خانة الإدارة بلا معنى.
    const invoicesInRange = acts.some((x: any) => (Number(x.paid_count) || 0) > 0);
    let due = 0; let dueNoInvoice = 0;
    for (const a of invoicesInRange ? acts : []) {
      const [chk] = rows(await db.execute(sql`
        SELECT EXISTS (SELECT 1 FROM order_invoices i WHERE i.activity_id = ${a.id} AND i.location_id = ${locId} AND NOT i.is_paid)
            OR EXISTS (SELECT 1 FROM orders o WHERE o.activity_id = ${a.id} AND o.location_id = ${locId} AND o.status <> 'cancelled' AND o.invoice_id IS NULL)
            OR EXISTS (SELECT 1 FROM order_invoices i WHERE i.activity_id = ${a.id} AND i.location_id = ${locId}) AS any`));
      if (!chk?.any) continue;
      const L = await nightLedger(db, locId, Number(a.id));
      if (!L) continue;
      due += L.totals.due;
      dueNoInvoice += L.rows.filter(r => r.kind === 'open' && r.noInvoice).reduce((s, r) => s + r.grandTotal, 0);
    }
    const account = await clubAccount(db, locId);
    const nightsDetail = acts.map((x: any) => ({
      activityId: Number(x.id), activityName: x.name, activityDate: isoUtc(x.date),
      collected: r2(n(x.collected)), venue: r2(n(x.orders) - n(x.comp) + n(x.topup) + n(x.water) + n(x.service) - n(x.venue_discount)), club: r2(n(x.fees) - n(x.loyalty)),
      service: r2(n(x.service)),
      feeCount: Number(x.fee_count) || 0, paidCount: Number(x.paid_count) || 0, freeCount: Number(x.free_count) || 0,
    }));
    const box = nightsDetail.reduce((s, x) => s + x.collected, 0);
    const usesInvoicing = nightsDetail.some(x => x.paidCount > 0);
    venues.push({
      locationId: locId, name: l.name, nights: acts.length,
      box: r2(box),
      venue: r2(nightsDetail.reduce((s, x) => s + x.venue, 0)),
      service: r2(nightsDetail.reduce((s, x) => s + x.service, 0)),
      clubVia: r2(nightsDetail.reduce((s, x) => s + x.club, 0)),
      direct: r2(n(direct?.amount)), directCount: Number(direct?.cnt) || 0,
      due: r2(due), dueNoInvoice: r2(dueNoInvoice),
      ordersRecorded: r2(n(ordersIn?.total)), ordersNights: Number(ordersIn?.nights) || 0,
      usesInvoicing, lastInvoiceAt: lastInv?.t ?? null,
      held: account.heldForAdmin, received: account.confirmed, pendingTotal: account.pending,
      handovers: account.handovers,
      nightsDetail,
    });
  }
  const pending = venues.flatMap(v => v.handovers.filter(h => h.status === 'pending')
    .map(h => ({ ...h, locationId: v.locationId, venueName: v.name })));
  const totals = {
    clubVia: r2(venues.reduce((s, v) => s + v.clubVia, 0)),
    direct: r2(venues.reduce((s, v) => s + v.direct, 0)),
    held: r2(venues.reduce((s, v) => s + Math.max(0, v.held), 0)),
    venue: r2(venues.reduce((s, v) => s + v.venue, 0)),
    service: r2(venues.reduce((s, v) => s + v.service, 0)),
    due: r2(venues.reduce((s, v) => s + v.due, 0)),
    dueNoInvoice: r2(venues.reduce((s, v) => s + v.dueNoInvoice, 0)),
  };
  return { range: { from, to }, totals, venues, pending };
}

export { ammanToday, addDays };

/**
 * ⏱️ زمن تحضير الطلبات لليلة واحدة (2026-11-01): من لحظة وصول الطلب (created_at) — لا من «بدء التحضير» —
 * إلى لحظة «سُلّم». «سُلّم» حالةٌ نهائيّة لا يُخرج منها، فـstatus_changed_at للمسلَّم = لحظة التسليم بالضبط،
 * والإحصاء صحيحٌ لليالٍ سبقت هذه الميزة أيضاً. الملغى لا يدخل.
 */
export async function prepStats(db: Database, locId: number, activityId: number): Promise<{ count: number; minSec: number | null; maxSec: number | null; avgSec: number | null }> {
  const [x] = rows(await db.execute(sql`SELECT COUNT(*)::int AS n,
      MIN(s)::int AS mn, MAX(s)::int AS mx, ROUND(AVG(s))::int AS av
    FROM (SELECT EXTRACT(EPOCH FROM (status_changed_at - created_at)) AS s FROM orders
          WHERE location_id = ${locId} AND activity_id = ${activityId} AND status = 'delivered'
            AND status_changed_at IS NOT NULL AND status_changed_at >= created_at) t`));
  const count = Number(x?.n) || 0;
  return { count, minSec: count ? Number(x.mn) : null, maxSec: count ? Number(x.mx) : null, avgSec: count ? Number(x.av) : null };
}
