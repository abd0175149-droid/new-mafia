'use client';

import { useEffect, useState, useRef, Suspense } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { Phase, isMafiaRole, Role } from '@/lib/constants';
import { getSocket } from '@/lib/socket';
import type { Socket } from 'socket.io-client';
import DisplayDayView from './DisplayDayView';
import FitToScreen from '@/components/FitToScreen';
import { DisplayViewportProvider, useDisplayViewport, computeCardGrid, CardZoom, GridRows } from '@/components/display/viewport';
import MafiaCard from '@/components/MafiaCard';
import NightAnimCinematic from '@/components/NightAnimCinematic';
import NightScene, { oneNightSchedule } from '@/components/display/NightScene';
import MorningReport from '@/components/display/MorningReport';
import ProphecyRevealPanel from '@/components/display/ProphecyRevealPanel';
import StreetStage, { type StageMode } from '@/components/display/StreetStage';
import type { NightBeat } from '@/components/display/NightScene';
import EliminationFx from '@/components/EliminationFx';
import { EntranceOverlay, ENTRANCE_FULL_MS, ENTRANCE_COMPACT_MS, type EntrancePayload } from '@/components/EntranceOverlay';
import { BirthdayCelebration, type Celebrant } from '@/components/BirthdayCelebration';
import { LoyaltyCelebration, type LoyaltyCelebrant } from '@/components/LoyaltyCelebration';
// 🔊 الشاشةُ لا تعزف من تلقائها — الموجّه هو المصدر الوحيد (setLocalPlayback(false)).
//    ما هنا: تحميلُ الخريطة لمعرفة أين الملفّ حين يصل نداءُ الموجّه، وتطبيقُ الوارد،
//    وفكُّ القفل واستئنافُ الفراش عند اللمسة. لا نداءَ صوتٍ محلّيّ — أيُّ نداءٍ يُضاف
//    هنا يعود بصمتٍ عند أوّل سطرٍ ويُضلّل من يقرأ.
import { loadSoundMap, reloadSoundMap, applyRemoteSound, setLocalPlayback, primeAudio, retryAmbient, heardLevel, setLocalMuted, isAudioReady } from '@/lib/soundManager';

/** 🔊 هويّة هذا الجهاز كشاشة عرض (ثابتة) — بها يعرف الخادم «شاشة الصوت» */
function displaySoundDev(): string {
  try {
    let d = localStorage.getItem('display-sound-dev');
    if (!d || !/^[A-Za-z0-9_-]{4,40}$/.test(d)) { d = 'd' + Math.random().toString(36).slice(2, 12); localStorage.setItem('display-sound-dev', d); }
    return d;
  } catch { return 'd' + Math.random().toString(36).slice(2, 12); }
}
import { bindCountGate, holdTeamCounts, cancelHeldCounts, bindFlipReporter, teamCardRevealed } from '@/lib/countGate';

// مؤثرات صوتية — يستخدم soundManager المركزي
// (الأصوات الافتراضية محفوظة في soundManager.ts كـ fallback)

// ══════════════════════════════════════════════════════
// 📺 شاشة العرض - Display Page
// تستخدم REST API لجلب البيانات + Socket للتحديثات الحية
// ══════════════════════════════════════════════════════

type DisplayStep = 'select-activity' | 'select-room' | 'pin' | 'lobby';

interface ActivityGroup {
  activityId: number | null;
  activityName: string;
  cityName?: string | null; // 🏙️ مدينة الفعاليّة (من activities-with-rooms)
  rooms: ActiveGame[];
}

interface ActiveGame {
  roomId: string;
  roomCode: string;
  gameName: string;
  playerCount: number;
  maxPlayers: number;
}

interface PlayerInfo {
  physicalId: number;
  name: string;
  isAlive: boolean;
  role?: string;
  gender?: string;
  avatarUrl?: string | null;
  rankTier?: string;
  /** 🪙 المظهر المشترى من خزنة الدون (إطار/لقب/تأثير اسم/تشريفة دخول) */
  cosmetics?: any;
  penalties?: number;
}

// مؤثرات الفوز أصبحت مُدارة من soundManager


// 📺 توكن شاشة العرض — يُمنح بعد التحقق من الرقم السري ويُشترط في الانضمام.
// ⚠️ يُخزَّن محلياً عمداً: `display:join-room` يُعاد إرساله عند كل إعادة اتصال،
//    وتحديثُ صفحةٍ بلا توكن محفوظ كان سيُقفل شاشة القاعة خارج النظام في منتصف
//    السهرة ويُجبر المشغّل على إدخال الرقم من جديد.
const DISPLAY_TOKEN_KEY = 'mafia_display_token';
function saveDisplayToken(roomId: string, token?: string | null) {
  if (!token) return;
  try { localStorage.setItem(`${DISPLAY_TOKEN_KEY}:${roomId}`, token); } catch { /* تجاهل */ }
}
function readDisplayToken(roomId: string): string {
  try { return localStorage.getItem(`${DISPLAY_TOKEN_KEY}:${roomId}`) || ''; } catch { return ''; }
}

