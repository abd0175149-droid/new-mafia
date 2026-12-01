'use client';
// 📱 الفقرة على جوّال اللاعب — ورقة من تحت فوق ورقة البنجو (العلامات تبقى محفوظة تحتها).
// من التطبيق: ٤ خيارات وأسرع جواب صح بلحظة الضغط · بصوت عالي: «جاوب بصوت عالي» · الكاريوكي: تقييم ١–٥ · الفائز: قسيمته.
import { useEffect, useRef, useState } from 'react';
import { serverNow } from '../bingo/bingo-client';
import { AR, LETTERS, TYPE_LABEL, fq, secsLeft, type Interlude } from './fakarat-client';
import './fakarat-player.css';

interface Me { runId: number | null; answered?: boolean; choice?: number | null; ms?: number | null; correct?: boolean | null; stars?: number | null; won?: boolean; singer?: boolean; voucher?: { code: string; title: string } | null }

export default function FakaratPlayer({ iv, gameId, now }: { iv: Interlude; gameId: number; now: number }) {
  const [me, setMe] = useState<Me | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [hide, setHide] = useState(false);
  const pressRef = useRef<number | null>(null);
  const key = `${iv.id}:${iv.stage}`;
  useEffect(() => { setHide(false); }, [iv.id]);
  useEffect(() => {
    let alive = true;
    fq<Me & { success: boolean }>(`/me?game=${gameId}`, { as: 'player' }).then(r => { if (alive) setMe(r); }).catch(() => {});
    return () => { alive = false; };
  }, [key, gameId]);

  const title = TYPE_LABEL[iv.type];
  const opts = iv.item.options;
  const canAnswer = iv.stage === 'live' && iv.mode === 'app' && !!opts && !me?.answered && (!iv.t0 || now >= iv.t0) && secsLeft(iv, now) > 0;
  async function pick(i: number) {
    if (!canAnswer || busy) return;
    const pressAt = pressRef.current ?? serverNow(); pressRef.current = null;
    setBusy(true); setMsg('');
    setMe(m => ({ ...(m || { runId: iv.id }), answered: true, choice: i }));
    try { const r = await fq<{ ms: number }>('/answer', { body: { runId: iv.id, choice: i, pressAt }, as: 'player' }); setMe(m => ({ ...(m as Me), ms: r.ms })); }
    catch (e: any) { setMsg(e.message || 'ما وصل جوابك'); }
    finally { setBusy(false); }
  }
  async function rate(n: number) {
    setMe(m => ({ ...(m || { runId: iv.id }), stars: n }));
    try { await fq('/rate', { body: { runId: iv.id, stars: n }, as: 'player' }); } catch (e: any) { setMsg(e.message || 'ما وصل تقييمك'); }
  }

  if (hide) return <button type="button" className="fq-mini" onClick={() => setHide(false)}>🎤 {title}</button>;
  const rev = ['reveal', 'winner', 'prize'].includes(iv.stage);
  return <div className="fq-sheet" role="dialog" aria-live="polite">
    <button type="button" className="fq-x" aria-label="صغّر الفقرة" onClick={() => setHide(true)}>⌄</button>
    <div className="fq-k">فقرة بين الأرقام</div>
    <h3 className="fq-h">{title}</h3>

    {(iv.stage === 'title' || iv.stage === 'spun') && <p className="fq-p">{
      iv.type === 'karaoke' ? (iv.stage === 'spun' ? (me?.singer ? 'إنت طلعت بالقرعة! اطلع عالمسرح 🎤' : `على المسرح: ${iv.people[0]}`) : 'القرعة على مين يغنّي…')
        : iv.type === 'duel' ? (iv.stage === 'spun' ? (me?.singer ? 'إنت بالمبارزة! اطلع عالمسرح' : iv.people.join(' ضد ')) : 'القرعة على المبارزين…')
          : iv.mode === 'app' ? 'استعدّ… الخيارات رح تطلع هون، والأسرع بالجواب الصح بيفوز' : 'استعدّ… الجواب بصوت عالي 🎤'}</p>}

    {iv.stage === 'live' && iv.mode === 'app' && opts && <>
      {iv.type === 'quiz' && <p className="fq-q">{iv.item.text}</p>}
      {iv.type === 'emoji' && <p className="fq-q">شو بتعني الرموز على الشاشة؟</p>}
      {(iv.type === 'rev' || iv.type === 'intro') && <p className="fq-q">شو الأغنية اللي عم تسمعها؟</p>}
      <div className="fq-opts">{opts.map((o, i) => <button key={i} type="button" className={me?.choice === i ? 'sel' : ''} disabled={!canAnswer || busy}
        onPointerDown={() => { pressRef.current = serverNow(); }} onClick={() => pick(i)}><i>{LETTERS[i]}</i>{o}</button>)}</div>
      <p className="fq-s">{me?.answered ? (me.ms != null ? `جاوبت بعد ${AR((me.ms / 1000).toFixed(1))} ث. استنّى الكشف.` : 'جاوبت. استنّى الكشف.')
        : iv.t0 && now < iv.t0 ? 'ثواني وبتبلّش…' : `باقي ${AR(secsLeft(iv, now))} ث`}</p>
    </>}
    {iv.stage === 'live' && iv.mode === 'aloud' && !['karaoke', 'duel'].includes(iv.type) && <p className="fq-p">جاوب بصوت عالي 🎤<br /><small>المقدّم بيحكم مين جاوب صح أول.</small></p>}
    {iv.stage === 'live' && iv.type === 'karaoke' && <p className="fq-p">{me?.singer ? 'غنّي! الكلمات على الشاشة 🎤' : `${iv.people[0]} عم يغنّي «${iv.item.title}» 🎤`}<br /><small>بعد ما يخلص بتقيّمه من هون.</small></p>}
    {iv.stage === 'live' && iv.type === 'duel' && <p className="fq-p">{iv.people[0]} {AR(iv.score[0])} – {AR(iv.score[1])} {iv.people[1]}<br /><small>المبارزة على المسرح، شوف الشاشة.</small></p>}

    {iv.stage === 'rating' && (me?.singer ? <p className="fq-p">القاعة عم تقيّمك… ⭐</p> : <>
      <p className="fq-p">قيّم أداء {iv.people[0]}</p>
      <div className="fq-stars">{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" className={(me?.stars || 0) >= n ? 'on' : ''} onClick={() => rate(n)} aria-label={`${n} نجوم`}>★</button>)}</div>
      <p className="fq-s">{me?.stars ? `قيّمت ${AR(me.stars)} من ٥. بتقدر تغيّر لحد ما يسكّر التقييم.` : 'اضغط على النجوم'}</p></>)}

    {rev && iv.stage === 'reveal' && <>
      {opts && iv.mode === 'app' ? <div className="fq-opts">{opts.map((o, i) => <button key={i} type="button" disabled
        className={i === iv.item.answerIdx ? 'right' : me?.choice === i ? 'wrong' : ''}><i>{LETTERS[i]}</i>{o}</button>)}</div>
        : (iv.item.answer || iv.item.title) && <p className="fq-q">{iv.item.answer || iv.item.title}</p>}
      <p className="fq-p">{iv.mode === 'app' && opts ? (me?.answered ? (me.correct ? 'جوابك صح ✓ — نشوف مين الأسرع' : 'جوابك غلط') : 'ما جاوبت') : 'المقدّم عم يختار الفائز'}</p></>}

    {(iv.stage === 'winner' || iv.stage === 'prize') && (me?.won ? <>
      <p className="fq-p big">مبروك! إنت الفائز 🎉</p>
      {me.voucher ? <div className="fq-v"><div className="t"><span>هدية من البار</span><span>مرّة وحدة</span></div>
        <div className="b"><b>{me.voucher.title}</b><div className="c">{me.voucher.code}</div><small>ورجيها للكاشير. موجودة كمان بقسائمك.</small></div></div>
        : <p className="fq-s">المقدّم عم يختار هديتك…</p>}</> : <p className="fq-p">الفائز: {iv.winner}{iv.prize ? ` · ${iv.prize}` : ''}</p>)}
    {msg && <p className="fq-err">{msg}</p>}
  </div>;
}
