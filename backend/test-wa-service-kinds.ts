// ══════════════════════════════════════════════════════
// 🧪 العيلة ق٨ — رسائل الخدمات: وسم النوع عند كلّ مستدعٍ، وتصنيف الحالة، والمسار — اختبار بلا قاعدة
//   npx tsx test-wa-service-kinds.ts
// البارد المحدود لا يعمل إلّا إن وسم المستدعي نوعه (COLD_KINDS)، والشاشة لا ترى إلّا ما وُسم —
// فهذا الاختبار يقرأ كلّ نداءٍ لـ sendMessage في الخدمات والمسارات ويطالب بالوسم.
// ══════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';

let pass = 0, fail = 0;
function ok(cond: boolean, name: string, extra = '') {
  if (cond) { pass++; } else { fail++; console.log('  ✗', name, extra); }
}

const SRC = path.join(process.cwd(), 'src');
function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}
/** نصّ النداء من «sendMessage({» حتّى قوسه المغلق (عدٌّ للأقواس، يكفي لهذه الملفّات) */
function callsIn(src: string): string[] {
  const out: string[] = [];
  let i = 0;
  while ((i = src.indexOf('sendMessage({', i)) !== -1) {
    let depth = 0, j = i + 'sendMessage('.length;
    for (; j < src.length; j++) {
      const ch = src[j];
      if (ch === '{' || ch === '(' || ch === '[') depth++;
      else if (ch === '}' || ch === ')' || ch === ']') { depth--; if (depth < 0) break; }
    }
    out.push(src.slice(i, j));
    i = j;
  }
  return out;
}

