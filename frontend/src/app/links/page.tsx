'use client';

// ══════════════════════════════════════════════════════
// 🔗 /links — كلّ روابط النادي في مكانٍ واحد (بايو إنستغرام، القناة، الريل)
//    بلا تسجيل دخول. البيانات من الخادم: أفراد العيلة وروابطهم (/api/player-app/public-links)،
//    الألعاب الجاية (/activities/upcoming)، ونسخة أندرويد (/api/app/android/info).
//    تحيّة الروابط هنا «أهلاً …» لتكشف أنّ المراسل جاء من هذه الصفحة.
// ══════════════════════════════════════════════════════

import { useEffect, useMemo, useState } from 'react';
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

const AR = (n: number | string) => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[+d]);
const when = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(+d)) return '';
  const day = d.toLocaleDateString('ar-JO', { timeZone: 'Asia/Amman', weekday: 'long', day: 'numeric', month: 'long' });
  const time = d.toLocaleTimeString('ar-JO', { timeZone: 'Asia/Amman', hour: 'numeric', minute: '2-digit' });
  return `${day} · ${time}`;
};

// ── أيقونات ──
const I = {
  wa: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>,
  ig: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="1.8"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.8"/><circle cx="17.4" cy="6.6" r="1.2" fill="currentColor"/></svg>,
  snap: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" d="M12 3c3 0 5 2.2 5 5.2v2.3l1.6-.6c.6-.2 1 .6.4 1l-2 1.1c.6 1.8 2 3 3.6 3.5-.3.8-1.4 1-2.4 1.1l-.4 1.2c-1.1-.2-2.2 0-3.2.8-.9.6-1.7.9-2.6.9s-1.7-.3-2.6-.9c-1-.8-2.1-1-3.2-.8l-.4-1.2c-1-.1-2.1-.3-2.4-1.1 1.6-.5 3-1.7 3.6-3.5l-2-1.1c-.6-.4-.2-1.2.4-1l1.6.6V8.2C7 5.2 9 3 12 3Z"/></svg>,
  channel: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" d="M4 10v4h3l6 4V6L7 10H4Zm12-1.5a4.5 4.5 0 0 1 0 7M18.5 6a8 8 0 0 1 0 12"/></svg>,
  user: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" strokeWidth="1.8"/><path d="M4 21a8 8 0 0 1 16 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
  down: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 20h14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"/></svg>,
  pin: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" fill="none" stroke="currentColor" strokeWidth="1.8"/><circle cx="12" cy="10" r="2.3" fill="currentColor"/></svg>,
  chev: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6 8.5 12l6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
};