function DisplayPageContent() {
  const socketRef = useRef<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  // UI State
  const [step, setStep] = useState<DisplayStep>('select-activity');
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  // 🔑 دخول الشاشة بكود الغرفة + الرقم السرّي — للغرف الخاصّة اللي ما بتظهر بالقائمة
  const [codeEntry, setCodeEntry] = useState('');
  const [loading, setLoading] = useState(false);
  const [activityGroups, setActivityGroups] = useState<ActivityGroup[]>([]);
  const [selectedActivity, setSelectedActivity] = useState<ActivityGroup | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');

  // Game State
  const [activeGames, setActiveGames] = useState<ActiveGame[]>([]);
  const [currentRoomId, setCurrentRoomId] = useState('');
  const [roomCode, setRoomCode] = useState('------');
  const [gameName, setGameName] = useState('');
  const [playerCount, setPlayerCount] = useState(0);
  const [maxPlayers, setMaxPlayers] = useState(10);
  const [players, setPlayers] = useState<PlayerInfo[]>([]);
  const [displayMaxPenalties, setDisplayMaxPenalties] = useState(3);
  const [phase, setPhase] = useState<Phase>(Phase.LOBBY);
  const [winner, setWinner] = useState<string | null>(null);
  // 🔮 ما فعلته كروت النبوءة (null بلا الموسم)
  const [prophecyReveal, setProphecyReveal] = useState<any>(null);
  // 🏆 كشف الفائز: نبدأ بمرحلة تشويق (يعمل فيها صوت الفوز) ثم نكشف الكروت بعد 5 ثوانٍ
  const [revealWinner, setRevealWinner] = useState(false);
  const winnerRevealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [animation, setAnimation] = useState<any>(null);
  // 🌙 الدور الجاري في الليل اليدويّ (night:step-info) · ☀️ أحداث الصباح المجمَّعة (تقرير الفجر)
  const [nightStepType, setNightStepType] = useState<string | null>(null);
  const [morningEvents, setMorningEvents] = useState<any[]>([]);
  // 🌙 الليل بنمطيه على الشاشة (خطّة الإصلاح 2026-09-12): ليلة واحدة (كلّ الأدوار + طابور ضربات) أو دورٌ فدور
  const [oneNight, setOneNight] = useState(false);
  const [nightAbilities, setNightAbilities] = useState<string[]>([]);
  const [nightBeats, setNightBeats] = useState<NightBeat[]>([]);
  const beatIdRef = useRef(0); const prevStepRef = useRef<string | null>(null);
  const [stageHint, setStageHint] = useState<string | null>(null);
  const pushBeats = (abilities: string[]) => { if (!abilities?.length) return; setNightBeats(prev => [...prev, ...abilities.map(a => ({ id: ++beatIdRef.current, ability: a }))]); };
  // 🌙 الليلة الواحدة: ضرباتٌ بجدولٍ ثابتٍ من لحظة البدء — لا من إرسال اللاعبين (قرار المالك 2026-10-09)
  const oneNightTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const oneNightKeyRef = useRef<number | null>(null);
  const clearOneNightBeats = () => { oneNightTimersRef.current.forEach(clearTimeout); oneNightTimersRef.current = []; oneNightKeyRef.current = null; };
  /** `anchor`: لحظةُ البدء بساعة هذا الجهاز — وقتُ الاستلام حيّاً، أو startedAt عند الاستئناف بعد تحديث الصفحة */
  const startOneNight = (key: number, abilities: string[], windowMs: number, anchor: number) => {
    if (oneNightKeyRef.current === key) return;   // مزامنةٌ متكرّرة لليلة نفسها لا تُعيد الجدول
    clearOneNightBeats(); oneNightKeyRef.current = key;
    setOneNight(true); setNightAbilities(abilities); setNightBeats([]);
    for (const b of oneNightSchedule(abilities, windowMs)) {
      const wait = anchor + b.at - Date.now();
      if (wait < -3000) continue;   // فاتت قبل التحديث
      oneNightTimersRef.current.push(setTimeout(() => pushBeats([b.ability]), Math.max(0, wait)));
    }
  };
  const resetNightUi = () => { clearOneNightBeats(); setOneNight(false); setNightAbilities([]); setNightBeats([]); prevStepRef.current = null; };
  const animTimerRef = useRef<NodeJS.Timeout | null>(null);
  // 🚪 تشريفة الدخول (طبقة بمستوى الصفحة) + مرجع الطور الحيّ لمعالجات السوكيت
  // (المعالجات تُسجَّل مرة واحدة فتلتقط قيمة phase القديمة — المرجع يحلّ ذلك)
  const [entrance, setEntrance] = useState<EntrancePayload | null>(null);
  const entranceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phaseRef = useRef<Phase>(Phase.LOBBY);

  // 🪙 تجاوز المظهر المشترى على إسقاط الحالة.
  //
  // الخادم يثبّت المظهر في Redis **في اللوبي فقط** — أثناء المباراة لا يكتب
  // لئلا يسابق كتابةَ الأصوات وأفعال الليل على الكائن نفسه. فالشاشة هي من
  // تحتفظ بالمظهر لبقيّة الجلسة، وإلا محاه أول تغيّر طور.
  //
  // مربوط بالاسم كي لا يرث لاعبٌ جديدٌ مظهرَ من جلس في المقعد قبله، ويُمسح
  // عند مغادرة اللاعب أو تبديل الغرفة.
  const cosmeticsOverrideRef = useRef<Map<number, { cosmetics: any; name?: string }>>(new Map());
  const freshCosmetics = (physicalId: number, name?: string) => {
    const hit = cosmeticsOverrideRef.current.get(physicalId);
    if (!hit) return undefined;
    if (hit.name && name && hit.name !== name) {
      cosmeticsOverrideRef.current.delete(physicalId);   // صاحب المقعد تغيّر
      return undefined;
    }
    return hit.cosmetics;
  };
  // 🎂 احتفالية عيد الميلاد (يطلقها القائد) — طبقة بمستوى الصفحة
  const [birthday, setBirthday] = useState<Celebrant[] | null>(null);
  const birthdayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 🎟️ «دخول الدون» — تحيّة صاحب بطاقة الولاء المكتملة (يبثّها الخادم عند الانضمام، موثوقة فقط)
  const [loyaltyCeleb, setLoyaltyCeleb] = useState<LoyaltyCelebrant | null>(null);
  const loyaltyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [discussionState, setDiscussionState] = useState<any>(null);
  const [teamCounts, setTeamCounts] = useState<{citizenAlive: number; mafiaAlive: number; neutralAlive?: number; incoming?: number; incomingMafia?: number}>({citizenAlive: 0, mafiaAlive: 0, neutralAlive: 0});
  const [replayData, setReplayData] = useState<any>(null);
  // 🎁 سحب «اختيار رابح» — أنيميشن الكشف على شاشة العرض
  const [lucky, setLucky] = useState<{ phase: 'spinning' | 'revealed'; winners: number[]; pool: number[]; activeId: number | null } | null>(null);
  const luckyTimersRef = useRef<NodeJS.Timeout[]>([]);
  const [adminReveal, setAdminReveal] = useState<{physicalId: number; playerName: string; role: string} | null>(null);
  const adminRevealTimerRef = useRef<NodeJS.Timeout | null>(null);
  // 🃏 قلب بطاقة الكشف: تبدأ بالوجه الأمامي (اسم+رقم) ثم تُقلب تلقائياً لكشف الدور
  const [adminRevealFlipped, setAdminRevealFlipped] = useState(false);
  const adminRevealFlipTimerRef = useRef<NodeJS.Timeout | null>(null);
  // 🪑 إعادة ترتيب المقاعد (نقل/تبديل من الليدر أثناء أي طور):
  //    لافتة تنبيه قصيرة على الشاشة + راية «أعد الاشتقاق من الحالة القادمة».
  const [seatsRemapNotice, setSeatsRemapNotice] = useState(false);
  // 🗺️ خريطة المقاعد + ⏱️ الجولة القادمة + 📢 إعلان الليدر
  const [nextGameAt, setNextGameAt] = useState<number | null>(null);
  const [nextGameLeft, setNextGameLeft] = useState<number>(0);
  const [notice, setNotice] = useState<{ text: string; kind: string } | null>(null);
  const noticeTimerRef = useRef<any>(null);
  // 🚶 لافتة الواصل متأخّراً (القرار المقفل ٦: الاسم الأوّل + رقم المقعد فقط)
  const [lateArrival, setLateArrival] = useState<{ firstName: string; seat: number } | null>(null);
  const lateArrivalTimerRef = useRef<any>(null);
  const lateQueueRef = useRef<Array<{ firstName: string; seat: number }>>([]);
  const seatsRemapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seatResyncPendingRef = useRef(false);
  const hasAutoRejoined = useRef(false);
  const lastTimerSoundRef = useRef<number>(0);
  const [gameTimerData, setGameTimerData] = useState<{ totalSeconds: number; startedAt: number; expired: boolean } | null>(null);
  const [gameTimerRemaining, setGameTimerRemaining] = useState<number>(0);
  const searchParams = useSearchParams();

  // 👁️ بوّابةُ العدّاد: الكشفُ يُحبس حتّى تُقلب بطاقتُه (lib/countGate)
  useEffect(() => bindCountGate(setTeamCounts), []);
  // 📱 كلُّ بطاقةٍ تُقلب هنا تُطلق الهواتف المحبوسة عن كشفها (الخادم: sockets/phone-hold.ts)
  useEffect(() => bindFlipReporter(seat => { socketRef.current?.emit('display:card-flipped', { seats: [seat] }); }), []);

  // ══════════════════════════════════════════════════
  // 🔄 Auto-Login via Query Parameters OR Session Restore
  // ══════════════════════════════════════════════════
  useEffect(() => {
    if (hasAutoRejoined.current) return;

    const queryRoomId = searchParams.get('roomId');
    const queryPin = searchParams.get('pin');
    const querySessionCode = searchParams.get('sessionCode');

    // أولوية 1: query params (من صفحة النشاط أو رابط مباشر)
    if (queryRoomId && queryPin) {
      hasAutoRejoined.current = true;
      setPin(queryPin);
      setSelectedRoomId(queryRoomId);
      verifyPinAndJoin(queryRoomId, queryPin);
      return;
    }
    if (querySessionCode && queryPin) {
      hasAutoRejoined.current = true;
      setPin(queryPin);
      verifyPinBySessionCode(querySessionCode, queryPin);
      return;
    }

    // أولوية 2: استعادة من sessionStorage (عند F5)
    try {
      const saved = sessionStorage.getItem('display_session');
      if (saved) {
        const { pin: savedPin, roomId: savedRoomId } = JSON.parse(saved);
        if (savedPin && savedRoomId) {
          hasAutoRejoined.current = true;
          console.log('🔄 Display: Restoring session from storage...');
          setPin(savedPin);
          verifyPinAndJoin(savedRoomId, savedPin);
          return;
        }
      }
    } catch (_) {}
  }, [searchParams]);

  // ── Socket Init ──
  useEffect(() => {
    const socket = getSocket();
    socketRef.current = socket;

    const onConnect = () => setIsConnected(true);
    const onDisconnect = () => setIsConnected(false);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    if (socket.connected) setIsConnected(true);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, []);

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
        if (rounded <= 10) {
        } else if (rounded % 5 === 0) {
        }
      }

      if (remaining <= 0) {
        clearInterval(iv);
        if (lastTimerSoundRef.current !== 0) {
          lastTimerSoundRef.current = 0;
        }
      }
    }, 1000);
    return () => clearInterval(iv);
  }, [gameTimerData]);

  // ── تحميل الأصوات المخصصة عند فتح شاشة العرض ──
  useEffect(() => { loadSoundMap(); }, []);

  // ── 🔊 شاشة العرض «تابع»: لا تُقرّر أصواتها بنفسها — مصدر كل الأصوات هو الليدر ──
  // نُعطّل التشغيل المحلي فتصبح كل نداءات الصوت في هذه الصفحة بلا مفعول، ونُشغّل فقط ما يصل من الليدر.
  useEffect(() => { setLocalPlayback(false); return () => setLocalPlayback(true); }, []);

  // ── 🔊 مصدر الصوت (2026-12-03 — نفس منطق البنجو) ──
  //    هذه الشاشة تطلّع الصوت فقط إن كان المصدر «شاشة العرض» وهي شاشة الصوت (أو لم تُحدَّد شاشة).
  //    غير ذلك: صامتة تماماً — حتّى طبول المراسم (playCeremonySound) — والخادم لا يمرّر لها شيئاً.
  const soundDevRef = useRef<string>('');
  if (!soundDevRef.current && typeof window !== 'undefined') soundDevRef.current = displaySoundDev();
  const [soundRoute, setSoundRoute] = useState<{ src: 'display' | 'leader'; dev: string | null; displays: number; tvSeen: boolean; tvReady: boolean } | null>(null);
  const [soundReady, setSoundReady] = useState(false);
  const [soundClaiming, setSoundClaiming] = useState(false);
  const soundMine = !!soundRoute && soundRoute.src === 'display' && (!soundRoute.dev || soundRoute.dev === soundDevRef.current);
  const pullSoundRoute = () => {
    try { socketRef.current?.emit('room:sound-route-get', {}, (r: any) => { if (r?.success && r.route) setSoundRoute(r.route); }); } catch { /* */ }
  };
  const soundSilentRef = useRef(false);
  useEffect(() => { soundSilentRef.current = !!soundRoute && !soundMine; setLocalMuted(soundSilentRef.current); }, [soundRoute, soundMine]);
  useEffect(() => {
    const tick = () => {
      const ready = isAudioReady();
      setSoundReady(ready);
      try { socketRef.current?.emit('display:sound-status', { ready }); } catch { /* */ }
    };
    tick();
    const iv = setInterval(tick, 5000);
    return () => clearInterval(iv);
  }, [soundRoute?.src, soundRoute?.dev]);
  const claimSound = () => {
    primeAudio(); retryAmbient();   // من الضغطة نفسها
    setTimeout(() => { const ready = isAudioReady(); setSoundReady(ready); try { socketRef.current?.emit('display:sound-status', { ready }); } catch { /* */ } }, 400);
    if (soundRoute?.dev === soundDevRef.current) return;
    setSoundClaiming(true);
    try { socketRef.current?.emit('display:sound-claim', {}, () => setSoundClaiming(false)); } catch { setSoundClaiming(false); }
    setTimeout(() => setSoundClaiming(false), 4000);
  };
  // زرّ الصوت: على شاشة الصوت إن كان صوتها مقفولاً، وعلى غيرها إن لم تكن شاشة صوت جاهزة (أو فُتحت أكثر من شاشة بلا تحديد)
  const soundPill: '' | 'unlock' | 'claim' = !soundRoute || soundRoute.src !== 'display' ? ''
    : soundMine ? (!soundReady ? 'unlock' : (!soundRoute.dev && soundRoute.displays > 1 ? 'claim' : ''))
    : (!soundRoute.tvReady ? 'claim' : '');

  // ── 🔊 فتح قفل الصوت عند أول تفاعل (Autoplay Policy) ──
  // المتصفحات تمنع الصوت بدون تفاعل المستخدم — هذا يشغله عند أول نقرة/لمسة
  useEffect(() => {
    const unlockAudio = () => {
      primeAudio();   // فكّ حظر السياق الصوتي المشترَك (Web Audio) داخل التفاعل
      // 🔴 الفراشُ الذي وصل من الموجّه قبل اللمسة رفضه المتصفّح ولم يُعَد.
      //    `retryAmbient` تتجاوز بوّابة التشغيل المحلّيّ المُطفأة على هذه الشاشة
      //    كما تفعل `applyRemoteSound` — والنداءُ المحلّيّ أدناه بلا مفعولٍ أصلاً.
      retryAmbient();
      document.removeEventListener('click', unlockAudio);
      document.removeEventListener('touchstart', unlockAudio);
    };
    document.addEventListener('click', unlockAudio, { once: true });
    document.addEventListener('touchstart', unlockAudio, { once: true });
    return () => {
      document.removeEventListener('click', unlockAudio);
      document.removeEventListener('touchstart', unlockAudio);
    };
  }, []);

  // مزامنة مرجع الطور — تقرأه معالجات السوكيت المسجَّلة مرة واحدة
  useEffect(() => { phaseRef.current = phase; }, [phase]);

  // تنظيف مؤقّت التشريفة عند التفكيك
  useEffect(() => () => { if (entranceTimerRef.current) clearTimeout(entranceTimerRef.current); }, []);

  // ── Socket Events (بعد الدخول للوبي) ──
  useEffect(() => {
    if (step !== 'lobby' || !currentRoomId) return;
    const socket = socketRef.current;
    if (!socket) return;

    // ── دالة مساعدة: مزامنة الحالة من الكائن ──
    const syncStateFromData = (state: any, phaseOverride?: string) => {
      if (!state) return;
      if (state.players) {
        const effectivePhase = phaseOverride || state.phase;
        const activePlayers = state.players.filter((p: any) => !p.frozen && !p.seatHeld);
        setPlayers(activePlayers.map((p: any) => ({
          physicalId: p.physicalId,
          name: p.name,
          isAlive: p.isAlive,
          gender: p.gender,
          role: effectivePhase === 'LOBBY' ? null : (p.role || null),
          avatarUrl: p.avatarUrl || null,
          rankTier: p.rankTier || 'INFORMANT',
          // 🪙 المظهر المشترى (إطار/لقب/تأثير اسم/شعار).
          // ⚠️ التجاوز المؤقّت يغلب الإسقاط: الخادم يثبّت المظهر في Redis قبل
          //    أن يبثّه، لكن قد تكون حزمة حالة قديمة **في الطريق** بُنيت قبل
          //    التثبيت — فتصل بعد البثّ وتمحو ما اشتراه اللاعب للتوّ. النافذة
          //    قصيرة ومحدودة زمنياً كي لا تُخفي إزالةً لاحقة حقيقية.
          cosmetics: freshCosmetics(p.physicalId, p.name) ?? (p.cosmetics || null),
          penalties: p.penalties || 0,
        })));
        setPlayerCount(activePlayers.filter((p: any) => p.isAlive !== false).length);
      }
      setNextGameAt(typeof state.nextGameAt === 'number' ? state.nextGameAt : null);
      if (state.config?.maxPenalties) setDisplayMaxPenalties(state.config.maxPenalties);
      // phaseOverride يتجاوز phase القديم في state
      if (phaseOverride) setPhase(phaseOverride as Phase);
      else if (state.phase) setPhase(state.phase as Phase);
      if (state.teamCounts) setTeamCounts(state.teamCounts);
      if (state.winner) setWinner(state.winner);
      // 🌙 استئنافُ الليلة الواحدة بعد تحديث الصفحة — الجدولُ نفسه من لحظة البدء المحفوظة.
      //    والليلةُ مفتوحةٌ فعلاً (اختيارٌ أو مراجعة): oneNight ليلةٍ سابقة يبقى في الحالة بـstartedAt قديم
      const on1 = state.oneNight;
      if ((phaseOverride || state.phase) === Phase.NIGHT && on1?.startedAt && (on1.dispatched || on1.review)
          && Array.isArray(on1.plan) && Date.now() - Number(on1.startedAt) < 30 * 60 * 1000) {
        const abilities = Array.from(new Set(on1.plan.map((s: any) => s.abilityId))) as string[];
        startOneNight(Number(on1.startedAt), abilities, Number(on1.windowMs) || 60000, Number(on1.startedAt));
      }
      if (state.gameTimer && !state.gameTimer.expired) {
        setGameTimerData(state.gameTimer);
      } else if (!state.gameTimer || state.gameTimer.expired || state.phase === Phase.GAME_OVER || state.phase === Phase.LOBBY) {
        setGameTimerData(null);
        setGameTimerRemaining(0);
      }
      // 🎁 مزامنة سحب الهدايا عند إعادة الاتصال — اعرض النتيجة النهائية دون إعادة الدوران،
      // ولا تُلغِ أنيميشناً جارياً (prev غير null).
      setLucky((prev) => {
        if (prev) return prev;
        if (state.luckyDraw && state.luckyDraw.status === 'revealed' && Array.isArray(state.luckyDraw.winners) && state.luckyDraw.winners.length > 0) {
          return { phase: 'revealed', winners: state.luckyDraw.winners, pool: state.luckyDraw.pool || state.luckyDraw.winners, activeId: null };
        }
        return null;
      });
    };

    // ── الانضمام لغرفة السوكت — مع callback لمزامنة الحالة الأولية ──
    socket.emit('display:join-room', { roomId: currentRoomId, displayToken: readDisplayToken(currentRoomId), dev: soundDevRef.current }, (res: any) => {
      if (res?.error === 'UNAUTHORIZED_DISPLAY') { setPinError(res.message || 'انتهت صلاحية الشاشة'); setStep('pin'); return; }
      pullSoundRoute();
      if (res?.state) {
        console.log('✅ Display: Initial state synced on join');
        syncStateFromData(res.state);
      }
    });

    // ══════════════════════════════════════════════════
    // 🔄 RECONNECT HANDLER — إعادة الانضمام عند قطع الاتصال
    // هذا الإصلاح الأهم: عند reconnect الـ socket يخرج من الغرفة
    // بدون هذا → شاشة العرض تتجمد نهائياً بعد أي قطع مؤقت
    // ══════════════════════════════════════════════════
    const onReconnect = () => {
      console.log('🔄 Display: Socket reconnected — re-joining room...');
      socket.emit('display:join-room', { roomId: currentRoomId, displayToken: readDisplayToken(currentRoomId), dev: soundDevRef.current }, (res: any) => {
        if (res?.error === 'UNAUTHORIZED_DISPLAY') { setPinError(res.message || 'انتهت صلاحية الشاشة'); setStep('pin'); return; }
        pullSoundRoute();
        if (res?.state) {
          console.log('✅ Display: Re-synced state after reconnect');
          syncStateFromData(res.state);
        }
      });
    };
    socket.on('connect', onReconnect);

    // ══════════════════════════════════════════════════
    // 📡 STATE-SYNC — يستقبل الحالة الكاملة عند أي تغيير (renumber, etc.)
    // ══════════════════════════════════════════════════
    const onStateSync = (state: any) => {
      if (!state || !state.players) return;
      console.log('📡 Display: game:state-sync received');
      syncStateFromData(state);
      // 🪑 الخطوة الأخيرة من عقد إعادة الترتيب: أعِد اشتقاق ما مُحي من المصدر الموثوق.
      //    حالة النقاش مفهرسة بالمقاعد (currentSpeakerId/الطابور) والخادم أعاد ربطها،
      //    فنأخذها كما هي — لا نُصلح أرقامنا حسابياً.
      if (seatResyncPendingRef.current) {
        seatResyncPendingRef.current = false;
        setDiscussionState(state.discussionState || null);
      }
    };
    socket.on('game:state-sync', onStateSync);
    socket.on('game:state-updated', onStateSync); // نفس المعالج — يُبث بعد العقوبات وتحديثات أخرى

    // ══════════════════════════════════════════════════
    // الأحداث الأساسية
    // ══════════════════════════════════════════════════
    const onPlayerJoined = (data: any) => {
      setPlayerCount(data.totalPlayers);
      setPlayers(prev => {
        const existingIdx = prev.findIndex(p => p.physicalId === data.physicalId);
        if (existingIdx >= 0) {
          const updated = [...prev];
          updated[existingIdx] = {
            ...updated[existingIdx],
            name: data.name || updated[existingIdx].name,
            gender: data.gender || updated[existingIdx].gender,
            avatarUrl: data.avatarUrl || updated[existingIdx].avatarUrl,
            rankTier: data.rankTier || updated[existingIdx].rankTier,
            cosmetics: data.cosmetics ?? updated[existingIdx].cosmetics,
          };
          return updated;
        }
        return [...prev, {
          physicalId: data.physicalId,
          name: data.name,
          isAlive: true,
          gender: data.gender || 'MALE',
          avatarUrl: data.avatarUrl || null,
          rankTier: data.rankTier || 'INFORMANT',
          cosmetics: data.cosmetics || null,
        }];
      });

      // 🚪 تشريفة الدخول — يملكها اللاعب؟ اعرضها بمستوى الصفحة (نمط «اختيار رابح»).
      // أثناء مباراة جارية: نسخة مختصرة صامتة كي لا تقطع النقاش.
      const entranceCfg = data?.cosmetics?.entrance?.config;
      if (entranceCfg?.design) {
        const inMatch = phaseRef.current !== Phase.LOBBY && phaseRef.current !== Phase.ROLE_GENERATION && phaseRef.current !== Phase.ROLE_BINDING;
        setEntrance({
          design: entranceCfg.design,
          elements: entranceCfg.elements,
          name: data.name,
          physicalId: data.physicalId,
          gender: data.gender === 'FEMALE' ? 'FEMALE' : 'MALE',
          avatarUrl: data.avatarUrl || null,
          rankTier: data.rankTier || null,
          cosmetics: data.cosmetics,
          compact: inMatch,
        });
        if (entranceTimerRef.current) clearTimeout(entranceTimerRef.current);
        // ⏱️ مدّة التشريفة تأتي من إعداد العنصر — كانت تُهمَل تماماً وتُثبَّت
        //    على القيمة الافتراضية، فيختار المؤلّف مدّة ولا أثر لها إطلاقاً.
        //    مقصوصة هنا أيضاً دفاعاً عن الشاشة من صفّ قديم بقيمة شاذّة.
        const fullMs = Math.min(6000, Math.max(1200, Number(entranceCfg.durationMs) || ENTRANCE_FULL_MS));
        entranceTimerRef.current = setTimeout(
          () => setEntrance(null),
          inMatch ? ENTRANCE_COMPACT_MS : fullMs,
        );
      }
    };

    const onPlayerKicked = (data: any) => {
      setPlayerCount(data.totalPlayers);
      setPlayers(prev => prev.filter(p => p.physicalId !== data.physicalId));
      // يُخلى تجاوز المظهر للمقعد كي لا يرثه من يجلس مكانه
      cosmeticsOverrideRef.current.delete(data.physicalId);
    };

    // ── تغيير المرحلة: يستخدم الحالة من الحدث أولاً + fallback لـ REST ──
    const onPhaseChanged = async (data: any) => {
      setPhase(data.phase);
      // تنظيف animations
      if (animTimerRef.current) { clearTimeout(animTimerRef.current); animTimerRef.current = null; }
      setAnimation(null);
      if (data.phase === Phase.NIGHT) { setMorningEvents([]); setNightStepType(null); resetNightUi(); }
      if (data.phase !== Phase.NIGHT) { setNightStepType(null); clearOneNightBeats(); }
      if (data.phase === Phase.LOBBY) {
        setWinner(null);
        setTeamCounts({ citizenAlive: 0, mafiaAlive: 0, neutralAlive: 0 });
      }
      // 🔊 لا صوتَ هنا: خلفيّةُ الطور ونغمةُ افتتاحه تُعزفان عند الموجّه وتصلان مرآةً.

      // ✅ تحديث أعداد الفرق (يأتي مع الحدث مباشرة) — عدّادٌ علنيّ من الخادم لا يسبق أيَّ كشف،
      //    وتغيّرُ الطور يعني أنّ الموجّه انتقل: يُلغي أيَّ حبسٍ معلّق
      if (data.teamCounts) { cancelHeldCounts(); setTeamCounts(data.teamCounts); }

      // ✅ أولاً: استخدام الحالة المرفقة مع الحدث (أسرع + أوثق)
      if (data.state?.players) {
        syncStateFromData(data.state, data.phase);
        return;
      }

      // ❌ Fallback: جلب من REST (فقط لو ما جاء state مع الحدث)
      try {
        const res = await fetch(`/api/game/state/${currentRoomId}`);
        const d = await res.json();
        if (d.success && d.state) {
          syncStateFromData(d.state);
        }
      } catch (err) {
        console.warn('⚠️ Display: Failed to fetch state after phase change:', err);
      }
    };

    const onNightAnimation = (data: any) => {
      if (animTimerRef.current) { clearTimeout(animTimerRef.current); animTimerRef.current = null; }
      setAnimation(data);
      animTimerRef.current = setTimeout(() => setAnimation(null), 5000);
    };

    // ── صوت خلفي مميز لكل خطوة ليلية ──
    const onNightStepInfo = (data: any) => {
      const next = data?.stepType || null;
      // دورٌ فدور: وصولُ الخطوة التالية يعني أنّ السابقة نُفِّذت → ضربةٌ على الشاشة (بلا هدف)
      if (prevStepRef.current && prevStepRef.current !== next) pushBeats([prevStepRef.current]);
      prevStepRef.current = next; setNightStepType(next);
    };
    // 🔁 الليل أُعيد إلى أوّله: خطوة الطابور المعروضة تُمحى بلا ضربة (لم تُنفَّذ)
    const onNightRestarted = () => { prevStepRef.current = null; setNightStepType(null); };
    const onHint = (data: any) => { setStageHint(data?.kind ? `${data.kind}#${Date.now()}` : null); };
    const onMorningManifest = (data: any) => { import('@/components/display/street/props').then(m => (data?.types || []).forEach((t: string) => m.prerenderProp(m.propFor(t)))).catch(() => {}); };
    const onOneStarted = (data: any) => {
      const abilities = Array.isArray(data?.abilities) ? data.abilities : [];
      startOneNight(Number(data?.startedAt) || Date.now(), abilities, Number(data?.windowMs) || 60000, Date.now());
    };

    const onGameOver = (data: any) => {
      setGameTimerData(null);
      setGameTimerRemaining(0);
      setWinner(data.winner);
      setProphecyReveal(data.prophecyReveal || data.prophecyLedger ? { rv: data.prophecyReveal || null, ledger: data.prophecyLedger || null } : null);
      setPhase(Phase.GAME_OVER);
      if (data.players) setPlayers(data.players);
      // 🔊 نغمةُ الفوز من الموجّه (game:over) — تصل مرآةً؛ والخلفيّةُ تُوقَف من هناك
      setRevealWinner(false);
      if (winnerRevealTimer.current) clearTimeout(winnerRevealTimer.current);
      winnerRevealTimer.current = setTimeout(() => setRevealWinner(true), 5000);
    };

    const onPlayerUpdated = (data: any) => {
      setPlayerCount(data.totalPlayers);
      if (data.physicalId && data.name) {
        const lookupId = data.oldPhysicalId || data.physicalId;
        setPlayers(prev => prev.map(p =>
          p.physicalId === lookupId
            ? { ...p, name: data.name, physicalId: data.physicalId }
            : p
        ));
      }
    };

    // 🎂 احتفالية عيد الميلاد — يطلقها القائد، والأغنية تصل عبر مرآة الصوت
    const onBirthdayCelebration = (data: any) => {
      const list: Celebrant[] = data?.celebrants || [];
      if (!list.length) return;
      setBirthday(list);
      if (birthdayTimerRef.current) clearTimeout(birthdayTimerRef.current);
      birthdayTimerRef.current = setTimeout(() => setBirthday(null), Number(data?.durationMs) || 12000);
    };
    const onBirthdayClear = () => {
      if (birthdayTimerRef.current) clearTimeout(birthdayTimerRef.current);
      setBirthday(null);
    };
    const onLoyaltyCelebration = (data: any) => {
      if (!data?.name) return;
      setLoyaltyCeleb(data);
      if (loyaltyTimerRef.current) clearTimeout(loyaltyTimerRef.current);
      loyaltyTimerRef.current = setTimeout(() => setLoyaltyCeleb(null), Number(data?.durationMs) || 8000);
    };

    // 🪙 تغيير المظهر أثناء الجلسة — يظهر على الشاشة فوراً بلا إعادة انضمام
    const onCosmeticsUpdated = (data: any) => {
      if (!data?.physicalId) return;
      // نُسجّله في نافذة التجاوز أولاً كي لا تمحوه حزمة حالة قديمة في الطريق
      cosmeticsOverrideRef.current.set(data.physicalId, {
        cosmetics: data.cosmetics || null,
        name: data.name,
      });
      setPlayers(prev => prev.map(p =>
        p.physicalId === data.physicalId ? { ...p, cosmetics: data.cosmetics || null } : p
      ));
    };

    const onMorningEvent = (data: any) => {
      if (animTimerRef.current) { clearTimeout(animTimerRef.current); animTimerRef.current = null; }
      setAnimation(data);
      // ☀️ تقرير الفجر يجمع الأحداث — وإعادةُ العرض من الموجّه تُحدّث السطر نفسه ولا تكرّره (مفتاح الحدث من الخادم)
      const key = data?.eventKey ?? `${data?.type}:${data?.targetPhysicalId ?? ''}`;
      setMorningEvents(prev => { const i = prev.findIndex(e => (e?.eventKey ?? `${e?.type}:${e?.targetPhysicalId ?? ''}`) === key); if (i < 0) return [...prev, data]; const next = prev.slice(); next[i] = data; return next; });
      animTimerRef.current = setTimeout(() => setAnimation(null), 10000);
      // 👁️ عدّادُ ما بعد هذا الحدث — يُطبَّق لحظةَ قلب بطاقة الميّت في المشهد لا قبلها
      holdTeamCounts(data?.teamCounts, data?.revealSeats, 7000);
    };

    const onNightStarted = () => {
      setAnimation(null);
      setMorningEvents([]);
      setNightStepType(null);
      resetNightUi();
    };

    const onConfigUpdated = (data: any) => {
      if (data.maxPlayers) setMaxPlayers(data.maxPlayers);
      if (data.maxPenalties) setDisplayMaxPenalties(data.maxPenalties);
    };

    // ── تحديث العقوبات في الوقت الفعلي ──
    const onPenaltyRecorded = (data: any) => {
      if (data.physicalId !== undefined && data.penalties !== undefined) {
        setPlayers(prev => prev.map(p =>
          p.physicalId === data.physicalId ? { ...p, penalties: data.penalties } : p
        ));
        if (data.maxPenalties) setDisplayMaxPenalties(data.maxPenalties);
      }
    };

    const onAdminEliminated = (data: any) => {
      setPlayers(prev => prev.map((p: any) =>
        p.physicalId === data.physicalId ? { ...p, isAlive: false } : p
      ));
      setPlayerCount(prev => Math.max(0, prev - 1));
      if (data.teamCounts) setTeamCounts(data.teamCounts);
    };

    // ↩️ رجع لاعبٌ أُقصي بالعقوبات — نقيضُ onAdminEliminated
    const onPlayerRestored = (data: any) => {
      setPlayers(prev => prev.map((p: any) =>
        p.physicalId === data.physicalId ? { ...p, isAlive: true, penalties: 0 } : p
      ));
      setPlayerCount(prev => prev + 1);
      if (data.teamCounts) setTeamCounts(data.teamCounts);
    };

    // ── تسجيل كل الأحداث ──
    socket.on('room:player-joined', onPlayerJoined);
    socket.on('room:player-kicked', onPlayerKicked);
    socket.on('admin:player-restored', onPlayerRestored);
    socket.on('room:player-updated', onPlayerUpdated);
    socket.on('player:cosmetics-updated', onCosmeticsUpdated);
    socket.on('display:birthday-celebration', onBirthdayCelebration);
    socket.on('display:birthday-celebration-clear', onBirthdayClear);
    socket.on('display:loyalty-celebration', onLoyaltyCelebration);
    socket.on('game:phase-changed', onPhaseChanged);
    socket.on('night:animation', onNightAnimation);
    socket.on('night:step-info', onNightStepInfo);
    socket.on('night:restarted', onNightRestarted);
    socket.on('night:one-started', onOneStarted);
    socket.on('display:hint', onHint);
    socket.on('display:morning-manifest', onMorningManifest);
    socket.on('display:morning-event', onMorningEvent);
    // 🚪 تحرّك العدّاد مع البوّابة أو تعديل الموجّه للخطّة
    const onLateCounts = (d: any) => { if (d?.teamCounts) setTeamCounts(d.teamCounts); };
    socket.on('late:counts', onLateCounts);
    socket.on('late:entered', onLateCounts);
    socket.on('display:night-started', onNightStarted);
    socket.on('game:over', onGameOver);
    socket.on('room:config-updated', onConfigUpdated);
    socket.on('admin:player-eliminated', onAdminEliminated);
    socket.on('admin:sounds-updated', () => {
      console.log('🔄 Sounds updated from admin, reloading map...');
      reloadSoundMap();
    });
    // 🔊 استقبال الأصوات المبثوثة من الليدر (المصدر الحصري) وتشغيلها
    socket.on('display:sound-play', (d: any) => { if (d?.fn) applyRemoteSound(d); });
    socket.on('room:sound-route', (r: any) => { if (r && (r.src === 'display' || r.src === 'leader')) setSoundRoute(r); });

    // 🔊 نغمة النصر المدفوعة — قرار المالك (٦): الشاشة تملكها حصراً.
    //
    // ⚠️ الخادم يبثّ هذا الحدث للغرفة كلها منذ البداية، وكان **الليدر وحده**
    //    يستمع له. فإن كان جهازه مكتوماً أو مغلقاً أو يُعيد الاتصال، لم تُعزف
    //    النغمة التي دفع لاعب مالاً حقيقياً ثمنها ولم يعلم أحد.
    //    الاستماع هنا يجعل السماع مرة واحدة بالضبط في كل الحالات.
    //    نستدعي applyRemoteSound لأنها تتجاوز بوابة التشغيل المحلي المُطفأة
    //    على الشاشة (setLocalPlayback(false)) وتشغّل الـ impl الداخلية مباشرةً.
    socket.on('chips:victory-sting', (d: any) => {
      if (!d?.soundUrl && !d?.soundKey) return;
      // 🔊 مصدر الصوت: شاشة الصوت وحدها تعزفها (وجوّال الليدر بدلها إن كان هو المصدر)
      if (soundSilentRef.current) return;
      // تأخير قصير كي لا تتراكب مع صوت فوز الفريق
      setTimeout(() => {
        try {
          // 🎵 الملف المربوط بالعنصر يُعزف مباشرةً.
          //    التشغيل بالمفتاح كان يعني أن نغمتين تحت البند نفسه تتنافسان
          //    على مفتاح واحد، فأيّهما تُسمَع مسألة حظّ — ولذلك استحال
          //    بيع أكثر من نغمة. الآن العنصر يشير إلى ملفّه بعينه.
          if (d.soundUrl) {
            const a = new Audio(String(d.soundUrl));
            // 🔴 كان 0.9 مطبوعاً في الشيفرة: النغمةُ الوحيدة التي تعزفها الشاشةُ
            //    بنفسها، فلا رسالةَ صوتٍ تحمل مستوى الموجّه — ومقبضُ الاحتفالات
            //    لا أثرَ له عليها. الآن تتبع المستوى المبثوث (setCategoryLevel).
            a.volume = heardLevel('chips_victory_sting');
            void a.play().catch(() => { /* المتصفح قد يمنع التشغيل التلقائي */ });
          } else {
            applyRemoteSound({ fn: 'playGameSound', args: [String(d.soundKey)] });
          }
        } catch { /* الميزة زخرفية — لا تُعطّل شيئاً */ }
      }, 1400);
    });
    socket.on('game:started', (data: any) => {
      setPhase(data.phase);
      if (data.teamCounts) setTeamCounts(data.teamCounts);
      if (data.gameTimer) setGameTimerData(data.gameTimer);
    });

    socket.on('game:timer-expired', (data: any) => {
      setGameTimerData(prev => prev ? { ...prev, expired: true } : null);
      setGameTimerRemaining(0);
    });

    socket.on('game:timer-adjusted', (data: { gameTimer: any }) => {
      setGameTimerData(data.gameTimer);
    });

    socket.on('game:restarted', () => {
      setGameTimerData(null);
      setGameTimerRemaining(0);
    });

    // ── أحداث الإقصاء بالتصويت — تحديث عداد الفرق ──
    // 👁️ العدّادُ مع قلب البطاقة لا قبله: الكشفُ يحمل العدّادَ الجديد ومقاعدَ بطاقاته،
    //    والبوّابةُ تطبّقه حين يُبلغ المشهدُ (ثلاثيُّ الأبعاد أو البطاقات) بقلبها
    const onEliminationRevealed = (data: any) => {
      holdTeamCounts(data.teamCounts, data.revealSeats ?? data.eliminated, 20000);
      // بعد كشف الهوية: تحديث isAlive للاعبين المقصيين
      if (data.eliminated && Array.isArray(data.eliminated)) {
        setPlayers(prev => prev.map((p: any) =>
          data.eliminated.includes(p.physicalId) ? { ...p, isAlive: false } : p
        ));
      }
    };
    const onVotingStartedCounts = (data: any) => {
      if (data.teamCounts) { cancelHeldCounts(); setTeamCounts(data.teamCounts); }
    };
    // 💣🜂 ضحايا القنبلة والرماد — كشفٌ ثانٍ بعد الإقصاء، يُحبس عدّادُه خلفه بالترتيب
    const onSecondaryResult = (data: any) => holdTeamCounts(data?.teamCounts, data?.revealSeats, 20000);
    // ⚠️ لا نسمع على elimination-pending لأن teamCounts تكشف الهوية قبل العرض
    socket.on('day:elimination-revealed', onEliminationRevealed);
    socket.on('day:voting-started', onVotingStartedCounts);
    socket.on('day:bomb-result', onSecondaryResult);
    socket.on('day:ash-curse-result', onSecondaryResult);

    // 🔊 إيقاف صوت التصويت فوراً عند استلام أحداث ما بعد التصويت
    // (احتياط إضافي — game:phase-changed قد يتأخر أو يأتي بعد هذه الأحداث)
    const onStopVotingSound = () => { /* 🔊 الإيقافُ يصل مرآةً من الموجّه */ };
    socket.on('day:justification-started', onStopVotingSound);
    socket.on('day:elimination-pending', onStopVotingSound);
    socket.on('day:tie', onStopVotingSound);

    // إعادة عرض نتيجة لعبة سابقة
    const onReplayResult = (data: any) => { setReplayData(data); };
    const onReplayHidden = () => { setReplayData(null); };
    socket.on('display:replay-result', onReplayResult);
    socket.on('display:replay-hidden', onReplayHidden);

    // ── كشف دور اللاعب المُقصى إدارياً: يبدأ بالوجه الأمامي ثم يُقلب بعد 1.2ث ──
    const onShowReveal = (data: any) => {
      if (adminRevealTimerRef.current) clearTimeout(adminRevealTimerRef.current);
      if (adminRevealFlipTimerRef.current) clearTimeout(adminRevealFlipTimerRef.current);
      // ضبط الوجه الأمامي بنفس الدفعة مع البيانات → أول رندر يعرض الاسم/الرقم دائماً (لا وميض للدور)
      setAdminRevealFlipped(false);
      setAdminReveal(data);
      // 👁️ العدّادُ والهواتفُ مع قلب الكرت لا قبله
      holdTeamCounts(data?.teamCounts, data?.revealSeats ?? (data?.physicalId != null ? [data.physicalId] : []), 6000);
      adminRevealFlipTimerRef.current = setTimeout(() => { setAdminRevealFlipped(true); teamCardRevealed(data?.physicalId); }, 1200); // اقلب لكشف الدور
      adminRevealTimerRef.current = setTimeout(() => setAdminReveal(null), 30000);
    };
    const onHideReveal = () => {
      if (adminRevealTimerRef.current) { clearTimeout(adminRevealTimerRef.current); adminRevealTimerRef.current = null; }
      if (adminRevealFlipTimerRef.current) { clearTimeout(adminRevealFlipTimerRef.current); adminRevealFlipTimerRef.current = null; }
      setAdminReveal(null);
      setAdminRevealFlipped(false);
    };
    socket.on('admin:show-reveal', onShowReveal);
    socket.on('admin:hide-reveal', onHideReveal);
    socket.on('game:penalty-recorded', onPenaltyRecorded);

    // ── 🎁 سحب «اختيار رابح» — دوران ثم هبوط ثم كشف مكبّر ──
    const clearLuckyTimers = () => { luckyTimersRef.current.forEach((t) => clearTimeout(t)); luckyTimersRef.current = []; };
    const onLuckyDraw = (data: { winners: number[]; pool: number[]; spinMs?: number }) => {
      const winners = data.winners || [];
      const pool = (data.pool && data.pool.length > 0) ? data.pool : winners;
      if (!winners.length || !pool.length) return;
      clearLuckyTimers();
      const spinMs = data.spinMs || 4500;
      const startedAt = Date.now();
      setLucky({ phase: 'spinning', winners, pool, activeId: pool[0] });
      let delay = 70; // يتباطأ تصاعدياً (تأثير ماكينة الحظ)
      const step = () => {
        if (Date.now() - startedAt >= spinMs) {
          setLucky((l) => (l ? { ...l, activeId: winners[0] } : l)); // الهبوط على فائز
          const t = setTimeout(() => setLucky((l) => (l ? { ...l, phase: 'revealed', activeId: null } : l)), 550);
          luckyTimersRef.current.push(t);
          return;
        }
        const nextId = pool[Math.floor(Math.random() * pool.length)];
        setLucky((l) => (l ? { ...l, activeId: nextId } : l));
        delay = Math.min(430, delay * 1.06);
        const t = setTimeout(step, delay);
        luckyTimersRef.current.push(t);
      };
      luckyTimersRef.current.push(setTimeout(step, delay));
    };
    const onLuckyClear = () => { clearLuckyTimers(); setLucky(null); };
    socket.on('display:lucky-draw', onLuckyDraw);
    socket.on('display:lucky-draw:clear', onLuckyClear);

    // ══════════════════════════════════════════════════
    // 🪑 إعادة ترتيب المقاعد — عقد الإبطال
    // ══════════════════════════════════════════════════
    // بعد نقل/تبديل مقعد، رقمُ المقعد ما عاد يدلّ على من كان فيه. كل ما تحتفظ
    // به هذه الشاشة **مفهرساً بالمقعد** صار كذباً: أحداث الليل/الصباح المعروضة،
    // كشف الإقصاء الإداري، قرعة «اختيار رابح»، تشريفة الدخول، تجاوز المظهر…
    // وأخطرها الطبقات التي تربط **وجهاً باسم**: تركُها لحظةً واحدة ينسب دوراً
    // مكشوفاً لشخص آخر تماماً.
    //
    // العقد: امحُ (بلا أي «تصحيح حسابي» للأرقام) ← دع `game:state-sync` التالي
    // — يبثّه الخادم فور هذا الحدث — يعيد الرسم من الصفر.
    // 🚶 وصل متأخّراً → لافتة قصيرة تدلّه على مقعده بلا مقاطعة الليدر.
    // لا يدخل players ولا تُطلَق له تشريفة الدخول — فهو ليس لاعباً في هذه الجولة.
    // وفي الليل تُؤجّل إلى الطور التالي كي لا تُكسر عتمة المشهد.
    const showNextLate = () => {
      if (lateArrivalTimerRef.current) return;
      const next = lateQueueRef.current.shift();
      if (!next) return;
      setLateArrival(next);
      lateArrivalTimerRef.current = setTimeout(() => {
        setLateArrival(null);
        lateArrivalTimerRef.current = null;
        setTimeout(showNextLate, 400);
      }, 6500);
    };
    // 📢 إعلانُ الليدر (استراحة/موعد/تنبيه) — يُغني عن النداء الصوتيّ
    const onDisplayNotice = (d: { text?: string; kind?: string; ttlMs?: number }) => {
      if (!d?.text) return;
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      setNotice({ text: d.text, kind: d.kind || 'info' });
      noticeTimerRef.current = setTimeout(() => { setNotice(null); noticeTimerRef.current = null; }, d.ttlMs || 12000);
    };

    const onSpectatorJoined = (data: { firstName?: string; name?: string; physicalId?: number }) => {
      const entry = { firstName: data?.firstName || data?.name || 'ضيف', seat: Number(data?.physicalId || 0) };
      lateQueueRef.current.push(entry);
      if (phaseRef.current === 'NIGHT' || phaseRef.current === 'MORNING_RECAP') return;
      showNextLate();
    };

    const onSeatsRemapped = (data: { map?: Record<string, number>; swapped?: boolean; at?: number }) => {
      console.log('🪑 Display: room:seats-remapped — purging seat-keyed state', data?.map);

      // 1) إلغاء كل أنيميشن/طبقة مثبّتة على مقعد + مؤقّتاتها (لا طبقة يتيمة فوق مقعد صار لغيره)
      if (animTimerRef.current) { clearTimeout(animTimerRef.current); animTimerRef.current = null; }
      setAnimation(null);                       // أحداث الليل/الصباح (كلها بأرقام مقاعد)

      if (entranceTimerRef.current) { clearTimeout(entranceTimerRef.current); entranceTimerRef.current = null; }
      setEntrance(null);                        // تشريفة دخول لمقعد بعينه

      if (lateArrivalTimerRef.current) { clearTimeout(lateArrivalTimerRef.current); lateArrivalTimerRef.current = null; }
      setLateArrival(null);                     // لافتة وصول تحمل رقم مقعد قديم
      lateQueueRef.current = [];

      if (adminRevealTimerRef.current) { clearTimeout(adminRevealTimerRef.current); adminRevealTimerRef.current = null; }
      if (adminRevealFlipTimerRef.current) { clearTimeout(adminRevealFlipTimerRef.current); adminRevealFlipTimerRef.current = null; }
      setAdminReveal(null);                     // ⚠️ كارت كشف دور مثبَّت على رقم — الأخطر
      setAdminRevealFlipped(false);

      if (birthdayTimerRef.current) { clearTimeout(birthdayTimerRef.current); birthdayTimerRef.current = null; }
      if (loyaltyTimerRef.current) { clearTimeout(loyaltyTimerRef.current); loyaltyTimerRef.current = null; }
      setBirthday(null);

      clearLuckyTimers();
      setLucky(null);                           // قرعة تدور على أرقام قديمة

      // 2) الذاكرات المفهرسة بالمقعد
      cosmeticsOverrideRef.current.clear();     // المظهر يعود مع الحالة القادمة
      setDiscussionState(null);                 // يُشتقّ من جديد في onStateSync

      // 3) اطلب/انتظر المصدر الموثوق ثم أعد الاشتقاق
      seatResyncPendingRef.current = true;

      // 4) لافتة خفيفة — بلا اسم ولا رقم ولا دور، ولا تحجب اللوحة
      setSeatsRemapNotice(true);
      if (seatsRemapTimerRef.current) clearTimeout(seatsRemapTimerRef.current);
      seatsRemapTimerRef.current = setTimeout(() => setSeatsRemapNotice(false), 3500);
    };
    socket.on('room:seats-remapped', onSeatsRemapped);
    socket.on('room:spectator-joined', onSpectatorJoined);
    socket.on('display:notice', onDisplayNotice);

    // ── تنظيف ──
    return () => {
      clearLuckyTimers();
      socket.off('room:seats-remapped', onSeatsRemapped);
      socket.off('room:spectator-joined', onSpectatorJoined);
      socket.off('display:notice', onDisplayNotice);
      if (noticeTimerRef.current) { clearTimeout(noticeTimerRef.current); noticeTimerRef.current = null; }
      if (lateArrivalTimerRef.current) { clearTimeout(lateArrivalTimerRef.current); lateArrivalTimerRef.current = null; }
      if (seatsRemapTimerRef.current) clearTimeout(seatsRemapTimerRef.current);
      socket.off('display:lucky-draw', onLuckyDraw);
      socket.off('display:lucky-draw:clear', onLuckyClear);
      socket.off('connect', onReconnect);
      socket.off('game:state-sync', onStateSync);
      socket.off('game:state-updated', onStateSync);
      socket.off('room:player-joined', onPlayerJoined);
      socket.off('room:player-kicked', onPlayerKicked);
      socket.off('admin:player-restored', onPlayerRestored);
      socket.off('room:player-updated', onPlayerUpdated);
      socket.off('player:cosmetics-updated', onCosmeticsUpdated);
      socket.off('display:birthday-celebration', onBirthdayCelebration);
      socket.off('display:birthday-celebration-clear', onBirthdayClear);
      socket.off('display:loyalty-celebration', onLoyaltyCelebration);
      if (birthdayTimerRef.current) clearTimeout(birthdayTimerRef.current);
      socket.off('display:sound-play');
      socket.off('room:sound-route');
      socket.off('chips:victory-sting');
      socket.off('game:phase-changed', onPhaseChanged);
      socket.off('night:animation', onNightAnimation);
      socket.off('night:step-info', onNightStepInfo);
      socket.off('night:restarted', onNightRestarted);
      socket.off('night:one-started', onOneStarted);
      socket.off('display:hint', onHint);
      socket.off('display:morning-manifest', onMorningManifest);
      socket.off('display:morning-event', onMorningEvent);
      socket.off('late:counts', onLateCounts);
      socket.off('late:entered', onLateCounts);
      socket.off('day:elimination-revealed', onEliminationRevealed);
      socket.off('day:voting-started', onVotingStartedCounts);
      socket.off('day:bomb-result', onSecondaryResult);
      socket.off('day:ash-curse-result', onSecondaryResult);
      socket.off('display:night-started', onNightStarted);
      socket.off('game:over', onGameOver);
      socket.off('room:config-updated', onConfigUpdated);
      socket.off('admin:player-eliminated', onAdminEliminated);
      socket.off('game:started');
      socket.off('display:replay-result', onReplayResult);
      socket.off('display:replay-hidden', onReplayHidden);
      socket.off('admin:show-reveal', onShowReveal);
      socket.off('admin:hide-reveal', onHideReveal);
      socket.off('game:penalty-recorded', onPenaltyRecorded);
      socket.off('admin:sounds-updated');
      socket.off('day:justification-started', onStopVotingSound);
      socket.off('day:elimination-pending', onStopVotingSound);
      socket.off('day:tie', onStopVotingSound);
      socket.off('game:timer-expired');
      socket.off('game:timer-adjusted');
      socket.off('game:restarted');
      if (winnerRevealTimer.current) clearTimeout(winnerRevealTimer.current);
      if (adminRevealTimerRef.current) clearTimeout(adminRevealTimerRef.current);
      if (adminRevealFlipTimerRef.current) clearTimeout(adminRevealFlipTimerRef.current);
    };
  }, [step, currentRoomId]);

  // ══════════════════════════════════════════════════
  // 🎯 الخطوة 1: جلب الأنشطة والغرف النشطة
  // ══════════════════════════════════════════════════
  useEffect(() => {
    if (step !== 'select-activity') return;
    setLoading(true);
    fetch('/api/game/activities-with-rooms')
      .then(r => r.json())
      .then(data => {
        if (data.success && data.activities) {
          setActivityGroups(data.activities);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [step]);

  // 🎯 اختيار نشاط → عرض غرفه
  const handleSelectActivity = (group: ActivityGroup) => {
    setSelectedActivity(group);
    if (group.rooms.length === 1) {
      // غرفة واحدة → انتقل لـ PIN مباشرة
      setSelectedRoomId(group.rooms[0].roomId);
      setStep('pin');
    } else {
      setStep('select-room');
    }
  };

  // 📋 اختيار غرفة → انتقل لـ PIN
  const handleSelectRoom = (roomId: string) => {
    setSelectedRoomId(roomId);
    setStep('pin');
  };

  // 🔐 التحقق من PIN
  const handlePinSubmit = async () => {
    if (pin.length < 4 || loading || !selectedRoomId) return;
    setPinError('');
    setLoading(true);
    try {
      await verifyPinAndJoin(selectedRoomId, pin);
    } catch (err: any) {
      setPinError('خطأ في الاتصال بالسيرفر');
    } finally {
      setLoading(false);
    }
  };

  // ══════════════════════════════════════════════════
  // 🔓 التحقق من PIN والدخول عبر REST
  // ══════════════════════════════════════════════════
  const verifyPinAndJoin = async (roomId: string, currentPin: string) => {
    setLoading(true);
    setPinError('');

    try {
      const res = await fetch('/api/game/verify-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, pin: currentPin }),
      });

      const data = await res.json();

      if (!data.success) {
        setPinError(data.error || 'الرقم السري غير صحيح');
        return;
      }
      saveDisplayToken(String(roomId), data.displayToken);

      // نجاح! → انتقل للوبي
      setCurrentRoomId(roomId);
      setGameName(data.gameName);
      setRoomCode(data.roomCode);
      setPlayerCount(data.playerCount || 0);
      setMaxPlayers(data.maxPlayers || 10);

      // استخراج حالة الغرفة
      if (data.state) {
        setPhase(data.state.phase || 'LOBBY');
        setDiscussionState(data.state.discussionState || null);
        // استعادة حالة الفوز عند الاتصال بلعبة منتهية → اكشف الكروت فوراً (لا تشويق، فاتت اللحظة)
        if (data.state.winner) {
          setWinner(data.state.winner);
          if (data.state.phase === Phase.GAME_OVER) setRevealWinner(true);
        }
        if (data.state.teamCounts) setTeamCounts(data.state.teamCounts);
        if (data.state.gameTimer && !data.state.gameTimer.expired) {
          setGameTimerData(data.state.gameTimer);
        }
        if (data.state.players) {
          const activePlayers = data.state.players.filter((p: any) => !p.frozen && !p.seatHeld);
          setPlayers(activePlayers.map((p: any) => ({
            physicalId: p.physicalId,
            name: p.name,
            isAlive: p.isAlive,
            gender: p.gender,
            role: p.role,
            avatarUrl: p.avatarUrl || null,
            rankTier: p.rankTier || 'INFORMANT',
          })));
        }
      }

      // حفظ الجلسة في sessionStorage للاستعادة عند التحديث
      try { sessionStorage.setItem('display_session', JSON.stringify({ pin: currentPin, roomId })); } catch (_) {}

      setStep('lobby');
    } catch (err: any) {
      setPinError('خطأ في الاتصال');
      console.error('Verify error:', err);
    } finally {
      setLoading(false);
    }
  };

  // ══════════════════════════════════════════════════
  // 🔓 التحقق عبر sessionCode (من صفحة النشاط)
  // ══════════════════════════════════════════════════
  const verifyPinBySessionCode = async (sessionCode: string, currentPin: string) => {
    setLoading(true);
    setPinError('');
    try {
      const res = await fetch('/api/game/verify-pin-by-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionCode, pin: currentPin }),
      });
      const data = await res.json();
      if (!data.success) {
        setPinError(data.error || 'الغرفة غير نشطة');
        setStep('select-activity');
        return;
      }
      saveDisplayToken(String(data.roomId), data.displayToken);
      setCurrentRoomId(data.roomId);
      setGameName(data.gameName);
      setRoomCode(data.roomCode);
      setPlayerCount(data.playerCount || 0);
      setMaxPlayers(data.maxPlayers || 10);
      if (data.state) {
        setPhase(data.state.phase || 'LOBBY');
        setDiscussionState(data.state.discussionState || null);
        if (data.state.winner) {
          setWinner(data.state.winner);
          if (data.state.phase === Phase.GAME_OVER) setRevealWinner(true);
        }
        if (data.state.teamCounts) setTeamCounts(data.state.teamCounts);
        if (data.state.gameTimer && !data.state.gameTimer.expired) {
          setGameTimerData(data.state.gameTimer);
        }
        if (data.state.players) {
          const activePlayers = data.state.players.filter((p: any) => !p.frozen && !p.seatHeld);
          setPlayers(activePlayers.map((p: any) => ({
            physicalId: p.physicalId, name: p.name, isAlive: p.isAlive,
            gender: p.gender, role: p.role, avatarUrl: p.avatarUrl || null,
            rankTier: p.rankTier || 'INFORMANT',
          })));
        }
      }
      try { sessionStorage.setItem('display_session', JSON.stringify({ pin: currentPin, roomId: data.roomId })); } catch (_) {}
      setStep('lobby');
      // 🔊 خلفيّةُ الطور بعد الاستعادة تصل من الموجّه عند أوّل بثّ — أو تُعاد بـretryAmbient عند اللمسة
    } catch (err: any) {
      setPinError('الغرفة غير نشطة — تأكد أن القائد دخلها');
      setStep('select-activity');
    } finally {
      setLoading(false);
    }
  };

  // ── QR URL — صفحةُ الدخول، ثابتةً ──
  // 🔴 قرارُ المالك: الرمزُ يوجّه إلى /player/login دائماً.
  //    كان يوجّه إلى /player/join?code=XXXX ظنّاً أنّ الرابط العميق أوفر خطوةً
  //    على الماسح؛ لكنّ الوجهة العمليّة هي الدخول، ومنه يمضي اللاعب.
  //    لا تُعِد الرابطَ العميق إلّا بطلبٍ صريح.
  // 🌐 رمزُ الدخول يتبع النطاق الذي فُتحت عليه الشاشة (كان grade.sbs حرفيّاً فسقط معه)
  const joinUrl = (typeof window !== 'undefined' ? window.location.origin : 'https://club-mafia.grade.sbs') + '/player/login';

  // ⏱️ عدّاد الجولة القادمة
  useEffect(() => {
    if (!nextGameAt) { setNextGameLeft(0); return; }
    const tick = () => setNextGameLeft(Math.max(0, Math.floor((nextGameAt - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [nextGameAt]);



  // ══════════════════════════════════════════════════
  // 🖥️ واجهة العرض
  // ══════════════════════════════════════════════════
  const lobbyH = 'calc(100dvh - 48px)';   // ارتفاع شاشتي اللوبي والتوزيع = المنطقة الصالحة (بلا ناف بار)

  // 📊 الناف بار يظهر أثناء اللعب فقط — المنطقة الصالحة تحجز ارتفاعه (DisplayViewportProvider)
  // 🏙️ إحماء أصول زقاق الليل/الفجر أثناء اللوبي (قرار المالك 2026-09-12) — لا انتظار عند أوّل ليل
  useEffect(() => {
    if (step !== 'lobby' || phase !== Phase.LOBBY) return;
    const t = setTimeout(() => { import('@/components/display/street/engine').then(m => m.preloadStreetAssets()).catch(() => {}); import('@/components/display/street/props').then(m => m.preloadProps()).catch(() => {}); }, 2000);
    return () => clearTimeout(t);
  }, [step, phase]);
  // 🔒 شاشة القاعة: قفل الشاشة (لا يُطفأ العرض) + تسجيل إخفاء التبويب — التبويب المخفيّ يُكبح مؤقّتاته فتتأخّر ردود نبض المقبس وتُقطع الجلسة
  useEffect(() => {
    let lock: any = null; const acquire = async () => { try { lock = await (navigator as any).wakeLock?.request?.('screen'); } catch { /* غير مدعوم أو مرفوض */ } };
    void acquire(); const onVis = () => { console.warn('🖥️ display visibility:', document.visibilityState, new Date().toISOString()); if (document.visibilityState === 'visible') void acquire(); };
    document.addEventListener('visibilitychange', onVis); return () => { document.removeEventListener('visibilitychange', onVis); try { lock?.release?.(); } catch { /* noop */ } };
  }, []);
  // 🏙️ المضيف الدائم للمدينة: الطور → وضع (الليل/الفجر/النهار خلف الكروت)، 'off' في اللوبي والنهاية
  // قرار المالك 2026-09-12: كلّ ما ليس ليلاً نهارٌ — حتى اللوبي وتوزيع الأدوار؛ تقرير الفجر وحده بإضاءة الفجر
  const stageMode: StageMode = step === 'lobby' && phase === Phase.NIGHT ? 'night' : step === 'lobby' && phase === Phase.MORNING_RECAP ? 'dawn' : 'day';
  // 🔥 قبل كلّ ليل (كشف الإقصاء): إحماءٌ ثانٍ لموادّ الليل كي يبقى الليل الثاني والثالث فوريّين
  useEffect(() => { if (step === 'lobby' && (phase as string) === 'DAY_REVEALED') import('@/components/display/street/engine').then(m => m.getStreetEngine()?.prewarm()).catch(() => {}); }, [step, phase]);
  const navVisible = step === 'lobby' && phase !== Phase.LOBBY && phase !== Phase.ROLE_GENERATION && phase !== Phase.ROLE_BINDING && (teamCounts.mafiaAlive > 0 || teamCounts.citizenAlive > 0 || (teamCounts.neutralAlive ?? 0) > 0);

  return (
    // 📐 الجذر مقفولٌ على ارتفاع الشاشة: لا تمرير أبداً؛ FitToScreen يصغّر ما يفيض (قرار المالك 2026-09-12)
    <DisplayViewportProvider navVisible={navVisible}>
    <div className="display-bg h-[100dvh] relative overflow-hidden flex flex-col items-center justify-center px-8 py-6 font-sans noir-vignette selection:bg-[#8A0303] selection:text-white w-full">
      {/* 🏙️ مشهد المدينة الدائم خلف كلّ الطبقات */}
      <StreetStage mode={stageMode} event={phase === Phase.MORNING_RECAP ? (animation?.type ?? null) : null} eventKey={animation?.eventKey ?? morningEvents.length} docked={phase === Phase.MORNING_RECAP} ambient={stageMode === 'day'} debug hint={stageHint ? stageHint.split('#')[0] + '#' + stageHint.split('#')[1] : null} />

      <div className="relative z-10 w-full h-full min-h-0 flex flex-col items-center justify-center">

        {/* ══════════════════════════════════════════════════ */}
        {/* 📊 ناف بار ثابت — أعداد الفرق (يظهر بعد بدء اللعبة) */}
        {/* ══════════════════════════════════════════════════ */}
        {navVisible && (
          <motion.div
            initial={{ y: -60, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ type: 'spring', damping: 20, stiffness: 200 }}
            className="fixed top-0 left-0 right-0 z-[100] flex items-center justify-between px-6 py-3 border-b border-[#2a2a2a]/60"
            style={{ background: 'linear-gradient(180deg, rgba(5,5,5,0.95) 0%, rgba(5,5,5,0.85) 100%)', backdropFilter: 'blur(12px)' }}
          >
            {/* اللوجو — يسار */}
            <div className="flex items-center gap-3">
              <Image src="/mafia_logo.png" alt="Mafia" width={36} height={36} className="w-[32px] h-[32px] drop-shadow-[0_0_10px_rgba(138,3,3,0.3)]" priority />
              <div className="leading-none">
                <span className="block text-lg font-black tracking-tight text-[#C5A059]" style={{ fontFamily: 'Amiri, serif' }}>MAFIA</span>
                <span className="flex justify-between w-full text-[7px] font-light text-[#8A0303] tracking-[0.15em]" dir="ltr" style={{ fontFamily: 'Amiri, serif' }}>{'CLUB'.split('').map((l, i) => <span key={i}>{l}</span>)}</span>
              </div>
            </div>

            {/* أعداد الفرق ومؤقت اللعبة — وسط */}
            <div className="flex items-center gap-6">
              {/* المواطنون */}
              <div className="flex items-center gap-3">
                <div className="w-3 h-3 rounded-full bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.6)] animate-pulse" />
                <div className="text-center">
                  <div className="text-2xl font-black text-blue-400 tabular-nums" style={{ fontFamily: 'Amiri, serif' }}>{teamCounts.citizenAlive}</div>
                  <div className="text-[8px] font-mono text-[#555] tracking-[0.2em] uppercase">CITIZENS</div>
                </div>
              </div>

              {/* 🎭 المستقلّون — خانةٌ تظهر فقط إن كان في اللعبة محايدٌ أصلاً.
                  «٠ مستقلّون» يقول بالنفي «لا مهرّج هنا» وهي معلومةٌ لا نمنحها. */}
              {(teamCounts.neutralAlive ?? 0) > 0 && (
                <div className="flex items-center gap-3">
                  <div className="w-3 h-3 rounded-full bg-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.6)] animate-pulse" />
                  <div className="text-center">
                    <div className="text-2xl font-black text-violet-400 tabular-nums" style={{ fontFamily: 'Amiri, serif' }}>{teamCounts.neutralAlive}</div>
                    <div className="text-[8px] font-mono text-[#555] tracking-[0.2em] uppercase">NEUTRAL</div>
                  </div>
                </div>
              )}

              {/* الفاصل / أو المؤقت */}
              {gameTimerData && !gameTimerData.expired && phase !== Phase.GAME_OVER ? (
                <div className={`flex flex-col items-center px-4 py-1 rounded-xl border backdrop-blur-md transition-all ${
                  gameTimerRemaining <= 60 
                    ? 'bg-red-900/40 border-red-500/60 animate-pulse' 
                    : gameTimerRemaining <= gameTimerData.totalSeconds * 0.25 
                      ? 'bg-red-900/20 border-red-500/30' 
                      : gameTimerRemaining <= gameTimerData.totalSeconds * 0.5 
                        ? 'bg-yellow-900/20 border-yellow-500/30' 
                        : 'bg-black/40 border-[#C5A059]/30'
                }`}>
                  <span className={`text-2xl font-black tabular-nums tracking-wider ${
                    gameTimerRemaining <= 60 ? 'text-red-400' 
                    : gameTimerRemaining <= gameTimerData.totalSeconds * 0.25 ? 'text-red-300' 
                    : gameTimerRemaining <= gameTimerData.totalSeconds * 0.5 ? 'text-yellow-400' 
                    : 'text-[#C5A059]'
                  }`}>
                    {Math.floor(gameTimerRemaining / 60).toString().padStart(2, '0')}:{Math.floor(gameTimerRemaining % 60).toString().padStart(2, '0')}
                  </span>
                  <div className="w-24 h-1 bg-[#1a1a1a] rounded-full overflow-hidden mt-1">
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
                </div>
              ) : (
                <div className="text-[#2a2a2a] text-2xl font-thin mx-4">⚔️</div>
              )}

              {/* المافيا */}
              <div className="flex items-center gap-3">
                <div className="text-center">
                  <div className="text-2xl font-black text-red-400 tabular-nums" style={{ fontFamily: 'Amiri, serif' }}>{teamCounts.mafiaAlive}</div>
                  <div className="text-[8px] font-mono text-[#555] tracking-[0.2em] uppercase">MAFIA</div>
                </div>
                <div className="w-3 h-3 rounded-full bg-red-600 shadow-[0_0_8px_rgba(220,38,38,0.6)] animate-pulse" />
              </div>
              {/* 🚪 مافيا قادم — الدخول المتأخّر (القرار 19): العدّاد لا يكذب */}
              {(teamCounts.incomingMafia ?? 0) > 0 && (
                <div className="text-center border-s border-[#2a2a2a] ps-3">
                  <div className="text-2xl font-black text-red-300/80 tabular-nums" style={{ fontFamily: 'Amiri, serif' }}>+{teamCounts.incomingMafia}</div>
                  <div className="text-[8px] font-mono text-[#777] tracking-[0.15em]">مافيا قادم</div>
                </div>
              )}
            </div>

            {/* المرحلة — يمين */}
            <div className="text-right">
              <div className="text-[9px] font-mono text-[#C5A059] tracking-[0.15em] uppercase">
                {phase === Phase.NIGHT ? '🌙 NIGHT' : phase === 'MORNING_RECAP' ? '☀️ MORNING' : phase.startsWith('DAY_') ? '☀️ DAY' : phase === Phase.GAME_OVER ? '🏁 GAME OVER' : ''}
              </div>
              <div className="text-[8px] font-mono text-[#333] tracking-widest">{gameName}</div>
            </div>
          </motion.div>
        )}

        {/* Spacer — يدفع المحتوى تحت الناف بار الثابت */}
        {navVisible && (
          <div className="w-full h-14 shrink-0" />
        )}

        <FitToScreen className="flex-1">
        <AnimatePresence mode="wait">

          {/* ══════════════════════════════════════════ */}
          {/* 🎯 الخطوة 1: اختيار النشاط                */}
          {/* ══════════════════════════════════════════ */}
          {step === 'select-activity' && (
            <motion.div
              key="activity-screen"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.5, ease: 'easeOut' }}
              className="text-center relative z-10 noir-card p-12 w-full max-w-xl"
            >
              <div className="flex flex-col items-center justify-center gap-4 mb-8 w-full">
                <motion.div
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 1, delay: 0.2 }}
                >
                  <Image src="/mafia_logo.png" alt="Mafia Club Logo" width={100} height={100} className="select-none w-[80px] h-[80px] drop-shadow-[0_0_20px_rgba(138,3,3,0.3)]" priority />
                </motion.div>
                <h1 className="text-center">
                  <span className="block text-5xl font-black tracking-tight text-[#C5A059] mb-1" style={{ fontFamily: 'Amiri, serif', textShadow: '0 0 30px rgba(138,3,3,0.4)' }}>MAFIA</span>
                  <span dir="ltr" className="flex justify-between text-2xl font-light text-[#8A0303] w-full" style={{ fontFamily: 'Amiri, serif' }}>{'CLUB'.split('').map((l, i) => <span key={i}>{l}</span>)}</span>
                </h1>
              </div>

              <div className="mb-6 border-t border-[#2a2a2a]/40 pt-6">
                <h2 className="text-2xl font-black mb-2 text-white" style={{ fontFamily: 'Amiri, serif' }}>اختر النشاط</h2>
                <p className="text-[#808080] text-xs font-mono tracking-widest uppercase">SELECT ACTIVITY</p>
              </div>

              {loading ? (
                <div className="flex justify-center py-8"><div className="w-10 h-10 border-2 border-[#C5A059]/30 border-t-[#C5A059] rounded-full animate-spin" /></div>
              ) : activityGroups.length === 0 ? (
                <div className="py-8">
                  <p className="text-[#808080] font-mono text-sm">لا توجد أنشطة نشطة حالياً</p>
                  <button onClick={() => setStep('select-activity')} className="mt-4 text-[#C5A059] font-mono text-sm underline">🔄 تحديث</button>
                </div>
              ) : (
                <div className="space-y-3">
                  {activityGroups.map((group, idx) => (
                    <motion.button
                      key={group.activityId || 'unlinked-' + idx}
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => handleSelectActivity(group)}
                      className="noir-card p-5 w-full flex items-center justify-between hover:border-[#C5A059]/40 transition-all text-right"
                    >
                      <div>
                        <h3 className="text-xl font-bold text-[#C5A059]" style={{ fontFamily: 'Amiri, serif' }}>{group.activityName}{group.cityName ? ` · ${group.cityName}` : ''}</h3>
                        <p className="text-[#808080] text-sm mt-1 font-mono">{group.rooms.length} {group.rooms.length === 1 ? 'ROOM' : 'ROOMS'}</p>
                      </div>
                      <span className="text-[#555] text-2xl">◀</span>
                    </motion.button>
                  ))}
                </div>
              )}

              {/* 🔑 دخول بكود الغرفة — الغرفة الخاصّة ما بتظهر بالقائمة، بتنفتح بكودها ورقمها السرّي */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const c = codeEntry.replace(/\D/g, '');
                  if (c.length < 4 || pin.length < 4 || loading) return;
                  verifyPinBySessionCode(c, pin);
                }}
                className="mt-8 pt-6 border-t border-[#2a2a2a]/40 space-y-3"
              >
                <p className="text-[#808080] text-sm">عندك كود الغرفة؟ اكتبه مع الرقم السرّي</p>
                <div className="flex gap-2 justify-center" dir="ltr">
                  <input
                    inputMode="numeric"
                    autoComplete="off"
                    value={codeEntry}
                    onChange={(e) => { setCodeEntry(e.target.value.replace(/\D/g, '').slice(0, 6)); setPinError(''); }}
                    placeholder="CODE"
                    aria-label="كود الغرفة"
                    className="w-32 p-3 bg-[#050505] border border-[#2a2a2a] text-white text-center font-mono text-2xl tracking-[0.3em] focus:border-[#C5A059] focus:outline-none"
                  />
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    value={pin}
                    onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 6)); setPinError(''); }}
                    placeholder="PIN"
                    aria-label="الرقم السرّي"
                    className="w-32 p-3 bg-[#050505] border border-[#2a2a2a] text-[#C5A059] text-center font-mono text-2xl tracking-[0.3em] focus:border-[#C5A059] focus:outline-none"
                  />
                </div>
                {pinError && <p className="text-[#8A0303] font-bold text-sm">{pinError}</p>}
                <button
                  type="submit"
                  disabled={codeEntry.length < 4 || pin.length < 4 || loading}
                  className="btn-premium w-full max-w-[300px] mx-auto block disabled:opacity-50"
                >
                  <span>{loading ? '...' : 'افتح الشاشة'}</span>
                </button>
              </form>
            </motion.div>
          )}

          {/* ══════════════════════════════════════════ */}
          {/* 📋 الخطوة 2: اختيار الغرفة                */}
          {/* ══════════════════════════════════════════ */}
          {step === 'select-room' && selectedActivity && (
            <motion.div
              key="room-screen"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="text-center w-full max-w-lg relative z-10 noir-card p-12"
            >
              <div className="mb-6">
                <button onClick={() => { setStep('select-activity'); setSelectedActivity(null); }} className="text-[#808080] font-mono text-sm mb-4 inline-flex items-center gap-2 hover:text-[#C5A059] transition-colors">▶ رجوع للأنشطة</button>
                <h2 className="text-3xl font-black text-[#C5A059] mb-1" style={{ fontFamily: 'Amiri, serif' }}>{selectedActivity.activityName}</h2>
                <p className="text-[#808080] text-xs font-mono tracking-widest uppercase">SELECT ROOM</p>
              </div>

              <div className="space-y-3">
                {selectedActivity.rooms.map((game) => (
                  <motion.button
                    key={game.roomId}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => handleSelectRoom(game.roomId)}
                    className="noir-card p-5 w-full flex items-center justify-between hover:border-[#C5A059]/40 transition-all text-right"
                  >
                    <div>
                      <h3 className="text-xl font-bold text-white" style={{ fontFamily: 'Amiri, serif' }}>{game.gameName}</h3>
                      <p className="text-[#808080] text-sm mt-1 font-mono">CODE: <span className="text-white">{game.roomCode}</span> | AGENTS: <span className="text-[#C5A059]">{game.playerCount}</span>/{game.maxPlayers}</p>
                    </div>
                    <span className="text-[#555] text-2xl">◀</span>
                  </motion.button>
              ))}
            </div>

            </motion.div>
          )}

          {/* ══════════════════════════════════════════ */}
          {/* 🔐 الخطوة 3: إدخال PIN                   */}
          {/* ══════════════════════════════════════════ */}
          {step === 'pin' && (
            <motion.div
              key="pin-screen"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.5, ease: 'easeOut' }}
              className="text-center relative z-10 noir-card p-12 w-full max-w-xl"
            >
              <div className="mb-4">
                <button onClick={() => {
                  setPinError('');
                  setPin('');
                  if (selectedActivity && selectedActivity.rooms.length > 1) {
                    setStep('select-room');
                  } else {
                    setStep('select-activity');
                    setSelectedActivity(null);
                  }
                }} className="text-[#808080] font-mono text-sm mb-4 inline-flex items-center gap-2 hover:text-[#C5A059] transition-colors">▶ رجوع</button>
              </div>

              <div className="flex flex-col items-center gap-3 mb-8">
                <Image src="/mafia_logo.png" alt="Mafia Club Logo" width={60} height={60} className="select-none w-[60px] h-[60px] drop-shadow-[0_0_20px_rgba(138,3,3,0.3)]" priority />
                <h2 className="text-2xl font-black text-white" style={{ fontFamily: 'Amiri, serif' }}>تصريح الدخول للعملية</h2>
                <p className="text-[#808080] text-xs font-mono tracking-widest uppercase">ENTER DISPLAY ACCESS CODE</p>
              </div>

              <form onSubmit={(e) => { e.preventDefault(); handlePinSubmit(); }} className="mb-8">
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="****"
                  className="w-full max-w-[300px] p-6 bg-[#050505] border border-[#2a2a2a] text-white text-center font-mono text-5xl tracking-[0.5em] focus:border-[#C5A059] focus:outline-none focus:ring-0 transition-all mx-auto block"
                  maxLength={6}
                  autoFocus
                />
                <p className="text-[#555] font-mono mt-4 uppercase text-xs tracking-[0.4em]">{pin.length} / 4+ DIGITS</p>
              </form>

              {pinError && (
                <motion.div
                  initial={{ opacity: 0, y: -5 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="bg-[#8A0303]/10 border border-[#8A0303]/40 p-4 mb-6 max-w-sm mx-auto"
                >
                  <p className="text-[#8A0303] font-bold font-mono text-sm uppercase tracking-widest">{pinError}</p>
                </motion.div>
              )}

              <button
                onClick={handlePinSubmit}
                disabled={pin.length < 4 || loading}
                className="btn-premium w-full max-w-[300px] mx-auto block"
              >
                <span>{loading ? 'VERIFYING...' : 'ACCESS'}</span>
              </button>
            </motion.div>
          )}

        {/* ══════════════════════════════════════════ */}
        {/* 🚪 تشريفة الدخول — مستوى الصفحة (نفس درس    */}
        {/* «اختيار رابح»: خارج فروع الأطوار كي تظهر     */}
        {/* في اللوبي وأثناء اللعبة على السواء)          */}
        {/* ══════════════════════════════════════════ */}
        <AnimatePresence>
          {step === 'lobby' && entrance && <EntranceOverlay key="entrance" data={entrance} />}
        </AnimatePresence>

        {/* 🎂 احتفالية عيد الميلاد — مستوى الصفحة أيضاً (تعمل بكل المراحل) */}
        <AnimatePresence>
          {step === 'lobby' && birthday && <BirthdayCelebration key="bday" celebrants={birthday} />}
        </AnimatePresence>

        {/* 🎟️ «دخول الدون» — بكلّ المراحل: الدخول المتأخّر يحدث أثناء اللعب أيضاً */}
        <AnimatePresence>
          {loyaltyCeleb && <LoyaltyCelebration key="loyalty" data={loyaltyCeleb} />}
        </AnimatePresence>

        {/* ══════════════════════════════════════════ */}
        {/* 🎁 طبقات سحب «اختيار رابح» — مستوى الصفحة  */}
        {/* تعمل فوق أي عرض وبكل المراحل (كانت حبيسة    */}
        {/* فرع اللوبي فلا تظهر أثناء اللعبة)، وعند      */}
        {/* الإغلاق تُزال فوراً والعرض تحتها لم يُمسّ    */}
        {/* ══════════════════════════════════════════ */}
        {step === 'lobby' && lucky?.phase === 'spinning' && phase !== Phase.LOBBY && (
          <div className="fixed inset-0 z-[300] flex flex-col items-center justify-center bg-black/85 backdrop-blur-md">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(197,160,89,0.2),transparent_60%)] pointer-events-none" />
            <h2 className="text-4xl font-black text-[#C5A059] mb-3 drop-shadow-[0_0_25px_rgba(197,160,89,0.5)]" style={{ fontFamily: 'Amiri, serif' }}>
              🎁 اختيار رابح 🎁
            </h2>
            <p className="text-[#808080] text-sm tracking-[0.3em] uppercase mb-10">على من ستقع القرعة؟</p>
            {(() => {
              const ap = players.find((pp) => pp.physicalId === lucky.activeId);
              if (!ap) return null;
              return (
                <motion.div
                  key={ap.physicalId}
                  initial={{ scale: 0.9, opacity: 0.6 }}
                  animate={{ scale: 1.05, opacity: 1 }}
                  transition={{ duration: 0.1, ease: 'easeOut' }}
                  className="relative"
                >
                  <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[280px] h-[400px] bg-[#C5A059]/35 blur-[60px] rounded-full pointer-events-none -z-10" />
                  <MafiaCard
                    playerNumber={ap.physicalId}
                    playerName={ap.name}
                    role={null}
                    gender={ap.gender === 'FEMALE' ? 'FEMALE' : 'MALE'}
                    isFlipped={false}
                    flippable={false}
                    isAlive={true}
                    size="lg"
                    avatarUrl={ap.avatarUrl}
                    rankTier={ap.rankTier}
                    cosmetics={(ap as any).cosmetics}
                    className="shadow-[0_0_60px_rgba(197,160,89,0.6)] border-2 border-[#C5A059] rounded-2xl"
                  />
                </motion.div>
              );
            })()}
          </div>
        )}
        {step === 'lobby' && lucky?.phase === 'revealed' && (
          <div className="fixed inset-0 z-[300] flex flex-col items-center justify-center bg-black/85 backdrop-blur-md">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(197,160,89,0.25),transparent_60%)] pointer-events-none" />
            <motion.h2
              initial={{ opacity: 0, y: -30, scale: 0.8 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ type: 'spring', damping: 12, stiffness: 120 }}
              className="text-5xl font-black text-[#C5A059] mb-10 drop-shadow-[0_0_30px_rgba(197,160,89,0.6)]"
              style={{ fontFamily: 'Amiri, serif' }}
            >
              🎁 {lucky.winners.length > 1 ? 'الفائزون' : 'الفائز'} 🎁
            </motion.h2>
            <div className="flex flex-wrap items-center justify-center gap-10 px-8">
              {lucky.winners.map((id, idx) => {
                const wp = players.find((pp) => pp.physicalId === id);
                if (!wp) return null;
                return (
                  <motion.div
                    key={id}
                    initial={{ opacity: 0, scale: 0.3, rotateY: 90 }}
                    animate={{ opacity: 1, scale: 1, rotateY: 0 }}
                    transition={{ type: 'spring', damping: 14, stiffness: 120, delay: idx * 0.25 }}
                    className="relative"
                  >
                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[320px] h-[440px] bg-[#C5A059]/40 blur-[70px] rounded-full pointer-events-none -z-10" />
                    <MafiaCard
                      playerNumber={wp.physicalId}
                      playerName={wp.name}
                      role={null}
                      gender={wp.gender === 'FEMALE' ? 'FEMALE' : 'MALE'}
                      isFlipped={false}
                      flippable={false}
                      isAlive={true}
                      size="lg"
                      avatarUrl={wp.avatarUrl}
                      rankTier={wp.rankTier}
                      cosmetics={(wp as any).cosmetics}
                      className="shadow-[0_0_70px_rgba(197,160,89,0.7)] border-2 border-[#C5A059] rounded-2xl"
                    />
                  </motion.div>
                );
              })}
            </div>
          </div>
        )}

          {/* ══════════════════════════════════════════ */}
        {/* شاشة اللوبي                             */}
        {/* ══════════════════════════════════════════ */}
        {step === 'lobby' && phase === Phase.LOBBY && (
          <motion.div
            key="lobby-screen"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.8, ease: 'easeOut' }}
            className="w-full relative z-10 flex flex-col items-center"
            style={{ height: lobbyH }}
          >
            {/* 📐 الشبكة المحسوبة تملأ العرض كاملاً؛ الـQR والعدّاد شريطٌ سفليّ (قرار المالك 2026-09-12) */}
            <div className="w-full flex items-center justify-between border-b border-[#2a2a2a] pb-2 mb-4 shrink-0">
              <p className="text-[#555] text-sm tracking-[0.3em] uppercase">ACTIVE ROSTER</p>
              <p className="text-[#808080] text-xs font-mono tracking-widest uppercase">{gameName}</p>
            </div>

            <div className="flex-1 min-h-0 w-full flex items-center justify-center">
              {players.length > 0 ? (
                <RosterGrid
                  players={players.filter((p: any) => p.isAlive !== false).slice().reverse()}
                  reservedH={40 + 16 + 150 + 16}
                  render={(p: any, i: number, k: number) => {
                    // 🎁 تأثير سحب «اختيار رابح» أثناء الدوران: وهج على الكارد النشط، تعتيم الباقي
                    const luckySpin = lucky?.phase === 'spinning';
                    const luckyActive = luckySpin && lucky?.activeId === p.physicalId;
                    return (
                      <motion.div
                        key={p.physicalId}
                        initial={{ opacity: 0, scale: 0.9, y: 10 }}
                        animate={luckySpin ? {
                          opacity: luckyActive ? 1 : 0.25,
                          scale: luckyActive ? 1.15 : 0.9,
                          filter: luckyActive ? 'none' : 'blur(3px) grayscale(70%)',
                          y: 0,
                        } : { opacity: 1, scale: 1, y: 0, filter: 'none' }}
                        transition={luckySpin ? { duration: 0.12, ease: 'easeOut' } : { delay: i * 0.04 }}
                        style={{ zIndex: luckyActive ? 50 : 1 }}
                        className="relative"
                      >
                        {luckyActive && (
                          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[250px] h-[350px] bg-[#C5A059]/40 blur-[50px] rounded-full pointer-events-none -z-10" />
                        )}
                        <CardZoom k={k}>
                          <MafiaCard
                            playerNumber={p.physicalId}
                            playerName={p.name}
                            role={null}
                            gender={p.gender === 'FEMALE' ? 'FEMALE' : 'MALE'}
                            isFlipped={false}
                            flippable={false}
                            showVoting={false}
                            isAlive={p.isAlive !== false}
                            size="lg"
                            avatarUrl={p.avatarUrl}
                            rankTier={p.rankTier}
                            cosmetics={(p as any).cosmetics}
                            className={luckyActive ? 'shadow-[0_0_50px_rgba(197,160,89,0.6)] border-2 border-[#C5A059] rounded-2xl' : ''}
                          />
                          {/* نقاط العقوبات */}
                          {(p.penalties || 0) > 0 && (
                            <div className="absolute bottom-1 left-1/2 -translate-x-1/2 flex gap-1 bg-black/70 px-2 py-1 rounded-full border border-red-500/30 backdrop-blur-sm">
                              {Array.from({ length: displayMaxPenalties }).map((_, idx) => (
                                <span key={idx} className={`w-2 h-2 rounded-full ${idx < (p.penalties || 0) ? 'bg-red-500 shadow-[0_0_6px_#ef4444] animate-pulse' : 'bg-zinc-700'}`} />
                              ))}
                            </div>
                          )}
                        </CardZoom>
                      </motion.div>
                    );
                  }}
                />
              ) : (
                <div className="flex flex-col items-center justify-center p-16 noir-card border-dashed">
                  <p className="text-[#333] font-mono italic tracking-[0.2em] uppercase">AWAITING AGENT CONNECTIONS...</p>
                </div>
              )}
            </div>

            {/* ── الشريط السفليّ: الشعار · QR + الكود · العدّاد ── */}
            <div className="w-full h-[150px] shrink-0 mt-4 flex items-center justify-between gap-6 noir-card px-8 border-[#8A0303]/25 relative">
              <div className="absolute top-0 left-0 w-4 h-4 border-t-2 border-l-2 border-[#8A0303] animate-pulse" />
              <div className="absolute top-0 right-0 w-4 h-4 border-t-2 border-r-2 border-[#8A0303] animate-pulse" />
              <div className="absolute bottom-0 left-0 w-4 h-4 border-b-2 border-l-2 border-[#8A0303] animate-pulse" />
              <div className="absolute bottom-0 right-0 w-4 h-4 border-b-2 border-r-2 border-[#8A0303] animate-pulse" />
              <div className="flex items-center gap-4">
                <Image src="/mafia_logo.png" alt="Mafia Club Logo" width={72} height={72} className="select-none w-[72px] h-[72px] drop-shadow-[0_0_20px_rgba(138,3,3,0.3)]" priority />
                <h1 className="flex flex-col items-start leading-none">
                  <span className="block text-4xl font-black tracking-tight text-[#C5A059]" style={{ fontFamily: 'Amiri, serif', textShadow: '0 0 20px rgba(138,3,3,0.4)' }}>MAFIA</span>
                  <span className="flex justify-between w-full text-base font-light text-[#8A0303]" dir="ltr" style={{ fontFamily: 'Amiri, serif' }}>{'CLUB'.split('').map((l, i) => <span key={i}>{l}</span>)}</span>
                </h1>
              </div>
              <div className="flex items-center gap-6">
                <div className="bg-white p-1.5 grayscale contrast-125"><div style={{ zoom: 0.48 } as any}><QRDisplay url={joinUrl} /></div></div>
                <div className="flex flex-col items-start">
                  <p className="text-[#808080] text-xs font-mono tracking-widest uppercase">SCAN TO ENTER</p>
                  {roomCode && roomCode !== '------' && (
                    <p className="text-[#C5A059] text-5xl font-black mt-1 tracking-[0.25em]" style={{ fontFamily: 'monospace' }}>{roomCode}</p>
                  )}
                </div>
              </div>
              <div className="text-center font-mono">
                <p className="text-[#555] text-xs mb-1 tracking-[0.3em] uppercase">AGENTS REGISTERED</p>
                <div className="flex items-baseline justify-center gap-2">
                  <span className="text-5xl font-black text-[#C5A059]">{playerCount}</span>
                  <span className="text-2xl text-[#333]">/</span>
                  <span className="text-2xl text-[#555]">{maxPlayers}</span>
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {/* ══════════════════════════════════════════ */}
        {/* مرحلة توزيع الأدوار (ROLE_GENERATION)    */}
        {/* ══════════════════════════════════════════ */}
        {step === 'lobby' && (phase === Phase.ROLE_GENERATION || phase === Phase.ROLE_BINDING) && (
          <motion.div
            key="role-gen-screen"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            className="w-full relative z-10 flex flex-col items-center"
            style={{ height: lobbyH }}
          >



            {/* رسالة الانتظار — أعلى الكروت */}
            <motion.div
              animate={{ opacity: [0.5, 1, 0.5] }}
              transition={{ duration: 2, repeat: Infinity }}
              className="text-center border-b border-[#2a2a2a]/40 pb-3 mb-4 w-full max-w-3xl shrink-0"
            >
              <h2 className="text-4xl font-black text-[#C5A059] tracking-widest uppercase mb-1" style={{ fontFamily: 'Amiri, serif', textShadow: '0 0 15px rgba(197,160,89,0.3)' }}>في انتظار بدء اللعبة</h2>
              <p className="text-[#808080] font-mono tracking-[0.4em] text-sm uppercase">AWAITING OPERATION COMMENCEMENT...</p>
            </motion.div>

            {/* 📐 شبكة محسوبة تملأ الشاشة بلا كرتٍ وحيدٍ في صفّ (قرار المالك 2026-09-12) */}
            <div className="flex-1 min-h-0 w-full flex items-center justify-center">
              <RosterGrid
                players={players.filter((p: any) => p.isAlive !== false).slice().reverse()}
                reservedH={110 + 16}
                render={(p: any, i: number, k: number) => (
                  <motion.div
                    key={p.physicalId}
                    initial={{ opacity: 0, scale: 0.9, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    transition={{ delay: i * 0.04 }}
                    className="relative"
                  >
                    <CardZoom k={k}>
                      <MafiaCard
                        playerNumber={p.physicalId}
                        playerName={p.name}
                        role={null}
                        gender={p.gender === 'FEMALE' ? 'FEMALE' : 'MALE'}
                        isFlipped={false}
                        flippable={false}
                        showVoting={false}
                        isAlive={p.isAlive !== false}
                        size="lg"
                        avatarUrl={p.avatarUrl}
                        rankTier={p.rankTier}
                        cosmetics={(p as any).cosmetics}
                      />
                      {(p.penalties || 0) > 0 && (
                        <div className="absolute bottom-1 left-1/2 -translate-x-1/2 flex gap-1 bg-black/70 px-2 py-1 rounded-full border border-red-500/30 backdrop-blur-sm">
                          {Array.from({ length: displayMaxPenalties }).map((_, idx) => (
                            <span key={idx} className={`w-2 h-2 rounded-full ${idx < (p.penalties || 0) ? 'bg-red-500 shadow-[0_0_6px_#ef4444] animate-pulse' : 'bg-zinc-700'}`} />
                          ))}
                        </div>
                      )}
                    </CardZoom>
                  </motion.div>
                )}
              />
            </div>
          </motion.div>
        )}

        {/* ═══ النهار ═══ */}
        {step === 'lobby' && phase.startsWith('DAY_') && (
          <DisplayDayView key="day-view" roomId={currentRoomId} players={players} initialDiscussionState={discussionState} teamCounts={teamCounts} />
        )}

        {/* ═══ الليل — «المدينة تنام» ═══ */}
        {step === 'lobby' && phase === Phase.NIGHT && (
          <motion.div key="night" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="relative z-10 w-full" style={{ height: 'calc(100dvh - 48px - 56px)' }}>
            <NightScene stepType={nightStepType} oneNight={oneNight} abilities={nightAbilities} beats={nightBeats} />
          </motion.div>
        )}

        {/* 🔥 تركيبٌ مخفيّ للطبقة التالية (خطّة الإحماء): الليل أثناء النهار، والصباح أثناء الليل — تُحسب الخطوط والقياسات مسبقاً */}
        {step === 'lobby' && phase.startsWith('DAY_') && (
          <div key="night-prewarm" aria-hidden className="absolute inset-0 pointer-events-none" style={{ visibility: 'hidden', zIndex: -1 }}><NightScene stepType={null} oneNight={false} abilities={[]} beats={[]} /></div>
        )}
        {step === 'lobby' && phase === Phase.NIGHT && (
          <div key="morning-prewarm" aria-hidden className="absolute inset-0 pointer-events-none" style={{ visibility: 'hidden', zIndex: -1 }}><MorningReport events={[]} current={null} players={players} teamCounts={teamCounts} /></div>
        )}

        {/* ═══ الصباح — «تقرير الفجر» ═══ */}
        {step === 'lobby' && phase === Phase.MORNING_RECAP && (
          <motion.div key="morning" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="relative z-10 w-full" style={{ height: 'calc(100dvh - 48px - 56px)' }}>
            <MorningReport events={morningEvents} current={animation} players={players} teamCounts={teamCounts} />
          </motion.div>
        )}

        {/* ═══ نهاية اللعبة ═══ */}
        {/* ═══ 🥁 شاشة تشويق الفوز — تعمل 5 ثوانٍ مع صوت الفريق الفائز قبل كشف الكروت ═══ */}
        {phase === Phase.GAME_OVER && winner && !revealWinner && (() => {
          const wm = winner === 'MAFIA'
            ? { emoji: '🩸', color: '#8A0303', glow: 'rgba(138,3,3,0.35)', label: 'المافيا' }
            : winner === 'ASSASSIN'
            ? { emoji: '🔪', color: '#DC143C', glow: 'rgba(220,20,60,0.35)', label: 'السفّاح' }
            : winner === 'JESTER'
            ? { emoji: '🤡', color: '#f59e0b', glow: 'rgba(245,158,11,0.35)', label: 'المهرّج' }
            : { emoji: '⚖️', color: '#C5A059', glow: 'rgba(197,160,89,0.3)', label: 'المدينة' };
          return (
            <motion.div
              key="winner-buildup"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-30 flex flex-col items-center justify-center overflow-hidden"
              style={{ background: `radial-gradient(ellipse at center, ${wm.glow} 0%, rgba(0,0,0,0.92) 70%)` }}
            >
              {/* نبضات توهج متتالية */}
              <motion.div
                className="absolute inset-0 pointer-events-none"
                style={{ background: `radial-gradient(circle at center, ${wm.glow} 0%, transparent 60%)` }}
                animate={{ opacity: [0.2, 0.9, 0.2], scale: [0.9, 1.1, 0.9] }}
                transition={{ duration: 1.25, repeat: Infinity, ease: 'easeInOut' }}
              />
              <motion.div
                className="text-[10rem] md:text-[14rem] leading-none drop-shadow-[0_0_60px_var(--g)]"
                style={{ ['--g' as any]: wm.glow }}
                animate={{ scale: [0.85, 1.12, 0.95, 1.05], rotate: [0, -4, 4, 0] }}
                transition={{ duration: 1.25, repeat: Infinity, ease: 'easeInOut' }}
              >
                {wm.emoji}
              </motion.div>
              <motion.p
                className="mt-4 font-black tracking-[0.4em] text-2xl md:text-4xl"
                style={{ color: wm.color, fontFamily: 'Amiri, serif' }}
                animate={{ opacity: [0.5, 1, 0.5] }}
                transition={{ duration: 1, repeat: Infinity }}
              >
                النتيجة قادمة…
              </motion.p>
              {/* شريط تقدّم 5 ثوانٍ */}
              <div className="mt-8 w-64 h-1.5 rounded-full bg-white/10 overflow-hidden">
                <motion.div className="h-full rounded-full" style={{ background: wm.color }}
                  initial={{ width: '0%' }} animate={{ width: '100%' }} transition={{ duration: 5, ease: 'linear' }} />
              </div>
            </motion.div>
          );
        })()}

        {phase === Phase.GAME_OVER && revealWinner && prophecyReveal && <ProphecyRevealPanel rv={prophecyReveal.rv} ledger={prophecyReveal.ledger} players={players} />}
        {phase === Phase.GAME_OVER && winner && revealWinner && (() => {
          const isJesterWin = winner === 'JESTER';
          const isAssassinWin = winner === 'ASSASSIN';
          // تصفية الفريق الفائز
          let winningTeamPlayers;
          if (isJesterWin) {
            // فوز المهرج: عرض المهرج فقط
            winningTeamPlayers = players.filter((p: any) => p.role === 'JESTER');
          } else if (isAssassinWin) {
            // 🔪 فوز السفّاح: عرض السفّاح فقط
            winningTeamPlayers = players.filter((p: any) => p.role === 'ASSASSIN');
          } else {
            winningTeamPlayers = players.filter((p: any) => {
              const roleStr = p.role || null;
              if (!roleStr) return false;
              const playerIsMafia = isMafiaRole(roleStr as Role);
              return winner === 'MAFIA' ? playerIsMafia : !playerIsMafia;
            });
          }
          // ترتيب: الأحياء أولاً ثم الأموات
          const sorted = [...winningTeamPlayers].sort((a, b) => (b.isAlive ? 1 : 0) - (a.isAlive ? 1 : 0));
          const isMafiaWin = winner === 'MAFIA';

          return (
            <motion.div key="gameover" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.2 }} className="text-center relative z-10 w-full max-w-6xl">
              
              {/* ═══ أنيميشن Lottie خلفي — ملء الشاشة ═══ */}
              <div className="fixed inset-0 z-0 pointer-events-none flex items-center justify-center" style={{ mixBlendMode: 'screen' }}>
                {isMafiaWin ? (
                  <dotlottie-player
                    src="/animations/fireworks.lottie"
                    autoplay
                    loop
                    speed="0.8"
                    background="transparent"
                    style={{ width: '100%', height: '100%', opacity: 0.4 }}
                  />
                ) : (
                  <dotlottie-player
                    src="/animations/fireworks.lottie"
                    autoplay
                    loop
                    speed="1"
                    background="transparent"
                    style={{ width: '100%', height: '100%', opacity: 0.5 }}
                  />
                )}
              </div>

              <div className="relative overflow-hidden p-6 md:p-12">
                {/* توهج خلفي سينمائي */}
                <motion.div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    background: isMafiaWin
                      ? 'radial-gradient(ellipse at center, rgba(255,255,255,0.07) 0%, transparent 70%)'
                      : isJesterWin
                      ? 'radial-gradient(ellipse at center, rgba(245,158,11,0.2) 0%, transparent 70%)'
                      : 'radial-gradient(ellipse at center, rgba(197,160,89,0.15) 0%, transparent 70%)',
                  }}
                  animate={{ opacity: [0.4, 1, 0.4] }}
                  transition={{ duration: 3, repeat: Infinity }}
                />

                {/* أنيميشن منصة التتويج — Prize Podium */}
                <div className="flex justify-center mb-2 relative z-10" style={{ mixBlendMode: 'screen' }}>
                  <dotlottie-player
                    src="/animations/prize-podium.lottie"
                    autoplay
                    loop
                    background="transparent"
                    style={{ width: '220px', height: '220px' }}
                  />
                </div>

                {/* عنوان الفائز */}
                <motion.h1
                  className="text-4xl md:text-7xl font-black uppercase tracking-tighter mb-2 relative z-10"
                  style={{
                    fontFamily: 'Amiri, serif',
                    color: isMafiaWin ? '#8A0303' : isAssassinWin ? '#9333ea' : isJesterWin ? '#f59e0b' : '#C5A059',
                    textShadow: isMafiaWin
                      ? '0 0 60px rgba(138,3,3,0.6), 0 0 120px rgba(138,3,3,0.3)'
                      : isAssassinWin
                      ? '0 0 60px rgba(147,51,234,0.6), 0 0 120px rgba(147,51,234,0.3)'
                      : isJesterWin
                      ? '0 0 60px rgba(245,158,11,0.6), 0 0 120px rgba(245,158,11,0.3)'
                      : '0 0 60px rgba(197,160,89,0.4), 0 0 120px rgba(197,160,89,0.2)',
                  }}
                  initial={{ opacity: 0, y: 30, scale: 0.8 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ delay: 0.5, duration: 1, type: 'spring', damping: 10 }}
                >
                  {isMafiaWin ? 'انتصار المافيا' : isAssassinWin ? '🔪 انتصار السفاح!' : isJesterWin ? '🤡 فوز المهرج!' : 'تطهير المدينة'}
                </motion.h1>
                <motion.p
                  className="text-[#808080] font-mono mb-8 tracking-[0.4em] uppercase text-sm relative z-10"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.8 }}
                >
                  {isMafiaWin ? 'THE FAMILY PREVAILS' : isAssassinWin ? 'CONTRACTS FULFILLED' : isJesterWin ? 'THE JESTER WINS' : 'JUSTICE HAS BEEN SERVED'}
                </motion.p>

                {/* شبكة كروت الفريق الفائز — الحي ملوّن والميت رمادي */}
                <div className="flex flex-wrap justify-center gap-4 md:gap-6 relative z-10">
                  {sorted.map((p: any, i: number) => (
                    <motion.div
                      key={p.physicalId}
                      initial={{ opacity: 0, y: 40, scale: 0.8 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ delay: 1.2 + (i * 0.15), duration: 0.5, type: 'spring', damping: 12 }}
                      style={p.isAlive ? {} : { filter: 'grayscale(100%) brightness(0.5)', opacity: 0.6 }}
                    className="relative"
                    >
                      <MafiaCard
                        playerNumber={p.physicalId}
                        playerName={p.name}
                        role={p.role}
                        isFlipped={true}
                        flippable={false}
                        isAlive={p.isAlive}
                        size="fluid"
                        className="w-40 h-[14rem] md:w-52 md:h-[18rem] lg:w-60 lg:h-[20rem]"
                        avatarUrl={p.avatarUrl}
                        rankTier={p.rankTier}
                        cosmetics={(p as any).cosmetics}
                      />
                    {!p.isAlive && (p as any)?.cosmetics?.elimination?.config?.showInRecap && (
                      <EliminationFx config={(p as any).cosmetics.elimination.config} />
                    )}
                    </motion.div>
                  ))}
                </div>
              </div>
            </motion.div>
          );
        })()}

        {/* ═══ إعادة عرض نتيجة لعبة سابقة (Replay Overlay) ═══ */}
        {replayData && (() => {
          const isMafiaWin = replayData.winner === 'MAFIA';
          const replayPlayers = (replayData.players || []);
          // تصفية الفريق الفائز فقط — نفس منطق GAME_OVER
          const winningTeamPlayers = replayPlayers.filter((p: any) => {
            const roleStr = p.role || null;
            if (!roleStr) return false;
            const playerIsMafia = isMafiaRole(roleStr as Role);
            return isMafiaWin ? playerIsMafia : !playerIsMafia;
          });
          // فرز: الأحياء أولاً
          const sorted = [...winningTeamPlayers].sort((a: any, b: any) => (b.survivedToEnd ? 1 : 0) - (a.survivedToEnd ? 1 : 0));

          return (
            <motion.div
              key="replay-overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[100] bg-black/95 flex flex-col items-center justify-center p-8"
            >
              {/* شريط علوي */}
              <div className="absolute top-4 left-0 right-0 flex items-center justify-center gap-3">
                <span className="text-[#555] font-mono text-xs uppercase tracking-[0.3em] bg-[#111] border border-[#2a2a2a] px-4 py-1.5 rounded">
                  📁 MATCH #{replayData.matchId} REPLAY
                </span>
              </div>

              {/* عنوان الفائز */}
              <motion.h1
                className="text-4xl md:text-6xl font-black uppercase tracking-tight mb-2"
                style={{
                  fontFamily: 'Amiri, serif',
                  color: isMafiaWin ? '#8A0303' : '#C5A059',
                  textShadow: isMafiaWin
                    ? '0 0 40px rgba(138,3,3,0.5)'
                    : '0 0 40px rgba(197,160,89,0.4)',
                }}
                initial={{ y: 30, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{ delay: 0.3 }}
              >
                {isMafiaWin ? 'انتصار المافيا' : replayData.winner === 'ASSASSIN' ? 'انتصار السفاح' : replayData.winner === 'JESTER' ? 'فوز المهرج' : 'تطهير المدينة'}
              </motion.h1>
              <motion.p
                className="text-[#808080] font-mono mb-8 tracking-[0.3em] uppercase text-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.5 }}
              >
                {replayData.gameName || 'MATCH'} • {replayData.durationFormatted || '--:--'}
              </motion.p>

              {/* شبكة كروت اللاعبين */}
              <div className="flex flex-wrap justify-center gap-4 md:gap-6 max-w-6xl">
                {sorted.map((p: any, i: number) => (
                  <motion.div
                    key={p.physicalId}
                    initial={{ opacity: 0, y: 30, scale: 0.8 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{ delay: 0.8 + (i * 0.1), duration: 0.4, type: 'spring', damping: 12 }}
                    style={p.survivedToEnd ? {} : { filter: 'grayscale(100%) brightness(0.5)', opacity: 0.6 }}
                    className="relative"
                  >
                    <MafiaCard
                      playerNumber={p.physicalId}
                      playerName={p.playerName}
                      role={p.role}
                      isFlipped={true}
                      flippable={false}
                      isAlive={p.survivedToEnd}
                      size="fluid"
                      className="w-32 h-[11rem] md:w-44 md:h-[15rem] lg:w-52 lg:h-[18rem]"
                    />
                    {!p.survivedToEnd && (p as any)?.cosmetics?.elimination?.config?.showInRecap && (
                      <EliminationFx config={(p as any).cosmetics.elimination.config} />
                    )}
                  </motion.div>
                ))}
              </div>
            </motion.div>
          );
        })()}

      </AnimatePresence>
        </FitToScreen>

      {/* ═══ Overlay كشف دور اللاعب المُقصى إدارياً ═══ */}
      <AnimatePresence>
        {adminReveal && (
          <motion.div
            className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black/95"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            {/* خلفية ذهبيّة خافتة (لا أحمر — قرار المالك 2026-09-12) */}
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(197,160,89,0.16)_0%,transparent_70%)]" />

            <motion.div
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', duration: 0.7, bounce: 0.3 }}
              className="relative z-10 mb-8"
            >
              <MafiaCard
                playerNumber={adminReveal.physicalId}
                playerName={adminReveal.playerName}
                role={adminReveal.role}
                isFlipped={adminRevealFlipped}
                flippable={false}
                isAlive={true}
                size="fluid"
                className="w-52 h-[18rem] md:w-72 md:h-[24rem] lg:w-80 lg:h-[28rem]"
                avatarUrl={players.find(p => p.physicalId === adminReveal.physicalId)?.avatarUrl}
                rankTier={players.find(p => p.physicalId === adminReveal.physicalId)?.rankTier}
                cosmetics={(players.find(p => p.physicalId === adminReveal.physicalId) as any)?.cosmetics}
              />
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.6 }}
              className="relative z-10 text-center"
            >
              <h2 className="text-4xl md:text-6xl font-black text-[#8A0303] mb-3" style={{ fontFamily: 'Amiri, serif' }}>
                إقصاء إداري
              </h2>
              <p className="text-[#808080] text-sm md:text-base font-mono uppercase tracking-[0.3em]">
                ADMIN ELIMINATION — IDENTITY REVEALED
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ═══ 📢 إعلانُ الليدر (D4) ═══ */}
      <AnimatePresence>
        {notice && (
          <motion.div
            key={`notice-${notice.text}`}
            initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.4 }}
            className="fixed top-24 left-0 right-0 z-[290] flex justify-center pointer-events-none"
          >
            <div className="noir-card bg-black/85 backdrop-blur-md px-8 py-4"
              style={{ borderColor: notice.kind === 'warn' ? 'rgba(229,72,77,.5)' : 'rgba(197,160,89,.45)' }}>
              <p className="text-2xl font-black text-center"
                style={{ fontFamily: 'Amiri, serif', color: notice.kind === 'warn' ? '#ff8d90' : '#C5A059' }}>
                {notice.text}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ═══ ⏱️ الجولة القادمة (D2) ═══ */}
      <AnimatePresence>
        {nextGameLeft > 0 && (phase === Phase.LOBBY || phase === Phase.GAME_OVER) && (
          <motion.div
            key="next-game"
            initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }}
            className="fixed bottom-8 left-8 z-[200] pointer-events-none"
          >
            <div className="noir-card bg-black/80 backdrop-blur-md px-6 py-3 border-[#C5A059]/30">
              <p className="text-[#555] text-[9px] font-mono tracking-[0.3em] uppercase mb-1">NEXT GAME</p>
              <p className="text-[#C5A059] text-3xl font-black tabular-nums" style={{ fontFamily: 'monospace' }}>
                {String(Math.floor(nextGameLeft / 60)).padStart(2, '0')}:{String(nextGameLeft % 60).padStart(2, '0')}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ═══ 🚶 لافتة الواصل متأخّراً ═══ */}
      {/* طبقة بمستوى الصفحة (درس القرعة): تظهر في كلّ الأطوار لا داخل فرع طور */}
      <AnimatePresence>
        {lateArrival && (
          <motion.div
            key={`late-${lateArrival.seat}-${lateArrival.firstName}`}
            initial={{ opacity: 0, y: -24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -24 }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
            className="fixed top-8 left-0 right-0 z-[295] flex justify-center pointer-events-none"
          >
            <div className="noir-card border-[#a78bfa]/40 bg-black/85 backdrop-blur-md px-8 py-3 flex items-center gap-5">
              <span className="text-3xl opacity-90">🚶</span>
              <div className="text-center leading-tight">
                <p className="text-[#cbbcff] text-2xl font-black" style={{ fontFamily: 'Amiri, serif' }}>
                  {lateArrival.firstName}{lateArrival.seat > 0 ? ` — مقعدك رقم ${lateArrival.seat}` : ''}
                </p>
                <p className="text-[#6b5f8f] text-[10px] font-mono tracking-[0.3em] uppercase mt-0.5">NEXT GAME</p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ═══ 🪑 لافتة إعادة ترتيب المقاعد ═══ */}
      {/* شريط سفليّ خفيف: لا يكشف اسماً ولا رقماً ولا دوراً، ولا يحجب اللوحة */}
      <AnimatePresence>
        {seatsRemapNotice && (
          <motion.div
            key="seats-remapped"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
            className="fixed bottom-8 left-0 right-0 z-[200] flex justify-center pointer-events-none"
          >
            <div className="noir-card border-[#C5A059]/30 bg-black/80 backdrop-blur-md px-7 py-3 flex items-center gap-4">
              <span className="text-2xl opacity-80">🪑</span>
              <div className="text-center leading-tight">
                <p className="text-[#C5A059] text-xl font-black" style={{ fontFamily: 'Amiri, serif' }}>أُعيد ترتيب المقاعد</p>
                <p className="text-[#555] text-[9px] font-mono tracking-[0.35em] uppercase mt-0.5">SEATS REARRANGED</p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      </div>
      {/* 🔊 مصدر الصوت (نفس منطق البنجو): على شاشة الصوت إن كان صوتها مقفولاً، وعلى غيرها إن ما في شاشة صوت جاهزة */}
      {step === 'lobby' && soundPill && (
        <button type="button" disabled={soundClaiming} onClick={(e) => { e.stopPropagation(); claimSound(); }}
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[200] rounded-full border border-[#C5A059]/70 bg-[#0b0a08]/90 px-6 py-3 text-[20px] font-bold text-[#efe8da] shadow-[0_0_24px_rgba(197,160,89,0.25)] backdrop-blur disabled:opacity-60"
          style={{ fontFamily: 'Tajawal, system-ui, sans-serif' }} dir="rtl">
          {soundPill === 'unlock' ? '🔊 اضغط هون لتشغيل صوت اللعبة' : '🔊 الصوت من هاي الشاشة؟ اضغط هون'}
        </button>
      )}
    </div>
    </DisplayViewportProvider>
  );
}

// ══════════════════════════════════════════════════════
// 🎴 GameOverCard — كارد نهاية اللعبة مع أنيميشن تلقائي + صوت
// ══════════════════════════════════════════════════════
function GameOverCard({ player, role, isMafia, flipDelay, isAlive }: {
  player: any;
  role: string | null;
  isMafia: boolean;
  flipDelay: number;
  isAlive: boolean;
}) {
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setFlipped(true);
      // 🔊 لا صوتَ هنا: الشاشة لا تعزف من تلقائها — كان النداء يعود بصمتٍ أصلاً.
      //    صوتُ الكشف يُعزف عند الموجّه (playEliminationSound) ويصل مرآةً.
    }, flipDelay * 1000);
    return () => clearTimeout(timer);
  }, [flipDelay, role, isMafia]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: flipDelay * 0.3, duration: 0.4 }}
    >
      <MafiaCard
        playerNumber={player.physicalId}
        playerName={player.name}
        role={role}
        isFlipped={flipped}
        flippable={false}
        isAlive={isAlive}
        size="fluid"
        className="w-40 h-[14rem] md:w-52 md:h-[18rem] lg:w-60 lg:h-[20rem]"
        avatarUrl={player.avatarUrl}
        rankTier={player.rankTier}
      />
    </motion.div>
  );
}

