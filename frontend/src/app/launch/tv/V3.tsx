'use client';
// 📺 شاشة التلفاز — «هويّة الحملة المعتمدة» (٢٠٢٦-١١-٣٠، اختيار المالك بعد رفض ثلاثة اتّجاهات).
// نفس الرول أب الأخير وشهادة «إلى من يهمه الأمر» وقسيمة «ملفّ المكافأة» بالأسود والذهبيّ:
// • الخلفيّة صورة الحملة نفسها (الشخصيّات في الزقاق الممطر) تتحرّك ببطء، ومطرٌ وضبابٌ حيّان فوقها.
// • «MAFIA CLUB» بخطّ Cinzel بين خطّين أحمرين، ونصوص أميري بلون الكريم بظلٍّ عميق، ولمسات ذهبيّة.
// • عنوان الموسم المجسّم بالأحمر المكسور يقطر — لا يظهر قبل كسر الختم.
// • البطاقات على ورق القسيمة الأسود والذهبيّ (ملفّ القضيّة): أسطر بنقاطٍ متتابعة، أرقام Courier، أختام ذهبيّة.
// صور الحملة تُخدم من مسارٍ خاصّ (فيها شخصيّات الكروت الجديدة واسم الموسم). التوقيت ومزامنة الصوت كما هي.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useLaunch, countdown, toAr, cardSrc, CUE, type Line, type Card, type Prophecy } from '../useLaunch';
import { SyncText, saidAll, words } from '../Parts';
import { Odometer } from './fx';
import { rankName } from '@/lib/ranks';
import './v3.css';

const SPIN_S = 7;
const HOLD = 0.12, VIS_LEAD = 0.06, ANCHOR = 0.42, FIN_AFTER = 1.2;
const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const PROGRAM_DEFAULT = [
  { at: '19:30', t: '7:30', label: 'الاستقبال' },
  { at: '20:30', t: '8:30', label: 'نادي المافيا وأرقام الموسم' },
  { at: '21:00', t: '9:00', label: 'كسر الختم' },
  { at: '21:30', t: '9:30', label: 'البنغو' },
];
const art = (n: string) => cardSrc(`/api/launch-show/asset/art/${n}`);
/** أيّ صورة من صور الحملة خلفيّة كلّ مرحلة، وكم تُعتَّم */
const SCENE: Record<string, { bg: string; dim: number; blur?: number; rain: number }> = {
  idle: { bg: 'lineup', dim: 0.62, rain: 0.6 },
  countdown: { bg: 'lineup', dim: 0.25, rain: 0.7 },
  club: { bg: 'alley-a', dim: 0.55, rain: 0.6 },
  stats: { bg: 'lineup-blur', dim: 0.6, rain: 0.5 },
  champs: { bg: 'lineup-blur', dim: 0.7, rain: 0.35 },
  certs: { bg: 'lineup-blur', dim: 0.7, rain: 0.4 },
  sponsors: { bg: 'lineup-blur', dim: 0.66, rain: 0.5 },
  break: { bg: 'alley-a', dim: 0.5, rain: 1 },
  cards: { bg: 'alley-b-blur', dim: 0.62, rain: 0.5 },
  lineup: { bg: 'alley-b-blur', dim: 0.66, rain: 0.5 },
  draw: { bg: 'lineup-blur', dim: 0.62, rain: 0.6 },
  bingo: { bg: 'lineup', dim: 0.5, rain: 0.6 },
  end: { bg: 'alley-a', dim: 0.4, rain: 0.8 },
};

