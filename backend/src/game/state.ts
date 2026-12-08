// ══════════════════════════════════════════════════════
// 🗄️ إدارة الحالة الحية (Game State Manager)
// المرجع: docs/05_SYSTEM_ARCHITECTURE.md
// ══════════════════════════════════════════════════════

import { v4 as uuidv4 } from 'uuid';
import { getGameState, setGameState, deleteGameState } from '../config/redis.js';
import { Role } from './roles.js';
import type { DynamicNightState } from './dynamic-night-resolver.js';
import { generateDisplayPin as mintDisplayPin } from '../services/display-auth.service.js';

// ── الأنواع (Types) ────────────────────────────────

export enum Phase {
  LOBBY = 'LOBBY',
  ROLE_GENERATION = 'ROLE_GENERATION',
  ROLE_BINDING = 'ROLE_BINDING',
  DAY_DISCUSSION = 'DAY_DISCUSSION',
  DAY_VOTING = 'DAY_VOTING',
  DAY_JUSTIFICATION = 'DAY_JUSTIFICATION',
  DAY_TIEBREAKER = 'DAY_TIEBREAKER',
  DAY_ELIMINATION = 'DAY_ELIMINATION',
  NIGHT = 'NIGHT',
  MORNING_RECAP = 'MORNING_RECAP',
  GAME_OVER = 'GAME_OVER',
}

export interface Player {
  physicalId: number;
  name: string;
  phone: string | null;
  dob?: string | null;
  gender?: string | null;
  playerId: number | null;
  role: Role | null;
  isAlive: boolean;
  isSilenced: boolean;
  justificationCount: number; // عدد مرات التبرير في الجولة الحالية
  addedBy?: 'self' | 'leader'; // من أضاف اللاعب: اللاعب نفسه أو الليدر
  frozen?: boolean; // مجمد — انتقل لغرفة أخرى مؤقتاً (بياناته محفوظة)
  avatarUrl?: string | null; // رابط صورة اللاعب الشخصية
  rankTier?: string | null; // رتبة اللاعب (INFORMANT→SOLDIER→CAPO→UNDERBOSS→GODFATHER)
  // 🪙 المظهر المشترى من خزنة الدون (إطار/لقب/تأثير اسم) — بصريّ بحت،
  // لا يؤثر على أي منطق لعب. يُرطَّب عند الانضمام ويُحدَّث لحظياً عند التجهيز.
  cosmetics?: { frame?: any; title?: any; nameFx?: any } | null;
  seatHeld?: boolean; // المقعد محجوز (اللاعب خرج لكن مقعده محفوظ لمدة 10 دقائق)
  heldUntil?: number; // timestamp لانتهاء الحجز
  isConnected?: boolean; // هل اللاعب متصل حالياً
  penalties?: number; // عدد العقوبات المسجلة على اللاعب (على مستوى الروم — قابل للإبقاء أو التصفير عند كل جيم جديد)
  penaltyKicked?: boolean; // هل طُرد اللاعب لبلوغه الحد الأقصى للعقوبات
  // 🃏 هل عُرض كرته ودورُه على شاشة القاعة؟ بعدها صار الدور علنيّاً، فلا تُقبل
  //    إعادتُه إن كان مُقصى بالعقوبات — الإعادة بعد الكشف تفسد اللعبة لا تصلحها.
  cardRevealed?: boolean;
  disabledUntilRound?: number;   // 🧙‍♀️ الراوند الأخير للتعطيل (ضمناً)
  disabledRoleName?: string;     // 🧙‍♀️ اسم الدور المعطّل (للعرض)
  // 📸 لا يقبل التصوير — يجلس في «زاوية بلا تصوير» (photo-zone). سرٌّ عن بقيّة الهواتف:
  //    الموجّه يراه، وصاحبه وحده من الهواتف (projectStateFor).
  noPhoto?: boolean;
  // 🕐 لحظة الجلوس — «آخر الواصلين» لكسر التعادل بالتباعد. players مرتّبة بالمقعد،
  //    فـslice(-3) كانت «أعلى ثلاثة أرقام» لا آخر ثلاثة وصلوا.
  seatedAt?: number;
  // 🖐️ اختيار المقعد اليدويّ (activities.manual_seat_selection):
  //    leaderSeat = نقله الليدر/أجلسه بيده ⇒ إن غادر يُحفظ مقعده له ويعود إليه.
  //    leftRoom   = غادر من جهازه وسط اللعبة ⇒ يُفرَّغ مقعده عند العودة للّوبي إن لم يعد.
  leaderSeat?: boolean;
  leftRoom?: boolean;
}

/** مقاعد آخر `k` واصلين (من لا لحظة له يُعدّ أقدم) */
export function lastArrivalSeats(players: Array<{ physicalId: number; seatedAt?: number }>, k = 3): number[] {
  return players
    .map((p, i) => ({ seat: p.physicalId, t: p.seatedAt ?? 0, i }))
    .sort((a, b) => (b.t - a.t) || (b.i - a.i))
    .slice(0, k)
    .map(x => x.seat);
}

/**
 * 👁️ متفرّجٌ وصل أثناء لعبةٍ جارية.
 *
 * **نوعٌ مستقلّ عمداً**: لا `role` ولا `isAlive`، فأيّ تمريرٍ عرضيّ لدالّةٍ
 * تتوقّع `Player` يفشل عند التجميع. هذا هو الحارس الأوّل ضدّ دخول متفرّجٍ
 * في طوابير النقاش والتصويت والليل ومعادلة الفوز — وكلّها تشتقّ من
 * `state.players` مباشرةً في ٣٣ ملفّاً.
 *
 * ولماذا داخل `GameState` لا في مفتاح Redis جانبيّ؟ لأنّ `remapPhysicalIds`
 * جوّالٌ عميق يُرقّم أيّ حقلٍ اسمه `physicalId` تلقائيّاً، فمقعد المتفرّج
 * يتبع أيّ نقلٍ أو إعادة ترقيم بلا سطرٍ إضافيّ. ولا سرّ فيه فلا خطر من بثّه.
 *
 * ⚠️ لا تقرأ هذه المصفوفة من `game/*` ولا من `sockets/{day,night}*`.
 */
export interface Spectator {
  physicalId: number;          // المقعد المحجوز — يجلس عليه داخل الحلقة (قرار مقفل ١)
  name: string;
  phone: string | null;
  playerId: number | null;
  gender?: string | null;
  dob?: string | null;
  avatarUrl?: string | null;
  rankTier?: string | null;
  cosmetics?: { frame?: any; title?: any; nameFx?: any } | null;
  joinedAt: number;            // لحظة الوصول (لترتيب قائمة الانتظار وحساب التقارب)
  addedBy: 'self' | 'leader';
  noPhoto?: boolean;           // 📸 يُورَّث للاعب عند الترقية
}

export enum CandidateType {
  PLAYER = 'PLAYER',
  DEAL = 'DEAL',
}

export interface PlayerCandidate {
  type: CandidateType.PLAYER;
  targetPhysicalId: number;
  votes: number;      // 🗳️ أصوات **موزونة** — صوتُ العمدة المكشوف بوزنه
  voters?: number;    // 👥 عددُ **الأشخاص** الذين صوّتوا — يُعرض بجانب الأصوات حين يختلفان
}

