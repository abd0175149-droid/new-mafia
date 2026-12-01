'use client';
// 🔊 صوت فقرات البنجو — يعمل وحده على /bingo/sound، ومدمجاً داخل لابتوب صوت ليلة الإطلاق (/launch/sound) فيصير رابطاً واحداً للصوت كلّه
// (طلب المالك 2026-12-01). يسمع حالة الفقرة من /api/bingo/live (بلا ?game يختار الخادم لعبة البنجو المفتوحة الآن) ويشغّل لكلّ مرحلة صوتها:
// المقطع (بالعكس، المقدّمة، كمّل الكلمة، موسيقى الكاريوكي)، والجواب بعد الكشف، والمؤثّرات. المقاطع تبدأ مع الشاشة بلحظة مشتركة.
// مدمجاً: يُفعَّل مع زرّ «تفعيل الصوت» في صفحة الإطلاق (حدث النافذة 'sound-unlock') فلا ضغطة ثانية.
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useBingoLive } from '@/components/bingo/useBingoLive';
import { serverNow, staffToken } from '@/components/bingo/bingo-client';
import { workerTimers } from '@/components/bingo/worker-timers';
import { AR, TYPE_LABEL, secsLeft, type Interlude } from './fakarat-client';
import { createSnd } from './fakarat-sound';

// المقاطع على نفس النطاق (/uploads يمرّ عبر الواجهة إلى الخادم) فلا حاجة لعنوان آخر
const abs = (u: string) => u;

