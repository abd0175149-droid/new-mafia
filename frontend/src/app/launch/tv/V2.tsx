'use client';
// 📺 شاشة التلفاز — التصميم الثاني «ديكو نوار» (٢٠٢٦-١١-٣٠، المالك: «الموجود ضعيف، بدي إشي احترافي»).
// عصر المافيا نفسه (العشرينيّات): هندسة الآرت ديكو الذهبيّة (إطار متدرّج الزوايا، شمسٌ ومراوح)، خطّ كوفيّ هندسيّ للعناوين
// والأرقام، والرقعة لصوت النبوءة. حركةٌ واحدة مميّزة بين المراحل: مصاريع ذهبيّة تنغلق وتنفتح كباب مصعد مسرحٍ قديم.
// بعد كشف الكروت تصير صورها خلفيّة المراحل التالية. التوقيت كلّه من ساعة السيرفر كما في التصميم الأوّل.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLaunch, countdown, toAr, cardSrc, CUE, type Line, type Card, type Prophecy } from '../useLaunch';
import { SyncText, saidAll, words } from '../Parts';
import './v2.css';

const SPIN_S = 7;
const HOLD = 0.12, VIS_LEAD = 0.06, ANCHOR = 0.42, FIN_AFTER = 1.2;
/** برنامج الليلة على شاشة الاستقبال (الأوقات بتوقيت عمّان) */
const PROGRAM_DEFAULT = [
  { at: '19:30', t: '٧:٣٠', label: 'الاستقبال' },
  { at: '20:30', t: '٨:٣٠', label: 'نادي المافيا وأرقام الموسم' },
  { at: '21:00', t: '٩:٠٠', label: 'كسر الختم' },
  { at: '21:30', t: '٩:٣٠', label: 'البنغو' },
];

// ── طبقات المسرح الثابتة ──────────────────────────────
/** غبار ذهبيّ في ضوء الكشّاف — لوحة واحدة خفيفة (٦٠ ذرّة، بلا ‎devicePixelRatio‎) */
function Dust() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = c.getContext('2d'); if (!ctx) return;
    let W = 0, H = 0, id = 0;
    const size = () => { W = c.width = Math.round(innerWidth / 2); H = c.height = Math.round(innerHeight / 2); };
    size(); addEventListener('resize', size);
    const P = Array.from({ length: 60 }, () => ({ x: Math.random(), y: Math.random(), r: 0.4 + Math.random() * 1.3, v: 0.00012 + Math.random() * 0.00035, d: Math.random() * 6.28, a: 0.15 + Math.random() * 0.5 }));
    const f = (t: number) => {
      ctx.clearRect(0, 0, W, H);
      for (const p of P) {
        p.y -= p.v; if (p.y < -0.02) { p.y = 1.02; p.x = Math.random(); }
        const x = (p.x + Math.sin(t / 4000 + p.d) * 0.012) * W, y = p.y * H;
        // أكثف تحت الكشّاف (الوسط) وأخفت عند الحوافّ
        const k = Math.max(0, 1 - Math.abs(p.x - 0.5) * 1.6);
        ctx.globalAlpha = p.a * (0.25 + 0.75 * k) * (0.6 + 0.4 * Math.sin(t / 900 + p.d));
        ctx.fillStyle = '#F3D894'; ctx.beginPath(); ctx.arc(x, y, p.r, 0, 6.283); ctx.fill();
      }
      id = requestAnimationFrame(f);
    };
    id = requestAnimationFrame(f);
    return () => { cancelAnimationFrame(id); removeEventListener('resize', size); };
  }, []);
  return <canvas className="x-dust" ref={ref} aria-hidden />;
}

