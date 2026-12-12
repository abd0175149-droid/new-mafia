// ══════════════════════════════════════════════════════
// 🧪 العيلة ق١٠ — البارد المحدود: نصّه وحدوده — اختبار بلا قاعدة
//   npx tsx test-wa-cold.ts
// البارد رسالةٌ من رقمٍ لم يراسله اللاعب قطّ: تعرّف بنفسها، وتطلب ردّاً، وتبقى تأكيداً أو فاتورة،
// ومرّةً للشخص في المدّة، ومن رقمٍ ناضجٍ نظيف (السقوف نفسها في test-wa-family).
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
  const I = await import('./src/services/whatsapp-inbox.service.js');
  const DON = 1, LUCIA = 2;
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', sessionId: 's-don', sort: 0, persona: L.PERSONA_DON },
    { id: LUCIA, code: 'lucia', kind: 'web', sessionId: 's-lucia', sort: 1, persona: L.PERSONA_LUCIA },
  ]);
  const conv = { id: 9, displayName: 'سامي الخطيب', phone: '0791111111' };
  const ASK = 'ردّ عليّ بكلمة واحدة حتّى أعرف إنّها وصلتك 🙏';

  console.log('— نصّ البارد');
  const t = 'تثبيت حجزك في «ليلة الخميس» الساعة ٩.';
  const v = I.coldVoiced({ conversationId: 9, text: t, source: 'system', kind: 'res_confirm' } as any,
    { text: t, caption: '', hasImage: false }, conv, LUCIA).text!;
  const lines = v.split('\n');
  ok(lines[0] === '🌹 لوتشيا، سيّدة الصالة في نادي المافيا.', 'يعرّف بنفسه أوّلاً: من هو وأنّه من النادي', lines[0]);
  ok(v.includes('يا هلا سامي.'), 'تحيّة الشخصيّة باسم اللاعب الأوّل');
  ok(v.includes(t), 'المحتوى كما هو');
  ok(v.indexOf(ASK) > v.indexOf(t), 'يطلب ردّاً بعد المحتوى');
  ok(v.trim().endsWith(ASK), 'ختامها يكرّر سطر التعريف ⟵ يُكتفى بالتعريف، وطلب الردّ آخراً');
  ok((v.match(/لوتشيا/g) || []).length === 1, 'الاسم مرّةً واحدة');

  const d = I.coldVoiced({ conversationId: 9, text: t, source: 'system' } as any, { text: t, caption: '', hasImage: false }, conv, DON).text!;
  ok(d.startsWith('🎭 الدون، رأس العيلة في نادي المافيا.'), 'الدون يعرّف بنفسه في البارد أيضاً');
  ok(d.includes(ASK), 'ويطلب ردّاً');
  ok(d.trim().endsWith('كلمتي وصل. 🎭 الدون'), 'ختامٌ لا يكرّر التعريف يبقى (الدون)');

  const n = I.coldVoiced({ conversationId: 9, text: t, source: 'system', meta: { noWrap: true } } as any, { text: t, caption: '', hasImage: false }, conv, LUCIA).text!;
  ok(n === `${t}\n\n${ASK}`, 'noWrap: المحتوى وطلب الردّ وحدهما', JSON.stringify(n));

  const cap = 'فاتورتك #0042 — ١٢٫٥٠ د.أ'.padEnd(1100, '.');
  const im = I.coldVoiced({ conversationId: 9, image: { localPath: '/x.png', caption: cap }, source: 'system', kind: 'invoice' } as any,
    { text: '', caption: cap, hasImage: true }, conv, LUCIA);
  ok((im.image?.caption || '').length <= 1024 && (im.image?.caption || '').startsWith('🌹 لوتشيا'), 'الصورة: تعليقٌ مقصوص يبدأ بالتعريف');
  ok(im.image?.localPath === '/x.png' && !im.text, 'الصورة تبقى صورة');

  const anon = I.coldVoiced({ conversationId: 9, text: t, source: 'system' } as any, { text: t, caption: '', hasImage: false }, { id: 9 }, LUCIA).text!;
  ok(anon.split('\n')[0].startsWith('🌹 لوتشيا') && !anon.includes('يا هلا .'), 'بلا اسم: لا تحيّة مكسورة');

  console.log('— الحدود في المسار');
  const src = fs.readFileSync('src/services/whatsapp-inbox.service.ts', 'utf8');
  ok(/export const COLD_KINDS = \['res_confirm', 'admin_confirm', 'invoice', 'cliq'\]/.test(src), 'تأكيد أو فاتورة فقط');
  ok(/pick\.coldLineId != null && COLD_KINDS\.includes\(ctx\.kind\) && !ctx\.hasInteractive/.test(src), 'لا أزرار في البارد');
  ok(/payload->>'_route' = 'cold' AND created_at > NOW\(\) - make_interval\(days => \$\{days\}\)/.test(src), 'مرّةً للشخص في المدّة');
  ok(/sendColdFromLine\(db, conv, coldVoiced\(input, ctx, conv, Number\(pick\.coldLineId\)\)/.test(src), 'يخرج بنصّه المعرِّف');
  ok(/enqueueWeb\(row, conv, content, ctx\.lane, input\.priority, lineId, 'cold'\)/.test(src), 'يُوسم cold في الطابور (سقفه اليوميّ)');
  const st = fs.readFileSync('src/services/wa-transport/stages.ts', 'utf8');
  ok(/room <= 0 \|\| !isLineReady\(l\.id\) \|\| channelSuspendedReason\('web', l\.id\)/.test(st), 'من خطٍّ جاهز غير مقفل وفي سقفه');
  const router = fs.readFileSync('src/services/wa-transport/router.ts', 'utf8');
  ok(/const coldLineId = timed && s\.family\.cold\.enabled \? coldPicker\(\) : null/.test(router), 'للخدمة وحدها (لا بثّ)');

  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
