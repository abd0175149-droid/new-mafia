'use client';
// 📺 شاشة التلفاز — التصميم الثاني «ديكو نوار» (٢٠٢٦-١١-٣٠، المالك: «بدي إشي عصري واحترافي، أنيميشن وموشن جرافكس»).
// عصر المافيا نفسه (العشرينيّات) بلغة افتتاحيّات مسلسلات الجريمة: جوٌّ سينمائيّ يُرسم على كرت الشاشة (دخانٌ وضوءٌ
// يعبر الستائر)، جمرٌ ذهبيّ ينفجر في اللحظات الكبيرة، عناوين تُخطّ بالذهب ثمّ تمتلئ، أرقامٌ تدور كعدّاد صالة القمار،
// وانتقالٌ سينمائيّ بين المراحل (ضبابيّة + ضوءٌ أفقيّ يعبر). بعد كشف الكروت تصير صورها خلفيّة المراحل التالية.
// التوقيت ومزامنة الصوت كما في التصميم الأوّل تماماً (ساعة السيرفر، ws/we، بدء المقطع الفعليّ).
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useLaunch, countdown, toAr, cardSrc, CUE, type Line, type Card, type Prophecy } from '../useLaunch';
import { SyncText, saidAll, words } from '../Parts';
import { Atmos, Embers, Streak, KT, DrawTitle, FlipClock, Odometer, burst, type Mood } from './fx';
import './v2.css';

const SPIN_S = 7;
const HOLD = 0.12, VIS_LEAD = 0.06, ANCHOR = 0.42, FIN_AFTER = 1.2;
const EASE_IO = [0.77, 0, 0.175, 1] as const;
const EASE_OUT = [0.23, 1, 0.32, 1] as const;
/** برنامج الليلة على شاشة الاستقبال (بتوقيت عمّان) */
const PROGRAM_DEFAULT = [
  { at: '19:30', t: '٧:٣٠', label: 'الاستقبال' },
  { at: '20:30', t: '٨:٣٠', label: 'نادي المافيا وأرقام الموسم' },
  { at: '21:00', t: '٩:٠٠', label: 'كسر الختم' },
  { at: '21:30', t: '٩:٣٠', label: 'البنغو' },
];
/** مزاج الضوء لكلّ مرحلة (الجوّ يتدرّج إليه ببطء) */
const MOODS: Record<string, Mood> = {
  idle: { light: 0.7, blinds: 0.9, warm: 0.3, spot: 0.5 },
  countdown: { light: 0.95, blinds: 1, warm: 0.4, spot: 0.6 },
  club: { light: 1, blinds: 0.55, warm: 0.55, spot: 0.5 },
  stats: { light: 1.05, blinds: 0.45, warm: 0.6, spot: 0.5 },
  certs: { light: 1.1, blinds: 0.35, warm: 0.7, spot: 0.72 },
  break: { light: 0.8, blinds: 0.8, warm: 0.2, spot: 0.5 },
  cards: { light: 0.65, blinds: 0.25, warm: 0.5, spot: 0.74 },
  lineup: { light: 1.05, blinds: 0.4, warm: 0.65, spot: 0.5 },
  draw: { light: 1.1, blinds: 0.3, warm: 0.7, spot: 0.5 },
  bingo: { light: 1.25, blinds: 0, warm: 0.85, spot: 0.5 },
  end: { light: 0.9, blinds: 0.7, warm: 0.5, spot: 0.5 },
};
const once = new Set<string>();
/** انفجار جمرٍ مرّةً واحدة لكلّ لحظة (المكوّن يُعاد رسمه كثيراً) */
function burstOnce(key: string, x: number, y: number, n = 70, power = 1) { if (once.has(key)) return; once.add(key); burst(x, y, n, power); }

/** زوايا ديكو متدرّجة تُخطّ عند البداية */
function Corners() {
  const c = 'M0 70 L0 0 L70 0 M14 70 L14 30 L30 30 L30 14 L70 14';
  return (
    <svg className="x-corners" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden>
      {[[22, 22, 1, 1], [1578, 22, -1, 1], [22, 878, 1, -1], [1578, 878, -1, -1]].map(([x, y, a, b], i) => <path key={i} d={c} transform={`translate(${x} ${y}) scale(${a} ${b})`} />)}
    </svg>
  );
}