/** الإطار: خطّان ذهبيّان بزوايا متدرّجة (آرت ديكو) وتاجٌ صغير في الأعلى */
function Frame() {
  // الزاوية المتدرّجة: ثلاث درجات للداخل
  const c = 'M0 64 L0 0 L64 0 M14 64 L14 30 L30 30 L30 14 L64 14 M30 46 L46 46 L46 30';
  return (
    <svg className="x-frame" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden>
      <rect x="22" y="22" width="1556" height="856" className="l1" />
      <rect x="34" y="34" width="1532" height="832" className="l2" />
      <g className="cn"><path d={c} transform="translate(22 22)" /><path d={c} transform="translate(1578 22) scale(-1 1)" />
        <path d={c} transform="translate(22 878) scale(1 -1)" /><path d={c} transform="translate(1578 878) scale(-1 -1)" /></g>
    </svg>
  );
}

/** شمسٌ ديكو: أشعّة بأطوال متناوبة (للشعار والفائز) */
function Sunburst({ cls = '' }: { cls?: string }) {
  const rays = Array.from({ length: 36 }, (_, i) => {
    const a = (i / 36) * Math.PI * 2, long = i % 2 === 0, r0 = 70, r1 = long ? 300 : 210, w = long ? 0.035 : 0.025;
    const p = (r: number, d: number) => `${500 + Math.cos(a + d) * r},${500 + Math.sin(a + d) * r}`;
    return <polygon key={i} points={`${p(r0, -w)} ${p(r1, 0)} ${p(r0, w)}`} />;
  });
  return <svg className={`x-sun ${cls}`} viewBox="0 0 1000 1000" aria-hidden>{rays}<circle cx="500" cy="500" r="62" /></svg>;
}

/** فاصل ديكو: خطٌّ يُرسم من الوسط وماسة في منتصفه */
function Rule() {
  return <svg className="x-rule" viewBox="0 0 600 24" aria-hidden><path d="M0 12 H262 M338 12 H600" /><path d="M300 2 L314 12 L300 22 L286 12 Z" /></svg>;
}

/** المصاريع: تنغلق ثمّ تنفتح عند تغيّر المرحلة (الحركة المميّزة للتصميم) */
function Shutter({ run }: { run: number }) {
  if (!run) return null;
  return <div className="x-shut" key={run} aria-hidden>{Array.from({ length: 10 }, (_, i) => <i key={i} style={{ animationDelay: `${Math.abs(i - 4.5) * 0.035}s` }} />)}</div>;
}

/** صور الكروت المكشوفة خلفيّةً (بعد كشفها رسميّاً فقط) */
function ArtWall({ cards, focus }: { cards: Card[]; focus?: Card | null }) {
  if (focus) return <div className="x-art focus" key={focus.key}><img src={cardSrc(focus.image)} alt="" /></div>;
  if (!cards.length) return null;
  const row = [...cards, ...cards, ...cards];
  return (
    <div className="x-art wall" aria-hidden>
      <div className="tr">{row.map((c, i) => <img key={i} src={cardSrc(c.image)} alt="" />)}</div>
    </div>
  );
}

// ── عدّاد العجلات (كعدّاد صالة القمار): كلّ خانة أسطوانة تدور إلى رقمها ──
function Odometer({ n, ms = 2200 }: { n: number; ms?: number }) {
  const digits = String(Math.max(0, Math.round(n))).split('').map(Number);
  const [go, setGo] = useState(false);
  useEffect(() => { const id = requestAnimationFrame(() => requestAnimationFrame(() => setGo(true))); return () => cancelAnimationFrame(id); }, []);
  return (
    <span className="x-odo" dir="ltr">
      {digits.map((d, i) => (
        <span className="cell" key={i}>
          {/* لفّتان كاملتان ثمّ الرقم: الخانات اليسرى تقف أخيراً */}
          <span className="reel" style={{ transform: `translateY(${go ? (-(20 + d) * 100) / 30 : 0}%)`, transitionDuration: `${ms - (digits.length - 1 - i) * 180}ms` }}>
            {Array.from({ length: 30 }, (_, k) => <span key={k}>{toAr(k % 10)}</span>)}
          </span>
        </span>
      ))}
    </span>
  );
}

