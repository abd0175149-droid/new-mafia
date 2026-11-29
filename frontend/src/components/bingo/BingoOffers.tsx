'use client';
// 🎴 اختيار الورقة قبل التوزيع (قرار المالك 2026-11-30):
// • أربع أوراق يتصفّحها اللاعب بسحب الإصبع يميناً أو يساراً كمعرض الصور، ويعتمد واحدة.
// • يغيّر اختياره حتّى يضغط الليدر «ولّد الأوراق». ومن لم يعتمد، تُعتمد له الورقة الظاهرة أمامه لحظتها —
//   لذلك نُبلغ الخادم بالورقة الظاهرة كلّما استقرّ السحب عليها.
import { useEffect, useRef, useState } from 'react';
import BingoCard from './BingoCard';
import { api, AR } from './bingo-client';

export interface Offers { deal: number; grids: number[][]; shown: number; picked: boolean }

const EMPTY_SET = new Set<number>(), EMPTY_MAP = new Map<number, number>();

export default function BingoOffers({ gameId, run, offers, onError }: { gameId: number; run: string; offers: Offers; onError: (m: string) => void }) {
  const n = offers.grids.length;
  const [idx, setIdx] = useState(Math.min(n - 1, Math.max(0, offers.shown)));
  const [picked, setPicked] = useState<number | null>(offers.picked ? offers.shown : null);
  const [busy, setBusy] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  const sent = useRef(offers.shown);
  const tmr = useRef<any>(null);
  // حركة التعبئة مرّة واحدة لكلّ توزيع مقترح في هذا الجهاز
  const animKey = `bingo:offers:${gameId}:${run}:${offers.deal}`;
  const [deal] = useState(() => { try { if (sessionStorage.getItem(animKey)) return false; sessionStorage.setItem(animKey, '1'); } catch { /* بلا ذاكرة: نحرّك */ } return true; });

  // افتح على الورقة التي كانت ظاهرة (أو المعتمدة) من قبل
  useEffect(() => {
    const el = track.current?.children[idx] as HTMLElement | undefined;
    el?.scrollIntoView({ behavior: 'instant' as ScrollBehavior, inline: 'center', block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => clearTimeout(tmr.current), []);

  const report = (i: number, final: boolean) => api('/pick', { as: 'player', body: { gameId, idx: i, final } });
  const onScroll = () => {
    const el = track.current; if (!el || !el.clientWidth) return;
    const i = Math.min(n - 1, Math.max(0, Math.round(Math.abs(el.scrollLeft) / el.clientWidth)));
    if (i !== idx) setIdx(i);
    clearTimeout(tmr.current);
    // بعد أن يستقرّ السحب: الورقة الظاهرة هي التي تُعتمد إن لم يختر
    if (picked === null) tmr.current = setTimeout(() => { if (sent.current !== i) { sent.current = i; report(i, false).catch(() => { sent.current = -1; }); } }, 350);
  };
  const go = (i: number) => (track.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  const choose = async () => {
    setBusy(true);
    try { await report(idx, true); setPicked(idx); sent.current = idx; }
    catch (e: any) { onError(e?.message || 'تعذّر الاعتماد'); }
    setBusy(false);
  };

  return (
    <div className="bn-offers">
      <div className="bn-offers-hd">
        <h2 className="bn-h">اختر ورقتك</h2>
        <p className="bn-note">اسحب يميناً أو يساراً بين {AR(n)} أوراق، واعتمد التي تعجبك.</p>
      </div>
      <div className="bn-otrack" ref={track} onScroll={onScroll} dir="rtl" role="listbox" aria-label="الأوراق المقترحة">
        {offers.grids.map((grid, i) => (
          <div key={i} className="bn-oslide" role="option" aria-selected={picked === i} aria-label={`الورقة ${i + 1} من ${n}`}>
            <BingoCard card={{ id: -(offers.deal * 10 + i + 1), no: i + 1, grid }} marks={EMPTY_SET} shownAt={EMPTY_MAP} now={0} glowSec={-1}
              still deal={deal} badge={picked === i ? <span className="bn-obadge">✓ ورقتك</span> : null}
              foot={<><span>الورقة {AR(i + 1)} من {AR(n)}</span><b>{picked === i ? 'معتمدة' : ''}</b></>} />
          </div>
        ))}
      </div>
      <div className="bn-odots" role="tablist" aria-label="تنقّل بين الأوراق">
        {offers.grids.map((_, i) => (
          <button key={i} type="button" role="tab" aria-selected={i === idx} aria-label={`الورقة ${i + 1}`}
            className={`${i === idx ? 'on' : ''} ${picked === i ? 'pk' : ''}`} onClick={() => go(i)} />
        ))}
      </div>
      <button type="button" className={`bn-claim ${picked === idx ? 'done' : ''}`} disabled={busy || picked === idx} onClick={choose}>
        {picked === idx ? '✓ هذه ورقتك' : picked !== null ? 'اعتمد هذه بدلها' : 'اعتمد هذه الورقة'}
        <small>{picked !== null ? 'تستطيع تغييرها حتّى يبدأ الليدر التوزيع' : 'إن لم تعتمد، تُعتمد الظاهرة أمامك حين يبدأ التوزيع'}</small>
      </button>
    </div>
  );
}
