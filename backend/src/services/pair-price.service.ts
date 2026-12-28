// ══════════════════════════════════════════════════════
// 🤝 عرض «سعر الاثنين» — كلّ واحد نصّ دخوليّة، محسوبٌ وحده (2026-12-28)
// ══════════════════════════════════════════════════════
//
// نوعٌ من عروض الحجز الجماعيّ (booking-offers، العمود split): بدل «واحد بيدفع والثاني ببلاش»
// ينزل سعرُ **كلّ واحد** في المجموعة (N بسعر K ⟵ كلّ واحد K/N من الدخوليّة).
//
// 📐 قواعد المالك:
//   (١) السعر ينزل فقط إذا **أكّد الاثنان** حجزيهما — وإلّا كلّ واحد عن حاله.
//   (٢) أكّدا وحضر واحدٌ بس ⟵ الحاضر يدفع كاملاً.
//   (٣) لا حساب عند الكاشير: السعر مكتوبٌ على صفّ الحجز (bookings.unit_price) قبل اللعبة، وكلّ
//       قارئي المال (الفاتورة، السجلّ، المتابعة، الدون) يقرؤونه أصلاً عبر entryPriceSql.
//
// 🔁 مُصالِحٌ واحد `syncPairPrices(activityId)` يحسب من **الحالة الحيّة** ويكتب الفرق فقط: يُنادى بعد كلّ
//    تأكيد/رفض/إلغاء، وكلّ دقيقة. فلا مسارَ إلغاءٍ منسيٌّ يترك سعراً قديماً.
//    العمود bookings.pair_group_id يَسِم ما كتبه هو؛ لا يلمس سعراً يدويّاً ولا مبكّراً ولا صفّاً مدفوعاً.
// ══════════════════════════════════════════════════════

import { sql } from 'drizzle-orm';
import { getDB } from '../config/db.js';

const rowsOf = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const r2 = (x: number) => Math.round(x * 100) / 100;
const arN = (x: number | string) => String(x).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]).replace('.', '٫');
const GROUP_BOOKING_TAG = '👥 مجموعة عبر الدون';

/** الغياب يُحكم بعد بداية أوّل مباراة بنصف ساعة — المتأخّر دقائق لا يقلب سعر صاحبه */
export const ABSENT_GRACE_MS = 30 * 60e3;

export interface PairTerms { N: number; K: number; repeat: boolean }
export interface PairPerson { key: string; confirmed: boolean; eligible: boolean; present: boolean }
export type PairWhy =
  | 'half'         // السعر نازل
  | 'waiting'      // ينتظر تأكيد صاحبه
  | 'unconfirmed'  // هو نفسه لم يؤكّد
  | 'absent'       // هو نفسه لم يحضر
  | 'partner_absent' // صاحبه لم يحضر
  | 'odd'          // زاد عن الأزواج (الثالث)
  | 'ineligible';  // حساب مجّانيّ أو زيارة ولاء أو سعرٌ خاصّ — لا جمع

/** سعرُ الواحد حين ينطبق العرض */
export const splitPrice = (base: number, t: Pick<PairTerms, 'N' | 'K'>): number => r2((Number(base) || 0) * t.K / t.N);

/**
 * القرار — نقيٌّ يختبره test-pair-price.ts. الترتيب: صاحب الحجز ثمّ من أكّد أوّلاً.
 * `judged` = بدأت اللعبة ومرّت المهلة ⟵ الحضور شرط.
 */
export function decidePairs(t: PairTerms, persons: PairPerson[], judged: boolean): Map<string, PairWhy> {
  const ok = persons.filter((p) => p.confirmed && p.eligible && (!judged || p.present));
  const full = ok.length < t.N ? 0 : (t.repeat ? Math.floor(ok.length / t.N) * t.N : t.N);
  const half = new Set(ok.slice(0, full).map((p) => p.key));
  const out = new Map<string, PairWhy>();
  const confirmedN = persons.filter((p) => p.confirmed && p.eligible).length;
  for (const p of persons) {
    if (half.has(p.key)) out.set(p.key, 'half');
    else if (!p.confirmed) out.set(p.key, 'unconfirmed');
    else if (!p.eligible) out.set(p.key, 'ineligible');
    else if (judged && !p.present) out.set(p.key, 'absent');
    else if (full > 0) out.set(p.key, 'odd');
    else if (judged && confirmedN >= t.N) out.set(p.key, 'partner_absent');
    else out.set(p.key, 'waiting');
  }
  return out;
}