// ── الطبقات الحيّة ──────────────────────────────────────
/** مطرٌ مائل خفيف (لوحة بنصف الدقّة، ٣٠ إطاراً) */
function Rain({ amount = 0.6 }: { amount?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const amt = useRef(amount); amt.current = amount;
  useEffect(() => {
    const c = ref.current; if (!c) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const g = c.getContext('2d'); if (!g) return;
    let W = 0, H = 0, id = 0, last = 0;
    const size = () => { W = c.width = Math.round(innerWidth / 2); H = c.height = Math.round(innerHeight / 2); };
    size(); addEventListener('resize', size);
    const drops = Array.from({ length: 220 }, () => ({ x: Math.random(), y: Math.random(), l: 8 + Math.random() * 16, v: 0.012 + Math.random() * 0.016, a: 0.08 + Math.random() * 0.2 }));
    const f = (t: number) => {
      id = requestAnimationFrame(f); if (t - last < 32) return; last = t;
      g.clearRect(0, 0, W, H); g.lineWidth = 1; g.lineCap = 'round';
      const n = Math.round(drops.length * Math.min(1, amt.current));
      for (let i = 0; i < n; i++) {
        const d = drops[i]; d.y += d.v; d.x -= d.v * 0.22; if (d.y > 1.05) { d.y = -0.05; d.x = Math.random() * 1.1; }
        const x = d.x * W, y = d.y * H;
        g.strokeStyle = `rgba(210,215,230,${d.a})`; g.beginPath(); g.moveTo(x, y); g.lineTo(x + d.l * 0.22, y - d.l); g.stroke();
      }
    };
    id = requestAnimationFrame(f);
    return () => { cancelAnimationFrame(id); removeEventListener('resize', size); };
  }, []);
  return <canvas className="z-rain" ref={ref} aria-hidden />;
}

/** «MAFIA CLUB» كما على الرول أب: الشعار الأبيض فوق الاسم بين خطّين أحمرين */
function Club({ small = false }: { small?: boolean }) {
  return (
    <div className={`z-club ${small ? 'sm' : ''}`}>
      <img src="/launch/tex/logo-white.svg" alt="" />
      <div className="nm" dir="ltr"><i />MAFIA CLUB<i className="r" /></div>
    </div>
  );
}

/** نصٌّ يظهر كلمةً كلمة من ضباب (الكلمة كاملة: لا تقطيع للحروف المتّصلة) */
function KT({ text, d = 0, step = 0.07 }: { text?: string | null; d?: number; step?: number }) {
  const w = String(text || '').split(/\s+/).filter(Boolean);
  return <>{w.map((x, i) => <span key={i} className="kw" style={{ animationDelay: `${d + i * step}s` }}>{x}{i < w.length - 1 ? ' ' : ''}</span>)}</>;
}

/** ورقة «ملفّ القضيّة» بالأسود والذهبيّ (نفس ورق القسيمة المعتمدة) */
function File({ className = '', d = 0, tilt = 0, children }: { className?: string; d?: number; tilt?: number; children?: React.ReactNode }) {
  return (
    <motion.div className={`z-file ${className}`} initial={{ opacity: 0, y: 40, rotate: tilt + 2 }} animate={{ opacity: 1, y: 0, rotate: tilt }} transition={{ duration: 1, delay: d, ease: EASE_OUT }}>
      {children}
    </motion.div>
  );
}
/** سطرٌ بنقاطٍ متتابعة: «التسمية ........ القيمة» */
function Fact({ k, v, num = false, on = false, stamp }: { k: string; v: React.ReactNode; num?: boolean; on?: boolean; stamp?: string }) {
  return <div className={`fact ${on ? 'on' : ''}`}><span className="k">{k}</span><i /><span className={`v ${num ? 'n' : ''}`}>{v}</span>{stamp && <em className="okst">{stamp}</em>}</div>;
}

/** «برعاية»: شعارٌ واسمٌ يتبدّلان كلّ ٧ ثوانٍ (شاشة الاستقبال) */
function SponsorTicker({ list }: { list: any[] }) {
  const [i, setI] = useState(0);
  useEffect(() => { if (list.length < 2) return; const t = setInterval(() => setI(x => (x + 1) % list.length), 7000); return () => clearInterval(t); }, [list.length]);
  if (!list.length) return null;
  const x = list[i % list.length];
  return (
    <div className="z-spt">
      <span className="k">برعاية</span>
      <AnimatePresence mode="wait">
        <motion.span key={i} className="v" initial={{ opacity: 0, y: 12, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -10, filter: 'blur(6px)' }} transition={{ duration: 0.6 }}>
          {x.logo && <b className="lg"><img src={x.logo} alt="" /></b>}<span>{x.name}</span>
        </motion.span>
      </AnimatePresence>
    </div>
  );
}

/** عدّادٌ يدور ولا يقف (رقمٌ يتوقّعه الجمهور): خانات بعدد خانات الرقم الحقيقيّ */
function Spinner({ digits }: { digits: number }) {
  const [t, setT] = useState(0);
  useEffect(() => { const id = setInterval(() => setT(x => x + 1), 70); return () => clearInterval(id); }, []);
  return <span className="x-spin" dir="ltr">{Array.from({ length: Math.max(1, digits) }, (_, i) => <span key={i} style={{ filter: `blur(${1 + (i % 2)}px)` }}>{toAr((t * (3 + i * 2) + i * 7) % 10)}</span>)}</span>;
}

// ── البداية ──
function Idle() {
  return <div className="z-center"><Club /></div>;
}

// ── الاستقبال ──
function Countdown({ s, now }: { s: any; now: number }) {
  const left = s.breakAt ? new Date(s.breakAt).getTime() - now : null;
  const poll = !!(s.poll?.open && s.poll?.question);
  const total = Object.values(s.poll?.counts || {}).reduce((a: number, b: any) => a + Number(b || 0), 0) as number;
  const prog: any[] = s.program || PROGRAM_DEFAULT;
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(now));
  let cur = -1; prog.forEach((p, i) => { if (hm >= p.at) cur = i; });
  return (
    <>
      <div className="z-top"><Club /></div>
      <div className="z-cd">
        <div className="q"><KT text={poll ? s.poll.question : 'بتصدّق اللي بتشوفه… ولا اللي بنقال لك؟'} d={0.4} /></div>
        {poll && (
          <div className="poll">
            {(s.poll.options || []).map((o: any) => {
              const pct = total ? Math.round((Number(s.poll.counts?.[o.key] || 0) / total) * 100) : 0;
              return <div className="b" key={o.key}><span>{o.label}</span><i><b style={{ width: `${pct}%` }} /></i><em>{toAr(pct)}٪</em></div>;
            })}
          </div>
        )}
        <div className={`clock ${poll ? 'sm' : ''}`}>
          <img className="seal" src="/launch/tex/seal-red.webp" alt="" />
          <div><span className="l">الختم يُكسر بعد</span><span className="c">{left == null ? 'قليل' : left > 0 ? countdown(left) : 'الآن'}</span></div>
        </div>
      </div>
      <SponsorTicker list={s.sponsors || []} />
      <File className="z-prog" d={0.5} tilt={-1.5}>
        <div className="ref"><span>برنامج الليلة</span><b className="n">01/12</b></div>
        {prog.map((p, i) => <Fact key={i} k={p.label} v={p.t} num on={i === cur} />)}
      </File>
      <File className="z-qr" d={0.7} tilt={1.5}>
        <div className="ref"><span>ورقتك المختومة</span><b className="n">#QR</b></div>
        <div className="code"><img src="/launch/qr-launch.svg" alt="" /></div>
        <div className="t">امسح… واستلم ورقتك</div>
        <div className="s">معك تطبيق النادي؟ افتحه واضغط «ليلة الإطلاق»</div>
      </File>
    </>
  );
}

