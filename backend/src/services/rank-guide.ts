// ══════════════════════════════════════════════════════
// 📖 دليلُ الرانك للاعب — يُبنى من إعدادات التقدّم نفسها التي يُحسب بها
//
// 🔴 لماذا في الخادم؟ كان الدليلُ نصّاً مكتوباً في الموقع وفي التطبيق كلٌّ على حدة، فقال
//    «الرانك يمكن أن يكون بالسالب» (والأرضيّة صفر)، ولم يذكر الغيابَ ولا قاعدةَ الهبوط
//    ولا بنودَ النبوءة، وعرض قيمَ قدراتٍ لم تكن تُحسب أصلاً. الآن: سطرٌ لكلّ بندٍ يُحسب،
//    وقيمتُه من الإعدادات الحيّة — تعديلُ قيمةٍ في لوحة الإعدادات يغيّر الدليلَ معها.
//
// دالّةٌ نقيّة (لا قاعدة بيانات) — يستدعيها مسار /progression-settings/public.
// ══════════════════════════════════════════════════════

import { ABILITY_RULE_DEFS, abilityRulesOf } from '../game/ability-judge.js';

export interface RankGuideLine {
  label: string;
  /** نقاطُ رانك بإشارتها (+20 / −20) — أو غائبة إن كان السطرُ نصّاً */
  value?: number;
  /** نصٌّ بدل الرقم (عتبات الرتب مثلاً) */
  text?: string;
}
export interface RankGuideSection { id: string; icon: string; title: string; lines: RankGuideLine[]; notes?: string[] }
export interface RankGuide { version: 2; sections: RankGuideSection[] }

const TIERS = ['INFORMANT', 'SOLDIER', 'CAPO', 'UNDERBOSS', 'GODFATHER'] as const;

