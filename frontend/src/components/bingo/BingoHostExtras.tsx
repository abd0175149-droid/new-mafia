'use client';
// 🎛️ أدوات الليدر الإضافيّة (قرار المالك 2026-11-30):
// • «قريبون من الفوز»: من ينقصه رقم أو رقمان، ومن اكتملت ورقته ولم يضغط — بالأرقام الظاهرة، للّيدر وحده.
// • «ضغطات متقاربة»: الأوّل وحده، أو أكثر من فائز ← تقاسم الجائزة أو قرعة بينهم.
// • «جائزة ترضية»: يمنحها الليدر لمن يختار بعد إعلان الفائز.
import { useState } from 'react';
import { AR, LET } from './bingo-client';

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