// ── تعريف بالنادي ──
function ClubIntro({ s }: { s: any }) {
  const sl: any[] = s.club?.slides || []; const cur = sl[sl.length - 1];
  return (
    <>
      <div className="z-top"><Club small /></div>
      <AnimatePresence mode="wait">
        {/* شريحة المواسم: الرقم والعنوان من جهة، ولقطة صفحة الرانك لكلّ موسمٍ سابق بإطار جوّال (الانطلاقة ثمّ العهد) */}
        {cur && Array.isArray(cur.seasons) && cur.seasons.length > 0 && <motion.div key={sl.length} className="z-slide z-seasons" initial={{ opacity: 0, filter: 'blur(14px)' }} animate={{ opacity: 1, filter: 'blur(0px)' }} exit={{ opacity: 0, filter: 'blur(12px)', transition: { duration: 0.45 } }} transition={{ duration: 0.9 }}>
          <div className="sx">
            {cur.num != null && <div className="num"><Odometer n={Number(cur.num)} /></div>}
            <div className="ttl sm"><KT text={cur.title} d={1.2} /></div>
            {cur.text && <div className="txt"><KT text={cur.text} d={1.8} step={0.05} /></div>}
          </div>
          <div className="phones">
            {cur.seasons.map((x: any, i: number) => (
              <motion.div key={i} className="ph" initial={{ opacity: 0, y: 70, rotate: i % 2 ? 5 : -5 }} animate={{ opacity: 1, y: 0, rotate: i % 2 ? 2 : -2 }} transition={{ duration: 1.1, delay: 1.4 + i * 0.6, ease: EASE_OUT }}>
                <div className="lb">{x.sub && <small>{x.sub}</small>}<b>{x.name}</b></div>
                <div className="fr"><img src={art(String(x.img))} alt={x.name} onError={ev => { (ev.target as HTMLImageElement).style.visibility = 'hidden'; }} /></div>
              </motion.div>
            ))}
          </div>
        </motion.div>}
        {cur && !(Array.isArray(cur.seasons) && cur.seasons.length > 0) && <motion.div key={sl.length} className="z-center z-slide" initial={{ opacity: 0, filter: 'blur(14px)' }} animate={{ opacity: 1, filter: 'blur(0px)' }} exit={{ opacity: 0, filter: 'blur(12px)', transition: { duration: 0.45 } }} transition={{ duration: 0.9 }}>
          {cur.kicker && <div className="kick"><KT text={cur.kicker} d={0.2} /></div>}
          {cur.num != null && <div className="num"><Odometer n={Number(cur.num)} /></div>}
          <div className={`ttl ${cur.num != null ? 'sm' : ''}`}><KT text={cur.title} d={cur.num != null ? 1.4 : 0.4} /></div>
          {cur.text && <div className="txt"><KT text={cur.text} d={cur.num != null ? 2 : 1} step={0.05} /></div>}
        </motion.div>}
      </AnimatePresence>
      <div className="z-dots">{Array.from({ length: s.club?.total || sl.length }, (_, i) => <i key={i} className={i < sl.length ? 'on' : ''} />)}</div>
    </>
  );
}