export interface Deal {
  id: string;
  initiatorPhysicalId: number;
  targetPhysicalId: number;
  /** 🔮 صفقة النبوءة: صاحبها علناً صفر، والحقيقيّ في oracleState وحدها (قرار المالك ٥) */
  kind?: 'PROPHECY';
}

// ⚔️ مواجهة النهار الوجاهيّة — تُطلب أثناء النقاش وتُنفَّذ بعد آخر متحدّث وقبل التصويت.
//    الحقول *PhysicalId يعيد `remapPhysicalIds` ترقيمها تلقائيّاً عند نقل المقاعد.
export type ConfrontationStatus =
  | 'PENDING'    // بانتظار ردّ المستهدَف (٢٠ث) أو قرار الليدر
  | 'ACCEPTED'   // قُبلت — تنتظر «ابدأ المواجهة» من الليدر
  | 'LIVE'       // جارية: الطرفان يتحدّثان معاً بمؤقّتٍ واحد (قرار المالك 2026-09-12؛ كانت كلمةً ثمّ ردّاً)
  | 'DONE'       // نُفِّذت — الأثر يُحسم من تصويت الجولة نفسها
  | 'DECLINED'   // رفضها المستهدَف أو الليدر (تُعلَن على الشاشة؛ لا تُستهلك)
  | 'CANCELLED'; // ألغاها الليدر بعد القبول (يُردّ الرصيد)

/** 🗳️ نبض الإقناع — ملخّصٌ علنيّ (لا يحمل أصواتاً فرديّة) */
export interface PulseSummary {
  req: number;                    // أصواتٌ للطالب
  tgt: number;                    // أصواتٌ للمستهدَف
  eligible: number;               // الأحياء غير الطرفين
  quorum: boolean;                // بلغ النصاب (نصف المؤهّلين)
  winner: 'REQ' | 'TGT' | 'TIE' | null;   // null ⇒ بلا نصاب
  winnerPhysicalId: number | null;
  loserPhysicalId: number | null;
  pct: number;                    // نسبة الفائز من الأصوات (0-100)
}

export interface Confrontation {
  id: string;
  round: number;
  requesterPhysicalId: number;
  targetPhysicalId: number;
  status: ConfrontationStatus;
  createdAt: number;
  respondBy: number;                 // مهلة ردّ المستهدَف (ms)
  timedOut?: boolean;                // انقضت المهلة بلا ردّ — القرار لليدر
  acceptedBy?: 'TARGET' | 'LEADER';
  declinedBy?: 'TARGET' | 'LEADER';
  stageSeconds: number;              // مدّة المواجهة كلّها للطرفين معاً (الافتراضي ٦٠ث)
  stageStartedAt?: number | null;    // بداية التنفيذ (LIVE)
  timeUp?: boolean;                  // انقضى الوقت والمواجهة باقية على الشاشة حتى يغلقها الليدر
  pulseVotes?: Record<number, 'REQ' | 'TGT'>;   // 🗳️ أصوات القاعة (physicalId → الجانب) — سرّيّة، تُقصّ من البثّ
  pulse?: PulseSummary;              // يُختم عند الإغلاق
  finishedAt?: number;
}

export interface DealCandidate {
  type: CandidateType.DEAL;
  id: string;
  initiatorPhysicalId: number;
  targetPhysicalId: number;
  votes: number;      // 🗳️ أصوات موزونة
  voters?: number;    // 👥 عدد الأشخاص
  /** 🔮 صفقة النبوءة — صاحبها علناً صفر */
  kind?: 'PROPHECY';
}

export enum SpeakerStatus {
  WAITING = 'WAITING',   // الدور عند اللاعب لكن الوقت لم يبدأ (ينتظر إذن الليدر)
  SPEAKING = 'SPEAKING', // الوقت قيد الاحتساب
  PAUSED = 'PAUSED',     // الليدر قام بإيقاف الوقت مؤقتاً
}

export interface DiscussionState {
  currentSpeakerId: number | null; // رقم اللاعب المتحدث حالياً (أو المسكت)
  timeLimitSeconds: number;        // سقف الوقت الأصلي
  timeRemaining: number;           // الوقت المتبقي (يُستخدم لحفظ التوقيت عند الإيقاف المؤقت)
  startTime: number | null;        // لتزامن العدادات عبر الشبكة (Unix Timestamp)
  status: SpeakerStatus;
  speakingQueue: number[];         // مصفوفة من اللاعبين المتبقين للتحدث (بما فيهم المسكتون)
  hasSpoken: number[];             // مصفوفة من اللاعبين الذين انتهوا
  isFinished: boolean;             // يعلن انتهاء مرحلة النقاش
}

export type Candidate = PlayerCandidate | DealCandidate;

export interface VotingState {
  totalVotesCast: number;
  deals: Deal[]; // Staged deals before voting starts
  candidates: Candidate[];
  hiddenPlayersFromVoting: number[];
  tieBreakerLevel: number;
  playerVotes: Record<number, number>; // physicalId → candidateIndex (تتبع أصوات اللاعبين)
  leaderProxyVotes?: Record<number, number>; // physicalId → candidateIndex (أصوات الليدر بالوكالة)
  durationSeconds?: number;
  votingStartTime?: number;
  mayorRevote?: boolean; // 🎩 هذه الجولة أُعيدت بأمر العمدة (يزول مع أيّ initVoting لاحق)
}

export interface NightActions {
  godfatherTarget: number | null;
  silencerTarget: number | null;
  sheriffTarget: number | null;
  sheriffResult: string | null;
  doctorTarget: number | null;
  sniperTarget: number | null;
  nurseTarget: number | null;
  assassinTarget?: number | null;  // 🔪 هدف السفّاح
  witchTarget?: number | null;     // 🧙‍♀️ هدف الساحرة
  lastProtectedTarget: number | null;
  randomSelections?: Record<string, boolean>;  // تتبع الاختيارات العشوائية (Auto Mode)
}

export interface MorningEvent {
  type: 'ASSASSINATION' | 'ASSASSINATION_BLOCKED' | 'PROTECTION_FAILED' | 'SNIPE_MAFIA' | 'SNIPE_CITIZEN' | 'SILENCED' | 'SHERIFF_RESULT' | 'SHERIFF_REVENGE' | 'ASSASSIN_KILL' | 'ASSASSIN_BLOCKED' | 'ABILITY_DISABLED' | 'TWIN_SUICIDE' | 'TWIN_TRANSFORM' | 'PHOENIX_REBIRTH' | 'PHOENIX_BURN' | 'PHOENIX_ASH' | 'MASK_PLACED' | 'MASK_BURNED' | 'PROPHECY_OPENED' | 'PROPHECY_BURNED' | 'PROPHECY_UNAVAILABLE' | 'CUP_READ' | 'CUP_PUBLIC' | 'CUP_SEAL' | 'CUP_SEAL_BURNED' | 'DIVIDED_SIDE';
  targetPhysicalId: number;
  targetName: string;
  performerPhysicalId?: number;  // من نفذ هذا الإجراء
  performerName?: string;        // اسم المنفذ
  wasRandom?: boolean;           // هل تم الاختيار عشوائياً (Auto Mode timeout)
  extra?: Record<string, unknown>;
  revealed: boolean;
}