// ── الاستقبال: العدّ إلى كسر الختم، والرمز، وبرنامج الليلة ──
function Countdown({ s, now }: { s: any; now: number }) {
  const left = s.breakAt ? new Date(s.breakAt).getTime() - now : null;
  const poll = !!(s.poll?.open && s.poll?.question);
  const total = Object.values(s.poll?.counts || {}).reduce((a: number, b: any) => a + Number(b || 0), 0) as number;
  const prog: any[] = s.program || PROGRAM_DEFAULT;
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(now));
  let cur = -1; prog.forEach((p, i) => { if (hm >= p.at) cur = i; });
  return (
    <>
      <div className="x-cd">
        <img className="seal" src="/launch/seal-intact.webp" alt="" />
        <div className="k">الليلة… الختم يُكسر الساعة ٩</div>
        <div className="clock">{left == null ? '٩:٠٠' : left > 0 ? countdown(left) : 'الآن'}</div>
        {poll ? (
          <div className="x-poll">
            <div className="q">{s.poll.question}</div>
            {(s.poll.options || []).map((o: any) => {
              const pct = total ? Math.round((Number(s.poll.counts?.[o.key] || 0) / total) * 100) : 0;
              return <div className="b" key={o.key}><span>{o.label}</span><i><b style={{ width: `${pct}%` }} /></i><em>{toAr(pct)}٪</em></div>;
            })}
            <div className="n">صوّت من الرمز — {toAr(total)} صوت حتّى الآن</div>
          </div>
        ) : (
          <ol className="x-prog">
            {prog.map((p, i) => <li key={i} className={i === cur ? 'on' : i < cur ? 'past' : ''}><b>{p.t}</b><span>{p.label}</span></li>)}
          </ol>
        )}
      </div>
      <div className="x-qr">
        <div className="pane"><img src="/launch/qr-launch.svg" alt="" /></div>
        <div className="q1">امسح… واستلم ورقتك</div>
        <div className="q2">ورقة مختومة تُفتح على جوّالك لحظة كسر الختم</div>
        <div className="q3">معك تطبيق النادي؟ افتحه واضغط «ليلة الإطلاق»</div>
      </div>
    </>
  );
}

// ── تعريف بالنادي ──
function Club({ s }: { s: any }) {
  const sl: any[] = s.club?.slides || []; const cur = sl[sl.length - 1];
  if (!cur) return <Idle />;
  return (
    <div className="x-center x-club" key={sl.length}>
      {cur.kicker && <div className="kick">{cur.kicker}</div>}
      {cur.num != null && <div className="num"><Odometer n={Number(cur.num)} /></div>}
      <div className={`ttl ${cur.num != null ? 'sm' : ''}`}>{cur.title}</div>
      {cur.text && <><Rule /><div className="txt">{cur.text}</div></>}
      <div className="dots">{Array.from({ length: s.club?.total || sl.length }, (_, i) => <i key={i} className={i < sl.length ? 'on' : ''} />)}</div>
    </div>
  );
}

// ── أرقام الموسم: الرقم الحاليّ بعدّاد العجلات، وما سبقه أوسمةٌ ديكو صغيرة ──
function Stats({ s }: { s: any }) {
  const it: any[] = s.stats?.items || []; const cur = it[it.length - 1];
  return (
    <div className="x-center x-stats">
      <div className="kick">{s.stats?.title || 'موسم العنقاء بالأرقام'}{s.stats?.sub ? <small>{s.stats.sub}</small> : null}</div>
      {cur && <div className="cur" key={it.length}>
        <div className="num"><Odometer n={Number(cur.n)} /></div>
        <div className="lab">{cur.label}</div>
        {cur.sub && <div className="sub">{cur.sub}</div>}
      </div>}
      <div className="meds">
        {Array.from({ length: s.stats?.total || it.length }, (_, i) => {
          const x = it[i]; const now = i === it.length - 1;
          return <div key={i} className={`med ${x ? 'on' : ''} ${now ? 'now' : ''}`}>{x && !now ? <><b>{toAr(x.n)}</b><span>{x.label}</span></> : null}</div>;
        })}
      </div>
    </div>
  );
}

