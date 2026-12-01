'use client';
// 🎛️ جهاز التحكّم في ليلة الإطلاق (حساب الأدمن فقط):
// أضواء الحالة (التلفازات، لابتوب الصوت، الضيوف) · زرّ «التالي» الكبير يُقفل أثناء كلام نجوى والراوي
// ويُفتح بالضغط المطوّل · ضغطتان للّحظات الحسّاسة · رجوع وإعادة المقطع · المتقدّم مطويّ في الأسفل.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useLaunch, staffToken, toAr, API } from '../useLaunch';
import { rankName } from '@/lib/ranks';

const STAGE_AR: Record<string, string> = {
  idle: 'قبل البداية', countdown: 'الاستقبال والعدّ', club: 'تعريف بالنادي', stats: 'أرقام موسم العنقاء', champs: 'تتويج أبطال الموسم', certs: 'الشهادات', sponsors: 'شركاء الليلة',
  break: 'كسر الختم والنبوءة', cards: 'كشف الكروت', lineup: 'الكروت معاً', draw: 'سحب مسابقة إنستجرام', bingo: 'البنغو', end: 'ختام الليلة',
};
const HOLD_MS = 2000;
const PLACE_AR = ['', 'المركز الأوّل', 'المركز الثاني', 'المركز الثالث'];
/** في التتويج: الخطوة ٠ مقدّمة، ثمّ ١ ⟵ الثالث، ٢ ⟵ الثاني، ٣ ⟵ الأوّل. أيّ مركزٍ يُكشف بالخطوة k */
const placeAt = (k: number) => 4 - k;
const mmss = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return toAr(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); };

/** نافذة المقطع الذي يشتغل الآن (يُقفل فيها «التالي») */
function clipLock(s: any): { until: number; label: string } | null {
  if (!s || s.lastAction === 'back') return null;
  const c = s.content || {}; const T = s.stageAt;
  if (s.stage === 'break') return { until: T + (Number(c.prophecy?.lead ?? 4) + Number(c.prophecy?.dur || 74) + 1) * 1000, label: 'نجوى تتكلّم' };
  if (s.stage === 'cards') {
    if (s.cardIndex < 0) return { until: T + (0.8 + Number(c.cardsIntro?.dur || 10)) * 1000, label: 'الراوي يقدّم الكروت' };
    return { until: T + (1 + Number(c.cards?.[s.cardIndex]?.dur || 18)) * 1000, label: 'الراوي يشرح الكرت' };
  }
  if (s.stage === 'draw') return { until: T + 7500, label: 'الأسماء تدور' };
  return null;
}

/** ما على الشاشة الآن وما سيظهر بالضغطة التالية — ليعرف المقدّم ماذا يقول قبل أن يضغط */
function Preview({ s }: { s: any }) {
  const c = s.content || {}; const step = Number(s.step ?? 0);
  const slides: any[] = c.club?.slides || []; const stats: any[] = c.stats?.items || []; const certs: any[] = s.certs || [];
  const slide = (x: any) => x && <>{x.kicker && <small>{x.kicker}</small>}{x.num != null && <b className="pn">{toAr(x.num)}</b>}<b>{x.title}</b>{x.text && <span>{x.text}</span>}</>;
  const stat = (x: any, i: number) => x && <><b className="pn">{toAr(x.n)}</b><b>{x.label}</b>{(s.guessOn || []).includes(i) && <em className="tag">الجمهور يتوقّع</em>}</>;
  const cert = (x: any) => x && <><b>{x.name}</b><b className="nk">«{x.nick}»</b>{x.proof && <span>{!x.noLabel && 'والدليل: '}{x.proof}</span>}</>;
  const champs: any[] = s.champs || [];
  const champ = (place: number) => { const x = champs.find(y => y.place === place); return x && <><small>{PLACE_AR[place]}</small><b>{x.name}</b><span>{rankName(x.tier)}، {toAr(x.games)} لعبة، {toAr(x.wins)} فوز</span></>; };
  let now: React.ReactNode = null, nxt: React.ReactNode = null;
  if (s.stage === 'countdown') nxt = slide(slides[0]);
  if (s.stage === 'club') { now = slide(slides[step]); nxt = step + 1 < slides.length ? slide(slides[step + 1]) : stat(stats[0], 0); }
  if (s.stage === 'stats') {
    now = stat(stats[step], step);
    // التوقّع مفتوح: الضغطة التالية توقف العدّاد على الرقم الصحيح، لا تنتقل للرقم التالي
    nxt = s.guess?.open ? <><small>يقف العدّاد ويُغلق التوقّع على</small><b className="pn">{toAr(stats[step]?.n)}</b></>
      : step + 1 < stats.length ? stat(stats[step + 1], step + 1) : <><small>تتويج أبطال الموسم</small><b>ثلاثة ملفّات مختومة على الشاشة</b></>;
  }
  if (s.stage === 'champs') {
    now = step === 0 ? <><small>تتويج أبطال الموسم</small><b>ثلاثة ملفّات مختومة</b></> : champ(placeAt(step));
    nxt = step < 3 ? champ(placeAt(step + 1)) : cert(certs[0]);
  }
  if (s.stage === 'certs') { now = cert(certs[step]); nxt = step + 1 < certs.length ? cert(certs[step + 1]) : <b>شركاء الليلة ({toAr((c.sponsors || []).length)})</b>; }
  if (!now && !nxt) return null;
  return (
    <div className="pv2">
      {now && <div className="pvc now"><i>على الشاشة الآن</i>{now}</div>}
      {nxt && <div className="pvc nxt"><i>بالضغطة التالية</i>{nxt}</div>}
    </div>
  );
}

