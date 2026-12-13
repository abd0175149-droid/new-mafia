'use client';

// ══════════════════════════════════════════════════════
// 🔗 /links — رابط بايو إنستغرام. أوّل ما يراه الزائر: العيلة على واتساب، ثلاثة كروت بتصميم كروت الأدوار
//    (إطارٌ ذهبيّ مزدوج، شعارٌ في الثلمة، اسمٌ وشريطٌ ملوّن وصندوق «القدرة»)، وزرّ «سلّم» داخل كلّ كرت.
//    ثمّ دخول اللاعبين والتطبيق، فالليالي الجاية كتذاكر، فحساباتنا. بلا تسجيل دخول.
//    البيانات: أفراد العيلة وروابطهم (/api/player-app/public-links)، الألعاب الجاية (/activities/upcoming)،
//    نسخة أندرويد (/api/app/android/info). تحيّة الروابط «أهلاً …» تكشف أنّ المراسل جاء من هنا.
// ══════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import s from './links.module.css';

type Member = { code: string; name: string; title: string; emoji: string; color: string; about: string; image: string | null; link: string };
type Links = { family: Member[]; bot: string; channel: string; reward: { enabled: boolean; chips: number } };
type Act = { id: number; name: string; date: string; locationName?: string | null; locationRegion?: string | null; locationMapUrl?: string | null; cityName?: string | null };
type Apk = { available: boolean; version?: string; sizeBytes?: number; url?: string };

const CHANNEL = 'https://whatsapp.com/channel/0029VbDvCna8F2p6cjMpJW3d';
const FALLBACK: Links = { family: [], bot: 'https://wa.me/message/EDWBBWGOYERMC1', channel: CHANNEL, reward: { enabled: false, chips: 0 } };
const SOCIAL = [
  { k: 'ig1', label: 'إنستغرام', handle: 'mafia_club_jo', url: 'https://www.instagram.com/mafia_club_jo/' },
  { k: 'ig2', label: 'إنستغرام', handle: 'mafia_club_jo1', url: 'https://www.instagram.com/mafia_club_jo1/' },
  { k: 'snap', label: 'سناب شات', handle: 'mafia_club26', url: 'https://www.snapchat.com/add/mafia_club26' },
];

// صورة الكرت (لوحة بلا إطار — الكرت هو الإطار) وجملته، بصوت الشخصيّة كما في الريل والستوري
const CARD: Record<string, { img: string; line: string; icon: keyof typeof I }> = {
  don: { img: '/links/don.webp', line: 'الليلة إلك مكان عالطاولة… بس احكي معي أوّل.', icon: 'crown' },
  lucia: { img: '/links/lucia.webp', line: 'بعرف مين قاعد جنبك الليلة.', icon: 'rose' },
  meta: { img: '/links/salvo.webp', line: 'لا أرسل لأحد. من يحتاجني يأتيني.', icon: 'key' },
};

const AR = (n: number | string) => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[+d]);
const dayParts = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(+d)) return null;
  const o = { timeZone: 'Asia/Amman' } as const;
  return {
    wd: d.toLocaleDateString('ar-JO', { ...o, weekday: 'long' }),
    day: d.toLocaleDateString('ar-JO', { ...o, day: 'numeric' }),
    mon: d.toLocaleDateString('ar-JO', { ...o, month: 'long' }),
    time: d.toLocaleTimeString('ar-JO', { ...o, hour: 'numeric', minute: '2-digit' }),
  };
};