// ── أنواع عقود السفّاح ────────────────────────────

export type AssassinContractType = 'KILL_ROLE'; // اقتل لاعب بدور محدد

// أسماء الأدوار المميزة بالعربي (للعرض في مهام السفّاح)
export const ROLE_NAMES_AR: Record<string, string> = {
  GODFATHER: 'شيخ المافيا',
  SILENCER: 'قص المافيا',
  SHERIFF: 'الشريف',
  DOCTOR: 'الدكتور',
  SNIPER: 'القنّاص',
  CHAMELEON: 'الحرباء',
  NURSE: 'الممرضة',
  POLICEWOMAN: 'الشرطية',
  MAYOR: 'العمدة',   // 🎩 ضمن مجمّع عقود السفّاح (قرار ⑧)
  JESTER: 'المهرج',
  WITCH: 'الساحرة',
  OLDER_BROTHER: 'الأخ الأكبر',
  YOUNGER_BROTHER: 'الأخ الأصغر',
  PHOENIX: 'العنقاء',   // 🔥 دورٌ مميّز ⇒ يدخل مجمّع عقود السفّاح تلقائيّاً
  // 🔮 النبوءة: أدوارٌ مميّزة ⇒ تدخل مجمّع العقود حين تكون في الطاولة («صيّاد النبوءة»)
  DECEIVER: 'المُضلّل',
  ORACLE: 'العرّاف',
  DIVIDED: 'المنقسم',
  GUARANTOR: 'الكفيل',
  CUP_READER: 'قارئة الفنجان',
};

// الأدوار المؤهلة للعقود (كل دور مميز — ما عدا المواطن العادي والمافيا العادي)
export const SPECIAL_ROLES = Object.keys(ROLE_NAMES_AR);

export interface AssassinContract {
  id: number;                     // ترتيب العقد (1, 2, 3, ...)
  type: AssassinContractType;     // نوع المهمة (دائماً KILL_ROLE)
  targetRole: string;             // الدور المطلوب قتله (مثل 'GODFATHER', 'DOCTOR')
  description: string;            // وصف المهمة بالعربي
  descriptionAr?: string;         // وصف المهمة بالعربي (نسخة جديدة)
  completed: boolean;
  completedAtRound?: number;
  completedBySeat?: number;       // 🔪 مَن نفّذه (للسجلّ — الرانكُ مشتركٌ بين الشريكين)
  completedTargetSeat?: number;   // 🔪 على مَن — موتٌ واحدٌ لا يُغلق عقدين
}

export interface AssassinState {
  assassinPhysicalId: number;
  /**
   * 🔪 مَن يملك هذه العقود. غائبٌ = صاحبُها `assassinPhysicalId` وحده (لعبةٌ بسفّاحٍ واحد).
   * الشركاءُ يتقاسمون حالةً واحدة بكلّ مقاعدهم؛ المتنافسون لكلٍّ حالتُه (`assassinRivals`).
   */
  memberSeats?: number[];
  contracts: AssassinContract[];
  currentContractIndex: number;   // العقد الحالي (0-based)
  completedCount: number;
  totalRequired: number;          // يحدده الليدر (الافتراضي 4)
  firstNightPassed: boolean;      // false أول ليلة → ممنوع القتل
  lastKillRound: number | null;
  won: boolean;
}

// 👥 حالة التوأمين (Twin Bond State)
export interface TwinState {
  olderBrotherPhysicalId: number;     // الأخ الأكبر (مافيا)
  youngerBrotherPhysicalId: number;    // الأخ الأصغر (مواطن)
  olderAlive: boolean;
  youngerAlive: boolean;
  transformed: boolean;                // هل تحوّل الأصغر إلى مافيا؟
  transformedToRole?: string;          // الدور الموروث بعد التحول
  transformNotified?: boolean;         // هل تم إشعار المافيا/الأصغر + عرض الحدث؟ (يمنع التكرار)
  suicideTriggered: boolean;           // هل انتحر الأكبر؟
}

// 🎁 حالة سحب «اختيار رابح» (هدايا الفعالية) — لا علاقة لها بمنطق اللعبة
export interface LuckyDrawState {
  status: 'drawn' | 'revealed';   // drawn: سُحب وينتظر الكشف / revealed: كُشف على الشاشة
  count: number;                  // عدد الفائزين المطلوب
  winners: number[];              // physicalIds الفائزون (مُحدَّدون مسبقاً)
  pool: number[];                 // physicalIds المرشّحون وقت السحب
  revealedAt?: number;            // وقت الكشف (للمزامنة عند إعادة الاتصال)
  poolMode?: 'all' | 'alive';     // نطاق السحب أثناء اللعبة: كل الحاضرين أو الأحياء فقط
  excludeWinners?: boolean;       // هل استُبعد الفائزون السابقون من هذا السحب
}

