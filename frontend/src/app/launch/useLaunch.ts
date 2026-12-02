'use client';
// 🎬 حالة عرض ليلة الإطلاق: سؤالٌ دوريّ للسيرفر + فرق ساعة الجهاز عن ساعة السيرفر
// (كلّ الشاشات تحسب التوقيت من stageAt بساعة السيرفر، فتتحرّك معاً)
import { useCallback, useEffect, useRef, useState } from 'react';

export const API = process.env.NEXT_PUBLIC_API_URL || '';

export const staffToken = () => {
  try { return localStorage.getItem('token') || localStorage.getItem('leader_token') || ''; } catch { return ''; }
};

/** role: من يسأل (للأضواء في جهاز الليدر) — tv · guest · sound. playing: ما يشغّله لابتوب الصوت الآن.
 *  clip: «seq|key|بدؤه الفعليّ بساعة السيرفر» من لابتوب الصوت — الشاشات تضيء الكلمات منه */
export function useLaunch<T = any>(pollMs = 800, staff = false, role?: 'tv' | 'guest' | 'sound', playing?: () => string, clip?: () => string) {
  const [state, setState] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const offset = useRef(0);
  // فرق الساعة من أقصر رحلة بين آخر ٣٠ سؤالاً (كما يفعل NTP): أقلّ تذبذباً من آخر سؤالٍ وحده
  const samples = useRef<{ rtt: number; off: number }[]>([]);
  const [, tick] = useState(0);
  const playRef = useRef(playing); playRef.current = playing;
  // الإيقاف المؤقّت (حكاية نجوى والكروت): «ساعة العرض» = ساعة السيرفر ناقص ما توقّف، وتقف عند لحظة الإيقاف
  const pauseRef = useRef<{ at: number | null; total: number } | null>(null);
  const clipRef = useRef(clip); clipRef.current = clip;

  const pull = useCallback(async () => {
    const t0 = Date.now();
    try {
      const q = new URLSearchParams();
      if (!staff) { const k = previewKey(); if (k) q.set('k', k); }
      if (role === 'sound') { q.set('r', 'sound'); q.set('p', playRef.current?.() || ''); const a = clipRef.current?.(); if (a) q.set('a', a); }
      else if (role) { q.set('r', role); q.set('c', deviceId()); }
      const qs = q.toString() ? `?${q}` : '';
      // جوّال الضيف يرسل رمز الأدمن إن وُجد (تجربة الدخول من التطبيق قبل يوم الإطلاق)؛ غيره يبقى عامّاً
      const adm = role === 'guest' ? adminToken() : '';
      const r = await fetch(`${API}/api/launch-show/${staff ? 'control/state' : 'state'}${qs}`, {
        cache: 'no-store', headers: staff ? { Authorization: `Bearer ${staffToken()}` } : adm ? { Authorization: `Bearer ${adm}` } : undefined,
      });
      const t1 = Date.now();
      if (r.status === 401 || r.status === 403) { setError('auth'); return; }
      // 🏁 انتهت ليلة الإطلاق: الضيف يعود لرئيسيّة التطبيق، والتلفاز للصفحة الأولى
      if (r.status === 410 && !staff) { window.location.replace(role === 'guest' ? '/player/home' : '/'); return; }
      const b = await r.json();
      if (!r.ok) throw new Error(b?.error || 'تعذّر الاتّصال');
      const rtt = t1 - t0;
      if (typeof b.now === 'number') {
        const xs = samples.current; xs.push({ rtt, off: b.now - (t0 + t1) / 2 }); if (xs.length > 30) xs.shift();
        offset.current = xs.reduce((p, x) => (x.rtt < p.rtt ? x : p)).off;
      }
      if (typeof b.pk === 'string') runtimeKey = b.pk;
      pauseRef.current = b.pause && typeof b.pause === 'object' ? { at: typeof b.pause.at === 'number' ? b.pause.at : null, total: Number(b.pause.total) || 0 } : null;
      setError(null);
      setState(b);
    } catch (e: any) { setError(e?.message || 'تعذّر الاتّصال'); }
  }, [staff, role]);

  useEffect(() => {
    let alive = true; let h: any;
    const loop = async () => { if (!alive) return; await pull(); h = setTimeout(loop, pollMs); };
    loop();
    const t = setInterval(() => tick(x => x + 1), 200);
    return () => { alive = false; clearTimeout(h); clearInterval(t); };
  }, [pull, pollMs]);

  /** ساعة العرض: كلّ التوقيتات (الختم، الكلمة المضاءة، مقاطع الصوت) تُحسب منها، فتقف كلّها مع الإيقاف المؤقّت */
  const serverNow = useCallback(() => {
    const raw = Date.now() + offset.current; const p = pauseRef.current;
    return p ? (p.at ?? raw) - p.total : raw;
  }, []);
  /** ساعة السيرفر الحقيقيّة (لا تقف): للعدّ التنازليّ وما شابه */
  const realNow = useCallback(() => Date.now() + offset.current, []);
  return { state, error, serverNow, realNow, refresh: pull };
}

