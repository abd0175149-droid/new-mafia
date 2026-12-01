'use client';
// 🎛️ أدوات الليدر الإضافيّة (قرار المالك 2026-11-30):
// • «قريبون من الفوز»: من ينقصه رقم أو رقمان، ومن اكتملت ورقته ولم يضغط — بالأرقام الظاهرة، للّيدر وحده.
// • «ضغطات متقاربة»: الأوّل وحده، أو أكثر من فائز ← تقاسم الجائزة أو قرعة بينهم.
// • «جائزة ترضية»: يمنحها الليدر لمن يختار بعد إعلان الفائز.
import { useEffect, useState } from 'react';
import { AR, LET, api } from './bingo-client';

export interface NearRow { playerId: number; name: string; tail: string; cardNo: number; left: number; need: number[]; pressed: boolean }

const t2 = (ms: number | null) => ms ? new Date(ms).toLocaleTimeString('en-GB', { hour12: false }) + '.' + String(Math.floor((ms % 1000) / 100)) : '—';
const card = (n: number) => `#${String(n || '').padStart(2, '0')}`;
const Num = ({ n }: { n: number }) => <b className="lk-num" dir="ltr">{LET(n)}{n}</b>;
const needTxt = (r: NearRow) => r.left === 0 ? null : <>{r.left === 1 ? 'ينتظر ' : 'ينتظر رقمين من '}{r.need.map((n, i) => <span key={n}>{i ? (r.left === 1 ? ' أو ' : '، ') : ''}<Num n={n} /></span>)}</>;

/** قريبون من الفوز: ثلاث مجموعات مرتّبة، وزرّ ترضية اختياريّ لكلّ صفّ */
export function NearList({ near, winners, onGift, max = 8 }: { near: NearRow[]; winners?: Set<number>; onGift?: (r: NearRow) => void; max?: number }) {
  const list = near.filter(r => !winners?.has(r.playerId));
  const groups: [string, string, NearRow[]][] = [
    ['اكتملت ورقته', 'done', list.filter(r => r.left === 0)],
    ['ينقصه رقم واحد', 'one', list.filter(r => r.left === 1)],
    ['ينقصه رقمان', 'two', list.filter(r => r.left === 2)],
  ];
  if (!list.length) return <p className="lk-hint">لا أحد قريباً من الفوز بعد.</p>;
  return <div className="lk-near">
    <div className="lk-stats">{groups.map(([t, k, g]) => <div key={k} className={`lk-stat ${k} ${g.length ? 'on' : ''}`}><b>{AR(g.length)}</b><small>{t}</small></div>)}</div>
    {groups.map(([t, k, g]) => g.length ? <div key={k} className="lk-ngrp">
      <h4 className={k}>{t}{k === 'done' ? <span> — {g.some(r => !r.pressed) ? 'بعضهم لم يضغط بعد' : 'ضغطوا'}</span> : null}</h4>
      {g.slice(0, max).map(r => <div key={r.playerId} className={`lk-row ${k === 'done' && !r.pressed ? 'warn' : ''}`}>
        <span className="n">{card(r.cardNo)}</span>
        <span className="t">{r.name} <span className="ltr">…{r.tail}</span><small>{k === 'done' ? (r.pressed ? 'ضغط «بينجو!»' : 'اكتملت بالأرقام الظاهرة ولم يضغط') : needTxt(r)}</small></span>
        {onGift && <button type="button" className="lk-btn line sm" onClick={() => onGift(r)}>🎁 ترضية</button>}
      </div>)}
      {g.length > max && <p className="lk-hint">و{AR(g.length - max)} غيرهم.</p>}
    </div> : null)}
  </div>;
}

