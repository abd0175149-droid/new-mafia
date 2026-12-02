'use client';
// 🎱 حالة البنجو الحيّة: سؤالٌ دوريّ للخادم (لا مقابس — واي فاي القاعة ونفق كلاودفلير قد يقطعان
// ثوانٍ، والسؤال الدوريّ يعود وحده). أسرع أثناء السحب، وأبطأ قبله وبعده.
// الأرقام تصل قبل لحظة ظهورها بثانية ونصف، وتظهر على كلّ الأجهزة معاً في لحظتها (r1).
import { useEffect, useRef, useState } from 'react';
import { API, roughClock, monoNow, serverNow, syncClock, type LiveState } from './bingo-client';
import { workerTimers } from './worker-timers';

/** query: معاملات تُضاف لكلّ سؤال (شاشة الصوت بتبلّغ جهازها وحالة صوتها) · interludeFast: أسرع وقت الفقرة (الشاشة) */
export function useBingoLive(gameId?: number | null, opts: { fast?: number; slow?: number; background?: boolean; query?: () => string; interludeFast?: boolean } = {}) {
  const [s, setS] = useState<LiveState | null>(null);
  const [err, setErr] = useState('');
  const [, tick] = useState(0);
  const seqRef = useRef<string>('');
  const fast = opts.fast ?? 700, slow = opts.slow ?? 1600;
  const latest = useRef<LiveState | null>(null); latest.current = s;
  const queryRef = useRef(opts.query); queryRef.current = opts.query;

  useEffect(() => {
    let alive = true, h: any, fails = 0;
    // background: الصفحة ممكن تكون مخفيّة (لابتوب الصوت) ← السؤال الدوري من عامل خلفيّ ما بيتبطّأ
    const T = opts.background ? workerTimers() : null;
    const later = (fn: () => void, ms: number) => (T ? T.setTimeout(fn, ms) : setTimeout(fn, ms));
    const cancel = (id: any) => { if (id == null) return; if (T) T.clear(id); else clearTimeout(id); };
    syncClock().catch(() => { });
    const resync = setInterval(() => { syncClock().catch(() => { }); }, 60_000);
    const onVis = () => { if (document.visibilityState === 'visible') { syncClock().catch(() => { }); pull(); } };
    document.addEventListener('visibilitychange', onVis);
    async function pull() {
      cancel(h); h = null;
      const t0 = monoNow();
      try {
        const parts = [gameId ? `game=${gameId}` : '', queryRef.current?.() || ''].filter(Boolean);
        const q = parts.length ? `?${parts.join('&')}` : '';
        const r = await fetch(`${API}/api/bingo/live${q}`, { cache: 'no-store' });
        const t1 = monoNow();
        if (!r.ok) throw new Error(String(r.status));
        const b: LiveState = await r.json();
        if (typeof b.now === 'number') roughClock(b.now, t0, t1);
        fails = 0; setErr('');
        const key = `${b.game?.id}:${b.game?.seq}:${b.draws.length}:${b.joined}:${b.cards}:${b.pending}:${b.interlude?.id ?? ''}:${b.interlude?.stage ?? ''}:${b.interlude?.answers ?? ''}:${b.interlude?.ratings?.n ?? ''}:${b.game?.sound?.tvReady ? 1 : 0}`;
        if (alive && key !== seqRef.current) { seqRef.current = key; setS(b); }
      } catch { fails++; if (fails > 2) setErr('الشبكة متقطّعة… نحاول'); }
      if (!alive) return;
      h = later(pull, fails ? Math.min(5000, 800 * fails) : busy() || ((opts.background || opts.interludeFast) && latest.current?.interlude) ? fast : slow);
    }
    const busy = () => { const g = latest.current?.game; return !!g && ['drawing', 'checking', 'ready', 'doors'].includes(g.phase); };
    pull();
    const t = setInterval(() => tick(x => (x + 1) % 1e6), 250);
    return () => { alive = false; cancel(h); T?.close(); clearInterval(t); clearInterval(resync); document.removeEventListener('visibilitychange', onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

  const now = serverNow();
  const shown = s ? s.draws.filter(d => d.at <= now) : [];
  const next = s ? s.draws.find(d => d.at > now) || null : null;
  return { s, err, now, shown, next };
}