/** مفتاح المعاينة من رابط الشاشة (?k=…) — للتجربة قبل يوم الإطلاق فقط.
 *  وللأدمن داخل التطبيق يصل من الخادم نفسه (pk) لأنّ رابط التطبيق بلا مفتاح. */
let runtimeKey = '';
export function previewKey() {
  try { return new URLSearchParams(window.location.search).get('k') || runtimeKey; } catch { return runtimeKey; }
}

/** رمز لوحة التحكّم إن كان صاحبه أدمن (يُحفظ عند دخول لاعبٍ مرتبطٍ بحساب موظّف) */
export function adminToken() {
  try {
    const t = localStorage.getItem('token') || '';
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    return t && u?.role === 'admin' ? t : '';
  } catch { return ''; }
}

/** حساب اللاعب المسجّل في هذا الجهاز (التطبيق المثبّت أو أندرويد يزرعه في الصفحة) */
export function playerAccount(): { playerId: number; name: string; phone: string; token: string } | null {
  try {
    const a = JSON.parse(localStorage.getItem('mafia_player_auth') || 'null');
    return a?.token && a?.playerId ? a : null;
  } catch { return null; }
}

/** الصفحة تعمل داخل التطبيق المثبّت من المتصفّح (أندرويد يفتحه حين يُمسح رمز التلفاز إن كان مثبّتاً) */
export function standalone() {
  try { return window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true; } catch { return false; }
}

/** فُتحت الصفحة من داخل تطبيق اللاعب؟ (بطاقة الرئيسيّة، أو شاشة أندرويد، أو التطبيق المثبّت نفسه) */
export function inApp() {
  try { return new URLSearchParams(window.location.search).get('from') === 'app' || !!(window as any).MafiaApp || standalone(); } catch { return false; }
}

/** آيفون في سفاري (لا التطبيق المثبّت): الرمز لا يفتح التطبيق هناك أبداً، وسفاري لا يعرف حساب التطبيق */
export function iosBrowser() {
  try { return /iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone(); } catch { return false; }
}

/** الرجوع إلى التطبيق: أندرويد يُغلق شاشته، والويب المثبّت يعود للرئيسيّة */
export function backToApp() {
  try { const ch = (window as any).MafiaApp; if (ch?.postMessage) { ch.postMessage('close'); return; } } catch { /* */ }
  window.location.assign('/player/home');
}
export function previewQuery() { const k = previewKey(); return k ? `?k=${encodeURIComponent(k)}` : ''; }
export const cardSrc = (src: string) => src + previewQuery();

export const toAr = (v: number | string) => String(v).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

export function deviceId() {
  try {
    let d = localStorage.getItem('launch_device');
    if (!d) { d = (crypto as any).randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`; localStorage.setItem('launch_device', d!); }
    return d!;
  } catch { return `tmp-${Math.random().toString(36).slice(2, 12)}`; }
}

/** الوقت المتبقّي «س:د:ث» بالأرقام العربيّة */
export function countdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return toAr(h > 0 ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`);
}

export type Line = { t: number; text: string; kind?: 'narr' | 'verse' };
/** ws/we: بداية كلّ كلمة من كلمات الحكاية ونهايتها (ثوانٍ من بدء صوت نجوى)؛ at: بدؤه الفعليّ بساعة السيرفر */
export type Prophecy = { lead?: number; lines: Line[]; ws?: number[] | null; we?: number[] | null; at?: number | null };
export type Card = { key: string; name: string; slogan: string; text: string; entry: string; image: string; wt?: number[] | null; ws?: number[] | null; we?: number[] | null };

/** متى يبدأ لابتوب الصوت مقاطع الراوي بعد ضغطة الليدر (ثوانٍ من stageAt) — الشاشات تحسب منها ظهور الكلمات */
export const CUE = { intro: 0.8, card: 1.0 };
