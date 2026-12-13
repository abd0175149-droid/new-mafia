// ══════════════════════════════════════════════════════
// 🔒 فحص سياسة واتساب — إثبات ما نقوله في التظلّم
// ══════════════════════════════════════════════════════
// كل فحص هنا يقابل جملة حرفية في نصّ التظلّم المقدَّم لميتا.
// إن سقط أحدها فالنصّ صار غير صحيح — وهذا أخطر من عطل برمجيّ:
// ادّعاء كاذب أمام مراجع يُسقط الملفّ كلّه ولا يُصلَح لاحقاً.
//
// يعمل بلا قاعدة بيانات وبلا شبكة — قراءة مصادر فقط:
//   npx tsx test-wa-policy.ts
// ══════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, 'src');

let pass = 0;
let fail = 0;
function check(ok: boolean, label: string, detail = ''): void {
  if (ok) { pass++; console.log(`  ✅ ${label}`); }
  else { fail++; console.log(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`); }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

const files = walk(SRC);
const read = (p: string) => fs.readFileSync(p, 'utf8');
/** الأسطر غير المعلَّقة فقط — تعليقٌ يشرح ما أُزيل ليس قدرةً باقية */
function code(p: string): string {
  return read(p)
    .split('\n')
    .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
    .join('\n');
}

console.log('\n🔒 فحص سياسة واتساب — مطابقة الكود لنصّ التظلّم\n');

// ── ١) لا محرّك حملات ولا بثّ جماعيّ ──────────────────
console.log('١) «The bulk campaign feature has been removed from our software»:');
// (بثّ النوافذ المفتوحة أُعيد عمداً 2026-09-19 — قيوده تُفحص في القسم ٩. محرّك الحملات/القوالب يبقى محذوفاً.)
for (const gone of ['whatsapp-campaigns.service.ts']) {
  check(!fs.existsSync(path.join(SRC, 'services', gone)), `الملف ${gone} غير موجود`);
}
const importers = files.filter((f) => /whatsapp-campaigns\.service/.test(code(f)));
check(importers.length === 0, 'لا ملفّ يستورد محرّك الحملات',
  importers.map((f) => path.relative(SRC, f)).join(', '));

// ── ٢) لا رفع ملفّات أرقام ────────────────────────────
console.log('\n٢) «The file-upload path that turned a spreadsheet into a send list has been removed»:');
const waRoutes = path.join(SRC, 'routes', 'whatsapp-inbox.routes.ts');
const routesCode = code(waRoutes);
// الرفعُ الوحيد المسموح منذ 2026-09-28: صورةٌ لرسالة الصورة (JPG/PNG بقائمةٍ بيضاء) — لا جداول ولا قوائم أرقام
const multerBlocks = routesCode.split('multer({').slice(1).map((b) => b.slice(0, 900));
const mimeMap = (routesCode.match(/const WA_MIME_EXT[^;]*;/) || [''])[0];
// + فيديو البثّ (MP4 وحده، منذ ٢٠٢٦-١٢) — كلّ كتلة رفعٍ لها قائمتها البيضاء، ولا جداول
check(multerBlocks.length <= 2 && multerBlocks.every((b) => /fileFilter/.test(b) && (/WA_MIME_EXT\[file\.mimetype\]/.test(b) || /file\.mimetype === 'video\/mp4'/.test(b)))
  && !!mimeMap && !/csv|sheet|excel|xls|text\//i.test(mimeMap), 'الرفعُ الوحيد في مسارات واتساب صورٌ بقائمةٍ بيضاء (لا جداول ولا ملفّات أرقام)');
check(!/upload-numbers|parseNumbersFile|preview-uploaded/.test(routesCode), 'لا مسار رفع أرقام');
const parsers = files.filter((f) => /parseNumbersFile/.test(code(f)));
check(parsers.length === 0, 'لا محلّل ملفّات أرقام في أي مكان',
  parsers.map((f) => path.relative(SRC, f)).join(', '));

// ── ٣) لا مسارات حملات أو بثّ ─────────────────────────
console.log('\n٣) لا واجهة برمجية تُطلق إرسالاً جماعياً:');
const bulkRoutes = [...routesCode.matchAll(/router\.\w+\(\s*'([^']+)'/g)]
  .map((m) => m[1])
  .filter((r) => /campaign/i.test(r) || (/broadcast/i.test(r) && !/^\/open-window-broadcast(\/|$)/.test(r)));
check(bulkRoutes.length === 0, 'لا مسار حملات، ولا بثّ خارج /open-window-broadcast المقيَّد', bulkRoutes.join(' · '));

// ── ٤) منفذ واحد إلى Cloud API ────────────────────────
// منذ م١ (2026-10-20) كودُ ميتا في wa-transport/cloud.transport.ts، وsendMessage يستدعيه عبر sendCloud.
console.log('\n٤) منفذ واحد فقط إلى واتساب ميتا — وهو المشروط:');
const CLOUD = path.join(SRC, 'services', 'wa-transport', 'cloud.transport.ts');
const senders: Array<{ file: string; count: number }> = [];
for (const f of files) {
  const n = (code(f).match(/callWaApi\(/g) || []).length;
  if (n) senders.push({ file: path.relative(SRC, f).split(path.sep).join('/'), count: n });
}
const posts = senders.filter((s) => s.file.endsWith('wa-transport/cloud.transport.ts'));
check(senders.length === 1 && posts.length === 1,
  'callWaApi لا يُستدعى إلا داخل قناة ميتا (cloud.transport)',
  senders.map((s) => `${s.file}×${s.count}`).join(', '));

const inboxSrc = read(path.join(SRC, 'services', 'whatsapp-inbox.service.ts'));
const cloudSrc = read(CLOUD);
const msgCalls = (code(CLOUD).match(/callWaApi\(`\$\{env\.WA_PHONE_NUMBER_ID\}\/messages`/g) || []).length;
check(msgCalls === 1, 'استدعاء واحد فقط لنقطة /messages', `العدد=${msgCalls}`);
const sendCloudCallers = files.filter((f) => /sendCloud\(/.test(code(f)) && !f.endsWith('cloud.transport.ts'));
check(sendCloudCallers.length === 1 && sendCloudCallers[0].endsWith('whatsapp-inbox.service.ts'),
  'وsendCloud لا يستدعيها إلا sendMessage', sendCloudCallers.map((f) => path.relative(SRC, f)).join(', '));

// ── ٥) قيد الموافقة يسبق الإرسال في نفس الدالة ────────
console.log('\n٥) «a number can only be messaged if that customer opened the conversation first»:');
const sendFn = inboxSrc.slice(
  inboxSrc.indexOf('export async function sendMessage'),
  inboxSrc.indexOf('const r = await sendCloud('),
);
// 👨‍👩‍👦 2026-12-11: الموجِّه يُستدعى بصفّ المحادثة وخطوطها (pickChannel(routingConv, lane, …)) — وما لا قناة له يرمي
check(sendFn.length > 0 && /pick = pickChannel\((conv|routingConv), lane/.test(sendFn) && /if \(!pick\.channel\) (throw|\{[\s\S]{0,400}?throw codeErr)/.test(sendFn),
  '🔒 حارس النافذة (الموجِّه) يقع قبل نداء الإرسال داخل sendMessage');
check(/WINDOW_EXPIRED/.test(sendFn), 'ويرمي WINDOW_EXPIRED بدل المتابعة');
const routerSrc = read(path.join(SRC, 'services', 'wa-transport', 'router.ts'));
check(/ch === 'cloud' \? cloudConfigured\(\) && cloudWindowOpen\(conv\)/.test(routerSrc)
    && /const cloudOpen = cloudConfigured\(\) && cloudWindowOpen\(conv\)/.test(routerSrc),
  'وقناة ميتا لا تُختار إلا ونافذتها مفتوحة');
check(/return !!at && Date\.now\(\) - at < CLOUD_WINDOW_MS - marginMs;/.test(routerSrc),
  'والنافذة لا تُفتح إلا برسالة واردة من العميل — أي أنه راسلنا أولاً');
const anchorWrites = (code(path.join(SRC, 'services', 'whatsapp-inbox.service.ts')).match(/cloudLastInboundAt: now/g) || []).length;
check(anchorWrites === 1 && /channel === 'cloud' \? \{ cloudLastInboundAt: now \}/.test(inboxSrc),
  'ومرساة نافذة ميتا لا تُكتب إلا من وارد ميتا', `مواضع=${anchorWrites}`);

// ── ٦) لا إرسال قوالب (المسار الوحيد الذي كان يتجاوز النافذة) ──
console.log('\n٦) لا أداة تخاطب نافذة مغلقة:');
const tmplSenders = files.filter((f) => /sendTemplateMessage/.test(code(f)));
check(tmplSenders.length === 0, 'sendTemplateMessage مُزالة من كل المصادر',
  tmplSenders.map((f) => path.relative(SRC, f)).join(', '));
check(!/type: 'template'/.test(code(path.join(SRC, 'services', 'whatsapp-inbox.service.ts'))),
  'ولا حمولة من نوع template تُبنى في أي مكان');

// ── ٧) لا إنشاء قوالب تسويقية ─────────────────────────
console.log('\n٧) لا إنشاء قوالب MARKETING:');
const tplSvc = code(path.join(SRC, 'services', 'whatsapp-templates.service.ts'));
check(!/export async function createTemplate/.test(tplSvc), 'createTemplate مُزالة');
check(!/MARKETING/.test(tplSvc), 'ولا ذكر لفئة MARKETING في الخدمة');
check(/export async function deleteTemplate/.test(tplSvc),
  'وحذف القوالب باقٍ — به تُمسح القوالب التسويقية القديمة عند عودة الوصول');

// ── ٨) قفل الإرسال ────────────────────────────────────
console.log('\n٨) «Account-health monitoring halts all sending on any signal from Meta»:');
check(/export function suspendSending/.test(inboxSrc), 'دالة قفل الإرسال موجودة');
check(/suspendSending\(label\)/.test(inboxSrc), 'ومعالج أحداث صحّة الحساب يستدعيها');
check(/const blocked = sendingSuspendedReason\(channel(, [^)]*)?\);/.test(sendFn),
  '🔒 وsendMessage يفحص قفل القناة قبل نداء الإرسال');
const locksSrc = read(path.join(SRC, 'services', 'wa-transport', 'locks.ts'));
check(/if \(channel === 'cloud' && env\.WA_SUSPENDED\)/.test(locksSrc), 'والقفل التشغيليّ WA_SUSPENDED يُطبَّق على قناة ميتا في الموضع نفسه');
check(/suspendSending\(`ميتا ترفض الطلبات/.test(cloudSrc), 'ورفضُ ميتا (200/368/131031) يقفل الإرسال فوراً');

const remSrc = code(path.join(SRC, 'services', 'whatsapp-reminder.service.ts'));
check(/if \(env\.WA_SUSPENDED\)/.test(remSrc), 'ومجدول التذكير لا يبدأ أصلاً وهو مرفوع');

// ── ٩) البثّ: أُعيد بقرار المالك 2026-09-19 على حسابٍ جديد — والفحص يثبت قيوده لا غيابه ──
// (التظلّم كان عن الحساب القديم المعطَّل. ما يجب أن يبقى صحيحاً: لا حملات، لا قوالب، ولا مخاطبة لنافذة مغلقة.)
console.log('\n٩) لا حملات، والبثّ مقيَّد بالنافذة المفتوحة عبر sendMessage وحدها:');
const page = path.join(ROOT, '..', 'frontend', 'src', 'app', 'admin', 'whatsapp', 'page.tsx');
if (fs.existsSync(page)) {
  const ui = read(page);
  check(!/<CampaignsView|<CampaignWizard|<CampaignMonitor/.test(ui), 'لا مكوّن حملات مُركَّب في الصفحة');
  check(!/whatsapp\/campaigns/.test(ui), 'ولا نداء لمسار حملة');
} else {
  check(true, 'تخطّي فحص الواجهة (المصادر غير متاحة هنا)');
}
const bsvc = path.join(SRC, 'services', 'whatsapp-broadcast.service.ts');
if (fs.existsSync(bsvc)) {
  const b = read(bsvc);
  check(/sendMessage\(/.test(b) && !/graph\.facebook\.com|callWaApi|type:\s*'template'/.test(b), 'البثّ لا يملك مسار إرسال خاصّاً — يمرّ من sendMessage (حارس النافذة + قفل الإرسال)');
  check(/wa_optouts/.test(b), 'والمعتذرون مستبعدون من الجمهور');
  // (الفاصل الزمنيّ بين بثّين أُلغي بقرار المالك 2026-09-20 — بقي سقف المستلمين وخيار استثناء مستلمي بثّ سابق)
  check(/BROADCAST_MAX_TARGETS\s*=\s*\d+/.test(b), 'وله سقف مستلمين');
  check(/sendingSuspendedReason\(\)/.test(b), 'ويتوقّف إن أقفلت ميتا الإرسال أثناءه');
} else {
  check(true, 'لا خدمة بثّ في المصادر');
}

// ══════════════════════════════════════════════════════
console.log(`\n${'═'.repeat(54)}`);
console.log(fail === 0
  ? `✅ النتيجة: ${pass} ناجح · 0 فاشل — كل جملة في التظلّم مطابقة للكود`
  : `❌ النتيجة: ${pass} ناجح · ${fail} فاشل — لا تُرسل التظلّم قبل إصلاحها`);
console.log('═'.repeat(54) + '\n');
process.exit(fail === 0 ? 0 : 1);
