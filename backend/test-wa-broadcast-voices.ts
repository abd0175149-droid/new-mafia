// ══════════════════════════════════════════════════════
// 🧪 البثّ بأصوات العيلة ب٢ + الصفحة والشريط والنقل ب٣ — بلا قاعدة
//   npx tsx test-wa-broadcast-voices.ts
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
  const R = await import('./src/services/wa-transport/router.js');
  const { __setTransportSettingsForTest } = await import('./src/services/wa-transport/settings.js') as any;
  const V = await import('./src/services/wa-transport/voices.js');
  const B = await import('./src/services/whatsapp-broadcast.service.js');
  const W = await import('./src/services/wa-transport/web.transport.js');

  const DON = 1, LUCIA = 2, META = 3, OLD = 4;
  L.__setLinesForTest([
    { id: DON, code: 'don', kind: 'web', phone: '962789842240', sessionId: 's-don', apiKeyEnv: 'OPENWA_API_KEY', sort: 0, persona: L.PERSONA_DON },
    { id: LUCIA, code: 'lucia', kind: 'web', phone: '962787179797', sessionId: 's-lucia', gatewayUrl: 'http://mafia-wa2:2785', apiKeyEnv: 'OPENWA2_API_KEY', sort: 1, persona: L.PERSONA_LUCIA },
    { id: META, code: 'meta', kind: 'cloud', phone: '962781495972', sort: 100, persona: L.PERSONA_META },
    { id: OLD, code: 'old', kind: 'web', phone: '962790000099', enabled: false, retired: true, sort: 900, persona: { ...L.PERSONA_DON, name: 'الرقم القديم' } },
  ]);
  __setTransportSettingsForTest({ mode: 'family', guard: { webBulk: true, serviceFrom: '09:00', serviceTo: '00:15', replyOnlyDays: 0 } });
  const lucia = L.lineByCode('lucia')!.persona, salvo = L.lineByCode('meta')!.persona, don = L.lineByCode('don')!.persona;

  const BODY = 'الليلة لعبة {الفعالية}، {الموعد} في {المكان}. الدخوليّة 2 دينار للحجز المبكر. احجز من https://club.masaros.net/player/home';
  const GOOD = 'يا هلا {الاسم}.\nالليلة {الفعالية}، {الموعد} في {المكان}، والدخوليّة ٢ دينار للي بحجز بدري. احجز من https://club.masaros.net/player/home\n🌹 لوتشيا';

  console.log('— فحوص النسخة');
  const allOk = (c: any[]) => c.every(x => x.ok);
  ok(allOk(V.checkVoice(BODY, GOOD, lucia)), 'نسخة سليمة (٢ = 2، و{الاسم} مسموح)', JSON.stringify(V.checkVoice(BODY, GOOD, lucia).filter(x => !x.ok)));
  ok(!allOk(V.checkVoice(BODY, GOOD.replace('{الموعد}', 'الليلة'), lucia)), 'سقط متغيّر');
  ok(V.checkVoice(BODY, GOOD + ' {الرتبة}', lucia).some(x => !x.ok && /متغيّر جديد/.test(x.text)), 'متغيّر جديد');
  ok(V.checkVoice(BODY, GOOD.replace('٢ دينار', '3 دنانير'), lucia).some(x => !x.ok && /رقم/.test(x.text)), 'رقمٌ تغيّر');
  ok(V.checkVoice(BODY, GOOD.replace('https://club.masaros.net/player/home', 'https://club.masaros.net/links'), lucia).some(x => !x.ok && /الروابط/.test(x.text)), 'رابطٌ تغيّر');
  ok(V.checkVoice(BODY, GOOD.replace('يا هلا', 'يا هلا يا قلبي'), lucia).some(x => !x.ok && /ممنوعة في صوت لوتشيا/.test(x.text)), 'كلمة ممنوعة في صوت لوتشيا');
  ok(allOk(V.checkVoice(BODY, GOOD.replace('يا هلا', 'يا غالي'), lucia)) && !allOk(V.checkVoice(BODY, GOOD.replace('يا هلا', 'يا غالي'), salvo)), 'الممنوع لكلّ صوتٍ بمفرده');
  ok(!allOk(V.checkVoice(BODY, GOOD + 'ا'.repeat(900), lucia)), 'أطول من ٩٠٠');
  ok(!allOk(V.checkVoice(BODY, GOOD + '\nأنا مش بوت', lucia)), 'لا يدّعي أنّه ليس بوتاً');
  ok(!allOk(V.checkVoice(BODY, '   ', lucia)), 'فارغة');

  console.log('— الاحتياط والتحقّق');
  ok(V.fallbackVoice(BODY, L.lineByCode('don')!) === BODY, 'الدون بلا لفّ');
  const fl = V.fallbackVoice(BODY, L.lineByCode('lucia')!);
  ok(fl.startsWith('يا هلا {الاسم}.') && fl.endsWith(lucia.sign!) && allOk(V.checkVoice(BODY, fl, lucia)), 'لوتشيا: تحيّتها وختامها، وتجتاز الفحوص');
  ok(allOk(V.checkVoice(BODY, V.fallbackVoice(BODY, L.lineByCode('meta')!), salvo)), 'سالفو: احتياطه يجتاز');
  const v1 = V.validateVoices(BODY, { lucia: GOOD });
  ok('voices' in v1 && v1.voices.lucia === GOOD, 'نسخةٌ سليمة تُقبل');
  const v2 = V.validateVoices(BODY, { old: GOOD });
  ok('error' in v2 && /غير معروف/.test(v2.error), 'الرقم المتقاعد ليس صوتاً');
  const v3 = V.validateVoices(BODY, { lucia: GOOD.replace('{المكان}', '') });
  ok('error' in v3 && /نسخة لوتشيا/.test(v3.error), 'نسخةٌ خاطئة تُرفض باسم صاحبها');
  ok('voices' in V.validateVoices(BODY, null) , 'بلا نسخ مقبول');
  const cv = V.completeVoices(BODY, { lucia: GOOD }, ['don', 'lucia', 'meta', 'nope']);
  ok(cv.lucia === GOOD && cv.don === BODY && cv.meta.startsWith('تفضّل يا {الاسم}.') && !('nope' in cv), 'التكملة: ما راجعه + احتياط الباقين');
  ok(B.participatingCodes(['lucia', 'old', 'x']).join(',') === 'lucia', 'المشاركون: المعروفون وحدهم');
  ok(B.participatingCodes(null).join(',') === 'don,lucia,meta', 'بلا قائمة ⟵ كلّ رقمٍ بثّه مفتوح', B.participatingCodes(null).join(','));

  console.log('— الكتابة بالنموذج');
  const realFetch = globalThis.fetch;
  const reply = (t: string) => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: t }] } }] }) }) as any;
  let d = await V.writeVoices(BODY, ['lucia'], { settings: {} });
  ok(d[0].source === 'fallback' && /غير مضبوط/.test(d[0].note || ''), 'بلا مفتاح ⟵ الاحتياط');
  let calls = 0;
  (globalThis as any).fetch = async () => { calls++; return reply(`«${GOOD}»`); };
  d = await V.writeVoices(BODY, ['lucia'], { settings: { geminiApiKey: 'k', model: 'm' } });
  ok(d[0].source === 'model' && d[0].text === GOOD && calls === 1, 'نسخة النموذج (بلا علامات اقتباس)', JSON.stringify(d[0]).slice(0, 200));
  calls = 0;
  (globalThis as any).fetch = async (_u: string, o: any) => { calls++; const b = JSON.parse(o.body); return reply(/فيها خطأ/.test(b.contents[0].parts[0].text) ? GOOD : GOOD.replace('{المكان}', 'ذا هب')); };
  d = await V.writeVoices(BODY, ['lucia'], { settings: { geminiApiKey: 'k', model: 'm' } });
  ok(d[0].source === 'model' && calls === 2, 'أخطأ مرّة ⟵ يصحّح في الثانية');
  (globalThis as any).fetch = async () => reply('نصّ بلا متغيّرات');
  d = await V.writeVoices(BODY, ['lucia', 'meta'], { settings: { geminiApiKey: 'k', model: 'm' } });
  ok(d.length === 2 && d.every(x => x.source === 'fallback' && /مرّتين/.test(x.note || '')), 'أخطأ مرّتين ⟵ الاحتياط');
  (globalThis as any).fetch = async () => { throw new Error('net'); };
  d = await V.writeVoices(BODY, ['meta'], { settings: { geminiApiKey: 'k', model: 'm' } });
  ok(d[0].source === 'fallback' && /تعذّر/.test(d[0].note || ''), 'انقطاع ⟵ الاحتياط');
  globalThis.fetch = realFetch;
  const pr = V.voicePrompt(L.lineByCode('lucia')!);
  ok(/بلا أيّ غزل/.test(pr) && /لا تقل إنّك إنسان/.test(pr) && /{الاسم}/.test(pr), 'تعليمات لوتشيا: جريئة بلا غزل، وبلا ادّعاء');

  console.log('— الأوقات');
  const H = 3600e3;
  const day = (h: number, m = 0) => { const n = new Date(); return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), h - 3, m); };
  ok(B.scheduleLine({ n: 0, now: day(14), gapSec: 30, dayCap: 30, todaySent: 0, from: '09:00', to: '00:15', expiresAt: null }).days === 0, 'لا أحد ⟵ لا جدول');
  let sc = B.scheduleLine({ n: 10, now: day(14), gapSec: 60, dayCap: 30, todaySent: 0, from: '09:00', to: '00:15', expiresAt: null });
  ok(sc.days === 1 && Date.parse(sc.firstAt!) === day(14) && Date.parse(sc.lastAt!) === day(14, 9), 'عشرة بفاصل دقيقة', JSON.stringify(sc));
  sc = B.scheduleLine({ n: 40, now: day(14), gapSec: 60, dayCap: 30, todaySent: 25, from: '09:00', to: '00:15', expiresAt: null });
  ok(sc.days === 3, 'سقف اليوم (خرج منه ٢٥) ⟵ ٥ اليوم و٣٠ غداً و٥ بعده', JSON.stringify(sc));
  sc = B.scheduleLine({ n: 5, now: day(7), gapSec: 60, dayCap: 30, todaySent: 0, from: '09:00', to: '00:15', expiresAt: null });
  ok(Date.parse(sc.firstAt!) === day(9), 'قبل الساعات ⟵ يبدأ ٩:٠٠');
  sc = B.scheduleLine({ n: 3, now: day(24, 5), gapSec: 60, dayCap: 30, todaySent: 0, from: '09:00', to: '00:15', expiresAt: null });
  ok(sc.days === 1 && Date.parse(sc.firstAt!) === day(24, 5), '١٢:٠٥ بعد منتصف الليل ⟵ ما زالت نافذة الأمس', JSON.stringify(sc));
  sc = B.scheduleLine({ n: 60, now: day(14), gapSec: 60, dayCap: 30, todaySent: 0, from: '09:00', to: '00:15', expiresAt: day(19) });
  ok(sc.inTime === 30 && sc.late === 30, 'الصلاحيّة ٧ م ⟵ ٣٠ يلحقون و٣٠ لا', JSON.stringify(sc));
  void H;

  console.log('— النقل عند التعطّل');
  R.setWebReady(false, LUCIA); R.setWebReady(true, DON);
  const t0 = Date.now();
  await W.failoverDownLines(t0);
  ok(W.__failoverTest.downSince.get(LUCIA) === t0, 'أوّل دقيقة: يُسجَّل الانقطاع ولا نقل');
  await W.failoverDownLines(t0 + 11 * 60e3);
  ok(W.__failoverTest.downSince.has(LUCIA), 'بعد ١١ دقيقة: يحاول النقل (بلا قاعدة لا شيء)');
  R.setWebReady(true, LUCIA);
  await W.failoverDownLines(t0 + 12 * 60e3);
  ok(!W.__failoverTest.downSince.has(LUCIA), 'عاد ⟵ يُنسى الانقطاع');
  ok(W.FAILOVER_AFTER_MS === 10 * 60e3, 'عشر دقائق');
  const mv = await W.moveBulkOff(META);
  ok(mv.moved === 0 && mv.waiting === 0, 'سالفو لا طابور له');

  console.log('— الربط');
  const wt = fs.readFileSync('src/services/wa-transport/web.transport.ts', 'utf8');
  ok(/opts = warm\.map[\s\S]{0,120}c\.voices\?\.\[x\.l\.code\]/.test(wt), 'لا ينقل بلا نسخةٍ للرقم البديل');
  ok(/\.then\(\(\) => failoverDownLines\(\)\)/.test(wt), 'النقل كلّ دقيقة');
  ok(/if \(c\.voices && \(content\.kind === 'text' \|\| content\.kind === 'image' \|\| content\.kind === 'video'\)\) content\.voices = c\.voices;/.test(wt), 'النسخ تبقى في الطابور');
  ok(/_movedFrom: from\.code, voice: to\.code/.test(wt), 'الرسالة تحمل من أين انتقلت وبأيّ صوت');
  const inbox = fs.readFileSync('src/services/whatsapp-inbox.service.ts', 'utf8');
  ok(/const code = channel === 'cloud' \? cloudLine\(\)\?\.code : lineById\(lineId\)\?\.code;/.test(inbox) && /if \(family && !voiced && lane !== 'reply'/.test(inbox), 'نسخة الرقم المختار، بلا لفٍّ فوقها');
  ok(/if \(meta\.voices\) \{ delete meta\.voices;/.test(inbox), 'النسخ لا تُحفظ في سجلّ كلّ رسالة');
  const bs = fs.readFileSync('src/services/whatsapp-broadcast.service.ts', 'utf8');
  ok(/const tmeta = voices \? \{ \.\.\.bmeta, voices: Object\.fromEntries/.test(bs) && (bs.match(/meta: tmeta/g) || []).length === 3, 'كلّ مستلمٍ نسخه مملوءةً له (نصّ وصورة وفيديو)');
  ok(/voices\?: Record<string, string> \}\): string \{[\s\S]{0,200}أيّ تعديلٍ في أيّ نسخة يطلب اختباراً جديداً/.test(bs), 'بصمة الاختبار تشمل النسخ');
  ok(/if \(transportSettings\(\)\.mode === 'family'\) return testFamily\(db, prep, input\);/.test(bs) && /lineId: l\.id, priority: 1,/.test(bs), 'الاختبار من كلّ رقمٍ مشارك');
  ok(/lines: linesOf\(Number\(b\.id\)\)/.test(bs) && /export async function stopBroadcastLine/.test(bs), 'الشريط لكلّ رقم وإيقافه وحده');
  ok(/AS replied/.test(bs) && /byLine,\n    recipients,/.test(bs), 'التقرير: القراءة والردّ لكلّ صوت');
  ok(/lineEta = familyMode \? await lineSchedule/.test(bs), 'المعاينة تحمل الأوقات');
  const lines = fs.readFileSync('src/services/wa-transport/lines.ts', 'utf8');
  ok(/ALTER TABLE wa_broadcasts ADD COLUMN IF NOT EXISTS voices JSONB/.test(lines), 'عمود النسخ');
  const routes = fs.readFileSync('src/routes/whatsapp-inbox.routes.ts', 'utf8');
  ok(/'\/open-window-broadcast\/voices', authenticate, adminOnly/.test(routes) && /'\/open-window-broadcast\/:id\/line\/:lineId\/stop', authenticate, adminOnly/.test(routes) && /'\/open-window-broadcast\/:id\/line\/:lineId\/move', authenticate, adminOnly/.test(routes), 'المسارات للأدمن وحده');
  ok((routes.match(/voices: req\.body\?\.voices \?\? null, voiceCodes: req\.body\?\.voiceCodes \?\? null/g) || []).length === 2, 'الاختبار والبثّ يحملان النسخ');

  console.log('— الواجهة');
  const fv = fs.readFileSync('../frontend/src/app/admin/whatsapp/FamilyVoices.tsx', 'utf8');
  const vs = fs.readFileSync('src/services/wa-transport/voices.ts', 'utf8');
  const reOf = (s: string, name: string) => (s.match(new RegExp(`const ${name} = (/.+/g?i?);`)) || [])[1];
  ok(reOf(fv, 'VRE') === reOf(vs, 'VRE') && reOf(fv, 'LRE') === reOf(vs, 'LRE') && !!reOf(vs, 'VRE'), 'الفحوص نفسها في الواجهة والخادم');
  const bt = fs.readFileSync('../frontend/src/app/admin/whatsapp/BroadcastTab.tsx', 'utf8');
  ok((bt.match(/voices: givenVoices, voiceCodes: famCodes/g) || []).length === 2, 'الاختبار والبثّ يرسلان النسخ');
  ok(/Object\.keys\(givenVoices\)\.sort\(\)/.test(bt) && /&& voicesOk;/.test(bt), 'تعديل نسخة يطلب اختباراً، والنسخة الخاطئة تقفل التالي');
  ok(/line\/\$\{x\.lineId\}\/stop/.test(bt) && /line\/\$\{x\.lineId\}\/move/.test(bt), 'أزرار الرقم في الشريط');
  ok(/aud\.lineEta\?\.lines/.test(bt) && /لن يلحقوا/.test(bt), 'لوح التوزيع بالأوقات وتنبيه الصلاحيّة');
  const bh = fs.readFileSync('../frontend/src/app/admin/whatsapp/BroadcastHistory.tsx', 'utf8');
  ok(/لكلّ صوت/.test(bh) && /r\.lines\.map\(l => l\.emoji\)/.test(bh), 'السجلّ: عمود الرقم والقراءة لكلّ صوت');
  const lr = fs.readFileSync('src/routes/wa-lines.routes.ts', 'utf8');
  ok(/bans: l\.persona\.bans \|\| ''/.test(lr), 'الممنوع لكلّ صوت يصل الواجهة');

  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
