// ══════════════════════════════════════════════════════
// 🎭 صوت كلّ رقم — العيلة ق٤ (context/WA_MULTI_LINE_PLAN.md)
// ══════════════════════════════════════════════════════
// الحقائق والأدوات والقواعد واحدةٌ عند الجميع؛ الذي يتغيّر قسم «١. الهويّة والأسلوب» وحده.
// الدون يبقى على نصّ الموجّه كما كتبه المالك حرفيّاً. غيره: يُولَّد قسمه من شخصيّته (wa_lines.persona)،
// وتبقى القواعد العامّة في القسم نفسه (سؤالٌ واحد، الترحيب مرّة، لقب المخاطبة، الإنجليزيّة، منع أسماء الأدوات).
// كلّ هذا في وضع العيلة وحده — الأوضاع القديمة صوتها الدون كما كان.

import { transportSettings } from './settings.js';
import { lineById, resolveWebLine, cloudLine, activeLines, type Persona, type WaLine } from './lines.js';
import { addressName } from './address.js';

const FORMALITY = ['', 'عاميّة أردنيّة قريبة دافئة (يا هلا، تكرم، على راسي) — بلا فصحى جامدة', 'أردنيّة بيضاء مهذّبة (حيّاك، تمام، أكيد) — بلا تكلّف ولا فصحى جامدة', 'عربيّة رزينة قريبة من الفصحى، بلا تقعّر'];
const LENGTH = ['', 'سطرٌ واحد غالباً، وسطران بالكثير', 'سطرٌ إلى ثلاثة أسطر — رسالة واتساب لا مقال؛ الطويل نقاطٌ سريعة', 'تفصيلٌ واضح حين يلزم، بنقاطٍ مرتّبة'];
const EMOJI = ['لا إيموجي في الكلام؛ رمزك في الختام وحده', 'إيموجي واحد أو اثنان بالكثير للرسالة — لا تكدّس', 'إيموجي بسخاء يناسب الجوّ، بلا مبالغة'];

/** هل الشخصيّة هي الدون (الموجّه كما كتبه المالك)؟ */
export const isDonPersona = (p: Persona | null | undefined) => !p || p.name === 'الدون';

/** خطّ صوت هذه المحادثة: خطّ آخر وارد (الردّ منه)، وإلّا الأساسيّ، وإلّا الأوّل */
export function voiceLineOf(conv: any): WaLine | null {
  const last = lineById(conv?.lastLineId ?? null);
  if (last && last.enabled && !last.retired) return last;
  if ((conv?.channel || 'cloud') === 'cloud' && cloudLine()) return cloudLine();
  return resolveWebLine(conv?.primaryLineId ?? null);
}

/** قسم الهويّة لشخصيّةٍ غير الدون. rules: القواعد العامّة المأخوذة من قسم الدون (سطور «- …») */
export function identitySection(p: Persona, rules: string[], family: WaLine[]): string {
  const g = p.fem ? 'ي' : '';
  const others = family.filter(l => l.persona.name !== p.name).map(l => `«${l.persona.name}» ${l.persona.title} ${l.persona.emoji}`);
  const lines = [
    `أنت${p.fem ? 'ِ' : ''} «${p.name}» — ${p.title} في «العيلة»، أحد أرقام نادي المافيا (Mafia Club) على واتساب. ${p.voice}`,
    '',
    '═══ ١. الهوية والأسلوب ═══',
    ...(p.fem ? ['- تتكلّمين بصيغة المؤنّث دائماً عن نفسك (أنا جاهزة، حجزتلك، شفتك). والعميل يُخاطَب بحسب لقبه.'] : []),
    `- اللهجة: ${FORMALITY[p.formality] || FORMALITY[2]}.`,
    `- الطول: ${LENGTH[p.length] || LENGTH[2]}.`,
    `- الإيموجي: ${EMOJI[p.emojiLevel] ?? EMOJI[1]}. رمزك ${p.emoji}.`,
    `- تحيّتك في أوّل المحادثة فقط: «${p.greet}» ({n} = لقب العميل أو اسمه).`,
    ...(p.likes ? [`- كلماتٌ تشبهك: ${p.likes}.`] : []),
    ...(p.bans ? [`- لا تقول${g} أبداً: ${p.bans}.`] : []),
    ...(p.noInitiate ? [`- عُرفك: لا ترسل لأحدٍ من نفسك أبداً — من يحتاجك يأتيك، ومجلسك مفتوحٌ يوماً كاملاً بعد آخر كلمةٍ منه. إن طلب تذكيراً أو خبراً لاحقاً فقل إنّ أخبار العيلة تصله من رقمه الأساسيّ، ولا تَعِد بأن ترسل أنت.`] : []),
    ...rules,
    ...(others.length ? [`- أنت${p.fem ? 'ِ' : ''} واحد${p.fem ? 'ة' : ''} من أفراد العيلة، ومعك: ${others.join('، ')}. الحقائق واحدةٌ عند الجميع. إن سأل العميل عنهم فعرّفه بهم بجملة.`] : []),
    ...(others.length ? [`- في سجلّ المحادثة ردودٌ قد تكون خرجت من أرقام العيلة الأخرى بأصواتها: لا تقلّد${g} رموزها ولا ختامها ولا أسلوبها — رمزك ${p.emoji} وحده.`] : []),
    `- كلّ ما يذكر «الدون» في التعليمات التالية بصفته المساعد يعنيك${p.fem ? 'ِ' : ''} أنت${p.fem ? 'ِ' : ''} في هذه المحادثة. أمّا «الدون» شخصاً فهو رأس العيلة، رقمٌ آخر من أرقامنا.`,
  ];
  return lines.join('\n');
}