// ══════════════════════════════════════════════════════
// 📸 لقطةُ المجموعات من القاعدة
// ══════════════════════════════════════════════════════
export interface PairSeat {
  key: string; role: 'owner' | 'member'; memberId: number | null; name: string; phone: string | null; playerId: number | null;
  bookingId: number | null; status: string; why: PairWhy; price: number; paid: boolean; present: boolean;
}
export interface PairGroupView {
  groupId: number; offerId: number | null; name: string; N: number; K: number; repeat: boolean;
  base: number; half: number; judged: boolean; active: boolean; seats: PairSeat[];
}

async function snapshot(db: any, activityId: number): Promise<{ groups: PairGroupView[]; bks: any[]; act: any }> {
  const [act] = rowsOf(await db.execute(sql`
    SELECT a.id, a.name, a.base_price, EXTRACT(EPOCH FROM a.date) * 1000 AS at,
           (SELECT EXTRACT(EPOCH FROM MIN(m.created_at)) * 1000 FROM matches m JOIN sessions s ON s.id = m.session_id WHERE s.activity_id = a.id) AS first_match
      FROM activities a WHERE a.id = ${activityId}`));
  if (!act) return { groups: [], bks: [], act: null };
  const base = Number(act.base_price || 0);
  const firstMatch = act.first_match != null ? Number(act.first_match) : null;
  const judged = firstMatch != null && Date.now() >= firstMatch + ABSENT_GRACE_MS;
  const gs = rowsOf(await db.execute(sql`
    SELECT id, offer_id, reservation_id, owner_phone, owner_player_id, owner_name, terms FROM booking_groups
     WHERE activity_id = ${activityId} AND status <> 'void' AND terms->>'split' = 'true' ORDER BY id`));
  const bks = rowsOf(await db.execute(sql`
    SELECT id, activity_id, player_id, phone, name, is_paid, is_free, loyalty_reward_id, unit_price, price_promo_id, pair_group_id,
           COALESCE(checked_in, false) AS checked_in, created_by
      FROM bookings WHERE activity_id = ${activityId} AND deleted_at IS NULL ORDER BY id`));
  if (!gs.length) return { groups: [], bks, act };
  const res = rowsOf(await db.execute(sql`
    SELECT id, player_id, phone, status, COALESCE(attended, false) AS attended, unit_price FROM reservations
     WHERE activity_id = ${activityId} AND deleted_at IS NULL ORDER BY id`));
  const mems = rowsOf(await db.execute(sql`
    SELECT m.id, m.group_id, m.name, m.phone, m.player_id, m.booking_id, m.status, EXTRACT(EPOCH FROM m.accepted_at) * 1000 AS accepted
      FROM booking_group_members m JOIN booking_groups g ON g.id = m.group_id
     WHERE g.activity_id = ${activityId} AND g.status <> 'void' AND m.status IN ('booked', 'pending', 'joined')
     ORDER BY m.accepted_at NULLS LAST, m.id`));
  const inRoom = rowsOf(await db.execute(sql`
    SELECT DISTINCT sp.player_id, sp.phone, sp.booking_id FROM session_players sp JOIN sessions s ON s.id = sp.session_id WHERE s.activity_id = ${activityId}`));
  const roomPl = new Set(inRoom.filter((x) => x.player_id).map((x) => Number(x.player_id)));
  const roomPh = new Set(inRoom.filter((x) => x.phone).map((x) => String(x.phone)));
  const roomBk = new Set(inRoom.filter((x) => x.booking_id).map((x) => Number(x.booking_id)));

  const same = (row: any, pid: number | null, ph: string | null) =>
    (!!pid && Number(row.player_id) === pid) || (!!ph && String(row.phone || '') === ph);

  const groups: PairGroupView[] = [];
  for (const g of gs) {
    const t: any = g.terms || {};
    const T: PairTerms = { N: Number(t.N) || 2, K: Number(t.K) || 1, repeat: !!t.repeat };
    const half = splitPrice(base, T);
    const people = [
      { role: 'owner' as const, memberId: null, name: String(g.owner_name || ''), phone: g.owner_phone ? String(g.owner_phone) : null, playerId: g.owner_player_id ? Number(g.owner_player_id) : null, bookingId: null as number | null, status: 'owner', accepted: null as number | null },
      ...mems.filter((m) => Number(m.group_id) === Number(g.id)).map((m) => ({
        role: 'member' as const, memberId: Number(m.id), name: String(m.name || ''), phone: m.phone ? String(m.phone) : null, playerId: m.player_id ? Number(m.player_id) : null,
        bookingId: m.booking_id ? Number(m.booking_id) : null, status: String(m.status), accepted: m.accepted != null ? Number(m.accepted) : null,
      })),
    ];
    const seats: Array<PairSeat & PairPerson> = people.map((p) => {
      const bk = (p.bookingId ? bks.find((b) => Number(b.id) === p.bookingId) : null) ?? bks.find((b) => same(b, p.playerId, p.phone)) ?? null;
      const rs = res.find((x) => same(x, p.playerId ?? (bk?.player_id ? Number(bk.player_id) : null), p.phone)) ?? null;
      // الحجز المثبَّت: صفّ حجزٍ حيّ، أو (لمن بلا حساب) متابعةٌ مثبَّتة من الدون
      const live = !!bk ? rs?.status !== 'waitlist' : ['confirmed', 'paid_all'].includes(String(rs?.status || ''));
      const own = p.role === 'owner'
        ? (!!bk && bk.created_by === GROUP_BOOKING_TAG ? false : live)
        : p.status === 'joined' && live && (firstMatch == null || p.accepted == null || p.accepted <= firstMatch);
      const special = bk
        ? !!bk.is_free || !!bk.loyalty_reward_id || bk.price_promo_id != null || (bk.unit_price != null && bk.pair_group_id == null)
        : false;
      const present = !!bk?.checked_in || !!rs?.attended || (!!bk && roomBk.has(Number(bk.id)))
        || (!!p.playerId && roomPl.has(p.playerId)) || (!!bk?.player_id && roomPl.has(Number(bk.player_id))) || (!!p.phone && roomPh.has(p.phone));
      return {
        key: p.role === 'owner' ? 'owner' : `m${p.memberId}`, role: p.role, memberId: p.memberId, name: p.name, phone: p.phone,
        playerId: p.playerId ?? (bk?.player_id ? Number(bk.player_id) : null), bookingId: bk ? Number(bk.id) : null, status: p.status,
        confirmed: own, eligible: !special && rs?.unit_price == null, present, paid: bk?.is_paid === true, why: 'waiting' as PairWhy, price: base,
      };
    });
    const d = decidePairs(T, seats, judged);
    for (const s of seats) { s.why = d.get(s.key)!; s.price = s.why === 'half' ? half : base; }
    groups.push({ groupId: Number(g.id), offerId: g.offer_id ? Number(g.offer_id) : null, name: String(t.name || ''), ...T, base, half, judged,
      active: seats.some((s) => s.why === 'half'), seats: seats.map(({ confirmed: _c, eligible: _e, ...s }) => s) });
  }
  return { groups, bks, act };
}

