'use client';
// 🎞️ طبقات الحركة للتلفاز: جوٌّ سينمائيّ يُرسم على كرت الشاشة (دخانٌ يتحرّك وضوءٌ يعبر الستائر الخشبيّة)،
// وجمرٌ ذهبيّ يتطاير وينفجر في اللحظات الكبيرة، وعناوين تُخطّ بالذهب ثمّ تمتلئ، وأرقام وساعة بحركة.
// كلّ شيء يقرأ من المرحلة؛ لا شيء يمسّ التوقيت أو مزامنة الصوت.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { toAr } from '../useLaunch';

export type Mood = { light: number; blinds: number; warm: number; spot: number; flash?: number };

const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const FRAG = `precision mediump float;
uniform vec2 uRes;uniform float uTime,uLight,uBlinds,uWarm,uSpot,uFlash;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);
 return mix(mix(h(i),h(i+vec2(1.,0.)),u.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),u.x),u.y);}
float fbm(vec2 p){float v=0.,a=.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<4;i++){v+=a*n(p);p=m*p;a*=.5;}return v;}
void main(){
 vec2 uv=gl_FragCoord.xy/uRes;float ar=uRes.x/uRes.y;vec2 p=vec2(uv.x*ar,uv.y);
 float t=uTime*.035;
 vec2 q=vec2(fbm(p*1.5+vec2(0.,t)),fbm(p*1.5+vec2(5.2,-t*.8)));
 float sm=fbm(p*2.1+1.8*q+vec2(t*.7,-t*.4));
 vec2 d=p-vec2(uSpot*ar,1.18);float ang=atan(d.x,-d.y);
 float cone=smoothstep(.46,.0,abs(ang))*smoothstep(2.1,.15,length(d));
 float bl=.42+.58*smoothstep(-.15,.35,sin((p.y+p.x*.42)*34.+uTime*.15));
 float beam=cone*mix(1.,bl,uBlinds);
 float vol=beam*(.28+1.15*smoothstep(.22,.82,sm))*uLight;
 vec3 shadowC=vec3(.026,.014,.02);
 vec3 smokeC=mix(vec3(.11,.045,.06),vec3(.15,.1,.065),uWarm);
 vec3 lightC=mix(vec3(1.,.74,.5),vec3(1.,.86,.6),uWarm);
 vec3 col=shadowC+smokeC*smoothstep(.32,.92,sm)*.6+lightC*vol*.4;
 col+=lightC*uFlash*1.4*smoothstep(1.3,.0,length(p-vec2(.5*ar,.56)));
 float vig=smoothstep(1.3,.3,length((uv-.5)*vec2(1.3,1.05)));col*=mix(.3,1.,vig);
 col+=(h(uv*uRes+fract(uTime*7.)*91.)-.5)*.04;
 gl_FragColor=vec4(col,1.);
}`;

/** الجوّ: دخانٌ وضوءٌ عبر الستائر، بنصف دقّة الشاشة و٣٠ إطاراً (يكفي لحركة بطيئة ويحمي حواسيب التلفاز) */
export function Atmos({ mood }: { mood: Mood }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const target = useRef(mood); target.current = mood;
  const [ok, setOk] = useState(true);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const gl = c.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance' }) as WebGLRenderingContext | null;
    if (!gl) { setOk(false); return; }
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram()!; gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { setOk(false); return; }
    gl.useProgram(pr);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = (k: string) => gl.getUniformLocation(pr, k);
    const u = { res: U('uRes'), time: U('uTime'), light: U('uLight'), blinds: U('uBlinds'), warm: U('uWarm'), spot: U('uSpot'), flash: U('uFlash') };
    const size = () => { c.width = Math.round(innerWidth / 2); c.height = Math.round(innerHeight / 2); gl.viewport(0, 0, c.width, c.height); };
    size(); addEventListener('resize', size);
    const cur = { ...target.current, flash: 0 };
    const t0 = performance.now(); let id = 0, last = 0;
    const f = (now: number) => {
      id = requestAnimationFrame(f);
      if (now - last < 32) return; last = now;
      const m = target.current; const k = 0.04;
      cur.light += (m.light - cur.light) * k; cur.blinds += (m.blinds - cur.blinds) * k; cur.warm += (m.warm - cur.warm) * k; cur.spot += (m.spot - cur.spot) * k;
      cur.flash += ((m.flash || 0) - cur.flash) * 0.25;
      gl.uniform2f(u.res, c.width, c.height); gl.uniform1f(u.time, (now - t0) / 1000);
      gl.uniform1f(u.light, cur.light); gl.uniform1f(u.blinds, cur.blinds); gl.uniform1f(u.warm, cur.warm); gl.uniform1f(u.spot, cur.spot); gl.uniform1f(u.flash, cur.flash);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    id = requestAnimationFrame(f);
    return () => { cancelAnimationFrame(id); removeEventListener('resize', size); };
  }, []);
  return ok ? <canvas className="x-atmos" ref={ref} aria-hidden /> : <div className="x-atmos x-atmos-css" aria-hidden />;
}