export interface GameConfig {
  maxJustifications: number;
  currentJustification: number;
  gameName: string;
  maxPlayers: number;
  displayPin: string;
  allowMafiaReveal: boolean; // السماح للمافيا بمعرفة بعضهم
  nightMode: 'manual' | 'auto'; // نمط الليل — manual: الليدر يتحكم / auto: اللاعبون يرسلون
  gameTimerEnabled: boolean;     // هل مؤقت اللعبة مفعّل
  gameTimerMinutes: number;      // مدة المؤقت بالدقائق (30, 60, 90)
  useDynamicEngine: boolean;     // 🧩 هل نستخدم المحرك الديناميكي (Data-Driven)
  maxPenalties?: number;         // أقصى عدد عقوبات مسموح به (الافتراضي 3)
  maxPlayersManual?: boolean;    // 👑 هل عدّل الليدر السعة يدوياً؟ (إن نعم، لا يتجاوزها قالب المقاعد)
  penaltyScope?: 'game' | 'room'; // مستوى العقوبات: 'game' = تصفير كل لعبة / 'room' = تستمر طول الغرفة (الافتراضي 'room')
  bombEnabled?: boolean;          // 💣 هل قدرة القنبلة لشيخ المافيا مفعلة (الافتراضي true)
  assassinContractCount?: number;  // 🔪 عدد عقود السفّاح (الافتراضي 4، المدى 2-6)
  /** 🔪 نمطُ السفّاحين حين يتعدّدون — يختاره الليدر قبل التوزيع (الافتراضي RIVALS). */
  assassinMode?: 'RIVALS' | 'PARTNERS';
  /** 🕵️ تنبيهُ الليدر حين يفتح لاعبٌ «التعرّف على المافيا» (غائب = مفعّل). السجلّ والحرسُ يعملان دائماً. */
  alertMafiaGallery?: boolean;
  /** 🕵️ تنبيهُ الليدر حين يفتح لاعبٌ «مهامّي» (غائب = مفعّل). */
  alertMyTasks?: boolean;
  /** 🔮 هل فُتح لهذه الغرفة محتوى موسم النبوءة؟ يُحسب عند تحضير التوزيع ويثبت طوال اللعبة. */
  prophecy?: boolean;
  /** 🔮 كروت النبوءة المطفأة بمفاتيحها (card_off_<ROLE>) لحظة التحضير. */
  prophecyOff?: string[];
  /** 🔮 في الحوض المعتمد كرتٌ من النبوءة — يُقفل الوضع الآليّ والمحرّك القديم (قرار البناء ب١). */
  prophecyCards?: boolean;
  /** 🔮 «الوصيّة»: يُفتح الصندوق الآخر إن سقط العرّاف بنبوءةٍ كاذبة (قرار المالك ٦). */
  oracleTestament?: boolean;
  /** 🔮 عتبة قارئة الفنجان يدويّاً (غائب = ٢ حتّى ٢٣ لاعباً، و٣ من ٢٤). */
  cupThreshold?: number;
  /** 🔮 عدد أقنعة المُضلّل: ١، أو ٢ اختياريّاً من ٢٤ لاعباً. */
  deceiverMasks?: number;
  /** 🃏 في التوزيع المعتمد كرتٌ مميّزٌ مكرَّر — يُقفل الوضع الآليّ لليل والمحرّكَ القديم. */
  duplicateRoles?: boolean;
   jesterSurviveRounds?: number;    // 🤡 جولات نجاة المهرج (الافتراضي 2)
  phoenixRebirths?: number;        // 🔥 مرّات نهوض العنقاء (الافتراضي 1) — يُضبط في صفحة اختيار الأدوار
  maxConsecutiveMafiaGames?: number; // ♟️ الحد الأقصى لتكرار المافيا المتتالية (الافتراضي 3)
  // 🌙 طريقةُ الليل تُحسم مرّةً قبل اللعبة (القمرة): الليلة الواحدة من الهواتف أو الطابور، ومهلتها
  nightKind?: 'one' | 'queue';
  nightSeconds?: number;
  // 💉 حين يخرج كلُّ الأطبّاء: تصحو الممرّضة تلقائيّاً (true) أو لا — بلا سؤالٍ في الليل
  nurseAuto?: boolean;
  // 🎛️ خطّةُ التجهيز كما ضبطها الليدر في صفحة «اللعبة» (تركيبة الأدوار ومعاملاتها) — تقرؤها صفحة الكروت
  setupPlan?: Record<string, unknown>;
  /** 🚪 خطّة الدخول المتأخّر (late-entry.ts) */
  lateEntry?: import('./late-entry.js').LateEntryState;
  witchDisableRounds?: number;     // 🧙‍♀️ لا يُقرأ: التعطيل ثابتٌ جولتين (WITCH_DISABLE_ROUNDS في roles.ts) — يبقى للتوافق
  mayorVoteWeight?: number;        // 🎩 وزن صوت العمدة بعد كشفه — يحدّده الليدر (الافتراضي 2، المدى 1-4)
  autoNightTime?: number;          // ⏱️ مهلة إجراء اللاعب في الليل الأوتوماتيكي بالثواني (الافتراضي 15)
  mafiaChatEnabled?: boolean;      // 🗣️ غرفة تشاور المافيا السرّية (يحددها الليدر كل جولة؛ الافتراضي false)
  confrontationEnabled?: boolean;  // ⚔️ مواجهة النهار الوجاهيّة (الافتراضي false) — تُضبط كغرفة التشاور
  confrontationsPerPlayer?: number; // ⚔️ حدّ طلبات المواجهة لكلّ لاعب في اللعبة الواحدة (الافتراضي 1، المدى 1-5)
  confrontationStageSeconds?: number; // ⚔️ مدّة المواجهة للطرفين معاً بالثواني (الافتراضي 60، المدى 20-300) — يعدّلها الليدر حيّاً أيضاً
  pulseEnabled?: boolean;           // 🗳️ نبض الإقناع أثناء المواجهة (الافتراضي true)
  pulseBreaksTies?: boolean;        // 🗳️ فضّ تعادل الإقصاء بخاسر النبض (الافتراضي false)
  isRemote?: boolean;              // 🌐 غرفة لعبٍ عن بُعد (اللاعبون في أماكن مختلفة) — الافتراضي false
  hostPlayerId?: number | null;    // 🔗 مُضيف الغرفة البعيدة (players.id) — اللاعب-الليدر (null لغرف الموظّفين)
  allowPlayerInvites?: boolean;    // 📨 السماح للاعبين (لا المضيف فقط) بدعوة أصدقائهم لغرفة بعيدة — الافتراضي false
  voiceMeetingId?: string | null;  // 🎙️ مُعرّف اجتماع RealtimeKit للصوت/الفيديو (يُنشأ عند أول طلب توكن)
}

