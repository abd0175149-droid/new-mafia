// ══════════════════════════════════════════════════════
// 🧪 الفحص الشامل لمنطق المنيو والطلبات — E2E على الإنتاج، معزولاً
// يجري كاملاً على Test Location (#3) المستعير منيو «كافية جلسة» (#8):
// لا إشعار يصل موظّفاً حقيقيّاً، ولا قرشَ يدخل حسابات جلسة.
// كلّ نداءٍ عبر HTTP على المسارات الحقيقيّة بتوكنات لاعبٍ وإدارةٍ موقَّعة
// بنفس دوالّ النظام — ثمّ تأكيدٌ من قاعدة البيانات مباشرة.
// التنظيف كاملٌ في النهاية (وفي البداية دفاعاً من تشغيلةٍ سابقة فاشلة).
// 📌 العدّة مكتوبة بأسماء أصناف جلسة، فتثبّت مصدر الاستعارة على 8 بنفسها
//    وتعيده كما كان — تبديل المصدر لتجربة منيو مكانٍ آخر لا يكسرها.
// ══════════════════════════════════════════════════════

import { sql } from 'drizzle-orm';
import { connectDB, getDB } from '../config/db.js';
import { generatePlayerToken } from '../middleware/player-auth.middleware.js';
import { generateToken } from '../middleware/auth.js';
import { runStalledOrderScan, runStalledServiceScan } from '../services/fnb-reminder.service.js';

const BASE = 'http://localhost:4000';
const LOC_TEST = 3;
const E2E_TAG = 'E2E-FNB-AUDIT';

let pass = 0, fail = 0;
const failures: string[] = [];
function ok(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; failures.push(`${name}${extra ? ` — ${extra}` : ''}`); console.log(`  ❌ ${name}${extra ? ` — ${extra}` : ''}`); }
}
function section(t: string) { console.log(`\n═══ ${t} ═══`); }

