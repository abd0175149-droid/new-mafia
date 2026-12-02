'use client';
// 🎱 حقول إعداد لعبة البنجو — المراحل وجوائزها، وقواعد السحب والمقارنة.
// مشتركة بين محرّر اللعبة (BingoGameEditor) ومحرّر القوالب ومنتقي القالب في نموذج الفعاليّة.
import { Badge, Field, Seg, Setting, Toggle } from '@/app/admin/whatsapp/wa-ui';

export const KIND: Record<string, string> = { entry: '🎟️ دخول مجّانيّ', drink: '🥤 مشروب', discount: '💸 خصم', gift: '🎁 هديّة' };
const N = ({ children }: { children: React.ReactNode }) => <span className="ltr">{children}</span>;

export interface StageF { pattern: string; prizeId: number | null; prizeText: string; newCard: boolean; label: string }
export const blankStage = (i: number): StageF => ({ pattern: ['line', 'two_lines', 'full'][i] || 'line', prizeId: null, prizeText: '', newCard: i === 0, label: '' });
/** مراحل من الخادم (لعبة أو قالب) → حقول التحرير */
export const toStageF = (a: any[] | null | undefined): StageF[] => (a || []).map((s: any) => ({
  pattern: s.pattern, prizeId: s.prizeId ?? null, prizeText: s.prizeText || '', newCard: !!s.newCard, label: s.label && s.label !== s.patternLabel ? s.label : '',
}));