// ── أرقام الموسم: الرقم كبيراً، و«ملفّ الموسم» يُكتب سطراً سطراً ──
function Stats({ s }: { s: any }) {
  const it: any[] = s.stats?.items || []; const cur = it[it.length - 1];
  return (
    <>
      <div className="z-top"><Club small /></div>
      <AnimatePresence mode="wait">
        {cur && <motion.div key={it.length} className="z-big" initial={{ opacity: 0, filter: 'blur(14px)' }} animate={{ opacity: 1, filter: 'blur(0px)' }} exit={{ opacity: 0, filter: 'blur(12px)', transition: { duration: 0.45 } }} transition={{ duration: 0.9 }}>
          <div className="kick">{cur.n == null ? 'توقّع الرقم… الأقرب يربح هديّة' : (s.stats?.title || 'موسم العنقاء بالأرقام')}</div>
          {cur.n == null
            ? <>
                <div className="ask"><KT text={`كم ${cur.label}؟`} d={0.3} /></div>
                <div className="num spin"><Spinner digits={cur.digits || 3} /></div>
                <div className="how">أرسل توقّعك من جوّالك — <b>{toAr(s.guess?.count || 0)}</b> توقّع حتّى الآن</div>
              </>
            : <>
                <div className="num"><Odometer key={'r' + it.length} n={Number(cur.n)} /></div>
                <div className="lab"><KT text={cur.label} d={1.4} /></div>
                {cur.sub && <div className="sub"><KT text={cur.sub} d={1.8} step={0.05} /></div>}
              </>}
        </motion.div>}
      </AnimatePresence>
      <File className="z-season" tilt={-1}>
        <div className="ref"><span>ملفّ الموسم</span><b className="n">#04</b></div>
        <div className="head"><b>موسم العنقاء</b><span>سرّيّ للغاية</span></div>
        {Array.from({ length: s.stats?.total || it.length }, (_, i) => {
          const x = it[i];
          return x ? <motion.div key={i} initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.6, delay: i === it.length - 1 ? 2.2 : 0 }}><Fact k={x.label} v={x.n == null ? '؟' : Number(x.n).toLocaleString('en-US')} num on={i === it.length - 1} stamp={i === it.length - 1 && x.n != null ? 'مُثبت' : undefined} /></motion.div>
            : <div key={i} className="fact ghost"><span className="k">—</span><i /><span className="v n">؟</span></div>;
        })}
      </File>
      <AnimatePresence>
        {s.guess?.winner && cur?.n != null && (
          <motion.div key={'w' + s.guess.winner.id} className="z-gwin" initial={{ opacity: 0, y: 40, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 20 }} transition={{ duration: 0.9, ease: EASE_OUT }}>
            <div className="sec">الفائز</div>
            {s.guess.winner.photo ? <img className="ph" src={s.guess.winner.photo} alt="" /> : <div className="ph none"><img src="/launch/tex/logo-white.svg" alt="" /></div>}
            <div className="nm">{s.guess.winner.name}</div>
            <div className="gv">توقّع <b>{toAr(s.guess.winner.value)}</b>{s.guess.winner.diff === 0 ? ' — بالضبط!' : ` — الفرق ${toAr(s.guess.winner.diff)}`}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

// ── تتويج أبطال الموسم: ثلاثة ملفّات مختومة على منصّة (الثاني يميناً، البطل في الوسط أعلى، الثالث يساراً)،
//    تُفتح من الثالث إلى الأوّل: يسقط الختم وتظهر الصورة والاسم والرتبة، وللبطل ختم «بطل العنقاء» ──
const PLACE_AR = ['', 'المركز الأوّل', 'المركز الثاني', 'المركز الثالث'];
function Champs({ s }: { s: any }) {
  const total = Math.min(3, Number(s.champs?.total ?? 3));
  const items: any[] = s.champs?.items || [];
  const order = [2, 1, 3].filter(p => p <= total);
  return (
    <>
      <div className="z-top"><Club small /></div>
      <div className="z-champs">
        <div className="ttl"><KT text={s.champs?.title || 'أبطال موسم العنقاء'} d={0.2} /></div>
        {items.length === 0 && <div className="sub"><KT text="أوّل ثلاثة في ترتيب الموسم… مين فيهم البطل؟" d={0.9} step={0.06} /></div>}
        <div className="podium">
          {order.map(place => {
            const x = items.find(i => i.place === place);
            return (
              <motion.div key={place} className={`z-file chp p${place} ${x ? 'open' : 'shut'}`} initial={{ opacity: 0, y: 50 }} animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 1, delay: 0.4 + (place === 1 ? 0.3 : place === 2 ? 0 : 0.15), ease: EASE_OUT }}>
                <div className="ref"><span>{PLACE_AR[place]}</span><b className="n">#0{place}</b></div>
                <AnimatePresence mode="wait">
                  {x ? (
                    <motion.div key="open" className="body" initial={{ opacity: 0, filter: 'blur(14px)', scale: 0.96 }} animate={{ opacity: 1, filter: 'blur(0px)', scale: 1 }} transition={{ duration: 1, ease: EASE_OUT }}>
                      {x.photo ? <img className="ph" src={x.photo} alt="" /> : <div className="ph none"><img src="/launch/tex/logo-white.svg" alt="" /></div>}
                      <div className="nm">{x.name}</div>
                      <div className="facts">
                        <Fact k="الرتبة" v={rankName(x.tier)} />
                        <Fact k="ألعاب الموسم" v={toAr(x.games)} />
                        <Fact k="فوز" v={toAr(x.wins)} />
                      </div>
                      {place === 1 && <div className="stamp"><small>CHAMPION</small><b>بطل العنقاء</b></div>}
                    </motion.div>
                  ) : (
                    <motion.div key="shut" className="body" exit={{ opacity: 0, scale: 1.08, filter: 'blur(10px)', transition: { duration: 0.5 } }}>
                      <img className="seal" src="/launch/tex/seal-red.webp" alt="" />
                      <div className="q">؟</div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </div>
      </div>
    </>
  );
}

// ── الشهادات: الشهادة المعتمدة نفسها وبجانبها الاسم واللقب ──
function Certs({ s }: { s: any }) {
  const it: any[] = s.certs?.items || []; const cur = it[it.length - 1];
  const nameRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = nameRef.current; if (!el) return; el.style.fontSize = '';
    const max = el.parentElement!.clientWidth * (600 / 706); const w = el.scrollWidth;
    if (w > max) el.style.fontSize = `${Math.max(46 / 84, max / w) * parseFloat(getComputedStyle(el).fontSize)}px`;
  }, [cur?.name]);
  if (!cur) return <><div className="z-top"><Club small /></div><div className="z-center"><div className="z-h"><KT text={s.certs?.title || 'شهادات الموسم'} /></div></div></>;
  return (
    <AnimatePresence mode="wait">
      <motion.div key={it.length} className="z-certs" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.4 } }}>
        <motion.div className="cert" initial={{ opacity: 0, y: 60, rotate: 3 }} animate={{ opacity: 1, y: 0, rotate: -1 }} transition={{ duration: 1.2, ease: EASE_OUT }}>
          {s.certs?.bg && <img src={cardSrc(s.certs.bg)} alt="" />}
          <div className="low">
            <div className="lead">بحضور العائلة كلّها، يُكرِّم نادي المافيا</div>
            <div className="nm" ref={nameRef}>{cur.name}</div>
            {cur.nick && <div className="nk"><span>بلقب </span>«<b>{cur.nick}</b>»</div>}
            {cur.proof && <div className="pf">{!cur.noLabel && <b>والدليل: </b>}{cur.proof}</div>}
          </div>
          <img className="wax" src="/launch/tex/seal-red.webp" alt="" />
        </motion.div>
        <div className="side">
          <div className="cnt">{s.certs?.title || 'شهادات الموسم'} — {toAr(it.length)} من {toAr(s.certs?.total || it.length)}</div>
          <div className="who"><KT text={cur.name} d={0.5} /></div>
          {cur.nick && <div className="nick"><KT text={`بلقب «${cur.nick}»`} d={1} /></div>}
          {cur.proof && <div className="proof"><KT text={cur.proof} d={1.6} step={0.04} /></div>}
        </div>
      </motion.div>
    </AnimatePresence>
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



// ── كسر الختم: ختم الشمع يُكسر، ثمّ عنوان الموسم المجسّم ينزل ويقطر، ثمّ حكاية نجوى ──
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
      {e >= 1.2 && e < 3.4 && <div className="z-bolt" />}
      <div className={`z-break ${big ? 'big' : 'read'}`}>
        {!cracked && <img className={`seal ${e >= 0.6 ? 'crack' : 'breathe'}`} src="/launch/tex/seal-red.webp" alt="" />}
        {cracked && big && !(e >= 2) && <img className="seal in" src="/launch/tex/seal-red-broken.webp" alt="" />}
        {e >= 2 && <img className="title" src={art('title')} alt={s.title || ''} />}
        {done && s.motto && <div className="motto"><KT text={s.motto} d={0.3} /></div>}
        {reading && <NajwaReader lines={lines} ws={p.ws} we={p.we} startAt={startAt} serverNow={serverNow} />}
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



// ── الكروت ──
function Cards({ s, e, now, serverNow }: { s: any; e: number; now: number; serverNow: () => number }) {
  const clipEl = (cue: number) => (typeof s.clipAt === 'number' ? (now - s.clipAt) / 1000 : e - cue);
  const clipStart = (cue: number) => (typeof s.clipAt === 'number' ? s.clipAt : s.stageAt + cue * 1000);
  const cards: Card[] = s.cards || [];
  const total = Number(s.cardsTotal || 5);
  const cur = s.cardIndex >= 0 ? cards[s.cardIndex] : null;
  const slots = (
    <div className="z-slots">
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
        <div className="z-top"><Club small /></div>
        <div className="z-center z-intro">
          <div className="ttl"><KT text={`${toAr(total)} كروت جديدة`} d={0.3} /></div>
          <div className="backs">{Array.from({ length: total }).map((_, i) => <div key={i} className="bk" style={{ animationDelay: `${0.5 + i * 0.15}s` }}><img src="/launch/logo-gold.svg" alt="" /></div>)}</div>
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
      <div className="z-card">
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

// ── الكروت الخمسة معاً — ومعها تصويت الجمهور: السؤال مكان العنوان، وتحت كلّ كرت عمودٌ يتحرّك مع الأصوات،
//    وعند التسكير يرتفع الأعلى بختمٍ ويخفت الباقي ──
const votesAr = (n: number) => (n >= 3 && n <= 10 ? 'أصوات' : 'صوت');
function Lineup({ s }: { s: any }) {
  const cards: Card[] = s.cards || [];
  const v = s.cardVote || null;
  const total = Number(v?.total || 0);
  const top: string[] = v?.top || [];
  const stamp = !v ? '' : /أقوى/.test(v.question) ? 'الأقوى' : /فايد|مفيد|أفيد/.test(v.question) ? 'الأفيد' : 'الأكثر حبّاً';
  return (
    <>
      <div className="z-top"><Club small /></div>
      <div className={`z-lineup${v ? ' voting' : ''}${v?.closed ? ' closed' : ''}`}>
        <div className="ttl" key={v ? 'q:' + v.question : 'ttl'}><KT text={v ? v.question : 'الكروت الخمسة'} d={0.2} /></div>
        <div className="cards5">
          {cards.map((c, i) => {
            const n = Number(v?.counts?.[c.key] || 0); const pct = total ? (100 * n) / total : 0;
            const win = top.includes(c.key);
            return (
              <div className={`lc${win ? ' win' : ''}${v?.closed && !win ? ' lose' : ''}`} key={c.key} style={{ animationDelay: `${0.4 + i * 0.15}s` }}>
                <div className="im">
                  <img src={cardSrc(c.image)} alt={c.name} /><i className="glint" style={{ animationDelay: `${1.8 + i * 0.2}s` }} />
                  {win && <div className="vst"><div className="vstamp"><small>VOTE</small><b>{stamp}</b></div></div>}
                </div>
                <div className="nm">{c.name}</div>
                {v && <div className="vb">
                  <div className="tr"><i style={{ width: `${pct}%` }} /></div>
                  <div className="vn"><b>{toAr(Math.round(pct))}٪</b><span>{toAr(n)} {votesAr(n)}</span></div>
                </div>}
              </div>
            );
          })}
        </div>
        {v && <div className="vfoot">{v.open
          ? <>صوّت من جوّالك — <b>{toAr(total)}</b> {votesAr(total)} حتّى الآن</>
          : <>انتهى التصويت — <b>{toAr(total)}</b> {votesAr(total)}</>}</div>}
      </div>
    </>
  );
}

// ── السحب: «ملفّ مكافأة» كالقسيمة، والمشتبه به يدور حتّى يقف على الفائز ──
function Draw({ s, e }: { s: any; e: number }) {
  const winner = s.winner?.name || '';
  const names: string[] = useMemo(() => { const o = (s.drawNames || []).filter((x: string) => x !== winner); return o.length ? o : [winner]; }, [s.drawNames, winner]);
  const done = e >= SPIN_S;
  const p = Math.min(1, Math.max(0, e / SPIN_S));
  const k = Math.floor(44 * (1 - Math.pow(1 - p, 2.6)));
  const shown = done ? winner : names[(k * 7) % names.length];
  return (
    <>
      <div className="z-top"><Club small /></div>
      <File className="z-reward">
        <div className="ref"><span>ملفّ مكافأة</span><b className="n">#0001</b></div>
        <div className="head"><b>نادي المافيا</b><span>سرّيّ للغاية</span></div>
        <Fact k="المشتبه به" v={<span className={`who ${done ? 'won' : 'spin'}`} dir="auto" key={done ? 'w' : 's' + k}>{shown}</span>} />
        <Fact k="التهمة" v={s.draw?.title ? s.draw.title.replace(/^سحب /, 'الفوز بسحب ') : 'الفوز بسحب مسابقة اسم الموسم'} />
        <Fact k="الليلة" v="الثلاثاء 01/12/2026" />
        {done && <motion.div className="loot" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.4 }}>
          <div className="sec">الغنيمة</div>
          <div className="prize">{s.draw?.prize || 'مبروك'}</div>
        </motion.div>}
        {done && <div className="stamp"><small>REWARD</small><b>مكافأة</b></div>}
      </File>
    </>
  );
}

// ── البنغو ──
function Bingo({ s }: { s: any }) {
  useEffect(() => {
    const url = s.bingo?.tv; if (!url) return;
    const t = setTimeout(() => { window.location.href = url; }, 4200);
    return () => clearTimeout(t);
  }, [s.bingo?.tv]);
  return (
    <div className="z-center z-bingo">
      <Club small />
      <div className="t"><KT text="والآن…" d={0.3} /></div>
      <div className="b" dir="ltr">BINGO</div>
      <div className="s"><KT text="افتح كرت البنغو على جوّالك… بحساب النادي" d={1.2} step={0.05} /></div>
    </div>
  );
}

// ── شركاء الليلة: بطاقة «الجهة المانحة» من القسيمة لكلّ راعٍ ──
function Sponsors({ s }: { s: any }) {
  const list: any[] = s.sponsors || [];
  return (
    <>
      <div className="z-top"><Club small /></div>
      <div className="z-spons">
        <div className="ttl"><KT text="هذه الليلة برعاية" d={0.2} /></div>
        <div className="grid">
          {list.map((x, i) => (
            <motion.div key={i} className={`z-file sp ${x.main ? 'main' : ''}`} initial={{ opacity: 0, y: 40, rotate: (i % 2 ? 1.5 : -1.5) }} animate={{ opacity: 1, y: 0, rotate: (i % 2 ? 0.8 : -0.8) }} transition={{ duration: 0.9, delay: 0.5 + i * 0.18, ease: EASE_OUT }}>
              <div className="ph">{x.logo ? <img src={x.logo} alt="" /> : null}</div>
              <div className="who"><span>الجهة المانحة</span><b>{x.name}</b></div>
            </motion.div>
          ))}
        </div>
      </div>
    </>
  );
}

// ── الختام ──
function End({ s }: { s: any }) {
  return (
    <>
      <div className="z-top"><Club small /></div>
      <div className="z-end">
        <img className="title" src={art('title')} alt={s.title || ''} />
        {s.motto && <div className="tag"><KT text={s.motto} d={1} /></div>}
        <div className="q"><KT text="بتصدّق اللي بتشوفه… ولا اللي بنقال لك؟" d={1.8} /></div>
        {s.end?.text && <div className="s"><KT text={s.end.text} d={2.6} step={0.05} /></div>}
        {(s.sponsors || []).length > 0 && <div className="thanks"><span>شكراً لشركاء الليلة</span><div className="row">{(s.sponsors || []).map((x: any, i: number) => <b key={i} title={x.name}>{x.logo ? <img src={x.logo} alt={x.name} /> : x.name}</b>)}</div></div>}
      </div>
    </>
  );
}

export default function TvV3() {
  const { state: s, serverNow, error } = useLaunch<any>(600, false, 'tv');
  const now = serverNow();
  const e = s ? (now - s.stageAt) / 1000 : 0;
  const stage: string = s?.stage || 'idle';
  const sc = SCENE[stage] || SCENE.idle;
  // كسر الختم: الزقاق معتمٌ حتّى البرق، ثمّ يصفو مع العنوان، ويعتم أكثر أثناء حكاية نجوى ليُقرأ النصّ فوق الوجوه
  let dim = sc.dim;
  if (stage === 'break') {
    const pr = s?.prophecy || {}; const at = typeof pr.at === 'number' ? pr.at : (s?.stageAt || 0) + Number(pr.lead ?? 4) * 1000;
    const we: number[] = Array.isArray(pr.we) ? pr.we : []; const tEnd = we.length ? we[we.length - 1] : 70; const t = (now - at) / 1000;
    dim = e < 2 ? 0.82 : t >= -0.8 && t < tEnd + 2.5 ? 0.8 : 0.5;
  }
  const view = ['club', 'stats', 'champs', 'certs', 'cards'].includes(stage) ? stage : `${stage}:${s?.seq ?? 0}`;
  return (
    <div className={`tv t3 st-${stage}`}>
      <AnimatePresence>
        <motion.img key={sc.bg} className="z-bg" src={art(sc.bg)} alt="" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 1.6 }}
          style={{ filter: sc.blur ? `blur(${sc.blur}px)` : undefined }} onError={ev => { (ev.target as HTMLImageElement).style.display = 'none'; }} />
      </AnimatePresence>
      <div className="z-dim" style={{ opacity: dim }} />
      <div className="z-floor" />
      <div className="z-fog"><i /><i /></div>
      <Rain amount={sc.rain} />
      <div className="z-lamp" />
      {!s ? <div className="z-center"><Club /><div className="z-wait">{error ? 'جارٍ الاتّصال…' : ''}</div></div> : (
        <AnimatePresence mode="sync">
          <motion.div key={view} className="z-stage" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, filter: 'blur(8px)', transition: { duration: 0.55 } }} transition={{ duration: 0.8 }}>
            {stage === 'idle' && <Idle />}
            {stage === 'countdown' && <Countdown s={s} now={now} />}
            {stage === 'club' && <ClubIntro s={s} />}
            {stage === 'stats' && <Stats s={s} />}
            {stage === 'champs' && <Champs s={s} />}
            {stage === 'certs' && <Certs s={s} />}
            {stage === 'sponsors' && <Sponsors s={s} />}
            {stage === 'break' && <Break s={s} e={e} now={now} serverNow={serverNow} />}
            {stage === 'cards' && <Cards s={s} e={e} now={now} serverNow={serverNow} />}
            {stage === 'lineup' && <Lineup s={s} />}
            {stage === 'draw' && <Draw s={s} e={e} />}
            {stage === 'bingo' && <Bingo s={s} />}
            {stage === 'end' && <End s={s} />}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
}
