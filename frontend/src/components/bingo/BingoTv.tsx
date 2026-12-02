'use client';
// 📺 شاشة القاعة للبنجو — لوحة ١٩٢٠×١٠٨٠ تُصغَّر لتملأ مكانها. بلا لمس، تُقرأ من آخر القاعة.
// • 🔊 صوت الفقرات (قرار المالك 2026-12-02): إذا الليدر اختار «شاشة العرض»، الشاشة اللي انضغط عليها زرّ الصوت هي مصدره
//   (اللابتوب الموصول بالسمّاعات). باقي الشاشات صامتة. المتصفّح بيطلب ضغطة وحدة بالماوس لفتح الصوت.
// • تصميمها المعتمد في المحاكاة: ألوان شاشة العرض الحاليّة (أسود، ذهبيّ، أقواس حمراء، شعار النادي)،
//   ونسخة ليلة الإطلاق (theme=launch) على ألوان «المسرح الأسود».
// • تُستعمل وحدها في /bingo/tv، أو تُركَّب داخل شاشات ليلة الإطلاق: <BingoTv fill="parent" />
// • الأسماء الأولى فقط، ولا اسم أثناء جمع الضغطات (r8).
import { useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useBingoLive } from './useBingoLive';
import { API, LET, PATTERN_ICON, PATTERN_HINT, PRIZE_ICON, serverNow, type LiveState, type LiveStage, type LiveWinner } from './bingo-client';
import './bingo-tv.css';
import FakaratTv from '../fakarat/FakaratTv';
import { TYPE_LABEL } from '../fakarat/fakarat-client';
import { useInterludeSound } from '../fakarat/useInterludeSound';

/** رقم ثابت لهالشاشة (يميّزها لمّا تصير مصدر الصوت) */
function tvDev() {
  const gen = () => 'tv-' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  try { let d = localStorage.getItem('bingo_tv_dev'); if (!d || !/^[\w-]{8,64}$/.test(d)) { d = gen(); localStorage.setItem('bingo_tv_dev', d); } return d; } catch { return gen(); }
}

const W = 1920, H = 1080;

function useFit(ref: React.RefObject<HTMLDivElement>) {
  const [k, setK] = useState({ s: 1, x: 0, y: 0 });
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const fit = () => { const w = el.clientWidth, h = el.clientHeight; const s = Math.min(w / W, h / H) || 1; setK({ s, x: (w - W * s) / 2, y: (h - H * s) / 2 }); };
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, [ref]);
  return k;
}

const Brk = () => <span className="brk"><i /><i /><i /><i /></span>;
const Brand = ({ big }: { big?: boolean }) => (
  <div className={`brand ${big ? 'big' : ''}`}><img src="/mafia_logo.png" alt="" /><div className="wm"><b>MAFIA</b><span>{'CLUB'.split('').map(l => <i key={l}>{l}</i>)}</span></div></div>
);
const PatIcon = ({ p, sm }: { p: string; sm?: boolean }) => {
  const on = new Set(PATTERN_ICON[p] || []);
  return <div className={`pi ${sm ? 'sm' : ''}`}>{Array.from({ length: 25 }, (_, i) => <i key={i} className={on.has(i) ? 'on' : ''} />)}</div>;
};
const prizeTxt = (st?: LiveStage | null) => st?.prize ? `${PRIZE_ICON[st.prize.kind] || '🎁'} ${st.prize.title}` : '';
const Bg = ({ tue }: { tue: boolean }) => <><div className="bg" />{tue && <div className="cone" />}<div className="vig" />{tue && <div className="frame" />}</>;

