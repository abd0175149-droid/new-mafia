'use client';
// 🎛️ جوّال الليدر للبنجو — على هيكل «قمرة الليدر» (رأس، ومسرح بأقسام، وشريط سفليّ: ☰ وزرّ ثانويّ وزرّ ذهبيّ واحد).
// • يُستعمل وحده في /bingo/host?game=ID، أو داخل لوحة ليلة الإطلاق: <BingoHostPanel gameId={…} embedded />
// • يرى ما لا تعرضه الشاشة: الضغطات الخاطئة بأسمائها، ولحظات الضغط، وآخر أرقام الهاتف للفائز.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, AR, LET, PRIZE_ICON, serverNow, syncClock, roughClock, monoNow } from './bingo-client';
import { NearList, TieDecision, Consolation, NightsPicker, StageEditor, type NearRow } from './BingoHostExtras';
import './bingo-host.css';
import FakaratHost from '../fakarat/FakaratHost';
import { useInterludeSound } from '../fakarat/useInterludeSound';

type HS = any;
const sec = (title: string, body: React.ReactNode, tone = '', aside?: React.ReactNode) => (
  <section className={`lk-sec ${tone}`}>{title && <h3>{title}{aside ? <span className="as">{aside}</span> : null}</h3>}{body}</section>
);
const REASON: Record<string, string> = { incomplete: 'النمط غير مكتمل', not_drawn: 'رقم لم يُسحب', late: 'بعد الإغلاق' };
const OUT: Record<string, [string, string]> = { won: ['فاز', 'ok'], beaten: ['صحيحة وسُبق', ''], invalid: ['خاطئة', 'no'], late: ['متأخّرة', ''], pending: ['تُقارن', ''] };
const card = (n: number) => `#${String(n || '').padStart(2, '0')}`;
const t2 = (ms: number | null) => ms ? new Date(ms).toLocaleTimeString('en-GB', { hour12: false }) + '.' + String(Math.floor((ms % 1000) / 100)) : '—';

