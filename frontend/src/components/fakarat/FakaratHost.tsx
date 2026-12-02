'use client';
// 🎛️ الفقرات على جوّال الليدر — فوق لوحة البنجو. قبل الفقرة: النوع والبند والطريقة (من التطبيق / بصوت عالي) وإظهار الخيارات على الشاشة.
// أثناءها: الجواب له وحده، والبدء والكشف، والفائز (اقتراح الأسرع، أو بحث بالاسم أو رقم الورقة بين الحضور)، وهدية البار، ثمّ الرجوع للسحب.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { serverNow } from '../bingo/bingo-client';
import { AR, LETTERS, OPT_TYPES, TYPE_LABEL, fq, type FqType } from './fakarat-client';

type HV = any;
const norm = (t: string) => String(t || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const toLat = (t: string) => String(t || '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export default function FakaratHost({ gameId, onClose }: { gameId: number; onClose: () => void }) {
  const [v, setV] = useState<HV | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [type, setType] = useState<FqType>('quiz');
  const [pick, setPick] = useState<number | null>(null);
  const [mode, setMode] = useState<'app' | 'aloud'>('app');
  const [showOpts, setShowOpts] = useState(true);
  const [q, setQ] = useState('');
  const [win, setWin] = useState('');
  const [gift, setGift] = useState('');
  const [, tick] = useState(0);
  const autoRev = useRef<number | null>(null);

  const pull = useCallback(async () => {
    try { const r = await fq<HV>(`/host/${gameId}`, { as: 'staff' }); setV(r); setErr(''); }
    catch (e: any) { setErr(e?.message || 'الشبكة متقطّعة'); }
  }, [gameId]);
  useEffect(() => { pull(); const h = setInterval(pull, 900); const t = setInterval(() => tick(x => x + 1), 250); return () => { clearInterval(h); clearInterval(t); }; }, [pull]);
  useEffect(() => { if (v?.config?.types?.length && !v.config.types.includes(type)) setType(v.config.types[0]); }, [v?.config?.types, type]);

  const act = async (action: string, extra: any = {}) => {
    if (busy) return; setBusy(true); setErr('');
    try { const r = await fq<HV>(`/host/${gameId}/action`, { body: { action, ...extra }, as: 'staff' }); setV(r.state); if (action === 'close') { setWin(''); setGift(''); setPick(null); onClose(); } }
    catch (e: any) { setErr(e?.message || 'تعذّر'); }
    setBusy(false);
  };

  const run = v?.run;
  const now = serverNow();
  const left = run?.t0 ? Math.max(0, Math.ceil((v.liveSec || 15) - (now - run.t0) / 1000)) : null;
  // الكشف وحده لما يخلص وقت الجواب من التطبيق (مرّة وحدة لكلّ فقرة)
  useEffect(() => {
    if (run && run.stage === 'live' && run.mode === 'app' && run.item?.options && left === 0 && autoRev.current !== run.id) { autoRev.current = run.id; act('reveal'); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.id, run?.stage, left]);

  const items: any[] = useMemo(() => {
    if (!v) return [];
    const list: any[] = (v.items?.[type] || []);
    const nq = norm(q);
    return list.filter(x => !nq || norm(x.text || x.title || x.clue || x.answer || '').includes(nq) || norm(x.answer || '').includes(nq) || norm(x.artist || '').includes(nq))
      .sort((a, b) => Number(a.usedHere) - Number(b.usedHere) || (a.usedCount || 0) - (b.usedCount || 0));
  }, [v, type, q]);
  const sel = items.find(x => x.id === pick) || items.find(x => !x.usedHere) || items[0];
  const noOpts = (type === 'quiz' && sel && !sel.hasChoices);
  const effMode = noOpts || type === 'complete' || type === 'duel' ? 'aloud' : mode;

  const players: any[] = v?.players || [];
  const found = useMemo(() => {
    const s = norm(toLat(win.trim()));
    if (!s) return players.slice(0, 10);
    return players.filter(p => norm(p.name).includes(s) || String(p.cards || '').split('،').some((c: string) => c === s || c.includes(s))).slice(0, 14);
  }, [players, win]);

  const S = (title: string, body: React.ReactNode, tone = '') => <section className={`lk-sec ${tone}`}>{title && <h3>{title}</h3>}{body}</section>;
  const label = (t: FqType) => TYPE_LABEL[t];

  let body: React.ReactNode;
  if (!v) body = <p className="lk-hint">{err || 'لحظة…'}</p>;
  else if (!run) {
    // إعداد الليلة هو المرجع: قائمة فاضية = «بدون فقرات» (مش «الكلّ») — الإعداد غير المحفوظ بيرجع كلّ الأنواع من الخادم
    const types: FqType[] = Array.isArray(v.config?.types) ? v.config.types : ['quiz', 'rev', 'intro', 'karaoke', 'complete', 'duel', 'emoji'];
    if (!types.length) body = <p className="lk-hint">ما في فقرات مفعّلة لهالليلة (من إعداد اللعبة أو قالبها).</p>;
    else body = <>
      {S('نوع الفقرة', <div className="lk-chips">{types.map(t => <button key={t} type="button" className={`lk-chip ${type === t ? 'on' : ''}`} onClick={() => { setType(t); setPick(null); setQ(''); }}>{label(t)} <small>({AR((v.items?.[t] || []).length)})</small></button>)}</div>)}
      {type !== 'complete' && type !== 'duel' && S(type === 'karaoke' ? 'التقييم' : 'طريقة الجواب', <>
        <div className="lk-seg" role="radiogroup">
          <button type="button" className={effMode === 'app' ? 'on' : ''} disabled={!!noOpts} onClick={() => setMode('app')}>{type === 'karaoke' ? 'القاعة تقيّم' : 'من التطبيق'}<small>{type === 'karaoke' ? 'نجوم من الجوالات' : 'الأسرع بالجواب الصح'}</small></button>
          <button type="button" className={effMode === 'aloud' ? 'on' : ''} onClick={() => setMode('aloud')}>{type === 'karaoke' ? 'المقدّم بيقرّر' : 'بصوت عالي'}<small>{type === 'karaoke' ? 'بدون تقييم' : 'إنت بتختار الفائز'}</small></button>
        </div>
        {noOpts && <p className="lk-hint">هاد السؤال بدون خيارات، فجوابه بصوت عالي بس.</p>}</>)}
      {OPT_TYPES.includes(type) && (effMode === 'aloud' || type === 'duel') && !noOpts && S('الخيارات على الشاشة', <div className="lk-seg" role="radiogroup">
        <button type="button" className={showOpts ? 'on' : ''} onClick={() => setShowOpts(true)}>ظاهرة<small>الأربع خيارات</small></button>
        <button type="button" className={!showOpts ? 'on' : ''} onClick={() => setShowOpts(false)}>مخفية<small>السؤال لحاله</small></button></div>)}
      <button type="button" className="lk-btn gold" disabled={busy || (!sel && type !== 'duel')}
        onClick={() => act('open', { type, itemId: type === 'duel' ? null : sel?.id, mode: effMode, showOpts })}>ابدأ الفقرة{sel && type !== 'duel' ? `: ${String(sel.text || sel.title || sel.clue).slice(0, 40)}` : ''}</button>
      {type !== 'duel' && S(`اختار · ${AR(items.length)}`, <>
        <input className="lk-input" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث بالسؤال أو الأغنية…" aria-label="بحث بالبنود" />
        <div className="lk-list">{items.slice(0, 40).map(x => <button key={x.id} type="button" className={`lk-row ${sel?.id === x.id ? 'on' : ''} ${x.usedHere ? 'dim' : ''}`} onClick={() => setPick(x.id)}>
          <span className="t">{x.text || x.title || x.clue}<small>{type === 'quiz' ? `${x.cat || 'بدون تصنيف'} · ${x.hasChoices ? 'بخيارات' : 'بدون خيارات'} · الجواب: ${x.answer}`
            : type === 'emoji' ? `${x.kind} · ${x.answer}` : x.artist}{x.usedHere ? ' · انعرضت الليلة' : ''}</small></span></button>)}
          {!items.length && <p className="lk-hint">ما في بنود لهالنوع بإعداد الليلة. ضيف من «بنك الفقرات» بلوحة التحكّم.</p>}</div>
        {items.length > 1 && <button type="button" className="lk-btn line" onClick={() => { const pool = items.filter(x => !x.usedHere); const p = (pool.length ? pool : items)[Math.floor(Math.random() * (pool.length || items.length))]; setPick(p.id); }}>اقترح بند عشوائي</button>}</>)}
      {!!v.history?.length && S('فقرات الليلة', <div className="lk-list">{v.history.map((h: any) => <div key={h.id} className="lk-row"><span className="t">{label(h.type)} · {String(h.title).slice(0, 50)}<small>{h.winner ? `فاز ${h.winner}${h.prize ? ` · ${h.prize}` : ''}` : 'بدون فائز'}</small></span></div>)}</div>)}
    </>;
  } else {
    const it = run.item || {};
    const answer = run.type === 'duel' ? (run.dq?.[run.dqi]?.answer ?? '—') : (it.answer || it.title || '—');
    const ansRows: any[] = run.answers || [];
    body = <>
      <div className="lk-chips"><span className="lk-chip on">{label(run.type)}</span><span className="lk-chip">{run.mode === 'app' ? (run.type === 'karaoke' ? 'تقييم من التطبيق' : 'جواب من التطبيق') : 'بصوت عالي'}</span>
        {OPT_TYPES.includes(run.type) && <span className="lk-chip">{run.showOpts ? 'الخيارات ظاهرة' : 'بدون خيارات على الشاشة'}</span>}</div>
      {S('الجواب (إلك بس)', <><div className="lk-kv"><span>{run.type === 'quiz' ? String(it.text).slice(0, 80) : run.type === 'emoji' ? it.clue : run.type === 'duel' ? (run.dq?.[run.dqi]?.text || 'خلصت الأسئلة') : it.artist}</span><b>{answer}</b></div>
        {it.reveal && <p className="lk-hint">بعد الكشف: {it.reveal}</p>}
        {run.type === 'karaoke' && <p className="lk-hint">الموسيقى والكلمات بيشتغلوا لحالهم: الكلمات على الشاشة، والموسيقى من مصدر الصوت اللي اخترته (🔊 فوق).</p>}
        {run.type === 'complete' && <p className="lk-hint">الأغنية بتوقف لحالها قبل اللازمة، وبتكمّل لمّا تعلن الفائز.</p>}
        {['rev', 'intro'].includes(run.type) && <p className="lk-hint">الأغنية الأصليّة بتشتغل لمّا تعلن الفائز، مش لمّا يخلص الوقت.</p>}</>, 'gold')}

      {run.stage === 'title' && (run.type === 'karaoke' || run.type === 'duel'
        ? <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act('spin')}>{run.type === 'karaoke' ? 'اختار متطوّع بالقرعة' : 'اختار اثنين بالقرعة'}</button>
        : <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act('live')}>ابدأ</button>)}
      {run.stage === 'spun' && <><div className="lk-kv"><span>طلع بالقرعة</span><b>{(run.people || []).map((p: any) => p.name).join(' ضد ')}</b></div>
        <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act('live')}>{run.type === 'karaoke' ? 'ابدأ الغنا' : 'ابدأ المبارزة'}</button>
        <button type="button" className="lk-btn line" disabled={busy} onClick={() => act('spin')}>قرعة ثانية</button></>}

      {run.stage === 'live' && run.type === 'duel' && <>
        <div className="lk-stats"><div className="lk-stat on"><b>{AR(run.score?.[0] || 0)}</b><small>{run.people?.[0]?.name}</small></div><div className="lk-stat on"><b>{AR(run.score?.[1] || 0)}</b><small>{run.people?.[1]?.name}</small></div></div>
        <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act('point', { i: 0 })}>نقطة لـ{run.people?.[0]?.name}</button>
        <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act('point', { i: 1 })}>نقطة لـ{run.people?.[1]?.name}</button>
        <button type="button" className="lk-btn line" disabled={busy} onClick={() => act('next')}>السؤال الجاي</button></>}
      {run.stage === 'live' && run.type === 'karaoke' && <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act(run.mode === 'app' ? 'rateopen' : 'reveal')}>{run.mode === 'app' ? 'خلص الغنا: افتح التقييم' : 'خلص الغنا'}</button>}
      {run.stage === 'live' && !['duel', 'karaoke'].includes(run.type) && <>
        {run.mode === 'app' && it.options && <div className="lk-big"><b>{left != null ? AR(left) : '…'}</b><small>{AR(ansRows.length)} جاوبوا</small></div>}
        <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act('reveal')}>اكشف الجواب</button></>}
      {run.stage === 'rating' && <><div className="lk-big"><b>★ {AR(((run.ratings || []).reduce((a: number, b: number) => a + b, 0) / Math.max(1, (run.ratings || []).length)).toFixed(1))}</b><small>{AR((run.ratings || []).length)} تقييم</small></div>
        <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act('reveal')}>سكّر التقييم</button></>}

      {run.mode === 'app' && it.options && !!ansRows.length && S('الأجوبة بالترتيب', <div className="lk-list">{ansRows.slice(0, 20).map((a: any) => <div key={a.playerId} className={`lk-row ${a.correct ? 'ok' : 'no'}`}>
        <span className="t">{a.name}<small>{LETTERS[a.choice] || ''} · {a.correct ? 'صح' : 'غلط'}</small></span><span className="r">{a.ms != null ? `${AR((a.ms / 1000).toFixed(1))} ث` : ''}</span></div>)}</div>)}

      {run.stage === 'reveal' && <>
        {run.type === 'karaoke' ? <button type="button" className="lk-btn gold" disabled={busy || !run.people?.[0]} onClick={() => act('winner', { playerId: run.people[0].playerId })}>أعطِ {run.people?.[0]?.name} الهدية</button>
          : <>{run.suggestion && <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act('winner', { playerId: run.suggestion.playerId })}>اعتمد {run.suggestion.name} · أسرع جواب صح ({AR((run.suggestion.ms / 1000).toFixed(1))} ث)</button>}
            {run.mode === 'app' && it.options && !run.suggestion && <p className="lk-hint">ما حدا جاوب صح من التطبيق.</p>}
            {S(run.mode === 'app' && it.options ? 'أو اختار غيره' : 'مين جاوب صح؟', <>
              <input className="lk-input" type="search" value={win} onChange={e => setWin(e.target.value)} placeholder={`ابحث بالاسم أو رقم الورقة (${AR(players.length)} بالقاعة)`} aria-label="بحث عن الفائز" autoComplete="off" />
              <div className="lk-chips">{found.map(p => <button key={p.playerId} type="button" className="lk-chip" disabled={busy} onClick={() => act('winner', { playerId: p.playerId })}>{p.name}{p.cards ? ` · ورقة ${AR(p.cards)}` : ''}</button>)}
                {!found.length && <span className="lk-hint">ما في حدا بهالاسم أو الرقم</span>}</div></>)}</>}
        {/* بعيد عن أسماء الحضور حتى ما ينضغط بالغلط بنصّ الليلة */}
        <button type="button" className="lk-btn line" style={{ marginTop: 22 }} disabled={busy} onClick={() => act('close')}>بدون فائز: رجوع للسحب</button></>}

      {/* 🎁 الجائزة المقترحة لهالنوع من إعداد الليلة (القالب) — ضغطة وحدة، أو اختار غيرها تحت */}
      {run.stage === 'winner' && (() => {
        const sp = (v as any).config?.prizes?.[run.type]; if (!sp) return null;
        const cat = sp.prizeId ? (v.prizes || []).find((p: any) => p.id === sp.prizeId) : null;
        const title = cat?.title || sp.prizeText; if (!title) return null;
        return <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act('prize', cat ? { prizeId: cat.id } : { prizeText: sp.prizeText })}>🎁 أعطِ {run.winner}: {title}</button>;
      })()}
      {run.stage === 'winner' && S(`الفائز: ${run.winner} · اختار الهدية من البار`, <>
        <div className="lk-chips">{(v.prizes || []).map((p: any) => <button key={p.id} type="button" className="lk-chip" disabled={busy} onClick={() => act('prize', { prizeId: p.id })}>{p.title}</button>)}</div>
        <div className="lk-row"><input className="lk-input" value={gift} onChange={e => setGift(e.target.value)} placeholder="أو اكتب الهدية (مثلاً: قهوة)" aria-label="هدية بنص حرّ" />
          <button type="button" className="lk-btn" disabled={busy || !gift.trim()} onClick={() => act('prize', { prizeText: gift.trim() })}>أعطِ</button></div></>, 'ok')}
      {run.stage === 'prize' && <><div className="lk-kv"><span>{run.winner}</span><b>{run.prize?.title}</b></div><p className="lk-hint">القسيمة وصلت لجواله، وبتنصرف من «صرف قسيمة».</p>
        <button type="button" className="lk-btn gold" disabled={busy} onClick={() => act('close')}>رجوع لأرقام البنغو</button></>}
      {run.stage !== 'prize' && run.stage !== 'reveal' && <button type="button" className="lk-btn line" disabled={busy} onClick={() => act('close')}>إلغاء الفقرة والرجوع للسحب</button>}
    </>;
  }

  return <div className="lk-sheet fq-host"><div className="bk" onClick={() => !run && onClose()} /><section role="dialog" aria-modal="true" aria-label="الفقرات">
    <div className="hd"><h4>🎤 {run ? `فقرة: ${TYPE_LABEL[run.type as FqType]}` : 'فقرة بين الأرقام'}</h4>{!run && <button type="button" className="x" aria-label="إغلاق" onClick={onClose}>✕</button>}</div>
    <div className="bd">{err && <p className="lk-hint" role="alert" style={{ color: '#f0a3a6' }}>{err}</p>}{body}</div>
  </section></div>;
}
