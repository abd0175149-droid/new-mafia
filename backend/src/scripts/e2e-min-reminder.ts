/**
 * 🧪 تذكير حدّ الطلب (المرحلة ٢ من تنبيهات المكان، 2026-12-11) — يعمل على الخادم داخل الحاوية:
 *    docker exec -w /app mafia-prod-backend-1 npx tsx src/scripts/e2e-min-reminder.ts
 *
 * على موقع الاختبار #3 (يعمل والمفتاح مطفأ): غرفةٌ حيّة بثلاثة لاعبين لعبوا، حدّ 2.00.
 *   ١ · اللوحة: من عليه تكملة يظهر، ومن طلب يُكتب في «لا يصلهم»
 *   ٢ · الإرسال: ثلاثُ مرّاتٍ لنفس اللاعب ⟵ الثالثة تُرفض
 *   ٣ · اللاعب يقرأ تذكيره بنصّه، ثمّ يظهر ويُقرأ ⟵ الحالة في الكونسول
 *   ٤ · من طلب قبل أن يراه ⟵ يُلغى وحده
 *   ٥ · الكاشير يرى الدليل، والفاتورة تحمل ساعة الظهور
 *   ٦ · مكانٌ حقيقيّ والمفتاح مطفأ ⟵ لا تذكير
 * يُنظّف كلّ ما أنشأه ويعيد إعدادات الموقع.
 */
import { sql } from 'drizzle-orm';
import { connectDB, getDB } from '../config/db.js';
import { generatePlayerToken } from '../middleware/player-auth.middleware.js';
import { generateToken } from '../middleware/auth.js';

const BASE = 'http://localhost:4000';
const LOC = 3;
const TAG = 'E2E-MIN-REMINDER';
const PH = ['0700000971', '0700000972', '0700000973'];

