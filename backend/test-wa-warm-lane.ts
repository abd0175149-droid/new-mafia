// ══════════════════════════════════════════════════════
// 🧪 أيّام «الردود فقط» بعد ربط خطٍّ جديد: يخرج من الطابور المقيّد بوقت ما كان لمن راسل الخطّ خلال ٢٤ ساعة
//   TEST_PG_URL=postgres://postgres:t@127.0.0.1:55917/svc npx tsx test-wa-warm-lane.ts
// السبب (2026-12-11): عبدالرزاق حجز عبر البوت ولم تصله رسالة التثبيت — الموجّه حجبها، والطابور كان سيحجبها
// أيضاً حتّى تنتهي الأيّام الثلاثة. بلا TEST_PG_URL يُتخطّى.
// ══════════════════════════════════════════════════════
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-warm-lane';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';

let pass = 0, fail = 0;
const ok = (c: boolean, n: string, x = '') => { if (c) pass++; else { fail++; console.log('  ✗', n, x); } };

(async () => {
  // الفحص الثابت: الأحزمة الثلاثة تحكم الحكم نفسه — الموجّه، وبوّابة الطابور، والعامل
  const fs = await import('fs');
  const wt = fs.readFileSync('src/services/wa-transport/web.transport.ts', 'utf8');
  ok(/webLaneBlockedReason\(lane, \{ otp: !!saved\?\.payload\?\.phoneOtp, recentInbound \}, line\.id\)/.test(wt), 'بوّابة الطابور (enqueueWeb) تمرّر «راسل للتوّ» — كانت تُسقط التثبيت بعد أن أخرجه الموجّه');
  ok(/if \(warmOnly\) jobSql = warmLaneJob\(lane, l, mineO\)/.test(wt), 'العامل: أيّام الردود والحضانة ⟵ طابور من راسل للتوّ لا التوقّف');
  ok(/const warmOnly = !webLaneBlockedReason\(lane, \{ recentInbound: true \}, l\.id\)/.test(wt), 'العامل يسأل الحارس نفسه (لا شرط «أيّام الردود» وحدها) — الحضانة كانت تُبقي الفاتورة في الطابور');
  const st = fs.readFileSync('src/services/wa-transport/stages.ts', 'utf8');
  ok(/x\.stage === 0 && opts\.recentInbound && lane !== 'bulk'/.test(st), 'حارس المرحلة: الحضانة تعبرها خدمة من راسل للتوّ (لا البثّ)');
  const ib = fs.readFileSync('src/services/whatsapp-inbox.service.ts', 'utf8');
  ok(/enqueueWeb\(saved, routingConv,/.test(ib), 'sendMessage يمرّر المحادثة بخطوطها');
  const url = process.env.TEST_PG_URL;
  if (!url) { console.log(`⏭️  TEST_PG_URL غير مضبوط — تخطّي جزء القاعدة (${pass}/${pass + fail} ثابت)`); process.exit(fail ? 1 : 0); }
  const pool = new pg.Pool({ connectionString: url });
  const db = drizzle(pool);
  const { warmLaneJob } = await import('./src/services/wa-transport/web.transport.js');
  await pool.query(`DROP TABLE IF EXISTS wa_outbox, wa_conv_lines, wa_messages, wa_conversations;
    CREATE TABLE wa_conversations (id INTEGER PRIMARY KEY, last_line_id INTEGER, web_last_inbound_at TIMESTAMP);
    CREATE TABLE wa_messages (id INTEGER PRIMARY KEY, conversation_id INTEGER, payload JSONB DEFAULT '{}'::jsonb);
    CREATE TABLE wa_conv_lines (conversation_id INTEGER, line_id INTEGER, last_inbound_at TIMESTAMP, PRIMARY KEY (conversation_id, line_id));
    CREATE TABLE wa_outbox (message_id INTEGER PRIMARY KEY, lane TEXT, line_id INTEGER, not_before TIMESTAMP DEFAULT NOW(), lease_until TIMESTAMP, priority INTEGER DEFAULT 2);`);
  // ١ راسل الدون قبل ساعة (آخر وارد) · ٢ آخر وارده قبل ٣٠ ساعة · ٣ راسل لوتشيا قبل ساعة لا الدون · ٤ في wa_conv_lines للدون قبل ساعتين وآخر وارده من خطٍّ آخر
  await pool.query(`INSERT INTO wa_conversations VALUES
    (1, 2, NOW() - INTERVAL '1 hour'), (2, 2, NOW() - INTERVAL '30 hours'), (3, 4, NOW() - INTERVAL '1 hour'), (4, 4, NOW() - INTERVAL '1 hour');
    INSERT INTO wa_conv_lines VALUES (4, 2, NOW() - INTERVAL '2 hours'), (3, 4, NOW() - INTERVAL '1 hour');
    INSERT INTO wa_messages (id, conversation_id, payload) VALUES (11, 1, '{}'), (12, 2, '{}'), (13, 3, '{}'), (14, 4, '{}'), (15, 2, '{"phoneOtp":"true"}');
    INSERT INTO wa_outbox (message_id, lane, line_id, priority) VALUES (12, 'timely', 2, 1), (11, 'timely', 2, 2), (13, 'timely', 2, 2), (14, 'timely', 2, 3), (15, 'invoice', 2, 1);`);
  const don: any = { id: 2, code: 'don' };
  const mine = sql`o.line_id = ${2}`;
  const pick = async (lane: 'timely' | 'invoice') => {
    const r: any = await db.execute(warmLaneJob(lane, don, mine));
    return (r.rows ?? r)[0]?.message_id ?? null;
  };
  ok(await pick('timely') === 11, 'الأسبق أولويّةً (١٢) بارد ⟵ يُتخطّى ويخرج ١١ (راسل قبل ساعة)', String(await pick('timely')));
  await pool.query(`DELETE FROM wa_outbox WHERE message_id = 11`);
  ok(await pick('timely') === 14, 'من راسل الدون قبل ساعتين (wa_conv_lines) ولو كان آخر وارده لخطٍّ آخر ⟵ يخرج', String(await pick('timely')));
  await pool.query(`DELETE FROM wa_outbox WHERE message_id = 14`);
  ok(await pick('timely') === null, 'آخر وارده قبل ٣٠ ساعة، ومن راسل لوتشيا وحدها ⟵ لا شيء من الدون');
  ok(await pick('invoice') === 15, 'رمز تأكيد الرقم يخرج في الفواتير ولو كان صاحبه بارداً');
  await pool.query(`UPDATE wa_outbox SET lease_until = NOW() + INTERVAL '1 minute' WHERE message_id = 15`);
  ok(await pick('invoice') === null, 'المحجوز (lease) لا يُلتقط مرّتين');
  await pool.query(`DROP TABLE IF EXISTS wa_outbox, wa_conv_lines, wa_messages, wa_conversations`);
  await pool.end();
  console.log(`\n${fail ? '❌' : '✅'} warm-lane: ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
