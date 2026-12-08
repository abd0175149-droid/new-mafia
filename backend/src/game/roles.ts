// ══════════════════════════════════════════════════════
// 🎭 Phygital Mafia Engine - الأدوار وخوارزمية التوليد
// (منقول من mafia/backend مع تعديلات طفيفة)
// ══════════════════════════════════════════════════════

// ── الأدوار ────────────────────────────────────────

/**
 * 🧙‍♀️ مدّة تعطيل الساحرة — جولتان بالضبط: جولةُ التعطيل والجولةُ التي تليها
 * (قرار المالك 2026-12-08). ثابتٌ في الخادم لا إعدادٌ في الطاولة: كان «عدد الجولات»
 * قابلاً للضبط (١–٦، افتراضيّاً ٣)، فبقي قنّاصٌ معطّلاً جولةً ثالثة في المباراة 1004.
 * الجولة تزيد عند بدء كلّ ليل، والتعطيل شاملٌ لآخر جولة (disabledUntilRound).
 */
export const WITCH_DISABLE_ROUNDS = 2;

/** آخرُ جولةٍ يبقى فيها المعطَّل معطّلاً، لتعطيلٍ وقع في الجولة `round` */
export function witchDisabledUntil(round: number): number {
  return round + WITCH_DISABLE_ROUNDS - 1;
}

export enum Role {
  // فريق المافيا
  GODFATHER = 'GODFATHER',           // شيخ المافيا
  SILENCER = 'SILENCER',             // قص المافيا
  CHAMELEON = 'CHAMELEON',           // حرباية المافيا
  WITCH = 'WITCH',                   // الساحرة 🧙‍♀️
  OLDER_BROTHER = 'OLDER_BROTHER',   // 👥 الأخ الأكبر (توأم مافيا)
  MAFIA_REGULAR = 'MAFIA_REGULAR',   // مافيا عادي
  DECEIVER = 'DECEIVER',             // 🎭 المُضلّل «مغيّر الأقدار» — موسم النبوءة

  // فريق المواطنين
  SHERIFF = 'SHERIFF',               // الشريف
  DOCTOR = 'DOCTOR',                 // الطبيب
  SNIPER = 'SNIPER',                 // القناص
  POLICEWOMAN = 'POLICEWOMAN',       // الشرطية
  NURSE = 'NURSE',                   // الممرضة
  MAYOR = 'MAYOR',                   // 🎩 العمدة
  CITIZEN = 'CITIZEN',               // مواطن صالح
  YOUNGER_BROTHER = 'YOUNGER_BROTHER', // 👥 الأخ الأصغر (توأم مواطن)
  PHOENIX = 'PHOENIX',               // 🔥 العنقاء — لا يُغتال، ومَن مدّ يده احترق
  ORACLE = 'ORACLE',                 // 🔮 العرّاف — موسم النبوءة
  DIVIDED = 'DIVIDED',               // ⚖️ المنقسم — يبدأ مواطناً ويختار فريقه في الليلة الثانية
  GUARANTOR = 'GUARANTOR',           // 🤝 الكفيل — كرتٌ اختياريّ يضيفه الموجّه، خارج القصّة

  // فريق محايد
  JESTER = 'JESTER',                 // المهرج 🤡
  ASSASSIN = 'ASSASSIN',             // السفّاح 🔪
  CUP_READER = 'CUP_READER',         // ☕ قارئة الفنجان — موسم النبوءة
}

// ── 🔮 كروت موسم النبوءة (2026-11-26) ───────────────
// لا تعمل إلّا في غرفةٍ فُتح لها محتوى الموسم (config.prophecy) — انظر services/feature-flags.ts.
// كلّها نسخةٌ واحدة (role-duplicates)، وتفرض المحرّك الديناميكيّ وتُقفل النمط الآليّ (قرار البناء ب١).
export const PROPHECY_ROLES: Role[] = [
  Role.ORACLE, Role.DECEIVER, Role.CUP_READER, Role.DIVIDED, Role.GUARANTOR,
];
export function isProphecyRole(role: Role | string | null | undefined): boolean {
  return !!role && (PROPHECY_ROLES as string[]).includes(role as string);
}

// ── تصنيف الفرق ────────────────────────────────────

export const MAFIA_ROLES: Role[] = [
  Role.GODFATHER,
  Role.SILENCER,
  Role.CHAMELEON,
  Role.WITCH,
  Role.OLDER_BROTHER,
  Role.MAFIA_REGULAR,
  Role.DECEIVER,
];

export const CITIZEN_ROLES: Role[] = [
  Role.SHERIFF,
  Role.DOCTOR,
  Role.SNIPER,
  Role.POLICEWOMAN,
  Role.NURSE,
  Role.MAYOR,
  Role.CITIZEN,
  Role.YOUNGER_BROTHER,
  // 🔥 مواطنٌ بلا قدرةٍ ليليّة — فالشريفُ يراه «مواطن» بلا استثناءٍ مضاف،
  //    والساحرةُ تبلغه (استهدافُها للمواطنين والمستقلّين)، وارتدادُ الصفقة يقع عليه.
  Role.PHOENIX,
  // 🔮 النبوءة: المنقسم مواطنٌ حتّى يعبر (حين يعبر يتحوّل دورُه نفسُه إلى دورٍ مافيا، كالأخ الأصغر)
  Role.ORACLE,
  Role.DIVIDED,
  Role.GUARANTOR,
];