// ── أيقونات ──
const I = {
  wa: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>,
  ig: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="1.8"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.8"/><circle cx="17.4" cy="6.6" r="1.2" fill="currentColor"/></svg>,
  snap: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" d="M12 3c3 0 5 2.2 5 5.2v2.3l1.6-.6c.6-.2 1 .6.4 1l-2 1.1c.6 1.8 2 3 3.6 3.5-.3.8-1.4 1-2.4 1.1l-.4 1.2c-1.1-.2-2.2 0-3.2.8-.9.6-1.7.9-2.6.9s-1.7-.3-2.6-.9c-1-.8-2.1-1-3.2-.8l-.4-1.2c-1-.1-2.1-.3-2.4-1.1 1.6-.5 3-1.7 3.6-3.5l-2-1.1c-.6-.4-.2-1.2.4-1l1.6.6V8.2C7 5.2 9 3 12 3Z"/></svg>,
  channel: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" d="M4 10v4h3l6 4V6L7 10H4Zm12-1.5a4.5 4.5 0 0 1 0 7M18.5 6a8 8 0 0 1 0 12"/></svg>,
  down: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 20h14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"/></svg>,
  pin: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" fill="none" stroke="currentColor" strokeWidth="1.8"/><circle cx="12" cy="10" r="2.3" fill="currentColor"/></svg>,
  chev: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6 8.5 12l6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
  crown: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17 3 7l5 4 4-6 4 6 5-4-1 10H4Zm0 3h16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"/></svg>,
  rose: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 13c-3 0-4.5-2-4.5-4.3C7.5 6 9.5 4 12 4s4.5 2 4.5 4.7C16.5 11 15 13 12 13Zm0 0v8m0-4c-2.5 0-4-1.2-4.5-3m4.5 3c2 0 3.2-.8 3.8-2.2M10 6.5c1.3.3 2.6 1.3 2.6 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>,
  key: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="12" r="4" fill="none" stroke="currentColor" strokeWidth="1.8"/><path d="M12 12h9m-3 0v3m-3-3v2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
  gift: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11h16v9H4zM3 7h18v4H3zm9 0v13M12 7c-1.5-3-5-3.5-5-1.3C7 7 9.5 7 12 7Zm0 0c1.5-3 5-3.5 5-1.3C17 7 14.5 7 12 7Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>,
  door: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4.5L14 3v18H5Zm9-16h5v16h-5M11 12h.01" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"/></svg>,
};

/** زخرفة زاوية الكرت (تُقلب للزوايا الأربع) */
const Corner = ({ c }: { c: string }) => (
  <svg className={`${s.corner} ${c}`} viewBox="0 0 40 40" aria-hidden="true">
    <path d="M2 30V8a6 6 0 0 1 6-6h22" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M7 24V12a5 5 0 0 1 5-5h12" fill="none" stroke="currentColor" strokeWidth=".9" opacity=".7" />
    <path d="M2 2l5 5" stroke="currentColor" strokeWidth="1.2" />
    <rect x="9.5" y="9.5" width="4" height="4" transform="rotate(45 11.5 11.5)" fill="currentColor" />
  </svg>
);

/** الكرت: إطارٌ مزدوج وزوايا، الشعار في الثلمة، اللوحة، الاسم، الشريط، صندوق الجملة، وزرّ السلام */
function FamilyCard({ m, active, i }: { m: Member; active: boolean; i: number }) {
  const c = CARD[m.code] || { img: m.image || '', line: m.about, icon: 'crown' as const };
  return (
    <article className={`${s.card} ${active ? s.cardOn : ''}`} style={{ ['--c' as any]: m.color || '#c5a059', ['--i' as any]: i }} aria-label={`${m.name}، ${m.title}`}>
      <div className={s.frame}>
        <Corner c={s.tl} /><Corner c={s.tr} /><Corner c={s.bl} /><Corner c={s.br} />
        <span className={s.notch}><img src="/launch/logo-gold.svg" alt="" /></span>
        <div className={s.art}>
          {c.img ? <img src={c.img} alt={m.name} loading={i === 0 ? 'eager' : 'lazy'} decoding="async" /> : <span className={s.artEmoji}>{m.emoji}</span>}
        </div>
        <div className={s.body}>
          <h3 className={s.cname}>{m.name}<span className={s.cemoji} aria-hidden="true">{m.emoji}</span></h3>
          <span className={s.ribbon}>{m.title}</span>
          <p className={s.ability}><span className={s.abIc}>{I[c.icon]}</span><span>{c.line}</span></p>
          <a className={s.hello} href={m.link} target="_blank" rel="noopener noreferrer" aria-label={`سلّم على ${m.name} على واتساب`}>
            <span className={s.waIc}>{I.wa}</span>سلّم على {m.name}
          </a>
        </div>
      </div>
    </article>
  );
}