const winsOf = (s: LiveState, i: number) => s.winners.filter(x => x.stage === i && (x.kind || 'win') === 'win');
function Ladder({ s }: { s: LiveState }) {
  const g = s.game!; if (g.stages.length < 2) return <span />;
  return <div className="lad">{g.stages.map((st, i) => {
    const ws = winsOf(s, i);
    return <span key={i} className={i === g.stageIdx ? 'now' : i < g.stageIdx ? 'done' : ''}>{i + 1} · {st.label}{ws.length ? <em> ✓ {ws.map(w => w.name).join('، ')}</em> : null}</span>;
  })}</div>;
}
/** القرعة على الشاشة: الأسماء تدور ثلاث ثوانٍ بعد قرار الليدر ثمّ تقف على الفائز */
const SPIN_MS = 3400;
function useSpin(pool: string[] | null | undefined, from: number) {
  const [t, setT] = useState(() => serverNow());
  const live = !!pool?.length && t < from + SPIN_MS;
  useEffect(() => {
    if (!pool?.length || serverNow() >= from + SPIN_MS) return;
    const h = setInterval(() => { const x = serverNow(); setT(x); if (x >= from + SPIN_MS) clearInterval(h); }, 70);
    return () => clearInterval(h);
  }, [pool, from]);
  if (!live) return null;
  const k = t - from, step = Math.floor(k / (70 + k / 18));
  return pool![step % pool!.length];
}
function Top({ s, sub }: { s: LiveState; sub?: string }) {
  const g = s.game!, tue = g.theme === 'launch';
  return <header className="top"><div className="ttl"><b className={tue ? 'gold' : ''}>{g.title}</b><small>{sub ?? `المرحلة ${g.stageIdx + 1} من ${g.stages.length}`}</small></div>
    <Ladder s={s} />{tue ? <div className="club">نادي المافيا</div> : <Brand />}</header>;
}
function Board({ drawn }: { drawn: number[] }) {
  const set = new Set(drawn), last = drawn[drawn.length - 1];
  return <div className="board">{[0, 1, 2, 3, 4].map(r => <div className="brow" key={r}><b className="L">{'BINGO'[r]}</b>
    {Array.from({ length: 15 }, (_, c) => { const n = r * 15 + c + 1; return <i key={n} className={`bc ${set.has(n) ? 'on' : ''} ${n === last ? 'last' : ''}`}>{n}</i>; })}</div>)}</div>;
}
function Balls({ drawn }: { drawn: number[] }) {
  const last = drawn[drawn.length - 1], prev = drawn.slice(-5, -1).reverse();
  return <section className="ballz">
    {last ? <div className="ball new" key={last}><small>{LET(last)}</small><b>{last}</b></div> : <div className="ball wait"><small>—</small><b>?</b></div>}
    <p className="cnt">الرقم <b className="lat">{drawn.length}</b> من <span className="lat">75</span></p>
    <div className="prev">{prev.map(n => <div className="pb" key={n}><small>{LET(n)}</small><b>{n}</b></div>)}</div>
  </section>;
}
function Patz({ st }: { st: LiveStage }) {
  return <div className="patz noir"><PatIcon p={st.pattern} /><div className="tx"><b>{st.patternLabel}</b><small>{PATTERN_HINT[st.pattern]}</small></div>{st.prize && <span className="prize">{prizeTxt(st)}</span>}</div>;
}
function Foot({ s, drawn, joinUrl, paused }: { s: LiveState; drawn: number[]; joinUrl: string; paused?: boolean }) {
  const g = s.game!, n = drawn.length;
  return <footer className="foot">
    {paused ? <div className="pill pause"><span className="dot" />السحب متوقّف للفقرة</div> : n < g.settings.joinUntilDraw
      ? <div className="pill join"><span className="qr"><QRCodeSVG value={joinUrl} bgColor="#ffffff" fgColor="#111111" /></span><span className="dot" />الانضمام مفتوح حتّى الرقم <b>{g.settings.joinUntilDraw}</b>{g.hallCode ? <> · الرمز <b>{g.hallCode}</b></> : null}</div>
      : <div className="pill shut"><span className="dot" />أُغلق الانضمام لهذه المرحلة</div>}
    {g.auto ? <div className="pill">سحب تلقائيّ كلّ <b>{g.settings.autoSeconds}</b> ثوانٍ</div> : <div className="pill"><b>{s.cards}</b> ورقة في المرحلة</div>}
    <div className="pill fp"><span>المرحلة</span>{g.stageIdx + 1}/{g.stages.length}</div>
  </footer>;
}
function WinCard({ grid, cells, drawn, no }: { grid: number[]; cells: number[]; drawn: number[]; no: number }) {
  const set = new Set(drawn), w = new Set(cells || []);
  return <div className="wcard"><div className="h">{'BINGO'.split('').map(l => <b key={l}>{l}</b>)}</div>
    <div className="g">{grid.map((n, i) => n === 0 ? <i key={i} className={`f ${w.has(i) ? 'w' : ''}`}>✦</i> : <i key={i} className={`${set.has(n) ? 'on' : ''} ${w.has(i) ? 'w' : ''}`}>{n}</i>)}</div>
    <div className="no"><span>الورقة كما علّمها صاحبها</span><b>#{String(no).padStart(2, '0')}</b></div></div>;
}
const Confetti = () => <div className="confetti">{Array.from({ length: 34 }, (_, i) => <i key={i} style={{ left: `${(i * 29) % 100}%`, background: ['#C5A059', '#ecd398', '#8A0303', '#efe9dc'][i % 4], animationDelay: `${(i * .17) % 3}s`, animationDuration: `${2.6 + (i % 5) * .3}s` }} />)}</div>;