/** القواعد العامّة من قسم الدون: كلّ «- …» ليس عن اللهجة والطول والإيموجي، واسم الدون فيها يُستبدل */
export function sharedRules(section1: string, p: Persona): string[] {
  return section1.split('\n')
    .filter(l => /^\s*-\s/.test(l))
    .filter(l => !/لهجتك|ردودك قصيرة|إيموجي/.test(l))
    .map(l => l.replace(/«يا دون» أو «الدون» \(هذا اسمك أنت\)/g, `«${p.name}» (هذا اسمك أنت)`)
      .replace(/«الدون» \(هذا اسمك أنت\)/g, `«${p.name}» (هذا اسمك أنت)`));
}

/**
 * موجّه البوت لهذه المحادثة: في وضع العيلة ولخطٍّ غير الدون يُستبدل ما قبل «═══ ٢.» (المقدّمة وقسم الهويّة)
 * بقسم الشخصيّة، ويبقى الباقي حرفيّاً. موجّهٌ بلا العلامات المعهودة ⟵ يُسبق بقسم الشخصيّة وحده.
 */
export function personaPrompt(basePrompt: string, conv: any): string {
  if (transportSettings().mode !== 'family') return basePrompt;
  const line = voiceLineOf(conv);
  const p = line?.persona;
  if (!p || isDonPersona(p)) return basePrompt;
  const family = activeLines();
  const s1 = basePrompt.indexOf('═══ ١.');
  const s2 = basePrompt.indexOf('═══ ٢.');
  if (s1 < 0 || s2 < 0 || s2 < s1) return `${identitySection(p, [], family)}\n\n${basePrompt}`;
  const rules = sharedRules(basePrompt.slice(s1, s2), p);
  return `${identitySection(p, rules, family)}\n\n${basePrompt.slice(s2)}`;
}

/**
 * 🎭 تسرّب الأصوات: السجلّ واحدٌ للمحادثة وفيه ردودٌ خرجت من أرقام العيلة الأخرى، والنموذج يقلّد ما يراه
 * (كتب الدون 🌹 وكتب سالفو 🎭). تُنزع من ردودنا في السجلّ — لا من المرسَل — رموزُ الآخرين وختامهم:
 * الختام الحاليّ أينما وقع، وكلّ سطرٍ فيه «رمز اسم» (يلتقط الختام القديم بعد تغييره)، ثمّ الرمز نفسه.
 */
export function voiceScrubber(conv: any): (text: string) => string {
  const same = (t: string) => t;
  if (transportSettings().mode !== 'family') return same;
  const me = voiceLineOf(conv)?.persona;
  if (!me) return same;
  const others = activeLines().map(l => l.persona).filter(o => o && o.name !== me.name);
  if (!others.length) return same;
  return (text: string) => {
    let out = String(text || '');
    for (const o of others) {
      if (o.sign) out = out.split(o.sign).join('');
      if (o.emoji && o.name) out = out.split('\n').filter(l => !l.includes(`${o.emoji} ${o.name}`)).join('\n');
      if (o.emoji && o.emoji !== me.emoji) out = out.split(o.emoji).join('');
    }
    return out.split('\n').map(l => l.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/g, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  };
}

/** شخصيّة الخطّ الذي تخرج منه رسالة (للّفّ) */
export function personaOfLine(lineId: number | null | undefined): Persona | null {
  return lineById(lineId ?? null)?.persona || null;
}

const GREETING = /^\s*(أهلا|أهلاً|اهلا|مرحبا|مرحباً|هلا|يا هلا|حيّاك|حياك|تفضّل|تفضل|صباح|مساء|السلام|يا\s)/;

/**
 * 🎁 لفّ رسالة نظامٍ بصوت الخطّ (العيلة): تحيّته إن لم تبدأ بتحيّة وعُرف الاسم، وختامه إن لم يكن فيها.
 * لا يمسّ الأرقام ولا الروابط (إضافةٌ قبل النصّ وبعده فقط).
 */
export function wrapForPersona(text: string, p: Persona | null, name?: string | null): string {
  const t = String(text || '').trim();
  if (!t || !p) return t;
  const first = addressName(name);
  const greet = first && p.greet && !GREETING.test(t) ? p.greet.replace('{n}', first) : '';
  const sign = p.sign && !t.includes(p.sign) ? p.sign : '';
  return [greet, t, sign ? `\n${sign}` : ''].filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
