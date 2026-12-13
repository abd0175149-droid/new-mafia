// ══════════════════════════════════════════════════════
// 🧪 البثّ في العيلة ب١ — التوزيع · مفتاح لكلّ رقم · سالفو أوّلاً · الصلاحيّة · «منذ» · أسباب من لا يصله — بلا قاعدة
//   npx tsx test-wa-broadcast-family.ts
// ══════════════════════════════════════════════════════

process.env.WA_TOKEN = 'test-token';
process.env.WA_PHONE_NUMBER_ID = '123';
process.env.OPENWA_URL = 'http://gw:2785';
process.env.OPENWA_API_KEY = 'k';
process.env.OPENWA_SESSION_ID = 's-don';
process.env.OPENWA2_API_KEY = 'k2';

import fs from 'fs';

let pass = 0, fail = 0;
function ok(cond: boolean, name: string, extra = '') {
  if (cond) { pass++; } else { fail++; console.log('  ✗', name, extra); }
}
const H = 3600e3;
const realNow = Date.now;
/** الساعة بتوقيت عمّان اليوم (للاختبارات التي تعتمد ساعات سالفو) */
const setAmman = (h: number, m = 0) => { const d = new Date(realNow()); const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h - 3, m); Date.now = () => t; };
const ago = (h: number) => new Date(Date.now() - h * H);