(async () => {
  const { SERVICE_KINDS, bucketOf, STATUS_BUCKETS } = await import('./src/routes/wa-service.routes.js');
  const { COLD_KINDS } = await import('./src/services/whatsapp-inbox.service.js');
  const KNOWN = new Set([...Object.keys(SERVICE_KINDS), 'bot', 'staff', 'broadcast']);

  console.log('— الأنواع');
  for (const k of COLD_KINDS) ok(k in SERVICE_KINDS, `نوع البارد ${k} له عنوان في الشاشة`);
  for (const [k, v] of Object.entries(SERVICE_KINDS)) {
    ok(k.length <= 24, `${k} يتّسع لعمود kind`);
    ok(!!(v as any).ar && !!(v as any).emoji, `${k} له اسم ورمز`);
  }

  console.log('— كلّ نداء موسوم');
  const files = walk(SRC).filter(f => /[\\/](services|routes)[\\/]/.test(f));
  const untagged: string[] = [];
  const used = new Map<string, number>();
  let total = 0;
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const c of callsIn(src)) {
      total++;
      const lit = /kind:\s*'([a-z_]+)'/.exec(c)?.[1];
      for (const m of c.matchAll(/kind:\s*(?:[^,}]*\?\s*)?'([a-z_]+)'(?:\s*:\s*'([a-z_]+)')?/g)) {
        for (const k of [m[1], m[2]].filter(Boolean)) used.set(k!, (used.get(k!) || 0) + 1);
      }
      const hasKind = /\bkind[,:\s}]/.test(c.slice(0, 260)) || /\bkind\b/.test(c.slice(0, 120));
      const src2 = /source:\s*'([a-z]+)'/.exec(c)?.[1] || '';
      // bot/staff/broadcast افتراضها من المصدر صحيح، والنظاميّ على مسار الردّ = system_ack (kindOf)؛
      // أمّا النظاميّ والتواصل على مسارٍ يبادر (timely/bulk/invoice) فيجب أن يُسمّيا نوعهما
      const lane = /lane:\s*'([a-z]+)'/.exec(c)?.[1] || (/\blane\b/.test(c) ? 'var' : 'reply');
      if (!hasKind && !lit && (src2 === 'system' || src2 === 'outreach') && lane !== 'reply') {
        const line = src.slice(0, src.indexOf(c)).split('\n').length;
        untagged.push(`${path.relative(SRC, f)}:${line}`);
      }
    }
  }
  ok(total >= 60, 'وُجدت نداءات sendMessage', String(total));
  ok(untagged.length === 0, 'لا نداء نظاميّ بلا نوع', untagged.join(' · '));
  for (const k of used.keys()) ok(KNOWN.has(k), `النوع ${k} معروف للشاشة`);

  // أماكن بعينها (خطّة ق٨): النوع الصحيح في الملفّ الصحيح
  const EXPECT: Array<[string, string, number]> = [
    ['services/whatsapp-reminder.service.ts', 'reminder', 1],
    ['services/arrival-followup.service.ts', 'arrival', 3],
    ['services/activity-cancel-notice.service.ts', 'cancel_notice', 1],
    ['services/capacity-queue.service.ts', 'waitlist_offer', 1],
    ['services/wa-bot-ext.service.ts', 'waitlist_offer', 1],
    ['services/wa-bot-ext.service.ts', 'admin_confirm', 8],
    ['services/wa-bot-ext.service.ts', 'survey', 4],
    ['services/booking-offers.service.ts', 'group_offer', 1],
    ['services/booking-offers.service.ts', 'offer_notify', 1],
    ['services/early-price.service.ts', 'early_price', 2],
    ['services/experience-outreach.service.ts', 'survey', 2],
    ['services/invoice-wa.service.ts', 'invoice', 2],
    ['services/invoice-wa.service.ts', 'cliq', 1],
    ['services/wa-reward.service.ts', 'reward', 6],
    ['services/wa-number-gate.service.ts', 'otp', 1],
    ['services/wa-outreach.service.ts', 'outreach', 1],
    ['services/whatsapp-inbox.service.ts', 'system_ack', 8],
    ['services/wa-transport/web.inbound.ts', 'system_ack', 1],
    ['services/whatsapp-broadcast.service.ts', 'broadcast', 1],
    ['services/wa-transport/family.ts', 'family_intro', 2],
  ];
  for (const [f, k, n] of EXPECT) {
    const src = fs.readFileSync(path.join(SRC, f), 'utf8');
    const c = (src.match(new RegExp(`'${k}'`, 'g')) || []).length;
    ok(c >= n, `${f} يسم ${k} (${n})`, `وُجد ${c}`);
  }
  const rc = fs.readFileSync(path.join(SRC, 'services/reservation-confirm.service.ts'), 'utf8');
  ok(/meta:\s*\{\s*kind:\s*'res_confirm'/.test(rc), 'التثبيت يسم res_confirm في meta (kindOf يقرؤه)');
  const inbox = fs.readFileSync(path.join(SRC, 'services/whatsapp-inbox.service.ts'), 'utf8');
  ok(/input\.kind \|\| input\.meta\?\.kind/.test(inbox), 'kindOf يقرأ النوع من الحقل ثمّ من meta');
  ok(/source === 'system' && laneFor\(input\) === 'reply'\) return 'system_ack'/.test(inbox), 'النظاميّ على الردّ = ردّ آليّ');
  const rem = fs.readFileSync(path.join(SRC, 'services/whatsapp-reminder.service.ts'), 'utf8');
  ok(/reservationId: r\.id/.test(rem), 'التذكير يحمل رقم الحجز (للتجميع بالفعاليّة)');

  console.log('— تصنيف الحالة');
  ok(bucketOf({ status: 'failed', channel: 'web', undelivered: true }) === 'undelivered', 'لم تصل قبل فشل');
  ok(bucketOf({ status: 'sent', channel: 'push' }) === 'push', 'الإشعار بديلاً');
  ok(bucketOf({ status: 'queued', channel: 'web' }) === 'queued', 'في الطابور');
  ok(bucketOf({ status: 'delivered', channel: 'web' }) === 'delivered', 'وصلت');
  ok(bucketOf({ status: 'read', channel: 'cloud' }) === 'read', 'قُرئت');
  ok(bucketOf({ status: 'played', channel: 'web' }) === 'read', 'سُمعت = قُرئت');
  ok(bucketOf({ status: 'failed', channel: 'cloud' }) === 'failed', 'فشلت');
  ok(bucketOf({ status: '', channel: 'cloud' }) === 'sent', 'بلا حالة = خرجت');
  ok(STATUS_BUCKETS.length === 7, 'سبع حالات');

  console.log('— المسار');
  const route = fs.readFileSync(path.join(SRC, 'routes/wa-service.routes.ts'), 'utf8');
  ok(/router\.get\('\/service-messages', authenticate, adminOnly/.test(route), 'المسار للأدمن');
  ok(/LIMIT 400/.test(route) && /hours => \$\{hours\}/.test(route), 'نافذة زمنيّة وسقف صفوف');
  ok(/Math\.min\(720/.test(route), 'النافذة لا تتجاوز شهراً');
  ok(/KIND_KEYS\.includes/.test(route) && /STATUS_BUCKETS as readonly string\[\]\)\.includes/.test(route), 'الفلاتر من قوائم معروفة لا نصّاً حرّاً في SQL');
  ok(/m\.kind IN/.test(route) && !/m\.kind IN \(\$\{kind\}/.test(route), 'لا حقن في IN');
  const idx = fs.readFileSync(path.join(SRC, 'index.ts'), 'utf8');
  ok(/app\.use\('\/api\/whatsapp', waServiceRoutes\)/.test(idx), 'المسار مركَّب');
  const lines = fs.readFileSync(path.join(SRC, 'services/wa-transport/lines.ts'), 'utf8');
  ok(/idx_wa_messages_out_kind_time/.test(lines), 'فهرس الصادر بالوقت');

  console.log('— الواجهة');
  const FE = path.join(process.cwd(), '..', 'frontend', 'src', 'app', 'admin', 'whatsapp');
  const tab = fs.existsSync(path.join(FE, 'ServiceTab.tsx')) ? fs.readFileSync(path.join(FE, 'ServiceTab.tsx'), 'utf8') : '';
  ok(!!tab, 'ServiceTab موجود');
  ok(/\/api\/whatsapp\/service-messages/.test(tab), 'يقرأ المسار');
  ok(/undelivered/.test(tab) && /push/.test(tab), 'يعرض «لم تصل» و«إشعار التطبيق»');
  ok(/onOpenConv/.test(tab), 'يفتح المحادثة');
  const page = fs.readFileSync(path.join(FE, 'page.tsx'), 'utf8');
  ok(/'service'/.test(page) && /<ServiceTab/.test(page), 'قسم رسائل الخدمات في الصفحة');
  ok(/service: \['reach', 'service'\]/.test(page), 'رابط ?tab=service');

  console.log(`\n${fail ? '❌' : '✅'} ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