export default function LinksPage() {
  const [links, setLinks] = useState<Links | null>(null);
  const [acts, setActs] = useState<Act[] | null>(null);
  const [apk, setApk] = useState<Apk | null>(null);
  const [os, setOs] = useState<'ios' | 'android' | 'other'>('other');
  const [iosOpen, setIosOpen] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);

  useEffect(() => {
    const ua = navigator.userAgent || '';
    setOs(/iPhone|iPad|iPod/i.test(ua) ? 'ios' : /Android/i.test(ua) ? 'android' : 'other');
    try { setLoggedIn(!!localStorage.getItem('mafia_player_auth')); } catch { /* خاصّ */ }
    const j = (u: string) => fetch(u, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
    j('/api/player-app/public-links').then(d => setLinks(d?.success ? d : FALLBACK));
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

  return (
    <div className={s.page} dir="rtl" lang="ar">
      <main className={s.wrap}>
        <header className={s.hero}>
          <img src="/launch/logo-gold.svg" alt="" className={s.logo} />
          <h1 className={s.h1}>نادي المافيا</h1>
          <p className={s.tag}>طاولة واحدة، أدوار سرّيّة، وليلة ما بتنعاد.</p>
        </header>

        <section className={s.actions} aria-label="الدخول والتطبيق">
          <a className={`${s.btn} ${s.gold}`} href={loggedIn ? '/player/home' : '/player/login'}>
            <span className={s.ic}>{I.user}</span>
            <span>{loggedIn ? 'افتح حسابي' : 'دخول اللاعبين'}<small>{loggedIn ? 'حجوزاتك وترتيبك ومحفظتك' : 'سجّل أو ادخل برقم هاتفك'}</small></span>
          </a>
          {os !== 'ios' && apk?.available && (
            <a className={s.btn} href={apk.url || '/api/app/android/apk'}>
              <span className={s.ic}>{I.down}</span>
              <span>تطبيق أندرويد<small>{apk.version && <>النسخة <bdi dir="ltr">{AR(apk.version)}</bdi></>}{apk.version && size ? ' · ' : ''}{size}</small></span>
            </a>
          )}
          {os !== 'android' && (
            <button type="button" className={s.btn} onClick={() => setIosOpen(v => !v)} aria-expanded={iosOpen}>
              <span className={s.ic}>{I.down}</span>
              <span>التطبيق على آيفون<small>أضفه للشاشة الرئيسيّة من سفاري</small></span>
            </button>
          )}
          {iosOpen && (
            <ol className={s.howto}>
              <li>إذا فتحت الرابط من إنستغرام، اضغط ⋯ واختر «فتح في المتصفّح».</li>
              <li>اضغط «دخول اللاعبين» فوق، وادخل برقمك.</li>
              <li>من زرّ المشاركة أسفل سفاري، اختر «إضافة إلى الشاشة الرئيسيّة».</li>
            </ol>
          )}
        </section>

        {acts && acts.length > 0 && (
          <section className={s.sec} aria-labelledby="games">
            <h2 id="games" className={s.h2}>الألعاب الجاية</h2>
            <ul className={s.games}>
              {acts.map(a => (
                <li key={a.id} className={s.game}>
                  <div className={s.gmain}>
                    <b>{a.name}</b>
                    <span>{when(a.date)}</span>
                    {(a.locationName || a.cityName) && <span className={s.gloc}>{[a.locationName, a.locationRegion || a.cityName].filter(Boolean).join('، ')}</span>}
                  </div>
                  <div className={s.gact}>
                    {a.locationMapUrl && <a className={s.mini} href={a.locationMapUrl} target="_blank" rel="noopener noreferrer" aria-label={`موقع ${a.locationName || ''} على الخريطة`}><span className={s.ic}>{I.pin}</span>الموقع</a>}
                    <a className={`${s.mini} ${s.miniGold}`} href={loggedIn ? '/player/home' : '/player/login'}>احجز</a>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className={s.sec} aria-labelledby="family">
          <h2 id="family" className={s.h2}>العيلة على واتساب</h2>
          {fam.length > 0 ? (
            <>
              <p className={s.lead}>{AR(fam.length)} أرقام، كلّ رقم بشخصيّته. سلّم بكلمة، وكلّ واحد بعرّفك على حاله.</p>
              <ul className={s.fam}>
                {fam.map(m => (
                  <li key={m.code} className={s.member} style={{ ['--c' as any]: m.color || '#c5a059' }}>
                    {m.image ? <img src={m.image} alt={m.name} className={s.face} /> : <span className={s.face} aria-hidden="true">{m.emoji}</span>}
                    <div className={s.mtext}>
                      <b>{m.name} <span aria-hidden="true">{m.emoji}</span></b>
                      <span>{m.about || m.title}</span>
                    </div>
                    <a className={s.hello} href={m.link} target="_blank" rel="noopener noreferrer" aria-label={`سلّم على ${m.name} على واتساب`}>
                      <span className={s.ic}>{I.wa}</span>سلّم
                    </a>
                  </li>
                ))}
              </ul>
              {L.reward.enabled && (
                <p className={s.reward}>سلّم على الثلاثة من رقمك المسجّل عنّا، و{AR(L.reward.chips)} رقاقة بتنزل بمحفظتك.</p>
              )}
            </>
          ) : links ? (
            <a className={s.row} href={L.bot} target="_blank" rel="noopener noreferrer">
              <span className={`${s.tile} ${s.tileWa}`}>{I.wa}</span>
              <span className={s.rtext}><b>راسلنا على واتساب</b><small>للحجز والأسئلة</small></span>
              <span className={s.chev}>{I.chev}</span>
            </a>
          ) : <div className={s.skel} aria-hidden="true" />}
        </section>

        <section className={s.sec} aria-labelledby="follow">
          <h2 id="follow" className={s.h2}>تابعنا</h2>
          <ul className={s.rows}>
            <li>
              <a className={s.row} href={L.channel} target="_blank" rel="noopener noreferrer">
                <span className={`${s.tile} ${s.tileWa}`}>{I.channel}</span>
                <span className={s.rtext}><b>قناة واتساب</b><small>مواعيد الألعاب والأخبار أوّل بأوّل</small></span>
                <span className={s.chev}>{I.chev}</span>
              </a>
            </li>
            {SOCIAL.map(x => (
              <li key={x.k}>
                <a className={s.row} href={x.url} target="_blank" rel="noopener noreferrer">
                  <span className={`${s.tile} ${x.k === 'snap' ? s.tileSnap : s.tileIg}`}>{x.k === 'snap' ? I.snap : I.ig}</span>
                  <span className={s.rtext}><b>{x.label}</b><small dir="ltr">@{x.handle}</small></span>
                  <span className={s.chev}>{I.chev}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <footer className={s.foot}>
          <a href="/privacy">الخصوصيّة</a><span aria-hidden="true">·</span><a href="/terms">الشروط</a>
          <p>نادي المافيا · الأردن</p>
        </footer>
      </main>
    </div>
  );
}
