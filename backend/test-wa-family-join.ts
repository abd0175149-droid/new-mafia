// ══════════════════════════════════════════════════════
// 🧪 العيلة ن١ — الانضمام: كلمة التحيّة تكشف الباب · سالفو يعرّف · سطر العيلة في التثبيت — بلا قاعدة
//   npx tsx test-wa-family-join.ts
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
  const { __setTransportSettingsForTest, transportSettings } = await import('./src/services/wa-transport/settings.js');

  const DON = 1, LUCIA = 2, META = 3;
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', phone: '962789842240', sessionId: 's-don', sort: 0, persona: L.PERSONA_DON },
    { id: META, code: 'meta', kind: 'cloud', phone: '0781495972', sort: 100, persona: L.PERSONA_META },
    { id: LUCIA, code: 'lucia', kind: 'web', phone: '962787179797', sessionId: 's-lucia', gatewayUrl: 'http://mafia-wa2:2785', apiKeyEnv: 'OPENWA2_API_KEY', sort: 1, persona: L.PERSONA_LUCIA },
  ]);
  __setTransportSettingsForTest({ mode: 'family' });
  const fam = (patch: any) => __setTransportSettingsForTest({ mode: 'family', family: { ...transportSettings().family, ...patch } });

  console.log('— كلمة التحيّة تكشف الباب');
  const LU = L.PERSONA_LUCIA, DO = L.PERSONA_DON, SA = L.PERSONA_META;
  ok(F.greetingSource('مرحبا لوتشيا', LU) === 'app', 'بطاقة التطبيق «مرحبا»');
  ok(F.greetingSource('مرحباً يا الدون', DO) === 'app', 'مرحباً يا …');
  ok(F.greetingSource('أهلاً لوتشيا', LU) === 'links', 'صفحة البايو «أهلاً»');
  ok(F.greetingSource('اهلا الدون!', DO) === 'links', 'اهلا بلا همزة');
  ok(F.greetingSource('أهلين الدون', DO) === 'push', 'إشعار التطبيق «أهلين»');
  ok(F.greetingSource('اهلين لوتشيا', LU) === 'push', 'اهلين بلا همزة');
  ok(F.isFamilyGreeting('أهلين سالفو', SA), '«أهلين» تحيّة عيلة ⟵ يردّ بتعارفه');
  ok(F.publicGreetingFor(DO) === 'أهلاً الدون' && F.publicGreetingFor(DO, 'push') === 'أهلين الدون', 'الصفحة «أهلاً» ومن الإشعار «أهلين»');
  ok(F.greetingSource('هلا سالفو', SA) === 'story', 'الستوري «هلا»');
  ok(F.greetingSource('يا هلا لوتشيا', LU) === 'salvo', 'تعريف سالفو «يا هلا» (لا يختلط بـ«هلا»)');
  ok(F.greetingSource('سلام الدون', DO) === 'table', 'بطاقة الطاولة «سلام»');
  ok(F.greetingSource('يا مرحبا لوتشيا', LU) === 'confirm', 'رسالة التثبيت «يا مرحبا» (لا تختلط بـ«مرحبا»)');
  ok(F.greetingSource('السلام عليكم لوتشيا', LU) === 'greet', 'السلام عليكم باسمها ⟵ تحيّة عامّة لا الطاولة');
  ok(F.greetingSource('مرحبا', LU) === 'greet', 'تحيّة بلا اسم');
  ok(F.greetingSource('مرحبا الدون', LU) === 'greet', 'تحيّة باسم فردٍ آخر ⟵ تحيّة عامّة');
  ok(F.greetingSource('مرحبا بدي احجز لثلاثة يوم الخميس', LU) === 'free', 'تحيّة ثمّ طلب ⟵ كتب مباشرة');
  ok(F.greetingSource('بدي احجز', LU) === 'free', 'بلا تحيّة');
  ok(F.greetingSource('', LU, 'image') === 'media' && F.greetingSource('x', LU, 'audio') === 'media', 'صورة أو صوت');
  ok(F.greetingSource('مرحبا لوتشيا', null) === 'greet', 'بلا شخصيّة ⟵ تحيّة عامّة');
  ok(F.isFamilyGreeting('يا مرحبا الدون', DO) && F.isFamilyGreeting('يا هلا لوتشيا', LU), 'التحيّتان الجديدتان يردّ عليهما الفرد بتعارفه');
  ok(Object.keys(F.SOURCE_LABEL).length === 10 && Object.values(F.SOURCE_LABEL).every(v => /[ء-ي]/.test(v)), 'لكلّ بابٍ اسمٌ عربيّ');

  console.log('— روابط الأبواب');
  const luc = L.lineById(LUCIA)!, don = L.lineById(DON)!;
  const words = Object.values(F.SOURCE_WORD);
  ok(new Set(words).size === words.length, 'كلمة مختلفة لكلّ باب');
  for (const [src, w] of Object.entries(F.SOURCE_WORD)) {
    const link = F.sourceLink(luc, src as any);
    ok(link === `https://wa.me/962787179797?text=${encodeURIComponent(`${w} لوتشيا`)}`, `رابط ${src}`, link);
    ok(F.greetingSource(decodeURIComponent(link.split('?text=')[1]), LU) === src, `الرابط يعود بابه: ${src}`);
    ok(!/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(decodeURIComponent(link)), `بلا إيموجي (wa.me يتلفها): ${src}`);
  }
  ok(F.memberLink(luc) === F.sourceLink(luc, 'app'), 'رابط البطاقة القديم = باب التطبيق');
  ok(F.publicMemberLink(luc) === F.sourceLink(luc, 'links'), 'رابط الصفحة العامّة = باب البايو');

  console.log('— نصّ سالفو');
  const t2 = F.salvoIntroText(SA, [don, luc], 'أحمد الخطيب', 50);
  ok(t2.startsWith('تفضّل يا أحمد.'), 'تحيّته باسمه الأوّل', t2.slice(0, 20));
  ok(t2.includes('عُرفي أنّي لا أرسل لأحد') && t2.includes('تثبيت حجزك، وتذكير لعبتك'), 'لماذا يسلّم عليهم: التثبيت والتذكير منهم');
  ok(t2.includes(F.sourceLink(don, 'salvo')) && t2.includes(F.sourceLink(luc, 'salvo')), 'الرابطان بكلمة سالفو');
  ok(t2.includes('🎭 الدون، رأس العيلة') && t2.includes('🌹 لوتشيا، سيّدة الصالة'), 'كلٌّ باسمه ولقبه');
  ok(t2.includes('سلّم عليهم برسالة، وكلٌّ يعرّفك على حاله'), 'الجمع');
  ok(t2.includes('50 رقاقة') && t2.trim().endsWith(SA.sign), 'الهديّة وختامه');
  ok(!/مش بوت|لست بوت|إنسان حقيقي/.test(t2), 'لا يدّعي أنّه إنسان');
  const t1 = F.salvoIntroText(SA, [luc], 'Ahmad', 0);
  ok(t1.startsWith('تفضّل.\n'), 'اسمٌ لاتينيّ ⟵ بلا اسم', t1.slice(0, 20));
  ok(t1.includes('سلّم عليها برسالة، وتعرّفك على حالها:'), 'المفردة المؤنّثة', t1);
  ok(!t1.includes('رقاقة'), 'الهديّة مطفأة ⟵ لا سطر');
  const tm = F.salvoIntroText(SA, [don], '', 50);
  ok(tm.startsWith('تفضّل.\n') && tm.includes('سلّم عليه برسالة، ويعرّفك على حاله:'), 'بلا اسم · المفرد المذكّر');

  console.log('— ساعات سالفو (عمّان ١١–٢١)');
  const amman = (h: number, m = 0) => Date.UTC(2026, 11, 14, h - 3, m);
  ok(!F.inSalvoHours(amman(10, 59)), '١٠:٥٩ ⟵ لا');
  ok(F.inSalvoHours(amman(11, 0)), '١١:٠٠ ⟵ نعم');
  ok(F.inSalvoHours(amman(20, 59)), '٢٠:٥٩ ⟵ نعم');
  ok(!F.inSalvoHours(amman(21, 0)), '٢١:٠٠ ⟵ لا');
  ok(!F.inSalvoHours(amman(2, 0)), 'بعد منتصف الليل ⟵ لا');
  ok(F.SALVO_INTRO_DELAY_MS >= 30_000 && F.SALVO_INTRO_DELAY_MS <= 120_000, 'بعد ردّ البوت بقليل');

  console.log('— سطر العيلة في التثبيت');
  const f1 = F.familyFooterFor(DON, new Set([DON]));
  ok(f1.includes('🌹 وتعرّف على لوتشيا، سيّدة الصالة. سلّم عليها برسالة:') && f1.includes(F.sourceLink(luc, 'confirm')), 'من الدون لمن يحكي معه ⟵ لوتشيا', f1);
  ok(!f1.includes('الدون،'), 'لا يعرّف بالرقم الذي يكتب');
  const f2 = F.familyFooterFor(null, new Set([META]));
  ok(f2.includes('الدون') && f2.includes('لوتشيا') && !f2.includes('سالفو'), 'من سالفو ⟵ أرقام الأعمال وحدها');
  ok(F.familyFooterFor(LUCIA, new Set([LUCIA])).includes('سلّم عليه برسالة:') && F.familyFooterFor(LUCIA, new Set([LUCIA])).includes(F.sourceLink(don, 'confirm')), 'من لوتشيا ⟵ الدون بالمذكّر');
  ok(F.familyFooterFor(DON, new Set([DON, LUCIA])) === '', 'راسل الكلّ ⟵ لا سطر');
  fam({ confirmFooter: false });
  ok(F.familyFooterFor(DON, new Set([DON])) === '', 'المفتاح مطفأ ⟵ لا سطر');
  fam({ confirmFooter: true });
  __setTransportSettingsForTest({ mode: 'dual' });
  ok(F.familyFooterFor(DON, new Set([DON])) === '', 'خارج وضع العيلة ⟵ لا سطر');
  __setTransportSettingsForTest({ mode: 'family' });

  console.log('— الإعدادات');
  ok(transportSettings().family.salvoIntro === true && transportSettings().family.confirmFooter === true, 'المفتاحان شغّالان افتراضاً');
  const { normalizeSettings } = await import('./src/services/wa-transport/settings.js') as any;
  if (typeof normalizeSettings === 'function') {
    const n = normalizeSettings({ family: { salvoIntro: false, confirmFooter: false } });
    ok(n.family.salvoIntro === false && n.family.confirmFooter === false, 'يُحفظان مطفأين');
  }

  console.log('— الربط');
  const inbox = fs.readFileSync('src/services/whatsapp-inbox.service.ts', 'utf8');
  ok(/greet_source = CASE WHEN wa_conv_lines\.first_inbound_at IS NULL THEN EXCLUDED\.greet_source ELSE wa_conv_lines\.greet_source END/.test(inbox), 'الباب يُكتب مع أوّل واردٍ وحده');
  ok(/if \(!opts\.imported && inLine != null\)[\s\S]{0,200}greetingSource\(/.test(inbox), 'المستورد بلا باب');
  ok(/input\.meta\?\.familyFooter && !pick\.cold/.test(inbox) && /familyFooterFor\(channel === 'web' \? lineId : null, warm\)/.test(inbox), 'السطر بعد اختيار الرقم، ولا في البارد');
  ok(/let voiceText = bodyText/.test(inbox) && /wrapForPersona\(bodyText, p, who\)/.test(inbox), 'اللفّ بالصوت يشمل السطر');
  const rc = fs.readFileSync('src/services/reservation-confirm.service.ts', 'utf8');
  ok(/kind: 'res_confirm'[^}]*familyFooter: true/.test(rc), 'رسالة التثبيت تطلب السطر');
  const famSrc = fs.readFileSync('src/services/wa-transport/family.ts', 'utf8');
  ok(/if \(line\?\.kind === 'cloud'\) scheduleSalvoIntro/.test(famSrc), 'وارد سالفو يجدول تعريفه');
  ok(/ON CONFLICT \(conversation_id, line_id\) DO UPDATE SET intro_at = NOW\(\) WHERE wa_conv_lines\.intro_at IS NULL RETURNING 1/.test(famSrc), 'يُحجز قبل الإرسال: مرّة للشخص');
  ok(/UPDATE wa_conv_lines SET intro_at = NULL/.test(famSrc), 'فشل الإرسال يرفع العلامة');
  ok(/forceChannel: 'cloud'/.test(famSrc) && /lane: 'reply'/.test(famSrc), 'داخل نافذة سالفو، ردٌّ لا بثّ');
  ok(/bot_enabled === false \|\| \(c\.bot_paused_until/.test(famSrc), 'لا يقاطع موظّفاً يحادثه');
  ok(/SALVO_MARGIN_MS = 2 \* 3600e3/.test(fs.readFileSync('src/services/wa-transport/router.ts', 'utf8')) && /import \{ inSalvoHours, SALVO_MARGIN_MS \} from '\.\/router\.js'/.test(famSrc),'هامش النافذة ساعتان (واحدٌ للتعريف والبثّ)');
  ok(/opted_out\) return 'optout'/.test(famSrc), 'المعتذر لا يصله');
  const lines = fs.readFileSync('src/services/wa-transport/lines.ts', 'utf8');
  ok(/ADD COLUMN IF NOT EXISTS greet_source/.test(lines) && /ADD COLUMN IF NOT EXISTS intro_at/.test(lines), 'العمودان');
  ok(/wa_greet_source_v1/.test(lines) && /first_inbound_at >= '2026-12-11 10:00:00'/.test(lines), 'تعبئة مرّة منذ تشغيل العيلة');
  const routes = fs.readFileSync('src/routes/wa-lines.routes.ts', 'utf8');
  ok(/router\.get\('\/lines\/sources', authenticate, adminOnly/.test(routes), 'لوح الأبواب للمدير');
  const ls = fs.readFileSync('../frontend/src/app/admin/whatsapp/LinesSection.tsx', 'utf8');
  ok(/<SourcesBoard lines=\{d\.lines\}/.test(ls) && /\/api\/whatsapp\/lines\/sources\?days=/.test(ls), 'اللوح في شاشة الأرقام');
  ok(/set\('salvoIntro', v\)/.test(ls) && /set\('confirmFooter', v\)/.test(ls), 'المفتاحان في الشاشة');
  const games = fs.readFileSync('../frontend/src/app/player/games/page.tsx', 'utf8');
  ok(/setAfterBook\(true\)/.test(games) && /afterBook && !joinMsg && !confirmBooking && <WaFamilyAfterBook/.test(games), 'بطاقة ما بعد الحجز بعد نافذة الرمز');
  const ab = fs.readFileSync('../frontend/src/components/WaFamilyAfterBook.tsx', 'utf8');
  ok(/تأكيد مقعدك وتذكير لعبتك بيوصلوك من هون/.test(ab) && /\/api\/player-app\/wa-family/.test(ab), 'نصّ البطاقة ومصدرها');
  ok(/if \(startedFull\) onClose\(\)/.test(ab), 'من سلّم على الكلّ من قبل لا يرى شيئاً');

  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
