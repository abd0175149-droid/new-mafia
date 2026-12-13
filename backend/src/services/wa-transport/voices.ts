// ══════════════════════════════════════════════════════
// 🎙️ ب٢: البثّ بأصوات العيلة — نسخةٌ لكلّ رقم، وفحوصٌ تحرسها
// ══════════════════════════════════════════════════════
// كلّ رقمٍ مشارك يكتب الرسالة بأسلوبه (الدون، لوتشيا، سالفو). النموذج يكتب المسوّدة، والإداريّ يراجعها
// ويعدّلها، والفحوص قاعدةٌ حسابيّة لا رأي: المتغيّرات كما هي، والأرقام والأسعار كما هي، والروابط كما هي،
// ولا كلمة ممنوعة في صوت صاحبها، و٩٠٠ حرف حدّاً. نسخةٌ واحدة للوتشيا: جريئة بلا غزل (قرار المالك 2026-12-13).
// ولا يحتجز النموذجُ بثّاً: إن غاب أو أخطأ مرّتين ⟵ رسالتك نفسها بتحيّة الرقم وختامه.

import { allLines, lineByCode, type Persona, type WaLine } from './lines.js';

export const VOICE_MAX = 900;
const VRE = /\{[^{}\n]{1,30}\}/g;
const LRE = /https?:\/\/[^\s)»"']+|www\.[^\s)»"']+/gi;
const AR_DIGITS = /[٠-٩۰-۹]/g;

const latin = (s: string) => s.replace(AR_DIGITS, d => { const c = d.charCodeAt(0); return String(c >= 0x06f0 ? c - 0x06f0 : c - 0x0660); });
const uniq = <T,>(a: T[]) => [...new Set(a)];
const varsOf = (s: string) => uniq(s.match(VRE) || []);
const numsOf = (s: string) => uniq(latin(s.replace(VRE, ' ').replace(LRE, ' ')).match(/\d+(?:[.,]\d+)?/g) || []);
const linksOf = (s: string) => uniq((s.match(LRE) || []).map(u => u.replace(/[.,،؛]+$/, '')));
const ar = (n: number) => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

export function bansOf(p: Persona): string[] {
  return uniq(String(p.bans || '').split(/[،,]/).map(s => s.trim()).filter(Boolean));
}

export interface VoiceCheck { ok: boolean; text: string }

/** فحوص نسخةٍ مقابل نصّ الإداريّ — كلّها يجب أن تنجح ليُعتمد البثّ */
export function checkVoice(original: string, version: string, p: Persona): VoiceCheck[] {
  const r: VoiceCheck[] = [];
  const v = String(version || '');
  if (!v.trim()) return [{ ok: false, text: 'النسخة فارغة' }];
  const ov = varsOf(original), tv = varsOf(v);
  const miss = ov.filter(x => !tv.includes(x)), extra = tv.filter(x => !ov.includes(x) && x !== '{الاسم}');
  r.push(miss.length ? { ok: false, text: `سقط متغيّر: ${miss.join('، ')}` }
    : extra.length ? { ok: false, text: `متغيّر جديد: ${extra.join('، ')}` }
    : { ok: true, text: `المتغيّرات كما هي (${ar(ov.length)})` });
  const on = numsOf(original), tn = numsOf(v);
  const nm = on.filter(x => !tn.includes(x)), ne = tn.filter(x => !on.includes(x));
  r.push(nm.length ? { ok: false, text: `سقط رقم: ${nm.join('، ')}` }
    : ne.length ? { ok: false, text: `رقم جديد: ${ne.join('، ')}` }
    : { ok: true, text: on.length ? 'الأرقام والأسعار كما هي' : 'لا أرقام في النصّ' });
  const ol = linksOf(original), tl = linksOf(v);
  r.push(ol.every(x => tl.includes(x)) && tl.every(x => ol.includes(x))
    ? { ok: true, text: ol.length ? 'الروابط كما هي' : 'لا روابط' }
    : { ok: false, text: 'الروابط تغيّرت' });
  const bad = bansOf(p).filter(b => v.includes(b));
  r.push(bad.length ? { ok: false, text: `كلمة ممنوعة في صوت ${p.name}: ${bad.join('، ')}` } : { ok: true, text: 'لا كلمات ممنوعة' });
  r.push(v.length <= VOICE_MAX ? { ok: true, text: `${ar(v.length)} حرفاً من ${ar(VOICE_MAX)}` } : { ok: false, text: `أطول من ${ar(VOICE_MAX)} حرف` });
  if (/(?:لست|مش|مو|ما ني)\s*(?:بوت|روبوت|آلة)/.test(v)) r.push({ ok: false, text: 'ادّعاء أنّه ليس بوتاً' });
  return r;
}
export const voiceOk = (c: VoiceCheck[]) => c.every(x => x.ok);

