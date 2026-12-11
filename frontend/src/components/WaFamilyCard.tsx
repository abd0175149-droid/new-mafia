'use client';
// ══════════════════════════════════════════════════════
// 🌹 «تعرّف على العيلة» — بطاقة رئيسيّة اللاعب (العيلة ق٥)
// كلّ رقمٍ من أرقامنا فردٌ في العيلة. اللاعب يسلّم على كلٍّ برسالة (الزرّ يفتح واتساب والتحيّة جاهزة)،
// ومن سلّم على الكلّ يأخذ هديّته مرّة واحدة. الخادم يقرّر كلّ شيء (/api/player-app/wa-family):
// خارج وضع العيلة أو بفردٍ واحد ⟵ enabled=false ⟵ لا بطاقة. من أكمل وأخذ هديّته ⟵ تختفي.
// ══════════════════════════════════════════════════════
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePlayer } from '@/context/PlayerContext';

const API = process.env.NEXT_PUBLIC_API_URL || '';
const AR = (v: number | string) => String(v).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

type Member = { code: string; name: string; title: string; emoji: string; color: string; about: string; image: string | null; phone: string; link: string; done: boolean };
type Family = { enabled: boolean; members: Member[]; done: number; total: number; reward?: { enabled: boolean; chips: number; granted: boolean } };

export default function WaFamilyCard() {
  const { player } = usePlayer();
  const [f, setF] = useState<Family | null>(null);
  const [focus, setFocus] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    if (!player?.token) return;
    fetch(`${API}/api/player-app/wa-family`, { headers: { Authorization: `Bearer ${player.token}` }, cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d?.success) setF(d); })
      .catch(() => {});
  }, [player?.token]);

  // عند الفتح، وعند العودة من واتساب (سلّم للتوّ)
  useEffect(() => {
    load();
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [load]);

  // من إشعار «تعرّف على العيلة» (?family=1) ⟵ البطاقة أمامه
  useEffect(() => {
    if (!f?.enabled || typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('family') === '1') {
      setFocus(true);
      box.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const t = setTimeout(() => setFocus(false), 2400);
      return () => clearTimeout(t);
    }
  }, [f?.enabled]);

  if (!f?.enabled || !f.members.length) return null;
  const all = f.done >= f.total;
  const reward = f.reward?.enabled ? f.reward : null;
  if (all && (!reward || reward.granted)) return null;

  return (
    <div ref={box} dir="rtl" className="rounded-2xl p-4 relative overflow-hidden transition-shadow"
      style={{
        background: 'linear-gradient(150deg, rgba(192,68,106,0.12), rgba(8,8,12,0.92) 55%)',
        border: '1px solid rgba(192,68,106,0.28)',
        boxShadow: focus ? '0 0 0 2px rgba(231,205,134,0.6)' : undefined,
      }}>
      <div className="flex items-baseline justify-between gap-3 mb-1">
        <h3 className="text-white font-black text-base">تعرّف على العيلة</h3>
        <span className="text-[12px] text-gray-400 tabular-nums">{AR(f.done)} من {AR(f.total)}</span>
      </div>
      <p className="text-gray-400 text-[13px] leading-relaxed mb-3">
        كلّ رقمٍ من أرقامنا فردٌ في العيلة. سلّم على كلّ واحد برسالة، وبعرّفك على حاله.
      </p>

      <div className="h-1.5 rounded-full bg-white/10 overflow-hidden mb-3" aria-hidden="true">
        <div className="h-full rounded-full" style={{ width: `${Math.round((f.done / Math.max(1, f.total)) * 100)}%`, background: 'linear-gradient(90deg, #c0446a, #E7CD86)' }} />
      </div>

      <ul className="space-y-2">
        {f.members.map(m => (
          <li key={m.code} className="flex items-center gap-3 rounded-xl p-2.5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
            <div className="w-11 h-11 rounded-full shrink-0 grid place-items-center overflow-hidden text-xl"
              style={{ background: `${m.color}33`, border: `1.5px solid ${m.color}` }}>
              {m.image ? <img src={m.image} alt="" className="w-full h-full object-cover" /> : <span aria-hidden="true">{m.emoji}</span>}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-white text-sm font-bold truncate">{m.name}<span className="text-gray-400 font-normal">، {m.title}</span></p>
              <p className="text-gray-500 text-[12px] truncate">{m.about}</p>
            </div>
            {m.done ? (
              <span className="shrink-0 text-[12px] font-bold text-emerald-400 px-2">✓ سلّمت</span>
            ) : (
              <a href={m.link} target="_blank" rel="noopener noreferrer"
                className="shrink-0 px-3.5 py-2 rounded-lg text-[13px] font-black text-black"
                style={{ background: '#25D366' }}
                aria-label={`سلّم على ${m.name} على واتساب`}>
                سلّم
              </a>
            )}
          </li>
        ))}
      </ul>

      {reward && (
        <p className="mt-3 text-[13px] text-center" style={{ color: '#E7CD86' }}>
          {all ? '🎁 هديّتك في الطريق إلى محفظتك.' : `🎁 سلّم على العيلة كلّها، وخذ ${AR(reward.chips)} رقاقة هديّة.`}
        </p>
      )}
    </div>
  );
}