function Scene({ s, now, shown, joinUrl }: { s: LiveState; now: number; shown: number[]; joinUrl: string }) {
  const g = s.game!, tue = g.theme === 'launch', st = g.stages[g.stageIdx];
  const prevNames = useRef<Set<string> | null>(null);
  const live = (extra?: React.ReactNode) => <><Bg tue={tue} /><Top s={s} /><main className="lv"><Balls drawn={shown} /><section className="boardz"><Board drawn={shown} />{st && <Patz st={st} />}</section></main><Foot s={s} drawn={shown} joinUrl={joinUrl} />{extra}</>;

  // الفقرة بين الأرقام: الرأس والشرائط كما هي، والفقرة مكان الكرة واللوحة
  if (s.interlude && g.phase !== 'setup' && g.phase !== 'ended') return <><Bg tue={tue} /><Top s={s} sub={`فقرة بين الأرقام · ${TYPE_LABEL[s.interlude.type]}`} /><FakaratTv iv={s.interlude} now={now} names={s.names} /><Foot s={s} drawn={shown} joinUrl={joinUrl} paused /></>;

  if (g.phase === 'setup') return <><Bg tue={tue} /><div className="mid" style={{ justifyContent: 'flex-start', paddingTop: 120 }}><Brand big /><div className="k" style={{ marginTop: 40 }}>الليلة</div><h1>{g.title}</h1><p>الأبواب تُفتح قريباً</p></div></>;

  if (g.phase === 'doors') {
    const J = s.names, prev = prevNames.current; prevNames.current = new Set(J);
    if (tue) return <><Bg tue /><div style={{ position: 'absolute', top: 70, left: 0, right: 0, textAlign: 'center', zIndex: 2 }} className="club">نادي المافيا</div>
      <div className="cdqr"><div className="q"><QRCodeSVG value={joinUrl} bgColor="#ffffff" fgColor="#111111" /></div><div className="t1">امسح… وخذ ورقتك</div><div className="t2">ادخل بحسابك في النادي، والجائزة تُسجَّل باسمك</div>{g.hallCode && <div className="t3">أو اكتب الرمز <b className="lat">{g.hallCode}</b></div>}</div>
      <div className="tue-main"><div className="tonight">الليلة</div><div className="big gold">{g.title}</div>
        <div className="sub">{g.stages.map(x => x.label).join('، ثمّ ')} · الجائزة في حساب الفائز فوراً</div>
        <div className="joined"><b>{s.joined}</b><span>دخلوا</span></div><div className="tick">{J.slice(-6).map(n => <span key={n}>{n}</span>)}</div></div></>;
    const shownN = J.slice(-18), more = J.length - shownN.length;
    return <><Bg tue={false} /><div className="lb-hd"><div className="k">الليلة</div><h1>{g.title}</h1><p>امسح الرمز وادخل بحسابك لتأخذ ورقتك · <b>الأسماء الأولى فقط</b></p></div>
      <div className="lb-sub"><h3>دخلوا الآن</h3><hr /><span>الورقة تُولَّد للجميع معاً حين يبدأ الليدر المرحلة</span></div>
      <div className="names">{!J.length && <span className="more">بانتظار أوّل الداخلين…</span>}{more > 0 && <span className="more">و{more} قبلهم</span>}
        {shownN.map(n => <div key={n} className={`nm ${prev && !prev.has(n) ? 'new' : ''}`}><span className="av">{n[0]}</span>{n}</div>)}</div>
      <div className="prz">{g.stages.slice(0, 3).map((x, i) => <span key={i}><PatIcon p={x.pattern} sm />{i + 1} · {x.label}{x.prize ? <> ← <b>{prizeTxt(x)}</b></> : null}</span>)}</div>
      <div className="lbar noir"><Brk /><Brand /><div className="qm"><div className="qrbox"><QRCodeSVG value={joinUrl} bgColor="#ffffff" fgColor="#111111" /></div><div><p>امسح وادخل بحسابك · أو اكتب الرمز</p><div className="code">{g.hallCode || '—'}</div></div></div>
        <div className="cnt"><p>دخلوا</p><div><b>{s.joined}</b></div></div></div></>;
  }

  if (g.phase === 'ready' || g.phase === 'between') {
    const done = g.phase === 'ready';
    return <><Bg tue={tue} /><Top s={s} /><div className="mid" style={{ paddingTop: 150 }}>
      <div className="k">المرحلة {g.stageIdx + 1} · {st?.patternLabel}{st?.prize ? ` · ${prizeTxt(st)}` : ''}</div>
      <h2>{done ? 'وُزّعت الأوراق كلّها' : 'المرحلة التالية بورقة جديدة'}</h2>
      <div style={{ display: 'grid', placeItems: 'center', height: 260, font: '800 46px/1.3 var(--text)', color: done ? '#8fbf86' : 'var(--muted)' }}>
        {done ? <>✓ لكلّ حاضر ورقته على جوّاله<br /><span style={{ fontSize: 30, color: 'var(--muted)', fontWeight: 500 }}>الليدر يبدأ السحب الآن</span></> : 'الليدر يولّد الأوراق بعد قليل'}</div>
      {done && <div className="dcount"><b>{s.cards}</b><span>ورقة</span></div>}</div></>;
  }

  if (g.phase === 'drawing' && !shown.length) {
    const first = s.draws[0]; const left = first ? Math.max(1, Math.ceil((first.at - now) / 1000)) : g.settings.countdownSec;
    return <><Bg tue={tue} /><Top s={s} /><div className="mid" style={{ paddingTop: 110 }}><div className="k">أوّل رقم بعد</div><div className="giant" key={left}>{left}</div>
      <p>{st?.patternLabel}{st?.prize ? ` · ${prizeTxt(st)}` : ''} · <b>{s.cards}</b> ورقة</p></div></>;
  }
  if (g.phase === 'drawing') return live();
  if (g.phase === 'checking') {
    const left = g.windowClosesAt ? Math.max(0, Math.ceil((g.windowClosesAt - now) / 1000)) : 0;
    return live(<div className="ov"><div className="bg2" style={{ fontFamily: 'var(--disp)', fontWeight: 700 }}>بينجو!</div>
      <p>نجمع كلّ الضغطات ونقارن لحظاتها · <b className="lat">{left}</b></p><div className="spin" /><small>الفوز لأسرع ضغطة · السحب متوقّف حتّى النتيجة</small></div>);
  }
  if (g.phase === 'tie') {
    return live(<div className="ov"><div className="bg2" style={{ fontFamily: 'var(--disp)', fontWeight: 700 }}>ضغطات متقاربة</div>
      <p><b className="lat">{s.pending}</b> ضغطات صحيحة بفارق أجزاء من الثانية</p><div className="spin" /><small>الليدر يحسم الآن · السحب متوقّف</small></div>);
  }
  if (g.phase === 'won') return <Won s={s} shown={shown} live={live} />;
  // ended
  return <><Bg tue={tue} /><div className="two" style={{ top: 70 }}><div className="col"><Brand />
    <div style={{ font: '700 110px/1.1 var(--disp)', color: 'var(--gold)', textShadow: '0 0 40px rgba(138,3,3,.4)' }}>انتهى البنجو</div>
    <div style={{ font: '500 38px/1.4 var(--text)', color: '#cfc6b4' }}>شكراً لكم · القسائم في حسابات الفائزين</div></div>
    <div className="col"><div className="panel noir"><h3>فائزو الليلة</h3>{s.winners.some(w => (w.kind || 'win') === 'win') ? g.stages.map((x, i) => {
      const ws = winsOf(s, i); if (!ws.length) return null;
      const cons = s.winners.filter(w => w.stage === i && w.kind === 'consolation');
      return <div className="row" key={i}><PatIcon p={x?.pattern || 'line'} sm /><div className="nm2">{ws.map(w => w.name).join(' و')}
        <small>المرحلة {i + 1} · {x?.label}{ws[0].how === 'shared' ? ' · تقاسموها' : ws[0].how === 'draw' ? ' · بالقرعة' : ''}{cons.length ? ` · ترضية: ${cons.map(c => c.name).join('، ')}` : ''}</small></div>{x?.prize && <span className="pz">{prizeTxt(x)}</span>}</div>;
    }) : <p style={{ font: '500 30px var(--text)', color: 'var(--muted)' }}>لا فائزين</p>}</div></div></div></>;
}

