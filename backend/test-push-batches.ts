// ══════════════════════════════════════════════════════
// 🧪 متابعة الإرسال الجماعيّ — صفحة الإشعارات والتلقائيّ
//   TEST_PG_URL=postgres://postgres:t@127.0.0.1:55917/svc npx tsx test-push-batches.ts
// جزءٌ على Postgres حقيقيّ (بلا TEST_PG_URL يُتخطّى ويبقى الفحص الثابت):
//   الإرسالة ⟵ إيصال لكلّ لاعب برقمها ⟵ وصل/فُتح/قُرئ ⟵ ملخّصها، والدمج بالوسم يبدأ الإيصال من جديد،
//   والإدراج على دفعات ٥٠٠، والتوقيت ISO بالـUTC.
// وفحصٌ ثابت: الحمولة لكلّ جهاز تحمل رقم لاعبه، وصفحة الإشعارات تسمّي مصدرها ولمن.
// ══════════════════════════════════════════════════════

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-push-batches';
import fs from 'fs';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

let pass = 0, fail = 0;
function ok(cond: boolean, name: string, extra = '') {
  if (cond) { pass++; } else { fail++; console.log('  ✗', name, extra); }
}

(async () => {
  const R = await import('./src/services/push-receipts.service.js');

  console.log('— الفحص الثابت: الإرسال');
  const fcm = fs.readFileSync('src/services/fcm.service.ts', 'utf8');
  const fn = fcm.slice(fcm.indexOf('export async function sendPushToPlayers('), fcm.indexOf('export async function sendPushToAllPlayers('));
  ok(/messaging\.sendEach\(batch\.map\(r => \{/.test(fn) && /dataFor\(r\.playerId\)/.test(fn), 'FCM: رسالة لكلّ جهاز تحمل رقم إشعار لاعبه');
  ok(!/sendEachForMulticast/.test(fn), 'لا حمولة واحدة للكلّ في الجماعيّ (كانت بلا رقم إشعار)');
  ok(/sendWebPush\(wp\.token\.slice\(9\), pushTitle, pushBody, type, dataFor\(wp\.playerId\)\)/.test(fn), 'الويب/آيفون: حمولة لكلّ اشتراك برقم لاعبه');
  ok(/opts\.source === 'admin' \|\| \(playerIds\.length > 1 && !collapseTag\)/.test(fn), 'صفّ إرسالة لكلّ جماعيّ، ولما يرسله المدير ولو للاعبٍ واحد — لا لرسالة فرديّة ولا لتنبيهٍ مدموجٍ بالوسم (محادثة واتساب للإدارة)');
  ok((fn.match(/finishBatch\(/g) || []).length >= 2, 'الإرسالة تُغلق بأعدادها في المسارين (بلا أجهزة، وبعد الإرسال)');
  const preAt = fn.indexOf('recordSentMany(db, devicePlayers'), sendAt = fn.indexOf('messaging.sendEach('), dropAt = fn.indexOf('dropUnsent(db, devicePlayers.filter(pid => !successfulPlayerIds.has(pid))');
  ok(preAt > 0 && sendAt > preAt, 'الإيصال يُكتب قبل الإرسال — ردّ «وصل» أثناء إرسالةٍ طويلة لا يضيع (أوّل إرسالة: ٣ من ٦١١)', `${preAt} ${sendAt}`);
  ok(dropAt > sendAt, 'بعد الإرسال: من لم يقبله المزوّد يُرفع إيصاله — الإيصال لمن أُرسل له فعلاً');
  ok(!/recordSentMany\(db, Array\.from\(successfulPlayerIds\)/.test(fn), 'لا كتابة إيصالاتٍ بعد الإرسال (كانت تصفّر ما وصل)');
  ok(/Promise\.all\(Array\.from\(\{ length: Math\.min\(WEBPUSH_PARALLEL, webpushRows\.length\) \}, wpWorker\)\)/.test(fn), 'الويب/آيفون: عشرون معاً لا واحداً واحداً');
  ok(/let webpushReady: Promise<any> \| null = null/.test(fcm) && !/webpushInitialized/.test(fcm), 'تهيئة الويب وعدٌ واحد — المتوازي لا يجدها فارغة');
  const one = fcm.slice(fcm.indexOf('export async function sendPushToPlayer('), fcm.indexOf('export async function sendPushToPlayers('));
  ok(one.indexOf('await recordSent(db, insertedNotif.id') > 0 && one.indexOf('await recordSent(db, insertedNotif.id') < one.indexOf('messaging.sendEachForMulticast('), 'الفرديّ: الإيصال قبل الإرسال كذلك');
  ok(/dropUnsent\(db, \[insertedNotif\.id\]\)/.test(one), 'الفرديّ: لم يُقبل لأيّ جهاز ⟵ يُرفع إيصاله');
  ok(/new Set\(playerIds\.map\(Number\)/.test(fn), 'اللاعب المكرّر في القائمة يُرسل له مرّة');
  ok(/target: 'كلّ اللاعبين'/.test(fcm) && /target: cityName \? `مدينة \$\{cityName\}`/.test(fcm), 'الكلّ والمدينة يسمّيان جمهورهما');
  const sn = fs.readFileSync('src/routes/staff-notification.routes.ts', 'utf8');
  ok((sn.match(/source: 'admin', by/g) || []).length === 4, 'صفحة الإشعارات: الكلّ والحاجزون والقائمة والمدينة — مصدرها المدير ومن أرسل', String((sn.match(/source: 'admin', by/g) || []).length));
  ok(/target: `حاجزو «\$\{actName\}»`/.test(sn) && /target: `قائمة مختارة \(\$\{targetIds\.length\}\)`/.test(sn), 'الحاجزون باسم النشاط، والقائمة بعددها');
  const route = fs.readFileSync('src/routes/wa-service.routes.ts', 'utf8');
  ok(/batches: await batchStats\(db, days\)/.test(route), 'الشاشة تستلم الإرسالات');
  const tab = fs.readFileSync('../frontend/src/app/admin/whatsapp/ServiceTab.tsx', 'utf8');
  ok(/title="الإرسالات الجماعيّة"/.test(tab) && /من صفحة الإشعارات/.test(tab) && /<BatchRow key=\{b\.id\} b=\{b\} \/>/.test(tab), 'بطاقة الإرسالات بمصدرها');
  const wpage = fs.readFileSync('../frontend/src/app/admin/whatsapp/page.tsx', 'utf8');
  const readAt = wpage.indexOf("sp.get('view') === 'push'"), cleanAt = wpage.indexOf('// تنظيف الرابط حتى لا يُعاد الفتح عند refresh');
  ok(readAt > 0 && cleanAt > readAt, '?view=push يُقرأ قبل تنظيف الرابط (كان التبويب يقرؤه بعده فيفتح «رسائل واتساب»)', `${readAt} ${cleanAt}`);
  ok(/initialView=\{svcView\}/.test(wpage) && /useState<'wa' \| 'push'>\(initialView\)/.test(tab) && !/window\.location\.search/.test(tab), 'التبويب يأخذ عرضه من الصفحة لا من الرابط');
  const np = fs.readFileSync('../frontend/src/app/admin/notifications/page.tsx', 'utf8');
  ok(/href="\/admin\/whatsapp\?tab=service&view=push"/.test(np), 'صفحة الإشعارات تدلّ على المتابعة بعد الإرسال');

  const url = process.env.TEST_PG_URL;
  if (!url) { console.log('⏭️  TEST_PG_URL غير مضبوط — تخطّي جزء القاعدة'); }
  else {
    const pool = new pg.Pool({ connectionString: url });
    const db = drizzle(pool);
    await pool.query('DROP TABLE IF EXISTS push_receipts; DROP TABLE IF EXISTS push_batches;');
    // جدول ق٩ القديم بلا batch_id ⟵ الترقية تضيفه
    await pool.query(`CREATE TABLE push_receipts (notification_id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL,
      type VARCHAR(30) NOT NULL DEFAULT '', kind VARCHAR(24) NOT NULL DEFAULT '', sent_at TIMESTAMP DEFAULT NOW() NOT NULL,
      delivered_at TIMESTAMP, opened_at TIMESTAMP, read_at TIMESTAMP, platform VARCHAR(12))`);
    await pool.query(`INSERT INTO push_receipts (notification_id, player_id, type) VALUES (1, 1, 'booking_confirmed')`);

    console.log('— الجداول');
    await R.ensurePushReceipts(db);
    await R.ensurePushReceipts(db);
    const cols = (await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'push_receipts'`)).rows.map(r => r.column_name);
    ok(cols.includes('batch_id'), 'batch_id أُضيف لجدولٍ قائم');
    ok((await pool.query(`SELECT COUNT(*)::int n FROM push_receipts`)).rows[0].n === 1, 'إيصالات ق٩ القديمة باقية');
    ok((await pool.query(`SELECT to_regclass('idx_push_receipts_batch') r`)).rows[0].r !== null, 'فهرس الإرسالة');

    console.log('— إرسالة من صفحة الإشعارات');
    const b1 = await R.startBatch(db, { type: 'custom', title: 'ليلة الخميس', body: 'الحجز مفتوح', recipients: 5, source: 'admin', target: 'كلّ اللاعبين', by: 'المدير' });
    ok(typeof b1 === 'number' && b1 > 0, 'رقم الإرسالة', String(b1));
    const n1 = await R.recordSentMany(db, [
      { nid: 101, playerId: 11 }, { nid: 102, playerId: 12 }, { nid: 103, playerId: 13 }, { nid: 0, playerId: 14 }, { nid: 105, playerId: -1 },
    ], 'custom', '', b1);
    ok(n1 === 3, 'الصفوف السليمة وحدها', String(n1));
    await R.finishBatch(db, b1, { withDevice: 4, sent: 3 });
    await R.recordAck(db, 101, 'delivered', 'android');
    await R.recordAck(db, 102, 'opened', 'web');
    await R.markRead(db, 13, 103);
    let list = await R.batchStats(db, 7);
    let b = list.find(x => x.id === b1)!;
    ok(!!b, 'الإرسالة في القائمة');
    ok(b.source === 'admin' && b.target === 'كلّ اللاعبين' && b.by === 'المدير' && b.title === 'ليلة الخميس', 'المصدر والجمهور ومن أرسل', JSON.stringify(b));
    ok(b.recipients === 5 && b.withDevice === 4 && b.sent === 3 && b.tracked === 3, 'المستهدفون ٥، لهم جهاز ٤، أُرسل ٣', JSON.stringify(b));
    ok(b.delivered === 3 && b.opened === 1 && b.read === 1, 'وصل ٣ (الفتح والقراءة يعنيان الوصول)، فُتح ١، قُرئ ١', JSON.stringify(b));
    ok(!!b.finishedAt && /Z$/.test(b.createdAt || ''), 'أُغلقت، والتوقيت ISO بالـUTC', b.createdAt || '');
    const skew = Math.abs(Date.parse(b.createdAt!) - Date.now());
    ok(skew < 5 * 60e3, 'لا إزاحة ساعات في التوقيت (القاعدة تكتب UTC كالإنتاج)', String(skew));

    console.log('— تلقائيّ، والدمج بالوسم');
    const b2 = await R.startBatch(db, { type: 'new_activity', title: 'فعاليّة جديدة', body: 'x', recipients: 2 });
    await R.recordSentMany(db, [{ nid: 101, playerId: 11 }, { nid: 201, playerId: 21 }], 'new_activity', '', b2);
    await R.finishBatch(db, b2, { withDevice: 2, sent: 2 });
    const r101 = (await pool.query(`SELECT batch_id, delivered_at, type FROM push_receipts WHERE notification_id = 101`)).rows[0];
    ok(r101.batch_id === b2 && r101.delivered_at === null && r101.type === 'new_activity', 'إشعارٌ مدموج يعود برقمه ⟵ إيصالٌ جديد للإرسالة الجديدة', JSON.stringify(r101));
    list = await R.batchStats(db, 7);
    const a2 = list.find(x => x.id === b2)!;
    ok(a2.source === 'auto' && a2.target === '' && a2.sent === 2 && a2.delivered === 0, 'تلقائيّ بلا جمهور مسمّى', JSON.stringify(a2));
    ok(list[0].id === b2, 'الأحدث أوّلاً');
    b = list.find(x => x.id === b1)!;
    ok(b.tracked === 2 && b.delivered === 2, 'الإرسالة الأولى فقدت الإشعار المدموج وحده', JSON.stringify(b));

    console.log('— الحجم والحدود');
    const many = Array.from({ length: 1234 }, (_, i) => ({ nid: 10000 + i, playerId: 5000 + i }));
    const b3 = await R.startBatch(db, { type: 'custom', title: 'ق'.repeat(300), body: 'y'.repeat(5000), recipients: 1234, source: 'admin', target: 'ط'.repeat(500) });
    ok(await R.recordSentMany(db, many, 'custom', 'k'.repeat(40), b3) === 1234, '١٢٣٤ إيصالاً على ثلاث دفعات');
    await R.finishBatch(db, b3, { withDevice: 1234, sent: 1234 });
    const x3 = (await R.batchStats(db, 7)).find(x => x.id === b3)!;
    ok(x3.tracked === 1234 && x3.title.length === 200 && x3.target.length === 120 && x3.body.length === 2000, 'العدّ، والعنوان والجمهور والنصّ مقصوصةٌ لأعمدتها', `${x3.tracked} ${x3.title.length} ${x3.target.length} ${x3.body.length}`);
    await R.finishBatch(db, null, { withDevice: 1, sent: 1 });
    ok(true, 'إغلاق إرسالةٍ بلا رقم لا يرمي');
    const bad = await R.startBatch({ execute: async () => { throw new Error('down'); } }, { type: 'x', title: 'x', body: '', recipients: 1 });
    ok(bad === null, 'فشل فتح الإرسالة ⟵ null والإرسال يكمل');
    ok((await R.recordSentMany(db, [], 'custom')) === 0, 'لا صفوف ⟵ لا استعلام');

    console.log('— الإيصال قبل الإرسال');
    const b4 = await R.startBatch(db, { type: 'custom', title: 'سباق', body: '', recipients: 3, source: 'admin' });
    await R.recordSentMany(db, [{ nid: 30001, playerId: 31 }, { nid: 30002, playerId: 32 }, { nid: 30003, playerId: 33 }], 'custom', '', b4);
    ok(await R.recordAck(db, 30001, 'delivered', 'android'), 'ردّ «وصل» أثناء الإرسال يجد إيصاله');
    await R.recordAck(db, 30002, 'opened', 'web');
    await R.dropUnsent(db, [30002, 30003]);  // ٣٠٠٠٢ ردّ (لا يُرفع) · ٣٠٠٠٣ رفضه المزوّد
    await R.finishBatch(db, b4, { withDevice: 3, sent: 2 });
    const x4 = (await R.batchStats(db, 7)).find(x => x.id === b4)!;
    ok(x4.tracked === 2 && x4.delivered === 2 && x4.opened === 1, 'بعد الإرسال: الردّ باقٍ، والمرفوض وحده يُرفع', JSON.stringify(x4));
    const left = (await pool.query('SELECT notification_id FROM push_receipts WHERE notification_id IN (30001,30002,30003) ORDER BY 1')).rows.map(r => r.notification_id);
    ok(JSON.stringify(left) === '[30001,30002]', 'المرفوض بلا ردّ وحده يُحذف', JSON.stringify(left));
    await R.dropUnsent(db, []);
    ok(true, 'لا أرقام ⟵ لا استعلام');
    await pool.query(`DELETE FROM push_receipts WHERE notification_id IN (30001,30002)`);
    await pool.query(`DELETE FROM push_batches WHERE id = ${b4}`);

    console.log('— الملخّص العامّ يشمل الجماعيّ');
    const st = await R.receiptStats(db, 7);
    const custom = st.byType.find((t: any) => t.type === 'custom');
    ok(!!custom && custom.sent === 1234 + 2, 'نوع «من صفحة الإشعارات» في الملخّص', JSON.stringify(custom));
    ok(st.total.sent === 1 + 2 + 2 + 1234, 'المجموع: القديم + الإرسالات', String(st.total.sent));
    await pool.end();
  }

  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
