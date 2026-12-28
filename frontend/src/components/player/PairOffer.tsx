'use client';

// ══════════════════════════════════════════════════════
// 🤝 عرض «سعر الاثنين» في التطبيق (pair-price.service)
//   السؤال قبل التثبيت: «جاي معك صاحبك؟» — والشرط مكتوبٌ معه: صاحبه لازم يأكّد هو كمان.
//   والدعوة: «خالد حجزلك معه» بزرّ تأكيد داخل التطبيق (كانت بإشعارٍ أو رابطٍ فقط).
//   الأرقام كلّها من الخادم؛ الصفحة لا تحسب سعراً.
// ══════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';

export interface PairOfferInfo { half: number; base: number; N: number }
export interface PairStatus {
  invites: Array<{ token: string; activityId: number; activityName: string; when: string; ownerName: string; half: number; base: number }>;
  expected: Array<{ activityId: number; ownerName: string; half: number; base: number }>;
  mine: Array<{ activityId: number; why: string; price: number; text: string }>;
}
const EMPTY: PairStatus = { invites: [], expected: [], mine: [] };
export const arMoney = (n: number | string) => String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]).replace('.', '٫');

export function usePairStatus(token?: string | null) {
  const [status, setStatus] = useState<PairStatus>(EMPTY);
  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const d = await (await fetch('/api/player-app/pair-status', { headers: { Authorization: `Bearer ${token}` } })).json();
      if (d?.success) setStatus({ invites: d.invites || [], expected: d.expected || [], mine: d.mine || [] });
    } catch { /* تبقى آخر قراءة */ }
  }, [token]);
  useEffect(() => {
    void refresh();
    const onShow = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [refresh]);
  return { status, refresh };
}

/** «خالد حجزلك معه» — تأكيدٌ أو «مش جاي»، في رأس الصفحة حتّى يجيب */
export function PairInviteBanner({ invites, onAnswered }: { invites: PairStatus['invites']; onAnswered: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  async function answer(token: string, kind: 'accept' | 'decline') {
    setBusy(token); setErr('');
    try {
      const r = await fetch(`/api/booking-offers/invite/${encodeURIComponent(token)}/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) setErr(b.error || 'ما زبطت — جرّب كمان مرّة');
      onAnswered();
    } catch { setErr('تعذّر الاتصال — جرّب كمان مرّة'); }
    setBusy(null);
  }
  if (!invites.length) return null;
  return (
    <div className="space-y-2.5" dir="rtl">
      {invites.map((i) => (
        <div key={i.token} className="rounded-2xl p-4" style={{ background: 'rgba(251,191,36,0.09)', border: '1px solid rgba(251,191,36,0.45)' }}>
          <p className="text-[15px] font-bold text-white leading-snug">{i.ownerName} حجزلك معه — أكّد إنك جاي</p>
          <p className="text-[12.5px] text-gray-300 mt-1">{i.activityName} · {i.when}</p>
          <p className="text-[13px] mt-2 leading-relaxed" style={{ color: '#fcd34d' }}>
            بتأكيدك بتصير دخوليّة كل واحد فيكم {arMoney(i.half)} د.أ بدل {arMoney(i.base)}. بدونه كل واحد بيدفع {arMoney(i.base)}.
          </p>
          <div className="flex gap-2 mt-3">
            <button type="button" disabled={busy === i.token} onClick={() => answer(i.token, 'accept')} className="flex-1 min-h-[44px] rounded-xl text-[14px] font-bold text-black disabled:opacity-50" style={{ background: '#fbbf24' }}>أكّد حجزي ✓</button>
            <button type="button" disabled={busy === i.token} onClick={() => answer(i.token, 'decline')} className="px-4 min-h-[44px] rounded-xl text-[13px] text-gray-300 disabled:opacity-50" style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)' }}>مش جاي</button>
          </div>
        </div>
      ))}
      {err && <p className="text-[12px] text-rose-300">{err}</p>}
    </div>
  );
}

/** السؤال الإلزاميّ قبل زرّ التأكيد */
export function PairQuestion({ pair, value, onChange }: { pair: PairOfferInfo; value: 'solo' | 'friend' | null; onChange: (v: 'solo' | 'friend') => void }) {
  const opt = (v: 'friend' | 'solo', title: string, sub: string) => {
    const on = value === v;
    return (
      <button type="button" role="radio" aria-checked={on} onClick={() => onChange(v)} className="w-full text-right rounded-xl px-3.5 py-3 flex items-center gap-3 transition-colors"
        style={{ background: on ? 'rgba(251,191,36,0.14)' : 'rgba(255,255,255,0.04)', border: `1.5px solid ${on ? '#fbbf24' : 'rgba(255,255,255,0.12)'}` }}>
        <span className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center" style={{ border: `2px solid ${on ? '#fbbf24' : '#6b7280'}` }}>{on && <span className="w-2.5 h-2.5 rounded-full" style={{ background: '#fbbf24' }} />}</span>
        <span className="min-w-0">
          <span className="block text-[14px] font-bold text-white">{title}</span>
          <span className="block text-[12px] mt-0.5 leading-snug" style={{ color: on ? '#fcd34d' : '#9ca3af' }}>{sub}</span>
        </span>
      </button>
    );
  };
  return (
    <div className="mb-3" role="radiogroup" aria-label="جاي معك صاحبك؟">
      <p className="text-[15px] font-bold text-white mb-2">جاي معك صاحبك؟</p>
      <div className="space-y-2">
        {opt('friend', 'معي صاحبي', `${arMoney(pair.half)} د.أ إلك و${arMoney(pair.half)} إله، بعد ما يأكّد حجزه`)}
        {opt('solo', 'جاي لحالي', `${arMoney(pair.base)} د.أ`)}
      </div>
      {value === 'friend' && (
        <p className="text-[12px] text-gray-300 mt-2.5 leading-relaxed">
          اختار صاحبك تحت. السعر بينزل لحاله لما الاثنين تأكّدوا قبل اللعبة. إذا ما أكّد أو ما حضر، كل واحد بيدفع عن حاله {arMoney(pair.base)} د.أ.
        </p>
      )}
    </div>
  );
}