function Won({ s, shown, live }: { s: LiveState; shown: number[]; live: (x?: React.ReactNode) => React.ReactNode }) {
  const g = s.game!, st = g.stages[g.stageIdx];
  const ws: LiveWinner[] = winsOf(s, g.stageIdx);
  const cons = s.winners.filter(x => x.stage === g.stageIdx && x.kind === 'consolation');
  const w = ws[0];
  const spin = useSpin(w?.how === 'draw' ? w.pool : null, g.phaseAt);
  if (!w) return <>{live()}</>;
  if (spin) return <>{live(<div className="win"><div className="wt drawing"><span className="stamp">قرعة</span><div className="who spin" key={spin}>{spin}</div>
    <div className="what">قرعة بين {w.pool!.length}: {w.pool!.join('، ')}</div><div className="det">ضغطوا بفارق أجزاء من الثانية، والليدر اختار القرعة</div></div></div>)}</>;
  const shared = w.how === 'shared' && ws.length > 1;
  return <>{live(<div className="win"><Confetti /><div className="wt"><span className="stamp">BINGO</span>
    <div className={`who ${shared ? 'many' : ''}`}>{ws.map(x => x.name).join(' و')}</div>
    <div className="what">{shared ? `تقاسموا جائزة ${st?.patternLabel}` : `فاز بـ${st?.patternLabel}`}</div>{w.prize && <span className="prize">{prizeTxt(st)}{shared ? ` ÷ ${ws.length}` : ''}</span>}
    <div className="det">{w.how === 'draw' ? <>فاز بالقرعة بين {w.pool?.join('، ')}</> : shared ? <>ضغطوا بفارق أجزاء من الثانية، فتقاسموا الجائزة</>
      : <>اكتملت الورقة عند الرقم <b>{shown.length}</b>{w.afterMs != null ? <> · ضُغط بعده بـ <b>{(w.afterMs / 1000).toFixed(1)}</b> ثانية</> : null}</>}
      <br />{w.prize ? 'القسيمة في الحساب الآن · بلا ورق' : 'الأسرع ضغطاً يفوز'}</div>
    {cons.length > 0 && <div className="cons">🎁 جائزة ترضية: {cons.map(c => c.name).join('، ')}</div>}</div>
    {!shared && w.grid && <WinCard grid={w.grid} cells={w.cells} drawn={shown} no={w.cardNo} />}</div>)}</>;
}

