'use client';

// ══════════════════════════════════════════════════════
// 🎛️ لوحة إدارة الليلة — الوصول · الخريطة · نبض الليلة
// ══════════════════════════════════════════════════════
// تجمع في مكانٍ واحد ما كان مبعثراً أو غائباً تماماً:
//   🚶 الوصول — الواصل المتأخّر كان يُرفض بصمت ولا يعلم به الليدر إطلاقاً.
//   🗺️ الخريطة — كلّ العروض شبكاتُ بطاقات مرتّبة بالرقم لا تُظهر التجاور
//      الحقيقيّ ولا التعارضات، فيعيد الليدر التوزيع بالتخمين.
//   🌙 الليلة — «أيّ لعبة جارية ومتى تبدأ القادمة» كان محسوباً في الخادم
//      ومحجوباً خلف حارس الحجز فلا يراه إلّا حاجزٌ في تطبيق اللاعب.
//
// القرارات المقفلة: ١ · ٥ (بلا سرّ في اللوبي) · ٦ · ٧ · ٨.
// ══════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import SeatMapRing, { type RingSeat } from '@/components/SeatMapRing';
import { usePhotoZone } from './PhotoZonePanel';
import { checkSeatConflicts } from '@/lib/seatConflicts';
import { computeRectLayout, type Sides, type Numbering, type RectDoor } from '@/lib/rectLayout';
import type { LiveSeat } from '@/components/SeatTemplate3DEditor';
import FixedLayer from '@/components/FixedLayer';

// 🏛️ القاعة الحقيقيّة — ثقيلةٌ (three.js) فلا تُحمَّل إلّا عند فتح تبويب الخريطة.
const Venue3D = dynamic(() => import('@/components/SeatTemplate3DEditor'), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center text-[12px] text-[#5f6779]"
      style={{ height: 340 }}>⏳ تُبنى القاعة…</div>
  ),
});

interface Spectator {
  physicalId: number;
  name: string;
  phone: string | null;
  playerId: number | null;
  joinedAt: number;
}

interface Props {
  roomId: string;
  gameState: any;
  emit: (event: string, data: any) => Promise<any>;
  on: (event: string, handler: (...args: any[]) => void) => (() => void);
}

const sinceLabel = (ts: number) => {
  const m = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (m < 1) return 'الآن';
  if (m < 60) return `منذ ${m} د`;
  return `منذ ${Math.floor(m / 60)} س`;
};

const mmss = (sec: number) =>
  `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.max(0, sec % 60)).padStart(2, '0')}`;

type Tab = 'arrivals' | 'map' | 'night';

