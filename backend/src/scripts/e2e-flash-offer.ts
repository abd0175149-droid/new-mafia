/**
 * 🧪 العرض السريع (المرحلة ٣ من تنبيهات المكان، 2026-12-11) — يعمل على الخادم داخل الحاوية:
 *    docker exec -w /app mafia-prod-backend-1 npx tsx src/scripts/e2e-flash-offer.ts
 *
 * على موقع الاختبار #3 (يعمل والمفتاح مطفأ): غرفةٌ حيّة بلاعبَين لعبا، حدّ 2.00.
 *   ١ · الإطلاق: قواعد السعر والصنف، عرضٌ واحد في المكان
 *   ٢ · عند اللاعب: النافذة بنصّها، «وبتغطّي»، «مش هسّا» تُنهيها، والمنيو يحمل العرض
 *   ٣ · التسعير: وحدة واحدة بسعر العرض، الثانية بالعاديّ، الإلغاء يعيد الحقّ
 *   ٤ · الانتهاء والإيقاف: لا نافذة ولا سعر عرض بعدهما
 *   ٥ · التذكير مع عرضٍ يغطّي الحدّ ⟵ سطر الربط
 *   ٦ · المفتاحان لمكانٍ بعينه
 * يُنظّف كلّ ما أنشأه ويعيد إعدادات الموقع والمفتاحين.
 */
import { sql } from 'drizzle-orm';
import { connectDB, getDB } from '../config/db.js';
import { generatePlayerToken } from '../middleware/player-auth.middleware.js';
import { generateToken } from '../middleware/auth.js';

const BASE = 'http://localhost:4000';
const LOC = 3;
const TAG = 'E2E-FLASH';
const PH = ['0700000981', '0700000982'];