/** لعبة «توقّع الرقم»: أيّ الأرقام يتوقّعها الجمهور، ولوحة الأقرب والأسرع، واختيار الفائز */
/** تصويت الجمهور على الكروت الخمسة: السؤال (جاهز أو مكتوب)، فتح وتسكير، والعدّ الحيّ */
const CVOTE_QS = ['مين أكثر شخصية حبّيتها؟', 'مين أقوى كرت برأيك؟', 'مين الكرت الأكثر فايدة؟'];
function CVotePanel({ s, busy, send, twice, armed, q, setQ }: { s: any; busy: boolean; send: (a: string, x?: any) => void; twice: (k: string, run: () => void) => void; armed: string | null; q: string; setQ: (x: string) => void }) {
  const v = s.cvote; const cards: any[] = s.content?.cards || [];
  useEffect(() => { if (v?.question) setQ(v.question); }, [v?.question]); // eslint-disable-line react-hooks/exhaustive-deps
  const canOpen = s.stage === 'lineup';
  const total = Number(v?.total || 0);
  return (
    <div className="panel">
      <div className="pt">تصويت الجمهور على الكروت{v?.open ? ': مفتوح الآن' : v?.closed ? ': انتهى' : ''}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {CVOTE_QS.map(x => <button key={x} type="button" className={`b ${q === x ? 'on' : ''}`} style={{ flex: '1 1 auto' }} disabled={busy}
          onClick={() => { setQ(x); if (v?.open) send('cvote', { open: true, question: x }); }}>{x}</button>)}
      </div>
      <input className="ta" dir="auto" value={q} onChange={ev => setQ(ev.target.value)} maxLength={90} placeholder="أو اكتب سؤالك" style={{ marginTop: 8 }} />
      {v?.open && q.trim() !== v.question && q.trim().length >= 3 && <button type="button" className="b" disabled={busy} onClick={() => send('cvote', { open: true, question: q })}>غيّر السؤال على الشاشة</button>}
      {!canOpen && <div className="stat">بيفتح لما تكون الكروت الخمسة معاً على الشاشة.</div>}
      {canOpen && (v?.open
        ? <button type="button" className="b on" disabled={busy} onClick={() => twice('cv-close', () => send('cvote', { open: false }))}>{armed === 'cv-close' ? 'اضغط للتأكيد' : 'سكّر التصويت وأعلن النتيجة'}</button>
        : <button type="button" className="b" disabled={busy || q.trim().length < 3} onClick={() => send('cvote', { open: true, question: q })}>{v?.closed ? 'افتح التصويت مرّة ثانية' : 'افتح التصويت (الشاشة والجوّالات)'}</button>)}
      {v && (
        <div className="stat">
          {cards.map((c: any) => { const n = Number(v.counts?.[c.key] || 0); return <div key={c.key}>{c.name}: <b>{toAr(n)}</b>{total ? ` (${toAr(Math.round((100 * n) / total))}٪)` : ''}{(v.top || []).includes(c.key) ? ' ← الأعلى' : ''}</div>; })}
          <div>المجموع: <b>{toAr(total)}</b></div>
        </div>
      )}
      {v && !v.open && <button type="button" className="b" disabled={busy} onClick={() => twice('cv-clear', () => send('cvote_clear'))}>{armed === 'cv-clear' ? 'اضغط للتأكيد: بيمسح كل الأصوات' : 'امسح الأصوات (للتجربة)'}</button>}
    </div>
  );
}

