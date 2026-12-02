'use client';
// 🎤 «فقرات الليلة» — أيّ الفقرات تُلعب في لعبة بنجو واحدة، ومن أيّ محتوى في «بنك الفقرات»، وجائزة كلّ نوع.
// • FakaratConfigFields: الحقول وحدها (متحكَّم بها) — تُستعمل بمحرّر القوالب ومنتقي القالب بنموذج الفعاليّة.
// • FakaratGameConfig: الحقول مع الحفظ للعبة محفوظة: GET/PUT /api/fakarat/admin/game-config/:gameId
// القوائم الفارغة تعني «الكلّ».
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Banner, Chip, Field, Skel } from '@/app/admin/whatsapp/wa-ui';
import { fk, DIFF, TYPES } from './fakarat-admin';
import type { FkBank, FkGameConfig, FkType } from './fakarat-admin';
import './fakarat-admin.css';

const DEFAULT: FkGameConfig = { types: TYPES.map(([k]) => k), categoryIds: [], difficulty: [1, 3], songTags: [], emojiCategoryIds: [], prizes: {} };
const QUESTION_TYPES: FkType[] = ['quiz', 'duel'];
const SONG_TYPES: FkType[] = ['rev', 'intro', 'karaoke', 'complete'];
const API_URL = process.env.NEXT_PUBLIC_API_URL || '';
const KIND_ICON: Record<string, string> = { entry: '🎟️', drink: '🥤', discount: '💸', gift: '🎁' };

export function cleanFk(c: Partial<FkGameConfig> | null | undefined): FkGameConfig {
  const d = Array.isArray(c?.difficulty) && c!.difficulty.length === 2 ? c!.difficulty.map(Number) : DEFAULT.difficulty;
  const lo = Math.min(3, Math.max(1, d[0] || 1)); const hi = Math.min(3, Math.max(lo, d[1] || 3));
  return {
    types: Array.isArray(c?.types) ? c!.types.filter(t => TYPES.some(([k]) => k === t)) : DEFAULT.types,
    categoryIds: Array.isArray(c?.categoryIds) ? c!.categoryIds.map(Number) : [],
    difficulty: [lo, hi],
    songTags: Array.isArray(c?.songTags) ? c!.songTags.map(String) : [],
    emojiCategoryIds: Array.isArray(c?.emojiCategoryIds) ? c!.emojiCategoryIds.map(Number) : [],
    prizes: c?.prizes && typeof c.prizes === 'object' ? { ...c.prizes } : {},
  };
}

/** شرائح اختيار متعدّد: «الكلّ» حين لا شيء مختار */
function Multi<T extends string | number>({ label, all, items, value, onChange }: { label: string; all: string; items: ReadonlyArray<readonly [T, string, number?]>; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <div className="wa-field">
      <label>{label}</label>
      <div className="fk-checks" role="group" aria-label={label}>
        <Chip on={!value.length} onClick={() => onChange([])}>{all}</Chip>
        {items.map(([k, l, n]) => (
          <Chip key={String(k)} on={value.includes(k)} n={n} onClick={() => onChange(value.includes(k) ? value.filter(x => x !== k) : [...value, k])}>{l}</Chip>
        ))}
      </div>
    </div>
  );
}