// ── الجمر: ذرّات ذهبيّة متوهّجة تصعد، وانفجارٌ عند الطلب: burst(x, y, عدد) بنِسَب الشاشة ──
export function burst(x: number, y: number, n = 60, power = 1) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('x-burst', { detail: { x, y, n, power } }));
}
export function Embers({ density = 1 }: { density?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dens = useRef(density); dens.current = density;
  useEffect(() => {
    const c = ref.current; if (!c) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = c.getContext('2d'); if (!ctx) return;
    // ذرّة متوهّجة مرسومة مرّة واحدة
    const spr = document.createElement('canvas'); spr.width = spr.height = 64;
    const sx = spr.getContext('2d')!; const g = sx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,244,214,1)'); g.addColorStop(.18, 'rgba(255,214,140,.85)'); g.addColorStop(.45, 'rgba(226,150,60,.25)'); g.addColorStop(1, 'rgba(200,120,40,0)');
    sx.fillStyle = g; sx.fillRect(0, 0, 64, 64);
    let W = 0, H = 0;
    const size = () => { W = c.width = Math.round(innerWidth * 0.75); H = c.height = Math.round(innerHeight * 0.75); };
    size(); addEventListener('resize', size);
    type P = { x: number; y: number; vx: number; vy: number; s: number; a: number; life: number; age: number; ph: number; amb: boolean };
    const ps: P[] = [];
    const amb = () => ({ x: Math.random() * W, y: H + Math.random() * H * 0.3, vx: 0, vy: -(0.15 + Math.random() * 0.5), s: 3 + Math.random() * 10, a: 0.2 + Math.random() * 0.5, life: 1e9, age: 0, ph: Math.random() * 6.28, amb: true });
    for (let i = 0; i < 70; i++) { const p = amb(); p.y = Math.random() * H; ps.push(p); }
    const onBurst = (e: any) => {
      const { x, y, n, power } = e.detail || {};
      for (let i = 0; i < Math.min(220, n); i++) {
        const a = Math.random() * Math.PI * 2, v = (1.5 + Math.random() * 6) * (power || 1);
        ps.push({ x: x * W, y: y * H, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, s: 4 + Math.random() * 14, a: 0.6 + Math.random() * 0.4, life: 60 + Math.random() * 90, age: 0, ph: Math.random() * 6.28, amb: false });
      }
    };
    addEventListener('x-burst', onBurst);
    let id = 0, t = 0;
    const f = () => {
      id = requestAnimationFrame(f); t++;
      ctx.clearRect(0, 0, W, H); ctx.globalCompositeOperation = 'lighter';
      const want = Math.round(70 * dens.current);
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i]; p.age++;
        if (p.amb) { p.x += Math.sin(t / 70 + p.ph) * 0.35; p.y += p.vy; if (p.y < -20) { if (ps.filter(q => q.amb).length > want) { ps.splice(i, 1); continue; } Object.assign(p, amb()); } }
        else { p.vx *= 0.965; p.vy = p.vy * 0.965 - 0.035; p.x += p.vx; p.y += p.vy; if (p.age > p.life) { ps.splice(i, 1); continue; } }
        const fade = p.amb ? (0.55 + 0.45 * Math.sin(t / 25 + p.ph)) : 1 - p.age / p.life;
        ctx.globalAlpha = Math.max(0, p.a * fade); ctx.drawImage(spr, p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
      }
      while (ps.filter(q => q.amb).length < want) ps.push(amb());
    };
    id = requestAnimationFrame(f);
    return () => { cancelAnimationFrame(id); removeEventListener('resize', size); removeEventListener('x-burst', onBurst); };
  }, []);
  return <canvas className="x-embers" ref={ref} aria-hidden />;
}

/** ضوءٌ أفقيّ (عدسة سينمائيّة) يعبر الشاشة عند تبدّل المشهد */
export function Streak({ run }: { run: string }) {
  if (!run) return null;
  return <div className="x-streak" key={run} aria-hidden><i /></div>;
}

/** نصٌّ بحركة: كلّ كلمة تصعد من ضبابٍ إلى وضوح، بتتابعٍ قصير (الكلمة كاملة: لا تقطيع للحروف العربيّة المتّصلة) */
export function KT({ text, d = 0, step = 0.07, className = '' }: { text?: string | null; d?: number; step?: number; className?: string }) {
  const w = String(text || '').split(/\s+/).filter(Boolean);
  return (
    <span className={`kt ${className}`}>
      {w.map((x, i) => <span key={i} className="kw" style={{ animationDelay: `${d + i * step}s` }}>{x}{i < w.length - 1 ? ' ' : ''}</span>)}
    </span>
  );
}