// ── الشهادات: الشهادة بتصميمها المطبوع تحت الكشّاف، واسم صاحبها ولقبه بجانبها ──
function Certs({ s }: { s: any }) {
  const it: any[] = s.certs?.items || []; const cur = it[it.length - 1];
  const nameRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = nameRef.current; if (!el) return; el.style.fontSize = '';
    const max = el.parentElement!.clientWidth * (600 / 706); const w = el.scrollWidth;
    if (w > max) el.style.fontSize = `${Math.max(46 / 84, max / w) * parseFloat(getComputedStyle(el).fontSize)}px`;
  }, [cur?.name]);
  if (!cur) return <div className="x-center x-club"><div className="kick">الشهادات</div><div className="ttl">{s.certs?.title || 'شهادات الموسم'}</div></div>;
  return (
    <div className="x-certs" key={it.length}>
      <div className="easel">
        <div className="cert">
          {s.certs?.bg && <img src={cardSrc(s.certs.bg)} alt="" />}
          <div className="low">
            <div className="lead">بحضور العائلة كلّها، يُكرِّم نادي المافيا</div>
            <div className="nm" ref={nameRef}>{cur.name}</div>
            {cur.nick && <div className="nk"><span>بلقب </span>«<b>{cur.nick}</b>»</div>}
            {cur.proof && <div className="pf"><b>والدليل: </b>{cur.proof}</div>}
          </div>
          <i className="glint" />
        </div>
      </div>
      <div className="side">
        <div className="cnt">{s.certs?.title || 'شهادات الموسم'} — {toAr(it.length)} من {toAr(s.certs?.total || it.length)}</div>
        <div className="who">{cur.name}</div>
        {cur.nick && <div className="nick">{cur.nick}</div>}
        {cur.proof && <><Rule /><div className="proof">{cur.proof}</div></>}
      </div>
    </div>
  );
}

// ── حكاية نجوى (نفس منطق التصميم الأوّل: كلمةٌ مضاءة مع صوتها) ──
type NjWord = { text: string; line: number };
function najwaWords(lines: Line[], ws?: number[] | null, we?: number[] | null) {
  const W: NjWord[] = [];
  lines.forEach((l, k) => words(l.text).forEach(w => W.push({ text: w, line: k })));
  if (ws && we && ws.length === W.length && we.length === W.length) return { W, ws, we };
  const s: number[] = [], e: number[] = [];
  lines.forEach((l, k) => {
    const ix = W.map((w, i) => (w.line === k ? i : -1)).filter(i => i >= 0);
    const end = (lines[k + 1]?.t ?? l.t + 6) - 0.45; const len = ix.reduce((a, i) => a + W[i].text.length + 1, 0);
    let at = l.t;
    for (const i of ix) { const d = ((end - l.t) * (W[i].text.length + 1)) / Math.max(1, len); s[i] = at; e[i] = at + d * 0.85; at += d; }
  });
  return { W, ws: s, we: e };
}
function useWordPos(ws: number[], we: number[], startAt: number, serverNow: () => number) {
  const start = useRef(startAt); start.current = startAt;
  const [pos, setPos] = useState({ i: -1, on: false, fin: false });
  useEffect(() => {
    let id = 0;
    const f = () => {
      const t = (serverNow() - start.current) / 1000 + VIS_LEAD;
      let lo = 0, hi = ws.length - 1, i = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (ws[m] <= t) { i = m; lo = m + 1; } else hi = m - 1; }
      const on = i >= 0 && t <= we[i] + HOLD;
      const fin = ws.length > 0 && t > we[we.length - 1] + FIN_AFTER;
      setPos(p => (p.i === i && p.on === on && p.fin === fin ? p : { i, on, fin }));
      id = requestAnimationFrame(f);
    };
    id = requestAnimationFrame(f);
    return () => cancelAnimationFrame(id);
  }, [ws, we, serverNow]);
  return pos;
}
const wcls = (i: number, pos: { i: number; on: boolean }) => (i === pos.i && pos.on ? 'w c' : i <= pos.i ? 'w p' : 'w');

