// ══════════════════════════════════════════════════════
// 🧪 العيلة — أرقام الأعمال المتعدّدة (context/WA_MULTI_LINE_PLAN.md) — اختبار بلا قاعدة
//   npx tsx test-wa-family.ts
// يغطّي: حياة كلّ خطّ (جاهزيّة، أقفال، أيّام الردود فقط، ويبهوك وتوقيع وجلسة) · موجِّه العيلة
// (الردّ من خطّ الوارد، نافذة ميتا، الأساسيّ، الدافئ، الانتقال، الإشعار، البارد، البثّ المتوازن، اختيار الموظّف)
// · مراحل التسخين وسقوفها وحارسها · شرط الجمهور · بقاء الأوضاع القديمة كما كانت.
// ══════════════════════════════════════════════════════

process.env.WA_TOKEN = 'test-token';
process.env.WA_PHONE_NUMBER_ID = '123';
process.env.OPENWA_URL = 'http://gw:2785';
process.env.OPENWA_API_KEY = 'k';
process.env.OPENWA_SESSION_ID = 's-don';
process.env.OPENWA_WEBHOOK_SECRET = 'secret-don-1234567890';
process.env.OPENWA_WEBHOOK_URL = 'http://backend:4000/api/whatsapp/hooks/openwa';
process.env.OPENWA2_API_KEY = 'k2';
process.env.OPENWA2_WEBHOOK_SECRET = 'secret-lucia-0987654321';

import crypto from 'crypto';

let pass = 0, fail = 0;
function ok(cond: boolean, name: string, extra = '') {
  if (cond) { pass++; } else { fail++; console.log('  ✗', name, extra); }
}
const H = 3600e3;
const ago = (h: number) => new Date(Date.now() - h * H);