/** مجموعات «سعر الاثنين» في الفعاليّة كما هي الآن — للوحة الإدارة وللتطبيق */
export async function pairGroups(activityId: number): Promise<PairGroupView[]> {
  const db = getDB(); if (!db || !activityId) return [];
  return (await snapshot(db, activityId)).groups;
}
export async function pairGroup(activityId: number, groupId: number): Promise<PairGroupView | null> {
  return (await pairGroups(activityId)).find((g) => g.groupId === groupId) ?? null;
}

// ══════════════════════════════════════════════════════
// 🔁 المُصالِح
// ══════════════════════════════════════════════════════
interface Change { bookingId: number; playerId: number | null; to: 'half' | 'full'; price: number; base: number; title: string; body: string }

/** للفحص وحده: يستبدل الإشعار الحقيقيّ */
export const pairTestHooks: { push: null | ((playerId: number, title: string, body: string) => void) } = { push: null };

/** يكتب أسعار الأزواج من الحالة الحيّة. آمنُ التكرار: يكتب الفرق وحده ويُشعر مرّةً عند كلّ تغيّر. */
export async function syncPairPrices(activityId: number): Promise<{ changed: number }> {
  const db = getDB(); if (!db || !activityId) return { changed: 0 };
  const changes: Change[] = [];
  await db.transaction(async (tx: any) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7312, ${activityId})`);
    const { groups, bks, act } = await snapshot(tx, activityId);
    if (!act) return;
    const want = new Map<number, { g: PairGroupView; s: PairSeat }>();
    const seen = new Map<number, { g: PairGroupView; s: PairSeat }>();
    for (const g of groups) for (const s of g.seats) if (s.bookingId) {
      seen.set(s.bookingId, { g, s });
      if (s.why === 'half') want.set(s.bookingId, { g, s });
    }
    const base = Number(act.base_price || 0);
    for (const b of bks) {
      const id = Number(b.id);
      if (b.is_paid === true) continue;                 // مدفوعٌ (أو حسابٌ مجّانيّ) — لا يُمسّ
      const w = want.get(id);
      if (w) {
        if (Number(b.pair_group_id) === w.g.groupId && b.unit_price != null && Number(b.unit_price) === w.g.half) continue;
        await tx.execute(sql`UPDATE bookings SET unit_price = ${String(w.g.half)}, pair_group_id = ${w.g.groupId} WHERE id = ${id}`);
        const others = w.g.seats.filter((x) => x.key !== w.s.key && x.why === 'half').map((x) => x.name.split(/\s+/)[0]).filter(Boolean).join(' و');
        if (b.pair_group_id == null) changes.push({ bookingId: id, playerId: b.player_id ? Number(b.player_id) : null, to: 'half', price: w.g.half, base,
          title: `🎁 نزلت دخوليتك لـ${arN(w.g.half)} د.أ`, body: `إنت${others ? ` و${others}` : ' وصاحبك'} مأكّدين حجزكم على «${act.name}» — كل واحد ${arN(w.g.half)} بدل ${arN(base)}.` });
      } else if (b.pair_group_id != null) {
        await tx.execute(sql`UPDATE bookings SET unit_price = NULL, pair_group_id = NULL WHERE id = ${id}`);
        const x = seen.get(id);
        if (x?.s.why === 'absent') continue;            // الغائب نفسه لا يُشعَر بسعر ليلةٍ لم يحضرها
        const why = x?.s.why === 'partner_absent' ? 'صاحبك ما وصل. إذا وصل بترجع لحالها.' : 'حجز صاحبك ما عاد مأكّد. إذا أكّد أو ضفت صاحب ثاني بترجع تنزل.';
        changes.push({ bookingId: id, playerId: b.player_id ? Number(b.player_id) : null, to: 'full', price: base, base,
          title: `دخوليتك صارت ${arN(base)} د.أ`, body: `«${act.name}»: ${why}` });
      }
    }
    // صفٌّ مرسومٌ على فعاليّةٍ أخرى بعد نقل حجزه: سعرُ الزوج لا ينتقل معه
    await tx.execute(sql`UPDATE bookings b SET unit_price = NULL, pair_group_id = NULL
      FROM booking_groups g WHERE g.id = b.pair_group_id AND g.activity_id = ${activityId} AND b.activity_id <> g.activity_id AND COALESCE(b.is_paid, false) = false`);
    if (String(act.name || '').startsWith('🧪') && !pairTestHooks.push) changes.length = 0;   // فعاليّات الفحص لا تُشعر أحداً
  });
  for (const c of changes) {
    if (!c.playerId) continue;
    if (pairTestHooks.push) { pairTestHooks.push(c.playerId, c.title, c.body); continue; }
    try {
      const { sendPushToPlayer } = await import('./fcm.service.js');
      void sendPushToPlayer(c.playerId, c.title, c.body, 'pair_price', { activityId, url: '/player/games' }).catch(() => {});
    } catch { /* الإشعار خدمةٌ لا شرط */ }
  }
  if (changes.length) console.log(`🤝 pair prices: activity ${activityId} — ${changes.map((c) => `#${c.bookingId}→${c.price}`).join(' ')}`);
  return { changed: changes.length };
}
/** نداءٌ لا يُسقط المسار الذي يناديه */
export async function trySyncPairs(activityId: number | null | undefined): Promise<void> {
  if (!activityId) return;
  try { await syncPairPrices(Number(activityId)); } catch (e: any) { console.warn('⚠️ pair prices sync:', e?.message); }
}

// ══════════════════════════════════════════════════════
// 💌 الدعوات المعلّقة والحالة — للتطبيق وللدون
// ══════════════════════════════════════════════════════
export interface PairInvite { token: string | null; status: 'booked' | 'pending'; activityId: number; activityName: string; ownerName: string; ownerPhone: string; memberId: number; when: number; base: number; half: number }
/** دعواتٌ لهذا الشخص لم يؤكّدها بعد (عروض سعر الاثنين وحدها)، لفعاليّاتٍ لم تنتهِ */
export async function pendingPairInvites(p: { phone?: string | null; playerId?: number | null; activityId?: number | null }): Promise<PairInvite[]> {
  const db = getDB(); if (!db || (!p.phone && !p.playerId)) return [];
  const rows = rowsOf(await db.execute(sql`
    SELECT m.id, m.invite_token, m.status, m.activity_id, a.name, a.base_price, EXTRACT(EPOCH FROM a.date) * 1000 AS at, g.owner_name, g.owner_phone, g.terms
      FROM booking_group_members m JOIN booking_groups g ON g.id = m.group_id JOIN activities a ON a.id = m.activity_id
     WHERE m.status IN ('booked', 'pending') AND g.status <> 'void' AND g.terms->>'split' = 'true'
       AND a.deleted_at IS NULL AND a.status IN ('planned', 'active') AND a.date > NOW() - INTERVAL '6 hours'
       AND (${p.phone ? sql`m.phone = ${p.phone}` : sql`false`} OR ${p.playerId ? sql`m.player_id = ${p.playerId}` : sql`false`})
       ${p.activityId ? sql`AND m.activity_id = ${p.activityId}` : sql``}
     ORDER BY a.date, m.id`));
  return rows.map((r) => ({
    token: r.invite_token ? String(r.invite_token) : null, status: r.status, activityId: Number(r.activity_id), activityName: String(r.name || ''),
    ownerName: String(r.owner_name || ''), ownerPhone: String(r.owner_phone || ''), memberId: Number(r.id), when: Number(r.at),
    base: Number(r.base_price || 0), half: splitPrice(Number(r.base_price || 0), { N: Number(r.terms?.N) || 2, K: Number(r.terms?.K) || 1 }),
  }));
}

/** سطرٌ يقرؤه اللاعب عن سعره: «دخوليتك ١٫٥ — مع عمر» */
export function pairStatusText(g: PairGroupView, me: PairSeat): string {
  const others = g.seats.filter((s) => s.key !== me.key).map((s) => s.name.split(/\s+/)[0]).filter(Boolean).join(' و') || 'صاحبك';
  switch (me.why) {
    case 'half': return `دخوليتك ${arN(g.half)} د.أ بدل ${arN(g.base)} — إنت و${others} مأكّدين ✓`;
    case 'waiting': return `بانتظار ${others} يأكّد حجزه — لوقتها دخوليتك ${arN(g.base)} د.أ، وبتنزل لـ${arN(g.half)} أوّل ما يأكّد`;
    case 'unconfirmed': return `أكّد حجزك لتنزل دخوليتك لـ${arN(g.half)} د.أ`;
    case 'partner_absent': return `${others} ما وصل — دخوليتك ${arN(g.base)} د.أ، وبترجع ${arN(g.half)} إذا وصل`;
    case 'odd': return `العرض لكل اثنين — ضيف صاحب كمان لتنزل دخوليتك لـ${arN(g.half)} د.أ`;
    default: return '';
  }
}
/** حالة اللاعب في أزواجه القادمة */
export async function pairStatusFor(p: { phone: string | null; playerId: number }): Promise<Array<{ activityId: number; why: PairWhy; price: number; base: number; half: number; text: string }>> {
  const db = getDB(); if (!db) return [];
  const acts = rowsOf(await db.execute(sql`
    SELECT DISTINCT g.activity_id FROM booking_groups g JOIN activities a ON a.id = g.activity_id
      LEFT JOIN booking_group_members m ON m.group_id = g.id AND m.status IN ('booked', 'pending', 'joined')
     WHERE g.status <> 'void' AND g.terms->>'split' = 'true' AND a.deleted_at IS NULL AND a.date > NOW() - INTERVAL '12 hours'
       AND (g.owner_player_id = ${p.playerId} OR m.player_id = ${p.playerId} ${p.phone ? sql`OR g.owner_phone = ${p.phone} OR m.phone = ${p.phone}` : sql``})`));
  const out: any[] = [];
  for (const a of acts) {
    for (const g of await pairGroups(Number(a.activity_id))) {
      const me = g.seats.find((s) => (s.playerId && s.playerId === p.playerId) || (p.phone && s.phone === p.phone));
      if (me) { out.push({ activityId: Number(a.activity_id), why: me.why, price: me.price, base: g.base, half: g.half, text: pairStatusText(g, me) }); break; }
    }
  }
  return out;
}

// ══════════════════════════════════════════════════════
// ⏱️ كلّ دقيقة: عرضٌ يُلحق بمجموعةٍ سبقته · الأسعار · تذكيرُ من لم يؤكّد
// ══════════════════════════════════════════════════════
const REMIND_WITHIN_H = 8;
const REMIND_AFTER_H = 2;
export async function pairTick(): Promise<void> {
  const db = getDB(); if (!db) return;
  // ① مجموعةٌ على فعاليّة العرض وُلدت قبله ⟵ تأخذه وحدها (من حجز مع صاحبه قبل الإعلان لا يُظلم)
  const orphans = rowsOf(await db.execute(sql`
    SELECT g.id FROM booking_groups g JOIN activities a ON a.id = g.activity_id
     WHERE g.status = 'claimed' AND g.offer_id IS NULL AND a.date > NOW() AND a.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM booking_offers o WHERE o.split AND o.deleted_at IS NULL AND o.status = 'live' AND NOW() BETWEEN o.book_from AND o.book_until
                      AND o.activity_ids @> to_jsonb(ARRAY[g.activity_id]))
       AND EXISTS (SELECT 1 FROM booking_group_members m WHERE m.group_id = g.id AND m.status IN ('booked', 'pending', 'joined'))`));
  if (orphans.length) {
    const { refreshGroupOffer } = await import('./booking-offers.service.js');
    for (const o of orphans) await refreshGroupOffer(Number(o.id)).catch((e: any) => console.warn('⚠️ pair attach:', e?.message));
  }
  // ② الأسعار — الليالي القادمة والجارية فقط؛ ليلةٌ انقضت تبقى كما أُقفلت
  const acts = rowsOf(await db.execute(sql`
    SELECT DISTINCT a.id FROM activities a
     WHERE a.date > NOW() - INTERVAL '12 hours' AND a.deleted_at IS NULL
       AND (EXISTS (SELECT 1 FROM booking_groups g WHERE g.activity_id = a.id AND g.status <> 'void' AND g.terms->>'split' = 'true')
         OR EXISTS (SELECT 1 FROM bookings b WHERE b.activity_id = a.id AND b.pair_group_id IS NOT NULL AND b.deleted_at IS NULL))`));
  for (const a of acts) await trySyncPairs(Number(a.id));
  // ③ تذكيرٌ واحد يوم اللعبة لمن لم يؤكّد، ولصاحبه
  const late = rowsOf(await db.execute(sql`
    UPDATE booking_group_members m SET reminded_at = NOW() FROM booking_groups g, activities a
     WHERE g.id = m.group_id AND a.id = m.activity_id AND m.status IN ('booked', 'pending') AND m.reminded_at IS NULL
       AND g.status <> 'void' AND g.terms->>'split' = 'true' AND a.deleted_at IS NULL AND a.status IN ('planned', 'active') AND a.name NOT LIKE '🧪%'
       AND a.date > NOW() AND a.date < NOW() + (${REMIND_WITHIN_H} || ' hours')::interval
       AND m.created_at < NOW() - (${REMIND_AFTER_H} || ' hours')::interval
     RETURNING m.name, m.player_id, m.status, m.invite_token, g.owner_name, g.owner_player_id, a.name AS act, a.base_price, g.terms`));
  if (late.length) {
    const { sendPushToPlayer } = await import('./fcm.service.js');
    for (const m of late) {
      const half = arN(splitPrice(Number(m.base_price || 0), { N: Number(m.terms?.N) || 2, K: Number(m.terms?.K) || 1 })), base = arN(Number(m.base_price || 0));
      const first = (s: any) => String(s || '').trim().split(/\s+/)[0] || 'صاحبك';
      if (m.player_id && m.status === 'booked') void sendPushToPlayer(Number(m.player_id), `${first(m.owner_name)} بستنّى تأكيدك`, `أكّد حجزك على «${m.act}» لتصير دخوليّة كل واحد فيكم ${half} بدل ${base}.`, 'group_invite', { url: m.invite_token ? `/g/${m.invite_token}` : '/player/games' }).catch(() => {});
      if (m.owner_player_id) void sendPushToPlayer(Number(m.owner_player_id), `${first(m.name)} لسا ما أكّد حجزه`, `ذكّره يأكّد قبل اللعبة لتنزل دخوليّة كل واحد فيكم لـ${half} بدل ${base}.`, 'pair_price', { url: '/player/games' }).catch(() => {});
    }
  }
}
let started = false; let busy = false;
export function startPairPriceJobs(): void {
  if (started) return; started = true;
  const run = async () => { if (busy) return; busy = true; try { await pairTick(); } catch (e: any) { console.warn('⚠️ pair tick:', e?.message); } finally { busy = false; } };
  setTimeout(run, 40e3);
  setInterval(run, 60e3);
}