// ══════════════════════════════════════════════════════
// 📐 شبكة الكروت المحسوبة — اللوبي والتوزيع (وتُعاد في النهار بالمنطق نفسه)
// ══════════════════════════════════════════════════════
function RosterGrid({ players, reservedH, render }: { players: any[]; reservedH: number; render: (p: any, i: number, k: number) => React.ReactNode }) {
  const vp = useDisplayViewport();
  const grid = computeCardGrid(players.length, vp.availW, Math.max(200, vp.availH - reservedH), { gap: 18, maxK: 1.8 });
  return (
    <GridRows items={players} grid={grid} render={(p, i) => render(p, i, grid.k)} />
  );
}

// ══════════════════════════════════════════════════════
// 📱 QR Code (تحميل ديناميكي)
// ══════════════════════════════════════════════════════
function QRDisplay({ url }: { url: string }) {
  const [QRComponent, setQRComponent] = useState<any>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    import('qrcode.react')
      .then(mod => setQRComponent(() => mod.QRCodeSVG || mod.default))
      .catch(() => setFailed(true));
  }, []);

  // 🔴 مربّعٌ رماديّ مكتوبٌ فيه «QR» لا يقول شيئاً: من في القاعة لا يعرف
  //    أيُصبر أم يكتب العنوان بيده. فإن سقطت المكتبة نعرض العنوان نفسه
  //    كبيراً مقروءاً — الوجهةُ هي المقصد، والرمزُ مجرّد اختصارٍ إليها.
  if (failed || !url) {
    return (
      <div className="w-[250px] h-[250px] rounded flex flex-col items-center justify-center text-center px-3"
        style={{ background: '#ffffff', color: '#111' }}>
        <div className="text-[11px] font-bold mb-2 text-[#8A0303]">افتح من المتصفّح</div>
        <div className="text-[13px] font-mono leading-tight break-all">{url || '—'}</div>
      </div>
    );
  }

  if (!QRComponent) {
    return <div className="w-[250px] h-[250px] bg-white/10 rounded animate-pulse" />;
  }

  return <QRComponent value={url} size={250} bgColor="#ffffff" fgColor="#000000" level="M" />;
}

export default function DisplayPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-black flex items-center justify-center text-white">جاري التحميل...</div>}>
      <DisplayPageContent />
    </Suspense>
  );
}

