'use client';
// 🎱 البنجو في جوّال اللاعب — /bingo (من التطبيق، ومن رمز شاشة القاعة، ومن ليلة الإطلاق ?from=launch)
// • بحساب اللاعب (قرار المالك). لا يراه إلّا من فُتح له: المفتاح bingo_v1 للجميع، أو حساب مرتبط بأدمن.
// • الدخول برمز القاعة (أو بالموقع إن كانت اللعبة مربوطة بفعاليّة)، والورقة تُولَّد للجميع معاً.
// • التعليم باليد، والتوهّج بعد ثوانٍ. «بينجو!» يرسل لحظة الضغط بساعة الخادم، والفوز لأسرع ضغطة.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import BingoCard, { localComplete, type CardView } from '@/components/bingo/BingoCard';
import BingoOffers, { type Offers } from '@/components/bingo/BingoOffers';
import { useBingoLive } from '@/components/bingo/useBingoLive';
import FakaratPlayer from '@/components/fakarat/FakaratPlayer';
import {
  api, ApiError, AR, LET, PATTERN_HINT, PATTERN_ICON, PRIZE_ICON, clockInfo, deviceId, playerToken, serverNow, syncClock,
} from '@/components/bingo/bingo-client';
import '@/components/bingo/bingo-player.css';

interface Me {
  gameId: number | null; joined?: boolean; booked?: boolean; name?: string; strikes?: number; lockedUntil?: number | null; waitNext?: boolean; nextFreshStage?: number | null;
  cards?: (CardView & { slot: number })[]; claims?: { id: number; stage: number; deal: number; outcome: string; reason: string; valid: boolean; pressAt: number; cardId: number }[];
  vouchers?: { code: string; kind: string; title: string; detail: string; sponsor: string; expiresAt: number | null; redeemedAt: number | null }[];
  offers?: Offers | null;
  awards?: { stage: number; kind: string; how: string; shareOf: number; title: string | null }[];
}
type Overlay = null | { k: 'pending'; closesAt: number } | { k: 'invalid'; reason: string; strikes: number; max: number; lockedUntil: number | null } | { k: 'late' } | { k: 'err'; msg: string };

const REASON: Record<string, string> = { incomplete: 'النمط لم يكتمل بتعليماتك', not_drawn: 'علّمت رقماً لم يُسحب بعد', late: 'وصلت ضغطتك بعد إغلاق المقارنة' };
const fromLaunch = () => { try { return new URLSearchParams(location.search).get('from') === 'launch'; } catch { return false; } };

function PatIcon({ p }: { p: string }) {
  const on = new Set(PATTERN_ICON[p] || []);
  return <div className="pi">{Array.from({ length: 25 }, (_, i) => <i key={i} className={on.has(i) ? 'on' : ''} />)}</div>;
}

