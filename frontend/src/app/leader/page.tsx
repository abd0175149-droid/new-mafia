'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { useSocket } from '@/hooks/useSocket';
import MafiaCard from '@/components/MafiaCard';
import LeaderDayView from './LeaderDayView';
import LeaderLobbyView from './LeaderLobbyView';
import LeaderRoleConfigurator from './LeaderRoleConfigurator';
import LeaderRoleBinding from './LeaderRoleBinding';
import LeaderNightView from './LeaderNightView';
import { SeatMoveProvider, SeatMoveConsumer, SeatMoveTargets, SeatMoveBoardToggle } from './SeatMove';
import PhotoZoneToggle from './PhotoZonePanel';
import { AntiCheatProvider, AntiCheatToggle } from './AntiCheatWatch';
import { AttendanceMapToggle } from './AttendanceMap';
import ArrivalsPanel from './ArrivalsPanel';
import { playGameSound, playAmbientSound, stopAmbientSound, stopOneShotSounds, playEliminationSound, playLocalSound, loadSoundMap, reloadSoundMap, setSoundMirror, primeAudio, setLocalMuted, playNightStepAmbient, playEventSound, resendAmbientTo, hasCustomSound, onSoundMapReady, isAudioReady, resumeLocalAmbient, heardLevel } from '@/lib/soundManager';
import { getSocket } from '@/lib/socket';
import { ROLE_NAMES } from '@/lib/constants';
import { swalConfirm, swalHtmlConfirm, swalToast, swalAlert, swalPick } from '@/lib/swal';
import SoundMixer from './SoundMixer';
import OneNightReview from './OneNightReview';
import FixedLayer from '@/components/FixedLayer';
import GameSettingsModal from './GameSettingsModal';
import Cockpit from './cockpit/Cockpit';
import CockpitBoundary from './cockpit/Boundary';
import type { CockpitAlert, CockpitHost } from './cockpit/host';

// 🏙️ تصنيفٌ لكلّ مدينة — أختامٌ ومساعدات محليّة لهذه الصفحة (أسماء المدن من الخادم وحده)
const CITY_STAMP = 'inline-flex items-center gap-1.5 border border-[#C5A059]/35 bg-[#C5A059]/10 text-[#C5A059] text-[11px] px-2.5 py-1';
const CITY_STAMP_RED = 'inline-flex items-center gap-1.5 border border-[#8A0303]/50 bg-[#8A0303]/15 text-[#ff5555] text-[11px] px-2.5 py-1';
const joinPlace = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');
function groupByCity<T extends { cityId?: number | null; cityName?: string | null }>(rows: T[]) {
  const groups: { key: string; label: string; rows: T[] }[] = [];
  for (const r of rows) {
    const key = r.cityId != null ? String(r.cityId) : (r.cityName || '');
    let g = groups.find(x => x.key === key);
    if (!g) { g = { key, label: r.cityName || '', rows: [] }; groups.push(g); }
    g.rows.push(r);
  }
  return groups;
}

interface ActiveGame {
  roomId: string;
  roomCode: string;
  gameName: string;
  playerCount: number;
  maxPlayers: number;
  displayPin: string;
  // 🏙️ من /api/game/leader-rooms — الفعاليّة والمكان والمدينة وهل تُحتسب
  activityName?: string | null;
  locationName?: string | null;
  cityId?: number | null;
  cityName?: string | null;
  counted?: boolean;
}

interface VotingState {
  totalVotesCast: number;
  deals: any[];
  candidates: any[];
  hiddenPlayersFromVoting: number[];
  tieBreakerLevel: number;
  playerVotes?: Record<number, number>;
  leaderProxyVotes?: Record<number, number>;
}

interface GameState {
  roomId: string;
  roomCode: string;
  phase: string;
  config: {
    gameName: string;
    maxPlayers: number;
    displayPin: string;
    useDynamicEngine?: boolean;
  };
  players: any[];
  rolesPool?: string[];
  votingState?: VotingState;
  // Night phase
  nightStep?: any;
  nightComplete?: boolean;
  morningEvents?: any[];
  sheriffResult?: any;
  winner?: string;
  pendingWinner?: string | null;
  round?: number;
  // Day phase
  justificationData?: any;
  pendingResolution?: any;
  discussionState?: any;
  withdrawalState?: { count: number; needed: number; total: number; withdrawn?: number[] } | null;
  // Session
  sessionId?: number;
  activityId?: number;
  // 🏙️ المكان والمدينة والموسم — counted=false ⇒ غرفةٌ غير محتسبة (بلا مكان)
  locationId?: number | null;
  locationName?: string | null;
  cityId?: number | null;
  cityName?: string | null;
  seasonName?: string | null;
  counted?: boolean;
  // 🔪 Assassin
  assassinState?: any;
  assassinRivals?: any[] | null;   // 🔪🔪 المتنافسون بعد الأوّل
  // 💣 Bomb
  pendingBomb?: any;
  pendingAshCurse?: any;   // 🜂 نافذةُ لعنة الرماد — للموجّه وحده
  // 📐 مقاعد القالب (Seat Template) — تُعرض كـ«المقاعد المثبّتة من القالب» في عرض الجلسة
  pinnedSeats?: any[];
  reservedTailSeats?: number;
  /** 🔒 إغلاق المقاعد: { map, rule, pending, undo, waiters } — انظر cockpit/screens/SeatLocks.tsx */
  seatLocks?: any;
  // 🃏🚪 أداة الكروت والدخول المتأخّر والتوزيع v2
  cardQueue?: any[]; sheriffChecked?: number[]; cardLog?: any[]; dealPins?: number[]; lateEntryLog?: any[]; reviewCardAt?: number | null;
  doors?: any[];
  doorSeats?: number[];
  luckyDrawHistory?: number[]; // 🎁 رابحو الغرفة (لاستبعادهم اختيارياً)
}

// 🏆 الفائزُ رباعيّ: كان سجلّ الغرف يكتب فوز المهرّج والسفّاح «المدينة»
function winnerLabelAr(w: string | null | undefined): string {
  return w === 'MAFIA' ? '🩸 فوز المافيا' : w === 'JESTER' ? '🤡 فوز المهرّج' : w === 'ASSASSIN' ? '🔪 فوز السفّاح' : w === 'CITIZEN' ? '⚖️ فوز المدينة' : '—';
}

