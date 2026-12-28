// ══════════════════════════════════════════════════════
// 🧪 فحصٌ حيّ لعرض «سعر الاثنين» (pair-price.service) على القاعدة الحقيقيّة
// معزول: مكانٌ وفعاليّةٌ 🧪 بعد ٤٠٠ يوم وأرقامٌ لا تخصّ أحداً وتنظيفٌ كامل. لا رسالة ولا إشعار:
// اسم 🧪 يوقف tellOwner/inviteMember، والإشعارات خطّافٌ يسجّل. لا يُنشأ حجزٌ عبر POST /book (يُشعر الموظّفين).
// التشغيل: docker compose exec -T backend npx tsx src/scripts/e2e-pair-price.ts
// ══════════════════════════════════════════════════════
import { sql } from 'drizzle-orm';
import { connectDB, getDB } from '../config/db.js';
import { generatePlayerToken } from '../middleware/player-auth.middleware.js';

const TAG = 'E2E-PAIR-PRICE';
const PH = { a: '0799990121', b: '0799990122', c: '0799990123', d: '0799990124', n: '0799990125', f: '0799990126', o: '0799990127' };
const API = `http://localhost:${process.env.PORT || 4000}`;
let pass = 0, fail = 0; const failures: string[] = [];
const ok = (n: string, c: boolean, x: any = '') => { const e = typeof x === 'string' ? x : JSON.stringify(x); if (c) { pass++; console.log(`  ✅ ${n}`); } else { fail++; failures.push(`${n} — ${e}`); console.log(`  ❌ ${n} — ${e}`); } };
const section = (t: string) => console.log(`\n═══ ${t} ═══`);