(async () => {
  const L = await import('./src/services/wa-transport/lines.js');
  const R = await import('./src/services/wa-transport/router.js');
  const { __setTransportSettingsForTest, normalizeSettings } = await import('./src/services/wa-transport/settings.js') as any;

  const DON = 1, LUCIA = 2, META = 3, OLD = 4;
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', phone: '962789842240', sessionId: 's-don', apiKeyEnv: 'OPENWA_API_KEY', sort: 0, persona: L.PERSONA_DON },
    { id: LUCIA, code: 'lucia', kind: 'web', phone: '962787179797', sessionId: 's-lucia', gatewayUrl: 'http://mafia-wa2:2785', apiKeyEnv: 'OPENWA2_API_KEY', sort: 1, persona: L.PERSONA_LUCIA },
    { id: META, code: 'meta', kind: 'cloud', phone: '962781495972', sort: 100, persona: L.PERSONA_META },
    { id: OLD, code: 'old', kind: 'web', phone: '962790000099', enabled: false, retired: true, sort: 900, persona: { ...L.PERSONA_DON, name: 'الرقم القديم' } },
  ]);
  R.setWebReady(true, DON); R.setWebReady(true, LUCIA);
  const fam = (guard: any = {}) => __setTransportSettingsForTest({ mode: 'family', guard: { webBulk: false, serviceFrom: '09:00', serviceTo: '00:15', replyOnlyDays: 0, ...guard } });
  const base = (o: any = {}) => ({ id: 1, phone: '0790000000', waPhone: '962790000000', channel: 'web', channelPin: null, cloudLastInboundAt: null, webLastInboundAt: null, lastInboundAt: null, ...o });
  const warm = (ids: number[]) => ids.map((id, i) => ({ lineId: id, firstInboundAt: ago(100 + i), lastInboundAt: ago(30 + i) }));

  console.log('— مفتاح لكلّ رقم');
  fam({ webBulk: false });
  ok(!R.bulkOnFor(L.lineById(DON)) && !R.bulkOnFor(L.lineById(META)), 'بلا ضبطٍ للرقم ⟵ يتبع العامّ (مطفأ)');
  fam({ webBulk: false, bulkLines: { don: true } });
  ok(R.bulkOnFor(L.lineById(DON)) && !R.bulkOnFor(L.lineById(LUCIA)), 'الدون مفتوح ولوتشيا تتبع العامّ');
  ok(R.webLaneBlockedReason('bulk', {}, DON) === null, 'لا حجب للدون');
  const lr = R.webLaneBlockedReason('bulk', {}, LUCIA) || '';
  ok(/البثّ من «لوتشيا» مطفأ/.test(lr), 'سبب لوتشيا باسمها', lr);
  fam({ webBulk: true, bulkLines: { lucia: false } });
  ok(R.bulkOnFor(L.lineById(DON)) && !R.bulkOnFor(L.lineById(LUCIA)), 'العامّ مفتوح ولوتشيا مطفأة وحدها');
  __setTransportSettingsForTest({ mode: 'web_final', guard: { webBulk: false, bulkLines: { don: true }, serviceFrom: '09:00', serviceTo: '00:15', replyOnlyDays: 0 } });
  ok(/موقوفة لحماية الرقم/.test(R.webLaneBlockedReason('bulk', {}, DON) || ''), 'الأوضاع القديمة: المفتاح العامّ وحده كما كان');
  const n1 = normalizeSettings({ guard: { bulkLines: { don: true, lucia: false, 'bad key!': true, meta: 'yes' } } });
  ok(JSON.stringify(n1.guard.bulkLines) === JSON.stringify({ don: true, lucia: false }), 'التطبيع: رموزٌ صحيحة وقيمٌ منطقيّة فقط', JSON.stringify(n1.guard.bulkLines));
  ok(JSON.stringify(normalizeSettings({}).guard.bulkLines) === '{}', 'الافتراضيّ فارغ');

  console.log('— سالفو أوّلاً (مجلسٌ فيه ساعتان، ١١–٢١، مفتاحه)');
  fam({ webBulk: true });
  setAmman(14);
  const both = { primaryLineId: DON, lines: [...warm([DON, LUCIA]), { lineId: META, firstInboundAt: ago(200), lastInboundAt: ago(3) }] };
  let p = R.pickChannel(base({ ...both, cloudLastInboundAt: ago(3) }), 'bulk', { salvo: true });
  ok(p.channel === 'cloud' && p.lineId === META, 'مجلسه مفتوح ⟵ سالفو', JSON.stringify(p));
  p = R.pickChannel(base({ ...both, cloudLastInboundAt: ago(3) }), 'bulk');
  ok(p.channel === 'web', 'بلا طلب سالفو (العروض والمتابعات) ⟵ أرقام الأعمال كما كانت', JSON.stringify(p));
  p = R.pickChannel(base({ ...both, cloudLastInboundAt: ago(22.5) }), 'bulk', { salvo: true });
  ok(p.channel === 'web', 'بقي في مجلسه ساعة ونصف ⟵ لا سالفو', JSON.stringify(p));
  p = R.pickChannel(base({ ...both, cloudLastInboundAt: ago(21.9) }), 'bulk', { salvo: true });
  ok(p.channel === 'cloud', 'بقي ساعتان وأكثر ⟵ سالفو');
  setAmman(10, 59);
  p = R.pickChannel(base({ ...both, cloudLastInboundAt: ago(1) }), 'bulk', { salvo: true });
  ok(p.channel === 'web', '١٠:٥٩ ⟵ خارج ساعاته', JSON.stringify(p));
  setAmman(21, 0);
  ok(R.pickChannel(base({ ...both, cloudLastInboundAt: ago(1) }), 'bulk', { salvo: true }).channel === 'web', '٢١:٠٠ ⟵ خارج ساعاته');
  setAmman(20, 59);
  ok(R.pickChannel(base({ ...both, cloudLastInboundAt: ago(1) }), 'bulk', { salvo: true }).channel === 'cloud', '٢٠:٥٩ ⟵ داخل ساعاته');
  fam({ webBulk: true, bulkLines: { meta: false } });
  ok(R.pickChannel(base({ ...both, cloudLastInboundAt: ago(1) }), 'bulk', { salvo: true }).channel === 'web', 'مفتاح سالفو مطفأ ⟵ أرقام الأعمال');
  fam({ webBulk: false, bulkLines: { meta: true } });
  p = R.pickChannel(base({ cloudLastInboundAt: ago(1), lines: [{ lineId: META, firstInboundAt: ago(2), lastInboundAt: ago(1) }] }), 'bulk', { salvo: true });
  ok(p.channel === 'cloud', 'سالفو وحده مفتوح ومن راسله وحده ⟵ يصله', JSON.stringify(p));
  p = R.pickChannel(base({ cloudLastInboundAt: ago(23), lines: [{ lineId: META, firstInboundAt: ago(30), lastInboundAt: ago(23) }] }), 'bulk', { salvo: true });
  ok(p.channel === null, 'مجلسه لا يتّسع ولم يراسل غيره ⟵ لا يصله');
  ok(R.salvoBulkOk(base({ cloudLastInboundAt: ago(1) })) && !R.salvoBulkOk(base({ cloudLastInboundAt: null })), 'salvoBulkOk');

  console.log('— التوازن');
  fam({ webBulk: true });
  setAmman(14);
  R.__resetBulkLoad();
  p = R.pickChannel(base({ primaryLineId: LUCIA, lines: warm([DON, LUCIA]) }), 'bulk', { salvo: true });
  ok(p.lineId === LUCIA, 'التعادل ⟵ الأساسيّ', JSON.stringify(p));
  R.setBulkLoadFloor(LUCIA, 5);
  p = R.pickChannel(base({ primaryLineId: LUCIA, lines: warm([DON, LUCIA]) }), 'bulk');
  ok(p.lineId === DON, 'أرضيّة القاعدة (بعد إعادة التشغيل) تحرّك التوازن', JSON.stringify(p));
  R.setBulkLoadFloor(LUCIA, 2);
  ok(R.loadOf(LUCIA) === 5, 'الأرضيّة لا تُنزل العدّاد');
  R.noteBulkAssigned(DON); R.noteBulkAssigned(DON);
  ok(R.loadOf(DON) === 2, 'ما يُكتب يزيد العدّاد');
  const pl = new Map<number, number>([[DON, 10]]);
  p = R.pickChannel(base({ primaryLineId: DON, lines: warm([DON, LUCIA]) }), 'bulk', { bulkLoad: pl });
  ok(p.lineId === LUCIA, 'المعاينة تحاكي الحمل بلا تحريك العدّاد', JSON.stringify(p));
  ok(R.loadOf(DON) === 2, 'العدّاد لم يتحرّك');
  fam({ webBulk: true, bulkLines: { lucia: false } });
  R.__resetBulkLoad();
  p = R.pickChannel(base({ primaryLineId: LUCIA, lines: warm([DON, LUCIA]) }), 'bulk');
  ok(p.lineId === DON, 'لوتشيا مطفأة ⟵ الدون ولو كانت الأساسيّ');
  p = R.pickChannel(base({ primaryLineId: LUCIA, lines: warm([LUCIA]) }), 'bulk');
  ok(p.channel === null && /لوتشيا/.test(p.reason || ''), 'من راسل لوتشيا وحدها ⟵ لا يصله، والسبب باسمها', JSON.stringify(p));

  console.log('— خطوط البثّ (لـ«منذ» والأسباب)');
  fam({ webBulk: true });
  setAmman(14);
  let ids = R.bulkLineIds({ salvo: true });
  ok(ids.web.join(',') === `${DON},${LUCIA}` && ids.cloud === META, 'الكلّ مفتوح', JSON.stringify(ids));
  ok(R.bulkLineIds().cloud === null, 'بلا طلب سالفو ⟵ أرقام الأعمال وحدها');
  setAmman(22);
  ok(R.bulkLineIds({ salvo: true }).cloud === null, 'خارج ساعاته ⟵ بلا سالفو');
  fam({ webBulk: true, bulkLines: { lucia: false } });
  setAmman(14);
  ids = R.bulkLineIds({ salvo: true });
  ok(ids.web.join(',') === `${DON}`, 'لوتشيا مطفأة ⟵ خارج الخطوط', JSON.stringify(ids));
  ok(!ids.web.includes(OLD), 'الرقم القديم ليس خطّ بثّ');

  console.log('— الصلاحيّة');
  const B = await import('./src/services/whatsapp-broadcast.service.js');
  const now = realNow();
  ok(B.bulkExpiryFrom(new Date(now + 5 * H), now) === new Date(now + 5 * H).toISOString(), 'فعاليّة قادمة ⟵ موعدها');
  ok(B.bulkExpiryFrom(new Date(now - H), now) === new Date(now + 48 * H).toISOString(), 'فعاليّة مضت ⟵ ٤٨ ساعة');
  ok(B.bulkExpiryFrom(null, now) === new Date(now + 48 * H).toISOString(), 'بلا فعاليّة ⟵ ٤٨ ساعة');
  ok(B.BULK_TTL_MS === 48 * H, '٤٨ ساعة');

  console.log('— أسباب من لا يصله');
  const f0 = { opt: false, famWeb: false, openWeb: false, openSince: true, metaAny: false, oldAny: false, salvoNow: false };
  ok(B.classifyUnreachable({ ...f0, opt: true, openWeb: true }) === 'optout', 'المعتذر أوّلاً');
  ok(B.classifyUnreachable({ ...f0, famWeb: true, openWeb: true, openSince: false }) === 'since', 'راسل قبل «منذ»');
  ok(B.classifyUnreachable({ ...f0, famWeb: true }) === 'line_off', 'راسل رقماً مطفأً');
  ok(B.classifyUnreachable({ ...f0, metaAny: true, oldAny: true }) === 'meta_closed', 'سالفو قبل القديم');
  ok(B.classifyUnreachable({ ...f0, oldAny: true }) === 'old_only', 'القديم وحده');
  ok(B.classifyUnreachable(f0) === 'never', 'لم يراسل أحداً');
  ok(B.classifyUnreachable({ ...f0, famWeb: true, openWeb: true }) === 'excluded', 'كان يصله ⟵ استُثني');
  ok(B.classifyUnreachable({ ...f0, metaAny: true, salvoNow: true }) === 'excluded', 'سالفو كان يحمله ⟵ استُثني');
  ok(Object.keys(B.UNREACHABLE_AR).length === 7 && Object.values(B.UNREACHABLE_AR).every((v: any) => /[ء-ي]/.test(v)), 'لكلّ سببٍ نصٌّ عربيّ');

  console.log('— الربط');
  const bs = fs.readFileSync('src/services/whatsapp-broadcast.service.ts', 'utf8');
  ok(/const bmeta = \{ salvoBulk: true, _expiresAt: expiresAt, broadcastId: row\.id \}/.test(bs) && (bs.match(/meta: tmeta/g) || []).length === 3 && /const tmeta = voices \? \{ \.\.\.bmeta,/.test(bs), 'البثّ يطلب سالفو ويحمل صلاحيّته (نصّ وصورة وفيديو)');
  ok(/reachableSql\('c', 'bulk', 15, \{ salvo: true \}\)/.test(bs) && /pickChannel\(routeOf\(x\), 'bulk', \{ bulkLoad: previewLoad, salvo: true \}\)/.test(bs), 'المعاينة بسالفو');
  ok(/wcl\.last_inbound_at >= \$\{famSince\}\s*AND wcl\.line_id IN/.test(bs), '«منذ» على خطوط البثّ وحدها');
  ok(/\.sort\(\(a, b\) => a\.k - b\.k \|\| a\.i - b\.i\)/.test(bs), 'المقيَّد قبل المرن، ثمّ الترتيب الأصليّ');
  ok(/const any = \[\.\.\.webLines\(\), cloudLine\(\)\]\.some\(l => !!l && bulkOnFor\(l\)\)/.test(bs), 'المنع العامّ: يكفي رقمٌ واحد مفتوح');
  const inbox = fs.readFileSync('src/services/whatsapp-inbox.service.ts', 'utf8');
  ok(/salvo: lane === 'bulk' && input\.meta\?\.salvoBulk === true/.test(inbox), 'sendMessage يمرّر طلب سالفو للبثّ وحده');
  const wt = fs.readFileSync('src/services/wa-transport/web.transport.ts', 'utf8');
  ok(/export async function expireStaleBulk/.test(wt) && /void expireStaleBulk\(\)/.test(wt), 'كنس المنتهي كلّ دقيقة');
  ok(/lane === 'bulk' \? EXPIRED_BULK/.test(wt), 'العامل يُسقط المنتهي بسبب البثّ');
  const st = fs.readFileSync('src/services/wa-transport/stages.ts', 'utf8');
  ok(/setBulkLoadFloor\(Number\(x\.line_id\), Number\(x\.n\)\)/.test(st), 'أرضيّة التوازن من القاعدة كلّ دورة');
  const routes = fs.readFileSync('src/routes/wa-lines.routes.ts', 'utf8');
  ok(/bulk: \{ on: bulkOnFor\(l\), set: typeof transportSettings\(\)\.guard\.bulkLines\?\.\[l\.code\] === 'boolean' \}/.test(routes), 'حالة مفتاح كلّ رقم في شاشته');
  const ls = fs.readFileSync('../frontend/src/app/admin/whatsapp/LinesSection.tsx', 'utf8');
  ok(/guard: \{ bulkLines: \{ \[l\.code\]: v \} \}/.test(ls), 'المفتاح في بطاقة الرقم');
  const bt = fs.readFileSync('../frontend/src/app/admin/whatsapp/BroadcastTab.tsx', 'utf8');
  ok(/aud\.unreachable/.test(bt), 'الأسباب في صفحة البثّ');

  Date.now = realNow;
  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
