'use client';
// 📺 شاشة القاعة للبنجو — /bingo/tv (اختياريّاً ?game=ID). صامتة، بلا لمس، على حاسوب التلفاز.
import { useEffect, useState } from 'react';
import BingoTv from '@/components/bingo/BingoTv';

export default function BingoTvPage() {
  const [game, setGame] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    const n = Number(new URLSearchParams(window.location.search).get('game'));
    setGame(Number.isInteger(n) && n > 0 ? n : null);
    // الشاشة تبقى مضاءة إن سمح المتصفّح
    let lock: any = null;
    const ask = () => { try { (navigator as any).wakeLock?.request('screen').then((l: any) => { lock = l; }).catch(() => { }); } catch { /* اختياريّ */ } };
    ask(); const onVis = () => { if (document.visibilityState === 'visible') ask(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); try { lock?.release(); } catch { /* */ } };
  }, []);
  if (game === undefined) return <div style={{ position: 'fixed', inset: 0, background: '#000' }} />;
  return <BingoTv gameId={game} />;
}