export default function LeaderPage() {
  const router = useRouter();
  const { emit, on, isConnected } = useSocket();

  // 🧹 بدءُ التوليد صار يرفض إن وُجدت مقاعدُ لمغادرين (محجوزة/مجمَّدة)، لأنّ قياس
  //    الأدوار كان يعدّهم فيأخذ الغائب دوراً ويبدأ اللعبة «حيّاً»: يدخل طابور
  //    النقاش وقوائم الأهداف ومعادلة الفوز ويُسجَّل له رانك. هنا نسأل الليدر مرّةً
  //    ونعيد الطلب بتحرير المقاعد.
  const startGeneration = useCallback(async (roomId: string) => {
    try {
      // 🤝 نُعلن أنّنا نفهم ردّ «مقاعد المغادرين» — الخادم لا يسأل من لا يفهم
      return await emit('room:start-generation', { roomId, supportsAbsentPrompt: true });
    } catch (err: any) {
      if (err?.response?.code !== 'ABSENT_PLAYERS') throw err;
      const absent = (err.response.absent || []) as Array<{ physicalId: number; name: string; reason: string }>;
      const list = absent.map(a => `#${a.physicalId} ${a.name}`).join('، ');
      const ok = await swalConfirm(
        `${absent.length} مقعداً لمن غادر: <b>${list}</b><br/><br/>` +
        'إن بدأتَ الآن سيأخذون أدواراً ويدخلون التصويت والليل ومعادلة الفوز.<br/>حرِّر مقاعدهم وابدأ؟',
        { title: 'مقاعدُ مغادرين', confirmText: 'حرِّر وابدأ', cancelText: 'انتظرهم' },
      );
      if (!ok) return { success: false, cancelled: true };
      return await emit('room:start-generation', { roomId, releaseAbsent: true });
    }
  }, [emit]);

  // Auth
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [leaderName, setLeaderName] = useState('');

  // Active games
  const [activeGames, setActiveGames] = useState<ActiveGame[]>([]);
  const [loadingGames, setLoadingGames] = useState(false);

  // Create game form
  const [gameName, setGameName] = useState('');
  // 🔐 حساب «فعالية خاصة»: غرفه وحده، بلا نشاط ولا مكان (الحصر الحقيقيّ في الخادم)
  const [roomOnly, setRoomOnly] = useState(false);
  const [maxPlayers, setMaxPlayers] = useState(10);
  const [maxJustifications, setMaxJustifications] = useState(2);
  const [maxPenalties, setMaxPenalties] = useState(3);
  const [penaltyScope, setPenaltyScope] = useState<'game' | 'room'>('room');
  const [displayPin, setDisplayPin] = useState('');
  const [selectedActivityId, setSelectedActivityId] = useState<number | null>(null);
  const [availableActivities, setAvailableActivities] = useState<any[]>([]);
  // 🏙️ غرفةٌ بلا نشاط: المكان وحده يحدّد المدينة التي تُحتسب لها
  const [availableLocations, setAvailableLocations] = useState<any[]>([]);
  const [selectedLocationId, setSelectedLocationId] = useState<number | null>(null);
  const [activeSeasonName, setActiveSeasonName] = useState<string>('');
  const [nightMode, setNightMode] = useState<'manual' | 'auto'>('manual'); // نمط الليل
  // تتبع Auto Night Progress
  const [autoNightProgress, setAutoNightProgress] = useState<{ total: number; submitted: number; missingPlayers?: {physicalId: number, name: string}[]; choices?: any[] } | null>(null);
  // الخطوة الجاهزة للليدر (Auto Night)
  const [autoNightStep, setAutoNightStep] = useState<{
    roleName: string; role: string; performerName: string; performerPhysicalId: number;
    canSkip: boolean; timeoutSeconds: number; dispatched: boolean;
  } | null>(null);
  const [autoNightApproval, setAutoNightApproval] = useState<{choices: any[], nextIndex: number} | null>(null);
  // ── 🌙 الليلةُ الواحدة ──────────────────────────────────
  const [oneNight, setOneNight] = useState<{ deadline: number | null; acting: number; total: number } | null>(null);
  const [oneNightProgress, setOneNightProgress] = useState<{ done: number; total: number } | null>(null);
  const [oneNightRoster, setOneNightRoster] = useState<Array<{ seat: number; name: string; submitted: boolean }>>([]);
  const [oneNightReview, setOneNightReview] = useState<{ acting: any[]; idle: any[] } | null>(null);
  const [oneNightBusy, setOneNightBusy] = useState(false);
  const [customNightTimer, setCustomNightTimer] = useState<number | null>(null);

  // Active game state
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [showAdminEliminate, setShowAdminEliminate] = useState(false);
  const [showAdminRename, setShowAdminRename] = useState(false);
  const [adminRenameTarget, setAdminRenameTarget] = useState<{physicalId: number; name: string} | null>(null);
  const [adminRevealData, setAdminRevealData] = useState<{physicalId: number; name: string; role: string} | null>(null);
  const [adminRenameLoading, setAdminRenameLoading] = useState(false);

  // Match history — داخل Session View (ألعاب الغرفة الحالية)
  const [sessionMatches, setSessionMatches] = useState<any[]>([]);
  const [selectedMatch, setSelectedMatch] = useState<any>(null);

  // Dashboard — قائمة الغرف المنتهية (ليس ألعاب فردية)
  const [closedSessions, setClosedSessions] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // New game exclude UI
  const [excludedPlayers, setExcludedPlayers] = useState<number[]>([]);
  const [showExcludeUI, setShowExcludeUI] = useState(false);

  // ── مودال تصفير/إبقاء العقوبات عند بدء لعبة جديدة ──
  const [pendingNewGameAction, setPendingNewGameAction] = useState<{
    type: 'new-game-start' | 'new-game-return' | 'reset-to-lobby';
    excludePlayerIds?: number[];
  } | null>(null);

  // ── مؤقت اللعبة ──
  const [gameTimerData, setGameTimerData] = useState<{ totalSeconds: number; startedAt: number; expired: boolean } | null>(null);
  const [gameTimerRemaining, setGameTimerRemaining] = useState<number>(0);
  const lastTimerSoundRef = useRef<number>(0);
  const [showTimerAdjust, setShowTimerAdjust] = useState(false);
  const [pinnedSeatsExpanded, setPinnedSeatsExpanded] = useState(false); // قسم المقاعد المثبّتة — مطويّ افتراضياً

  // ── 🗣️ مراقبة غرفة تشاور المافيا (الليدر يقرأ كل شيء) ──
  const [mafiaChatMessages, setMafiaChatMessages] = useState<Array<{ physicalId: number; name: string; text: string; at: number }>>([]);
  const [mafiaChatUnread, setMafiaChatUnread] = useState(0);
  const [showMafiaChatModal, setShowMafiaChatModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);   // ⚙️ إعدادات اللعبة (كلّ المراحل)
  // 🎛️ القمرة — يحدّدها مفتاحٌ واحد من الداشبورد لكلّ الغرف والأجهزة (قرار المالك 2026-11-06:
  //    لا زرّ في واجهة الليدر). تُقرأ عند الفتح وكلّ دقيقة. «الواجهة القديمة» من داخل القمرة
  //    أو خطأُ رسمٍ فيها يُعيدان هذا الجهاز للقديمة حتى تحديث الصفحة — لا يمسّان المفتاح.
  const [cockpitFlag, setCockpitFlag] = useState(false);
  const [cockpitForcedOff, setCockpitForcedOff] = useState(false);
  const cockpitOn = cockpitFlag && !cockpitForcedOff;
  const cockpitRef = useRef(false);
  cockpitRef.current = cockpitOn;
  const [cockpitAlerts, setCockpitAlerts] = useState<CockpitAlert[]>([]);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const t = localStorage.getItem('leader_token') || localStorage.getItem('token') || '';
        if (!t) return;
        const r = await fetch('/api/leader-ui', { headers: { Authorization: `Bearer ${t}` } });
        const d = await r.json().catch(() => null);
        if (alive && d?.success) setCockpitFlag(d.enabled === true);
      } catch { /* آخر حالة */ }
    };
    load();
    const iv = setInterval(load, 60000);
    return () => { alive = false; clearInterval(iv); };
  }, [isAuthenticated]);
  const setCockpit = (v: boolean) => { if (!v) setCockpitForcedOff(true); };
  // 🔁 الواجهة القديمة بدأت الليل طابوراً والمقصود «الليلة الواحدة»: يُعاد الليل إلى أوّله ثمّ تُحدَّث
  //    الصفحة — القمرة تعود بعد التحديث وفيها «ابدأ الليلة الواحدة». لوحة الليلة الواحدة لا تُرسم في
  //    القديمة للغرف الحضوريّة، فلا يُعرض الزرّ إلّا والقمرة مفعَّلة (وإلّا بقي الليل بلا طريقة).
  const restartNightAsOne = async () => {
    if (!gameState) return;
    const ok = await swalConfirm('يُلغى الطابور وكلّ ما سُجّل فيه هذه الليلة، ثمّ تُفتح الواجهة الجديدة لتبدأ «الليلة الواحدة».<br/><br/>لا يتغيّر شيء ممّا قبل الليل.',
      { title: 'تحويل الليل إلى الليلة الواحدة', confirmText: 'نعم — حوّله', cancelText: 'إلغاء' });
    if (!ok) return;
    try {
      const r = await emit('night:restart', { roomId: gameState.roomId });
      if (!r?.success) { setError(r?.error || 'تعذّر إعادة الليل'); return; }
      window.location.reload();
    } catch (e: any) { setError(e?.message || 'تعذّر إعادة الليل'); }
  };
  const showMafiaChatModalRef = useRef(false);
  useEffect(() => {
    showMafiaChatModalRef.current = showMafiaChatModal;
    if (showMafiaChatModal) setMafiaChatUnread(0);
  }, [showMafiaChatModal]);
  const mafiaChatEndRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (showMafiaChatModal) mafiaChatEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [mafiaChatMessages, showMafiaChatModal]);
  const openMafiaChatModal = async () => {
    setShowMafiaChatModal(true);
    try {
      const r: any = await emit('leader:mafia-chat-history', { roomId: gameState!.roomId });
      if (r?.success) setMafiaChatMessages(r.messages || []);
    } catch {}
  };
  const toggleMafiaChatLive = async () => {
    try {
      const enabled = !((gameState?.config as any)?.mafiaChatEnabled === true);
      await emit('leader:mafia-chat-toggle', { roomId: gameState!.roomId, enabled });
      setGameState((prev: any) => prev ? { ...prev, config: { ...prev.config, mafiaChatEnabled: enabled } } : prev);
    } catch (err: any) { swalAlert(err.message || 'تعذّر تغيير الإعداد', 'warning'); }
  };

  // ── 🔊 أصوات شاشة الليدر (افتراضي مُفعّل) ──
  const [leaderSoundOn, setLeaderSoundOn] = useState(true);
  const [mixerOpen, setMixerOpen] = useState(false);   // 🎚️ لوحة المستويات
  const leaderSoundOnRef = useRef(true);
  useEffect(() => { leaderSoundOnRef.current = leaderSoundOn; }, [leaderSoundOn]);
  const lastVoteCountRef = useRef(0);
  // يُشغّل صوت حدث على الليدر (المصدر الحصري) ويُبثّ تلقائياً لشاشة العرض.
  //
  // ⚠️ لا يفحص الكتم هنا إطلاقاً. كان يعود مبكراً عند الكتم، والبثّ للقاعة
  //    يُطلَق من **داخل** دوالّ الصوت — فكتم جهاز الليدر كان يُسكت القاعة كلها.
  //    الكتم صار في مدير الصوت (setLocalMuted) ويمنع التشغيل على هذا الجهاز
  //    وحده، بينما يصل الصوت إلى شاشة القاعة كالمعتاد.
  const localSound = (fn: () => void) => {
    try { fn(); } catch {}
  };
  // خريطة صوت «افتتاحية» لكل مرحلة (بخلاف الصوت الخلفي) — يطابق شاشة العرض
  const PHASE_STING: Record<string, string> = {
    NIGHT: 'phase_night_start', DAY_DISCUSSION: 'phase_day_start',
    DAY_VOTING: 'phase_voting_start', DAY_ELIMINATION: 'phase_elimination',
    // 🔄 التعادل — كان يُنادى من الشاشة وحدها (مقطوع) فلم يُسمع قطّ
    DAY_TIEBREAKER: 'day_tie', DAY_REVEALED: 'day_tie',
  };
  // 🌅 خريطة صوت كل حدث في ملخّص الليلة (الأوتو) — لحظة كشفه على شاشة العرض
  const MORNING_SOUND_BY_TYPE: Record<string, string> = {
    ASSASSINATION: 'morning_assassination_success',
    ASSASSINATION_BLOCKED: 'morning_protection_success',
    SILENCED: 'morning_silenced',
    SNIPE_MAFIA: 'morning_snipe_mafia',
    SHERIFF_REVENGE: 'morning_snipe_mafia',   // خروجُ مافيويٍّ — نغمةُ الإصابة نفسُها
    // 🔥 العنقاء — نغماتٌ خاصّةٌ به. وإن لم يُرفع لها ملفّ فالمازجُ يعزف
    //    الافتراضيَّ المركَّب، ولا يُستعار صوتُ اغتيالٍ ناجحٍ لحدثٍ لم يُقتل فيه أحد.
    PHOENIX_REBIRTH: 'morning_phoenix_rebirth',
    PHOENIX_BURN: 'morning_phoenix_burn',
    PHOENIX_ASH: 'morning_phoenix_ash',
    SNIPE_CITIZEN: 'morning_snipe_citizen',
    ABILITY_DISABLED: 'morning_ability_disabled',
    ASSASSIN_KILL: 'morning_assassin_kill',
    POLICEWOMAN_EXECUTION: 'morning_policewoman',
  };

  // تحميل خريطة الأصوات المخصّصة + استعادة تفضيل الكتم + فكّ قفل الصوت عند أول تفاعل ──
  useEffect(() => {
    loadSoundMap();
    try {
      // 🔊 كتمُ الجهاز القديم (leader-sound-on) صار «مصدر الصوت» — لا يُستعاد
    } catch {}
    // فكّ قفل التشغيل التلقائي (Autoplay) عند أول نقرة/لمسة — يُهيّئ السياق الصوتي المشترَك
    const unlock = () => {
      primeAudio();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock, { once: true } as any);
    window.addEventListener('keydown', unlock, { once: true } as any);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, []);

  // ── 🔊 الليدر «القائد» الحصري: يبثّ كل صوت يُشغّله محلياً إلى شاشات العرض ──
  // 🔴 موضعُه **قبل** أثر الخلفيّة عمداً: React ينفّذ الآثار بترتيب تعريفها في
  //    الدفعة الواحدة. وكان مُعرَّفاً بعده، فأوّلُ طورٍ تراه الغرفة (اللوبي) يُبَثّ
  //    والمرآةُ ما زالت `null` — فلا يصل صوتُ اللوبي إلى القاعة أبداً، ولا يُعاد
  //    لأنّ مفتاح الأثر (الطور) لم يتغيّر. وباقي الأطوار تعمل لأنّها تأتي لاحقاً،
  //    فيبدو العطلُ خاصّاً باللوبي وهو ترتيبُ آثارٍ لا شيءَ في اللوبي نفسه.
  // 🗺️ نسخةُ خريطة الأصوات: قرارُ «ملفٌّ أم صمت» أدناه يعتمد عليها، وقد تصل
  //    بعد أوّل طور (أو تتغيّر برفعِ ملفٍّ من اللوحة) — فيجب أن يُعاد الحساب.
  const [soundMapVersion, setSoundMapVersion] = useState(0);
  useEffect(() => onSoundMapReady(() => setSoundMapVersion(v => v + 1)), []);

  // ── 🔊 مصدر الصوت (2026-12-03 — نفس منطق البنجو): شاشة العرض أو جهاز الليدر ──
  //    «شاشة العرض» ⇒ هذا الجهاز صامت والقاعة تسمع من شاشة الصوت. «جوالي» ⇒ هذا الجهاز وحده.
  //    تنبيهات الليدر الخاصّة (playLocalSound) تبقى على جهازه دائماً — لا تمرّ بالقاعة أصلاً.
  const [soundRoute, setSoundRoute] = useState<{ src: 'display' | 'leader'; dev: string | null; displays: number; tvSeen: boolean; tvReady: boolean } | null>(null);
  const [localAudioReady, setLocalAudioReady] = useState(false);
  const soundSrc: 'display' | 'leader' = soundRoute?.src === 'leader' ? 'leader' : 'display';
  const soundSrcRef = useRef<'display' | 'leader'>('display');
  soundSrcRef.current = soundSrc;
  useEffect(() => {
    const roomId = gameState?.roomId;
    if (!roomId) { setSoundRoute(null); return; }
    const s = getSocket();
    const pull = () => { try { s.emit('room:sound-route-get', { roomId }, (r: any) => { if (r?.success && r.route) setSoundRoute(r.route); }); } catch { /* */ } };
    const onRoute = (r: any) => { if (r && (r.src === 'display' || r.src === 'leader')) setSoundRoute(r); };
    s.on('room:sound-route', onRoute);
    s.on('connect', pull);
    pull();
    const iv = setInterval(() => { pull(); setLocalAudioReady(isAudioReady()); }, 10000);
    return () => { s.off('room:sound-route', onRoute); s.off('connect', pull); clearInterval(iv); };
  }, [gameState?.roomId]);
  useEffect(() => {
    // ⚠️ leaderSoundOn يبقى true: أصوات المؤقّت والصافرة للقاعة مشروطةٌ به (لو أُطفئ لصمتت القاعة
    //    كلّما كان المصدر «شاشة العرض»)، وتنبيهات الليدر الخاصّة (playLocalSound) تبقى على جهازه.
    //    ما يُسمع على هذا الجهاز يحكمه setLocalMuted وحده.
    const leaderPlays = soundSrc === 'leader';
    setLocalMuted(!leaderPlays);
    if (leaderPlays) resumeLocalAmbient();
  }, [soundSrc]);
  const setSoundSrc = (src: 'display' | 'leader') => {
    const roomId = gameState?.roomId;
    if (!roomId) return;
    if (src === 'leader') { primeAudio(); setTimeout(() => setLocalAudioReady(isAudioReady()), 400); }
    setSoundRoute((r) => (r ? { ...r, src } : { src, dev: null, displays: 0, tvSeen: false, tvReady: false }));
    try { getSocket().emit('room:sound-route-set', { src }, (r: any) => { if (r?.route) setSoundRoute(r.route); }); } catch { /* */ }
  };
  const soundApi = {
    route: soundRoute,
    localReady: localAudioReady,
    setSrc: setSoundSrc,
    test: () => playGameSound('voting_complete'),
    hush: () => { stopOneShotSounds(); stopAmbientSound(); },
    unlock: () => { primeAudio(); resumeLocalAmbient(); setTimeout(() => setLocalAudioReady(isAudioReady()), 400); },
  };

  const [mirrorReady, setMirrorReady] = useState(false);
  useEffect(() => {
    const roomId = gameState?.roomId;
    if (!roomId) { setMirrorReady(false); return; }
    setSoundMirror((p) => {
      try { getSocket().emit('leader:sound-play', { roomId, fn: p.fn, args: p.args, vol: p.vol, to: p.to }); } catch {}
    });
    setMirrorReady(true);
    return () => { setSoundMirror(null); setMirrorReady(false); };
  }, [gameState?.roomId]);

  // ── 🔊 الصوت الخلفي (Ambient) يتبع مرحلة اللعبة محلياً على الليدر ──
  // يُدار محلياً (لا عبر المرآة) لأن الحلقة (loop) حالة مستمرّة تعتمد على مرحلة الليدر الموثوقة،
  // فلا تعلق أبداً حتى لو ضاعت أو تأخّرت إشارة إيقاف من العرض. المؤثّرات اللحظية تبقى عبر المرآة.
  const AMBIENT_BY_PHASE: Record<string, string> = {
    LOBBY: 'ambient_lobby', NIGHT: 'ambient_night', DAY_DISCUSSION: 'ambient_day',
    DAY_VOTING: 'ambient_voting', DAY_JUSTIFICATION: 'ambient_justification',
    DAY_ELIMINATION: 'ambient_elimination', MORNING_RECAP: 'ambient_morning',
  };
  // 🔇 طورٌ مفتاحُه بلا ملفّ ⇒ **صمت**. بلا استثناء.
  //
  // 🔴 كان يرث فراشَ الطور السابق دائماً، فبدا أنّ «الصوت لا يتوقّف»: موسيقى
  //    التصويت تُكمل فوق التبرير، وفراشُ الليل فوق ملخّص الصباح. واستثنيتُ
  //    الإقصاءَ أوّلاً كي لا تُترك أشدُّ لحظات النهار في صمت — فبقيت موسيقى
  //    التصويت تُكمل فوقه إلى الليل، وهي الشكوى نفسُها. القاعدةُ الآن واحدةٌ
  //    ومفهومة: **لكلّ طورٍ فراشُه أو صمتُه**. ومن أراد فراشاً للإقصاء يرفع
  //    `ambient_elimination` من لوحة الأصوات فيعمل فوراً بلا نشرةِ كود.
  const leaderAmbientKeyRef = useRef<string | null>(null);
  useEffect(() => {
    // 🔴 `mirrorReady` في التبعيّات لا زينة: أوّلُ تشغيلٍ يقع قبل تسجيل المرآة
    //    (ولو بترتيبٍ صحيح، فالغرفةُ قد تصل في دفعةٍ لاحقة) — فيُعاد البثُّ
    //    فورَ جهوزيّتها. و`roomId` معه: غرفةٌ جديدةٌ بالطور نفسِه تحتاج بثّاً جديداً.
    const phase = gameState?.phase as string | undefined;
    const key = phase ? AMBIENT_BY_PHASE[phase] : undefined;
    // ⚠️ الكتم لم يعد شرطاً هنا: إيقاف الخلفية كان يُبثّ للقاعة فيُسكتها معه.
    //    الخلفية تتبع الطور فقط، ومدير الصوت يكتمها محلياً إن أراد الليدر.
    if (!key) {
      if (leaderAmbientKeyRef.current) { stopAmbientSound(); leaderAmbientKeyRef.current = null; }
      return;
    }
    // 🔴 الحارسُ يحمل **الغرفةَ وجهوزيّةَ المرآة** مع المفتاح لا المفتاحَ وحده:
    //    بثٌّ وقع والمرآةُ `null` هو بثٌّ لم تسمعه القاعة، ولو حرسنا بالمفتاح
    //    وحده لمنع الحارسُ إعادتَه فورَ جهوزيّتها — فيبقى العطلُ كما هو ويبدو
    //    مُصلَحاً. وتبديلُ الغرفة كذلك: الطورُ نفسُه في غرفةٍ أخرى بثٌّ آخر.
    const guard = `${key}|${gameState?.roomId || ''}|${mirrorReady ? 1 : 0}|${soundMapVersion}`;
    if (leaderAmbientKeyRef.current !== guard) {
      if (hasCustomSound(key)) playAmbientSound(key);   // يوقف السابق داخلياً ثم يبدأ الجديد
      else stopAmbientSound();                           // لا ملفَّ لهذا الطور ⇒ صمت
      leaderAmbientKeyRef.current = guard;
    }
  }, [gameState?.phase, gameState?.roomId, mirrorReady, soundMapVersion]);

  // ── 🔇 تبديلُ الغرفة يُسكت ما بقي من الغرفة السابقة ──
  // 🔴 أغنيةُ الفوز تدوم دقائق، و`stopOneShotSounds` كانت تُنادى عند
  //    `game:phase-changed → LOBBY` وعند `game:restarted` وحدهما — وكلاهما لا
  //    يقع حين يترك الموجّه غرفةً وينشئ أخرى. فتتبعه الأغنيةُ إلى غرفةٍ لم
  //    تُلعب فيها لعبةٌ قطّ، ويسمع الحاضرون «فوزَ المواطنين» بلا فائز.
  const lastSoundRoomRef = useRef<string | null>(null);
  useEffect(() => {
    const rid = gameState?.roomId || null;
    if (lastSoundRoomRef.current && lastSoundRoomRef.current !== rid) {
      stopOneShotSounds();
      leaderAmbientKeyRef.current = null;   // الخلفيّةُ تُعاد للغرفة الجديدة
    }
    lastSoundRoomRef.current = rid;
  }, [gameState?.roomId]);
  // إيقاف الصوت الخلفي عند مغادرة صفحة الليدر
  useEffect(() => () => { stopAmbientSound(); }, []);

  // ── ⏱️ صوت مؤقّت جولة النقاش: تكّة بآخر 10 ثوانٍ + جرس عند الانتهاء (نُقل من شاشة العرض) ──
  const discussionPrevTimeRef = useRef<number>(-1);
  // 🔊 مؤقّت نغمة النصر المشتراة (تُعزف بعد صوت الفوز بقليل)
  const stingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** تنويه نغمة النصر — الشاشة تعزفها، والليدر يعرف فقط أنها عُزفت */
  const [stingNotice, setStingNotice] = useState<string | null>(null);
  // 🎂 حالة عيد الميلاد (زر القائد)
  const [showBirthday, setShowBirthday] = useState(false);
  const [bdayList, setBdayList] = useState<any[]>([]);
  const [bdaySelected, setBdaySelected] = useState<number[]>([]);
  const [bdayAmount, setBdayAmount] = useState(0);
  const [bdaySongReady, setBdaySongReady] = useState(false);
  const [bdayLoading, setBdayLoading] = useState(false);
  const [bdayBusy, setBdayBusy] = useState(false);
  const [bdayCelebrating, setBdayCelebrating] = useState(false);
  useEffect(() => {
    const ds: any = (gameState as any)?.discussionState;
    if (!ds || ds.status !== 'SPEAKING' || ds.startTime == null) { discussionPrevTimeRef.current = -1; return; }
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - ds.startTime) / 1000);
      const remaining = Math.max(0, ds.timeRemaining - elapsed);
      if (remaining !== discussionPrevTimeRef.current) {
        if (leaderSoundOnRef.current) {
          if (remaining <= 10 && remaining > 0) playGameSound('timer_tick');
          else if (remaining === 0 && discussionPrevTimeRef.current > 0) playGameSound('timer_buzzer');
        }
        discussionPrevTimeRef.current = remaining;
      }
    }, 100);
    return () => clearInterval(interval);
  }, [(gameState as any)?.discussionState]);

  // ── ⏱️ صوت مؤقّت التبرير: نفس النمط (نُقل من شاشة العرض) ──
  const justifPrevTimeRef = useRef<number>(-1);
  useEffect(() => {
    const jt: any = (gameState as any)?.justificationTimer;
    if (!jt || jt.startTime == null || gameState?.phase !== 'DAY_JUSTIFICATION') { justifPrevTimeRef.current = -1; return; }
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - jt.startTime) / 1000);
      const remaining = Math.max(0, jt.timeLimitSeconds - elapsed);
      if (remaining !== justifPrevTimeRef.current) {
        if (leaderSoundOnRef.current) {
          if (remaining <= 10 && remaining > 0) playGameSound('timer_tick');
          else if (remaining === 0 && justifPrevTimeRef.current > 0) playGameSound('timer_buzzer');
        }
        justifPrevTimeRef.current = remaining;
      }
      if (remaining === 0) clearInterval(interval);
    }, 100);
    return () => clearInterval(interval);
  }, [(gameState as any)?.justificationTimer, gameState?.phase]);


  // ── 🕵️ طابور تنبيهات «فتح قائمة التعرف على المافيا» (عرض تسلسلي بترقيم حيّ) ──
  const galleryAlertQueueRef = useRef<any[]>([]);
  const galleryAlertShowingRef = useRef(false);
  const galleryAlertPosRef = useRef(0); // موضع التنبيه المعروض حالياً (1-based؛ 0 = خامل)

  // ══════════════════════════════════════════════════
  // 🕵️ المراقبة (غياب/لقطة/تسجيل) — كلّ المنطق في طبقة AntiCheatWatch المشتركة:
  //    المزوّد هو **المستهلك الوحيد** لـleader:cheat-signal (التنبيه الفوري،
  //    الصوت، مخزن الحلقات، ومحرّك «خرجوا معاً»)، والزرّ الدائم في الرأسين.
  // ══════════════════════════════════════════════════

  // ── 🎁 سحب «اختيار رابح» (هدايا الفعالية) ──
  const [showLuckyDraw, setShowLuckyDraw] = useState(false);
  const [luckyCount, setLuckyCount] = useState(1);
  const [luckyWinners, setLuckyWinners] = useState<number[] | null>(null); // null = لم يُسحب بعد
  const [luckyRevealed, setLuckyRevealed] = useState(false);
  const [luckyBusy, setLuckyBusy] = useState(false);
  const [luckyExcludeWinners, setLuckyExcludeWinners] = useState(false); // استبعاد الرابحين السابقين في الغرفة
  const [luckyPoolMode, setLuckyPoolMode] = useState<'all' | 'alive'>('all'); // نطاق السحب أثناء اللعبة
  const [luckyHistory, setLuckyHistory] = useState<number[]>([]); // سجلّ رابحي الغرفة (لواجهة الاستبعاد)

  // ── 📊 ملخص نقاط اللعبة (نهاية اللعبة) + التعديل اليدوي لكل لاعب ──
  const [pointsModal, setPointsModal] = useState<any[] | null>(null); // null = مغلق
  const [pointsLoading, setPointsLoading] = useState(false);
  const [pointsExpanded, setPointsExpanded] = useState<number | null>(null); // matchPlayerId المفتوح
  const [pointsEdit, setPointsEdit] = useState<any | null>(null); // اللاعب الجاري تعديله
  const [editXp, setEditXp] = useState(0);
  const [editRr, setEditRr] = useState(0);
  const [editReason, setEditReason] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  // Session mode — عرض صفحة الغرفة (Session) بدل اللعبة
  const [inSession, setInSession] = useState(false);
  const [showSessionAddForm, setShowSessionAddForm] = useState(false);
  // noPhoto: null = لم يُسأل (الخادم يأخذ جواب حسابه وإلّا بلا تصوير)
  const [sessionAddForm, setSessionAddForm] = useState<{name: string; physicalId: string; phone: string; gender: string; noPhoto?: boolean | null}>({
    name: '', physicalId: '', phone: '', gender: 'MALE', noPhoto: null,
  });

  // ── حالة تعديل اسم اللاعب (Session View) ──
  const [sessionEditingId, setSessionEditingId] = useState<number | null>(null);
  const [sessionEditName, setSessionEditName] = useState('');
  const [sessionEditLoading, setSessionEditLoading] = useState(false);

  // ── 🪑 نقل/تبادل المقاعد — المنطق كلّه في طبقة SeatMove المشتركة (خاضع لقفل السرّ
  //    نفسه على الخادم). الصفحة تُركّب المزوّد فتستهلكه عبر SeatMoveConsumer.
  // 🔁 بعد أي إعادة ترقيم: أعِد المزامنة الكاملة من game:state-sync التالي بدل الدمج الجزئي
  const fullResyncPendingRef = useRef(false);
  // المرحلة الحالية في مرجع — يقرأها مستمع room:seats-remapped دون إعادة تسجيله كل مرحلة
  const phaseRef = useRef<string | undefined>(undefined);
  // 🌙 نهايةُ مهلة الليلة الواحدة بساعة هذا الجهاز — فراشُ «انتهى الاختيار» يُعزف عندها لا عند آخر إرسال
  const oneNightEndRef = useRef<number | null>(null);
  const oneNightAmbientRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { phaseRef.current = gameState?.phase; }, [gameState?.phase]);

  // ── مودال تعديل الأرقام (Renumber Modal) ──
  const [showRenumberModal, setShowRenumberModal] = useState(false);
  const [renumberMap, setRenumberMap] = useState<Record<number, number>>({});
  // 🔎 بحثٌ في قوائم اللاعبين الطويلة (٢٠+): البحث البصريّ كان يكلّف ثوانٍ لكلّ إجراء
  const [rosterSearch, setRosterSearch] = useState('');
  const [renumberLoading, setRenumberLoading] = useState(false);
  const [renumberError, setRenumberError] = useState('');

  // 🔒 فتح مموّه للأدوات الحسّاسة (تعديل الأرقام/الأسماء) — ضغطة مطوّلة على رمز الغرفة تكشف حقلاً صغيراً
  const [knockOpen, setKnockOpen] = useState(false);
  const [knockCode, setKnockCode] = useState('');
  const [toolsUnlocked, setToolsUnlocked] = useState(false);
  const knockTimerRef = useRef<any>(null);
  // 🔄 تحديث مقاعد الغرفة من القالب المُعدّل
  const [resyncBusy, setResyncBusy] = useState(false);
  const [resyncReport, setResyncReport] = useState<{ conflicts: string[]; capacityWarning?: string; pinned: number } | null>(null);
  const [templateChanged, setTemplateChanged] = useState(false);
  const startKnock = () => { if (knockTimerRef.current) clearTimeout(knockTimerRef.current); knockTimerRef.current = setTimeout(() => setKnockOpen(true), 2500); };
  const cancelKnock = () => { if (knockTimerRef.current) { clearTimeout(knockTimerRef.current); knockTimerRef.current = null; } };
  const submitKnock = async () => {
    try {
      const r: any = await emit('leader:tools-ping', { code: knockCode });
      if (r?.ok) { setToolsUnlocked(true); setKnockOpen(false); setKnockCode(''); }
      else { setKnockCode(''); } // فشل صامت — لا تلميح
    } catch { setKnockCode(''); }
  };

  // 🔄 تحديث مقاعد الغرفة من القالب المُعدّل (دمج آمن على الخادم + تقرير تعارضات)
  async function doResyncTemplate() {
    if (!gameState?.roomId) return;
    setResyncBusy(true);
    try {
      const r: any = await emit('room:resync-template', { roomId: gameState.roomId });
      if (r?.success) {
        setResyncReport({ conflicts: r.conflicts || [], capacityWarning: r.capacityWarning, pinned: r.pinned || 0 });
        setTemplateChanged(false);
      } else {
        setError(r?.error || 'تعذّر تحديث القالب');
      }
    } catch (e: any) { setError(e.message); }
    finally { setResyncBusy(false); }
  }
  const adminEntryProcessed = useRef(false);

  // ── Auth Check ──
  useEffect(() => {
    const token = localStorage.getItem('leader_token');
    if (!token) {
      router.push('/leader/login');
      return;
    }
    fetch('/api/leader/verify', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(res => res.json())
      .then(data => {
        if (data.valid) {
          setIsAuthenticated(true);
          setLeaderName(data.displayName);
          if (data.roomOnly) { setRoomOnly(true); setGameName(g => g || 'فعالية خاصة'); }
        } else {
          localStorage.removeItem('leader_token');
          router.push('/leader/login');
        }
      })
      .catch(() => router.push('/leader/login'))
      .finally(() => setCheckingAuth(false));
  }, [router]);

  // ── حفظ الغرفة النشطة في sessionStorage ──
  useEffect(() => {
    if (gameState?.roomId) {
      sessionStorage.setItem('leader_active_room', gameState.roomId);
    }
  }, [gameState?.roomId]);

  // ── إعادة الاتصال التلقائي بالغرفة بعد تحديث الصفحة ──
  useEffect(() => {
    if (!isAuthenticated || !isConnected) return;
    // إذا عندنا gameState أصلاً → ما نحتاج نعيد
    if (gameState) return;

    // إذا كان هناك دخول مقصود لغرفة جديدة من الداش بورد، نتجاهل الغرفة السابقة
    if (sessionStorage.getItem('leader_room_entry')) {
      sessionStorage.removeItem('leader_active_room');
      return;
    }

    const savedRoomId = sessionStorage.getItem('leader_active_room');
    if (!savedRoomId) return;

    (async () => {
      try {
        const res = await fetch(`/api/leader/state/${savedRoomId}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` }
        });
        const data = await res.json();

        if (data.success) {
          const phase = data.state.phase;
          setGameState({
            roomId: savedRoomId,
            roomCode: data.state.roomCode || '',
            phase,
            config: data.state.config || { gameName: '', maxPlayers: 10, displayPin: '' },
            players: data.state.players || [],
            rolesPool: data.state.rolesPool || [],
            votingState: data.state.votingState,
            discussionState: data.state.discussionState,
            justificationData: data.state.justificationData,
            pendingResolution: data.state.pendingResolution,
            round: data.state.round,
            winner: data.state.winner,
            sessionId: data.state.sessionId,
            // استعادة خطوة الليل المحفوظة في Redis (حل مشكلة AWAITING NIGHT DATA عند reload)
            nightStep: data.state.currentNightStep || null,
            nightComplete: data.state.nightComplete || false,
            morningEvents: data.state.morningEvents || [],
            pendingWinner: data.state.pendingWinner || null,
            assassinState: data.state.assassinState || null,
            assassinRivals: data.state.assassinRivals || null,   // 🔪🔪 السفّاحون المتنافسون
            pendingBomb: data.state.pendingBomb || null,
            // 🜂 لعنةُ الرماد — تصمد لتحديث الصفحة كالقنبلة
            pendingAshCurse: data.state.pendingAshCurse || null,
            // 📐 مقاعد القالب — لإظهار «المقاعد المثبّتة من القالب» في الغرفة الفارغة عند الدخول/التحديث
            pinnedSeats: data.state.pinnedSeats || [],
            reservedTailSeats: data.state.reservedTailSeats || 0,
            seatLocks: data.state.seatLocks ?? undefined,   // 🔒 إغلاق المقاعد
            cardQueue: (data.state as any).cardQueue ?? undefined,
            sheriffChecked: (data.state as any).sheriffChecked ?? undefined,
            cardLog: (data.state as any).cardLog ?? undefined,
            dealPins: (data.state as any).dealPins ?? undefined,
            lateEntryLog: (data.state as any).lateEntryLog ?? undefined,
            reviewCardAt: (data.state as any).reviewCardAt ?? undefined,   // 🃏🚪 أداة الكروت والدخول المتأخّر
            doors: data.state.doors || [],
            doorSeats: data.state.doorSeats || [],
            luckyDrawHistory: data.state.luckyDrawHistory || [], // 🎁 رابحو الغرفة (لواجهة الاستبعاد)
          });

          if (phase === 'LOBBY') {
            setInSession(true);
          } else {
            setInSession(false);
          }

          // إعادة الانضمام للغرفة عبر Socket
          const socket = (await import('@/lib/socket')).getSocket();
          socket.emit('room:rejoin-leader', { roomId: savedRoomId });
          // 🌙 استئناف طابور الليل دون تصفير (يعيد الخطوة الحالية من الخادم)
          if (phase === 'NIGHT') socket.emit('night:resume', { roomId: savedRoomId });
          console.log(`♻️ Leader auto-rejoined room: ${savedRoomId}`);
        } else {
          // الغرفة مش موجودة → مسح
          sessionStorage.removeItem('leader_active_room');
        }
      } catch {
        sessionStorage.removeItem('leader_active_room');
      }
    })();
  }, [isAuthenticated, isConnected]);

  // ── Fetch active games via REST ──
  const fetchActiveGames = async () => {
    setLoadingGames(true);
    try {
      // 🔐 بالرمز: حساب «فعالية خاصة» يرى غرفه وحدها، والغرف الخاصّة لا تظهر بلا رمز موظّف
      const res = await fetch('/api/game/leader-rooms', { headers: { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` } });
      const data = await res.json();
      if (data.success) {
        setActiveGames(data.rooms || []);
      }
    } catch (err) {
      console.error('Failed to fetch games:', err);
    } finally {
      setLoadingGames(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      fetchActiveGames();
      fetchHistory();
      // جلب الأنشطة المتاحة للربط — تحتاج مصادقة ليدر، وتقبل الشكل القديم (مصفوفة) والجديد
      const leaderAuth = { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` };
      fetch('/api/activities/available', { headers: leaderAuth })
        .then(res => res.json())
        .then(data => {
          const rows = Array.isArray(data) ? data : (Array.isArray(data?.activities) ? data.activities : []);
          setAvailableActivities(rows);
        })
        .catch(() => {});
      // 🏙️ الأماكن — لغرفةٍ بلا نشاط يختار الليدر المكان فتُحتسب لمدينته
      fetch('/api/locations', { headers: leaderAuth })
        .then(res => res.json())
        .then(raw => {
          const rows = Array.isArray(raw) ? raw : (Array.isArray(raw?.locations) ? raw.locations : []);
          setAvailableLocations(rows.filter((l: any) => l && l.isActive !== false));
        })
        .catch(() => {});
      // 🗓️ الموسم النشط — لختم «ستُحتسب لتصنيف {المدينة} — {الموسم}»
      fetch('/api/seasons/public/active')
        .then(res => res.json())
        .then(d => { if (d?.success && d.season?.name) setActiveSeasonName(d.season.name); })
        .catch(() => {});

      // ── دخول تلقائي من واجهة الإدارة ──
      // الغرفة المنشأة من الأدمن هي سجل DB فقط — نحتاج إنشاء WebSocket room
      // مهم: لا نحذف البيانات من sessionStorage حتى ننجح في إنشاء الغرفة
      try {
        const entry = sessionStorage.getItem('leader_room_entry');
        if (entry) {
          const roomData = JSON.parse(entry);
          if (roomData.sessionName && isConnected && !adminEntryProcessed.current) {
            // Socket جاهز + لم نعالج بعد → ننشئ الغرفة
            adminEntryProcessed.current = true;
            console.log('🎮 Auto-creating WebSocket room from admin:', roomData.sessionName);
            sessionStorage.removeItem('leader_room_entry'); // نحذف فقط لأن السوكت متصل
            
            const doCreate = async () => {
              try {
                const response = await emit('room:create', {
                  gameName: roomData.sessionName,
                  maxPlayers: roomData.maxPlayers || 10,
                  maxJustifications: 2,
                  maxPenalties: roomData.maxPenalties || 3,
                  penaltyScope: roomData.penaltyScope || 'room',
                  displayPin: roomData.displayPin || undefined,
                  activityId: roomData.activityId || undefined,
                  existingSessionId: roomData.sessionId || undefined,
                  sessionCode: roomData.sessionCode || undefined, // توحيد الكود مع DB
                });

                // ── بدلاً من تثبيت قيم مبدئية، نجلب الحالة الكاملة (لأن الغرفة قد تكون موجودة وبها لاعبين) ──
                const resState = await fetch(`/api/leader/state/${response.roomId}`, {
                  headers: { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` }
                });
                const stateData = await resState.json();

                if (stateData.success) {
                  const st = stateData.state;
                  setGameState({
                    roomId: response.roomId,
                    roomCode: st.roomCode || '',
                    phase: st.phase,
                    config: st.config || { gameName: '', maxPlayers: 10, displayPin: '' },
                    players: st.players || [],
                    rolesPool: st.rolesPool || [],
                    votingState: st.votingState,
                    discussionState: st.discussionState,
                    justificationData: st.justificationData,
                    pendingResolution: st.pendingResolution,
                    round: st.round,
                    winner: st.winner,
                    sessionId: st.sessionId,
                    activityId: st.activityId || roomData.activityId || undefined,
                    // 🏙️ المكان والمدينة والموسم من حالة الخادم
                    locationId: st.locationId ?? undefined,
                    locationName: st.locationName ?? undefined,
                    cityId: st.cityId ?? undefined,
                    cityName: st.cityName ?? undefined,
                    seasonName: st.seasonName ?? undefined,
                    counted: typeof st.counted === 'boolean' ? st.counted : undefined,
                    // استعادة خطوة الليل المحفوظة
                    nightStep: st.currentNightStep || null,
                    nightComplete: st.nightComplete || false,
                    pendingBomb: st.pendingBomb || null,
                    // 📐 مقاعد القالب — لإظهار «المقاعد المثبّتة من القالب» فور إنشاء الغرفة
                    pinnedSeats: st.pinnedSeats || [],
                    reservedTailSeats: st.reservedTailSeats || 0,
                    seatLocks: st.seatLocks ?? undefined,   // 🔒 إغلاق المقاعد
                    cardQueue: (st as any).cardQueue ?? undefined,
                    sheriffChecked: (st as any).sheriffChecked ?? undefined,
                    cardLog: (st as any).cardLog ?? undefined,
                    dealPins: (st as any).dealPins ?? undefined,
                    lateEntryLog: (st as any).lateEntryLog ?? undefined,
                    reviewCardAt: (st as any).reviewCardAt ?? undefined,
                    doors: st.doors || [],
                    doorSeats: st.doorSeats || [],
                  });
                  if (st.phase === 'LOBBY' || st.phase === 'GAME_OVER') {
                    setInSession(true);
                  } else {
                    setInSession(false);
                  }
                } else {
                  // Fallback (لا يفترض أن يحدث)
                  setGameState({
                    roomId: response.roomId,
                    roomCode: response.roomCode,
                    phase: 'LOBBY',
                    config: {
                      gameName: response.gameName || roomData.sessionName,
                      maxPlayers: response.maxPlayers || roomData.maxPlayers || 10,
                      displayPin: response.displayPin || '',
                    },
                    players: [],
                    rolesPool: [],
                    sessionId: response.sessionId,
                    activityId: roomData.activityId || undefined,
                  });
                  setInSession(true);
                }
                fetchActiveGames();
                console.log('✅ Room created from admin entry:', response.roomCode);
              } catch (err: any) {
                setError('فشل إنشاء الغرفة: ' + (err.message || 'خطأ غير متوقع'));
              }
            };
            doCreate();
          }
          // إذا isConnected = false → ما نحذف البيانات ← الـ effect يعيد التشغيل لما isConnected يتغير
        }
      } catch { }
    }
  }, [isAuthenticated, isConnected]);

  // ── Fetch closed sessions (rooms) via REST ──
  const fetchHistory = async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch('/api/game/closed-sessions', { headers: { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` } });
      const data = await res.json();
      if (data.success) {
        setClosedSessions(data.sessions || []);
      }
    } catch (err) {
      console.error('Failed to fetch closed sessions:', err);
    } finally {
      setLoadingHistory(false);
    }
  };

  // ── Fetch match details ──
  const handleViewMatch = async (matchId: number) => {
    try {
      const res = await fetch(`/api/game/history/${matchId}`);
      const data = await res.json();
      if (data.success) {
        setSelectedMatch(data.match);
      }
    } catch (err) {
      console.error('Failed to fetch match details:', err);
    }
  };

  // ── Listen for player joins and Day events ──
  useEffect(() => {
    if (!gameState) return;
    
    // Player joined
    const offPlayerJoined = on('room:player-joined', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        const existingIdx = prev.players.findIndex((p: any) => p.physicalId === data.physicalId);
        if (existingIdx >= 0) {
          // تحديث بيانات اللاعب الموجود (الاسم، الجنس، الصورة، إلخ)
          const updatedPlayers = [...prev.players];
          updatedPlayers[existingIdx] = {
            ...updatedPlayers[existingIdx],
            name: data.name || updatedPlayers[existingIdx].name,
            gender: data.gender || updatedPlayers[existingIdx].gender,
            avatarUrl: data.avatarUrl || updatedPlayers[existingIdx].avatarUrl,
          };
          return { ...prev, players: updatedPlayers };
        }
        return {
          ...prev,
          players: [...prev.players, {
            physicalId: data.physicalId,
            name: data.name,
            gender: data.gender || 'MALE',
            isAlive: true,
            avatarUrl: data.avatarUrl || null,
          }].sort((a: any, b: any) => a.physicalId - b.physicalId),
        };
      });
    });

    if (!gameState?.roomId) return;

    // إعادة المصادقة كـ ليدر في حال انقطع الاتصال وعاد (Cloudflare / Network Drops)
    const offConnect = on('connect', async () => {
      console.log('🔄 Socket Reconnected! Automatically re-joining as leader for room:', gameState.roomId);
      emit('room:rejoin-leader', { roomId: gameState.roomId });
      // جلب الحالة الكاملة بعد إعادة الاتصال
      try {
        const res = await fetch(`/api/leader/state/${gameState.roomId}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` }
        });
        const resData = await res.json();
        if (resData.success) {
          const st = resData.state;
          setGameState(prev => prev ? {
            ...prev,
            ...st,
            // استعادة خطوة الليل المحفوظة في Redis (حل مشكلة AWAITING NIGHT DATA)
            nightStep: st.currentNightStep || prev.nightStep || null,
            nightComplete: st.nightComplete || false,
          } : st);
          // 🌙 استئناف طابور الليل دون تصفير (يعيد إرسال الخطوة الحالية من الخادم)
          if (st.phase === 'NIGHT') emit('night:resume', { roomId: gameState.roomId });
        }
      } catch {}
    });

    // ── STATE-SYNC: تحديث فوري للحالة (renumber, etc.) ──
    const offStateSync = on('game:state-sync', (state: any) => {
      if (!state?.players) return;
      console.log('📡 Leader: game:state-sync received');
      // 🪑 بعد إعادة ترقيم المقاعد: دمجٌ كامل — كل مصفوفة مفهرسة بالمقاعد (تصويت/ليل/
      //    نقاش/تبرير/العمدة/التوائم/الملخّص) تُعاد اشتقاقها من الخادم لا من الذاكرة.
      const fullResync = fullResyncPendingRef.current;
      fullResyncPendingRef.current = false;
      setGameState(prev => prev ? {
        ...prev,
        ...(fullResync ? state : {}),
        players: state.players,
        phase: state.phase || prev.phase,
        assassinState: state.assassinState || prev.assassinState,
        assassinRivals: state.assassinRivals || (state.assassinState ? null : prev.assassinRivals),
        // 📐 مقاعد القالب + السعة — لتحديث «المقاعد المثبّتة» فوراً عند إعادة المزامنة من القالب
        config: state.config ? { ...prev.config, ...state.config } : prev.config,
        pinnedSeats: state.pinnedSeats ?? prev.pinnedSeats,
        reservedTailSeats: state.reservedTailSeats ?? prev.reservedTailSeats,
        // 🔒 إغلاق المقاعد — الحالة الكاملة تحمله دائماً؛ غيابه = بثٌّ لا يحمله فيبقى المعروف
        seatLocks: state.seatLocks ?? (prev as any).seatLocks,
        cardQueue: state.cardQueue ?? (prev as any).cardQueue,
        sheriffChecked: state.sheriffChecked ?? (prev as any).sheriffChecked,
        cardLog: state.cardLog ?? (prev as any).cardLog,
        dealPins: state.dealPins ?? (prev as any).dealPins,
        lateEntryLog: state.lateEntryLog ?? (prev as any).lateEntryLog,
        reviewCardAt: state.reviewCardAt ?? (prev as any).reviewCardAt,
        doors: state.doors ?? prev.doors,
        doorSeats: state.doorSeats ?? prev.doorSeats,
        // ⚠️ nightStep عند الليدر = currentNightStep (الطابور اليدوي) حصراً. حالة الخادم
        //    تحمل nightStep بشكل مختلف في الوضع الآلي، وnight:resume يعيد بناءه.
        ...(fullResync ? { nightStep: state.currentNightStep ?? prev.nightStep ?? null } : {}),
      } : prev);
    });

    // ── 🪑 إعادة ترقيم المقاعد (نقل/تبادل): امحُ ← اسأل ← أعد الاشتقاق ──
    //    كل ما تحمله هذه الشاشة مفهرساً بالمقاعد صار خاطئاً، حتى لو لم يُنقل أحد من كروتها.
    const offSeatsRemapped = on('room:seats-remapped', () => {
      fullResyncPendingRef.current = true;                 // ⬅️ يجعل state-sync التالي دمجاً كاملاً
      // 1) امحُ اختيارات/نوافذ الليدر المفهرسة بالمقاعد
      setShowAdminEliminate(false);
      setShowAdminRename(false);
      setAdminRenameTarget(null);
      setAdminRevealData(null);
      setSessionEditingId(null);
      setSessionEditName('');
      setShowRenumberModal(false);
      setRenumberMap({});
      setRenumberError('');
      setPendingNewGameAction(null);
      setExcludedPlayers([]);
      setShowExcludeUI(false);
      setAutoNightStep(null);
      setAutoNightProgress(null);
      setAutoNightApproval(null);
      setShowLuckyDraw(false);          // الرابحون والسجلّ أرقام مقاعد — تُقرأ من جديد عند الفتح
      setLuckyWinners(null);
      setLuckyRevealed(false);
      setLuckyHistory([]);
      setMafiaChatMessages([]);
      // 2) اسأل الخادم: سجلّ الدردشة أُعيد ترقيمه، وخطوة الليل تُستأنف بالأرقام الجديدة
      const rid = gameState.roomId;
      if (showMafiaChatModalRef.current) {
        emit('leader:mafia-chat-history', { roomId: rid })
          .then((r: any) => { if (r?.success) setMafiaChatMessages(r.messages || []); })
          .catch(() => { /* غير حاجب */ });
      }
      if (phaseRef.current === 'NIGHT') {
        emit('night:resume', { roomId: rid }).catch(() => { /* غير حاجب */ });
      }
    });

    // 🔔 القالب المرتبط بالفعالية تغيّر — نُظهر تنبيهاً على زر «تحديث المقاعد من القالب»
    const offTemplateChanged = on('room:template-changed', () => setTemplateChanged(true));

    // Phase changed
    const offPhaseChanged = on('game:phase-changed', async (data: any) => {
      // 🔊 كلُّ انتقالٍ يُسكت ما بقي من الطور السابق — لا نغمةَ إقصاءٍ تُكمل صداها
      //    فوق افتتاحيّة الليل. يُستثنى انتهاءُ اللعبة: نغمةُ الفوز تبدأ هناك.
      if (data.phase !== 'GAME_OVER') stopOneShotSounds();
      // 🔊 صوت افتتاحية المرحلة (الليدر هو المصدر) — الخلفية تُدار بأثر gameState.phase
      const sting = PHASE_STING[data.phase as string];
      if (sting) localSound(() => playGameSound(sting));
      // للمراحل الليلية: لا نجلب من API — Socket يتكفل بالبيانات
      if (data.phase === 'NIGHT' || data.phase === 'MORNING_RECAP') {
        // تنظيف حالة الليل عند الانتقال لملخص الصباح
        if (data.phase === 'MORNING_RECAP') {
          setAutoNightStep(null);
          setAutoNightProgress(null);
        }
        setGameState(prev => prev ? {
          ...prev,
          phase: data.phase,
          justificationData: undefined,
          pendingResolution: undefined,
          revealedData: undefined,
          nightComplete: false,
          policewomanChoice: undefined, // تصفير عند كل ليل جديد — تمنع ظهور الشرطية أثناء الليل
        } : prev);
        return;
      }

      // ✅ أولاً: استخدام الحالة المرفقة مع الحدث (أسرع)
      if (data.state) {
        // الأولوية لـ data.phase على data.state.phase (حماية من phase قديم)
        setGameState(prev => prev ? { ...prev, ...data.state, phase: data.phase } : { ...data.state, phase: data.phase });
        // تهيئة مؤقت اللعبة إن وجد
        if (data.state.gameTimer && !data.state.gameTimer.expired) {
          setGameTimerData(data.state.gameTimer);
        }
        return;
      }

      // Fallback: جلب من REST
      try {
        const res = await fetch(`/api/leader/state/${gameState.roomId}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` }
        });
        const resData = await res.json();
        if (resData.success) {
          setGameState(prev => prev ? { ...prev, ...resData.state } : resData.state);
        } else {
          setGameState(prev => prev ? { ...prev, phase: data.phase } : prev);
        }
      } catch (err) {
        setGameState(prev => prev ? { ...prev, phase: data.phase } : prev);
      }
    });

    // Player kicked
    const offPlayerKicked = on('room:player-kicked', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          players: prev.players.filter(p => p.physicalId !== data.physicalId),
        };
      });
    });

    // Deals created
    const offDealCreated = on('day:deal-created', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          votingState: {
            ...prev.votingState,
            deals: data.deals,
          } as VotingState,
        };
      });
    });

    // Deals removed
    const offDealRemoved = on('day:deal-removed', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          votingState: {
            ...prev.votingState,
            deals: data.deals,
          } as VotingState,
        };
      });
    });

    // Voting started
    const offVotingStarted = on('day:voting-started', (data: any) => {
      lastVoteCountRef.current = 0;   // تصفير عدّاد صوت التصويت لجولة جديدة
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          phase: 'DAY_VOTING',
          votingState: {
            ...prev.votingState,
            candidates: data.candidates,
            hiddenPlayersFromVoting: data.hiddenPlayers || [],
            totalVotesCast: 0,
            tieBreakerLevel: data.tieBreakerLevel || 0,
            playerVotes: data.playerVotes || {},
            leaderProxyVotes: {}, // تصفير أصوات الوكالة عند إعادة التصويت
            // 🎩 علمُ «بأمر العمدة» من الحمولة نفسها — كان يُورَث من الجولة السابقة بالنشر
            mayorRevote: !!data.mayorRevote,
          } as VotingState,
          // تنظيف بيانات التبرير عند إعادة التصويت (Revote)
          justificationData: undefined,
          pendingResolution: undefined,
          withdrawalState: undefined,   // سحبُ الجولة السابقة لا يعيش في جولةٍ جديدة
        };
      });
    });

    // Vote Update
    const offVoteUpdate = on('day:vote-update', (data: any) => {
      // 🔊 كل day:vote-update من السيرفر هو فعل تصويت حقيقي (لا يُبثّ إلا عند تغيّر فعلي):
      // زيادة المجموع = صوت جديد → vote_cast · ثبات المجموع = تغيير صوت → vote_shift
      // نقصان = أول صوت بجولة إعادة (تعادل) → vote_cast
      if (typeof data.totalVotesCast === 'number') {
        const prev = lastVoteCountRef.current;
        localSound(() => playGameSound(data.totalVotesCast === prev ? 'vote_shift' : 'vote_cast'));
        lastVoteCountRef.current = data.totalVotesCast;
      }
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          votingState: {
            ...prev.votingState,
            candidates: data.candidates,
            totalVotesCast: data.totalVotesCast,
            playerVotes: data.playerVotes || prev.votingState?.playerVotes || {},
            leaderProxyVotes: data.leaderProxyVotes !== undefined ? data.leaderProxyVotes : (prev.votingState?.leaderProxyVotes || {}),
          } as VotingState,
        };
      });
    });

    // Justification Started
    const offJustificationStarted = on('day:justification-started', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          phase: 'DAY_JUSTIFICATION',
          justificationData: data,
        } as any;
      });
    });

    // Justification Timer Started
    // ⏱️ القمرة تقرأ justificationData.timer (كما يحفظه الخادم) — كان البثّ يُحفظ في
    //    justificationTimer وحده، فبقي عدّاد التبرير واقفاً حتى تحديث الصفحة (2026-11-07).
    const offJustTimerStarted = on('day:justification-timer-started', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        const jd = (prev as any).justificationData;
        return {
          ...prev,
          justificationTimer: data,
          ...(jd ? { justificationData: { ...jd, timer: data, timerFinished: false } } : {}),
        } as any;
      });
    });
    const offJustTimerStopped = on('day:justification-timer-stopped', () => {
      setGameState(prev => {
        if (!prev) return prev;
        const jd = (prev as any).justificationData;
        return {
          ...prev,
          justificationTimer: null,
          ...(jd ? { justificationData: { ...jd, timer: null, timerFinished: true } } : {}),
        } as any;
      });
    });

    // Elimination Pending
    const offEliminationPending = on('day:elimination-pending', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          phase: 'DAY_ELIMINATION',
          pendingResolution: data,
          pendingBomb: data.pendingBomb || null,
        } as any;
      });
    });

    // 🜂 نافذةُ لعنة الرماد — تصل للموجّه وحده (لا لشاشة العرض ولا للاعبين)
    const offAshWindow = on('day:ash-curse-window', (data: any) => {
      setGameState(prev => prev ? ({ ...prev, pendingAshCurse: data }) as any : prev);
    });
    const offAshClosed = on('day:ash-curse-closed', () => {
      setGameState(prev => prev ? ({ ...prev, pendingAshCurse: null }) as any : prev);
    });
    const offAshResult = on('day:ash-curse-result', (data: any) => {
      // 🜂 حدثُ نهارٍ لا يمرّ بملخّص الصباح، فلا تبلغه خريطةُ أصوات الصباح.
      //    وهو خروجٌ حقيقيّ يستحقّ نغمتَه كأيّ إقصاء.
      localSound(() => playEventSound('morning_phoenix_ash', 2500));
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          players: prev.players.map((p: any) =>
            p.physicalId === data.targetPhysicalId ? { ...p, isAlive: false } : p),
          pendingAshCurse: null,
          pendingWinner: data.winResult !== 'GAME_CONTINUES'
            ? (data.winResult === 'MAFIA_WIN' ? 'MAFIA' : data.winResult === 'ASSASSIN_WIN' ? 'ASSASSIN' : 'CITIZEN')
            : (prev as any).pendingWinner || null,
        } as any;
      });
    });

    // 💣 نتيجة القنبلة — بعد قرار الليدر
    const offBombResult = on('day:bomb-result', (data: any) => {
      // 💣 لا صوتَ هنا: النتيجةُ تصل الموجّهَ لحظةَ قراره، **قبل** «كشف الأدوار» — والانفجارُ
      //    من هنا كان يُبثّ للقاعة فيفضح أنّ المُقصى شيخُ المافيا قبل قلب كرته. يُعزف الآن مع
      //    مشهد القنبلة على شاشة العرض (playCeremonySound('bomb')).
      setGameState(prev => {
        if (!prev) return prev;
        const updatedPlayers = prev.players.map((p: any) => {
          if (data.bombEliminated?.includes(p.physicalId)) {
            return { ...p, isAlive: false };
          }
          return p;
        });
        return {
          ...prev,
          players: updatedPlayers,
          pendingBomb: null,
          pendingWinner: data.winResult !== 'GAME_CONTINUES'
            ? (data.winResult === 'MAFIA_WIN' ? 'MAFIA' : data.winResult === 'ASSASSIN_WIN' ? 'ASSASSIN' : 'CITIZEN')
            : (prev as any).pendingWinner || null,
        } as any;
      });
    });

    // Elimination Revealed — بعد كشف الهوية
    const offEliminationRevealed = on('day:elimination-revealed', (data: any) => {
      // 🔊 صوت الإقصاء حسب الدور المكشوف (محلياً إن لم تكن شاشة عرض تبثّ)
      const rr = data.revealedRoles;
      let role: string | null = null;
      if (Array.isArray(rr)) role = (rr[0]?.role ?? rr[0]) || null;
      else if (rr && typeof rr === 'object') { const v = Object.values(rr)[0] as any; role = (v?.role ?? v) || null; }
      localSound(() => playEliminationSound(role));
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          phase: 'DAY_REVEALED',
          revealedData: data,
          pendingWinner: data.pendingWinner || (prev as any).pendingWinner || null,
        } as any;
      });
    });

    // Discussion Update
    const offDiscussionUpdate = on('day:discussion-updated', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          discussionState: data.discussionState,
        } as any;
      });
    });

    const offGameClosed = on('game:closed', () => {
      setGameState(null);
    });

    const offGameKicked = on('game:kicked', (data: any) => {
      console.warn('🚪 Game kicked/closed:', data.reason);
      sessionStorage.removeItem('leader_active_room');
      sessionStorage.removeItem('leader_room_entry');
      setGameState(null);
      setInSession(false);
      fetchActiveGames();
      fetchHistory();
      alert(data.reason || 'تم إغلاق الغرفة');
    });

    const offRoomDeleted = on('game:room-deleted', () => {
      setGameState(null);
      setInSession(false);
    });

    // ── Night Listeners ──
    const offNightStep = on('night:queue-step', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          phase: 'NIGHT',
          nightStep: data,
          nightComplete: false,
        } as any;
      });
    });

    const offNightComplete = on('night:queue-complete', () => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          nightStep: null,
          nightComplete: true,
        } as any;
      });
    });

    // 🔁 الليل أُعيد إلى أوّله (night:restart) — تُمحى خطوة الطابور محلّيّاً: state-sync يُبقي
    //    الخطوة السابقة عمداً، فبلا هذا تبقى شاشة الطابور معروضةً على طابورٍ لم يعد موجوداً.
    const offNightRestarted = on('night:restarted', () => {
      setGameState(prev => prev ? ({ ...prev, nightStep: null, nightComplete: false } as any) : prev);
      setOneNight(null);
      setOneNightProgress(null);
      setOneNightReview(null);
    });

    // 🤝 لاعبٌ يطلب إلغاء ديله — لا يُحذف إلّا بتأكيد الليدر (قرار المالك 2026-11-17).
    //    النافذة في الصفحة لا في واجهةٍ بعينها: تظهر فوق القمرة والقديمة معاً.
    const offDealRemoveReq = on('day:deal-remove-request', async (d: any) => {
      if (!d?.dealId || !d?.roomId) return;
      const esc = (v: any) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
      const ok = await swalConfirm(
        `<b>#${esc(d.initiatorPhysicalId)} ${esc(d.initiatorName)}</b> يطلب إلغاء ديله على <b>#${esc(d.targetPhysicalId)} ${esc(d.targetName)}</b>.<br/><br/>بعد الإلغاء لا يستطيع تسجيل ديلٍ آخر في هذه الجولة ولا التي تليها.`,
        { title: '🤝 طلب إلغاء ديل', confirmText: 'نعم — ألغِ الديل', cancelText: 'لا — أبقِه' });
      if (!ok) return;
      try {
        const r = await emit('day:remove-deal', { roomId: d.roomId, dealId: d.dealId });
        if (r && r.success === false) setError(r.error || 'تعذّر إلغاء الديل');
      } catch (e: any) { setError(e?.message || 'تعذّر إلغاء الديل'); }
    });

    const offMorningRecap = on('night:morning-recap', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          phase: 'MORNING_RECAP',
          morningEvents: data.events,
          pendingWinner: data.pendingWinner || null,
          // تحديث اللاعبين بحالة isAlive الجديدة بعد الإقصاء الليلي
          players: data.players && data.players.length > 0
            ? data.players
            : prev.players,
        } as any;
      });
    });

    const offSheriffResult = on('night:sheriff-result', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          sheriffResult: data,
        } as any;
      });
    });

    // ── Auto Night Mode: تقدم الإجراءات ──
    const offAutoProgress = on('night:auto-progress', (data: { total: number; submitted: number; missingPlayers?: any[]; choices?: any[] }) => {
      setAutoNightProgress(data);
    });
    const offAutoStarted = on('night:auto-started', (data: { totalAlive: number }) => {
      console.log('🌙 [Leader] night:auto-started received', data);
      setAutoNightProgress({ total: data.totalAlive, submitted: 0 });
      setAutoNightStep(null);
      setAutoNightApproval(null);
    });
    // الخطوة جاهزة — تنتظر الليدر
    const offAutoStepReady = on('night:auto-step-ready', (data: any) => {
      console.log('🌙 [Leader] night:auto-step-ready received', data);
      setAutoNightStep({ ...data, dispatched: false });
      setAutoNightProgress(prev => prev ? { ...prev, submitted: 0, choices: [] } : null);
      setAutoNightApproval(null);
    });
    // الخطوة أُرسلت للاعبين
    const offAutoStepStarted = on('night:auto-step-started', (data: any) => {
      console.log('🌙 [Leader] night:auto-step-started received', data);
      setAutoNightStep(prev => prev ? { ...prev, dispatched: true } : null);
    });
    // مرحلة الموافقة من الليدر
    // 🌙 خطوةُ الليل (النمط اليدويّ): فراشُ الخطوة + صوتُ الساحرة — من الموجّه.
    // 🔴 كان `playNightStepAmbient` يُنادى في الشاشة وحدها، وتشغيلُها المحلّيّ مطفأ —
    //    فملفُّ ٤٫٧ ميغا المربوطُ بستّة مفاتيح خطواتٍ لم يُعزف مرّة. والساحرةُ لم يكن لها
    //    نداءٌ عند الموجّه إطلاقاً. المصدرُ هو الموجّه، فمن هنا يُبَثّ.
    const offNightStepSound = on('night:step-info', (d: any) => {
      const st = String(d?.stepType || '').toUpperCase();
      if (!st) return;
      localSound(() => playNightStepAmbient(st));
      if (st === 'WITCH' || st === 'DISABLE_ABILITY') localSound(() => playEventSound('night_witch', 2500));
    });

    // 🌙 أصواتُ تنفيذ خطوات الليل — كانت تُنادى من حركات الشاشة وحدها (مقطوعة)،
    //    فسبعةُ أصواتٍ لها ملفّاتٌ حقيقيّة على الإنتاج لم تُسمع قطّ. الشاشةُ تعرض
    //    الحركة على `night:animation`، والموجّهُ يعزف صوتَها على الحدث نفسه.
    const NIGHT_ANIM_SOUND: Record<string, string> = {
      ASSASSINATION_ATTEMPT: 'night_assassination', INVESTIGATION: 'night_investigation',
      PROTECTION: 'night_protection', SNIPE: 'night_snipe', SILENCE: 'night_silence',
      DISABLE_ABILITY: 'night_witch', ASSASSINATE: 'night_assassin',
    };
    const offNightAnimSound = on('night:animation', (d: any) => {
      const key = NIGHT_ANIM_SOUND[String(d?.type || '')];
      if (key) localSound(() => playEventSound(key, 3000));
    });

    // ✅ اكتمالُ التصويت — كان يُنادى من الشاشة وحدها (مقطوع) فلم يُسمع قطّ
    const offVotingCompleteSound = on('day:voting-complete', () => {
      localSound(() => playGameSound('voting_complete'));
    });

    // 🌙 الليلةُ الواحدة — ثلاثةُ أحداثٍ تحلّ محلّ دورة الطابور
    const offOneStarted = on('night:one-started', (d: any) => {
      // ⏳ نافذةُ الاختيار لها صوتُها — وبلا ملفٍّ يستمرّ فراشُ الليل كما هو
      localSound(() => playAmbientSound('ambient_night_choosing'));
      if (oneNightAmbientRef.current) { clearTimeout(oneNightAmbientRef.current); oneNightAmbientRef.current = null; }
      oneNightEndRef.current = Date.now() + (Number(d?.windowMs) || 60000);
      setOneNight({ deadline: d?.deadline ?? null, acting: d?.acting ?? 0, total: d?.total ?? 0 });
      setOneNightProgress({ done: 0, total: d?.total ?? 0 });
      setOneNightRoster(Array.isArray(d?.roster) ? d.roster : []);
      setOneNightReview(null);
    });
    const offOneProgress = on('night:one-progress', (d: any) => {
      setOneNightProgress({ done: d?.done ?? 0, total: d?.total ?? 0 });
      if (Array.isArray(d?.roster)) setOneNightRoster(d.roster);
    });
    const offOneReview = on('night:one-review', (d: any) => {
      // 🌙 انتهت نافذةُ الاختيار — يعود هدوءُ الليل حتى الصباح، لكن **عند موعد المهلة** لا لحظةَ
      //    آخر إرسال: الفراشُ يُبثّ لشاشة القاعة، فتبدّلُه المبكّر كان يُعلن لحظةَ اختيار المتأخّر
      //    (قرار المالك 2026-10-09). الموجّه نفسه يرى المراجعة فوراً.
      const backToNight = () => { oneNightAmbientRef.current = null; if (phaseRef.current === 'NIGHT') localSound(() => playAmbientSound('ambient_night')); };
      const left = (oneNightEndRef.current ?? 0) - Date.now();
      if (oneNightAmbientRef.current) clearTimeout(oneNightAmbientRef.current);
      if (left > 0) oneNightAmbientRef.current = setTimeout(backToNight, left); else backToNight();
      setOneNightReview({ acting: d?.acting || [], idle: d?.idle || [] });
      setOneNight(null);
      if (leaderSoundOnRef.current) playLocalSound('vote_cast');
    });

    const offAutoStepApproval = on('night:auto-step-approval', (data: any) => {
      console.log('⏸️ [Leader] night:auto-step-approval received', data);
      setAutoNightApproval(data);
    });

    // 👮‍♀️ صلاحية الشرطية جاهزة — عرض واجهة الاختيار
    const offPolicewomanAvailable = on('policewoman:choice-available', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          policewomanChoice: data,
        } as any;
      });
    });

    // 🔊 نغمة النصر المشتراة — يبثّها الخادم من finalizeMatch (نقطة النهاية المحروسة)
    // 🔊 نغمة النصر المدفوعة — قرار المالك (٦): **شاشة العرض تملكها حصراً**.
    //    الليدر يعرض تنويهاً فقط ولا يعزف.
    //    السبب: هذه التركيبة وحدها تضمن أن تُسمع النغمة **مرة واحدة بالضبط**
    //    سواء كان جهاز الليدر مكتوماً أو مغلقاً أو يُعيد الاتصال — والخادم
    //    يبثّ الحدث للغرفة كلها فتصل الشاشة مباشرةً.
    const offVictorySting = on('chips:victory-sting', (d: any) => {
      // 🔊 مصدر الصوت «جوالي» (2026-12-03): الشاشات صامتة، فالنغمة تُعزف هنا — مرّة واحدة
      if (soundSrcRef.current === 'leader' && (d?.soundUrl || d?.soundKey)) {
        setTimeout(() => {
          try {
            if (d.soundUrl) { const a = new Audio(String(d.soundUrl)); a.volume = heardLevel('chips_victory_sting'); void a.play().catch(() => {}); }
            else playLocalSound(String(d.soundKey));
          } catch { /* زخرفيّة */ }
        }, 1400);
      }
      if (!d?.soundKey) return;
      setStingNotice(d.playerName ? `🔊 نغمة نصر ${d.playerName}` : '🔊 نغمة نصر');
      if (stingTimerRef.current) clearTimeout(stingTimerRef.current);
      stingTimerRef.current = setTimeout(() => setStingNotice(null), 6000);
    });

    const offGameOver = on('game:over', (data: any) => {
      // 🔊 صوت الفوز حسب الفريق الفائز (محلياً إن لم تكن شاشة عرض تبثّ)
      // 🔴 لا افتراضَ عند المجهول: كان `win_citizen` هو الحدّ الأدنى لأيّ قيمة —
      //    فحدثٌ بلا فائزٍ (تعطّلٌ أو حمولةٌ ناقصة) يُعلن فوزَ المواطنين موسيقيّاً
      //    قبل أن يُعلَن شيء. الصمتُ أصدقُ من إعلانٍ كاذب.
      const w = String(data.winner || '').toUpperCase();
      const winKey = w.includes('JESTER') ? 'win_jester' : w.includes('ASSASSIN') ? 'win_assassin'
        : w.includes('MAFIA') ? 'win_mafia' : w.includes('CITIZEN') ? 'win_citizen' : null;
      if (winKey) localSound(() => playGameSound(winKey));
      else console.warn('🔇 game:over بلا فائزٍ معروف — لا نغمةَ فوز:', data.winner);
      // 🔊 نغمة نصر مشتراة (تشبس) — تُعزف بعد صوت الفوز بقليل كي لا تتراكب معه.
      // الخادم يختار نغمة واحدة فقط، والمرآة تنقلها لشاشة العرض تلقائياً.
      if (stingTimerRef.current) clearTimeout(stingTimerRef.current);
      stingTimerRef.current = null;
      setGameTimerData(null);
      setGameTimerRemaining(0);
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          phase: 'GAME_OVER',
          winner: data.winner,
          matchId: data.matchId ?? (prev as any).matchId,
          players: data.players || prev.players,
          // 🔮 ما فعلته كروت النبوءة (null بلا الموسم)
          prophecyReveal: data.prophecyReveal ?? null,
          prophecyLedger: data.prophecyLedger ?? null,
        } as any;
      });
    });

    // ── إغلاق الفعالية بالكامل (من زر انتهت الفعالية) ──
    const offEventClosed = on('event:closed', () => {
      setGameState(null);
      setInSession(false);
    });

    const offGameRestarted = on('game:restarted', (data: any) => {
      stopOneShotSounds();   // ⏹️ إيقاف أي صوت مقطعي جارٍ (كأغنية الفوز) — محلياً وعلى شاشة العرض
      setMafiaChatMessages([]);   // 🗣️ لعبة جديدة = محادثة جديدة
      setMafiaChatUnread(0);
      setAutoNightStep(null);
      setAutoNightProgress(null);
      setGameTimerData(null);
      setGameTimerRemaining(0);
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          phase: 'LOBBY',
          winner: null,
          pendingWinner: null,
          pendingBomb: null,
          players: data.players || prev.players,
          config: data.config || prev.config,
          rolesPool: [],
          votingState: undefined,
          discussionState: undefined,
          justificationData: undefined,
          pendingResolution: undefined,
          policewomanChoice: undefined,
          revealedData: undefined,
          withdrawalState: null,
          assassinState: undefined,
          assassinRivals: undefined,
          round: 1,
        } as any;
      });
    });

    const offConfigUpdated = on('room:config-updated', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          config: { ...prev.config, maxPlayers: data.maxPlayers },
        } as any;
      });
    });

    // 🔒 إغلاق المقاعد: حالةٌ صغيرة تصل وحدها (فتح دفعة، منتظر عند الباب) بلا مزامنة كاملة
    const offSeatLocks = on('room:seat-locks', (data: any) => {
      setGameState(prev => (prev ? ({ ...prev, seatLocks: data?.seatLocks ?? undefined } as any) : prev));
    });

    // ── تحديث اسم/رقم اللاعب (عند تعديله من الليدر) ──
    const offPlayerUpdated = on('room:player-updated', (data: any) => {
      if (data.physicalId && data.name) {
        setGameState(prev => {
          if (!prev) return prev;
          // إذا تغيّر الرقم (oldPhysicalId موجود) → نبحث بالرقم القديم ونحدّث الجديد
          const lookupId = data.oldPhysicalId || data.physicalId;
          return {
            ...prev,
            players: prev.players.map((p: any) =>
              p.physicalId === lookupId
                ? { ...p, name: data.name, physicalId: data.physicalId }
                : p
            ),
          };
        });
      }
    });

    // ── إقصاء إداري: تحديث isAlive في قائمة اللاعبين ──
    const offAdminEliminated = on('admin:player-eliminated', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          players: prev.players.map((p: any) =>
            p.physicalId === data.physicalId ? { ...p, isAlive: false } : p
          ),
        };
      });
    });

    // ── تحديث سحب الأصوات (من اللاعبين) ──
    const offWithdrawalUpdate = on('day:withdrawal-update', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          withdrawalState: {
            ...(prev as any).withdrawalState,
            count: data.count,
            needed: data.needed,
            total: data.total,
            // 🔴 كانت تُسقَط: بلاها لا يعرف الموجّه مَن سحب، فيبقى زرّ «سحب» قائماً ويُرفض بصمت
            withdrawn: Array.isArray(data.withdrawn) ? data.withdrawn : (prev as any).withdrawalState?.withdrawn,
          },
        } as any;
      });
    });

    const offWithdrawalResult = on('day:withdrawal-result', (data: any) => {
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          withdrawalState: null,
        } as any;
      });
    });

    // ── مؤقت اللعبة: انتهى الوقت ──
    const offTimerExpired = on('game:timer-expired', (data: any) => {
      setGameTimerData(prev => prev ? { ...prev, expired: true } : null);
      setGameTimerRemaining(0);
    });

    // ── مؤقت اللعبة: تم تعديل المدة ──
    const offTimerAdjusted = on('game:timer-adjusted', (data: { gameTimer: any }) => {
      setGameTimerData(data.gameTimer);
    });

    // ── تحديث العقوبات فوراً عند تسجيلها ──
    const offPenaltyRecorded = on('game:penalty-recorded', (data: any) => {
      if (!data?.physicalId) return;
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          players: prev.players.map((p: any) =>
            p.physicalId === data.physicalId
              ? { ...p, penalties: data.penalties, isAlive: data.isKicked ? false : p.isAlive, penaltyKicked: data.isKicked || false }
              : p
          ),
        } as any;
      });
    });

    // ── 🕵️ تنبيه لحظي: لاعب فتح قائمة «التعرف على المافيا» (ترقيم حيّ) ──
    // إجمالي التنبيهات = موضع الحالي + المتبقّي في الطابور (يكبر حيّاً مع كل وصول)
    const updateGalleryCounter = () => {
      const el = typeof document !== 'undefined' ? document.getElementById('gal-alert-counter') : null;
      if (!el) return;
      const total = galleryAlertPosRef.current + galleryAlertQueueRef.current.length;
      el.textContent = total > 1 ? `تنبيه ${galleryAlertPosRef.current} من ${total}` : '';
    };

    const processGalleryAlerts = async () => {
      if (galleryAlertShowingRef.current) return;
      galleryAlertShowingRef.current = true;
      galleryAlertPosRef.current = 0;
      try {
        const escHtml = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        while (galleryAlertQueueRef.current.length > 0) {
          galleryAlertPosRef.current += 1;
          const d = galleryAlertQueueRef.current.shift()!;
          const total = galleryAlertPosRef.current + galleryAlertQueueRef.current.length;
          const counterText = total > 1 ? `تنبيه ${galleryAlertPosRef.current} من ${total}` : '';
          const isDead = !!d.wasDead;
          // 🔴 شاشتان سرّيّتان بطابورٍ واحد: «قائمة المافيا» و«مهامّي». الطابور
          //    نفسُه يمنع تزاحمَ نافذتين على شاشة الموجّه، والنوعُ يغيّر العنوان
          //    وحده — فالإجراء واحد: إقصاءٌ أو إغلاق.
          const isTasks = d.kind === 'tasks';
          const what = isTasks ? 'مهامّ دوره' : 'القائمة';
          const teamColor = d.team === 'MAFIA' ? '#dc2626' : d.team === 'NEUTRAL' ? '#7c3aed' : '#059669';
          const deadBanner = isDead
            ? `<div style="margin-top:8px;font-size:13px;font-weight:800;color:#f59e0b;background:#f59e0b18;padding:4px 10px;border-radius:10px;display:inline-block">🚫 لاعب مُقصى حاول فتح ${what}</div>`
            : '';
          const html = `
            <div style="text-align:center;direction:rtl">
              <div id="gal-alert-counter" style="font-size:13px;font-weight:800;color:#C5A059;min-height:18px;margin-bottom:6px">${counterText}</div>
              <div style="font-size:52px;font-weight:900;color:${isDead ? '#f59e0b' : '#C5A059'};line-height:1.1">#${Number(d.physicalId) || '؟'}</div>
              <div style="font-size:18px;font-weight:700;margin-top:6px">${escHtml(d.name)}</div>
              <div style="margin-top:10px;font-size:14px">
                الدور: <b>${escHtml((ROLE_NAMES as Record<string, string>)[d.role] || d.role)}</b>
                &nbsp;—&nbsp;
                <span style="background:${teamColor}22;color:${teamColor};padding:2px 12px;border-radius:10px;font-weight:700">${escHtml(d.teamAr || '')}</span>
              </div>
              ${deadBanner}
            </div>`;
          const title = isDead
            ? '⚠️ محاولة من لاعب مُقصى'
            : (isTasks ? '📋 فتح مهامّ الدور' : '🕵️ فتح قائمة التعرف على المافيا');
          const confirmed = await swalHtmlConfirm(title, html, isDead
            ? { infoOnly: true, confirmText: 'إغلاق' }               // ميت أصلاً → زر إغلاق فقط، بلا إقصاء
            : { confirmText: '⚡ إقصاء إداري', cancelText: 'إغلاق', danger: true });
          // 🛑 الإقصاء لا يُنفَّذ من ضغطةٍ واحدة (طلب المالك 2026-10-30): زرّ الإقصاء في نافذة التنبيه
          //    قريبٌ من «إغلاق» والتنبيهات تتتابع بسرعة — تأكيدٌ ثانٍ صريح بالاسم والمقعد، والتركيز على «تراجع»
          const sure = confirmed && !isDead && await swalConfirm(
            `سيُقصى ${d.name} (مقعد #${Number(d.physicalId) || '؟'}) من اللعبة الآن ويُكشف دوره على الشاشة.\nلا يمكن التراجع عن الإقصاء.`,
            { title: 'تأكيد الإقصاء الإداري', confirmText: 'نعم، أقصِه', cancelText: 'تراجع', danger: true },
          );
          if (sure) {
            try {
              const res: any = await emit('admin:eliminate', { roomId: d.roomId, physicalId: d.physicalId });
              const revealedRole = res?.role || d.role || 'UNKNOWN';
              // تحديث محلي فوري (البثّ سيؤكّده أيضاً)
              setGameState(prev => prev ? {
                ...prev,
                players: prev.players.map((pl: any) => pl.physicalId === d.physicalId ? { ...pl, isAlive: false } : pl),
              } as any : prev);
              // كشف كارد اللاعب ودوره على شاشة الليدر + شاشة العرض
              setAdminRevealData({ physicalId: d.physicalId, name: d.name, role: revealedRole });
              emit('admin:reveal-eliminated', { roomId: d.roomId, physicalId: d.physicalId, playerName: d.name, role: revealedRole }).catch(() => {});
              swalToast(`تم إقصاء ${d.name} (#${d.physicalId}) إدارياً`, 'success');
            } catch (e: any) {
              swalAlert(e?.message || 'فشل الإقصاء الإداري');
            }
          }
        }
      } finally {
        galleryAlertShowingRef.current = false;
        galleryAlertPosRef.current = 0;
      }
    };

    // ── 🔊 شاشةٌ انضمّت وسطَ الطور: أَلحِقها بالفراش الجاري (لها وحدَها) ──
    // 🔴 الفراشُ كان يُبَثّ لحظةَ الانتقال فقط، فشاشةٌ تُفتح أو تُحدَّث أو يعود
    //    اتصالُها في منتصف طورٍ تبقى صامتةً حتى الطور التالي — وهذا سببُ
    //    «مرّاتٍ يشتغل الصوتُ على العرض ومرّاتٍ لا» الذي لا يُعاد إنتاجُه بالطلب.
    const offDisplayJoined = on('leader:display-joined', (d: any) => {
      if (d?.socketId) resendAmbientTo(String(d.socketId));
    });

    // ── 🔊 عند تحديث الأصوات من لوحة التحكم: إعادة تحميل الخريطة المخصّصة ──
    const offSoundsUpdated = on('admin:sounds-updated', () => { reloadSoundMap(); });

    // ── 🌅 ملخّص الليلة (أوتو): صوت كل حدث (اغتيال/حماية/قنص/إسكات/شرطية…) لحظة كشفه ──
    const offMorningEventSound = on('display:morning-event', (d: any) => {
      const type = String(d?.type || '');
      let key = MORNING_SOUND_BY_TYPE[type];
      // 🔥 سقوطُ العنقاء: لا حدثَ خاصّاً له في المحرّك — موتُه يبقى حدثَ القتل الأصليّ
      //    بدور PHOENIX (والنهوضُ حدثٌ مستقلّ حين ينجو). فحدثُ قتلٍ على العنقاء = سقط.
      const KILL_TYPES = ['ASSASSINATION', 'SNIPE_MAFIA', 'SNIPE_CITIZEN', 'ASSASSIN_KILL', 'SHERIFF_REVENGE'];
      if (String(d?.extra?.targetRole || '') === 'PHOENIX' && KILL_TYPES.includes(type)) key = 'morning_phoenix_fall';
      if (key) localSound(() => playGameSound(key));
    });

    // ── 🤐 كشف المُسكت في النقاش (زر skip على دور اللاعب المسكت) ──
    const offShowSilencedSound = on('day:show-silenced', () => {
      localSound(() => playGameSound('day_show_silenced'));
    });

    // ⚔️ مواجهة النهار: صوت البدء (الليدر مصدر الصوت؛ الشاشة تتبعه)
    const offConfrontationSound = on('day:confrontation-updated', (d: any) => {
      if (d?.event === 'started') localSound(() => playGameSound('confrontation_start'));
    });

    // ── 🗣️ رسائل غرفة تشاور المافيا (الليدر يستقبل كل رسالة حيّاً) ──
    const offMafiaChatMsg = on('mafia:chat-message', (m: any) => {
      if (!m?.text) return;
      setMafiaChatMessages(prev => [...prev.slice(-199), m]);
      if (!showMafiaChatModalRef.current) setMafiaChatUnread(c => c + 1);
    });

    // ── 📌 تعارض مقعد مثبّت: لاعب محجوز جلس خارج مقعده (مقعده مأخوذ غالباً) ──
    const offPinnedConflict = on('leader:pinned-seat-conflict', (d: any) => {
      if (!d || d.roomId !== gameState.roomId) return;
      setPinnedSeatsExpanded(true);   // افتح القسم ليرى الليدر التعارض
      swalAlert(
        `📌 تعارض مقعد مثبّت\n«${d.playerName}» محجوز على المقعد ${d.pinnedSeat}${d.occupantName ? ` (يشغله «${d.occupantName}»)` : ''} — جلس في المقعد ${d.assignedSeat}`,
        'warning',
      );
    });

    const offGalleryAlert = on('leader:mafia-gallery-alert', (d: any) => {
      if (!d || d.roomId !== gameState.roomId) return;
      // 🔔 صوت تنبيه فوري — على جهاز الليدر فقط (لا يُبثّ لشاشة العرض حتى لا ينكشف التنبيه في القاعة)
      if (leaderSoundOnRef.current) playLocalSound('leader_gallery_alert');
      // 🎛️ في القمرة: الجرس وشريطٌ قصير — لا نافذةً تغطّي الشاشة
      if (cockpitRef.current) { setCockpitAlerts(prev => [{ kind: 'gallery' as const, ...d, at: d.at || Date.now() }, ...prev].slice(0, 60)); return; }
      // إسقاط التكرار: نفس اللاعب لا يتكدس في الطابور
      if (!galleryAlertQueueRef.current.some((q: any) => q.physicalId === d.physicalId && !q.kind)) {
        galleryAlertQueueRef.current.push(d);
      }
      updateGalleryCounter();   // تحديث الترقيم حيّاً إن كان تنبيه مفتوحاً الآن
      processGalleryAlerts();   // ابدأ العرض إن كان خاملاً
    });

    // ── 📋 تنبيه لحظي: لاعب فتح «مهامّي» — الطابور والإجراء نفسُهما ──
    const offTasksAlert = on('leader:my-tasks-alert', (d: any) => {
      if (!d || d.roomId !== gameState.roomId) return;
      if (leaderSoundOnRef.current) playLocalSound('leader_gallery_alert');
      if (cockpitRef.current) { setCockpitAlerts(prev => [{ kind: 'tasks' as const, ...d, at: d.at || Date.now() }, ...prev].slice(0, 60)); return; }
      if (!galleryAlertQueueRef.current.some((q: any) => q.physicalId === d.physicalId && q.kind === 'tasks')) {
        galleryAlertQueueRef.current.push({ ...d, kind: 'tasks' });
      }
      updateGalleryCounter();
      processGalleryAlerts();
    });

    // ── 🕵️ إشارات الاشتباه: يستهلكها مزوّد AntiCheatWatch وحده (لا مستمع هنا) ──

    // ── Auto Night: استقبال تحديث الحالة الكامل من السيرفر ──
    const offStateUpdated = on('game:state-updated', (state: any) => {
      if (!state) return;
      setGameState(prev => prev ? {
        ...prev,
        players: state.players || prev.players,
        nightActions: state.nightActions || (prev as any).nightActions,
        nightStep: state.nightStep || prev.nightStep,
        playerNightActions: state.playerNightActions || (prev as any).playerNightActions,
        // ⚙️ الإعدادات (منها خطّة الدخول المتأخّر) وأداة الكروت تصل مع كلّ تحديث
        config: state.config || prev.config,
        rolesConfirmed: state.rolesConfirmed ?? (prev as any).rolesConfirmed,
        bindingRev: state.bindingRev ?? (prev as any).bindingRev,
        rolesPool: state.rolesPool ?? (prev as any).rolesPool,
        cardQueue: state.cardQueue ?? (prev as any).cardQueue,
        sheriffChecked: state.sheriffChecked ?? (prev as any).sheriffChecked,
        cardLog: state.cardLog ?? (prev as any).cardLog,
        dealPins: state.dealPins ?? (prev as any).dealPins,
        lateEntryLog: state.lateEntryLog ?? (prev as any).lateEntryLog,
        reviewCardAt: state.reviewCardAt ?? (prev as any).reviewCardAt,
      } as any : prev);
    });

    // 👥 استعادةُ قائمة الإرسال بعد تحديث الصفحة أو انقطاعٍ وعودة.
    // `night:one-started` لا يُبَثّ ثانيةً (الاستئنافُ يخرج مبكّراً عمداً كي لا
    // تُبنى الليلةُ من جديد)، فبلا هذا النداء تعود الشاشةُ بلا قائمةٍ إلى الصباح.
    (async () => {
      try {
        const rid = gameState?.roomId;
        if (!rid) return;
        const r: any = await emit('night:one-progress-get', { roomId: rid });
        if (!r?.success || !r.active) return;
        setOneNight({ deadline: r.deadline ?? null, acting: r.acting ?? 0, total: r.total ?? 0 });
        setOneNightProgress({ done: r.done ?? 0, total: r.total ?? 0 });
        setOneNightRoster(Array.isArray(r.roster) ? r.roster : []);
        // ⏳ تحديثٌ وسط النافذة: أثرُ الطور أعاد فراشَ الليل — نُعيد صوتَ الاختيار
        localSound(() => playAmbientSound('ambient_night_choosing'));
      } catch { /* لا ليلةَ جارية — الصمتُ صحيح */ }
    })();

    return () => {
      offConnect();
      offStateSync();
      offSeatsRemapped();
      offTemplateChanged();
      offPlayerJoined();
      offPhaseChanged();
      offPlayerKicked();
      offDealCreated();
      offDealRemoved();
      offVotingStarted();
      offVoteUpdate();
      offJustificationStarted();
      offJustTimerStarted();
      offJustTimerStopped();
      offEliminationPending();
      offBombResult();
      offAshWindow();
      offAshClosed();
      offAshResult();
      offEliminationRevealed();
      offDiscussionUpdate();
      offGameClosed();
      offGameKicked();
      offRoomDeleted();
      offNightStep();
      offNightComplete();
      offNightRestarted();
      offDealRemoveReq();
      offMorningRecap();
      offSheriffResult();
      offAutoProgress();
      offAutoStarted();
      offAutoStepReady();
      offAutoStepStarted();
      offNightStepSound();
      offNightAnimSound();
      offVotingCompleteSound();
      offAutoStepApproval();
      offPolicewomanAvailable();
      offVictorySting();
      if (stingTimerRef.current) clearTimeout(stingTimerRef.current);
      offGameOver();
      offGameRestarted();
      offConfigUpdated();
      offSeatLocks();
      offPlayerUpdated();
      offAdminEliminated();
      offWithdrawalUpdate();
      offWithdrawalResult();
      offTimerExpired();
      offTimerAdjusted();
      offPenaltyRecorded();
      offGalleryAlert();
      offTasksAlert();
      offOneStarted();
      offOneProgress();
      offOneReview();
      offSoundsUpdated();
      offDisplayJoined();
      offMorningEventSound();
      offShowSilencedSound();
      offConfrontationSound();
      offPinnedConflict();
      offMafiaChatMsg();
      offStateUpdated();
    };
  }, [on, emit, gameState?.roomId]);

  // ── ⏱️ مؤقّت اللعبة من الحالة نفسها — كان يُقرأ من حدث تبدّل المرحلة وحده، فتحديثُ
  //    الصفحة وسط اللعبة يُخفيه حتى المرحلة التالية (حادثة 2026-11-06) ──
  const srvGameTimer = (gameState as any)?.gameTimer as { totalSeconds: number; startedAt: number; expired: boolean } | null | undefined;
  useEffect(() => {
    if (!srvGameTimer || srvGameTimer.expired) return;
    setGameTimerData(prev => prev && prev.startedAt === srvGameTimer.startedAt && prev.totalSeconds === srvGameTimer.totalSeconds ? prev : srvGameTimer);
  }, [srvGameTimer?.startedAt, srvGameTimer?.totalSeconds, srvGameTimer?.expired]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── ⏱️ عداد تنازلي لمؤقت اللعبة ──
  useEffect(() => {
    if (!gameTimerData || gameTimerData.expired) return;
    const iv = setInterval(() => {
      const elapsed = (Date.now() - gameTimerData.startedAt) / 1000;
      const remaining = Math.max(0, gameTimerData.totalSeconds - elapsed);
      setGameTimerRemaining(remaining);

      const rounded = Math.floor(remaining);
      if (rounded > 0 && rounded <= 60 && rounded !== lastTimerSoundRef.current) {
        lastTimerSoundRef.current = rounded;
        if (leaderSoundOnRef.current) {
          if (rounded <= 10) {
            playGameSound('timer_heartbeat_fast');
          } else if (rounded % 5 === 0) {
            playGameSound('timer_heartbeat_slow');
          }
        }
      }

      if (remaining <= 0) {
        clearInterval(iv);
        if (lastTimerSoundRef.current !== 0) {
          if (leaderSoundOnRef.current) playGameSound('timer_buzzer');
          lastTimerSoundRef.current = 0;
        }
      }
    }, 1000);
    return () => clearInterval(iv);
  }, [gameTimerData]);

  // ── Create Room ──
  const handleCreateRoom = async () => {
    if (!gameName.trim() || !isConnected) return;
    setCreating(true);
    setError('');

    try {
      const response = await emit('room:create', {
        gameName: gameName.trim(),
        maxPlayers,
        maxJustifications,
        maxPenalties,
        penaltyScope,
        displayPin: displayPin || undefined,
        activityId: selectedActivityId || undefined,
        // 🏙️ بلا نشاط: المكان وحده يحدّد المدينة التي تُحتسب لها الغرفة
        locationId: !selectedActivityId && selectedLocationId ? selectedLocationId : undefined,
        nightMode,
      });

      setGameState({
        roomId: response.roomId,
        roomCode: response.roomCode,
        phase: 'LOBBY',
        config: {
          gameName: response.gameName || gameName,
          maxPlayers,
          displayPin: response.displayPin || '',
        },
        players: [],
        rolesPool: [],
        sessionId: response.sessionId,
        // 🏙️ من ردّ الإنشاء: المكان والمدينة والموسم وهل تُحتسب
        locationId: response.locationId ?? undefined,
        locationName: response.locationName ?? undefined,
        cityId: response.cityId ?? undefined,
        cityName: response.cityName ?? undefined,
        seasonName: response.seasonName ?? undefined,
        counted: typeof response.counted === 'boolean' ? response.counted : undefined,
      });
      setInSession(true); // الانتقال لصفحة الغرفة

      // تحديث القائمة
      fetchActiveGames();
    } catch (err: any) {
      setError(err.message || 'فشل إنشاء اللعبة');
    } finally {
      setCreating(false);
    }
  };

  // ── Rejoin existing game ──
  const handleRejoinGame = async (game: ActiveGame) => {
    try {
      const res = await fetch(`/api/leader/state/${game.roomId}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` }
      });
      const data = await res.json();

      if (data.success) {
        const phase = data.state.phase;
        setGameState({
          roomId: game.roomId,
          roomCode: game.roomCode,
          phase,
          config: data.state.config || {
            gameName: game.gameName,
            maxPlayers: game.maxPlayers,
            displayPin: game.displayPin,
          },
          players: data.state.players || [],
          rolesPool: data.state.rolesPool || [],
          votingState: data.state.votingState,
          discussionState: data.state.discussionState,
          justificationData: data.state.justificationData,
          pendingResolution: data.state.pendingResolution,
          round: data.state.round,
          winner: data.state.winner,
          sessionId: data.state.sessionId,
          // استعادة خطوة الليل المحفوظة (حل مشكلة AWAITING NIGHT DATA)
          nightStep: data.state.currentNightStep || null,
          nightComplete: data.state.nightComplete || false,
          morningEvents: data.state.morningEvents || [],
          pendingWinner: data.state.pendingWinner || null,
          luckyDrawHistory: data.state.luckyDrawHistory || [], // 🎁 رابحو الغرفة (لواجهة الاستبعاد)
          // 🏙️ المكان والمدينة والموسم — من حالة الخادم، وصفّ الغرفة احتياطاً
          locationId: data.state.locationId ?? undefined,
          locationName: data.state.locationName ?? game.locationName ?? undefined,
          cityId: data.state.cityId ?? game.cityId ?? undefined,
          cityName: data.state.cityName ?? game.cityName ?? undefined,
          seasonName: data.state.seasonName ?? undefined,
          counted: typeof data.state.counted === 'boolean' ? data.state.counted : game.counted,
        });

        // تحديد الوضع: LOBBY → Session View | GAME_OVER → Game View (لعرض شاشة النهاية)
        if (phase === 'LOBBY') {
          setInSession(true);
        } else {
          setInSession(false);
        }

        // Join socket room
        const socket = (await import('@/lib/socket')).getSocket();
        socket.emit('room:rejoin-leader', { roomId: game.roomId });
      }
    } catch (err) {
      setError('فشل الاتصال باللعبة');
    }
  };

  // ── جلب تاريخ ألعاب الـ Session (تلقائي عند العودة للغرفة) ──
  useEffect(() => {
    if (!inSession || !gameState?.sessionId) return;
    (async () => {
      try {
        const res = await fetch(`/api/leader/session-matches/${gameState.sessionId}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` },
        });
        const data = await res.json();
        if (data.success) {
          setSessionMatches(data.matches || []);
        }
      } catch (err) {
        console.error('Failed to fetch session history:', err);
      }
    })();
  }, [inSession, gameState?.sessionId]);

  // ── 🗣️ مودال مراقبة غرفة تشاور المافيا (يُدرَج في شجرتَي العرض) ──
  const mafiaChatModal = (
    <AnimatePresence>
      {showMafiaChatModal && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/80 z-[80] flex items-center justify-center p-4"
          onClick={() => setShowMafiaChatModal(false)}
        >
          <motion.div
            initial={{ scale: 0.92, y: 12 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.92, y: 12 }}
            className="bg-[#0a0a0a] border border-red-900/40 rounded-2xl w-full max-w-xl max-h-[75vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
          >
            <div className="flex items-center justify-between px-5 py-3 border-b border-[#1e1e1e] bg-[#120404]">
              <h3 className="text-base font-black text-red-400" style={{ fontFamily: 'Amiri, serif' }}>
                🕵️ غرفة تشاور المافيا <span className="text-[10px] font-mono text-red-400/50">(مراقبة — قراءة فقط)</span>
              </h3>
              <div className="flex items-center gap-2">
                {/* مفتاح حيّ: تفعيل/تعطيل الغرفة أثناء اللعب */}
                <button
                  onClick={toggleMafiaChatLive}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                    (gameState?.config as any)?.mafiaChatEnabled === true
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                      : 'bg-[#1a1a1a] border-[#333] text-gray-500 hover:border-[#555]'
                  }`}
                >
                  {(gameState?.config as any)?.mafiaChatEnabled === true ? '✓ مفعّلة' : 'معطّلة'}
                </button>
                <button onClick={() => setShowMafiaChatModal(false)} className="w-8 h-8 rounded-full bg-[#1a1a1a] text-gray-400 hover:text-red-400 flex items-center justify-center">✕</button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-2">
              {mafiaChatMessages.length === 0 ? (
                <div className="text-center py-14 opacity-40">
                  <div className="text-4xl mb-2">🤫</div>
                  <p className="text-gray-400 text-sm">لا رسائل بعد</p>
                </div>
              ) : mafiaChatMessages.map((m, i) => (
                <div key={`${m.at}-${i}`} className="bg-[#141414] border border-[#262626] rounded-xl px-3 py-2">
                  <div className="flex items-center justify-between mb-0.5">
                    <p className="text-[11px] font-bold text-red-400">{m.name} <span className="font-mono opacity-70">(#{m.physicalId})</span></p>
                    <p className="text-[9px] text-gray-600 font-mono" dir="ltr">{new Date(m.at).toLocaleTimeString('ar-JO', { hour: '2-digit', minute: '2-digit' })}</p>
                  </div>
                  <p className="text-gray-200 text-sm whitespace-pre-wrap leading-relaxed break-words">{m.text}</p>
                </div>
              ))}
              <div ref={mafiaChatEndRef} />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  // ── 🗣️ زرّ مراقبة غرفة تشاور المافيا (عائم — يظهر أثناء اللعب فقط) ──
  const mafiaChatBtn = gameState && !['LOBBY', 'ROLE_GENERATION', 'ROLE_BINDING'].includes(gameState.phase) ? (
    <button
      onClick={openMafiaChatModal}
      title="مراقبة غرفة تشاور المافيا"
      className="fixed bottom-4 left-16 z-[60] w-11 h-11 rounded-full flex items-center justify-center text-lg border backdrop-blur-sm shadow-lg transition-colors bg-[#1a0505]/80 border-red-800/40 text-red-300 hover:bg-[#2a0808]"
    >
      🕵️
      {mafiaChatUnread > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
          {mafiaChatUnread > 99 ? '99+' : mafiaChatUnread}
        </span>
      )}
    </button>
  ) : null;

  // ── ⚙️ إعدادات اللعبة (عائم — كلّ المراحل): مكانٌ واحد يغيّر نمط الليل/التشاور/المواجهة… أثناء اللعب ──
  const settingsBtn = gameState ? (
    <button
      onClick={() => setShowSettingsModal(true)}
      title="إعدادات اللعبة"
      className="fixed bottom-4 left-28 z-[60] w-11 h-11 rounded-full flex items-center justify-center text-lg border backdrop-blur-sm shadow-lg transition-colors bg-[#141006]/80 border-[#C5A059]/40 text-[#C5A059] hover:bg-[#1f1808]"
    >
      ⚙️
    </button>
  ) : null;
  const settingsModal = (
    <AnimatePresence>
      {showSettingsModal && gameState && (
        <GameSettingsModal
          gameState={gameState}
          emit={emit}
          onClose={() => setShowSettingsModal(false)}
          onConfig={(config: any) => setGameState((prev: any) => prev ? { ...prev, config: { ...prev.config, ...config } } : prev)}
          onError={(m: string) => swalAlert(m, 'warning')}
        />
      )}
    </AnimatePresence>
  );

  // ── 🔊 زرّ كتم/تشغيل أصوات الليدر (عائم، صمّام أمان لتجنّب صدى سمّاعات القاعة) ──
  // 🔊 مصدر الصوت: الضغطة تبدّل بين شاشة العرض وجهاز الليدر (القمرة فيها ورقة كاملة بالحالة والتجربة)
  const soundToggleBtn = (
    <button
      onClick={() => setSoundSrc(soundSrc === 'leader' ? 'display' : 'leader')}
      title={soundSrc === 'leader' ? 'الصوت من جهازك — اضغط ليطلع من شاشة العرض' : 'الصوت من شاشة العرض — اضغط ليطلع من جهازك'}
      aria-label={soundSrc === 'leader' ? 'الصوت من جهازك' : 'الصوت من شاشة العرض'}
      className={`fixed bottom-4 left-4 z-[60] w-11 h-11 rounded-full flex items-center justify-center text-lg border backdrop-blur-sm shadow-lg transition-colors relative ${soundSrc === 'leader' ? 'bg-[#0f2a1a]/80 border-emerald-600/40 text-emerald-300' : 'bg-[#2a210f]/80 border-amber-600/40 text-amber-200'}`}
    >
      {soundSrc === 'leader' ? '📱' : '📺'}
    </button>
  );

  // 🔴 زرٌّ في الرأس لا مقبضٌ مخفيّ: كلّ أدوات الموجّه هنا (المقاعد · المراقبة ·
  //    الحضور)، فبحثه عن الصوت يبدأ هنا. وضعُه شارةً ٢٠ بكسلاً في زاوية الشاشة
  //    كان يعني أداةً لا يجدها — وهو ما حدث فعلاً.
  const soundMixerBtn = (
    <button
      data-mixer
      onClick={() => setMixerOpen(v => !v)}
      title="مستويات الصوت"
      className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
        mixerOpen ? 'border-[#C5A059] bg-[#C5A059]/12 text-[#C5A059]' : 'border-zinc-700 bg-zinc-900/60 text-zinc-300 hover:text-white'
      }`}>
      🎚️ الصوت
    </button>
  );

  const soundMixerPanel = <SoundMixer open={mixerOpen} onClose={() => setMixerOpen(false)} />;

  // 🔊 تنويه نغمة النصر — تُعزف على شاشة القاعة، وهذا إشعار للّيدر فقط
  const stingNoticeBadge = stingNotice ? (
    <div className="fixed bottom-4 left-20 z-[60] px-3 py-2 rounded-xl text-xs font-bold border backdrop-blur-sm shadow-lg bg-[#1a1206]/90 border-amber-600/40 text-amber-300">
      {stingNotice}
    </div>
  ) : null;

  if (checkingAuth || !isAuthenticated) {
    return (
      <div className="display-bg min-h-screen flex items-center justify-center font-sans">
        <div className="text-[#555] text-sm font-mono tracking-widest uppercase">VERIFYING CREDENTIALS...</div>
      </div>
    );
  }

  // ── 🗓️ أعِد جدولة ما تبقّى ──
  // الموجّه في القاعة هو الوحيد الذي يعرف أنّ اللعبة الرابعة أُلغيت. بلا هذا الزرّ
  // يعرض «نبض الليلة» للاعبين توقّعاً لن يقع — وهو أسوأ من ألّا يعرض شيئاً.
  // النقطة تُزيح ما لم يبدأ فقط، ولا تمسّ شريحةً بدأت مباراتُها.
  const handleReflowSchedule = async () => {
    const activityId = gameState?.activityId;
    if (!activityId) return swalToast('هذه الغرفة غير مرتبطة بفعاليّة', 'warning');

    const minutes = await swalPick<number>(
      'أعِد جدولة ما تبقّى',
      '<div style="font-size:13px;line-height:1.8;color:#9C958A">'
      + 'تُزاح الألعاب التي <b>لم تبدأ</b> بالمقدار المختار، ويُحدَّث توقّع كلّ حاجزٍ فوراً.'
      + '<br>الألعاب التي بدأت لا تُمسّ.</div>',
      [
        { value: 15, label: '+15 د' },
        { value: 30, label: '+30 د' },
        { value: 45, label: '+45 د' },
        { value: 60, label: '+60 د' },
        { value: -15, label: '−15 د' },
      ],
    );
    if (minutes == null) return;

    try {
      const res = await fetch(`/api/activities/${activityId}/schedule/reflow`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('leader_token') || localStorage.getItem('token') || ''}`,
        },
        body: JSON.stringify({ action: 'shift', minutes }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) return swalAlert(data.error || 'تعذّرت إعادة الجدولة', 'error');
      swalToast(`أُزيح ما تبقّى ${minutes > 0 ? '+' : ''}${minutes} دقيقة`, 'success');
    } catch {
      swalAlert('تعذّر الاتّصال — أعد المحاولة', 'error');
    }
  };

  const handleCloseRoom = async () => {
    if (!gameState) return;
    if (!(await swalConfirm('هل أنت متأكد من إنهاء اللعبة الحالية؟ سيتم إعادة جميع اللاعبين للغرفة.'))) return;
    try {
      const res = await emit('room:reset-to-lobby', { roomId: gameState.roomId });
      if (res.success) {
        setGameState((prev: any) => prev ? {
          ...prev,
          phase: 'LOBBY',
          winner: undefined,
          rolesPool: [],
          votingState: undefined,
          discussionState: undefined,
          players: (res.players || prev.players).map((p: any) => ({
            ...p, isAlive: true, isSilenced: false, role: null,
          })),
        } : prev);
      }
      setInSession(true);
      setExcludedPlayers([]);
      setShowExcludeUI(false);
    } catch (err: any) {
      setError(err.message);
    }
  };

  // ── حذف الغرفة نهائياً ──
  const handleDeleteRoom = async () => {
    if (!gameState) return;
    const msg = gameState.activityId
      ? 'هذه الغرفة مرتبطة بنشاط. سيتم إغلاقها وفك ربطها (بدون حذف نهائي). هل تريد المتابعة؟'
      : '⚠️ هل أنت متأكد من حذف هذه الغرفة نهائياً؟ سيتم حذف جميع بيانات اللاعبين والألعاب المرتبطة!';
    if (!(await swalConfirm(msg))) return;
    try {
      const res = await emit('room:delete-room', { roomId: gameState.roomId });
      if (res.success) {
        setGameState(null);
        setInSession(false);
        fetchActiveGames();
        fetchHistory();
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  // ── 🎁 معالجات سحب «اختيار رابح» ──
  const luckyIsGame = !!gameState && gameState.phase !== 'LOBBY';
  const luckyAliveOnly = luckyIsGame && luckyPoolMode === 'alive';
  // المؤهّلون للسحب حسب الخيارات: الحاضرون (± الأحياء فقط) ناقص الرابحين المستبعَدين
  const luckyEligibleIds = gameState
    ? gameState.players
        .filter((p: any) => !p.seatHeld && !p.frozen && (!luckyAliveOnly || p.isAlive) && (!luckyExcludeWinners || !luckyHistory.includes(p.physicalId)))
        .map((p: any) => p.physicalId)
    : [];
  const luckyEligibleCount = luckyEligibleIds.length;
  // عدد الرابحين السابقين الحاضرين حالياً (لعرض شارة الاستبعاد)
  const luckyPastPresent = gameState ? gameState.players.filter((p: any) => !p.seatHeld && luckyHistory.includes(p.physicalId)).length : 0;

  const openLuckyDraw = () => {
    setLuckyWinners(null); setLuckyRevealed(false); setLuckyCount(1);
    setLuckyExcludeWinners(false); setLuckyPoolMode('all');
    setLuckyHistory(((gameState as any)?.luckyDrawHistory as number[]) || []);
    setShowLuckyDraw(true);
  };
  const doLuckyDraw = async () => {
    if (!gameState) return;
    setLuckyBusy(true);
    try {
      const count = Math.max(1, Math.min(luckyCount, luckyEligibleCount || 1));
      const res: any = await emit('room:lucky-draw:draw', { roomId: gameState.roomId, count, poolMode: luckyPoolMode, excludeWinners: luckyExcludeWinners });
      setLuckyWinners(res?.winners || []);
      if (Array.isArray(res?.history)) setLuckyHistory(res.history);
      setLuckyRevealed(false);
    } catch (e: any) { setError(e.message); } finally { setLuckyBusy(false); }
  };
  const doLuckyReveal = async () => {
    if (!gameState) return;
    setLuckyBusy(true);
    try {
      const res: any = await emit('room:lucky-draw:reveal', { roomId: gameState.roomId });
      if (Array.isArray(res?.history)) setLuckyHistory(res.history);
      setLuckyRevealed(true);
    } catch (e: any) { setError(e.message); } finally { setLuckyBusy(false); }
  };
  const doLuckyClear = async () => {
    if (gameState) { try { await emit('room:lucky-draw:clear', { roomId: gameState.roomId }); } catch { /* ignore */ } }
    setLuckyWinners(null); setLuckyRevealed(false); setShowLuckyDraw(false);
  };
  // إغلاق المودال (خلفية/بعد الكشف): إن كان الفائز معروضاً على الشاشة ⟵ تنظيفها
  // فوراً وإعادتها للحالة السابقة — وإلا إغلاق صامت (السحب غير المكشوف يبقى سرياً)
  const closeLuckyModal = () => {
    if (luckyBusy) return;
    if (luckyRevealed) { doLuckyClear(); return; }
    setShowLuckyDraw(false);
  };

  // 🎁 زر السحب المشترك (يظهر في عرض السشن وعرض اللعبة — كلّ المراحل)
  const luckyDrawBtn = gameState && gameState.players.filter((p: any) => !p.seatHeld).length > 0 ? (
    <button
      onClick={openLuckyDraw}
      className="text-[#C5A059] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-yellow-400 transition-colors border border-[#C5A059]/50 px-3 py-1.5 hover:border-[#C5A059] bg-[#C5A059]/5"
    >
      🎁 اختيار رابح
    </button>
  ) : null;

  // ══════════════════════════════════════════════════
  // 🎂 عيد الميلاد — زر القائد + المودال + الاحتفالية
  // ══════════════════════════════════════════════════
  const openBirthday = async () => {
    setShowBirthday(true);
    setBdayLoading(true);
    try {
      const rid = gameState?.roomId || '';
      const res = await fetch(`/api/chips/leader/birthdays${rid ? `?roomId=${encodeURIComponent(rid)}` : ''}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` },
      });
      const d = await res.json();
      if (d.success) {
        setBdayList(d.birthdays || []);
        setBdayAmount(Number(d.amount || 0));
        setBdaySongReady(!!d.songReady);
        setBdaySelected((d.birthdays || []).map((b: any) => b.playerId));
      } else setError(d.error || 'تعذّر جلب أعياد الميلاد');
    } catch (e: any) { setError(e.message); }
    finally { setBdayLoading(false); }
  };

  const celebrateBirthday = async () => {
    if (!gameState?.roomId || bdaySelected.length === 0) return;
    setBdayBusy(true);
    try {
      const res = await fetch('/api/chips/leader/birthdays/celebrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` },
        body: JSON.stringify({ roomId: gameState.roomId, playerIds: bdaySelected, grant: true }),
      });
      const d = await res.json();
      if (!d.success) { setError(d.error || 'فشل إطلاق الاحتفالية'); return; }
      // ⚠️ الاحتفالية قد تنطلق بلا هديّة (موقوفة من الإدارة أو قيمتها صفر).
      //    نُبلّغ القائد صراحةً بدل أن يظنّ أن التشبس وصل للاعبين.
      if (d.giftSkippedReason) setError(`🎉 انطلقت الاحتفالية — لكن بلا عيديّة: ${d.giftSkippedReason}`);
      // 🔊 الأغنية تُعزف من جهاز القائد (المصدر الحصري) وتصل الشاشة بالمرآة
      if (bdaySongReady) localSound(() => playGameSound('birthday_song'));
      setBdayCelebrating(true);
      setTimeout(() => setBdayCelebrating(false), 12000);
    } catch (e: any) { setError(e.message); }
    finally { setBdayBusy(false); }
  };

  const stopBirthday = async () => {
    try {
      await fetch('/api/chips/leader/birthdays/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` },
        body: JSON.stringify({ roomId: gameState?.roomId || '' }),
      });
    } catch { /* تجاهل */ }
    stopOneShotSounds();
    setBdayCelebrating(false);
  };

  const birthdayBtn = gameState ? (
    <button
      onClick={openBirthday}
      className="text-[#ec4899] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-pink-300 transition-colors border border-[#ec4899]/50 px-3 py-1.5 hover:border-[#ec4899] bg-[#ec4899]/5"
    >
      🎂 عيد ميلاد
    </button>
  ) : null;

  const birthdayModal = showBirthday && gameState ? (
    <div className="fixed inset-0 z-[200] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowBirthday(false)}>
      <div className="bg-[#0d0d0d] border border-[#ec4899]/40 rounded-2xl p-6 w-full max-w-md shadow-[0_0_40px_rgba(236,72,153,0.2)]" onClick={(e) => e.stopPropagation()} dir="rtl">
        <h3 className="text-xl font-black text-[#ec4899] mb-1 text-center" style={{ fontFamily: 'Amiri, serif' }}>🎂 أعياد ميلاد اليوم</h3>
        <p className="text-[#808080] text-xs text-center mb-5">منح العيديّة + احتفالية على شاشة العرض</p>

        {bdayLoading && <p className="text-center text-[#666] text-sm py-8">جارٍ التحميل…</p>}

        {!bdayLoading && bdayList.length === 0 && (
          <p className="text-center text-[#666] text-sm py-8">لا أحد لعيد ميلاده اليوم 🎈</p>
        )}

        {!bdayLoading && bdayList.length > 0 && (
          <>
            <div className="space-y-2 mb-4 max-h-[40vh] overflow-y-auto">
              {bdayList.map((b: any) => {
                const on = bdaySelected.includes(b.playerId);
                return (
                  <button
                    key={b.playerId}
                    onClick={() => setBdaySelected((s) => (on ? s.filter((x) => x !== b.playerId) : [...s, b.playerId]))}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border transition text-right ${
                      on ? 'bg-[#ec4899]/10 border-[#ec4899]/50' : 'bg-black/40 border-[#333]'
                    }`}
                  >
                    <span className="text-xl">{on ? '🎉' : '⚪'}</span>
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-bold ${on ? 'text-[#f9a8d4]' : 'text-[#888]'}`}>
                        {b.name}
                        {b.inRoom && <span className="text-[9px] text-[#C5A059] mr-2">في الغرفة · مقعد #{b.physicalId}</span>}
                      </p>
                      <p className="text-[10px] text-[#666]">
                        {b.alreadyGranted ? '✅ استلم عيديّته اليوم' : `سيستلم ${bdayAmount} 🪙`}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {!bdaySongReady && (
              <p className="text-[10px] text-amber-400/90 text-center mb-3">
                ⚠️ أغنية عيد الميلاد غير مرفوعة — الاحتفالية ستعمل بلا صوت
              </p>
            )}

            {!bdayCelebrating ? (
              <button
                onClick={celebrateBirthday}
                disabled={bdayBusy || bdaySelected.length === 0}
                className="w-full py-3 rounded-xl font-black text-sm bg-[#ec4899] text-white disabled:opacity-40 transition"
              >
                {bdayBusy ? '…' : `🎉 احتفل وامنح العيديّة (${bdaySelected.length})`}
              </button>
            ) : (
              <button onClick={stopBirthday} className="w-full py-3 rounded-xl font-black text-sm bg-[#8A0303] text-white transition">
                ⏹ إنهاء الاحتفالية
              </button>
            )}

            <p className="text-[10px] text-[#555] text-center mt-3">
              العيديّة محروسة: من استلمها اليوم لن يستلمها مرتين مهما ضغطت.
            </p>
          </>
        )}

        <button onClick={() => setShowBirthday(false)} className="w-full mt-3 py-2 text-[#666] text-xs">إغلاق</button>
      </div>
    </div>
  ) : null;

  // 🎁 مودال السحب المشترك
  const luckyDrawModal = showLuckyDraw && gameState ? (
    <div className="fixed inset-0 z-[200] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4" onClick={closeLuckyModal}>
      <div className="bg-[#0d0d0d] border border-[#C5A059]/40 rounded-2xl p-6 w-full max-w-md shadow-[0_0_40px_rgba(197,160,89,0.2)]" onClick={(e) => e.stopPropagation()} dir="rtl">
        <h3 className="text-xl font-black text-[#C5A059] mb-1 text-center" style={{ fontFamily: 'Amiri, serif' }}>🎁 اختيار رابح</h3>
        <p className="text-[#808080] text-xs text-center mb-5">سحب عشوائي لتوزيع الهدايا — يظهر على شاشة العرض</p>

        {luckyWinners === null ? (
          <>
            {/* نطاق السحب أثناء اللعبة: الأحياء / كل اللاعبين */}
            {luckyIsGame && (
              <div className="mb-4">
                <label className="block text-[#aaa] text-xs mb-2 text-center">نطاق السحب</label>
                <div className="flex gap-2">
                  <button onClick={() => setLuckyPoolMode('alive')} className={`flex-1 py-2 rounded-lg text-xs font-bold border transition ${luckyPoolMode === 'alive' ? 'bg-[#C5A059]/15 text-[#C5A059] border-[#C5A059]/50' : 'bg-black/40 text-[#777] border-[#333]'}`}>❤️ الأحياء فقط</button>
                  <button onClick={() => setLuckyPoolMode('all')} className={`flex-1 py-2 rounded-lg text-xs font-bold border transition ${luckyPoolMode === 'all' ? 'bg-[#C5A059]/15 text-[#C5A059] border-[#C5A059]/50' : 'bg-black/40 text-[#777] border-[#333]'}`}>👥 كل اللاعبين</button>
                </div>
              </div>
            )}

            {/* استبعاد الرابحين السابقين */}
            <button
              onClick={() => setLuckyExcludeWinners(v => !v)}
              className={`w-full flex items-center justify-between px-4 py-2.5 rounded-lg border mb-4 transition ${luckyExcludeWinners ? 'bg-[#8A0303]/15 border-[#8A0303]/50 text-[#e0a0a0]' : 'bg-black/40 border-[#333] text-[#888]'}`}
            >
              <span className="text-xs font-bold">🚫 استبعاد الرابحين السابقين {luckyPastPresent > 0 && <span className="opacity-70">({luckyPastPresent})</span>}</span>
              <span className={`w-9 h-5 rounded-full relative transition ${luckyExcludeWinners ? 'bg-[#8A0303]' : 'bg-[#333]'}`}>
                <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${luckyExcludeWinners ? 'left-0.5' : 'left-[18px]'}`} />
              </span>
            </button>

            <label className="block text-[#aaa] text-sm mb-3 text-center">عدد الفائزين (من {luckyEligibleCount} مؤهّل)</label>
            <div className="flex items-center justify-center gap-5 mb-6">
              <button onClick={() => setLuckyCount((c) => Math.max(1, c - 1))} className="w-11 h-11 rounded-full border border-[#C5A059]/40 text-[#C5A059] text-2xl hover:bg-[#C5A059]/10">−</button>
              <span className="text-4xl font-black text-white w-16 text-center">{Math.max(1, Math.min(luckyCount, luckyEligibleCount || 1))}</span>
              <button onClick={() => setLuckyCount((c) => Math.min(luckyEligibleCount, c + 1))} className="w-11 h-11 rounded-full border border-[#C5A059]/40 text-[#C5A059] text-2xl hover:bg-[#C5A059]/10">+</button>
            </div>
            <button disabled={luckyBusy || luckyEligibleCount < 1} onClick={doLuckyDraw} className="btn-premium w-full py-3 !text-base disabled:opacity-50">
              {luckyBusy ? '... جارٍ السحب' : luckyEligibleCount < 1 ? 'لا لاعبون مؤهّلون' : '🎲 اسحب الفائزين'}
            </button>
          </>
        ) : (
          <>
            <p className="text-center text-[#C5A059] text-sm mb-3">الفائزون {luckyRevealed ? '(ظاهرون على الشاشة)' : '(سرّاً — قبل الكشف)'}:</p>
            <div className="flex flex-wrap justify-center gap-2 mb-5">
              {luckyWinners.map((id) => {
                const pl = gameState.players.find((p: any) => p.physicalId === id);
                return (
                  <div key={id} className="px-3 py-2 rounded-lg bg-[#C5A059]/10 border border-[#C5A059]/40 text-white text-sm flex items-center gap-2">
                    <span className="text-[#C5A059] font-mono font-bold">#{id}</span>
                    <span>{pl?.name || ''}</span>
                  </div>
                );
              })}
            </div>
            {!luckyRevealed ? (
              <div className="flex gap-2">
                <button disabled={luckyBusy} onClick={doLuckyReveal} className="btn-premium flex-1 py-3 !text-base disabled:opacity-50">{luckyBusy ? '...' : '👁️ كشف على الشاشة'}</button>
                <button disabled={luckyBusy} onClick={doLuckyDraw} className="px-4 py-3 border border-[#555] rounded-lg text-[#aaa] hover:text-white hover:border-[#888] text-sm">🔄 إعادة</button>
              </div>
            ) : (
              <p className="text-center text-green-400 text-sm mb-2">✅ تم الكشف على شاشة العرض</p>
            )}
            <button onClick={doLuckyClear} className="w-full mt-3 py-2 text-[#777] text-xs hover:text-white transition-colors">إنهاء السحب</button>
          </>
        )}
      </div>
    </div>
  ) : null;

  // ── 📊 معالجات ملخص النقاط + التعديل اليدوي ──
  const openPointsModal = async () => {
    const mid = (gameState as any)?.matchId;
    if (!mid) { setError('لا يوجد معرّف للعبة الحالية'); return; }
    setPointsModal([]); setPointsExpanded(null); setPointsLoading(true);
    try {
      const res = await fetch(`/api/leader/match/${mid}/points`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` },
      });
      const data = await res.json();
      if (data.success) setPointsModal(data.players || []);
      else { setError(data.error || 'فشل جلب النقاط'); setPointsModal(null); }
    } catch (e: any) { setError(e.message); setPointsModal(null); } finally { setPointsLoading(false); }
  };
  const submitPointsEdit = async () => {
    if (!pointsEdit) return;
    const xp = Math.trunc(Number(editXp) || 0), rr = Math.trunc(Number(editRr) || 0);
    if (!xp && !rr) { setError('أدخل تعديل XP أو RR'); return; }
    setEditBusy(true);
    try {
      const res = await fetch(`/api/leader/match-player/${pointsEdit.matchPlayerId}/adjust`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}` },
        body: JSON.stringify({ xpDelta: xp, rrDelta: rr, reason: editReason }),
      });
      const data = await res.json();
      if (data.success) { setPointsEdit(null); setEditXp(0); setEditRr(0); setEditReason(''); await openPointsModal(); }
      else setError(data.error || 'فشل التعديل');
    } catch (e: any) { setError(e.message); } finally { setEditBusy(false); }
  };

  // ══════════════════════════════════════════════════
  // صفحة الغرفة (Session View)
  // ══════════════════════════════════════════════════
  if (gameState && cockpitOn) {
    const rid = gameState.roomId;
    const resetLocal = (res: any) => setGameState((prev: any) => prev ? {
      ...prev, phase: 'LOBBY', winner: undefined, rolesPool: [], votingState: undefined, discussionState: undefined,
      players: (res?.players || prev.players).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })),
    } : prev);
    const askResetPenalties = async (excluded: number[]) => {
      const scope = (gameState.config as any)?.penaltyScope || 'room';
      const has = gameState.players.some((p: any) => (p.penalties || 0) > 0 && !excluded.includes(p.physicalId));
      if (!has || scope !== 'room') return true;
      return await swalConfirm('⚖️ يوجد لاعبون عليهم عقوبات من اللعبة السابقة.<br/><br/>صفّرها لبدايةٍ جديدة، أو أبقِها (مستوى الغرفة)؟',
        { title: 'العقوبات', confirmText: 'صفّرها', cancelText: 'أبقِها' });
    };
    const host: CockpitHost = {
      alerts: cockpitAlerts,
      dismissAlert: (i) => setCockpitAlerts(prev => prev.filter((_, k) => k !== i)),
      clearAlerts: () => setCockpitAlerts([]),
      gameTimer: gameTimerData ? { remaining: gameTimerRemaining, expired: !!gameTimerData.expired } : null,
      oneNight: {
        running: oneNight, progress: oneNightProgress, roster: oneNightRoster, review: oneNightReview, busy: oneNightBusy,
        start: async (seconds) => { await emit('night:one-start', { roomId: rid, durationSeconds: seconds }); },
        close: async () => { await emit('night:one-close', { roomId: rid }); },
        apply: async (overrides) => {
          setOneNightBusy(true);
          try {
            await emit('night:one-apply', { roomId: rid, overrides });
            await emit('night:resolve', { roomId: rid });
            setOneNightReview(null);
            setOneNightProgress(null);
          } finally { setOneNightBusy(false); }
        },
      },
      policewomanChoice: (gameState as any).policewomanChoice || null,
      setPolicewomanChoice: (v) => setGameState((prev: any) => prev ? { ...prev, policewomanChoice: v } : prev),
      mafiaChatUnread,
      soundOn: leaderSoundOn,
      open: {
        luckyDraw: openLuckyDraw,
        birthday: openBirthday,
        settings: () => setShowSettingsModal(true),
        mixer: () => setMixerOpen(true),
        rename: () => window.dispatchEvent(new CustomEvent('cockpit:open-names')),
        mafiaChat: openMafiaChatModal,
      },
      toggleSound: () => setSoundSrc(soundSrc === 'leader' ? 'display' : 'leader'),
      sound: soundApi,
      reflow: gameState.activityId ? handleReflowSchedule : undefined,
      adjustGameTimer: async (minutes) => { await emit('game:adjust-game-timer', { roomId: rid, deltaMinutes: minutes }); },
      terminate: async () => {
        const res = await emit('room:reset-to-lobby', { roomId: rid });
        if (res?.success) resetLocal(res);
        setExcludedPlayers([]); setShowExcludeUI(false);
      },
      deleteRoom: async () => {
        const res = await emit('room:delete-room', { roomId: rid });
        if (res?.success) { setGameState(null); setInSession(false); fetchActiveGames(); fetchHistory(); }
      },
      closeEvent: async () => {
        const res = await emit('room:close-event', { roomId: rid });
        if (res?.success) { setGameState(null); setInSession(false); }
      },
      leave: () => { setGameState(null); setInSession(false); setSelectedMatch(null); fetchActiveGames(); fetchHistory(); },
      startGeneration: async (excluded = []) => {
        if (gameState.players.length - excluded.length < 6) throw new Error('يجب إضافة 6 لاعبين على الأقل');
        const resetPenalties = await askResetPenalties(excluded);
        if (excluded.length > 0) {
          const res = await emit('room:new-game', { roomId: rid, excludePlayerIds: excluded, resetPenalties });
          if (res?.success) setGameState((prev: any) => prev ? { ...prev, players: (res.players || []).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })), winner: undefined, phase: 'LOBBY' } : prev);
        }
        await startGeneration(rid);
        setExcludedPlayers([]); setShowExcludeUI(false); setInSession(false);
      },
      newGame: async (excluded) => {
        const resetPenalties = await askResetPenalties(excluded);
        if (excluded.length > 0) {
          const res = await emit('room:new-game', { roomId: rid, excludePlayerIds: excluded, resetPenalties });
          if (res?.success) setGameState((prev: any) => prev ? { ...prev, players: (res.players || []).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })), winner: undefined, phase: 'LOBBY' } : prev);
        } else {
          const res = await emit('room:reset-to-lobby', { roomId: rid, resetPenalties });
          if (res?.success) resetLocal(res);
        }
        setExcludedPlayers([]); setShowExcludeUI(false); setInSession(true);
      },
      adminEliminate: async (physicalId) => {
        const p = gameState.players.find((x: any) => x.physicalId === physicalId);
        if (!p) return;
        const res = await emit('admin:eliminate', { roomId: rid, physicalId });
        if (!res?.success) throw new Error(res?.error || 'فشل الإقصاء');
        setGameState((prev: any) => prev ? { ...prev, players: prev.players.map((pl: any) => pl.physicalId === physicalId ? { ...pl, isAlive: false } : pl) } : prev);
        const role = res.role || p.role || 'UNKNOWN';
        setAdminRevealData({ physicalId, name: p.name, role });
        emit('admin:reveal-eliminated', { roomId: rid, physicalId, playerName: p.name, role }).catch(() => {});
      },
      adminReveal: adminRevealData,
      dismissAdminReveal: () => { setAdminRevealData(null); emit('admin:dismiss-reveal', { roomId: rid }).catch(() => {}); },
      showClassic: () => setCockpit(false),
    };
    return (
      <SeatMoveProvider roomId={gameState.roomId} players={gameState.players} spectators={(gameState as any).spectators} photoZone={(gameState as any).photoZone} maxPlayers={gameState.config.maxPlayers} emit={emit} on={on}>
      <AntiCheatProvider roomId={gameState.roomId} on={on} soundOn={() => leaderSoundOnRef.current}>
        <CockpitBoundary onFail={(m) => { setCockpit(false); swalToast('تعذّر عرض القمرة — عُدنا للواجهة القديمة. ' + m.slice(0, 80), 'error'); }}>
          <Cockpit gameState={gameState} setGameState={setGameState as any} emit={emit} on={on} host={host} />
        </CockpitBoundary>
        {/* النوافذ المشتركة تبقى من الصفحة — تُفتح من «الأدوات» */}
        <FixedLayer>{soundMixerPanel}</FixedLayer>
        {mafiaChatModal}
        {settingsModal}
        {luckyDrawModal}
        {birthdayModal}
      </AntiCheatProvider>
      </SeatMoveProvider>
    );
  }

  if (gameState && inSession) {
    return (
      <SeatMoveProvider roomId={gameState.roomId} players={gameState.players} spectators={(gameState as any).spectators} photoZone={(gameState as any).photoZone} maxPlayers={gameState.config.maxPlayers} emit={emit} on={on}>
      <AntiCheatProvider roomId={gameState.roomId} on={on} soundOn={() => leaderSoundOnRef.current}>
      <div className="display-bg min-h-screen font-sans relative overflow-hidden blood-vignette selection:bg-[#8A0303] selection:text-white flex flex-col">
        <div className="relative z-10 w-full h-full flex flex-col flex-1">
          {/* 📌 كلُّ ما يجب أن يُقاس بالشاشة يُعلَّق على body — انظر FixedLayer */}
          <FixedLayer>
            {soundToggleBtn}
            {stingNoticeBadge}
            {soundMixerPanel}
            {mafiaChatBtn}
            {settingsBtn}
          </FixedLayer>
          {/* Header */}
          {/* 🔴 ممنوعٌ `backdrop-blur` على هذا الرأس مهما أغرى المظهر:
              العنصرُ الذي يحمل backdrop-filter يصير هو الإطارَ المرجعيّ لكلّ
              `position:fixed` بداخله. ولوحاتُ الرأس كلّها مثبَّتة — الحضور
              والمقاعد والمراقبة والوصول — فكانت تُحسب بالنسبة لشريطٍ ارتفاعه
              ٦٠ بكسلاً لا بالنسبة للشاشة، فتخرج عن حافّتها وتُقصّ.
              الخلفيّة المعتمة /95 تعطي الأثر البصريّ نفسه بلا هذا الفخّ. */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a2a2a]/60 bg-[#050505]/95 shrink-0">
            <div className="flex items-center gap-3">
              <Image src="/mafia_logo.png" alt="Mafia" width={36} height={36} className="w-[32px] h-[32px] drop-shadow-[0_0_10px_rgba(138,3,3,0.3)]" priority />
              <div className="flex flex-col items-start leading-none">
                <span className="text-base font-black tracking-tight text-[#C5A059]" style={{ fontFamily: 'Amiri, serif' }}>MAFIA</span>
                <span className="flex justify-between w-full text-[8px] font-light text-[#8A0303]" dir="ltr" style={{ fontFamily: 'Amiri, serif' }}>{'CLUB'.split('').map((l: string, i: number) => <span key={i}>{l}</span>)}</span>
              </div>
              <span className="mx-2 text-[#2a2a2a]">|</span>
              <span className="text-[9px] font-mono uppercase tracking-widest text-[#555]">
                <span className="text-[#C5A059] font-bold">SESSION</span>
              </span>
              {/* 🏙️ شريحة المدينة — بلا backdrop-blur (قيد الرأس الموثّق أعلاه) */}
              {gameState.cityName && (
                <span className={`${CITY_STAMP} font-mono tracking-widest`}>🏙️ {gameState.cityName}</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {/* 🎁 زر اختيار رابح — مشترك (كلّ المراحل) */}
              {luckyDrawBtn}
              {/* 🎂 زر عيد الميلاد — مشترك أيضاً */}
              {birthdayBtn}
              {/* 🪑 لوحة نقل/تبادل المقاعد — متاحة في كل المراحل */}
              <SeatMoveBoardToggle />
              {/* 📵 زاوية بلا تصوير — حالة الكتلة والإصلاح وشاشة المصوّر (كلّ المراحل) */}
              <PhotoZoneToggle gameState={gameState} emit={emit} on={on} />
              {/* 🕵️ لوحة المراقبة — متاحة في كل المراحل (على جهاز الليدر وحده) */}
              <AntiCheatToggle />
              <AttendanceMapToggle roomId={gameState.roomId} />
              {/* 🚶 لوحة الوصول + إعادة الترتيب الذكيّة */}
              <ArrivalsPanel roomId={gameState.roomId} gameState={gameState} emit={emit} on={on} />
              {soundMixerBtn}
              {/* زر تعديل الأسماء — Session View */}
              {gameState.players.length > 0 && (
                <button
                  onClick={() => setShowAdminRename(true)}
                  className="text-[#C5A059] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-yellow-400 transition-colors border border-[#C5A059]/30 px-3 py-1.5 hover:border-[#C5A059]"
                >
                  ✏️ تعديل أسماء
                </button>
              )}
              <button
                onClick={() => { setGameState(null); setInSession(false); }}
                className="text-[#555] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-white transition-colors border border-[#2a2a2a] px-3 py-1.5 hover:border-[#555]"
              >
                ← Return
              </button>
            </div>
          </div>

          {/* 🎁 مودال اختيار رابح — مشترك */}
          {luckyDrawModal}
          {birthdayModal}

          {/* Session Content */}
          <div className="flex-1 overflow-y-auto p-6">
            {/* معلومات الغرفة */}
            <div className="bg-black/40 border border-[#2a2a2a] rounded-xl p-6 mb-8 relative overflow-hidden backdrop-blur-md">
              <div className="absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r from-transparent via-[#C5A059]/40 to-transparent opacity-80" />
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-2xl font-black text-white mb-1" style={{ fontFamily: 'Amiri, serif' }}>
                    {gameState.config.gameName}
                  </h2>
                  <p className="text-[#808080] text-[10px] font-mono tracking-widest uppercase">
                    CODE: <span
                      className="text-[#C5A059] select-none cursor-default"
                      style={{ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as any}
                      onContextMenu={(e) => e.preventDefault()}
                      onPointerDown={(e) => { try { (e.currentTarget as any).setPointerCapture?.(e.pointerId); } catch {} startKnock(); }}
                      onPointerUp={(e) => { try { (e.currentTarget as any).releasePointerCapture?.(e.pointerId); } catch {} cancelKnock(); }}
                      onPointerCancel={cancelKnock}
                    >{gameState.roomCode}</span>
                    {toolsUnlocked && <span className="text-[#C5A059]/30">·</span>}
                    {' | '}PIN: <span className="text-[#8A0303]">{gameState.config.displayPin}</span>
                    {' | '}AGENTS: <span className="text-white">{gameState.players.filter((p: any) => !p.seatHeld).length}</span>/{gameState.config.maxPlayers}
                  </p>
                  {/* 🏙️ أختام المكان والتصنيف — جواب «هذي اللعبة بتنحسب وين؟» */}
                  {(gameState.locationName || gameState.cityName || gameState.counted === false) && (
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      {(gameState.locationName || gameState.cityName) && (
                        <span className={CITY_STAMP}>📍 {joinPlace(gameState.locationName, gameState.cityName)}</span>
                      )}
                      {gameState.counted === false ? (
                        <span className={CITY_STAMP_RED}>⚠️ غير محتسبة — بلا مكان</span>
                      ) : gameState.cityName ? (
                        <span className={CITY_STAMP}>🏆 تصنيف {gameState.cityName}{gameState.seasonName ? ` — ${gameState.seasonName}` : ''}</span>
                      ) : null}
                    </div>
                  )}
                  {knockOpen && (
                    <div className="mt-1 flex items-center gap-1" style={{ touchAction: 'manipulation' }}>
                      <input
                        type="tel"
                        inputMode="numeric"
                        autoFocus
                        value={knockCode}
                        onChange={(e) => setKnockCode(e.target.value.replace(/\D/g, ''))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') submitKnock();
                          if (e.key === 'Escape') { setKnockOpen(false); setKnockCode(''); }
                        }}
                        placeholder="··"
                        aria-label="code"
                        className="w-16 bg-transparent border-b border-[#222] text-center text-[#444] text-[10px] font-mono focus:outline-none focus:border-[#333]"
                      />
                      {/* زرّان صغيران: يعملان باللمس (لا Enter في لوحة الأرقام) وبالماوس؛ preventDefault يمنع فقد تركيز الحقل */}
                      <button type="button" aria-hidden tabIndex={-1} onPointerDown={(e) => { e.preventDefault(); submitKnock(); }} className="px-2 py-1 text-[#333] text-[10px] leading-none hover:text-[#666]">✓</button>
                      <button type="button" aria-hidden tabIndex={-1} onPointerDown={(e) => { e.preventDefault(); setKnockOpen(false); setKnockCode(''); }} className="px-2 py-1 text-[#333] text-[10px] leading-none hover:text-[#666]">✕</button>
                    </div>
                  )}
                </div>
                <div className={`flex items-center gap-2`}>
                  <div className={`w-2 h-2 ${isConnected ? 'bg-[#2E5C31] shadow-[0_0_10px_#2E5C31]' : 'bg-[#8A0303]'} animate-pulse`} />
                  <span className="text-[#555] text-[10px] font-mono uppercase">{isConnected ? 'LIVE' : 'OFFLINE'}</span>
                </div>
              </div>
            </div>

            {/* تحكم بعدد اللاعبين + إضافة يدوية */}
            <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
              {/* عدد اللاعبين الأقصى */}
              <div className="flex items-center gap-3">
                <span className="text-[10px] font-mono text-[#808080] tracking-widest uppercase">MAX AGENTS</span>
                <button
                  onClick={async () => {
                    const newMax = Math.max(6, gameState.config.maxPlayers - 1);
                    try {
                      await emit('room:update-max-players', { roomId: gameState.roomId, maxPlayers: newMax });
                      setGameState((prev: any) => prev ? { ...prev, config: { ...prev.config, maxPlayers: newMax } } : prev);
                    } catch {}
                  }}
                  className="w-8 h-8 bg-[#050505] border border-[#2a2a2a] text-[#808080] hover:text-white hover:border-[#555] transition-colors font-mono text-sm"
                >−</button>
                <span className="text-lg font-mono text-white w-8 text-center">{gameState.config.maxPlayers}</span>
                <button
                  onClick={async () => {
                    const newMax = Math.min(50, gameState.config.maxPlayers + 1);
                    try {
                      await emit('room:update-max-players', { roomId: gameState.roomId, maxPlayers: newMax });
                      setGameState((prev: any) => prev ? { ...prev, config: { ...prev.config, maxPlayers: newMax } } : prev);
                    } catch {}
                  }}
                  className="w-8 h-8 bg-[#050505] border border-[#2a2a2a] text-[#808080] hover:text-white hover:border-[#555] transition-colors font-mono text-sm"
                >+</button>
              </div>

              {/* زر إظهار فورم الإضافة — يختفي عند الامتلاء */}
              {gameState.players.length < gameState.config.maxPlayers && (
                <button
                  onClick={() => setShowSessionAddForm(!showSessionAddForm)}
                  className="text-[#C5A059] text-xs font-mono uppercase tracking-[0.15em] hover:text-yellow-400 transition-colors border border-[#C5A059]/30 px-4 py-2 hover:border-[#C5A059]"
                >
                  {showSessionAddForm ? '✕ إلغاء' : '＋ إضافة لاعب'}
                </button>
              )}
            </div>

            {/* فورم إضافة لاعب يدوياً */}
            <AnimatePresence>
              {showSessionAddForm && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="mb-6 overflow-hidden"
                >
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!sessionAddForm.name || !sessionAddForm.physicalId) {
                        setError('الرجاء إدخال الاسم والرقم');
                        return;
                      }
                      if (!gameState.roomId) {
                        setError('لم يتم إنشاء غرفة بعد');
                        return;
                      }
                      // تطبيع رقم الهاتف
                      const rawPhone = sessionAddForm.phone?.trim() || '';
                      const normalizedPhone = rawPhone
                        ? (rawPhone.startsWith('0') ? rawPhone : '0' + rawPhone)
                        : '0700000000';
                      try {
                        const res = await fetch('/api/leader/force-add-player', {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${localStorage.getItem('leader_token') || ''}`,
                          },
                          body: JSON.stringify({
                            roomId: gameState.roomId,
                            physicalId: Number(sessionAddForm.physicalId),
                            name: sessionAddForm.name,
                            phone: normalizedPhone,
                            gender: sessionAddForm.gender,
                            ...(typeof sessionAddForm.noPhoto === 'boolean' ? { noPhoto: sessionAddForm.noPhoto } : {}),
                          }),
                        });
                        const data = await res.json();
                        if (!data.success) throw new Error(data.error);
                        // تحديث الحالة المحلية
                        setGameState((prev: any) => {
                          if (!prev) return prev;
                          const exists = prev.players.find((p: any) => p.physicalId === Number(sessionAddForm.physicalId));
                          if (exists) {
                            return {
                              ...prev,
                              players: prev.players.map((p: any) =>
                                p.physicalId === Number(sessionAddForm.physicalId)
                                  ? { ...p, name: sessionAddForm.name, gender: sessionAddForm.gender }
                                  : p
                              ),
                            };
                          }
                          return {
                            ...prev,
                            players: [...prev.players, {
                              physicalId: Number(sessionAddForm.physicalId),
                              name: sessionAddForm.name,
                              gender: sessionAddForm.gender,
                              isAlive: true,
                            }].sort((a: any, b: any) => a.physicalId - b.physicalId),
                          };
                        });
                        setSessionAddForm({ name: '', physicalId: '', phone: '', gender: 'MALE' });
                        setError('');
                      } catch (err: any) {
                        setError(err.message);
                      }
                    }}
                    className="noir-card p-5 border-[#2a2a2a] space-y-4"
                  >
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[9px] font-mono text-[#808080] mb-1 tracking-widest uppercase">AGENT #</label>
                        <input
                          type="number"
                          value={sessionAddForm.physicalId}
                          onChange={(e) => setSessionAddForm(prev => ({ ...prev, physicalId: e.target.value }))}
                          placeholder="1"
                          min={1}
                          max={gameState.config.maxPlayers}
                          className="w-full p-2.5 bg-[#050505] border border-[#2a2a2a] text-white text-center font-mono focus:border-[#C5A059] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-mono text-[#808080] mb-1 tracking-widest uppercase">NAME</label>
                        <input
                          type="text"
                          value={sessionAddForm.name}
                          onChange={(e) => setSessionAddForm(prev => ({ ...prev, name: e.target.value }))}
                          placeholder="اسم اللاعب"
                          className="w-full p-2.5 bg-[#050505] border border-[#2a2a2a] text-white text-center focus:border-[#C5A059] focus:outline-none"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[9px] font-mono text-[#808080] mb-1 tracking-widest uppercase">PHONE</label>
                        <input
                          type="tel"
                          value={sessionAddForm.phone}
                          onChange={(e) => setSessionAddForm(prev => ({ ...prev, phone: e.target.value }))}
                          placeholder="07XXXXXXXX"
                          dir="ltr"
                          className="w-full p-2.5 bg-[#050505] border border-[#2a2a2a] text-white text-center font-mono focus:border-[#C5A059] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-mono text-[#808080] mb-1 tracking-widest uppercase">GENDER</label>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setSessionAddForm(prev => ({ ...prev, gender: 'MALE' }))}
                            className={`flex-1 py-2.5 text-xs font-mono uppercase border transition-all ${
                              sessionAddForm.gender === 'MALE'
                                ? 'border-[#C5A059] text-[#C5A059] bg-[#C5A059]/10'
                                : 'border-[#2a2a2a] text-[#555] hover:border-[#555]'
                            }`}
                          >♂ ذكر</button>
                          <button
                            type="button"
                            onClick={() => setSessionAddForm(prev => ({ ...prev, gender: 'FEMALE' }))}
                            className={`flex-1 py-2.5 text-xs font-mono uppercase border transition-all ${
                              sessionAddForm.gender === 'FEMALE'
                                ? 'border-[#C5A059] text-[#C5A059] bg-[#C5A059]/10'
                                : 'border-[#2a2a2a] text-[#555] hover:border-[#555]'
                            }`}
                          >♀ أنثى</button>
                        </div>
                      </div>
                    </div>
                    {/* 📸 زاوية بلا تصوير — يظهر حين تكون مفعّلة */}
                    {(gameState as any).photoZone?.on && (
                      <div className="flex gap-2 items-center">
                        <span className="text-[11px] text-orange-200 shrink-0">📸 يقبل التصوير؟</span>
                        {([['نعم', false], ['📵 لا', true]] as const).map(([label, v]) => (
                          <button key={label} type="button"
                            onClick={() => setSessionAddForm(prev => ({ ...prev, noPhoto: prev.noPhoto === v ? null : v }))}
                            className={`flex-1 h-11 text-xs border transition-all ${sessionAddForm.noPhoto === v ? 'border-orange-400 text-orange-200 bg-orange-500/10' : 'border-[#2a2a2a] text-[#777]'}`}>
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      type="submit"
                      className="w-full py-3 bg-[#C5A059]/10 border border-[#C5A059]/40 text-[#C5A059] text-xs font-mono uppercase tracking-widest hover:bg-[#C5A059]/20 transition-all"
                    >
                      ✓ إضافة اللاعب
                    </button>
                  </form>
                </motion.div>
              )}
            </AnimatePresence>

            {/* قائمة اللاعبين */}
            <div className="mb-8">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-xs font-mono tracking-[0.3em] text-[#555] uppercase">
                  AGENTS ROSTER ({gameState.players.length})
                </h3>
                {/* زر تعديل الأرقام */}
                <button
                  onClick={() => {
                    const map: Record<number, number> = {};
                    gameState.players.forEach((p: any) => { map[p.physicalId] = p.physicalId; });
                    setRenumberMap(map);
                    setRenumberError('');
                    setShowRenumberModal(true);
                  }}
                  className="text-[#C5A059] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-yellow-400 transition-colors border border-[#C5A059]/30 px-3 py-1.5 hover:border-[#C5A059]"
                >
                  #️⃣ تعديل الأرقام
                </button>
              </div>

              {/* 🪑 شريط وضع النقل + المقاعد الفارغة كأهداف */}
              <SeatMoveTargets compact />

              {gameState.players.length === 0 ? (
                <div className="text-center py-12 border border-dashed border-[#2a2a2a] rounded-lg">
                  <p className="text-[#555] text-sm font-mono">لا يوجد لاعبين — أضف لاعبين باستخدام الزر أعلاه</p>
                </div>
              ) : (
                <SeatMoveConsumer>{(sm) => (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                  {gameState.players.filter((p: any) => !p.seatHeld).map((p: any) => {
                    const isSessionEditing = sessionEditingId === p.physicalId;
                    const sessionMovingId = sm.movingId;
                    const isSessionMover = sessionMovingId === p.physicalId;
                    const isSessionSwapTarget = sessionMovingId !== null && !isSessionMover;
                    return (
                    <div
                      key={p.physicalId}
                      data-seat-move={sessionMovingId !== null ? '1' : undefined}
                      onClick={() => {
                        if (isSessionMover) sm.cancelMove();                    // لمس بطاقة الناقل = إلغاء
                        else if (isSessionSwapTarget) sm.moveTo(p.physicalId);  // لمس لاعب آخر = تبديل
                      }}
                      className={`relative group rounded-2xl transition-shadow w-fit mx-auto ${
                        isSessionMover ? 'ring-2 ring-sky-400 shadow-[0_0_16px_rgba(56,189,248,0.4)] cursor-pointer'
                        : isSessionSwapTarget ? 'ring-1 ring-sky-500/30 hover:ring-2 hover:ring-sky-400 cursor-pointer'
                        : ''
                      }`}>
                      <MafiaCard
                        playerNumber={p.physicalId}
                        playerName={p.name}
                        role={p.role || ''}
                        isFlipped={false}
                        flippable={false}
                        isAlive={true}
                        size="sm"
                        avatarUrl={p.avatarUrl}
                        rankTier={p.rankTier}
                        cosmetics={(p as any).cosmetics}
                      />
                      {/* 🪑 زر نقل/تبديل المقعد — يظهر عند hover (لمستان؛ خاضع لقفل السرّ في السيرفر) */}
                      {!showExcludeUI && !isSessionEditing && sessionMovingId === null && (
                        <button
                          data-seat-move="1"
                          onClick={(e) => { e.stopPropagation(); sm.beginMove(p.physicalId); }}
                          className="absolute -bottom-2 -right-2 w-6 h-6 rounded-full bg-[#051520] border border-sky-500/60 text-sky-400 flex items-center justify-center opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity hover:bg-sky-950 hover:scale-110 z-20 shadow-lg"
                          title="نقل/تبديل المقعد"
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg>
                        </button>
                      )}
                      {/* زر حذف لاعب — يظهر عند hover */}
                      {!showExcludeUI && !isSessionEditing && sessionMovingId === null && (
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (!(await swalConfirm(`حذف ${p.name} من الغرفة؟`))) return;
                            try {
                              await emit('room:kick-player', { roomId: gameState.roomId, physicalId: p.physicalId });
                            } catch (err: any) {
                              setError(err.message);
                            }
                          }}
                          className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-[#8A0303] border border-red-500 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity hover:scale-110 z-20 text-[10px]"
                          title="حذف اللاعب"
                        >✕</button>
                      )}
                      {/* ✏️ زر تعديل اسم اللاعب — يظهر عند hover في Session View */}
                      {!showExcludeUI && !isSessionEditing && sessionMovingId === null && (
                        <button
                          onClick={() => { setSessionEditingId(p.physicalId); setSessionEditName(p.name); }}
                          className="absolute -top-2 -left-2 w-6 h-6 rounded-full bg-[#1a1a1a] border border-[#C5A059]/50 text-[#C5A059] flex items-center justify-center opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity hover:bg-[#C5A059]/20 hover:scale-110 z-20 text-[10px]"
                          title="تعديل الاسم"
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>
                        </button>
                      )}
                      {/* ✏️ Overlay تعديل الاسم في Session View */}
                      <AnimatePresence>
                        {isSessionEditing && (
                          <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="absolute inset-0 bg-black/90 backdrop-blur-sm rounded-2xl border-2 border-[#C5A059]/50 flex flex-col items-center justify-center p-3 z-30"
                          >
                            <span className="text-[#C5A059] text-[8px] font-mono uppercase tracking-widest mb-1.5 font-bold">EDIT NAME</span>
                            <input
                              type="text"
                              value={sessionEditName}
                              onChange={(e) => setSessionEditName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && sessionEditName.trim()) {
                                  setSessionEditLoading(true);
                                  emit('room:override-player', { roomId: gameState.roomId, physicalId: p.physicalId, name: sessionEditName.trim(), isNew: false })
                                    .then(() => { setSessionEditingId(null); setSessionEditName(''); })
                                    .catch((err: any) => setError(err.message))
                                    .finally(() => setSessionEditLoading(false));
                                }
                                if (e.key === 'Escape') { setSessionEditingId(null); setSessionEditName(''); }
                              }}
                              autoFocus
                              className="w-full p-1.5 bg-[#0c0c0c] border border-[#C5A059]/30 rounded text-white text-center text-xs font-mono focus:border-[#C5A059] focus:outline-none mb-2"
                              dir="rtl"
                            />
                            <div className="flex gap-1.5 w-full">
                              <button
                                onClick={() => {
                                  if (!sessionEditName.trim()) return;
                                  setSessionEditLoading(true);
                                  emit('room:override-player', { roomId: gameState.roomId, physicalId: p.physicalId, name: sessionEditName.trim(), isNew: false })
                                    .then(() => { setSessionEditingId(null); setSessionEditName(''); })
                                    .catch((err: any) => setError(err.message))
                                    .finally(() => setSessionEditLoading(false));
                                }}
                                disabled={sessionEditLoading || !sessionEditName.trim()}
                                className="flex-1 bg-[#C5A059]/20 border border-[#C5A059] text-[#C5A059] py-1 rounded text-[9px] font-mono hover:bg-[#C5A059]/30 disabled:opacity-40"
                              >{sessionEditLoading ? '...' : '✓'}</button>
                              <button
                                onClick={() => { setSessionEditingId(null); setSessionEditName(''); }}
                                className="flex-1 bg-zinc-800 border border-zinc-600 text-zinc-300 py-1 rounded text-[9px] font-mono hover:bg-zinc-700"
                              >✕</button>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                      {/* زر استبعاد من اللعبة القادمة */}
                      {showExcludeUI && (
                        <button
                          onClick={() => setExcludedPlayers(prev => 
                            prev.includes(p.physicalId) 
                              ? prev.filter((id: number) => id !== p.physicalId) 
                              : [...prev, p.physicalId]
                          )}
                          className={`absolute -top-2 -right-2 w-6 h-6 rounded-full border-2 flex items-center justify-center text-xs font-bold transition-all z-10 ${
                            excludedPlayers.includes(p.physicalId)
                              ? 'bg-[#8A0303] border-[#8A0303] text-white'
                              : 'bg-[#111] border-[#555] text-[#555] hover:border-[#8A0303]'
                          }`}
                        >
                          {excludedPlayers.includes(p.physicalId) ? '✕' : '−'}
                        </button>
                      )}
                      {excludedPlayers.includes(p.physicalId) && showExcludeUI && (
                        <div className="absolute inset-0 bg-black/60 rounded-lg flex items-center justify-center">
                          <span className="text-[#8A0303] text-xs font-mono uppercase">مستبعد</span>
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
                )}</SeatMoveConsumer>
              )}

              {/* ═══ المقاعد المحجوزة (Session View) ═══ */}
              {(() => {
                const heldPlayers = gameState.players.filter((p: any) => p.seatHeld === true);
                if (heldPlayers.length === 0) return null;
                return (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="mt-6 bg-black/40 border border-amber-500/20 rounded-xl p-4 relative overflow-hidden"
                  >
                    <div className="absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r from-transparent via-amber-500/40 to-transparent" />
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <span className="text-amber-400">🔒</span>
                        <span className="text-white text-xs font-bold" style={{ fontFamily: 'Amiri, serif' }}>مقاعد محجوزة ({heldPlayers.length})</span>
                      </div>
                      <span className="text-[#808080] text-[8px] font-mono tracking-widest uppercase">HELD 10 MIN</span>
                    </div>
                    <div className="space-y-2">
                      {heldPlayers.map((hp: any) => {
                        const remainMs = (hp.heldUntil || 0) - Date.now();
                        const remainMin = Math.max(0, Math.ceil(remainMs / 60000));
                        return (
                          <div key={hp.physicalId} className="flex items-center justify-between bg-[#0a0a0a] border border-[#2a2a2a] rounded-lg px-3 py-2">
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center font-mono font-bold text-amber-400 text-sm">{hp.physicalId}</div>
                              <div>
                                <p className="text-white text-xs font-medium">{hp.name}</p>
                                <p className="text-[#808080] text-[9px] font-mono">{hp.heldUntil ? `متبقي ~${remainMin} د` : 'محفوظ بقرار الليدر'}</p>
                              </div>
                            </div>
                            <button
                              onClick={async () => {
                                try {
                                  await emit('room:release-held-seat', { roomId: gameState.roomId, physicalId: hp.physicalId });
                                } catch (err: any) { setError(err.message); }
                              }}
                              className="px-3 py-1.5 bg-red-900/30 border border-red-500/40 text-red-400 rounded-lg text-[9px] font-mono uppercase tracking-widest hover:bg-red-900/50 transition-colors"
                            >🔓 فك</button>
                          </div>
                        );
                      })}
                    </div>
                  </motion.div>
                );
              })()}

              {/* ═══ المقاعد المثبّتة من القالب (Pinned Seats) ═══ */}
              {(() => {
                const pinned = (((gameState as any).pinnedSeats) || []) as any[];
                const tail = ((gameState as any).reservedTailSeats) || 0;
                const doors = (((gameState as any).doors) || []) as any[];
                const doorSeats = (((gameState as any).doorSeats) || []) as number[];
                if (pinned.length === 0 && !tail && doors.length === 0 && !templateChanged && !resyncReport) return null;
                return (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="mt-6 bg-black/40 border border-purple-500/20 rounded-xl p-4 relative overflow-hidden"
                  >
                    <div className="absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r from-transparent via-purple-500/40 to-transparent" />
                    <div className={`flex items-center justify-between ${pinnedSeatsExpanded ? 'mb-3' : ''}`}>
                      <button
                        onClick={() => setPinnedSeatsExpanded((v) => !v)}
                        className="flex items-center gap-2 flex-1 min-w-0 text-right"
                        title={pinnedSeatsExpanded ? 'طيّ القسم' : 'فتح القسم'}
                      >
                        <span className={`text-purple-400 text-[10px] transition-transform ${pinnedSeatsExpanded ? 'rotate-90' : ''}`}>▶</span>
                        <span className="text-purple-400">📌</span>
                        <span className="text-white text-xs font-bold" style={{ fontFamily: 'Amiri, serif' }}>المقاعد المثبّتة من القالب ({pinned.length})</span>
                        {templateChanged && !pinnedSeatsExpanded && <span className="w-2 h-2 bg-amber-400 rounded-full animate-pulse" />}
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        {tail > 0 && <span className="text-[#808080] text-[8px] font-mono tracking-widest uppercase">TAIL {tail}</span>}
                        <button
                          onClick={doResyncTemplate}
                          disabled={resyncBusy}
                          title="يسحب آخر نسخة من القالب إلى هذه الغرفة (اللوبي فقط، بلا طرد لاعبين — يبلّغ عن التعارضات)"
                          className={`relative text-[10px] px-2.5 py-1 rounded-lg border transition-colors disabled:opacity-50 ${templateChanged ? 'bg-amber-500/20 border-amber-500/50 text-amber-300 animate-pulse' : 'bg-purple-500/10 border-purple-500/30 text-purple-300 hover:bg-purple-500/20'}`}
                        >
                          {resyncBusy ? '...' : '🔄 تحديث من القالب'}
                          {templateChanged && <span className="absolute -top-1 -left-1 w-2 h-2 bg-amber-400 rounded-full" />}
                        </button>
                      </div>
                    </div>
                    <AnimatePresence initial={false}>
                    {pinnedSeatsExpanded && (
                    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                    {templateChanged && (
                      <p className="text-[10px] text-amber-400 mb-2">🔔 تغيّر القالب المرتبط بالفعالية — اضغط «تحديث من القالب» لتطبيقه على هذه الغرفة.</p>
                    )}
                    {resyncReport && (
                      <div className="mb-3 text-[10px] rounded-lg border border-[#2a2a2a] bg-black/40 p-2 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-emerald-400">✅ تم التحديث — {resyncReport.pinned} مقعد مثبّت.</span>
                          <button onClick={() => setResyncReport(null)} className="text-gray-500 hover:text-white text-[9px]">إخفاء</button>
                        </div>
                        {resyncReport.capacityWarning && <p className="text-amber-400">⚠️ {resyncReport.capacityWarning}</p>}
                        {resyncReport.conflicts.length > 0 ? (
                          <div className="text-rose-300">
                            <p className="font-bold mb-0.5">تعارضات ({resyncReport.conflicts.length}) — لم تُغيَّر مقاعد اللاعبين تلقائياً:</p>
                            {resyncReport.conflicts.map((c, i) => <p key={i}>• {c}</p>)}
                          </div>
                        ) : <p className="text-gray-500">لا تعارضات.</p>}
                      </div>
                    )}

                    {/* الأبواب */}
                    {doors.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap mb-3 pb-3 border-b border-[#1a1a1a]">
                        <span className="text-[10px] text-gray-500 ml-1">الأبواب:</span>
                        {doors.map((d: any, i: number) => (
                          <span key={i} className={`text-[9px] px-2 py-0.5 rounded-full font-bold ${d.type === 'entry' ? 'bg-green-500/15 text-green-400' : 'bg-rose-500/15 text-rose-400'}`}>
                            🚪 {d.type === 'entry' ? 'دخول' : 'خروج'}
                          </span>
                        ))}
                        {doorSeats.length > 0 && <span className="text-[9px] text-gray-500">· مقاعد مجاورة: {doorSeats.join('، ')}</span>}
                      </div>
                    )}

                    {pinned.length === 0 ? (
                      <p className="text-[#808080] text-[10px] font-mono">{doors.length > 0 ? 'لا مقاعد مثبّتة' : `لا مقاعد مثبّتة — ${tail} مقاعد مؤخّرة محجوزة في التوزيع`}</p>
                    ) : (
                      <div className="space-y-2">
                        {pinned.slice().sort((a: any, b: any) => Number(a.seatNumber) - Number(b.seatNumber)).map((ps: any) => {
                          const occupant = gameState.players.find((p: any) => p.physicalId === Number(ps.seatNumber));
                          const filled = !!occupant;
                          return (
                            <div key={ps.seatNumber} className="flex items-center justify-between bg-[#0a0a0a] border border-[#2a2a2a] rounded-lg px-3 py-2">
                              <div className="flex items-center gap-3">
                                <div className={`w-8 h-8 rounded-full flex items-center justify-center font-mono font-bold text-sm ${filled ? 'bg-green-500/10 border border-green-500/30 text-green-400' : 'bg-purple-500/10 border border-purple-500/30 text-purple-400'}`}>{ps.seatNumber}</div>
                                <div>
                                  <p className="text-white text-xs font-medium">{ps.playerName || 'محجوز'}</p>
                                  <p className="text-[9px] font-mono" style={{ color: filled ? '#4ade80' : '#a78bfa' }}>{filled ? 'حاضر ✓' : 'محجوز — بانتظار اللاعب'}</p>
                                </div>
                              </div>
                              <span className="text-[#555] text-[8px] font-mono uppercase tracking-widest">{ps.phone || (ps.playerId ? `#${ps.playerId}` : '')}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    </motion.div>
                    )}
                    </AnimatePresence>
                  </motion.div>
                );
              })()}
            </div>

            {mafiaChatModal}
            {settingsModal}

            {/* ══════ مودال تعديل الأرقام ══════ */}
            <AnimatePresence>
              {showRenumberModal && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
                  onClick={() => setShowRenumberModal(false)}
                >
                  <motion.div
                    initial={{ scale: 0.9, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.9, opacity: 0 }}
                    onClick={(e) => e.stopPropagation()}
                    className="bg-[#0a0a0a] border border-[#2a2a2a] rounded-xl w-full max-w-md max-h-[80vh] flex flex-col overflow-hidden"
                  >
                    {/* Header */}
                    <div className="flex items-center justify-between px-5 py-4 border-b border-[#2a2a2a]">
                      <h3 className="text-lg font-black text-[#C5A059]" style={{ fontFamily: 'Amiri, serif' }}>تعديل أرقام اللاعبين</h3>
                      <button onClick={() => setShowRenumberModal(false)} className="text-[#555] hover:text-white text-xl">✕</button>
                    </div>

                    {/* Error */}
                    {renumberError && (
                      <div className="mx-5 mt-3 p-2 bg-[#8A0303]/20 border border-[#8A0303] text-[#ff6666] text-xs font-mono text-center">
                        {renumberError}
                      </div>
                    )}

                    {/* 🔎 بحث بالاسم أو الرقم */}
                    <div className="px-5 pb-2">
                      <input
                        value={rosterSearch}
                        onChange={e => setRosterSearch(e.target.value)}
                        placeholder="ابحث بالاسم أو الرقم…"
                        className="w-full px-3 py-2 bg-black/40 border border-[#2a2a2a] rounded-lg text-sm text-white placeholder-[#444] focus:outline-none focus:border-[#C5A059]/50"
                      />
                    </div>

                    {/* Table Header */}
                    <div className="grid grid-cols-3 gap-2 px-5 py-3 border-b border-[#1a1a1a] text-[9px] font-mono text-[#808080] uppercase tracking-widest">
                      <span className="text-center">الرقم الجديد</span>
                      <span className="text-center">الرقم القديم</span>
                      <span className="text-right">الاسم</span>
                    </div>

                    {/* Scrollable rows */}
                    <div className="flex-1 overflow-y-auto px-5 py-2">
                      {gameState.players
                        .slice()
                        .filter((p: any) => {
                          const q = rosterSearch.trim();
                          if (!q) return true;
                          return String(p.physicalId).includes(q) || String(p.name || '').includes(q);
                        })
                        .sort((a: any, b: any) => a.physicalId - b.physicalId)
                        .map((p: any) => {
                          const newVal = renumberMap[p.physicalId] ?? p.physicalId;
                          const isChanged = newVal !== p.physicalId;
                          // التحقق من التكرار
                          const allNewValues = Object.values(renumberMap);
                          const isDuplicate = allNewValues.filter(v => v === newVal).length > 1;

                          return (
                            <div key={p.physicalId} className={`grid grid-cols-3 gap-2 items-center py-2 border-b border-[#111] ${isDuplicate ? 'bg-[#8A0303]/10' : ''}`}>
                              {/* الرقم الجديد — input */}
                              <div className="flex justify-center">
                                <input
                                  type="number"
                                  value={newVal}
                                  onChange={(e) => {
                                    const val = e.target.value ? Number(e.target.value) : p.physicalId;
                                    setRenumberMap(prev => ({ ...prev, [p.physicalId]: val }));
                                    setRenumberError('');
                                  }}
                                  min={1}
                                  max={99}
                                  className={`w-16 h-10 text-center font-mono font-black text-lg rounded border ${
                                    isDuplicate
                                      ? 'border-[#8A0303] text-[#ff4444] bg-[#8A0303]/20'
                                      : isChanged
                                        ? 'border-[#C5A059] text-[#C5A059] bg-[#C5A059]/10'
                                        : 'border-[#2a2a2a] text-white bg-[#050505]'
                                  } focus:border-[#C5A059] focus:outline-none`}
                                />
                              </div>
                              {/* الرقم القديم */}
                              <div className="flex justify-center">
                                <span className={`w-10 h-10 flex items-center justify-center font-mono font-bold text-base rounded border ${
                                  isChanged ? 'border-[#555] text-[#555] line-through' : 'border-[#2a2a2a] text-[#808080]'
                                } bg-[#050505]`}>
                                  {p.physicalId}
                                </span>
                              </div>
                              {/* الاسم */}
                              <div className="text-right">
                                <span className="text-white text-sm font-bold" style={{ fontFamily: 'Amiri, serif' }}>{p.name}</span>
                              </div>
                            </div>
                          );
                        })}
                    </div>

                    {/* Footer Actions */}
                    <div className="px-5 py-4 border-t border-[#2a2a2a] flex gap-3">
                      <button
                        onClick={async () => {
                          // بناء قائمة التغييرات
                          const changes = Object.entries(renumberMap).map(([oldId, newId]) => ({
                            oldPhysicalId: Number(oldId),
                            newPhysicalId: Number(newId),
                          }));

                          // التحقق محلياً من التكرار
                          const newIds = changes.map(c => c.newPhysicalId);
                          if (new Set(newIds).size !== newIds.length) {
                            setRenumberError('يوجد أرقام مكررة — كل لاعب يحتاج رقم مختلف');
                            return;
                          }

                          setRenumberLoading(true);
                          setRenumberError('');
                          try {
                            const res = await emit('room:renumber-players', {
                              roomId: gameState.roomId,
                              changes,
                            });
                            if (!res.success) throw new Error(res.error);

                            // تحديث الحالة المحلية فوراً
                            setGameState((prev: any) => {
                              if (!prev) return prev;
                              const updated = prev.players.map((p: any) => {
                                const change = changes.find((c: any) => c.oldPhysicalId === p.physicalId);
                                return change ? { ...p, physicalId: change.newPhysicalId } : p;
                              });
                              updated.sort((a: any, b: any) => a.physicalId - b.physicalId);
                              return { ...prev, players: updated };
                            });

                            setShowRenumberModal(false);
                          } catch (err: any) {
                            setRenumberError(err.message);
                          } finally {
                            setRenumberLoading(false);
                          }
                        }}
                        disabled={renumberLoading}
                        className="flex-1 bg-[#C5A059]/20 border border-[#C5A059] text-[#C5A059] py-3 font-mono uppercase tracking-widest text-xs hover:bg-[#C5A059]/30 disabled:opacity-40 transition-colors"
                      >
                        {renumberLoading ? '...' : '✓ حفظ الأرقام'}
                      </button>
                      <button
                        onClick={() => setShowRenumberModal(false)}
                        className="px-6 py-3 bg-zinc-800 border border-zinc-600 text-zinc-300 font-mono uppercase tracking-widest text-xs hover:bg-zinc-700 transition-colors"
                      >
                        إلغاء
                      </button>
                    </div>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* أزرار التحكم */}
            <div className="flex flex-col items-center gap-4 mb-8">
              {gameState.players.length > 0 && (
                <button
                  onClick={() => {
                    setShowExcludeUI(!showExcludeUI);
                    if (showExcludeUI) setExcludedPlayers([]);
                  }}
                  className="text-[#555] text-xs font-mono uppercase tracking-[0.15em] hover:text-[#C5A059] transition-colors border border-[#2a2a2a] px-4 py-2 hover:border-[#C5A059]"
                >
                  {showExcludeUI ? '✕ إلغاء الاستبعاد' : '👥 استبعاد لاعبين'}
                </button>
              )}

              {showExcludeUI && excludedPlayers.length > 0 && (
                <div className="flex flex-col items-center gap-3">
                  <p className="text-[#8A0303] text-xs font-mono">
                    سيتم استبعاد {excludedPlayers.length} لاعب
                  </p>
                  <button
                    onClick={async () => {
                      try {
                        // حذف كل لاعب محدد واحد واحد
                        for (const pid of excludedPlayers) {
                          await emit('room:kick-player', { roomId: gameState.roomId, physicalId: pid });
                        }
                        // تحديث الحالة المحلية
                        setGameState((prev: any) => prev ? {
                          ...prev,
                          players: prev.players.filter((p: any) => !excludedPlayers.includes(p.physicalId)),
                        } : prev);
                        setExcludedPlayers([]);
                        setShowExcludeUI(false);
                      } catch (err: any) {
                        setError(err.message);
                      }
                    }}
                    className="text-[#8A0303] text-xs font-mono uppercase tracking-[0.15em] hover:text-red-500 transition-colors border border-[#8A0303]/40 px-6 py-2 hover:border-[#8A0303] hover:bg-[#8A0303]/10"
                  >
                    ✓ تأكيد استبعاد {excludedPlayers.length} لاعب
                  </button>
                </div>
              )}

              {/* Night Mode Toggle for Session View */}
              <div className="flex flex-col items-center gap-2 mb-6">
                <span className="text-[#808080] text-[10px] font-mono tracking-widest uppercase">NIGHT PHASE MODE</span>
                <div className="flex bg-[#050505] rounded-xl border border-[#2a2a2a] p-1.5 w-64 mx-auto">
                  <button
                    onClick={async () => {
                      const res = await emit('game:set-night-mode', { roomId: gameState.roomId, mode: 'manual' });
                      if (res?.success) setGameState((prev: any) => ({ ...prev, config: { ...prev.config, nightMode: 'manual' } }));
                    }}
                    className={`flex-1 py-2.5 px-4 rounded-lg text-xs font-mono uppercase tracking-[0.15em] transition-all ${
                      (gameState.config as any).nightMode !== 'auto'
                        ? 'bg-[#1a1a1a] text-white shadow-md border border-[#333]'
                        : 'text-[#666] hover:text-[#aaa]'
                    }`}
                  >
                    MANUAL
                  </button>
                  <button
                    onClick={async () => {
                      const res = await emit('game:set-night-mode', { roomId: gameState.roomId, mode: 'auto' });
                      if (res?.success) setGameState((prev: any) => ({ ...prev, config: { ...prev.config, nightMode: 'auto' } }));
                    }}
                    className={`flex-1 py-2.5 px-4 rounded-lg text-xs font-mono uppercase tracking-[0.15em] transition-all ${
                      (gameState.config as any).nightMode === 'auto'
                        ? 'bg-[#1a1a1a] text-[#C5A059] shadow-md border border-[#C5A059]/40'
                        : 'text-[#666] hover:text-[#aaa]'
                    }`}
                  >
                    AUTO
                  </button>
                </div>
              </div>

              {/* ⏱️ Game Timer Toggle */}
              <div className="flex flex-col items-center gap-2 mb-4">
                <span className="text-[#808080] text-[10px] font-mono tracking-widest uppercase">⏱️ GAME TIMER</span>
                <div className="flex bg-[#050505] rounded-xl border border-[#2a2a2a] p-1.5 mx-auto">
                  {[
                    { label: 'OFF', value: 0 },
                    { label: '30 دقيقة', value: 30 },
                    { label: 'ساعة', value: 60 },
                    { label: 'ساعة ونصف', value: 90 },
                  ].map(opt => {
                    const isActive = opt.value === 0 
                      ? !(gameState.config as any).gameTimerEnabled
                      : (gameState.config as any).gameTimerEnabled && (gameState.config as any).gameTimerMinutes === opt.value;
                    return (
                      <button
                        key={opt.value}
                        onClick={async () => {
                          const res = await emit('game:set-timer', { 
                            roomId: gameState.roomId, 
                            enabled: opt.value > 0,
                            minutes: opt.value || 30,
                          });
                          if (res?.success) setGameState((prev: any) => ({ ...prev, config: { ...prev.config, gameTimerEnabled: opt.value > 0, gameTimerMinutes: opt.value || 30 } }));
                        }}
                        className={`py-2.5 px-3 rounded-lg text-[11px] font-mono transition-all ${
                          isActive
                            ? opt.value === 0 
                              ? 'bg-[#1a1a1a] text-white shadow-md border border-[#333]'
                              : 'bg-[#1a1a1a] text-[#C5A059] shadow-md border border-[#C5A059]/40'
                            : 'text-[#666] hover:text-[#aaa]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* زر بدء اللعبة — يقفز مباشرة لـ ROLE_GENERATION */}
              <button
                onClick={async () => {
                  const effectivePlayers = gameState.players.length - excludedPlayers.length;
                  if (effectivePlayers < 6) {
                    setError('يجب إضافة 6 لاعبين على الأقل');
                    return;
                  }
                  try {
                    const currentScope = (gameState.config as any)?.penaltyScope || 'room';
                    const hasActivePenalties = gameState.players.some((p: any) => (p.penalties || 0) > 0 && !excludedPlayers.includes(p.physicalId));
                    
                    let resetPenalties = true;
                    if (hasActivePenalties && currentScope === 'room') {
                      resetPenalties = (await swalConfirm(
                        '⚖️ يوجد لاعبون عليهم عقوبات من الجيم السابق.\n\n' +
                        '✅ موافق = تصفير العقوبات (بداية جديدة)\n' +
                        '❌ إلغاء = إبقاء العقوبات (مستوى الروم)'
                      ));
                    }

                    if (excludedPlayers.length > 0) {
                      const res = await emit('room:new-game', {
                        roomId: gameState.roomId,
                        excludePlayerIds: excludedPlayers,
                        resetPenalties,
                      });
                      if (res.success) {
                        setGameState((prev: any) => prev ? {
                          ...prev,
                          players: (res.players || []).map((p: any) => ({
                            ...p, isAlive: true, isSilenced: false, role: null,
                          })),
                          winner: undefined,
                          phase: 'LOBBY',
                        } : prev);
                      }
                    }
                    await startGeneration(gameState.roomId);
                    setExcludedPlayers([]);
                    setShowExcludeUI(false);
                    setInSession(false);
                  } catch (err: any) {
                    console.error('❌ Start game error:', err);
                    alert('خطأ: ' + (err.message || 'فشل بدء اللعبة'));
                  }
                }}
                disabled={gameState.players.length - excludedPlayers.length < 6}
                className="btn-premium !px-12 !py-4 !text-lg tracking-widest uppercase disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span>🎮 بدء لعبة جديدة ({gameState.players.length - excludedPlayers.length} لاعب)</span>
              </button>
            </div>

            {/* قسم تاريخ الألعاب السابقة — جدول */}
            {sessionMatches.length > 0 && (
              <div className="mb-8">
                <h3 className="text-xs font-mono tracking-[0.3em] text-[#555] uppercase mb-4">
                  MATCH HISTORY ({sessionMatches.length})
                </h3>

                {/* الجدول */}
                <div className="border border-[#2a2a2a] rounded-lg overflow-hidden">
                  {/* Header */}
                  <div className="grid grid-cols-[50px_1fr_80px_90px] bg-[#0a0a0a] border-b border-[#2a2a2a] px-4 py-2.5">
                    <span className="text-[9px] font-mono text-[#555] uppercase tracking-widest">#</span>
                    <span className="text-[9px] font-mono text-[#555] uppercase tracking-widest">الفائز</span>
                    <span className="text-[9px] font-mono text-[#555] uppercase tracking-widest text-center">المدة</span>
                    <span className="text-[9px] font-mono text-[#555] uppercase tracking-widest text-center">إجراءات</span>
                  </div>

                  {/* Rows */}
                  {sessionMatches.map((match: any, index: number) => {
                    const gameNumber = sessionMatches.length - index; // ترقيم من 1 (الأحدث رقمه الأعلى)
                    const isMafiaWin = match.winner === 'MAFIA';
                    const mins = match.durationSeconds ? Math.floor(match.durationSeconds / 60) : 0;
                    const secs = match.durationSeconds ? match.durationSeconds % 60 : 0;
                    const isActive = selectedMatch?.id === match.id;

                    return (
                      <div
                        key={match.id}
                        className={`grid grid-cols-[50px_1fr_80px_90px] items-center px-4 py-3 border-b border-[#1a1a1a] transition-colors ${
                          isActive ? 'bg-[#C5A059]/5' : 'bg-[#050505] hover:bg-[#0c0c0c]'
                        }`}
                      >
                        {/* رقم اللعبة */}
                        <span className="text-[#C5A059] font-mono text-sm font-bold">{gameNumber}</span>

                        {/* الفائز */}
                        <span className={`text-sm font-bold ${
                          isMafiaWin ? 'text-[#8A0303]' : 'text-[#2E5C31]'
                        }`}>
                          {winnerLabelAr(match.winner)}
                        </span>

                        {/* المدة */}
                        <span className="text-[#808080] font-mono text-xs text-center">
                          {match.durationSeconds ? `${mins}:${secs.toString().padStart(2, '0')}` : '--:--'}
                        </span>

                        {/* زر عرض النتيجة على شاشة العرض */}
                        <div className="flex justify-center">
                          <button
                            onClick={async () => {
                              if (isActive) {
                                setSelectedMatch(null);
                                emit('display:hide-replay', { roomId: gameState.roomId });
                              } else {
                                handleViewMatch(match.id);
                                emit('display:show-replay', {
                                  roomId: gameState.roomId,
                                  matchId: match.id,
                                });
                              }
                            }}
                            className={`text-[10px] font-mono uppercase tracking-wider px-3 py-1.5 rounded border transition-all ${
                              isActive
                                ? 'bg-[#C5A059]/20 border-[#C5A059]/50 text-[#C5A059]'
                                : 'bg-[#111] border-[#2a2a2a] text-[#808080] hover:text-[#C5A059] hover:border-[#C5A059]/30'
                            }`}
                          >
                            {isActive ? '✕ إخفاء' : '📺 عرض'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {error && <p className="text-[#8A0303] mt-2 text-xs font-mono text-center tracking-widest uppercase">{error}</p>}
          </div>

          {/* ═══ مودال تعديل الأسماء (Session View) ═══ */}
          <AnimatePresence>
            {showAdminRename && (
              <motion.div
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => { setShowAdminRename(false); setAdminRenameTarget(null); }}
              >
                <motion.div
                  className="noir-card p-6 mx-4 w-full max-w-md border-[#C5A059]/30 relative"
                  initial={{ scale: 0.9, y: 20 }}
                  animate={{ scale: 1, y: 0 }}
                  exit={{ scale: 0.9, y: 20 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r from-transparent via-[#C5A059]/40 to-transparent" />
                  
                  <h3 className="text-xl font-black text-[#C5A059] mb-1 text-center" style={{ fontFamily: 'Amiri, serif' }}>
                    تعديل الأسماء
                  </h3>
                  <p className="text-[#555] text-[10px] font-mono tracking-widest uppercase text-center mb-6">
                    RENAME AGENTS
                  </p>

                  {/* شبكة أرقام اللاعبين */}
                  <div className="grid grid-cols-5 gap-3 mb-6">
                    {gameState.players.map((p: any) => {
                      const isTarget = adminRenameTarget?.physicalId === p.physicalId;
                      return (
                        <button
                          key={p.physicalId}
                          onClick={() => setAdminRenameTarget({ physicalId: p.physicalId, name: p.name })}
                          className={`flex flex-col items-center gap-1 p-3 bg-[#111] border rounded-lg transition-all group ${
                            isTarget
                              ? 'border-[#C5A059] bg-[#C5A059]/10'
                              : 'border-[#2a2a2a] hover:border-[#C5A059]/50 hover:bg-[#C5A059]/5'
                          }`}
                        >
                          <span className={`text-2xl font-black font-mono transition-colors ${
                            isTarget ? 'text-[#C5A059]' : 'text-white group-hover:text-[#C5A059]'
                          }`}>
                            {p.physicalId}
                          </span>
                          <span className={`text-[8px] font-mono truncate max-w-full transition-colors ${
                            isTarget ? 'text-[#C5A059]/70' : 'text-[#555] group-hover:text-[#C5A059]/50'
                          }`}>
                            {p.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* حقل تعديل الاسم — يظهر عند اختيار لاعب */}
                  <AnimatePresence>
                    {adminRenameTarget && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        className="overflow-hidden mb-4"
                      >
                        <div className="bg-[#0a0a0a] border border-[#C5A059]/30 rounded-lg p-4">
                          <p className="text-[#C5A059] text-[9px] font-mono tracking-widest uppercase mb-2 text-center">
                            AGENT #{adminRenameTarget.physicalId}
                          </p>
                          <input
                            type="text"
                            value={adminRenameTarget.name}
                            onChange={(e) => setAdminRenameTarget(prev => prev ? { ...prev, name: e.target.value } : null)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && adminRenameTarget.name.trim()) {
                                setAdminRenameLoading(true);
                                emit('room:override-player', {
                                  roomId: gameState.roomId,
                                  physicalId: adminRenameTarget.physicalId,
                                  name: adminRenameTarget.name.trim(),
                                  isNew: false,
                                })
                                  .then(() => setAdminRenameTarget(null))
                                  .catch((err: any) => setError(err.message))
                                  .finally(() => setAdminRenameLoading(false));
                              }
                              if (e.key === 'Escape') setAdminRenameTarget(null);
                            }}
                            autoFocus
                            className="w-full p-3 bg-[#050505] border border-[#2a2a2a] rounded text-white text-center font-mono focus:border-[#C5A059] focus:outline-none mb-3"
                            dir="rtl"
                          />
                          <div className="flex gap-2">
                            <button
                              onClick={() => {
                                if (!adminRenameTarget.name.trim()) return;
                                setAdminRenameLoading(true);
                                emit('room:override-player', {
                                  roomId: gameState.roomId,
                                  physicalId: adminRenameTarget.physicalId,
                                  name: adminRenameTarget.name.trim(),
                                  isNew: false,
                                })
                                  .then(() => setAdminRenameTarget(null))
                                  .catch((err: any) => setError(err.message))
                                  .finally(() => setAdminRenameLoading(false));
                              }}
                              disabled={adminRenameLoading || !adminRenameTarget.name.trim()}
                              className="flex-1 py-2.5 bg-[#C5A059]/20 border border-[#C5A059] text-[#C5A059] text-xs font-mono uppercase tracking-widest hover:bg-[#C5A059]/30 transition-all disabled:opacity-40 rounded"
                            >
                              {adminRenameLoading ? '...' : '✓ حفظ'}
                            </button>
                            <button
                              onClick={() => setAdminRenameTarget(null)}
                              className="flex-1 py-2.5 bg-zinc-800 border border-zinc-600 text-zinc-300 text-xs font-mono uppercase tracking-widest hover:bg-zinc-700 transition-all rounded"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <button
                    onClick={() => { setShowAdminRename(false); setAdminRenameTarget(null); }}
                    className="w-full py-2 text-[#555] text-xs font-mono uppercase tracking-widest hover:text-white transition-colors border border-[#2a2a2a] hover:border-[#555]"
                  >
                    إغلاق
                  </button>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── مودال تصفير/إبقاء العقوبات — داخل Session View ── */}
          {(() => {
            if (!pendingNewGameAction || !gameState) return null;
            const gs: any = gameState;
            const penalizedPlayers = gs.players.filter((p: any) => (p.penalties || 0) > 0 && !(pendingNewGameAction.excludePlayerIds || []).includes(p.physicalId));
            const maxPen = gs.config?.maxPenalties || 3;
            return (
            <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4" style={{ zIndex: 9999 }}>
              <div className="bg-[#0a0a0a] border border-[#C5A059]/30 rounded-2xl p-6 sm:p-8 w-full max-w-sm shadow-2xl relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-[3px] bg-gradient-to-r from-transparent via-[#C5A059] to-transparent" />
                <div className="text-center mb-6">
                  <div className="text-3xl mb-3">⚖️</div>
                  <h3 className="text-[#C5A059] text-lg font-bold mb-2" style={{ fontFamily: 'Amiri, serif' }}>العقوبات الفعّالة</h3>
                  <p className="text-[#888] text-xs leading-relaxed" style={{ fontFamily: 'Amiri, serif' }}>
                    يوجد لاعبون عليهم عقوبات من الجيم السابق. ماذا تريد أن تفعل؟
                  </p>
                </div>
                <div className="bg-[#111] border border-[#1a1a1a] rounded-xl p-3 mb-6">
                  {penalizedPlayers.map((p: any) => (
                    <div key={p.physicalId} className="flex items-center justify-between py-1.5 border-b border-[#1a1a1a] last:border-0">
                      <span className="text-white text-xs font-mono">#{p.physicalId} {p.name}</span>
                      <div className="flex gap-1">
                        {Array.from({ length: maxPen }).map((_: any, i: number) => (
                          <span key={i} className={`w-2 h-2 rounded-full ${i < (p.penalties || 0) ? 'bg-red-600 shadow-[0_0_4px_#dc2626]' : 'bg-neutral-800'}`} />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex flex-col gap-3">
                  <button
                    onClick={async () => {
                      const action = pendingNewGameAction;
                      setPendingNewGameAction(null);
                      try {
                        if (action.type === 'new-game-start') {
                          if (action.excludePlayerIds && action.excludePlayerIds.length > 0) {
                            const res = await emit('room:new-game', { roomId: gs.roomId, excludePlayerIds: action.excludePlayerIds, resetPenalties: false });
                            if (res.success) setGameState((prev: any) => prev ? { ...prev, players: (res.players || []).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })), winner: undefined, phase: 'LOBBY' } : prev);
                          }
                          await startGeneration(gs.roomId);
                          setExcludedPlayers([]); setShowExcludeUI(false); setInSession(false);
                        } else if (action.type === 'new-game-return') {
                          const res = await emit('room:new-game', { roomId: gs.roomId, excludePlayerIds: action.excludePlayerIds || [], resetPenalties: false });
                          if (res.success) setGameState((prev: any) => prev ? { ...prev, players: (res.players || []).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })), winner: undefined, phase: 'LOBBY' } : prev);
                          setExcludedPlayers([]); setShowExcludeUI(false); setInSession(true);
                        } else {
                          const res = await emit('room:reset-to-lobby', { roomId: gs.roomId, resetPenalties: false });
                          if (res.success) setGameState((prev: any) => prev ? { ...prev, phase: 'LOBBY', winner: undefined, rolesPool: [], votingState: undefined, discussionState: undefined, players: (res.players || prev.players).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })) } : prev);
                          setExcludedPlayers([]); setShowExcludeUI(false); setInSession(true);
                        }
                      } catch (err: any) { setError(err.message); }
                    }}
                    className="w-full py-3.5 rounded-xl bg-[#1a1a1a] border border-[#C5A059]/40 text-[#C5A059] font-bold text-sm tracking-wide hover:bg-[#222] transition-all shadow-[0_0_15px_rgba(197,160,89,0.1)]"
                    style={{ fontFamily: 'Amiri, serif' }}
                  >
                    ⚠️ إبقاء العقوبات (مستوى الروم)
                  </button>
                  <button
                    onClick={async () => {
                      const action = pendingNewGameAction;
                      setPendingNewGameAction(null);
                      try {
                        if (action.type === 'new-game-start') {
                          if (action.excludePlayerIds && action.excludePlayerIds.length > 0) {
                            const res = await emit('room:new-game', { roomId: gs.roomId, excludePlayerIds: action.excludePlayerIds, resetPenalties: true });
                            if (res.success) setGameState((prev: any) => prev ? { ...prev, players: (res.players || []).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })), winner: undefined, phase: 'LOBBY' } : prev);
                          }
                          await startGeneration(gs.roomId);
                          setExcludedPlayers([]); setShowExcludeUI(false); setInSession(false);
                        } else if (action.type === 'new-game-return') {
                          const res = await emit('room:new-game', { roomId: gs.roomId, excludePlayerIds: action.excludePlayerIds || [], resetPenalties: true });
                          if (res.success) setGameState((prev: any) => prev ? { ...prev, players: (res.players || []).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })), winner: undefined, phase: 'LOBBY' } : prev);
                          setExcludedPlayers([]); setShowExcludeUI(false); setInSession(true);
                        } else {
                          const res = await emit('room:reset-to-lobby', { roomId: gs.roomId, resetPenalties: true });
                          if (res.success) setGameState((prev: any) => prev ? { ...prev, phase: 'LOBBY', winner: undefined, rolesPool: [], votingState: undefined, discussionState: undefined, players: (res.players || prev.players).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })) } : prev);
                          setExcludedPlayers([]); setShowExcludeUI(false); setInSession(true);
                        }
                      } catch (err: any) { setError(err.message); }
                    }}
                    className="w-full py-3.5 rounded-xl bg-[#111] border border-green-800/30 text-green-400 font-bold text-sm tracking-wide hover:bg-[#1a1a1a] transition-all"
                    style={{ fontFamily: 'Amiri, serif' }}
                  >
                    ✅ تصفير العقوبات (بداية جديدة)
                  </button>
                  <button
                    onClick={() => setPendingNewGameAction(null)}
                    className="w-full py-2.5 text-[#555] text-xs font-mono tracking-widest uppercase hover:text-white transition-colors"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            </div>
            );
          })()}
        </div>
      </div>
      </AntiCheatProvider>
      </SeatMoveProvider>
    );
  }

  // ══════════════════════════════════════════════════
  // بعد إنشاء / استعادة اللعبة
  // ══════════════════════════════════════════════════
  if (gameState) {
    return (
      <SeatMoveProvider roomId={gameState.roomId} players={gameState.players} spectators={(gameState as any).spectators} photoZone={(gameState as any).photoZone} maxPlayers={gameState.config.maxPlayers} emit={emit} on={on}>
      <AntiCheatProvider roomId={gameState.roomId} on={on} soundOn={() => leaderSoundOnRef.current}>
      <div className="display-bg min-h-screen font-sans relative overflow-hidden blood-vignette selection:bg-[#8A0303] selection:text-white flex flex-col">
        <div className="relative z-10 w-full h-full flex flex-col flex-1">
          {/* 📌 كلُّ ما يجب أن يُقاس بالشاشة يُعلَّق على body — انظر FixedLayer */}
          <FixedLayer>
            {soundToggleBtn}
            {stingNoticeBadge}
            {soundMixerPanel}
            {mafiaChatBtn}
            {settingsBtn}
          </FixedLayer>
          {mafiaChatModal}
          {settingsModal}
          {/* 🎁 مودال اختيار رابح — مشترك (كلّ المراحل) */}
          {luckyDrawModal}
          {birthdayModal}
          {/* ═══ Unified Global Header ═══ */}
          {/* 🔴 ممنوعٌ `backdrop-blur` على هذا الرأس مهما أغرى المظهر:
              العنصرُ الذي يحمل backdrop-filter يصير هو الإطارَ المرجعيّ لكلّ
              `position:fixed` بداخله. ولوحاتُ الرأس كلّها مثبَّتة — الحضور
              والمقاعد والمراقبة والوصول — فكانت تُحسب بالنسبة لشريطٍ ارتفاعه
              ٦٠ بكسلاً لا بالنسبة للشاشة، فتخرج عن حافّتها وتُقصّ.
              الخلفيّة المعتمة /95 تعطي الأثر البصريّ نفسه بلا هذا الفخّ. */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a2a2a]/60 bg-[#050505]/95 shrink-0">
            {/* Left: Logo + MAFIA CLUB */}
            <div className="flex items-center gap-3">
              <Image src="/mafia_logo.png" alt="Mafia" width={36} height={36} className="w-[32px] h-[32px] drop-shadow-[0_0_10px_rgba(138,3,3,0.3)]" priority />
              <div className="flex flex-col items-start leading-none">
                <span className="text-base font-black tracking-tight text-[#C5A059]" style={{ fontFamily: 'Amiri, serif' }}>MAFIA</span>
                <span className="flex justify-between w-full text-[8px] font-light text-[#8A0303]" dir="ltr" style={{ fontFamily: 'Amiri, serif' }}>{'CLUB'.split('').map((l: string, i: number) => <span key={i}>{l}</span>)}</span>
              </div>
              <span className="mx-2 text-[#2a2a2a]">|</span>
              <span className="text-[9px] font-mono uppercase tracking-widest text-[#555]">
                <span className="text-[#C5A059] font-bold">{gameState.phase}</span>
              </span>
            </div>

            {/* Right: Action Buttons */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {/* 🎁 زر اختيار رابح — مشترك (كلّ المراحل) */}
              {luckyDrawBtn}
              {/* 🎂 زر عيد الميلاد — مشترك أيضاً */}
              {birthdayBtn}
              {/* 🪑 لوحة نقل/تبادل المقاعد — متاحة في كل المراحل (لمستان بلا كتابة) */}
              <SeatMoveBoardToggle />
              {/* 📵 زاوية بلا تصوير — حالة الكتلة والإصلاح وشاشة المصوّر (كلّ المراحل) */}
              <PhotoZoneToggle gameState={gameState} emit={emit} on={on} />
              {/* 🕵️ لوحة المراقبة — متاحة في كل المراحل (على جهاز الليدر وحده) */}
              <AntiCheatToggle />
              <AttendanceMapToggle roomId={gameState.roomId} />
              {/* 🚶 لوحة الوصول + إعادة الترتيب الذكيّة */}
              <ArrivalsPanel roomId={gameState.roomId} gameState={gameState} emit={emit} on={on} />
              {soundMixerBtn}
              {/* زر تعديل الأسماء — يظهر فقط قبل توزيع الأدوار */}
              {(gameState.phase === 'LOBBY' || gameState.phase === 'ROLE_GENERATION') && gameState.players.length > 0 && (
                <button
                  onClick={() => setShowAdminRename(true)}
                  className="text-[#C5A059] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-yellow-400 transition-colors border border-[#C5A059]/30 px-3 py-1.5 hover:border-[#C5A059]"
                >
                  ✏️ تعديل أسماء
                </button>
              )}
              {/* زر الإقصاء الإداري — يظهر فقط أثناء اللعبة */}
              {gameState.phase !== 'LOBBY' && gameState.phase !== 'GAME_OVER' && (
                <button
                  onClick={() => {
                    setShowAdminEliminate(true);
                    // 📋 توثيق «فتح قائمة الإقصاء الإداري» لحظة الفتح (حدث مستقل، إرسال مباشر بلا انتظار رد)
                    import('@/lib/socket').then((m) => { try { m.getSocket().emit('ui:admin-eliminate-open', { roomId: gameState.roomId }); } catch { /* تجاهل */ } }).catch(() => {});
                  }}
                  className="text-[#C5A059] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-yellow-400 transition-colors border border-[#C5A059]/30 px-3 py-1.5 hover:border-[#C5A059]"
                >
                  ⚡ إقصاء
                </button>
              )}
              <button
                onClick={() => { setGameState(null); setInSession(false); setSelectedMatch(null); fetchActiveGames(); fetchHistory(); }}
                className="text-[#555] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-white transition-colors border border-[#2a2a2a] px-3 py-1.5 hover:border-[#555]"
              >
                ← Return
              </button>
              {gameState.activityId && (
                <button
                  onClick={handleReflowSchedule}
                  title="إزاحة الألعاب التي لم تبدأ — يُحدَّث توقّع كل حاجز فوراً"
                  className="text-[#C5A059] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-amber-300 transition-colors border border-[#C5A059]/30 px-3 py-1.5 hover:border-[#C5A059]"
                >
                  🗓️ Reflow
                </button>
              )}
              <button
                onClick={handleCloseRoom}
                className="text-[#8A0303] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-red-500 transition-colors border border-[#8A0303]/30 px-3 py-1.5 hover:border-[#8A0303]"
              >
                ✕ Terminate
              </button>
              <button
                onClick={handleDeleteRoom}
                className="text-[#ff0000] text-[10px] font-mono uppercase tracking-[0.15em] hover:text-red-300 transition-colors border border-[#ff0000]/30 px-3 py-1.5 hover:border-[#ff0000] bg-[#ff0000]/5"
              >
                🗑️ Delete Room
              </button>
            </div>
          </div>

          {/* ═══ مودال الإقصاء الإداري ═══ */}
          <AnimatePresence>
            {showAdminEliminate && (
              <motion.div
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setShowAdminEliminate(false)}
              >
                <motion.div
                  className="noir-card p-6 mx-4 w-full max-w-md border-[#C5A059]/30 relative"
                  initial={{ scale: 0.9, y: 20 }}
                  animate={{ scale: 1, y: 0 }}
                  exit={{ scale: 0.9, y: 20 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r from-transparent via-[#C5A059]/40 to-transparent" />
                  
                  <h3 className="text-xl font-black text-[#C5A059] mb-1 text-center" style={{ fontFamily: 'Amiri, serif' }}>
                    إقصاء إداري
                  </h3>
                  <p className="text-[#555] text-[10px] font-mono tracking-widest uppercase text-center mb-6">
                    ADMIN ELIMINATION
                  </p>

                  {/* شبكة أرقام اللاعبين */}
                  <div className="grid grid-cols-5 gap-3 mb-6">
                    {gameState.players
                      .filter((p: any) => p.isAlive)
                      .map((p: any) => (
                        <button
                          key={p.physicalId}
                          onClick={async () => {
                            if (!(await swalConfirm(`هل أنت متأكد من إقصاء ${p.name} (#${p.physicalId})؟`))) return;
                            try {
                              const res = await emit('admin:eliminate', {
                                roomId: gameState.roomId,
                                physicalId: p.physicalId,
                              });
                              if (!res.success) throw new Error(res.error || 'فشل الإقصاء');
                              // تحديث اللاعب محلياً
                              setGameState(prev => {
                                if (!prev) return prev;
                                return {
                                  ...prev,
                                  players: prev.players.map((pl: any) =>
                                    pl.physicalId === p.physicalId ? { ...pl, isAlive: false } : pl
                                  ),
                                } as any;
                              });
                              setShowAdminEliminate(false);
                              // عرض كارد الإقصاء مع الدور المكشوف
                              setAdminRevealData({
                                physicalId: p.physicalId,
                                name: p.name,
                                role: res.role || p.role || 'UNKNOWN',
                              });
                              // إرسال الكشف لشاشة العرض
                              emit('admin:reveal-eliminated', {
                                roomId: gameState.roomId,
                                physicalId: p.physicalId,
                                playerName: p.name,
                                role: res.role || p.role || 'UNKNOWN',
                              }).catch(() => {});
                            } catch (err: any) {
                              setError(err.message);
                            }
                          }}
                          className="flex flex-col items-center gap-1 p-3 bg-[#111] border border-[#2a2a2a] rounded-lg hover:border-[#8A0303] hover:bg-[#8A0303]/10 transition-all group"
                        >
                          <span className="text-2xl font-black text-white group-hover:text-[#8A0303] transition-colors font-mono">
                            {p.physicalId}
                          </span>
                          <span className="text-[8px] text-[#555] font-mono truncate max-w-full group-hover:text-[#8A0303]/60">
                            {p.name}
                          </span>
                        </button>
                      ))}
                  </div>

                  <button
                    onClick={() => setShowAdminEliminate(false)}
                    className="w-full py-2 text-[#555] text-xs font-mono uppercase tracking-widest hover:text-white transition-colors border border-[#2a2a2a] hover:border-[#555]"
                  >
                    إلغاء
                  </button>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ═══ Overlay كشف دور اللاعب المُقصى ═══ */}
          <AnimatePresence>
            {adminRevealData && (
              <motion.div
                className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 backdrop-blur-md"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                <motion.div
                  initial={{ scale: 0.5, rotateY: 180 }}
                  animate={{ scale: 1, rotateY: 0 }}
                  transition={{ type: 'spring', duration: 0.8 }}
                  className="mb-8"
                >
                  <MafiaCard
                    playerNumber={adminRevealData.physicalId}
                    playerName={adminRevealData.name}
                    role={adminRevealData.role}
                    isFlipped={true}
                    flippable={false}
                    isAlive={false}
                    size="lg"
                    avatarUrl={gameState.players.find((p: any) => p.physicalId === adminRevealData.physicalId)?.avatarUrl}
                    rankTier={gameState.players.find((p: any) => p.physicalId === adminRevealData.physicalId)?.rankTier}
                    cosmetics={(gameState.players.find((p: any) => p.physicalId === adminRevealData.physicalId) as any)?.cosmetics}
                  />
                </motion.div>

                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.5 }}
                  className="text-center"
                >
                  <h3 className="text-2xl font-black text-[#8A0303] mb-2" style={{ fontFamily: 'Amiri, serif' }}>
                    تم الإقصاء الإداري
                  </h3>
                  <p className="text-[#808080] text-xs font-mono uppercase tracking-widest mb-6">
                    ADMIN ELIMINATION — IDENTITY REVEALED
                  </p>
                  <button
                    onClick={() => {
                      // إرسال أمر إخفاء الكشف عن الـ Display
                      emit('admin:dismiss-reveal', { roomId: gameState.roomId }).catch(() => {});
                      setAdminRevealData(null);
                    }}
                    className="btn-premium !px-10 !py-3"
                  >
                    <span>▶ إكمال</span>
                  </button>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ═══ مودال تعديل الأسماء ═══ */}
          <AnimatePresence>
            {showAdminRename && (
              <motion.div
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => { setShowAdminRename(false); setAdminRenameTarget(null); }}
              >
                <motion.div
                  className="noir-card p-6 mx-4 w-full max-w-md border-[#C5A059]/30 relative"
                  initial={{ scale: 0.9, y: 20 }}
                  animate={{ scale: 1, y: 0 }}
                  exit={{ scale: 0.9, y: 20 }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r from-transparent via-[#C5A059]/40 to-transparent" />
                  
                  <h3 className="text-xl font-black text-[#C5A059] mb-1 text-center" style={{ fontFamily: 'Amiri, serif' }}>
                    تعديل الأسماء
                  </h3>
                  <p className="text-[#555] text-[10px] font-mono tracking-widest uppercase text-center mb-6">
                    RENAME AGENTS
                  </p>

                  {/* شبكة أرقام اللاعبين */}
                  <div className="grid grid-cols-5 gap-3 mb-6">
                    {gameState.players.map((p: any) => {
                      const isTarget = adminRenameTarget?.physicalId === p.physicalId;
                      return (
                        <button
                          key={p.physicalId}
                          onClick={() => setAdminRenameTarget({ physicalId: p.physicalId, name: p.name })}
                          className={`flex flex-col items-center gap-1 p-3 bg-[#111] border rounded-lg transition-all group ${
                            isTarget
                              ? 'border-[#C5A059] bg-[#C5A059]/10'
                              : 'border-[#2a2a2a] hover:border-[#C5A059]/50 hover:bg-[#C5A059]/5'
                          }`}
                        >
                          <span className={`text-2xl font-black font-mono transition-colors ${
                            isTarget ? 'text-[#C5A059]' : 'text-white group-hover:text-[#C5A059]'
                          }`}>
                            {p.physicalId}
                          </span>
                          <span className={`text-[8px] font-mono truncate max-w-full transition-colors ${
                            isTarget ? 'text-[#C5A059]/70' : 'text-[#555] group-hover:text-[#C5A059]/50'
                          }`}>
                            {p.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* حقل تعديل الاسم — يظهر عند اختيار لاعب */}
                  <AnimatePresence>
                    {adminRenameTarget && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        className="overflow-hidden mb-4"
                      >
                        <div className="bg-[#0a0a0a] border border-[#C5A059]/30 rounded-lg p-4">
                          <p className="text-[#C5A059] text-[9px] font-mono tracking-widest uppercase mb-2 text-center">
                            AGENT #{adminRenameTarget.physicalId}
                          </p>
                          <input
                            type="text"
                            value={adminRenameTarget.name}
                            onChange={(e) => setAdminRenameTarget(prev => prev ? { ...prev, name: e.target.value } : null)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && adminRenameTarget.name.trim()) {
                                setAdminRenameLoading(true);
                                emit('room:override-player', {
                                  roomId: gameState.roomId,
                                  physicalId: adminRenameTarget.physicalId,
                                  name: adminRenameTarget.name.trim(),
                                  isNew: false,
                                })
                                  .then(() => setAdminRenameTarget(null))
                                  .catch((err: any) => setError(err.message))
                                  .finally(() => setAdminRenameLoading(false));
                              }
                              if (e.key === 'Escape') setAdminRenameTarget(null);
                            }}
                            autoFocus
                            className="w-full p-3 bg-[#050505] border border-[#2a2a2a] rounded text-white text-center font-mono focus:border-[#C5A059] focus:outline-none mb-3"
                            dir="rtl"
                          />
                          <div className="flex gap-2">
                            <button
                              onClick={() => {
                                if (!adminRenameTarget.name.trim()) return;
                                setAdminRenameLoading(true);
                                emit('room:override-player', {
                                  roomId: gameState.roomId,
                                  physicalId: adminRenameTarget.physicalId,
                                  name: adminRenameTarget.name.trim(),
                                  isNew: false,
                                })
                                  .then(() => setAdminRenameTarget(null))
                                  .catch((err: any) => setError(err.message))
                                  .finally(() => setAdminRenameLoading(false));
                              }}
                              disabled={adminRenameLoading || !adminRenameTarget.name.trim()}
                              className="flex-1 py-2.5 bg-[#C5A059]/20 border border-[#C5A059] text-[#C5A059] text-xs font-mono uppercase tracking-widest hover:bg-[#C5A059]/30 transition-all disabled:opacity-40 rounded"
                            >
                              {adminRenameLoading ? '...' : '✓ حفظ'}
                            </button>
                            <button
                              onClick={() => setAdminRenameTarget(null)}
                              className="flex-1 py-2.5 bg-zinc-800 border border-zinc-600 text-zinc-300 text-xs font-mono uppercase tracking-widest hover:bg-zinc-700 transition-all rounded"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <button
                    onClick={() => { setShowAdminRename(false); setAdminRenameTarget(null); }}
                    className="w-full py-2 text-[#555] text-xs font-mono uppercase tracking-widest hover:text-white transition-colors border border-[#2a2a2a] hover:border-[#555]"
                  >
                    إغلاق
                  </button>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── Main Content based on Phase ── */}
          {/* ⏱️ شريط مؤقت اللعبة */}
          {gameTimerData && !gameTimerData.expired && gameState.phase !== 'LOBBY' && gameState.phase !== 'GAME_OVER' && (
            <div className="mx-4 mt-2 mb-1 relative">
              <div className={`px-4 py-2 rounded-xl border flex items-center justify-between font-mono text-sm backdrop-blur-md transition-all ${
                gameTimerRemaining <= 60 
                  ? 'bg-red-900/40 border-red-500/60 animate-pulse' 
                  : gameTimerRemaining <= gameTimerData.totalSeconds * 0.25 
                    ? 'bg-red-900/20 border-red-500/30' 
                    : gameTimerRemaining <= gameTimerData.totalSeconds * 0.5 
                      ? 'bg-yellow-900/20 border-yellow-500/30' 
                      : 'bg-black/40 border-[#2a2a2a]'
              }`}>
                <span className="text-[10px] tracking-widest uppercase text-[#808080]">⏱️ مؤقت اللعبة</span>
                <span className={`font-bold text-lg tabular-nums ${
                  gameTimerRemaining <= 60 ? 'text-red-400' 
                  : gameTimerRemaining <= gameTimerData.totalSeconds * 0.25 ? 'text-red-300' 
                  : gameTimerRemaining <= gameTimerData.totalSeconds * 0.5 ? 'text-yellow-400' 
                  : 'text-[#C5A059]'
                }`}>
                  {Math.floor(gameTimerRemaining / 60).toString().padStart(2, '0')}:{Math.floor(gameTimerRemaining % 60).toString().padStart(2, '0')}
                </span>
                <div className="flex items-center gap-3">
                  {/* شريط التقدم */}
                  <div className="w-24 h-1.5 bg-[#1a1a1a] rounded-full overflow-hidden">
                    <div 
                      className={`h-full rounded-full transition-all duration-1000 ${
                        gameTimerRemaining <= 60 ? 'bg-red-500' 
                        : gameTimerRemaining <= gameTimerData.totalSeconds * 0.25 ? 'bg-red-400' 
                        : gameTimerRemaining <= gameTimerData.totalSeconds * 0.5 ? 'bg-yellow-500' 
                        : 'bg-[#C5A059]'
                      }`}
                      style={{ width: `${Math.min(100, (gameTimerRemaining / gameTimerData.totalSeconds) * 100)}%` }}
                    />
                  </div>
                  {/* زر الإعدادات */}
                  <button
                    onClick={() => setShowTimerAdjust(!showTimerAdjust)}
                    className={`w-7 h-7 flex items-center justify-center rounded-lg border transition-all text-xs ${
                      showTimerAdjust 
                        ? 'bg-[#C5A059]/20 border-[#C5A059] text-[#C5A059]' 
                        : 'bg-[#111] border-[#333] text-[#808080] hover:border-[#C5A059] hover:text-[#C5A059]'
                    }`}
                  >
                    ⚙️
                  </button>
                </div>
              </div>

              {/* قائمة تعديل المدة */}
              <AnimatePresence>
                {showTimerAdjust && (
                  <motion.div
                    initial={{ opacity: 0, y: -8, scaleY: 0.8 }}
                    animate={{ opacity: 1, y: 0, scaleY: 1 }}
                    exit={{ opacity: 0, y: -8, scaleY: 0.8 }}
                    transition={{ duration: 0.2 }}
                    className="absolute top-full left-0 right-0 mt-1 z-40 bg-[#0a0a0a] border border-[#2a2a2a] rounded-xl p-3 backdrop-blur-xl shadow-2xl"
                    style={{ transformOrigin: 'top center' }}
                  >
                    <p className="text-[9px] font-mono text-[#808080] tracking-widest uppercase text-center mb-2">تعديل مدة اللعبة</p>
                    <div className="flex items-center justify-center gap-2">
                      {[
                        { label: '-10', delta: -10, color: 'text-red-400 border-red-500/40 hover:bg-red-500/10' },
                        { label: '-5', delta: -5, color: 'text-red-300 border-red-400/30 hover:bg-red-400/10' },
                        { label: '+5', delta: 5, color: 'text-green-400 border-green-500/30 hover:bg-green-500/10' },
                        { label: '+10', delta: 10, color: 'text-green-300 border-green-400/30 hover:bg-green-400/10' },
                      ].map(opt => (
                        <button
                          key={opt.delta}
                          onClick={async () => {
                            try {
                              const res = await emit('game:adjust-game-timer', {
                                roomId: gameState.roomId,
                                deltaMinutes: opt.delta,
                              });
                              if (!res?.success) setError(res?.error || 'فشل تعديل المدة');
                              setShowTimerAdjust(false);
                            } catch (err: any) {
                              setError(err.message);
                            }
                          }}
                          className={`px-4 py-2 rounded-lg border font-mono text-sm font-bold transition-all ${opt.color}`}
                        >
                          {opt.label} د
                        </button>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-4">
          {gameState.phase === 'LOBBY' && (
            <LeaderLobbyView gameState={gameState} emit={emit} setError={setError} />
          )}

          {gameState.phase === 'ROLE_GENERATION' && (
            <LeaderRoleConfigurator gameState={gameState} emit={emit} setError={setError} />
          )}

          {gameState.phase === 'ROLE_BINDING' && (
            <LeaderRoleBinding gameState={gameState} emit={emit} setError={setError} />
          )}

          {(gameState.phase.startsWith('DAY_')) && (
            <LeaderDayView gameState={gameState} emit={emit} setError={setError} />
          )}

          {(gameState.phase === 'NIGHT' || gameState.phase === 'MORNING_RECAP') && (
            <>
              {/* ═══ Auto Night Control Panel — لوحة تحكم الليدر ═══ */}
              {gameState.phase === 'NIGHT' && (gameState.config as any).nightMode === 'auto' && (
                <div className="mb-4 px-1" dir="rtl">
                  <div className="bg-[#0a0a0a] border border-[#1a1a1a] rounded-2xl p-4">
                    {/* عنوان */}
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-xs font-mono text-[#808080] tracking-widest">🌙 AUTO NIGHT</span>
                      {autoNightProgress && (
                        <span className="text-xs font-mono text-[#C5A059]">
                          {autoNightProgress.submitted} / {autoNightProgress.total} أرسلوا
                        </span>
                      )}
                    </div>

                    {/* 🌙 مدخلُ الليلة الواحدة — زرٌّ صريحٌ لا تبديلٌ صامت.
                        وضعُ الطابور يبقى عاملاً جنبه حتّى تُجرَّب على طاولةٍ حيّة. */}
                    {!oneNight && !oneNightReview && (
                      <button
                        onClick={async () => {
                          try {
                            const r = await emit('night:one-start', {
                              roomId: gameState.roomId,
                              durationSeconds: 60,   // 🔴 مدّةُ الليلة الواحدة مستقلّة — شرائح 15/20/30 للطابور الآليّ كانت تكتب فوقها
                            });
                            if (!r?.success) setError(r?.error || 'تعذّر بدء الليلة');
                          } catch (e: any) { setError(e.message); }
                        }}
                        className="w-full mb-3 py-3 rounded-xl font-black text-sm transition"
                        style={{ background: 'linear-gradient(90deg,#1a1a1a,#111)', border: '1px solid rgba(197,160,89,.45)', color: '#C5A059' }}>
                        🌙 ابدأ الليلة دفعةً واحدة
                        <span className="block text-[10px] font-normal text-[#777] mt-0.5">
                          يختار الجميعُ مرّةً · مراجعةٌ واحدة · بدل ستّ خطوات
                        </span>
                      </button>
                    )}

                    {/* ══════════════════════════════════════
                        🌙 الليلةُ الواحدة — تعلو طابورَ الخطوات
                        تحلّ محلّ ستِّ دوراتٍ من (ضغطة ← اختيار الجميع ← موافقة).
                        ══════════════════════════════════════ */}
                    {oneNightReview ? (
                      <div className="bg-[#111] border border-[#2a2a2a] rounded-xl p-3">
                        <OneNightReview
                          acting={oneNightReview.acting}
                          idle={oneNightReview.idle}
                          alivePlayers={(gameState.players || []).filter((p: any) => p.isAlive)
                            .map((p: any) => ({ physicalId: p.physicalId, name: p.name }))}
                          busy={oneNightBusy}
                          onApply={async (overrides) => {
                            setOneNightBusy(true);
                            try {
                              const a = await emit('night:one-apply', { roomId: gameState.roomId, overrides });
                              if (!a?.success) { setError(a?.error || 'فشل الاعتماد'); return; }
                              const r = await emit('night:resolve', { roomId: gameState.roomId });
                              if (!r?.success) { setError(r?.error || 'فشل حساب الليلة'); return; }
                              setOneNightReview(null);
                              setOneNightProgress(null);
                            } catch (e: any) { setError(e.message); }
                            finally { setOneNightBusy(false); }
                          }}
                        />
                      </div>
                    ) : oneNight ? (
                      <div className="bg-[#111] border border-[#2a2a2a] rounded-xl p-4 text-center space-y-3">
                        <p className="text-[#C5A059] font-black text-base" style={{ fontFamily: 'Amiri, serif' }}>
                          🌙 الليلةُ جارية
                        </p>
                        <p className="text-[#808080] text-xs">
                          {oneNight.acting} فعلاً حقيقيّاً — والبقيّةُ اختياراتٌ بلا أثر
                        </p>
                        {oneNightProgress && (
                          <div>
                            <p className="text-white font-mono text-2xl tabular-nums" dir="ltr">
                              {oneNightProgress.done} / {oneNightProgress.total}
                            </p>
                            <p className="text-[10.5px] text-[#666]">أرسلوا اختيارَهم</p>
                          </div>
                        )}

                        {/* 👥 مَن تأخّر ومَن أرسل — الانتظارُ أوّلاً لأنّه ما تنادي عليه.
                            لا تكشف القائمةُ ما اختاره أحدٌ ولا مَن يملك فعلاً حقيقيّاً. */}
                        {oneNightRoster.length > 0 && (() => {
                          const pending = oneNightRoster.filter(r => !r.submitted);
                          const done = oneNightRoster.filter(r => r.submitted);
                          const Chip = ({ r, waiting }: { r: any; waiting: boolean }) => (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] leading-none ${
                                waiting
                                  ? 'bg-[#C5A059]/10 border-[#C5A059]/35 text-[#C5A059]'
                                  : 'bg-[#1a1a1a] border-[#2a2a2a] text-[#6c6c6c]'
                              }`}
                            >
                              <span className="font-mono tabular-nums opacity-70">{r.seat}</span>
                              <span className="max-w-[7rem] truncate">{r.name}</span>
                            </span>
                          );
                          return (
                            <div className="text-right space-y-2.5 pt-1">
                              <div>
                                <p className="text-[10px] text-[#7a7a7a] mb-1.5">
                                  ⏳ بانتظارهم <span className="font-mono">({pending.length})</span>
                                </p>
                                {pending.length === 0 ? (
                                  <p className="text-[11px] text-[#4a7c59]">أرسل الجميع</p>
                                ) : (
                                  <div className="flex flex-wrap gap-1.5">
                                    {pending.map(r => <Chip key={r.seat} r={r} waiting />)}
                                  </div>
                                )}
                              </div>
                              {done.length > 0 && (
                                <div>
                                  <p className="text-[10px] text-[#7a7a7a] mb-1.5">
                                    ✅ أرسلوا <span className="font-mono">({done.length})</span>
                                  </p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {done.map(r => <Chip key={r.seat} r={r} waiting={false} />)}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                        <button
                          onClick={async () => {
                            try {
                              const r = await emit('night:one-close', { roomId: gameState.roomId });
                              if (!r?.success) setError(r?.error || 'تعذّر الإنهاء');
                            } catch (e: any) { setError(e.message); }
                          }}
                          className="w-full py-2.5 bg-[#1a1a1a] border border-[#C5A059]/40 text-[#C5A059] font-bold text-xs rounded-xl hover:bg-[#C5A059]/10 transition">
                          ⏭️ أنهِ المهلة وانتقلْ للمراجعة
                        </button>
                        <p className="text-[10px] text-[#555] leading-relaxed">
                          مَن لم يُرسل يُملأ اختيارُه عشوائيّاً — والقنّاصُ يُتخطّى لا يُرمى له نرد.
                        </p>
                      </div>
                    ) : autoNightStep ? (
                      <div className="space-y-3">
                        {/* معلومات الخطوة */}
                        <div className="bg-[#111] border border-[#2a2a2a] rounded-xl p-3 text-center">
                          <p className="text-[9px] font-mono text-[#666] tracking-widest uppercase mb-1">CURRENT STEP</p>
                          <p className="text-[#C5A059] font-black text-lg" style={{ fontFamily: 'Amiri, serif' }}>
                            {autoNightStep.roleName}
                          </p>
                          <p className="text-[#555] text-xs font-mono mt-1">
                            #{autoNightStep.performerPhysicalId} — {autoNightStep.performerName}
                          </p>
                          <p className="text-[10px] text-[#444] font-mono mt-1">
                            المدة: {customNightTimer || autoNightStep.timeoutSeconds} ثانية
                          </p>
                          {!autoNightStep.dispatched && (
                            <div className="mt-2 flex items-center justify-center gap-2">
                              {[15, 20, 30].map(t => (
                                <button
                                  key={t}
                                  onClick={() => setCustomNightTimer(t)}
                                  className={`px-3 py-1 rounded text-xs font-mono transition-colors ${
                                    (customNightTimer === t) || (!customNightTimer && autoNightStep.timeoutSeconds === t)
                                      ? 'bg-[#C5A059] text-black font-bold'
                                      : 'bg-[#111] text-[#808080] border border-[#2a2a2a] hover:border-[#C5A059]'
                                  }`}
                                >
                                  {t}s
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* زر بدء الخطوة أو حالة التقدم */}
                        {!autoNightStep.dispatched ? (
                          <button
                            onClick={async () => {
                              // تعيين فوري لمنع الضغط المزدوج
                              setAutoNightStep(prev => prev ? { ...prev, dispatched: true } : null);
                              try {
                                const res = await emit('night:auto-advance-step', { 
                                  roomId: gameState.roomId,
                                  durationSeconds: customNightTimer || autoNightStep.timeoutSeconds
                                });
                                if (!res?.success) {
                                  setError(res?.error || 'فشل بدء الخطوة');
                                  // استعادة الحالة إذا فشل
                                  setAutoNightStep(prev => prev ? { ...prev, dispatched: false } : null);
                                }
                              } catch (err: any) {
                                setError(err.message);
                                setAutoNightStep(prev => prev ? { ...prev, dispatched: false } : null);
                              }
                            }}
                            className="w-full py-3.5 bg-gradient-to-r from-[#C5A059] to-[#b38b47] text-black font-black text-sm rounded-xl hover:from-[#d4af63] hover:to-[#c49b52] transition-all"
                            style={{ boxShadow: '0 0 20px rgba(197,160,89,0.3)' }}
                          >
                            ▶ بدء {autoNightStep.roleName}
                          </button>
                        ) : autoNightApproval ? (
                          <div className="bg-[#111] border border-[#2a2a2a] rounded-xl p-4">
                            <p className="text-center text-[#C5A059] font-bold mb-3">✅ اكتمل الاختيار — مرحلة مراجعة الليدر</p>
                            <div className="space-y-2 max-h-64 overflow-y-auto mb-3">
                              {[...autoNightApproval.choices]
                                .sort((a, b) => {
                                  if (a.isReal && !b.isReal) return -1;
                                  if (!a.isReal && b.isReal) return 1;
                                  return a.physicalId - b.physicalId;
                                })
                                .map((c: any) => {
                                  const isReal = c.isReal;
                                  const isRandom = c.isRandom;
                                  const chooser = gameState.players.find((p: any) => p.physicalId === c.physicalId);
                                  const target = gameState.players.find((p: any) => p.physicalId === c.targetPhysicalId);
                                  
                                  return (
                                    <div key={c.physicalId} className={`p-3 rounded-lg border ${isReal ? 'bg-[#C5A059]/10 border-[#C5A059] shadow-[0_0_10px_rgba(197,160,89,0.2)]' : 'bg-[#222] border-[#333]'}`}>
                                      <div className="flex items-center justify-between mb-2">
                                        <span className={`text-xs font-mono ${isReal ? 'font-black text-white' : 'text-[#ccc]'}`}>
                                          #{chooser?.physicalId} {chooser?.name}
                                          {isReal && <span className="mr-2 px-2 py-0.5 bg-[#C5A059] text-black rounded text-[10px] font-bold">صاحب الدور</span>}
                                          {isRandom ? (
                                            <span className="mr-1 px-1.5 py-0.5 bg-gray-600 text-white rounded text-[9px]">عشوائي</span>
                                          ) : (
                                            <span className="mr-1 px-1.5 py-0.5 bg-[#4CAF50] text-white rounded text-[9px]">يدوي</span>
                                          )}
                                        </span>
                                      </div>
                                      <div className="mt-2 text-left">
                                        <select
                                          className={`text-[11px] bg-black border ${isReal ? 'border-[#C5A059]/50 focus:border-[#C5A059]' : 'border-[#444] opacity-70'} focus:outline-none text-white p-1.5 rounded w-full`}
                                          value={c.targetPhysicalId || ''}
                                          disabled={!isReal}
                                          onChange={(e) => {
                                            if (!isReal) return;
                                            const newChoices = [...autoNightApproval.choices];
                                            const originalIdx = newChoices.findIndex((nc: any) => nc.physicalId === c.physicalId);
                                            if (originalIdx >= 0) {
                                              newChoices[originalIdx].targetPhysicalId = e.target.value ? Number(e.target.value) : null;
                                              setAutoNightApproval({...autoNightApproval, choices: newChoices});
                                            }
                                          }}
                                        >
                                          <option value="">تخطي / لا أحد</option>
                                          {gameState.players.filter((p: any) => p.isAlive).map((p: any) => (
                                            <option key={p.physicalId} value={p.physicalId}>#{p.physicalId} {p.name}</option>
                                          ))}
                                        </select>
                                      </div>
                                    </div>
                                  );
                              })}
                            </div>
                            <button
                              onClick={async () => {
                                try {
                                  const res = await emit('night:auto-approve-step', {
                                    roomId: gameState.roomId,
                                    modifiedChoices: autoNightApproval.choices,
                                    nextIndex: autoNightApproval.nextIndex
                                  });
                                  if (!res?.success) setError(res?.error || 'فشل اعتماد الخطوة');
                                  else {
                                    setAutoNightApproval(null);
                                    // لا نمسح autoNightStep هنا لأن night:auto-step-ready
                                    // يصل قبل الـ callback ويُعيّن الخطوة الجديدة
                                    // مسحه هنا يسبب race condition ويمسح الخطوة الجديدة
                                  }
                                } catch (err: any) { setError(err.message); }
                              }}
                              className="w-full py-2 bg-[#C5A059] text-black font-bold text-sm rounded hover:bg-[#d4af63] transition-colors"
                            >
                              اعتماد الإجراء
                            </button>
                          </div>
                        ) : (
                          <div>
                            {/* شريط التقدم */}
                            {autoNightProgress && (
                              <div>
                                <div className="h-1.5 bg-[#1a1a1a] rounded-full overflow-hidden mb-2">
                                  <div
                                    className="h-full bg-gradient-to-r from-[#C5A059] to-[#b38b47] rounded-full transition-all duration-500"
                                    style={{ width: `${autoNightProgress.total > 0 ? (autoNightProgress.submitted / autoNightProgress.total) * 100 : 0}%` }}
                                  />
                                </div>
                                <p className="text-[10px] text-[#555] font-mono text-center tracking-widest mb-3">
                                  اللاعبون يختارون من أجهزتهم...
                                </p>

                                {/* عرض الخيارات الحية أثناء اختيار اللاعبين */}
                                {autoNightProgress.choices && autoNightProgress.choices.length > 0 && (
                                  <div className="space-y-2 mb-3">
                                    {[...autoNightProgress.choices]
                                      .sort((a, b) => {
                                        if (a.isReal && !b.isReal) return -1;
                                        if (!a.isReal && b.isReal) return 1;
                                        return a.physicalId - b.physicalId;
                                      })
                                      .map((c: any) => {
                                        const isReal = c.isReal;
                                        const chooser = gameState.players.find((p: any) => p.physicalId === c.physicalId);
                                        const target = gameState.players.find((p: any) => p.physicalId === c.targetPhysicalId);
                                        
                                        return (
                                          <div key={c.physicalId} className={`p-2 rounded-lg border ${isReal ? 'bg-[#C5A059]/10 border-[#C5A059]/50 shadow-[0_0_8px_rgba(197,160,89,0.1)]' : 'bg-[#222] border-[#333]'}`}>
                                            <div className="flex items-center justify-between mb-1">
                                              <span className={`text-[11px] font-mono ${isReal ? 'font-bold text-white' : 'text-[#aaa]'}`}>
                                                #{chooser?.physicalId} {chooser?.name}
                                                {isReal && <span className="mr-1 px-1.5 py-0.5 bg-[#C5A059] text-black rounded text-[9px] font-bold">صاحب الدور</span>}
                                              </span>
                                              <span className={`text-[11px] ${isReal ? 'text-[#C5A059] font-bold' : 'text-[#888]'}`}>
                                                ← {target ? `#${target.physicalId} ${target.name}` : 'تخطي'}
                                              </span>
                                            </div>
                                          </div>
                                        );
                                      })}
                                  </div>
                                )}

                                {autoNightProgress.missingPlayers && autoNightProgress.missingPlayers.length > 0 && (
                                  <div className="bg-[#111] border border-[#2a2a2a] rounded-lg p-2 max-h-32 overflow-y-auto">
                                    <p className="text-[9px] text-[#888] font-mono mb-1">في انتظار الإرسال:</p>
                                    <div className="flex flex-wrap gap-1">
                                      {autoNightProgress.missingPlayers.map(p => (
                                        <span key={p.physicalId} className="text-[10px] px-2 py-0.5 bg-[#222] border border-[#333] text-[#ccc] rounded-md">
                                          #{p.physicalId} {p.name}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* زر تخطي (للقناص والقص والسفّاح) */}
                        {/* 🔪 عقود السفّاح — Auto Mode */}
                        {autoNightStep.role === 'ASSASSIN' && gameState.assassinState && (
                          <div className="mb-3 border border-[#6b21a8]/30 rounded-xl p-3 bg-[#0d0015]/60">
                            <div className="flex items-center gap-2 mb-2">
                              <span className="text-lg">🗡️</span>
                              <span className="text-xs font-bold text-purple-300">عقود السفّاح</span>
                              <span className="text-[10px] text-purple-400/60 font-mono mr-auto">
                                {gameState.assassinState.completedCount}/{gameState.assassinState.totalRequired}
                              </span>
                            </div>
                            <div className="h-1 bg-[#1a0030] rounded-full overflow-hidden mb-2">
                              <div
                                className="h-full bg-gradient-to-r from-purple-600 to-purple-400 rounded-full transition-all"
                                style={{
                                  width: `${(gameState.assassinState.completedCount / gameState.assassinState.totalRequired) * 100}%`,
                                }}
                              />
                            </div>
                            <div className="space-y-1">
                              {gameState.assassinState.contracts.map((contract: any, i: number) => {
                                const isCurrent = i === gameState.assassinState.currentContractIndex && !contract.completed;
                                return (
                                  <div key={i} className={`flex items-center gap-2 text-[10px] px-2 py-1 rounded-lg ${
                                    contract.completed ? 'bg-green-900/20 text-green-400' :
                                    isCurrent ? 'bg-purple-900/30 text-purple-300 border border-purple-500/30' :
                                    'bg-[#111] text-[#555]'
                                  }`}>
                                    <span>{contract.completed ? '✅' : isCurrent ? '🎯' : '⏳'}</span>
                                    <span>{contract.descriptionAr || `اغتيال ${contract.targetRole}`}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {autoNightStep.canSkip && !autoNightStep.dispatched && (
                          <button
                            onClick={async () => {
                              try {
                                const res = await emit('night:skip-action', {
                                  roomId: gameState.roomId,
                                  role: autoNightStep.role,
                                });
                                if (res?.success) setAutoNightStep(null);
                              } catch {}
                            }}
                            className="w-full py-2 text-[#666] hover:text-[#999] text-xs font-mono transition-colors"
                          >
                            تخطي ←
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="text-center py-4">
                        <div className="w-8 h-8 border-2 border-[#C5A059]/30 border-t-[#C5A059] rounded-full animate-spin mx-auto mb-2" />
                        <p className="text-[10px] text-[#555] font-mono tracking-widest">
                          جارٍ تحضير الخطوة التالية...
                        </p>
                        <button
                          onClick={async () => {
                            try {
                              await emit('night:retry-auto', { roomId: gameState.roomId });
                            } catch {}
                          }}
                          className="mt-3 px-4 py-1 text-[10px] text-[#C5A059] border border-[#C5A059]/30 rounded hover:bg-[#C5A059]/10 font-mono transition-colors"
                        >
                          🔄 إعادة تشغيل الخطوة
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {/* المانوال فقط — أو MORNING_RECAP (لعرض أحداث الصباح + زر معالجة التقاطعات) */}
              {((gameState.config as any).nightMode !== 'auto' || gameState.phase === 'MORNING_RECAP') && (
                <LeaderNightView gameState={gameState} emit={emit} setError={setError}
                  onRestartAsOne={cockpitFlag && gameState.phase === 'NIGHT' && !(gameState.config as any).isRemote ? restartNightAsOne : undefined} />
              )}
            </>
          )}

          {gameState.phase === 'GAME_OVER' && (
            <div className="flex flex-col items-center justify-center p-12 text-center">
              <div className="text-8xl mb-6 grayscale">
                {gameState.winner === 'MAFIA' ? '🩸' : gameState.winner === 'ASSASSIN' ? '🔪' : gameState.winner === 'JESTER' ? '🤡' : '⚖️'}
              </div>
              <h2 className="text-4xl font-black text-white mb-4" style={{ fontFamily: 'Amiri, serif' }}>
                {gameState.winner === 'MAFIA' ? 'انتصار المافيا' : gameState.winner === 'ASSASSIN' ? 'انتصار السفاح!' : gameState.winner === 'JESTER' ? 'فوز المهرج!' : 'تطهير المدينة'}
              </h2>
              <p className="text-[#808080] font-mono tracking-widest uppercase text-sm mb-8">
                {gameState.winner === 'MAFIA' ? 'ALL CITIZENS ELIMINATED' : gameState.winner === 'ASSASSIN' ? 'CONTRACTS FULFILLED' : gameState.winner === 'JESTER' ? 'THE JESTER WINS' : 'THREAT NEUTRALIZED'}
              </p>

              {/* شبكة كروت مصغرة — المراجعة النهائية لليدر */}
              <div className="flex flex-wrap justify-center gap-3 mb-8">
                {gameState.players.map((p: any) => (
                  <div key={p.physicalId} className="relative">
                    <MafiaCard
                      playerNumber={p.physicalId}
                      playerName={p.name}
                      role={p.role}
                      isFlipped={true}
                      flippable={false}
                      isAlive={p.isAlive}
                      size="sm"
                      avatarUrl={p.avatarUrl}
                      rankTier={p.rankTier}
                      cosmetics={(p as any).cosmetics}
                    />
                    {/* زر الاستبعاد */}
                    {showExcludeUI && (
                      <button
                        onClick={() => setExcludedPlayers(prev => 
                          prev.includes(p.physicalId) 
                            ? prev.filter(id => id !== p.physicalId) 
                            : [...prev, p.physicalId]
                        )}
                        className={`absolute -top-2 -right-2 w-6 h-6 rounded-full border-2 flex items-center justify-center text-xs font-bold transition-all z-10 ${
                          excludedPlayers.includes(p.physicalId)
                            ? 'bg-[#8A0303] border-[#8A0303] text-white'
                            : 'bg-[#111] border-[#555] text-[#555] hover:border-[#8A0303]'
                        }`}
                      >
                        {excludedPlayers.includes(p.physicalId) ? '✕' : '−'}
                      </button>
                    )}
                    {excludedPlayers.includes(p.physicalId) && showExcludeUI && (
                      <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                        <span className="text-[#8A0303] text-xs font-mono uppercase">مستبعد</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* أزرار التحكم */}
              <div className="flex flex-col items-center gap-4">
                {/* 📊 زر ملخص نقاط اللعبة */}
                <button
                  onClick={openPointsModal}
                  className="text-[#C5A059] text-sm font-mono uppercase tracking-[0.15em] hover:text-yellow-400 transition-colors border border-[#C5A059]/50 px-6 py-2.5 hover:border-[#C5A059] hover:bg-[#C5A059]/5 rounded"
                >
                  📊 ملخص نقاط اللعبة
                </button>
                {/* زر انتهت الفعالية — يُغلق الغرفة نهائياً */}
                <button
                  onClick={async () => {
                    if (!(await swalConfirm('🏁 انتهت الفعالية بالكامل؟ ستُغلق الغرفة ولن يتمكن أحد من الدخول إليها.'))) return;
                    try {
                      const res = await emit('room:close-event', { roomId: gameState.roomId });
                      if (res?.success) {
                        setGameState(null);
                        setInSession(false);
                      }
                    } catch (err: any) {
                      setError(err.message);
                    }
                  }}
                  className="text-rose-400 text-xs font-mono uppercase tracking-[0.15em] hover:text-rose-300 transition-colors border border-rose-500/30 px-6 py-2.5 hover:border-rose-400/60 hover:bg-rose-500/5 rounded"
                >
                  🏁 انتهت الفعالية — إغلاق الغرفة
                </button>
                {/* زر تفعيل/إلغاء الاستبعاد */}
                {gameState.players.length > 0 && (
                  <button
                    onClick={() => {
                      setShowExcludeUI(!showExcludeUI);
                      if (showExcludeUI) setExcludedPlayers([]);
                    }}
                    className="text-[#555] text-xs font-mono uppercase tracking-[0.15em] hover:text-[#C5A059] transition-colors border border-[#2a2a2a] px-4 py-2 hover:border-[#C5A059]"
                  >
                    {showExcludeUI ? '✕ إلغاء الاستبعاد' : '👥 استبعاد لاعبين'}
                  </button>
                )}

                {showExcludeUI && excludedPlayers.length > 0 && (
                  <p className="text-[#8A0303] text-xs font-mono">
                    سيتم استبعاد {excludedPlayers.length} لاعب من اللعبة الجديدة
                  </p>
                )}

                {/* Night Mode Toggle */}
                <div className="flex flex-col items-center gap-2 mt-4 mb-2">
                  <span className="text-[#808080] text-[10px] font-mono tracking-widest uppercase">NIGHT PHASE MODE</span>
                  <div className="flex flex-col gap-3">
                    <div className="flex bg-[#050505] rounded-xl border border-[#2a2a2a] p-1.5 w-64 mx-auto">
                      <button
                        onClick={async () => {
                          const res = await emit('game:set-night-mode', { roomId: gameState.roomId, mode: 'manual' });
                          if (res?.success) setGameState((prev: any) => ({ ...prev, config: { ...prev.config, nightMode: 'manual' } }));
                        }}
                        className={`flex-1 py-2.5 px-4 rounded-lg text-xs font-mono uppercase tracking-[0.15em] transition-all ${
                          (gameState.config as any).nightMode !== 'auto'
                            ? 'bg-[#1a1a1a] text-white shadow-md border border-[#333]'
                            : 'text-[#666] hover:text-[#aaa]'
                        }`}
                      >
                        MANUAL
                      </button>
                      <button
                        onClick={async () => {
                          const res = await emit('game:set-night-mode', { roomId: gameState.roomId, mode: 'auto', autoTimeSeconds: 15 });
                          if (res?.success) setGameState((prev: any) => ({ ...prev, config: { ...prev.config, nightMode: 'auto', autoNightTime: 15 } }));
                        }}
                        className={`flex-1 py-2.5 px-4 rounded-lg text-xs font-mono uppercase tracking-[0.15em] transition-all ${
                          (gameState.config as any).nightMode === 'auto'
                            ? 'bg-[#1a1a1a] text-[#C5A059] shadow-md border border-[#C5A059]/40'
                            : 'text-[#666] hover:text-[#aaa]'
                        }`}
                      >
                        AUTO
                      </button>
                    </div>

                    {/* Auto Night Time Input */}
                    <AnimatePresence>
                      {(gameState.config as any).nightMode === 'auto' && (
                        <motion.div 
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          className="flex items-center gap-3 bg-[#0a0a0a] border border-[#2a2a2a] rounded-xl px-4 py-2"
                        >
                          <span className="text-[#808080] text-[10px] font-mono uppercase tracking-widest flex-1 text-right">
                            وقت كل مرحلة (ثواني)
                          </span>
                          <input 
                            type="number"
                            min="5"
                            max="60"
                            defaultValue={(gameState.config as any).autoNightTime || 15}
                            // 🔴 عند الخروج من الحقل لا مع كلّ حرف — كان «20» يرسل 2 ثمّ 20
                            onBlur={async (e) => {
                              const val = parseInt(e.target.value);
                              if (!isNaN(val) && val >= 5) {
                                await emit('game:set-night-mode', { roomId: gameState.roomId, mode: 'auto', autoTimeSeconds: val });
                                setGameState((prev: any) => ({ ...prev, config: { ...prev.config, autoNightTime: val } }));
                              }
                            }}
                            className="w-16 bg-[#111] border border-[#333] rounded px-2 py-1 text-white text-center font-mono text-sm focus:border-[#C5A059] focus:outline-none"
                          />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>

                {/* ⏱️ Game Timer Toggle */}
                <div className="flex flex-col items-center gap-2 mb-4">
                  <span className="text-[#808080] text-[10px] font-mono tracking-widest uppercase">⏱️ GAME TIMER</span>
                  <div className="flex bg-[#050505] rounded-xl border border-[#2a2a2a] p-1.5 mx-auto">
                    {[
                      { label: 'OFF', value: 0 },
                      { label: '30 دقيقة', value: 30 },
                      { label: 'ساعة', value: 60 },
                      { label: 'ساعة ونصف', value: 90 },
                    ].map(opt => {
                      const isActive = opt.value === 0 
                        ? !(gameState.config as any).gameTimerEnabled
                        : (gameState.config as any).gameTimerEnabled && (gameState.config as any).gameTimerMinutes === opt.value;
                      return (
                        <button
                          key={opt.value}
                          onClick={async () => {
                            const res = await emit('game:set-timer', { 
                              roomId: gameState.roomId, 
                              enabled: opt.value > 0,
                              minutes: opt.value || 30,
                            });
                            if (res?.success) setGameState((prev: any) => ({ ...prev, config: { ...prev.config, gameTimerEnabled: opt.value > 0, gameTimerMinutes: opt.value || 30 } }));
                          }}
                          className={`py-2.5 px-3 rounded-lg text-[11px] font-mono transition-all ${
                            isActive
                              ? opt.value === 0 
                                ? 'bg-[#1a1a1a] text-white shadow-md border border-[#333]'
                                : 'bg-[#1a1a1a] text-[#C5A059] shadow-md border border-[#C5A059]/40'
                              : 'text-[#666] hover:text-[#aaa]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* زر بدء لعبة جديدة (مع استبعاد) */}
                <button
                  onClick={async () => {
                    try {
                      const currentScope2 = (gameState.config as any)?.penaltyScope || 'room';
                      const hasActivePenalties = gameState.players.some((p: any) => (p.penalties || 0) > 0 && !excludedPlayers.includes(p.physicalId));
                      
                      // تحديد هل نصفّر العقوبات
                      let resetPenalties = true;
                      if (hasActivePenalties && currentScope2 === 'room') {
                        // سؤال الليدر: تصفير أو إبقاء؟
                        resetPenalties = (await swalConfirm(
                          '⚖️ يوجد لاعبون عليهم عقوبات من الجيم السابق.\n\n' +
                          '✅ موافق = تصفير العقوبات (بداية جديدة)\n' +
                          '❌ إلغاء = إبقاء العقوبات (مستوى الروم)'
                        ));
                      }

                      if (excludedPlayers.length > 0) {
                        const res = await emit('room:new-game', {
                          roomId: gameState.roomId,
                          excludePlayerIds: excludedPlayers,
                          resetPenalties,
                        });
                        if (res.success) {
                          setGameState((prev: any) => prev ? {
                            ...prev,
                            players: (res.players || []).map((p: any) => ({
                              ...p, isAlive: true, isSilenced: false, role: null,
                            })),
                            winner: undefined,
                            phase: 'LOBBY',
                          } : prev);
                        }
                      } else {
                        const res = await emit('room:reset-to-lobby', { roomId: gameState.roomId, resetPenalties });
                        if (res.success) {
                          setGameState((prev: any) => prev ? {
                            ...prev,
                            phase: 'LOBBY',
                            winner: undefined,
                            rolesPool: [],
                            votingState: undefined,
                            discussionState: undefined,
                            players: (res.players || prev.players).map((p: any) => ({
                              ...p, isAlive: true, isSilenced: false, role: null,
                            })),
                          } : prev);
                        }
                      }
                      setExcludedPlayers([]);
                      setShowExcludeUI(false);
                      setInSession(true);
                    } catch (err: any) {
                      console.error('❌ Return to room error:', err);
                      alert('خطأ: ' + (err.message || 'فشل العودة للغرفة'));
                    }
                  }}
                  className="btn-premium !px-10 !py-4 !text-base tracking-widest uppercase"
                >
                  <span>🏠 العودة للغرفة {excludedPlayers.length > 0 ? `(بدون ${excludedPlayers.length} لاعب)` : ''}</span>
                </button>
              </div>
            </div>
          )}

          {/* 📊 مودال ملخص نقاط اللعبة */}
          {pointsModal !== null && (
            <div className="fixed inset-0 z-[200] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setPointsModal(null)}>
              <div className="bg-[#0d0d0d] border border-[#C5A059]/40 rounded-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto shadow-[0_0_40px_rgba(197,160,89,0.15)]" onClick={(e) => e.stopPropagation()} dir="rtl">
                <div className="sticky top-0 bg-[#0d0d0d] border-b border-[#2a2a2a] p-4 flex items-center justify-between z-10">
                  <div>
                    <h3 className="text-[#C5A059] font-black text-lg" style={{ fontFamily: 'Amiri, serif' }}>📊 ملخص نقاط الرانك لهذه اللعبة</h3>
                    {/* 🏙️ إلى أيّ تصنيفٍ تُضاف هذه النقاط */}
                    {gameState?.cityName && (
                      <p className="text-[10px] font-mono tracking-widest text-[#C5A059]/80 mt-1">🏆 تُضاف إلى تصنيف {gameState.cityName}{gameState.seasonName ? ` — ${gameState.seasonName}` : ''}</p>
                    )}
                  </div>
                  <button onClick={() => setPointsModal(null)} className="text-[#888] hover:text-white text-xl leading-none">✕</button>
                </div>
                <div className="p-4">
                  {pointsLoading ? (
                    <p className="text-center text-[#888] py-10 font-mono text-sm">جارٍ التحميل...</p>
                  ) : pointsModal.length === 0 ? (
                    <p className="text-center text-[#888] py-10 font-mono text-sm">لا توجد بيانات</p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-[#666] text-[11px] border-b border-[#2a2a2a]">
                          <th className="text-right py-2 px-2">اللاعب</th>
                          <th className="text-center py-2 px-2 text-green-400">كسب</th>
                          <th className="text-center py-2 px-2 text-rose-400">خسر</th>
                          <th className="text-center py-2 px-2 text-white">المجموع</th>
                          <th className="py-2 px-2"></th>
                        </tr>
                      </thead>
                      {pointsModal.map((pl: any) => (
                        <tbody key={pl.matchPlayerId}>
                          <tr className="border-b border-[#1a1a1a] hover:bg-[#151515]">
                            <td className="py-2.5 px-2">
                              <button onClick={() => setPointsExpanded(pointsExpanded === pl.matchPlayerId ? null : pl.matchPlayerId)} className="flex items-center gap-2 text-white hover:text-[#C5A059] text-right">
                                <span className="text-[9px] text-[#666] w-3">{pointsExpanded === pl.matchPlayerId ? '▼' : '◀'}</span>
                                <span className="font-mono text-[#C5A059] text-xs">#{pl.physicalId}</span>
                                <span className="truncate max-w-[140px]">{pl.playerName}</span>
                              </button>
                            </td>
                            <td className="text-center text-green-400 font-mono">{pl.rrGained > 0 ? `+${pl.rrGained}` : 0}</td>
                            <td className="text-center text-rose-400 font-mono">{pl.rrLost < 0 ? pl.rrLost : 0}</td>
                            <td className={`text-center font-mono font-bold ${pl.rrTotal >= 0 ? 'text-green-400' : 'text-rose-400'}`}>{pl.rrTotal >= 0 ? '+' : ''}{pl.rrTotal}</td>
                            <td className="text-center">
                              <button onClick={() => { setPointsEdit(pl); setEditXp(0); setEditRr(0); setEditReason(''); }} className="text-[#C5A059] hover:text-yellow-400 text-[11px] border border-[#C5A059]/30 px-2 py-1 rounded hover:border-[#C5A059]">✏️ تعديل</button>
                            </td>
                          </tr>
                          {pointsExpanded === pl.matchPlayerId && (
                            <tr className="bg-[#0a0a0a]">
                              <td colSpan={5} className="p-3">
                                <div className="grid grid-cols-2 gap-4 text-[11px]">
                                  <div>
                                    <p className="text-[#888] mb-1.5 font-bold border-b border-[#222] pb-1">نقاط الرانك (RR)</p>
                                    {(!pl.rrBreakdown || pl.rrBreakdown.length === 0) ? <p className="text-[#555]">—</p> : pl.rrBreakdown.map((l: any, i: number) => (
                                      <div key={i} className="flex justify-between py-0.5"><span className="text-[#aaa]">{l.icon} {l.label}</span><span className={l.value >= 0 ? 'text-green-400' : 'text-rose-400'}>{l.value >= 0 ? '+' : ''}{l.value}</span></div>
                                    ))}
                                  </div>
                                  <div>
                                    <p className="text-[#888] mb-1.5 font-bold border-b border-[#222] pb-1">الخبرة (XP) — {pl.xpTotal}</p>
                                    {(!pl.xpBreakdown || pl.xpBreakdown.length === 0) ? <p className="text-[#555]">—</p> : pl.xpBreakdown.map((l: any, i: number) => (
                                      <div key={i} className="flex justify-between py-0.5"><span className="text-[#aaa]">{l.icon} {l.label}</span><span className={l.value >= 0 ? 'text-green-400' : 'text-rose-400'}>{l.value >= 0 ? '+' : ''}{l.value}</span></div>
                                    ))}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </tbody>
                      ))}
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 🔧 مودال التعديل اليدوي لنقاط لاعب في هذه اللعبة */}
          {pointsEdit && (
            <div className="fixed inset-0 z-[210] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => { if (!editBusy) setPointsEdit(null); }}>
              <div className="bg-[#0d0d0d] border border-rose-500/40 rounded-2xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()} dir="rtl">
                <h3 className="text-rose-400 font-bold mb-1">🔧 تعديل يدوي — <span className="text-white">{pointsEdit.playerName}</span></h3>
                <p className="text-[#888] text-[11px] mb-4 leading-relaxed">يُسجَّل كتعديل يدوي لهذه اللعبة (نفس آلية «التعديل اليدوي» في نظام التقدّم) — قيمة موجبة تضيف، وسالبة تخصم.</p>
                <label className="block text-[#aaa] text-xs mb-1">تعديل نقاط الرانك RR (+/−)</label>
                <input type="number" value={editRr} onChange={(e) => setEditRr(Number(e.target.value))} className="w-full bg-[#111] border border-[#2a2a2a] rounded-lg px-3 py-2 text-white mb-3 font-mono" dir="ltr" />
                <label className="block text-[#aaa] text-xs mb-1">تعديل الخبرة XP (+/−)</label>
                <input type="number" value={editXp} onChange={(e) => setEditXp(Number(e.target.value))} className="w-full bg-[#111] border border-[#2a2a2a] rounded-lg px-3 py-2 text-white mb-3 font-mono" dir="ltr" />
                <label className="block text-[#aaa] text-xs mb-1">السبب (اختياري)</label>
                <input type="text" value={editReason} onChange={(e) => setEditReason(e.target.value)} placeholder="سبب التعديل" className="w-full bg-[#111] border border-[#2a2a2a] rounded-lg px-3 py-2 text-white mb-4 text-sm" />
                <div className="flex gap-2">
                  <button disabled={editBusy || (!editXp && !editRr)} onClick={submitPointsEdit} className="btn-premium flex-1 py-2.5 !text-sm disabled:opacity-50">{editBusy ? '...' : 'حفظ التعديل'}</button>
                  <button disabled={editBusy} onClick={() => setPointsEdit(null)} className="px-4 py-2.5 border border-[#555] rounded-lg text-[#aaa] hover:text-white text-sm">إلغاء</button>
                </div>
              </div>
            </div>
          )}

          {error && <p className="text-[#8A0303] mt-6 text-sm font-mono tracking-widest text-center uppercase">{error}</p>}
          </div>
        </div>
      </div>
      </AntiCheatProvider>
      </SeatMoveProvider>
    );
  }

  // ══════════════════════════════════════════════════
  // شاشة إنشاء لعبة + الألعاب النشطة
  // ══════════════════════════════════════════════════
  // 🏙️ اشتقاقات بطاقة الإنشاء: المكان والمدينة اللذان ستُحتسب لهما الغرفة
  const activityCityGroups = groupByCity(availableActivities);
  const locationCityGroups = groupByCity(availableLocations);
  const createActivity = availableActivities.find((a: any) => a.id === selectedActivityId);
  const createLocation = !selectedActivityId ? availableLocations.find((l: any) => l.id === selectedLocationId) : undefined;
  const createPlaceName: string | undefined = createActivity?.locationName || createLocation?.name || undefined;
  const createCityName: string | undefined = createActivity?.cityName || createLocation?.cityName || undefined;
  const createUnranked = !selectedActivityId && !selectedLocationId;

  // 🕵️ لا لوحة مراقبة هنا: الخادم لا يبثّ إشارةً إلا في مباراةٍ جارية، وهذه
  //     الشاشة تعني أنه لا لعبة أصلاً — فالمزوّد يُركَّب مع gameState وحده.
  return (
    <div className="display-bg min-h-screen flex flex-col items-center py-12 px-6 font-sans relative overflow-hidden blood-vignette selection:bg-[#8A0303] selection:text-white">
      <div className="w-full max-w-2xl relative z-10">
        {/* Header */}
        <div className="text-center mb-12 border-b border-[#2a2a2a] pb-8 flex flex-col items-center">
          <motion.div initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5 }} className="mb-4">
             <Image src="/mafia_logo.png" alt="Mafia Club Logo" width={80} height={80} className="select-none w-[60px] h-[60px] drop-shadow-[0_0_15px_rgba(138,3,3,0.3)]" priority />
           </motion.div>
           <h1 className="text-center mb-8">
             <span className="block text-4xl font-black tracking-tight text-[#C5A059] mb-1" style={{ fontFamily: 'Amiri, serif', textShadow: '0 0 20px rgba(138,3,3,0.4)' }}>MAFIA</span>
             <span className="flex justify-between text-xl font-light text-[#8A0303] w-full" dir="ltr" style={{ fontFamily: 'Amiri, serif' }}>{'CLUB'.split('').map((l: string, i: number) => <span key={i}>{l}</span>)}</span>
           </h1>

          <h2 className="text-3xl font-black mb-2 text-white" style={{ fontFamily: 'Amiri, serif' }}>المقر الرئيسي</h2>
          <p className="text-[#808080] text-xs font-mono tracking-[0.2em] uppercase">
            DIRECTOR: <span className="text-[#C5A059]">{leaderName}</span>
          </p>
          <div className="flex items-center justify-center gap-2 mt-4 font-mono">
            <div className={`w-2 h-2 ${isConnected ? 'bg-[#2E5C31] shadow-[0_0_10px_#2E5C31]' : 'bg-[#8A0303]'} animate-pulse`} />
            <span className="text-[#555] text-[10px] tracking-widest uppercase">{isConnected ? 'SERVER CONN_ESTABLISHED' : 'OFFLINE'}</span>
          </div>
        </div>

        {/* ── الألعاب النشطة ── */}
        {activeGames.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-12"
          >
            <h2 className="text-xs font-mono tracking-[0.3em] text-[#555] mb-4 uppercase">ACTIVE ROOMS ({activeGames.length})</h2>
            <div className="space-y-4">
              {activeGames.map(game => (
                <motion.div
                  key={game.roomId}
                  whileHover={{ scale: 1.01 }}
                  className="noir-card p-6 w-full flex items-center justify-between text-right hover:border-[#C5A059]/40 transition-all border-[#2a2a2a] relative"
                >
                  <div className="flex items-center gap-2">
                    {/* زر إغلاق الغرفة (Soft Close — لا تُحذف) */}
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (!(await swalConfirm(`هل تريد إغلاق الغرفة "${game.gameName}"؟\nلن يتم حذف البيانات، فقط إغلاقها.`))) return;
                        emit('room:close', { roomId: game.roomId }).then((res: any) => {
                          if (res?.success) { sessionStorage.removeItem('leader_active_room'); fetchActiveGames(); fetchHistory(); }
                        }).catch(() => {});
                      }}
                      className="w-8 h-8 flex items-center justify-center text-[#555] hover:text-[#C5A059] hover:bg-[#C5A059]/10 border border-[#2a2a2a] hover:border-[#C5A059]/40 transition-all text-xs"
                      title="إغلاق الغرفة (بدون حذف)"
                    >
                      🔒
                    </button>
                    {/* زر حذف الغرفة نهائياً */}
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (!(await swalConfirm(`⚠️ هل تريد حذف الغرفة "${game.gameName}" نهائياً؟`))) return;
                        emit('room:delete-room', { roomId: game.roomId }).then((res: any) => {
                          if (res?.success) { sessionStorage.removeItem('leader_active_room'); fetchActiveGames(); }
                        }).catch(() => {});
                      }}
                      className="w-8 h-8 flex items-center justify-center text-[#555] hover:text-[#ff0000] hover:bg-[#ff0000]/10 border border-[#2a2a2a] hover:border-[#ff0000]/40 transition-all text-xs"
                      title="حذف الغرفة نهائياً"
                    >
                      🗑️
                    </button>
                    <button
                      onClick={() => handleRejoinGame(game)}
                      className="text-[#555] text-xs font-mono uppercase tracking-[0.2em] hover:text-[#C5A059] transition-colors"
                    >
                      RESUME [→]
                    </button>
                  </div>
                  <button
                    onClick={() => handleRejoinGame(game)}
                    className="flex-1 text-right cursor-pointer bg-transparent border-none"
                  >
                    <h3 className="font-black text-white text-xl" style={{ fontFamily: 'Amiri, serif' }}>{game.gameName}</h3>
                    <p className="text-[#808080] text-xs mt-2 font-mono tracking-widest uppercase">
                      CODE: <span className="text-[#C5A059]">{game.roomCode}</span>
                      {' | '}PIN: <span className="text-[#8A0303]">{game.displayPin}</span>
                      {' | '}AGENTS: <span className="text-white">{game.playerCount}</span>/{game.maxPlayers}
                    </p>
                    {/* 🏙️ الفعاليّة والمدينة — والغرفة غير المحتسبة تُعلَّم بالأحمر */}
                    {(game.activityName || game.locationName || game.cityName || game.counted === false) && (
                      <span className="flex flex-wrap gap-2 mt-2">
                        {(game.activityName || game.locationName || game.cityName) && (
                          <span className={CITY_STAMP}>📍 {joinPlace(game.activityName || game.locationName, game.cityName)}</span>
                        )}
                        {game.counted === false && <span className={CITY_STAMP_RED}>⚠️ بلا مكان · غير محتسبة</span>}
                      </span>
                    )}
                  </button>
                </motion.div>
              ))}
            </div>
          </motion.div>
        )}

        {/* ── إنشاء لعبة جديدة ── */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="noir-card p-10 border-[#111]"
        >
          <div className="absolute top-0 left-0 w-full h-[1px] bg-gradient-to-r from-transparent via-[#808080] to-transparent opacity-20" />
          
          <h2 className="text-2xl font-black mb-8 text-center text-white" style={{ fontFamily: 'Amiri, serif' }}>إنشاء غرفة جديدة</h2>

          {/* اسم اللعبة */}
          <div className="mb-6">
            <label className="block text-xs font-mono text-[#808080] mb-2 tracking-widest uppercase">Room Name</label>
            <input
              type="text"
              value={gameName}
              onChange={(e) => setGameName(e.target.value)}
              placeholder="اسم الغرفة..."
              className="w-full p-4 bg-[#050505] border border-[#2a2a2a] text-white text-center text-lg focus:border-[#C5A059] focus:outline-none transition-colors placeholder-[#222]"
              maxLength={50}
            />
          </div>

          <div className="grid grid-cols-3 gap-4 mb-8">
            {/* عدد اللاعبين */}
            <div>
              <label className="block text-[10px] font-mono text-[#808080] mb-2 tracking-widest uppercase text-center">Max Agents</label>
              <div className="flex items-center justify-center gap-2">
                <button onClick={() => setMaxPlayers(Math.max(6, maxPlayers - 1))} className="w-10 h-10 bg-[#050505] border border-[#2a2a2a] text-[#808080] hover:text-white hover:border-[#555] transition-colors font-mono">−</button>
                <input
                  type="number"
                  value={maxPlayers}
                  onChange={(e) => setMaxPlayers(Math.min(27, Math.max(6, parseInt(e.target.value) || 6)))}
                  dir="ltr"
                  className="w-16 p-2 bg-[#050505] border-b border-[#2a2a2a] text-white text-center text-xl font-mono focus:border-[#C5A059] focus:outline-none"
                  min={6} max={27}
                />
                <button onClick={() => setMaxPlayers(Math.min(27, maxPlayers + 1))} className="w-10 h-10 bg-[#050505] border border-[#2a2a2a] text-[#808080] hover:text-white hover:border-[#555] transition-colors font-mono">+</button>
              </div>
            </div>

            {/* عدد التبريرات */}
            <div>
              <label className="block text-[10px] font-mono text-[#808080] mb-2 tracking-widest uppercase text-center">Justifications</label>
              <div className="flex items-center justify-center gap-2">
                <button onClick={() => setMaxJustifications(Math.max(1, maxJustifications - 1))} className="w-10 h-10 bg-[#050505] border border-[#2a2a2a] text-[#808080] hover:text-white hover:border-[#555] transition-colors font-mono">−</button>
                <span className="text-xl font-mono text-white w-16 text-center border-b border-[#2a2a2a] pb-1">{maxJustifications}</span>
                <button onClick={() => setMaxJustifications(Math.min(5, maxJustifications + 1))} className="w-10 h-10 bg-[#050505] border border-[#2a2a2a] text-[#808080] hover:text-white hover:border-[#555] transition-colors font-mono">+</button>
              </div>
            </div>

            {/* الحد الأقصى للعقوبات */}
            <div>
              <label className="block text-[10px] font-mono text-[#808080] mb-2 tracking-widest uppercase text-center">Max Penalties</label>
              <div className="flex items-center justify-center gap-2">
                <button onClick={() => setMaxPenalties(Math.max(1, maxPenalties - 1))} className="w-10 h-10 bg-[#050505] border border-[#2a2a2a] text-[#808080] hover:text-white hover:border-[#555] transition-colors font-mono">−</button>
                <span className="text-xl font-mono text-white w-16 text-center border-b border-[#2a2a2a] pb-1">{maxPenalties}</span>
                <button onClick={() => setMaxPenalties(Math.min(5, maxPenalties + 1))} className="w-10 h-10 bg-[#050505] border border-[#2a2a2a] text-[#808080] hover:text-white hover:border-[#555] transition-colors font-mono">+</button>
              </div>
            </div>

            {/* مستوى العقوبات */}
            <div>
              <label className="block text-[10px] font-mono text-[#808080] mb-2 tracking-widest uppercase text-center">Penalty Scope</label>
              <div className="flex bg-[#050505] rounded-xl border border-[#2a2a2a] p-1 mx-auto max-w-xs">
                <button
                  onClick={() => setPenaltyScope('room')}
                  className={`flex-1 py-2 px-3 rounded-lg text-[11px] font-mono transition-all ${
                    penaltyScope === 'room'
                      ? 'bg-[#1a1a1a] text-[#C5A059] shadow-md border border-[#C5A059]/40'
                      : 'text-[#666] hover:text-[#aaa]'
                  }`}
                >
                  كامل الغرفة
                </button>
                <button
                  onClick={() => setPenaltyScope('game')}
                  className={`flex-1 py-2 px-3 rounded-lg text-[11px] font-mono transition-all ${
                    penaltyScope === 'game'
                      ? 'bg-[#1a1a1a] text-white shadow-md border border-[#333]'
                      : 'text-[#666] hover:text-[#aaa]'
                  }`}
                >
                  كل لعبة
                </button>
              </div>
            </div>
          </div>

          {/* PIN */}
          <div className="mb-8">
            <label className="block text-xs font-mono text-[#808080] mb-2 tracking-widest uppercase text-center">Display PIN (Optional)</label>
            <input
              type="text"
              value={displayPin}
              onChange={(e) => setDisplayPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="AUTO-GENERATED"
              dir="ltr"
              className="w-full p-4 bg-[#050505] border border-[#2a2a2a] text-[#C5A059] text-center font-mono text-xl tracking-[0.4em] focus:border-[#C5A059] focus:outline-none placeholder-[#222]"
              maxLength={6}
            />
          </div>

          {roomOnly ? (
            /* 🔐 غرفة «فعالية خاصة»: بلا نشاط ولا مكان — لا تظهر في التطبيق، والدخول بكودها فقط */
            <div className="mb-10 p-4 border border-[#C5A059]/30 bg-[#C5A059]/5 text-center space-y-1" dir="rtl">
              <p className="text-[#C5A059] text-sm font-bold">🔐 فعالية خاصة</p>
              <p className="text-[#999] text-xs leading-relaxed">الغرفة ما بتظهر بالتطبيق ولا بقائمة الشاشات. اللاعب بيدخلها بالكود اللي بيطلع على الشاشة، والشاشة بتنفتح بالكود والرقم السرّي.</p>
              <p className="text-[#666] text-[11px]">ما بتنحسب على الرتب، وما إلها علاقة بحجوزات الليلة.</p>
            </div>
          ) : (<>
          {/* ربط بنشاط (اختياري) */}
          <div className="mb-10">
            <label className="block text-xs font-mono text-[#808080] mb-2 tracking-widest uppercase text-center">Link to Activity (اختياري)</label>
            {/* 🏙️ الخيارات مجمّعة بالمدينة ويُذكر المكان في كلّ خيار — الشكل القديم (بلا مكان) يُعرض كما كان */}
            <select
              value={selectedActivityId || ''}
              onChange={(e) => setSelectedActivityId(e.target.value ? Number(e.target.value) : null)}
              className="w-full p-4 bg-[#050505] border border-[#2a2a2a] text-white text-center font-mono focus:border-[#C5A059] focus:outline-none appearance-none cursor-pointer"
              dir="rtl"
            >
              <option value="">— بدون نشاط —</option>
              {activityCityGroups.map((g) => {
                const opts = g.rows.map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {a.name}{a.locationName ? ` — ${joinPlace(a.locationName, a.cityName)}` : ''} — {new Date(a.date).toLocaleDateString('ar-JO-u-nu-latn', { month: 'short', day: 'numeric' })}
                  </option>
                ));
                return g.label ? <optgroup key={g.key} label={`🏙️ ${g.label}`}>{opts}</optgroup> : opts;
              })}
            </select>
            {/* 📍 منتقي المكان — يظهر فقط عند «بدون نشاط» لتُحتسب الغرفة لمدينةٍ ما */}
            {!selectedActivityId && availableLocations.length > 0 && (
              <div className="mt-3">
                <label className="block text-xs font-mono text-[#808080] mb-2 tracking-widest uppercase text-center">Venue · اختر المكان ليُحتسب</label>
                <select
                  value={selectedLocationId || ''}
                  onChange={(e) => setSelectedLocationId(e.target.value ? Number(e.target.value) : null)}
                  className="w-full p-4 bg-[#050505] border border-[#2a2a2a] text-white text-center font-mono focus:border-[#C5A059] focus:outline-none appearance-none cursor-pointer"
                  dir="rtl"
                >
                  <option value="">— بلا مكان —</option>
                  {locationCityGroups.map((g) => {
                    const opts = g.rows.map((l: any) => (
                      <option key={l.id} value={l.id}>{l.name}{!g.label && l.cityName ? ` · ${l.cityName}` : ''}</option>
                    ));
                    return g.label ? <optgroup key={g.key} label={`🏙️ ${g.label}`}>{opts}</optgroup> : opts;
                  })}
                </select>
              </div>
            )}
            {/* أختام ما قبل الإنشاء: المكان والمدينة، والتصنيف والموسم — لا تخمين في الواجهة */}
            <div className="flex flex-wrap items-center justify-center gap-2 mt-3">
              {createPlaceName || createCityName ? (
                <>
                  <span className={CITY_STAMP}>📍 {joinPlace(createPlaceName, createCityName)}</span>
                  {createCityName && (
                    <span className={CITY_STAMP}>🏆 ستُحتسب لتصنيف {createCityName}{activeSeasonName ? ` — ${activeSeasonName}` : ''}</span>
                  )}
                </>
              ) : createUnranked ? (
                <span className={CITY_STAMP_RED}>⚠️ بلا مكانٍ لا تُحتسب نقاط هذه الغرفة في أيّ مدينة</span>
              ) : (
                <span className="text-[#C5A059] text-[10px] font-mono tracking-widest">🔗 سيتم ربط الغرفة بالنشاط المختار</span>
              )}
            </div>
          </div>
          </>)}

          {/* 🌙 Night Mode Toggle */}
          <div className="mb-10">
            <label className="block text-xs font-mono text-[#808080] mb-3 tracking-widest uppercase text-center">Night Mode</label>
            <div className="flex gap-2">
              <button
                onClick={() => setNightMode('manual')}
                className={`flex-1 py-3 px-3 border transition-all text-xs font-mono tracking-wider flex flex-col items-center gap-1 ${
                  nightMode === 'manual'
                    ? 'border-[#C5A059] bg-[#C5A059]/10 text-[#C5A059]'
                    : 'border-[#2a2a2a] bg-[#050505] text-[#555] hover:border-[#444]'
                }`}
              >
                <span className="text-lg">🎮</span>
                <span>MANUAL</span>
                <span className="text-[9px] text-[#666] tracking-normal">الليدر يتحكم</span>
              </button>
              <button
                onClick={() => setNightMode('auto')}
                className={`flex-1 py-3 px-3 border transition-all text-xs font-mono tracking-wider flex flex-col items-center gap-1 ${
                  nightMode === 'auto'
                    ? 'border-[#C5A059] bg-[#C5A059]/10 text-[#C5A059]'
                    : 'border-[#2a2a2a] bg-[#050505] text-[#555] hover:border-[#444]'
                }`}
              >
                <span className="text-lg">📱</span>
                <span>AUTO</span>
                <span className="text-[9px] text-[#666] tracking-normal">كل لاعب يرسل</span>
              </button>
            </div>
            {nightMode === 'auto' && (
              <p className="text-[#C5A059] text-[10px] font-mono text-center mt-2 tracking-widest">
                ✓ مبدأ التمويه — الكل يرسل، يُعتمد صاحب الدور فقط
              </p>
            )}
            {nightMode === 'manual' && (
              <p className="text-[#555] text-[10px] font-mono text-center mt-2 tracking-widest">
                🎮 الليدر يتحكم بكل خطوات الليل يدوياً
              </p>
            )}
          </div>

          <button
            onClick={handleCreateRoom}
            disabled={!isConnected || creating || !gameName.trim()}
            className="btn-premium w-full text-base disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>{creating ? 'INITIALIZING...' : roomOnly ? 'افتح غرفة الفعالية الخاصة' : createUnranked ? 'CREATE ROOM (UNRANKED)' : 'CREATE ROOM'}</span>
          </button>


          {error && <p className="text-[#8A0303] mt-6 text-xs font-mono text-center tracking-widest uppercase">{error}</p>}
        </motion.div>

        {/* ── الغرف المنتهية (Sessions) ── */}
        {closedSessions.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4 }}
            className="mt-12 mb-8"
          >
            <h2 className="text-xs font-mono tracking-[0.3em] text-[#555] mb-4 uppercase">CLOSED ROOMS ({closedSessions.length})</h2>
            <div className="space-y-3">
              {closedSessions.map((s: any) => {
                const totalMins = s.totalDuration ? Math.floor(s.totalDuration / 60) : 0;
                const dt = s.lastMatchAt ? new Date(s.lastMatchAt).toLocaleDateString('ar-JO-u-nu-latn', { month: 'short', day: 'numeric' }) : '';
                const isExpanded = selectedMatch?.sessionId === s.id;

                return (
                  <div key={s.id}>
                    <motion.button
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.99 }}
                      onClick={async () => {
                        if (isExpanded) {
                          setSelectedMatch(null);
                        } else {
                          // جلب ألعاب الغرفة
                          try {
                            const res = await fetch(`/api/game/session-history/${s.id}`);
                            const data = await res.json();
                            if (data.success) {
                              setSelectedMatch({ sessionId: s.id, sessionName: s.sessionName, matches: data.matches || [] });
                            }
                          } catch (err) {
                            console.error('Failed to fetch session matches:', err);
                          }
                        }
                      }}
                      className={`noir-card p-5 w-full flex items-center justify-between text-right transition-all ${
                        isExpanded ? 'border-[#C5A059]/40' : 'border-[#1a1a1a] opacity-70 hover:opacity-100 hover:border-[#555]/40'
                      }`}
                    >
                      <div>
                        <h3 className="font-black text-white text-lg" style={{ fontFamily: 'Amiri, serif' }}>{s.sessionName}</h3>
                        <p className="text-[#555] text-[10px] mt-1.5 font-mono tracking-widest uppercase">
                          {dt && <>{dt} | </>}
                          CODE: <span className="text-[#C5A059]">{s.sessionCode}</span>
                          {' | '}MATCHES: <span className="text-white">{s.matchCount}</span>
                          {' | '}⏱ <span className="text-white">{totalMins > 0 ? `${totalMins}m` : '—'}</span>
                        </p>
                        {/* 🏙️ الفعاليّة ومدينتها — من join الغرف المنتهية */}
                        {(s.activityName || s.cityName) && (
                          <p className="text-[#C5A059]/80 text-[10px] mt-1 font-mono tracking-widest">📍 {joinPlace(s.activityName, s.cityName)}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        {s.lastWinner && (
                          <span className={`text-xs font-mono uppercase tracking-[0.2em] px-3 py-1 border ${
                            s.lastWinner === 'MAFIA' 
                              ? 'text-[#8A0303] border-[#8A0303]/30' 
                              : 'text-[#C5A059] border-[#C5A059]/30'
                          }`}>
                            {s.lastWinner === 'MAFIA' ? '🔴' : '🟡'}
                          </span>
                        )}
                        <span className="text-[#555] text-xs font-mono">{isExpanded ? '▼' : '▶'}</span>
                      </div>
                    </motion.button>

                    {/* ألعاب الغرفة (expandable) */}
                    <AnimatePresence>
                      {isExpanded && selectedMatch?.matches && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="border border-t-0 border-[#2a2a2a] rounded-b-lg bg-[#050505]">
                            {/* Header */}
                            <div className="grid grid-cols-[50px_1fr_70px_70px] bg-[#0a0a0a] border-b border-[#2a2a2a] px-3 py-2">
                              <span className="text-[8px] font-mono text-[#555] uppercase tracking-widest">#</span>
                              <span className="text-[8px] font-mono text-[#555] uppercase tracking-widest">WINNER</span>
                              <span className="text-[8px] font-mono text-[#555] uppercase tracking-widest text-center">TIME</span>
                              <span className="text-[8px] font-mono text-[#555] uppercase tracking-widest text-center">DETAIL</span>
                            </div>

                            {selectedMatch.matches.length === 0 ? (
                              <p className="text-[#555] text-xs font-mono text-center py-4">لا توجد ألعاب مسجلة</p>
                            ) : (
                              selectedMatch.matches.map((m: any) => {
                                const mins = m.durationSeconds ? Math.floor(m.durationSeconds / 60) : 0;
                                const secs = m.durationSeconds ? m.durationSeconds % 60 : 0;
                                const isMafiaWin = m.winner === 'MAFIA';

                                return (
                                  <div key={m.id} className="grid grid-cols-[50px_1fr_70px_70px] items-center px-3 py-2 border-b border-[#1a1a1a] hover:bg-[#0a0a0a] transition-colors">
                                    <span className="text-[#C5A059] font-mono text-xs">#{m.id}</span>
                                    <span className={`text-xs font-mono font-bold uppercase ${isMafiaWin ? 'text-[#8A0303]' : 'text-[#2E5C31]'}`}>
                                      {winnerLabelAr(m.winner)}
                                    </span>
                                    <span className="text-[#808080] font-mono text-xs text-center">
                                      {m.durationSeconds ? `${mins}:${secs.toString().padStart(2, '0')}` : '--:--'}
                                    </span>
                                    <button
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        handleViewMatch(m.id);
                                      }}
                                      className="text-[10px] font-mono uppercase tracking-widest px-2 py-1 rounded border bg-[#111] border-[#2a2a2a] text-[#808080] hover:text-[#C5A059] hover:border-[#C5A059]/30 transition-all"
                                    >
                                      👁 عرض
                                    </button>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}

        {/* ── مودال ملخص المباراة (يظهر من داخل session أو عند الضغط على عرض) ── */}
        <AnimatePresence>
          {selectedMatch?.id && selectedMatch?.players && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
              style={{ zIndex: 9999 }}
              onClick={() => setSelectedMatch(null)}
            >
              <motion.div
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.9, opacity: 0 }}
                onClick={e => e.stopPropagation()}
                className="noir-card p-8 max-w-lg w-full max-h-[80vh] overflow-y-auto border-[#2a2a2a]"
              >
                {/* Header */}
                <div className="flex items-center justify-between mb-6 pb-4 border-b border-[#2a2a2a]">
                  <div>
                    <h3 className="text-2xl font-black text-white" style={{ fontFamily: 'Amiri, serif' }}>{selectedMatch.gameName}</h3>
                    <p className="text-[#555] text-[10px] font-mono tracking-widest uppercase mt-1">
                      CODE: {selectedMatch.roomCode} | ⏱ {selectedMatch.durationFormatted}
                    </p>
                  </div>
                  <span className={`text-sm font-mono font-black px-4 py-2 border ${
                    selectedMatch.winner === 'MAFIA'
                      ? 'text-[#8A0303] border-[#8A0303]/40 bg-[#8A0303]/10'
                      : 'text-[#C5A059] border-[#C5A059]/40 bg-[#C5A059]/10'
                  }`}>
                    {winnerLabelAr(selectedMatch.winner)}
                  </span>
                </div>

                {/* Stats */}
                <div className="grid grid-cols-3 gap-4 mb-6">
                  <div className="text-center p-3 bg-[#0a0a0a] border border-[#1a1a1a]">
                    <div className="text-2xl font-black text-white font-mono">{selectedMatch.playerCount}</div>
                    <div className="text-[8px] font-mono text-[#555] tracking-widest uppercase mt-1">AGENTS</div>
                  </div>
                  <div className="text-center p-3 bg-[#0a0a0a] border border-[#1a1a1a]">
                    <div className="text-2xl font-black text-white font-mono">{selectedMatch.totalRounds || '—'}</div>
                    <div className="text-[8px] font-mono text-[#555] tracking-widest uppercase mt-1">ROUNDS</div>
                  </div>
                  <div className="text-center p-3 bg-[#0a0a0a] border border-[#1a1a1a]">
                    <div className="text-2xl font-black text-white font-mono">{selectedMatch.durationFormatted}</div>
                    <div className="text-[8px] font-mono text-[#555] tracking-widest uppercase mt-1">DURATION</div>
                  </div>
                </div>

                {/* Players */}
                {selectedMatch.players && (
                  <div>
                    <h4 className="text-[10px] font-mono tracking-[0.3em] text-[#555] mb-3 uppercase">AGENT ROSTER</h4>
                    <div className="space-y-2">
                      {selectedMatch.players.map((p: any) => (
                        <div
                          key={p.physicalId}
                          className={`flex items-center justify-between px-4 py-2.5 border ${
                            p.team === 'MAFIA' ? 'border-[#8A0303]/20 bg-[#8A0303]/5' : 'border-[#2a2a2a] bg-[#050505]'
                          } ${!p.survivedToEnd ? 'opacity-40' : ''}`}
                        >
                          <div className="flex items-center gap-3">
                            <span className="text-sm font-mono text-[#555] w-6">#{p.physicalId}</span>
                            <span className={`font-bold text-sm ${
                              p.survivedToEnd ? 'text-white' : 'text-[#555] line-through'
                            }`}>{p.playerName}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`text-[9px] font-mono tracking-widest uppercase px-2 py-0.5 border ${
                              p.team === 'MAFIA' ? 'text-[#8A0303] border-[#8A0303]/30' : 'text-[#C5A059] border-[#C5A059]/30'
                            }`}>{(ROLE_NAMES as Record<string, string>)[p.role] || p.role}</span>
                            {!p.survivedToEnd && <span className="text-[#8A0303] text-xs">💀</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Close */}
                <button
                  onClick={() => setSelectedMatch(null)}
                  className="w-full mt-6 py-3 text-[#555] text-xs font-mono uppercase tracking-[0.2em] hover:text-white transition-colors border border-[#2a2a2a] hover:border-[#555]"
                >
                  [ CLOSE REPORT ]
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── مودال تصفير/إبقاء العقوبات عند بدء لعبة جديدة ── */}
        {(() => {
          if (!pendingNewGameAction || !gameState) return null;
          const gs: any = gameState;
          const penalizedPlayers = gs.players.filter((p: any) => (p.penalties || 0) > 0 && !(pendingNewGameAction.excludePlayerIds || []).includes(p.physicalId));
          const maxPen = gs.config?.maxPenalties || 3;
          return (
          <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4" style={{ zIndex: 9999 }}>
            <div className="bg-[#0a0a0a] border border-[#C5A059]/30 rounded-2xl p-6 sm:p-8 w-full max-w-sm shadow-2xl relative overflow-hidden">
              {/* Top accent */}
              <div className="absolute top-0 left-0 w-full h-[3px] bg-gradient-to-r from-transparent via-[#C5A059] to-transparent" />
              
              <div className="text-center mb-6">
                <div className="text-3xl mb-3">⚖️</div>
                <h3 className="text-[#C5A059] text-lg font-bold mb-2" style={{ fontFamily: 'Amiri, serif' }}>العقوبات الفعّالة</h3>
                <p className="text-[#888] text-xs leading-relaxed" style={{ fontFamily: 'Amiri, serif' }}>
                  يوجد لاعبون عليهم عقوبات من الجيم السابق. ماذا تريد أن تفعل؟
                </p>
              </div>
              
              {/* العقوبات الحالية — عرض سريع */}
              <div className="bg-[#111] border border-[#1a1a1a] rounded-xl p-3 mb-6">
                {penalizedPlayers.map((p: any) => (
                    <div key={p.physicalId} className="flex items-center justify-between py-1.5 border-b border-[#1a1a1a] last:border-0">
                      <span className="text-white text-xs font-mono">#{p.physicalId} {p.name}</span>
                      <div className="flex gap-1">
                        {Array.from({ length: maxPen }).map((_: any, i: number) => (
                          <span key={i} className={`w-2 h-2 rounded-full ${i < (p.penalties || 0) ? 'bg-red-600 shadow-[0_0_4px_#dc2626]' : 'bg-neutral-800'}`} />
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
              
              <div className="flex flex-col gap-3">
                {/* خيار الإبقاء — الافتراضي لأن العقوبات على مستوى الروم */}
                <button
                  onClick={async () => {
                    const action = pendingNewGameAction;
                    setPendingNewGameAction(null);
                    try {
                      if (action.type === 'new-game-start') {
                        if (action.excludePlayerIds && action.excludePlayerIds.length > 0) {
                          const res = await emit('room:new-game', { roomId: gs.roomId, excludePlayerIds: action.excludePlayerIds, resetPenalties: false });
                          if (res.success) setGameState((prev: any) => prev ? { ...prev, players: (res.players || []).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })), winner: undefined, phase: 'LOBBY' } : prev);
                        }
                        await startGeneration(gs.roomId);
                        setExcludedPlayers([]); setShowExcludeUI(false); setInSession(false);
                      } else if (action.type === 'new-game-return') {
                        const res = await emit('room:new-game', { roomId: gs.roomId, excludePlayerIds: action.excludePlayerIds || [], resetPenalties: false });
                        if (res.success) setGameState((prev: any) => prev ? { ...prev, players: (res.players || []).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })), winner: undefined, phase: 'LOBBY' } : prev);
                        setExcludedPlayers([]); setShowExcludeUI(false); setInSession(true);
                      } else {
                        const res = await emit('room:reset-to-lobby', { roomId: gs.roomId, resetPenalties: false });
                        if (res.success) setGameState((prev: any) => prev ? { ...prev, phase: 'LOBBY', winner: undefined, rolesPool: [], votingState: undefined, discussionState: undefined, players: (res.players || prev.players).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })) } : prev);
                        setExcludedPlayers([]); setShowExcludeUI(false); setInSession(true);
                      }
                    } catch (err: any) { setError(err.message); }
                  }}
                  className="w-full py-3.5 rounded-xl bg-[#1a1a1a] border border-[#C5A059]/40 text-[#C5A059] font-bold text-sm tracking-wide hover:bg-[#222] transition-all shadow-[0_0_15px_rgba(197,160,89,0.1)]"
                  style={{ fontFamily: 'Amiri, serif' }}
                >
                  ⚠️ إبقاء العقوبات (مستوى الروم)
                </button>
                
                {/* خيار التصفير */}
                <button
                  onClick={async () => {
                    const action = pendingNewGameAction;
                    setPendingNewGameAction(null);
                    try {
                      if (action.type === 'new-game-start') {
                        if (action.excludePlayerIds && action.excludePlayerIds.length > 0) {
                          const res = await emit('room:new-game', { roomId: gs.roomId, excludePlayerIds: action.excludePlayerIds, resetPenalties: true });
                          if (res.success) setGameState((prev: any) => prev ? { ...prev, players: (res.players || []).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })), winner: undefined, phase: 'LOBBY' } : prev);
                        }
                        await startGeneration(gs.roomId);
                        setExcludedPlayers([]); setShowExcludeUI(false); setInSession(false);
                      } else if (action.type === 'new-game-return') {
                        const res = await emit('room:new-game', { roomId: gs.roomId, excludePlayerIds: action.excludePlayerIds || [], resetPenalties: true });
                        if (res.success) setGameState((prev: any) => prev ? { ...prev, players: (res.players || []).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })), winner: undefined, phase: 'LOBBY' } : prev);
                        setExcludedPlayers([]); setShowExcludeUI(false); setInSession(true);
                      } else {
                        const res = await emit('room:reset-to-lobby', { roomId: gs.roomId, resetPenalties: true });
                        if (res.success) setGameState((prev: any) => prev ? { ...prev, phase: 'LOBBY', winner: undefined, rolesPool: [], votingState: undefined, discussionState: undefined, players: (res.players || prev.players).map((p: any) => ({ ...p, isAlive: true, isSilenced: false, role: null })) } : prev);
                        setExcludedPlayers([]); setShowExcludeUI(false); setInSession(true);
                      }
                    } catch (err: any) { setError(err.message); }
                  }}
                  className="w-full py-3.5 rounded-xl bg-[#111] border border-green-800/30 text-green-400 font-bold text-sm tracking-wide hover:bg-[#1a1a1a] transition-all"
                  style={{ fontFamily: 'Amiri, serif' }}
                >
                  ✅ تصفير العقوبات (بداية جديدة)
                </button>
                
                {/* إلغاء */}
                <button
                  onClick={() => setPendingNewGameAction(null)}
                  className="w-full py-2.5 text-[#555] text-xs font-mono tracking-widest uppercase hover:text-white transition-colors"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        );
        })()}

        {/* أزرار التنقل */}
        <div className="flex items-center justify-center gap-6 mt-12 mb-8">
          <button onClick={() => router.push('/')} className="text-[#555] text-xs font-mono tracking-[0.2em] uppercase hover:text-white transition-colors border border-[#2a2a2a] px-5 py-2.5 hover:border-[#555]">
            🏠 الصفحة الرئيسية
          </button>
          <button onClick={() => router.push('/admin')} className="text-[#555] text-xs font-mono tracking-[0.2em] uppercase hover:text-[#8A0303] transition-colors border border-[#2a2a2a] px-5 py-2.5 hover:border-[#8A0303]/50">
            📊 لوحة الإدارة
          </button>
        </div>
      </div>
    </div>
  );
}
