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
  ok(lu.includes('عاميّة أردنيّة قريبة دافئة'), 'لهجتها هي');
  ok(lu.includes('سؤال واحد فقط بكل رسالة') && lu.includes('رحّب مرة واحدة') && lu.includes('ممنوع منعاً باتاً أن يظهر'), 'القواعد العامّة باقية');
  ok(lu.includes('«لوتشيا» (هذا اسمك أنت)') && !lu.includes('«يا دون» أو «الدون» (هذا اسمك أنت)'), 'منع المخاطبة باسمها هي');
  ok(lu.includes('بصيغة المؤنّث'), 'المؤنّث');
  ok(lu.includes('«الدون» رأس العيلة') && lu.includes('«سالفو» المستشار'), 'تعرف أفراد العيلة');
  ok(!lu.includes('«المطفأ»'), 'الخطّ المطفأ ليس من العيلة');
  ok(lu.includes('أهلاً {n}، نوّرت!'), 'تحيّتها');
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
  ok(w.startsWith('أهلاً أحمد، نوّرت!'), 'تحيّة باسمه الأوّل', w);
  ok(w.includes(msg), 'النصّ والروابط كما هي');
  ok(w.endsWith('مكانك محفوظ. 🌹 لوتشيا'), 'ختامها');
  ok(!P.wrapForPersona('أهلاً أحمد، ' + msg, L.PERSONA_LUCIA, 'أحمد').startsWith('أهلاً أحمد، نوّرت!'), 'لا تحيّة فوق تحيّة');
  ok(!P.wrapForPersona(msg, L.PERSONA_LUCIA, '').startsWith('أهلاً'), 'بلا اسم ⟵ بلا تحيّة');
  const signed = msg + '\nمكانك محفوظ. 🌹 لوتشيا';
  ok(P.wrapForPersona(signed, L.PERSONA_LUCIA, '').split('🌹 لوتشيا').length === 2, 'لا ختام مكرّر');
  ok(P.wrapForPersona(msg, null, 'أحمد') === msg, 'بلا شخصيّة ⟵ كما هو');
  ok(P.wrapForPersona('', L.PERSONA_LUCIA, 'أحمد') === '', 'فارغ يبقى فارغاً');
  ok(P.wrapForPersona(msg, L.PERSONA_META, 'سامي').startsWith('تفضّل يا سامي.'), 'تحيّة سالفو');
  ok(P.isDonPersona(L.PERSONA_DON) && !P.isDonPersona(L.PERSONA_LUCIA) && P.isDonPersona(null), 'من هو الدون');
  ok(P.personaOfLine(LUCIA)?.name === 'لوتشيا' && P.personaOfLine(null) === null, 'شخصيّة الخطّ');

  console.log('— الربط في الكود');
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
