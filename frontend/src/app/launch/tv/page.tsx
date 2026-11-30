'use client';
// 📺 شاشة التلفاز في ليلة الإطلاق — تتبع حالة السيرفر، والتوقيت كلّه من stageAt بساعة السيرفر
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLaunch, countdown, toAr, cardSrc, CUE, type Line, type Card, type Prophecy } from '../useLaunch';
import { SyncText, saidAll, words } from '../Parts';
import TvV2 from './V2';
import TvV3 from './V3';

const SPIN_S = 7;

function Stage() { return <><div className="cone" aria-hidden /><div className="smoke" aria-hidden /><div className="vign" aria-hidden /><div className="frame" aria-hidden /></>; }

function Qr({ t1, t2 }: { t1: string; t2: string }) {
  return (
    <div className="cd-qr">
      <img src="/launch/qr-launch.svg" alt="" />
      <div className="t1">{t1}</div><div className="t2">{t2}</div>
      {/* الآيفون لا يفتح التطبيق المثبّت من رمزٍ أبداً (قيد أبل) ⇒ من عنده التطبيق يفتحه بنفسه */}
      <div className="t3">معك تطبيق النادي؟ افتحه واضغط <b>«ليلة الإطلاق»</b></div>
    </div>
  );
}

function Countdown({ s, now }: { s: any; now: number }) {
  const left = s.breakAt ? new Date(s.breakAt).getTime() - now : null;
  const total = Object.values(s.poll?.counts || {}).reduce((a: number, b: any) => a + Number(b || 0), 0) as number;
  const poll = !!(s.poll?.open && s.poll?.question);
  return (
    <>
      <div className={`cd-main ${poll ? 'withpoll' : ''}`}>
        <img className="seal breath" src="/launch/seal-intact.webp" alt="" />
        <div className="tonight">الليلة</div>
        <div className="big ls-gold">الختم يُكسر</div>
        <div className="clock">{left == null ? 'الساعة ٩' : left > 0 ? countdown(left) : 'الآن'}</div>
      </div>
      <Qr t1="امسح… واستلم ورقتك" t2="ورقة مختومة تُفتح على جوّالك لحظة كسر الختم" />
      {poll && (
        <div className="cd-poll">
          <div className="q">{s.poll.question}</div>
          {(s.poll.options || []).map((o: any) => {
            const n = Number(s.poll.counts?.[o.key] || 0); const pct = total ? Math.round((n / total) * 100) : 0;
            return (
              <div className="bar" key={o.key}>
                <div className="lab"><span>{o.label}</span><span>{toAr(pct)}٪</span></div>
                <div className="trk"><div className="fill" style={{ width: `${pct}%` }} /></div>
              </div>
            );
          })}
          <div className="votes">عدد الأصوات: {toAr(total)} — صوّت من الرمز</div>
        </div>
      )}
    </>
  );
}

// ── حكاية نجوى: النصّ كلّه يمرّ مع صوتها، والكلمة التي تُقال الآن مضاءة ──
// التوقيت: ws/we لكلّ كلمة (من محاذاة الصوت بالنصّ) + بدء الصوت الفعليّ على لابتوب الصوت (prophecy.at)،
// والساعة إطاراً إطاراً (requestAnimationFrame) لا كلّ ٢٠٠ ملّي ثانية.
const HOLD = 0.12;      // تبقى الكلمة مضاءة لحظةً بعد آخر حروفها
// تُضاء الكلمة قبل بدايتها بـ٦٠ ملّي ثانية: الرسم يأخذ إطاراً أو اثنين وشاشة التلفاز تضيف تأخيرها،
// والعين تلاحظ الصورة المتأخّرة عن الصوت أسرع بكثير من المتقدّمة عليه (ITU-R BT.1359: ٤٥ مقابل ١٢٥ ملّي ثانية)
const VIS_LEAD = 0.06;
const ANCHOR = 0.42;    // موضع سطر القراءة من ارتفاع الصندوق

type NjWord = { text: string; line: number };
/** كلمات الحكاية بالترتيب وأوقاتها. بلا ws صالحة: تتوزّع كلمات كلّ سطر على مدّته بعدد حروفها (تقريبيّ) */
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

const FIN_AFTER = 1.2;   // بعد آخر كلمة بهذه المدّة يستقرّ نصّ الكرت كاملاً مقروءاً