let pass = 0, fail = 0;
function ok(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name}${extra ? ` — ${extra}` : ''}`); }
}
function section(t: string) { console.log(`\n═══ ${t} ═══`); }

async function main() {
  await connectDB();
  const db = getDB()!;
  const q = async (s: any) => (await db.execute(s)).rows as any[];

  async function cleanup() {
    const acts = await q(sql`SELECT id FROM activities WHERE name LIKE ${'%' + TAG + '%'}`);
    for (const a of acts) {
      await q(sql`DELETE FROM venue_alerts WHERE activity_id = ${a.id}`).catch(() => {});
      await q(sql`DELETE FROM invoice_wa_jobs WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM order_invoices WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE activity_id = ${a.id})`);
      await q(sql`DELETE FROM orders WHERE activity_id = ${a.id}`);
      await q(sql`DELETE FROM match_participants WHERE activity_id = ${a.id}`);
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
    await q(sql`DELETE FROM players WHERE phone IN (${PH[0]}, ${PH[1]}, ${PH[2]})`);
  }
  await cleanup();

  const [saved] = await q(sql`SELECT min_charge_enabled AS en, minimum_charge AS val, auto_water AS aw, service_rate AS sr FROM locations WHERE id = ${LOC}`);
  try {
    await q(sql`UPDATE locations SET min_charge_enabled = true, minimum_charge = 2.00, auto_water = false, service_rate = 0 WHERE id = ${LOC}`);
    const [adminRow] = await q(sql`SELECT id, username, display_name FROM staff WHERE role='admin' ORDER BY id LIMIT 1`);
    const A = { Authorization: `Bearer ${generateToken({ id: adminRow.id, username: adminRow.username, role: 'admin', displayName: adminRow.display_name })}`, 'Content-Type': 'application/json' };
    const api = async (path: string, init?: any) => {
      const r = await fetch(BASE + path, init); let body: any = null; try { body = await r.json(); } catch { /* */ }
      return { status: r.status, body };
    };
    const vURL = (p: string) => `${p}${p.includes('?') ? '&' : '?'}locationId=${LOC}`;

    // ── التجهيز: فعاليّة + غرفة حيّة + ثلاثة لاعبين لعبوا ──
    section('التجهيز');
    const [act] = await q(sql`INSERT INTO activities (name, date, base_price, status, location_id, menu_ordering_enabled, add_game_fee_to_bill)
      VALUES (${TAG + ' night'}, NOW(), 3.00, 'planned', ${LOC}, true, false) RETURNING id`);
    const names = ['سامر فحص', 'لين فحص', 'يزن فحص'];
    const P: any[] = [];
    for (let i = 0; i < 3; i++) {
      const [p] = await q(sql`INSERT INTO players (phone, name, password_hash) VALUES (${PH[i]}, ${names[i]}, 'x') RETURNING id, name, phone`);
      const [bk] = await q(sql`INSERT INTO bookings (activity_id, name, phone, count, player_id, created_by, is_paid, is_free)
        VALUES (${act.id}, ${p.name}, ${p.phone}, 1, ${p.id}, 'e2e', true, false) RETURNING id`);
      P.push({ ...p, bk: bk.id, H: { Authorization: `Bearer ${generatePlayerToken({ playerId: p.id, phone: p.phone, name: p.name })}`, 'Content-Type': 'application/json' } });
    }
    const [sess] = await q(sql`INSERT INTO sessions (session_code, session_name, activity_id, status)
      VALUES ('E2EMR1', ${TAG + ' room'}, ${act.id}, 'active') RETURNING id`);
    const seats = [4, 7, 12];
    for (let i = 0; i < 3; i++) {
      await q(sql`INSERT INTO session_players (session_id, player_id, physical_id, player_name) VALUES (${sess.id}, ${P[i].id}, ${seats[i]}, ${P[i].name})`);
    }
    const [m] = await q(sql`INSERT INTO matches (session_id, room_id, room_code, game_name, player_count)
      VALUES (${sess.id}, 'e2e-mr', 'E2EMR1', ${TAG + ' game'}, 3) RETURNING id`);
    for (let i = 0; i < 3; i++) {
      await q(sql`INSERT INTO match_players (match_id, player_id, physical_id, player_name, role) VALUES (${m.id}, ${P[i].id}, ${seats[i]}, ${P[i].name}, 'citizen')`);
    }
    const addOrder = async (pid: number, name: string, item: string, price: number) => {
      const bkId = P.find(x => x.id === pid).bk;
      const [o] = await q(sql`INSERT INTO orders (activity_id, location_id, player_id, player_name, booking_id, status, total)
        VALUES (${act.id}, ${LOC}, ${pid}, ${name}, ${bkId}, 'delivered', ${price.toFixed(2)}) RETURNING id`);
      await q(sql`INSERT INTO order_items (order_id, name_snapshot, unit_price_snapshot, quantity) VALUES (${o.id}, ${item}, ${price.toFixed(2)}, 1)`);
      return o.id;
    };
    // يزن طلب بدينارين ⟵ غطّى حدّه
    await addOrder(P[2].id, P[2].name, 'شاي', 2);
    ok('التجهيز', true, `فعاليّة #${act.id}`);

    // ══ ١ · اللوحة ══
    section('١ · لوحة التذكير');
    let r = await api(vURL('/api/venue/min-reminders'), { headers: A });
    const room = (r.body?.rooms || []).find((x: any) => x.activityId === act.id);
    ok('اللوحة تعمل على موقع الاختبار', r.body?.success === true && r.body?.enabled === true, JSON.stringify(r.body).slice(0, 200));
    ok('عليهما تكملة: سامر ولين', !!room && room.targets.length === 2 && room.targets.every((t: any) => [P[0].id, P[1].id].includes(t.playerId)), JSON.stringify(room?.targets));
    ok('الحدّ 2 والباقي 2.00 لكلٍّ منهما', !!room && room.minimum === 2 && room.targets.every((t: any) => t.remaining === 2 && t.ordered === 0));
    ok('الحالة الأولى «ما طلب شي»', !!room && room.targets.every((t: any) => t.status === 'ما طلب شي' && t.sends === 0 && t.canSend === true));
    ok('يزن في «لا يصلهم» لأنّه طلب', !!room && room.excluded.some((x: any) => x.seat === 12 && x.why === 'طلب'), JSON.stringify(room?.excluded));

    // ══ ٢ · الإرسال ومرّتان كحدٍّ أقصى ══
    section('٢ · الإرسال');
    const send = (ids: number[]) => api(vURL('/api/venue/min-reminders'), { method: 'POST', headers: A, body: JSON.stringify({ activityId: act.id, playerIds: ids }) });
    r = await send([P[0].id, P[1].id]);
    ok('أُرسل لاثنين', r.body?.success === true && r.body?.sent?.length === 2, JSON.stringify(r.body));
    r = await send([P[2].id]);
    ok('من طلب ⟵ لا يُرسل له', r.body?.sent?.length === 0 && r.body?.skipped?.[0]?.reason === 'ما عليه تكملة', JSON.stringify(r.body));
    r = await send([P[0].id]);
    ok('الثانية لسامر تُقبل', r.body?.sent?.length === 1, JSON.stringify(r.body));
    r = await send([P[0].id]);
    ok('الثالثة لسامر تُرفض «أُرسل مرّتين»', r.body?.sent?.length === 0 && r.body?.skipped?.[0]?.reason === 'أُرسل مرّتين', JSON.stringify(r.body));
    r = await api(vURL('/api/venue/min-reminders'), { headers: A });
    const samer = (r.body?.rooms || []).find((x: any) => x.activityId === act.id)?.targets.find((t: any) => t.playerId === P[0].id);
    ok('سامر في اللوحة: أُرسل مرّتين ولا يُختار', samer?.sends === 2 && samer?.canSend === false, JSON.stringify(samer));
    ok('حالته «أُرسل … · التطبيق مغلق» (لا هاتف متّصل)', /^أُرسل \d\d:\d\d · التطبيق مغلق$/.test(samer?.status || ''), samer?.status);

    // ══ ٣ · اللاعب يقرأ تذكيره ══
    section('٣ · عند اللاعب');
    r = await api('/api/fnb/alerts/pending', { headers: P[0].H });
    const al = r.body?.alert;
    ok('سامر: تذكيرٌ منتظر بنصّه', r.body?.success === true && !!al?.id && al.copy?.title === 'الدينارين محسوبين… خلّيهم بإشي بتحبّه', JSON.stringify(r.body).slice(0, 300));
    ok('…«ما طلبت إشي» و«اطلب بـ2.00»', !!al && al.copy.body.includes('ما طلبت إشي') && al.copy.rule.startsWith('اطلب بـ2.00'), al?.copy?.rule);
    ok('…ووصله وهو برّا التطبيق', !!al && /^وصلتك الساعة \d\d:\d\d وإنت برّا التطبيق$/.test(al.copy.back || ''), al?.copy?.back);
    r = await api(`/api/fnb/alerts/${al?.id}/shown`, { method: 'POST', headers: P[0].H });
    ok('ظهر على شاشته', r.body?.success === true, JSON.stringify(r.body));
    r = await api(`/api/fnb/alerts/${al?.id}/shown`, { method: 'POST', headers: P[1].H });
    ok('لاعبٌ آخر لا يعلّم تذكير غيره', r.status === 404, JSON.stringify({ s: r.status }));
    r = await api(vURL('/api/venue/min-reminders'), { headers: A });
    let t0 = (r.body?.rooms || []).find((x: any) => x.activityId === act.id)?.targets.find((t: any) => t.playerId === P[0].id);
    ok('الكونسول: «ظاهر على شاشته منذ …»', /^ظاهر على شاشته منذ \d\d:\d\d$/.test(t0?.status || ''), t0?.status);
    r = await api(`/api/fnb/alerts/${al?.id}/ack`, { method: 'POST', headers: P[0].H, body: JSON.stringify({ action: 'ok' }) });
    ok('ضغط «تمام»', r.body?.success === true, JSON.stringify(r.body));
    r = await api('/api/fnb/alerts/pending', { headers: P[0].H });
    ok('لا تذكير بعد القراءة', r.body?.success === true && r.body?.alert === null, JSON.stringify(r.body).slice(0, 120));
    r = await api(vURL('/api/venue/min-reminders'), { headers: A });
    t0 = (r.body?.rooms || []).find((x: any) => x.activityId === act.id)?.targets.find((t: any) => t.playerId === P[0].id);
    ok('الكونسول: «قرأه … · ما طلب شي»', /^قرأه \d\d:\d\d · ما طلب شي$/.test(t0?.status || ''), t0?.status);

    // ══ ٤ · طلب قبل أن يراه ⟵ يُلغى وحده ══
    section('٤ · الإلغاء الذاتيّ');
    await addOrder(P[1].id, P[1].name, 'قهوة', 1);
    r = await api('/api/fnb/alerts/pending', { headers: P[1].H });
    ok('لين طلبت 1.00: التذكير يذكر الباقي فقط', r.body?.alert?.copy?.rule?.startsWith('كمّل بـ1.00') === true && r.body.alert.copy.body.includes('لحدّ هسّا 1.00'), JSON.stringify(r.body?.alert?.copy));
    await addOrder(P[1].id, P[1].name, 'عصير', 1.5);
    r = await api('/api/fnb/alerts/pending', { headers: P[1].H });
    ok('ثمّ غطّت حدّها ⟵ لا تذكير', r.body?.alert === null, JSON.stringify(r.body).slice(0, 160));
    const [lr] = await q(sql`SELECT cancelled_at, cancel_reason, shown_at FROM venue_alerts WHERE activity_id = ${act.id} AND player_id = ${P[1].id}`);
    ok('…وأُلغي تذكيرها بسبب «طلب» قبل أن يظهر', !!lr?.cancelled_at && lr.cancel_reason === 'طلب' && lr.shown_at === null, JSON.stringify(lr));
    r = await api('/api/fnb/min-status', { headers: P[1].H });
    ok('شريط المنيو للين: «غطّيت حدّ الطلب الليلة»', r.body?.active === true && r.body?.text === 'غطّيت حدّ الطلب الليلة', JSON.stringify(r.body));
    r = await api('/api/fnb/min-status', { headers: P[0].H });
    ok('شريط المنيو لسامر: «حدّ الطلب الليلة 2 · طلبت 0.00»', r.body?.text === 'حدّ الطلب الليلة 2 · طلبت 0.00', JSON.stringify(r.body));

    // ══ ٥ · الكاشير والفاتورة ══
    section('٥ · الكاشير والفاتورة');
    r = await api(vURL(`/api/venue/invoices/candidates?activityId=${act.id}`), { headers: A });
    const cs = (r.body?.candidates || []).find((c: any) => c.playerId === P[0].id && c.kind === 'open');
    ok('الكاشير يرى «ذُكّر … · قرأه …» تحت تكملة سامر', /^ذُكّر \d\d:\d\d · قرأه \d\d:\d\d$/.test(cs?.reminderProof || ''), JSON.stringify(cs && { p: cs.reminderProof, t: cs.minTopup }));
    const { buildInvoiceData } = await import('../services/fnb-invoice.service.js');
    const d: any = await buildInvoiceData(db, LOC, act.id, P[0].id);
    ok('فاتورة سامر تحمل ساعة ظهور التذكير', !('error' in d) && d.reminderShownAt instanceof Date && d.minTopup === 2, JSON.stringify({ s: d.reminderShownAt, t: d.minTopup }));
    const { openCaption } = await import('../services/invoice-wa.service.js');
    const cap = openCaption('auto', d, 99);
    ok('رسالة واتساب: «وصلك تذكير بحدّ الطلب الساعة …»', /وصلك تذكير بحدّ الطلب الساعة \d\d:\d\d/.test(cap), cap);
    const dl: any = await buildInvoiceData(db, LOC, act.id, P[1].id);
    ok('لين غطّت حدّها ⟵ لا سطر تذكير', !('error' in dl) && !dl.reminderShownAt, JSON.stringify({ s: dl.reminderShownAt, t: dl.minTopup }));

    // ══ ٦ · المفتاح ══
    section('٦ · المفتاح');
    const VA = await import('../services/venue-alerts.service.js');
    const [flagRow] = await q(sql`SELECT value FROM wa_runtime_flags WHERE key = 'venue_min_reminder'`);
    if (flagRow?.value?.enabled === true || (flagRow?.value?.locations || []).includes(21)) {
      ok('المفتاح مشغَّل على الخادم — فحص الإطفاء متروك', true);
    } else {
      ok('مكانٌ حقيقيّ والمفتاح مطفأ ⟵ لا تذكير', (await VA.reminderActiveFor(21)) === false);
    }
    ok('موقع الاختبار يعمل والمفتاح مطفأ', (await VA.reminderActiveFor(LOC)) === true);
  } finally {
    await q(sql`UPDATE locations SET min_charge_enabled = ${saved.en === true}, minimum_charge = ${saved.val}, auto_water = ${saved.aw === true}, service_rate = ${saved.sr} WHERE id = ${LOC}`);
    await cleanup();
    console.log('  🧹 نُظّفت بيانات الفحص وأُعيدت إعدادات الموقع');
  }
  console.log(`\n  ✅ نجح: ${pass}   ❌ فشل: ${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('💥', e); process.exit(1); });
