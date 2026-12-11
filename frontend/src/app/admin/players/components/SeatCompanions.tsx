'use client';

// ══════════════════════════════════════════════════════
// 🤝 الأصحاب لا يتلاصقون — رأس تبويب «قيود الجلوس»
//   • من يُفصَل تلقائيّاً: دائمو آخر ٢٠ مباراة، واللصيقان الواصلان معاً (قراءة فقط — يحسبها النظام)
//   • «لا يُفصلان»: الاستثناء الذي يقرّره المالك — يجلسان متجاورين
//   GET /api/seating/companions · POST /api/seating/together · DELETE /api/seating/together/:id
// ══════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { Link2, Search, Users, X } from 'lucide-react';
import { swalConfirm } from '@/lib/swal';
import { Skel } from '../../whatsapp/wa-ui';
import { apiFetch } from './shared';

type Overview = {
  cityId: number | null;
  cities: Array<{ id: number; name: string }>;
  window: number; minApps: number;
  flag: { enabled: boolean; locations: Array<{ id: number; name: string }> };
  regulars: Array<{ playerId: number; name: string; apps: number }>;
  close: Array<{ aId: number; bId: number; aName: string; bName: string }>;
  together: Array<{ id: number; aName: string; bName: string }>;
};

function PlayerPick({ players, value, onPick, exclude, label }: {
  players: any[]; value: any | null; onPick: (p: any | null) => void; exclude?: number; label: string;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const t = q.toLowerCase().trim();
  const hits = players.filter(p => p.id !== exclude && (!t || p.name?.toLowerCase().includes(t) || p.phone?.includes(t))).slice(0, 8);
  if (value) {
    return (
      <div className="pl-partner" style={{ flex: 1 }}>
        <span className="grow trunc">{value.name}</span>
        <button type="button" className="wa-iconbtn" onClick={() => onPick(null)} aria-label={`غيّر ${value.name}`}><X /></button>
      </div>
    );
  }
  return (
    <div className="pl-ddwrap" style={{ flex: 1 }}>
      <div className="wa-search">
        <Search />
        <input className="wa-input" type="text" autoComplete="off" aria-label={label} placeholder={label}
          value={q} onChange={e => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)} />
      </div>
      {open && (
        <div className="pl-dd">
          {hits.length === 0 ? <p className="pl-dd-empty">لا توجد نتائج</p> : hits.map(p => (
            <button type="button" key={p.id} onMouseDown={e => e.preventDefault()} onClick={() => { onPick(p); setQ(''); setOpen(false); }}>
              <span className="grow trunc">{p.name}</span>
              <span className="ltr muted">{p.phone}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function SeatCompanions({ players, showToast }: {
  players: any[];
  showToast: (msg: string, type: 'success' | 'error') => void;
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [cityId, setCityId] = useState<number | null>(null);
  const [a, setA] = useState<any | null>(null);
  const [b, setB] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);

  async function load(city?: number | null) {
    try {
      const d = await apiFetch(`/api/seating/companions${city ? `?cityId=${city}` : ''}`);
      setData(d);
      setCityId(d.cityId ?? null);
    } catch (e: any) {
      showToast(e.message || 'تعذّر جلب الأصحاب', 'error');
    }
  }
  useEffect(() => { load(); }, []);

  async function addTogether() {
    if (!a || !b) return;
    setSaving(true);
    try {
      await apiFetch('/api/seating/together', { method: 'POST', body: JSON.stringify({ aPlayerId: a.id, bPlayerId: b.id }) });
      showToast(`«${a.name}» و«${b.name}» يجلسان متجاورين من الآن`, 'success');
      setA(null); setB(null);
      load(cityId);
    } catch (e: any) {
      showToast(e.message || 'تعذّر الحفظ', 'error');
    } finally { setSaving(false); }
  }

  async function removeTogether(id: number, names: string) {
    const ok = await swalConfirm(`${names} — يُعامَلان كأيّ صاحبين بعد الحذف.`, { title: 'يعودان للفصل؟', confirmText: 'احذف', danger: true });
    if (!ok) return;
    try {
      await apiFetch(`/api/seating/together/${id}`, { method: 'DELETE' });
      load(cityId);
    } catch (e: any) { showToast(e.message || 'تعذّر الحذف', 'error'); }
  }

  if (!data) return <div className="wa-card"><Skel h={160} /></div>;

  const live = data.flag.enabled
    ? 'يعمل في كلّ الأماكن'
    : data.flag.locations.length
      ? `يعمل في: ${data.flag.locations.map(l => l.name).join('، ')}`
      : 'متوقّف — الإجلاس الآليّ يعمل كما كان';
  const regs = showAll ? data.regulars : data.regulars.slice(0, 24);

  return (
    <section className="wa-card stack" style={{ gap: 14 }}>
      <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
        <Users style={{ width: 22, height: 22, color: '#e6b54a', flexShrink: 0 }} />
        <div className="grow">
          <b className="pl-seat-title">الأصحاب لا يتلاصقون</b>
          <span className="pl-sub">
            من يلعبون معاً دائماً يُجلَسون متباعدين عند الدخول، وكذلك حسابان جديدان أُنشئا بفارق عشر دقائق.
            المثبَّتون في القالب يبقون حيث ثُبّتوا.
          </span>
          <span className="pl-sub" style={{ marginTop: 4, color: data.flag.enabled || data.flag.locations.length ? '#7fe08f' : '#8f98ab' }}>● {live}</span>
        </div>
        {data.cities.length > 1 && (
          <select className="wa-input" style={{ width: 'auto' }} value={cityId ?? ''} aria-label="المدينة"
            onChange={e => load(Number(e.target.value) || null)}>
            {data.cities.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </div>

      <div className="wa-field">
        <label>
          الدائمون — <span className="ltr">{data.minApps}</span> مباريات فأكثر من آخر <span className="ltr">{data.window}</span>
          {' '}(<span className="ltr">{data.regulars.length}</span>)
        </label>
        {data.regulars.length === 0 ? <span className="hint">لا أحد بعد</span> : (
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {regs.map(r => (
              <span key={r.playerId} className="pl-partner" style={{ padding: '3px 10px' }}>
                <span className="trunc">{r.name}</span>
                <span className="ltr muted">{r.apps}</span>
              </span>
            ))}
            {data.regulars.length > regs.length && (
              <button type="button" className="wa-btn ghost sm" onClick={() => setShowAll(true)}>
                +<span className="ltr">{data.regulars.length - regs.length}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {data.close.length > 0 && (
        <div className="wa-field">
          <label>اللصيقان — وصلا معاً (بفارق دقيقتين) في ليلتين أو أكثر (<span className="ltr">{data.close.length}</span>)</label>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {data.close.map(c => (
              <span key={`${c.aId}-${c.bId}`} className="pl-partner" style={{ padding: '3px 10px' }}>
                {c.aName} <Link2 style={{ width: 13, height: 13, opacity: .6 }} /> {c.bName}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="wa-field">
        <label>لا يُفصلان — يجلسان متجاورين دائماً (<span className="ltr">{data.together.length}</span>)</label>
        {data.together.length > 0 && (
          <div className="pl-partners">
            {data.together.map(t => (
              <div key={t.id} className="pl-partner">
                <span className="grow trunc">{t.aName} و{t.bName}</span>
                <button type="button" className="wa-iconbtn" onClick={() => removeTogether(t.id, `${t.aName} و${t.bName}`)}
                  aria-label={`احذف ${t.aName} و${t.bName}`}><X /></button>
              </div>
            ))}
          </div>
        )}
        <div className="row" style={{ gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <PlayerPick players={players} value={a} onPick={setA} exclude={b?.id} label="الأوّل" />
          <PlayerPick players={players} value={b} onPick={setB} exclude={a?.id} label="الثاني" />
          <button type="button" className="wa-btn sm" disabled={!a || !b || saving} onClick={addTogether}>
            {saving ? '…' : 'أجلسهما معاً'}
          </button>
        </div>
      </div>
    </section>
  );
}