/** فاصل ديكو يُخطّ من الوسط */
function Rule({ d = 0 }: { d?: number }) {
  return <svg className="x-rule" viewBox="0 0 600 24" style={{ ['--d' as any]: `${d}s` }} aria-hidden><path d="M300 12 H40 M300 12 H560" /><path d="M300 2 L314 12 L300 22 L286 12 Z" /></svg>;
}

/** صور الكروت المكشوفة خلفيّةً (بعد كشفها رسميّاً فقط) */
function ArtWall({ cards, focus }: { cards: Card[]; focus?: Card | null }) {
  if (focus) return <motion.div className="x-art focus" key={focus.key} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 1.6 }}><img src={cardSrc(focus.image)} alt="" /></motion.div>;
  if (!cards.length) return null;
  const row = [...cards, ...cards, ...cards];
  return (
    <motion.div className="x-art wall" key="wall" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 2 }} aria-hidden>
      <div className="tr">{row.map((c, i) => <img key={i} src={cardSrc(c.image)} alt="" />)}</div>
    </motion.div>
  );
}

/** بطاقة مشهدٍ داخل مرحلة (شريحة/رقم/شهادة/كرت): تتبدّل بضبابيّة وانزلاقٍ قصير */
function Step({ k, children, className = '' }: { k: string | number; children: React.ReactNode; className?: string }) {
  return (
    <AnimatePresence mode="wait">
      <motion.div key={k} className={className} initial={{ opacity: 0, filter: 'blur(14px)', y: 24 }} animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
        exit={{ opacity: 0, filter: 'blur(12px)', y: -18 }} transition={{ duration: 0.7, ease: EASE_OUT }}>{children}</motion.div>
    </AnimatePresence>
  );
}

// ── البداية ──
function Idle() {
  return (
    <div className="x-center x-idle">
      <div className="halo" />
      <img className="logo" src="/launch/logo-gold.svg" alt="" />
      <DrawTitle text="نادي المافيا" className="nm" d={0.4} />
    </div>
  );
}

// ── الاستقبال: العدّ إلى كسر الختم، والرمز، وخطّ برنامج الليلة ──
function Countdown({ s, now }: { s: any; now: number }) {
  const left = s.breakAt ? new Date(s.breakAt).getTime() - now : null;
  const poll = !!(s.poll?.open && s.poll?.question);
  const total = Object.values(s.poll?.counts || {}).reduce((a: number, b: any) => a + Number(b || 0), 0) as number;
  const prog: any[] = s.program || PROGRAM_DEFAULT;
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(now));
  const mins = (x: string) => { const [h, m] = x.split(':').map(Number); return h * 60 + m; };
  const nowM = mins(hm), a = mins(prog[0].at), b = mins(prog[prog.length - 1].at);
  const frac = Math.max(0, Math.min(1, (nowM - a) / Math.max(1, b - a)));
  let cur = -1; prog.forEach((p, i) => { if (hm >= p.at) cur = i; });
  return (
    <>
      <div className="x-cd">
        <div className="seal-w"><img className="seal" src="/launch/seal-intact.webp" alt="" /></div>
        <div className="k"><KT text="الليلة… الختم يُكسر الساعة ٩" d={0.3} /></div>
        <div className="clock">{left == null ? '٩:٠٠' : left > 0 ? <FlipClock text={countdown(left)} /> : 'الآن'}</div>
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
          <div className="x-tl">
            <div className="line"><i style={{ width: `${frac * 100}%` }} /></div>
            <ol>{prog.map((p, i) => <li key={i} className={i === cur ? 'on' : i < cur ? 'past' : ''} style={{ animationDelay: `${0.6 + i * 0.12}s` }}><em /><b>{p.t}</b><span>{p.label}</span></li>)}</ol>
          </div>
        )}
      </div>
      <div className="x-qr">
        <div className="card"><div className="pane"><img src="/launch/qr-launch.svg" alt="" /></div><i className="sheen" /></div>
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
    <div className="x-center x-club">
      <Step k={sl.length} className="x-stepc">
        {cur.kicker && <div className="kick"><KT text={cur.kicker} d={0.15} /></div>}
        {cur.num != null && <div className="num"><Odometer n={Number(cur.num)} onDone={() => burst(0.5, 0.42, 80)} /></div>}
        <DrawTitle text={cur.title} className={cur.num != null ? 'ttl sm' : 'ttl'} d={cur.num != null ? 1.2 : 0.2} />
        {cur.text && <><Rule d={cur.num != null ? 1.8 : 0.9} /><div className="txt"><KT text={cur.text} d={cur.num != null ? 2 : 1.1} step={0.05} /></div></>}
      </Step>
      <div className="dots">{Array.from({ length: s.club?.total || sl.length }, (_, i) => <i key={i} className={i < sl.length ? 'on' : ''} />)}</div>
    </div>
  );
}