/** الحقول وحدها: الأنواع، الفلاتر، وجائزة كلّ نوع */
export function FakaratConfigFields({ value: cfg, onChange, idp }: { value: FkGameConfig; onChange: (c: FkGameConfig) => void; idp: string }) {
  const [bank, setBank] = useState<Pick<FkBank, 'categories' | 'tags' | 'songs'> | null>(null);
  const [prizes, setPrizes] = useState<any[]>([]);
  useEffect(() => {
    let alive = true;
    fk<FkBank>('/admin/bank').then(b => { if (alive) setBank({ categories: b.categories || [], tags: b.tags || [], songs: b.songs || [] }); }).catch(() => { if (alive) setBank({ categories: [], tags: [], songs: [] }); });
    fetch(`${API_URL}/api/bingo/admin/prizes`, { headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` }, cache: 'no-store' })
      .then(r => r.json()).then(d => { if (alive) setPrizes((d.prizes || []).filter((p: any) => p.active)); }).catch(() => { });
    return () => { alive = false; };
  }, []);
  const cats = useMemo(() => (bank?.categories || []).filter(c => c.active).slice().sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name, 'ar')), [bank]);
  const tagCount = useMemo(() => {
    const m: Record<string, number> = {};
    (bank?.songs || []).forEach(s => { if (s.status === 'ready' && s.active) (s.tags || []).forEach(t => { m[t] = (m[t] || 0) + 1; }); });
    return m;
  }, [bank]);
  if (!bank) return <><Skel h={44} /><Skel h={44} /></>;
  const set = (p: Partial<FkGameConfig>) => onChange({ ...cfg, ...p });
  const has = (t: FkType) => cfg.types.includes(t);
  const catItems = (key: 'questions' | 'emoji') => cats.map(c => [c.id, c.name, c[key]] as const);
  const setPrize = (t: FkType, v: { prizeId: number | null; prizeText: string } | null) => {
    const p = { ...(cfg.prizes || {}) }; if (v) p[t] = v; else delete p[t]; set({ prizes: p });
  };
  return <>
    <Field label="الفقرات المسموحة">
      <div className="fk-checks" role="group" aria-label="الفقرات المسموحة">
        {TYPES.map(([k, l]) => (
          <label key={k} className="fk-check" htmlFor={`${idp}-t-${k}`}>
            <input id={`${idp}-t-${k}`} type="checkbox" checked={has(k)}
              onChange={e => set({ types: e.target.checked ? TYPES.map(([t]) => t).filter(t => t === k || cfg.types.includes(t)) : cfg.types.filter(t => t !== k) })} />{l}
          </label>
        ))}
      </div>
    </Field>

    {QUESTION_TYPES.some(has) && <>
      <Multi label="تصنيفات الأسئلة" all="كلّ التصنيفات" items={catItems('questions')} value={cfg.categoryIds} onChange={v => set({ categoryIds: v })} />
      <div className="fk-grid">
        <Field label="أسهل صعوبة" htmlFor={`${idp}-dlo`}>
          <select id={`${idp}-dlo`} className="wa-select" value={cfg.difficulty[0]} onChange={e => { const lo = Number(e.target.value); set({ difficulty: [lo, Math.max(lo, cfg.difficulty[1])] }); }}>
            {[1, 2, 3].map(d => <option key={d} value={d}>{DIFF[d]}</option>)}
          </select>
        </Field>
        <Field label="أصعب صعوبة" htmlFor={`${idp}-dhi`}>
          <select id={`${idp}-dhi`} className="wa-select" value={cfg.difficulty[1]} onChange={e => { const hi = Number(e.target.value); set({ difficulty: [Math.min(hi, cfg.difficulty[0]), hi] }); }}>
            {[1, 2, 3].map(d => <option key={d} value={d}>{DIFF[d]}</option>)}
          </select>
        </Field>
      </div>
    </>}

    {SONG_TYPES.some(has) && (Object.keys(tagCount).length
      ? <Multi label="وسوم الأغاني" all="كلّ الأغاني" items={Object.keys(tagCount).sort((a, b) => a.localeCompare(b, 'ar')).map(t => [t, t, tagCount[t]] as const)} value={cfg.songTags} onChange={v => set({ songTags: v })} />
      : <Field label="وسوم الأغاني"><span className="dash-sw-more" style={{ margin: 0 }}>لا وسوم على الأغاني الجاهزة بعد: تُستعمل كلّ الأغاني الجاهزة.</span></Field>)}

    {has('emoji') && <Multi label="تصنيفات الإيموجي" all="كلّ التصنيفات" items={catItems('emoji')} value={cfg.emojiCategoryIds} onChange={v => set({ emojiCategoryIds: v })} />}

    {!!cfg.types.length && <div className="wa-field">
      <label>جائزة كلّ فقرة</label>
      <p className="dash-sw-more" style={{ margin: '0 0 6px' }}>بتطلع مقترحة لليدر لمّا يعلن الفائز، وبيقدر يغيّرها.</p>
      <div style={{ display: 'grid', gap: 8 }}>
        {TYPES.filter(([k]) => has(k)).map(([k, l]) => {
          const p = cfg.prizes?.[k];
          const sel = p?.prizeId ? String(p.prizeId) : p?.prizeText ? 'text' : '';
          return <div key={k} className="fk-grid" style={{ alignItems: 'end' }}>
            <Field label={l} htmlFor={`${idp}-pz-${k}`}>
              <select id={`${idp}-pz-${k}`} className="wa-select" value={sel}
                onChange={e => { const v = e.target.value; setPrize(k, v === '' ? null : v === 'text' ? { prizeId: null, prizeText: p?.prizeText || 'مشروب من البار' } : { prizeId: Number(v), prizeText: '' }); }}>
                <option value="">بلا جائزة مقترحة</option>
                {prizes.map(z => <option key={z.id} value={z.id}>{KIND_ICON[z.kind] || '🎁'} {z.title}</option>)}
                <option value="text">نصّ حرّ…</option>
              </select>
            </Field>
            {sel === 'text' && <Field label="الجائزة نصّاً" htmlFor={`${idp}-pzt-${k}`}>
              <input id={`${idp}-pzt-${k}`} className="wa-input" maxLength={120} value={p?.prizeText || ''} onChange={e => setPrize(k, { prizeId: null, prizeText: e.target.value })} />
            </Field>}
          </div>;
        })}
      </div>
    </div>}

    {!cfg.types.length && <Banner tone="warn">لا فقرة مختارة: لن تظهر فقرات في هذه اللعبة.</Banner>}
  </>;
}

export default function FakaratGameConfig({ gameId }: { gameId: number }) {
  const [cfg, setCfg] = useState<FkGameConfig | null>(null);
  const [saved, setSaved] = useState('');
  const [fresh, setFresh] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setCfg(null); setErr(''); setOk('');
    fk<{ config: Partial<FkGameConfig> }>(`/admin/game-config/${gameId}`)
      .then(g => {
        if (!alive) return;
        const raw = g?.config || {};
        const c = cleanFk(raw);
        setFresh(!Object.keys(raw).length);
        setCfg(c); setSaved(JSON.stringify(c));
      })
      .catch((e: any) => { if (alive) { setErr(e.message); setCfg(cleanFk(null)); setSaved(''); } });
    return () => { alive = false; };
  }, [gameId]);

  if (!cfg) return <div className="fk-stack"><h3 style={{ margin: '6px 0 0', fontSize: 16 }}>فقرات الليلة</h3><Skel h={44} /><Skel h={44} /></div>;
  const dirty = JSON.stringify(cfg) !== saved;
  const save = async () => {
    setBusy(true); setErr(''); setOk('');
    try {
      const r = await fk<{ config: Partial<FkGameConfig> }>(`/admin/game-config/${gameId}`, 'PUT', { config: cfg });
      const c = cleanFk(r?.config || cfg);
      setCfg(c); setSaved(JSON.stringify(c)); setFresh(false); setOk('حُفظت فقرات الليلة');
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <div className="fk-stack">
      <h3 style={{ margin: '6px 0 0', fontSize: 16 }}>فقرات الليلة</h3>
      <p className="dash-sw-more" style={{ margin: 0 }}>
        فقرات قصيرة بين أرقام البنجو، يطلقها الليدر من جوّاله. يُختار محتواها من <Link href="/admin/fakarat" target="_blank">بنك الفقرات</Link>. تُحفظ وحدها بزرّها، والقائمة الفارغة تعني «الكلّ».
      </p>
      {fresh && <Banner tone="info">لم تُحفظ فقرات لهذه اللعبة بعد: المعروض هو الافتراضيّ (كلّ الفقرات، وكلّ المحتوى).</Banner>}
      <FakaratConfigFields value={cfg} onChange={c => { setCfg(c); setOk(''); }} idp={`fkg-${gameId}`} />
      {err && <Banner tone="danger">{err}</Banner>}
      {ok && <Banner tone="ok">{ok}</Banner>}
      <div className="fk-row">
        <button type="button" className="wa-btn primary" disabled={busy || (!dirty && !fresh)} onClick={save}>{busy ? 'يحفظ…' : 'احفظ فقرات الليلة'}</button>
        {dirty && saved && <button type="button" className="wa-btn" disabled={busy} onClick={() => { setCfg(JSON.parse(saved)); setOk(''); }}>تراجع</button>}
      </div>
    </div>
  );
}