(async () => {
  const L = await import('./src/services/wa-transport/lines.js');
  const R = await import('./src/services/wa-transport/router.js');
  const Settings = await import('./src/services/wa-transport/settings.js');
  const { __setTransportSettingsForTest } = Settings;
  const K = await import('./src/services/wa-transport/locks.js');
  const S = await import('./src/services/wa-transport/stages.js');
  const { sqlText } = await (async () => {
    const { PgDialect } = await import('drizzle-orm/pg-core');
    const d = new PgDialect();
    return { sqlText: (q: any) => d.sqlToQuery(q).sql };
  })();

  // ── السجلّ: الدون (١) ولوتشيا (٢) وميتا (٣) ──
  const DON = 1, LUCIA = 2, META = 3;
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', phone: '962789842240', sessionId: 's-don', apiKeyEnv: 'OPENWA_API_KEY', webhookSecretEnv: 'OPENWA_WEBHOOK_SECRET', sort: 0, persona: L.PERSONA_DON },
    { id: LUCIA, code: 'lucia', kind: 'web', phone: '962790000001', sessionId: 's-lucia', gatewayUrl: 'http://mafia-wa2:2785', apiKeyEnv: 'OPENWA2_API_KEY', webhookSecretEnv: 'OPENWA2_WEBHOOK_SECRET', sort: 1, persona: L.PERSONA_LUCIA },
    { id: META, code: 'meta', kind: 'cloud', sort: 100, persona: L.PERSONA_META },
  ]);

  console.log('— السجلّ');
  ok(L.webLinesOrLegacy().map(l => l.code).join(',') === 'don,lucia', 'خطّا أعمالٍ بالترتيب');
  ok(L.resolveWebLine(null)?.id === DON, 'الأوّل = الدون');
  ok(L.resolveWebLine(LUCIA)?.code === 'lucia', 'خطٌّ بعينه');
  ok(L.resolveWebLine(META) === null, 'ميتا ليس رقم أعمال');
  ok(L.cloudLine()?.id === META, 'صفّ ميتا');
  ok(L.flagSuffix(L.lineById(DON)) === '' && L.flagSuffix(L.lineById(LUCIA)) === ':lucia', 'مفاتيح الدون القديمة باقية، وغيره بلاحقة');
  const cfg = L.gatewayCfg(L.lineById(LUCIA)!);
  ok(cfg.url === 'http://mafia-wa2:2785' && cfg.key === 'k2' && cfg.sid === 's-lucia', 'بوّابة لوتشيا ومفتاحها من متغيّرها', JSON.stringify(cfg));
  ok(L.gatewayCfg(L.lineById(DON)!).url === 'http://gw:2785', 'الدون على OPENWA_URL كما كان');
  ok(L.webhookSecretOf(L.lineById(LUCIA)!) === 'secret-lucia-0987654321', 'سرّ ويبهوك لوتشيا');
  ok(L.clientFor(L.lineById(DON)!) !== L.clientFor(L.lineById(LUCIA)!), 'عميل بوّابةٍ لكلّ خطّ');

  console.log('— حياة كلّ خطّ: جاهزيّة وأقفال وأيّام الردود فقط');
  R.setWebReady(true, DON); R.setWebReady(true, LUCIA);
  R.setWebReady(false, LUCIA);
  ok(R.isLineReady(DON) && !R.isLineReady(LUCIA), 'تعطّل لوتشيا لا يمسّ الدون');
  ok(R.isWebReady() === true, 'بلا خطّ: أيّ خطٍّ جاهز يكفي');
  R.setWebReady(false, DON);
  ok(R.isWebReady() === false, 'كلّها معطّلة ⟵ غير جاهز');
  R.setWebReady(true, DON); R.setWebReady(true, LUCIA);
  K.suspendSending('اختبار', 'web', LUCIA);
  ok(K.channelSuspendedReason('web', LUCIA) === 'اختبار' && K.channelSuspendedReason('web', DON) === null, 'قفل لوتشيا لا يقفل الدون');
  ok(K.channelSuspendedReason('web') === null, 'بلا خطّ = الأوّل (الدون)');
  ok(K.allLocks().lines.lucia === 'اختبار' && K.allLocks().lines.don === null, 'allLocks لكلّ خطّ');
  __setTransportSettingsForTest({ mode: 'web_final' });
  ok(K.sendingSuspendedReason() === null, 'خطٌّ واحد مقفل ⟵ الإرسال ليس متوقّفاً كلّيّاً');
  K.suspendSending('اختبار٢', 'web', DON);
  ok(!!K.sendingSuspendedReason(), 'كلّ الخطوط مقفلة ⟵ متوقّف كلّيّاً');
  await K.resumeSending('web', DON); await K.resumeSending('web', LUCIA);
  R.setWebLinkedAt(new Date().toISOString(), LUCIA);
  R.setWebLinkedAt(ago(30 * 24).toISOString(), DON);
  ok(R.replyOnlyUntil(LUCIA) > 0 && R.replyOnlyUntil(DON) === 0, 'لوتشيا رُبطت اليوم ⟵ ردودٌ فقط، والدون حرّ');
  ok(/لوتشيا/.test(R.webLaneBlockedReason('timely', {}, LUCIA) || ''), 'سبب المنع يسمّي الشخصيّة');
  ok(R.webLaneBlockedReason('timely', {}, DON) === null, 'الدون يرسل الخدمة');
  ok(R.webLaneBlockedReason('timely', { otp: true }, LUCIA) === null, 'رمز التأكيد مستثنى');
  R.setWebLinkedAt(ago(30 * 24).toISOString(), LUCIA);

  console.log('— الأوضاع القديمة تبقى كما كانت (والخطّ يُختار)');
  const base = (o: any = {}) => ({ id: 1, phone: '0790000000', waPhone: '962790000000', channel: 'cloud', channelPin: null, cloudLastInboundAt: null, webLastInboundAt: null, lastInboundAt: null, ...o });
  __setTransportSettingsForTest({ mode: 'web_final', guard: { webBulk: true } });
  let p = R.pickChannel(base({ channel: 'web', lastLineId: LUCIA, webLastInboundAt: ago(1) }), 'reply');
  ok(p.channel === 'web' && p.lineId === LUCIA, 'web_final: الردّ من خطّ الوارد (لوتشيا)', JSON.stringify(p));
  p = R.pickChannel(base({ channel: 'web', lastLineId: LUCIA }), 'timely');
  ok(p.channel === 'web' && p.lineId === DON, 'web_final: غير الردّ من الأساسيّ/الأوّل', JSON.stringify(p));
  p = R.pickChannel(base({ channel: 'cloud', cloudLastInboundAt: ago(1) }), 'reply');
  ok(p.channel === 'cloud' && p.lineId === META, 'web_final: من راسل ميتا يُردّ عليه منها');
  K.suspendSending('x', 'web', DON);
  p = R.pickChannel(base({ channel: 'web' }), 'timely');
  ok(p.channel === 'web' && p.lineId === LUCIA, 'الأوّل مقفل ⟵ خطٌّ آخر غير مقفل', JSON.stringify(p));
  await K.resumeSending('web', DON);

  console.log('— 👨‍👩‍👦 وضع العيلة');
  const fam = (extra: any = {}) => __setTransportSettingsForTest({ mode: 'family', guard: { webBulk: true }, ...extra });
  fam();
  const warm = (ids: number[]) => ids.map((id, i) => ({ lineId: id, firstInboundAt: ago(100 + i), lastInboundAt: ago(10 + i) }));

  // الردّ
  p = R.pickChannel(base({ channel: 'web', lastLineId: LUCIA, primaryLineId: DON, webLastInboundAt: ago(0.1), lines: warm([DON, LUCIA]) }), 'reply');
  ok(p.channel === 'web' && p.lineId === LUCIA, 'الردّ يخرج من الخطّ الذي وصلت عليه', JSON.stringify(p));
  p = R.pickChannel(base({ channel: 'cloud', lastLineId: META, cloudLastInboundAt: ago(0.1), primaryLineId: DON, lines: warm([DON]) }), 'reply');
  ok(p.channel === 'cloud' && p.lineId === META, 'راسل سالفو ⟵ يردّ سالفو');
  R.setWebReady(false, LUCIA);
  p = R.pickChannel(base({ channel: 'web', lastLineId: LUCIA, primaryLineId: DON, lines: warm([DON, LUCIA]) }), 'reply');
  ok(p.channel === 'web' && p.lineId === LUCIA, 'خطّ الوارد معطّلٌ مؤقّتاً ⟵ الردّ ينتظر فيه (لا يتبدّل الصوت)');
  R.setWebReady(true, LUCIA);
  K.suspendSending('حظر', 'web', LUCIA);
  p = R.pickChannel(base({ channel: 'web', lastLineId: LUCIA, primaryLineId: DON, lines: warm([DON, LUCIA]) }), 'reply');
  ok(p.channel === 'web' && p.lineId === DON, 'خطّ الوارد مقفل ⟵ الردّ من خطٍّ دافئٍ آخر', JSON.stringify(p));
  await K.resumeSending('web', LUCIA);

  // نافذة ميتا أوّلاً لغير البثّ
  p = R.pickChannel(base({ cloudLastInboundAt: ago(2), primaryLineId: DON, lines: warm([DON]) }), 'timely');
  ok(p.channel === 'cloud', 'نافذة سالفو مفتوحة ⟵ التذكير منه');
  p = R.pickChannel(base({ cloudLastInboundAt: ago(2), primaryLineId: DON, lines: warm([DON]) }), 'bulk');
  ok(p.channel === 'web' && p.lineId === DON, 'لا بثّ من ميتا ولو نافذته مفتوحة');

  // الأساسيّ ثمّ الدافئ الآخر
  p = R.pickChannel(base({ primaryLineId: LUCIA, lines: warm([DON, LUCIA]) }), 'timely');
  ok(p.channel === 'web' && p.lineId === LUCIA, 'الأساسيّ (لوتشيا) أوّلاً', JSON.stringify(p));
  K.suspendSending('حظر', 'web', LUCIA);
  p = R.pickChannel(base({ primaryLineId: LUCIA, lines: warm([DON, LUCIA]) }), 'timely');
  ok(p.channel === 'web' && p.lineId === DON, 'الأساسيّ مقفل ⟵ خطٌّ آخر راسله');
  await K.resumeSending('web', LUCIA);
  R.setWebReady(false, LUCIA);
  p = R.pickChannel(base({ primaryLineId: LUCIA, lines: warm([DON, LUCIA]) }), 'timely');
  ok(p.lineId === DON, 'الأساسيّ معطّل ⟵ الجاهز الدافئ أوّلاً');
  p = R.pickChannel(base({ primaryLineId: LUCIA, lines: warm([LUCIA]) }), 'timely');
  ok(p.channel === 'web' && p.lineId === LUCIA, 'لا دافئ جاهزٌ غيره ⟵ ينتظر في طابور خطّه');
  R.setWebReady(true, LUCIA);

  // الانتقال
  fam({ family: { transition: 'on' } });
  p = R.pickChannel(base({ lines: [] }), 'timely');
  ok(p.channel === 'web' && p.lineId === DON && p.transition === true, 'الانتقال: الخدمة لمن لم يراسل من الأساسيّ كما اليوم', JSON.stringify(p));
  p = R.pickChannel(base({ lines: [] }), 'bulk');
  ok(p.channel === null, 'الانتقال لا يشمل البثّ — البثّ لمن راسل فقط');
  fam({ family: { transition: 'auto', transitionEndedAt: new Date().toISOString() } });
  ok(R.transitionActive() === false, 'auto وانتهت ⟵ لا انتقال');
  p = R.pickChannel(base({ lines: [], playerId: 9 }), 'timely');
  ok(p.channel === null && p.push === true && p.code === 'CHANNEL_UNAVAILABLE', 'بعد الانتقال: لا رقم يبدأ ⟵ إشعار', JSON.stringify(p));
  p = R.pickChannel(base({ lines: [] }), 'reply');
  ok(p.channel === null && !p.push, 'الردّ لا إشعار له');
  fam({ family: { transition: 'off', push: false } });
  p = R.pickChannel(base({ lines: [] }), 'invoice');
  ok(p.channel === null && !p.push, 'الإشعار مطفأ ⟵ لا push');

  // البارد المحدود: خطٌّ ناضج نظيف فقط
  fam({ family: { transition: 'off' } });
  S.__setStageForTest(DON, { stage: 3, coldCap: 3, coldSentToday: 0, ageDays: 40, cleanDays: 40 });
  S.__setStageForTest(LUCIA, { stage: 1, coldCap: 0 });
  p = R.pickChannel(base({ lines: [] }), 'invoice');
  ok(p.coldLineId === DON, 'البارد يُعرض من الناضج وحده', JSON.stringify(p));
  S.__setStageForTest(DON, { stage: 3, coldCap: 3, coldSentToday: 3, ageDays: 40, cleanDays: 40 });
  p = R.pickChannel(base({ lines: [] }), 'invoice');
  ok(p.coldLineId == null, 'سقف البارد ممتلئ ⟵ لا بارد');
  p = R.pickChannel(base({ lines: [] }), 'bulk');
  ok(p.coldLineId == null && !p.push, 'البثّ لا بارد ولا إشعار');

  // مراحل التسخين: الحارس في العيلة وحدها
  S.__setStageForTest(LUCIA, { stage: 0, next: { stage: 1, need: ['عمر 4 أيّام'] } });
  ok(/الحضانة/.test(R.webLaneBlockedReason('timely', {}, LUCIA) || ''), 'الحضانة: لا خدمة');
  ok(R.webLaneBlockedReason('reply', {}, LUCIA) === null, 'الحضانة: الردود تخرج');
  // راسلها قبل أكثر من ٢٤ ساعة ⟵ الحضانة تحجبها والخدمة من خطٍّ دافئٍ آخر
  const stale = [{ lineId: DON, firstInboundAt: ago(100), lastInboundAt: ago(10) }, { lineId: LUCIA, firstInboundAt: ago(100), lastInboundAt: ago(30) }];
  p = R.pickChannel(base({ primaryLineId: LUCIA, lines: stale }), 'timely');
  ok(p.lineId === DON, 'الأساسيّ في الحضانة ⟵ خطٌّ دافئٌ آخر', JSON.stringify(p));
  // 💬 (2026-12-14) من راسل الرقم خلال ٢٤ ساعة: فاتورته وتثبيته يخرجان منه ولو في الحضانة — البثّ والحجز اليدويّ لا
  ok(R.webLaneBlockedReason('invoice', { recentInbound: true }, LUCIA) === null, 'الحضانة + راسل للتوّ: الفاتورة تخرج');
  ok(R.webLaneBlockedReason('timely', { recentInbound: true }, LUCIA) === null, 'الحضانة + راسل للتوّ: التثبيت يخرج');
  ok(/الحضانة/.test(R.webLaneBlockedReason('invoice', {}, LUCIA) || ''), 'الحضانة بلا حديثٍ قائم: الفاتورة محجوبة');
  p = R.pickChannel(base({ primaryLineId: LUCIA, lines: warm([DON, LUCIA]) }), 'invoice');
  ok(p.channel === 'web' && p.lineId === LUCIA, 'فاتورة لمن راسل لوتشيا (في الحضانة) قبل ١١ ساعة ⟵ من لوتشيا', JSON.stringify(p));
  S.__setStageForTest(DON, { stage: 0 });
  p = R.pickChannel(base({ primaryLineId: DON, lines: [{ lineId: DON, firstInboundAt: ago(5), lastInboundAt: ago(0.1) }, { lineId: LUCIA, firstInboundAt: ago(5), lastInboundAt: ago(0.1) }] }), 'invoice');
  ok(p.channel === 'web' && !p.push, 'الرقمان في الحضانة و«شو الحساب» للتوّ ⟵ واتساب لا إشعار (عامر)', JSON.stringify(p));
  S.__setStageForTest(DON, { stage: 3, coldCap: 3, coldSentToday: 3, ageDays: 40, cleanDays: 40 });
  S.__setStageForTest(LUCIA, { stage: 0, hold: true });
  ok(/يدويّاً/.test(R.webLaneBlockedReason('invoice', { recentInbound: true }, LUCIA) || ''), 'الحجز اليدويّ يبقى حاجباً ولو راسل للتوّ');
  S.__setStageForTest(LUCIA, { stage: 0, hold: false });
  S.__setStageForTest(LUCIA, { stage: 1 });
  ok(/لا بثّ/.test(R.webLaneBlockedReason('bulk', {}, LUCIA) || ''), 'الخدمة: لا بثّ');
  ok(R.webLaneBlockedReason('timely', {}, LUCIA) === null, 'الخدمة: تذكيرٌ مسموح');
  __setTransportSettingsForTest({ mode: 'web_final', guard: { webBulk: true } });
  ok(R.webLaneBlockedReason('bulk', {}, LUCIA) === null, 'الأوضاع القديمة لا تعرف المراحل');
  fam();

  // 🔓 قيود المراحل مرفوعة عن رقمٍ بعينه (قرار المالك 2026-12-15): بثٌّ لمن راسله، بسقف يومه المضبوط
  S.__setStageForTest(DON, { stage: 1, ageDays: 4, cleanDays: 4 }); S.__setStageForTest(LUCIA, { stage: 0 });
  ok(/لا بثّ/.test(R.webLaneBlockedReason('bulk', {}, DON) || ''), 'قبل الرفع: الخدمة لا تبثّ');
  fam({ guard: { webBulk: true, stageFree: { don: 100 } } });
  ok(Settings.stageFreeCap('don') === 100 && Settings.stageFreeCap('lucia') === null, 'السقف لرمز الرقم وحده');
  ok(R.webLaneBlockedReason('bulk', {}, DON) === null, 'بعد الرفع: البثّ من الدون يخرج');
  ok(R.webLaneBlockedReason('timely', {}, DON) === null, 'بعد الرفع: الخدمة تخرج');
  ok(/الحضانة/.test(R.webLaneBlockedReason('bulk', {}, LUCIA) || ''), 'لوتشيا لم تُرفع عنها القيود');
  ok(R.pickChannel(base({ lines: warm([DON]) }), 'bulk').lineId === DON, 'من راسل الدون يأتيه البثّ منه');
  ok(R.pickChannel(base({ lines: [] }), 'bulk').channel === null, 'الرفع لا يفتح البثّ لمن لم يراسله');
  fam({ guard: { webBulk: false, stageFree: { don: 100 } } });
  ok(R.pickChannel(base({ lines: warm([DON]) }), 'bulk').channel === null, 'مفتاح البثّ المطفأ يبقى حاكماً');
  fam({ guard: { webBulk: true, stageFree: { don: 100 } } });
  S.__setStageForTest(DON, { stage: 1, hold: true });
  ok(/يدويّاً/.test(R.webLaneBlockedReason('bulk', {}, DON) || ''), 'الحجز اليدويّ يبقى حاجباً');
  S.__setStageForTest(DON, { stage: 1, hold: false });
  ok(Settings.normalizeSettings({ guard: { stageFree: { don: 100, lucia: 0, 'X!': 5 } } }).guard.stageFree?.don === 100
    && !('lucia' in (Settings.normalizeSettings({ guard: { stageFree: { lucia: 0 } } }).guard.stageFree || {})), 'الصفر يعيد الرقم إلى مراحله، والرمز الغريب يُرمى');
  __setTransportSettingsForTest({ mode: 'web_final', guard: { webBulk: true, stageFree: { don: 100 } } as any });
  ok(Settings.stageFreeCap('don') === null, 'الرفع للعيلة وحدها');
  fam();

  // البثّ المتوازن
  S.__setStageForTest(DON, { stage: 2, bulkCap: 30 }); S.__setStageForTest(LUCIA, { stage: 2, bulkCap: 30 });
  R.__resetBulkLoad();
  const counts: Record<number, number> = { [DON]: 0, [LUCIA]: 0 };
  for (let i = 0; i < 20; i++) { const x = R.pickChannel(base({ id: 100 + i, lines: warm([DON, LUCIA]) }), 'bulk'); if (x.lineId) { counts[x.lineId]++; R.noteBulkAssigned(x.lineId); } }
  const pv = R.pickChannel(base({ lines: warm([DON, LUCIA]) }), 'bulk').lineId;
  ok(R.pickChannel(base({ lines: warm([DON, LUCIA]) }), 'bulk').lineId === pv, 'المعاينة (بلا تسجيل) لا تحرّك التوزيع');
  ok(counts[DON] === 10 && counts[LUCIA] === 10, 'من راسل الاثنين يتوزّع بثّه بالتساوي', JSON.stringify(counts));
  const one = R.pickChannel(base({ lines: warm([LUCIA]) }), 'bulk');
  ok(one.lineId === LUCIA, 'من راسل لوتشيا وحدها يأتيه بثّها منها');
  ok(R.pickChannel(base({ lines: [] }), 'bulk').channel === null, 'من لم يراسل أحداً لا يأتيه بثّ');
  fam({ guard: { webBulk: false } });
  ok(R.pickChannel(base({ lines: warm([DON]) }), 'bulk').channel === null, 'حماية الرقم (webBulk مطفأ) تسري في العيلة');
  fam();

  // اختيار الموظّف
  p = R.pickChannel(base({ lines: warm([DON]) }), 'reply', { lineId: LUCIA });
  ok(p.channel === null && /لم يراسل لوتشيا/.test(p.reason || ''), 'الموظّف لا يبدأ من رقمٍ لم يراسله اللاعب', p.reason);
  p = R.pickChannel(base({ lines: warm([DON, LUCIA]) }), 'reply', { lineId: LUCIA });
  ok(p.channel === 'web' && p.lineId === LUCIA, 'الموظّف يختار رقماً راسله');
  p = R.pickChannel(base({ cloudLastInboundAt: ago(30), lines: warm([DON]) }), 'reply', { lineId: META });
  ok(p.channel === null && p.code === 'WINDOW_EXPIRED', 'سالفو مغلقٌ مجلسه ⟵ لا');
  p = R.pickChannel(base({ cloudLastInboundAt: ago(3), lines: warm([DON]) }), 'reply', { lineId: META });
  ok(p.channel === 'cloud', 'سالفو ومجلسه مفتوح ⟵ نعم');

  // بلا خطوط محمّلة (isFreeWindowOpen وأشباهها): الأساسيّ وخطّ آخر وارد دافئان حتماً
  ok([...R.warmLineIds(base({ primaryLineId: DON, lastLineId: LUCIA, webLastInboundAt: ago(1) }))].sort().join(',') === `${DON},${LUCIA}`, 'الدفء بلا جدول: الأساسيّ وآخر وارد');

  console.log('— شرط الجمهور (reachableSql)');
  fam({ family: { transition: 'off' } });
  S.__setStageForTest(DON, { stage: 2, bulkCap: 30 }); S.__setStageForTest(LUCIA, { stage: 2, bulkCap: 30 });
  const bulkSql = sqlText(R.reachableSql('c', 'bulk'));
  ok(/wa_conv_lines/.test(bulkSql) && !/cloud_last_inbound_at/.test(bulkSql), 'البثّ: من راسل خطّاً يخرج منه البثّ، بلا ميتا', bulkSql);
  const timelySql = sqlText(R.reachableSql('c', 'timely'));
  ok(/cloud_last_inbound_at/.test(timelySql) && /wa_conv_lines/.test(timelySql) && !/TRUE/.test(timelySql), 'الخدمة: نافذة ميتا أو الدفء', timelySql);
  fam({ family: { transition: 'on' } });
  ok(/TRUE/.test(sqlText(R.reachableSql('c', 'timely'))), 'الانتقال: الخدمة تصل الجميع');

  console.log('— مراحل التسخين (دوالّ نقيّة)');
  ok(S.stageFor(2, 50, 2) === 0, 'عمر يومين ⟵ حضانة');
  ok(S.stageFor(4, 20, 3) === 1, 'عتبة الخدمة بالضبط');
  ok(S.stageFor(4, 19, 3) === 0, 'تنقص شخصاً ⟵ حضانة');
  ok(S.stageFor(20, 100, 7) === 2, 'الدفء');
  ok(S.stageFor(14, 40, 7) === 2, 'عتبة الدفء بالضبط: ٤٠ شخصاً (قرار المالك 2026-12-14)');
  ok(S.stageFor(14, 39, 7) === 1, 'تنقص شخصاً ⟵ الخدمة');
  ok(S.stageFor(13, 59, 7) === 1, 'العمر وحده يبقى شرطاً ⟵ الخدمة');
  ok(S.stageFor(40, 250, 10) === 2, 'بلا حادثة ١٠ أيّام فقط ⟵ لا نضج');
  ok(S.stageFor(40, 250, 20) === 3, 'النضج');
  ok(S.stageBulkCapFor(2, 14) === 30 && S.stageBulkCapFor(2, 28) === 50 && S.stageBulkCapFor(2, 200) === 150 && S.stageBulkCapFor(1, 100) === 0, 'سقف البثّ ٣٠ +١٠ أسبوعيّاً حتّى ١٥٠');
  fam();
  ok(S.coldCapFor(3, 30, 30) === 3 && S.coldCapFor(3, 58, 40) === 7 && S.coldCapFor(3, 200, 200) === 8, 'البارد ٣ +١ أسبوعيّاً حتّى ٨');
  ok(S.coldCapFor(3, 60, 20) === 0, 'حادثةٌ قبل أقلّ من ٣٠ يوماً ⟵ لا بارد');
  ok(S.coldCapFor(2, 60, 60) === 0, 'غير الناضج لا بارد');

  console.log('— الويبهوك لكلّ خطّ');
  const H2 = await import('./src/services/wa-transport/web.health.js');
  ok(H2.webhookUrlFor(L.lineById(DON)!) === process.env.OPENWA_WEBHOOK_URL, 'الدون على الرابط كما كان');
  ok(H2.webhookUrlFor(L.lineById(LUCIA)!) === `${process.env.OPENWA_WEBHOOK_URL}?line=lucia`, 'لوتشيا بلاحقتها');
  const inb = await import('./src/services/wa-transport/web.inbound.js');
  const raw = Buffer.from(JSON.stringify({ event: 'x', sessionId: 's-lucia' }));
  const sig = (secret: string) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  ok(inb.verifyOpenWaSignature(raw, sig('secret-lucia-0987654321'), 'lucia') === true, 'توقيع لوتشيا بسرّها');
  ok(inb.verifyOpenWaSignature(raw, sig('secret-don-1234567890'), 'lucia') === false, 'سرّ الدون لا يفتح ويبهوك لوتشيا');
  ok(inb.verifyOpenWaSignature(raw, sig('secret-don-1234567890')) === true, 'الدون بلا لاحقة كما كان');
  ok(inb.verifyOpenWaSignature(raw, sig('secret-lucia-0987654321'), 'nobody') === false, 'رمز خطٍّ مجهول يُرفض');
  ok(await inb.handleOpenWaEvent({ event: 'noop', sessionId: 's-don' } as any, 'lucia') === 'foreign-session', 'جلسة الدون على ويبهوك لوتشيا ⟵ غريبة');
  ok(await inb.handleOpenWaEvent({ event: 'noop', sessionId: 's-lucia' } as any, 'lucia') === 'ignored', 'جلسة لوتشيا على ويبهوكها ⟵ تُقبل');
  ok(await inb.handleOpenWaEvent({ event: 'noop', sessionId: 's-don' } as any) === 'ignored', 'الدون بلا لاحقة ⟵ يُقبل');
  ok(await inb.handleOpenWaEvent({ event: 'noop', sessionId: 's-lucia' } as any) === 'foreign-session', 'جلسة لوتشيا على ويبهوك الدون ⟵ غريبة');
  ok(await inb.handleOpenWaEvent({ event: 'noop' } as any, 'ghost') === 'unknown-line', 'خطٌّ مجهول');

  console.log('— إحياء جلسةٍ أُطفئت وهي ما زالت مربوطة (لوتشيا 2026-12-15 ١٧:٠٧–١٩:٤٢)');
  const dead = { status: 'disconnected', engineLoaded: false as boolean | undefined, linkedAt: '2026-12-11T09:56:28Z' as string | null,
    disconnectReason: 'liveness probe failed (watchdog)', locked: null as string | null, msSinceRevive: Infinity };
  ok(H2.needsRevive(dead) === true, 'المحرّك مُطفأ والرقم مربوط ⟵ تُشغَّل');
  ok(H2.needsRevive({ ...dead, engineLoaded: true }) === false, 'البوّابة تعيد الاتّصال بنفسها ⟵ لا نتدخّل');
  ok(H2.needsRevive({ ...dead, engineLoaded: undefined }) === false, 'بوّابةٌ لا تخبر عن محرّكها ⟵ لا نخمّن');
  ok(H2.needsRevive({ ...dead, status: 'ready' }) === false, 'جاهزة');
  ok(H2.needsRevive({ ...dead, status: 'qr_ready' }) === false, 'تنتظر رمز الربط');
  ok(H2.needsRevive({ ...dead, status: 'initializing' }) === false, 'تقلع الآن');
  ok(H2.needsRevive({ ...dead, linkedAt: null }) === false, 'لا يوم ربط (فُكّ ربطها أو لم تُربط قطّ)');
  ok(H2.needsRevive({ ...dead, disconnectReason: 'LOGOUT' }) === false, 'فكّ ربطٍ نهائيّ ⟵ نحن أوقفناها عمداً');
  ok(H2.needsRevive({ ...dead, locked: 'رقم الأعمال غير مربوط: UNPAIRED' }) === false, 'قفل «غير مربوط» ⟵ الربط قرارٌ بشريّ');
  ok(H2.needsRevive({ ...dead, msSinceRevive: 60e3 }) === false, 'محاولةٌ قبل دقيقة ⟵ ننتظر');
  ok(H2.needsRevive({ ...dead, msSinceRevive: 5 * 60e3 }) === true, 'بعد ٥ دقائق ⟵ نحاول من جديد');

  console.log('— إعادة التشغيل تعيد محاولة التشغيل ولا تبتلع فشله');
  const C = await import('./src/services/wa-transport/openwa.client.js');
  const calls: string[] = []; let startFails = 2;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    const p = String(url).replace(/^.*\/sessions\/[^/]+/, '');
    calls.push(`${init?.method} ${p}`);
    if (p === '/start' && startFails-- > 0) return new Response(JSON.stringify({ message: 'busy' }), { status: 409 });
    return new Response('{}', { status: 200 });
  }) as any;
  const gwT = C.makeClient(() => ({ url: 'http://gw', key: 'k', sid: 's' }));
  await gwT.restart({ waitMs: 0 });
  ok(calls[0] === 'POST /stop' && calls.filter(c => c === 'POST /start').length === 3, 'التشغيل يُعاد حتّى ينجح (فشل مرّتين ثمّ نجح)', calls.join(','));
  startFails = 9; calls.length = 0;
  let threw = false;
  try { await gwT.restart({ waitMs: 0 }); } catch { threw = true; }
  ok(threw && calls.filter(c => c === 'POST /start').length === 3, 'فشل التشغيل في المحاولات الثلاث يُرمى ولا يُبتلع', calls.join(','));
  globalThis.fetch = realFetch;

  console.log(`\n${fail ? '❌' : '✅'} wa-family: ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
