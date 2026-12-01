'use client';
// 📱 صفحة الضيف في ليلة الإطلاق — «رسائل نجوى»: محادثة تصل رسائلها مع كلّ مرحلة من الليلة.
// قبل الكسر ورقة مختومة وعدّ تنازليّ، ثمّ الحكاية سطراً سطراً مع صوت نجوى، ثمّ الكروت، ثمّ نبوءة الضيف
// (نجوى تسأله عن اسمه ورقمه داخل المحادثة). بلا تطبيق ولا دخول، وبلا صوت على الجوّال.
// ومن داخل تطبيق اللاعب (الويب المثبّت أو أندرويد): زرّ رجوع للتطبيق، والنبوءة بضغطة واحدة باسم حسابه.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLaunch, countdown, toAr, deviceId, API, cardSrc, playerAccount, inApp, backToApp, iosBrowser, CUE, type Line, type Card } from './useLaunch';
import { Prompter, SyncText, saidAll, words } from './Parts';
import { PhoneReader } from './Words';
import { rankName } from '@/lib/ranks';
import './g2.css';
import './g3.css';

const RANK = ['idle', 'countdown', 'club', 'stats', 'champs', 'certs', 'sponsors', 'break', 'cards', 'lineup', 'draw', 'bingo', 'end'];
const at = (s: string) => RANK.indexOf(s);
const SPIN_S = 7;
/** صور الحملة (الزقاق، العنوان المجسّم) من مسارها الخاصّ — الخادم لا يخدمها قبل وقتها */
const art = (n: string) => cardSrc(`/api/launch-show/asset/art/${n}`);
/** برنامج الليلة على شريط الاستقبال (نفس التلفاز، بأسماء أقصر للجوّال) */
const PROGRAM = [{ at: '19:30', t: '٧:٣٠', label: 'الاستقبال' }, { at: '20:30', t: '٨:٣٠', label: 'النادي والأرقام' }, { at: '21:00', t: '٩:٠٠', label: 'كسر الختم' }, { at: '21:30', t: '٩:٣٠', label: 'البنغو' }];
const PLACE_AR = ['', 'المركز الأوّل', 'المركز الثاني', 'المركز الثالث'];

/** الشهادة مصغّرة: نفس خلفيّتها المعتمدة، والاسم واللقب في مكانهما، وختم الشمع (الدليل يُقرأ تحتها بخطٍّ أكبر) */
function MiniCert({ bg, name, nick }: { bg?: string | null; name: string; nick?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {   // الاسم الطويل يصغر حتّى يتّسع، كما في الشهادة المطبوعة
    const el = ref.current; if (!el) return; el.style.fontSize = '';
    const max = el.parentElement!.clientWidth * (600 / 706); const w = el.scrollWidth;
    if (w > max) el.style.fontSize = `${Math.max(46 / 84, max / w) * parseFloat(getComputedStyle(el).fontSize)}px`;
  }, [name]);
  return (
    <div className="mcert">
      {bg && <img className="bg" src={cardSrc(bg)} alt="" />}
      <div className="low">
        <div className="lead">بحضور العائلة كلّها، يُكرِّم نادي المافيا</div>
        <div className="nm" ref={ref}>{name}</div>
        {nick && <div className="nk"><span>بلقب </span>«<b>{nick}</b>»</div>}
      </div>
      <img className="wax" src="/launch/tex/seal-red.webp" alt="" />
    </div>
  );
}

type Msg = { id: string; me?: boolean; cls?: string; body: React.ReactNode };
type Pred = { choice: string; name: string; phone: string; app?: boolean };

function load<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }
function save(k: string, v: any) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } }
const first = (n: string) => String(n || '').trim().split(/\s+/)[0] || '';
/** ما يُكتب أسفل الشاشة حين لا ينتظر الضيفَ ردٌّ */
const QUIET: Record<string, string> = {
  idle: 'انتظر كسر الختم… عينك على الشاشة', countdown: 'انتظر كسر الختم… عينك على الشاشة',
  club: 'عينك على الشاشة', stats: 'أرقام موسم العنقاء… على الشاشة', champs: 'تتويج أبطال الموسم… على الشاشة', certs: 'الشهادات تُوزَّع… يمكن اسمك الجاي',
  break: 'نجوى تحكي… تابع الشاشة', cards: 'الكروت تنكشف… تابع الشاشة', lineup: 'الكروت الخمسة على الشاشة… تابعها',
  draw: 'السحب الآن… عينك على الشاشة', bingo: 'البنغو بدأ', end: 'شكراً إنّك كنت معنا الليلة',
};