export default function BingoSound({ embedded = false }: { embedded?: boolean }) {
  const [game, setGame] = useState<number | null | undefined>(undefined);
  const [tok, setTok] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  const [st, setSt] = useState<{ t: string; k: string }>({ t: embedded ? 'يتفعّل مع «تفعيل الصوت» فوق' : 'اضغط «شغّل الصوت» مرة وحدة', k: '' });
  const [log, setLog] = useState<string[]>([]);
  useEffect(() => {
    const n = Number(new URLSearchParams(window.location.search).get('game'));
    setGame(Number.isInteger(n) && n > 0 ? n : null); setTok(staffToken());
  }, []);
  const snd = useMemo(() => (typeof window === 'undefined' ? null : createSnd((t, k) => { setSt({ t, k: k || '' }); setLog(l => [new Date().toLocaleTimeString('en-GB', { hour12: false }) + '  ' + t, ...l].slice(0, 12)); })), []);
  // ضغطة واحدة للصوت كلّه: صفحة الإطلاق تطلق 'sound-unlock' من زرّها
  useEffect(() => {
    const f = () => { snd?.ensure(); setOn(true); };
    window.addEventListener('sound-unlock', f);
    return () => window.removeEventListener('sound-unlock', f);
  }, [snd]);
  // background: نافذة اللابتوب ممكن تتغطّى (VirtualDJ) ← السؤال الدوري والتكتكة من عامل خلفيّ ما بيتبطّأ
  const { s, err } = useBingoLive(game ?? null, { background: true });
  const iv: Interlude | null = s?.interlude ?? null;
  const ivRef = useRef<Interlude | null>(null); ivRef.current = iv;
  const prev = useRef<{ id: number | null; stage: string; score: number; tick: number }>({ id: null, stage: '', score: 0, tick: -1 });

  // كلّ تغيير بالمرحلة ← صوته
  useEffect(() => {
    if (!snd || !on) return;
    const p = prev.current;
    if (!iv) { if (p.id) { snd.stop(); setSt({ t: 'ساكت — رجعنا لسحب الأرقام', k: '' }); } prev.current = { id: null, stage: '', score: 0, tick: -1 }; return; }
    const changed = iv.id !== p.id || iv.stage !== p.stage;
    const score = (iv.score?.[0] || 0) + (iv.score?.[1] || 0);
    if (changed && iv.preload) snd.prefetch(abs(iv.preload)); // جاهز قبل «ابدأ»
    if (iv.type === 'duel' && iv.id === p.id && score > p.score) snd.fx.point();
    if (changed) {
      const name = iv.item.title || iv.item.answer || TYPE_LABEL[iv.type];
      if (iv.stage === 'title') { snd.stop(); snd.fx.sting(); }
      else if (iv.stage === 'spun') snd.fx.spin();
      else if (iv.stage === 'live') {
        if (iv.audio) snd.clip(abs(iv.audio.url), iv.type === 'karaoke' ? `كاريوكي «${iv.item.title}»` : TYPE_LABEL[iv.type], iv.audio.at, iv.audio.offset, serverNow, iv.type === 'karaoke');
        else if (iv.type !== 'karaoke') snd.fx.think();
      } else if (iv.stage === 'rating') { snd.stop(); snd.fx.think(); }
      else if (iv.stage === 'reveal') { if (iv.audio) snd.clip(abs(iv.audio.url), `الجواب: «${name}»`, iv.audio.at, 0, serverNow); else { snd.stop(); snd.fx.chime(); } }
      else if (iv.stage === 'winner') { snd.stop(); snd.fx.fanfare(); }
      else if (iv.stage === 'prize') snd.fx.chime();
    }
    prev.current = { id: iv.id, stage: iv.stage, score, tick: changed ? -1 : p.tick };
  }, [iv, on, snd]);

  // تكتكة آخر ٥ ثوانٍ للجواب من التطبيق
  useEffect(() => {
    if (!snd || !on) return;
    const T = workerTimers();
    T.setInterval(() => {
      const x = ivRef.current; if (!x || x.stage !== 'live' || x.mode !== 'app' || !x.item.options || !x.t0) return;
      const left = secsLeft(x, serverNow());
      if (left <= 5 && left > 0 && left !== prev.current.tick) { prev.current.tick = left; snd.fx.tick(); }
    }, 200);
    return () => T.close();
  }, [on, snd]);

  if (!embedded) {
    if (game === undefined || tok === null) return <div style={{ position: 'fixed', inset: 0, background: '#050505' }} />;
    if (!tok) return <div dir="rtl" style={{ position: 'fixed', inset: 0, background: '#050505', color: '#efe8da', display: 'grid', placeItems: 'center', fontFamily: 'Tajawal, sans-serif', padding: 24, textAlign: 'center' }}>
      <div><p style={{ fontSize: 18, marginBottom: 14 }}>ادخل بحساب الطاقم أوّلاً</p>
        <Link href={`/admin/login?next=${encodeURIComponent('/bingo/sound' + (game ? `?game=${game}` : ''))}`} style={{ color: '#C5A059', fontWeight: 700 }}>دخول الطاقم ←</Link></div></div>;
  }

  const g = s?.game;
  const body = <>
    <p style={{ margin: 0, color: '#9a8f7e' }}>{g ? `${g.title} · ${g.status === 'ended' ? 'انتهت' : 'شغّالة'}` : 'ما في لعبة بنغو مفتوحة الآن (بتنلقط لحالها أوّل ما تنفتح)'}{err ? ` · ${err}` : ''}</p>
    {!on ? (!embedded && <button type="button" onClick={() => { snd?.ensure(); snd?.fx.chime(); setOn(true); }}
      style={{ minHeight: 64, borderRadius: 16, border: '1px solid #C5A059', background: '#C5A059', color: '#110d08', fontSize: 20, fontWeight: 800 }}>شغّل الصوت</button>)
      : <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" onClick={() => snd?.fx.chime()} style={{ minHeight: 44, borderRadius: 12, border: '1px solid #2a241c', background: '#1a1612', color: '#efe8da', padding: '0 14px' }}>جرّب صوت الفقرات</button>
        <button type="button" onClick={() => snd?.stop()} style={{ minHeight: 44, borderRadius: 12, border: '1px solid #5a1c1c', background: '#1a1212', color: '#f0a3a6', padding: '0 14px' }}>أسكت الفقرة الآن</button></div>}
    <div style={{ border: '1px solid #2a241c', borderRadius: 14, padding: 14, background: '#0b0a08', display: 'grid', gap: 6 }}>
      <b style={{ color: st.k === 'bad' ? '#f0a3a6' : st.k === 'on' ? '#ecd398' : '#efe8da' }}>الصوت: {st.t}</b>
      <span style={{ color: '#9a8f7e', fontSize: 14 }}>{iv ? `الفقرة: ${TYPE_LABEL[iv.type]} · ${iv.stage === 'live' ? 'شغّالة' : iv.stage === 'reveal' ? 'الكشف' : iv.stage === 'winner' || iv.stage === 'prize' ? 'الفائز' : 'تحضير'}${iv.stage === 'live' && iv.mode === 'app' && iv.item.options ? ` · باقي ${AR(secsLeft(iv, serverNow()))} ث` : ''}` : 'ما في فقرة الآن — بين الأرقام الصوت ساكت'}</span>
    </div>
    {!!log.length && <pre style={{ margin: 0, padding: 12, border: '1px solid #2a241c', borderRadius: 12, background: '#0b0a08', color: '#9a8f7e', fontSize: 12.5, whiteSpace: 'pre-wrap', direction: 'rtl' }}>{log.join('\n')}</pre>}
  </>;

  if (embedded) return <section dir="rtl" style={{ display: 'grid', gap: 10, marginTop: 18, paddingTop: 14, borderTop: '1px solid #2a241c' }}>
    <h2 style={{ margin: 0 }}>🎤 صوت فقرات البنغو</h2>
    {body}
  </section>;

  return <div dir="rtl" style={{ minHeight: '100vh', background: '#050505', color: '#efe8da', fontFamily: 'Tajawal, system-ui, sans-serif', padding: '20px max(16px, env(safe-area-inset-right))' }}>
    <div style={{ maxWidth: 640, margin: '0 auto', display: 'grid', gap: 14 }}>
      <h1 style={{ margin: 0, font: '700 30px Amiri, serif', color: '#C5A059' }}>🔊 صوت الفقرات</h1>
      {body}
      <p style={{ margin: 0, color: '#9a8f7e', fontSize: 13.5 }}>خلّي هالصفحة مفتوحة على اللابتوب الموصول بالسمّاعات طول الليلة. المقاطع بتبدأ مع الشاشة بنفس اللحظة.</p>
    </div>
  </div>;
}
