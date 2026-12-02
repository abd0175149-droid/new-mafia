'use client';
// 🎱 محرّر لعبة البنجو (الاسم، المراحل وجوائزها، القواعد، الفقرات) — مشترك بين /admin/bingo وصفحة تفاصيل الفعاليّة
import { useState } from 'react';
import { Banner, Card, Field, Seg, Setting, Toggle } from '@/app/admin/whatsapp/wa-ui';
import FakaratGameConfig from '@/components/fakarat/FakaratGameConfig';
import { StagesFields, RulesFields, toStageF, blankStage, KIND as KIND_, type StageF } from './BingoSetupFields';

const API_URL = process.env.NEXT_PUBLIC_API_URL || '';
const auth = () => ({ Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('token') : ''}` });
export async function call<T = any>(path: string, method = 'GET', body?: any): Promise<T> {
  const r = await fetch(`${API_URL}/api/bingo${path}`, { method, headers: { ...auth(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'تعذّر الطلب');
  return d;
}
export const KIND = KIND_;
export const STATUS: Record<string, [string, any]> = { setup: ['تجهيز', 'info'], doors: ['الأبواب مفتوحة', 'warn'], live: ['جارية', 'ok'], ended: ['انتهت', undefined] };
export const N = ({ children }: { children: React.ReactNode }) => <span className="ltr">{children}</span>;
export { blankStage };

export default function GameEditor({ game, prizes, patterns, defaults, onSaved, onClose }: { game: any | null; prizes: any[]; patterns: { id: string; label: string }[]; defaults: any; onSaved: (g: any) => void; onClose?: () => void }) {
  const locked = !!game && game.status !== 'setup';
  const [title, setTitle] = useState(game?.title || 'ليلة بنجو');
  const [isTest, setIsTest] = useState<boolean>(game?.isTest ?? true);
  const [theme, setTheme] = useState<'club' | 'launch'>(game?.theme || 'club');
  const [activityId, setActivityId] = useState<string>(game?.activityId ? String(game.activityId) : '');
  const [set, setSet] = useState<any>({ ...defaults, ...(game?.settings || {}) });
  const [stages, setStages] = useState<StageF[]>(game?.stages ? toStageF(game.stages) : [blankStage(0), blankStage(1), blankStage(2)]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [tplMsg, setTplMsg] = useState('');
  const cur = game?.stageIdx ?? -1;
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const body = { title, isTest, theme, activityId: activityId ? Number(activityId) : null, settings: set, stages };
      const r = game ? await call(`/admin/games/${game.id}`, 'PUT', body) : await call('/admin/games', 'POST', body);
      onSaved(r.game);
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  // 📋 هاللعبة (بمراحلها وقواعدها وفقراتها المحفوظة) تصير قالباً لليالي الجاية
  const asTemplate = async () => {
    if (!game?.id) return;
    const name = typeof window !== 'undefined' ? window.prompt('اسم القالب', title) : null;
    if (!name?.trim()) return;
    setBusy(true); setErr(''); setTplMsg('');
    try { await call(`/admin/templates/from-game/${game.id}`, 'POST', { name: name.trim() }); setTplMsg(`انحفظت قالباً باسم «${name.trim()}»`); } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Card title={game ? `تعديل: ${game.title}` : 'لعبة جديدة'} aside={onClose ? <button type="button" className="wa-btn" onClick={onClose}>إغلاق</button> : undefined}>
      <div className="stack" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {locked && <Banner tone="info">اللعبة بدأت: تُعدَّل المراحل التي لم تبدأ بعد وحدها، وقواعد السحب والمقارنة.</Banner>}
        <div className="wa-grid2">
          <Field label="اسم اللعبة" htmlFor="bg-title"><input id="bg-title" className="wa-input" value={title} onChange={e => setTitle(e.target.value)} maxLength={160} /></Field>
          <Field label="رقم الفعاليّة" htmlFor="bg-act" hint="الدخول للحاجزين على هالفعاليّة بس. لعبة بلا فعاليّة لحسابات الاختبار"><input id="bg-act" className="wa-input" inputMode="numeric" value={activityId} disabled={locked} onChange={e => setActivityId(e.target.value.replace(/\D/g, ''))} /></Field>
        </div>
        <Setting title="لعبة تجربة" hint="بتظهر لحسابات الاختبار بس، وقسائمها «تجربة»، وبتنعاد من الصفر من جوّال الليدر"><Toggle on={isTest} onChange={setIsTest} label="لعبة تجربة" disabled={locked} /></Setting>
        <Setting title="مظهر شاشة القاعة" hint="ألوان النادي، أو ألوان ليلة الإطلاق"><Seg value={theme} onChange={setTheme} options={[['club', 'النادي'], ['launch', 'ليلة الإطلاق']] as const} label="المظهر" /></Setting>
        <StagesFields stages={stages} setStages={setStages} prizes={prizes} patterns={patterns} locked={locked} cur={cur} />
        <RulesFields set={set} setSet={setSet} locked={locked} />
        {err && <Banner tone="danger">{err}</Banner>}
        {tplMsg && <Banner tone="ok">{tplMsg}</Banner>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="wa-btn primary" disabled={busy} onClick={save}>{busy ? 'يحفظ…' : game ? 'احفظ التعديل' : 'أنشئ اللعبة'}</button>
          {game?.id && <button type="button" className="wa-btn" disabled={busy} onClick={asTemplate}>📋 احفظها قالباً</button>}
        </div>
        {game?.id && <FakaratGameConfig gameId={game.id} />}
      </div>
    </Card>
  );
}