function Mini({ drawn }: { drawn: number[] }) {
  const set = new Set(drawn), last = drawn[drawn.length - 1];
  return <div className="lk-mini">{[0, 1, 2, 3, 4].map(r => <div className="r" key={r}><b>{'BINGO'[r]}</b>
    {Array.from({ length: 15 }, (_, c) => { const n = r * 15 + c + 1; return <i key={n} className={`${set.has(n) ? 'on' : ''} ${n === last ? 'last' : ''}`}>{n}</i>; })}</div>)}</div>;
}
// ورقة الفائز بحجم معقول: خانات النمط الفائز ذهبيّة، وباقي الأرقام المسحوبة منقّطة، وغير المسحوبة باهتة
function WCard({ grid, cells, drawn, no }: { grid: number[]; cells: number[]; drawn: number[]; no?: number }) {
  const set = new Set(drawn), w = new Set(cells || []);
  return <figure className="lk-wcard">
    <div className="lk-card">{'BINGO'.split('').map(l => <b key={l}>{l}</b>)}
      {grid.map((n, i) => <i key={i} className={w.has(i) ? 'w' : n === 0 || set.has(n) ? 'on' : ''}>{n === 0 ? '✦' : n}</i>)}</div>
    <figcaption><span><i className="w" />النمط الفائز</span><span><i className="on" />سُحب ولم يدخل النمط</span>{no ? <b dir="ltr">#{String(no).padStart(2, '0')}</b> : null}</figcaption>
  </figure>;
}
function Hold({ label, onDone }: { label: string; onDone: () => void }) {
  const [p, setP] = useState(0); const t = useRef<any>(null);
  const start = () => { const t0 = Date.now(); t.current = setInterval(() => { const x = Math.min(1, (Date.now() - t0) / 1200); setP(x); if (x >= 1) { clearInterval(t.current); setP(0); onDone(); } }, 30); };
  const stop = () => { clearInterval(t.current); setP(0); };
  return <button type="button" className="lk-hold" onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onContextMenu={e => e.preventDefault()}>
    <i style={{ width: `${p * 100}%` }} /><span>{label}</span></button>;
}

export default function BingoHostPanel({ gameId, embedded = false }: { gameId?: number | null; embedded?: boolean }) {
  const [st, setSt] = useState<HS | null>(null);
  const [games, setGames] = useState<any[] | null>(null);
  const [gid, setGid] = useState<number | null>(gameId ?? null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [sheet, setSheet] = useState<'' | 'tools' | 'stages' | 'nights' | 'sound'>('');
  const [gift, setGift] = useState<number | null>(null);
  const [fqOpen, setFqOpen] = useState(false);
  const [, tick] = useState(0);

  const pull = useCallback(async () => {
    const t0 = monoNow();
    try {
      const r: any = await api(`/host/state${gid ? `?game=${gid}` : ''}`, { as: 'staff' });
      roughClock(r.now, t0, monoNow());
      setSt(r.game ? r : null); setErr('');
      if (!gid && r.game) setGid(r.game.id);
      if (!r.game && !games) { const g: any = await api('/admin/games', { as: 'staff' }); setGames(g.games || []); }
    } catch (e: any) { setErr(e?.status === 401 || e?.status === 403 ? 'ادخل بحساب الطاقم (ليدر أو أدمن)' : e?.message || 'الشبكة متقطّعة'); }
  }, [gid, games]);
  useEffect(() => {
    syncClock().catch(() => { });
    pull(); const h = setInterval(pull, 800); const t = setInterval(() => tick(x => x + 1), 250);
    return () => { clearInterval(h); clearInterval(t); };
  }, [pull]);

  // 🔊 صوت الفقرات من جوّال الليدر (إذا اختاره مصدراً). أوّل ضغطة على أيّ زرّ بتفتح الصوت.
  const so = st?.game?.sound;
  const leaderSnd = useInterludeSound(st?.interlude ?? null, so?.src === 'leader');
  const soundAct = async (extra: any) => {
    if (!st?.game) return;
    try { const r: any = await api('/host/action', { as: 'staff', body: { gameId: st.game.id, action: 'sound', ...extra } }); setSt(r.state); }
    catch (e: any) { setErr(e?.message || 'تعذّر'); }
  };

  const act = async (action: string, extra: any = {}): Promise<boolean> => {
    if (!st?.game || busy) return false;
    setBusy(true); setErr('');
    let ok = false;
    try { const r: any = await api('/host/action', { as: 'staff', body: { gameId: st.game.id, action, ...extra } }); setSt(r.state); ok = true; }
    catch (e: any) { setErr(e?.message || 'تعذّر'); }
    setBusy(false); setSheet('');
    return ok;
  };

  if (!st) {
    return <div className="bnhost"><div dir="rtl" className={`${embedded ? 'relative' : 'fixed inset-0'} z-[30] bg-[#050505] text-[#efe8da] p-4 flex flex-col gap-3`} style={{ fontFamily: 'Tajawal, system-ui, sans-serif' }}>
      <b className="text-[22px] text-[#C5A059]" style={{ fontFamily: 'Amiri, serif' }}>البنجو · الليدر</b>
      {!err && <NightsPicker onOpen={id => setGid(id)} />}
      {err ? <p className="lk-hint">{err}</p> : !games ? <p className="lk-hint">لحظة…</p> : !games.length ? <p className="lk-hint">لا ألعاب أخرى.</p>
        : <>{sec('اختر اللعبة', games.filter(g => g.status !== 'ended').map(g => (
          <button key={g.id} type="button" className="lk-row" style={{ width: '100%' }} onClick={() => setGid(g.id)}>
            <span className="n">{g.id}</span><span className="t">{g.title}<small>{g.status === 'setup' ? 'لم تُفتح' : 'جارية'}{g.is_test ? ' · تجربة' : ''}</small></span></button>)))}</>}
    </div></div>;
  }

  const g = st.game, h = st.host, now = serverNow();
  const shown: number[] = st.draws.filter((d: any) => d.at <= now).map((d: any) => d.n);
  const stage = g.stages[g.stageIdx];
  const last = shown[shown.length - 1];
  const claims: any[] = h.claims || [];
  const stageClaims = claims.filter(c => c.stage === g.stageIdx && c.deal === g.dealNo);
  const winLeft = g.windowClosesAt ? Math.max(0, Math.ceil((g.windowClosesAt - now) / 1000)) : 0;
  const steps = g.phase === 'setup' || g.phase === 'doors' ? 0 : g.status === 'ended' ? 2 : 1;
  const prize = (x: any) => x?.prize ? `${PRIZE_ICON[x.prize.kind] || '🎁'} ${x.prize.title}` : 'بلا جائزة';
  const nextStage = g.stages[g.stageIdx + 1];
  // اختيار الورقة قبل التوزيع: ✓ اعتمد، … يتصفّح (تُعتمد الظاهرة أمامه)
  const pickedN = (h.players || []).filter((p: any) => p.picked === true).length;
  const playerChips = <div className="lk-chips">{h.players.length ? h.players.map((p: any) => <span key={p.playerId} className={`lk-chip ${p.picked === true ? 'ok' : ''}`}>
    {h.choosing ? (p.picked === true ? '✓ ' : '… ') : ''}{p.name}{p.via === 'preview' ? ' · تجربة' : p.via === 'geo' ? ' 📍' : p.via === 'booking' ? ' 🎟️' : ''}</span>) : <span className="lk-hint">بانتظار أوّل الداخلين…</span>}</div>;
  const pickHint = <p className="lk-hint">كلّ لاعب يختار ورقته من {AR(h.settings.cardChoices || 4)}. ✓ اعتمد ورقته، و… ما زال يتصفّح: حين تضغط التوليد تُعتمد له الورقة الظاهرة أمامه.</p>;

  let title = g.title, meta = `المرحلة ${g.stageIdx + 1} من ${g.stages.length} · ${stage?.label || ''}`;
  let body: React.ReactNode = null, pri: [string, string, string, boolean?] | null = null, sec2: [string, string] | null = null;
  const winsOf = (i: number) => (st.winners || []).filter((y: any) => y.stage === i && (y.kind || 'win') === 'win');
  const ladder = <div className="lk-chips">{g.stages.map((x: any, i: number) => {
    const ws = winsOf(i);
    return <span key={i} className={`lk-chip ${i === g.stageIdx ? 'on' : ws.length ? 'ok' : ''}`}>{i + 1} · {x.label}{ws.length ? ` ✓ ${ws.map((w: any) => w.name).join('، ')}` : i === g.stageIdx && x.prize ? ` · ${prize(x)}` : ''}</span>;
  })}</div>;
  const near: NearRow[] = h.near || [];
  const HOW: Record<string, string> = { first: 'الأسرع ضغطاً', shared: 'تقاسموا الجائزة', draw: 'بالقرعة', leader: 'من الليدر' };
  const claimLog = (list: any[], titleTxt: string) => list.length ? sec(titleTxt, <>{list.slice(0, 12).map(c => (
    <div key={c.id} className={`lk-row ${OUT[c.outcome]?.[1] || ''}`}><span className="n">#{c.cardNo ? String(c.cardNo).padStart(2, '0') : '—'}</span>
      <span className="t">{c.name} <span className="ltr">…{c.tail}</span><small>{c.valid ? `ضغط ${t2(c.pressAt)}${c.clamped ? ` (عُدّلت: ${c.clamped})` : ''} · وصل ${t2(c.arrivedAt)}` : REASON[c.reason] || c.reason}</small></span>
      <span className="r">{OUT[c.outcome]?.[0] || c.outcome}</span></div>))}</>, 'red', 'الشاشة لا تذكرها') : null;

  switch (g.phase) {
    case 'setup':
      title = `${g.title} · تجهيز`;
      body = <>{ladder}{sec('المراحل والجوائز', g.stages.map((x: any, i: number) => <div key={i} className="lk-row"><span className="n">{i + 1}</span><span className="t">{x.label}<small>{x.newCard ? 'ورقة جديدة' : 'بالورقة نفسها'}</small></span><span className="r">{prize(x)}</span></div>))}
        {sec('القواعد', <>
          <div className="lk-kv"><span>السحب</span><b>{h.settings.drawMode === 'auto' ? `تلقائيّ كلّ ${h.settings.autoSeconds} ث` : 'بضغطة لكلّ رقم'}</b></div>
          <div className="lk-kv"><span>نافذة المقارنة بعد أوّل «بينجو!»</span><b>{h.settings.claimWindowSec} ث</b></div>
          <div className="lk-kv"><span>الانضمام مفتوح حتّى الرقم</span><b>{h.settings.joinUntilDraw}</b></div>
          <div className="lk-kv"><span>التوهّج بعد</span><b>{h.settings.glowDelaySec} ث</b></div>
          <div className="lk-kv"><span>القفل</span><b>{h.settings.maxStrikes} ضغطات خاطئة ⇒ {h.settings.lockSec} ث</b></div>
          <p className="lk-hint">القواعد تُعدَّل من لوحة التحكّم قبل فتح الأبواب.</p></>)}
        {h.activityId ? <p className="lk-hint">🎟️ مربوطة بفعاليّة رقم {AR(h.activityId)}: الحاجزون يدخلون مباشرةً بلا رمز، ومن لم يحجز يدخل برمز القاعة.</p> : null}
        <button type="button" className="lk-btn line" onClick={() => setSheet('stages')}>عدّل المراحل والجوائز</button></>;
      pri = ['افتح الأبواب', 'الشاشة تعرض رمز الدخول', 'open'];
      break;
    case 'doors':
      title = `${g.title} · الدخول مفتوح`; meta = `رمز القاعة ${h.hallCode || '—'}`;
      body = <><div className="lk-stats"><div className="lk-stat on"><b>{st.joined}</b><small>دخلوا</small></div>
        {h.choosing && <div className="lk-stat"><b>{pickedN}</b><small>اعتمدوا ورقة</small></div>}
        <div className="lk-stat"><b dir="ltr">{h.hallCode || '—'}</b><small>رمز القاعة</small></div></div>
        {sec('من دخل', <>{playerChips}{h.choosing && pickHint}</>)}{ladder}</>;
      pri = [`ولّد أوراق المرحلة ${AR(1)}`, `${AR(st.joined)} داخلاً`, 'deal', st.joined === 0];
      break;
    case 'between':
      title = `${g.title} · المرحلة ${g.stageIdx + 1}`;
      body = <>{h.choosing && <div className="lk-stats"><div className="lk-stat on"><b>{st.joined}</b><small>داخلون</small></div><div className="lk-stat"><b>{pickedN}</b><small>اعتمدوا ورقة</small></div></div>}
        {ladder}{sec('التالية بورقة جديدة', <><p className="lk-hint">تُولَّد أوراق جديدة لكلّ الداخلين ({AR(st.joined)})، ويبدأ السحب من الصفر.</p>{h.choosing && <>{playerChips}{pickHint}</>}</>)}</>;
      pri = [`ولّد أوراق المرحلة ${AR(g.stageIdx + 1)}`, stage?.label || '', 'deal'];
      break;
    case 'ready':
      title = `${g.title} · الأوراق جاهزة`;
      body = <><div className="lk-big"><b>{st.cards}</b><small>ورقة وُلّدت</small></div>{ladder}</>;
      pri = ['ابدأ السحب', `عدّ ${AR(h.settings.countdownSec)} ثمّ أوّل رقم`, 'start'];
      break;
    case 'drawing': case 'checking': {
      const checking = g.phase === 'checking';
      const counting = !shown.length && st.draws.length;
      title = `${g.title} · ${checking ? 'نجمع الضغطات' : 'السحب'}`; meta = `${stage?.label} · ${prize(stage)}`;
      body = <>
        {checking && sec(`«بينجو!» — النتيجة بعد ${AR(winLeft)} ث`, <>{stageClaims.filter(c => c.valid).map(c => <div key={c.id} className="lk-row ok"><span className="n">#{String(c.cardNo).padStart(2, '0')}</span><span className="t">{c.name}<small>ضغط {t2(c.pressAt)} · وصل {t2(c.arrivedAt)}</small></span><span className="r">صحيحة</span></div>)}
          <p className="lk-hint">نجمع كلّ الضغطات {h.settings.claimWindowSec} ثانية بعد أوّل ضغطة صحيحة، والفوز لأبكرها لحظةً لا لأسبقها وصولاً.</p></>, 'gold')}
        <div className="lk-big"><b dir="ltr">{counting ? '…' : last ? `${LET(last)} ${last}` : '—'}</b><small>{counting ? 'العدّ على الشاشة' : `الرقم ${AR(shown.length)} من ${AR(75)}`}</small></div>
        {shown.length > 0 && sec('قريبون من الفوز', <NearList near={near} />, '', 'الشاشة لا تذكرهم')}
        {ladder}
        <div className="lk-seg" role="radiogroup">
          <button type="button" className={!g.auto ? 'on' : ''} aria-pressed={!g.auto} onClick={() => g.auto && act('auto', { on: false })}>بضغطة<small>رقم لكلّ ضغطة</small></button>
          <button type="button" className={g.auto ? 'on' : ''} aria-pressed={g.auto} onClick={() => !g.auto && act('auto', { on: true })}>تلقائيّ<small>كلّ {AR(h.settings.autoSeconds)} ث</small></button>
        </div>
        <Mini drawn={shown} />
        {claimLog(claims.filter(c => !c.valid && c.deal === g.dealNo), 'ضغطات خاطئة')}
        {h.players.some((p: any) => p.lockedUntil && p.lockedUntil > now) && sec('مقفلون مؤقّتاً', h.players.filter((p: any) => p.lockedUntil && p.lockedUntil > now).map((p: any) =>
          <div key={p.playerId} className="lk-row no"><span className="t">{p.name}<small>{AR(Math.ceil((p.lockedUntil - now) / 1000))} ث</small></span><button type="button" className="lk-btn" onClick={() => act('unlock', { playerId: p.playerId })}>فكّ القفل</button></div>))}
      </>;
      if (checking) pri = [`نجمع الضغطات… ${AR(winLeft)}`, 'السحب متوقّف حتّى النتيجة', 'draw', true];
      else if (g.auto) { pri = ['تلقائيّ', `رقم كلّ ${AR(h.settings.autoSeconds)} ث`, 'draw', true]; sec2 = ['⏸ إيقاف', 'auto-off']; }
      else pri = [shown.length || !st.draws.length ? 'اسحب الرقم التالي' : 'العدّ جارٍ…', last ? `آخر رقم: ${LET(last)} ${last}` : '', 'draw', !!counting];
      break;
    }
    case 'tie': {
      const race = stageClaims.filter(c => c.valid && c.outcome === 'pending').sort((a, b) => a.pressAt - b.pressAt || a.arrivedAt - b.arrivedAt);
      title = `${g.title} · ضغطات متقاربة`; meta = `${stage?.label} · ${prize(stage)}`;
      body = race.length ? <><TieDecision key={`${g.stageIdx}-${g.dealNo}-${race.map(c => c.id).join('.')}`} race={race} tieMs={h.settings.tieMs || 1000}
        prizeTitle={stage?.prize?.title || null} busy={busy} act={act} />{ladder}</> : <p className="lk-hint">لحظة…</p>;
      pri = ['بانتظار قرارك', 'السحب متوقّف حتّى تحسم', 'decide', true];
      break;
    }
    case 'won': {
      const ws = (h.winners || []).filter((x: any) => x.stage === g.stageIdx && x.kind === 'win');
      const lws = winsOf(g.stageIdx);
      const cons = (h.winners || []).filter((x: any) => x.stage === g.stageIdx && x.kind === 'consolation');
      const winIds = new Set<number>(ws.map((x: any) => x.playerId));
      const how = ws[0]?.how || 'first';
      const race = stageClaims.filter(c => c.valid).sort((a, b) => a.pressAt - b.pressAt);
      title = `${g.title} · ${ws.length > 1 ? 'فائزون' : 'فائز'}`; meta = `${stage?.label} · ${prize(stage)}`;
      body = <>{sec(`فاز ${ws.map((w: any) => w.name).join(' و') || ''}`, <>
        <div className="lk-chips"><span className="lk-chip ok">{HOW[how] || how}{how === 'shared' ? ` (${AR(ws.length)})` : ''}</span>
          {how === 'draw' && ws[0]?.pool?.length ? <span className="lk-chip">القرعة بين: {ws[0].pool.join('، ')}</span> : null}</div>
        <div className="lk-wcards">{lws.map((lw: any) => lw.grid ? <div key={lw.name + lw.cardNo}>{lws.length > 1 && <b className="lk-wname">{lw.name}</b>}
          <WCard grid={lw.grid} cells={lw.cells} drawn={shown} no={lw.cardNo} /></div> : null)}</div>
        {ws.map((w: any) => <div key={w.playerId} className="lk-row ok"><span className="n">{card(w.cardNo)}</span>
          <span className="t">{w.name} <span className="ltr">…{w.tail}</span><small>{w.prize?.title || 'بلا جائزة'}</small></span><span className="r" dir="ltr">{w.code || '—'}</span></div>)}
        {lws.length === 1 && lws[0].afterMs != null && <div className="lk-kv"><span>ضغط بعد اكتمال ورقته</span><b>{(lws[0].afterMs / 1000).toFixed(1)} ث</b></div>}</>, 'ok')}
        {race.length > 1 && sec('الضغطات الصحيحة بالترتيب', race.map((c, i) => <div key={c.id} className={`lk-row ${c.outcome === 'won' ? 'ok' : ''}`}><span className="n">{AR(i + 1)}</span><span className="t">{c.name}<small>ضغط {t2(c.pressAt)} · وصل {t2(c.arrivedAt)}</small></span><span className="r">{c.outcome === 'won' ? 'فاز' : `بعده بـ ${((c.pressAt - race[0].pressAt) / 1000).toFixed(2)} ث`}</span></div>))}
        {sec('الأقرب إلى الفوز', <NearList near={near} winners={winIds} onGift={r => setGift(r.playerId)} />, '', 'لاختيار الترضية')}
        <Consolation players={h.players || []} near={near} prizes={h.prizes || []} given={cons} preset={gift} busy={busy} act={act} winners={winIds} />
        {ladder}</>;
      pri = nextStage ? [`أكمل: ${nextStage.label}`, nextStage.newCard ? 'بورقة جديدة' : 'بالأوراق نفسها', 'next'] : ['أنهِ البنجو', 'الشاشة تعرض فائزي الليلة', 'next'];
      break;
    }
    default:
      title = `${g.title} · انتهى`; meta = `${AR((h.winners || []).filter((w: any) => w.kind === 'win').length)} فائزاً`;
      body = <>{sec('الفائزون', h.winners.length ? h.winners.map((w: any) => <div key={`${w.stage}-${w.playerId}-${w.kind}`} className={`lk-row ${w.kind === 'win' ? 'ok' : ''}`}><span className="n">{AR(w.stage + 1)}</span>
          <span className="t">{w.name} <span className="ltr">…{w.tail}</span><small>{g.stages[w.stage]?.label} · {w.kind === 'consolation' ? 'ترضية' : HOW[w.how] || ''}{w.prize?.title ? ` · ${w.prize.title}` : ''}</small></span><span className="r" dir="ltr">{w.code || '—'}</span></div>) : <p className="lk-hint">لا فائزين.</p>)}
        {(h.winners || []).some((w: any) => w.kind === 'win') && <Consolation players={h.players || []} near={[]} prizes={h.prizes || []} given={[]} preset={gift} busy={busy} act={act} winners={new Set()} />}</>;
  }

  const sSrc = so?.src === 'leader' ? 'leader' : 'tv';
  const sOk = sSrc === 'leader' ? leaderSnd.ready : !!so?.tvReady;
  const sNote = sSrc === 'leader'
    ? (leaderSnd.ready ? 'الصوت مفتوح على جوالك' : 'الصوت مقفول على جوالك: اضغط «افتح الصوت على جوالي»')
    : so?.tvReady ? 'شاشة الصوت متّصلة وصوتها مفتوح'
      : so?.tvSeen ? 'شاشة الصوت متّصلة بس صوتها مقفول: اضغط على الشاشة مرّة بالماوس'
        : 'ما في شاشة صوت: افتح شاشة العرض على اللابتوب الموصول بالسمّاعات، واضغط فيها «🔊 الصوت من هاي الشاشة»';

  return <div className="bnhost">
    <div dir="rtl" className={`${embedded ? 'relative h-full min-h-[600px]' : 'fixed inset-0'} z-[30] bg-[#050505] text-[#efe8da] flex ${g.theme === 'launch' ? 'lk-tue' : ''}`} style={{ fontFamily: 'Tajawal, system-ui, sans-serif' }}
      onClickCapture={() => { if (sSrc === 'leader' && !leaderSnd.ready) leaderSnd.unlock(); }}>
      <div className="relative flex-1 flex flex-col min-w-0">
        <header className="flex items-center gap-2 px-3 pb-2.5 bg-[#0b0a08] border-b border-[#2a241c]" style={{ paddingTop: 10 }}>
          <div className="flex-1 min-w-0"><b className="block truncate text-[20px] leading-tight text-[#C5A059]" style={{ fontFamily: 'Amiri, serif' }}>{title}</b><small className="block truncate text-[12.5px] text-[#9a8f7e]">{meta}</small></div>
          {g.isTest && <span className="rounded-xl border px-2 py-0.5 text-[12px] font-bold text-[#E39A5B] border-[#5a3a1c]">تجربة</span>}
          {g.status !== 'ended' && <button type="button" aria-label="صوت الفقرات" onClick={() => setSheet('sound')}
            className={`rounded-xl border px-2 py-0.5 text-[13px] font-bold ${sOk ? 'text-[#9fd39a] border-[#2c4a2a]' : 'text-[#E39A5B] border-[#5a3a1c]'}`}>
            🔊 {sSrc === 'leader' ? 'جوالي' : 'الشاشة'}{sOk ? '' : ' ⚠️'}</button>}
          <span className="rounded-xl border px-2 py-0.5 text-[13px] font-bold tabular-nums text-[#9a8f7e] border-[#2a241c]">👥 {st.joined}</span>
        </header>
        <main className="cockpit-body flex-1 overflow-y-auto px-3 pt-2.5 pb-4 flex flex-col gap-2.5 w-full max-w-[720px] mx-auto">
          <nav aria-label="خطوات الليلة" className="grid grid-cols-3 gap-1.5">{['الأبواب', 'المراحل', 'الختام'].map((t, k) => (
            <div key={t} className="flex flex-col gap-1 text-right"><i className={`block h-1 rounded ${k <= steps ? 'bg-[#C5A059]' : 'bg-[#2a241c]'}`} /><span className={`text-[12.5px] font-bold whitespace-nowrap ${k === steps ? 'text-[#C5A059]' : 'text-[#9a8f7e]'}`}>{k + 1} {t}</span></div>))}</nav>
          {err && <p className="lk-hint" role="alert" style={{ color: '#f0a3a6' }}>{err}</p>}
          {body}
        </main>
        <footer className="flex gap-2 px-3 pt-2.5 bg-[#0b0a08] border-t border-[#2a241c]" style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}>
          <button type="button" aria-label="الأدوات" className="w-14 min-h-[54px] rounded-[15px] border border-[#2a241c] bg-[#1a1612] text-[21px]" onClick={() => setSheet('tools')}>☰</button>
          {g.status !== 'ended' && ['drawing', 'won', 'between', 'ready'].includes(g.phase) && <button type="button" aria-label="فقرة بين الأرقام" className="min-h-[54px] rounded-[15px] border border-[#C5A059] bg-[#1a1612] px-3 text-[14.5px] font-bold text-[#C5A059]" onClick={() => setFqOpen(true)}>🎤 فقرة</button>}
          {sec2 && <button type="button" className="min-h-[54px] rounded-[15px] border border-[#2a241c] bg-[#1a1612] px-3 text-[14.5px] font-bold disabled:opacity-40" disabled={busy} onClick={() => act(sec2![1] === 'auto-off' ? 'auto' : sec2![1], sec2![1] === 'auto-off' ? { on: false } : {})}>{sec2[0]}</button>}
          {pri && <button type="button" className="flex-1 min-h-[54px] rounded-[15px] border border-[#C5A059] bg-[#C5A059] text-[#110d08] text-[16px] font-bold px-3 disabled:opacity-40" disabled={busy || !!pri[3]} onClick={() => act(pri![2])}>
            {pri[0]}{pri[1] && <small className="block text-[11.5px] font-medium">{pri[1]}</small>}</button>}
        </footer>
      </div>
      {(sheet === 'stages' || sheet === 'nights') && <div className="lk-sheet"><div className="bk" onClick={() => setSheet('')} /><section role="dialog" aria-modal="true">
        <div className="hd"><h4>{sheet === 'stages' ? 'المراحل والجوائز' : 'الليالي ونوعها'}</h4><button type="button" className="x" aria-label="إغلاق" onClick={() => setSheet('')}>✕</button></div>
        <div className="bd">{sheet === 'stages'
          ? <StageEditor key={`${g.id}-${g.stageIdx}`} gameId={g.id} status={g.status} stageIdx={g.stageIdx} prizes={h.prizes || []} onClose={() => { setSheet(''); pull(); }} />
          : <NightsPicker onOpen={id => { setSheet(''); setSt(null); setGid(id); }} />}</div></section></div>}
      {(fqOpen || st.interlude) && g.status !== 'ended' && <FakaratHost gameId={g.id} onClose={() => setFqOpen(false)} />}
      {sheet === 'sound' && <div className="lk-sheet"><div className="bk" onClick={() => setSheet('')} /><section role="dialog" aria-modal="true">
        <div className="hd"><h4>🔊 صوت الفقرات</h4><button type="button" className="x" aria-label="إغلاق" onClick={() => setSheet('')}>✕</button></div>
        <div className="bd">
          <p className="lk-hint">من وين يطلع صوت الفقرات (المقاطع والمؤثّرات)؟ بتقدر تغيّره بأيّ وقت.</p>
          <div className="lk-seg" role="radiogroup" aria-label="مصدر الصوت">
            <button type="button" className={sSrc === 'tv' ? 'on' : ''} aria-pressed={sSrc === 'tv'} onClick={() => sSrc !== 'tv' && soundAct({ src: 'tv' })}>شاشة العرض<small>اللابتوب الموصول بالسمّاعات</small></button>
            <button type="button" className={sSrc === 'leader' ? 'on' : ''} aria-pressed={sSrc === 'leader'} onClick={() => { leaderSnd.unlock(); if (sSrc !== 'leader') soundAct({ src: 'leader' }); }}>جوالي<small>سمّاعته أو البلوتوث الموصول</small></button>
          </div>
          <p className="lk-hint" role="status" style={{ color: sOk ? '#9fd39a' : '#E39A5B' }}>{sOk ? '✓ ' : '⚠️ '}{sNote}</p>
          {sSrc === 'leader' && <>
            {!leaderSnd.ready && <button type="button" className="lk-btn" onClick={() => leaderSnd.unlock()}>افتح الصوت على جوالي</button>}
            <p className="lk-hint">خلّي هالصفحة مفتوحة وقدّامك، والجوال مش مقفول الشاشة. على الآيفون الصوت بيطلع حتّى لو زرّ الصامت مفعّل. الآن: {leaderSnd.status.t}</p>
          </>}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="lk-btn line" onClick={() => (sSrc === 'leader' ? leaderSnd.test() : soundAct({ cmd: 'test' }))}>جرّب الصوت</button>
            <button type="button" className="lk-btn line" onClick={() => (sSrc === 'leader' ? leaderSnd.stop() : soundAct({ cmd: 'hush' }))}>أسكت الصوت الآن</button>
          </div>
          {sSrc === 'tv' && <p className="lk-hint">«جرّب الصوت» بيطلّع نغمة من شاشة الصوت نفسها، فبتعرف إنها شغّالة قبل الفقرة.</p>}
        </div></section></div>}
      {sheet === 'tools' && <div className="lk-sheet"><div className="bk" onClick={() => setSheet('')} /><section role="dialog" aria-modal="true">
        <div className="hd"><h4>أدوات الليدر</h4><button type="button" className="x" aria-label="إغلاق" onClick={() => setSheet('')}>✕</button></div>
        <div className="bd">
          {g.status !== 'ended' && <button type="button" className="lk-btn line" onClick={() => setSheet('stages')}>المراحل والجوائز<small style={{ display: 'block', fontSize: 11.5, fontWeight: 500 }}>عدّل ما لم يبدأ وأضف مراحل</small></button>}
          <button type="button" className="lk-btn" onClick={() => setSheet('nights')}>الليالي ونوعها</button>
          <div className="lk-kv"><span>شاشة القاعة</span><b dir="ltr">/bingo/tv</b></div>
          {g.status !== 'ended' && <button type="button" className="lk-btn line" onClick={() => setSheet('sound')}>🔊 صوت الفقرات<small style={{ display: 'block', fontSize: 11.5, fontWeight: 500 }}>من شاشة العرض أو من جوالك</small></button>}
          <div className="lk-kv"><span>رابط اللاعبين</span><b dir="ltr">/bingo</b></div>
          {g.status !== 'ended' && <><p className="lk-hint" style={{ marginTop: 4 }}>الخطِر بضغطة مطوّلة:</p>
            <Hold label="اضغط مطوّلاً: أنهِ البنجو الآن" onDone={() => act('end')} />
            {g.isTest && <Hold label="اضغط مطوّلاً: أعد التجربة من الصفر" onDone={() => act('reset')} />}</>}
        </div></section></div>}
    </div></div>;
}