/** ساعة الكلمات إطاراً إطاراً: i = آخر كلمة بدأت، on = ما زالت تُقال، fin = انتهى المقطع */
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

  // التمرير: سطر الكلمة الحاليّة يبقى عند خطّ القراءة؛ ينتقل سطراً سطراً بانسياب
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

  const cls = (i: number) => wcls(i, pos);
  return (
    <div className={`nj${ready && y != null ? ' ready' : ''}`} ref={box}>
      <div className="nj-in" ref={inner} style={{ transform: `translateY(${y ?? 0}px)`, opacity: y == null ? 0 : 1 }}>
        {lines.map((l, k) => (
          <p key={k} className={`nj-l${l.kind === 'verse' ? ' v' : ''}`}>
            {N.W.map((w, i) => (w.line === k ? <Fragment key={i}><span data-i={i} className={cls(i)}>{w.text}</span>{' '}</Fragment> : null))}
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
  // بدء صوت نجوى: كما قاسه لابتوب الصوت، وإلّا الموعد المخطّط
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
      {e >= 1.3 && e < 3.2 && <div className="flash" />}
      <div className="center" style={{ justifyContent: big ? 'center' : 'flex-start', paddingTop: big ? 0 : '4.5vh', paddingBottom: big && !done ? '18vh' : 0 }}>
        {!cracked
          ? <img className={`seal ${e >= 0.6 ? 'crack' : ''}`} src="/launch/seal-intact.webp" alt="" style={{ width: '18vw' }} />
          : <img className="seal fadein" src="/launch/seal-broken.webp" alt="" style={{ width: big ? (done ? '12vw' : '18vw') : '5.5vw', transition: 'width 1.2s ease' }} />}
        {e >= 2 && s.title && <div className="wordmark ls-gold fadein" style={{ fontSize: big ? '7.5vw' : '3.4vw', transition: 'font-size 1.2s ease' }}>{s.title}</div>}
        {reading && <NajwaReader lines={lines} ws={p.ws} we={p.we} startAt={startAt} serverNow={serverNow} />}
        {done && s.motto && <div className="motto fadein">{s.motto}</div>}
      </div>
    </>
  );
}

// ── نصّ الراوي (مقدّمة الكروت وكلّ كرت): نفس طريقة نجوى — النصّ ظاهرٌ باهتاً، والكلمة التي تُقال الآن مضاءة،
//    وما قيل أخفت قليلاً؛ وبعد آخر كلمة يستقرّ النصّ كاملاً مقروءاً. ws/we من محاذاة صوت الراوي (clip-align.py).
type Seg = { text?: string | null; cls: string; wc?: string };
const okTimes = (segs: Seg[], ws?: number[] | null, we?: number[] | null) => {
  const n = segs.reduce((a, g) => a + words(g.text).length, 0);
  return !!ws && !!we && n > 0 && ws.length === n && we.length === n;
};
function ClipWords({ segs, ws, we, startAt, serverNow }: { segs: Seg[]; ws: number[]; we: number[]; startAt: number; serverNow: () => number }) {
  const pos = useWordPos(ws, we, startAt, serverNow);
  let n = 0;
  return (
    <div className={`cw${pos.fin ? ' fin' : ''}`}>
      {segs.map((g, k) => (
        <div key={k} className={g.cls}>
          {words(g.text).map(w => { const i = n++; return <Fragment key={i}><span className={`${wcls(i, pos)}${g.wc ? ' ' + g.wc : ''}`}>{w}</span>{' '}</Fragment>; })}
        </div>
      ))}
    </div>
  );
}

function Cards({ s, e, now, serverNow }: { s: any; e: number; now: number; serverNow: () => number }) {
  // ثواني مقطع الراوي: من بدئه الفعليّ على لابتوب الصوت إن وصل، وإلّا من الموعد المخطّط (CUE)
  const clipEl = (cue: number) => (typeof s.clipAt === 'number' ? (now - s.clipAt) / 1000 : e - cue);
  const clipStart = (cue: number) => (typeof s.clipAt === 'number' ? s.clipAt : s.stageAt + cue * 1000);
  const cards: Card[] = s.cards || [];
  const total = Number(s.cardsTotal || 5);
  const cur = s.cardIndex >= 0 ? cards[s.cardIndex] : null;
  const row = (
    <div className="row">
      {Array.from({ length: total }).map((_, i) => (
        <div key={i} className={`mini ${cards[i] ? '' : ''}`} style={i === s.cardIndex ? { outline: '.2vw solid #E7CD86', outlineOffset: '.3vw' } : undefined}>
          {cards[i] ? <img src={cardSrc(cards[i].image)} alt="" /> : <div className="cardback" style={{ position: 'absolute', inset: 0, borderRadius: '.6vw' }}><img src="/launch/logo-gold.svg" alt="" /></div>}
        </div>
      ))}
    </div>
  );
  if (!cur) {
    const ci = s.cardsIntro;
    const segs: Seg[] = [{ text: ci?.text, cls: 'ci' }];
    return (
      <>
        <div className="center" style={{ paddingBottom: '18vh' }}>
          <div className="big ls-gold fadein" style={{ fontSize: '6vw' }}>{toAr(total)} كروت جديدة</div>
          {ci?.text && <div className="caption" style={{ position: 'static', marginTop: '4vh', maxWidth: '70vw' }}>
            {okTimes(segs, ci.ws, ci.we)
              ? <ClipWords segs={segs} ws={ci.ws} we={ci.we} startAt={clipStart(CUE.intro)} serverNow={serverNow} />
              : <SyncText text={ci.text} wt={ci.wt} el={clipEl(CUE.intro)} />}
          </div>}
        </div>
        {row}
      </>
    );
  }
  const el = clipEl(CUE.card);
  const nN = words(cur.name).length, sN = words(cur.slogan).length;
  const segs: Seg[] = [{ text: cur.name, cls: 'nm', wc: 'ls-gold' }, { text: cur.slogan, cls: 'sl' }, { text: cur.text, cls: 'tx' }];
  const timed = okTimes(segs, cur.ws, cur.we);
  return (
    <>
      <div className="cardstage">
        <div className="flip" key={cur.key}>
          <div className="in">
            <div className="face"><img src={cardSrc(cur.image)} alt={cur.name} /></div>
            <div className="back cardback"><img src="/launch/logo-gold.svg" alt="" /></div>
          </div>
        </div>
        {/* نصّ الراوي يظهر مع صوته: الاسم حين يُقال كاملاً، ثمّ الشعار والوصف كلمةً كلمة */}
        <div className="cinfo" key={cur.key + '-i'}>
          {timed
            ? <ClipWords segs={segs} ws={cur.ws!} we={cur.we!} startAt={clipStart(CUE.card)} serverNow={serverNow} />
            : <>
                <div className={`nm ls-gold sw${saidAll(cur.wt, 0, nN, el) ? ' on' : ''}`}>{cur.name}</div>
                <div className="sl"><SyncText text={cur.slogan} wt={cur.wt} from={nN} el={el} /></div>
                <div className="tx"><SyncText text={cur.text} wt={cur.wt} from={nN + sN} el={el} /></div>
              </>}
          {cur.entry && saidAll(cur.wt, 0, nN + sN + words(cur.text).length, el) && <div className="en fadein">{cur.entry}</div>}
        </div>
      </div>
      {row}
    </>
  );
}

function Lineup({ s }: { s: any }) {
  const cards: Card[] = s.cards || [];
  return (
    <div className="lineup">
      <div className="big ls-gold" style={{ fontSize: '4.6vw' }}>كروت الموسم الجديد</div>
      <div className="cards">
        {cards.map((c, i) => (
          <div className="c" key={c.key} style={{ animationDelay: `${i * 0.18}s` }}>
            <img src={cardSrc(c.image)} alt={c.name} />
            <div className="n">{c.name}</div>
            {c.entry && <div className="e">{c.entry}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── تعريف بالنادي: شريحة لكلّ ضغطة (عنوان، ورقم كبير اختياريّ، وسطر شرح) ──
function Club({ s }: { s: any }) {
  const sl: any[] = s.club?.slides || []; const cur = sl[sl.length - 1];
  if (!cur) return <div className="center"><img className="logo" src="/launch/logo-gold.svg" alt="" /><div className="club" style={{ marginTop: '2vh' }}>نادي المافيا</div></div>;
  return (
    <div className="center" key={sl.length} style={{ paddingBottom: '6vh' }}>
      {cur.kicker && <div className="tonight fadein">{cur.kicker}</div>}
      {cur.num != null && <div className="bignum ls-gold fadein"><CountUp n={Number(cur.num)} />{cur.unit ? <span className="unit">{cur.unit}</span> : null}</div>}
      <div className="big ls-gold fadein" style={{ fontSize: cur.num != null ? '4.2vw' : '6.4vw' }}>{cur.title}</div>
      {cur.text && <div className="caption fadein" style={{ position: 'static', marginTop: '4vh', maxWidth: '68vw' }}>{cur.text}</div>}
    </div>
  );
}

/** رقمٌ يعدّ من الصفر إلى قيمته عند ظهوره */
function CountUp({ n, ms = 1800 }: { n: number; ms?: number }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let id = 0; const t0 = performance.now();
    const f = (t: number) => { const p = Math.min(1, (t - t0) / ms); setV(Math.round(n * (1 - Math.pow(1 - p, 3)))); if (p < 1) id = requestAnimationFrame(f); };
    id = requestAnimationFrame(f); return () => cancelAnimationFrame(id);
  }, [n, ms]);
  return <>{toAr(v)}</>;
}

// ── أرقام موسم العنقاء: الرقم الحاليّ كبيراً يعدّ، وما سبقه صفٌّ صغير تحته ──
function Stats({ s }: { s: any }) {
  const it: any[] = s.stats?.items || []; const cur = it[it.length - 1];
  return (
    <div className="center" style={{ paddingBottom: '4vh' }}>
      <div className="tonight">{s.stats?.title || 'موسم العنقاء بالأرقام'}</div>
      {cur && <div key={it.length} className="fadein" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <div className="bignum ls-gold"><CountUp n={Number(cur.n)} /></div>
        <div className="big" style={{ fontSize: '3.6vw', color: 'var(--bone)' }}>{cur.label}</div>
        {cur.sub && <div className="caption" style={{ position: 'static', marginTop: '2.4vh', maxWidth: '64vw', fontSize: '2vw' }}>{cur.sub}</div>}
      </div>}
      {it.length > 1 && <div className="srow">{it.slice(0, -1).map((x, i) => <div key={i}><b className="ls-gold">{toAr(x.n)}</b><span>{x.label}</span></div>)}</div>}
    </div>
  );
}

// ── الشهادات: الشهادة نفسها (تصميمها المعتمد) واسم صاحبها ولقبه ودليله مكتوبةٌ عليها، وبجانبها كبيرةً ──
function Certs({ s }: { s: any }) {
  const it: any[] = s.certs?.items || []; const cur = it[it.length - 1];
  const nameRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {   // الاسم الطويل يصغر حتّى يتّسع (كما في الشهادة المطبوعة: ٨٤ ⟵ ٤٦)
    const el = nameRef.current; if (!el) return; el.style.fontSize = '';
    const max = el.parentElement!.clientWidth * (600 / 706); const w = el.scrollWidth;
    if (w > max) el.style.fontSize = `${Math.max(46 / 84, max / w) * parseFloat(getComputedStyle(el).fontSize)}px`;
  }, [cur?.name]);
  if (!cur) return <div className="center"><div className="tonight">الشهادات</div><div className="big ls-gold" style={{ fontSize: '6vw' }}>{s.certs?.title || 'شهادات موسم العنقاء'}</div></div>;
  return (
    <div className="certstage" key={it.length}>
      <div className="cert fadein">
        {s.certs?.bg && <img src={cardSrc(s.certs.bg)} alt="" />}
        <div className="low">
          <div className="lead">بحضور العائلة كلّها، يُكرِّم نادي المافيا</div>
          <div className="nm" ref={nameRef}>{cur.name}</div>
          {cur.nick && <div className="nk"><span>بلقب </span>«<b>{cur.nick}</b>»</div>}
          {cur.proof && <div className="pf"><b>والدليل: </b>{cur.proof}</div>}
        </div>
      </div>
      <div className="cinfo cside">
        <div className="tonight" style={{ textAlign: 'right' }}>{s.certs?.title || 'شهادات الموسم'} — {toAr(it.length)} من {toAr(s.certs?.total || it.length)}</div>
        <div className="nm ls-gold fadein">{cur.name}</div>
        {cur.nick && <div className="sl fadein">«{cur.nick}»</div>}
        {cur.proof && <div className="tx fadein">{cur.proof}</div>}
      </div>
    </div>
  );
}

// ── البنغو: لحظة انتقال، ثمّ التلفاز يفتح شاشة البنغو الجاهزة ──
function Bingo({ s }: { s: any }) {
  useEffect(() => {
    const url = s.bingo?.tv; if (!url) return;
    const t = setTimeout(() => { window.location.href = url; }, 3500);
    return () => clearTimeout(t);
  }, [s.bingo?.tv]);
  return (
    <div className="center">
      <div className="tonight">والآن</div>
      <div className="bingo-w ls-gold" dir="ltr">BINGO</div>
      <div className="caption" style={{ position: 'static', marginTop: '3vh' }}>افتح كرت البنغو على جوّالك… بحساب النادي</div>
    </div>
  );
}

function Draw({ s, e }: { s: any; e: number }) {
  const names: string[] = s.drawNames?.length ? s.drawNames : [s.winner?.name || ''];
  const done = e >= SPIN_S;
  const N = 46; const k = Math.min(N, Math.floor(N * (1 - Math.pow(1 - Math.min(1, e / SPIN_S), 2.4))));
  const name = done ? s.winner?.name : names[(k * 7) % names.length];
  return (
    <div className="center">
      <div className="tonight">{done ? 'الفائز' : (s.draw?.title || 'السحب بين من خمّن اسم الموسم')}</div>
      <div className={`spin ${done ? 'ls-gold fadein' : ''}`} key={done ? 'w' : 's'} dir="auto">{name}</div>
      {done && <div className="prize fadein">{s.draw?.prize || 'مبروك'}</div>}
    </div>
  );
}

/** أيّ تصميم يعرضه هذا التلفاز (يُحفظ على الجهاز): الأساس هويّة الحملة، و‎?v=1‎ للتصميم الأوّل */
export default function LaunchTV() {
  const [v, setV] = useState<string | null>(null);
  useEffect(() => {
    let q = new URLSearchParams(window.location.search).get('v');
    try { if (q) localStorage.setItem('launch_tv_v', q); else q = localStorage.getItem('launch_tv_v'); } catch { /* */ }
    // التصميم المعتمد (هويّة الحملة) هو الأساس؛ ‎?v=1‎ يرجع للأوّل احتياطاً، و‎?v=2‎ للمرفوض (للمقارنة فقط)
    setV(q === '1' ? '1' : q === '2x' ? '2' : '3');
  }, []);
  if (!v) return <div className="tv" />;
  return v === '3' ? <TvV3 /> : v === '2' ? <TvV2 /> : <TvV1 />;
}

function TvV1() {
  const { state: s, serverNow, error } = useLaunch<any>(600, false, 'tv');
  const now = serverNow();
  const e = s ? (now - s.stageAt) / 1000 : 0;
  const view = useMemo(() => (s ? `${s.stage}:${s.seq}` : ''), [s?.stage, s?.seq]);
  if (!s) return <div className="tv"><Stage /><div className="center"><div className="club">{error ? 'جارٍ الاتّصال…' : ''}</div></div></div>;
  return (
    <div className="tv" key={view}>
      <Stage />
      {s.stage === 'idle' && <div className="center"><img className="logo" src="/launch/logo-gold.svg" alt="" /><div className="club" style={{ marginTop: '2vh' }}>نادي المافيا</div></div>}
      {s.stage === 'countdown' && <Countdown s={s} now={now} />}
      {s.stage === 'break' && <Break s={s} e={e} now={now} serverNow={serverNow} />}
      {s.stage === 'cards' && <Cards s={s} e={e} now={now} serverNow={serverNow} />}
      {s.stage === 'lineup' && <Lineup s={s} />}
      {s.stage === 'club' && <Club s={s} />}
      {s.stage === 'stats' && <Stats s={s} />}
      {s.stage === 'certs' && <Certs s={s} />}
      {s.stage === 'bingo' && <Bingo s={s} />}
      {s.stage === 'draw' && <Draw s={s} e={e} />}
      {s.stage === 'end' && (
        <div className="center">
          <img className="seal" src="/launch/seal-broken.webp" alt="" style={{ width: '14vw' }} />
          {s.title && <div className="wordmark ls-gold">{s.title}</div>}
          {s.motto && <div className="motto">{s.motto}</div>}
          {s.end?.text && <div className="caption" style={{ position: 'static', marginTop: '5vh' }}>{s.end.text}</div>}
        </div>
      )}
    </div>
  );
}
