'use client';
// 🎱 ورقة اللاعب: ٥×٥، الأعمدة B I N G O من اليسار، الوسط مجّانيّ.
// التعليم بيد اللاعب (قرار المالك t1)، والرقم الذي ظهر ولم يُعلَّم يتوهّج بعد glowDelaySec ثانية — مساعدة لمن لم ينتبه.
// • الخطّ عمودٌ رأسيّ فقط، والقطر في «شكل X» وحده (قرار المالك 2026-11-30) — مطابقٌ لـ bingo-rules.ts في الخادم.
// • deal: حين تُوزَّع الورقة تدور أرقام كلّ خانة ثمّ تستقرّ عموداً بعد عمود (قرار المالك 2026-11-30).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FREE } from './bingo-client';

export interface CardView { id: number; no: number; grid: number[] }

const ROWS = [0, 1, 2, 3, 4].map(r => [0, 1, 2, 3, 4].map(c => r * 5 + c));
const COLS = [0, 1, 2, 3, 4].map(c => [0, 1, 2, 3, 4].map(r => r * 5 + c));
const SETS: Record<string, number[][]> = {
  line: COLS,
  two_lines: (() => { const o: number[][] = []; for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) o.push(Array.from(new Set(COLS[i].concat(COLS[j])))); return o; })(),
  corners: [[0, 4, 20, 24]], x: [[0, 6, 12, 18, 24, 4, 8, 16, 20]],
  frame: [Array.from(new Set(ROWS[0].concat(ROWS[4], COLS[0], COLS[4])))], full: [Array.from({ length: 25 }, (_, i) => i)],
};
/** هل اكتمل النمط بتعليمات اللاعب وبالأرقام الظاهرة؟ يعيد الخانات أو null */
export function localComplete(grid: number[], marks: Set<number>, shown: Set<number>, pattern: string): number[] | null {
  const ok = (i: number) => i === FREE || (marks.has(grid[i]) && shown.has(grid[i]));
  for (const set of SETS[pattern] || COLS) if (set.every(ok)) return set;
  return null;
}

// ── حركة التوزيع: كلّ خانة تدور بين أرقام عمودها ثمّ تستقرّ؛ الأعمدة من B إلى O، وكلّ عمود من أعلاه
const settleAt = (i: number) => 260 + (i % 5) * 170 + Math.floor(i / 5) * 60;
const DEAL_MS = settleAt(24) + 420;
const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
function useDeal(on: boolean, key: string | number) {
  const [t, setT] = useState<number | null>(null);
  const t0 = useRef(0);
  useEffect(() => {
    if (!on || reduced()) { setT(null); return; }
    t0.current = performance.now(); setT(0);
    const h = setInterval(() => {
      const x = performance.now() - t0.current;
      if (x >= DEAL_MS) { clearInterval(h); setT(null); } else setT(x);
    }, 55);
    return () => clearInterval(h);
  }, [on, key]);
  return t;
}
const spin = (i: number) => (i % 5) * 15 + 1 + Math.floor(Math.random() * 15);

export default function BingoCard({ card, marks, shownAt, now, glowSec, onToggle, winCells, small, dim, deal, still, foot, badge }: {
  card: CardView; marks: Set<number>; shownAt: Map<number, number>; now: number; glowSec: number;
  onToggle?: (n: number) => void; winCells?: number[] | null; small?: boolean; dim?: boolean;
  /** شغّل حركة التوزيع (مرّة لكلّ ورقة) */ deal?: boolean;
  /** ورقة للعرض فقط (الأوراق المقترحة): بلا تعليم ولا توهّج */ still?: boolean;
  foot?: ReactNode; badge?: ReactNode;
}) {
  const w = new Set(winCells || []);
  const t = useDeal(!!deal, card.id);
  const dealing = t !== null;
  return (
    <div className={`bn-card ${small ? 'sm' : ''} ${dim ? 'dim' : ''} ${dealing ? 'dealing' : ''}`}>
      {badge}
      <div className="bn-hd">{'BINGO'.split('').map((l, c) => <b key={l} className={dealing && t! < settleAt(c) ? 'wait' : ''}>{l}</b>)}</div>
      <div className="bn-grid">
        {card.grid.map((n, i) => {
          if (i === FREE) {
            const land = dealing && t! >= settleAt(24) - 120;
            return <div key={i} className={`bn-c free ${w.has(i) ? 'win' : ''} ${dealing ? (land ? 'land' : 'roll') : ''}`} aria-label="خانة مجّانيّة">{dealing && !land ? '' : '✦'}</div>;
          }
          if (dealing) {
            const at = settleAt(i);
            if (t! < at) return <div key={i} className="bn-c roll" aria-hidden>{spin(i)}</div>;
            return <div key={i} className={`bn-c ${t! < at + 420 ? 'land' : ''}`}>{n}</div>;
          }
          if (still) return <div key={i} className="bn-c still">{n}</div>;
          const on = marks.has(n);
          const at = shownAt.get(n);
          const glow = !on && at !== undefined && glowSec >= 0 && now - at >= glowSec * 1000;
          return (
            <button key={i} type="button" className={`bn-c ${on ? 'on' : ''} ${glow ? 'glow' : ''} ${w.has(i) ? 'win' : ''}`}
              data-n={n} aria-pressed={on} onClick={() => onToggle?.(n)}>{n}</button>
          );
        })}
      </div>
      <div className="bn-cardno">{foot ?? <><span>ورقتك محفوظة باسمك</span><b>#{String(card.no).padStart(2, '0')}</b></>}</div>
    </div>
  );
}
