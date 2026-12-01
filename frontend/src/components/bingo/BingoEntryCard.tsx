'use client';
// 🎱 باب البنجو في رئيسيّة اللاعب — يظهر حين تكون لعبة بنجو مفتوحة الأبواب أو جارية.
// لا يراه إلّا من فُتح له البنجو: المفتاح bingo_v1 للجميع، أو ليلة بنجو حقيقيّة مفتوحة، أو حساب مرتبط بأدمن (بوسم «تجربة»).
// الحاجز على ليلة البنجو يرى لعبة ليلته ويدخلها مباشرةً بلا رمز (مثل غرفة المافيا من الحجز).
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { API, AR, playerToken } from './bingo-client';

export default function BingoEntryCard() {
  const [a, setA] = useState<{ enabled: boolean; preview: boolean; gameId: number | null; booked?: boolean; night?: boolean } | null>(null);
  const [live, setLive] = useState<any>(null);
  useEffect(() => {
    let alive = true, h: any;
    const pull = async () => {
      try {
        const tok = playerToken();
        const r = await fetch(`${API}/api/bingo/access`, { cache: 'no-store', headers: tok ? { Authorization: `Bearer ${tok}` } : undefined });
        const b = await r.json();
        if (!alive) return;
        setA(b);
        if (b.enabled && b.gameId) { const l = await (await fetch(`${API}/api/bingo/live?game=${b.gameId}`, { cache: 'no-store' })).json(); if (alive) setLive(l); }
        else setLive(null);
      } catch { /* نعيد بعد قليل */ }
      if (alive) h = setTimeout(pull, 30_000);
    };
    pull();
    return () => { alive = false; clearTimeout(h); };
  }, []);
  const g = live?.game;
  if (!a?.enabled || !g || !['doors', 'live'].includes(g.status)) return null;
  // مثل غرفة المافيا: البطاقة للحاجز على ليلة البنجو (أو حين يُفتح البنجو للجميع من المفتاح)
  if (a.night && !a.booked) return null;
  const sub = (a.booked ? 'حجزك جاهز، تدخل مباشرةً — ' : '') + (g.status === 'doors' ? `الأبواب مفتوحة، دخل ${AR(live.joined)}` : `جارية، المرحلة ${AR(g.stageIdx + 1)} من ${AR(g.stages.length)}`);
  return (
    <Link href={`/bingo?game=${g.id}`} className="block rounded-xl border p-3 mb-3" style={{ background: 'linear-gradient(135deg,#16120b,#0b0a08)', borderColor: 'rgba(197,160,89,.45)', textDecoration: 'none' }}>
      <div className="flex items-center gap-3" dir="rtl">
        <span style={{ fontSize: 30 }}>🎱</span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <b style={{ color: '#C5A059', fontFamily: 'Amiri, serif', fontSize: 19 }}>{g.title}</b>
            {a.preview && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'rgba(227,154,91,.18)', color: '#E39A5B' }}>تجربة — تظهر لك وحدك</span>}
          </div>
          <small style={{ color: '#9a8f7e', fontSize: 12.5 }}>{sub}</small>
        </div>
        <span className="px-4 py-2 rounded-xl text-sm font-bold" style={{ background: 'linear-gradient(135deg,#fbbf24,#d97706)', color: '#000' }}>🎯 ادخل</span>
      </div>
    </Link>
  );
}
