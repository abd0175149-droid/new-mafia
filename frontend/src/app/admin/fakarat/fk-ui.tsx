'use client';
// 🎤 «بنك الفقرات» — قطع صغيرة مشتركة بين الأقسام (حذف بتأكيد، خيارات خاطئة، وسوم، تصنيف، صعوبة).
import { useState } from 'react';
import type { FkCategory } from '@/components/fakarat/fakarat-admin';
import { DIFF, norm } from '@/components/fakarat/fakarat-admin';
import { Field, Seg } from '../whatsapp/wa-ui';

export const N = ({ children }: { children: React.ReactNode }) => <span className="ltr">{children}</span>;

/** زرّ حذف يطلب التأكيد داخل الصفحة (لا نافذة متصفّح) */
export function ConfirmDel({ onYes, text, label = 'حذف', disabled }: { onYes: () => Promise<void> | void; text?: string; label?: string; disabled?: boolean }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!ask) return <button type="button" className="wa-btn sm danger" disabled={disabled} onClick={() => setAsk(true)}>{label}</button>;
  return (
    <span className="fk-confirm" role="group" aria-label="تأكيد الحذف">
      <span>{text || 'متأكّد؟'}</span>
      <button type="button" className="wa-btn sm danger" disabled={busy} onClick={async () => { setBusy(true); try { await onYes(); } finally { setBusy(false); setAsk(false); } }}>{busy ? 'يحذف…' : 'نعم، احذف'}</button>
      <button type="button" className="wa-btn sm" disabled={busy} onClick={() => setAsk(false)}>تراجع</button>
    </span>
  );
}

/** ثلاثة خيارات خاطئة */
export function WrongInputs({ id, value, onChange, disabled }: { id: string; value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  return (
    <div className="fk-grid">
      {[0, 1, 2].map(i => (
        <Field key={i} label={`خيار خاطئ ${i + 1}`} htmlFor={`${id}-${i}`}>
          <input id={`${id}-${i}`} className="wa-input" value={value[i] || ''} maxLength={200} disabled={disabled}
            onChange={e => onChange([0, 1, 2].map(k => (k === i ? e.target.value : value[k] || '')))} />
        </Field>
      ))}
    </div>
  );
}

/** فحص الخيارات الخاطئة: ثلاثة، غير فارغة، مختلفة عن بعضها وعن الجواب. يرجع نصّ الخطأ أو '' */
export function wrongProblem(answer: string, wrong: string[], or = 'أو اختر «بدون خيارات»'): string {
  const w = wrong.map(x => x.trim());
  if (w.some(x => !x)) return `اكتب الخيارات الخاطئة الثلاثة، ${or}`;
  const all = [answer.trim(), ...w].map(norm);
  if (new Set(all).size !== all.length) return 'الخيارات مكرّرة أو أحدها مطابق للجواب الصحيح';
  return '';
}

/** اختيار تصنيف واحد (أو بلا تصنيف) */
export function CatSelect({ id, cats, value, onChange, count }: { id: string; cats: FkCategory[]; value: number | null; onChange: (v: number | null) => void; count?: 'questions' | 'emoji' }) {
  return (
    <select id={id} className="wa-select" value={value ?? ''} onChange={e => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">بلا تصنيف</option>
      {cats.map(c => <option key={c.id} value={c.id}>{c.name}{count ? ` (${c[count]})` : ''}{c.active ? '' : ' — مخفيّ'}</option>)}
    </select>
  );
}

export function DiffSeg({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return <Seg value={String(value) as '1' | '2' | '3'} onChange={v => onChange(Number(v))} options={[['1', DIFF[1]], ['2', DIFF[2]], ['3', DIFF[3]]] as const} label="الصعوبة" />;
}

/** وسوم: اكتب واضغط Enter أو فاصلة. `suggest` يقترح وسوماً موجودة */
export function TagInput({ id, value, onChange, suggest = [] }: { id: string; value: string[]; onChange: (v: string[]) => void; suggest?: string[] }) {
  const [draft, setDraft] = useState('');
  const add = (raw: string) => {
    const parts = raw.split(/[,،]/).map(s => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const next = value.slice();
    parts.forEach(p => { if (!next.some(x => norm(x) === norm(p))) next.push(p.slice(0, 40)); });
    onChange(next); setDraft('');
  };
  const left = suggest.filter(s => !value.some(v => norm(v) === norm(s)));
  return (
    <div className="fk-stack" style={{ gap: 6 }}>
      <div className="fk-tags">
        {value.map(t => <span key={t} className="tag">{t}<button type="button" aria-label={`احذف ${t}`} onClick={() => onChange(value.filter(x => x !== t))}>×</button></span>)}
        <input id={id} value={draft} list={left.length ? `${id}-dl` : undefined} placeholder={value.length ? '' : 'مثل: طرب، خليجي، قديم'}
          onChange={e => { const v = e.target.value; if (/[,،]$/.test(v)) add(v); else setDraft(v); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(draft); } else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1)); }}
          onBlur={() => draft.trim() && add(draft)} />
        {left.length > 0 && <datalist id={`${id}-dl`}>{left.map(s => <option key={s} value={s} />)}</datalist>}
      </div>
    </div>
  );
}
