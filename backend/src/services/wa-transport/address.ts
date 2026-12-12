// ══════════════════════════════════════════════════════
// 🎖️ المخاطبة في ردود البوت — بلا قاعدة (مراجعة شخصيّات العيلة 2026-12-12)
// ══════════════════════════════════════════════════════
// • لقب الرتبة بجنس اللاعب: «يا مُخبرة أمل» لا «يا مُخبر أمل».
// • الاسم: الأوّل، أو اثنان إن بدأ بـ«أبو/أم/عبد» (كان يخرج «يا جندي أبو»).
// • نصّ واتساب: النموذج يكتب «**غامق**» على طريقة الماركداون، وواتساب يعرض النجمتين حرفيّاً.

export const RANK_ADDRESS: Record<string, string> = { INFORMANT: 'يا مُخبر', SOLDIER: 'يا جندي', CAPO: 'يا كابو', UNDERBOSS: 'يا ساعد الزعيم', GODFATHER: 'يا عرّاب' };
/** المؤنّث: كابو وساعد الزعيم لقبان يُقالان للجميع كما هما */
export const RANK_ADDRESS_F: Record<string, string> = { INFORMANT: 'يا مُخبرة', SOLDIER: 'يا جنديّة', CAPO: 'يا كابو', UNDERBOSS: 'يا ساعد الزعيم', GODFATHER: 'يا عرّابة' };

export const isFemale = (gender: string | null | undefined) => String(gender || '').toUpperCase() === 'FEMALE';

/** لقب المخاطبة لرتبةٍ وجنس ('' لرتبةٍ مجهولة) */
export function rankVocative(tier: string | null | undefined, gender?: string | null): string {
  const map = isFemale(gender) ? RANK_ADDRESS_F : RANK_ADDRESS;
  return map[String(tier || '')] || '';
}

// 🎖️ فرض لقب المخاطبة بالكود. السبب: بطاقة العميل كانت تقول «يا مُخبر» والنموذج يكتب «يا كابو» —
// لأنّ سجلّ المحادثة مليء بردودٍ قديمة نادته «كابو» فيقلّدها. التعليمات لا تكفي أمام أمثلة حيّة في السياق.
// المؤنّث قبل المذكّر، وبالشدّة وبدونها؛ والتالي ليس حرفاً عربيّاً (الفاصلة «،» مسموحة).
export const RANK_VOCATIVE_RE = /يا\s+(?:ال)?(?:كابو|جنديّة|جندية|جنديّ|جندي|مُخبرة|مخبرة|مُخبر|مخبر|عرّابة|عرابة|عرّاب|عراب|ساعد\s+الزعيم|دون|زعيم|بوس)(?![ء-يً-ْٮ-ۓ])/g;

/** يستبدل أيّ لقب رتبة خاطئ باللقب الصحيح (أو يحذفه إن لم يكن للعميل لقب) */
export function enforceAddress(text: string, allowed: string): string {
  if (!text) return text;
  const out = text.replace(RANK_VOCATIVE_RE, (m) => (allowed && m.replace(/\s+/g, ' ') === allowed ? m : (allowed || '')));
  return out.replace(/[ \t]{2,}/g, ' ').replace(/ +([،,.!؟])/g, '$1').replace(/^[،, ]+/gm, '').trim();
}

const COMPOUND_HEAD = /^(أبو|ابو|أم|ام|عبد)$/;
/** اسم المخاطبة: الأوّل، أو الأوّلان إن بدأ بـ«أبو/أم/عبد» */
export function addressName(full: string | null | undefined): string {
  const w = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '';
  return w.length > 1 && COMPOUND_HEAD.test(w[0]) ? `${w[0]} ${w[1]}` : w[0];
}

export const hasLatin = (s: string | null | undefined) => /[A-Za-z]/.test(String(s || ''));

/** ماركداون النموذج ⟵ تنسيق واتساب: **غامق** ⟵ *غامق* · __مائل__ ⟵ _مائل_ · «# عنوان» ⟵ *عنوان* */
export function toWaMarkdown(text: string): string {
  return String(text || '')
    .replace(/\*\*(?=\S)([^*\n]+?)\*\*/g, '*$1*')
    .replace(/__(?=\S)([^_\n]+?)__/g, '_$1_')
    .replace(/^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm, '*$1*')
    .replace(/\*\*/g, '');
}
