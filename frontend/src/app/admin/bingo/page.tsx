'use client';
// ══════════════════════════════════════════════════════
// 🎱 البنجو في لوحة التحكّم — /admin/bingo
// • الألعاب: إنشاء لعبة وإعداداتها قبل بدء الفعاليّة — المراحل بالترتيب، ولكلّ مرحلة نمطها وجائزتها،
//   وهل تُلعب بالورقة نفسها أم بورقة جديدة (قرار المالك 2026-11-29)، وقواعد السحب والمقارنة.
// • الجوائز: كتالوج النادي (دخول مجّانيّ، مشروب، خصم، هديّة) بصلاحيّة لكلّ جائزة.
// • القسائم: صرف قسيمة الفائز برمزها، مرّة واحدة.
// ══════════════════════════════════════════════════════
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge, Banner, Card, Empty, Field, Seg, Setting, Skel, Toggle } from '../whatsapp/wa-ui';
import FakaratGameConfig from '@/components/fakarat/FakaratGameConfig';
import '../whatsapp/wa.css';
import '../dash.css';

const API_URL = process.env.NEXT_PUBLIC_API_URL || '';
const auth = () => ({ Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('token') : ''}` });
async function call<T = any>(path: string, method = 'GET', body?: any): Promise<T> {
  const r = await fetch(`${API_URL}/api/bingo${path}`, { method, headers: { ...auth(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'تعذّر الطلب');
  return d;
}
const KIND: Record<string, string> = { entry: '🎟️ دخول مجّانيّ', drink: '🥤 مشروب', discount: '💸 خصم', gift: '🎁 هديّة' };
const STATUS: Record<string, [string, any]> = { setup: ['تجهيز', 'info'], doors: ['الأبواب مفتوحة', 'warn'], live: ['جارية', 'ok'], ended: ['انتهت', undefined] };
const N = ({ children }: { children: React.ReactNode }) => <span className="ltr">{children}</span>;

interface StageF { pattern: string; prizeId: number | null; prizeText: string; newCard: boolean; label: string }
const blankStage = (i: number): StageF => ({ pattern: ['line', 'two_lines', 'full'][i] || 'line', prizeId: null, prizeText: '', newCard: i === 0, label: '' });

function GameEditor({ game, prizes, patterns, defaults, onSaved, onClose }: { game: any | null; prizes: any[]; patterns: { id: string; label: string }[]; defaults: any; onSaved: (g: any) => void; onClose: () => void }) {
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
    <Card title={game ? `تعديل: ${game.title}` : 'لعبة جديدة'} aside={<button type="button" className="wa-btn" onClick={onClose}>إغلاق</button>}>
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

function PrizeForm({ p, onSaved }: { p: any | null; onSaved: (list: any[]) => void }) {
  const [f, setF] = useState<any>(p || { kind: 'drink', title: '', detail: '', value: '', validDays: 60, sponsor: '', active: true });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { setF(p ? { ...p, validDays: p.valid_days ?? p.validDays ?? 60 } : { kind: 'drink', title: '', detail: '', value: '', validDays: 60, sponsor: '', active: true }); }, [p]);
  const save = async () => { setBusy(true); setErr(''); try { const r = await call('/admin/prizes', 'POST', f); onSaved(r.prizes); if (!p) setF({ ...f, title: '', detail: '', value: '', sponsor: '' }); } catch (e: any) { setErr(e.message); } setBusy(false); };
  return <div style={{ display: 'grid', gap: 10 }}>
    <div className="wa-grid3">
      <Field label="النوع" htmlFor="pz-kind"><select id="pz-kind" className="wa-select" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="الاسم" htmlFor="pz-title"><input id="pz-title" className="wa-input" value={f.title} maxLength={120} onChange={e => setF({ ...f, title: e.target.value })} placeholder="مشروب مجّانيّ" /></Field>
      <Field label="الصلاحيّة (أيّام)" htmlFor="pz-days"><input id="pz-days" className="wa-input" type="number" min={1} max={365} value={f.validDays} onChange={e => setF({ ...f, validDays: e.target.value })} /></Field>
      <Field label="القيمة (اختياريّ)" htmlFor="pz-val" hint="للخصم: نسبة أو مبلغ"><input id="pz-val" className="wa-input" inputMode="decimal" value={f.value ?? ''} onChange={e => setF({ ...f, value: e.target.value })} /></Field>
      <Field label="الراعي (اختياريّ)" htmlFor="pz-sp"><input id="pz-sp" className="wa-input" value={f.sponsor} maxLength={120} onChange={e => setF({ ...f, sponsor: e.target.value })} /></Field>
      <Field label="تفاصيل (اختياريّ)" htmlFor="pz-det"><input id="pz-det" className="wa-input" value={f.detail} maxLength={500} onChange={e => setF({ ...f, detail: e.target.value })} /></Field>
    </div>
    <Setting title="فعّالة" hint="المطفأة لا تظهر عند اختيار جوائز لعبة جديدة"><Toggle on={f.active !== false} onChange={v => setF({ ...f, active: v })} label="فعّالة" /></Setting>
    {err && <Banner tone="danger">{err}</Banner>}
    <button type="button" className="wa-btn primary" style={{ justifySelf: 'start' }} disabled={busy || !f.title.trim()} onClick={save}>{p ? 'احفظ الجائزة' : 'أضف الجائزة'}</button>
  </div>;
}

function Redeem() {
  const [code, setCode] = useState(''); const [v, setV] = useState<any>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const find = async () => { setBusy(true); setErr(''); setV(null); try { setV((await call(`/admin/vouchers/${encodeURIComponent(code.trim())}`)).voucher); } catch (e: any) { setErr(e.message); } setBusy(false); };
  const redeem = async () => { setBusy(true); setErr(''); try { setV((await call('/admin/vouchers/redeem', 'POST', { code: v.code })).voucher); } catch (e: any) { setErr(e.message); } setBusy(false); };
  const expired = v?.expiresAt && v.expiresAt < Date.now();
  return <div style={{ display: 'grid', gap: 10 }}>
    <div style={{ display: 'flex', gap: 8 }}>
      <input className="wa-input ltr" aria-label="رمز القسيمة" value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="ABCD2345" style={{ maxWidth: 220, letterSpacing: '.12em' }} onKeyDown={e => e.key === 'Enter' && code.trim() && find()} />
      <button type="button" className="wa-btn" disabled={busy || code.trim().length < 6} onClick={find}>ابحث</button>
    </div>
    {err && <Banner tone="danger">{err}</Banner>}
    {v && <div className="wa-card" style={{ padding: 12, display: 'grid', gap: 6 }}>
      <div className="wa-kv"><span>الجائزة</span><b>{KIND[v.kind]?.split(' ')[0]} {v.title}</b></div>
      <div className="wa-kv"><span>صاحبها</span><b>{v.playerName} <N>…{v.phoneTail}</N></b></div>
      <div className="wa-kv"><span>الصلاحيّة</span><b>{v.expiresAt ? new Date(v.expiresAt).toLocaleDateString('ar-JO-u-nu-latn') : '—'}</b></div>
      {v.isTest && <Badge tone="warn">قسيمة تجربة</Badge>}
      {v.cancelledAt ? <Badge tone="danger">ملغاة</Badge> : v.redeemedAt ? <Badge tone="ok">صُرفت {new Date(v.redeemedAt).toLocaleString('ar-JO-u-nu-latn')}{v.redeemedBy ? ` بيد ${v.redeemedBy}` : ''}</Badge>
        : expired ? <Badge tone="danger">منتهية الصلاحيّة</Badge>
          : <button type="button" className="wa-btn primary" style={{ justifySelf: 'start' }} disabled={busy} onClick={redeem}>اصرفها الآن</button>}
    </div>}
  </div>;
}

export default function AdminBingoPage() {
  const [games, setGames] = useState<any[] | null>(null);
  const [prizes, setPrizes] = useState<any[]>([]);
  const [meta, setMeta] = useState<{ patterns: any[]; defaults: any } | null>(null);
  const [edit, setEdit] = useState<any | null | 'new'>(null);
  const [editPrize, setEditPrize] = useState<any | null>(null);
  const [tab, setTab] = useState<'games' | 'prizes' | 'vouchers'>('games');
  const [err, setErr] = useState('');
  const [role, setRole] = useState('');

  const load = useCallback(async () => {
    try {
      const [g, p, m] = await Promise.all([call('/admin/games'), call('/admin/prizes'), call('/admin/meta')]);
      setGames(g.games); setPrizes(p.prizes); setMeta(m); setErr('');
    } catch (e: any) { setErr(e.message); setGames([]); }
  }, []);
  useEffect(() => { load(); try { setRole(JSON.parse(localStorage.getItem('user') || '{}')?.role || ''); } catch { /* */ } }, [load]);
  const canEdit = role === 'admin' || role === 'manager';

  const openEdit = async (id: number) => { try { setEdit((await call(`/admin/games/${id}`)).game); } catch (e: any) { setErr(e.message); } };
  const del = async (id: number) => { try { await call(`/admin/games/${id}`, 'DELETE'); load(); } catch (e: any) { setErr(e.message); } };

  return (
    <div className="wa dash dash-sw" dir="rtl" style={{ background: 'transparent' }}>
      <header className="dash-h"><div><h1>البنجو</h1><p>الألعاب وإعداداتها قبل الفعاليّة، وكتالوج الجوائز، وصرف القسائم.</p></div></header>
      <Seg value={tab} onChange={setTab} options={[['games', 'الألعاب'], ['prizes', 'الجوائز'], ['vouchers', 'صرف قسيمة']] as const} label="الأقسام" />
      {err && <Banner tone="danger">{err}</Banner>}

      {tab === 'games' && (edit ? (
        meta && <GameEditor game={edit === 'new' ? null : edit} prizes={prizes} patterns={meta.patterns} defaults={meta.defaults}
          onSaved={g => { setEdit(null); load(); void g; }} onClose={() => setEdit(null)} />
      ) : (
        <Card title="الألعاب" aside={canEdit && <button type="button" className="wa-btn primary" onClick={() => setEdit('new')}>+ لعبة جديدة</button>}>
          {games === null ? <div className="stack"><Skel h={44} /><Skel h={44} /></div>
            : !games.length ? <Empty icon="🎱" title="لا ألعاب بعد">أنشئ لعبة، وحدّد مراحلها وجوائزها، ثمّ افتح أبوابها من جوّال الليدر.</Empty>
              : <div style={{ display: 'grid', gap: 8 }}>{games.map(g => (
                <div key={g.id} className="wa-card" style={{ padding: 12, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 180 }}><b>{g.title}</b> {g.is_test && <Badge tone="warn">تجربة</Badge>}
                    <div className="dash-sw-more" style={{ margin: 0 }}><N>#{g.id}</N> · <N>{g.stages}</N> مراحل · دخل <N>{g.joined}</N> · فائزون <N>{g.winners}</N></div></div>
                  <Badge tone={STATUS[g.status]?.[1]}>{STATUS[g.status]?.[0] || g.status}</Badge>
                  <Link className="wa-btn" href={`/bingo/host?game=${g.id}`} target="_blank">جوّال الليدر</Link>
                  <Link className="wa-btn" href={`/bingo/tv?game=${g.id}`} target="_blank">شاشة القاعة</Link>
                  {canEdit && g.status !== 'ended' && <button type="button" className="wa-btn" onClick={() => openEdit(g.id)}>الإعدادات</button>}
                  {role === 'admin' && (g.status === 'setup' || g.is_test) && <button type="button" className="wa-btn" onClick={() => del(g.id)}>حذف</button>}
                </div>))}</div>}
          <p className="dash-sw-more">شاشة القاعة بلا رقم لعبة (<N>/bingo/tv</N>) تعرض اللعبة المفتوحة الآن وحدها. واللاعبون يدخلون من <N>/bingo</N> أو من بطاقة البنجو في رئيسيّة التطبيق حين يُفعَّل المفتاح في «مفاتيح النظام».</p>
        </Card>
      ))}

      {tab === 'prizes' && <>
        <Card title={editPrize ? `تعديل: ${editPrize.title}` : 'جائزة جديدة'} aside={editPrize && <button type="button" className="wa-btn" onClick={() => setEditPrize(null)}>جديدة</button>}>
          {canEdit ? <PrizeForm p={editPrize} onSaved={list => { setPrizes(list); setEditPrize(null); }} /> : <p className="dash-sw-more">للأدمن والمدير.</p>}
        </Card>
        <Card title="كتالوج الجوائز">
          {!prizes.length ? <Empty icon="🎁" title="لا جوائز بعد">أضف جائزة، ثمّ اخترها لمراحل اللعبة.</Empty>
            : <div style={{ display: 'grid', gap: 8 }}>{prizes.map(p => (
              <div key={p.id} className="wa-card" style={{ padding: 10, display: 'flex', alignItems: 'center', gap: 10, opacity: p.active ? 1 : .55 }}>
                <span style={{ fontSize: 22 }}>{KIND[p.kind]?.split(' ')[0]}</span>
                <div style={{ flex: 1, minWidth: 0 }}><b>{p.title}</b><div className="dash-sw-more" style={{ margin: 0 }}>{KIND[p.kind]?.split(' ').slice(1).join(' ')} · صالحة <N>{p.valid_days}</N> يوماً{p.sponsor ? ` · ${p.sponsor}` : ''}</div></div>
                {!p.active && <Badge>مطفأة</Badge>}
                {canEdit && <button type="button" className="wa-btn" onClick={() => setEditPrize(p)}>تعديل</button>}
              </div>))}</div>}
        </Card>
      </>}

      {tab === 'vouchers' && <Card title="صرف قسيمة"><Redeem /><p className="dash-sw-more">الفائز يعرض الرمز من جوّاله. تُصرف مرّة واحدة، ولا ورق.</p></Card>}
    </div>
  );
}
