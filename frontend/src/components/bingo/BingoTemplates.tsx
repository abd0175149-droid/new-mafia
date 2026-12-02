'use client';
// 📋 قوالب ألعاب البنجو (قرار المالك 2026-12-02)
// • TemplateEditor: قالب كامل — الاسم، سعر الدخول، المظهر، «افتراضيّ»، المراحل وجوائزها، القواعد، الفقرات وجائزة كلّ نوع.
// • BingoNightPicker: لمّا تكون الفعاليّة بنجو — اختيار قالب كما هو، أو «عدّل لهالليلة» (تعديل بيخصّ هالليلة بس، القالب ما بيتغيّر).
import { useEffect, useState } from 'react';
import { Banner, Card, Field, Seg, Setting, Skel, Toggle } from '@/app/admin/whatsapp/wa-ui';
import { StagesFields, RulesFields, toStageF, blankStage, type StageF } from './BingoSetupFields';
import { FakaratConfigFields, cleanFk } from '../fakarat/FakaratGameConfig';
import type { FkGameConfig } from '../fakarat/fakarat-admin';

const API_URL = process.env.NEXT_PUBLIC_API_URL || '';
async function call<T = any>(path: string, method = 'GET', body?: any): Promise<T> {
  const r = await fetch(`${API_URL}/api/bingo${path}`, { method, headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'تعذّر الطلب');
  return d;
}
export interface Tpl { id: number; name: string; stages: any[]; settings: any; fqConfig: any; price: number | null; theme: 'club' | 'launch'; isDefault: boolean; active: boolean }
type Meta = { patterns: { id: string; label: string }[]; defaults: any };

/** القوالب + الجوائز + الأنماط (مرّة) */
export function useBingoSetupData() {
  const [d, setD] = useState<{ templates: Tpl[]; prizes: any[]; meta: Meta } | null>(null);
  const [err, setErr] = useState('');
  const load = async () => {
    try {
      const [t, p, m]: any[] = await Promise.all([call('/admin/templates'), call('/admin/prizes'), call('/admin/meta')]);
      setD({ templates: t.templates || [], prizes: p.prizes || [], meta: m }); setErr('');
    } catch (e: any) { setErr(e.message); }
  };
  useEffect(() => { load(); }, []);
  return { d, err, reload: load };
}

// ── محرّر قالب ──────────────────────────────────────────
export function TemplateEditor({ tpl, prizes, meta, onSaved, onClose }: { tpl: Tpl | null; prizes: any[]; meta: Meta; onSaved: (list: Tpl[]) => void; onClose: () => void }) {
  const [name, setName] = useState(tpl?.name || '');
  const [price, setPrice] = useState<string>(tpl?.price != null ? String(tpl.price) : '');
  const [theme, setTheme] = useState<'club' | 'launch'>(tpl?.theme || 'club');
  const [isDefault, setIsDefault] = useState(!!tpl?.isDefault);
  const [active, setActive] = useState(tpl?.active !== false);
  const [stages, setStages] = useState<StageF[]>(tpl ? toStageF(tpl.stages) : [blankStage(0), blankStage(1), blankStage(2)]);
  const [set, setSet] = useState<any>({ ...meta.defaults, ...(tpl?.settings || {}) });
  const [fq, setFq] = useState<FkGameConfig>(cleanFk(tpl?.fqConfig));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const r: any = await call('/admin/templates', 'POST', { id: tpl?.id, name, price: price === '' ? null : Number(price), theme, isDefault, active, stages, settings: set, fqConfig: fq });
      onSaved(r.templates || []);
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Card title={tpl ? `تعديل القالب: ${tpl.name}` : 'قالب جديد'} aside={<button type="button" className="wa-btn" onClick={onClose}>إغلاق</button>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="wa-grid2">
          <Field label="اسم القالب" htmlFor="tp-name"><input id="tp-name" className="wa-input" value={name} maxLength={120} onChange={e => setName(e.target.value)} placeholder="بنجو الخميس — ٣ مراحل" /></Field>
          <Field label="سعر الدخول (اختياريّ)" htmlFor="tp-price" hint="سعر ليلة البنجو، منفصل عن المافيا. بيتعبّى لحاله لمّا تختار القالب للفعاليّة"><input id="tp-price" className="wa-input" type="number" min={0} step={0.5} value={price} onChange={e => setPrice(e.target.value)} /></Field>
        </div>
        <Setting title="القالب الافتراضيّ" hint="بيُستعمل لمّا تنعمل ليلة بنجو بدون اختيار قالب (مثلاً من جوّال الليدر)"><Toggle on={isDefault} onChange={setIsDefault} label="افتراضيّ" /></Setting>
        <Setting title="فعّال" hint="المطفأ ما بيطلع بقائمة القوالب عند إنشاء فعاليّة"><Toggle on={active} onChange={setActive} label="فعّال" /></Setting>
        <Setting title="مظهر شاشة القاعة" hint="ألوان النادي، أو ألوان ليلة الإطلاق"><Seg value={theme} onChange={setTheme} options={[['club', 'النادي'], ['launch', 'ليلة الإطلاق']] as const} label="المظهر" /></Setting>
        <StagesFields stages={stages} setStages={setStages} prizes={prizes} patterns={meta.patterns} idp="tp-st" />
        <RulesFields set={set} setSet={setSet} idp="tp-bs" />
        <h3 style={{ margin: '6px 0 0', fontSize: 16 }}>الفقرات</h3>
        <FakaratConfigFields value={fq} onChange={setFq} idp="tp-fq" />
        {err && <Banner tone="danger">{err}</Banner>}
        <button type="button" className="wa-btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy || !name.trim()} onClick={save}>{busy ? 'يحفظ…' : tpl ? 'احفظ القالب' : 'أنشئ القالب'}</button>
      </div>
    </Card>
  );
}

// ── اختيار القالب لليلة بنجو ─────────────────────────────
/** قيمة الاختيار: القالب، وتعديلات هالليلة إن وُجدت (stages/settings/fqConfig) */
export interface NightPick { templateId: number | null; custom: boolean; stages: StageF[]; settings: any; fqConfig: FkGameConfig; theme: 'club' | 'launch'; price: number | null }
export function pickFromTemplate(t: Tpl | null, defaults: any): NightPick {
  return {
    templateId: t?.id ?? null, custom: false, theme: t?.theme || 'club', price: t?.price ?? null,
    stages: t ? toStageF(t.stages) : [blankStage(0), blankStage(1), blankStage(2)],
    settings: { ...defaults, ...(t?.settings || {}) }, fqConfig: cleanFk(t?.fqConfig),
  };
}
/** حمولة /api/bingo/host/night: القالب كما هو، أو مع تعديلات هالليلة */
export function nightPayload(p: NightPick) {
  return p.custom
    ? { templateId: p.templateId, stages: p.stages, settings: p.settings, fqConfig: p.fqConfig, theme: p.theme }
    : { templateId: p.templateId };
}

export function BingoNightPicker({ value, onChange, idp = 'np' }: { value: NightPick | null; onChange: (p: NightPick) => void; idp?: string }) {
  const { d, err } = useBingoSetupData();
  // أوّل تحميل: القالب الافتراضيّ (أو الأوّل)
  useEffect(() => {
    if (!d || value) return;
    const t = d.templates.find(x => x.isDefault) || d.templates[0] || null;
    onChange(pickFromTemplate(t, d.meta.defaults));
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <Banner tone="danger">{err}</Banner>;
  if (!d || !value) return <Skel h={56} />;
  const t = d.templates.find(x => x.id === value.templateId) || null;
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {!d.templates.length && <Banner tone="info">ما في قوالب بعد: بتنفتح بالمراحل الافتراضيّة (عمود، عمودين، ورقة كاملة). القوالب من صفحة البنجو ← القوالب.</Banner>}
      {!!d.templates.length && <Field label="قالب لعبة البنجو" htmlFor={`${idp}-tpl`}>
        <select id={`${idp}-tpl`} className="wa-select" value={value.templateId ?? ''} onChange={e => {
          const nt = d.templates.find(x => x.id === Number(e.target.value)) || null;
          onChange(pickFromTemplate(nt, d.meta.defaults));
        }}>
          {d.templates.map(x => <option key={x.id} value={x.id}>{x.name}{x.isDefault ? ' (الافتراضيّ)' : ''}{x.price != null ? ` — ${x.price} د.أ` : ''}</option>)}
        </select>
      </Field>}
      {t && <p className="dash-sw-more" style={{ margin: 0 }}>
        {t.stages.length} مراحل: {t.stages.map((s: any) => s.label || s.patternLabel || s.pattern).join(' ← ')}
        {' · '}الفقرات: {cleanFk(t.fqConfig).types.length ? `${cleanFk(t.fqConfig).types.length} أنواع` : 'بدون'}
      </p>}
      <Setting title="عدّل على القالب لهالليلة" hint="التعديل بيخصّ هالفعاليّة بس، والقالب نفسه ما بيتغيّر">
        <Toggle on={value.custom} onChange={v => onChange({ ...value, custom: v })} label="عدّل لهالليلة" /></Setting>
      {value.custom && <div className="wa-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <StagesFields stages={value.stages} setStages={f => onChange({ ...value, stages: f(value.stages) })} prizes={d.prizes} patterns={d.meta.patterns} idp={`${idp}-st`} />
        <RulesFields set={value.settings} setSet={f => onChange({ ...value, settings: f(value.settings) })} idp={`${idp}-bs`} />
        <h3 style={{ margin: '6px 0 0', fontSize: 16 }}>الفقرات</h3>
        <FakaratConfigFields value={value.fqConfig} onChange={c => onChange({ ...value, fqConfig: c })} idp={`${idp}-fq`} />
      </div>}
    </div>
  );
}