export function buildRankGuide(cfg: any, opts: { rankNames: Record<string, string>; absenceRr: number }): RankGuide {
  const rr = cfg?.rr || {};
  const ranks = cfg?.ranks || {};
  const demotion = cfg?.demotionReturnPercent ?? 80;
  const n = (v: any, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const names = opts.rankNames;
  const sections: RankGuideSection[] = [];

  // ── الرتب ──
  const tierLines: RankGuideLine[] = [];
  for (let i = 0; i < TIERS.length - 1; i++) {
    tierLines.push({ label: `${names[TIERS[i]] || TIERS[i]} ← ${names[TIERS[i + 1]] || TIERS[i + 1]}`, text: `${n(ranks[TIERS[i]]?.rrRequired, 100 * (i + 1))} نقطة` });
  }
  const lowest = names[TIERS[0]] || TIERS[0];
  sections.push({
    id: 'tiers', icon: '👑', title: 'الرتب',
    lines: tierLines,
    notes: [
      'عند الترقية ينتقل الفائض معك إلى الرتبة الجديدة.',
      `عند الهبوط تنزل رتبةً ويصير رصيدك ${demotion}٪ من حدّ الرتبة الأدنى، ناقص ما تبقّى من الخصم.`,
      `لا يوجد رانك بالسالب: أقلّ رصيدٍ صفرٌ في رتبة ${lowest}.`,
      'الترتيب بين اللاعبين: الرتبة أوّلاً، ثمّ النقاط داخلها، ثمّ المستوى.',
    ],
  });

  // ── الفريق ──
  sections.push({
    id: 'team', icon: '⚔️', title: 'نتيجة اللعبة (المافيا والمواطنون)',
    lines: [
      { label: 'فوز فريقك', value: n(rr.teamWin, 20) },
      { label: 'خسارة فريقك', value: n(rr.teamLoss, -20) },
      { label: 'فاز المهرّج أو السفّاح: الفريقان كلاهما خاسران', value: n(rr.teamLoss, -20) },
      { label: 'بقيت حيّاً حتى نهاية اللعبة', value: n(rr.survivedToEnd, 5) },
    ],
  });

  // ── القدرات ──
  const rules = abilityRulesOf(cfg);
  const abLines: RankGuideLine[] = [];
  for (const d of ABILITY_RULE_DEFS) {
    const r = rules[d.id];
    abLines.push({ label: `${d.who}: ${d.full}`, value: r.fullRr });
    if (d.half) abLines.push({ label: `${d.who}: ${d.half}`, value: r.halfRr ?? Math.floor(r.fullRr / 2) });
    if (d.harm && (r.harmRr ?? 0) !== 0) abLines.push({ label: `${d.who}: ${d.harm}`, value: r.harmRr as number });
  }
  sections.push({
    id: 'abilities', icon: '✨', title: 'القدرات (لكلّ مرّة)',
    lines: abLines,
    notes: [
      'القدرة التي لم تُصب لا تخصم شيئاً، إلّا إصابةَ لاعبٍ من فريقك (المذكورة أعلاه).',
      'إذا انتهى الوقت واختار النظامُ هدفاً عشوائيّاً بدلاً منك، لا تأخذ ولا تخسر عليه.',
      'سؤالُ الشريف عن لاعبٍ سأل عنه من قبل لا يُحسب مرّةً ثانية.',
      'إذا عطّلتك الساحرة فقدرتك لم تحدث، فلا تُحسب.',
    ],
  });

  // ── الصفقات ──
  sections.push({
    id: 'deals', icon: '🤝', title: 'الصفقات',
    lines: [
      { label: 'صفقةٌ منك على مافيا', value: n(rr.citizenDealOnMafia, 20) },
      { label: 'صفقةٌ منك على السفّاح، أو على المهرّج أو قارئة الفنجان دون أن يفوزا بها', value: n(rr.citizenDealOnMafia, 20) },
      { label: 'صفقةٌ منك على مواطنٍ صالح (وتخرج معه)', value: n(rr.failedDeal, -30) },
      { label: 'صفقةٌ منك أخرجت المهرّج أو القارئة ففاز بها', value: n(rr.failedDeal, -30) },
      { label: 'مافيا عقد صفقةً على زميله المافيا', value: n(rr.mafiaDealOnMafia, -10) },
    ],
    notes: [
      'صفقةُ الدور المحايد (المهرّج، السفّاح، قارئة الفنجان) تُحسب مثل صفقة أيّ لاعب: على مافيا يأخذ، وعلى مواطنٍ يخسر.',
    ],
  });

  // ── المواجهات والنبض ──
  sections.push({
    id: 'confrontations', icon: '🗣️', title: 'المواجهات والنبض',
    lines: [
      { label: 'مواجهةٌ كشفت مافيا', value: n(rr.confrontationOnMafia, 10) },
      { label: 'مواجهةٌ قادت القاعة إلى مواطن', value: n(rr.failedConfrontation, -15) },
      { label: 'مافيا واجه زميله المافيا', value: n(rr.mafiaConfrontationOnMafia, -15) },
      { label: 'ربحتَ النبض وكانت القاعة معك على الحقيقة', value: n(rr.pulseVindicated, 5) },
    ],
  });

  // ── النبوءة ──
  sections.push({
    id: 'prophecy', icon: '🔮', title: 'موسم النبوءة',
    lines: [
      { label: 'العرّاف: نبوءةٌ صادقة', value: n(rr.prophecyTrue, 10) },
      { label: 'صوّتَّ مع الحقيقة في صفقة النبوءة (مرّةً في اللعبة)', value: n(rr.prophecyVoteRight, 3) },
      { label: 'المُضلّل: تلفيقٌ نافذ', value: n(rr.frameLanded, 10) },
    ],
  });

  // ── المحايدون ──
  sections.push({
    id: 'neutrals', icon: '🎭', title: 'الأدوار المحايدة',
    lines: [
      { label: 'المهرّج: فاز', value: n(rr.jesterWin, 30) },
      { label: 'المهرّج: خسر', value: n(rr.jesterLoss, -10) },
      { label: 'السفّاح: فاز', value: n(rr.assassinWin, 30) },
      { label: 'السفّاح: خسر', value: n(rr.assassinLoss, -15) },
      { label: 'السفّاح: لكلّ عقدٍ منجز', value: n(rr.assassinContractComplete, 10) },
      { label: 'قارئة الفنجان: رحلت فائزة', value: n(rr.cupReaderWin, n(rr.jesterWin, 30)) },
      { label: 'قارئة الفنجان: خسرت', value: n(rr.cupReaderLoss, n(rr.jesterLoss, -10)) },
    ],
    notes: [
      'المحايد يأخذ نتيجته وعقوده وصفقاته (كصفقة أيّ لاعب) فقط: لا بقاء ولا قدرات.',
      'السفّاحان الشريكان: الفوز للاثنين، وكلّ عقدٍ منجزٍ يُحسب للاثنين أيّاً كان منفّذه، ولو نفّذاه معاً في الليلة نفسها.',
      'السفّاحان المتنافسان: لكلٍّ منهما عقوده وفوزه.',
    ],
  });

  // ── العقوبات وغيرها ──
  sections.push({
    id: 'penalties', icon: '⚠️', title: 'العقوبات وبنودٌ أخرى',
    lines: [
      { label: 'عقوبة من الموجّه', value: n(rr.penaltyDeduction, -10) },
      { label: 'الطرد من اللعبة', value: n(rr.penaltyKickDeduction, -30) },
      { label: 'قنبلة شيخ المافيا أصابت مواطناً', value: n(rr.bombHitCitizen, 10) },
      { label: 'قنبلة شيخ المافيا أصابت مافيا', value: n(rr.bombHitMafia, -10) },
      { label: 'لاعبٌ جُنِّد لفريقٍ آخر أثناء اللعبة ثمّ فاز', value: 10 },
    ],
  });

  // ── الغياب ──
  sections.push({
    id: 'absence', icon: '📅', title: 'الغياب',
    lines: [{ label: 'غيابٌ عن نشاطٍ لُعبت فيه لعبة', value: -Math.abs(opts.absenceRr) }],
    notes: [
      'يُحسب الغياب بعد أوّل لعبةٍ لك في مدينتك هذا الموسم.',
      'لا يُحسب إن أُلغي النشاط، أو كان تجريبيّاً أو معفى، أو حضرتَ متفرّجاً.',
      'لا ديون: إن كان رصيدك صفراً لا يُخصم منك شيء.',
    ],
  });

  return { version: 2, sections };
}