/** قرار الليدر في الضغطات المتقاربة */
export function TieDecision({ race, tieMs, prizeTitle, busy, act }: {
  race: any[]; tieMs: number; prizeTitle: string | null; busy: boolean; act: (a: string, x?: any) => Promise<boolean>;
}) {
  const first = race[0];
  const [mode, setMode] = useState<'ask' | 'many'>('ask');
  const [sel, setSel] = useState<number[]>(() => race.filter(c => c.pressAt - first.pressAt <= tieMs).map(c => c.id));
  const toggle = (id: number) => setSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]);
  const n = sel.length;
  return <>
    <section className="lk-sec gold"><h3>ضغطات صحيحة متقاربة<span className="as">{AR(race.length)}</span></h3>
      {race.map((c, i) => {
        const d = (c.pressAt - first.pressAt) / 1000;
        const on = sel.includes(c.id);
        return <label key={c.id} className={`lk-row ${i === 0 ? 'ok' : ''} ${mode === 'many' ? 'pick' : ''}`}>
          {mode === 'many' ? <input type="checkbox" checked={on} onChange={() => toggle(c.id)} aria-label={`ضمّ ${c.name}`} /> : <span className="n">{AR(i + 1)}</span>}
          <span className="t">{c.name} <span className="ltr">…{c.tail}</span><small>ورقة <span className="ltr">{card(c.cardNo)}</span> · ضغط {t2(c.pressAt)} · وصل {t2(c.arrivedAt)}</small></span>
          <span className="r">{i === 0 ? 'الأسرع' : <>بعده بـ <span className="ltr">{d.toFixed(2)}</span> ث</>}</span>
        </label>;
      })}
      <p className="lk-hint">بين الأولى والثانية {race[1] ? ((race[1].pressAt - first.pressAt) / 1000).toFixed(2) : '0'} ث، وهذا أقلّ من {(tieMs / 1000).toFixed(1)} ث. السحب متوقّف حتّى تقرّر، والشاشة تقول «الليدر يحسم».</p>
    </section>
    {mode === 'ask' ? <div className="lk-decide">
      <button type="button" className="lk-btn gold big" disabled={busy} onClick={() => act('decide', { mode: 'first' })}>
        اعتمد الأوّل فقط<small>{first.name} يأخذ {prizeTitle || 'الفوز'}</small></button>
      <button type="button" className="lk-btn line big" disabled={busy} onClick={() => setMode('many')}>
        أكثر من فائز<small>تختار من يدخل، ثمّ تقاسم أو قرعة</small></button>
    </div> : <div className="lk-decide">
      <p className="lk-hint">حدّد الفائزين ({AR(n)} الآن)، ثمّ اختر:</p>
      <button type="button" className="lk-btn gold big" disabled={busy || n < 2} onClick={() => act('decide', { mode: 'shared', claimIds: sel })}>
        تقاسم الجائزة بين {AR(n)}<small>{prizeTitle ? `لكلٍّ قسيمة: ${prizeTitle} (مقسومة على ${n})` : 'كلّهم فائزون'}</small></button>
      <button type="button" className="lk-btn line big" disabled={busy || n < 2} onClick={() => act('decide', { mode: 'draw', claimIds: sel })}>
        سحب عشوائيّ بين {AR(n)}<small>يخرج اسم واحد يأخذ الجائزة كاملة، والشاشة تعرض القرعة</small></button>
      <button type="button" className="lk-btn sm" disabled={busy} onClick={() => setMode('ask')}>رجوع</button>
    </div>}
  </>;
}