function GuessPanel({ s, busy, send, twice, armed }: { s: any; busy: boolean; send: (a: string, x?: any) => void; twice: (k: string, run: () => void) => void; armed: string | null }) {
  const items: any[] = s.content?.stats?.items || [];
  const on: number[] = s.guessOn || []; const rev = s.revealed || {}; const g = s.guess;
  const sec = (ms: number) => toAr((Math.max(0, ms) / 1000).toFixed(1));
  return (
    <div className="panel">
      <div className="pt">توقّع الجمهور لأرقام الموسم</div>
      <div className="stat">اختر قبل عرض الرقم: الرقم المختار يدور على الشاشة ولا يقف حتّى تضغط «اكشف الرقم».</div>
      <div className="glist">
        {items.map((x, i) => {
          const shown = s.stage === 'stats' ? i <= Number(s.step ?? 0) : ['champs', 'certs', 'sponsors', 'break', 'cards', 'lineup', 'draw', 'bingo', 'end'].includes(s.stage);
          const locked = rev[String(i)] != null || (shown && !on.includes(i));
          return (
            <label key={i} className={`gi ${on.includes(i) ? 'on' : ''}`}>
              <input type="checkbox" checked={on.includes(i)} disabled={busy || locked} onChange={ev => send('set_guess_on', { idx: i, on: ev.target.checked })} />
              <span>{x.label}</span><b>{toAr(x.n)}</b>{rev[String(i)] != null && <em>كُشف</em>}
            </label>
          );
        })}
      </div>
      {g && (
        <div className="gnow">
          <div className="stat"><b>{items[g.idx]?.label}</b> — الجواب {toAr(items[g.idx]?.n)} — <b>{toAr(g.count || 0)}</b> توقّع{g.open ? ' (مفتوح)' : ' (أُغلق)'}</div>
          {g.open && <button type="button" className={`b ${armed === 'gr' ? 'on' : ''}`} disabled={busy} onClick={() => twice('gr', () => send('guess_reveal'))}>{armed === 'gr' ? 'اضغط للتأكيد' : 'اكشف الرقم الآن'}</button>}
          {!g.open && (
            <>
              <div className="pt" style={{ marginTop: 10 }}>الأقرب للرقم الصحيح</div>
              {(g.top || []).length === 0 && <div className="stat">لا توقّعات.</div>}
              {(g.top || []).map((t: any, k: number) => (
                <div key={t.id} className={`gtop ${s.winners?.[String(g.idx)]?.id === t.id ? 'win' : ''}`}>
                  {t.photo ? <img src={t.photo} alt="" /> : <span className="ini">{String(t.name || '?').slice(0, 1)}</span>}
                  <div className="gt"><b>{toAr(k + 1)}. {t.name}</b><span>توقّع {toAr(t.value)} — {t.diff === 0 ? 'بالضبط' : `الفرق ${toAr(t.diff)}`} — بعد {sec(t.at - g.openedAt)} ث</span></div>
                  <button type="button" className="b" disabled={busy} onClick={() => send('guess_winner', { id: t.id })}>اعرضه فائزاً</button>
                </div>
              ))}
              {s.winners?.[String(g.idx)] && <button type="button" className="b" disabled={busy} onClick={() => send('guess_winner', { clear: true })}>أخفِ الفائز عن الشاشة</button>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** أبطال الموسم: الثلاثة المختارون بوضوح (ومن على الشاشة ومن التالي)، والتغيير مطويّ تحت (استبعاد/اسم كما يُقرأ) */
function ChampSheet({ s, busy, send }: { s: any; busy: boolean; send: (a: string, x?: any) => Promise<void> | void }) {
  const pool: any[] = s.champPool || [];
  const picked = pool.filter(x => !x.skipped).slice(0, 3);
  const live = s.stage === 'champs'; const step = live ? Number(s.step ?? 0) : -1;
  const shown = (place: number) => live && step >= 1 && place >= placeAt(step);
  const nextPlace = live && step < 3 ? placeAt(step + 1) : 0;
  return (
    <div className="panel csh chs">
      <div className="ch1"><b>أبطال الموسم</b><span>{live ? (step === 0 ? 'الملفّات المختومة على الشاشة' : `كُشف ${toAr(step)} من ٣`) : 'أوّل ٣ في ترتيب الموسم'}</span></div>
      {picked.length === 0 && <div className="stat">لا ترتيب للموسم بعد.</div>}
      <ol className="clist">
        {[...picked].map((x, i) => ({ x, place: i + 1 })).reverse().map(({ x, place }) => (
          <li key={x.id} className={`cr ${shown(place) ? 'cur' : place === nextPlace ? 'nx' : ''}`}>
            <span className="pf">{x.photo ? <img src={x.photo} alt="" /> : <span className="ini">{String(x.name || '?').slice(0, 1)}</span>}<span className="no">{toAr(place)}</span></span>
            <div className="cx">
              <div className="nm"><b>{x.name}</b>{shown(place) && <em>على الشاشة</em>}{place === nextPlace && <em className="n">التالي</em>}</div>
              <div className="meta">{PLACE_AR[place]} — {rankName(x.tier)}، {toAr(x.games)} لعبة، {toAr(x.wins)} فوز</div>
            </div>
          </li>
        ))}
      </ol>
      <details className="cedit">
        <summary>تغيير الأبطال أو أسمائهم</summary>
        <div className="stat">نفس ترتيب التطبيق. «استبعد» يُخرج اللاعب ويأخذ التالي مكانه. الاسم يُكتب كما يُقرأ على الشاشة.</div>
        <div className="ed">
          {pool.map(x => (
            <div key={x.id} className={`er ${x.skipped ? 'off' : ''}`}>
              <span className="pos">{x.pos ? toAr(x.pos) : '—'}</span>
              <input defaultValue={x.name} key={x.name} disabled={busy} dir="auto" aria-label={`الاسم على الشاشة: ${x.raw}`}
                onBlur={ev => { const v = ev.target.value.trim(); if (v && v !== x.name) send('champ_name', { id: x.id, name: v }); }} />
              <button type="button" className="b" disabled={busy} onClick={() => send('champ_skip', { id: x.id, skip: !x.skipped })}>{x.skipped ? 'أرجعه' : 'استبعد'}</button>
              {x.raw !== x.name && <small>في التطبيق: <span dir="auto">{x.raw}</span></small>}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

/** كشف الشهادات أثناء الفعالية: من انتهى ✓، من على الشاشة الآن (بنصّه كاملاً)، ومن التالي — بترتيب المناداة.
 *  التعديل اليدويّ مطويّ تحت (القائمة تأتي من صفحة الشهادات المعتمدة) */
function CertSheet({ s, busy, send }: { s: any; busy: boolean; send: (a: string, x?: any) => Promise<void> | void }) {
  const certs: any[] = s.certs || [];
  const live = s.stage === 'certs';
  const cur = live ? Number(s.step ?? 0) : -1;
  const done = live ? cur : 0;
  const [edit, setEdit] = useState<string | null>(null);
  const box = useRef<HTMLOListElement>(null);
  // الشهادة الحاليّة تبقى ظاهرة داخل القائمة (مع سطرٍ ممّا قبلها) دون تحريك الصفحة كلّها
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>('.cr.cur'); if (!el || !box.current) return;
    box.current.scrollTo({ top: Math.max(0, el.offsetTop - 56), behavior: 'smooth' });
  }, [cur]);
  const lines = certs.map((x: any) => [x.name, x.nick, x.proof].filter(Boolean).join(' | ')).join('\n');
  return (
    <div className="panel csh">
      <div className="ch1">
        <b>الشهادات</b>
        <span>{live ? <>الشهادة <b>{toAr(cur + 1)}</b> من {toAr(certs.length)}</> : <>{toAr(certs.length)} {certs.some(x => x.pos) ? 'بترتيب الرانك' : 'بترتيب المناداة'}</>}</span>
      </div>
      {live && <div className="bar"><i style={{ width: `${certs.length ? ((cur + 1) / certs.length) * 100 : 0}%` }} /></div>}
      {certs.length === 0 && <div className="stat">لا شهادات بعد.</div>}
      <ol className="clist" ref={box}>
        {certs.map((x, i) => {
          const st = i < done ? 'done' : i === cur ? 'cur' : live && i === cur + 1 ? 'nx' : '';
          return (
            <li key={i} className={`cr ${st}`}>
              <span className="no">{st === 'done' ? '✓' : toAr(i + 1)}</span>
              <div className="cx">
                <div className="nm"><b>{x.name}</b>{st === 'cur' && <em>على الشاشة الآن</em>}{st === 'nx' && <em className="n">التالية</em>}{x.pos ? <span className="rk">المركز {toAr(x.pos)}</span> : null}</div>
                {x.nick && <div className="nk">«{x.nick}»</div>}
                {st === 'cur' && x.proof && <p>{x.proof}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      <details className="cedit">
        <summary>تعديل القائمة يدويّاً</summary>
        <div className="stat">القائمة الحاليّة من صفحة الشهادات المعتمدة. للتعديل: سطرٌ لكلّ شهادة بالشكل <b>الاسم | اللقب | الدليل</b>.</div>
        <textarea className="ta" rows={6} dir="rtl" value={edit ?? lines} onChange={ev => setEdit(ev.target.value)} />
        <button type="button" className="b" disabled={busy || edit == null} onClick={async () => { await send('set_certs', { text: edit || '' }); setEdit(null); }}>احفظ التعديل</button>
      </details>
    </div>
  );
}

export default function LaunchControl() {
  const { state: s, error, refresh, serverNow, realNow } = useLaunch<any>(900, true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [armed, setArmed] = useState<string | null>(null);
  const armT = useRef<any>(null);
  const [hold, setHold] = useState(0);
  const holdT = useRef<any>(null);
  const [restart, setRestart] = useState(false);
  const [poolTxt, setPoolTxt] = useState<string | null>(null);
  const [cvQ, setCvQ] = useState<string>(CVOTE_QS[0]);   // سؤال تصويت الكروت (اللوحة والزرّ الكبير)
  useEffect(() => () => { clearTimeout(armT.current); clearInterval(holdT.current); }, []);

  async function send(action: string, extra: any = {}) {
    setArmed(null); setBusy(true); setErr('');
    try {
      const r = await fetch(`${API}/api/launch-show/control`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken()}` }, body: JSON.stringify({ action, ...extra }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || 'لم يُنفَّذ الأمر');
      await refresh();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  /** ضغطتان: الأولى تسلّح الزرّ ٣٫٥ ثانية، والثانية تنفّذ */
  function twice(key: string, run: () => void) {
    if (armed !== key) { setArmed(key); clearTimeout(armT.current); armT.current = setTimeout(() => setArmed(null), 3500); return; }
    run();
  }

  if (error === 'auth') {
    return <div className="ctl"><h1>جهاز التحكّم</h1><div className="now">هذه الصفحة لحساب الأدمن في لوحة التحكّم فقط. سجّل دخولك به، وترجع لهنا وحدها.</div>
      <Link className="b" style={{ display: 'block', textAlign: 'center', marginTop: 12 }} href="/admin/login?next=/launch/control">دخول الأدمن</Link></div>;
  }
  if (!s) return <div className="ctl"><h1>جهاز التحكّم</h1><div className="now">{error || 'جارٍ الاتّصال…'}</div></div>;

  const c = s.content || {};
  const cards: any[] = c.cards || [];
  const k = s.counts || {};
  const pr = s.presence || {};
  const now = serverNow();
  const lock = clipLock(s);
  // من ٣ ساعات قبل الكسر صارت الليلة حقيقيّة: المسح يحذف نبوءات الضيوف
  const liveNight = !!c.breakAt && now >= new Date(c.breakAt).getTime() - 3 * 3600_000;
  const locked = !!lock && now < lock.until;
  // إيقافٌ مؤقّت ساري (كسر الختم والكروت): ساعة العرض واقفة، والقفل معها
  const paused = !!s.pause && s.pause.at != null;
  const canPause = ['break', 'cards'].includes(s.stage);

  // الخطوة التالية — بترتيب جدول الليلة
  const step = Number(s.step ?? 0), steps = Number(s.steps || 0);
  const certs: any[] = s.certs || [];
  const pool: string[] = s.pool || [];
  const within = (lbl: string) => (step + 1 < steps ? { key: s.stage + (step + 1), label: lbl, run: () => send('step', { dir: 1 }) } : null);
  let next: { key: string; label: string; run: () => void; confirm?: boolean } | null = null;
  switch (s.stage) {
    case 'idle': next = { key: 'cd', label: 'ابدأ الاستقبال (العدّ ورمز الدخول)', run: () => send('goto', { stage: 'countdown' }) }; break;
    case 'countdown': next = { key: 'club', label: 'ابدأ التعريف بالنادي', run: () => send('goto', { stage: 'club' }) }; break;
    case 'club': next = within(`الشريحة ${toAr(step + 2)} من ${toAr(steps)}`) || { key: 'stats', label: 'انتقل لأرقام موسم العنقاء', run: () => send('goto', { stage: 'stats' }) }; break;
    case 'stats': next = s.guess?.open
      ? { key: 'reveal' + step, label: 'اكشف الرقم الآن (يقف العدّاد ويُغلق التوقّع)', run: () => send('guess_reveal'), confirm: true }
      : within(`الرقم ${toAr(step + 2)} من ${toAr(steps)}`) || { key: 'champs', label: 'انتقل لتتويج أبطال الموسم', run: () => send('goto', { stage: 'champs' }) }; break;
    case 'champs': {
      const who = (place: number) => (s.champs || []).find((x: any) => x.place === place)?.name || '';
      next = step < 3
        ? { key: 'ch' + (step + 1), label: placeAt(step + 1) === 1 ? `اكشف البطل (المركز الأوّل): ${who(1)}` : `اكشف ${PLACE_AR[placeAt(step + 1)]}: ${who(placeAt(step + 1))}`, run: () => send('step', { dir: 1 }), confirm: placeAt(step + 1) === 1 }
        : { key: 'certs', label: 'انتقل لتوزيع الشهادات', run: () => send('goto', { stage: 'certs' }) };
      break;
    }
    case 'certs': next = within(`الشهادة التالية: ${certs[step + 1]?.name || ''}`) || { key: 'spons', label: 'اعرض شركاء الليلة', run: () => send('goto', { stage: 'sponsors' }) }; break;
    case 'sponsors': next = { key: 'break', label: 'اكسر الختم', run: () => send('goto', { stage: 'break' }), confirm: true }; break;
    case 'break': next = { key: 'cards', label: 'ابدأ كشف الكروت', run: () => send('card_next') }; break;
    case 'cards': { const i = s.cardIndex + 1; next = i < cards.length ? { key: 'c' + i, label: `اكشف: ${cards[i]?.name || `الكرت ${toAr(i + 1)}`}`, run: () => send('card_next') } : { key: 'lu', label: 'اعرض الكروت معاً', run: () => send('card_next') }; break; }
    case 'lineup': {
      // الكروت معاً: تصويت الجمهور أوّلاً (افتح ⟵ سكّر وأعلن)، ثمّ سحب إنستجرام
      const v = s.cvote;
      next = !v
        ? { key: 'cvo', label: `افتح تصويت الجمهور: «${cvQ.trim() || CVOTE_QS[0]}» (السؤال بتغيّره تحت)`, run: () => send('cvote', { open: true, question: cvQ.trim() || CVOTE_QS[0] }) }
        : v.open
          ? { key: 'cvc', label: `سكّر التصويت وأعلن النتيجة (${toAr(v.total || 0)} صوت)`, run: () => send('cvote', { open: false }), confirm: true }
          : { key: 'dr', label: pool.length ? `اسحب فائز إنستجرام (بين ${toAr(pool.length)})` : 'الصق قائمة المشاركين أوّلاً (تحت)', run: () => send('draw'), confirm: true };
      break;
    }
    case 'draw': next = { key: 'bingo', label: 'انتقل للبنغو (الشاشات والجوّالات)', run: () => send('goto', { stage: 'bingo' }), confirm: true }; break;
    case 'bingo': next = { key: 'end', label: 'اختم الليلة', run: () => send('goto', { stage: 'end' }) }; break;
  }
  const hasClip = ['break', 'cards', 'draw'].includes(s.stage);

  function press() {
    if (!next || busy) return;
    if (locked) return;
    if (next.confirm) twice(next.key, next.run); else next.run();
  }
  function holdStart() {
    if (!next || !locked) return;
    const t0 = Date.now(); clearInterval(holdT.current);
    holdT.current = setInterval(() => { const p = (Date.now() - t0) / HOLD_MS; setHold(Math.min(1, p)); if (p >= 1) { clearInterval(holdT.current); setHold(0); next?.run(); } }, 50);
  }
  function holdEnd() { clearInterval(holdT.current); setHold(0); }

  const sub = s.stage === 'cards' ? (s.cardIndex < 0 ? 'المقدّمة' : `${cards[s.cardIndex]?.name || ''} — الكرت ${toAr(s.cardIndex + 1)} من ${toAr(cards.length)}`)
    : s.stage === 'certs' ? (steps ? `${toAr(step + 1)} من ${toAr(steps)}` : 'لا قائمة بعد')
    : s.stage === 'champs' ? (step === 0 ? 'الملفّات المختومة' : `كُشف ${toAr(step)} من ٣`)
    : ['club', 'stats'].includes(s.stage) && steps ? `${toAr(step + 1)} من ${toAr(steps)}` : '';
  const soundTxt = !pr.sound?.alive ? 'غير متّصل' : pr.sound.playing ? `يشغّل ${pr.sound.playing}` : 'جاهز';

  return (
    <div className="ctl rc">
      <div className="lights">
        <div className={`lt ${pr.tvs ? 'ok' : 'off'}`}><i />التلفازات: <b>{toAr(pr.tvs || 0)}</b> متّصلة</div>
        <div className={`lt ${!pr.sound?.alive ? 'bad' : pr.sound.playing ? 'busy' : 'ok'}`}><i />الصوت: <b>{soundTxt}</b></div>
        <div className={`lt ${pr.guests ? 'ok' : 'off'}`}><i />الضيوف: <b>{toAr(pr.guests || 0)}</b> فاتحين الصفحة</div>
      </div>

      <div className="stg"><b>{STAGE_AR[s.stage] || s.stage}</b>{sub && <span>{sub}</span>}</div>
      <Preview s={s} />
      {!s.hasContent && <div className="err">المحتوى غير محمّل بعد على السيرفر.</div>}

      {next ? (
        <div className="gowrap">
          <button type="button" className={`gob ${locked ? 'lock' : ''} ${armed === next.key ? 'armed' : ''}`} disabled={busy}
            style={locked ? { background: `conic-gradient(rgba(231,205,134,.85) 0 ${hold * 100}%, transparent ${hold * 100}% 100%), radial-gradient(circle at 50% 35%,#3a2c1c,#1a130c)` } : undefined}
            onClick={press} onPointerDown={holdStart} onPointerUp={holdEnd} onPointerLeave={holdEnd} onPointerCancel={holdEnd} onContextMenu={ev => ev.preventDefault()}>
            {locked ? <><span className="l1">{paused ? 'متوقّف' : 'مقفل'}</span><span className="l2">{paused ? 'إيقاف مؤقّت' : lock!.label}</span><span className="l3">{mmss(lock!.until - now)}</span></>
              : <span className="l1">{armed === next.key ? 'اضغط مرّة ثانية' : 'التالي'}</span>}
          </button>
          <div className="nxl">{locked ? 'اضغط مطوّلاً ثانيتين للتجاوز' : next.label}{!locked && next.confirm ? ' · ضغطتان' : ''}</div>
          {canPause && (
            <button type="button" className={`pz ${paused ? 'on' : ''}`} disabled={busy} onClick={() => send('pause', { on: !paused })}>
              {paused
                ? <><b>▶ استئناف</b><small>متوقّف منذ {mmss(realNow() - s.pause.at)} — يكمل الصوت والنصّ من نفس الكلمة</small></>
                : <><b>❚❚ إيقاف مؤقّت</b><small>يقف صوت الحكاية والكلمة المضاءة معاً</small></>}
            </button>
          )}
        </div>
      ) : <div className="gowrap"><button type="button" className="gob lock" style={{ cursor: 'pointer' }} onClick={() => setRestart(true)}><span className="l1">انتهت الليلة</span><span className="l2">اضغط للبدء من جديد</span></button></div>}

      <div className="row3">
        <button type="button" className="b" disabled={busy || s.stage === 'idle'} onClick={() => twice('back', () => send('back'))}>{armed === 'back' ? 'اضغط للتأكيد' : 'رجوع'}</button>
        <button type="button" className="b" disabled={busy || !hasClip} onClick={() => twice('replay', () => send('replay'))}>{armed === 'replay' ? 'اضغط للتأكيد' : 'إعادة المقطع'}</button>
        <button type="button" className={`b ${restart ? 'on' : ''}`} disabled={busy} onClick={() => setRestart(r => !r)}>من البداية</button>
      </div>
      {restart && (
        <div className="panel restart">
          <div className="pt">الرجوع لأوّل الليلة</div>
          <div className="stat">كلّ الشاشات والجوّالات ترجع لما قبل العدّ التنازليّ. قائمتا الشهادات والسحب تبقيان كما هما.</div>
          {liveNight && <div className="err" style={{ marginTop: 0 }}>انتبه: هذه ليلة الإطلاق. المسح يحذف أصوات الضيوف الحقيقيّة في سؤال الانتظار.</div>}
          <button type="button" className="b warn" disabled={busy} onClick={() => { setRestart(false); send('reset', { wipe: true }); }}>تجربة جديدة: امسح الأصوات وتوقّعات الأرقام والفائزين</button>
          <button type="button" className="b" disabled={busy} onClick={() => { setRestart(false); send('reset', { wipe: false }); }}>للبداية مع الإبقاء على الأصوات</button>
          <button type="button" className="b" onClick={() => setRestart(false)}>إلغاء</button>
        </div>
      )}
      {err && <div className="err">{err}</div>}

      {s.stage === 'countdown' && (
        <div className="panel">
          <div className="pt">سؤال الانتظار</div>
          <button type="button" className={`b ${s.pollOpen ? 'on' : ''}`} disabled={busy} onClick={() => send('poll', { open: !s.pollOpen })}>{s.pollOpen ? 'أغلق التصويت' : 'افتح التصويت'}</button>
          <div className="stat">{(c.poll?.options || []).map((o: any) => `${o.label}: ${toAr(k.poll?.[o.key] || 0)}`).join('، ')}</div>
        </div>
      )}
      {['cards', 'lineup', 'draw'].includes(s.stage) && <CVotePanel s={s} busy={busy} send={send} twice={twice} armed={armed} q={cvQ} setQ={setCvQ} />}
      {s.stage === 'lineup' && !s.cvote && (
        <div className="panel"><button type="button" className="b" disabled={busy} onClick={() => twice('skip-cv', () => send('draw'))}>{armed === 'skip-cv' ? 'اضغط للتأكيد' : 'بدون تصويت: اسحب فائز إنستجرام مباشرة'}</button></div>
      )}
      {['idle', 'countdown', 'club', 'stats'].includes(s.stage) && <GuessPanel s={s} busy={busy} send={send} twice={twice} armed={armed} />}
      {['idle', 'countdown', 'club', 'stats', 'champs'].includes(s.stage) && <ChampSheet s={s} busy={busy} send={send} />}
      {['idle', 'countdown', 'club', 'stats', 'champs', 'certs'].includes(s.stage) && <CertSheet s={s} busy={busy} send={send} />}
      {['club', 'stats', 'champs', 'certs'].includes(s.stage) && step > 0 && (
        <div className="panel"><button type="button" className="b" disabled={busy} onClick={() => send('step', { dir: -1 })}>الخطوة السابقة</button></div>
      )}
      {['idle', 'countdown', 'club', 'stats', 'break', 'cards', 'lineup', 'draw'].includes(s.stage) && (
        <div className="panel">
          <div className="pt">مسابقة إنستجرام: {toAr(pool.length)} مشارك</div>
          <div className="stat">من خمّن اسم الموسم صحيحاً: اسمٌ أو حسابٌ في كلّ سطر. المكرّر يُحذف وحده.</div>
          <textarea className="ta" rows={5} dir="auto" value={poolTxt ?? pool.join('\n')} onChange={ev => setPoolTxt(ev.target.value)} placeholder={'@name1\n@name2'} />
          <button type="button" className="b" disabled={busy || poolTxt == null} onClick={async () => { await send('set_pool', { text: poolTxt || '' }); setPoolTxt(null); }}>احفظ القائمة</button>
          {s.winner && <div className="stat">الفائز: <b dir="auto">{s.winner.name}</b></div>}
          {s.stage === 'draw' && <button type="button" className="b" disabled={busy} onClick={() => twice('redraw', () => send('draw', { redraw: true }))}>{armed === 'redraw' ? 'اضغط للتأكيد' : 'أعد السحب (يستبعد الفائز)'}</button>}
        </div>
      )}

      <details className="adv">
        <summary>متقدّم</summary>
        <div className="grid">
          {(s.stages || []).map((st: string) => (
            <button key={st} type="button" className={`b ${st === s.stage ? 'on' : ''}`} disabled={busy || st === s.stage || st === 'draw'}
              onClick={() => twice('go-' + st, () => send('goto', { stage: st }))}>{armed === 'go-' + st ? 'اضغط للتأكيد' : STAGE_AR[st]}</button>
          ))}
        </div>
        <div className="stat links" style={{ marginTop: 10 }}>
          <div>التلفازات: <span dir="ltr">/launch/tv</span></div><div>الصوت: <span dir="ltr">/launch/sound</span></div><div>الضيوف: <span dir="ltr">/launch</span></div>
        </div>
      </details>
    </div>
  );
}
