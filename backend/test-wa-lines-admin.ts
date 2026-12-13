// ══════════════════════════════════════════════════════
// 🧪 العيلة ق٧ — شاشة الأرقام ومركز المحادثات والبثّ الموزّع — اختبار بلا قاعدة
//   npx tsx test-wa-lines-admin.ts
// يغطّي: تنقية الشخصيّة من المحرّر · حماية المسارات (أدمن) · معاينة البثّ تحاكي التوازن · ربط الواجهات.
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

(async () => {
  const L = await import('./src/services/wa-transport/lines.js');
  const R = await import('./src/services/wa-transport/router.js');
  const { __setTransportSettingsForTest } = await import('./src/services/wa-transport/settings.js');
  const { cleanPersona } = await import('./src/routes/wa-lines.routes.js');

  console.log('— تنقية الشخصيّة');
  const base = L.PERSONA_LUCIA;
  const p1 = cleanPersona({ name: '  ريتا  ', title: 'x'.repeat(80), color: 'red', image: 'javascript:alert(1)', formality: 9, length: 0, emojiLevel: -3, fem: false, voice: 7, hacker: 'نعم' }, base);
  ok(p1.name === 'ريتا', 'يُقصّ الفراغ');
  ok(p1.title.length === 40, 'حدّ اللقب ٤٠', String(p1.title.length));
  ok(p1.color === base.color, 'لونٌ غير سداسيّ ⟵ يبقى القديم');
  ok(p1.image === (base.image || '') && !/javascript:/i.test(String(p1.image)), 'رابط صورة غير آمن ⟵ يُرفض وتبقى الصورة السابقة', String(p1.image));
  ok(p1.formality === 3 && p1.length === base.length && p1.emojiLevel === 0, 'الأرقام تُحصر في مداها (والصفر الباطل يُبقي القديم)');
  ok(p1.fem === false, 'المؤنّث يُطفأ صراحةً');
  ok(p1.voice === base.voice, 'نوعٌ خاطئ ⟵ يبقى القديم');
  ok(!('hacker' in p1), 'حقلٌ مجهول لا يدخل');
  ok(cleanPersona({ name: '' }, base).name === base.name, 'اسمٌ فارغ ⟵ يبقى القديم');
  ok(cleanPersona({ image: '/personas/v2/lucia.webp', color: '#C0446A' }, base).image === '/personas/v2/lucia.webp', 'صورة من موقعنا مقبولة');
  ok(cleanPersona({ about: 'ب'.repeat(300) }, base).about.length === 139, 'النبذة ١٣٩ حرفاً (حدّ واتساب)');

  console.log('— معاينة البثّ تحاكي التوازن');
  const DON = 1, LUCIA = 2, META = 3;
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', phone: '962789842240', sessionId: 's-don', sort: 0, persona: L.PERSONA_DON },
    { id: LUCIA, code: 'lucia', kind: 'web', phone: '962790000001', sessionId: 's-lucia', gatewayUrl: 'http://mafia-wa2:2785', apiKeyEnv: 'OPENWA2_API_KEY', sort: 1, persona: L.PERSONA_LUCIA },
    { id: META, code: 'meta', kind: 'cloud', sort: 100, persona: L.PERSONA_META },
  ]);
  __setTransportSettingsForTest({ mode: 'family', guard: { webBulk: true, serviceFrom: '00:00', serviceTo: '23:59', replyOnlyDays: 0 } as any });
  R.setWebReady(true, DON); R.setWebReady(true, LUCIA);
  const S = await import('./src/services/wa-transport/stages.js');
  S.__setStageForTest(DON, { stage: 3, bulkCap: 150 }); S.__setStageForTest(LUCIA, { stage: 3, bulkCap: 150 });
  R.__resetBulkLoad?.();
  const both = (i: number) => ({ id: i, phone: `07900000${String(i).padStart(2, '0')}`, waPhone: '', channel: 'web', primaryLineId: DON, lastLineId: DON,
    lines: [{ lineId: DON, firstInboundAt: new Date(Date.now() - 50 * H), lastInboundAt: new Date(Date.now() - 5 * H) }, { lineId: LUCIA, firstInboundAt: new Date(Date.now() - 20 * H), lastInboundAt: new Date(Date.now() - 2 * H) }] }) as any;
  const load = new Map<number, number>();
  const tally: Record<number, number> = {};
  for (let i = 0; i < 10; i++) {
    const pk = R.pickChannel(both(i), 'bulk', { bulkLoad: load });
    if (pk.lineId != null) { load.set(pk.lineId, (load.get(pk.lineId) || 0) + 1); tally[pk.lineId] = (tally[pk.lineId] || 0) + 1; }
  }
  ok(tally[DON] === 5 && tally[LUCIA] === 5, 'عشرة لمن راسل الاثنين ⟵ خمسة وخمسة', JSON.stringify(tally));
  const noLoad: Record<number, number> = {};
  for (let i = 0; i < 4; i++) { const pk = R.pickChannel(both(i), 'bulk'); if (pk.lineId != null) noLoad[pk.lineId] = (noLoad[pk.lineId] || 0) + 1; }
  ok(Object.keys(noLoad).length === 1, 'بلا محاكاة كانت المعاينة تضعهم كلّهم على رقم واحد (لهذا المحاكاة)');
  const onlyDon = { ...both(0), lines: [{ lineId: DON, firstInboundAt: new Date(Date.now() - 50 * H), lastInboundAt: new Date(Date.now() - 5 * H) }] };
  ok(R.pickChannel(onlyDon, 'bulk', { bulkLoad: new Map([[DON, 99]]) }).lineId === DON, 'من راسل رقماً واحداً يبقى عليه مهما ثقل');

  console.log('— الربط');
  const routes = fs.readFileSync('src/routes/wa-lines.routes.ts', 'utf8');
  const mutations = [...routes.matchAll(/router\.(put|post)\('([^']+)', ([^,]+), ([^,]+),/g)];
  ok(mutations.length >= 9 && mutations.every(m => m[3] === 'authenticate' && m[4] === 'adminOnly'), 'كلّ تعديلٍ للأدمن وحده', mutations.map(m => m[2]).join(' '));
  ok(/router\.get\('\/lines', authenticate, adminOnly/.test(routes), 'الشاشة للأدمن');
  ok(/router\.get\('\/lines\/brief', authenticate,/.test(routes) && !/brief[\s\S]{0,400}gateway/.test(routes.slice(routes.indexOf("'/lines/brief'"), routes.indexOf("'/lines/brief'") + 500)), 'المختصر للمركز بلا بوّابة ولا أسرار');
  ok(!/process\.env\[l\.apiKeyEnv\]\s*[,}]/.test(routes.replace(/!!\(l\.apiKeyEnv && process\.env\[l\.apiKeyEnv\]\)/g, '')), 'لا تخرج قيمة مفتاحٍ أبداً (وجوده فقط)');
  const idx = fs.readFileSync('src/index.ts', 'utf8');
  ok(/app\.use\('\/api\/whatsapp', waLinesRoutes\)/.test(idx), 'المسارات مركّبة');
  const inboxR = fs.readFileSync('src/routes/whatsapp-inbox.routes.ts', 'utf8');
  ok(/sendLineId: p\.lineId \?\? null/.test(inboxR) && /warmLines \}/.test(inboxR), 'المحادثة تحمل أرقامها ورقم الردّ');
  const bc = fs.readFileSync('src/services/whatsapp-broadcast.service.ts', 'utf8');
  ok(/'bulk', \{ bulkLoad: previewLoad, salvo: true, skip \}/.test(bc) && /byLine/.test(bc), 'المعاينة توزّع وتعدّ لكلّ رقم');
  const ch = fs.readFileSync('src/routes/wa-channels.routes.ts', 'utf8');
  ok(/family: 'العيلة'/.test(ch) && /webLines: getAllWebHealth\(\)/.test(ch), 'القنوات: وضع العيلة وصحّة كلّ رقم');

  const fe = (p: string) => fs.readFileSync('../frontend/src/app/admin/whatsapp/' + p, 'utf8');
  const page = fe('page.tsx');
  ok(/<LinesSection apiFetch=\{apiFetch\} \/>/.test(page) && /lines: \['admin', 'numbers', \(\) => setNumSub\('lines'\)\]/.test(page), 'تبويب «العيلة» ورابط ?tab=lines');
  ok(/\.\.\.\(sendLine != null \? \{ lineId: sendLine \} : \{\}\)/.test(page), 'منتقي الرقم يصل الإرسال');
  ok(/m\.channel === 'push'/.test(page) && /wa-linechip/.test(page), 'الفقاعة: اسم الرقم ولونه، والإشعار');
  // 👨‍👩‍👦 واجهة العيلة (2026-12-12): الوضع يُعاد كلّ دقيقة، والعرض بالصوت، واسم الصوت أعلى ردوده
  ok(/setInterval\(load, 60_000\)/.test(page) && /addEventListener\('focus', onFocus\)/.test(page), 'الوضع يُقرأ حيّاً لا مرّة عند الفتح');
  ok(/`&line=\$\{lineOfView\(ch\)\}`/.test(page) && /options=\{chOptions\}/.test(page) && !/\['all', 'الرقمان'\][^\n]*as const\} \/>/.test(page), 'أزرار «أيّ رقم» بالأصوات في العيلة');
  ok(/<SourceTag m=\{m\} line=\{familyMode \? lineMap\.get\(Number\(m\.lineId\)\) : null\} \/>/.test(page), 'الفقاعة: اسم الصوت لا «الدون» دائماً');
  ok(/wa-linetabs/.test(page) && /wa-lineset/.test(page) && /replyOtherLine/.test(page), 'أزرار الصوت في المحادثة ورموزه في القائمة وتنبيه الردّ من صوتٍ آخر');
  const lib = fe('wa-lib.tsx');
  ok(/lineOfView\(ch\) != null \? Number\(c\?\.unreadCount \|\| 0\)/.test(lib) && /Number\(m\?\.lineId\) === id/.test(lib) && /SourceTag\(\{ m, line \}/.test(lib), 'مساعدات العرض تعرف الخطّ');
  ok(/\.wa-msg\.out\.lined \{ background: color-mix/.test(fe('wa.css')), 'خلفيّةٌ بلون الصوت');
  const inb = fs.readFileSync('src/routes/whatsapp-inbox.routes.ts', 'utf8');
  ok((inb.match(/const lv = lineView\(req\)/g) || []).length === 3 && /ch = lineView\(req\)\?\.kind/.test(inb), 'الخادم: ?line= في القائمة والعدّادات والرسائل والقراءة');
  ok(/lineIds: lineIdsOf\.get\(c\.id\) \|\| \[\]/.test(inb) && /fem: !!l\.persona\.fem/.test(routes), 'صفّ القائمة يحمل أرقامه، والمختصر جنس الصوت');
  ok(/badLines/.test(fe('HealthBar.tsx')), 'الشريط يسمّي الرقم المعطّل');
  ok(/aud\.byLine/.test(fe('BroadcastTab.tsx')), 'البثّ يعرض التوزيع');
  ok(/family: \{ title: 'العيلة'/.test(fe('ChannelsSection.tsx')), 'وصف وضع العيلة');
  const ls = fe('LinesSection.tsx');
  ok(/'\/api\/whatsapp\/lines\/family\/announce'/.test(ls) && /PersonaEditor/.test(ls) && /GatewayEditor/.test(ls) && /AddLine/.test(ls), 'الشاشة: الإعلان والمحرّران والإضافة');
  ok(!/لطيف/.test(ls), 'لا «لطيف» على الشاشة');

  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
