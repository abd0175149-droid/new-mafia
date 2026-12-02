'use client';
// 📺 الفقرة على شاشة القاعة — داخل لوحة البنجو نفسها (الرأس والشرائط تبقى، والفقرة مكان الكرة واللوحة).
// المعتمد في محاكاة «فقرات البنغو»: الخيارات تظهر حسب قرار الليدر، الجواب بعد الكشف، والكاريوكي كلماته سطر سطر.
import type { Interlude } from './fakarat-client';
import { AR, LETTERS, TYPE_LABEL, secsLeft, songSec } from './fakarat-client';

const SPIN_MS = 3200;

function Options({ iv, rev }: { iv: Interlude; rev: boolean }) {
  const o = iv.item.options; if (!o || !iv.showOpts) return null;
  return <div className="g4">{o.map((x, i) => <div key={i} className={rev && iv.item.answerIdx != null ? (i === iv.item.answerIdx ? 'right' : 'dim') : ''}><i>{LETTERS[i]}</i><span>{x}</span></div>)}</div>;
}

function Lyrics({ iv, now }: { iv: Interlude; now: number }) {
  const L = iv.item.lyrics || []; if (!L.length) return <div className="isub">🎤 غنّي مع الموسيقى</div>;
  const t = songSec(iv, now);
  let k = -1; L.forEach((l, i) => { if (l.s <= t + 0.2) k = i; });
  const win = [k - 1, k, k + 1, k + 2].filter(i => i >= 0 && i < L.length);
  if (k < 0) return <div className="lyr"><p className="nx">{L[0].t}</p><p className="cnt">{AR(Math.max(0, Math.ceil(L[0].s - t)))}</p></div>;
  return <div className="lyr">{win.map(i => <p key={i} className={i === k ? 'now' : i < k ? 'was' : 'nx'}>{L[i].t}</p>)}</div>;
}