export const NEUTRAL_ROLES: Role[] = [
  Role.JESTER,
  Role.ASSASSIN,
  Role.CUP_READER,
];

// ── 🔫 سلسلة وراثة الاغتيال — المصدر الموحّد ──
// من ينفّذ اغتيال المافيا حين يموت من فوقه: الأوّل حيّاً في الترتيب هو المنفّذ،
// وتُنسَب له نقاط نجاح/إبطال الاغتيال.
//
// 🔴 واحدة هنا لا نسختان: كانت مكرّرة يدويّاً في night.socket وnight-resolver،
//    فغابت الساحرة عن كليهما وهي مافيا أصلاً (MAFIA_ROLES تضمّها). وأيّ إضافةٍ
//    لاحقة في ملفٍ دون الآخر كانت ستُنتج منفّذاً للقتل يختلف عمّن تُنسَب له النقاط.
// 🔴 الترتيبُ يُقدّم عديمَ القدرة: مَن لا قدرةَ ليليّة له يرث الاغتيال أوّلاً، فلا
//    يجتمع في يدِ لاعبٍ واحدٍ فعلان في ليلةٍ واحدة إلّا اضطراراً. الحرباية والمافيا
//    العاديّ لا يحملان شيئاً (تمويهُ الحرباية سلبيّ)، والأخُ الأكبر يملك الاغتيال
//    أصلاً فوراثتُه لا تضيف له فعلاً. ويبقى القصُّ والساحرةُ آخِراً لأنّهما وحدهما
//    مَن يُنتج ازدواجاً (إسكاتٌ + اغتيال · تعطيلٌ + اغتيال).
//    الازدواجُ لا يُلغى تماماً — لو لم يبقَ إلّا الساحرةُ وجب أن تقتل وتعطّل — لكنّه
//    يصير آخرَ الاحتمالات بدل أن يكون ثالثَها.
export const MAFIA_KILL_PRIORITY: Role[] = [
  Role.GODFATHER,
  Role.CHAMELEON,     // بلا قدرةٍ ليليّة — وارثٌ نظيف
  Role.MAFIA_REGULAR, // بلا قدرةٍ ليليّة — وارثٌ نظيف
  Role.OLDER_BROTHER, // 👥 يملك الاغتيال أصلاً — لا يزدوج
  Role.DECEIVER,      // 🎭 قناعُه مرّةً واحدة — بعدها وارثٌ نظيف؛ وقبلها: الاغتيال أوّلاً ثمّ القناع
  Role.SILENCER,      // ⚠️ إسكاتٌ + اغتيال
  Role.WITCH,         // ⚠️ تعطيلٌ + اغتيال — آخرُ الاحتمالات
];

/**
 * قدراتٌ لا يُختار لها هدفٌ عشوائيّ عند انتهاء المهلة، ويُتاح لصاحبها التخطّي صراحةً.
 * 🔴 مصدرٌ واحد لخطّة الليل (`night-plan.ts`) ولقيود دليل الأدوار — كان الدليل
 *    يقرأ `canSkip` من القاعدة فيَعِد القصَّ والساحرة بتخطٍّ لا تعطيهما إيّاه الليلةُ الواحدة.
 */
export const NO_RANDOM_ABILITIES: ReadonlySet<string> = new Set(['SNIPE', 'MASK']);

// الأدوار التي لها قدرات ليلية
export const NIGHT_ACTIVE_ROLES: Role[] = [
  Role.GODFATHER,
  Role.SILENCER,
  Role.SHERIFF,
  Role.DOCTOR,
  Role.SNIPER,
  Role.WITCH,
];

export function isMafiaRole(role: Role): boolean {
  return MAFIA_ROLES.includes(role);
}

export function isCitizenRole(role: Role): boolean {
  return CITIZEN_ROLES.includes(role);
}

export function isNeutralRole(role: Role | string): boolean {
  return NEUTRAL_ROLES.includes(role as Role);
}

// ── فريق الدور (المصدر الموحّد لتصنيف الضحايا في سجل الإقصاء والنقاط) ──
// المحايد (مهرج/سفّاح) ليس مواطناً: موته لا يمنح مكافأة إقصاء لأي فريق
// ولا يُحتسب «إصابة مواطن» في قدرة القنبلة.
export type TeamName = 'MAFIA' | 'CITIZEN' | 'NEUTRAL';

export function teamOfRole(role: Role | string | null | undefined): TeamName {
  if (!role) return 'CITIZEN';
  if (isMafiaRole(role as Role)) return 'MAFIA';
  if (isNeutralRole(role)) return 'NEUTRAL';
  return 'CITIZEN';
}

// ── أسماء الأدوار بالعربي ────────────────────────