export default function LaunchGuest() {
  const { state: s, serverNow, error } = useLaunch<any>(1500, false, 'guest');
  const [poll, setPoll] = useState<string | null>(null);
  const [pred, setPred] = useState<Pred | null>(null);
  const [draft, setDraft] = useState<{ choice?: string; name?: string }>({});
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);      // الضيف عند آخر المحادثة (ما صعد ليقرأ)
  const autoAt = useRef(0);        // وقت آخر تمرير آليّ: نتجاهل أحداث التمرير التي يولّدها
  const firstScroll = useRef(true);
  const [fresh, setFresh] = useState(false);
  const buzzed = useRef<Record<string, boolean>>({});
  const [app, setApp] = useState(false);
  // آيفون في سفاري بلا حساب: سطرٌ صغير يدلّه على التطبيق المثبّت (يُخفى بضغطة ويُحفظ)
  const [iosHint, setIosHint] = useState(false);
  useEffect(() => {
    setApp(inApp());
    let off = false; try { off = localStorage.getItem('launch_ios_hint') === '0'; } catch { /* */ }
    setIosHint(iosBrowser() && !playerAccount() && !off);
  }, []);
  const hideIosHint = () => { setIosHint(false); try { localStorage.setItem('launch_ios_hint', '0'); } catch { /* */ } };
  const [storyOpen, setStoryOpen] = useState(false);
  // التصميم الثاني «ديكو نوار» للمراجعة: ‎?v=2‎ (يُحفظ على الجوّال)، و‎?v=1‎ يرجع للأوّل
  const [g2, setG2] = useState(false);
  // ‎?v=3‎: هويّة الحملة المعتمدة (نفس شاشة العرض) — تجربة حتّى يعتمدها المالك
  const [g3, setG3] = useState(false);
  // توقّعات أرقام الموسم: ما أرسله هذا الجوّال لكلّ رقم (يبقى بعد إعادة الفتح)، واسم الضيف إن لم يكن لاعباً مسجّلاً
  const [guesses, setGuesses] = useState<Record<string, { id: number; value: number }>>({});
  const [gName, setGName] = useState('');
  const [gInput, setGInput] = useState('');
  useEffect(() => { setGuesses(load('launch_guesses', {})); try { setGName(localStorage.getItem('launch_name') || ''); } catch { /* */ } }, []);
  // تصويت الكروت الخمسة: صوت هذا الجوّال (لهذه الجولة)
  const [cv, setCv] = useState<{ run: string; key: string } | null>(null);
  useEffect(() => { setCv(load('launch_cvote', null)); }, []);
  useEffect(() => {
    let q = new URLSearchParams(window.location.search).get('v');
    try { if (q) localStorage.setItem('launch_ph_v', q); else q = localStorage.getItem('launch_ph_v'); } catch { /* */ }
    setG2(q === '2'); setG3(q === '3');
  }, []);
  // نصٌّ يكبر داخل فقاعة (شريط الحكاية، كلمات الراوي): المحادثة تبقى عند آخرها ما دام الضيف لم يصعد ليقرأ.
  // لا نلمس autoAt هنا: فلو صعد الضيف بإصبعه تُحسب حركته فوراً ويتوقّف اللحاق.
  const keepBottom = () => { const el = scroller.current; if (el && stick.current && Date.now() - autoAt.current > 700) el.scrollTop = el.scrollHeight; };

  useEffect(() => { setPoll(load('launch_poll', null)); setPred(load('launch_predict', null)); }, []);
  // جولة جديدة (رجع الليدر للبداية ومسح الأصوات والنبوءات): ننسى ما حفظه الجوّال من الجولة السابقة
  useEffect(() => {
    const run = s?.run; if (!run) return;
    let old: string | null = null; try { old = localStorage.getItem('launch_run'); } catch { /* */ }
    if (old === run) return;
    try { localStorage.setItem('launch_run', run); localStorage.removeItem('launch_poll'); localStorage.removeItem('launch_predict'); localStorage.removeItem('launch_cvote'); } catch { /* */ }
    setPoll(null); setPred(null); setDraft({}); setInput(''); setErr(''); setCv(null);
  }, [s?.run]);
  // الشاشة لا تنطفئ أثناء الليلة (حين يسمح المتصفّح)
  useEffect(() => {
    let lock: any = null;
    const ask = async () => { try { if (document.visibilityState === 'visible') lock = await (navigator as any).wakeLock?.request('screen'); } catch { /* */ } };
    ask(); document.addEventListener('visibilitychange', ask);
    return () => { document.removeEventListener('visibilitychange', ask); try { lock?.release(); } catch { /* */ } };
  }, []);

  const now = serverNow();
  const e = s ? (now - s.stageAt) / 1000 : 0;
  const st = s ? at(s.stage) : -1;
  const label = (k?: string | null) => (s?.predict?.options || []).find((o: any) => o.key === k)?.label || k || '';
  const won = false;   // سحب إنستجرام لا يربط الفائز بجوّال
  const drawDone = !!s && (s.stage !== 'draw' || e >= SPIN_S);

  // الاهتزاز: لحظة كسر الختم، ولحظة فوز صاحب الجوّال
  useEffect(() => {
    if (!s) return;
    const buzz = (k: string, p: number[]) => { if (buzzed.current[k]) return; buzzed.current[k] = true; try { navigator.vibrate?.(p); } catch { /* */ } };
    if (s.stage === 'break' && e >= 0.6 && e < 6) buzz('break' + s.seq, [220, 90, 220]);
    if (won && drawDone) buzz('win' + s.seq, [300, 120, 300, 120, 500]);
  });

  // البنغو: الجوّال ينتقل وحده إلى كرت البنغو بعد لحظة (والرسالة فيها زرّ لمن رجع)
  useEffect(() => {
    if (s?.stage !== 'bingo' || !s?.bingo?.player) return;
    const k = 'launch_bingo_' + s.seq; let done = false; try { done = sessionStorage.getItem(k) === '1'; } catch { /* */ }
    if (done) return;
    const t = setTimeout(() => { try { sessionStorage.setItem(k, '1'); } catch { /* */ } window.location.href = s.bingo.player; }, 2500);
    return () => clearTimeout(t);
  }, [s?.stage, s?.seq, s?.bingo?.player]);

  async function sendGuess() {
    const idx = s?.guess?.idx; if (idx == null) return;
    const acct = playerAccount();
    const digits = gInput.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '');
    if (!digits) { setErr('اكتب رقماً'); return; }
    setBusy(true); setErr('');
    try {
      const r = await fetch(`${API}/api/launch-show/guess${acct ? '/me' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(acct ? { Authorization: `Bearer ${acct.token}` } : {}) }, body: JSON.stringify({ deviceId: deviceId(), name: gName, value: digits }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || 'ما وصل توقّعك، جرّب مرّة ثانية');
      const next = { ...guesses, [`${s.run}:${b.idx}`]: { id: b.id, value: b.value } }; setGuesses(next); save('launch_guesses', next); setGInput('');
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }

  /** صوت على كرتٍ من الخمسة — يتغيّر بضغطة على غيره ما دام التصويت مفتوحاً */
  async function castCard(key: string) {
    if (!s?.cardVote?.open || busy) return;
    const prev = cv; const next = { run: String(s.run || ''), key };
    setCv(next); save('launch_cvote', next); setErr('');
    try {
      const r = await fetch(`${API}/api/launch-show/cvote`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: deviceId(), key }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || 'ما وصل صوتك، جرّب مرّة ثانية');
      try { navigator.vibrate?.(30); } catch { /* */ }
    } catch (x: any) { setCv(prev); save('launch_cvote', prev); setErr(x.message); }
  }

  async function vote(k: string) {
    setPoll(k); save('launch_poll', k);
    try { await fetch(`${API}/api/launch-show/poll`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: deviceId(), choice: k }) }); } catch { /* */ }
  }
  /** اختيار النبوءة: لاعبٌ مسجّل يختمها بضغطة باسم حسابه، والضيف تسأله نجوى عن اسمه ورقمه */
  async function choose(choice: string) {
    const acct = playerAccount();
    if (!acct) { setDraft({ choice }); return; }
    setBusy(true); setErr('');
    try {
      const r = await fetch(`${API}/api/launch-show/predict/me`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${acct.token}` }, body: JSON.stringify({ choice, deviceId: deviceId() }) });
      const b = await r.json().catch(() => ({}));
      // جلسة انتهت أو حساب غير صالح: نكمل كضيف (الاسم والرقم في المحادثة)
      if (r.status === 401) { setDraft({ choice }); return; }
      if (!r.ok) throw new Error(b.error || 'ما وصلتني نبوءتك، جرّب مرّة ثانية');
      const p = { choice, name: b.name || acct.name, phone: b.phone || acct.phone, app: true }; setPred(p); save('launch_predict', p);
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }
  async function submit(phone: string) {
    if (!draft.choice || !draft.name) return;
    setBusy(true); setErr('');
    try {
      const r = await fetch(`${API}/api/launch-show/predict`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: draft.name, phone, choice: draft.choice, deviceId: deviceId() }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || 'ما وصلتني نبوءتك، جرّب مرّة ثانية');
      const p = { choice: draft.choice, name: draft.name, phone: b.phone || phone }; setPred(p); save('launch_predict', p); setInput('');
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  }

  // ── الرسائل: تُبنى من المرحلة والوقت، بمعرّفات ثابتة فلا تتحرّك القديمة ──
  const view = useMemo(() => {
    const m: Msg[] = []; let typing = false;
    if (!s) return { m, typing };
    const n = (id: string, body: React.ReactNode, cls = '') => m.push({ id, body, cls });
    const me = (id: string, body: React.ReactNode) => m.push({ id, body, me: true });
    const left = s.breakAt ? new Date(s.breakAt).getTime() - now : null;

    n('hi', 'أهلاً فيك… أنا نجوى. الليلة أنا اللي بحكيلك.');
    n('env', <div className="env-b"><img src={g3 ? '/launch/tex/seal-red.webp' : '/launch/seal-intact.webp'} alt="" /><span>ورقتك المختومة</span></div>, 'media');
    n('wait', 'لا تفتحها قبل ما ينكسر الختم.');
    if (st < at('break')) {
      // هويّة الحملة: العدّ في شريطٍ ثابت أعلى المحادثة (مع برنامج الليلة) لا في رسالة
      if (!g3) n('clock', left == null ? 'الختم يُكسر الساعة ٩' : left > 0 ? <>الختم يُكسر بعد <b className="num">{countdown(left)}</b></> : 'الآن…');
      if (s.poll?.open && s.poll?.question) {
        n('pq', s.poll.question);
        if (poll) {
          me('pme', (s.poll.options || []).find((o: any) => o.key === poll)?.label || poll);
          const total = Object.values(s.poll.counts || {}).reduce((a: number, b: any) => a + Number(b || 0), 0) as number;
          n('pres', <div className="bars">{(s.poll.options || []).map((o: any) => { const pct = total ? Math.round((Number(s.poll.counts?.[o.key] || 0) / total) * 100) : 0; return <div key={o.key}><span>{o.label}</span><i><b style={{ width: `${pct}%` }} /></i><em>{toAr(pct)}٪</em></div>; })}</div>);
        }
      }
      if (st >= at('club')) n('club', s.club?.title ? <>{s.club.title}</> : 'هذا نادي المافيا… عينك على الشاشة.');
      if (st >= at('stats') && g3) {
        // «ملفّ الموسم» واحد يُكتب سطراً سطراً (كالتلفاز)، والرقم الذي يتوقّعه الجمهور «؟»
        const items: any[] = s.stats?.items || []; const total = Number(s.stats?.total || items.length);
        n('stfile', (
          <div className="nf">
            <div className="ref"><span>ملفّ الموسم</span><b className="n">#04</b></div>
            <div className="head"><b>موسم العنقاء</b><span>سرّيّ للغاية</span></div>
            {Array.from({ length: total }, (_, i) => {
              const x = items[i];
              return x
                ? <div key={i} className={`fact ${s.stage === 'stats' && i === items.length - 1 ? 'on' : ''}`}><span className="k">{x.label}</span><i /><span className="v n">{x.n == null ? '؟' : Number(x.n).toLocaleString('en-US')}</span></div>
                : <div key={i} className="fact ghost"><span className="k">—</span><i /><span className="v n">؟</span></div>;
            })}
          </div>
        ), 'file');
      }
      if (st >= at('stats')) {
        if (!g3) n('stt', s.stats?.title || 'موسم العنقاء بالأرقام');
        (s.stats?.items || []).forEach((x: any, k: number) => {
          const mine = guesses[`${s.run}:${k}`];
          if (x.n == null) n('st' + k, <>توقّع: كم <b>{x.label}</b>؟ الأقرب يربح هديّة.</>, 'gold');
          else if (!g3) n('st' + k, <><b className="num">{toAr(x.n)}</b> {x.label}</>, 'gold');
          if (mine) me('gm' + k, <>توقّعي: {toAr(mine.value)}</>);
          if (mine && x.n != null) {
            const won = s.guess?.idx === k && s.guess?.winner?.id === mine.id;
            n('gr' + k, won ? <>مبروك! أنت الفائز. تعال استلم هديّتك.</> : mine.value === Number(x.n) ? <>توقّعك صحّ بالضبط!</> : <>الفرق بين توقّعك والرقم {toAr(Math.abs(mine.value - Number(x.n)))}.</>, won ? 'gold' : '');
          }
        });
      }
      // تتويج الأبطال: من الثالث إلى الأوّل، كلٌّ حين يُكشف على الشاشة
      if (st >= at('champs')) {
        n('cht', s.champs?.title || 'أبطال موسم العنقاء');
        const PL = ['', 'الأوّل', 'الثاني', 'الثالث'];
        [...(s.champs?.items || [])].sort((a: any, b: any) => b.place - a.place).forEach((x: any) => g3
          ? n('chp' + x.place, (
              <div className={`nf chp p${x.place}`}>
                <div className="ref"><span>{PLACE_AR[x.place]}</span><b className="n">#0{x.place}</b></div>
                <div className="cb">
                  {x.photo ? <img className="ph" src={x.photo} alt="" /> : <span className="ph none"><img src="/launch/tex/logo-white.svg" alt="" /></span>}
                  <div><b className="nm">{x.name}</b><span className="mt">{rankName(x.tier)}، {toAr(x.games)} لعبة، {toAr(x.wins)} فوز</span></div>
                </div>
                {x.place === 1 && <div className="stamp">بطل العنقاء</div>}
              </div>
            ), 'file')
          : n('chp' + x.place, <>المركز {PL[x.place]}: <b>{x.name}</b>{x.place === 1 ? <span className="sub">بطل موسم العنقاء</span> : null}</>, 'gold'));
      }
      if (st >= at('certs') && (s.certs?.items || []).length && g3) {
        // بطاقةٌ واحدة للشهادات: الحاليّة مصغّرةً بتصميمها ودليلها مقروءاً تحتها، والسابقة مطويّة (بدل ٣٢ رسالة)
        const it: any[] = s.certs.items; const cur = it[it.length - 1];
        n('certs', (
          <div className="nf cc">
            <div className="ref"><span>{s.certs?.title || 'شهادات الليلة'}</span><b>{toAr(it.length)} من {toAr(s.certs?.total || it.length)}</b></div>
            <MiniCert key={it.length} bg={s.certs?.bg} name={cur.name} nick={cur.nick} />
            <div className="cap" key={'c' + it.length}>
              <b>{cur.name}</b>{cur.nick && <q>«{cur.nick}»</q>}
              {cur.proof && <p>{!cur.noLabel && <em>والدليل: </em>}{cur.proof}</p>}
            </div>
            {it.length > 1 && (
              <details className="prev">
                <summary>الشهادات السابقة ({toAr(it.length - 1)})</summary>
                <ol>{it.slice(0, -1).map((x: any, k: number) => <li key={k}><b>{x.name}</b>{x.nick ? <> — «{x.nick}»</> : null}</li>)}</ol>
              </details>
            )}
          </div>
        ), 'file');
      } else if (st >= at('certs') && (s.certs?.items || []).length) {
        n('cet', s.certs?.title || 'شهادات الموسم');
        (s.certs.items || []).forEach((x: any, k: number) => n('ce' + k, <><b>{x.name}</b>{x.nick ? <> — «{x.nick}»</> : null}</>));
      }
      // الرعاة بعد الشهادات (ترتيب الليلة)
      if (st >= at('sponsors') && (s.sponsors || []).length) n('spons', g3
        ? <div className="spn"><span>هذه الليلة برعاية</span><div className="row">{(s.sponsors || []).map((x: any, i: number) => <div key={i} className="sp"><b>{x.logo ? <img src={x.logo} alt="" /> : null}</b><small>{x.name}</small></div>)}</div></div>
        : <>هذه الليلة برعاية: <b>{(s.sponsors || []).map((x: any) => x.name).join('، ')}</b></>, g3 ? 'file' : '');
      return { m, typing };
    }

    // كسر الختم والحكاية
    n('broken', <div className="env-b"><img src={g3 ? '/launch/tex/seal-red-broken.webp' : '/launch/seal-broken.webp'} alt="" /><span>انكسر الختم</span></div>, 'media');
    // هويّة الحملة: عنوان الموسم المجسّم نفسه الذي ينزل على الشاشة
    if (s.title) n('title', g3 ? <img className="t3d" src={art('title')} alt={s.title} /> : <span className="ttl">{s.title}</span>, g3 ? 'media bare' : 'gold');
    // الحكاية: شريطٌ يمرّ مع صوت نجوى (السطر الحاليّ + نصف الذي قبله + نصف الذي بعده)؛ وبعد انتهائها تُقرأ كاملة بضغطة
    const lines: Line[] = s.prophecy?.lines || [];
    const live = s.stage === 'break';
    // من بدء صوت نجوى الفعليّ على لابتوب الصوت إن وصل، وإلّا الموعد المخطّط
    const t = live ? (typeof s.prophecy?.at === 'number' ? (now - s.prophecy.at) / 1000 : e - Number(s.prophecy?.lead ?? 4)) : 1e9;
    // هويّة الحملة: الكلمة التي تُقال الآن مضاءة (نفس التلفاز)؛ وإلّا شريط السطر الحاليّ
    const ws0 = Array.isArray(s.prophecy?.ws) ? s.prophecy.ws[0] : null;
    const storyAt = typeof s.prophecy?.at === 'number' ? s.prophecy.at : s.stageAt + Number(s.prophecy?.lead ?? 4) * 1000;
    if (lines.length && t >= (g3 && ws0 != null ? ws0 - 0.8 : (lines[0]?.t ?? 0))) {
      n('story', storyOpen && !live
        ? <div className="pr-all">{lines.map((l, k) => <div key={k} className={`ln${l.kind === 'verse' ? ' v' : ''}`}>{l.text}</div>)}</div>
        : <>{g3
            ? <PhoneReader lines={lines} ws={s.prophecy?.ws} we={s.prophecy?.we} startAt={live ? storyAt : -1e12} serverNow={serverNow} />
            : <Prompter lines={lines} t={t} onSize={keepBottom} />}{!live && <button type="button" className="pr-more" onClick={() => setStoryOpen(true)}>اقرأ الحكاية كاملة</button>}</>, 'story');
    } else if (live && t > -1.5) typing = true;
    if (st < at('cards')) return { m, typing };

    // الكروت: نصّ الراوي يظهر مع صوته كلمةً كلمة (لا كلمة قبل أن تُقال)
    const clipEl = (cue: number) => (typeof s.clipAt === 'number' ? (now - s.clipAt) / 1000 : e - cue);
    const introEl = s.stage === 'cards' && s.cardIndex === -1 ? clipEl(CUE.intro) : Infinity;
    n('ci', s.cardsIntro?.text ? <SyncText text={s.cardsIntro.text} wt={s.cardsIntro.wt} el={introEl} reserve={false} /> : 'خمسة كروت جديدة تدخل المدينة…');
    (s.cards || []).forEach((c: Card, k: number) => {
      const el = s.stage === 'cards' && k === s.cardIndex ? clipEl(CUE.card) : Infinity;
      const nN = words(c.name).length, sN = words(c.slogan).length;
      // الكرت مقلوبٌ حتّى يقول الراوي اسمه (في صورته اسمه وقدرته مكتوبان)، ثمّ النصّ يكبر مع الكلام
      const named = saidAll(c.wt, 0, nN, el);
      n('c' + c.key, (
        <div className="crd">
          {g3 && <div className="cnt">الكرت {toAr(k + 1)} من {toAr(s.cardsTotal || 5)}</div>}
          <div className="crd-face">
            <img src={cardSrc(c.image)} alt={named ? c.name : ''} className={`sw${named ? ' on' : ''}`} />
            <span className={`crd-back${named ? ' off' : ''}`} aria-hidden><img src="/launch/logo-gold.svg" alt="" /></span>
          </div>
          {named && <b className="sw on in">{c.name}</b>}
          {saidAll(c.wt, nN, 1, el) && <q><SyncText text={c.slogan} wt={c.wt} from={nN} el={el} reserve={false} /></q>}
          {saidAll(c.wt, nN + sN, 1, el) && <p><SyncText text={c.text} wt={c.wt} from={nN + sN} el={el} reserve={false} /></p>}
        </div>
      ), 'card');
    });
    if (s.stage === 'cards' && (s.cards || []).length < (s.cardsTotal || 5) && e > 0.5) typing = true;

    // تصويت الجمهور على الكروت الخمسة: نجوى تسأل، والكروت أزرار. النسب تظهر بعد صوتك أو بعد التسكير
    const v = s.cardVote;
    if (st >= at('lineup') && v) {
      const mine = cv && cv.run === s.run ? cv.key : null;
      const showPct = !!mine || !v.open;
      n('cvq', <>{v.question}<span className="sub">{v.open ? 'اختار شخصية وحدة. بتقدر تغيّر رأيك لحد ما يسكّر التصويت.' : 'انتهى التصويت. هاي النتيجة:'}</span></>);
      n('cvl', (
        <div className="cvl">
          {(s.cards || []).map((c: Card) => {
            const k = Number(v.counts?.[c.key] || 0); const pct = v.total ? Math.round((100 * k) / v.total) : 0;
            const win = (v.top || []).includes(c.key);
            return (
              <button key={c.key} type="button" disabled={!v.open || busy} onClick={() => castCard(c.key)} className={`${mine === c.key ? 'mine' : ''}${win ? ' win' : ''}${showPct ? '' : ' np'}`} aria-pressed={mine === c.key}>
                <img src={cardSrc(c.image)} alt="" />
                <span className="nm"><b>{c.name}</b>{mine === c.key && <em>صوتك</em>}{win && <em className="w">الأعلى</em>}</span>
                {showPct && <span className="bar"><i style={{ width: `${pct}%` }} /></span>}
                {showPct && <span className="pc">{toAr(pct)}٪</span>}
              </button>
            );
          })}
          {showPct && <div className="tot">{toAr(v.total || 0)} {(v.total >= 3 && v.total <= 10) ? 'أصوات' : 'صوت'}</div>}
        </div>
      ), 'cv');
    }
    if (st < at('draw')) return { m, typing };

    // سحب مسابقة إنستجرام (من خمّن اسم الموسم)
    if (g3 && s.winner?.name) {
      // «ملفّ مكافأة» كالقسيمة: المشتبه به يدور حتّى يقف على الفائز (نفس التلفاز)
      const w = s.winner.name; const pool: string[] = (s.drawNames || []).filter((x: string) => x !== w);
      const names = pool.length ? pool : [w];
      const p = s.stage === 'draw' ? Math.min(1, Math.max(0, e / SPIN_S)) : 1;
      const kk = Math.floor(44 * (1 - Math.pow(1 - p, 2.6)));
      const shown = drawDone ? w : names[(kk * 7) % names.length];
      n('dr', (
        <div className="nf rw">
          <div className="ref"><span>ملفّ مكافأة</span><b className="n">#0001</b></div>
          <div className="fact"><span className="k">المشتبه به</span><i /><span className={`v who ${drawDone ? 'won' : 'spin'}`} dir="auto">{shown}</span></div>
          <div className="fact"><span className="k">التهمة</span><i /><span className="v">{s.draw?.title ? s.draw.title.replace(/^سحب /, 'الفوز بسحب ') : 'الفوز بسحب مسابقة اسم الموسم'}</span></div>
          {drawDone && <div className="loot"><span>الغنيمة</span><b>{s.draw?.prize || 'مبروك'}</b></div>}
          {drawDone && <div className="stamp">مكافأة</div>}
        </div>
      ), 'file');
    } else n('dr', s.draw?.title || 'سحب مسابقة اسم الموسم… عينك على الشاشة.');
    if (!g3 && drawDone && s.winner?.name) {
      n('win', <>الفائز: <b>{s.winner.name}</b>{s.draw?.prize ? <span className="sub">{s.draw.prize}</span> : null}</>, 'gold');
    } else if (!g3 && s.stage === 'draw') typing = true;
    if (st >= at('bingo') && s.bingo?.player) n('bingo', <>البنغو بدأ! <a className="ch-go" href={s.bingo.player}>افتح كرت البنغو</a></>, 'gold');
    if (st >= at('end') && s.end?.text) n('end', s.end.text);
    return { m, typing };


  }, [s, now, e, st, poll, pred, draft, won, drawDone, storyOpen, guesses, g3, cv, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const count = view.m.length + (view.typing ? 1 : 0);
  const toBottom = (smooth: boolean) => {
    const el = scroller.current; if (!el) return;
    autoAt.current = Date.now(); stick.current = true; setFresh(false);
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };
  // يلحق آخر رسالة: عند كلّ رسالة جديدة، وعند اكتمال صورة كبّرت رسالتها — إلّا إن صعد الضيف بنفسه ليقرأ
  useEffect(() => {
    const el = scroller.current; if (!el) return;
    const onScroll = () => {
      if (Date.now() - autoAt.current < 1500) return;
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
      stick.current = near; if (near) setFresh(false);
    };
    const onLoad = () => { if (stick.current) { autoAt.current = Date.now(); el.scrollTop = el.scrollHeight; } };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('load', onLoad, true);
    // كلمةٌ ظهرت داخل فقاعة لا تغيّر عدد الرسائل: نراقب تغيّر المحتوى نفسه
    const mo = new MutationObserver(() => { if (stick.current && Date.now() - autoAt.current > 700) el.scrollTop = el.scrollHeight; });
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => { el.removeEventListener('scroll', onScroll); el.removeEventListener('load', onLoad, true); mo.disconnect(); };
  }, []);
  useEffect(() => {
    if (!count) return;
    if (stick.current) { toBottom(!firstScroll.current); firstScroll.current = false; } else setFresh(true);
  }, [count]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── أسفل الشاشة: أزرار ردّ جاهزة، أو خانة كتابة ──
  let composer: React.ReactNode = <div className="cmp-quiet">{s ? QUIET[s.stage] || 'تابع الشاشة' : ''}</div>;
  if (s && s.stage === 'lineup' && s.cardVote?.open) composer = <div className="cmp-quiet">{cv && cv.run === s.run ? 'وصل صوتك ✓ — بتقدر تغيّره بضغطة على كرت ثاني' : 'صوّت: اضغط على الشخصية فوق'}</div>;
  if (s && st < at('break') && s.poll?.open && !poll) composer = <div className="qr-btns">{(s.poll.options || []).map((o: any) => <button key={o.key} type="button" onClick={() => vote(o.key)}>{o.label}</button>)}</div>;
  // توقّع الرقم: الاسم مرّة واحدة لمن ليس لاعباً مسجّلاً، ثمّ الرقم
  if (s && s.stage === 'stats' && s.guess?.open && !guesses[`${s.run}:${s.guess.idx}`]) {
    const needName = !playerAccount() && gName.trim().length < 2;
    composer = (
      <form className="cmp-form" onSubmit={ev => { ev.preventDefault(); if (needName) { const v = gInput.trim(); if (v.length < 2) { setErr('اكتب اسمك'); return; } setGName(v); try { localStorage.setItem('launch_name', v); } catch { /* */ } setGInput(''); setErr(''); } else sendGuess(); }}>
        <input id="launch-guess" value={gInput} onChange={x => setGInput(x.target.value)} placeholder={needName ? 'اسمك (مرّة وحدة)' : 'توقّعك… رقم'} inputMode={needName ? 'text' : 'numeric'} dir={needName ? 'rtl' : 'ltr'} maxLength={needName ? 40 : 9} autoFocus />
        <button type="submit" disabled={busy}>{busy ? '…' : needName ? 'التالي' : 'أرسل'}</button>
      </form>
    );
  }
  return (
    <div className={`ch${g2 ? ' g2' : ''}${g3 ? ' g3' : ''}`}>
      {/* هويّة الحملة: الزقاق الممطر نفسه خلف المحادثة، معتماً ليُقرأ الكلام (قبل وقته لا يُخدم فتبقى الخلفيّة الداكنة) */}
      {g3 && <img key={st >= at('break') ? 'b' : 'a'} className="g3-bg" src={art(st >= at('break') ? 'alley-b-blur' : 'lineup-blur')} alt="" aria-hidden onError={ev => { (ev.target as HTMLImageElement).style.display = 'none'; }} />}
      {g3 && <div className="g3-dim" aria-hidden />}
      <header className="ch-top">
        {app && <button type="button" className="ch-back" onClick={backToApp} aria-label="رجوع إلى التطبيق"><svg viewBox="0 0 24 24" aria-hidden><path d="M9 5l7 7-7 7" /></svg></button>}
        {g3 ? <img className="ava wax" src="/launch/tex/seal-red.webp" alt="" aria-hidden /> : g2 ? <img className="ava seal" src="/launch/seal-intact.webp" alt="" aria-hidden /> : <span className="ava" aria-hidden>ن</span>}
        <div><b>نجوى</b><small>{error && !s ? 'جارٍ الاتّصال…' : view.typing ? 'تكتب…' : 'متّصلة الآن'}</small></div>
        {g3
          ? <div className="mc" aria-label="نادي المافيا"><img src="/launch/tex/logo-white.svg" alt="" /><span dir="ltr"><i />MAFIA CLUB<i className="r" /></span></div>
          : <img src="/launch/logo-gold.svg" alt="نادي المافيا" className="ch-logo" />}
      </header>
      {g3 && s && st < at('break') && (() => {
        const left = s.breakAt ? new Date(s.breakAt).getTime() - now : null;
        const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(now));
        let cur = -1; PROGRAM.forEach((x, i) => { if (hm >= x.at) cur = i; });
        return (
          <div className="g3-strip">
            <div className="cl"><img src="/launch/tex/seal-red.webp" alt="" /><span>الختم يُكسر بعد</span><b>{left == null ? 'قليل' : left > 0 ? countdown(left) : 'الآن'}</b></div>
            <div className="pg">{PROGRAM.map((x, i) => <div key={i} className={i === cur ? 'on' : i < cur ? 'past' : ''}><b>{x.t}</b><span>{x.label}</span></div>)}</div>
          </div>
        );
      })()}
      {iosHint && (
        <div className="ch-hint">
          <span>عندك تطبيق النادي على شاشة جوّالك؟ افتحه من هناك: «ليلة الإطلاق» بأعلى الرئيسيّة، وتدخل البنغو بحسابك.</span>
          <button type="button" onClick={hideIosHint} aria-label="إخفاء">✕</button>
        </div>
      )}
      <div className="ch-list" ref={scroller}>
        {view.m.map(x => <div key={x.id} className={`ch-m ${x.me ? 'me' : ''} ${x.cls || ''}`}>{x.body}</div>)}
        {view.typing && <div className="ch-m typing" aria-label="نجوى تكتب"><i /><i /><i /></div>}
        {err && <div className="ch-err">{err}</div>}
        {fresh && <button type="button" className="ch-new" onClick={() => toBottom(true)}>رسالة جديدة ↓</button>}
      </div>
      <footer className="ch-cmp">{composer}</footer>
    </div>
  );
}