let pass = 0, fail = 0;
function ok(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name}${extra ? ` — ${extra}` : ''}`); }
}
function section(t: string) { console.log(`\n═══ ${t} ═══`); }

async function main() {
  await connectDB();
  const db = getDB()!;
  const q = async (s: any) => (await db.execute(s)).rows as any[];
  const offerIds: number[] = [];

  async function cleanup() {
    const acts = await q(sql`SELECT id FROM activities WHERE name LIKE ${'%' + TAG + '%'}`);
    for (const a of acts) {
      await q(sql`DELETE FROM venue_alerts WHERE activity_id = ${a.id}`).catch(() => {});
      await q(sql`DELETE FROM invoice_wa_jobs WHERE activity_id = ${a.id}`).catch(() => {});
      await q(sql`DELETE FROM order_invoices WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE activity_id = ${a.id})`);
      await q(sql`DELETE FROM orders WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM bookings WHERE activity_id = ${a.id}`);
      const ss = await q(sql`SELECT id FROM sessions WHERE activity_id = ${a.id}`);
      for (const s of ss) {
        const ms = await q(sql`SELECT id FROM matches WHERE session_id = ${s.id}`);
        for (const m of ms) await q(sql`DELETE FROM match_players WHERE match_id = ${m.id}`);
        await q(sql`DELETE FROM matches WHERE session_id = ${s.id}`);
        await q(sql`DELETE FROM session_players WHERE session_id = ${s.id}`);
        await q(sql`DELETE FROM sessions WHERE id = ${s.id}`);
      }
      await q(sql`DELETE FROM activities WHERE id = ${a.id}`);
    }
    const pl = await q(sql`SELECT id FROM players WHERE phone IN (${PH[0]}, ${PH[1]})`);
    for (const p of pl) await q(sql`DELETE FROM venue_alerts WHERE player_id = ${p.id}`).catch(() => {});
    await q(sql`DELETE FROM players WHERE phone IN (${PH[0]}, ${PH[1]})`);
    for (const id of offerIds) await q(sql`DELETE FROM flash_offers WHERE id = ${id}`).catch(() => {});
  }
  await cleanup();

  const [saved] = await q(sql`SELECT min_charge_enabled AS en, minimum_charge AS val, auto_water AS aw, service_rate AS sr FROM locations WHERE id = ${LOC}`);
  const flagRows = await q(sql`SELECT key, value FROM wa_runtime_flags WHERE key IN ('venue_flash_sale', 'venue_min_reminder')`);
  // عرضٌ شغّالٌ قبل الفحص على موقع الاختبار (تجربة يدويّة) يُوقف ويُذكر
  await q(sql`UPDATE flash_offers SET stopped_at = NOW(), stop_reason = 'e2e' WHERE location_id = ${LOC} AND stopped_at IS NULL AND ends_at > NOW()`).catch(() => {});
  try {
    await q(sql`UPDATE locations SET min_charge_enabled = true, minimum_charge = 2.00, auto_water = false, service_rate = 0 WHERE id = ${LOC}`);
    const [adminRow] = await q(sql`SELECT id, username, display_name FROM staff WHERE role='admin' ORDER BY id LIMIT 1`);
    const A = { Authorization: `Bearer ${generateToken({ id: adminRow.id, username: adminRow.username, role: 'admin', displayName: adminRow.display_name })}`, 'Content-Type': 'application/json' };
    const api = async (path: string, init?: any) => {
      const r = await fetch(BASE + path, init); let body: any = null; try { body = await r.json(); } catch { /* */ }
      return { status: r.status, body };
    };
    const vURL = (p: string) => `${p}${p.includes('?') ? '&' : '?'}locationId=${LOC}`;

    section('التجهيز');
    const [act] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
      VALUES (${TAG + ' night'}, NOW(), 3.00, 'planned', ${LOC}, true, false) RETURNING id`);
    const names = ['رنا فحص', 'كرم فحص'];
    const P: any[] = [];
    for (let i = 0; i < 2; i++) {
      const [p] = await q(sql`INSERT INTO players (phone, name, password_hash) VALUES (${PH[i]}, ${names[i]}, 'x') RETURNING id, name, phone`);
      await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
        VALUES (${act.id}, ${p.name}, ${p.phone}, 1, ${p.id}, 'e2e', true, false)`);
      P.push({ ...p, H: { Authorization: `Bearer ${generatePlayerToken({ playerId: p.id, phone: p.phone, name: p.name })}`, 'Content-Type': 'application/json' } });
    }
    const [sess] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id, status)
      VALUES ('E2EFL1', ${TAG + ' room'}, ${act.id}, 'active') RETURNING id`);
    const [m] = await q(sql`INSERT INTO matches (session_id, room_id, room_code, game_name, player_count)
      VALUES (${sess.id}, 'e2e-fl', 'E2EFL1', ${TAG + ' game'}, 2) RETURNING id`);
    for (let i = 0; i < 2; i++) {
      await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name) VALUES (${sess.id}, ${P[i].id}, ${5 + i}, ${P[i].name})`);
      await q(sql`INSERT INTO match_players (match_id, player_id, physical_id, player_name, role) VALUES (${m.id}, ${P[i].id}, ${5 + i}, ${P[i].name}, 'citizen')`);
    }
    const menu = await api(`/api/fnb/menu?activityId=${act.id}`, { headers: P[0].H });
    const items: any[] = menu.body?.items ?? [];
    const plain = items.filter(i => !i.isBundle && !(i.optionGroups?.length) && parseFloat(i.price) >= 2.5);
    const it = plain[0];
    ok('صنفٌ بسيط بسعر 2.50 فأكثر في المنيو', !!it, `items=${items.length}`);
    if (!it) return;
    const [dbItem] = await q(sql`SELECT club_share FROM menu_items WHERE id = ${it.id}`);
    const base = parseFloat(it.price); const club = parseFloat(dbItem?.club_share || '0');
    const bundle = items.find(i => i.isBundle);
    console.log(`  الصنف #${it.id} «${it.name}» بـ${base} (حصّة النادي ${club})`);
    const [{ name: venueName }] = await q(sql`SELECT name FROM locations WHERE id = ${LOC}`);

    // ══ ١ · الإطلاق ══
    section('١ · الإطلاق');
    let r = await api(vURL('/api/venue/flash'), { headers: A });
    ok('اللوحة تعمل على موقع الاختبار وبلا عرض', r.body?.enabled === true && r.body?.active === null, JSON.stringify(r.body).slice(0, 200));
    ok('الصنف بين أصناف الإطلاق', (r.body?.items || []).some((x: any) => x.id === it.id));
    ok('الباقات ليست بين أصناف الإطلاق', !bundle || !(r.body?.items || []).some((x: any) => x.id === bundle.id));
    const launch = (body: any) => api(vURL('/api/venue/flash'), { method: 'POST', headers: A, body: JSON.stringify(body) });
    r = await launch({ menuItemId: it.id, price: base, minutes: 30 });
    ok('سعرٌ لا يقلّ عن الأصليّ ⟵ يُرفض', r.status === 400, JSON.stringify(r.body));
    if (club > 0) {
      r = await launch({ menuItemId: it.id, price: Math.max(0.05, club - 0.05), minutes: 30 });
      ok('سعرٌ أقلّ من حصّة النادي ⟵ يُرفض', r.status === 400, JSON.stringify(r.body));
    }
    r = await launch({ menuItemId: it.id, price: 2, minutes: 7 });
    ok('مدّة غير مسموحة ⟵ تُرفض', r.status === 400, JSON.stringify(r.body));
    if (bundle) {
      r = await launch({ menuItemId: bundle.id, price: 1, minutes: 30 });
      ok('باقة ⟵ تُرفض', r.status === 400, JSON.stringify(r.body));
    }
    const offerPrice = Math.max(2, club);
    r = await launch({ menuItemId: it.id, price: offerPrice, minutes: 30 });
    ok('الإطلاق يقبل', r.body?.success === true && !!r.body?.offer?.id, JSON.stringify(r.body));
    if (r.body?.offer?.id) offerIds.push(r.body.offer.id);
    r = await launch({ menuItemId: it.id, price: offerPrice, minutes: 15 });
    ok('عرضٌ ثانٍ والأوّل شغّال ⟵ يُرفض', r.status === 409, JSON.stringify(r.body));
    r = await api(vURL('/api/venue/flash'), { headers: A });
    ok('البطاقة: الصنف والسعران و«طُلب بالعرض 0»', r.body?.active?.itemName === it.name && r.body?.active?.offerPrice === offerPrice && r.body?.active?.basePrice === base && r.body?.active?.ordered === 0, JSON.stringify(r.body?.active));

    // ══ ٢ · عند اللاعب ══
    section('٢ · عند اللاعب');
    r = await api('/api/fnb/alerts/pending', { headers: P[0].H });
    const al = r.body?.alert;
    ok('نافذة العرض منتظرة', al?.kind === 'flash' && !!al?.id, JSON.stringify(r.body).slice(0, 300));
    ok('…«عرض هسّا بـ» واسم الصنف والسعران', al?.copy?.label === `عرض هسّا بـ ${venueName}` && al?.copy?.name === it.name && al?.copy?.now === offerPrice.toFixed(2) && al?.copy?.was === base.toFixed(2), JSON.stringify(al?.copy));
    ok('…«اطلبها بـ» و«مش هسّا» ومعرّف الصنف', al?.copy?.go === `اطلبها بـ${offerPrice.toFixed(2)}` && al?.copy?.no === 'مش هسّا' && al?.itemId === it.id);
    ok('…عليه الحدّ والعرض يغطّيه ⟵ «وبتغطّي حدّ الطلب كامل»', al?.copy?.covers === 'وبتغطّي حدّ الطلب كامل', String(al?.copy?.covers));
    r = await api(`/api/fnb/alerts/${al?.id}/shown`, { method: 'POST', headers: P[0].H });
    ok('ظهر', r.body?.success === true, JSON.stringify(r.body));
    r = await api(`/api/fnb/alerts/${al?.id}/ack`, { method: 'POST', headers: P[0].H, body: JSON.stringify({ action: 'later' }) });
    ok('«مش هسّا»', r.body?.success === true, JSON.stringify(r.body));
    r = await api('/api/fnb/alerts/pending', { headers: P[0].H });
    ok('…ولا تعود النافذة', r.body?.alert === null, JSON.stringify(r.body).slice(0, 200));
    r = await api(`/api/fnb/menu?activityId=${act.id}`, { headers: P[1].H });
    ok('المنيو يحمل العرض لمن لم يستعمله', r.body?.offer?.itemId === it.id && r.body?.offer?.price === offerPrice && r.body?.offer?.used === false, JSON.stringify(r.body?.offer));

    // ══ ٣ · التسعير ══
    section('٣ · التسعير');
    const order = (H: any, qty: number) => api('/api/fnb/orders', { method: 'POST', headers: H, body: JSON.stringify({ items: [{ menuItemId: it.id, quantity: qty }] }) });
    r = await order(P[1].H, 2);
    ok('طلب وحدتين ⟵ قُبل', r.body?.success === true, JSON.stringify(r.body));
    const o1 = r.body?.order?.id ?? r.body?.orderId;
    let lines = await q(sql`SELECT name_snapshot, unit_price_snapshot, quantity, flash_offer_id FROM order_items WHERE order_id = ${o1} ORDER BY unit_price_snapshot`);
    ok('سطرٌ بوحدةٍ بسعر العرض واسمه «(عرض)»', lines.length === 2 && parseFloat(lines[0].unit_price_snapshot) === offerPrice && lines[0].quantity === 1 && lines[0].name_snapshot === `${it.name} (عرض)` && Number(lines[0].flash_offer_id) === offerIds[0], JSON.stringify(lines));
    ok('…والثانية بالسعر العاديّ', lines.length === 2 && parseFloat(lines[1].unit_price_snapshot) === base && lines[1].quantity === 1 && lines[1].flash_offer_id === null, JSON.stringify(lines));
    const [ot] = await q(sql`SELECT total FROM orders WHERE id = ${o1}`);
    ok('مجموع الطلب = العرض + العاديّ', Math.abs(parseFloat(ot.total) - (offerPrice + base)) < 0.001, ot.total);
    r = await api(`/api/fnb/menu?activityId=${act.id}`, { headers: P[1].H });
    ok('بعد استعماله: المنيو يقول «استعملته»', r.body?.offer?.used === true, JSON.stringify(r.body?.offer));
    r = await api('/api/fnb/alerts/pending', { headers: P[1].H });
    ok('…ولا نافذة لمن استعمله', r.body?.alert === null, JSON.stringify(r.body).slice(0, 200));
    r = await order(P[1].H, 1);
    const o2 = r.body?.order?.id ?? r.body?.orderId;
    lines = await q(sql`SELECT unit_price_snapshot, flash_offer_id FROM order_items WHERE order_id = ${o2}`);
    ok('طلبٌ ثانٍ ⟵ بالسعر العاديّ', lines.length === 1 && parseFloat(lines[0].unit_price_snapshot) === base && lines[0].flash_offer_id === null, JSON.stringify(lines));
    r = await api(vURL('/api/venue/flash'), { headers: A });
    ok('البطاقة: «طُلب بالعرض 1»', r.body?.active?.ordered === 1, JSON.stringify(r.body?.active));
    r = await api(`/api/fnb/orders/${o1}/cancel`, { method: 'POST', headers: P[1].H });
    ok('إلغاء الطلب الأوّل', r.body?.success === true, JSON.stringify(r.body));
    r = await api(`/api/fnb/menu?activityId=${act.id}`, { headers: P[1].H });
    ok('الإلغاء يعيد الحقّ في العرض', r.body?.offer?.used === false, JSON.stringify(r.body?.offer));
    r = await api(vURL('/api/venue/flash'), { headers: A });
    ok('…و«طُلب بالعرض» يرجع 0', r.body?.active?.ordered === 0, JSON.stringify(r.body?.active));

    // ══ ٤ · الانتهاء والإيقاف ══
    section('٤ · الانتهاء والإيقاف');
    await q(sql`UPDATE flash_offers SET ends_at = NOW() - INTERVAL '1 second' WHERE id = ${offerIds[0]}`);
    r = await api(`/api/fnb/menu?activityId=${act.id}`, { headers: P[1].H });
    ok('انتهى ⟵ المنيو بلا عرض', !r.body?.offer, JSON.stringify(r.body?.offer));
    r = await order(P[1].H, 1);
    const o3 = r.body?.order?.id ?? r.body?.orderId;
    lines = await q(sql`SELECT unit_price_snapshot FROM order_items WHERE order_id = ${o3}`);
    ok('…والطلب بالسعر العاديّ', parseFloat(lines[0]?.unit_price_snapshot) === base, JSON.stringify(lines));
    r = await launch({ menuItemId: it.id, price: offerPrice, minutes: null });
    ok('بعد انتهائه يُطلق عرضٌ جديد «لنهاية الليلة»', r.body?.success === true, JSON.stringify(r.body));
    if (r.body?.offer?.id) offerIds.push(r.body.offer.id);
    const endH = new Date(r.body?.offer?.endsAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Amman' });
    ok('…ينتهي 05:00 بتوقيت عمّان', endH === '05:00', endH);
    r = await api(vURL('/api/venue/flash/stop'), { method: 'POST', headers: A });
    ok('«أوقف العرض الآن»', r.body?.success === true, JSON.stringify(r.body));
    r = await api('/api/fnb/alerts/pending', { headers: P[1].H });
    ok('موقوف ⟵ لا نافذة', r.body?.alert === null, JSON.stringify(r.body).slice(0, 200));

    // ══ ٥ · التذكير مع عرضٍ يغطّي ══
    section('٥ · التذكير مع العرض');
    r = await launch({ menuItemId: it.id, price: offerPrice, minutes: 60 });
    if (r.body?.offer?.id) offerIds.push(r.body.offer.id);
    r = await api(vURL('/api/venue/min-reminders'), { method: 'POST', headers: A, body: JSON.stringify({ activityId: act.id, playerIds: [P[0].id] }) });
    ok('تذكيرٌ لرنا', r.body?.sent?.length === 1, JSON.stringify(r.body));
    r = await api('/api/fnb/alerts/pending', { headers: P[0].H });
    ok('التذكير أوّلاً قبل العرض', r.body?.alert?.kind === 'min_reminder', JSON.stringify(r.body).slice(0, 200));
    ok('…ومعه سطر الربط بالعرض', r.body?.alert?.copy?.tie === `${it.name} هسّا بـ${offerPrice.toFixed(2)}، وبتغطّي حدّك كامل`, String(r.body?.alert?.copy?.tie));
    await api(vURL('/api/venue/flash/stop'), { method: 'POST', headers: A });

    // ══ ٦ · المفتاحان لمكانٍ بعينه ══
    section('٦ · المفتاحان لمكانٍ بعينه');
    const VF = await import('../services/venue-flags.js');
    const before = await VF.readVenueFlag(VF.FLASH_FLAG);
    if (!before.enabled && !before.locations.includes(21)) {
      ok('مكانٌ حقيقيّ والمفتاح مطفأ ⟵ لا عرض', (await VF.venueFlagActiveFor(VF.FLASH_FLAG, 21)) === false);
    }
    r = await api('/api/venue-alerts/flash', { method: 'PUT', headers: A, body: JSON.stringify({ locations: [...before.locations, 21] }) });
    ok('تشغيله لـ#21 وحده', r.body?.success === true && r.body?.locations.includes(21) && r.body?.enabled === before.enabled, JSON.stringify(r.body).slice(0, 200));
    await new Promise(res => setTimeout(res, 16_000));   // ذاكرة المفتاح ١٥ ثانية
    ok('…فيعمل في #21', (await VF.venueFlagActiveFor(VF.FLASH_FLAG, 21)) === true);
    r = await api('/api/venue-alerts/flash/admin', { headers: A });
    ok('صفحة المفاتيح تعرض الأماكن الحقيقيّة بلا موقع الاختبار', Array.isArray(r.body?.venues) && r.body.venues.length > 0 && !r.body.venues.some((v: any) => v.id === LOC), JSON.stringify(r.body?.venues?.slice?.(0, 3)));
  } finally {
    await q(sql`UPDATE locations SET min_charge_enabled = ${saved.en === true}, minimum_charge = ${saved.val}, auto_water = ${saved.aw === true}, service_rate = ${saved.sr} WHERE id = ${LOC}`);
    await q(sql`DELETE FROM wa_runtime_flags WHERE key IN ('venue_flash_sale', 'venue_min_reminder')`);
    for (const f of flagRows) await q(sql`INSERT INTO wa_runtime_flags (key, value, updated_at) VALUES (${f.key}, ${JSON.stringify(f.value)}::jsonb, NOW())`);
    await cleanup();
    console.log('\n  🧹 نُظّفت بيانات الفحص وأُعيدت إعدادات الموقع والمفتاحان');
  }
}

main().then(() => {
  console.log(`\n  ✅ نجح: ${pass}   ❌ فشل: ${fail}`);
  process.exit(fail ? 1 : 0);
}).catch(e => { console.error(e); process.exit(1); });