export interface GameState {
  roomId: string;
  roomCode: string;
  phase: Phase;
  round: number;
  config: GameConfig;
  players: Player[];
  /**
   * 👁️ الواصلون أثناء لعبةٍ جارية — خارج `players` عمداً (انظر Spectator).
   * يُرقَّون إلى لاعبين في `resetRoomState` وحدها، أي عند اللعبة التالية.
   */
  spectators?: Spectator[];
  rolesPool?: Role[];
  discussionState: DiscussionState | null;
  votingState: VotingState;
  nightActions: NightActions;
  morningEvents: MorningEvent[];
  pendingResolution?: {
    candidate: Candidate;
    type: 'ELIMINATE' | 'ACCEPT_DEAL' | 'REJECT_DEAL' | 'NONE';
  } | null;
  tiedCandidates?: Candidate[]; // In case of tie
  justificationData?: any; // بيانات التبرير المحفوظة لاستعادتها عند إعادة الاتصال
  withdrawalState?: { count: number; needed: number; withdrawn: number[]; accusedIds: number[]; total: number } | null;
  // 🎙️ المواجهة الثنائية (عن بُعد فقط): طلب → موافقة الطرف → موافقة الليدر → 30ث
  confrontation?: {
    status: 'PENDING_TARGET' | 'PENDING_LEADER' | 'ACTIVE';
    requesterId: number;
    targetId: number;
    startedAt?: number;
  } | null;
  confrontationCount?: number;   // عدد المواجهات هذه الجولة (حدّ 3)
  confrontationRound?: number;   // الجولة التي عُدّت فيها (لتصفير العدّاد كل نهار)
  winner: 'MAFIA' | 'CITIZEN' | 'JESTER' | 'ASSASSIN' | null;
  pendingWinner?: string | null; // فوز مُعلّق (ينتظر تأكيد الليدر بعد ملخص الصباح)
  nurseActivated?: boolean; // هل الليدر فعّل الممرضة في بداية هذا الليل
  rolesConfirmed?: boolean; // هل الليدر أكد توزيع الأدوار (يمنع إرسالها للاعبين قبل التأكيد)
  /** 🔗 رقمُ نسخة توزيع الأدوار — يرتفع مع كلّ ربطٍ/فكٍّ/توزيع (game/role-binding.ts) */
  bindingRev?: number;
  startedAt?: string; // وقت بداية اللعبة (عند اعتماد الأدوار)
  // 🌙 لحظةُ دخول الليدر شاشة اختيار الأدوار — بدايةُ اللعبة كما يراها اللاعب.
  //    مؤقّتُ اللعبة يبقى يبدأ عند اعتماد الأدوار (مقصود)، وهذا حقلٌ للعرض فقط.
  setupStartedAt?: number;
  matchId?: number; // ID السجل في PostgreSQL
  sessionId?: number; // ID الغرفة في PostgreSQL
  sessionCode?: string; // كود الغرفة الثابت
  activityId?: number; // ID النشاط المرتبط
  // 🏙️ نطاقُ الاحتساب — مجمَّدٌ عند إنشاء الغرفة (من مكان الفعاليّة أو مكانٍ صريح). للعرض في واجهة الليدر أيضاً.
  locationId?: number | null;    // مكان الغرفة (locations.id) — null للبعيدة/بلا مكان
  locationName?: string | null;
  cityId?: number | null;        // مدينة التصنيف (للموسم العادي فقط)
  cityName?: string | null;
  seasonName?: string | null;
  counted?: boolean;             // false ⇒ غرفةٌ غير محتسبة (بلا مكان ولا موسم)
  // ── تتبع الأداء للتقدم ──
  performanceTracking: {
    dealOutcomes: Array<{ initiatorPhysicalId: number; targetPhysicalId: number; targetRole: string; success: boolean; initiatorRole?: string | null }>;
    // ⚖️ حكمُ كلّ قدرة (game/ability-judge) — الدرجةُ هنا والنقاطُ من الإعدادات عند الختم
    abilityResults: Array<import('./ability-judge.js').AbilityResultEntry>;
    // 🌙 سجلُّ الليالي الخام (مَن فعل ماذا بمن) — يُحفظ في matches.night_log ليُعاد الحساب منه لاحقاً
    nightLog?: Array<{
      round: number;
      actions: Array<{ seat: number; role: string; ability: string; target: number | null; targetRole: string | null; random?: boolean; voided?: boolean; cancelled?: boolean }>;
      blocks: Array<{ attacker: number; ability: string; protector: number; target: number }>;
      deaths: number[];
    }>;
    eliminationLog: Array<{ physicalId: number; eliminatedBy: string; round: number; team: 'MAFIA' | 'CITIZEN' | 'NEUTRAL' }>;
    // ⚖️ عقوبات الليدر أثناء المباراة — تُدمج في صفوف match_players عند finalizeMatch
    // (الدفتر = مصدر الحقيقة؛ الكتابة المباشرة أثناء اللعب كانت تصيب صفوفاً غير موجودة فتضيع)
    penaltyEvents?: Array<{ physicalId: number; playerId: number | null; rr: number; round: number; kicked: boolean }>;
    // 💣 نتيجة قنبلة شيخ المافيا — تُدمج في صفّه عند finalizeMatch لنفس السبب
    bombEvents?: Array<{ physicalId: number; playerId: number | null; rr: number; round: number }>;
    // ⚔️ المواجهات المنفَّذة — outcome يُختم في resolveVoting إن أُقصي المستهدَف بتصويت الجولة نفسها
    confrontations?: Array<{
      id: string; round: number; requesterPhysicalId: number; targetPhysicalId: number;
      requesterTeam: 'MAFIA' | 'CITIZEN' | 'NEUTRAL'; targetTeam: 'MAFIA' | 'CITIZEN' | 'NEUTRAL';
      outcome: 'MAFIA_EXPOSED' | 'CITIZEN_HIT' | 'MAFIA_BETRAYAL' | 'NONE' | null;
      // 🗳️ نبض الإقناع عند الإغلاق + ما يُختم من تصويت الجولة نفسها
      pulse?: PulseSummary | null;
      pulseVotes?: Record<number, 'REQ' | 'TGT'>;
      pulseVindicated?: boolean;      // فائز النبض مواطنٌ والطرف الآخر أُقصي بالتصويت وكان مافيا
      correctVoters?: number[];       // من صوّتوا للجانب الذي ثبتت صحّته
    }>;
  };
  // ── حالة الشرطية ──
  policewomanState?: {
    isTriggered: boolean;
    triggerRound: number;
    citizenAliveAtTrigger: number;
    threshold: number;
    citizenDeathsSinceTrigger: number;
    isReady: boolean;
    isUsed: boolean;
    policewomanPhysicalId: number;
    policewomanName: string;
  } | null;
  // 🔥 حالةُ العنقاء — لا تُبَثّ للاعبين ولا لشاشة العرض إطلاقاً (الرصيدُ للموجّه وحده)
  phoenixState?: { seat: number; rebirthsLeft: number; burned: number[] } | null;
  // 🎭 قناعُ المُضلّل (موسم النبوءة) — سرٌّ مطلق كالعنقاء: لا للهواتف ولا للمتفرّجين
  deceiverState?: import('./deceiver-engine.js').DeceiverState | null;
  // 🔮 صندوقا العرّاف ونبوءته (موسم النبوءة) — سرٌّ مطلق: لا للهواتف ولا للمتفرّجين
  oracleState?: import('./oracle-engine.js').OracleState | null;
  // ☕ فناجين القارئة وختمُها (موسم النبوءة) — سرٌّ مطلق
  cupState?: import('./cup-engine.js').CupState | null;
  // ⚖️ اختيارُ المنقسم وهويّتُه الأولى (موسم النبوءة) — سرٌّ مطلق
  dividedState?: import('./divided-engine.js').DividedState | null;
  // 🤝 الكفيل (كرتٌ اختياريّ) — نافذتُه وحكمُه
  guarantorState?: import('./guarantor-engine.js').GuarantorState | null;
  // ── Auto Night Mode — تتبع إرسال اللاعبين ──
  playerNightActions: {
    submitted: Record<number, boolean>; // physicalId → هل أرسل إجراءه
    timerHandle?: any;                  // مرجع setInterval/setTimeout للإلغاء
  };
  autoNightChoices?: Array<{ physicalId: number; targetPhysicalId: number | null; isReal: boolean; isRandom: boolean }>;
  autoNightStepApproval?: boolean;
  nightStep?: any;                       // خطوة الليل الحالية (Auto Night — تُخزَّن لاستعادة الشاشة عند reconnect)
  autoNightStepDispatched?: boolean;     // هل أُرسلت الخطوة الحالية للاعبين
  autoNightStepRole?: string | null;     // دور الخطوة الحالية (SHERIFF/DOCTOR/…)
  autoNightPerformerId?: number | null;  // physicalId مُنفّذ الخطوة الحالية
  // ══════════════════════════════════════════════════
  // 🌙 الليلةُ الواحدة — تحلّ محلّ طابور الخطوات
  //
  // 🔴 لا «خطوةٌ جارية» هنا: يختار الجميع مرّةً واحدةً معاً، فلا شيءَ يُسرَّب عن
  //    دورٍ يتحرّك الآن لأنّه لا دورَ يتحرّك وحده. والتمويهُ بنيويٌّ لا مضاف.
  // ══════════════════════════════════════════════════
  oneNight?: {
    /** خطّةُ الليلة كما حُسبت عند البدء — لا تُعاد لئلّا يتغيّر ما بُنيت عليه الشاشات. */
    plan: Array<{ seat: number; abilityId: string; nameAr: string; priority: number; disabled: boolean; noRandom: boolean }>;
    /** `مقعد:قدرة` → الهدف. */
    choices: Record<string, number | null>;
    /** مقعدٌ بلا فعل → اختيارُه المسجَّل (يُعرض للموجّه ولا يُحسب). */
    idle: Record<string, number | null>;
    /** مقعد → أرسل. */
    submitted: Record<string, boolean>;
    /** ⚖️ `مقعد:قدرة` اختاره اللاعب بنفسه — غيرُه ملأه الخادم عشوائيّاً عند انتهاء الوقت (لا رانك له). */
    picked?: Record<string, boolean>;
    /** موعدُ انتهاء المهلة — لحساب المتبقّي عند إعادة الاتصال. */
    deadline: number | null;
    /** الموجّه في شاشة المراجعة. */
    review: boolean;
    /** أُرسلت الشاشةُ للاعبين. */
    dispatched: boolean;
    /** 🏙️ لحظةُ البدء وطولُ المهلة — جدولُ ضربات الشاشة الثابت يُبنى منهما وحدهما (ويُستأنف بعد تحديث الصفحة). */
    startedAt?: number;
    windowMs?: number;
  } | null;
  // ── مؤقت اللعبة ──
  gameTimer: {
    totalSeconds: number;   // المدة الإجمالية بالثواني
    startedAt: number;      // Unix timestamp لبداية المؤقت
    expired: boolean;       // هل انتهى الوقت
  } | null;
  // 🧩 حالة الليل الديناميكية (Data-Driven engine)
  dynamicNightState?: DynamicNightState | null;
  // 💣 قدرة القنبلة — معلقة بانتظار قرار الليدر
  pendingBomb?: {
    godfatherPhysicalId: number;
    godfatherPlayerId: number | null;
    above: { physicalId: number; name: string; role: string } | null;
    below: { physicalId: number; name: string; role: string } | null;
  } | null;
  // 🎬 مشهد الإقصاء النهاريّ (2026-09-13): هل ضغط الموجّه «كشف الأدوار» لهذا الإقصاء؟
  //    نتيجةُ القنبلة تُحبس في heldBombResult حتى الكشف كي لا تسبق مشهدَ الإعدام على الشاشة.
  eliminationRevealed?: boolean;
  heldBombResult?: any | null;
  // 🜂 لعنةُ الرماد — معلّقة بانتظار اختيار الموجّه (على قالب pendingBomb)
  pendingAshCurse?: {
    phoenixPhysicalId: number;
    phoenixName: string;
    /** المقاعدُ المؤهَّلة: مَن صوّت عليه في الجولة النافذة، أحياءً. */
    eligible: { physicalId: number; name: string }[];
  } | null;
  // 🔪 حالة السفّاح (عقود الاغتيال)
  assassinState?: AssassinState | null;
  /**
   * 🔪 السفّاحون المتنافسون بعد الأوّل — لكلٍّ عقودُه. الأوّلُ يبقى في `assassinState`
   * فلا يتغيّر شيءٌ في لعبةٍ بسفّاحٍ واحد. اقرأهم معاً عبر `allAssassinStates`.
   */
  assassinRivals?: AssassinState[] | null;
  // 🧙‍♀️ أهداف الساحرة السابقة (منع التكرار)
  witchPreviousTargets?: number[];
  // 👥 حالة التوأمين
  twinState?: TwinState | null;
  // 🎩 حالة العمدة (فيتو الإعدام مرّة واحدة + صوت ×2 بعد الكشف)
  mayorState?: import('./mayor-engine.js').MayorState | null;
  // 🎩 مَن أنقذه فيتو العمدة بإعادة التصويت — لا يُرشَّح في تصويت ذلك النهار كلِّه
  //    (إعادة العمدة نفسها، وكسرُ تعادلها، وإعادةُ السحب). `round` يحصره في نهاره؛
  //    ويُصفَّر عند بدء الليل وعند لعبةٍ جديدة. `physicalId` يُرقَّم بنقل المقاعد تلقائيّاً.
  mayorShield?: { physicalId: number; round: number } | null;
  // 🗳️ سجلّ التصويت: جولاتُ اللعبة المفروزة (game/vote-history.ts) — علنيّ، بلا أدوار
  voteHistory?: import('./vote-history.js').VoteHistoryRound[] | null;
  // 🎁 سحب «اختيار رابح» — توزيع هدايا الفعالية (منفصل تماماً عن منطق اللعبة/الرانك)
  luckyDraw?: LuckyDrawState | null;
  // 🎁 سجلّ الرابحين خلال حياة الغرفة (physicalIds) — لاستبعادهم اختيارياً من السحوبات التالية.
  // يتراكم عند الكشف، ويستمرّ عبر ألعاب الغرفة (يُصفَّر تلقائياً بإنشاء غرفة جديدة).
  luckyDrawHistory?: number[];
  // 🤝 آخر جولة سجّل فيها كل لاعب اتفاقيّة (physicalId → round). يُضبط عند الإنشاء ولا يُمسح
  // عند الحذف — يمنع تسجيل ديل في جولتين متتاليتين، ويقفل إعادة التسجيل بعد الحذف (نفس الجولة
  // والتي تليها). يُصفَّر عند اللعبة الجديدة/العودة للوبي.
  dealRegisteredRound?: Record<number, number>;
  // ⚔️ مواجهات النهار الوجاهيّة (كلّ الجولات؛ تُرشَّح بالجولة) + عدّاد الاستهلاك لكلّ لاعب في اللعبة
  //    (physicalId → عدد المواجهات المقبولة). يُصفَّران عند اللعبة الجديدة/العودة للوبي.
  confrontations?: Confrontation[];
  confrontationsUsed?: Record<number, number>;
  // ── حالة خطوة الليل الحالية ──
  currentNightStep?: any;
  nightComplete?: boolean;
  createdAt: string;
}