export default function LinksPage() {
  const [links, setLinks] = useState<Links | null>(null);
  const [acts, setActs] = useState<Act[] | null>(null);
  const [apk, setApk] = useState<Apk | null>(null);
  const [os, setOs] = useState<'ios' | 'android' | 'other'>('other');
  const [iosOpen, setIosOpen] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [cur, setCur] = useState(0);
  const deck = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ua = navigator.userAgent || '';
    setOs(/iPhone|iPad|iPod/i.test(ua) ? 'ios' : /Android/i.test(ua) ? 'android' : 'other');
    try { setLoggedIn(!!localStorage.getItem('mafia_player_auth')); } catch { /* خاصّ */ }
    const j = (u: string) => fetch(u, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
    // 📣 فُتحت من إشعار التطبيق (/links?from=push) ⟵ روابط العيلة بتحيّة الإشعار فيُعدّ وحده
    const from = new URLSearchParams(window.location.search).get('from') === 'push' ? '?from=push' : '';
    j('/api/player-app/public-links' + from).then(d => setLinks(d?.success ? d : FALLBACK));
    j('/api/player-app/activities/upcoming?cityId=all').then(d => {
      const now = Date.now() - 3 * 3600e3;
      const list: Act[] = (d?.activities || []).filter((a: Act) => +new Date(a.date) > now).slice(0, 3);
      setActs(list);
    });
    j('/api/app/android/info').then(d => setApk(d?.success ? d : { available: false }));
  }, []);

  const L = links || FALLBACK;
  const fam = L.family;
  const size = useMemo(() => apk?.sizeBytes ? `${AR(Math.round(apk.sizeBytes / 1048576))} م.ب` : '', [apk]);

  // أيّ كرتٍ في الوسط الآن (للتمييز والنقاط)
  useEffect(() => {
    const el = deck.current;
    if (!el || !fam.length) return;
    const cards = Array.from(el.querySelectorAll<HTMLElement>('[data-card]'));
    const io = new IntersectionObserver(es => {
      es.forEach(e => { if (e.isIntersecting && e.intersectionRatio > 0.6) setCur(Number((e.target as HTMLElement).dataset.card)); });
    }, { root: el, threshold: [0.6, 0.9] });
    cards.forEach(c => io.observe(c));
    return () => io.disconnect();
  }, [fam.length]);

  const goTo = useCallback((k: number) => {
    const el = deck.current?.querySelector<HTMLElement>(`[data-card="${k}"]`);
    el?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, []);

  return (
    <div className={s.page} dir="rtl" lang="ar">
      <main className={s.wrap}>
        <header className={s.hero}>
          <div className={s.brand}><img src="/launch/logo-gold.svg" alt="" /><span>نادي المافيا</span></div>
          <h1 className={s.h1}>العيلة بتستنّاك</h1>
          <p className={s.tag}>اختار مين بدّك تحكي معه على واتساب. كلمة وحدة بتكفي، وهو بعرّفك على حاله.</p>
        </header>

        {/* ١ العيلة على واتساب — أوّل فعل في الصفحة */}
        <section aria-label="العيلة على واتساب">
          {fam.length > 0 ? (
            <>
              <div className={s.deck} ref={deck}>
                {fam.map((m, i) => (
                  <div key={m.code} className={s.slot} data-card={i}>
                    <FamilyCard m={m} i={i} active={i === cur} />
                  </div>
                ))}
              </div>
              <nav className={s.picker} aria-label="اختر الشخصيّة">
                {fam.map((m, i) => (
                  <button key={m.code} type="button" className={`${s.pick} ${i === cur ? s.pickOn : ''}`} style={{ ['--c' as any]: m.color || '#c5a059' }}
                    onClick={() => goTo(i)} aria-current={i === cur ? 'true' : undefined}>
                    <img src={(CARD[m.code]?.img) || m.image || ''} alt="" />{m.name}
                  </button>
                ))}
              </nav>
              {L.reward.enabled && (
                <p className={s.reward}>
                  <span className={s.rwIc}>{I.gift}</span>
                  <span>سلّم على الثلاثة من رقمك المسجّل عنّا، و<b>{AR(L.reward.chips)} رقاقة</b> بتنزل بمحفظتك.</span>
                </p>
              )}
            </>
          ) : links ? (
            <a className={s.solo} href={L.bot} target="_blank" rel="noopener noreferrer">
              <span className={s.waIc}>{I.wa}</span>
              <span><b>راسلنا على واتساب</b><small>للحجز والأسئلة</small></span>
            </a>
          ) : <div className={s.skel} aria-hidden="true" />}
        </section>

        {/* ٢ دخول اللاعبين والتطبيق */}
        <section className={s.panel} aria-labelledby="enter">
          <Corner c={s.tl} /><Corner c={s.tr} /><Corner c={s.bl} /><Corner c={s.br} />
          <div className={s.panelHead}>
            <img src="/launch/tex/seal-red.webp" alt="" className={s.seal} />
            <div>
              <h2 id="enter" className={s.h2}>ادخل الطاولة</h2>
              <p className={s.sub}>حجوزاتك وترتيبك ومحفظتك بحساب واحد.</p>
            </div>
          </div>
          <a className={s.enter} href={loggedIn ? '/player/home' : '/player/login'}>
            <span className={s.ic}>{I.door}</span>{loggedIn ? 'افتح حسابي' : 'دخول اللاعبين'}
          </a>
          <div className={s.apps}>
            {os !== 'ios' && apk?.available && (
              <a className={s.app} href={apk.url || '/api/app/android/apk'}>
                <span className={s.ic}>{I.down}</span>
                <span>تطبيق أندرويد<small>{apk.version && <>النسخة <bdi dir="ltr">{AR(apk.version)}</bdi></>}{apk.version && size ? ' · ' : ''}{size}</small></span>
              </a>
            )}
            {os !== 'android' && (
              <button type="button" className={s.app} onClick={() => setIosOpen(v => !v)} aria-expanded={iosOpen}>
                <span className={s.ic}>{I.down}</span>
                <span>التطبيق على آيفون<small>أضفه للشاشة الرئيسيّة</small></span>
              </button>
            )}
          </div>
          {iosOpen && (
            <ol className={s.howto}>
              <li>إذا فتحت الرابط من إنستغرام، اضغط ⋯ واختر «فتح في المتصفّح».</li>
              <li>اضغط «دخول اللاعبين» وادخل برقمك.</li>
              <li>من زرّ المشاركة أسفل سفاري، اختر «إضافة إلى الشاشة الرئيسيّة».</li>
            </ol>
          )}
        </section>

        {/* ٣ الليالي الجاية — تذاكر */}
        {acts && acts.length > 0 && (
          <section className={s.sec} aria-labelledby="games">
            <h2 id="games" className={s.h2c}><span>الليالي الجاية</span></h2>
            <ul className={s.tickets}>
              {acts.map(a => {
                const p = dayParts(a.date);
                return (
                  <li key={a.id} className={s.ticket}>
                    <div className={s.stub}>
                      <span className={s.wd}>{p?.wd}</span>
                      <b className={s.dnum}>{p?.day}</b>
                      <span className={s.mon}>{p?.mon}</span>
                    </div>
                    <div className={s.tmain}>
                      <b>{a.name}</b>
                      <span className={s.tmeta}>{p?.time}{(a.locationName || a.cityName) ? ` · ${[a.locationName, a.locationRegion || a.cityName].filter(Boolean).join('، ')}` : ''}</span>
                      <div className={s.tact}>
                        <a className={`${s.mini} ${s.miniGold}`} href={loggedIn ? '/player/home' : '/player/login'}>احجز</a>
                        {a.locationMapUrl && <a className={s.mini} href={a.locationMapUrl} target="_blank" rel="noopener noreferrer" aria-label={`موقع ${a.locationName || ''} على الخريطة`}><span className={s.ic}>{I.pin}</span>الموقع</a>}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* ٤ حساباتنا */}
        <section className={s.sec} aria-labelledby="follow">
          <h2 id="follow" className={s.h2c}><span>تابع العيلة</span></h2>
          <a className={s.channel} href={L.channel} target="_blank" rel="noopener noreferrer">
            <span className={s.tile}>{I.channel}</span>
            <span className={s.rtext}><b>قناة واتساب</b><small>مواعيد الليالي والأخبار أوّل بأوّل</small></span>
            <span className={s.chev}>{I.chev}</span>
          </a>
          <ul className={s.socials}>
            {SOCIAL.map(x => (
              <li key={x.k}>
                <a className={s.social} href={x.url} target="_blank" rel="noopener noreferrer">
                  <span className={`${s.sIc} ${x.k === 'snap' ? s.sSnap : s.sIg}`}>{x.k === 'snap' ? I.snap : I.ig}</span>
                  <b>{x.label}</b><small dir="ltr">@{x.handle}</small>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <footer className={s.foot}>
          <img src="/launch/logo-gold.svg" alt="" />
          <p>نادي المافيا · الأردن</p>
          <nav><a href="/privacy">الخصوصيّة</a><span aria-hidden="true">·</span><a href="/terms">الشروط</a></nav>
        </footer>
      </main>
    </div>
  );
}