/** نسخة الاحتياط: رسالتك نفسها بتحيّة الرقم وختامه. الدون بلا لفّ — نصوص النادي مكتوبةٌ بصوته أصلاً */
export function fallbackVoice(body: string, l: WaLine): string {
  const p = l.persona;
  if (l.code === 'don' || p.name === 'الدون') return body;
  const greet = String(p.greet || '').replace('{n}', '{الاسم}');
  return [greet, body, p.sign || ''].filter(Boolean).join('\n');
}

/** المشاركون: رمزٌ معروف لرقمٍ فعّال غير متقاعد */
export function voiceLine(code: string): WaLine | null {
  const l = lineByCode(code);
  return l && l.enabled && !l.retired ? l : null;
}

/** يتحقّق من نسخٍ قادمة من الواجهة: رموزٌ معروفة، وكلّ نسخةٍ تجتاز فحوصها. يعيد النسخ المنقّاة أو سبب الرفض */
export function validateVoices(body: string, raw: unknown): { voices: Record<string, string> } | { error: string } {
  if (raw == null) return { voices: {} };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'نسخ الأصوات غير مفهومة' };
  const out: Record<string, string> = {};
  for (const [code, v] of Object.entries(raw as Record<string, unknown>)) {
    const l = voiceLine(code);
    if (!l) return { error: `رقمٌ غير معروف في النسخ: ${code}` };
    const t = String(v ?? '').trim();
    const c = checkVoice(body, t, l.persona);
    const bad = c.find(x => !x.ok);
    if (bad) return { error: `نسخة ${l.persona.name}: ${bad.text}` };
    out[code] = t;
  }
  return { voices: out };
}

/** النسخ النهائيّة للبثّ: ما راجعه الإداريّ، ولكلّ رقمٍ مشاركٍ لم يُكتب له شيء نسخةُ الاحتياط */
export function completeVoices(body: string, given: Record<string, string>, codes: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of uniq(codes)) {
    const l = voiceLine(c); if (!l) continue;
    out[c] = given[c] || fallbackVoice(body, l);
  }
  return out;
}

const AUDIENCE_NOTE: Record<string, string> = {
  lucia: 'الرسالة تصل الشباب والبنات معاً: جريئة وخفيفة الدم ومناكِفة، بلا أيّ غزل ولا مدحٍ للشكل.',
  meta: 'فصحى قريبة رزينة، قليلة الكلام، بلا لهجة سوقيّة ولا عبارات خدمة معلّبة.',
  don: 'لهجة أردنيّة هادئة واثقة، كلمته وصل.',
};

export function voicePrompt(l: WaLine): string {
  const p = l.persona;
  const bans = bansOf(p);
  return `أنت ${p.name}، ${p.title || ''} في «نادي المافيا» — عيلةُ لعبة المافيا في عمّان.
صوتك: ${p.voice || ''}
${p.likes ? `كلماتٌ تحبّها: ${p.likes}.` : ''}
${bans.length ? `لا تكتب أبداً: ${bans.join('، ')}.` : ''}
تحيّتك المعتادة: «${String(p.greet || '').replace('{n}', '{الاسم}')}» وختامك: «${p.sign || ''}».
${AUDIENCE_NOTE[l.code] || ''}

المهمّة: أعد كتابة رسالة البثّ التي سيرسلها النادي من رقمك إلى من راسلك سابقاً، بصوتك أنت. أعد **نصّ الرسالة وحده**، بلا مقدّمة ولا شرح ولا علامات اقتباس.

قيودٌ إلزاميّة كلّها:
• ما بين قوسين معقوفين مثل {الاسم} و{الفعالية} و{الموعد} و{المكان} متغيّرٌ يُملأ لاحقاً لكلّ شخص: انقله حرفيّاً كما هو، لا تملأه ولا تترجمه ولا تحذفه، ولا تخترع متغيّراً جديداً. ويجوز أن تنادي الشخص بـ{الاسم}.
• كلّ رقمٍ وسعرٍ وموعدٍ ورابطٍ ينتقل كما هو حرفيّاً وبالخطّ نفسه. لا رقم جديد ولا رابط جديد.
• لا تُضف معلومةً ولا وعداً ولا عرضاً ليس في الرسالة، ولا تحذف معلومةً منها.
• ابدأ بتحيّتك واختم بختامك.
• طولها قريبٌ من الأصل، وأقلّ من ٨٠٠ حرف.
• لا تقل إنّك إنسان ولا إنّك لست بوتاً.`;
}

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

