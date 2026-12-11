'use client';

/**
 * 🔔 تذكير حدّ الطلب على هاتف اللاعب (2026-12-11)
 *
 * النادل يرسله من «في الغرفة» في الكونسول؛ الخادم يحفظه ويبثّ `venue:alert` لغرفة اللاعب.
 * هنا: نسأل عن التذكير المنتظر (كلّ ٢٠ ثانية، وعند عودة التطبيق للواجهة، وفور البثّ)،
 * وننتظر لحظةً لا تهمّ اللعب قبل أن نظهره:
 *   - لا أثناء توزيع الأدوار ولا الليل ولا التصويت والدفاع والحسم والإقصاء (body[data-game-phase])
 *   - ولا فوق المنيو المفتوح ولا فوق نافذةٍ أخرى (fnb-open / modal-open)
 * يظهر ⟵ نبلّغ «ظهر» مرّةً واحدة. «شوف المنيو» أو «تمام» ⟵ نبلّغ «قرأه» ويُغلق.
 * النصّ كلّه من الخادم (venue-alerts-copy) — لا نصوص هنا.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { usePlayer } from '@/context/PlayerContext';
import { getSocket } from '@/lib/socket';

interface Copy { title: string; body: string; rule: string; back: string | null; help: string; go: string; ok: string }
interface Pending { id: number; sentAt: string; copy: Copy }

const HOLD_PHASES = new Set(['ROLE_GENERATION', 'ROLE_BINDING', 'NIGHT', 'DAY_VOTING', 'DAY_JUSTIFICATION', 'DAY_TIEBREAKER', 'ELIMINATION_PENDING']);
const POLL_MS = 20_000;

/** لحظةٌ مناسبة؟ (الطبقة نفسها لا تضع modal-open حتى لا تحجب نفسها) */
function quietMoment(): boolean {
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') return false;
  const b = document.body;
  if (b.classList.contains('fnb-open') || b.classList.contains('modal-open')) return false;
  return !HOLD_PHASES.has(b.dataset.gamePhase || '');
}
const holdPhaseNow = () => typeof document !== 'undefined' && HOLD_PHASES.has(document.body.dataset.gamePhase || '');

export default function VenueAlertLayer() {
  const { player } = usePlayer();
  const router = useRouter();
  const token = player?.token || '';
  const [pending, setPending] = useState<Pending | null>(null);
  const [open, setOpen] = useState(false);
  const shownRef = useRef<Set<number>>(new Set());
  const goRef = useRef<HTMLButtonElement | null>(null);

  const post = useCallback((id: number, what: 'shown' | 'ack', action?: 'menu' | 'ok') => {
    if (!token) return Promise.resolve();
    return fetch(`/api/fnb/alerts/${id}/${what}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(action ? { action } : {}),
    }).then(() => undefined).catch(() => undefined);
  }, [token]);

  const load = useCallback(() => {
    if (!token || document.visibilityState !== 'visible') return;
    fetch('/api/fnb/alerts/pending', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        if (!d?.success) return;
        const a: Pending | null = d.alert || null;
        setPending(a);
        if (!a) setOpen(false);   // طلب فغطّى حدّه، أو قرأه من جهازٍ آخر
      })
      .catch(() => {});
  }, [token]);

  // المصادر الثلاثة: مسحٌ دوريّ · العودة للتطبيق · البثّ اللحظيّ
  useEffect(() => {
    if (!token) return;
    load();
    const iv = setInterval(load, POLL_MS);
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    let s: ReturnType<typeof getSocket> | null = null;
    const onAlert = () => load();
    try { s = getSocket(); s.on('venue:alert', onAlert); } catch { /* المسح يكفي */ }
    return () => {
      clearInterval(iv);
      document.removeEventListener('visibilitychange', onVis);
      try { s?.off('venue:alert', onAlert); } catch { /* لا شيء */ }
    };
  }, [token, load]);

  // كلّ ثانية: ننتظر اللحظة المناسبة للظهور، ونختفي إن بدأ الليل أو التصويت فوقنا
  useEffect(() => {
    if (!pending) return;
    const tick = () => {
      if (!open) {
        if (!quietMoment()) return;
        setOpen(true);
      } else if (holdPhaseNow()) {
        setOpen(false);   // يعود بعد انتهاء المرحلة — «ظهر» لا يُبلَّغ ثانيةً
        return;
      }
      // «ظهر» مرّةً لكلّ تذكير — ولو وصل الثاني والأوّل ظاهر
      if (!shownRef.current.has(pending.id)) { shownRef.current.add(pending.id); post(pending.id, 'shown'); }
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [pending, open, post]);

  useEffect(() => { if (open) goRef.current?.focus(); }, [open]);

  const close = (action: 'menu' | 'ok') => {
    if (!pending) return;
    const id = pending.id;
    setOpen(false); setPending(null);
    post(id, 'ack', action);
    if (action !== 'menu') return;
    // داخل اللعبة: PlayerFlow يفتح ورقة الطلب ويمنع الافتراضيّ. غير ذلك ⟵ صفحة الطلب
    const ev = new Event('mafia:open-menu', { cancelable: true });
    const handled = !window.dispatchEvent(ev);
    if (!handled) router.push('/player/order');
  };

  if (!open || !pending) return null;
  const c = pending.copy;
  return (
    <div className="fixed inset-0 z-[20000] flex items-end sm:items-center justify-center p-3"
      style={{ background: 'rgba(0,0,0,0.62)', paddingBottom: 'calc(12px + env(safe-area-inset-bottom))' }} dir="rtl">
      <div role="dialog" aria-modal="true" aria-labelledby="venue-alert-title" aria-describedby="venue-alert-body"
        className="w-full max-w-md rounded-3xl p-5 font-arabic"
        style={{ background: '#0E0C09', border: '1px solid rgba(232,168,72,0.32)', boxShadow: '0 18px 60px rgba(0,0,0,0.6)' }}>
        {c.back && <p className="text-[12.5px] mb-2" style={{ color: '#8F8574' }}>{c.back}</p>}
        <h2 id="venue-alert-title" className="text-[19px] font-extrabold leading-snug" style={{ color: '#F2C27A' }}>{c.title}</h2>
        <p id="venue-alert-body" className="text-[15px] leading-relaxed mt-2.5" style={{ color: '#E9E2D6' }}>{c.body}</p>
        <p className="text-[15px] leading-relaxed mt-3 rounded-2xl px-3.5 py-3 font-bold"
          style={{ background: 'rgba(232,168,72,0.09)', border: '1px solid rgba(232,168,72,0.22)', color: '#F5DDB4' }}>{c.rule}</p>
        <p className="text-[13px] mt-3" style={{ color: '#9C927F' }}>{c.help}</p>
        <div className="flex gap-2.5 mt-4">
          <button ref={goRef} type="button" onClick={() => close('menu')}
            className="flex-1 min-h-[50px] rounded-2xl text-[16px] font-extrabold"
            style={{ background: '#E8A848', color: '#1A1208' }}>{c.go}</button>
          <button type="button" onClick={() => close('ok')}
            className="min-h-[50px] px-6 rounded-2xl text-[16px] font-bold"
            style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#E9E2D6' }}>{c.ok}</button>
        </div>
      </div>
    </div>
  );
}
