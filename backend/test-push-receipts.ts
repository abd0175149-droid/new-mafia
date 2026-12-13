// ══════════════════════════════════════════════════════
// 🧪 العيلة ق٩ — متابعة الإشعارات: التوقيع، الإرسال، الردود من الويب وأندرويد، القراءة، الشاشة — بلا قاعدة
//   npx tsx test-push-receipts.ts
// (اختبار القاعدة الحقيقيّة للإيصالات داخل test-wa-service-sql.ts)
// ══════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';

let pass = 0, fail = 0;
function ok(cond: boolean, name: string, extra = '') {
  if (cond) { pass++; } else { fail++; console.log('  ✗', name, extra); }
}
const ROOT = path.join(process.cwd(), '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');

(async () => {
  const R = await import('./src/services/push-receipts.service.js');

  console.log('— التوقيع');
  const s = R.ackSig(42);
  ok(typeof s === 'string' && s.length === 22, 'توقيع بطول ٢٢');
  ok(/^[A-Za-z0-9_-]+$/.test(s), 'آمن في الروابط والحمولات');
  ok(R.ackSig(42) === s, 'ثابت للرقم نفسه');
  ok(R.ackSig(43) !== s, 'يختلف باختلاف الرقم');
  ok(R.verifyAck(42, s), 'يُقبل الصحيح');
  ok(!R.verifyAck(43, s), 'لا يُقبل لرقمٍ آخر');
  ok(!R.verifyAck(42, s.slice(0, 21) + (s[21] === 'A' ? 'B' : 'A')), 'لا يُقبل حرفٌ مختلف');
  ok(!R.verifyAck(42, s + 'x'), 'لا يُقبل طولٌ آخر');
  ok(!R.verifyAck(42, undefined) && !R.verifyAck(42, 12345 as any), 'لا يُقبل غير النصّ');
  ok(!R.verifyAck(-1, R.ackSig(-1)) && !R.verifyAck(0, R.ackSig(0)) && !R.verifyAck(1.5, s), 'لا أرقام سالبة أو كسور');
  const f = R.ackFields(7);
  ok(f.nid === '7' && f.ack === R.ackSig(7), 'حقول الحمولة نصّيّة (FCM يشترط النصوص)');
  ok(Object.keys(R.ackFields(null)).length === 0, 'بلا رقم: لا حقول');

  console.log('— الإرسال');
  const fcm = read('backend/src/services/fcm.service.ts');
  const single = fcm.slice(fcm.indexOf('export async function sendPushToPlayer('), fcm.indexOf('export async function sendPushToPlayers('));
  ok(/const pushData = \{ \.\.\.data, \.\.\.ackFields\(insertedNotif\?\.id\) \}/.test(single), 'الحمولة تحمل رقم الإشعار وتوقيعه');
  ok(/buildFCMPayload\(fcmTokens, pushTitle, pushBody, type, pushData\)/.test(single), 'FCM يأخذ الحمولة الموسومة');
  ok(/sendWebPush\(wp\.sub, pushTitle, pushBody, type, pushData\)/.test(single), 'Web Push (آيفون) يأخذها');
  ok(/values\(\{\s*playerId, title, body, type, data,/.test(single), 'الصندوق يحفظ البيانات بلا توقيع');
  // الإيصال يُكتب قبل الإرسال (ردّ «وصل» قد يسبق نهايته)، ويُسحب إن لم يقبله المزوّد لأيّ جهاز
  ok(/recordSent\(db, insertedNotif\.id, playerId, type/.test(single) && single.indexOf('recordSent(db') < single.indexOf('sendWebPush(') && /dropUnsent\(db, \[insertedNotif\.id\]\)/.test(single), 'الإيصال يُكتب قبل الإرسال ويُسحب إن لم يُقبل');
  ok(/return \{ id: insertedNotif\?\.id \?\? null, delivered: isDelivered \}/.test(single), 'العقد مع بديل واتساب باقٍ');
  const idx = read('backend/src/index.ts');
  ok(/ensurePushReceipts\(db\)/.test(idx), 'الجدول يُنشأ عند الإقلاع');
  const svc = read('backend/src/services/push-receipts.service.ts');
  ok(/CREATE TABLE IF NOT EXISTS push_receipts/.test(svc) && !/REFERENCES player_notifications/.test(svc), 'جدولٌ مستقلّ يبقى بعد حذف الإشعار');

  console.log('— الردّ والقراءة');
  const rt = read('backend/src/routes/player-notification.routes.ts');
  const ackRoute = rt.slice(rt.indexOf("router.post('/ack'"), rt.indexOf("// ── GET / —"));
  ok(!!ackRoute && !/authenticatePlayer/.test(ackRoute), 'الردّ بلا جلسة (العامل ومعالج الخلفية)');
  ok(/rateLimit\(/.test(ackRoute), 'بسقف طلبات');
  ok(ackRoute.indexOf('verifyAck') > -1 && ackRoute.indexOf('verifyAck') < ackRoute.indexOf('getDB()'), 'التوقيع قبل القاعدة');
  ok(/event === 'opened' \? 'opened' : req\.body\?\.event === 'delivered' \? 'delivered' : null/.test(ackRoute), 'حدثان فقط');
  ok((rt.match(/markRead\(db, playerId/g) || []).length === 3, 'القراءة وقراءة الكلّ والحذف تُسجَّل قراءة');

  console.log('— الويب');
  const sw = read('frontend/public/sw.js');
  ok(/function ackPush\(d, ev\)/.test(sw) && /'\/api\/player-notifications\/ack'/.test(sw), 'العامل يعرف مسار الردّ');
  ok(/credentials: 'omit'/.test(sw) && /keepalive: true/.test(sw), 'بلا ملفّات تعريف، ويكمل بعد إغلاق العامل');
  ok(/ackPush\(d, 'delivered'\);\s*return self\.registration\.showNotification/.test(sw), 'FCM في الخلفية: وصل');
  ok(/event\.waitUntil\(Promise\.all\(\[ackPush\(fcmData, 'delivered'\)/.test(sw), 'Web Push (آيفون): وصل');
  ok(/await ackPush\(data, 'opened'\)/.test(sw), 'الضغط: فُتح');
  ok(/catch \(e\) \{\s*return Promise\.resolve\(\);/.test(sw), 'لا يرمي أبداً');
  const hook = read('frontend/src/hooks/usePushNotifications.ts');
  ok(/onForegroundMessage\(\(payload: any\) =>/.test(hook) && /event: 'delivered', platform: 'web'/.test(hook), 'الصفحة مفتوحة: وصل');

  console.log('— أندرويد');
  const dart = read('mobile/lib/core/push/push_service.dart');
  const bg = dart.slice(dart.indexOf('Future<void> firebaseBackgroundHandler'), dart.indexOf('enum PushPermission'));
  ok(/PushService\.postAck\(null, message\.data, 'delivered'\)/.test(bg), 'معالج الخلفية يردّ «وصل»');
  ok(/getString\(_kAckBase\)/.test(dart) && (dart.match(/setString\(_kAckBase, base\)/g) || []).length >= 2, 'العنوان محفوظ لعزلة الخلفية');
  ok(/onMessage\.listen\(\(m\) \{\s*_ack\(m\.data, 'delivered'\)/.test(dart), 'المقدّمة: وصل');
  ok(/onMessageOpenedApp\.listen\(\(m\) \{\s*_ack\(m\.data, 'opened'\)/.test(dart), 'من الخلفيّة بالضغط: فُتح');
  ok(/_ack\(initial\.data, 'opened'\)/.test(dart), 'إقلاعٌ من الإشعار: فُتح');
  ok(/_localAcks\.remove\(r\.id\)/.test(dart) && /_localAcks\[m\.hashCode\]/.test(dart), 'إشعارنا المحليّ: فُتح عند الضغط');
  ok(/catch \(_\) \{ \/\* تكميليّ \*\/ \}/.test(dart), 'الردّ صامت');

  console.log('— الشاشة');
  const route = read('backend/src/routes/wa-service.routes.ts');
  ok(/LEFT JOIN push_receipts pr ON m\.channel = 'push'/.test(route), 'صفوف «إشعار التطبيق» تعرف مصيرها');
  ok(/router\.get\('\/push-receipts', authenticate, adminOnly/.test(route), 'ملخّص الإيصالات للأدمن');
  const tab = read('frontend/src/app/admin/whatsapp/ServiceTab.tsx');
  ok(/function PushReceipts/.test(tab) && /\/api\/whatsapp\/push-receipts\?days=/.test(tab), 'عرض «إشعارات التطبيق»');
  ok(/function pushState/.test(tab) && /'لم يؤكّد الهاتف'/.test(tab), 'حالة الإشعار البديل في الصفّ');

  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
