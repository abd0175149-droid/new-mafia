'use client';
// ══════════════════════════════════════════════════════
// 🌹 بطاقة ما بعد الحجز (ن١) — أقوى لحظة رغبة: حجز للتوّ، ويريد أن يعرف أنّ مقعده محفوظ.
// تأكيد مقعده وتذكير لعبته يصلانه من أرقام العيلة، فيسلّم عليها الآن (الزرّ يفتح واتساب والتحيّة «مرحبا …»
// جاهزة — كلمة بطاقة التطبيق في «من أين جاؤوا»). الخادم يقرّر كلّ شيء (/api/player-app/wa-family):
// خارج وضع العيلة، أو سلّم على الكلّ ⟵ لا شيء يظهر.
// ══════════════════════════════════════════════════════
import { useCallback, useEffect, useState } from 'react';
import { usePlayer } from '@/context/PlayerContext';

const API = process.env.NEXT_PUBLIC_API_URL || '';
const AR = (v: number | string) => String(v).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

type Member = { code: string; name: string; title: string; emoji: string; color: string; image: string | null; link: string; done: boolean };
type Family = { enabled: boolean; members: Member[]; done: number; total: number; reward?: { enabled: boolean; chips: number; granted: boolean } };

export default function WaFamilyAfterBook({ onClose }: { onClose: () => void }) {
  const { player } = usePlayer();
  const [f, setF] = useState<Family | null>(null);
  const [startedFull, setStartedFull] = useState<boolean | null>(null);

  const load = useCallback(() => {
    if (!player?.token) return;
    fetch(`${API}/api/player-app/wa-family`, { headers: { Authorization: `Bearer ${player.token}` }, cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (!d?.success) return;
        setF(d);
        setStartedFull(prev => (prev === null ? !d.enabled || !d.members?.length || d.done >= d.total : prev));
      })
      .catch(() => {});
  }, [player?.token]);

  // عند الظهور، وعند العودة من واتساب (سلّم للتوّ ⟵ تتحدّث العلامة)
  useEffect(() => {
    load();
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [load]);

  // سلّم على الكلّ من قبل، أو العيلة غير مفعّلة ⟵ لا بطاقة
  useEffect(() => { if (startedFull) onClose(); }, [startedFull, onClose]);
  if (!f || startedFull !== false) return null;

  const all = f.done >= f.total;
  const reward = f.reward?.enabled ? f.reward : null;

  return (
    <div className="fixed inset-0 z-[60] bg-black/80 flex items-end sm:items-center justify-center p-3" onClick={onClose} dir="rtl">
      <div role="dialog" aria-modal="true" aria-labelledby="fam-ab-title"
        className="w-full max-w-sm rounded-2xl p-5 relative overflow-hidden"
        style={{ background: 'linear-gradient(160deg, rgba(192,68,106,0.16), #0b0b10 55%)', border: '1px solid rgba(231,205,134,0.28)', marginBottom: 'calc(var(--nav-h, 0px) + 4px)' }}
        onClick={e => e.stopPropagation()}>
        <p className="text-[12px] font-bold text-emerald-400 mb-1">✓ حجزك ثبت</p>
        <h3 id="fam-ab-title" className="text-white font-black text-lg leading-snug">
          {all ? 'سلّمت على العيلة كلّها' : 'تأكيد مقعدك وتذكير لعبتك بيوصلوك من هون'}
        </h3>
        <p className="text-gray-400 text-[13px] leading-relaxed mt-1 mb-3">
          {all ? 'من هلّق، كلّ خبر عن ليلتك بيوصلك من واحد منهم.' : 'سلّم على كلّ واحد برسالة، وبيعرّفك على حاله.'}
        </p>

        <ul className="space-y-2">
          {f.members.map(m => (
            <li key={m.code} className="flex items-center gap-3 rounded-xl p-2.5" style={{ background: 'rgba(255,255,255,0.03)', border: `1px solid ${m.done ? 'rgba(52,211,153,0.25)' : 'rgba(255,255,255,0.07)'}` }}>
              <div className="w-11 h-11 rounded-full shrink-0 grid place-items-center overflow-hidden text-xl"
                style={{ background: `${m.color}33`, border: `1.5px solid ${m.color}` }}>
                {m.image ? <img src={m.image} alt="" className="w-full h-full object-cover" /> : <span aria-hidden="true">{m.emoji}</span>}
              </div>
              <p className="min-w-0 flex-1 text-white text-sm font-bold truncate">{m.name}<span className="text-gray-400 font-normal">، {m.title}</span></p>
              {m.done ? (
                <span className="shrink-0 text-[12px] font-bold text-emerald-400 px-2">✓ سلّمت</span>
              ) : (
                <a href={m.link} target="_blank" rel="noopener noreferrer"
                  className="shrink-0 px-3.5 py-2 rounded-lg text-[13px] font-black text-black"
                  style={{ background: '#25D366' }} aria-label={`سلّم على ${m.name} على واتساب`}>
                  سلّم
                </a>
              )}
            </li>
          ))}
        </ul>

        {reward && !reward.granted && (
          <p className="mt-3 text-[13px] text-center" style={{ color: '#E7CD86' }}>
            {all ? '🎁 هديّتك بالطريق لمحفظتك.' : `🎁 سلّم على الكلّ، و${AR(reward.chips)} رقاقة بتنزل بمحفظتك.`}
          </p>
        )}

        <button type="button" onClick={onClose} className="mt-3 w-full py-2.5 rounded-xl text-[14px] font-bold text-gray-300" style={{ background: 'rgba(255,255,255,0.06)' }}>
          {all ? 'تمام' : 'بعدين'}
        </button>
      </div>
    </div>
  );
}