// ── أرقام الموسم ──
function Stats({ s }: { s: any }) {
  const it: any[] = s.stats?.items || []; const cur = it[it.length - 1];
  return (
    <div className="x-center x-stats">
      <div className="kick"><DrawTitle text={s.stats?.title || 'موسم العنقاء بالأرقام'} className="st" d={0.1} />{s.stats?.sub ? <small>{s.stats.sub}</small> : null}</div>
      {cur && <Step k={it.length} className="cur">
        <div className="num"><Odometer n={Number(cur.n)} onDone={() => burst(0.5, 0.45, 90)} /></div>
        <div className="lab"><KT text={cur.label} d={1.4} /></div>
        {cur.sub && <div className="sub"><KT text={cur.sub} d={1.8} step={0.05} /></div>}
      </Step>}
      <div className="meds">
        {Array.from({ length: s.stats?.total || it.length }, (_, i) => {
          const x = it[i]; const now = i === it.length - 1;
          return <div key={i} className={`med ${x ? 'on' : ''} ${now ? 'now' : ''}`}>{x && !now ? <><b>{toAr(x.n)}</b><span>{x.label}</span></> : null}</div>;
        })}
      </div>
    </div>
  );
}

// ── الشهادات ──
function Certs({ s }: { s: any }) {
  const it: any[] = s.certs?.items || []; const cur = it[it.length - 1];
  const nameRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = nameRef.current; if (!el) return; el.style.fontSize = '';
    const max = el.parentElement!.clientWidth * (600 / 706); const w = el.scrollWidth;
    if (w > max) el.style.fontSize = `${Math.max(46 / 84, max / w) * parseFloat(getComputedStyle(el).fontSize)}px`;
  }, [cur?.name]);
  useEffect(() => { if (!cur) return; const t = setTimeout(() => burstOnce('cert' + it.length + cur.name, 0.72, 0.5, 80), 900); return () => clearTimeout(t); }, [it.length, cur?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cur) return <div className="x-center x-club"><div className="kick">الشهادات</div><DrawTitle text={s.certs?.title || 'شهادات الموسم'} className="ttl" /></div>;
  return (
    <Step k={it.length} className="x-certs">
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
        <DrawTitle text={cur.name} className="who" d={0.5} />
        {cur.nick && <DrawTitle text={cur.nick} className="nick" font="ruqaa" d={1.3} />}
        {cur.proof && <><Rule d={2} /><div className="proof"><KT text={cur.proof} d={2.2} step={0.045} /></div></>}
      </div>
    </Step>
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
  useEffect(() => { if (cracked && e < 4) burstOnce('crack' + s.seq, 0.5, 0.45, 200, 1.6); }, [cracked]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {e >= 1.3 && e < 3.2 && <div className="x-flash" />}
      {cracked && e < 9 && <div className="x-ring" />}
      <div className="x-center x-break" style={{ justifyContent: big ? 'center' : 'flex-start', paddingTop: big ? 0 : '3.5vh' }}>
        {!cracked
          ? <div className="seal-w"><img className={`seal ${e >= 0.6 ? 'crack' : 'breath'}`} src="/launch/seal-intact.webp" alt="" style={{ width: '19vw' }} /></div>
          : <img className="seal in" src="/launch/seal-broken.webp" alt="" style={{ width: big ? (done ? '10vw' : '16vw') : '4.6vw' }} />}
        {e >= 2 && s.title && <div className={`mark-w ${big ? 'big' : 'sm'}`}><DrawTitle text={s.title} font="ruqaa" className="mark" d={0} /></div>}
        {reading && <NajwaReader lines={lines} ws={p.ws} we={p.we} startAt={startAt} serverNow={serverNow} />}
        {done && s.motto && <><Rule d={0.2} /><div className="motto"><KT text={s.motto} d={0.4} /></div></>}
      </div>
    </>
  );
}

// ── الكروت: نصّ الراوي بطريقة نجوى ──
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
  useEffect(() => { if (!cur) return; const t = setTimeout(() => burstOnce('card' + cur.key + s.seq, 0.78, 0.42, 110, 1.2), 1150); return () => clearTimeout(t); }, [cur?.key, s.seq]); // eslint-disable-line react-hooks/exhaustive-deps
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
      <div className="x-center x-intro">
        <div className="fan">{Array.from({ length: total }).map((_, i) => <div key={i} className="fc" style={{ '--i': i - (total - 1) / 2 } as any}><img src="/launch/logo-gold.svg" alt="" /><i className="sheen" /></div>)}</div>
        <DrawTitle text={`${toAr(total)} كروت جديدة`} className="ttl" d={1} />
        {ci?.text && <div className="cap">{okTimes(segs, ci.ws, ci.we)
          ? <ClipWords segs={segs} ws={ci.ws} we={ci.we} startAt={clipStart(CUE.intro)} serverNow={serverNow} />
          : <SyncText text={ci.text} wt={ci.wt} el={clipEl(CUE.intro)} />}</div>}
      </div>
    );
  }
  const el = clipEl(CUE.card);
  const nN = words(cur.name).length, sN = words(cur.slogan).length;
  const segs: Seg[] = [{ text: cur.name, cls: 'nm' }, { text: cur.slogan, cls: 'sl' }, { text: cur.text, cls: 'tx' }];
  const timed = okTimes(segs, cur.ws, cur.we);
  return (
    <>
      <div className="x-card">
        <div className="stage3d">
          <div className="flip" key={cur.key}>
            <div className="in">
              <div className="face"><img src={cardSrc(cur.image)} alt={cur.name} /><i className="glint" /></div>
              <div className="back cardback"><img src="/launch/logo-gold.svg" alt="" /></div>
            </div>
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

// ── الكروت معاً: تطير من الرزمة إلى يد لاعب الورق ──
function Lineup({ s }: { s: any }) {
  const cards: Card[] = s.cards || []; const n = cards.length;
  useEffect(() => { const t = setTimeout(() => burstOnce('lineup' + s.seq, 0.5, 0.5, 120, 1.3), 1500); return () => clearTimeout(t); }, [s.seq]);
  return (
    <div className="x-center x-lineup">
      <DrawTitle text="كروت الموسم الجديد" className="ttl" d={0.1} />
      <div className="hand">
        {cards.map((c, i) => (
          <div className="hc" key={c.key} style={{ '--i': (n - 1) / 2 - i, animationDelay: `${0.35 + i * 0.14}s` } as any}>
            <img src={cardSrc(c.image)} alt={c.name} /><i className="sheen" style={{ animationDelay: `${2 + i * 0.25}s` }} />
          </div>
        ))}
      </div>
      <div className="names">{cards.map((c, i) => <span key={c.key} style={{ animationDelay: `${1.4 + i * 0.12}s` }}>{c.name}</span>)}</div>
    </div>
  );
}

// ── السحب: بكرةٌ بضبابيّة الحركة تقف على الفائز، ثمّ وميضٌ وجمر ──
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
  const speed = 3.2 * Math.pow(1 - p, 2.2);   // سرعة البكرة: للضبابيّة
  const pos = ease * (reel.length - 2);
  useEffect(() => { if (done) burstOnce('win' + s.seq + winner, 0.5, 0.5, 220, 1.8); }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="x-center x-draw">
      <div className="kick"><KT text={done ? 'الفائز' : (s.draw?.title || 'السحب بين من خمّن اسم الموسم')} /></div>
      {done && <div className="rays" />}
      <div className={`reelbox ${done ? 'done' : ''}`} style={{ filter: done ? 'none' : `blur(${Math.min(6, speed * 2.2)}px)` }}>
        <div className="win-w">
          {reel.map((name, i) => {
            const d = i - pos; if (Math.abs(d) > 2.6) return null;
            return <div key={i} className={`it ${done && i === reel.length - 2 ? 'w' : ''}`} style={{ transform: `translateY(${d * 100}%)`, opacity: 1 - Math.min(1, Math.abs(d) * 0.62) }} dir="auto">{name}</div>;
          })}
        </div>
      </div>
      {done && <div className="prize"><KT text={s.draw?.prize || 'مبروك'} d={0.4} /></div>}
    </div>
  );
}