function NajwaReader({ lines, ws, we, startAt, serverNow }: { lines: Line[]; ws?: number[] | null; we?: number[] | null; startAt: number; serverNow: () => number }) {
  const N = useMemo(() => najwaWords(lines, ws, we), [lines, ws, we]);
  const pos = useWordPos(N.ws, N.we, startAt, serverNow);
  const box = useRef<HTMLDivElement>(null); const inner = useRef<HTMLDivElement>(null);
  const [y, setY] = useState<number | null>(null); const [rev, setRev] = useState(0); const [ready, setReady] = useState(false);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setRev(r => r + 1)); ro.observe(el);
    (document as any).fonts?.ready?.then(() => setRev(r => r + 1));
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setReady(true)));
    return () => { ro.disconnect(); cancelAnimationFrame(id); };
  }, []);
  useLayoutEffect(() => {
    const b = box.current, root = inner.current; if (!b || !root) return;
    const w = root.querySelector<HTMLElement>(`[data-i="${Math.max(0, pos.i)}"]`); if (!w) return;
    let top = 0; for (let n: HTMLElement | null = w; n && n !== root; n = n.offsetParent as HTMLElement | null) top += n.offsetTop;
    const target = b.clientHeight * ANCHOR - (top + w.offsetHeight / 2);
    setY(o => (o != null && Math.abs(o - target) < 0.5 ? o : target));
  }, [pos.i, rev]);
  return (
    <div className={`nj x-nj${ready && y != null ? ' ready' : ''}`} ref={box}>
      <div className="nj-in" ref={inner} style={{ transform: `translateY(${y ?? 0}px)`, opacity: y == null ? 0 : 1 }}>
        {lines.map((l, k) => (
          <p key={k} className={`nj-l${l.kind === 'verse' ? ' v' : ''}`}>
            {N.W.map((w, i) => (w.line === k ? <Fragment key={i}><span data-i={i} className={wcls(i, pos)}>{w.text}</span>{' '}</Fragment> : null))}
          </p>
        ))}
      </div>
    </div>
  );
}

function Break({ s, e, now, serverNow }: { s: any; e: number; now: number; serverNow: () => number }) {
  const p: Prophecy = s.prophecy || { lines: [] };
  const lines: Line[] = p.lines || [];
  const lead = Number(p.lead ?? 4);
  const startAt = typeof p.at === 'number' ? p.at : s.stageAt + lead * 1000;
  const t = (now - startAt) / 1000;
  const N = najwaWords(lines, p.ws, p.we);
  const tEnd = N.we.length ? N.we[N.we.length - 1] : 0;
  const reading = lines.length > 0 && t >= -0.8 && t < tEnd + 2.5;
  const done = lines.length > 0 && t >= tEnd + 2.5;
  const cracked = e >= 1.3;
  const big = !reading;
  return (
    <>
      {e >= 1.3 && e < 3.2 && <div className="x-flash" />}
      {cracked && e < 8 && <Sunburst cls="burst" />}
      <div className="x-center x-break" style={{ justifyContent: big ? 'center' : 'flex-start', paddingTop: big ? 0 : '4vh' }}>
        {!cracked
          ? <img className={`seal ${e >= 0.6 ? 'crack' : 'breath'}`} src="/launch/seal-intact.webp" alt="" style={{ width: '19vw' }} />
          : <img className="seal in" src="/launch/seal-broken.webp" alt="" style={{ width: big ? (done ? '11vw' : '17vw') : '5vw' }} />}
        {e >= 2 && s.title && <div className="mark" style={{ fontSize: big ? '9vw' : '3.4vw' }}>{s.title}</div>}
        {reading && <NajwaReader lines={lines} ws={p.ws} we={p.we} startAt={startAt} serverNow={serverNow} />}
        {done && s.motto && <><Rule /><div className="motto">{s.motto}</div></>}
      </div>
    </>
  );
}