export default function BingoPlayerPage() {
  const [token, setToken] = useState<string | null>(null);
  const [access, setAccess] = useState<{ enabled: boolean; preview: boolean; night?: boolean } | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [jerr, setJerr] = useState('');
  const [over, setOver] = useState<Overlay>(null);
  const [toast, setToast] = useState('');
  const [marksV, setMarksV] = useState(0);
  const pressRef = useRef<number | null>(null);
  const { s, err: netErr, now, shown } = useBingoLive(me?.gameId ?? null);
  const g = s?.game || null;
  const back = fromLaunch() ? '/launch' : '/player/home';

  useEffect(() => { setToken(playerToken()); }, []);
  // 🍹 المنيو بليلة البنجو (قرار المالك 2026-12-02): للحاجز اللي دخل اللعبة، والطلب على حساب ليلة البنجو نفسها
  const [fnbOk, setFnbOk] = useState(false);
  useEffect(() => {
    if (!token || !me?.joined) { setFnbOk(false); return; }
    let alive = true;
    fetch('/api/fnb/context', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      .then(r => r.json()).then(d => { if (alive) setFnbOk(!!(d?.success && d?.context)); }).catch(() => { });
    return () => { alive = false; };
  }, [token, me?.joined]);
  useEffect(() => {
    if (token === null) return;
    api('/access', { as: token ? 'player' : 'none' }).then((a: any) => setAccess({ enabled: !!a.enabled, preview: !!a.preview, night: !!a.night })).catch(() => setAccess({ enabled: false, preview: false }));
  }, [token]);

  const loadMe = useCallback(async () => {
    if (!token || !access?.enabled) return;
    try { const m = await api<Me>(`/me${me?.gameId ? `?game=${me.gameId}` : ''}`, { as: 'player' }); setMe(m); } catch { /* نعيد مع التغيير التالي */ }
  }, [token, access?.enabled, me?.gameId]);
  // أعد قراءة «حالتي» كلّما تغيّر شيء في اللعبة (seq) — أوراق جديدة، حسم، إلخ
  useEffect(() => { loadMe(); }, [loadMe, g?.seq, g?.id]);

  const flash = (t: string) => { setToast(t); setTimeout(() => setToast(''), 2400); };

  // حركة التوزيع مرّة واحدة لكلّ ورقة في هذا الجهاز (لا تتكرّر مع كلّ تحديث)
  const dealt = useRef<Map<number, boolean>>(new Map());
  const firstSight = (cardId: number) => {
    const m = dealt.current;
    if (!m.has(cardId)) {
      let fresh = true;
      try { const k = `bingo:dealt:${g?.id}:${g?.run}:${cardId}`; if (sessionStorage.getItem(k)) fresh = false; else sessionStorage.setItem(k, '1'); } catch { /* بلا ذاكرة: نحرّك */ }
      m.set(cardId, fresh);
    }
    return m.get(cardId)!;
  };

  // ── التعليم: محفوظ في الجوّال لكلّ ورقة
  const markKey = (cardId: number) => `bingo:m:${g?.id}:${g?.run}:${cardId}`;
  const marksOf = useCallback((cardId: number): Set<number> => {
    try { return new Set(JSON.parse(localStorage.getItem(markKey(cardId)) || '[]')); } catch { return new Set(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g?.id, g?.run, marksV]);
  const toggle = (cardId: number, n: number) => {
    const m = marksOf(cardId); if (m.has(n)) m.delete(n); else m.add(n);
    try { localStorage.setItem(markKey(cardId), JSON.stringify(Array.from(m))); } catch { /* الذاكرة ممتلئة: يبقى في الجلسة */ }
    setMarksV(v => v + 1);
  };

  const shownSet = useMemo(() => new Set(shown.map(d => d.n)), [shown]);
  const shownAt = useMemo(() => new Map(shown.map(d => [d.n, d.at] as [number, number])), [shown]);
  const stage = g ? g.stages[g.stageIdx] : null;
  const cards = me?.cards || [];
  const doneCells = (c: CardView) => stage ? localComplete(c.grid, marksOf(c.id), shownSet, stage.pattern) : null;
  const readyCard = cards.find(c => doneCells(c));
  const myStageClaim = me?.claims?.find(c => c.stage === g?.stageIdx && c.deal === g?.dealNo && c.valid);

  // ── الدخول
  const doJoin = async () => {
    if (!g) return;
    setBusy(true); setJerr('');
    try {
      // الدخول بالحجز، والموقع بيتفحص مثل غرفة المافيا (إذا الفعاليّة عليها سياج) — فبنبعته دايماً لو متاح
      const fix = access?.preview ? null : await new Promise<any>(res => {
        if (!navigator.geolocation) return res(null);
        const t = setTimeout(() => res(null), 4000);
        navigator.geolocation.getCurrentPosition(p => { clearTimeout(t); res({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy, capturedAt: p.timestamp, source: 'web' }); },
          () => { clearTimeout(t); res(null); }, { enableHighAccuracy: true, timeout: 3500, maximumAge: 60_000 });
      });
      const m = await api<Me>('/join', { as: 'player', body: { gameId: g.id, deviceId: deviceId(), fix } });
      setMe(m); setCode('');
    } catch (e: any) { setJerr(e?.message || 'تعذّر الدخول'); }
    setBusy(false);
  };

  // الحاجز يدخل وحده حين تُفتح الأبواب (مرّة واحدة لكلّ لعبة على هذا الجهاز)، مثل دخول غرفة المافيا من الحجز
  const autoTried = useRef<number | null>(null);
  useEffect(() => {
    if (!g || !me || me.joined || !me.booked || !['doors', 'live'].includes(g.status) || busy) return;
    if (autoTried.current === g.id) return;
    autoTried.current = g.id;
    doJoin();
  }, [g?.id, g?.status, me?.joined, me?.booked]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── «بينجو!»: لحظة الضغط تُلتقط عند لمس الزرّ (أبكر من النقر)، وتُرسل بساعة الخادم
  const onPressStart = () => { pressRef.current = serverNow(); };
  const doClaim = async () => {
    if (!g || !stage) return;
    const pressAt = pressRef.current ?? serverNow(); pressRef.current = null;
    const card = readyCard;
    if (!card) { flash('لم يكتمل النمط بتعليماتك بعد. علّم أرقامك الظاهرة أوّلاً'); return; }
    if (me?.lockedUntil && me.lockedUntil > serverNow()) { flash(`الزرّ مقفل ${AR(Math.ceil((me.lockedUntil - serverNow()) / 1000))} ثانية`); return; }
    const ci = clockInfo();
    const body = { gameId: g.id, cardId: card.id, marks: Array.from(marksOf(card.id)), pressAt: Math.round(pressAt), rtt: ci.rtt, offset: ci.offset, deviceId: deviceId() };
    setOver({ k: 'pending', closesAt: serverNow() + g.settings.claimWindowSec * 1000 });
    // إعادة المحاولة بلحظة الضغط نفسها إن انقطعت الشبكة (٥٠٢ من النفق) — حتّى ١٢ ثانية
    const t0 = Date.now();
    for (let k = 0; ; k++) {
      try {
        const r: any = await api('/claim', { as: 'player', body });
        if (r.outcome === 'pending' || r.outcome === 'won' || r.outcome === 'beaten') setOver({ k: 'pending', closesAt: r.closesAt || serverNow() + 3000 });
        else if (r.outcome === 'invalid') setOver({ k: 'invalid', reason: r.reason, strikes: r.strikes, max: r.maxStrikes, lockedUntil: r.lockedUntil });
        else if (r.outcome === 'late') setOver({ k: 'late' });
        loadMe(); return;
      } catch (e: any) {
        const net = !(e instanceof ApiError) || e.status >= 500;
        if (!net || Date.now() - t0 > 12_000) { setOver({ k: 'err', msg: e?.message || 'تعذّر الإرسال' }); return; }
        await new Promise(r => setTimeout(r, 600 + k * 400));
      }
    }
  };
  // نافذة المقارنة: تُغلق بإعلان النتيجة
  useEffect(() => { if (over?.k === 'pending' && g && !['checking', 'drawing', 'tie'].includes(g.phase)) setOver(null); }, [g?.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { syncClock().catch(() => { }); }, []);

  // ── العرض
  const top = (sub?: string) => (
    <header className="bn-topbar">
      <Link href={back} className="bn-back" aria-label="رجوع">→</Link>
      <div className="t"><b>{g?.title || 'البنجو'}</b><small>{sub ?? (stage ? `المرحلة ${AR(g!.stageIdx + 1)} من ${AR(g!.stages.length)} — ${stage.label}` : '')}</small></div>
      {access?.preview && <span className="bn-preview">تجربة — تظهر لك وحدك</span>}
      {shown.length > 0 && <div className="bn-cnt">{shown.length}<small>/75</small></div>}
    </header>
  );
  const shell = (body: React.ReactNode, sub?: string) => (
    <div className="bnpl"><div className="bn-room">{top(sub)}<div className="bn-flow">{body}</div>
      {fnbOk && me?.joined && <Link href="/player/order?from=bingo" className="bn-pbtn" style={{ position: 'fixed', insetInlineStart: 14, bottom: 'max(14px, env(safe-area-inset-bottom))', zIndex: 40, padding: '10px 16px', borderRadius: 999, textDecoration: 'none', boxShadow: '0 8px 24px rgba(0,0,0,.5)' }}>🍹 اطلب من المنيو</Link>}
      {netErr && <div className="bn-netbar">{netErr}</div>}{toast && <div className="bn-toast" role="status">{toast}</div>}</div></div>
  );

  if (token === null || access === null) return shell(<div style={{ display: 'grid', placeItems: 'center', minHeight: 300 }}><div className="bn-spin" /></div>, '');
  if (!token) return shell(<div className="bn-panel" style={{ marginTop: 30 }}><h2 className="bn-h">ادخل بحسابك في النادي</h2>
    <p className="bn-note">الورقة والجائزة تُسجَّلان باسمك.</p>
    <Link href={`/player/login?next=${encodeURIComponent('/bingo' + (fromLaunch() ? '?from=launch' : ''))}`} className="bn-pbtn" style={{ width: '100%', display: 'grid', placeItems: 'center', textDecoration: 'none' }}>تسجيل الدخول</Link></div>, '');
  // ليلة بنجو مفتوحة وهو مش حاجز: الدخول بالحجز وحده (قرار المالك 2026-12-02) — والحجز مفتوح بأيّ وقت
  if (!access.enabled && access.night) return shell(<div className="bn-panel" style={{ marginTop: 30 }}><h2 className="bn-h">احجز وادخل</h2>
    <p className="bn-note">الدخول على ليلة البنجو للحاجزين بس. احجز من صفحة الألعاب أو من بوت الواتساب، حتّى لو اللعبة بلّشت، وبعدها ارجع لهون.</p>
    <Link href="/player/games" className="bn-abtn" style={{ width: '100%', display: 'grid', placeItems: 'center', textDecoration: 'none' }}>احجز الآن</Link></div>, '');
  if (!access.enabled) return shell(<div className="bn-panel" style={{ marginTop: 30 }}><h2 className="bn-h">البنجو قريباً</h2><p className="bn-note">لم يُفتح البنجو بعد. نخبرك حين يبدأ.</p></div>, '');
  if (!s) return shell(<div style={{ display: 'grid', placeItems: 'center', minHeight: 300 }}><div className="bn-spin" /></div>, '');
  if (!g) return shell(<div className="bn-panel" style={{ marginTop: 30 }}><h2 className="bn-h">لا لعبة بنجو الآن</h2><p className="bn-note">حين تُفتح الأبواب تظهر هنا.</p>{(me?.vouchers?.length || 0) > 0 && null}</div>, '');

  // لم يدخل بعد
  if (!me?.joined) {
    if (g.status === 'setup') return shell(<div className="bn-panel" style={{ marginTop: 30 }}><h2 className="bn-h">{g.title}</h2><p className="bn-note">الأبواب لم تُفتح بعد.</p></div>);
    if (g.status === 'ended') return shell(<Ended />);
    if (me?.booked) return shell(<div className="bn-panel" style={{ marginTop: 18 }}>
      <h2 className="bn-h">حجزك على هذه الليلة</h2>
      <p className="bn-note">تدخل مباشرةً بحجزك، بلا رمز.</p>
      <p className="bn-err" role="alert">{jerr}</p>
      <button type="button" className="bn-abtn" style={{ width: '100%' }} disabled={busy} onClick={doJoin}>{busy ? 'لحظة…' : 'ادخل وخذ ورقتك'}</button>
      <p className="bn-note">ورقة لكلّ حساب ولكلّ جوّال.</p></div>);
    // حساب اختبار على لعبة اختبار: بيدخل بضغطة
    if (access.preview) return shell(<div className="bn-panel" style={{ marginTop: 18 }}>
      <h2 className="bn-h">ادخل وخذ ورقتك</h2>
      <p className="bn-err" role="alert">{jerr}</p>
      <button type="button" className="bn-abtn" style={{ width: '100%' }} disabled={busy} onClick={doJoin}>{busy ? 'لحظة…' : 'ادخل الغرفة'}</button>
      <p className="bn-note">ورقة لكلّ حساب ولكلّ جوّال.</p></div>);
    // غير حاجز: ما في رمز بعد اليوم — الحجز هو التذكرة
    return shell(<div className="bn-panel" style={{ marginTop: 18 }}>
      <h2 className="bn-h">احجز وادخل</h2>
      <p className="bn-note">الدخول على ليلة البنجو للحاجزين بس. احجز من صفحة الألعاب أو من بوت الواتساب، حتّى لو اللعبة بلّشت.</p>
      <p className="bn-err" role="alert">{jerr}</p>
      <Link href="/player/games" className="bn-abtn" style={{ width: '100%', display: 'grid', placeItems: 'center', textDecoration: 'none' }}>احجز الآن</Link></div>);
  }

  function Ended() {
    return <><div className="bn-panel"><h2 className="bn-h">انتهى البنجو</h2><p className="bn-note">شكراً لك.</p></div><Vouchers /></>;
  }
  function Vouchers() {
    const v = me?.vouchers || []; if (!v.length) return null;
    return <div className="bn-panel" style={{ alignItems: 'stretch' }}><h3 className="bn-h" style={{ fontSize: 22 }}>قسائمك من هذه اللعبة</h3>
      {v.map(x => <div key={x.code} className="bn-li"><span style={{ fontSize: 22 }}>{PRIZE_ICON[x.kind] || '🎁'}</span><div className="nm"><b>{x.title}</b>
        <small>{x.redeemedAt ? 'صُرفت' : x.expiresAt ? `صالحة حتّى ${new Date(x.expiresAt).toLocaleDateString('ar-JO-u-nu-arab', { day: 'numeric', month: 'long' })}` : ''}{x.sponsor ? ` — ${x.sponsor}` : ''}</small></div>
        <span className="mono ltr" style={{ color: '#ecd398', fontWeight: 700, letterSpacing: '.08em' }}>{x.code}</span></div>)}
      <p className="bn-note">اعرض الرمز على الكاشير. تُصرف مرّة واحدة.</p></div>;
  }

  if (g.status === 'ended') return shell(<Ended />, 'انتهت اللعبة');

  // قبل التوزيع: يختار ورقته من الأوراق المقترحة (في «الأبواب» وقبل كلّ مرحلة بورقة جديدة)
  if (me.offers && ['doors', 'between'].includes(g.phase)) {
    const nextLabel = g.phase === 'between' ? stage?.label : g.stages[0]?.label;
    return shell(<><BingoOffers key={`${g.id}:${g.run}:${me.offers.deal}`} gameId={g.id} run={g.run} offers={me.offers} onError={flash} />
      <div className="bn-chip g" style={{ alignSelf: 'center' }}>دخل {AR(s.joined)}</div><Vouchers /></>,
      `${g.phase === 'between' ? `المرحلة ${AR(g.stageIdx + 1)} بورقة جديدة` : 'المرحلة الأولى'}${nextLabel ? ` — ${nextLabel}` : ''}`);
  }

  // دخل ولا ورقة بعد
  if (!cards.length) {
    const sub = g.phase === 'doors' ? 'دخلت الغرفة' : me.waitNext ? 'تدخل مع المرحلة التالية' : 'بانتظار الأوراق';
    return shell(<><div className="bn-panel" style={{ marginTop: 18 }}><div style={{ fontSize: 40 }}>🎱</div>
      <h2 className="bn-h">{g.phase === 'doors' ? `أهلاً ${me.name || ''}` : me.waitNext ? 'فاتك الانضمام لهذه المرحلة' : 'الأوراق تُولَّد الآن'}</h2>
      <p className="bn-note">{g.phase === 'doors' ? 'ورقتك تُولَّد للجميع معاً حين يبدأ الليدر المرحلة الأولى. ابقَ هنا.'
        : me.waitNext ? (me.nextFreshStage != null ? 'ورقتك تصلك مع المرحلة التالية بورقة جديدة.' : 'تابع على الشاشة، وتلعب في البنجو القادم.') : 'لحظات…'}</p>
      <div className="bn-chip g">دخل {AR(s.joined)}</div></div><Vouchers />
      {/* اللي فاتته المرحلة بيضلّ يشارك بالفقرات (يجاوب ويقيّم) */}
      {s.interlude && <FakaratPlayer iv={s.interlude} gameId={g.id} now={now} />}</>, sub);
  }

  // اللعب
  const last = shown[shown.length - 1];
  const prev = shown.slice(-5, -1).reverse();
  const first = s.draws[0];
  const countdown = g.phase === 'drawing' && !shown.length && first ? Math.max(1, Math.ceil((first.at - now) / 1000)) : 0;
  const stageWins = s.winners.filter(w => w.stage === g.stageIdx && (w.kind || 'win') === 'win');
  const myWin = stageWins[0];
  const myAward = me.awards?.find(a => a.stage === g.stageIdx && a.kind === 'win');
  const myCons = me.awards?.find(a => a.stage === g.stageIdx && a.kind === 'consolation');
  const iWon = g.phase === 'won' && (!!myAward || !!me.claims?.some(c => c.stage === g.stageIdx && c.deal === g.dealNo && c.outcome === 'won'));
  const winNames = stageWins.map(w => w.name).join(' و');
  const iLost = g.phase === 'won' && !iWon && myStageClaim;
  const lockedLeft = me.lockedUntil && me.lockedUntil > now ? Math.ceil((me.lockedUntil - now) / 1000) : 0;
  const canPress = (g.phase === 'drawing' || g.phase === 'checking') && !myStageClaim && !lockedLeft;
  const winLeft = g.windowClosesAt ? Math.max(0, Math.ceil((g.windowClosesAt - now) / 1000)) : 0;

  return shell(<>
    <div className="bn-balls">
      {countdown ? <div className="bn-ball new" key={'c' + countdown}><small>أوّل رقم</small><b>{countdown}</b></div>
        : last ? <div className="bn-ball new" key={last.n}><small>{LET(last.n)}</small><b>{last.n}</b></div>
          : <div className="bn-ball wait"><small>—</small><b>?</b></div>}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="bn-prev">{prev.map(d => <span key={d.n}><b>{d.n}</b><i>{LET(d.n)}</i></span>)}</div>
        <div className="bn-pat"><PatIcon p={stage!.pattern} /><div className="tx"><b>{stage!.patternLabel}</b><small>{PATTERN_HINT[stage!.pattern]}</small></div>
          {stage!.prize && <span className="bn-prize">{PRIZE_ICON[stage!.prize.kind] || '🎁'} {stage!.prize.title}</span>}</div>
      </div>
    </div>
    {g.phase === 'ready' && <div className="bn-tip">✓ ورقتك جاهزة. الليدر يبدأ السحب الآن.</div>}
    {g.phase === 'between' && <div className="bn-tip">المرحلة التالية بورقة جديدة، تصلك بعد قليل.</div>}
    {cards.map(c => (
      <BingoCard key={c.id} card={c} marks={marksOf(c.id)} shownAt={shownAt} now={now} glowSec={g.settings.glowDelaySec}
        onToggle={n => toggle(c.id, n)} winCells={g.phase === 'won' && iWon ? (doneCells(c) || null) : null} small={cards.length > 1}
        deal={firstSight(c.id)} />
    ))}
    <button type="button" className={`bn-claim ${readyCard && canPress ? 'ready' : ''}`} disabled={!canPress}
      onPointerDown={onPressStart} onClick={doClaim}>
      بينجو!
      <small>{lockedLeft ? `مقفل ${AR(lockedLeft)} ث بعد ضغطات خاطئة` : myStageClaim && g.phase === 'checking' ? 'ضغطتك وصلت — ننتظر المقارنة'
        : g.phase === 'tie' ? 'ضغطات متقاربة — الليدر يحسم الآن'
        : g.phase === 'checking' ? `ضغط أحدهم — باقي ${AR(winLeft)} ث لتضغط إن اكتملت ورقتك` : readyCard ? 'اكتملت ورقتك: اضغط الآن' : `اضغط حين يكتمل «${stage!.label}»`}</small>
    </button>
    {g.phase === 'won' && myWin && (
      <div className="bn-win"><span className="bn-stamp">BINGO</span>
        <div className="big">{iWon ? 'فزت!' : winNames}</div>
        <p className="bn-note">{iWon
          ? (myAward?.how === 'shared' ? `ضغطتم بفارق أجزاء من الثانية، فتتقاسم الجائزة مع ${AR(Math.max(1, (myAward.shareOf || 2) - 1))}`
            : myAward?.how === 'draw' ? 'ضغطتم معاً تقريباً، وخرج اسمك في القرعة'
              : stage!.prize ? 'القسيمة في حسابك الآن' : 'أنت الأسرع')
          : iLost ? (myWin.how === 'draw' ? `القرعة اختارت ${myWin.name}` : `سبقك ${myWin.name}، والفوز لأسرع ضغطة`)
            : myWin.how === 'shared' ? `تقاسموا «${stage!.label}»` : `الأسرع في «${stage!.label}»`}</p>
        {iWon && (myAward?.title || stage!.prize) && <div className="pr">{PRIZE_ICON[stage!.prize?.kind || 'gift'] || '🎁'} {myAward?.title || stage!.prize!.title}</div>}
      </div>
    )}
    {myCons && (g.phase === 'won' || g.phase === 'between') && <div className="bn-tip">🎁 <b>جائزة ترضية من الليدر:</b> {myCons.title}. القسيمة في حسابك.</div>}
    <Vouchers />
    {s.interlude && !over && <FakaratPlayer iv={s.interlude} gameId={g.id} now={now} />}
    {over && <><div className="bn-scrim" onClick={() => over.k !== 'pending' && setOver(null)} />
      <div className="bn-over" role="dialog" aria-live="polite"><div className="bn-panel">
        {over.k === 'pending' && g.phase === 'tie' && <><div className="bn-spin" /><h2>ضغطات متقاربة</h2><p>ضغطتم بفارق أجزاء من الثانية. الليدر يحسم الآن: الأسرع وحده، أو تقاسم، أو قرعة.</p></>}
        {over.k === 'pending' && g.phase !== 'tie' && <><div className="bn-spin" /><h2>وصلت ضغطتك</h2><p>نجمع كلّ الضغطات ونقارن لحظاتها. الفوز لأسرع ضغطة.</p>
          {g.phase === 'checking' && <div className="bn-chip g">النتيجة بعد {AR(winLeft)} ث</div>}</>}
        {over.k === 'invalid' && <><div style={{ fontSize: 40 }}>✋</div><h2>ليست بعد</h2><p>{REASON[over.reason] || 'الورقة لم تكتمل'}. نكمل.</p>
          <div className="bn-chip r">{over.lockedUntil ? 'الزرّ مقفل لحظات' : `ضغطة خاطئة ${AR(over.strikes)} من ${AR(over.max)}`}</div>
          <button type="button" className="bn-pbtn" style={{ width: '100%' }} onClick={() => setOver(null)}>أكمل</button></>}
        {over.k === 'late' && <><h2>تأخّرت الضغطة</h2><p>{REASON.late}.</p><button type="button" className="bn-pbtn" style={{ width: '100%' }} onClick={() => setOver(null)}>حسناً</button></>}
        {over.k === 'err' && <><h2>لم تصل الضغطة</h2><p>{over.msg}</p><button type="button" className="bn-pbtn" style={{ width: '100%' }} onClick={() => setOver(null)}>حسناً</button></>}
      </div></div></>}
  </>);
}