// ── البنغو: لافتة مسرحٍ بمصابيح تجري، ثمّ التلفاز يفتح شاشة البنغو ──
function Bingo({ s }: { s: any }) {
  useEffect(() => {
    const ts = 'BINGO'.split('').map((_, i) => setTimeout(() => burst(0.24 + i * 0.13, 0.48, 40, 0.9), 450 + i * 320));
    const url = s.bingo?.tv; const go = url ? setTimeout(() => { window.location.href = url; }, 4600) : null;
    return () => { ts.forEach(clearTimeout); if (go) clearTimeout(go); };
  }, [s.bingo?.tv]);
  return (
    <div className="x-center x-bingo">
      <div className="kick"><KT text="والآن" /></div>
      <div className="marquee" dir="ltr">{'BINGO'.split('').map((ch, i) => <span key={i} style={{ animationDelay: `${0.3 + i * 0.32}s` }}>{ch}</span>)}</div>
      <div className="txt"><KT text="افتح كرت البنغو على جوّالك… بحساب النادي" d={2} /></div>
    </div>
  );
}

function End({ s }: { s: any }) {
  useEffect(() => { const t = setTimeout(() => burstOnce('end' + s.seq, 0.5, 0.5, 160, 1.4), 1400); return () => clearTimeout(t); }, [s.seq]);
  return (
    <div className="x-center x-end">
      <img className="seal" src="/launch/seal-broken.webp" alt="" />
      {s.title && <div className="mark-w big"><DrawTitle text={s.title} font="ruqaa" className="mark" d={0.3} /></div>}
      {s.motto && <div className="motto"><KT text={s.motto} d={1.8} /></div>}
      {s.end?.text && <><Rule d={2.4} /><div className="txt"><KT text={s.end.text} d={2.6} step={0.05} /></div></>}
    </div>
  );
}

