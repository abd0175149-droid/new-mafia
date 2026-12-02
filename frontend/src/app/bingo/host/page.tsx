'use client';
// 🎛️ جوّال الليدر للبنجو — /bingo/host?game=ID (حساب الطاقم: ليدر أو أدمن)
import { useEffect, useState } from 'react';
import Link from 'next/link';
import BingoHostPanel from '@/components/bingo/BingoHostPanel';
import { staffToken } from '@/components/bingo/bingo-client';

export default function BingoHostPage() {
  const [game, setGame] = useState<number | null | undefined>(undefined);
  const [tok, setTok] = useState<string | null>(null);
  useEffect(() => {
    const n = Number(new URLSearchParams(window.location.search).get('game'));
    setGame(Number.isInteger(n) && n > 0 ? n : null);
    setTok(staffToken());
    // الشاشة تبقى مضاءة: الجوّال ممكن يكون مصدر صوت الفقرات، ولو قفل بيسكت
    let lock: any = null;
    const ask = () => { try { (navigator as any).wakeLock?.request('screen').then((l: any) => { lock = l; }).catch(() => { }); } catch { /* اختياريّ */ } };
    ask(); const onVis = () => { if (document.visibilityState === 'visible') ask(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); try { lock?.release(); } catch { /* */ } };
  }, []);
  if (game === undefined || tok === null) return <div style={{ position: 'fixed', inset: 0, background: '#050505' }} />;
  if (!tok) return <div dir="rtl" style={{ position: 'fixed', inset: 0, background: '#050505', color: '#efe8da', display: 'grid', placeItems: 'center', fontFamily: 'Tajawal, sans-serif', padding: 24, textAlign: 'center' }}>
    <div><p style={{ fontSize: 18, marginBottom: 14 }}>ادخل بحساب الطاقم أوّلاً</p>
      <Link href={`/admin/login?next=${encodeURIComponent('/bingo/host' + (game ? `?game=${game}` : ''))}`} style={{ color: '#C5A059', fontWeight: 700 }}>دخول الطاقم ←</Link></div></div>;
  return <BingoHostPanel gameId={game} />;
}