export default function FakaratTv({ iv, now, names }: { iv: Interlude; now: number; names: string[] }) {
  const title = TYPE_LABEL[iv.type];
  const rev = ['reveal', 'winner', 'prize'].includes(iv.stage);
  const waitStart = iv.t0 && now < iv.t0;

  if (iv.stage === 'title') return <div className="ilz">
    <div className="ik">فقرة بين الأرقام</div><div className="ih">{title}</div>
    <div className="isub">{iv.type === 'karaoke' ? 'مين رح يطلع يغنّي؟' : iv.type === 'duel' ? 'اثنين على المسرح' : iv.type === 'complete' ? 'جهّزوا حالكم تكمّلوا الكلمة 🎤'
      : iv.mode === 'app' ? 'جاوبوا من جوالاتكم، والأسرع بيفوز' : 'جاوبوا بصوت عالي 🎤'}</div>
  </div>;

  if (iv.stage === 'spun') {
    const spinning = iv.stageAt != null && now - iv.stageAt < SPIN_MS;
    const pool = names.length ? names : iv.people;
    const k = iv.stageAt ? Math.floor((now - iv.stageAt) / (70 + (now - iv.stageAt) / 18)) : 0;
    return <div className="ilz"><div className="ik">{title} · القرعة</div>
      {spinning ? <div className="who spin">{pool[k % pool.length]}</div> : <div className="who">{iv.people.join(' ضد ')}</div>}
      <div className="isub">{iv.type === 'karaoke' ? 'على المسرح 🎤' : 'المبارزة لـ٣ نقاط'}</div></div>;
  }

  // الكاريوكي بعد ما يسكّر التقييم: نتيجة القاعة (مش الكلمات من جديد)
  if (iv.type === 'karaoke' && iv.stage === 'reveal') return <div className="ilz"><div className="ik">نتيجة التقييم · {iv.item.title}</div><div className="who">{iv.people[0]}</div>
    <div className="meter">★ {iv.ratings.avg.toFixed(1)}</div><div className="isub">{AR(iv.ratings.n)} تقييم من القاعة</div></div>;

  if (iv.stage === 'live' || iv.stage === 'reveal') {
    const showRing = iv.stage === 'live' && iv.mode === 'app' && !!iv.item.options && !waitStart;
    return <div className="ilz">
      {iv.type === 'quiz' && <><div className="ik">{iv.item.src || title}</div><div className="iq">{iv.item.text}</div></>}
      {(iv.type === 'rev' || iv.type === 'intro') && <><div className="ik">{title}</div>
        {!rev ? <><div className="eq">{Array.from({ length: 22 }, (_, i) => <i key={i} />)}</div><div className="iq">شو هاي الأغنية؟</div></>
          : <><div className="ih">{iv.item.answer}</div><div className="isub">{iv.item.artist}</div></>}</>}
      {iv.type === 'emoji' && <><div className="ik">{title}{iv.item.kind ? ` · ${iv.item.kind}` : ''}</div><div className="emo">{iv.item.clue}</div>{rev && <div className="ih">{iv.item.answer}</div>}</>}
      {iv.type === 'complete' && <><div className="ik">{title}</div><div className="ih">{rev ? iv.item.answer : 'كمّل الجملة!'}</div>{rev ? <div className="isub">{iv.item.artist}</div> : <div className="isub">أول واحد بيكمّل بيفوز 🎤</div>}</>}
      {iv.type === 'karaoke' && <><div className="ik">🎤 {iv.people[0]} · {iv.item.title} · {iv.item.artist}</div><Lyrics iv={iv} now={now} /></>}
      {iv.type === 'duel' && <>{iv.dq && <div className="iq">{iv.dq.text}</div>}
        {iv.dq?.options && <div className="g4">{iv.dq.options.map((x, i) => <div key={i}><i>{LETTERS[i]}</i><span>{x}</span></div>)}</div>}
        <div className="duel">{[0, 1].map(i => <div key={i}><b>{iv.people[i]}</b><span>{AR(iv.score[i])}</span></div>)}</div></>}
      {iv.type !== 'duel' && iv.type !== 'karaoke' && <Options iv={iv} rev={rev} />}
      {rev && iv.type === 'quiz' && !(iv.item.options && iv.showOpts) && <div className="ih">{iv.item.answer}</div>}
      {rev && iv.type === 'quiz' && iv.item.reveal && <div className="rvl">{iv.item.reveal}</div>}
      {showRing && <div className="ring">{AR(secsLeft(iv, now))}</div>}
      {iv.stage === 'live' && iv.mode === 'app' && iv.item.options && <div className="isub sm">{AR(iv.answers)} جاوبوا</div>}
      {iv.stage === 'live' && iv.mode === 'aloud' && !['karaoke', 'duel', 'complete'].includes(iv.type) && <div className="isub">جاوبوا بصوت عالي 🎤</div>}
    </div>;
  }

  if (iv.stage === 'rating') return <div className="ilz"><div className="ik">قيّموا من جوالاتكم</div><div className="who">{iv.people[0]}</div>
    <div className="meter">★ {iv.ratings.avg.toFixed(1)}</div><div className="isub">{AR(iv.ratings.n)} تقييم</div></div>;

  // الفائز مع سؤاله: السؤال وجوابه، أو الأغنية (وهي بتشتغل هلّق)
  const song = ['rev', 'intro', 'complete', 'karaoke'].includes(iv.type);
  const ans = song ? `«${iv.item.answer || iv.item.title || ''}»${iv.item.artist ? ` · ${iv.item.artist}` : ''}`
    : iv.type === 'emoji' ? `${iv.item.clue || ''} ${iv.item.answer || ''}` : iv.type === 'quiz' ? iv.item.answer || '' : '';
  return <div className="ilz"><div className="ik">الفائز · {title}</div>
    {iv.type === 'quiz' && iv.item.text && <div className="isub sm">{iv.item.text}</div>}
    <div className="who">{iv.winner}</div>
    {ans && <div className="isub">{song ? '🎵 ' : 'الجواب: '}{ans}</div>}
    <div className="pz">🥤 هدية من البار{iv.prize ? `: ${iv.prize}` : ''}</div></div>;
}
