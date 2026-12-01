'use client';
// 🎱 حالة البنجو الحيّة: سؤالٌ دوريّ للخادم (لا مقابس — واي فاي القاعة ونفق كلاودفلير قد يقطعان
// ثوانٍ، والسؤال الدوريّ يعود وحده). أسرع أثناء السحب، وأبطأ قبله وبعده.
// الأرقام تصل قبل لحظة ظهورها بثانية ونصف، وتظهر على كلّ الأجهزة معاً في لحظتها (r1).
import { useEffect, useRef, useState } from 'react';
import { API, roughClock, monoNow, serverNow, syncClock, type LiveState } from './bingo-client';

export function useBingoLive(gameId?: number | null, opts: { fast?: number; slow?: number } = {}) {
  const [s, setS] = useState<LiveState | null>(null);
  const [err, setErr] = useState('');
  const [, tick] = useState(0);
  const seqRef = useRef<string>('');
  const fast = opts.fast ?? 700, slow = opts.slow ?? 1600;
  const latest = useRef<LiveState | null>(null); latest.current = s;

  useEffect(() => {
    let alive = true, h: any, fails = 0;
    syncClock().catch(() => { });
    const resync = setInterval(() => { syncClock().catch(() => { }); }, 60_000);
    const onVis = () => { if (document.visibilityState === 'visible') { syncClock().catch(() => { }); pull(); } };
    document.addEventListener('visibilitychange', onVis);
    async function pull() {
      clearTimeout(h);
      const t0 = monoNow();
      try {
        const q = gameId ? `?game=${gameId}` : '';
        const r = await fetch(`${API}/api/bingo/live${q}`, { cache: 'no-store' });
        const t1 = monoNow();
        if (!r.ok) throw new Error(String(r.status));
        const b: LiveState = await r.json();
        if (typeof b.now === 'number') roughClock(b.now, t0, t1);
        fails = 0; setErr('');
        const key = `${b.game?.id}:${b.game?.seq}:${b.draws.length}:${b.joined}:${b.cards}:${b.pending}:${b.interlude?.id ?? ''}:${b.interlude?.stage ?? ''}:${b.interlude?.answers ?? ''}:${b.interlude?.ratings?.n ?? ''}`;
        if (alive && key !== seqRef.current) { seqRef.current = key; setS(b); }
      } catch { fails++; if (fails > 2) setErr('الشبكة متقطّعة… نحاول'); }
      if (!alive) return;
      h = setTimeout(pull, fails ? Math.min(5000, 800 * fails) : busy() ? fast : slow);
    }
    const busy = () => { const g = latest.current?.game; return !!g && ['drawing', 'checking', 'ready', 'doors'].includes(g.phase); };
    pull();
    const t = setInterval(() => tick(x => (x + 1) % 1e6), 250);
    return () => { alive = false; clearTimeout(h); clearInterval(t); clearInterval(resync); document.removeEventListener('visibilitychange', onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

  const now = serverNow();
  const shown = s ? s.draws.filter(d => d.at <= now) : [];
  const next = s ? s.draws.find(d => d.at > now) || null : null;
  return { s, err, now, shown, next };
}