export function StagesFields({ stages, setStages, prizes, patterns, locked = false, cur = -1, idp = 'st' }: {
  stages: StageF[]; setStages: (f: (a: StageF[]) => StageF[]) => void; prizes: any[]; patterns: { id: string; label: string }[];
  locked?: boolean; cur?: number; idp?: string;
}) {
  const upd = (i: number, p: Partial<StageF>) => setStages(a => a.map((s, k) => (k === i ? { ...s, ...p } : s)));
  return <>
    <h3 style={{ margin: '6px 0 0', fontSize: 16 }}>المراحل والجوائز</h3>
    <p className="dash-sw-more" style={{ margin: 0 }}>تُلعب بالترتيب. لكلّ مرحلة نمطها وجائزتها. «ورقة جديدة» تولّد أوراقاً جديدة ويبدأ السحب من الصفر، و«بالورقة نفسها» تكمل على الأوراق والأرقام نفسها (مثل: عمود ← عمودان ← ورقة كاملة).</p>
    {stages.map((s, i) => {
      const done = locked && i <= cur;
      return (
        <div key={i} className="wa-card" style={{ padding: 12, display: 'grid', gap: 10, opacity: done ? .6 : 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <b style={{ fontSize: 15 }}>المرحلة <N>{i + 1}</N></b>
            {done && <Badge tone="ok">{i < cur ? 'لُعبت' : 'جارية'}</Badge>}
            <span style={{ marginInlineStart: 'auto', display: 'flex', gap: 6 }}>
              <button type="button" className="wa-btn" disabled={done || i === 0} onClick={() => setStages(a => { const b = [...a];[b[i - 1], b[i]] = [b[i], b[i - 1]]; return b; })} aria-label="أعلى">↑</button>
              <button type="button" className="wa-btn" disabled={done || stages.length <= 1} onClick={() => setStages(a => a.filter((_, k) => k !== i))}>حذف</button>
            </span>
          </div>
          <div className="wa-grid3">
            <Field label="النمط" htmlFor={`${idp}-p-${i}`}><select id={`${idp}-p-${i}`} className="wa-select" value={s.pattern} disabled={done} onChange={e => upd(i, { pattern: e.target.value })}>{patterns.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
            <Field label="الجائزة" htmlFor={`${idp}-z-${i}`}><select id={`${idp}-z-${i}`} className="wa-select" value={s.prizeId ?? (s.prizeText ? 'text' : '')} disabled={done}
              onChange={e => { const v = e.target.value; upd(i, v === 'text' ? { prizeId: null, prizeText: s.prizeText || 'هديّة' } : { prizeId: v ? Number(v) : null, prizeText: '' }); }}>
              <option value="">بلا جائزة</option>{prizes.filter(p => p.active || p.id === s.prizeId).map(p => <option key={p.id} value={p.id}>{KIND[p.kind]?.split(' ')[0]} {p.title}{p.sponsor ? ` — ${p.sponsor}` : ''}</option>)}<option value="text">نصّ حرّ…</option></select></Field>
            <Field label="اسم يظهر (اختياريّ)" htmlFor={`${idp}-l-${i}`}><input id={`${idp}-l-${i}`} className="wa-input" value={s.label} maxLength={60} disabled={done} placeholder={patterns.find(p => p.id === s.pattern)?.label} onChange={e => upd(i, { label: e.target.value })} /></Field>
          </div>
          {s.prizeId === null && s.prizeText && <Field label="الجائزة نصّاً" htmlFor={`${idp}-t-${i}`}><input id={`${idp}-t-${i}`} className="wa-input" value={s.prizeText} maxLength={120} disabled={done} onChange={e => upd(i, { prizeText: e.target.value })} /></Field>}
          {i > 0 && <Setting title="ورقة جديدة لهذه المرحلة" hint={s.newCard ? 'أوراق جديدة للجميع، والسحب من الصفر' : 'تكمل بالأوراق والأرقام نفسها'}><Toggle on={s.newCard} onChange={v => upd(i, { newCard: v })} label="ورقة جديدة" disabled={done} /></Setting>}
        </div>
      );
    })}
    <button type="button" className="wa-btn" style={{ alignSelf: 'flex-start' }} disabled={stages.length >= 20} onClick={() => setStages(a => [...a, blankStage(a.length)])}>+ مرحلة</button>
  </>;
}

export function RulesFields({ set, setSet, locked = false, idp = 'bs' }: { set: any; setSet: (f: (x: any) => any) => void; locked?: boolean; idp?: string }) {
  const num = (k: string, lo: number, hi: number) => (
    <input id={`${idp}-${k}`} className="wa-input" type="number" min={lo} max={hi} value={set[k] ?? ''} disabled={locked && ['cardsPerPlayer'].includes(k)}
      onChange={e => setSet((x: any) => ({ ...x, [k]: e.target.value === '' ? '' : Number(e.target.value) }))} style={{ maxWidth: 120 }} />
  );
  return <>
    <h3 style={{ margin: '6px 0 0', fontSize: 16 }}>القواعد</h3>
    <Setting title="طريقة السحب" hint="بضغطة من الليدر لكلّ رقم، أو تلقائيّاً كلّ عدد ثوانٍ (يُبدَّل أثناء اللعب أيضاً)">
      <Seg value={set.drawMode} onChange={v => setSet((x: any) => ({ ...x, drawMode: v }))} options={[['press', 'بضغطة'], ['auto', 'تلقائيّ']] as const} label="السحب" /></Setting>
    <div className="wa-grid3">
      <Field label="ثواني السحب التلقائيّ" htmlFor={`${idp}-autoSeconds`}>{num('autoSeconds', 4, 60)}</Field>
      <Field label="نافذة المقارنة (ث)" htmlFor={`${idp}-claimWindowSec`} hint="بعد أوّل «بينجو!» صحيحة تُجمع الضغطات، والفوز لأبكرها لحظةً">{num('claimWindowSec', 5, 60)}</Field>
      <Field label="الانضمام حتّى الرقم" htmlFor={`${idp}-joinUntilDraw`}>{num('joinUntilDraw', 0, 20)}</Field>
      <Field label="التوهّج بعد (ث)" htmlFor={`${idp}-glowDelaySec`} hint="مساعدة لمن لم ينتبه لرقم ظهر">{num('glowDelaySec', 0, 30)}</Field>
      <Field label="ضغطات خاطئة قبل القفل" htmlFor={`${idp}-maxStrikes`}>{num('maxStrikes', 1, 10)}</Field>
      <Field label="مدّة القفل (ث)" htmlFor={`${idp}-lockSec`}>{num('lockSec', 0, 600)}</Field>
      <Field label="أوراق لكلّ لاعب" htmlFor={`${idp}-cardsPerPlayer`}>{num('cardsPerPlayer', 1, 3)}</Field>
      <Field label="أوراق يختار منها اللاعب" htmlFor={`${idp}-cardChoices`} hint="يتصفّحها بالسحب ويعتمد واحدة قبل التوزيع. ١ = بلا اختيار">{num('cardChoices', 1, 6)}</Field>
      <Field label="ضغطات متقاربة (مللي ث)" htmlFor={`${idp}-tieMs`} hint="ضغطتان صحيحتان بينهما أقلّ من هذا تُعرضان على الليدر ليحسم: الأوّل، أو تقاسم، أو قرعة. ٠ = الأوّل دائماً">{num('tieMs', 0, 5000)}</Field>
      <Field label="العدّ قبل أوّل رقم (ث)" htmlFor={`${idp}-countdownSec`}>{num('countdownSec', 0, 10)}</Field>
      <Field label="ظهور الرقم بعد السحب (مللي ث)" htmlFor={`${idp}-revealDelayMs`} hint="ليصل كلّ الأجهزة قبل لحظة ظهوره">{num('revealDelayMs', 500, 4000)}</Field>
    </div>
  </>;
}