// ── الكروت ──
type Seg = { text?: string | null; cls: string };
const okTimes = (segs: Seg[], ws?: number[] | null, we?: number[] | null) => {
  const n = segs.reduce((a, g) => a + words(g.text).length, 0);
  return !!ws && !!we && n > 0 && ws.length === n && we.length === n;
};
function ClipWords({ segs, ws, we, startAt, serverNow }: { segs: Seg[]; ws: number[]; we: number[]; startAt: number; serverNow: () => number }) {
  const pos = useWordPos(ws, we, startAt, serverNow);
  let n = 0;
  return (
    <div className={`cw x-cw${pos.fin ? ' fin' : ''}`}>
      {segs.map((g, k) => (
        <div key={k} className={g.cls}>
          {words(g.text).map(w => { const i = n++; return <Fragment key={i}><span className={wcls(i, pos)}>{w}</span>{' '}</Fragment>; })}
        </div>
      ))}
    </div>
  );
}

function Cards({ s, e, now, serverNow }: { s: any; e: number; now: number; serverNow: () => number }) {
  const clipEl = (cue: number) => (typeof s.clipAt === 'number' ? (now - s.clipAt) / 1000 : e - cue);
  const clipStart = (cue: number) => (typeof s.clipAt === 'number' ? s.clipAt : s.stageAt + cue * 1000);
  const cards: Card[] = s.cards || [];
  const total = Number(s.cardsTotal || 5);
  const cur = s.cardIndex >= 0 ? cards[s.cardIndex] : null;
  const slots = (
    <div className="x-slots">
      {Array.from({ length: total }).map((_, i) => (
        <div key={i} className={`slot ${i === s.cardIndex ? 'now' : ''} ${cards[i] ? 'open' : ''}`}>
          {cards[i] ? <img src={cardSrc(cards[i].image)} alt="" /> : <img className="lg" src="/launch/logo-gold.svg" alt="" />}
        </div>
      ))}
    </div>
  );
  if (!cur) {
    const ci = s.cardsIntro; const segs: Seg[] = [{ text: ci?.text, cls: 'ci' }];
    return (
      <>
        <div className="x-center x-intro">
          <div className="fan">{Array.from({ length: total }).map((_, i) => <div key={i} className="fc" style={{ '--i': i - (total - 1) / 2 } as any}><img src="/launch/logo-gold.svg" alt="" /></div>)}</div>
          <div className="ttl"><b>{toAr(total)}</b> كروت جديدة</div>
          {ci?.text && <div className="cap">{okTimes(segs, ci.ws, ci.we)
            ? <ClipWords segs={segs} ws={ci.ws} we={ci.we} startAt={clipStart(CUE.intro)} serverNow={serverNow} />
            : <SyncText text={ci.text} wt={ci.wt} el={clipEl(CUE.intro)} />}</div>}
        </div>
      </>
    );
  }
  const el = clipEl(CUE.card);
  const nN = words(cur.name).length, sN = words(cur.slogan).length;
  const segs: Seg[] = [{ text: cur.name, cls: 'nm' }, { text: cur.slogan, cls: 'sl' }, { text: cur.text, cls: 'tx' }];
  const timed = okTimes(segs, cur.ws, cur.we);
  return (
    <>
      <div className="x-card">
        <div className="flip" key={cur.key}>
          <div className="in">
            <div className="face"><img src={cardSrc(cur.image)} alt={cur.name} /><i className="glint" /></div>
            <div className="back cardback"><img src="/launch/logo-gold.svg" alt="" /></div>
          </div>
        </div>
        <div className="info" key={cur.key + '-i'}>
          <div className="cnt">الكرت {toAr(s.cardIndex + 1)} من {toAr(total)}</div>
          {timed
            ? <ClipWords segs={segs} ws={cur.ws!} we={cur.we!} startAt={clipStart(CUE.card)} serverNow={serverNow} />
            : <div className="cw x-cw fin">
                <div className={`nm sw${saidAll(cur.wt, 0, nN, el) ? ' on' : ''}`}>{cur.name}</div>
                <div className="sl"><SyncText text={cur.slogan} wt={cur.wt} from={nN} el={el} /></div>
                <div className="tx"><SyncText text={cur.text} wt={cur.wt} from={nN + sN} el={el} /></div>
              </div>}
          {cur.entry && saidAll(cur.wt, 0, nN + sN + words(cur.text).length, el) && <div className="en">{cur.entry}</div>}
        </div>
      </div>
      {slots}
    </>
  );
}