/** عنوانٌ يُخطّ بالذهب ثمّ يمتلئ ويلمع (SVG: الخطّ يُرسم حول الحروف نفسها) */
export function DrawTitle({ text, className = '', d = 0, font = 'kufi' }: { text: string; className?: string; d?: number; font?: 'kufi' | 'ruqaa' }) {
  const id = useId().replace(/:/g, '');
  const ref = useRef<SVGTextElement>(null);
  const [vb, setVb] = useState<string | null>(null);
  useLayoutEffect(() => {
    const fit = () => { try { const b = ref.current?.getBBox(); if (b && b.width) setVb(`${b.x - 24} ${b.y - 24} ${b.width + 48} ${b.height + 48}`); } catch { /* */ } };
    fit(); (document as any).fonts?.ready?.then(fit);
  }, [text]);
  return (
    <svg className={`x-dt ${font} ${className}`} viewBox={vb || '-500 -150 1000 300'} style={{ ['--d' as any]: `${d}s`, opacity: vb ? 1 : 0 }} aria-label={text} role="img">
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f8e8b0" /><stop offset=".42" stopColor="#dcb45c" /><stop offset=".62" stopColor="#a87a2a" /><stop offset="1" stopColor="#efd38a" />
        </linearGradient>
        <linearGradient id={`s${id}`} x1="0" y1="0" x2="1" y2="0" gradientUnits="objectBoundingBox">
          <stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset=".5" stopColor="#fff8e0" stopOpacity=".9" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
          <animateTransform attributeName="gradientTransform" type="translate" values="-1.2 0;1.2 0;1.2 0" keyTimes="0;.35;1" dur="6s" begin={`${d + 2.6}s`} repeatCount="indefinite" />
        </linearGradient>
      </defs>
      <text ref={ref} x="0" y="0" textAnchor="middle" direction="rtl" className="f" fill={`url(#g${id})`}>{text}</text>
      <text x="0" y="0" textAnchor="middle" direction="rtl" className="s" fill={`url(#s${id})`}>{text}</text>
      <text x="0" y="0" textAnchor="middle" direction="rtl" className="o">{text}</text>
    </svg>
  );
}

/** ساعةٌ تتقلّب: كلّ خانة تتبدّل بحركة (الرقم القديم يصعد ويغيم، والجديد يطلع من تحت) */
export function FlipClock({ text }: { text: string }) {
  const ch = text.split('');
  return (
    <span className="x-flip" dir="ltr">
      {ch.map((c, i) => (
        <span key={i} className={`fc ${/[0-9٠-٩]/.test(c) ? '' : 'sep'}`}>
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span key={c} initial={{ y: '70%', opacity: 0, filter: 'blur(6px)' }} animate={{ y: '0%', opacity: 1, filter: 'blur(0px)' }}
              exit={{ y: '-70%', opacity: 0, filter: 'blur(6px)' }} transition={{ duration: 0.45, ease: [0.23, 1, 0.32, 1] }}>{c}</motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  );
}

/** عدّاد العجلات: كلّ خانة أسطوانة تدور (بضبابيّة الحركة) وتقف على رقمها، ثمّ وميضٌ وجمر */
export function Odometer({ n, ms = 2400, onDone }: { n: number; ms?: number; onDone?: () => void }) {
  const digits = String(Math.max(0, Math.round(n))).split('').map(Number);
  const [go, setGo] = useState(false);
  const [done, setDone] = useState(false);
  const cb = useRef(onDone); cb.current = onDone;
  useEffect(() => {
    const a = requestAnimationFrame(() => requestAnimationFrame(() => setGo(true)));
    const t = setTimeout(() => { setDone(true); cb.current?.(); }, ms + 80);
    return () => { cancelAnimationFrame(a); clearTimeout(t); };
  }, [ms]);
  return (
    <span className={`x-odo ${done ? 'done' : ''}`} dir="ltr">
      {digits.map((d, i) => {
        const dur = ms - (digits.length - 1 - i) * 220;
        return (
          <span className="cell" key={i}>
            <span className="reel" style={{ transform: `translateY(${go ? (-(20 + d) * 100) / 30 : 0}%)`, transitionDuration: `${dur}ms`, animationDuration: `${dur}ms` }}>
              {Array.from({ length: 30 }, (_, k) => <span key={k}>{toAr(k % 10)}</span>)}
            </span>
          </span>
        );
      })}
      <i className="lock" aria-hidden />
    </span>
  );
}