// ── إنشاء كود غرفة 6 أرقام ──────────────────────

export function generateRoomCode(): string {
  // 4 أرقام مع تكرار دائماً — أسهل للحفظ
  const d = () => Math.floor(Math.random() * 10); // 0-9
  const patterns = [
    // AABC — أول رقمين متشابهين
    () => { const a = d(), b = d(), c = d(); return `${a}${a}${b}${c}`; },
    // ABAC — أول وثالث متشابهين
    () => { const a = d(), b = d(), c = d(); return `${a}${b}${a}${c}`; },
    // ABBA — أول=آخر، ثاني=ثالث
    () => { const a = d(), b = d(); return `${a}${b}${b}${a}`; },
    // AABB — زوجين
    () => { const a = d(), b = d(); return `${a}${a}${b}${b}`; },
    // ABCA — أول=آخر
    () => { const a = d(), b = d(), c = d(); return `${a}${b}${c}${a}`; },
  ];
  const pick = patterns[Math.floor(Math.random() * patterns.length)];
  return pick();
}

// ── إنشاء PIN لشاشة العرض ────────────────────────

// ٢️⃣ لم يعد يُولَّد هنا: ٣ خانات، ومن Math.random غير الآمن.
// المولّد الواحد في display-auth.service يُعطي ٦ خانات من crypto.
function generateDisplayPin(): string {
  return mintDisplayPin();
}

// ── إنشاء غرفة جديدة ─────────────────────────────