export default function ArrivalsPanel({ roomId, gameState, emit, on, ctlOpen, onCtlClose }: Props & { ctlOpen?: boolean; onCtlClose?: () => void }) {
  // 🎛️ تحكّمٌ خارجيّ اختياريّ (القمرة تفتح اللوحة من «الأدوات» وتُخفي زرّها)
  const [openS, setOpenS] = useState(false);
  const open = ctlOpen ?? openS;
  const setOpen = (v: boolean | ((x: boolean) => boolean)) => {
    const nv = typeof v === 'function' ? v(open) : v;
    if (ctlOpen !== undefined) { if (!nv) onCtlClose?.(); } else setOpenS(nv);
  };
  const [tab, setTab] = useState<Tab>('arrivals');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<Array<{ physicalId: number; name: string; violations: string[] }>>([]);
  const [pulse, setPulse] = useState<any>(null);
  const [now, setNow] = useState(Date.now());
  const [preview, setPreview] = useState<null | {
    changes: Array<{ from: number; to: number; name: string }>;
    violationsBefore: number; violationsAfter: number;
    zone?: { segmentsBefore: number; segmentsAfter: number; labelAfter: string };
    companions?: { before: number; after: number };
  }>(null);
  // 🤝 أصحابٌ متلاصقون الآن (حين يعمل «الأصحاب لا يتلاصقون» في هذا المكان)
  const [compIssues, setCompIssues] = useState<Array<{ a: number; b: number; aName: string; bName: string; kindAr: string }>>([]);
  // 📸 تظليل الزاوية بلا تصوير على الخريطة
  const pz = usePhotoZone(gameState);
  const [pairPick, setPairPick] = useState<number[]>([]);

  // 📐 موضعُ اللوحة يُحسب من موقع الزرّ ويُقصّ داخل النافذة.
  // كانت موضوعةً بـ`inset-inline-start:0` وهي في واجهةٍ عربيّة تعني `right:0`،
  // فتمتدّ اللوحةُ يساراً من زرٍّ يقع أصلاً قرب الحافّة اليسرى وتخرج عن الشاشة
  // فتُقصّ. والآن: طبقةٌ مثبَّتة على النافذة عبر بوّابة إلى body — لا يقصّها
  // إطارٌ أب، ولا يقلبها اتّجاهُ الصفحة.
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const wideRef = useRef(false);
  const placePanel = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const margin = 12;
    // القاعةُ ثلاثيّة الأبعاد تحتاج مساحةً: ٣٨٠ بكسلاً تجعلها ثقبَ مفتاح.
    const width = Math.min(wideRef.current ? 900 : 380, window.innerWidth - margin * 2);
    // نبدأ من حافّة الزرّ اليسرى ثمّ نقصّ داخل النافذة من الجهتين
    let left = r.left;
    if (left + width > window.innerWidth - margin) left = window.innerWidth - margin - width;
    if (left < margin) left = margin;
    setPos({ top: r.bottom + 8, left, width });
  }, []);

  useEffect(() => {
    if (!open) return;
    placePanel();
    const onMove = () => placePanel();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, placePanel]);

  // عرضُ اللوحة يتّسع للخريطة ويضيق لغيرها — يُعاد القياس عند كلّ تبديل
  useEffect(() => {
    wideRef.current = tab === 'map';
    if (open) placePanel();
  }, [tab, open, placePanel]);

  // إغلاقٌ بالنقر خارجها أو بـEsc — لوحةٌ مثبَّتة تحتاج مخرجاً واضحاً
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-arrivals]') || t.closest('[data-arrivals-panel]')) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  // 👥 المتوقَّعون: حاجزون لم يجلسوا بعد. قرارُ «نبدأ أم ننتظر؟» كان يُتّخذ
  //    بالنظر إلى الباب لأنّ كونسول الليدر لا يجلب الحجوزات إطلاقاً.
  const [expected, setExpected] = useState<Array<{ name: string; playerId: number | null }> | null>(null);

  const spectators: Spectator[] = useMemo(
    () => (Array.isArray(gameState?.spectators) ? gameState.spectators : []),
    [gameState?.spectators],
  );
  const players: any[] = useMemo(() => gameState?.players || [], [gameState?.players]);
  const phase = gameState?.phase;
  const inRosterWindow = phase === 'LOBBY' || phase === 'ROLE_GENERATION' || phase === 'GAME_OVER';
  const canAdmitNow = (phase === 'ROLE_BINDING' || phase === 'ROLE_GENERATION') && !gameState?.rolesConfirmed;
  const maxPlayers = gameState?.config?.maxPlayers || 0;

  const flash = useCallback((m: string, ms = 5000) => {
    setToast(m);
    setTimeout(() => setToast(null), ms);
  }, []);

  useEffect(() => {
    if (!on) return;
    const offJoin = on('room:spectator-joined', (d: any) =>
      flash(`🚶 وصل ${d?.firstName || d?.name || 'لاعب'} — مقعد ${d?.physicalId || '—'}`, 6000));
    const offWarn = on('leader:seat-constraint-warning', (d: any) =>
      setWarnings(w => [{ physicalId: d.physicalId, name: d.name, violations: d.violations || [] }, ...w].slice(0, 5)));
    const offDoor = on('room:door-assigned', (d: any) =>
      flash(`🚪 الباب خصّص المقعد ${d?.seat} لـ${d?.name || ''}`, 6000));
    const offComp = on('leader:companion-issues', (d: any) =>
      setCompIssues(Array.isArray(d?.issues) ? d.issues : []));
    return () => { offJoin?.(); offWarn?.(); offDoor?.(); offComp?.(); };
  }, [on, flash]);

  // 🤝 عند الفتح وكلّما تغيّرت المقاعد (نقلٌ يدويّ لا يبثّ القائمة)
  const seatSig = useMemo(() => [...(gameState?.players || []), ...(gameState?.spectators || [])]
    .map((p: any) => `${p.playerId ?? p.phone ?? p.name}@${p.physicalId}`).sort().join(','), [gameState?.players, gameState?.spectators]);
  const emitRef = useRef(emit);
  emitRef.current = emit;
  useEffect(() => {
    if (!open || !roomId) return;
    emitRef.current('room:companion-issues', { roomId })
      .then((r: any) => setCompIssues(Array.isArray(r?.issues) ? r.issues : []))
      .catch(() => {});
  }, [open, roomId, seatSig]);

  // ⏱️ تكّةٌ واحدة للعدّاد — تعمل فقط واللوحة مفتوحة على تبويب الليلة
  useEffect(() => {
    if (!open || tab !== 'night') return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [open, tab]);

  const loadPulse = useCallback(async () => {
    if (!gameState?.activityId) return;
    try {
      const res = await emit('staff:activity-pulse', { activityId: gameState.activityId });
      setPulse(res?.pulse || null);
    } catch { /* غير حاجب */ }
  }, [emit, gameState?.activityId]);

  const loadExpected = useCallback(async () => {
    if (!gameState?.activityId) return;
    try {
      const base = process.env.NEXT_PUBLIC_API_URL || '';
      const tok = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      const r = await fetch(`${base}/api/reservations/attendance/${gameState.activityId}`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (!r.ok) return;
      const data = await r.json();
      const rows: any[] = data?.rows || data?.reservations || data?.players || [];
      const seatedIds = new Set(players.map((p: any) => p.playerId).filter(Boolean));
      const seatedNames = new Set(players.map((p: any) => String(p.name || '').trim()));
      const waitingIds = new Set(spectators.map(sp => sp.playerId).filter(Boolean));
      setExpected(rows
        .filter((x: any) => (x.status ?? 'confirmed') === 'confirmed')
        .filter((x: any) => {
          const nm = String(x.pName || x.contactName || '').trim();
          if (x.playerId && (seatedIds.has(x.playerId) || waitingIds.has(x.playerId))) return false;
          return !seatedNames.has(nm);
        })
        .map((x: any) => ({ name: x.pName || x.contactName || '—', playerId: x.playerId ?? null })));
    } catch { /* غير حاجب */ }
  }, [gameState?.activityId, players, spectators]);

  useEffect(() => {
    if (!open || tab !== 'night') return;
    void loadPulse();
    void loadExpected();
  }, [open, tab, loadPulse, loadExpected]);

  // ── 🗺️ الخريطة + التعارضات ──
  const ringSeats: RingSeat[] = useMemo(() => {
    const out: RingSeat[] = [];
    const byId = new Map(players.map(p => [p.physicalId, p]));
    const specs = new Map(spectators.map(sp => [sp.physicalId, sp.name]));
    const pins = new Map((gameState?.pinnedSeats || []).map((p: any) => [Number(p.seatNumber), p.playerName]));
    for (let i = 1; i <= maxPlayers; i++) {
      const p = byId.get(i);
      if (p) {
        out.push({
          seat: i, name: p.name,
          state: p.seatHeld ? 'held' : p.frozen ? 'frozen' : p.isAlive === false ? 'dead' : 'occupied',
          isSpeaking: gameState?.discussionState?.currentSpeakerId === i,
        });
      } else if (specs.has(i)) out.push({ seat: i, name: specs.get(i), state: 'spectator' });
      else if (pins.has(i)) out.push({ seat: i, name: (pins.get(i) as string) || '📌', state: 'pinned' });
      else out.push({ seat: i, state: 'empty' });
    }
    return out;
  }, [players, spectators, maxPlayers, gameState?.pinnedSeats, gameState?.discussionState]);

  // ── 🏛️ تخطيطُ القاعة الهندسيّ ──
  // القالبُ يعرف أضلاعَ الغرفة وترقيمَها وأبوابَها؛ حالةُ الغرفة تحمله منذ
  // إضافتنا له، والغرفُ الأقدم تُشفى بنداءٍ واحد عند أوّل فتحٍ للخريطة.
  const [layout, setLayout] = useState<null | {
    shape: string; sides: Sides; numbering: Numbering; doors: RectDoor[]; totalSeats: number;
  }>(gameState?.seatLayout || null);
  const [layoutTried, setLayoutTried] = useState(false);

  useEffect(() => { if (gameState?.seatLayout) setLayout(gameState.seatLayout); }, [gameState?.seatLayout]);

  useEffect(() => {
    if (tab !== 'map' || layout || layoutTried || !roomId) return;
    setLayoutTried(true);
    emit('room:get-seat-layout', { roomId })
      .then((r: any) => { if (r?.success && r.seatLayout) setLayout(r.seatLayout); })
      .catch(() => {});
  }, [tab, layout, layoutTried, roomId, emit]);

  const rect = useMemo(() => {
    if (!layout || layout.shape !== 'rectangle' || !layout.sides) return null;
    try {
      return computeRectLayout(layout.sides, layout.numbering || { start: null, direction: 'cw' }, layout.doors || []);
    } catch { return null; }
  }, [layout]);

  // تعارضاتُ الجوار المباشر — تُحسب محلّيّاً بالدالّة النقيّة الموجودة
  const conflicts: Array<[number, number]> = useMemo(() => {
    const out: Array<[number, number]> = [];
    if (!maxPlayers) return out;
    for (const p of players) {
      const right = p.physicalId === maxPlayers ? 1 : p.physicalId + 1;
      const nb = players.find(x => x.physicalId === right);
      if (!nb) continue;
      try {
        // نسأل: لو ثُبّت الجارُ في مقعده والطرفُ الآخر شاغلٌ للمقعد المجاور — أثمّة تعارض؟
        const occupied = new Map<number, any>();
        occupied.set(p.physicalId, { playerId: p.playerId, phone: p.phone, playerName: p.name });
        const msgs = checkSeatConflicts({
          targetSeat: right,
          cand: { playerId: nb.playerId, phone: nb.phone, name: nb.name, gender: nb.gender, genderConstraint: nb.genderConstraint },
          occupiedBySeat: occupied,
          players: players as any,
          blockedPairs: [],
          total: maxPlayers,
        });
        if (msgs.length > 0) out.push([p.physicalId, right]);
      } catch { /* الدالّة اختياريّة — الخريطة تبقى تعمل */ }
    }
    return out;
  }, [players, maxPlayers]);

  // ── 🪑 طبقةُ الإشغال الحيّ فوق القالب ──
  // القالبُ يقول «لمن يُفترض أن يكون المقعد»، وهذه تقول «من يجلس فيه الآن».
  // أثناء الفعاليّة الثانيةُ هي الحقيقة.
  const occupancy = useMemo(() => {
    const out: Record<number, LiveSeat> = {};
    for (const p of players) {
      out[p.physicalId] = {
        name: p.name,
        kind: p.seatHeld ? 'held' : 'player',
        isAlive: p.isAlive !== false,
      };
    }
    for (const sp of spectators) {
      if (sp.physicalId > 0 && !out[sp.physicalId]) out[sp.physicalId] = { name: sp.name, kind: 'spectator' };
    }
    for (const [a, b] of conflicts) {
      if (out[a]) out[a].conflict = true;
      if (out[b]) out[b].conflict = true;
    }
    for (const c of preview?.changes || []) {
      if (out[c.from]) out[c.from].proposed = true;
    }
    return out;
  }, [players, spectators, conflicts, preview]);

  // تثبيتُ القالب مُسقَطاً على الكراسي — يُعرض حيث لا جالسَ بعد
  const pinnedByChair = useMemo(() => {
    const out: Record<string, string> = {};
    if (!rect) return out;
    const chairOf = new Map(rect.seats.map(sq => [sq.seatNum, `${sq.side}:${sq.sideIndex}`]));
    for (const pin of (gameState?.pinnedSeats || [])) {
      const k = chairOf.get(Number(pin.seatNumber));
      if (k) out[k] = pin.playerName || '📌';
    }
    return out;
  }, [rect, gameState?.pinnedSeats]);

  // 🔴 مقاعدُ خارج القالب: سعةُ الغرفة قد تتجاوز كراسيَّ القالب (يرفعها الليدر
  //    يدويّاً). من يجلس هناك لا كرسيَّ له في المشهد — فيُذكر صراحةً بدل أن
  //    يختفي، لأنّ لاعباً غير مرئيّ في خريطةٍ أسوأ من خريطةٍ لا تُعرض.
  const outsideLayout = useMemo(() => {
    if (!rect) return [] as Array<{ seat: number; name: string }>;
    return Object.entries(occupancy)
      .map(([k, v]) => ({ seat: Number(k), name: v.name }))
      .filter(x => x.seat > rect.totalChairs)
      .sort((a, b) => a.seat - b.seat);
  }, [rect, occupancy]);

  // ── الإجراءات ──
  const act = async (fn: () => Promise<any>, okMsg?: string) => {
    setBusy(true);
    try { const r = await fn(); if (okMsg) flash(okMsg); return r; }
    catch (e: any) { flash(e?.message || 'تعذّر التنفيذ'); }
    finally { setBusy(false); }
  };

  const doPreview = () => act(async () => {
    const res = await emit('room:reshuffle-seats', { roomId, dryRun: true });
    setPreview({ changes: res.changes || [], violationsBefore: res.violationsBefore ?? 0, violationsAfter: res.violationsAfter ?? 0, zone: res.zone, companions: res.companions });
  });

  const doApply = () => act(async () => {
    const res = await emit('room:reshuffle-seats', { roomId, dryRun: false });
    setPreview(null);
    flash(`✅ طُبّق الترتيب — تحرّك ${res.applied ?? 0} لاعباً`, 6000);
  });

  // 🔴 النقرةُ التي لا تفعل شيئاً تُقرأ «الزرّ معطوب» لا «هذا المقعد غير قابل
  //    للاختيار». كان النداءُ يعود صامتاً على كلّ مقعدٍ بلا لاعب — فارغاً كان
  //    أو متفرّجاً — فبدا المشهدُ كلّه غيرَ تفاعليّ. الآن يقول لماذا.
  const onSeatClick = (seat: number) => {
    const p = players.find(x => x.physicalId === seat);
    if (!p) {
      const sp = spectators.find(x => x.physicalId === seat);
      flash(sp
        ? `👁️ ${sp.name} متفرّج — لا يدخل ترتيبَ المقاعد بعد`
        : `المقعد #${seat} فارغ — اختر مقعدَ لاعبٍ جالس`, 2600);
      return;
    }
    if (p.seatHeld) { flash(`#${seat} مقعدٌ محجوز لغائب — لا يُفصل`, 2600); return; }
    setPairPick(prev => {
      if (prev.includes(seat)) return prev.filter(x => x !== seat);
      return [...prev, seat].slice(-2);
    });
  };

  const nameOfSeat = useCallback(
    (seat: number) => players.find(p => p.physicalId === seat)?.name || `#${seat}`,
    [players],
  );

  const doSeparate = (scope: 'room' | 'activity' | 'global') => act(async () => {
    const [a, b] = pairPick;
    const res = await emit('room:separate-pair', { roomId, aPhysicalId: a, bPhysicalId: b, scope, autoMove: true });
    setPairPick([]);
    // 🔴 «دائماً» يكتب منعاً صلباً في الأزواج الممنوعة، وبقيّةُ النطاقات تباعدٌ
    //    مرن. رسالةٌ واحدة للحالتين تُخفي فرقاً يهمّ الليدر: الصلبُ لا يُخرَق،
    //    والمرنُ يُرجَّح وقد يُخرَق في غرفةٍ ممتلئة.
    const kind = res?.hardBlocked
      ? '🚫 منعٌ دائم — لن يتجاورا في أيّ ليلة'
      : res?.hardSkip
        ? `⚠️ تباعدٌ مرن فقط (${res.hardSkip})`
        : '✂️ سُجّل تباعدٌ مرن';
    flash(res?.moved ? `${kind} · نُقل إلى المقعد ${res.moved.to}` : kind, 7000);
  });

  const sendNotice = (text: string, kind: 'break' | 'info' = 'info') =>
    act(() => emit('leader:display-notice', { roomId, text, kind }), '📢 عُرض على الشاشة');

  const setBreak = (minutes: number) => act(async () => {
    await emit('room:set-next-game-at', { roomId, at: Date.now() + minutes * 60000 });
    await emit('leader:display-notice', { roomId, text: `استراحة ${minutes} دقيقة`, kind: 'break' });
    flash(`⏱️ الجولة القادمة بعد ${minutes} دقيقة`);
  });

  const count = spectators.length;
  const warnCount = conflicts.length + warnings.length + compIssues.length;

  const TabBtn = ({ id, label }: { id: Tab; label: string }) => (
    <button onClick={() => setTab(id)}
      className="px-2.5 py-1 rounded-md text-[12px] font-bold"
      style={{
        background: tab === id ? 'rgba(197,160,89,.16)' : 'transparent',
        border: `1px solid ${tab === id ? 'rgba(197,160,89,.55)' : 'transparent'}`,
        color: tab === id ? '#f3cd6f' : '#8f98ab',
      }}>{label}</button>
  );

  return (
    <div data-arrivals className="relative inline-block">
      <button
        ref={btnRef}
        data-ctl-hidden={ctlOpen !== undefined ? '1' : undefined}
        onClick={() => setOpen(o => !o)}
        className="px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors"
        style={{
          background: count > 0 ? 'rgba(167,139,250,0.15)' : warnCount > 0 ? 'rgba(229,72,77,.12)' : 'rgba(255,255,255,0.03)',
          borderColor: count > 0 ? 'rgba(167,139,250,0.6)' : warnCount > 0 ? 'rgba(229,72,77,.5)' : 'rgba(255,255,255,0.12)',
          color: count > 0 ? '#cbbcff' : warnCount > 0 ? '#ff8d90' : '#9aa3b5',
        }}
        title="الوصول · الخريطة · نبض الليلة"
      >
        🎛️ الليلة{count > 0 ? ` · ${count} ينتظر` : ''}{warnCount > 0 ? ` · ⚠${warnCount}` : ''}
      </button>

      {toast && (
        <FixedLayer>
          <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[420] px-4 py-2 rounded-lg text-sm font-bold"
            style={{ background: 'rgba(20,22,30,0.97)', border: '1px solid rgba(167,139,250,0.5)', color: '#e7ebf2' }}>
            {toast}
          </div>
        </FixedLayer>
      )}

      {open && pos && typeof document !== 'undefined' && createPortal(
        <div data-arrivals-panel dir="rtl"
          className="fixed z-[400] max-h-[76vh] overflow-auto rounded-xl p-3 text-right"
          style={{
            top: pos.top, left: pos.left, width: pos.width,
            background: '#12151c', border: '1px solid #262c3a',
            boxShadow: '0 20px 60px rgba(0,0,0,.6)',
          }}>

          <div className="flex gap-1 mb-3 pb-2" style={{ borderBottom: '1px solid #262c3a' }}>
            <TabBtn id="arrivals" label={`🚶 الوصول${count ? ` (${count})` : ''}`} />
            <TabBtn id="map" label={`🗺️ الخريطة${conflicts.length ? ` (${conflicts.length})` : ''}`} />
            <TabBtn id="night" label="🌙 الليلة" />
          </div>

          {/* ═══ الوصول ═══ */}
          {tab === 'arrivals' && (
            <>
              {count === 0 && (
                <p className="text-[12px] text-[#5f6779] mb-3">لا أحد ينتظر. من يصل أثناء اللعبة يظهر هنا بمقعده تلقائيّاً.</p>
              )}
              {spectators.slice().sort((a, b) => a.joinedAt - b.joinedAt).map(sp => (
                <div key={`${sp.physicalId}-${sp.joinedAt}`} className="flex items-center gap-2 mb-1.5 p-2 rounded-lg"
                  style={{ background: '#181d29', border: '1px solid #262c3a' }}>
                  <span className="font-black text-[#C5A059] text-sm min-w-[28px] text-center">
                    {sp.physicalId > 0 ? sp.physicalId : '—'}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] text-[#e9ecf3] truncate">{sp.name}</div>
                    <div className="text-[10.5px] text-[#8f98ab]">{sinceLabel(sp.joinedAt)}</div>
                  </div>
                  {canAdmitNow && (
                    <button disabled={busy} onClick={() => act(() => emit('setup:admit-spectator', { roomId, physicalId: sp.physicalId }), 'أُدخل — أعد اعتماد الأدوار')}
                      className="px-2 py-1 rounded text-[11px] font-bold disabled:opacity-40"
                      style={{ background: 'rgba(63,185,80,.15)', border: '1px solid rgba(63,185,80,.5)', color: '#7fe08f' }}>
                      أدخله الآن
                    </button>
                  )}
                  <button disabled={busy} onClick={() => act(() => emit('room:remove-spectator', { roomId, physicalId: sp.physicalId }))}
                    className="px-2 py-1 rounded text-[11px] disabled:opacity-40"
                    style={{ background: 'rgba(229,72,77,.12)', border: '1px solid rgba(229,72,77,.45)', color: '#ff8d90' }}>
                    إزالة
                  </button>
                </div>
              ))}

              {compIssues.length > 0 && (
                <div className="mt-3 pt-3" style={{ borderTop: '1px solid #262c3a' }}>
                  <div className="text-[13px] font-bold text-[#ff8d90] mb-1.5">🤝 أصحابٌ متلاصقون</div>
                  {compIssues.map((c, i) => (
                    <div key={i} className="flex justify-between gap-2 text-[11.5px] text-[#c9d0dd] mb-1">
                      <span><b>#{c.a} {c.aName}</b> ↔ <b>#{c.b} {c.bName}</b></span>
                      <span className="text-[#8f98ab] shrink-0">{c.kindAr}</span>
                    </div>
                  ))}
                  <p className="text-[11px] text-[#5f6779] mt-1">
                    {inRosterWindow ? '«اقترح ترتيباً» في الخريطة يفصلهم، أو انقل أحدهما يدويّاً.' : 'انقل أحدهما يدويّاً، أو انتظر نهاية اللعبة لـ«اقترح ترتيباً».'}
                  </p>
                </div>
              )}

              {warnings.length > 0 && (
                <div className="mt-3 pt-3" style={{ borderTop: '1px solid #262c3a' }}>
                  <div className="text-[13px] font-bold text-[#ff8d90] mb-1.5">⚠️ مخالفات إجلاس</div>
                  {warnings.map((w, i) => (
                    <div key={i} className="text-[11.5px] text-[#c9d0dd] mb-1">
                      <b>#{w.physicalId} {w.name}</b>
                      {w.violations[0] && <span className="text-[#8f98ab]"> — {w.violations[0]}</span>}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* ═══ الخريطة ═══ */}
          {tab === 'map' && (
            <>
              {maxPlayers > 0 ? (
                <>
                  {/* ✂️ شريطُ الفصل — فوق المشهد لا تحته.
                      اللوحة تُمرَّر رأسيّاً، والمشهدُ ثلاثيُّ الأبعاد يبتلع عجلةَ
                      الفأرة (يُقرّب بها)، فأزرارٌ أسفلَه كانت تعني أنّ الليدر
                      يختار كرسيَّين ثمّ لا يصل إلى ما يفعله بهما. */}
                  <div className="mb-2 p-2 rounded-lg" style={{ background: '#181d29', border: `1px solid ${pairPick.length === 2 ? 'rgba(230,181,74,.55)' : '#262c3a'}` }}>
                    {pairPick.length === 0 ? (
                      <div className="text-[11.5px] text-[#8f98ab]">
                        ✂️ <b className="text-[#c9d0dd]">لفصل صديقَين:</b> اختر لاعبَين — بالنقر على كرسيَّيهما أو من القائمة أدناه.
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center flex-wrap gap-1.5 mb-1.5">
                          {pairPick.map(sn => (
                            <button key={sn} onClick={() => setPairPick(prev => prev.filter(x => x !== sn))}
                              className="px-2 py-1 rounded-full text-[11px] font-bold"
                              style={{ background: 'rgba(90,160,255,.16)', border: '1px solid rgba(90,160,255,.5)', color: '#9ec5ff' }}>
                              #{sn} {nameOfSeat(sn)} ✕
                            </button>
                          ))}
                          {pairPick.length === 1 && (
                            <span className="text-[11.5px] text-[#8f98ab]">← اختر الثاني</span>
                          )}
                        </div>
                        {pairPick.length === 2 && (
                          <>
                            <div className="text-[11.5px] text-[#8f98ab] mb-1.5">
                              لا يجلسان متجاورَين — إلى متى؟{' '}
                              <b className="text-[#f3cd6f]">«دائماً» منعٌ صارم</b>، والباقي ترجيحٌ قد يُخرَق في غرفةٍ ممتلئة.
                            </div>
                            <div className="flex gap-1.5">
                              <button disabled={busy} onClick={() => doSeparate('global')}
                                className="flex-1 py-1.5 rounded text-[11.5px] font-bold disabled:opacity-40"
                                style={{ background: '#e6b54a', color: '#1a1405' }}>دائماً</button>
                              <button disabled={busy} onClick={() => doSeparate('activity')}
                                className="flex-1 py-1.5 rounded text-[11.5px] disabled:opacity-40"
                                style={{ background: 'rgba(255,255,255,.05)', border: '1px solid #323a4b', color: '#c9d0dd' }}>هذه الفعاليّة</button>
                              <button disabled={busy} onClick={() => doSeparate('room')}
                                className="flex-1 py-1.5 rounded text-[11.5px] disabled:opacity-40"
                                style={{ background: 'rgba(255,255,255,.05)', border: '1px solid #323a4b', color: '#c9d0dd' }}>الليلة</button>
                            </div>
                          </>
                        )}
                      </>
                    )}
                  </div>

                  {/* 🔴 منتقٍ بالقائمة إلى جانب النقر في المشهد: اصطيادُ كرسيٍّ
                      صغيرٍ في مشهدٍ يدور ليس طريقاً يُعتمد عليه ليلةَ فعاليّة. */}
                  {players.filter(p => !p.seatHeld).length > 0 && (
                    <div className="mb-2 flex flex-wrap gap-1 max-h-[92px] overflow-auto">
                      {players.filter(p => !p.seatHeld)
                        .slice().sort((a, b) => a.physicalId - b.physicalId)
                        .map(p => {
                          const on = pairPick.includes(p.physicalId);
                          return (
                            <button key={p.physicalId} onClick={() => onSeatClick(p.physicalId)}
                              className="px-1.5 py-0.5 rounded text-[10.5px] font-mono"
                              style={{
                                background: on ? 'rgba(90,160,255,.18)' : 'rgba(255,255,255,.04)',
                                border: `1px solid ${on ? 'rgba(90,160,255,.55)' : '#262c3a'}`,
                                color: on ? '#9ec5ff' : '#8f98ab',
                              }}>
                              {p.physicalId} · {p.name}
                            </button>
                          );
                        })}
                    </div>
                  )}

                  {rect ? (
                    <>
                      {/* 🏛️ القاعةُ كما هي: أضلاعُها وأبوابُها وترقيمُها من القالب،
                          والأسماءُ والحالاتُ من اللحظة. */}
                      <div className="rounded-xl overflow-hidden mb-2"
                        style={{ height: 380, border: '1px solid #262c3a' }}>
                        <Venue3D
                          dims={rect.dims}
                          seats={rect.seats}
                          doorNodes={rect.doorNodes}
                          pinnedByChair={pinnedByChair}
                          reservedTailCount={gameState?.reservedTailSeats || 0}
                          viewMode={false}
                          selectedSeat={null}
                          selectedDoorId={null}
                          onSelectSeat={onSeatClick}
                          onSelectDoor={() => {}}
                          occupancy={occupancy}
                          selectedSeats={pairPick}
                          doorSeats={gameState?.doorSeats || []}
                        />
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] mb-2">
                        {([
                          ['#e6b54a', 'جالس'], ['#38bdf8', 'متفرّج'], ['#ef4444', 'تجاورٌ مخالف'],
                          ['#a78bfa', 'سيتحرّك'], ['#a16207', 'مقعدٌ محجوز'], ['#4b5563', 'خارج اللعبة'],
                          ['#34d399', 'شاغر'], ['#7c2d12', 'مقعدُ باب'],
                        ] as Array<[string, string]>).map(([c, l]) => (
                          <span key={l} className="flex items-center gap-1 text-[#8f98ab]">
                            <i className="inline-block w-2 h-2 rounded-full" style={{ background: c }} />{l}
                          </span>
                        ))}
                      </div>
                      {outsideLayout.length > 0 && (
                        <div className="mb-2 p-2 rounded-lg text-[11px]"
                          style={{ background: 'rgba(201,138,43,.1)', border: '1px solid rgba(201,138,43,.35)', color: '#d8a24a' }}>
                          ⚠️ خارج كراسي القالب ({rect.totalChairs} كرسيّاً):{' '}
                          {outsideLayout.map(x => `${x.name} #${x.seat}`).join(' · ')}
                        </div>
                      )}
                      <p className="text-[11px] text-[#8f98ab] mb-2">
                        اسحب لتدور حول القاعة · عجلةُ الفأرة تُقرّب · انقر كرسيّاً لتختار من فيه.
                      </p>
                    </>
                  ) : (
                    <>
                      <SeatMapRing
                        maxPlayers={maxPlayers}
                        seats={ringSeats}
                        conflicts={conflicts}
                        doorSeats={gameState?.doorSeats || []}
                        size={340}
                        onSeatClick={onSeatClick}
                        {...(pz ? {
                          zoneSeats: pz.report.zone,
                          noPhotoSeats: ([] as number[]).concat(...pz.report.segments),
                          anchorSeat: pz.ctx.anchor,
                        } : {})}
                      />
                      <p className="text-[11px] text-[#8f98ab] mt-1 mb-2">
                        {layoutTried && !layout
                          ? 'لا قالبَ مقاعد لهذا النشاط — تُعرض الحلقة المجرّدة.'
                          : 'الخطُّ الأحمر تجاورٌ مخالف. انقر مقعداً لتختار من فيه.'}
                      </p>
                    </>
                  )}

                  <div className="pt-2" style={{ borderTop: '1px solid #262c3a' }}>
                    <div className="text-[13px] font-bold text-[#e6b54a] mb-1.5">🪄 إعادة ترتيب ذكيّة</div>
                    {!inRosterWindow ? (
                      <p className="text-[11.5px] text-[#5f6779]">متاحة في اللوبي أو بعد انتهاء اللعبة فقط.</p>
                    ) : !preview ? (
                      <button disabled={busy} onClick={doPreview}
                        className="w-full py-2 rounded-lg text-[12.5px] font-bold disabled:opacity-40"
                        style={{ background: 'rgba(230,181,74,.15)', border: '1px solid rgba(230,181,74,.55)', color: '#f3cd6f' }}>
                        {busy ? '…' : 'اقترح ترتيباً'}
                      </button>
                    ) : (
                      <div>
                        <div className="text-[11.5px] text-[#8f98ab] mb-1.5">
                          تجاورات: <b className="text-[#ff8d90]">{preview.violationsBefore}</b> ← <b className="text-[#7fe08f]">{preview.violationsAfter}</b>
                          {' · '}يتحرّك {preview.changes.length}
                        </div>
                        {preview.companions && (
                          <div className="text-[11.5px] mb-1.5" style={{ color: preview.companions.after === 0 ? '#7fe08f' : '#ff8d90' }}>
                            🤝 أصحابٌ متلاصقون: {preview.companions.before} ← {preview.companions.after}{preview.companions.after === 0 ? ' ✓' : ''}
                          </div>
                        )}
                        {preview.zone && (
                          <div className="text-[11.5px] mb-1.5" style={{ color: preview.zone.segmentsAfter <= 1 ? '#7fe08f' : '#ff8d90' }}>
                            📵 الزاوية: {preview.zone.segmentsBefore <= 1 ? 'متّصلة' : `${preview.zone.segmentsBefore} قطع`} ← {preview.zone.segmentsAfter <= 1 ? `متّصلة ✓ ${preview.zone.labelAfter}` : `${preview.zone.segmentsAfter} قطع`}
                          </div>
                        )}
                        <div className="max-h-[120px] overflow-auto mb-2">
                          {preview.changes.length === 0 && <p className="text-[11.5px] text-[#5f6779]">لا تغيير مقترح.</p>}
                          {preview.changes.map((c, i) => (
                            <div key={i} className="flex justify-between text-[11.5px] py-0.5" style={{ borderBottom: '1px dashed rgba(255,255,255,.05)' }}>
                              <span className="text-[#c9d0dd]">{c.name}</span>
                              <span className="text-[#8f98ab] font-mono">{c.from} ← {c.to}</span>
                            </div>
                          ))}
                        </div>
                        <div className="flex gap-2">
                          <button disabled={busy || preview.changes.length === 0} onClick={doApply}
                            className="flex-1 py-2 rounded-lg text-[12.5px] font-bold disabled:opacity-40"
                            style={{ background: '#e6b54a', color: '#1a1405' }}>طبّق</button>
                          <button disabled={busy} onClick={() => setPreview(null)}
                            className="px-3 py-2 rounded-lg text-[12.5px] disabled:opacity-40"
                            style={{ background: 'rgba(255,255,255,.05)', border: '1px solid #323a4b', color: '#8f98ab' }}>إلغاء</button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              ) : <p className="text-[12px] text-[#5f6779]">لا سعة معروفة للغرفة بعد.</p>}
            </>
          )}

          {/* ═══ الليلة ═══ */}
          {tab === 'night' && (
            <>
              {!gameState?.activityId && <p className="text-[12px] text-[#5f6779] mb-3">الغرفة غير مرتبطة بفعاليّة.</p>}
              {(pulse?.rooms || []).map((r: any) => (
                <div key={r.sessionId} className="mb-2 p-2 rounded-lg" style={{ background: '#181d29', border: '1px solid #262c3a' }}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[13px] text-[#e9ecf3]">{r.name || r.joinCode}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full"
                      style={{
                        background: r.status === 'live' ? 'rgba(229,72,77,.15)' : 'rgba(63,185,80,.12)',
                        color: r.status === 'live' ? '#ff8d90' : '#7fe08f',
                      }}>
                      {r.status === 'live' ? `اللعبة ${r.ordinal ?? '—'} جارية` : r.status === 'ended' ? 'انتهت' : 'بانتظار البدء'}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-[#8f98ab] flex gap-3 flex-wrap">
                    <span>جالسون {r.seated}/{r.capacity}</span>
                    {r.waiting > 0 && <span className="text-[#cbbcff]">ينتظر {r.waiting}</span>}
                    {r.nextStartAt && (
                      <span className="text-[#f3cd6f] tabular-nums">
                        القادمة بعد {mmss(Math.max(0, Math.floor((r.nextStartAt - now) / 1000)))}
                      </span>
                    )}
                  </div>
                </div>
              ))}

              {expected && (
                <div className="mt-3 pt-3" style={{ borderTop: '1px solid #262c3a' }}>
                  <div className="text-[13px] font-bold text-[#9cc0ff] mb-1.5">
                    👥 حجزوا ولم يجلسوا ({expected.length})
                  </div>
                  {expected.length === 0 ? (
                    <p className="text-[11.5px] text-[#5f6779]">كلّ الحاجزين على الطاولة.</p>
                  ) : (
                    <div className="max-h-[110px] overflow-auto">
                      {expected.slice(0, 20).map((e, i) => (
                        <div key={i} className="text-[11.5px] text-[#c9d0dd] py-0.5"
                          style={{ borderBottom: '1px dashed rgba(255,255,255,.05)' }}>{e.name}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="mt-3 pt-3" style={{ borderTop: '1px solid #262c3a' }}>
                <div className="text-[13px] font-bold text-[#C5A059] mb-1.5">📢 أعلِن على الشاشة</div>
                <div className="flex gap-1.5 flex-wrap">
                  {[10, 15].map(m => (
                    <button key={m} disabled={busy} onClick={() => setBreak(m)}
                      className="px-2.5 py-1.5 rounded text-[11.5px] font-bold disabled:opacity-40"
                      style={{ background: 'rgba(230,181,74,.15)', border: '1px solid rgba(230,181,74,.5)', color: '#f3cd6f' }}>
                      استراحة {m} د
                    </button>
                  ))}
                  <button disabled={busy} onClick={() => sendNotice('الجولة القادمة تبدأ الآن — تفضّلوا إلى الطاولة')}
                    className="px-2.5 py-1.5 rounded text-[11.5px] disabled:opacity-40"
                    style={{ background: 'rgba(255,255,255,.05)', border: '1px solid #323a4b', color: '#c9d0dd' }}>
                    ابدأوا الآن
                  </button>
                  <button disabled={busy} onClick={() => act(() => emit('room:set-next-game-at', { roomId, at: null }), 'أُلغي العدّاد')}
                    className="px-2.5 py-1.5 rounded text-[11.5px] disabled:opacity-40"
                    style={{ background: 'rgba(255,255,255,.05)', border: '1px solid #323a4b', color: '#8f98ab' }}>
                    ألغِ العدّاد
                  </button>
                </div>
              </div>
            </>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
