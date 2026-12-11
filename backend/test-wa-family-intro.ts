// ══════════════════════════════════════════════════════
// 🧪 العيلة ق٥ — التعارف والهديّة والرمز الذي يرسله اللاعب — اختبار بلا قاعدة
//   npx tsx test-wa-family-intro.ts
// يغطّي: أفراد العيلة وروابطهم (بلا إيموجي) · تحيّة البطاقة · نصّ الإعلان بصوت كاتبه · من يكتبه · عنوان الإشعار
// · الربط: الوارد قبل البوت، الرمز الوارد لا يُقبل في التأكيد اليدويّ، الهديّة مرّة، الإعلان بعلمين.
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

(async () => {
  const L = await import('./src/services/wa-transport/lines.js');
  const F = await import('./src/services/wa-transport/family.js');
  const { __setTransportSettingsForTest } = await import('./src/services/wa-transport/settings.js');

  const DON = 1, LUCIA = 2, META = 3, NOPHONE = 4, NOKEY = 5;
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', phone: '962789842240', sessionId: 's-don', sort: 0, persona: L.PERSONA_DON },
    { id: META, code: 'meta', kind: 'cloud', phone: '0781495972', sort: 100, persona: L.PERSONA_META },
    { id: LUCIA, code: 'lucia', kind: 'web', phone: '962790000001', sessionId: 's-lucia', gatewayUrl: 'http://mafia-wa2:2785', apiKeyEnv: 'OPENWA2_API_KEY', sort: 1, persona: L.PERSONA_LUCIA },
    { id: NOPHONE, code: 'x', kind: 'web', phone: '', sort: 2, persona: { ...L.PERSONA_LUCIA, name: 'بلا هاتف' } },
    { id: NOKEY, code: 'y', kind: 'web', phone: '962790000009', apiKeyEnv: 'MISSING_KEY', sort: 3, persona: { ...L.PERSONA_LUCIA, name: 'بلا مفتاح' } },
  ]);
  __setTransportSettingsForTest({ mode: 'family' });

  console.log('— الأفراد');
  const m = F.familyMembers();
  ok(m.map(l => l.code).join(',') === 'don,lucia,meta', 'الأعمال بترتيبها ثمّ ميتا، ومن بلا هاتف أو مفتاح خارجها', m.map(l => l.code).join(','));
  ok(F.intlOf('0781495972') === '962781495972' && F.intlOf('+962 79 000 0001') === '962790000001', 'الرقم الدوليّ');
  const link = F.memberLink(L.lineById(LUCIA)!);
  ok(link === `https://wa.me/962790000001?text=${encodeURIComponent('مرحبا لوتشيا')}`, 'رابط الفرد بتحيّته', link);
  ok(!/%F0%9F/i.test(link) && !/[\u{1F300}-\u{1FAFF}]/u.test(F.greetingFor(L.PERSONA_LUCIA)), 'التحيّة الجاهزة بلا إيموجي (wa.me يتلفها)');
  ok(F.memberLink(L.lineById(META)!).startsWith('https://wa.me/962781495972?text='), 'رابط سالفو من 07…');

  console.log('— تحيّة البطاقة');
  const P = L.PERSONA_LUCIA;
  ok(F.isFamilyGreeting('مرحبا لوتشيا', P), 'كما في الرابط');
  ok(F.isFamilyGreeting('  أهلاً يا لوتشيا!  ', P), 'أهلاً يا … مع علامة');
  ok(F.isFamilyGreeting('مرحبا لوتشيا سيّدة الصالة', P), 'مع اللقب');
  ok(F.isFamilyGreeting('السلام عليكم لوتشيا', P), 'السلام عليكم');
  ok(!F.isFamilyGreeting('مرحبا', P), 'تحيّة بلا اسم ⟵ للبوت');
  ok(!F.isFamilyGreeting('مرحبا الدون', P), 'اسم فردٍ آخر');
  ok(!F.isFamilyGreeting('مرحبا لوتشيا بدي احجز لثلاثة أشخاص يوم الخميس الجاي لو سمحتي', P), 'سؤالٌ طويل ⟵ للبوت');
  ok(!F.isFamilyGreeting('بدي احجز يا لوتشيا', P), 'لا يبدأ بتحيّة');

  console.log('— نصّ الإعلان');
  const luc = L.lineById(LUCIA)!, met = L.lineById(META)!;
  const a2 = F.announceText(L.PERSONA_DON, [luc, met], 'أحمد الخطيب', 50);
  ok(a2.startsWith('حيّاك يا أحمد.'), 'تحيّة الدون باسمه الأوّل', a2.slice(0, 30));
  ok(a2.includes('🌹 لوتشيا، سيّدة الصالة\n' + F.memberLink(luc)) && a2.includes('🎩 سالفو، المستشار\n' + F.memberLink(met)), 'كلّ فردٍ بلقبه ورابطه');
  ok(a2.includes('العيلة كبرت') && a2.includes('50 رقاقة'), 'الجمع والهديّة');
  ok(a2.endsWith('كلمتي وصل. 🎭 الدون'), 'ختام الكاتب');
  const a1 = F.announceText(L.PERSONA_DON, [luc], '', 0);
  ok(a1.startsWith('صار في العيلة فردٌ جديد. سلّم عليها'), 'فردٌ واحد مؤنّث وبلا اسم ⟵ بلا تحيّة', a1.slice(0, 40));
  ok(!a1.includes('رقاقة'), 'بلا هديّة ⟵ لا ذكر لها');
  ok(F.announceText(L.PERSONA_DON, [met], 'سامي', 50).includes('سلّم عليه'), 'المذكّر');

  console.log('— من يكتب الإعلان');
  const webIds = new Set([DON, LUCIA]);
  ok(F.pickWriter([{ lineId: DON, last: '2026-12-01' }, { lineId: LUCIA, last: '2026-12-10' }], webIds, DON) === DON, 'الأساسيّ إن راسله');
  ok(F.pickWriter([{ lineId: DON, last: '2026-12-01' }, { lineId: LUCIA, last: '2026-12-10' }], webIds, null) === LUCIA, 'وإلّا أحدث رقم أعمال');
  ok(F.pickWriter([{ lineId: META, last: '2026-12-10' }], webIds, null) === null, 'ميتا وحدها ⟵ لا كاتب (البطاقة والإشعار)');
  ok(F.pickWriter([{ lineId: LUCIA, last: '2026-12-10' }], webIds, DON) === LUCIA, 'أساسيٌّ لم يعد دافئاً ⟵ الدافئ');
  ok(F.announcePushTitle([luc]) === '🌹 لوتشيا انضمّت للعيلة' && F.announcePushTitle([met]) === '🎩 سالفو انضمّ للعيلة' && F.announcePushTitle([luc, met]) === '🌹 تعرّف على العيلة', 'عنوان الإشعار');

  console.log('— خارج العيلة');
  __setTransportSettingsForTest({ mode: 'web_final' });
  ok(F.familyOn() === false, 'العيلة مطفأة');
  ok(await F.onFamilyInbound({ id: 1, phone: '0791111111', playerId: 5 }, 'مرحبا لوتشيا', LUCIA, 'text') === false, 'التحيّة تمضي للبوت كما كانت');
  ok(await F.grantFamilyReward(5) === false, 'لا هديّة');
  ok(await F.runFamilyAnnounce() === null, 'لا إعلان');
  __setTransportSettingsForTest({ mode: 'family' });

  console.log('— الربط في الكود');
  const fam = fs.readFileSync('src/services/wa-transport/family.ts', 'utf8');
  const inbox = fs.readFileSync('src/services/whatsapp-inbox.service.ts', 'utf8').split(String.fromCharCode(13)).join('');
  const gate = fs.readFileSync('src/services/wa-number-gate.service.ts', 'utf8');
  const auth = fs.readFileSync('src/routes/player-auth.routes.ts', 'utf8');
  const app = fs.readFileSync('src/routes/player-app.routes.ts', 'utf8');
  const stages = fs.readFileSync('src/services/wa-transport/stages.ts', 'utf8');
  const chips = fs.readFileSync('src/schemas/chips.schema.ts', 'utf8');
  const fi = inbox.indexOf('F.onFamilyInbound(updatedConv');
  ok(fi > 0 && fi < inbox.indexOf('// ── تمرير للبوت إن كان نشطاً') && fi < inbox.indexOf("if (msgType === 'image') {\n    void import('./invoice-wa.service.js')"), 'الوارد يمرّ بالعيلة قبل البوت والحوالة');
  ok(/if \(await F\.onFamilyInbound\(updatedConv, .*\)\) return;/.test(inbox), 'عولج ⟵ لا بوت');
  ok(/AND used_at IS NULL AND mode = 'out' ORDER BY id DESC LIMIT 1/.test(gate), 'التأكيد اليدويّ لا يقبل رمزاً يعرضه التطبيق (mode=in)');
  ok(/verifyInboundCode\(fromPhone: string, code: string\)/.test(gate) && /WHERE phone = \$\{c\.local\} AND mode = 'in'/.test(gate), 'الرمز الوارد يطابق رقم المرسِل نفسه');
  ok(/attempts < \$\{OTP_MAX_ATTEMPTS\}/.test(gate), 'محاولات الرمز الوارد محدودة');
  ok(/inbound: req\.body\?\.inbound === true/.test(auth) && /'\/wa-number\/status'/.test(auth), 'المسار: inbound والانتظار');
  ok(/const target = opts\.inbound \? await inboundTarget\(\) : null;/.test(gate), 'بلا رقمٍ جاهز ⟵ الرمز الصادر كما كان');
  ok(/idempotencyKey: rewardKey\(playerId\)/.test(fam) && /`wa_family:\$\{playerId\}`/.test(fam), 'الهديّة مرّة واحدة بمفتاحها');
  ok(/'reward_wa_family'/.test(chips) && /reward_wa_family: 'reward'/.test(chips), 'سببٌ مستقلّ في دفتر الرقائق');
  ok(/router\.get\('\/wa-family'/.test(app), 'بطاقة اللاعب');
  ok(/F\.runFamilyAnnounce\(\)/.test(stages) && /F\.ensureCloudPhone\(\)/.test(stages), 'الإعلان وهاتف ميتا في دورة المراحل');
  ok(/s\.guard\.webBulk \? ready\.filter/.test(fam), 'رسائل الإعلان تنتظر فتح الجماعيّ، والإشعار لا ينتظر');
  ok(/lane: 'bulk', lineId: writer\.id, kind: 'family_intro'/.test(fam), 'الإعلان بثٌّ من الكاتب بنوعه');
  ok(/'family_intro', \{ noWrap: true \}/.test(fam), 'رسالة التعارف بصوت الفرد بلا لفٍّ ثانٍ');
  ok(/!input\.meta\?\.noWrap/.test(inbox), 'noWrap يمنع اللفّ');

  // ── درس 2026-12-11: الوضع شُغِّل قبل ربط لوتشيا ⟵ عيلةٌ من فردين: إعلانٌ لـ٦٠٢ لاعباً وهديّتان ──
  console.log('— العيلة الناقصة: رقمٌ مسجَّل لم يُربط');
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', phone: '962789842240', sessionId: 's-don', sort: 0, persona: L.PERSONA_DON },
    { id: META, code: 'meta', kind: 'cloud', phone: '962781495972', sort: 100, persona: L.PERSONA_META },
    { id: LUCIA, code: 'lucia', kind: 'web', phone: '', sessionId: 's-lucia', gatewayUrl: 'http://mafia-wa2:2785', apiKeyEnv: 'OPENWA2_API_KEY', sort: 1, persona: L.PERSONA_LUCIA },
  ]);
  __setTransportSettingsForTest({ mode: 'family' });
  ok(F.pendingMembers().map(l => l.code).join(',') === 'lucia', 'لوتشيا مسجَّلة ومهيّأة بلا هاتف ⟵ معلّقة', F.pendingMembers().map(l => l.code).join(','));
  ok(F.familyMembers().map(l => l.code).join(',') === 'don,meta', 'الأفراد الظاهرون: الدون وسالفو');
  ok(F.familyReady() === false, 'الوضع مفعّل لكنّ العيلة ليست جاهزة');
  const card = await F.playerFamily(7);
  ok(card.enabled === false && card.members.length === 0, 'لا بطاقة للاعب والعيلة ناقصة');
  ok(await F.grantFamilyReward(7) === false, 'لا هديّة على فردين والثالث لم يُربط');
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', phone: '962789842240', sessionId: 's-don', sort: 0, persona: L.PERSONA_DON },
    { id: META, code: 'meta', kind: 'cloud', phone: '962781495972', sort: 100, persona: L.PERSONA_META },
    { id: LUCIA, code: 'lucia', kind: 'web', phone: '962790000001', sessionId: 's-lucia', gatewayUrl: 'http://mafia-wa2:2785', apiKeyEnv: 'OPENWA2_API_KEY', sort: 1, persona: L.PERSONA_LUCIA },
  ]);
  ok(F.pendingMembers().length === 0 && F.familyReady() === true, 'بعد الربط (هاتفها محفوظ) ⟵ العيلة جاهزة');
  ok(F.familyMembers().map(l => l.code).join(',') === 'don,lucia,meta', 'والثلاثة أفراد');
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', phone: '962789842240', sessionId: 's-don', sort: 0, persona: L.PERSONA_DON },
    { id: LUCIA, code: 'lucia', kind: 'web', phone: '', sessionId: 's-lucia', gatewayUrl: 'http://mafia-wa2:2785', apiKeyEnv: 'MISSING_KEY', sort: 1, persona: L.PERSONA_LUCIA },
  ]);
  ok(F.pendingMembers().length === 0, 'رقمٌ غير مهيّأ (بلا مفتاح) لا يعلّق العيلة — ليس مسجَّلاً للعمل بعد');
  __setTransportSettingsForTest({ mode: 'dual' });
  ok(F.familyReady() === false, 'الوضع مزدوج ⟵ ليست جاهزة');
  __setTransportSettingsForTest({ mode: 'family' });
  const annStart = fam.indexOf('export async function runFamilyAnnounce');
  const annGuard = fam.indexOf('if (pendingMembers().length) return null;', annStart);
  ok(annStart > 0 && annGuard > annStart && annGuard < fam.indexOf('const members = familyMembers();', annStart), 'الإعلان (ولو يدويّاً) يتوقّف قبل أيّ شيء ورقمٌ معلّق');
  ok(/if \(!familyReady\(\) \|\| members\.length < 2\) return \{ enabled: false/.test(fam), 'البطاقة بشرط الجاهزيّة');
  ok(/if \(!familyReady\(\) \|\| !s\.reward\.enabled/.test(fam), 'الهديّة بشرط الجاهزيّة');
  const linesR = fs.readFileSync('src/routes/wa-lines.routes.ts', 'utf8');
  ok(/pending: F\.pendingMembers\(\)\.map\(l => l\.persona\.name\)/.test(linesR) && /pending: pendingMembers\(\)\.map\(l => l\.persona\.name\)/.test(linesR), 'الإدارة تعرف المعلّقين (اللوحة والمختصر)');
  const chan = fs.readFileSync('../frontend/src/app/admin/whatsapp/ChannelsSection.tsx', 'utf8');
  ok(/if \(m === 'family'\) \{[\s\S]{0,200}lines\/brief[\s\S]{0,300}if \(pending\.length\) \{[\s\S]{0,160}return;/.test(chan), 'القنوات ترفض تشغيل العيلة ورقمٌ لم يُربط');
  const ls = fs.readFileSync('../frontend/src/app/admin/whatsapp/LinesSection.tsx', 'utf8');
  ok(/disabled=\{busy \|\| !f\.on \|\| !!f\.pending\?\.length\}/.test(ls) && /f\.pending\.join\(' و'\)/.test(ls), '«أعلن الآن» معطّل، وتنبيهٌ باسم من لم يُربط');

  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