export async function createRoom(
  gameName: string,
  maxPlayers: number = 10,
  maxJustifications: number = 2,
  displayPin?: string,
  overrideCode?: string, // كود خارجي (من DB session) — لتوحيد الكود بين Redis و PostgreSQL
  maxPenalties: number = 3,
  penaltyScope: 'game' | 'room' = 'room',
  isRemote: boolean = false,        // 🌐 غرفة عن بُعد — يفرض nightMode='auto'
  hostPlayerId?: number | null,     // 🔗 مُضيف الغرفة البعيدة (players.id)
): Promise<GameState> {
  const roomId = uuidv4().substring(0, 8);
  const roomCode = overrideCode || generateRoomCode();

  const state: GameState = {
    roomId,
    roomCode,
    phase: Phase.LOBBY,
    round: 0,
    config: {
      maxJustifications,
      currentJustification: 0,
      gameName,
      maxPlayers: Math.min(Math.max(maxPlayers, 6), 50),
      displayPin: displayPin || generateDisplayPin(),
      allowMafiaReveal: true,
      // 🌐 الغرف البعيدة تعمل بوضع الليل الأوتوماتيكي (اللاعبون يرسلون من أجهزتهم)؛ القاعة تبقى 'manual'
      nightMode: isRemote ? 'auto' : 'manual',
      gameTimerEnabled: false,
      gameTimerMinutes: 60,
      useDynamicEngine: true,
      maxPenalties,
      penaltyScope,
      bombEnabled: true,
      maxConsecutiveMafiaGames: 3,
      isRemote,
      hostPlayerId: hostPlayerId ?? null,
      allowPlayerInvites: false,
    },
    players: [],
    rolesPool: [],
    discussionState: null,
    votingState: {
      totalVotesCast: 0,
      deals: [],
      candidates: [],
      hiddenPlayersFromVoting: [],
      tieBreakerLevel: 0,
      playerVotes: {},
    },
    nightActions: {
      godfatherTarget: null,
      silencerTarget: null,
      sheriffTarget: null,
      sheriffResult: null,
      doctorTarget: null,
      sniperTarget: null,
      nurseTarget: null,
      lastProtectedTarget: null,
    },
    morningEvents: [],
    winner: null,
    performanceTracking: { dealOutcomes: [], abilityResults: [], eliminationLog: [] },
    playerNightActions: { submitted: {} },
    gameTimer: null,
    createdAt: new Date().toISOString(),
  };

  await setGameState(roomId, state);

  // حفظ mapping roomCode → roomId
  await setGameState(`code:${roomCode}`, { roomId } as any);

  return state;
}

// ── البحث بكود الغرفة ─────────────────────────────

export async function getRoomByCode(roomCode: string): Promise<GameState | null> {
  const mapping = await getGameState(`code:${roomCode}`) as any;
  if (!mapping?.roomId) return null;
  return await getGameState(mapping.roomId);
}

// ── قراءة الغرفة ──────────────────────────────────

export async function getRoom(roomId: string): Promise<GameState | null> {
  return await getGameState(roomId);
}

// ── تحديث جزئي ──────────────────────────────────

export async function updateRoom(roomId: string, updates: Partial<GameState>): Promise<GameState> {
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  const updated = { ...state, ...updates };
  await setGameState(roomId, updated);
  return updated;
}

// ══════════════════════════════════════════════════════
// 🔒 قفلُ تسلسلٍ لكلّ غرفة على «اقرأ ← عدّل ← اكتب»
// ══════════════════════════════════════════════════════
// كلُّ تعديلٍ على الحالة يقرأ من Redis ثمّ يكتب. نداءان متزامنان على الغرفة
// نفسها ⇒ تضييعُ تحديث: الثاني يكتب فوق الأوّل فيختفي لاعبٌ أُضيف للتوّ،
// ثمّ يفشل النداء التالي بـ«Player #N not found».
//
// ظهر هذا فعليّاً في اختبارٍ حيّ: صديقان ضغطا «انضمّ» في اللحظة نفسها فدخل
// واحدٌ فقط — وهو بالضبط السلوك الذي تستهدفه ميزةُ تفريق الواصلين معاً.
// (وقراءاتُ التقارب الاجتماعيّ وسّعت النافذة لأنّها تُدخل استعلاماتٍ بين
//  القراءة والكتابة.)
//
// سلسلةُ وعودٍ لكلّ غرفة: النداءات تُنفَّذ بالتتابع، وفشلُ أحدها لا يقطع البقيّة.
const roomWriteChains = new Map<string, Promise<unknown>>();

export function withRoomLock<T>(roomId: string, fn: () => Promise<T>): Promise<T> {
  const prev = roomWriteChains.get(roomId) ?? Promise.resolve();
  const run = prev.then(fn, fn);          // يعمل سواء نجح السابق أم أخفق
  // نحتفظ بنسخةٍ مُبتلَعة الخطأ في السلسلة كي لا يسقط اللاحق برفضٍ غير مُلتقَط
  roomWriteChains.set(roomId, run.catch(() => undefined));
  void run.catch(() => undefined).finally(() => {
    // تنظيف: إن كانت هذه آخر عمليّة في السلسلة نُسقط المدخل كي لا تتضخّم الخريطة
    if (roomWriteChains.get(roomId) === undefined) roomWriteChains.delete(roomId);
  });
  return run;
}

// ── إضافة لاعب ──────────────────────────────────

export async function addPlayer(
  roomId: string,
  physicalId: number,
  name: string,
  phone: string | null = null,
  playerId: number | null = null,
  addedBy: 'self' | 'leader' = 'self',
): Promise<GameState> {
  // 🔒 مسلسَلٌ لكلّ غرفة — وإلّا ضاع لاعبٌ عند انضمامَين متزامنَين
  return withRoomLock(roomId, () => addPlayerUnlocked(roomId, physicalId, name, phone, playerId, addedBy));
}

async function addPlayerUnlocked(
  roomId: string,
  physicalId: number,
  name: string,
  phone: string | null = null,
  playerId: number | null = null,
  addedBy: 'self' | 'leader' = 'self',
): Promise<GameState> {
  console.log(`[State] addPlayer ➡️ Start for physicalId ${physicalId}, phone: ${phone}`);
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  // التحقق من الحد الأقصى
  if (state.players.length >= state.config.maxPlayers) {
    console.error(`[State] addPlayer ❌ Room full!`);
    throw new Error(`الغرفة ممتلئة (${state.config.maxPlayers} لاعب كحد أقصى)`);
  }

  // التحقق من تكرار رقم الهاتف (يُستثنى 0700000000)
  if (phone && phone !== '0700000000') {
    const existingByPhone = state.players.find(p => p.phone === phone);
    if (existingByPhone) {
      // إذا اللاعب أضافه الليدر يدوياً → ربط اللاعب بالمقعد الموجود
      if (existingByPhone.addedBy === 'leader') {
        console.log(`[State] addPlayer 🔗 Linking player to leader-added seat #${existingByPhone.physicalId}`);
        existingByPhone.playerId = playerId;
        existingByPhone.addedBy = 'self'; // أصبح مسجلاً ذاتياً
        if (name) existingByPhone.name = name;
        await setGameState(roomId, state);
        return state;
      }
      console.error(`[State] addPlayer ❌ Phone ${phone} already exists!`);
      throw new Error(`رقم الهاتف ${phone} مسجل مسبقاً في هذه الغرفة`);
    }
  }

  // التحقق من عدم تكرار الرقم الفيزيائي
  if (state.players.some(p => p.physicalId === physicalId)) {
    console.error(`[State] addPlayer ❌ Physical ID ${physicalId} already exists!`);
    throw new Error(`الرقم ${physicalId} مسجل مسبقاً`);
  }

  const player: Player = {
    physicalId,
    name,
    phone,
    dob: null,
    gender: null,
    playerId,
    role: null,
    isAlive: true,
    isSilenced: false,
    justificationCount: 0,
    addedBy,
    seatedAt: Date.now(),
  };

  state.players.push(player);
  state.players.sort((a, b) => a.physicalId - b.physicalId);
  await setGameState(roomId, state);
  console.log(`[State] addPlayer ✅ Player #${physicalId} (${addedBy}) added successfully to Redis`);
  return state;
}