/** جائزة ترضية من الليدر */
export function Consolation({ players, near, prizes, given, preset, busy, act, winners }: {
  players: any[]; near: NearRow[]; prizes: { id: number; kind: string; title: string }[]; given: any[]; preset: number | null; busy: boolean;
  act: (a: string, x?: any) => Promise<boolean>; winners: Set<number>;
}) {
  const [pid, setPid] = useState<number | null>(preset);
  const [prize, setPrize] = useState<string>(prizes[0] ? String(prizes[0].id) : 'text');
  const [text, setText] = useState('');
  const [last, setLast] = useState<number | null>(preset);
  if (preset !== last) { setLast(preset); setPid(preset); }
  const nearIds = new Set(near.map(r => r.playerId));
  const opts = [...near.filter(r => !winners.has(r.playerId)).map(r => ({ id: r.playerId, label: `${r.name} …${r.tail} — ${r.left === 0 ? 'اكتملت' : r.left === 1 ? 'ينقصه رقم' : 'ينقصه رقمان'}` })),
    ...players.filter(p => !nearIds.has(p.playerId) && !winners.has(p.playerId)).map(p => ({ id: p.playerId, label: `${p.name} …${p.tail}` }))];
  const ok = pid != null && (prize !== 'text' || text.trim().length > 1);
  const give = async () => {
    if (!ok) return;
    const done = await act('console', prize === 'text' ? { playerId: pid, prizeText: text.trim() } : { playerId: pid, prizeId: Number(prize) });
    if (done) { setPid(null); setText(''); }
  };
  return <section className="lk-sec"><h3>🎁 جائزة ترضية<span className="as">قسيمة في حسابه فوراً</span></h3>
    <label className="lk-field"><span>اللاعب</span>
      <select value={pid ?? ''} onChange={e => setPid(e.target.value ? Number(e.target.value) : null)}>
        <option value="">— اختر —</option>{opts.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
    <label className="lk-field"><span>الجائزة</span>
      <select value={prize} onChange={e => setPrize(e.target.value)}>
        {prizes.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}<option value="text">اكتبها بنفسك…</option></select></label>
    {prize === 'text' && <input className="lk-input" value={text} maxLength={120} placeholder="مثال: مشروب مجّانيّ" onChange={e => setText(e.target.value)} aria-label="نصّ الجائزة" />}
    <button type="button" className="lk-btn gold" disabled={busy || !ok} onClick={give}>امنح جائزة الترضية</button>
    {given.length > 0 && <div className="lk-given">{given.map((w: any) => <div key={`${w.stage}-${w.playerId}`} className="lk-row ok">
      <span className="t">{w.name} <span className="ltr">…{w.tail}</span><small>{w.prize?.title}</small></span><span className="r" dir="ltr">{w.code || '—'}</span></div>)}</div>}
  </section>;
}

// ══ ليالي البنجو والمراحل من جوّال الليدر (قرار المالك 2026-12-01) ══
// • الليدر يجعل فعاليّةً «ليلة بنجو» (الحجوزات كما هي، والحاجز يدخل مباشرةً) أو يرجعها مافيا قبل فتح الأبواب.
// • المراحل: المطلوب للفوز والجائزة والاسم وورقة جديدة، ويضيف مراحل. ما بدأ منها مقفل (والخادم يحفظه).

const when = (ms: number | null) => {
  if (!ms) return '';
  const d = new Date(ms);
  const day = d.toLocaleDateString('ar-JO', { weekday: 'long', timeZone: 'Asia/Amman' });
  const t = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Amman' });
  return `${day} ${AR(t)}`;
};

/** ليالي اليوم والأيّام القريبة: نوع كلّ فعاليّة، وتحويلها إلى بنجو، وفتح لعبتها */
export function NightsPicker({ onOpen }: { onOpen: (gameId: number) => void }) {
  const [list, setList] = useState<any[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [ask, setAsk] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const load = () => api('/host/nights', { as: 'staff' }).then((r: any) => setList(r.nights || [])).catch((e: any) => setMsg(e?.message || 'تعذّر'));
  useEffect(() => { load(); }, []);
  const make = async (id: number, kind: 'bingo' | 'mafia') => {
    setBusy(id); setMsg('');
    try {
      const r: any = await api('/host/night', { as: 'staff', body: { activityId: id, kind } });
      if (kind === 'bingo' && r.game?.id) onOpen(r.game.id); else await load();
    } catch (e: any) { setMsg(e?.message || 'تعذّر'); }
    setBusy(null); setAsk(null);
  };
  return <section className="lk-sec"><h3>ليالي اليوم والأيّام القريبة<span className="as">النوع والحجوزات</span></h3>
    {msg && <p className="lk-hint" role="alert">{msg}</p>}
    {!list ? <p className="lk-hint">لحظة…</p> : !list.length ? <p className="lk-hint">لا فعاليّات قريبة.</p> : list.map(n => (
      <div key={n.id} className="lk-row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <span className="t" style={{ flex: '1 1 160px' }}>{n.name}<small>{when(n.date)}{n.location ? ` — ${n.location}` : ''} — {AR(n.bookings)} حجز</small></span>
        <span className={`lk-chip ${n.kind === 'bingo' ? 'ok' : ''}`}>{n.kind === 'bingo' ? '🎱 بنجو' : 'مافيا'}</span>
        {n.kind === 'bingo' && n.gameId ? <>
          <button type="button" className="lk-btn gold sm" onClick={() => onOpen(n.gameId)}>افتح اللعبة</button>
          {n.gameStatus === 'setup' && (ask === n.id
            ? <button type="button" className="lk-btn red sm" disabled={busy === n.id} onClick={() => make(n.id, 'mafia')}>متأكّد؟ رجّعها مافيا</button>
            : <button type="button" className="lk-btn sm" onClick={() => setAsk(n.id)}>رجّعها مافيا</button>)}
        </> : <button type="button" className="lk-btn line sm" disabled={busy === n.id} onClick={() => make(n.id, 'bingo')}>
          {busy === n.id ? 'لحظة…' : n.kind === 'bingo' ? 'جهّز لعبة البنجو' : 'اجعلها ليلة بنجو'}</button>}
      </div>))}
    <p className="lk-hint">ليلة البنجو تُحجز مثل المافيا، والحجوزات تبقى كما هي. الحاجز يدخل اللعبة مباشرةً من رئيسيّته، ومن لم يحجز يدخل برمز القاعة.</p>
  </section>;
}

type EStage = { pattern: string; label: string; newCard: boolean; prizeId: number | null; prizeText: string; pm: 'none' | 'cat' | 'text' };

/** محرّر المراحل والجوائز: ما لُعب والجارية مقفلة، والباقي يُعدَّل ويُحذف ويُرتَّب، وتُضاف مراحل */
export function StageEditor({ gameId, status, stageIdx, prizes, onClose }: {
  gameId: number; status: string; stageIdx: number; prizes: { id: number; kind: string; title: string }[]; onClose: () => void;
}) {
  const [st, setSt] = useState<EStage[] | null>(null);
  const [pats, setPats] = useState<{ id: string; label: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    Promise.all([api(`/admin/games/${gameId}`, { as: 'staff' }), api('/admin/meta', { as: 'staff' })]).then(([d, m]: any[]) => {
      setPats(m.patterns || []);
      // الاسم الظاهر يُرجعه الخادم باسم النمط إن لم يُكتب: لا نحفظه اسماً ثابتاً كي يتبع النمط إن تغيّر
      setSt((d.game?.stages || []).map((x: any) => ({ pattern: x.pattern, label: x.label && x.label !== x.patternLabel ? x.label : '', newCard: !!x.newCard, prizeId: x.prizeId ?? null, prizeText: x.prizeText || '',
        pm: x.prizeId ? 'cat' : x.prizeText ? 'text' : 'none' })));
    }).catch((e: any) => setMsg(e?.message || 'تعذّر'));
  }, [gameId]);
  const locked = (i: number) => status !== 'setup' && i <= stageIdx;
  const firstFree = status === 'setup' ? 0 : stageIdx + 1;
  const upd = (i: number, p: Partial<EStage>) => setSt(a => a!.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const move = (i: number, d: number) => setSt(a => { const b = [...a!]; const j = i + d; if (j < firstFree || j >= b.length) return b; [b[i], b[j]] = [b[j], b[i]]; return b; });
  const patLabel = (p: string) => pats.find(x => x.id === p)?.label || p;
  const prizeOf = (x: EStage) => x.pm === 'cat' ? prizes.find(p => p.id === x.prizeId)?.title || 'جائزة' : x.pm === 'text' ? x.prizeText || 'بلا جائزة' : 'بلا جائزة';
  const save = async () => {
    if (!st) return;
    const bad = st.findIndex((x, i) => !locked(i) && x.pm === 'text' && x.prizeText.trim().length < 2);
    if (bad >= 0) { setMsg(`اكتب جائزة المرحلة ${AR(bad + 1)} أو اختر «بلا جائزة»`); return; }
    setBusy(true); setMsg('');
    try {
      await api('/host/stages', { as: 'staff', method: 'PUT', body: { gameId, stages: st.map(x => ({ pattern: x.pattern, label: x.label.trim(), newCard: x.newCard,
        prizeId: x.pm === 'cat' ? x.prizeId : null, prizeText: x.pm === 'text' ? x.prizeText.trim() : '' })) } });
      onClose();
    } catch (e: any) { setMsg(e?.message || 'تعذّر الحفظ'); }
    setBusy(false);
  };
  if (!st) return <p className="lk-hint">{msg || 'لحظة…'}</p>;
  return <>
    {st.map((x, i) => locked(i) ? (
      <div key={i} className="lk-row ok"><span className="n">{AR(i + 1)}</span>
        <span className="t">{x.label || patLabel(x.pattern)}<small>{i < stageIdx ? 'لُعبت' : 'جارية'}، مقفلة — {prizeOf(x)}</small></span></div>
    ) : (
      <section key={i} className="lk-sec" style={{ gap: 8 }}>
        <h3>المرحلة {AR(i + 1)}<span className="as" style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="lk-btn sm" disabled={i <= firstFree} onClick={() => move(i, -1)} aria-label="أعلى">↑</button>
          <button type="button" className="lk-btn sm" disabled={i >= st.length - 1} onClick={() => move(i, 1)} aria-label="أسفل">↓</button>
          <button type="button" className="lk-btn red sm" disabled={st.length <= 1} onClick={() => setSt(a => a!.filter((_, k) => k !== i))}>حذف</button></span></h3>
        <label className="lk-field"><span>المطلوب</span>
          <select value={x.pattern} onChange={e => upd(i, { pattern: e.target.value })}>{pats.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
        <label className="lk-field"><span>الجائزة</span>
          <select value={x.pm === 'cat' ? String(x.prizeId) : x.pm} onChange={e => { const v = e.target.value; upd(i, v === 'none' || v === 'text' ? { pm: v as 'none' | 'text' } : { pm: 'cat', prizeId: Number(v) }); }}>
            <option value="none">بلا جائزة</option>{prizes.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}<option value="text">اكتبها بنفسك…</option></select></label>
        {x.pm === 'text' && <input className="lk-input" value={x.prizeText} maxLength={120} placeholder="مثال: مشروب مجّانيّ" aria-label={`جائزة المرحلة ${i + 1}`} onChange={e => upd(i, { prizeText: e.target.value })} />}
        <label className="lk-field"><span>الاسم</span>
          <input className="lk-input" value={x.label} maxLength={60} placeholder={patLabel(x.pattern)} aria-label={`اسم المرحلة ${i + 1}`} onChange={e => upd(i, { label: e.target.value })} /></label>
        {i > 0 && <label className="lk-field" style={{ cursor: 'pointer' }}><input type="checkbox" checked={x.newCard} onChange={e => upd(i, { newCard: e.target.checked })} style={{ width: 20, height: 20, accentColor: '#C5A059' }} />
          <b style={{ fontWeight: 500 }}>{x.newCard ? 'ورقة جديدة للجميع والسحب من الصفر' : 'تكمل بالأوراق والأرقام نفسها'}</b></label>}
      </section>))}
    <button type="button" className="lk-btn line" disabled={st.length >= 20} onClick={() => setSt(a => [...a!, { pattern: 'full', label: '', newCard: false, prizeId: null, prizeText: '', pm: 'none' }])}>+ أضف مرحلة</button>
    {msg && <p className="lk-hint" role="alert" style={{ color: '#f2a6a9' }}>{msg}</p>}
    <button type="button" className="lk-btn gold big" disabled={busy} onClick={save}>{busy ? 'يحفظ…' : 'احفظ المراحل والجوائز'}<small>تظهر على الشاشات فوراً</small></button>
    {status !== 'setup' && <p className="lk-hint">المراحل التي لُعبت والجارية الآن لا تتغيّر. المرحلة تُقفل لحظة تنتقل إليها بـ«أكمل».</p>}
  </>;
}