// ── الكروت معاً: مروحةٌ كيد لاعب الورق ──
function Lineup({ s }: { s: any }) {
  const cards: Card[] = s.cards || []; const n = cards.length;
  return (
    <div className="x-center x-lineup">
      <div className="kick">كروت الموسم الجديد</div>
      <div className="hand">
        {cards.map((c, i) => (
          <div className="hc" key={c.key} style={{ '--i': i - (n - 1) / 2, animationDelay: `${0.15 + i * 0.12}s` } as any}>
            <img src={cardSrc(c.image)} alt={c.name} />
          </div>
        ))}
      </div>
      <div className="names">{cards.map(c => <span key={c.key}>{c.name}</span>)}</div>
    </div>
  );
}

// ── السحب: بكرةٌ كآلة القمار تقف على الفائز ──
function Draw({ s, e }: { s: any; e: number }) {
  const winner = s.winner?.name || '';
  const reel = useMemo(() => {
    const others: string[] = (s.drawNames || []).filter((x: string) => x !== winner);
    const base = others.length ? others : [winner];
    const out: string[] = []; for (let i = 0; i < 44; i++) out.push(base[(i * 7) % base.length]);
    out.push(winner); out.push(base[0] || winner); return out;
  }, [s.drawNames, winner]);
  const done = e >= SPIN_S;
  const p = Math.min(1, Math.max(0, e / SPIN_S)); const ease = 1 - Math.pow(1 - p, 3.2);
  const pos = ease * (reel.length - 2);   // موضع العنصر في وسط النافذة
  return (
    <div className="x-center x-draw">
      <div className="kick">{done ? 'الفائز' : (s.draw?.title || 'السحب بين من خمّن اسم الموسم')}</div>
      {done && <Sunburst cls="win" />}
      <div className={`reelbox ${done ? 'done' : ''}`}>
        <div className="win-w">
          {reel.map((name, i) => {
            const d = i - pos; if (Math.abs(d) > 2.6) return null;
            return <div key={i} className={`it ${done && i === reel.length - 2 ? 'w' : ''}`} style={{ transform: `translateY(${d * 100}%)`, opacity: 1 - Math.min(1, Math.abs(d) * 0.42) }} dir="auto">{name}</div>;
          })}
        </div>
      </div>
      {done && <div className="prize">{s.draw?.prize || 'مبروك'}</div>}
    </div>
  );
}

