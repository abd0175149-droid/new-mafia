'use client';
// 🚪 غرفة الليلة في تفاصيل الفعاليّة (طلب المالك 2026-12-01): نفس منطق غرفة المافيا — نوع الليلة يحدّد الغرفة.
// • مافيا: غرف المافيا كما هي (RoomsSection)، وزرّ «اجعلها ليلة بنجو».
// • بنجو: غرفة البنجو المربوطة بالفعاليّة — حالتها وروابطها (جوّال الليدر، شاشة القاعة، لابتوب الصوت)، وكلّ إعداداتها
//   قبل الدخول: المراحل وجوائزها، القواعد، رمز القاعة، والفقرات. الحاجزون يرونها في رئيسيّتهم حين تُفتح الأبواب، ويدخلون بلا رمز.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge, Banner, Card, Skel } from '../../whatsapp/wa-ui';
import GameEditor, { call, STATUS, N } from '@/components/bingo/BingoGameEditor';
import { swalConfirm } from '@/lib/swal';
import RoomsSection from './RoomsSection';
import { BingoNightPicker, nightPayload, type NightPick } from '@/components/bingo/BingoTemplates';

export default function NightRoomSection({ activityId, showMafiaRooms = true }: { activityId: number; showMafiaRooms?: boolean }) {
  const [info, setInfo] = useState<{ kind: string; gameId: number | null; gameStatus: string | null } | null>(null);
  const [game, setGame] = useState<any>(null);
  const [meta, setMeta] = useState<{ patterns: any[]; defaults: any } | null>(null);
  const [prizes, setPrizes] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  // 📋 التحويل لبنجو من قالب (كما هو أو معدّل لهالليلة)، وسعر القالب على الفعاليّة إن بدّك
  const [picking, setPicking] = useState(false);
  const [pick, setPick] = useState<NightPick | null>(null);
  const [applyPrice, setApplyPrice] = useState(true);

  const load = useCallback(async () => {
    try {
      const a: any = await call(`/admin/activity/${activityId}`);
      setInfo(a); setErr('');
      if (a.kind === 'bingo' && a.gameId) {
        const [g, p, m]: any[] = await Promise.all([call(`/admin/games/${a.gameId}`), call('/admin/prizes'), call('/admin/meta')]);
        setGame(g.game); setPrizes(p.prizes || []); setMeta(m);
      } else setGame(null);
    } catch (e: any) { setErr(e.message); }
  }, [activityId]);
  useEffect(() => { load(); }, [load]);

  const setKind = async (kind: 'bingo' | 'mafia') => {
    const ok = kind === 'bingo'
      ? await swalConfirm('بتنفتح لعبة بنجو جوّا الفعاليّة من القالب المختار، والحجوزات بتضلّ زي ما هي. ما بتنفتح غرف مافيا على هاي الليلة.', { title: 'نخلّيها ليلة بنجو؟', confirmText: 'اجعلها بنجو', icon: 'question' })
      : await swalConfirm('لعبة البنجو (وهي لسّا بالتجهيز) بتنلغى، وبترجع غرف المافيا.', { title: 'نرجّعها ليلة مافيا؟', confirmText: 'رجّعها مافيا' });
    if (!ok) return;
    setBusy(true); setErr('');
    try {
      await call('/host/night', 'POST', { activityId, kind, ...(kind === 'bingo' && pick ? { ...nightPayload(pick), applyPrice: applyPrice && pick.price != null } : {}) });
      setPicking(false); await load();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  if (!info) return err ? <Banner tone="danger">{err}</Banner> : <Skel h={64} />;

  if (info.kind !== 'bingo') return <>
    {showMafiaRooms && <RoomsSection activityId={activityId} />}
    <Card title="نوع الليلة">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <span>هاي الليلة <b>مافيا</b>. إذا بدها تكون ليلة بنجو، حوّلها هون، وبتطلع غرفة البنجو مكان غرف المافيا.</span>
        {!picking && <button type="button" className="wa-btn" disabled={busy} onClick={() => setPicking(true)}>🎱 اجعلها ليلة بنجو</button>}
      </div>
      {picking && <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
        <BingoNightPicker value={pick} onChange={setPick} idp={`nr-${activityId}`} />
        {pick?.price != null && <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input type="checkbox" checked={applyPrice} onChange={e => setApplyPrice(e.target.checked)} />
          سعر الدخول من القالب (<span className="ltr">{pick.price}</span> د.أ) بدل سعر الفعاليّة الحاليّ. الحجوزات اللي سعرها مقفول بتضلّ زي ما هي.
        </label>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="wa-btn primary" disabled={busy || !pick} onClick={() => setKind('bingo')}>🎱 افتح لعبة البنجو</button>
          <button type="button" className="wa-btn" disabled={busy} onClick={() => setPicking(false)}>إلغاء</button>
        </div>
      </div>}
      {err && <Banner tone="danger">{err}</Banner>}
    </Card>
  </>;

  const st = game?.status || info.gameStatus || 'setup';
  const gid = game?.id || info.gameId;
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Card title="🎱 غرفة البنجو" aside={<Badge tone={STATUS[st]?.[1]}>{STATUS[st]?.[0] || st}</Badge>}>
        <div style={{ display: 'grid', gap: 10 }}>
          <p style={{ margin: 0 }}>
            هاي الليلة <b>بنجو</b>. جهّز الإعدادات تحت قبل الدخول، وبعدين ادخل الغرفة من جوّال الليدر وافتح الأبواب.
            أوّل ما تنفتح الأبواب بيطلع كرت البنجو بالرئيسيّة <b>للحاجزين</b>، وبيدخلوا بدون رمز. واللي مش حاجز بيدخل برمز القاعة.
          </p>
          {gid ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Link className="wa-btn primary" href={`/bingo/host?game=${gid}`} target="_blank">ادخل غرفة البنجو (جوّال الليدر)</Link>
            <Link className="wa-btn" href={`/bingo/tv?game=${gid}`} target="_blank">شاشة القاعة</Link>
            {st === 'setup' && <button type="button" className="wa-btn" disabled={busy} onClick={() => setKind('mafia')}>رجّعها مافيا</button>}
          </div> : <button type="button" className="wa-btn primary" disabled={busy} onClick={() => setKind('bingo')}>جهّز لعبة البنجو</button>}
          {gid && <div className="dash-sw-more" style={{ margin: 0 }}>لعبة <N>#{gid}</N>{game ? <> · <N>{game.stages?.length || 0}</N> مراحل</> : null}</div>}
          {saved && <Banner tone="ok">انحفظت الإعدادات. الشاشات بتاخذها فوراً.</Banner>}
          {err && <Banner tone="danger">{err}</Banner>}
        </div>
      </Card>
      {game && meta && <GameEditor key={game.id + ':' + (game.updatedAt || '')} game={game} prizes={prizes} patterns={meta.patterns} defaults={meta.defaults}
        onSaved={() => { setSaved(true); setTimeout(() => setSaved(false), 3000); load(); }} />}
      {!prizes.length && game && <p className="dash-sw-more" style={{ margin: 0 }}>كتالوج الجوائز فاضي: الجائزة بتنكتب «نصّ حرّ» بكل مرحلة، أو أضف جوائز من <Link href="/admin/bingo">صفحة البنجو ← الجوائز</Link>.</p>}
    </div>
  );
}