async function callModel(key: string, model: string, system: string, user: string, timeoutMs = 20000): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${GEMINI_BASE}/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
      body: JSON.stringify({
        system_instruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.6, maxOutputTokens: 1024 },
      }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return String((data?.candidates?.[0]?.content?.parts || []).map((x: any) => x?.text || '').join('').trim())
      .replace(/^["'«»`]+|["'«»`]+$/g, '').trim();
  } finally { clearTimeout(timer); }
}

export interface VoiceDraft { code: string; text: string; checks: VoiceCheck[]; source: 'model' | 'fallback'; note?: string }

/** يكتب نسخةً لكلّ رمز: النموذج، ثمّ محاولةٌ ثانية تُصحّح ما أخطأ فيه، وإلّا نسخة الاحتياط */
export async function writeVoices(body: string, codes: string[],
  opts: { settings?: { geminiApiKey?: string; model?: string } | null } = {}): Promise<VoiceDraft[]> {
  const s = opts.settings ?? await (async () => {
    try { const { getBotSettings } = await import('../whatsapp-bot.service.js'); return await getBotSettings() as any; } catch { return null; }
  })();
  const key = String(s?.geminiApiKey || ''), model = String(s?.model || '');
  const lines = uniq(codes).map(voiceLine).filter((l): l is WaLine => !!l);
  return Promise.all(lines.map(async (l): Promise<VoiceDraft> => {
    const fb = (note: string): VoiceDraft => {
      const t = fallbackVoice(body, l);
      return { code: l.code, text: t, checks: checkVoice(body, t, l.persona), source: 'fallback', note };
    };
    if (!key || !model) return fb('النموذج غير مضبوط — رسالتك بتحيّة الرقم وختامه');
    const sys = voicePrompt(l);
    let last = '', why = '';
    for (let i = 0; i < 2; i++) {
      try {
        const ask = i === 0 ? `الرسالة:\n${body}`
          : `الرسالة:\n${body}\n\nنسختك السابقة:\n${last}\n\nفيها خطأ: ${why}. أعد كتابتها كاملةً مع إصلاحه والتزام كلّ القيود.`;
        const out = await callModel(key, model, sys, ask);
        const c = checkVoice(body, out, l.persona);
        if (voiceOk(c)) return { code: l.code, text: out, checks: c, source: 'model' };
        last = out; why = c.filter(x => !x.ok).map(x => x.text).join('، ');
      } catch (e: any) {
        return fb(e?.name === 'AbortError' ? 'تأخّر النموذج — رسالتك بتحيّة الرقم وختامه' : 'تعذّر النموذج — رسالتك بتحيّة الرقم وختامه');
      }
    }
    return fb(`أخطأ النموذج مرّتين (${why}) — رسالتك بتحيّة الرقم وختامه`);
  }));
}

/** رمز الخطّ الذي خرجت منه رسالة: ميتا ⟵ رمز خطّ السحابة */
export function codeOfLine(lineId: number | null | undefined, channel: 'web' | 'cloud'): string | null {
  if (channel === 'cloud') return allLines().find(l => l.kind === 'cloud' && l.enabled && !l.retired)?.code ?? null;
  return allLines().find(l => l.id === Number(lineId))?.code ?? null;
}
