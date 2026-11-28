'use client';
// 🎬 باب ليلة الإطلاق في رئيسيّة اللاعب (الويب المثبّت والمتصفّح)
// • يظهر يوم الإطلاق وحده (الخادم يقرّر النافذة: entry.open)، وللأدمن دائماً بوسم «تجربة» ليجرّبه قبل اليوم.
// • لا يذكر اسم الموسم ولا الكروت: نصّه عامّ قبل الكسر وبعده.
// • يفتح /launch داخل التطبيق نفسه (from=app ⇒ زرّ رجوع في الصفحة).
import { useEffect, useState } from 'react';
import Link from 'next/link';

const API = process.env.NEXT_PUBLIC_API_URL || '';
const AR = (v: number | string) => String(v).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
const BEFORE = ['idle', 'countdown'];

function adminToken() {
  try {
    const t = localStorage.getItem('token') || '';
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    return t && u?.role === 'admin' ? t : '';
  } catch { return ''; }
}

function left(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return AR(h > 0 ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`);
}

export default function LaunchEntryCard() {
  const [s, setS] = useState<any>(null);
  const [admin, setAdmin] = useState(false);
  const [offset, setOffset] = useState(0);
  const [, tick] = useState(0);

  useEffect(() => {
    let alive = true; let h: any;
    const adm = adminToken(); setAdmin(!!adm);
    const pull = async () => {
      try {
        const t0 = Date.now();
        const r = await fetch(`${API}/api/launch-show/state`, { cache: 'no-store', headers: adm ? { Authorization: `Bearer ${adm}` } : undefined });
        if (r.ok) { const b = await r.json(); if (alive) { setS(b); if (typeof b.now === 'number') setOffset(b.now - (t0 + Date.now()) / 2); } }
      } catch { /* الشبكة: نحاول بعد دقيقة */ }
      if (alive) h = setTimeout(pull, 60_000);
    };
    pull();
    const t = setInterval(() => tick(x => x + 1), 1000);
    return () => { alive = false; clearTimeout(h); clearInterval(t); };
  }, []);

  if (!s) return null;
  const open = !!s.entry?.open;
  if (!open && !admin) return null;

  const now = Date.now() + offset;
  const breakAt = s.breakAt ? new Date(s.breakAt).getTime() : 0;
  const before = BEFORE.includes(s.stage) && (!breakAt || now < breakAt + 10 * 60_000);
  const ended = s.stage === 'end';
  const sub = ended ? 'انتهت الليلة… شكراً إنّك كنت معنا'
    : !before ? 'مباشر الآن… ادخل وتابع معنا'
    : breakAt && breakAt > now ? <>الختم يُكسر بعد <b style={{ color: '#E7CD86', fontVariantNumeric: 'tabular-nums' }}>{left(breakAt - now)}</b></>
    : 'الختم يُكسر الآن… ادخل';

  return (
    <Link
      href="/launch?from=app"
      className="block rounded-2xl p-4 active:scale-[0.99] transition-transform"
      style={{
        background: 'radial-gradient(120% 140% at 85% 20%, #2a2119 0%, #15110d 60%, #0b0907 100%)',
        border: '1px solid rgba(201,162,74,.55)', boxShadow: '0 8px 24px rgba(0,0,0,.45)',
      }}
    >
      <div className="flex items-center gap-3">
        <img src={before ? '/launch/seal-intact.webp' : '/launch/seal-broken.webp'} alt="" className="w-14 h-14 object-contain flex-none" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <p style={{ fontFamily: 'Amiri, Georgia, serif', fontWeight: 700, fontSize: 19, lineHeight: 1.25, color: '#E7CD86' }}>ليلة الإطلاق</p>
            {!open && admin && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'rgba(227,154,91,.18)', color: '#E39A5B' }}>تجربة — تظهر لك وحدك</span>}
          </div>
          <p className="text-[13px] mt-0.5" style={{ color: '#CDBFA8' }}>{sub}</p>
        </div>
        <span className="flex-none px-4 py-2 rounded-lg text-sm font-bold" style={{ background: '#C9A24A', color: '#120F0C' }}>ادخل</span>
      </div>
    </Link>
  );
}
