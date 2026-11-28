'use client';
// 🎬 قطع مشتركة بين التلفاز وجوّال الضيف
// • SyncText / SyncWhole: نصّ الراوي يظهر مع صوته لا قبله. wt = وقت ظهور كلّ كلمة (ثوانٍ من بدء المقطع)،
//   مولَّدة من الصوت نفسه (prophecy-launch/show/tools/word-times.py) ومحفوظة في المحتوى لا الكود.
//   الكلمات التي لم تُقل بعد تحجز مكانها مخفيّة، فلا يقفز النصّ ولا تتحرّك الفقاعة.
// • Prompter: حكاية نجوى على الجوّال كشريطٍ يمرّ مع الكلام: السطر الحاليّ كاملاً،
//   ونصف السطر الذي قبله من الأسفل يتلاشى، ونصف الذي بعده من الأعلى.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Line } from './useLaunch';

export const words = (s?: string | null) => String(s || '').split(/\s+/).filter(Boolean);

/** نصٌّ كلمةً كلمة: from = موضع أوّل كلماته في wt؛ el = الثواني منذ بدء المقطع (Infinity = انتهى).
 *  reserve: الكلمات القادمة تحجز مكانها مخفيّة (التلفاز: لا إطار يكشف الفراغ)؛ وبدونه يكبر النصّ كالكتابة (فقاعة الجوّال). */
export function SyncText({ text, wt, from = 0, el, reserve = true }: { text?: string | null; wt?: number[] | null; from?: number; el: number; reserve?: boolean }) {
  const w = words(text);
  if (!wt || !Number.isFinite(el)) return <>{text}</>;
  const said = (i: number) => (wt[from + i] ?? 0) <= el;
  if (!reserve) return <>{w.filter((_, i) => said(i)).map((x, i, a) => <span key={i} className="sw on in">{x}{i < a.length - 1 ? ' ' : ''}</span>)}</>;
  return <>{w.map((x, i) => <span key={i} className={`sw${said(i) ? ' on' : ''}`}>{x}{i < w.length - 1 ? ' ' : ''}</span>)}</>;
}

/** هل قيلت كلّ كلمات هذا المقطع من النصّ؟ (للاسم: يظهر كاملاً حين تُقال آخر كلمة فيه) */
export function saidAll(wt: number[] | null | undefined, from: number, count: number, el: number) {
  if (!wt || !Number.isFinite(el)) return true;
  return (wt[from + count - 1] ?? 0) <= el;
}

export function Prompter({ lines, t, onSize }: { lines: Line[]; t: number; onSize?: () => void }) {
  let i = 0;
  lines.forEach((l, k) => { if (l.t <= t) i = k; });
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const sizeCb = useRef(onSize); sizeCb.current = onSize;
  const lastW = useRef(0);
  const [rev, setRev] = useState(0);
  const [ready, setReady] = useState(false);
  const [geo, setGeo] = useState({ top: 0, h: 0, ft: 0, fb: 0 });

  // عرضٌ تغيّر أو خطٌّ اكتمل تحميله ⇒ نقيس من جديد؛ وكلّ تغيّر في الارتفاع يبلغ المحادثة لتبقى عند آخرها
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastW.current) { lastW.current = el.clientWidth; setRev(r => r + 1); }
      sizeCb.current?.();
    });
    ro.observe(el);
    (document as any).fonts?.ready?.then(() => setRev(r => r + 1));
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setReady(true)));
    return () => { ro.disconnect(); cancelAnimationFrame(id); };
  }, []);

  useLayoutEffect(() => {
    const kids = inner.current?.children as HTMLCollectionOf<HTMLElement> | undefined;
    const c = kids?.[i]; if (!kids || !c) return;
    const p = kids[i - 1], n = kids[i + 1];
    const top = p ? p.offsetTop + p.offsetHeight / 2 : c.offsetTop;
    const bottom = n ? n.offsetTop + n.offsetHeight / 2 : c.offsetTop + c.offsetHeight;
    const g = { top, h: bottom - top, ft: c.offsetTop - top, fb: bottom - (c.offsetTop + c.offsetHeight) };
    setGeo(o => (Math.abs(o.top - g.top) < 0.5 && Math.abs(o.h - g.h) < 0.5 && Math.abs(o.ft - g.ft) < 0.5 ? o : g));
  }, [i, rev, lines.length]);

  // نصفا السطرين المجاورين ظاهران ويخفتان نحو الحافّة (لا يختفيان تماماً)
  const mask = `linear-gradient(to bottom, rgba(0,0,0,.18) 0, #000 ${geo.ft}px, #000 calc(100% - ${geo.fb}px), rgba(0,0,0,.18) 100%)`;
  return (
    <div className={`pr${ready ? ' ready' : ''}`} ref={box} style={geo.h ? { height: geo.h, WebkitMaskImage: mask, maskImage: mask } : undefined}>
      <div className="pr-in" ref={inner} style={{ transform: `translateY(${-geo.top}px)` }}>
        {lines.map((l, k) => (
          <div key={k} className={`ln${l.kind === 'verse' ? ' v' : ''}${k === i ? ' cur' : k < i ? ' past' : ' next'}`}>{l.text}</div>
        ))}
      </div>
    </div>
  );
}
