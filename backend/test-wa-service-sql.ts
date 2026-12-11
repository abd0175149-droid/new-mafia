// ══════════════════════════════════════════════════════
// 🧪 العيلة ق٨ — استعلام «رسائل الخدمات» على Postgres حقيقيّ (قاعدة مؤقّتة، لا قاعدة الإنتاج)
//   docker run -d --rm --name mafia-svc-test -e POSTGRES_PASSWORD=t -e POSTGRES_DB=svc -p 127.0.0.1:55917:5432 postgres:16-alpine
//   TEST_PG_URL=postgres://postgres:t@127.0.0.1:55917/svc npx tsx test-wa-service-sql.ts
// بلا TEST_PG_URL يتخطّى بهدوء. يبني الجداول الدنيا، يزرع رسائل تغطّي كلّ حالة، ويتحقّق من الملخّص والفلاتر.
// ══════════════════════════════════════════════════════

import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

let pass = 0, fail = 0;
function ok(cond: boolean, name: string, extra = '') {
  if (cond) { pass++; } else { fail++; console.log('  ✗', name, extra); }
}

(async () => {
  const url = process.env.TEST_PG_URL;
  if (!url) { console.log('⏭️  TEST_PG_URL غير مضبوط — تخطٍّ'); process.exit(0); }
  const pool = new pg.Pool({ connectionString: url });
  const db = drizzle(pool);
  const { loadServiceMessages } = await import('./src/routes/wa-service.routes.js');
  const PR = await import('./src/services/push-receipts.service.js');

  await pool.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await pool.query(`
    CREATE TABLE activities (id INT PRIMARY KEY, name TEXT, date TIMESTAMP);
    CREATE TABLE wa_conversations (id INT PRIMARY KEY, phone TEXT, display_name TEXT, player_id INT);
    CREATE TABLE reservations (id INT PRIMARY KEY, activity_id INT);
    CREATE TABLE reservation_confirm_jobs (id INT PRIMARY KEY, activity_id INT);
    CREATE TABLE wa_messages (id SERIAL PRIMARY KEY, conversation_id INT NOT NULL, wamid TEXT, channel VARCHAR(8) DEFAULT 'cloud' NOT NULL,
      direction VARCHAR(3) NOT NULL, source VARCHAR(16) NOT NULL, msg_type VARCHAR(20) DEFAULT 'text', body TEXT DEFAULT '',
      payload JSONB DEFAULT '{}', status VARCHAR(16) DEFAULT '', error_message TEXT DEFAULT '', staff_id INT, line_id INT,
      kind VARCHAR(24) DEFAULT '' NOT NULL, created_at TIMESTAMP DEFAULT NOW() NOT NULL, deleted_at TIMESTAMP, deleted_by TEXT);
    CREATE TABLE wa_outbox (message_id INT PRIMARY KEY, lane VARCHAR(8) NOT NULL, priority SMALLINT DEFAULT 5, not_before TIMESTAMP DEFAULT NOW(),
      attempts INT DEFAULT 0, lease_until TIMESTAMP, last_error TEXT DEFAULT '', content JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMP DEFAULT NOW(), line_id INT, cold BOOLEAN DEFAULT FALSE);
    CREATE INDEX idx_wa_messages_out_kind_time ON wa_messages(created_at DESC) WHERE direction = 'out' AND kind <> '';
    INSERT INTO activities VALUES (1, 'ليلة الخميس', NOW() + INTERVAL '3 hours'), (2, 'ليلة الجمعة', NOW() + INTERVAL '1 day');
    INSERT INTO wa_conversations VALUES (1, '0791111111', 'سامي', 7), (2, '0782222222', 'ريم', NULL);
    INSERT INTO reservations VALUES (10, 1);
    INSERT INTO reservation_confirm_jobs VALUES (5, 2);
  `);
  await PR.ensurePushReceipts(db);
  await PR.ensurePushReceipts(db); // مرّتان: الإقلاع يكرّرها
  const msg = async (o: Record<string, any>) => {
    const r = await pool.query(`INSERT INTO wa_messages (conversation_id, channel, direction, source, body, payload, status, error_message, line_id, kind, created_at, deleted_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, NOW() - make_interval(hours => $11), $12) RETURNING id`,
      [o.conv ?? 1, o.channel ?? 'web', o.dir ?? 'out', o.source ?? 'system', o.body ?? 'نصّ', JSON.stringify(o.payload ?? {}),
        o.status ?? 'sent', o.error ?? '', o.line ?? 2, o.kind, o.ago ?? 1, o.deleted ? new Date() : null]);
    return Number(r.rows[0].id);
  };
  await msg({ kind: 'res_confirm', status: 'read', payload: { kind: 'res_confirm', resConfirmJob: 5 }, conv: 2 });      // ليلة الجمعة · قُرئت
  await msg({ kind: 'reminder', status: 'delivered', payload: { reservationId: 10 } });                                 // الخميس · وصلت
  const q3 = await msg({ kind: 'cancel_notice', status: 'queued', payload: { cancelNotice: 1 } });                     // الخميس · طابور
  await pool.query(`INSERT INTO wa_outbox (message_id, lane, not_before, attempts) VALUES ($1, 'timely', NOW() + INTERVAL '5 minutes', 1)`, [q3]);
  await msg({ kind: 'invoice', status: 'failed', error: 'لم تصل: لا رقم يصل اللاعب', payload: { undelivered: true }, line: null }); // لم تصل
  await msg({ kind: 'arrival', channel: 'push', status: 'sent', payload: { arrivalLateReminder: 1, push: { notificationId: 900 } }, line: null });   // الخميس · إشعار
  await msg({ kind: 'reward', status: 'failed', error: 'انقطع' });                                                      // فشلت
  await msg({ kind: 'bot', status: 'read' });                                                                            // ليس خدمة
  await msg({ kind: 'reminder', status: 'delivered', ago: 72 });                                                         // خارج اليوم
  await msg({ kind: 'reminder', dir: 'in', status: '' });                                                                // وارد
  await msg({ kind: 'cliq', status: 'sent', payload: { activityId: 'abc' }, conv: 2 });                                  // معرّف غير رقميّ
  await msg({ kind: 'res_confirm', status: 'sent', deleted: true });                                                     // محذوفة
  await msg({ kind: 'system_ack', status: '', channel: 'cloud', line: null });                                           // خرجت

  console.log('— الملخّص');
  const all: any = await loadServiceMessages(db, { hours: '24' });
  ok(all.totals.total === 8, 'ثماني رسائل خدمة في اليوم', JSON.stringify(all.totals));
  ok(all.totals.read === 1 && all.totals.delivered === 1 && all.totals.queued === 1, 'قُرئت/وصلت/طابور');
  ok(all.totals.undelivered === 1 && all.totals.failed === 1 && all.totals.push === 1, 'لم تصل/فشلت/إشعار منفصلة');
  ok(all.totals.sent === 2, 'خرجت (بلا حالة وsent)', String(all.totals.sent));
  ok(!all.byKind.find((k: any) => k.kind === 'bot'), 'البوت ليس في رسائل الخدمات');
  const rem = all.byKind.find((k: any) => k.kind === 'reminder');
  ok(rem?.total === 1 && rem?.ar === 'تذكير قبل اللعبة', 'التذكير بعنوانه، والقديم خارج النافذة');
  ok(all.activities.length === 2, 'فعاليّتان', JSON.stringify(all.activities));
  const thu = all.activities.find((a: any) => a.id === 1);
  ok(thu?.total === 3 && thu?.bad === 0, 'الخميس: تذكير + إلغاء + إشعار، بلا فشل', JSON.stringify(thu));
  ok(all.activities.find((a: any) => a.id === 2)?.total === 1, 'الجمعة عبر مهمّة التثبيت');

  console.log('— الصفوف');
  ok(all.rows.length === 8 && !all.truncated, 'ثمانية صفوف');
  const queued = all.rows.find((r: any) => r.bucket === 'queued');
  ok(!!queued?.dueAt && queued.attempts === 1 && queued.activityName === 'ليلة الخميس', 'الطابور: موعد الخروج والمحاولة والفعاليّة');
  const und = all.rows.find((r: any) => r.bucket === 'undelivered');
  ok(und?.error.startsWith('لم تصل') && und.kind === 'invoice' && und.activityId === null, 'لم تصل: سببها ونوعها');
  ok(all.rows.find((r: any) => r.kind === 'cliq')?.activityId === null, 'معرّف غير رقميّ لا يكسر الاستعلام');
  ok(all.rows.find((r: any) => r.kind === 'res_confirm')?.name === 'ريم', 'الاسم من المحادثة');
  ok(all.rows[0].at >= all.rows[all.rows.length - 1].at, 'الأحدث أوّلاً');

  console.log('— الفلاتر');
  const f1: any = await loadServiceMessages(db, { hours: '24', status: 'undelivered' });
  ok(f1.rows.length === 1 && f1.totals.total === 8, 'فلتر الحالة يضيّق الصفوف لا الملخّص');
  const f2: any = await loadServiceMessages(db, { hours: '24', kind: 'reminder' });
  ok(f2.rows.length === 1 && f2.rows[0].kind === 'reminder', 'فلتر النوع');
  const f3: any = await loadServiceMessages(db, { hours: '24', activityId: '1' });
  ok(f3.rows.length === 3 && f3.rows.every((r: any) => r.activityId === 1), 'فلتر الفعاليّة');
  const f4: any = await loadServiceMessages(db, { hours: '24', q: 'ريم' });
  ok(f4.rows.length === 2, 'بحث بالاسم', String(f4.rows.length));
  const f5: any = await loadServiceMessages(db, { hours: '24', q: '079 111 1111' });
  ok(f5.rows.length === 6 && f5.rows.every((r: any) => r.phone === '0791111111'), 'بحث بالرقم', String(f5.rows.length));
  const f6: any = await loadServiceMessages(db, { hours: '96' });
  ok(f6.totals.total === 9, 'نافذة أوسع تضمّ القديم');
  const f7: any = await loadServiceMessages(db, { hours: '24', kind: "x'; DROP TABLE wa_messages; --", status: 'nope', activityId: '-3', q: "'%_" });
  ok(f7.rows.length === 0, 'قيم عدائيّة لا تكسر');
  const still = await pool.query(`SELECT COUNT(*)::int AS n FROM wa_messages`);
  ok(still.rows[0].n === 12, 'الجدول سليم بعد القيم العدائيّة');
  const f8: any = await loadServiceMessages(db, { hours: '99999' });
  ok(f8.hours === 720, 'النافذة تُقصّ إلى شهر');

  console.log('— إيصالات الإشعارات (ق٩)');
  const pushRow = async () => ((await loadServiceMessages(db, { hours: '24', status: 'push' })) as any).rows[0];
  ok((await pushRow()).push?.deliveredAt === null, 'بلا إيصال: لم يؤكّد الهاتف');
  await PR.recordSent(db, 900, 7, 'wa_fallback', 'arrival');
  await PR.recordSent(db, 900, 7, 'wa_fallback', 'arrival'); // مكرّر لا يكسر
  await PR.recordSent(db, 901, 7, 'booking_confirmed');
  await PR.recordSent(db, 902, 8, 'booking_confirmed');
  ok((await pushRow()).push?.deliveredAt === null, 'أُرسل ولم يصل بعد');
  ok(await PR.recordAck(db, 900, 'delivered', 'android'), 'الردّ يجد إيصاله');
  let pr = (await pushRow()).push;
  ok(!!pr?.deliveredAt && pr.openedAt === null && pr.readAt === null, 'وصل الهاتف');
  ok(await PR.recordAck(db, 900, 'opened', 'web'), 'فُتح');
  pr = (await pushRow()).push;
  ok(!!pr?.openedAt, 'فُتح في الصفّ');
  const plat = await pool.query(`SELECT platform, delivered_at FROM push_receipts WHERE notification_id = 900`);
  ok(plat.rows[0].platform === 'android', 'المنصّة الأولى تبقى');
  ok(await PR.recordAck(db, 901, 'opened', 'ios'), 'فتحٌ بلا ردّ وصول');
  const r901 = await pool.query(`SELECT delivered_at, opened_at FROM push_receipts WHERE notification_id = 901`);
  ok(!!r901.rows[0].delivered_at && !!r901.rows[0].opened_at, 'الفتح يعني الوصول');
  ok(!(await PR.recordAck(db, 99999, 'delivered')), 'إيصالٌ غير موجود');
  await PR.recordAck(db, 902, 'delivered', 'bogus');
  ok((await pool.query(`SELECT platform FROM push_receipts WHERE notification_id = 902`)).rows[0].platform === null, 'منصّة مجهولة لا تُكتب');
  await PR.markRead(db, 8, 900);
  ok((await pushRow()).push?.readAt === null, 'لاعبٌ آخر لا يقرأ إشعار غيره');
  await PR.markRead(db, 7, 900);
  ok(!!(await pushRow()).push?.readAt, 'قُرئ');
  await PR.markRead(db, 8, null);
  ok(!!(await pool.query(`SELECT read_at FROM push_receipts WHERE notification_id = 902`)).rows[0].read_at, 'اقرأ الكلّ');
  const st: any = await PR.receiptStats(db, 7);
  ok(st.total.sent === 3 && st.total.delivered === 3 && st.total.opened === 2 && st.total.read === 2, 'الملخّص', JSON.stringify(st.total));
  const bc = st.byType.find((t: any) => t.type === 'booking_confirmed');
  ok(bc?.sent === 2 && bc.med_deliver_sec != null && bc.med_deliver_sec >= 0, 'بالنوع ووسيط زمن الوصول', JSON.stringify(bc));
  ok(st.platforms.some((p: any) => p.platform === 'android') && st.platforms.some((p: any) => p.platform === 'unknown'), 'المنصّات');
  ok((await PR.receiptStats(db, 9999)).days === 90, 'النافذة تُقصّ إلى ٩٠ يوماً');

  await pool.end();
  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
