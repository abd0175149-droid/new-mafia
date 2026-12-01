'use client';
// 🎱 محرّر لعبة البنجو (الاسم، المراحل وجوائزها، القواعد، رمز القاعة، الفقرات) — مشترك بين /admin/bingo وصفحة تفاصيل الفعاليّة
import { useState } from 'react';
import { Badge, Banner, Card, Field, Seg, Setting, Toggle } from '@/app/admin/whatsapp/wa-ui';
import FakaratGameConfig from '@/components/fakarat/FakaratGameConfig';

const API_URL = process.env.NEXT_PUBLIC_API_URL || '';
const auth = () => ({ Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('token') : ''}` });
export async function call<T = any>(path: string, method = 'GET', body?: any): Promise<T> {
  const r = await fetch(`${API_URL}/api/bingo${path}`, { method, headers: { ...auth(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'تعذّر الطلب');
  return d;
}
export const KIND: Record<string, string> = { entry: '🎟️ دخول مجّانيّ', drink: '🥤 مشروب', discount: '💸 خصم', gift: '🎁 هديّة' };
export const STATUS: Record<string, [string, any]> = { setup: ['تجهيز', 'info'], doors: ['الأبواب مفتوحة', 'warn'], live: ['جارية', 'ok'], ended: ['انتهت', undefined] };
export const N = ({ children }: { children: React.ReactNode }) => <span className="ltr">{children}</span>;

interface StageF { pattern: string; prizeId: number | null; prizeText: string; newCard: boolean; label: string }
export const blankStage = (i: number): StageF => ({ pattern: ['line', 'two_lines', 'full'][i] || 'line', prizeId: null, prizeText: '', newCard: i === 0, label: '' });

export default function GameEditor({ game, prizes, patterns, defaults, onSaved, onClose }: { game: any | null; prizes: any[]; patterns: { id: string; label: string }[]; defaults: any; onSaved: (g: any) => void; onClose?: () => void }) {
  const locked = !!game && game.status !== 'setup';
  const [title, setTitle] = useState(game?.title || 'ليلة بنجو');
  const [isTest, setIsTest] = useState<boolean>(game?.isTest ?? true);
  const [theme, setTheme] = useState<'club' | 'launch'>(game?.theme || 'club');
  const [activityId, setActivityId] = useState<string>(game?.activityId ? String(game.activityId) : '');
  const [set, setSet] = useState<any>({ ...defaults, ...(game?.settings || {}) });
  const [stages, setStages] = useState<StageF[]>(game?.stages?.map((s: any) => ({ pattern: s.pattern, prizeId: s.prizeId ?? null, prizeText: s.prizeText || '', newCard: s.newCard, label: s.label === s.patternLabel ? '' : s.label })) || [blankStage(0), blankStage(1), blankStage(2)]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const cur = game?.stageIdx ?? -1;
  const upd = (i: number, p: Partial<StageF>) => setStages(a => a.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const num = (k: string, lo: number, hi: number) => (
    <input id={`bs-${k}`} className="wa-input" type="number" min={lo} max={hi} value={set[k]} disabled={locked && ['cardsPerPlayer'].includes(k)}
      onChange={e => setSet((x: any) => ({ ...x, [k]: e.target.value === '' ? '' : Number(e.target.value) }))} style={{ maxWidth: 120 }} />
  );
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const body = { title, isTest, theme, activityId: activityId ? Number(activityId) : null, settings: set, stages };
      const r = game ? await call(`/admin/games/${game.id}`, 'PUT', body) : await call('/admin/games', 'POST', body);
      onSaved(r.game);
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Card title={game ? `تعديل: ${game.title}` : 'لعبة جديدة'} aside={onClose ? <button type="button" className="wa-btn" onClick={onClose}>إغلاق</button> : undefined}>
      <div className="stack" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {locked && <Banner tone="info">اللعبة بدأت: تُعدَّل المراحل التي لم تبدأ بعد وحدها، وقواعد السحب والمقارنة.</Banner>}
        <div className="wa-grid2">
          <Field label="اسم اللعبة" htmlFor="bg-title"><input id="bg-title" className="wa-input" value={title} onChange={e => setTitle(e.target.value)} maxLength={160} /></Field>
          <Field label="رقم الفعاليّة (اختياريّ)" htmlFor="bg-act" hint="إن رُبطت بفعاليّة يدخل اللاعب بموقعه بدل الرمز، والرمز احتياط"><input id="bg-act" className="wa-input" inputMode="numeric" value={activityId} disabled={locked} onChange={e => setActivityId(e.target.value.replace(/\D/g, ''))} /></Field>
        </div>
        <Setting title="لعبة تجربة" hint="للتجارب قبل الليلة: قسائمها تُعلَّم «تجربة»، وتُعاد من الصفر من جوّال الليدر"><Toggle on={isTest} onChange={setIsTest} label="لعبة تجربة" disabled={locked} /></Setting>
        <Setting title="مظهر شاشة القاعة" hint="ألوان النادي، أو ألوان ليلة الإطلاق"><Seg value={theme} onChange={setTheme} options={[['club', 'النادي'], ['launch', 'ليلة الإطلاق']] as const} label="المظهر" /></Setting>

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
                <Field label="النمط" htmlFor={`st-p-${i}`}><select id={`st-p-${i}`} className="wa-select" value={s.pattern} disabled={done} onChange={e => upd(i, { pattern: e.target.value })}>{patterns.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
                <Field label="الجائزة" htmlFor={`st-z-${i}`}><select id={`st-z-${i}`} className="wa-select" value={s.prizeId ?? (s.prizeText ? 'text' : '')} disabled={done}
                  onChange={e => { const v = e.target.value; upd(i, v === 'text' ? { prizeId: null, prizeText: s.prizeText || 'هديّة' } : { prizeId: v ? Number(v) : null, prizeText: '' }); }}>
                  <option value="">بلا جائزة</option>{prizes.filter(p => p.active || p.id === s.prizeId).map(p => <option key={p.id} value={p.id}>{KIND[p.kind]?.split(' ')[0]} {p.title}{p.sponsor ? ` — ${p.sponsor}` : ''}</option>)}<option value="text">نصّ حرّ…</option></select></Field>
                <Field label="اسم يظهر (اختياريّ)" htmlFor={`st-l-${i}`}><input id={`st-l-${i}`} className="wa-input" value={s.label} maxLength={60} disabled={done} placeholder={patterns.find(p => p.id === s.pattern)?.label} onChange={e => upd(i, { label: e.target.value })} /></Field>
              </div>
              {s.prizeId === null && s.prizeText && <Field label="الجائزة نصّاً" htmlFor={`st-t-${i}`}><input id={`st-t-${i}`} className="wa-input" value={s.prizeText} maxLength={120} disabled={done} onChange={e => upd(i, { prizeText: e.target.value })} /></Field>}
              {i > 0 && <Setting title="ورقة جديدة لهذه المرحلة" hint={s.newCard ? 'أوراق جديدة للجميع، والسحب من الصفر' : 'تكمل بالأوراق والأرقام نفسها'}><Toggle on={s.newCard} onChange={v => upd(i, { newCard: v })} label="ورقة جديدة" disabled={done} /></Setting>}
            </div>
          );
        })}
        <button type="button" className="wa-btn" style={{ alignSelf: 'flex-start' }} disabled={stages.length >= 20} onClick={() => setStages(a => [...a, blankStage(a.length)])}>+ مرحلة</button>

        <h3 style={{ margin: '6px 0 0', fontSize: 16 }}>القواعد</h3>
        <Setting title="طريقة السحب" hint="بضغطة من الليدر لكلّ رقم، أو تلقائيّاً كلّ عدد ثوانٍ (يُبدَّل أثناء اللعب أيضاً)">
          <Seg value={set.drawMode} onChange={v => setSet((x: any) => ({ ...x, drawMode: v }))} options={[['press', 'بضغطة'], ['auto', 'تلقائيّ']] as const} label="السحب" /></Setting>
        <div className="wa-grid3">
          <Field label="ثواني السحب التلقائيّ" htmlFor="bs-autoSeconds">{num('autoSeconds', 4, 60)}</Field>
          <Field label="نافذة المقارنة (ث)" htmlFor="bs-claimWindowSec" hint="بعد أوّل «بينجو!» صحيحة تُجمع الضغطات، والفوز لأبكرها لحظةً">{num('claimWindowSec', 5, 60)}</Field>
          <Field label="الانضمام حتّى الرقم" htmlFor="bs-joinUntilDraw">{num('joinUntilDraw', 0, 20)}</Field>
          <Field label="التوهّج بعد (ث)" htmlFor="bs-glowDelaySec" hint="مساعدة لمن لم ينتبه لرقم ظهر">{num('glowDelaySec', 0, 30)}</Field>
          <Field label="ضغطات خاطئة قبل القفل" htmlFor="bs-maxStrikes">{num('maxStrikes', 1, 10)}</Field>
          <Field label="مدّة القفل (ث)" htmlFor="bs-lockSec">{num('lockSec', 0, 600)}</Field>
          <Field label="أوراق لكلّ لاعب" htmlFor="bs-cardsPerPlayer">{num('cardsPerPlayer', 1, 3)}</Field>
          <Field label="أوراق يختار منها اللاعب" htmlFor="bs-cardChoices" hint="يتصفّحها بالسحب ويعتمد واحدة قبل التوزيع. ١ = بلا اختيار">{num('cardChoices', 1, 6)}</Field>
          <Field label="ضغطات متقاربة (مللي ث)" htmlFor="bs-tieMs" hint="ضغطتان صحيحتان بينهما أقلّ من هذا تُعرضان على الليدر ليحسم: الأوّل، أو تقاسم، أو قرعة. ٠ = الأوّل دائماً">{num('tieMs', 0, 5000)}</Field>
          <Field label="العدّ قبل أوّل رقم (ث)" htmlFor="bs-countdownSec">{num('countdownSec', 0, 10)}</Field>
          <Field label="ظهور الرقم بعد السحب (مللي ث)" htmlFor="bs-revealDelayMs" hint="ليصل كلّ الأجهزة قبل لحظة ظهوره">{num('revealDelayMs', 500, 4000)}</Field>
        </div>
        <Setting title="رمز القاعة للدخول" hint="يظهر أسفل الشاشة ويثبت أنّ اللاعب في المكان. حسابات الأدمن تدخل بلا رمز للتجربة">
          <Toggle on={set.requireCode !== false} onChange={v => setSet((x: any) => ({ ...x, requireCode: v }))} label="رمز القاعة" disabled={locked} /></Setting>
        {err && <Banner tone="danger">{err}</Banner>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="wa-btn primary" disabled={busy} onClick={save}>{busy ? 'يحفظ…' : game ? 'احفظ التعديل' : 'أنشئ اللعبة'}</button>
        </div>
        {game?.id && <FakaratGameConfig gameId={game.id} />}
      </div>
    </Card>
  );
}