export default function BingoTv({ gameId, fill = 'window', joinPath = '/bingo' }: { gameId?: number | null; fill?: 'window' | 'parent'; joinPath?: string }) {
  const [dev] = useState(() => (typeof window === 'undefined' ? '' : tvDev()));
  const soundRef = useRef<{ gid: number; mine: boolean; ready: boolean } | null>(null);
  // شاشة الصوت بتبلّغ مع كلّ سؤال: لعبتها وجهازها وهل صوتها مفتوح (الليدر بيشوف الحالة)
  const { s, now, shown } = useBingoLive(gameId, { interludeFast: true, query: () => { const x = soundRef.current; return x?.mine ? `sg=${x.gid}&sd=${dev}&sa=${x.ready ? 1 : 0}` : ''; } });
  const so = s?.game?.sound;
  const mine = !!s?.game && so?.src === 'tv' && so.dev === dev;
  const snd = useInterludeSound(s?.interlude ?? null, mine, so?.cmd);
  soundRef.current = s?.game ? { gid: s.game.id, mine, ready: snd.ready } : null;
  const open = !!s?.game && s.game.status !== 'ended';
  // زرّ الصوت: على شاشة الصوت لو صوتها مقفول، وعلى غيرها لو ما في شاشة صوت جاهزة
  const pill = open && so?.src === 'tv' ? (mine ? (!snd.ready ? 'unlock' : '') : (!so?.tvReady ? 'claim' : '')) : '';
  const [claiming, setClaiming] = useState(false);
  const claimSound = async () => {
    snd.unlock(); // من الضغطة نفسها
    if (mine || !s?.game) return;
    setClaiming(true);
    try { await fetch(`${API}/api/bingo/tv-sound`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gameId: s.game.id, dev }) }); } catch { /* السؤال الجاي بيبيّن */ }
    setClaiming(false);
  };
  const wrap = useRef<HTMLDivElement>(null);
  const k = useFit(wrap);
  const joinUrl = useMemo(() => (typeof window !== 'undefined' ? window.location.origin : '') + joinPath, [joinPath]);
  const drawn = shown.map(d => d.n);
  const tue = s?.game?.theme === 'launch';
  return <div ref={wrap} className="bntv" style={{ position: fill === 'window' ? 'fixed' : 'absolute', inset: 0, background: '#000', overflow: 'hidden' }}
    onClick={() => { if (mine && !snd.ready) snd.unlock(); }}>
    <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, transformOrigin: '0 0', transform: `translate(${k.x}px,${k.y}px) scale(${k.s})` }}>
      <div className={`tv ${tue ? 'tue' : ''}`}>
        {!s ? <><Bg tue={false} /><div className="mid"><Brand big /></div></>
          : !s.game ? <><Bg tue={false} /><div className="mid" style={{ justifyContent: 'flex-start', paddingTop: 140 }}><Brand big /><div className="k" style={{ marginTop: 50 }}>البنجو</div><h2>لا لعبة الآن</h2></div></>
            : <Scene s={s} now={now} shown={drawn} joinUrl={joinUrl} />}
      </div>
    </div>
    {pill && <button type="button" className={`snd-pill ${pill}`} disabled={claiming} onClick={e => { e.stopPropagation(); claimSound(); }}>
      {pill === 'unlock' ? '🔊 اضغط هون لتشغيل صوت الفقرات' : '🔊 الصوت من هاي الشاشة؟ اضغط هون'}</button>}
  </div>;
}