async function main() {
  await connectDB();
  const db = getDB()!;
  const q = async (s: any) => (await db.execute(s)).rows as any[];

  // ── تنظيف بقايا تشغيلةٍ سابقة ──
  async function cleanup() {
    const acts = await q(sql`SELECT id FROM activities WHERE name LIKE ${'%' + E2E_TAG + '%'}`);
    await q(sql`DELETE FROM venue_handovers WHERE note = ${E2E_TAG}`);
    for (const a of acts) {
      await q(sql`DELETE FROM match_participants WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM venue_payments WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM invoice_wa_jobs WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM fee_waivers WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM service_requests WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM order_invoices WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE activity_id = ${a.id})`);
      await q(sql`DELETE FROM orders WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM bookings WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM activities WHERE id = ${a.id}`);
    }
    await q(sql`DELETE FROM players WHERE phone = '0700000999'`);
    // 💳 تجهيزات قسم الحدّ الأدنى (٩): غرفة ومباراة موسومتان + لاعبان إضافيّان
    const ms = await q(sql`SELECT id FROM matches WHERE game_name LIKE ${'%' + E2E_TAG + '%'}`);
    for (const m of ms) await q(sql`DELETE FROM match_players WHERE match_id = ${m.id}`);
    await q(sql`DELETE FROM matches WHERE game_name LIKE ${'%' + E2E_TAG + '%'}`);
    const ss = await q(sql`SELECT id FROM sessions WHERE session_name LIKE ${'%' + E2E_TAG + '%'}`);
    for (const s of ss) await q(sql`DELETE FROM session_players WHERE session_id = ${s.id}`);
    await q(sql`DELETE FROM sessions WHERE session_name LIKE ${'%' + E2E_TAG + '%'}`);
    await q(sql`DELETE FROM players WHERE phone IN ('0700000998', '0700000996', '0700000995', '0700000994', '0700000993', '0700000992', '0700000991', '0700000990', '0700000989', '0700000988', '0700000987', '0700000986', '0700000985', '0700000984', '0700000983', '0700000982')`);
  }
  await cleanup();

  // 📌 تثبيت مصدر الاستعارة على جلسة (#8) — يُعاد في النهاية
  const [{ menu_source_location_id: savedSrc }] =
    await q(sql`SELECT menu_source_location_id FROM locations WHERE id = ${LOC_TEST}`);
  if (String(savedSrc) !== '8') {
    await q(sql`UPDATE locations SET menu_source_location_id = 8 WHERE id = ${LOC_TEST}`);
    console.log(`  📌 مصدر الاستعارة ثُبّت على 8 (كان ${savedSrc ?? '—'}) — يُعاد في النهاية`);
  }

  // ── التجهيز: لاعب + فعاليّة + حجز ──
  section('التجهيز');
  const [player] = await q(sql`INSERT INTO players (phone, name, password_hash)
    VALUES ('0700000999', 'لاعب الفحص E2E', 'x') RETURNING id, phone, name`);
  const [act] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
    VALUES (${E2E_TAG + ' ' + new Date().toISOString().slice(0, 16)}, NOW(), 3.00, 'planned', ${LOC_TEST}, true, true)
    RETURNING id`);
  const [booking] = await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
    VALUES (${act.id}, ${player.name}, ${player.phone}, 1, ${player.id}, 'e2e', false, false) RETURNING id`);
  const pTok = generatePlayerToken({ playerId: player.id, phone: player.phone, name: player.name });
  const [adminRow] = await q(sql`SELECT id, username, display_name FROM staff WHERE role='admin' ORDER BY id LIMIT 1`);
  const aTok = generateToken({ id: adminRow.id, username: adminRow.username, role: 'admin', displayName: adminRow.display_name });
  console.log(`  لاعب #${player.id} · فعاليّة #${act.id} · حجز #${booking.id} · إدارة ${adminRow.username}`);

  const P = { Authorization: `Bearer ${pTok}`, 'Content-Type': 'application/json' };
  const A = { Authorization: `Bearer ${aTok}`, 'Content-Type': 'application/json' };
  const api = async (path: string, init?: any) => {
    const r = await fetch(BASE + path, init);
    let body: any = null; try { body = await r.json(); } catch {}
    return { status: r.status, body };
  };
  const vURL = (p: string) => `${p}${p.includes('?') ? '&' : '?'}locationId=${LOC_TEST}`;

  // ══ ١ · السياق والمنيو ══
  section('١ · السياق والمنيو المستعار');
  const ctx = await api('/api/fnb/context', { headers: P });
  ok('السياق يُحلّ من الحجز داخل النافذة', ctx.body?.success === true && !!ctx.body?.context, JSON.stringify(ctx.body));
  ok('السياق على موقع الاختبار', ctx.body?.context?.locationId === LOC_TEST);

  const menu = await api(`/api/fnb/menu?activityId=${act.id}`, { headers: P });
  const items: any[] = menu.body?.items ?? [];
  ok('المنيو المستعار يصل (66 صنفاً)', items.length === 66, `فعليّاً ${items.length}`);
  ok('لا حصّة نادٍ في منيو اللاعب', items.every(i => !('clubShare' in i)));
  const shisha = items.find(i => i.name === 'أرجيلة');
  const mojito = items.find(i => i.name === 'موهيتو');
  const classic = items.find(i => i.name === 'ول كلاسيك');
  const crispy = items.find(i => i.name === 'كرسبي ون');
  const tea = items.find(i => i.name === 'شاي');
  const pkgSoft = items.find(i => i.name === 'أرجيلة + سوفت درينك');
  const pkgBurger = items.find(i => i.name === 'أرجيلة + غازي + بطاطا + برجر كلاسيك');
  ok('الأصناف المحوريّة موجودة', !!(shisha && mojito && classic && crispy && tea && pkgSoft && pkgBurger));
  ok('باقة البرغر تحمل خانةً مقفلة 150غم', pkgBurger?.slots?.some((s: any) => s.kind === 'fixed' && s.lockedOptions?.['وزن القطعة'] === '150 غم'));
  ok('الباقات بلا مجموعات خياراتٍ على نفسها', items.filter(i => i.isBundle).every((p: any) => (p.optionGroups ?? []).length === 0));
  const gk = (it: any, gname: string) => (it.optionGroups as any[]).find(g => g.name === gname);
  const vk = (it: any, gname: string, vname: string) => gk(it, gname)?.values.find((v: any) => v.name === vname)?.key;

  // ══ ٢ · إنشاء الطلبات: تسعيرٌ سياديّ وخيارات ══
  section('٢ · الطلب: تسعير وتحقّق');
  // ٢.١ صنف بسيط + محاولة تلاعبٍ بالسعر من العميل
  let r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: tea.id, quantity: 2, unitPrice: 0.01, price: '0.01' }], note: 'e2e بسيط' }) });
  ok('طلب شايين يُقبل', r.body?.success === true, JSON.stringify(r.body));
  let [o1] = await q(sql`SELECT id, total, status FROM orders WHERE activity_id=${act.id} ORDER BY id DESC LIMIT 1`);
  ok('التسعير سياديّ — تجاهل سعر العميل (3.00)', o1?.total === '3.00', `فعليّاً ${o1?.total}`);

  // ٢.٢ خيارٌ إلزاميّ ناقص يُرفض
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: shisha.id, quantity: 1 }] }) });
  ok('أرجيلة بلا نكهة تُرفض', r.body?.success !== true && r.status === 400, JSON.stringify(r.body));

  // ٢.٣ أرجيلة نخلة (+1) = 4.50
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: shisha.id, quantity: 1, options: [{ group: gk(shisha, 'النكهة').key, value: vk(shisha, 'النكهة', 'تفاحتين نخلة') }] }] }) });
  let [o2] = await q(sql`SELECT id, total FROM orders WHERE activity_id=${act.id} ORDER BY id DESC LIMIT 1`);
  ok('أرجيلة نخلة = 4.50', r.body?.success === true && o2?.total === '4.50', `${o2?.total}`);
  const shishaOrderId = o2?.id;

  // ٢.٤ موهيتو بمستويين: طاقة + فراولة = 3.50
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: mojito.id, quantity: 1, options: [
      { group: gk(mojito, 'الأساس').key, value: vk(mojito, 'الأساس', 'مشروب طاقة') },
      { group: gk(mojito, 'النكهة').key, value: vk(mojito, 'النكهة', 'فراولة') },
    ] }] }) });
  let [o3] = await q(sql`SELECT total FROM orders WHERE activity_id=${act.id} ORDER BY id DESC LIMIT 1`);
  ok('موهيتو طاقة+فراولة = 3.50', r.body?.success === true && o3?.total === '3.50', `${o3?.total}`);

  // ٢.٥ برغر + ترقية وجبة = 2.75+0.75+1.00 = 4.50 واللقطة تحمل الخيارين
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: classic.id, quantity: 1, options: [
      { group: gk(classic, 'وزن القطعة').key, value: vk(classic, 'وزن القطعة', '150 غم') },
      { group: gk(classic, 'حوّلها إلى وجبة').key, value: gk(classic, 'حوّلها إلى وجبة').values[0].key },
    ] }] }) });
  let [o4] = await q(sql`SELECT o.total, oi.options_snapshot FROM orders o JOIN order_items oi ON oi.order_id=o.id WHERE o.activity_id=${act.id} ORDER BY o.id DESC LIMIT 1`);
  ok('كلاسيك 150 + وجبة = 4.50', r.body?.success === true && o4?.total === '4.50', `${o4?.total}`);
  ok('اللقطة تحمل الوزن والترقية', JSON.stringify(o4?.options_snapshot).includes('150') && JSON.stringify(o4?.options_snapshot).includes('بطاطا'));

  // ٢.٦ باقة بخانة اختيار: أرجيلة(كاندي) + شاي = 4.00 ثابت
  const slotOf = (p: any, kind: string) => (p.slots as any[]).find(s => s.kind === kind);
  const fixedSlot = slotOf(pkgSoft, 'fixed'), choiceSlot = slotOf(pkgSoft, 'choice');
  const sGroups = fixedSlot.optionGroups as any[];
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: pkgSoft.id, quantity: 1, slots: [
      { i: fixedSlot.i, options: [{ group: sGroups[0].key, value: sGroups[0].values.find((v: any) => v.name === 'كاندي').key }] },
      { i: choiceSlot.i, menuItemId: tea.id, options: [] },
    ] }] }) });
  let [o5] = await q(sql`SELECT o.total, oi.components_snapshot FROM orders o JOIN order_items oi ON oi.order_id=o.id WHERE o.activity_id=${act.id} ORDER BY o.id DESC LIMIT 1`);
  ok('باقة أرجيلة+شاي = 4.00', r.body?.success === true && o5?.total === '4.00', `${o5?.total}`);
  ok('لقطة المكوّنات تحمل النكهة', JSON.stringify(o5?.components_snapshot).includes('كاندي'));

  // ٢.٧ باقة نخلة: الفرق يمرّ = 5.00
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: pkgSoft.id, quantity: 1, slots: [
      { i: fixedSlot.i, options: [{ group: sGroups[0].key, value: sGroups[0].values.find((v: any) => v.name === 'تفاحتين نخلة').key }] },
      { i: choiceSlot.i, menuItemId: tea.id, options: [] },
    ] }] }) });
  let [o6] = await q(sql`SELECT total FROM orders WHERE activity_id=${act.id} ORDER BY id DESC LIMIT 1`);
  ok('باقة بنكهة نخلة = 5.00 (الفرق يمرّ)', r.body?.success === true && o6?.total === '5.00', `${o6?.total}`);

  // ٢.٨ خانة اختيارٍ فارغة تُرفض · ٢.٩ اختيارٌ خارج المسموح يُرفض
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: pkgSoft.id, quantity: 1, slots: [
      { i: fixedSlot.i, options: [{ group: sGroups[0].key, value: sGroups[0].values[0].key }] },
      { i: choiceSlot.i, options: [] } ] }] }) });
  ok('خانة اختيارٍ فارغة تُرفض', r.status === 400);
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: pkgSoft.id, quantity: 1, slots: [
      { i: fixedSlot.i, options: [{ group: sGroups[0].key, value: sGroups[0].values[0].key }] },
      { i: choiceSlot.i, menuItemId: classic.id, options: [] } ] }] }) });
  ok('اختيارٌ خارج قائمة الخانة يُرفض', r.status === 400);

  // ٢.١٠ دمج البنود المتطابقة في طلبٍ واحد
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [
      { menuItemId: tea.id, quantity: 1 },
      { menuItemId: tea.id, quantity: 2 },
    ] }) });
  let [o7] = await q(sql`SELECT o.id, o.total, (SELECT count(*) FROM order_items oi WHERE oi.order_id=o.id) items, (SELECT sum(quantity) FROM order_items oi WHERE oi.order_id=o.id) qty FROM orders o WHERE o.activity_id=${act.id} ORDER BY o.id DESC LIMIT 1`);
  ok('بندان متطابقان يُدمجان (سطر واحد ×3)', Number(o7?.items) === 1 && Number(o7?.qty) === 3 && o7?.total === '4.50', `items=${o7?.items} qty=${o7?.qty} total=${o7?.total}`);

  // ٢.١١ مفتاح التكرار: إعادة الإرسال بنفس المفتاح تعيد الطلب الأوّل
  const ck = 'e2e-key-' + Date.now();
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: tea.id, quantity: 1 }], clientKey: ck }) });
  const [{ n_before }] = await q(sql`SELECT count(*)::int AS n_before FROM orders WHERE activity_id=${act.id}`);
  const r2 = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({
    items: [{ menuItemId: tea.id, quantity: 1 }], clientKey: ck }) });
  const [{ n_after }] = await q(sql`SELECT count(*)::int AS n_after FROM orders WHERE activity_id=${act.id}`);
  ok('نفس المفتاح لا ينشئ طلباً ثانياً (replayed)', r.body?.success === true && r2.body?.replayed === true && Number(n_before) === Number(n_after), `before=${n_before} after=${n_after}`);

  // ══ ٣ · تكرار الطلبات والسقوف ══
  section('٣ · تكرار الطلبات والسقوف');
  // السقف يَعُدّ كلّ غير الملغيّ (بما فيه المسلَّم) — نملأ حتى ١٠
  const [{ open_now }] = await q(sql`SELECT count(*)::int AS open_now FROM orders WHERE activity_id=${act.id} AND player_id=${player.id} AND status != 'cancelled'`);
  const toFill = 10 - Number(open_now);
  for (let i = 0; i < toFill; i++) {
    await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({ items: [{ menuItemId: tea.id, quantity: 1 }] }) });
  }
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({ items: [{ menuItemId: tea.id, quantity: 1 }] }) });
  ok('السقف: الطلب الحادي عشر يُرفض 429', r.status === 429, `status=${r.status} ${JSON.stringify(r.body)}`);

  const my = await api(`/api/fnb/my-orders?activityId=${act.id}`, { headers: P });
  ok('طلباتي تعيد كلّ الطلبات', (my.body?.orders?.length ?? 0) >= 10, `${my.body?.orders?.length}`);

  // إلغاء طلبٍ جديد يفكّ السقف
  const newest = my.body.orders[0];
  r = await api(`/api/fnb/orders/${newest.id}/cancel`, { method: 'POST', headers: P });
  ok('إلغاء طلبٍ جديد يُقبل', r.body?.success === true);
  r = await api('/api/fnb/orders', { method: 'POST', headers: P, body: JSON.stringify({ items: [{ menuItemId: tea.id, quantity: 1 }] }) });
  ok('بعد الإلغاء يُقبل طلبٌ جديد', r.body?.success === true);

  // ══ ٤ · الكونسول: الاستلام والمراحل ══
  section('٤ · الكونسول: المراحل والانتقالات');
  const vOrders = await api(vURL('/api/venue/orders'), { headers: A });
  ok('كونسول موقع الاختبار يرى الطلبات', (vOrders.body?.orders?.length ?? 0) >= 10, `${vOrders.body?.orders?.length}`);
  ok('العزل: لا طلب منها على جلسة', (await q(sql`SELECT count(*)::int n FROM orders WHERE location_id=8 AND activity_id=${act.id}`))[0].n === 0);

  // new → preparing → delivered على طلب الأرجيلة
  r = await api(vURL(`/api/venue/orders/${shishaOrderId}/status`), { method: 'PUT', headers: A, body: JSON.stringify({ status: 'preparing' }) });
  ok('new→preparing يُقبل', r.body?.success === true, JSON.stringify(r.body));
  let [os] = await q(sql`SELECT status, status_changed_at, status_changed_by FROM orders WHERE id=${shishaOrderId}`);
  ok('statusChangedAt/By يُختمان', !!os.status_changed_at && os.status_changed_by === adminRow.id);
  r = await api(vURL(`/api/venue/orders/${shishaOrderId}/status`), { method: 'PUT', headers: A, body: JSON.stringify({ status: 'delivered' }) });
  ok('preparing→delivered يُقبل', r.body?.success === true);
  r = await api(vURL(`/api/venue/orders/${shishaOrderId}/status`), { method: 'PUT', headers: A, body: JSON.stringify({ status: 'new' }) });
  ok('delivered→new (رجوع) يُرفض', r.body?.success !== true, JSON.stringify(r.body));
  r = await api(`/api/fnb/orders/${shishaOrderId}/cancel`, { method: 'POST', headers: P });
  ok('اللاعب لا يلغي طلباً سُلّم', r.body?.success !== true);

  // ══ ٥ · التذكير (٥ دقائق) ══
  section('٥ · تذكير الطلبات المتأخّرة');
  const [stale] = await q(sql`SELECT id FROM orders WHERE activity_id=${act.id} AND status='new' ORDER BY id LIMIT 1`);
  await q(sql`UPDATE orders SET created_at = NOW() - INTERVAL '6 minutes', status_changed_at = NULL, reminder_sent_at = NULL, reminder_count = 0 WHERE id=${stale.id}`);
  await runStalledOrderScan();
  let [rem] = await q(sql`SELECT reminder_count, reminder_sent_at FROM orders WHERE id=${stale.id}`);
  ok('طلبٌ متأخّر 6د يُذكَّر (عدّاد=1 + ختم)', Number(rem.reminder_count) === 1 && !!rem.reminder_sent_at, `count=${rem.reminder_count}`);
  await runStalledOrderScan();
  [rem] = await q(sql`SELECT reminder_count FROM orders WHERE id=${stale.id}`);
  ok('لا تذكير ثانٍ قبل مرور ٥ دقائق أخرى', Number(rem.reminder_count) === 1, `count=${rem.reminder_count}`);
  await q(sql`UPDATE orders SET reminder_sent_at = NOW() - INTERVAL '6 minutes', reminder_count = 3 WHERE id=${stale.id}`);
  await runStalledOrderScan();
  [rem] = await q(sql`SELECT reminder_count FROM orders WHERE id=${stale.id}`);
  ok('سقف الثلاثة تذكيرات يُحترم', Number(rem.reminder_count) === 3);

  // ══ ٦ · خدمة الأرجيلة ══
  section('٦ · خدمة الأرجيلة (فحم/تزبيط)');
  let svc = await api('/api/fnb/service/state', { headers: P });
  ok('الخدمة متاحة بعد تسليم أرجيلة', svc.body?.available === true, JSON.stringify(svc.body));
  r = await api('/api/fnb/service', { method: 'POST', headers: P, body: JSON.stringify({ kind: 'coal', note: 'فحم e2e' }) });
  ok('طلب فحم يُقبل', r.status === 201 && r.body?.success === true, JSON.stringify(r.body));
  const svcId = r.body?.request?.id;
  r = await api('/api/fnb/service', { method: 'POST', headers: P, body: JSON.stringify({ kind: 'fix' }) });
  ok('طلبٌ ثانٍ أثناء المعلَّق يُرفض 429', r.status === 429);
  r = await api('/api/fnb/service', { method: 'POST', headers: P, body: JSON.stringify({ kind: 'blah' }) });
  ok('نوعٌ مجهول يُرفض', r.status === 400 || r.status === 429);

  const vSvc = await api(vURL('/api/venue/service'), { headers: A });
  ok('الكونسول يرى طلب الخدمة', vSvc.body?.requests?.some((s: any) => s.id === svcId));

  // تذكير الخدمة
  await q(sql`UPDATE service_requests SET created_at = NOW() - INTERVAL '6 minutes' WHERE id=${svcId}`);
  await runStalledServiceScan();
  let [srem] = await q(sql`SELECT reminder_count FROM service_requests WHERE id=${svcId}`);
  ok('تذكير خدمةٍ متأخّرة 6د', Number(srem.reminder_count) === 1, `count=${srem.reminder_count}`);

  r = await api(vURL(`/api/venue/service/${svcId}/done`), { method: 'PUT', headers: A });
  ok('إغلاق الخدمة يُقبل', r.body?.success === true);
  r = await api(vURL(`/api/venue/service/${svcId}/done`), { method: 'PUT', headers: A });
  ok('إغلاقٌ مكرّر يُرفض', r.status === 404);
  svc = await api('/api/fnb/service/state', { headers: P });
  ok('بعد الإغلاق يستطيع الطلب ثانيةً', svc.body?.available === true && !svc.body?.pending);

  // ══ ٧ · الفواتير والمحاسبة ══
  section('٧ · الفواتير والمحاسبة');
  // مجموع الطلبات غير الملغاة من القاعدة
  const [{ expected_total }] = await q(sql`SELECT COALESCE(sum(total::numeric),0)::text AS expected_total FROM orders WHERE activity_id=${act.id} AND player_id=${player.id} AND status != 'cancelled'`);
  const cand = await api(vURL(`/api/venue/invoices/candidates?activityId=${act.id}`), { headers: A });
  const meCand = (cand.body?.players ?? cand.body?.candidates ?? []).find((c: any) => c.playerId === player.id);
  ok('اللاعب مرشّحٌ للفوترة', !!meCand, JSON.stringify(cand.body).slice(0, 200));

  // القراءة لا تستهلك رقماً
  const before = (await q(sql`SELECT COALESCE(max(invoice_no),0)::int AS n FROM order_invoices WHERE location_id=${LOC_TEST}`))[0].n;
  await api(vURL(`/api/venue/invoices/${act.id}/${player.id}`), { headers: A });
  const afterRead = (await q(sql`SELECT COALESCE(max(invoice_no),0)::int AS n FROM order_invoices WHERE location_id=${LOC_TEST}`))[0].n;
  ok('قراءة الفاتورة لا تستهلك رقماً', afterRead === before);

  // إصدار PDF يستهلك رقماً ويجمّد اللقطة
  r = await api(vURL(`/api/venue/invoices/${act.id}/${player.id}/pdf`), { method: 'POST', headers: A });
  ok('إصدار الفاتورة PDF يعمل', r.status === 200, `status=${r.status} ${JSON.stringify(r.body).slice(0, 150)}`);
  let [inv] = await q(sql`SELECT * FROM order_invoices WHERE activity_id=${act.id} AND player_id=${player.id} ORDER BY id DESC LIMIT 1`);
  ok('الفاتورة سُجّلت برقم', !!inv && Number(inv.invoice_no) > before, `no=${inv?.invoice_no}`);
  ok('مجموع الطلبات في الفاتورة صحيح', Number(inv?.orders_total) === Number(expected_total), `فاتورة=${inv?.orders_total} متوقَّع=${expected_total}`);
  ok('رسوم اللعبة أُضيفت (3.00)', inv?.game_fee_applied === true && inv?.game_fee_amount === '3.00');
  ok('الإجمالي = طلبات + رسوم', Math.abs(Number(inv?.grand_total) - (Number(expected_total) + 3)) < 0.005, `${inv?.grand_total}`);

  // إعادة الإصدار لا تكرّر الرقم لنفس اللاعب
  r = await api(vURL(`/api/venue/invoices/${act.id}/${player.id}/pdf`), { method: 'POST', headers: A });
  const invCount = (await q(sql`SELECT count(*)::int n FROM order_invoices WHERE activity_id=${act.id} AND player_id=${player.id}`))[0].n;
  ok('إعادة الطباعة لا تنشئ فاتورةً ثانية', invCount === 1, `count=${invCount}`);

  // الدفع يقلب الفاتورة والحجز معاً
  r = await api(vURL(`/api/venue/invoices/${act.id}/${player.id}/pay`), { method: 'POST', headers: A });
  ok('تسجيل الدفع يُقبل', r.body?.success === true, JSON.stringify(r.body));
  const [bAfter] = await q(sql`SELECT is_paid, paid_amount FROM bookings WHERE id=${booking.id}`);
  const [iAfter] = await q(sql`SELECT is_paid, paid_by FROM order_invoices WHERE activity_id=${act.id} AND player_id=${player.id}`);
  ok('الحجز انقلب مدفوعاً', bAfter?.is_paid === true, JSON.stringify(bAfter));
  ok('الفاتورة مدفوعة وباسم المحصّل', iAfter?.is_paid === true && iAfter?.paid_by === adminRow.id);
  r = await api(vURL(`/api/venue/invoices/${act.id}/${player.id}/pay`), { method: 'POST', headers: A });
  ok('دفعٌ مكرّر يُرفض 400', r.status === 400 && r.body?.success !== true, `status=${r.status}`);

  // إعادة طباعة فاتورةٍ محصَّلة لا تصفّر رسومها (كان الحجز صار مدفوعاً فتُحسب 0)
  r = await api(vURL(`/api/venue/invoices/${act.id}/${player.id}/pdf`), { method: 'POST', headers: A });
  const [invRe] = await q(sql`SELECT game_fee_amount, game_fee_applied, grand_total, is_paid FROM order_invoices WHERE activity_id=${act.id} AND player_id=${player.id}`);
  ok('إعادة طباعة المحصَّلة تحفظ الرسوم (3.00)', r.status === 200 && invRe?.game_fee_amount === '3.00' && invRe?.game_fee_applied === true && invRe?.is_paid === true, JSON.stringify(invRe));

  // إلغاء اللاعب طلباً بعد تحصيل الفاتورة — محظور
  const [freshNew] = await q(sql`SELECT id FROM orders WHERE activity_id=${act.id} AND player_id=${player.id} AND status='new' ORDER BY id DESC LIMIT 1`);
  if (freshNew) {
    r = await api(`/api/fnb/orders/${freshNew.id}/cancel`, { method: 'POST', headers: P });
    ok('إلغاءٌ بعد التحصيل يُرفض', r.status === 400 && String(r.body?.error || '').includes('حُصِّلت'), JSON.stringify(r.body));
  } else { ok('إلغاءٌ بعد التحصيل يُرفض', false, 'لا طلب new متبقٍّ للفحص'); }

  // الدخل من اللقطات
  const rev = await api(vURL(`/api/venue/revenue?from=2000-01-01&to=2100-01-01`), { headers: A });
  const revOK = rev.body?.success === true;
  const gross = Number(rev.body?.totals?.gross ?? rev.body?.gross ?? NaN);
  ok('تقرير الدخل يعمل', revOK, JSON.stringify(rev.body).slice(0, 150));
  ok('إجماليّ الدخل ≥ مجموع طلباتنا', !Number.isNaN(gross) && gross >= Number(expected_total), `gross=${gross}`);

  // حارس حذف مكوّن باقةٍ حيّة — بطاطا مقلية داخل باقات جلسة
  const [fries] = await q(sql`SELECT id FROM menu_items WHERE location_id=8 AND name='بطاطا مقلية' AND deleted_at IS NULL LIMIT 1`);
  if (fries) {
    r = await api(`/api/venue/menu-items/${fries.id}?locationId=8`, { method: 'DELETE', headers: A });
    const [still] = await q(sql`SELECT deleted_at FROM menu_items WHERE id=${fries.id}`);
    if (still?.deleted_at) await q(sql`UPDATE menu_items SET deleted_at=NULL WHERE id=${fries.id}`); // استرجاعٌ دفاعيّ
    ok('حذف مكوّن باقةٍ حيّة يُرفض 400', r.status === 400 && !still?.deleted_at, `status=${r.status} ${JSON.stringify(r.body)}`);
  } else { ok('حذف مكوّن باقةٍ حيّة يُرفض 400', false, 'بطاطا مقلية غير موجودة'); }

  // معرّف خدمةٍ غير رقميّ → 400 لا 500
  r = await api(vURL('/api/venue/service/abc/done'), { method: 'PUT', headers: A });
  ok('معرّف خدمةٍ غير رقميّ يُرفض 400', r.status === 400, `status=${r.status}`);

  // طباعة كلّ الفواتير
  const all = await fetch(BASE + vURL(`/api/venue/invoices/${act.id}/print-all`), { headers: A });
  ok('طباعة فواتير الفعاليّة كاملةً تعمل', all.status === 200, `status=${all.status}`);

  // ══ ٩ · الحدّ الأدنى للاستهلاك ══
  section('٩ · الحدّ الأدنى للاستهلاك');
  // إعدادات المكان تُحفظ وتُعاد في النهاية — الفحص لا يترك أثراً
  const [minSaved] = await q(sql`SELECT min_charge_enabled AS en, minimum_charge AS val FROM locations WHERE id = ${LOC_TEST}`);
  await q(sql`UPDATE locations SET min_charge_enabled = true, minimum_charge = 3.00 WHERE id = ${LOC_TEST}`);

  // فعاليّة نظيفة (بلا رسوم لعبة — عزل الحساب) + ثلاثة لاعبين:
  //   999: لعب وطلب 1.50 → تكملة 1.50 · 998: لعب بلا طلبات → تكملة 3.00
  //   996: طلب 1.50 ولم يلعب → لا تكملة
  const [act9] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
    VALUES (${E2E_TAG + ' minChg'}, NOW(), 3.00, 'planned', ${LOC_TEST}, true, false) RETURNING id`);
  const [p998] = await q(sql`INSERT INTO players (phone, name, password_hash) VALUES ('0700000998', 'لاعبٌ لعب بلا طلبات', 'x') RETURNING id, phone, name`);
  const [p996] = await q(sql`INSERT INTO players (phone, name, password_hash) VALUES ('0700000996', 'طلب ولم يلعب', 'x') RETURNING id, phone, name`);
  await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
    VALUES (${act9.id}, ${player.name}, ${player.phone}, 1, ${player.id}, 'e2e', false, false),
           (${act9.id}, ${p996.name}, ${p996.phone}, 1, ${p996.id}, 'e2e', false, false)`);
  // «لعب جولةً» = صفّ match_players عبر sessions(activity_id) — نفس ما يكتبه binding-complete
  const [sess9] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id)
    VALUES ('E2E9CH', ${E2E_TAG + ' room'}, ${act9.id}) RETURNING id`);
  // 999 يجلس في الغرفة الحيّة → سياق طلبه يتحدّد على فعاليّة هذا القسم حتماً
  // (قاعدة «الغرفة الحيّة هي الحدث») لا على حجزه الأقدم في فعاليّة الأقسام السابقة
  await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name)
    VALUES (${sess9.id}, ${player.id}, 1, ${player.name})`);
  const [m9] = await q(sql`INSERT INTO matches (session_id, room_id, room_code, game_name, player_count)
    VALUES (${sess9.id}, 'e2e-room', 'E2E9CH', ${E2E_TAG + ' game'}, 2) RETURNING id`);
  await q(sql`INSERT INTO match_players (match_id, player_id, physical_id, player_name, role)
    VALUES (${m9.id}, ${player.id}, 1, ${player.name}, 'citizen'),
           (${m9.id}, ${p998.id}, 2, ${p998.name}, 'mafia')`);

  // طلبا الشاي (1.50): من 999 (لعب) ومن 996 (لم يلعب)
  const p996Tok = generatePlayerToken({ playerId: p996.id, phone: p996.phone, name: p996.name });
  for (const tok of [pTok, p996Tok]) {
    r = await api('/api/fnb/orders', { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ activityId: act9.id, items: [{ menuItemId: tea.id, quantity: 1 }] }) });
    if (r.body?.success !== true) ok('طلب شاي فعاليّة الحدّ الأدنى', false, JSON.stringify(r.body));
  }

  const cand9 = await api(vURL(`/api/venue/invoices/candidates?activityId=${act9.id}`), { headers: A });
  const cs: any[] = cand9.body?.candidates ?? [];
  const c999 = cs.find(c => c.playerId === player.id);
  const c998 = cs.find(c => c.playerId === p998.id);
  const c996 = cs.find(c => c.playerId === p996.id);
  ok('الحدّ مفعَّل في الاستجابة', cand9.body?.minChargeEnabled === true && cand9.body?.minimumCharge === 3);
  ok('لَعِبَ وطلب 1.50 → تكملة 1.50 وإجماليّ 3.00', c999?.minTopup === 1.5 && c999?.grandTotal === 3, JSON.stringify(c999));
  ok('لَعِبَ بلا طلبات → مرشّحٌ بتكملة 3.00', c998?.ordersCount === 0 && c998?.minTopup === 3 && c998?.grandTotal === 3, JSON.stringify(c998));
  ok('طلب ولم يلعب → بلا تكملة', c996?.minTopup === 0 && c996?.grandTotal === 1.5, JSON.stringify(c996));

  // فاتورة من لم يطلب: سطر التكملة وحده — والإصدار يجمّدها
  r = await api(vURL(`/api/venue/invoices/${act9.id}/${p998.id}/pdf`), { method: 'POST', headers: A });
  ok('فاتورة التكملة وحدها تصدر', r.status === 200, `status=${r.status}`);
  let [inv9] = await q(sql`SELECT orders_total, min_topup, grand_total FROM order_invoices WHERE activity_id=${act9.id} AND player_id=${p998.id}`);
  ok('لقطتها: طلبات 0 + تكملة 3.00 = 3.00', inv9?.orders_total === '0.00' && inv9?.min_topup === '3.00' && inv9?.grand_total === '3.00', JSON.stringify(inv9));

  r = await api(vURL(`/api/venue/invoices/${act9.id}/${p998.id}/pay`), { method: 'POST', headers: A });
  ok('تحصيل فاتورة التكملة يُقبل', r.body?.success === true, JSON.stringify(r.body));

  // تعطيل الحدّ بعد التحصيل: المحصَّلة تبقى بلقطتها، والحيّة تفقد تكملتها
  await q(sql`UPDATE locations SET min_charge_enabled = false WHERE id = ${LOC_TEST}`);
  const cand9b = await api(vURL(`/api/venue/invoices/candidates?activityId=${act9.id}`), { headers: A });
  const cs2: any[] = cand9b.body?.candidates ?? [];
  const b998 = cs2.find(c => c.playerId === p998.id);
  const b999 = cs2.find(c => c.playerId === player.id);
  ok('بعد التعطيل: المحصَّلة مجمَّدة على 3.00', b998?.isPaid === true && b998?.minTopup === 3 && b998?.grandTotal === 3, JSON.stringify(b998));
  ok('بعد التعطيل: غير المحصَّلة بلا تكملة', b999?.minTopup === 0 && b999?.grandTotal === 1.5, JSON.stringify(b999));
  r = await api(vURL(`/api/venue/invoices/${act9.id}/print-all`), { headers: A });
  ok('طباعة الكلّ تشمل فاتورة التكملة المؤرشفة', r.status === 200, `status=${r.status}`);

  await q(sql`UPDATE locations SET min_charge_enabled = ${minSaved.en === true}, minimum_charge = ${minSaved.val} WHERE id = ${LOC_TEST}`);

  // ══ ١٠ · الماء التلقائيّ ══
  section('١٠ · الماء التلقائيّ على الفواتير');
  const [waterSaved] = await q(sql`SELECT auto_water AS aw, min_charge_enabled AS en, minimum_charge AS val, service_rate AS sr FROM locations WHERE id = ${LOC_TEST}`);
  // 🧾 ضريبة الخدمة صفرٌ في فحوص الماء — تُفعَّل في فقرتها أدناه ثمّ تُعاد
  await q(sql`UPDATE locations SET auto_water = true, min_charge_enabled = false, service_rate = 0 WHERE id = ${LOC_TEST}`);

  // فعاليّة نظيفة + غرفة حيّة جديدة: انضمام 999 و996 إليها الأحدث يجعل سياق
  // طلبيهما عليها (قاعدة «الغرفة الحيّة» بأحدث جلوس) — و998 لعب بلا طلبات
  const [act10] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
    VALUES (${E2E_TAG + ' water'}, NOW(), 3.00, 'planned', ${LOC_TEST}, true, false) RETURNING id`);
  await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
    VALUES (${act10.id}, ${player.name}, ${player.phone}, 1, ${player.id}, 'e2e', false, false),
           (${act10.id}, ${p996.name}, ${p996.phone}, 1, ${p996.id}, 'e2e', false, false)`);
  const [sess10] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id)
    VALUES ('E2E10W', ${E2E_TAG + ' water room'}, ${act10.id}) RETURNING id`);
  await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name)
    VALUES (${sess10.id}, ${player.id}, 1, ${player.name}), (${sess10.id}, ${p996.id}, 2, ${p996.name})`);
  const [m10] = await q(sql`INSERT INTO matches (session_id, room_id, room_code, game_name, player_count)
    VALUES (${sess10.id}, 'e2e-room-w', 'E2E10W', ${E2E_TAG + ' water game'}, 2) RETURNING id`);
  await q(sql`INSERT INTO match_players (match_id, player_id, physical_id, player_name, role)
    VALUES (${m10.id}, ${player.id}, 1, ${player.name}, 'citizen'),
           (${m10.id}, ${p998.id}, 3, ${p998.name}, 'mafia')`);

  // 999: شاي بلا ماء → ماءٌ تلقائيّ 0.50
  r = await api('/api/fnb/orders', { method: 'POST', headers: P,
    body: JSON.stringify({ items: [{ menuItemId: tea.id, quantity: 1 }] }) });
  ok('طلب شاي فعاليّة الماء يُقبل', r.body?.success === true, JSON.stringify(r.body));

  // 996: باقة «سوفت درينك + ماء» تحوي الماء → لا ماء تلقائيّ
  const pkgWater = items.find(i => i.name === 'سوفت درينك + ماء');
  ok('باقة «سوفت درينك + ماء» موجودة', !!pkgWater);
  if (pkgWater) {
    const chSlot = (pkgWater.slots as any[]).find(sl => sl.kind === 'choice');
    const fxSlots = (pkgWater.slots as any[]).filter(sl => sl.kind === 'fixed');
    r = await api('/api/fnb/orders', { method: 'POST',
      headers: { Authorization: `Bearer ${p996Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ menuItemId: pkgWater.id, quantity: 1, slots: [
        { i: chSlot.i, menuItemId: tea.id, options: [] },
        ...fxSlots.map((sl: any) => ({ i: sl.i, options: [] })),
      ] }] }) });
    ok('طلب الباقة ذات الماء يُقبل', r.body?.success === true, JSON.stringify(r.body));
  }

  const cw = await api(vURL(`/api/venue/invoices/candidates?activityId=${act10.id}`), { headers: A });
  const cws: any[] = cw.body?.candidates ?? [];
  const w999 = cws.find(c => c.playerId === player.id);
  const w996 = cws.find(c => c.playerId === p996.id);
  const w998 = cws.find(c => c.playerId === p998.id);
  ok('الماء مفعَّل في الاستجابة بسعر 0.50', cw.body?.autoWaterEnabled === true && cw.body?.waterPrice === 0.5, JSON.stringify([cw.body?.autoWaterEnabled, cw.body?.waterPrice]));
  ok('شايٌ بلا ماء → ماء 0.50 وإجماليّ 2.00', w999?.waterCharge === 0.5 && w999?.grandTotal === 2, JSON.stringify(w999));
  ok('عرضٌ يحوي الماء → لا ماء تلقائيّ', w996?.waterCharge === 0 && w996?.grandTotal === 1.5, JSON.stringify(w996));
  ok('لعب بلا طلبات → فاتورة ماءٍ وحده 0.50', w998?.ordersCount === 0 && w998?.waterCharge === 0.5 && w998?.grandTotal === 0.5, JSON.stringify(w998));

  // 999 يطلب ماءً مفرداً → ماؤه من طلبه لا تلقائيّاً
  const waterItem = items.find(i => i.name === 'ماء');
  ok('صنف «ماء» في المنيو المستعار', !!waterItem);
  if (waterItem) {
    r = await api('/api/fnb/orders', { method: 'POST', headers: P,
      body: JSON.stringify({ items: [{ menuItemId: waterItem.id, quantity: 1 }] }) });
    const cw2 = await api(vURL(`/api/venue/invoices/candidates?activityId=${act10.id}`), { headers: A });
    const w999b = (cw2.body?.candidates ?? []).find((c: any) => c.playerId === player.id);
    ok('طلب ماءً بنفسه → التلقائيّ يسقط والإجماليّ 2.00', w999b?.waterCharge === 0 && w999b?.grandTotal === 2, JSON.stringify(w999b));
  }

  // ── 🧾 ضريبة الخدمة (2026-11-13): 8% على (الطلبات + الماء − الولاء) — لا على التكملة ولا الدخوليّة ──
  //   الحدّ الأدنى 3.00 مفعَّلٌ هنا ليُثبت أنّ التكملة خارج الأساس وأنّ مقارنة الحدّ لم تتغيّر.
  //   998: لعب بلا طلبات → ماء 0.50 + تكملة 2.50 + خدمة 0.04 (8% من 0.50 فقط) = 3.04
  //   999: لعب وطلب 2.00 → تكملة 1.00 + خدمة 0.16 = 3.16 · 996: طلب 1.50 ولم يلعب → خدمة 0.12 = 1.62
  await q(sql`UPDATE locations SET service_rate = 8, min_charge_enabled = true, minimum_charge = 3.00 WHERE id = ${LOC_TEST}`);
  const cs8 = await api(vURL(`/api/venue/invoices/candidates?activityId=${act10.id}`), { headers: A });
  const s8: any[] = cs8.body?.candidates ?? [];
  const s999 = s8.find(c => c.playerId === player.id);
  const s998 = s8.find(c => c.playerId === p998.id);
  const s996 = s8.find(c => c.playerId === p996.id);
  ok('نسبة ضريبة الخدمة في استجابة الدفتر (8)', cs8.body?.serviceRate === 8, JSON.stringify(cs8.body?.serviceRate));
  ok('ماءٌ + تكملة: الخدمة على الماء وحده (0.04) والتكملة كما هي (2.50) ⟵ 3.04',
    s998?.waterCharge === 0.5 && s998?.minTopup === 2.5 && s998?.serviceAmount === 0.04 && s998?.serviceRate === 8 && s998?.grandTotal === 3.04, JSON.stringify(s998));
  ok('طلبات 2.00 + تكملة 1.00: خدمة 0.16 ⟵ 3.16',
    s999?.minTopup === 1 && s999?.serviceAmount === 0.16 && s999?.grandTotal === 3.16, JSON.stringify(s999));
  ok('طلب 1.50 ولم يلعب: خدمة 0.12 ⟵ 1.62', s996?.minTopup === 0 && s996?.serviceAmount === 0.12 && s996?.grandTotal === 1.62, JSON.stringify(s996));
  const d8 = await api(vURL(`/api/venue/invoices/${act10.id}/${player.id}`), { headers: A });
  ok('تفاصيل الفاتورة تحمل سطر الخدمة والإجماليّ نفسه',
    d8.body?.invoice?.serviceRate === 8 && d8.body?.invoice?.serviceAmount === 0.16 && d8.body?.invoice?.grandTotal === 3.16, JSON.stringify(d8.body?.invoice).slice(0, 200));
  await q(sql`UPDATE locations SET service_rate = 0, min_charge_enabled = false WHERE id = ${LOC_TEST}`);
  const cs0 = await api(vURL(`/api/venue/invoices/candidates?activityId=${act10.id}`), { headers: A });
  const z998 = (cs0.body?.candidates ?? []).find((c: any) => c.playerId === p998.id);
  ok('النسبة صفر ⟵ لا سطر خدمة والإجماليّ كما كان (0.50)', z998?.serviceAmount === 0 && z998?.grandTotal === 0.5, JSON.stringify(z998));

  // إصدار فاتورة 998 وتحصيلها ثم تعطيل الميزة: اللقطة تصمد
  r = await api(vURL(`/api/venue/invoices/${act10.id}/${p998.id}/pdf`), { method: 'POST', headers: A });
  ok('فاتورة الماء وحده تصدر', r.status === 200, `status=${r.status}`);
  const [invW] = await q(sql`SELECT orders_total, water_charge, grand_total FROM order_invoices WHERE activity_id=${act10.id} AND player_id=${p998.id}`);
  ok('لقطتها: طلبات 0 + ماء 0.50 = 0.50', invW?.orders_total === '0.00' && invW?.water_charge === '0.50' && invW?.grand_total === '0.50', JSON.stringify(invW));
  r = await api(vURL(`/api/venue/invoices/${act10.id}/${p998.id}/pay`), { method: 'POST', headers: A });
  ok('تحصيل فاتورة الماء يُقبل', r.body?.success === true, JSON.stringify(r.body));

  // 💵 التحصيل المباشر بلا إصدار PDF مسبق (2026-08-12): الخادم يُصدر الرقم بنفسه
  //    — كان يردّ «أصدر الفاتورة أوّلاً» فيفرض تبويب PDF قبل كلّ قبض
  const before996 = (await q(sql`SELECT count(*)::int n FROM order_invoices WHERE activity_id=${act10.id} AND player_id=${p996.id}`))[0].n;
  // 🧾 996 يُحصَّل والنسبة 8% — لقطته تحتفظ بها بعد تصفير نسبة المكان
  await q(sql`UPDATE locations SET service_rate = 8 WHERE id = ${LOC_TEST}`);
  r = await api(vURL(`/api/venue/invoices/${act10.id}/${p996.id}/pay`), { method: 'POST', headers: A });
  const [inv996] = await q(sql`SELECT invoice_no, is_paid, service_rate, service_amount, grand_total FROM order_invoices WHERE activity_id=${act10.id} AND player_id=${p996.id}`);
  ok('لقطة المحصَّلة: خدمة 8.00% = 0.12 والإجماليّ 1.62',
    inv996?.service_rate === '8.00' && inv996?.service_amount === '0.12' && inv996?.grand_total === '1.62' && r.body?.grandTotal === 1.62, JSON.stringify([inv996, r.body]));
  await q(sql`UPDATE locations SET service_rate = 0 WHERE id = ${LOC_TEST}`);
  const snap996 = await api(vURL(`/api/venue/invoices/${act10.id}/${p996.id}`), { headers: A });
  ok('بعد تصفير النسبة: المحصَّلة مجمَّدة على خدمتها (8% · 0.12)',
    snap996.body?.invoice?.isPaid === true && snap996.body?.invoice?.serviceRate === 8 && snap996.body?.invoice?.serviceAmount === 0.12, JSON.stringify(snap996.body?.invoice).slice(0, 200));
  // 💰 الخدمة للمكان كاملةً: «للمكان» = ماء 998 (0.50) + طلبات 996 (1.50) + خدمته (0.12) = 2.12 · «للنادي» 0
  const acc10 = await api(vURL(`/api/venue/money/night?activityId=${act10.id}`), { headers: A });
  const t10 = acc10.body?.totals ?? {};
  ok('الحساب: الخدمة 0.12 داخل «للمكان» (2.12) وخارج «للنادي» (0)',
    t10.service === 0.12 && t10.venue === 2.12 && t10.club === 0 && t10.collected === 2.12, JSON.stringify(t10));
  ok('تحصيلٌ بلا إصدارٍ مسبق يُصدر الرقم ويقبض',
    before996 === 0 && r.body?.success === true && Number(inv996?.invoice_no) > 0 && inv996?.is_paid === true,
    JSON.stringify([before996, r.body, inv996]));
  ok('الردّ يحمل رقم الفاتورة للتوست', Number(r.body?.invoiceNo) === Number(inv996?.invoice_no), JSON.stringify(r.body));
  await q(sql`UPDATE locations SET auto_water = false WHERE id = ${LOC_TEST}`);
  const cw3 = await api(vURL(`/api/venue/invoices/candidates?activityId=${act10.id}`), { headers: A });
  const w998b = (cw3.body?.candidates ?? []).find((c: any) => c.playerId === p998.id);
  const w999c = (cw3.body?.candidates ?? []).find((c: any) => c.playerId === player.id);
  ok('بعد التعطيل: المحصَّلة مجمَّدة على مائها', w998b?.isPaid === true && w998b?.waterCharge === 0.5, JSON.stringify(w998b));
  ok('بعد التعطيل: الحيّة بلا ماء', w999c?.waterCharge === 0, JSON.stringify(w999c));

  await q(sql`UPDATE locations SET auto_water = ${waterSaved.aw === true}, min_charge_enabled = ${waterSaved.en === true},
    minimum_charge = ${waterSaved.val}, service_rate = ${waterSaved.sr ?? 0} WHERE id = ${LOC_TEST}`);

  // ══ ١١ · إعادة بناء الكونسول (2026-10-30) ══
  // فاتورةٌ جديدة بعد التحصيل · التراجع · رفض المبلغ المتغيّر · حارس الإلغاء ·
  // سبب الإسقاط وسجلّه · «الحساب» · التسليم وتأكيده · ليالي التحصيل
  section('١١ · فاتورةٌ بعد التحصيل، التراجع، الحساب والتسليم');
  await q(sql`UPDATE locations SET auto_water = false, min_charge_enabled = false WHERE id = ${LOC_TEST}`);
  const [act11] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
    VALUES (${E2E_TAG + ' rebuild'}, NOW(), 3.00, 'planned', ${LOC_TEST}, true, true) RETURNING id`);
  const [bk11] = await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
    VALUES (${act11.id}, ${player.name}, ${player.phone}, 1, ${player.id}, 'e2e', false, false) RETURNING id`);
  // غرفةٌ حيّة أحدث تجعل سياق الطلب على هذه الفعاليّة (قاعدة «الغرفة الحيّة هي الحدث»)
  const [sess11] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id)
    VALUES ('E2E11R', ${E2E_TAG + ' rebuild room'}, ${act11.id}) RETURNING id`);
  await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name)
    VALUES (${sess11.id}, ${player.id}, 5, ${player.name})`);
  const orderTea = async () => api('/api/fnb/orders', { method: 'POST', headers: P,
    body: JSON.stringify({ activityId: act11.id, items: [{ menuItemId: tea.id, quantity: 1 }] }) });
  r = await orderTea();
  ok('طلب شاي فعاليّة إعادة البناء', r.body?.success === true, JSON.stringify(r.body));
  const ledger = async () => (await api(vURL(`/api/venue/invoices/candidates?activityId=${act11.id}`), { headers: A })).body;
  let L11 = await ledger();
  let open11 = (L11?.candidates ?? []).find((c: any) => c.playerId === player.id && c.kind === 'open');
  ok('سطرٌ مفتوح: شاي 1.50 + دخوليّة 3.00 = 4.50، بلا فاتورة بعد', open11?.grandTotal === 4.5 && open11?.noInvoice === true, JSON.stringify(open11));

  r = await api(vURL(`/api/venue/invoices/${act11.id}/${player.id}/pay`), { method: 'POST', headers: A, body: JSON.stringify({ expectedTotal: 9.99 }) });
  ok('مبلغٌ متوقَّع مختلف يُرفض 409', r.status === 409 && r.body?.grandTotal === 4.5, JSON.stringify(r.body));
  r = await api(vURL(`/api/venue/invoices/${act11.id}/${player.id}/pay`), { method: 'POST', headers: A, body: JSON.stringify({ expectedTotal: 4.5 }) });
  ok('التحصيل بالمبلغ المتوقَّع يُقبل ويعيد مهلة التراجع', r.body?.success === true && !!r.body?.canUndoUntil, JSON.stringify(r.body));
  const inv1Id = r.body?.invoiceId;
  const [stamp1] = await q(sql`SELECT count(*)::int n FROM orders WHERE activity_id=${act11.id} AND invoice_id=${inv1Id}`);
  ok('طلبات الفاتورة خُتمت بها', stamp1?.n === 1, JSON.stringify(stamp1));
  const [inv1] = await q(sql`SELECT fee_booking_flipped FROM order_invoices WHERE id=${inv1Id}`);
  const [bk11a] = await q(sql`SELECT is_paid FROM bookings WHERE id=${bk11.id}`);
  ok('الحجز انقلب والفاتورة تذكر أنّها قلبته', bk11a?.is_paid === true && inv1?.fee_booking_flipped === true);

  // حارس الإلغاء: طلبٌ داخل فاتورةٍ محصَّلة لا يلغيه المكان
  const [paidOrder] = await q(sql`SELECT id FROM orders WHERE invoice_id=${inv1Id} LIMIT 1`);
  r = await api(vURL(`/api/venue/orders/${paidOrder.id}/status`), { method: 'PUT', headers: A, body: JSON.stringify({ status: 'cancelled' }) });
  ok('إلغاء طلبٍ محصَّل من المكان يُرفض 409', r.status === 409, JSON.stringify(r.body));

  // 🤝 التسليم: المكان يصرّح والإدارة تؤكّد
  r = await api(vURL('/api/venue/money?period=night&activityId=' + act11.id), { headers: A });
  ok('«الحساب» يعمل ويحسب الليلة', r.body?.success === true && r.body?.totals?.collected === 4.5 && r.body?.totals?.club === 3 && r.body?.totals?.venue === 1.5, JSON.stringify(r.body?.totals));
  const remBefore = Number(r.body?.account?.remainingForVenue ?? 0);
  r = await api(vURL('/api/venue/handovers'), { method: 'POST', headers: A, body: JSON.stringify({ amount: 0 }) });
  ok('تسليم صفر يُرفض', r.status === 400);
  r = await api(vURL('/api/venue/handovers'), { method: 'POST', headers: A, body: JSON.stringify({ amount: remBefore + 100 }) });
  ok('تسليمٌ أكبر من الباقي يُرفض', r.status === 400, JSON.stringify(r.body));
  r = await api(vURL('/api/venue/handovers'), { method: 'POST', headers: A, body: JSON.stringify({ amount: 1, toLabel: 'المدير', note: E2E_TAG }) });
  ok('تصريح تسليم 1.00 يُقبل منتظراً', r.body?.success === true && r.body?.handover?.status === 'pending', JSON.stringify(r.body));
  const hId = r.body?.handover?.id;
  r = await api(vURL('/api/venue/money?period=night&activityId=' + act11.id), { headers: A });
  ok('الباقي للمكان نقص بالمنتظر', Math.abs(Number(r.body?.account?.remainingForVenue) - (remBefore - 1)) < 0.005, JSON.stringify(r.body?.account));
  r = await api(`/api/admin/venue-settlements/handovers/${hId}/confirm`, { method: 'POST', headers: A });
  ok('الإدارة تؤكّد الاستلام', r.body?.success === true && r.body?.handover?.status === 'confirmed', JSON.stringify(r.body));
  r = await api(`/api/admin/venue-settlements/handovers/${hId}/confirm`, { method: 'POST', headers: A });
  ok('تأكيدٌ مكرّر يُرفض 409', r.status === 409);
  r = await api('/api/admin/venue-settlements', { headers: A });
  ok('صفحة التسويات تعمل', r.body?.success === true && Array.isArray(r.body?.venues), JSON.stringify(r.body).slice(0, 200));

  // 🧾 طلبٌ بعد التحصيل يفتح فاتورةً جديدة لا يضيع
  r = await orderTea();
  ok('طلبٌ بعد التحصيل يُقبل', r.body?.success === true, JSON.stringify(r.body));
  L11 = await ledger();
  const mine = (L11?.candidates ?? []).filter((c: any) => c.playerId === player.id);
  open11 = mine.find((c: any) => c.kind === 'open');
  ok('سطرٌ محصَّل وسطرٌ مفتوح بالشاي وحده (1.50، بلا دخوليّة ثانية)',
    mine.some((c: any) => c.kind === 'paid' && c.grandTotal === 4.5) && open11?.grandTotal === 1.5 && open11?.gameFee === 0, JSON.stringify(mine));
  r = await api(vURL(`/api/venue/invoices/${act11.id}/${player.id}/pay`), { method: 'POST', headers: A, body: JSON.stringify({ expectedTotal: 1.5 }) });
  const inv2Id = r.body?.invoiceId;
  ok('الفاتورة الثانية تُحصَّل برقمٍ جديد', r.body?.success === true && inv2Id && inv2Id !== inv1Id, JSON.stringify(r.body));
  const [cnt11] = await q(sql`SELECT count(*)::int n FROM order_invoices WHERE activity_id=${act11.id} AND player_id=${player.id}`);
  ok('فاتورتان للّاعب في الليلة', cnt11?.n === 2);
  r = await api(vURL(`/api/venue/invoices/${act11.id}/${player.id}/pdf?invoiceId=${inv1Id}`), { method: 'POST', headers: A });
  ok('إعادة طباعة الفاتورة الأولى بلقطتها تعمل', r.status === 200, `status=${r.status}`);

  // ↩️ التراجع
  r = await api(vURL(`/api/venue/invoices/unpay/${inv2Id}`), { method: 'POST', headers: A });
  ok('التراجع عن الثانية يُقبل', r.body?.success === true, JSON.stringify(r.body));
  const [u2] = await q(sql`SELECT is_paid, unpaid_by FROM order_invoices WHERE id=${inv2Id}`);
  const [u2o] = await q(sql`SELECT count(*)::int n FROM orders WHERE invoice_id=${inv2Id}`);
  ok('الثانية عادت مفتوحة وفُكّ ختم طلبها', u2?.is_paid === false && u2?.unpaid_by === adminRow.id && u2o?.n === 0, JSON.stringify([u2, u2o]));
  const [bk11b] = await q(sql`SELECT is_paid FROM bookings WHERE id=${bk11.id}`);
  ok('الحجز باقٍ مدفوعاً (الثانية لم تقلبه)', bk11b?.is_paid === true);
  r = await api(vURL(`/api/venue/invoices/unpay/${inv1Id}`), { method: 'POST', headers: A });
  ok('التراجع عن الأولى مع فاتورةٍ مفتوحةٍ أخرى يُرفض 409', r.status === 409, JSON.stringify(r.body));
  r = await api(vURL(`/api/venue/invoices/${act11.id}/${player.id}/pay`), { method: 'POST', headers: A });
  ok('إعادة تحصيل الثانية', r.body?.success === true && r.body?.invoiceId === inv2Id, JSON.stringify(r.body));
  r = await api(vURL(`/api/venue/invoices/unpay/${inv1Id}`), { method: 'POST', headers: A });
  ok('التراجع عن الأولى الآن يُقبل', r.body?.success === true, JSON.stringify(r.body));
  const [bk11c] = await q(sql`SELECT is_paid, paid_amount FROM bookings WHERE id=${bk11.id}`);
  ok('الحجز عاد غير مدفوع (الأولى هي من قلبته)', bk11c?.is_paid === false && Number(bk11c?.paid_amount) === 0, JSON.stringify(bk11c));
  L11 = await ledger();
  open11 = (L11?.candidates ?? []).find((c: any) => c.playerId === player.id && c.kind === 'open');
  ok('المفتوح عاد: شاي + دخوليّة = 4.50 برقمه القديم', open11?.grandTotal === 4.5 && open11?.invoiceId === inv1Id, JSON.stringify(open11));

  // 🎁 الإسقاط بسببٍ مسجَّل
  r = await api(vURL(`/api/venue/invoices/${act11.id}/${player.id}/waive-fee`), { method: 'POST', headers: A, body: JSON.stringify({ waive: true }) });
  ok('إسقاط الدخوليّة بلا سبب يُرفض', r.status === 400, JSON.stringify(r.body));
  r = await api(vURL(`/api/venue/invoices/${act11.id}/${player.id}/waive-fee`), { method: 'POST', headers: A, body: JSON.stringify({ waive: true, reason: 'ضيف المالك' }) });
  const [fw] = await q(sql`SELECT waived, reason, staff_id FROM fee_waivers WHERE activity_id=${act11.id} ORDER BY id DESC LIMIT 1`);
  ok('الإسقاط بسببٍ يُقبل ويُسجَّل', r.body?.success === true && fw?.waived === true && fw?.reason === 'ضيف المالك' && fw?.staff_id === adminRow.id, JSON.stringify(fw));
  L11 = await ledger();
  open11 = (L11?.candidates ?? []).find((c: any) => c.playerId === player.id && c.kind === 'open');
  ok('بعد الإسقاط: المفتوح شاي وحده 1.50', open11?.grandTotal === 1.5 && open11?.gameFee === 0, JSON.stringify(open11));

  // 🗓️ ليالي التحصيل
  r = await api(vURL('/api/venue/collection-nights'), { headers: A });
  const n11 = (r.body?.nights ?? []).find((x: any) => x.activityId === act11.id);
  ok('ليالي التحصيل تشمل الليلة بمستحقّها', r.body?.success === true && n11?.due === 1.5 && n11?.collected === 1.5, JSON.stringify(n11));

  // ══ ١٢ · الحاضر بلا طلب، و«لعب» من بداية اللعبة (2026-10-30) ══
  section('١٢ · الحاضر بلا طلب يظهر في التحصيل، واللعب يُحتسب عند البداية');
  const [minSaved12] = await q(sql`SELECT min_charge_enabled AS en, minimum_charge AS val, auto_water AS aw FROM locations WHERE id = ${LOC_TEST}`);
  await q(sql`UPDATE locations SET min_charge_enabled = true, minimum_charge = 3.00, auto_water = false WHERE id = ${LOC_TEST}`);
  const [act12] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
    VALUES (${E2E_TAG + ' present'}, NOW(), 3.00, 'planned', ${LOC_TEST}, true, true) RETURNING id`);
  const [p995] = await q(sql`INSERT INTO players (phone, name, password_hash) VALUES ('0700000995', 'جالسٌ لم يطلب', 'x') RETURNING id, phone, name`);
  const [p994] = await q(sql`INSERT INTO players (phone, name, password_hash) VALUES ('0700000994', 'جالسٌ مجّانيّ', 'x') RETURNING id, phone, name`);
  await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
    VALUES (${act12.id}, ${p995.name}, ${p995.phone}, 1, ${p995.id}, 'e2e', false, false),
           (${act12.id}, ${p994.name}, ${p994.phone}, 1, ${p994.id}, 'e2e', false, true)`);
  const [sess12] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id)
    VALUES ('E2E12P', ${E2E_TAG + ' present room'}, ${act12.id}) RETURNING id`);
  await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name)
    VALUES (${sess12.id}, ${p995.id}, 4, ${p995.name}), (${sess12.id}, ${p994.id}, 6, ${p994.name})`);
  const ledger12 = async () => ((await api(vURL(`/api/venue/invoices/candidates?activityId=${act12.id}`), { headers: A })).body?.candidates ?? []) as any[];

  let L12 = await ledger12();
  let c995 = L12.find(c => c.playerId === p995.id && c.kind === 'open');
  ok('جالسٌ بلا طلبٍ ولا لعب ⟵ سطرٌ برسم دخوله وحده 3.00', c995?.ordersCount === 0 && c995?.gameFee === 3 && c995?.minTopup === 0 && c995?.grandTotal === 3 && c995?.seat === 4,
    JSON.stringify(c995));
  ok('جالسٌ مجّانيّ بلا شيء عليه ⟵ لا سطر', !L12.some(c => c.playerId === p994.id), JSON.stringify(L12.filter(c => c.playerId === p994.id)));
  const { buildInvoiceData: bid12, playedInActivity: played12 } = await import('../services/fnb-invoice.service.js');
  let d12: any = await bid12(db, LOC_TEST, act12.id, p995.id);
  ok('فاتورته تُبنى (دخوليّة 3، بلا حدٍّ أدنى قبل اللعب)', !('error' in d12) && d12.grandTotal === 3 && d12.minTopup === 0 && d12.gameFeeApplied === true, JSON.stringify(d12).slice(0, 160));
  d12 = await bid12(db, LOC_TEST, act12.id, p994.id);
  ok('المجّانيّ بلا شيء ⟵ «لا شيء مستحقّ»', 'error' in d12 && /لا شيء مستحقّ/.test(d12.error), JSON.stringify(d12).slice(0, 120));
  r = await api(vURL(`/api/venue/invoices/${act12.id}/${p995.id}/pdf`), { method: 'POST', headers: A });
  ok('الموظّف يصدر فاتورة الجالس بلا طلب', r.status === 200, `status=${r.status}`);

  // المسار الحقيقيّ لبداية اللعبة: createMatch يكتب من جلس — قبل أيّ نتيجة
  ok('قبل اللعبة: لم يلعب', (await played12(db, act12.id, p995.id)) === false);
  const { createMatch } = await import('../services/match.service.js');
  const m12 = await createMatch({
    roomId: 'e2e-room12', roomCode: 'E2E12P', sessionId: sess12.id, activityId: act12.id, round: 1,
    config: { gameName: E2E_TAG + ' game12', displayPin: '', maxPlayers: 12 },
    players: [
      { physicalId: 4, playerId: p995.id, name: p995.name },
      { physicalId: 6, playerId: p994.id, name: p994.name, seatHeld: true },
    ],
  } as any);
  const parts = await q(sql`SELECT player_id, physical_id, activity_id FROM match_participants WHERE match_id = ${m12}`);
  ok('بداية اللعبة تكتب الجالس (والمحجوز مؤقّتاً لا)', parts.length === 1 && Number(parts[0].player_id) === p995.id && Number(parts[0].activity_id) === act12.id,
    JSON.stringify(parts));
  ok('بعد البداية: «لعب» ولو لم تنتهِ اللعبة', (await played12(db, act12.id, p995.id)) === true);
  L12 = await ledger12();
  c995 = L12.find(c => c.playerId === p995.id && c.kind === 'open');
  ok('والحدّ الأدنى يدخل فاتورته: تكملة 3 + دخوليّة 3 = 6', c995?.minTopup === 3 && c995?.grandTotal === 6, JSON.stringify(c995));
  const [mp12] = await q(sql`SELECT count(*)::int AS n FROM match_players WHERE match_id = ${m12}`);
  ok('سجلّ المباراة المحتسبة (الرتبة والنقاط) لم يُكتب بعد', mp12.n === 0);
  await q(sql`DELETE FROM matches WHERE id = ${m12}`);   // كإلغاءٍ بلا فائز (cancelMatch)
  ok('أُلغيت اللعبة بعد بدئها ⟵ يبقى «لعب»', (await played12(db, act12.id, p995.id)) === true);
  await q(sql`UPDATE locations SET min_charge_enabled = ${minSaved12.en === true}, minimum_charge = ${minSaved12.val}, auto_water = ${minSaved12.aw === true} WHERE id = ${LOC_TEST}`);

  // ══ ١٣ · طريقة الدفع والدفع عن الأصحاب (2026-11-01) ══
  section('١٣ · طريقة الدفع والدفع عن الأصحاب');
  await q(sql`UPDATE locations SET min_charge_enabled = false, auto_water = false WHERE id = ${LOC_TEST}`);
  const [act13] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
    VALUES (${E2E_TAG + ' group pay'}, NOW(), 3.00, 'planned', ${LOC_TEST}, true, true) RETURNING id`);
  const mkP = async (phone: string, name: string) => (await q(sql`INSERT INTO players (phone, name, password_hash) VALUES (${phone}, ${name}, 'x') RETURNING id, name`))[0];
  const gA = await mkP('0700000993', 'سامر الدافع'), gB = await mkP('0700000992', 'عمر الصاحب'), gC = await mkP('0700000991', 'فادي'), gD = await mkP('0700000990', 'ليث');
  for (const p of [gA, gB, gC, gD]) await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
    VALUES (${act13.id}, ${p.name}, '', 1, ${p.id}, 'e2e', false, false)`);
  const [sess13] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id) VALUES ('E2E13G', ${E2E_TAG + ' group room'}, ${act13.id}) RETURNING id`);
  let seat13 = 1;
  for (const p of [gA, gB, gC, gD]) await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name) VALUES (${sess13.id}, ${p.id}, ${seat13++}, ${p.name})`);
  const L13 = async () => ((await api(vURL(`/api/venue/invoices/candidates?activityId=${act13.id}`), { headers: A })).body?.candidates ?? []) as any[];
  const groupPay = (body: any) => api(vURL(`/api/venue/invoices/${act13.id}/pay-group`), { method: 'POST', headers: A, body: JSON.stringify(body) });

  // فرديّ بطريقة دفع
  r = await api(vURL(`/api/venue/invoices/${act13.id}/${gD.id}/pay`), { method: 'POST', headers: A, body: JSON.stringify({ expectedTotal: 3, method: 'card' }) });
  ok('تحصيلٌ فرديّ «فيزا» يُقبل', r.body?.success === true && r.body?.method === 'card', JSON.stringify(r.body));
  const [invD] = await q(sql`SELECT pay_method, payment_id FROM order_invoices WHERE activity_id = ${act13.id} AND player_id = ${gD.id}`);
  ok('الطريقة محفوظة مع الفاتورة، بلا دفعة', invD?.pay_method === 'card' && invD?.payment_id === null, JSON.stringify(invD));

  // مبلغٌ تغيّر ⟵ لا شيء يُقبض
  r = await groupPay({ items: [{ playerId: gA.id, expectedTotal: 3 }, { playerId: gB.id, expectedTotal: 2 }], payerPlayerId: gA.id, method: 'cash' });
  const [paidCnt0] = await q(sql`SELECT count(*)::int AS n FROM order_invoices WHERE activity_id = ${act13.id} AND is_paid AND player_id IN (${gA.id}, ${gB.id})`);
  ok('مبلغٌ تغيّر ⟵ 409 باسم صاحبه ولا يُقبض شيء', r.status === 409 && r.body?.code === 'CHANGED' && r.body?.changed?.[0]?.playerId === gB.id && paidCnt0.n === 0, JSON.stringify(r.body));

  // الدفعة
  r = await groupPay({ items: [{ playerId: gA.id, expectedTotal: 3 }, { playerId: gB.id, expectedTotal: 3 }], payerPlayerId: gA.id, method: 'cash' });
  const payId = r.body?.paymentId;
  ok('سامر يدفع عنه وعن عمر ⟵ دفعةٌ واحدة بـ٦٫٠٠', r.body?.success === true && r.body?.total === 6 && r.body?.invoices?.length === 2 && !!payId, JSON.stringify(r.body));
  const invs13 = await q(sql`SELECT player_id, is_paid, pay_method, payment_id, invoice_no FROM order_invoices WHERE activity_id = ${act13.id} AND player_id IN (${gA.id}, ${gB.id})`);
  ok('كلّ صاحبٍ بفاتورته ورقمها، محصّلة «كاش» ومربوطة بالدفعة', invs13.length === 2 && invs13.every((x: any) => x.is_paid && x.pay_method === 'cash' && x.payment_id === payId) && invs13[0].invoice_no !== invs13[1].invoice_no, JSON.stringify(invs13));
  const bks13 = await q(sql`SELECT player_id, is_paid FROM bookings WHERE activity_id = ${act13.id} AND player_id IN (${gA.id}, ${gB.id})`);
  ok('دخول اللعبة لكلٍّ منهما صار مدفوعاً', bks13.every((x: any) => x.is_paid === true));
  const [vp] = await q(sql`SELECT payer_player_id, payer_name, method, total, invoice_count FROM venue_payments WHERE id = ${payId}`);
  ok('سجلّ الدفعة: الدافع والطريقة والمجموع', vp?.payer_player_id === gA.id && vp?.method === 'cash' && vp?.total === '6.00' && vp?.invoice_count === 2, JSON.stringify(vp));
  let rows13 = await L13();
  const pB = rows13.find(c => c.playerId === gB.id && c.kind === 'paid');
  const pA = rows13.find(c => c.playerId === gA.id && c.kind === 'paid');
  ok('في التحصيل: عمر «دفعها سامر»، وسامر بلا', pB?.paidForBy === gA.name && pB?.payMethod === 'cash' && pA?.paidForBy === null, JSON.stringify([pA?.paidForBy, pB?.paidForBy]));
  r = await api(vURL(`/api/venue/invoices/${act13.id}/${gB.id}/receipt?invoiceId=${pB?.invoiceId}`), { method: 'POST', headers: A });
  ok('إيصال عمر يقول «دفعها سامر»', r.status === 200, `status=${r.status}`);
  const recB = await (await fetch(BASE + vURL(`/api/venue/invoices/${act13.id}/${gB.id}/receipt?invoiceId=${pB?.invoiceId}`), { method: 'POST', headers: A })).text();
  ok('… والنصّ فيه اسم الدافع والطريقة', recB.includes('دفعها سامر') && recB.includes('كاش'));
  const recP = await (await fetch(BASE + vURL(`/api/venue/payments/${payId}/receipt`), { method: 'POST', headers: A })).text();
  ok('إيصال الدفعة الواحد بالاسمين والمجموع', recP.includes('عمر الصاحب') && recP.includes('سامر الدافع') && recP.includes('6.00'));

  // التراجع
  r = await api(vURL(`/api/venue/invoices/unpay/${pB?.invoiceId}`), { method: 'POST', headers: A });
  ok('تراجعٌ عن فاتورةٍ من دفعة وحدها ⟵ يُرفض', r.status === 409 && r.body?.code === 'IN_PAYMENT', JSON.stringify(r.body));
  r = await api(vURL(`/api/venue/invoices/unpay-payment/${payId}`), { method: 'POST', headers: A });
  const back = await q(sql`SELECT is_paid, payment_id, pay_method FROM order_invoices WHERE activity_id = ${act13.id} AND player_id IN (${gA.id}, ${gB.id})`);
  const bkBack = await q(sql`SELECT is_paid FROM bookings WHERE activity_id = ${act13.id} AND player_id IN (${gA.id}, ${gB.id})`);
  ok('التراجع عن الدفعة كلّها ⟵ الفاتورتان مفتوحتان والحجزان غير مدفوعين', r.body?.success === true && back.every((x: any) => !x.is_paid && x.payment_id === null && x.pay_method === null) && bkBack.every((x: any) => x.is_paid === false), JSON.stringify(back));
  const [vpU] = await q(sql`SELECT undone_at FROM venue_payments WHERE id = ${payId}`);
  ok('الدفعة موسومةٌ «تراجع»', !!vpU?.undone_at);

  // فاتورةٌ حُصّلت من جهازٍ آخر ⟵ الدفعة كلّها تُرفض
  r = await api(vURL(`/api/venue/invoices/${act13.id}/${gC.id}/pay`), { method: 'POST', headers: A, body: JSON.stringify({ expectedTotal: 3 }) });
  r = await groupPay({ items: [{ playerId: gA.id, expectedTotal: 3 }, { playerId: gC.id, expectedTotal: 3 }], payerPlayerId: gA.id, method: 'cash' });
  const [aStill] = await q(sql`SELECT is_paid FROM order_invoices WHERE activity_id = ${act13.id} AND player_id = ${gA.id}`);
  ok('صاحبٌ حُصّل للتوّ ⟵ 409 «GONE» وسامر يبقى مفتوحاً', r.status === 409 && r.body?.code === 'GONE' && aStill?.is_paid === false, JSON.stringify(r.body));

  // «شخصٌ آخر» يدفع
  r = await groupPay({ items: [{ playerId: gA.id, expectedTotal: 3 }, { playerId: gB.id, expectedTotal: 3 }], payerName: 'أبو سامر', method: 'cliq' });
  ok('«شخصٌ آخر» باسمٍ يُكتب يدفع عنهما', r.body?.success === true && r.body?.payerName === 'أبو سامر', JSON.stringify(r.body));
  r = await groupPay({ items: [{ playerId: gA.id }], method: 'cash' });
  ok('بلا دافع ⟵ يُرفض', r.status === 400);

  // «الحساب»: كيف دُفع
  r = await api(vURL(`/api/venue/money/night?activityId=${act13.id}`), { headers: A });
  const bm = r.body?.byMethod;
  ok('الحساب: نقداً ٣ (فادي) · فيزا ٣ (ليث) · كليك ٦ (الدفعة)', bm?.cash === 3 && bm?.card === 3 && bm?.cliq === 6, JSON.stringify(bm));

  // ══ ١٤ · ضيافة كاملة، «لم يدفع» بسبب، الدين في الزيارة القادمة، زمن التحضير (2026-11-01) ══
  section('١٤ · ضيافة كاملة · لم يدفع · الدين القادم · زمن التحضير');
  const [act14] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
    VALUES (${E2E_TAG + ' comp'}, NOW() - INTERVAL '2 hours', 3.00, 'planned', ${LOC_TEST}, true, true) RETURNING id`);
  const gK = await mkP('0700000989', 'ضيف المالك'), gW = await mkP('0700000988', 'غادر بلا دفع'), gL = await mkP('0700000987', 'خسارة الليلة');
  await q(sql`UPDATE players SET full_comp = true WHERE id = ${gK.id}`);
  for (const p of [gK, gW, gL]) await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
    VALUES (${act14.id}, ${p.name}, '', 1, ${p.id}, 'e2e', false, false)`);
  const [sess14] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id) VALUES ('E2E14C', ${E2E_TAG + ' comp room'}, ${act14.id}) RETURNING id`);
  let s14 = 1;
  for (const p of [gK, gW, gL]) await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name) VALUES (${sess14.id}, ${p.id}, ${s14++}, ${p.name})`);
  // طلب شايٍ للضيف عبر مسار اللاعب الحقيقيّ
  const kTok = generatePlayerToken({ playerId: gK.id, phone: '0700000989', name: gK.name });
  r = await api('/api/fnb/orders', { method: 'POST', headers: { Authorization: `Bearer ${kTok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ activityId: act14.id, items: [{ menuItemId: tea.id, quantity: 2 }] }) });
  ok('الضيف يطلب شايين', r.body?.success === true, JSON.stringify(r.body).slice(0, 120));
  const L14 = async (a = act14.id) => ((await api(vURL(`/api/venue/invoices/candidates?activityId=${a}`), { headers: A })).body?.candidates ?? []) as any[];
  let c14 = await L14();
  const cK = c14.find(c => c.playerId === gK.id && c.kind === 'open');
  ok('ضيافة كاملة: سطرٌ بقيمة صفر وقيمة الضيافة ظاهرة', cK?.fullComp === true && cK?.grandTotal === 0 && cK?.compAmount === 3 && cK?.gameFee === 0, JSON.stringify(cK));
  r = await api(vURL(`/api/venue/invoices/${act14.id}/${gK.id}`), { headers: A });
  ok('فاتورته تُظهر البنود والمستحقّ صفر', r.body?.invoice?.lines?.length === 1 && r.body?.invoice?.grandTotal === 0 && r.body?.invoice?.compAmount === 3, JSON.stringify(r.body?.invoice).slice(0, 160));
  r = await api(vURL(`/api/venue/invoices/${act14.id}/${gK.id}/pay`), { method: 'POST', headers: A, body: JSON.stringify({ expectedTotal: 0 }) });
  const [invK] = await q(sql`SELECT is_paid, grand_total, comp_amount FROM order_invoices WHERE activity_id = ${act14.id} AND player_id = ${gK.id}`);
  ok('الكاشير يغلقها بصفر وتُحفظ قيمة الضيافة', r.body?.success === true && invK?.is_paid && invK?.grand_total === '0.00' && invK?.comp_amount === '3.00', JSON.stringify(invK));
  const [bkK] = await q(sql`SELECT is_paid FROM bookings WHERE activity_id = ${act14.id} AND player_id = ${gK.id}`);
  ok('ولا دخوليّة عليه (الحجز لم يُقلب مدفوعاً بمال)', bkK?.is_paid === false);

  // لم يدفع
  r = await api(vURL(`/api/venue/invoices/${act14.id}/${gW.id}/writeoff`), { method: 'POST', headers: A, body: JSON.stringify({ kind: 'debt', reason: '' }) });
  ok('«لم يدفع» بلا سبب ⟵ يُرفض', r.status === 400);
  r = await api(vURL(`/api/venue/invoices/${act14.id}/${gW.id}/writeoff`), { method: 'POST', headers: A, body: JSON.stringify({ kind: 'debt', reason: 'غادر قبل الحساب', expectedTotal: 3 }) });
  ok('«دين عليه» بسبب ⟵ يُقبل', r.body?.success === true && r.body?.kind === 'debt', JSON.stringify(r.body));
  const debtInv = r.body?.invoiceId;
  r = await api(vURL(`/api/venue/invoices/${act14.id}/${gL.id}/writeoff`), { method: 'POST', headers: A, body: JSON.stringify({ kind: 'loss', reason: 'لا يُعرف رقمه' }) });
  ok('«خسارة» بسبب ⟵ يُقبل', r.body?.success === true);
  c14 = await L14();
  ok('في التحصيل: صفّا «لم يدفع» بسببيهما، لا «بقي»', c14.filter(c => c.kind === 'writeoff').length === 2 && !c14.some(c => c.kind === 'open' && (c.playerId === gW.id || c.playerId === gL.id))
    && c14.find(c => c.playerId === gW.id)?.writeoffReason === 'غادر قبل الحساب');
  const [bkW] = await q(sql`SELECT is_paid FROM bookings WHERE activity_id = ${act14.id} AND player_id = ${gW.id}`);
  ok('حجز صاحب الدين بقي غير مدفوع', bkW?.is_paid === false);
  r = await api(vURL(`/api/venue/money/night?activityId=${act14.id}`), { headers: A });
  ok('الحساب: المحصَّل صفر، الدين ٣ والخسارة ٣ بأسبابهما، والضيافة ٣ ليست دخلاً للمكان',
    r.body?.totals?.collected === 0 && r.body?.uncollected?.debt === 3 && r.body?.uncollected?.loss === 3 && r.body?.uncollected?.list?.length === 2
    && r.body?.totals?.comp === 3 && r.body?.totals?.venue === 0, JSON.stringify({ t: r.body?.totals, u: r.body?.uncollected && { d: r.body.uncollected.debt, l: r.body.uncollected.loss } }));

  // الزيارة القادمة: الدين يظهر ويُسدَّد
  const [act14b] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
    VALUES (${E2E_TAG + ' next visit'}, NOW(), 3.00, 'planned', ${LOC_TEST}, true, false) RETURNING id`);
  const [sess14b] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id) VALUES ('E2E14N', ${E2E_TAG + ' next room'}, ${act14b.id}) RETURNING id`);
  await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name) VALUES (${sess14b.id}, ${gW.id}, 3, ${gW.name}), (${sess14b.id}, ${gL.id}, 4, ${gL.name})`);
  // كي يظهر الحاضر بلا مستحقّ الليلة يكفي أن يكون له دين — نجعل للّيلة دخوليّة صفراً، فالدين وحده يُظهره
  const c14b = await L14(act14b.id);
  const dW = c14b.find(c => c.kind === 'debt' && c.playerId === gW.id);
  ok('في زيارته القادمة: دينه يظهر بسببه وليلته', !!dW && dW.grandTotal === 3 && dW.writeoffReason === 'غادر قبل الحساب' && !!dW.debtFrom, JSON.stringify(dW));
  ok('الخسارة لا تُطالَب', !c14b.some(c => c.kind === 'debt' && c.playerId === gL.id));
  r = await api(vURL(`/api/venue/debts/${debtInv}/settle`), { method: 'POST', headers: A, body: JSON.stringify({ method: 'cliq' }) });
  const [setl] = await q(sql`SELECT pay_method, debt_settled_at FROM order_invoices WHERE id = ${debtInv}`);
  const [bkW2] = await q(sql`SELECT is_paid FROM bookings WHERE activity_id = ${act14.id} AND player_id = ${gW.id}`);
  ok('التسديد ⟵ «كليك»، وحجز ليلته صار مدفوعاً', r.body?.success === true && setl?.pay_method === 'cliq' && !!setl?.debt_settled_at && bkW2?.is_paid === true, JSON.stringify(setl));
  r = await api(vURL(`/api/venue/money/night?activityId=${act14.id}`), { headers: A });
  ok('ليلة الدين صار محصَّلها ٣ (كليك) ولم يبقَ دين', r.body?.totals?.collected === 3 && r.body?.byMethod?.cliq === 3 && r.body?.uncollected?.debt === 0, JSON.stringify(r.body?.byMethod));
  ok('ولا يظهر ديناً بعدها', !(await L14(act14b.id)).some(c => c.kind === 'debt' && c.playerId === gW.id));
  r = await api(vURL(`/api/venue/debts/${debtInv}/unsettle`), { method: 'POST', headers: A });
  const [uns] = await q(sql`SELECT pay_method FROM order_invoices WHERE id = ${debtInv}`);
  const [bkW3] = await q(sql`SELECT is_paid FROM bookings WHERE activity_id = ${act14.id} AND player_id = ${gW.id}`);
  ok('التراجع عن التسديد ⟵ دينٌ كما كان', r.body?.success === true && uns?.pay_method === 'debt' && bkW3?.is_paid === false);
  r = await api(vURL(`/api/venue/invoices/unpay/${debtInv}`), { method: 'POST', headers: A });
  const [reop] = await q(sql`SELECT is_paid, pay_method, writeoff_reason FROM order_invoices WHERE id = ${debtInv}`);
  ok('«أعد فتحها» ⟵ فاتورةٌ مفتوحة بلا سبب', r.body?.success === true && reop?.is_paid === false && reop?.pay_method === null && reop?.writeoff_reason === null, JSON.stringify(reop));

  // زمن التحضير: من الوصول إلى التسليم
  const [oK] = await q(sql`SELECT id FROM orders WHERE activity_id = ${act14.id} AND player_id = ${gK.id} LIMIT 1`);
  await q(sql`UPDATE orders SET status = 'delivered', created_at = NOW() - INTERVAL '20 minutes', status_changed_at = NOW() - INTERVAL '15 minutes' WHERE id = ${oK.id}`);
  const [bkKid] = await q(sql`SELECT id FROM bookings WHERE activity_id = ${act14.id} AND player_id = ${gK.id}`);
  await q(sql`INSERT INTO orders (activity_id, location_id, player_id, player_name, booking_id, total, status, created_at, status_changed_at)
    VALUES (${act14.id}, ${LOC_TEST}, ${gK.id}, ${gK.name}, ${bkKid.id}, 1.50, 'delivered', NOW() - INTERVAL '30 minutes', NOW() - INTERVAL '15 minutes'),
           (${act14.id}, ${LOC_TEST}, ${gK.id}, ${gK.name}, ${bkKid.id}, 1.50, 'cancelled', NOW() - INTERVAL '50 minutes', NOW())`);
  r = await api(vURL(`/api/venue/prep-stats?activityId=${act14.id}`), { headers: A });
  ok('زمن التحضير: الأسرع ٥ د، الأبطأ ١٥ د، المتوسّط ١٠ د (الملغى لا يدخل)', r.body?.count === 2 && r.body?.minSec === 300 && r.body?.maxSec === 900 && r.body?.avgSec === 600, JSON.stringify(r.body));
  r = await api(vURL(`/api/venue/money/night?activityId=${act14.id}`), { headers: A });
  ok('وفي «الحساب» للفعاليّة نفسها', r.body?.prep?.count === 2 && r.body?.prep?.avgSec === 600, JSON.stringify(r.body?.prep));
  await q(sql`UPDATE locations SET min_charge_enabled = ${minSaved12.en === true}, minimum_charge = ${minSaved12.val}, auto_water = ${minSaved12.aw === true} WHERE id = ${LOC_TEST}`);

  // ══ ١٥ · خصم المكان (2026-11-20) ══
  // يُطرح من قيمة طلبات المكان وحدها، يتحمّله المكان، ضريبة الخدمة بعده، يبقى مع كلّ إعادة حساب، ويُجمَّد بالتحصيل.
  section('١٥ · خصم المكان على الفاتورة');
  const [locSaved15] = await q(sql`SELECT auto_water AS aw, min_charge_enabled AS en, minimum_charge AS val, service_rate AS sr FROM locations WHERE id = ${LOC_TEST}`);
  await q(sql`UPDATE locations SET auto_water = false, min_charge_enabled = false, service_rate = 8 WHERE id = ${LOC_TEST}`);
  const [act15] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
    VALUES (${E2E_TAG + ' venue discount'}, NOW(), 3.00, 'planned', ${LOC_TEST}, true, true) RETURNING id`);
  const gV = await mkP('0700000986', 'خصم المكان');
  await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
    VALUES (${act15.id}, ${gV.name}, '', 1, ${gV.id}, 'e2e', false, false)`);
  const dTok = generatePlayerToken({ playerId: gV.id, phone: '0700000986', name: gV.name });
  const DH = { Authorization: `Bearer ${dTok}`, 'Content-Type': 'application/json' };
  r = await api('/api/fnb/orders', { method: 'POST', headers: DH, body: JSON.stringify({ activityId: act15.id, items: [{ menuItemId: tea.id, quantity: 2 }] }) });
  ok('اللاعب يطلب شايين (3.00)', r.body?.success === true, JSON.stringify(r.body).slice(0, 120));
  const disc = (amount: number, reason = '') => api(vURL(`/api/venue/invoices/${act15.id}/${gV.id}/venue-discount`),
    { method: 'POST', headers: A, body: JSON.stringify({ amount, reason }) });
  r = await disc(2);
  ok('خصمٌ بلا سبب ⟵ يُرفض', r.status === 400, JSON.stringify(r.body));
  r = await disc(3.5, 'أكبر من الطلبات');
  ok('خصمٌ أكبر من قيمة طلبات المكان ⟵ يُرفض', r.status === 400, JSON.stringify(r.body));
  r = await disc(2, 'زبون دائم');
  // 3.00 − 2.00 = 1.00 ⟵ خدمة 8% = 0.08 ⟵ + دخوليّة 3.00 = 4.08
  ok('خصم 2 على طلبات 3 ⟵ 1.00 + خدمة 0.08 + دخوليّة 3.00 = 4.08', r.body?.success === true && r.body?.grandTotal === 4.08 && r.body?.venueDiscount === 2, JSON.stringify(r.body));
  const [d15] = await q(sql`SELECT venue_discount, venue_discount_reason, venue_discount_by, grand_total, service_amount FROM order_invoices WHERE activity_id = ${act15.id} AND player_id = ${gV.id}`);
  ok('…يُحفظ على الفاتورة بالسبب ومن نفّذه، والمجاميع المخزّنة تتبعه', d15?.venue_discount === '2.00' && d15?.venue_discount_reason === 'زبون دائم' && !!d15?.venue_discount_by && d15?.grand_total === '4.08' && d15?.service_amount === '0.08', JSON.stringify(d15));
  r = await api(vURL(`/api/venue/invoices/${act15.id}/${gV.id}`), { headers: A });
  ok('الفاتورة تعرض الخصم', r.body?.invoice?.venueDiscount === 2 && r.body?.invoice?.grandTotal === 4.08, JSON.stringify(r.body?.invoice && { v: r.body.invoice.venueDiscount, g: r.body.invoice.grandTotal }));
  const L15 = async () => ((await api(vURL(`/api/venue/invoices/candidates?activityId=${act15.id}`), { headers: A })).body?.candidates ?? []) as any[];
  let c15 = (await L15()).find(c => c.playerId === gV.id && c.kind === 'open');
  ok('التحصيل يرى المبلغ نفسه والخصم', c15?.grandTotal === 4.08 && c15?.venueDiscount === 2, JSON.stringify(c15 && { g: c15.grandTotal, v: c15.venueDiscount }));
  r = await api('/api/fnb/orders', { method: 'POST', headers: DH, body: JSON.stringify({ activityId: act15.id, items: [{ menuItemId: tea.id, quantity: 1 }] }) });
  c15 = (await L15()).find(c => c.playerId === gV.id && c.kind === 'open');
  // 4.50 − 2.00 = 2.50 ⟵ خدمة 0.20 ⟵ + 3.00 = 5.70
  ok('طلبٌ جديد بعد الخصم ⟵ الخصم باقٍ: 2.50 + 0.20 + 3.00 = 5.70', c15?.grandTotal === 5.7 && c15?.venueDiscount === 2, JSON.stringify(c15 && { g: c15.grandTotal, v: c15.venueDiscount }));
  r = await api(vURL(`/api/venue/invoices/${act15.id}/${gV.id}/pay`), { method: 'POST', headers: A, body: JSON.stringify({ expectedTotal: 5.7 }) });
  const [p15] = await q(sql`SELECT is_paid, venue_discount, grand_total, game_fee_amount FROM order_invoices WHERE activity_id = ${act15.id} AND player_id = ${gV.id}`);
  ok('التحصيل يجمّد الخصم والمبلغ، والدخوليّة كاملة (حصّة النادي لا تتأثّر)', r.body?.success === true && p15?.is_paid === true && p15?.venue_discount === '2.00' && p15?.grand_total === '5.70' && p15?.game_fee_amount === '3.00', JSON.stringify(p15));
  // 🏷️ (2026-12-11) الخصم يتحمّله المكان ⟵ يُطرح من حصّته، فيبقى المحصَّل = المكان + النادي
  const t15 = (await api(vURL(`/api/venue/money/night?activityId=${act15.id}`), { headers: A })).body?.totals;
  ok('حساب الليلة: المكان 4.50 − 2.00 + خدمة 0.20 = 2.70، النادي 3، والمحصَّل 5.70 = مجموعهما', t15?.venue === 2.7 && t15?.club === 3 && t15?.collected === 5.7 && t15?.venueDiscount === 2, JSON.stringify(t15 && { v: t15.venue, c: t15.club, col: t15.collected, d: t15.venueDiscount }));
  r = await disc(1, 'بعد التحصيل');
  ok('لا خصم على فاتورةٍ محصَّلة', r.status === 400 || r.status === 409, JSON.stringify({ s: r.status, e: r.body?.error }));
  r = await api(vURL(`/api/venue/invoices/unpay/${(await q(sql`SELECT id FROM order_invoices WHERE activity_id = ${act15.id} AND player_id = ${gV.id}`))[0].id}`), { method: 'POST', headers: A });
  r = await disc(0);
  c15 = (await L15()).find(c => c.playerId === gV.id && c.kind === 'open');
  ok('إعادة فتحها ثمّ خصم 0 ⟵ يلغي الخصم: 4.50 + 0.36 + 3.00 = 7.86', c15?.grandTotal === 7.86 && c15?.venueDiscount === 0, JSON.stringify(c15 && { g: c15.grandTotal, v: c15.venueDiscount, err: r.body?.error }));
  await q(sql`UPDATE locations SET auto_water = ${locSaved15.aw === true}, min_charge_enabled = ${locSaved15.en === true}, minimum_charge = ${locSaved15.val}, service_rate = ${locSaved15.sr} WHERE id = ${LOC_TEST}`);

  // ══ ١٦ · خصم التكملة المدفوعة + تحديث واتساب مع كلّ تغيير (قرار المالك 2026-12-11) ══
  section('١٦ · خصم التكملة المدفوعة وتحديث واتساب');
  {
  const [locSaved16] = await q(sql`SELECT auto_water AS aw, min_charge_enabled AS en, minimum_charge AS val, service_rate AS sr FROM locations WHERE id = ${LOC_TEST}`);
  await q(sql`UPDATE locations SET auto_water = false, min_charge_enabled = true, minimum_charge = 2.00, service_rate = 8 WHERE id = ${LOC_TEST}`);
  const [act16] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
    VALUES (${E2E_TAG + ' min credit'}, NOW(), 3.00, 'planned', ${LOC_TEST}, true, true) RETURNING id`);
  const gA = await mkP('0700000985', 'دفع الحدّ ثمّ طلب');
  const gB = await mkP('0700000984', 'تكملته دين');
  const gC = await mkP('0700000983', 'أُسقط حدّه بعد الدفع');
  const gD = await mkP('0700000982', 'تحديث واتساب');
  for (const g of [gA, gB, gC, gD]) {
    await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
      VALUES (${act16.id}, ${g.name}, '', 1, ${g.id}, 'e2e', false, false)`);
  }
  const [sess16] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id)
    VALUES ('E2E16C', ${E2E_TAG + ' room16'}, ${act16.id}) RETURNING id`);
  const [m16] = await q(sql`INSERT INTO matches (session_id, room_id, room_code, game_name, player_count)
    VALUES (${sess16.id}, 'e2e-room16', 'E2E16C', ${E2E_TAG + ' game16'}, 4) RETURNING id`);
  await q(sql`INSERT INTO match_players (match_id, player_id, physical_id, player_name, role)
    VALUES (${m16.id}, ${gA.id}, 1, ${gA.name}, 'citizen'), (${m16.id}, ${gB.id}, 2, ${gB.name}, 'citizen'),
           (${m16.id}, ${gC.id}, 3, ${gC.name}, 'citizen'), (${m16.id}, ${gD.id}, 4, ${gD.name}, 'mafia')`);
  const tokOf = (g: any, ph: string) => ({ Authorization: `Bearer ${generatePlayerToken({ playerId: g.id, phone: ph, name: g.name })}`, 'Content-Type': 'application/json' });
  const HA = tokOf(gA, '0700000985'), HB = tokOf(gB, '0700000984'), HC = tokOf(gC, '0700000983'), HD = tokOf(gD, '0700000982');
  const order16 = (h: any, qty: number) => api('/api/fnb/orders', { method: 'POST', headers: h, body: JSON.stringify({ activityId: act16.id, items: [{ menuItemId: tea.id, quantity: qty }] }) });
  const L16 = async () => ((await api(vURL(`/api/venue/invoices/candidates?activityId=${act16.id}`), { headers: A })).body?.candidates ?? []) as any[];
  const open16 = async (g: any) => (await L16()).find(c => c.playerId === g.id && c.kind === 'open');
  const pay16 = (g: any, expectedTotal: number) => api(vURL(`/api/venue/invoices/${act16.id}/${g.id}/pay`), { method: 'POST', headers: A, body: JSON.stringify({ expectedTotal }) });

  // A: لعب بلا طلب ⟵ يدفع دخوليّة 3 + تكملة 2 = 5
  let c16 = await open16(gA);
  ok('A قبل الطلب: تكملة 2 + دخوليّة 3 = 5', c16?.minTopup === 2 && c16?.grandTotal === 5, JSON.stringify(c16 && { t: c16.minTopup, g: c16.grandTotal }));
  r = await pay16(gA, 5);
  ok('A يدفع 5.00', r.body?.success === true, JSON.stringify(r.body).slice(0, 160));
  // ثمّ يطلب شايين 3.00 ⟵ الحدّ مغطّى، والتكملة المدفوعة 2 تنخصم: 3.00 − 2.00 + خدمة 0.24 = 1.24
  r = await order16(HA, 2);
  ok('A يطلب شايين بعد الدفع', r.body?.success === true, JSON.stringify(r.body).slice(0, 120));
  c16 = await open16(gA);
  ok('A الدفتر: ينخصم 2.00 ⟵ المطلوب 1.24', c16?.minCredit === 2 && c16?.minTopup === 0 && c16?.grandTotal === 1.24, JSON.stringify(c16 && { c: c16.minCredit, t: c16.minTopup, g: c16.grandTotal }));
  r = await api(vURL(`/api/venue/invoices/${act16.id}/${gA.id}`), { headers: A });
  ok('A الفاتورة الحيّة: نفس الخصم والمبلغ', r.body?.invoice?.minCredit === 2 && r.body?.invoice?.grandTotal === 1.24, JSON.stringify(r.body?.invoice && { c: r.body.invoice.minCredit, g: r.body.invoice.grandTotal }));
  r = await pay16(gA, 1.24);
  const inv16a = await q(sql`SELECT min_credit, grand_total FROM order_invoices WHERE activity_id = ${act16.id} AND player_id = ${gA.id} AND is_paid ORDER BY id`);
  ok('A التحصيل يجمّد الخصم: 2.00 على الفاتورة الثانية بمبلغ 1.24', r.body?.success === true && inv16a.length === 2 && inv16a[1]?.min_credit === '2.00' && inv16a[1]?.grand_total === '1.24', JSON.stringify(inv16a));
  const snapA = await api(vURL(`/api/venue/invoices/${act16.id}/${gA.id}?invoiceId=${(await q(sql`SELECT id FROM order_invoices WHERE activity_id = ${act16.id} AND player_id = ${gA.id} AND is_paid ORDER BY id DESC LIMIT 1`))[0].id}`), { headers: A });
  ok('A لقطة المحصَّلة تعيد الخصم نفسه', snapA.body?.invoice?.minCredit === 2, JSON.stringify(snapA.body?.invoice && { c: snapA.body.invoice.minCredit, g: snapA.body.invoice.grandTotal }));
  r = await order16(HA, 1);
  c16 = await open16(gA);
  ok('A طلب ثالث: لا خصم ثانٍ ⟵ 1.50 + 0.12 = 1.62', c16?.minCredit === 0 && c16?.grandTotal === 1.62, JSON.stringify(c16 && { c: c16.minCredit, g: c16.grandTotal }));
  const money16 = await api(vURL(`/api/venue/money/night?activityId=${act16.id}`), { headers: A });
  const t16 = money16.body?.totals;
  ok('حساب الليلة: التكملة صافية بعد الخصم (0)، والمحصَّل 6.24 = مكان 3.24 + نادي 3', t16?.topup === 0 && t16?.venue === 3.24 && t16?.collected === 6.24 && t16?.club === 3, JSON.stringify(t16 && { t: t16.topup, v: t16.venue, c: t16.collected, cl: t16.club }));

  // B: تكملته سُجّلت «دين» (لم تُحصَّل) ⟵ لا تُخصم من طلبه اللاحق
  r = await api(vURL(`/api/venue/invoices/${act16.id}/${gB.id}/writeoff`), { method: 'POST', headers: A, body: JSON.stringify({ kind: 'debt', reason: 'غادر قبل الحساب', expectedTotal: 5 }) });
  ok('B تُسجَّل دَيناً', r.body?.success === true, JSON.stringify(r.body).slice(0, 160));
  r = await order16(HB, 2);
  c16 = await open16(gB);
  ok('B الدين لا يصير خصماً ⟵ 3.00 + 0.24 = 3.24', c16?.minCredit === 0 && c16?.grandTotal === 3.24, JSON.stringify(c16 && { c: c16.minCredit, g: c16.grandTotal }));

  // C: دفع 5 ثمّ أُسقط عنه الحدّ ⟵ التكملة كلّها زائدة، تنخصم من طلبه بسقف قيمته
  r = await pay16(gC, 5);
  r = await api(vURL(`/api/venue/invoices/${act16.id}/${gC.id}/waive-min`), { method: 'POST', headers: A, body: JSON.stringify({ reason: 'زبون دائم' }) });
  ok('C يُسقط حدّه بعد الدفع', r.body?.success === true, JSON.stringify(r.body).slice(0, 160));
  r = await order16(HC, 1);
  c16 = await open16(gC);
  ok('C طلب 1.50 ⟵ ينخصم 1.50 (لا أكثر) ⟵ يبقى خدمة 0.12', c16?.minCredit === 1.5 && c16?.grandTotal === 0.12, JSON.stringify(c16 && { c: c16.minCredit, g: c16.grandTotal }));

  // D: واتساب يُحدَّث فقط لمن وصلته فاتورة الليلة
  const jobsD = async () => (await q(sql`SELECT id, kind, status FROM invoice_wa_jobs WHERE activity_id = ${act16.id} AND player_id = ${gD.id} ORDER BY id`)) as any[];
  r = await order16(HD, 1);
  const oD = r.body?.order?.id;
  r = await api(vURL(`/api/venue/orders/${oD}/status`), { method: 'PUT', headers: A, body: JSON.stringify({ status: 'cancelled' }) });
  await new Promise(res => setTimeout(res, 400));
  ok('D إلغاء طلب لمن لم تصله فاتورة ⟵ لا رسالة', r.body?.success === true && (await jobsD()).length === 0, JSON.stringify(await jobsD()));
  await q(sql`INSERT INTO invoice_wa_jobs (location_id, activity_id, player_id, kind, due_at, status, reason)
    VALUES (${LOC_TEST}, ${act16.id}, ${gD.id}, 'open', NOW(), 'sent', ${E2E_TAG})`);
  r = await order16(HD, 2);
  r = await api(vURL(`/api/venue/invoices/${act16.id}/${gD.id}/venue-discount`), { method: 'POST', headers: A, body: JSON.stringify({ amount: 0.5, reason: 'فحص التحديث' }) });
  await new Promise(res => setTimeout(res, 400));
  const jd = await jobsD();
  ok('D خصمٌ بعد فاتورةٍ مُرسلة ⟵ تحديثٌ واحد على واتساب', r.body?.success === true && jd.filter(j => j.kind === 'open' && j.status !== 'sent').length === 1, JSON.stringify(jd));

  await q(sql`UPDATE locations SET auto_water = ${locSaved16.aw === true}, min_charge_enabled = ${locSaved16.en === true}, minimum_charge = ${locSaved16.val}, service_rate = ${locSaved16.sr} WHERE id = ${LOC_TEST}`);
  }

  // ══ ٨ · الخلاصة والتنظيف ══
  section('النتيجة');
  console.log(`\n  ✅ نجح: ${pass}   ❌ فشل: ${fail}`);
  if (failures.length) { console.log('  الإخفاقات:'); failures.forEach(f => console.log(`   • ${f}`)); }

  await cleanup();
  if (String(savedSrc) !== '8') {
    await q(sql`UPDATE locations SET menu_source_location_id = ${savedSrc} WHERE id = ${LOC_TEST}`);
    console.log(`  📌 أُعيد مصدر الاستعارة إلى ${savedSrc ?? '—'}`);
  }
  console.log('  🧹 نُظّفت كلّ بيانات الفحص');
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('💥', e); process.exit(2); });