export default function TvV2() {
  const { state: s, serverNow, error } = useLaunch<any>(600, false, 'tv');
  const now = serverNow();
  const e = s ? (now - s.stageAt) / 1000 : 0;
  const stage: string = s?.stage || 'idle';
  const mood: Mood = { ...(MOODS[stage] || MOODS.idle), flash: stage === 'break' && e >= 1.25 && e < 2.1 ? 1 : 0 };
  if (!s) return <div className="tv t2"><Atmos mood={MOODS.idle} /><Corners /><div className="x-center"><div className="kick">{error ? 'جارٍ الاتّصال…' : ''}</div></div></div>;
  const cards: Card[] = s.cards || [];
  const after = ['lineup', 'draw', 'bingo', 'end'].includes(stage);
  const focus = stage === 'cards' && s.cardIndex >= 0 ? cards[s.cardIndex] : null;
  const view = `${stage}:${s.seq}`;
  return (
    <div className={`tv t2 st-${stage}`}>
      <Atmos mood={mood} />
      <AnimatePresence>{(after || focus) && <ArtWall key={focus ? 'f' + focus.key : 'wall'} cards={cards} focus={focus} />}</AnimatePresence>
      <Embers density={stage === 'bingo' || stage === 'draw' ? 1.6 : stage === 'break' ? 0.7 : 1} />
      <AnimatePresence mode="sync">
        <motion.div key={stage} className="x-stage" initial={{ opacity: 0, scale: 1.05, filter: 'blur(18px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
          exit={{ opacity: 0, scale: 0.97, filter: 'blur(14px)', transition: { duration: 0.6, ease: EASE_IO } }} transition={{ duration: 1.1, ease: EASE_OUT }}>
          <div className="x-inner" key={['club', 'stats', 'certs', 'cards'].includes(stage) ? stage : view}>
            {stage === 'idle' && <Idle />}
            {stage === 'countdown' && <Countdown s={s} now={now} />}
            {stage === 'club' && <Club s={s} />}
            {stage === 'stats' && <Stats s={s} />}
            {stage === 'certs' && <Certs s={s} />}
            {stage === 'break' && <Break s={s} e={e} now={now} serverNow={serverNow} />}
            {stage === 'cards' && <Cards s={s} e={e} now={now} serverNow={serverNow} />}
            {stage === 'lineup' && <Lineup s={s} />}
            {stage === 'draw' && <Draw s={s} e={e} />}
            {stage === 'bingo' && <Bingo s={s} />}
            {stage === 'end' && <End s={s} />}
          </div>
        </motion.div>
      </AnimatePresence>
      <Streak run={stage === 'break' ? '' : stage} />
      <Corners />
    </div>
  );
}