export const ROLE_NAMES_AR: Record<Role, string> = {
  [Role.GODFATHER]: 'شيخ المافيا',
  [Role.SILENCER]: 'قص المافيا',
  [Role.CHAMELEON]: 'حرباية المافيا',
  [Role.WITCH]: 'الساحرة',
  [Role.OLDER_BROTHER]: 'الأخ الأكبر',
  [Role.MAFIA_REGULAR]: 'مافيا عادي',
  [Role.SHERIFF]: 'الشريف',
  [Role.DOCTOR]: 'الطبيب',
  [Role.SNIPER]: 'القناص',
  [Role.POLICEWOMAN]: 'الشرطية',
  [Role.NURSE]: 'الممرضة',
  [Role.MAYOR]: 'العمدة',
  [Role.CITIZEN]: 'مواطن صالح',
  [Role.YOUNGER_BROTHER]: 'الأخ الأصغر',
  [Role.PHOENIX]: 'العنقاء',
  [Role.JESTER]: 'المهرج',
  [Role.ASSASSIN]: 'السفّاح',
  [Role.DECEIVER]: 'المُضلّل',
  [Role.ORACLE]: 'العرّاف',
  [Role.DIVIDED]: 'المنقسم',
  [Role.GUARANTOR]: 'الكفيل',
  [Role.CUP_READER]: 'قارئة الفنجان',
};

// ── خوارزمية التوليد ────────────────────────────────

export interface GeneratedRoles {
  mafiaRoles: Role[];
  citizenRoles: Role[];
  totalMafia: number;
  totalCitizens: number;
}

export function generateRoles(playerCount: number): GeneratedRoles {
  if (playerCount < 6) {
    throw new Error('يجب أن يكون عدد اللاعبين 6 على الأقل');
  }

  const totalMafia = Math.ceil(playerCount / 4);
  const totalCitizens = playerCount - totalMafia;

  const mafiaOrder: Role[] = [
    Role.GODFATHER, Role.SILENCER, Role.CHAMELEON, Role.MAFIA_REGULAR,
  ];

  const mafiaRoles: Role[] = [];
  for (let i = 0; i < totalMafia; i++) {
    if (i < mafiaOrder.length - 1) {
      mafiaRoles.push(mafiaOrder[i]);
    } else {
      mafiaRoles.push(Role.MAFIA_REGULAR);
    }
  }

  const citizenOrder: Role[] = [
    Role.SHERIFF, Role.DOCTOR, Role.SNIPER, Role.POLICEWOMAN, Role.NURSE, Role.CITIZEN,
  ];

  const citizenRoles: Role[] = [];
  for (let i = 0; i < totalCitizens; i++) {
    if (i < citizenOrder.length - 1) {
      citizenRoles.push(citizenOrder[i]);
    } else {
      citizenRoles.push(Role.CITIZEN);
    }
  }

  return { mafiaRoles, citizenRoles, totalMafia, totalCitizens };
}

// ── التحقق من صحة التوزيع ────────────────────────

export function validateRoleDistribution(roles: Role[], playerCount: number): { valid: boolean; error?: string } {
  if (roles.length !== playerCount) {
    return { valid: false, error: `عدد الأدوار (${roles.length}) لا يتطابق مع عدد اللاعبين (${playerCount})` };
  }
  return { valid: true };
}

// ── عداد الفريقين (مافيا / مواطنين) ────────────────

export interface TeamCounts {
  mafiaAlive: number;
  citizenAlive: number;
  /** 🎭 المستقلّون (مهرّج/سفّاح) — حقلٌ جديد، إضافته لا تكسر عميلاً قديماً */
  neutralAlive: number;
  mafiaTotal: number;
  citizenTotal: number;
  neutralTotal: number;
}

/**
 * 🔴 العدّ عبر teamOfRole لا بنفي isMafiaRole. كان الشرط «ليس مافيا» فيسقط
 * المهرّج والسفّاح في خانة المواطنين — فيرى الجميع عدداً كاذباً وتُبنى عليه قرارات التصويت.
 *
 * ⚠️ هذا عدٌّ **للعرض** لا للحكم. معادلة النصر في checkWinCondition منفصلة
 *    وتستعمل isCitizenRole الصريح أصلاً — لا توحّدهما: أيّ لمسةٍ للثانية
 *    تغيّر متى تنتهي كلّ لعبة.
 */
export function getTeamCounts(players: { role: Role | string | null; isAlive: boolean }[]): TeamCounts {
  const withRoles = players.filter(p => p.role);
  const alive = withRoles.filter(p => p.isAlive);
  const by = (list: typeof withRoles, team: TeamName) =>
    list.filter(p => teamOfRole(p.role) === team).length;

  return {
    mafiaAlive: by(alive, 'MAFIA'),
    citizenAlive: by(alive, 'CITIZEN'),
    neutralAlive: by(alive, 'NEUTRAL'),
    mafiaTotal: by(withRoles, 'MAFIA'),
    citizenTotal: by(withRoles, 'CITIZEN'),
    neutralTotal: by(withRoles, 'NEUTRAL'),
  };
}
