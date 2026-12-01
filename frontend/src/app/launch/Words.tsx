'use client';
// 📱 حكاية نجوى على جوّال الضيف بنفس منطق التلفاز: النصّ كلّه يمرّ في نافذة، والكلمة التي تُقال الآن مضاءة.
// التوقيت من ws/we (بداية كلّ كلمة ونهايتها من محاذاة الصوت بالنصّ) وبدء الصوت الفعليّ على لابتوب الصوت،
// والساعة إطاراً إطاراً من «ساعة العرض» (تقف مع الإيقاف المؤقّت).
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { words } from './Parts';
import type { Line } from './useLaunch';

const HOLD = 0.12;       // تبقى الكلمة مضاءة لحظةً بعد آخر حروفها
const VIS_LEAD = 0.06;   // تُضاء قبل بدايتها بقليل (الرسم يأخذ إطاراً أو اثنين)
const ANCHOR = 0.4;      // موضع سطر القراءة من ارتفاع النافذة

type W = { text: string; line: number };
/** كلمات الحكاية وأوقاتها؛ بلا ws صالحة تتوزّع كلمات كلّ سطر على مدّته (تقريبيّ) */
export function najwaWords(lines: Line[], ws?: number[] | null, we?: number[] | null) {
  const out: W[] = [];
  lines.forEach((l, k) => words(l.text).forEach(w => out.push({ text: w, line: k })));
  if (ws && we && ws.length === out.length && we.length === out.length) return { W: out, ws, we };
  const s: number[] = [], e: number[] = [];
  lines.forEach((l, k) => {
    const ix = out.map((w, i) => (w.line === k ? i : -1)).filter(i => i >= 0);
    const end = (lines[k + 1]?.t ?? l.t + 6) - 0.45; const len = ix.reduce((a, i) => a + out[i].text.length + 1, 0);
    let at = l.t;
    for (const i of ix) { const d = ((end - l.t) * (out[i].text.length + 1)) / Math.max(1, len); s[i] = at; e[i] = at + d * 0.85; at += d; }
  });
  return { W: out, ws: s, we: e };
}

function useWordPos(ws: number[], we: number[], startAt: number, serverNow: () => number) {
  const start = useRef(startAt); start.current = startAt;
  const [pos, setPos] = useState({ i: -1, on: false });
  useEffect(() => {
    let id = 0;
    const f = () => {
      const t = (serverNow() - start.current) / 1000 + VIS_LEAD;
      let lo = 0, hi = ws.length - 1, i = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (ws[m] <= t) { i = m; lo = m + 1; } else hi = m - 1; }
      const on = i >= 0 && t <= we[i] + HOLD;
      setPos(p => (p.i === i && p.on === on ? p : { i, on }));
      id = requestAnimationFrame(f);
    };
    id = requestAnimationFrame(f);
    return () => cancelAnimationFrame(id);
  }, [ws, we, serverNow]);
  return pos;
}

/** نافذة الحكاية: سطر الكلمة الحاليّة يبقى عند خطّ القراءة، وما قيل أخفت، وما لم يُقل باهت */
export function PhoneReader({ lines, ws, we, startAt, serverNow }: { lines: Line[]; ws?: number[] | null; we?: number[] | null; startAt: number; serverNow: () => number }) {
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
  const cls = (i: number) => (i === pos.i && pos.on ? 'w c' : i <= pos.i ? 'w p' : 'w');
  return (
    <div className={`rd${ready && y != null ? ' ready' : ''}`} ref={box}>
      <div className="rd-in" ref={inner} style={{ transform: `translateY(${y ?? 0}px)`, opacity: y == null ? 0 : 1 }}>
        {lines.map((l, k) => (
          <p key={k} className={`rd-l${l.kind === 'verse' ? ' v' : ''}`}>
            {N.W.map((w, i) => (w.line === k ? <Fragment key={i}><span data-i={i} className={cls(i)}>{w.text}</span>{' '}</Fragment> : null))}
          </p>
        ))}
      </div>
    </div>
  );
}
