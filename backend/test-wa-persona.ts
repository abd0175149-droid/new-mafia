// ══════════════════════════════════════════════════════
// 🧪 العيلة ق٤ — صوت كلّ رقم (persona.ts) — اختبار بلا قاعدة
//   npx tsx test-wa-persona.ts
// يغطّي: موجّه البوت بشخصيّة الخطّ (الدون حرفيّاً كما كتبه المالك) · القواعد العامّة تبقى وأسلوب الدون يُستبدل
// · المؤنّث وعُرف سالفو وقائمة العيلة · لفّ رسائل النظام بتحيّة الخطّ وختامه · ربط ذلك بالبوت والموظّف والإرسال.
// ══════════════════════════════════════════════════════

process.env.WA_TOKEN = 'test-token';
process.env.WA_PHONE_NUMBER_ID = '123';
process.env.OPENWA_URL = 'http://gw:2785';
process.env.OPENWA_API_KEY = 'k';
process.env.OPENWA_SESSION_ID = 's-don';

import fs from 'fs';

let pass = 0, fail = 0;
function ok(cond: boolean, name: string, extra = '') {
  if (cond) { pass++; } else { fail++; console.log('  ✗', name, extra); }
}

(async () => {
  const L = await import('./src/services/wa-transport/lines.js');
  const P = await import('./src/services/wa-transport/persona.js');
  const { __setTransportSettingsForTest } = await import('./src/services/wa-transport/settings.js');

  const DON = 1, LUCIA = 2, META = 3, OFF = 4;
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', sessionId: 's-don', sort: 0, persona: L.PERSONA_DON },
    { id: LUCIA, code: 'lucia', kind: 'web', sessionId: 's-lucia', sort: 1, persona: L.PERSONA_LUCIA },
    { id: META, code: 'meta', kind: 'cloud', sort: 100, persona: L.PERSONA_META },
    { id: OFF, code: 'off', kind: 'web', sessionId: 's-off', sort: 5, enabled: false, persona: { ...L.PERSONA_LUCIA, name: 'المطفأ' } },
  ]);

  // موجّه المالك كما في الكود (بلا استيراد خدمة البوت)
  const src = fs.readFileSync('src/services/whatsapp-bot.service.ts', 'utf8');
  const a = src.indexOf('const DEFAULT_SYSTEM_PROMPT = `') + 'const DEFAULT_SYSTEM_PROMPT = `'.length;
  const BASE = src.slice(a, src.indexOf('`;\n', a));
  const s2 = BASE.indexOf('═══ ٢.');
  ok(a > 40 && s2 > 0 && BASE.includes('═══ ١.'), 'موجّه المالك بعلاماته');

  console.log('— الأوضاع القديمة');
  __setTransportSettingsForTest({ mode: 'web_final' });
  ok(P.personaPrompt(BASE, { lastLineId: LUCIA, channel: 'web' }) === BASE, 'خارج العيلة: الموجّه كما هو ولو ورد من لوتشيا');

  console.log('— العيلة: الدون');
  __setTransportSettingsForTest({ mode: 'family' });
  ok(P.personaPrompt(BASE, { lastLineId: DON, channel: 'web' }) === BASE, 'الدون: نصّ المالك حرفيّاً');
  ok(P.personaPrompt(BASE, { channel: 'web', primaryLineId: null }) === BASE, 'بلا خطّ معروف ⟵ الأوّل (الدون)');

  console.log('— العيلة: لوتشيا');
  const lu = P.personaPrompt(BASE, { lastLineId: LUCIA, channel: 'web', primaryLineId: DON });
  ok(lu.startsWith('أنتِ «لوتشيا» — سيّدة الصالة'), 'تبدأ بهويّتها', lu.slice(0, 60));
  ok(lu.endsWith(BASE.slice(s2)), 'من «٢.» إلى النهاية حرفيّاً');
  ok(!lu.includes('أنت «الدون» — المساعد الرسمي'), 'مقدّمة الدون ذهبت');
  ok(!/لهجتك أردنية بيضاء/.test(lu) && !/ردودك قصيرة: سطر إلى ثلاثة/.test(lu), 'أسلوب الدون (اللهجة والطول) استُبدل');
  ok(lu.includes('سؤال واحد فقط بكل رسالة') && lu.includes('رحّب مرة واحدة') && lu.includes('ممنوع منعاً باتاً أن يظهر'), 'القواعد العامّة باقية');
  ok(lu.includes('«لوتشيا» (هذا اسمك أنت)') && !lu.includes('«يا دون» أو «الدون» (هذا اسمك أنت)'), 'منع المخاطبة باسمها هي');
  ok(lu.includes('بصيغة المؤنّث'), 'المؤنّث');
  ok(lu.includes('«الدون» رأس العيلة') && lu.includes('«سالفو» المستشار'), 'تعرف أفراد العيلة');
  ok(!lu.includes('«المطفأ»'), 'الخطّ المطفأ ليس من العيلة');
  ok(lu.includes('يا هلا {n}.'), 'تحيّتها');
  ok(lu.includes('لا تقلّدي رموزها ولا ختامها') && lu.includes('رمزك 🌹 وحده'), 'لا تقلّد أصوات العيلة في السجلّ');
  ok(lu.includes('لا تختم بعبارات مراكز الاتصال') && lu.includes('لا بـ«مساعد النادي»'), 'قاعدتا الختام والتعريف تسريان لها');
  ok(!lu.includes('تأمرني بشي؟'), 'ختام الدون ليس لها (في سطر لهجته)');
  ok(lu.includes('لا تقولي أبداً: عزيزي العميل') && lu.includes('يا عمري') && lu.includes('بحبك'), 'حدود غزلها في الممنوعات');
  ok(lu.includes('لا تعليق على شكلٍ أو جسد') && lu.includes('ومع اللاعبات أختٌ وصاحبة'), 'حدود غزلها في صوتها');
  ok(lu.includes('أردنيّة بيضاء مهذّبة'), 'لهجتها بيضاء (٢)');
  ok(lu.includes('بصفته المساعد يعنيكِ'), 'ذكر «الدون» في الباقي يعنيها');
  ok(!lu.includes('عُرفك: لا ترسل لأحدٍ'), 'عُرف سالفو ليس لها');

  console.log('— العيلة: سالفو');
  const sa = P.personaPrompt(BASE, { lastLineId: META, channel: 'cloud' });
  ok(sa.startsWith('أنت «سالفو» — المستشار'), 'هويّة سالفو');
  ok(sa.includes('عُرفك: لا ترسل لأحدٍ من نفسك أبداً') && sa.includes('يوماً كاملاً'), 'عُرفه: النافذة جزءٌ من قصّته');
  ok(sa.includes('عربيّة رزينة') && sa.includes('لا إيموجي في الكلام'), 'رزانته وإيموجيه');
  ok(!sa.includes('بصيغة المؤنّث'), 'لا مؤنّث');
  const cloudOnly = P.personaPrompt(BASE, { channel: 'cloud' });
  ok(cloudOnly.startsWith('أنت «سالفو»'), 'محادثة ميتا بلا خطّ وارد ⟵ صوت ميتا');

  console.log('— الخطّ المطفأ والموجّه الغريب');
  ok(P.personaPrompt(BASE, { lastLineId: OFF, channel: 'web', primaryLineId: LUCIA }).startsWith('أنتِ «لوتشيا»'), 'آخر خطٍّ مطفأ ⟵ الأساسيّ');
  const odd = P.personaPrompt('موجّه مختصر بلا أقسام', { lastLineId: LUCIA, channel: 'web' });
  ok(odd.startsWith('أنتِ «لوتشيا»') && odd.endsWith('موجّه مختصر بلا أقسام'), 'بلا علامات ⟵ الهويّة قبله والنصّ كاملاً');

  console.log('— لفّ رسائل النظام');
  const msg = 'حجزك يوم الخميس ٨:٣٠ ✅\nالموقع: https://maps.app/x?q=1';
  const w = P.wrapForPersona(msg, L.PERSONA_LUCIA, 'أحمد الخطيب');
  ok(w.startsWith('يا هلا أحمد.'), 'تحيّة باسمه الأوّل', w);
  ok(w.includes(msg), 'النصّ والروابط كما هي');
  ok(w.endsWith('🌹 لوتشيا، سيّدة الصالة'), 'ختامها');
  ok(!P.wrapForPersona('أهلاً أحمد، ' + msg, L.PERSONA_LUCIA, 'أحمد').startsWith('يا هلا أحمد.'), 'لا تحيّة فوق تحيّة');
  ok(P.wrapForPersona(msg, L.PERSONA_LUCIA, 'أبو خالد العلي').startsWith('يا هلا أبو خالد.'), '«أبو …» باسمين');
  ok(!P.wrapForPersona(msg, L.PERSONA_LUCIA, '').startsWith('أهلاً'), 'بلا اسم ⟵ بلا تحيّة');
  const signed = msg + '\n🌹 لوتشيا، سيّدة الصالة';
  ok(P.wrapForPersona(signed, L.PERSONA_LUCIA, '').split('🌹 لوتشيا').length === 2, 'لا ختام مكرّر');
  ok(P.wrapForPersona(msg, null, 'أحمد') === msg, 'بلا شخصيّة ⟵ كما هو');
  ok(P.wrapForPersona('', L.PERSONA_LUCIA, 'أحمد') === '', 'فارغ يبقى فارغاً');
  ok(P.wrapForPersona(msg, L.PERSONA_META, 'سامي').startsWith('تفضّل يا سامي.'), 'تحيّة سالفو');
  ok(P.isDonPersona(L.PERSONA_DON) && !P.isDonPersona(L.PERSONA_LUCIA) && P.isDonPersona(null), 'من هو الدون');
  ok(P.personaOfLine(LUCIA)?.name === 'لوتشيا' && P.personaOfLine(null) === null, 'شخصيّة الخطّ');

  console.log('— تسرّب الأصوات في السجلّ');
  const oldSign = 'تمام، حجزك ثابت 🌹\nمكانك محفوظ. 🌹 لوتشيا';
  const toDon = P.voiceScrubber({ lastLineId: DON, channel: 'web' });
  ok(toDon(oldSign) === 'تمام، حجزك ثابت', 'الدون: رمز لوتشيا وختامها القديم ينزعان', JSON.stringify(toDon(oldSign)));
  ok(toDon('أكيد 🎭\nكلمتي وصل. 🎭 الدون') === 'أكيد 🎭\nكلمتي وصل. 🎭 الدون', 'الدون: رمزه وختامه يبقيان');
  ok(toDon('خلص 🎩\nالمجلس مفتوح لك يوماً كاملاً. 🎩 سالفو') === 'خلص', 'الدون: ختام سالفو ورمزه ينزعان');
  const toSalvo = P.voiceScrubber({ lastLineId: META, channel: 'cloud' });
  ok(toSalvo('تم 🎭 ✅\nكلمتي وصل. 🎭 الدون') === 'تم ✅', 'سالفو: رمز الدون وختامه ينزعان وغيره يبقى', JSON.stringify(toSalvo('تم 🎭 ✅\nكلمتي وصل. 🎭 الدون')));
  const toLucia = P.voiceScrubber({ lastLineId: LUCIA, channel: 'web' });
  ok(toLucia('نوّرت 🌹\n🌹 لوتشيا، سيّدة الصالة') === 'نوّرت 🌹\n🌹 لوتشيا، سيّدة الصالة', 'لوتشيا: صوتها يبقى');
  __setTransportSettingsForTest({ mode: 'web_final' });
  ok(P.voiceScrubber({ lastLineId: DON, channel: 'web' })(oldSign) === oldSign, 'خارج العيلة: لا تنظيف');
  __setTransportSettingsForTest({ mode: 'family' });

  console.log('— المخاطبة (address.ts)');
  const A = await import('./src/services/wa-transport/address.js');
  ok(A.rankVocative('INFORMANT', 'FEMALE') === 'يا مُخبرة' && A.rankVocative('SOLDIER', 'FEMALE') === 'يا جنديّة' && A.rankVocative('GODFATHER', 'female') === 'يا عرّابة', 'المؤنّث');
  ok(A.rankVocative('CAPO', 'FEMALE') === 'يا كابو' && A.rankVocative('UNDERBOSS', 'FEMALE') === 'يا ساعد الزعيم', 'كابو وساعد الزعيم للجميع');
  ok(A.rankVocative('SOLDIER', 'MALE') === 'يا جندي' && A.rankVocative('SOLDIER', null) === 'يا جندي' && A.rankVocative('X', 'MALE') === '', 'المذكّر والافتراضيّ والمجهول');
  ok(A.enforceAddress('أهلين يا مُخبر أمل', 'يا مُخبرة') === 'أهلين يا مُخبرة أمل', 'مذكّرٌ لامرأة ⟵ مؤنّث');
  ok(A.enforceAddress('أهلين يا مُخبرة أمل', 'يا مُخبرة') === 'أهلين يا مُخبرة أمل', 'المؤنّث الصحيح يبقى');
  ok(A.enforceAddress('تمام يا جندية سارة', 'يا جنديّة') === 'تمام يا جنديّة سارة', 'بلا شدّة ⟵ اللقب كما في البطاقة');
  ok(A.enforceAddress('هلا يا جنديّة، تفضّلي', 'يا كابو') === 'هلا يا كابو، تفضّلي', 'لقبٌ أعلى من رتبتها ⟵ الصحيح');
  ok(A.enforceAddress('هلا يا كابو أحمد', 'يا جندي') === 'هلا يا جندي أحمد', 'المذكّر كما كان');
  ok(A.enforceAddress('هلا يا عرّابة', '') === 'هلا', 'بلا لقب ⟵ يُحذف');
  ok(A.addressName('أبو خالد العلي') === 'أبو خالد' && A.addressName('ام محمد') === 'ام محمد' && A.addressName('عبد الله سامي') === 'عبد الله', 'الأسماء المركّبة');
  ok(A.addressName('  أحمد   الخطيب ') === 'أحمد' && A.addressName('أبو') === 'أبو' && A.addressName('') === '' && A.addressName(null) === '', 'الاسم الأوّل وحالات الحدود');
  ok(A.hasLatin('Ahmad') && !A.hasLatin('أحمد'), 'الحروف اللاتينيّة');
  ok(A.toWaMarkdown('حجزك **ثابت** و__مهمّ__') === 'حجزك *ثابت* و_مهمّ_', 'النجمتان ⟵ نجمة');
  ok(A.toWaMarkdown('### المواعيد\n- الخميس') === '*المواعيد*\n- الخميس', 'العنوان ⟵ غامق');
  ok(A.toWaMarkdown('**بلا إغلاق') === 'بلا إغلاق' && A.toWaMarkdown('*واحدة* تبقى') === '*واحدة* تبقى', 'نجمتان يتيمتان تُحذفان والنجمة الواحدة تبقى');
  ok(A.toWaMarkdown('٣ * ٤ = ١٢') === '٣ * ٤ = ١٢', 'الضرب لا يُمسّ');

  console.log('— الربط في الكود');
  ok(/const scrub = voiceScrubber\(conv\)/.test(src) && /text = scrub\(text\)/.test(src), 'السجلّ: تنظيف أصوات الآخرين');
  ok(/rankVocative\(st\.best\.rankTier, p\.gender\)/.test(src) && /return rankVocative\(st\.best\.rankTier, p\?\.gender\)/.test(src), 'البطاقة والفرض بجنس اللاعب');
  ok((src.match(/addressName\(p\.name\)/g) || []).length >= 3 && /latinNote/.test(src), 'البطاقة: الاسم المركّب وتنبيه اللاتينيّ');
  ok((src.match(/enforceAddress\(toWaMarkdown\(/g) || []).length === 2, 'الردّ الحيّ والمتابعة: تنسيق واتساب');
  ok(!/split\(\/\\s\+\/\)\[0\]\}»/.test(src), 'لا اسمٌ مقطوعٌ بالكلمة الأولى في البطاقة');
  ok(BASE.startsWith('أنت «الدون» — رأس العيلة في نادي المافيا') && BASE.includes('«تأمرني بشي؟»'), 'موجّه الكود = موجّه القاعدة');
  ok(/personaPrompt\(settings\.systemPrompt \|\| '', conv\)/.test(src), 'البوت: الموجّه بصوت الخطّ');
  ok(/pollMenusOn\(pk\.lineId \?\? undefined\)/.test(src), 'ملاحظة القناة: استفتاءات بوّابة الخطّ الذي يردّ');
  const route = fs.readFileSync('src/routes/whatsapp-inbox.routes.ts', 'utf8');
  ok(/restyleStaffText\(finalText, voiced\)/.test(route), 'الموظّف: الصياغة بصوت الخطّ');
  ok(/cfg\.enabled && !familyVoice && !manualBypass/.test(route), 'العيلة: بلا توقيع موظّف');
  ok(/lastLineId: lineId/.test(route) && /staffName,\s*\n\s*lineId,/.test(route), 'الخطّ المختار يصل الصياغة والإرسال');
  const inbox = fs.readFileSync('src/services/whatsapp-inbox.service.ts', 'utf8');
  ok(/lane !== 'reply' && \['system', 'outreach', 'broadcast'\]\.includes\(input\.source\) && !otp/.test(inbox), 'اللفّ لما يبدؤه النادي وحده (لا ردود، لا رموز)');
  ok(/p && !isDonPersona\(p\)/.test(inbox), 'الدون بلا لفّ');
  ok(/text: voiceText/.test(inbox) && /caption: voiceCaption/.test(inbox) && /: voiceText;/.test(inbox), 'المرسَل والمعاينة هو الملفوف');

  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