// ── البنغو: لافتة مسرحٍ تضيء حرفاً حرفاً، ثمّ التلفاز يفتح شاشة البنغو ──
function Bingo({ s }: { s: any }) {
  useEffect(() => {
    const url = s.bingo?.tv; if (!url) return;
    const t = setTimeout(() => { window.location.href = url; }, 4200);
    return () => clearTimeout(t);
  }, [s.bingo?.tv]);
  return (
    <div className="x-center x-bingo">
      <div className="kick">والآن</div>
      <div className="marquee" dir="ltr">{'BINGO'.split('').map((ch, i) => <span key={i} style={{ animationDelay: `${0.25 + i * 0.32}s` }}>{ch}</span>)}</div>
      <div className="txt">افتح كرت البنغو على جوّالك… بحساب النادي</div>
    </div>
  );
}

function Idle() {
  return (
    <div className="x-center x-idle">
      <Sunburst cls="slow" />
      <img className="logo" src="/launch/logo-gold.svg" alt="" />
      <div className="nm">نادي المافيا</div>
    </div>
  );
}

function End({ s }: { s: any }) {
  return (
    <div className="x-center x-end">
      <img className="seal" src="/launch/seal-broken.webp" alt="" />
      {s.title && <div className="mark">{s.title}</div>}
      {s.motto && <div className="motto">{s.motto}</div>}
      {s.end?.text && <><Rule /><div className="txt">{s.end.text}</div></>}
    </div>
  );
}

export default function TvV2() {
  const { state: live, serverNow, error } = useLaunch<any>(600, false, 'tv');
  // المرحلة المعروضة تتأخّر ٤٨٠ ملّي ثانية عن الحقيقيّة حين تتغيّر: المصاريع تنغلق على القديمة ثمّ تنفتح على الجديدة
  const [shown, setShown] = useState<any>(null);
  const [shut, setShut] = useState(0);
  const latest = useRef<any>(null); latest.current = live;
  useEffect(() => {
    if (!live) return;
    if (!shown || shown.stage === live.stage) { setShown(live); return; }
    // كسر الختم والبنغو لحظتان قائمتان بذاتهما: بلا مصاريع
    if (live.stage === 'break' || live.stage === 'bingo' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setShown(live); return; }
    setShut(x => x + 1);
    const t = setTimeout(() => setShown(latest.current), 480);
    return () => clearTimeout(t);
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = shown;
  const now = serverNow();
  const e = s ? (now - s.stageAt) / 1000 : 0;
  const view = s ? `${s.stage}:${s.seq}` : '';
  if (!s) return <div className="tv t2"><div className="x-bg" /><Frame /><div className="x-center"><div className="kick">{error ? 'جارٍ الاتّصال…' : ''}</div></div></div>;
  const cards: Card[] = s.cards || [];
  const after = ['lineup', 'draw', 'bingo', 'end'].includes(s.stage);
  const focus = s.stage === 'cards' && s.cardIndex >= 0 ? cards[s.cardIndex] : null;
  return (
    <div className={`tv t2 st-${s.stage}`}>
      <div className="x-bg" />
      {(after || focus) && <ArtWall cards={cards} focus={focus} />}
      <div className="x-cone" />
      <Dust />
      <div className="x-stage" key={view}>
        {s.stage === 'idle' && <Idle />}
        {s.stage === 'countdown' && <Countdown s={s} now={now} />}
        {s.stage === 'club' && <Club s={s} />}
        {s.stage === 'stats' && <Stats s={s} />}
        {s.stage === 'certs' && <Certs s={s} />}
        {s.stage === 'break' && <Break s={s} e={e} now={now} serverNow={serverNow} />}
        {s.stage === 'cards' && <Cards s={s} e={e} now={now} serverNow={serverNow} />}
        {s.stage === 'lineup' && <Lineup s={s} />}
        {s.stage === 'draw' && <Draw s={s} e={e} />}
        {s.stage === 'bingo' && <Bingo s={s} />}
        {s.stage === 'end' && <End s={s} />}
      </div>
      <div className="x-vign" />
      <Frame />
      <Shutter run={shut} />
    </div>
  );
}