async function main() {
  await connectDB();
  const db = getDB()!;
  const q = async (s: any) => ((await db.execute(s)) as any).rows as any[];
  const inPh = sql.raw(`(${Object.values(PH).map((p) => `'${p}'`).join(',')})`);
  const S = await import('../services/booking-offers.service.js');
  const P = await import('../services/pair-price.service.js');
  const B = await import('../services/whatsapp-bot.service.js');
  const { entryPriceSql } = await import('../services/early-price.service.js') as any;

  async function cleanup() {
    const ids = (await q(sql`SELECT id FROM activities WHERE name LIKE ${'%' + TAG + '%'}`)).map((a) => Number(a.id));
    if (ids.length) {
      const arr = sql.raw(`ARRAY[${ids.join(',')}]::int[]`);
      for (const s of await q(sql`SELECT id FROM sessions WHERE activity_id = ANY(${arr})`)) {
        await q(sql`DELETE FROM session_players WHERE session_id = ${s.id}`); await q(sql`DELETE FROM matches WHERE session_id = ${s.id}`); await q(sql`DELETE FROM sessions WHERE id = ${s.id}`);
      }
      await q(sql`DELETE FROM booking_events WHERE activity_id = ANY(${arr})`).catch(() => {});
      await q(sql`DELETE FROM booking_group_members WHERE activity_id = ANY(${arr})`);
      await q(sql`DELETE FROM booking_groups WHERE activity_id = ANY(${arr})`);
      await q(sql`DELETE FROM bookings WHERE activity_id = ANY(${arr})`);
      await q(sql`DELETE FROM reservations WHERE activity_id = ANY(${arr})`);
      await q(sql`DELETE FROM activities WHERE id = ANY(${arr})`);
    }
    await q(sql`DELETE FROM booking_offers WHERE name LIKE ${'%' + TAG + '%'}`);
    await q(sql`DELETE FROM locations WHERE name LIKE ${'%' + TAG + '%'}`);
    for (const p of await q(sql`SELECT id FROM players WHERE phone IN ${inPh} AND name LIKE ${'%' + TAG + '%'}`)) {
      await q(sql`DELETE FROM player_notifications WHERE player_id = ${p.id}`).catch(() => {});
      await q(sql`DELETE FROM player_friends WHERE owner_player_id = ${p.id} OR friend_player_id = ${p.id}`).catch(() => {});
      await q(sql`DELETE FROM players WHERE id = ${p.id}`);
    }
  }
  const [clash] = await q(sql`SELECT (SELECT COUNT(*) FROM players WHERE phone IN ${inPh} AND name NOT LIKE ${'%' + TAG + '%'})::int
    + (SELECT COUNT(*) FROM wa_conversations WHERE phone IN ${inPh})::int
    + (SELECT COUNT(*) FROM reservations r JOIN activities a ON a.id = r.activity_id WHERE r.phone IN ${inPh} AND a.name NOT LIKE ${'%' + TAG + '%'})::int
    + (SELECT COUNT(*) FROM bookings b JOIN activities a ON a.id = b.activity_id WHERE b.phone IN ${inPh} AND a.name NOT LIKE ${'%' + TAG + '%'})::int AS n`);
  if (Number(clash?.n)) { console.error(`❌ أحد أرقام الفحص مستخدم (${clash.n}) — أُلغي`); process.exit(2); }
  await cleanup();
  const pushes: Array<{ p: number; t: string; b: string }> = [];
  P.pairTestHooks.push = (p, t, b) => { pushes.push({ p, t, b }); };
  S.offerTestHooks.send = async () => ({} as any);
  try {
    section('التجهيز');
    const [city] = await q(sql`SELECT id FROM cities WHERE is_active = true ORDER BY sort_order, id LIMIT 1`);
    const [loc] = await q(sql`INSERT INTO locations (name, city_id, region) VALUES (${'🧪 ' + TAG}, ${city?.id ?? null}, '') RETURNING id`);
    const mkAct = async (x = '') => Number((await q(sql`INSERT INTO activities (name, date, status, location_id, base_price) VALUES (${`🧪 ${TAG}${x}`}, ${new Date(Date.now() + 400 * 864e5)}, 'planned', ${loc.id}, '3') RETURNING id`))[0].id);
    const A = await mkAct(); const A2 = await mkAct(' ٢'); const A3 = await mkAct(' ٣'); const A4 = await mkAct(' ٤');
    const mk = async (ph: string, name: string, free = false) => (await q(sql`INSERT INTO players (phone, name, password_hash, is_free_account) VALUES (${ph}, ${`${name} ${TAG}`}, 'x', ${free}) RETURNING id, phone, name`))[0];
    const a = await mk(PH.a, 'سامر'), b = await mk(PH.b, 'ليث'), c = await mk(PH.c, 'رامي'), d = await mk(PH.d, 'نور'), f = await mk(PH.f, 'فري', true);
    const [off] = await q(sql`INSERT INTO booking_offers (name, status, group_size, pay_for, repeat, split, book_from, book_until, lead_hours, activity_ids, max_groups, per_customer, priority_hours, announce, notify_existing, created_by)
      VALUES (${'سعر الاثنين ' + TAG}, 'live', 2, 1, true, true, NOW() - INTERVAL '1 hour', NOW() + INTERVAL '1 hour', 0, ${JSON.stringify([A, A2, A3])}::jsonb, 0, 9, 0, false, false, 'e2e') RETURNING id`);
    const h = { sendMessage: async () => ({} as any), notifyAdmins: async () => {}, mirrorReservation: B.mirrorBotReservationToBookings as any };
    const conv = (p: any) => ({ id: 0, phone: p.phone, waPhone: '', playerId: p.id ? Number(p.id) : null, displayName: String(p.name).split(' ')[0] });
    const commit = (p: any, act: number, members: any[]) => S.commitGroup({ conv: conv(p), activityId: act, members, botTag: '🤖 بوت واتساب', contactMethod: 'بوت واتساب', h });
    const bk = async (act: number, p: any) => (await q(sql`SELECT b.*, ${sql.raw('b.unit_price')}::float AS up FROM bookings b WHERE activity_id = ${act} AND player_id = ${p.id} AND deleted_at IS NULL`))[0];
    const price = async (act: number, p: any) => { const x = await bk(act, p); return x ? Number(x.up ?? 3) : null; };
    const mem = async (act: number, ph: string) => (await q(sql`SELECT * FROM booking_group_members WHERE activity_id = ${act} AND phone = ${ph} ORDER BY id DESC LIMIT 1`))[0];
    ok('عرضٌ وأربع فعاليّات (٣ د.أ) وخمسة حسابات', !!off?.id && !!f?.id);

    section('١. البوت يسأل قبل التثبيت');
    const t1 = await B.dryTool('ask_confirmation', { activity_id: A, people_count: 1, summary: 'فعاليّة الفحص' }, conv(a));
    ok('«جاي معك صاحبك؟» بالسعرين والشرط', t1.result?.askedCompanion === true && /جاي معك صاحبك/.test(t1.shown[0] || '') && /1\.5/.test(t1.shown[0]) && /ما أكّد أو ما حضر/.test(t1.shown[0]), t1);
    const t2 = await B.dryTool('ask_confirmation', { activity_id: A, people_count: 2, summary: 'شخصين' }, conv(a));
    ok('حجز لشخصين ⟵ يطلب اسم صاحبه ورقمه', t2.result?.askedCompanion === true && /اسم ورقم صاحبك/.test(t2.shown[0] || ''), t2);
    const t3 = await B.dryTool('ask_confirmation', { activity_id: A4, people_count: 1, summary: 'بلا عرض' }, conv(a));
    ok('فعاليّةٌ بلا عرض ⟵ البطاقة العاديّة بلا سؤال', !t3.result?.askedCompanion && /هل أثبّت الحجز/.test(t3.shown[0] || ''), t3);

    section('٢. التطبيق يسأل قبل التثبيت');
    const H = (p: any) => ({ Authorization: `Bearer ${generatePlayerToken({ playerId: Number(p.id), phone: p.phone, name: p.name })}`, 'Content-Type': 'application/json' });
    const { consentStatus } = await import('../services/consent.service.js');
    const consent = (await consentStatus(Number(a.id))).required;
    if (!consent) {
      const r = await fetch(`${API}/api/player-app/book`, { method: 'POST', headers: H(a), body: JSON.stringify({ activityId: A, companion: 'friend' }) });
      const j: any = await r.json().catch(() => ({}));
      ok('طلبٌ بلا جواب ⟵ السؤال لا الحجز', r.status === 409 && j.askCompanion === true && j.pair?.half === 1.5, j);
      ok('ولم يُنشأ حجز', !(await bk(A, a)));
    } else {
      const so = await S.splitOfferFor({ activityId: A, phone: a.phone, playerId: Number(a.id) });
      console.log('  ⏭️ حسابات الفحص بلا موافقة خصوصيّة — المسار يُفحص بدالّته');
      ok('العرض متاحٌ لهذا اللاعب ⟵ يُسأل', so?.half === 1.5 && so?.base === 3, so);
    }

    section('٣. صاحبه له حساب: قبل التأكيد كاملٌ، وبعده نصف');
    const g1: any = await commit(a, A, [{ name: 'ليث', phone: PH.b }]);
    ok('ثُبّتت المجموعة والردّ يقول «أوّل ما يأكّد»', g1.ok && /أوّل ما يأكّد/.test(g1.text) && /1\.5/.test(g1.text), g1.text);
    ok('قبل تأكيده: كلاهما ٣', await price(A, a) === 3 && await price(A, b) === 3);
    const list = await (await fetch(`${API}/api/player-app/${b.id}/bookings`, { headers: H(b) })).json() as any;
    ok('غير المؤكِّد يبقى له زرّ «احجز» في التطبيق', list.success && !list.bookings.some((x: any) => Number(x.activityId) === A), list);
    const st = await (await fetch(`${API}/api/player-app/pair-status`, { headers: H(b) })).json() as any;
    ok('والدعوة تظهر له في التطبيق', st.invites?.length === 1 && st.invites[0].half === 1.5 && !!st.invites[0].token, st);
    const t4 = await B.dryTool('ask_confirmation', { activity_id: A, people_count: 1, summary: 'x' }, conv(b));
    ok('وإن كلّم البوت ⟵ بطاقة تأكيد الدعوة لا «محجوز أصلاً»', t4.result?.pairInvite === true && /حجزلك مقعد معه/.test(t4.shown[0] || ''), t4);
    const inv = await (await fetch(`${API}/api/booking-offers/invite/${st.invites?.[0]?.token}`)).json() as any;
    ok('صفحة الدعوة فيها السعران وبلا أرقام هواتف', inv.invite?.pair?.half === 1.5 && !JSON.stringify(inv).includes('079999'), inv);
    const acc = await S.acceptByAppBooking({ playerId: Number(b.id), phone: b.phone, activityId: A });
    ok('ضغط «احجز» = تأكيد', !!acc && (await mem(A, PH.b)).status === 'joined');
    ok('بعد التأكيد: كلّ واحد ١٫٥', await price(A, a) === 1.5 && await price(A, b) === 1.5);
    ok('إشعارٌ لكلٍّ منهما بنزول السعر', pushes.filter((x) => /نزلت/.test(x.t)).length === 2, pushes);
    if (typeof entryPriceSql === 'function') console.log('  ℹ️ الكاشير يقرأ entryPriceSql');
    const U: any[] = await B.unpaidWithEntryPrice(db, A);
    ok('قارئ المال (الفاتورة/الدون) يقرأ ١٫٥ للاثنين', U.length === 2 && U.every((x) => Number(x.price) === 1.5), U);
    const n0 = pushes.length; await P.syncPairPrices(A);
    ok('إعادة الحساب لا تكرّر إشعاراً', pushes.length === n0);

    section('٤. ثالثٌ يدخل، ثمّ رابع');
    const g2: any = await commit(a, A, [{ name: 'رامي', phone: PH.c }]);
    await S.acceptByAppBooking({ playerId: Number(c.id), phone: c.phone, activityId: A });
    ok('ثلاثة: زوجٌ بنصف والثالث كامل', g2.ok && await price(A, a) === 1.5 && await price(A, b) === 1.5 && await price(A, c) === 3, g2.text);
    await commit(a, A, [{ name: 'نور', phone: PH.d }]);
    await S.acceptByAppBooking({ playerId: Number(d.id), phone: d.phone, activityId: A });
    ok('أربعة: الكلّ ١٫٥', (await Promise.all([a, b, c, d].map((p) => price(A, p)))).every((x) => x === 1.5));

    section('٥. إلغاء، دفع، سعر يدويّ');
    await S.removeMember(Number((await mem(A, PH.d)).id));
    ok('خرج الرابع ⟵ سعره وسعر الثالث كامل، والزوج كما هو', await price(A, a) === 1.5 && await price(A, b) === 1.5 && await price(A, c) === 3 && await price(A, d) === 3);
    await S.removeMember(Number((await mem(A, PH.c)).id));
    await q(sql`UPDATE bookings SET is_paid = true, paid_amount = '1.5' WHERE activity_id = ${A} AND player_id = ${b.id}`);
    const bb = await bk(A, b); await q(sql`UPDATE bookings SET deleted_at = NOW() WHERE id = ${bb.id}`); await S.onBookingDeleted(Number(bb.id));
    ok('ألغى صاحبه ⟵ رجع ٣ وبإشعار', await price(A, a) === 3 && /صارت ٣/.test(pushes[pushes.length - 1]?.t || ''), pushes.slice(-1));

    section('٦. صاحبٌ بلا حساب، وصاحبٌ حاجزٌ أصلاً، وحساب مجّانيّ');
    const g5: any = await commit(a, A2, [{ name: 'جديد', phone: PH.n }]);
    ok('بلا حساب ⟵ بانتظار، والسعر ٣', g5.ok && (await mem(A2, PH.n)).status === 'pending' && await price(A2, a) === 3);
    const t5 = await B.dryTool('ask_confirmation', { activity_id: A2, people_count: 1, summary: 'x' }, { id: 0, phone: PH.n, playerId: null, displayName: 'جديد' });
    ok('كلّم البوت من رقمه ⟵ لا يُسأل عن صاحب، ويعرف أنّه مضموم', !t5.result?.askedCompanion && /ضمّك لمجموعته/.test(t5.shown[0] || ''), t5);
    await q(sql`INSERT INTO reservations (activity_id, contact_name, phone, people_count, status, created_by) VALUES (${A2}, 'جديد', ${PH.n}, 1, 'confirmed', '🤖 بوت واتساب')`);
    const lk = await S.linkOnBotReservation({ playerId: null, phone: PH.n, activityId: A2 });
    ok('ثبّت من البوت بلا حساب ⟵ نزل سعر صاحبه', lk.linked && /ثبت العرض/.test(lk.line) && await price(A2, a) === 1.5, lk);
    await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by) VALUES (${A3}, 'رامي', ${PH.c}, 1, ${c.id}, 'player-app')`);
    const g6: any = await commit(a, A3, [{ name: 'رامي', phone: PH.c }]);
    ok('صاحبه حاجزٌ أصلاً ⟵ ينزل فوراً بلا انتظار', g6.ok && /ثبت العرض/.test(g6.text) && await price(A3, a) === 1.5 && await price(A3, c) === 1.5, g6.text);
    const g7: any = await commit(d, A3, [{ name: 'فري', phone: PH.f }]);
    await S.acceptByAppBooking({ playerId: Number(f.id), phone: f.phone, activityId: A3 });
    ok('حساب مجّانيّ لا يُنزل سعر صاحبه', g7.ok && await price(A3, d) === 3, g7.text);
    await q(sql`UPDATE bookings SET unit_price = '2', pair_group_id = NULL WHERE activity_id = ${A3} AND player_id = ${c.id}`);
    await P.syncPairPrices(A3);
    ok('سعرٌ يدويّ من الإدارة لا يُمسّ', await price(A3, c) === 2);
    await q(sql`UPDATE bookings SET unit_price = NULL WHERE activity_id = ${A3} AND player_id = ${c.id}`); await P.syncPairPrices(A3);

    section('٧. الحضور بعد بداية اللعبة');
    const [sess] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id, status) VALUES ('E2EPP1', ${TAG}, ${A3}, 'active') RETURNING id`);
    await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name) VALUES (${sess.id}, ${a.id}, 5, 'سامر')`);
    const [m] = await q(sql`INSERT INTO matches (session_id, room_id, room_code, game_name, player_count) VALUES (${sess.id}, 'e2e-pp', 'E2EPP1', ${TAG}, 2) RETURNING id`);
    await P.syncPairPrices(A3);
    ok('أوّل نصف ساعة لا يُحكم بغياب', await price(A3, a) === 1.5);
    await q(sql`UPDATE matches SET created_at = NOW() - INTERVAL '31 minutes' WHERE id = ${m.id}`);
    // قبولهما سبق المباراة — يبقى كذلك بعد إرجاع وقتها
    await q(sql`UPDATE booking_group_members SET accepted_at = NOW() - INTERVAL '2 hours' WHERE activity_id = ${A3}`);
    await P.syncPairPrices(A3);
    ok('صاحبه لم يحضر ⟵ الحاضر ٣', await price(A3, a) === 3);
    await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name) VALUES (${sess.id}, ${c.id}, 6, 'رامي')`);
    await P.syncPairPrices(A3);
    ok('وصل متأخّراً ⟵ رجعا ١٫٥', await price(A3, a) === 1.5 && await price(A3, c) === 1.5);
    await q(sql`UPDATE booking_group_members SET accepted_at = NOW() WHERE activity_id = ${A3} AND phone = ${PH.c}`);
    await P.syncPairPrices(A3);
    ok('تأكيدٌ بعد بداية اللعبة لا يُحسب', await price(A3, a) === 3);

    section('٨. إلغاء صاحب المجموعة + لوحة الإدارة');
    const view = (await S.groupsForActivity(A2))[0];
    ok('اللوحة تعرض السعر لكلّ واحد', view?.pair?.active === true && view.pair.seats.length === 2 && view.pair.half === 1.5, view?.pair);
    ok('لا حسم يدويّ', (await S.settleGroup(Number(view.id), [], 'e2e')).ok === false);
    const [r2] = await q(sql`SELECT id FROM reservations WHERE activity_id = ${A2} AND phone = ${PH.a}`);
    await S.onReservationDeleted(Number(r2.id));
    ok('ألغى صاحبها ⟵ انحلّت ورجع السعر', await price(A2, a) === 3 && (await mem(A2, PH.n)).status === 'removed');
  } finally { await cleanup(); }
  const [left] = await q(sql`SELECT (SELECT COUNT(*) FROM activities WHERE name LIKE ${'%' + TAG + '%'})::int + (SELECT COUNT(*) FROM players WHERE phone IN ${inPh})::int + (SELECT COUNT(*) FROM booking_offers WHERE name LIKE ${'%' + TAG + '%'})::int AS n`);
  ok('التنظيف كامل', Number(left?.n) === 0);
  console.log(`\nنجح ${pass} · فشل ${fail}`);
  if (fail) failures.forEach((x) => console.log(' • ' + x));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error('💥', e); process.exit(1); });