// ── تعديل لاعب (Override الليدر) ────────────────

export async function updatePlayer(
  roomId: string,
  physicalId: number,
  updates: Partial<Pick<Player, 'name' | 'physicalId' | 'dob' | 'gender' | 'avatarUrl' | 'rankTier' | 'cosmetics' | 'noPhoto' | 'leaderSeat'>>
): Promise<GameState> {
  // 🔒 نفس القفل: يقرأ ويكتب، ويجب ألّا يتقاطع مع إضافةٍ جارية
  return withRoomLock(roomId, () => updatePlayerUnlocked(roomId, physicalId, updates));
}

async function updatePlayerUnlocked(
  roomId: string,
  physicalId: number,
  updates: Partial<Pick<Player, 'name' | 'physicalId' | 'dob' | 'gender' | 'avatarUrl' | 'rankTier' | 'cosmetics' | 'noPhoto' | 'leaderSeat'>>
): Promise<GameState> {
  console.log(`[State] updatePlayer ➡️ Start for physicalId ${physicalId} with updates:`, updates);
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  const player = state.players.find(p => p.physicalId === physicalId);
  if (!player) {
    console.error(`[State] updatePlayer ❌ Player #${physicalId} not found`);
    throw new Error(`Player #${physicalId} not found`);
  }

  Object.assign(player, updates);
  await setGameState(roomId, state);
  console.log(`[State] updatePlayer ✅ Player #${physicalId} updated successfully in Redis`);
  return state;
}

// ── ربط دور بلاعب ──────────────────────────────

// 🔒 ربطٌ وفكٌّ تحت قفل الغرفة — قراءةٌ ثمّ كتابة لكلّ مقعد كانت تُضيّع ربطاً حين يتزامن طلبان
//    (حادثة 2026-11-19: توزيعان متزامنان خلطا كروت مباراتين). لا تُستدعى من داخل withRoomLock
//    للغرفة نفسها — القفل غير متداخل؛ عدِّل الحالة في الذاكرة هناك.
export function bindRole(roomId: string, physicalId: number, role: Role): Promise<GameState> {
  return withRoomLock(roomId, () => bindRoleUnlocked(roomId, physicalId, role));
}

async function bindRoleUnlocked(roomId: string, physicalId: number, role: Role): Promise<GameState> {
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  const player = state.players.find(p => p.physicalId === physicalId);
  if (!player) throw new Error(`Player #${physicalId} not found`);

  player.role = role;
  await setGameState(roomId, state);
  return state;
}

export function unbindRole(roomId: string, physicalId: number): Promise<GameState> {
  return withRoomLock(roomId, () => unbindRoleUnlocked(roomId, physicalId));
}

async function unbindRoleUnlocked(roomId: string, physicalId: number): Promise<GameState> {
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  const player = state.players.find(p => p.physicalId === physicalId);
  if (!player) throw new Error(`Player #${physicalId} not found`);

  player.role = null;
  await setGameState(roomId, state);
  return state;
}

// ── إقصاء لاعب ────────────────────────────────

export async function eliminatePlayer(roomId: string, physicalId: number): Promise<GameState> {
  const state = await getGameState(roomId);
  if (!state) throw new Error(`Room ${roomId} not found`);

  const player = state.players.find(p => p.physicalId === physicalId);
  if (!player) throw new Error(`Player #${physicalId} not found`);

  player.isAlive = false;
  await setGameState(roomId, state);
  return state;
}

// ── تغيير المرحلة ──────────────────────────────

export async function setPhase(roomId: string, phase: Phase): Promise<GameState> {
  return await updateRoom(roomId, { phase });
}

// ── حذف الغرفة ──────────────────────────────────

export async function deleteRoom(roomId: string): Promise<void> {
  const state = await getGameState(roomId);
  if (state?.roomCode) {
    await deleteGameState(`code:${state.roomCode}`);
  }
  await deleteGameState(roomId);
}

// ── قائمة الغرف النشطة ──────────────────────────

export async function listActiveRooms(): Promise<GameState[]> {
  // ملاحظة: هذا يحتاج scan في Redis. حالياً نستخدم قائمة محلية
  return [];
}

// ── مُساعدات ────────────────────────────────────

export function getAlivePlayers(state: GameState): Player[] {
  return state.players.filter(p => p.isAlive);
}

/**
 * 👥 الحاضرون فعلاً على الطاولة — لا مقعدٌ محجوزٌ لمغادر ولا مجمَّد.
 *
 * كان قياسُ حجم الأدوار يستعمل `players.length` الخام، فيُولَّد دورٌ لشخصٍ
 * غادر القاعة: يبدأ اللعبة «حيّاً»، يدخل طابور النقاش وقوائم الأهداف
 * ومعادلة الفوز، ويُسجَّل له صفُّ مباراةٍ ورانك — بينما شاشة العرض تُخفيه.
 * كلُّ قياسٍ لعدد اللاعبين قبل بدء اللعبة يجب أن يمرّ من هنا.
 */
export function presentPlayers(state: GameState): Player[] {
  return state.players.filter(p => !p.seatHeld && !p.frozen);
}

// ── 👁️ المتفرّجون ────────────────────────────────

export function getSpectators(state: GameState): Spectator[] {
  return Array.isArray(state.spectators) ? state.spectators : [];
}

/** مطابقة الشخص بسلّم الهويّة نفسه المعتمد في rejoin: حساب ← هاتف تامّ ← مطبَّع */
export function findSpectator(
  state: GameState,
  who: { playerId?: number | null; phone?: string | null },
): Spectator | undefined {
  const list = getSpectators(state);
  if (who.playerId) {
    const byAccount = list.find(s => s.playerId && Number(s.playerId) === Number(who.playerId));
    if (byAccount) return byAccount;
  }
  if (who.phone) {
    const exact = list.find(s => s.phone === who.phone);
    if (exact) return exact;
    const norm = (v: string | null | undefined) => {
      if (!v) return '';
      let c = String(v).replace(/[\s\-()+]/g, '');
      if (c.startsWith('00962')) c = c.slice(5);
      else if (c.startsWith('962')) c = c.slice(3);
      return c.startsWith('0') ? c : '0' + c;
    };
    const target = norm(who.phone);
    if (target) {
      const byNorm = list.find(s => norm(s.phone) === target);
      if (byNorm) return byNorm;
    }
  }
  return undefined;
}

export function getAlivePlayersByTeam(state: GameState): { mafia: Player[]; citizens: Player[] } {
  const alive = getAlivePlayers(state);
  const { isMafiaRole } = require('./roles.js');

  return {
    mafia: alive.filter(p => p.role && isMafiaRole(p.role)),
    citizens: alive.filter(p => p.role && !isMafiaRole(p.role)),
  };
}
