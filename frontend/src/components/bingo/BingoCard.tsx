'use client';
// 🎱 ورقة اللاعب: ٥×٥، الأعمدة B I N G O من اليسار، الوسط مجّانيّ.
// التعليم بيد اللاعب (قرار المالك t1)، والرقم الذي ظهر ولم يُعلَّم يتوهّج بعد glowDelaySec ثانية — مساعدة لمن لم ينتبه.
import { FREE } from './bingo-client';

export interface CardView { id: number; no: number; grid: number[] }

const ROWS = [0, 1, 2, 3, 4].map(r => [0, 1, 2, 3, 4].map(c => r * 5 + c));
const COLS = [0, 1, 2, 3, 4].map(c => [0, 1, 2, 3, 4].map(r => r * 5 + c));
const LINES = [...ROWS, ...COLS, [0, 6, 12, 18, 24], [4, 8, 12, 16, 20]];
const SETS: Record<string, number[][]> = {
  line: LINES,
  two_lines: (() => { const o: number[][] = []; for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) o.push(Array.from(new Set(LINES[i].concat(LINES[j])))); return o; })(),
  corners: [[0, 4, 20, 24]], x: [[0, 6, 12, 18, 24, 4, 8, 16, 20]],
  frame: [Array.from(new Set(ROWS[0].concat(ROWS[4], COLS[0], COLS[4])))], full: [Array.from({ length: 25 }, (_, i) => i)],
};
/** هل اكتمل النمط بتعليمات اللاعب وبالأرقام الظاهرة؟ يعيد الخانات أو null */
export function localComplete(grid: number[], marks: Set<number>, shown: Set<number>, pattern: string): number[] | null {
  const ok = (i: number) => i === FREE || (marks.has(grid[i]) && shown.has(grid[i]));
  for (const set of SETS[pattern] || LINES) if (set.every(ok)) return set;
  return null;
}

export default function BingoCard({ card, marks, shownAt, now, glowSec, onToggle, winCells, small, dim }: {
  card: CardView; marks: Set<number>; shownAt: Map<number, number>; now: number; glowSec: number;
  onToggle?: (n: number) => void; winCells?: number[] | null; small?: boolean; dim?: boolean;
}) {
  const w = new Set(winCells || []);
  return (
    <div className={`bn-card ${small ? 'sm' : ''} ${dim ? 'dim' : ''}`}>
      <div className="bn-hd">{'BINGO'.split('').map(l => <b key={l}>{l}</b>)}</div>
      <div className="bn-grid">
        {card.grid.map((n, i) => {
          if (i === FREE) return <div key={i} className={`bn-c free ${w.has(i) ? 'win' : ''}`} aria-label="خانة مجّانيّة">✦</div>;
          const on = marks.has(n);
          const at = shownAt.get(n);
          const glow = !on && at !== undefined && glowSec >= 0 && now - at >= glowSec * 1000;
          return (
            <button key={i} type="button" className={`bn-c ${on ? 'on' : ''} ${glow ? 'glow' : ''} ${w.has(i) ? 'win' : ''}`}
              data-n={n} aria-pressed={on} onClick={() => onToggle?.(n)}>{n}</button>
          );
        })}
      </div>
      <div className="bn-cardno"><span>ورقتك محفوظة باسمك</span><b>#{String(card.no).padStart(2, '0')}</b></div>
    </div>
  );
}
