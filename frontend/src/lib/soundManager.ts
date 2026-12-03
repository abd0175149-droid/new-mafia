// ══════════════════════════════════════════════════════
// 🔊 Sound Manager — مدير الأصوات المركزي
// يجلب الأصوات المخصصة من السيرفر ويشغلها مع Fallback
// ══════════════════════════════════════════════════════

const API_URL = process.env.NEXT_PUBLIC_API_URL || '';

// ── خريطة الأصوات المخصصة (يتم تحميلها مرة واحدة) ──
let customSoundMap: Record<string, string> = {};
let preloadedAudios: Record<string, HTMLAudioElement> = {};
let isLoaded = false;

// ── الأصوات الحالية التي تعمل (للتحكم بالإيقاف) ──
let ambientAudio: HTMLAudioElement | null = null;
let ambientKey: string | null = null;
/** مستوى الفراش كما أرسله الموجّه — تُعيده `retryAmbient` بدل حسابه محلّيّاً. */
let ambientVol: number | null = null;
/**
 * المفتاح الذي **يريده** الموجّه للقاعة — مستقلٌّ عن كتم جهازه وعن وجود الملفّ محلّيّاً.
 * 🔴 `ambientKey` يسقط حين يكتم الموجّه جهازه (setLocalMuted توقف فراشه)، فكان مقبضُ
 *    المستوى يصمت عن القاعة كلّها لأنّه يفحص ما يعزفه الجهاز لا ما يريده للقاعة.
 */
let intendedAmbientKey: string | null = null;
/** مدّة التشغيل القصوى لكلّ مفتاح (مللي ثانية) — من لوحة الأصوات؛ غيابها = المقطع كاملاً. */
let customSoundDur: Record<string, number> = {};
/** فراشٌ مقطوعُ المدّة انتهى — لا يُعاد عند اللمسة ولا عند وصول الخريطة. */
let ambientDone = false;
let ambientCapTimer: ReturnType<typeof setTimeout> | null = null;

// ── الأصوات المقطعية الجارية (one-shot) — تُتعقَّب ليمكن إيقافها (مثل أغنية الفوز عند العودة للوبي) ──
// 🔑 مقطعٌ جارٍ ← مفتاحُه. كان مجرّدَ مجموعةٍ بلا هويّة، فاستحال إعادةُ حساب
//    مستواه حين يحرّك الموجّه المقبض: أغنيةُ الفوز تبدأ بمستوىً ويبقى مطبوعاً
//    فيها حتى تنتهي، مهما فعل بالمقبض.
const oneShotAudios: Map<HTMLAudioElement, string> = new Map();
function trackOneShot(a: HTMLAudioElement, eventKey: string): void {
  oneShotAudios.set(a, eventKey);
  a.addEventListener('ended', () => oneShotAudios.delete(a));
}

// ══════════════════════════════════════════════════════
// 🔊 مرآة الأصوات — شاشة العرض «القائد» تبثّ كل صوت لتُعيده شاشة الليدر «التابع»
// - تُسجّل شاشة العرض callback عبر setSoundMirror فتبثّ كل نداء صوت.
// - الدوالّ العامّة (المُصدَّرة) تبثّ مرّة واحدة ثم تُنفّذ الـ impl الداخلية.
// - الـ impl الداخلية (_fn) تستدعي بعضها فقط ⇒ بثّ واحد بالضبط لكل نداء، بلا حلقة.
// - المُستقبِل (الليدر) لا يُسجّل باعثاً ⇒ applyRemoteSound تستدعي impl مباشرةً بلا بثّ راجع.
// ══════════════════════════════════════════════════════
type MirrorPayload = { fn: string; args: any[]; vol?: number; to?: string };
let mirrorEmit: ((p: MirrorPayload) => void) | null = null;

export function setSoundMirror(cb: ((p: MirrorPayload) => void) | null): void {
  mirrorEmit = cb;
}

// ── تشغيل محلي: القائد (الليدر) = true فيُشغّل ويبثّ؛ التابع (العرض) = false فلا يُقرّر صوتاً بنفسه ──
// نداءات الصوت المحلية في شاشة العرض تصبح بلا مفعول؛ لكن applyRemoteSound (ما يصل من الليدر) يبقى يعمل
// لأنه يستدعي الدوالّ الداخلية (_impl) مباشرةً متجاوزاً هذه البوابة.
let localPlaybackEnabled = true;
export function setLocalPlayback(enabled: boolean): void {
  localPlaybackEnabled = enabled;
}

// ── 🔇 كتم هذا الجهاز وحده — منفصل تماماً عن البثّ للقاعة ─────────────
//
// ⚠️ لماذا يجب أن يكون منفصلاً: زرّ الكتم في شاشة الليدر كان يعود **قبل**
//    استدعاء دوالّ الصوت، والبثّ للقاعة يُطلَق من داخل تلك الدوالّ — فكتم
//    جهاز الليدر (ردّ فعل طبيعي عند صدى السماعات) كان يُسكت القاعة كلها:
//    أصوات الأطوار، والإقصاء، وأغنية الميلاد، ونغمة النصر التي دفع لاعب
//    مالاً حقيقياً ثمنها. والحالة محفوظة محلياً فتنجو عبر الجلسات.
//
//    الآن: البثّ يقع دائماً، والكتم يمنع **التشغيل المحلي فقط**.
let localMuted = false;
export function setLocalMuted(muted: boolean): void {
  localMuted = muted;
  // إسكات ما يعمل الآن على هذا الجهاز — بلا بثّ إيقاف للقاعة
  if (muted) { try { _stopOneShotSounds(); _stopAmbientSound(); } catch { /* تجاهل */ } }
}
export function isLocalMuted(): boolean { return localMuted; }

// ══════════════════════════════════════════════════════
// 🔈 AudioContext مشترَك — يُنشأ ويُستأنف عند أول تفاعل ويُعاد استخدامه لكل الأصوات المُركّبة
// إنشاء سياق جديد لكل صوت (خاصة داخل setInterval للمؤقّت) يبقى «suspended» على الجوال/Safari
// فلا يصدر صوت، كما يستنزف حدّ عدد السياقات. سياق واحد مستأنَف يحلّ المشكلتين.
// ══════════════════════════════════════════════════════
let sharedCtx: AudioContext | null = null;
function getAudioCtx(): AudioContext | null {
  try {
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) return null;
    const ctx: AudioContext = sharedCtx || (sharedCtx = new AC());
    if (ctx.state === 'suspended') { void ctx.resume().catch(() => {}); }
    return ctx;
  } catch { return null; }
}

// ── 🔕→🔊 iOS/iPadOS: الوضع الصامت يكتم Web Audio عبر السمّاعة المدمجة فقط
// (لا يكتم ملفات الوسائط HTMLAudio، والسماعات الخارجية تتجاوزه — لذا «يعمل مع سماعة فقط»).
// الحل المعروف (unmute hack): <audio> صامت يعمل بحلقة يُرقّي جلسة الصفحة لفئة «تشغيل وسائط»
// فتُسمَع أصوات Web Audio (تكّات المؤقّت/الجرس/synth) من سماعة الجهاز حتى مع الوضع الصامت.
let silentKeepAlive: HTMLAudioElement | null = null;
function buildSilentWavUrl(seconds = 0.5): string {
  const rate = 8000;
  const n = Math.floor(rate * seconds);
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  w(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);   // صمت PCM 8-bit
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
function startSilentKeepAlive(): void {
  try {
    if (!silentKeepAlive) {
      const a = new Audio(buildSilentWavUrl());
      a.loop = true;
      (a as any).playsInline = true;
      silentKeepAlive = a;
      // iOS يوقف الصوت عند إخفاء الصفحة — أعد تشغيله واستئناف السياق عند العودة
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            silentKeepAlive?.play().catch(() => {});
            if (sharedCtx && sharedCtx.state === 'suspended') { void sharedCtx.resume().catch(() => {}); }
          }
        });
      }
    }
    silentKeepAlive.play().catch(() => {});
  } catch {}
}

/** تشغيل صوت محلياً على هذا الجهاز فقط — بلا بثّ للمرآة (لتنبيهات الليدر السرّية كتنبيه فتح قائمة المافيا). */
export function playLocalSound(eventKey: string): void {
  _playGameSound(eventKey);
}

/** يُهيّئ/يستأنف السياق الصوتي — يجب استدعاؤه داخل معالج تفاعل (نقرة/لمسة) لفكّ الحظر على الجوال. */
export function primeAudio(): void {
  const c = getAudioCtx();
  if (c && c.state === 'suspended') { void c.resume().catch(() => {}); }
  startSilentKeepAlive();   // يفكّ كتم Web Audio على سماعة iPad في الوضع الصامت
}

// ══════════════════════════════════════════════════════
// 📥 تحميل خريطة الأصوات المخصصة من السيرفر
// يُستدعى مرة واحدة عند فتح شاشة العرض
// ══════════════════════════════════════════════════════
// 📣 من يريد أن يعرف متى صارت الخريطةُ جاهزة (أو تحدّثت) — أثرُ الفراش في صفحة
//    الموجّه يحتاجها: قرارُه «ملفٌّ أم صمت» يعتمد على خريطةٍ قد تصل بعد أوّل طور.
const mapListeners: Set<() => void> = new Set();
export function onSoundMapReady(cb: () => void): () => void {
  mapListeners.add(cb);
  if (isLoaded) { try { cb(); } catch { /* تجاهل */ } }
  return () => { mapListeners.delete(cb); };
}

let loadAttempt = 0;
let loadRetryTimer: ReturnType<typeof setTimeout> | null = null;
export async function loadSoundMap(): Promise<void> {
  if (isLoaded) return;
  try {
    const res = await fetch(`${API_URL}/api/sounds/active-map`);
    const data = await res.json();
    if (!data?.success) throw new Error('active-map: success=false');
    const nextMap: Record<string, string> = (data.map && typeof data.map === 'object') ? data.map : {};
    const nextPre: Record<string, HTMLAudioElement> = {};
    // Pre-load كل الملفات الصوتية
    for (const [key, url] of Object.entries(nextMap)) {
      try {
        const audio = new Audio(`${API_URL}${url}`);
        audio.preload = 'auto';
        audio.load();
        nextPre[key] = audio;
      } catch {}
    }
    // 🔴 التبديل بعد اكتمال البناء: كانت الخريطة تُفرَّغ قبل الجلب، فبين الطلب وردّه
    //    نافذةٌ يصل فيها صوتٌ من الموجّه إلى خريطةٍ فارغة ويضيع.
    customSoundMap = nextMap;
    preloadedAudios = nextPre;
    customSoundDur = {};
    if (data.durations && typeof data.durations === 'object') {
      for (const [k, v] of Object.entries(data.durations as Record<string, unknown>)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) customSoundDur[k] = n;
      }
    }
    isLoaded = true;
    loadAttempt = 0;
    const count = Object.keys(customSoundMap).length;
    if (count > 0) console.log(`🔊 SoundManager: Loaded ${count} custom sound(s)`);
    resumePendingAmbient();
    mapListeners.forEach((cb) => { try { cb(); } catch { /* مستمعٌ يرمي لا يمنع البقيّة */ } });
  } catch (err) {
    // 🔴 كان الفشلُ يُعلَّم «محمَّلاً»: عثرةُ شبكةٍ واحدة عند فتح الشاشة تُبقيها
    //    بخريطةٍ فارغة طوال الليلة — كلُّ ما يصل من الموجّه بلا ملفٍّ فصامت.
    //    الآن يُعاد الجلبُ بتصاعدٍ (٢ث…٣٠ث) حتى ينجح، ويُستأنف الفراشُ المعلّق.
    loadAttempt++;
    const delay = Math.min(30000, 2000 * 2 ** Math.min(loadAttempt - 1, 4));
    console.warn(`⚠️ SoundManager: فشل تحميل الخريطة — إعادة بعد ${delay}ms`, err);
    if (loadRetryTimer) clearTimeout(loadRetryTimer);
    loadRetryTimer = setTimeout(() => { loadRetryTimer = null; void loadSoundMap(); }, delay);
  }
}

/**
 * فراشٌ طُلب قبل وصول الخريطة (أو رُفض تشغيلُه) يُعاد فورَ توفّر ملفّه — بمستوى الموجّه.
 * تتجاوز بوّابة التشغيل المحلّيّ كما تفعل applyRemoteSound: الشاشةُ لا تُقرّر، لكنّها تُنفّذ ما قُرّر.
 */
function resumePendingAmbient(): void {
  if (!ambientKey || localMuted || ambientDone) return;
  if (ambientAudio && !ambientAudio.paused) return;
  if (!customSoundMap[ambientKey]) return;
  const prev = volOverride;
  volOverride = ambientVol;
  try { _playAmbientSound(ambientKey); } finally { volOverride = prev; }
}

/**
 * يُعيد بثَّ فراش الطور الجاري إلى **شاشةٍ بعينها** — بلا أن يمسّ التشغيلَ المحلّيّ
 * ولا فراشَ الشاشات الأخرى. تُنادى حين تنضمّ شاشةٌ وسطَ الطور (أو يعود اتصالُها).
 */
export function resendAmbientTo(socketId: string): boolean {
  const key = intendedAmbientKey ?? ambientKey;
  if (!key || !socketId || !mirrorEmit) return false;
  mirrorEmit({ fn: 'playAmbientSound', args: [key], vol: resolveVol(key), to: socketId });
  return true;
}

// ══════════════════════════════════════════════════════
// 🔊 مصدر الصوت (2026-12-03 — نفس منطق البنجو): شاشة العرض أو جهاز الليدر
// ══════════════════════════════════════════════════════
/** صوت هذا الجهاز مفتوح؟ (المتصفّح سمح بالتشغيل بعد لمسة) */
export function isAudioReady(): boolean {
  return !!sharedCtx && sharedCtx.state === 'running';
}
/** الليدر صار المصدر: شغّل فراش الطور الجاري على جهازه (بلا بثّ للقاعة) */
export function resumeLocalAmbient(): void {
  const key = intendedAmbientKey ?? ambientKey;
  if (!key || localMuted) return;
  if (ambientAudio && !ambientAudio.paused && ambientKey === key) return;
  _playAmbientSound(key);
}
/** شاشة العرض صارت المصدر: أعِد بثّ فراش الطور الجاري لكلّ شاشات الصوت */
export function resendAmbientAll(): boolean {
  const key = intendedAmbientKey ?? ambientKey;
  if (!key || !mirrorEmit) return false;
  mirrorEmit({ fn: 'playAmbientSound', args: [key], vol: resolveVol(key) });
  return true;
}

/** المدّة المضبوطة لمفتاح (مللي ثانية) أو null = المقطع كاملاً. */
export function soundDuration(eventKey: string): number | null {
  const d = customSoundDur[eventKey];
  return d && d > 0 ? d : null;
}

/**
 * يوقف العنصر بعد المدّة المضبوطة للمفتاح — بخفضٍ قصير كي لا يُقطع بحدّة.
 *
 * السقفُ الفعليّ = الأصغرُ بين ما ضبطه الأدمن وحدِّ التكرار المعلَن في
 * sound-keys (`repeatMs` ناقص هامشٍ صغير). فحدُّ التكرار يُفرض دائماً ولو لم
 * يضبط أحدٌ شيئاً — وهو ما يمنع عودةَ التراكب مع أوّل ملفٍّ جديد.
 */
const REPEAT_MARGIN_MS = 120;
function applyDurationCap(a: HTMLAudioElement, eventKey: string): void {
  const admin = customSoundDur[eventKey];
  const repeat = soundKeyDef(eventKey)?.repeatMs;
  const hard = repeat ? Math.max(150, repeat - REPEAT_MARGIN_MS) : 0;
  const cap = admin && admin > 0
    ? (hard ? Math.min(admin, hard) : admin)
    : hard;
  if (!cap || cap <= 0) return;
  const FADE = 180, STEPS = 6;
  setTimeout(() => {
    const v0 = a.volume;
    let i = 0;
    const iv = setInterval(() => {
      i++;
      try { a.volume = clampVol(v0 * (1 - i / STEPS)); } catch { /* تجاهل */ }
      if (i >= STEPS) {
        clearInterval(iv);
        try { a.pause(); a.currentTime = 0; } catch { /* تجاهل */ }
        oneShotAudios.delete(a);
      }
    }, FADE / STEPS);
  }, Math.max(0, cap - FADE));
}

// ══════════════════════════════════════════════════════
// 🔄 إعادة تحميل الخريطة (عند تحديث الأصوات من الأدمن)
// ══════════════════════════════════════════════════════
export async function reloadSoundMap(): Promise<void> {
  isLoaded = false;   // الخريطةُ القديمة تبقى حتى تصل الجديدة — لا نافذةَ صمت
  await loadSoundMap();
}

// ══════════════════════════════════════════════════════
// 🎵 تشغيل صوت حدث (مع Fallback للأصوات الافتراضية)
// ══════════════════════════════════════════════════════
export function playGameSound(eventKey: string): void {
  if (!localPlaybackEnabled) return;
  mirrorEmit?.({ fn: 'playGameSound', args: [eventKey], vol: resolveVol(eventKey) });
  if (!localMuted) _playGameSound(eventKey);
}
// ── مستوى الصوت لكل مفتاح (افتراضي 0.7) — أصوات المؤقّت/التصويت بمستوى كامل؛ تنبيه الليدر مخفّض لطيف ──
const VOLUME_BY_KEY: Record<string, number> = {
  timer_tick: 1.0, timer_heartbeat_fast: 1.0, timer_heartbeat_slow: 0.9, timer_buzzer: 1.0,
  vote_cast: 1.0, vote_shift: 0.9, voting_complete: 0.9,
  leader_gallery_alert: 0.5, leader_departure_alert: 0.6,
};


// ══════════════════════════════════════════════════════
// 🎚️ مازج الصوت — خمس فئات، لكلٍّ مستوى
//
// 🔴 المستوى **حاصل ضرب** لا استبدال: `فئة × مفتاح`. خفضُ فئة المؤقّت إلى
//    النصف يُبقي التدرّج بين التكّة (1.0) والنبض البطيء (0.9) بدل أن يسوّيهما.
//
// 🔴 والمقابض تضبط **القاعة والموجّه معاً** (قرار المالك): المستوى يُحسب عند
//    الموجّه ويُرسَل مع البثّ فتُشغّله الشاشة به. مقبضٌ واحدٌ لكلّ فئة ولا حيرة
//    أيّهما يعمل. وزرّ الكتم يبقى لحالته الخاصّة: «كتم جهازي والقاعة تسمع».
//
// 🔴 والفئتان الأخيرتان تنبيهان للموجّه وحده — لا تُبثّان للقاعة أصلاً
//    (playLocalSound لا يمرّ بالمرآة)، فمستواهما شأن أذنه لا شأن الطاولة.
// ══════════════════════════════════════════════════════

// 🔑 الفئاتُ والكتالوج من المصدر الواحد — lib/sound-keys.ts. لا قائمةَ ثانية هنا.
export {
  SOUND_CATEGORIES, CATEGORY_GROUPS, DEFAULT_LEVELS, categoryOfKey as categoryOf,
  keysOfCategory, soundKeyDef, ALL_SOUND_KEYS,
} from './sound-keys';
export type { SoundCategory, CategoryDef, CategoryGroup } from './sound-keys';
import {
  SOUND_CATEGORIES as _CATS, DEFAULT_LEVELS as _DEFAULTS, LEGACY_LEVEL_MAP,
  categoryOfKey, keysOfCategory, soundKeyDef, type SoundCategory as _Cat,
} from './sound-keys';
type SoundCategory = _Cat;
const SOUND_CATEGORIES = _CATS;
const DEFAULT_LEVELS = _DEFAULTS;
const categoryOf = categoryOfKey;

/** المستوى الأساسيّ لفراش الخلفيّة قبل ضربه بالفئة (وعند الخفض التلقائيّ). */
const AMBIENT_BASE = 1.0;
const AMBIENT_DUCK = 0.27;   // 0.08/0.3 — نفس النسبة القديمة، محفوظةً كنسبة لا رقماً

const LEVELS_KEY = 'mafia_sound_levels';
let levels: Record<SoundCategory, number> = { ...DEFAULT_LEVELS };

(function loadLevels() {
  try {
    const raw = localStorage.getItem(LEVELS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    // 🔄 هجرةٌ من الفئات السبع القديمة: كي لا يفقد الموجّه ضبطَه عند التحديث.
    //    القديم الذي كان يحكم عدّة فئاتٍ جديدة يُنسخ إليها كلِّها.
    const legacySeen = new Set<SoundCategory>();
    for (const [oldKey, targets] of Object.entries(LEGACY_LEVEL_MAP)) {
      const v = parsed?.[oldKey];
      if (typeof v !== 'number' || v < 0 || v > 1) continue;
      for (const t of targets) {
        // مقبضُ المراقبة يأخذ متوسّط مقبضَيه القديمين لا آخرَهما
        if (t === 'monitor' && legacySeen.has(t)) levels[t] = (levels[t] + v) / 2;
        else levels[t] = v;
        legacySeen.add(t);
      }
    }
    // القيمُ الجديدة (إن وُجدت) تعلو الهجرة
    for (const c of SOUND_CATEGORIES) {
      const v = parsed?.[c.key];
      if (typeof v === 'number' && v >= 0 && v <= 1) levels[c.key] = v;
    }
  } catch { /* تصفّح خاصّ أو قيمة تالفة — تبقى الافتراضيّات */ }
})();

export function getSoundLevels(): Record<SoundCategory, number> { return { ...levels }; }
export function getDefaultSoundLevels(): Record<SoundCategory, number> { return { ...DEFAULT_LEVELS }; }

export function setSoundLevel(cat: SoundCategory, v: number): void {
  levels[cat] = Math.max(0, Math.min(1, v));
  try { localStorage.setItem(LEVELS_KEY, JSON.stringify(levels)); } catch { /* تصفّح خاصّ */ }
  syncAmbientVolume(cat);
  // 🔴 والمقاطعُ الجارية معه: مقبضُ الاحتفالات لا معنى له إن لم يُخفض أغنيةَ
  //    الفوز **وهي تُعزف** — تلك اللحظةُ الوحيدة التي يمدّ فيها الموجّهُ يدَه إليه.
  //    والبثُّ غيرُ مشروطٍ بوجود صوتٍ محلّيّ: جهازُه قد يكون مكتوماً والقاعةُ تسمع.
  if (localPlaybackEnabled) mirrorEmit?.({ fn: 'setCategoryLevel', args: [cat, levels[cat]] });
  applyLevelToActive(cat);
}

/**
 * 🔴 فراش الخلفيّة يتغيّر **وهو يعمل**. خلاف النغمة العابرة، الفراش
 * يستمرّ دقائق — فمستوىً يسري على «المرّة القادمة» لا ينفع موجّهاً
 * يخفض صوتاً يزاحم الطاولة الآن. ويُبَثّ للقاعة فتتغيّر معه.
 */
function syncAmbientVolume(cat?: SoundCategory): void {
  // 🔴 البثُّ أوّلاً وعلى ما **يريده** الموجّه للقاعة: كان مشروطاً بـ ambientAudio
  //    المحلّيّ، وكتمُ جهازه يُسقطه — فمقبضٌ يعمل والجهاز مسموع، ويصمت وهو مكتوم.
  const hallKey = intendedAmbientKey ?? ambientKey;
  if (hallKey && (!cat || categoryOf(hallKey) === cat)) {
    mirrorEmit?.({ fn: 'setAmbientVolume', args: [], vol: resolveVol(hallKey) * AMBIENT_BASE });
  }
  if (!ambientKey || !ambientAudio) return;
  if (cat && categoryOf(ambientKey) !== cat) return;
  try { ambientAudio.volume = clampVol(resolveVol(ambientKey) * AMBIENT_BASE); } catch { /* تجاهل */ }
}

/** يُطبّق مستوى الموجّه على فراش الشاشة الجاري — ويحفظه مرجعاً للخفض والاستئناف. */
function _setAmbientVolume(): void {
  const v = volOverride;
  if (typeof v !== 'number') return;
  ambientVol = v;
  if (!ambientAudio) return;
  try { ambientAudio.volume = clampVol(v); } catch { /* تجاهل */ }
}

/**
 * مستوى الفراش المرجعيّ للخفض والرفع التلقائيَّين.
 * 🔴 على الشاشة التابعة هو **ما أرسله الموجّه** لا حسابُها: مستوى الموجّه يركب رسالةَ
 *    التشغيل وحدها، فكان الرفعُ بعد كلّ صوتِ حدثٍ يُعيد فراشَ القاعة إلى افتراضيّات
 *    الشاشة — والموجّه يرى مقبضه على ٣٠٪ والقاعة تسمع ٧٠٪ «أحياناً».
 */
function ambientBaseVol(): number {
  if (!localPlaybackEnabled && ambientVol != null) return ambientVol;
  return ambientKey ? resolveVol(ambientKey) : 0;
}

export function resetSoundLevels(): void {
  levels = { ...DEFAULT_LEVELS };
  try { localStorage.setItem(LEVELS_KEY, JSON.stringify(levels)); } catch { /* تصفّح خاصّ */ }
  syncAmbientVolume();
}

// 🔴 المستوى الواصل من الموجّه يعلو حساب الشاشة: الشاشة جهازٌ آخر بلا إعدادات
//    الموجّه، فلو حسبت بنفسها لسمعت القاعة مستوىً غير الذي ضبطه.
let volOverride: number | null = null;

// 🎚️ مستوياتُ الموجّه كما بثّها — للشاشة التابعة وحدَها.
//
// 🔴 كانت الشاشةُ تعتمد مستوى الرسالة الواصلة مع كلّ صوت، وهذا يكفي لما يُبَثّ.
//    لكنّها تعزف شيئاً **بنفسها**: نغمةَ النصر المشتراة. تلك لا رسالةَ لها،
//    فكانت تُعزف بمستوىً مطبوعٍ في الشيفرة (0.9) لا يمسّه مقبضُ الاحتفالات.
const remoteLevels: Partial<Record<SoundCategory, number>> = {};
function _setCategoryLevel(cat: string, level: number): void {
  const c = cat as SoundCategory;
  if (!SOUND_CATEGORIES.some(x => x.key === c)) return;
  if (!Number.isFinite(level)) return;
  remoteLevels[c] = Math.max(0, Math.min(1, level));
  applyLevelToActive(c);
}

/** يُعيد حساب مستوى كلّ ما يعمل الآن في هذه الفئة — الفراشُ والمقاطع. */
function applyLevelToActive(cat: SoundCategory): void {
  if (ambientAudio && ambientKey && categoryOf(ambientKey) === cat) {
    ambientVol = resolveVol(ambientKey);
    try { ambientAudio.volume = clampVol(ambientVol * AMBIENT_BASE); } catch { /* تجاهل */ }
  }
  oneShotAudios.forEach((key, el) => {
    if (categoryOf(key) !== cat) return;
    try { el.volume = clampVol(resolveVol(key)); } catch { /* تجاهل */ }
  });
}

/**
 * المستوى النهائيّ لمفتاح — أو ما فرضه الموجّه إن كنّا شاشةً تابعة.
 *
 * 🔴 وفراش الخلفيّة معامله ١ لا ٠٫٧. الافتراضيّ ٠٫٧ وُضع للنغمات العابرة كي
 *    لا تصكّ الأذن، لكنّ الفراش لا مفتاحَ له في VOLUME_BY_KEY — فكان يُضرب
 *    بـ٠٫٧ صامتاً: المقبض يقول ٣٠٪ والقاعة تسمع ٢١٪، والخفض التلقائيّ ٥٫٧٪
 *    بدل ٨٪. أي أنّ إدخال الفراش في المازج خفضه ٣٠٪ عمّا كان — وهو ما يُفقد
 *    فراشاً هادئاً وسط طاولةٍ تتجادل. مستوى الفئة **هو** مستوى الفراش.
 */
function resolveVol(eventKey: string): number {
  if (volOverride != null) return volOverride;
  const keyMul = VOLUME_BY_KEY[eventKey] ?? (eventKey.startsWith('ambient_') ? 1 : 0.7);
  const cat = categoryOf(eventKey);
  // على الشاشة التابعة: مستوى الموجّه يعلو افتراضيّاتها المحلّيّة
  const lvl = (!localPlaybackEnabled && remoteLevels[cat] != null) ? (remoteLevels[cat] as number) : levels[cat];
  return lvl * keyMul;
}

/** حارسٌ للإسناد: volume خارج [0,1] أو NaN يرمي فيُسكت الفراش بلا أثر. */
function clampVol(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.3;
}

/**
 * 🔊 أصواتٌ «إضافيّة» لا تُسكت غيرَها ولا تُحسب مقاطعَ رئيسيّة: تكّةُ المؤقّت
 *    ونقرةُ التصويت تتكرّران عشرات المرّات في الدقيقة، فلو أسكتت كلُّ واحدةٍ ما
 *    قبلها لقطعت تكّةُ الثانية أغنيةَ الفوز.
 */
function isAdditiveKey(eventKey: string): boolean {
  const c = categoryOf(eventKey);
  return c === 'timer' || c === 'votes';
}

function _playGameSound(eventKey: string): void {
  // 🔴 الصوتُ الجديد يُسكت الجاري. كان كلُّ صوتٍ يُضاف فوق ما قبله: نغمةُ إقصاء
  //    العنقاء تُكمل فوق افتتاحيّة الليل، وأغنيةُ الفوز تُعزف فوق كلّ شيء —
  //    فتسمع الطاولةُ ثلاثةَ أصواتٍ معاً ولا تفهم أيَّها يعنيها.
  if (!isAdditiveKey(eventKey)) { _stopOneShotSounds(); stopSynths(); }
  const vol = resolveVol(eventKey);
  // أولاً: فحص الأصوات المخصصة
  if (customSoundMap[eventKey]) {
    try {
      const audio = preloadedAudios[eventKey];
      if (audio) {
        // إنشاء نسخة جديدة لتجنب تداخل التشغيل
        const clone = audio.cloneNode(true) as HTMLAudioElement;
        clone.volume = vol;
        trackOneShot(clone, eventKey);
        clone.play().catch(() => {});
        applyDurationCap(clone, eventKey);
        return;
      }
      // Fallback: تحميل مباشر
      const newAudio = new Audio(`${API_URL}${customSoundMap[eventKey]}`);
      newAudio.volume = vol;
      trackOneShot(newAudio, eventKey);
      newAudio.play().catch(() => {});
      applyDurationCap(newAudio, eventKey);
      return;
    } catch {}
  }

  // ثانياً: تشغيل الصوت الافتراضي (Web Audio API) — بنفس المستوى المحسوب
  playDefaultSound(eventKey, vol);
}

// ══════════════════════════════════════════════════════
// 🌙 تشغيل صوت خلفي (Ambient) — يتكرر حتى الإيقاف
// ══════════════════════════════════════════════════════
export function playAmbientSound(eventKey: string): void {
  if (!localPlaybackEnabled) return;
  intendedAmbientKey = eventKey;
  mirrorEmit?.({ fn: 'playAmbientSound', args: [eventKey], vol: resolveVol(eventKey) });
  if (!localMuted) _playAmbientSound(eventKey);
}
function _playAmbientSound(eventKey: string): void {
  // 🔴 بلا ملفٍّ للمفتاح الجديد: يبقى الفراشُ الجاري ولا يُوقَف.
  //    كان الإيقافُ أوّلاً ثمّ البحثُ عن الملفّ — فطورُ الإقصاء (ambient_elimination
  //    بلا ملفّ) يُسكت خلفيّةَ النهار ويعزف لا شيء: أكثرُ لحظات الليلة توتّراً في صمتٍ
  //    تامّ، كلَّ ليلة. الآن: فراشٌ بلا ملفٍّ = «أبقِ ما يعمل»، لا «أسكِت الجميع».
  //    وإن لم يكن شيءٌ يعمل يُسجَّل المفتاحُ فقط كي تعيده retryAmbient إن رُفع ملفٌّ لاحقاً.
  if (!customSoundMap[eventKey]) {
    // يُسجَّل المستوى معه كي يُستأنف بمستوى الموجّه حين تصل الخريطة (resumePendingAmbient)
    if (!ambientAudio) { ambientKey = eventKey; ambientVol = resolveVol(eventKey); ambientDone = false; }
    return;
  }

  // إيقاف أي صوت خلفي سابق
  _stopAmbientSound();
  ambientDone = false;

  if (customSoundMap[eventKey]) {
    try {
      const audio = new Audio(`${API_URL}${customSoundMap[eventKey]}`);
      audio.loop = true;
      ambientAudio = audio;
      ambientKey = eventKey;
      // 🔴 المستوى في try خاصّته و**قبله** التسجيل، والتشغيل بعده: كان إسناد
      //    volume يسبق play داخل try واحد، فرميةٌ منه (قيمةٌ شاذّة أو NaN)
      //    تبتلع النداء كلّه فيصمت الفراش بلا أثرٍ في الطرفيّة.
      try {
        ambientVol = resolveVol(eventKey);
        audio.volume = clampVol(ambientVol * AMBIENT_BASE);
      } catch { /* يبقى الافتراضيّ */ }
      // ⏱ مدّةٌ مضبوطة للفراش = يُعزف مرّةً ثمّ يسكت — لا حلقة ولا استئناف
      const cap = customSoundDur[eventKey];
      if (cap && cap > 0) {
        audio.loop = false;
        ambientCapTimer = setTimeout(() => {
          ambientCapTimer = null;
          if (ambientAudio !== audio) return;
          try { audio.pause(); } catch { /* تجاهل */ }
          ambientDone = true;
        }, cap);
      }
      audio.play().catch(() => {});
      return;
    } catch {}
  }

  // لا يوجد صوت خلفي افتراضي — يعمل فقط بملف مخصص
  ambientKey = eventKey;
}

/**
 * يُعيد تشغيل فراش الخلفيّة الحاليّ إن كان صامتاً — بعد فكّ قفل التشغيل التلقائيّ.
 *
 * 🔴 شاشةُ العرض تابعةٌ لا تُقرّر صوتاً، فكلُّ نداءٍ محلّيّ فيها بلا مفعول
 *    (`setLocalPlayback(false)`) — وفيها «فراشٌ معلّق» يُعاد عند أوّل لمسة،
 *    وهو نداءٌ محلّيّ فلا يعمل. والنتيجة: فراشٌ يصل من الموجّه قبل أن تُلمس
 *    الشاشة يرفضه المتصفّح ولا يُعاد أبداً. هذه تتجاوز البوّابة كما تفعل
 *    `applyRemoteSound`، وتُنادى داخل معالج اللمسة.
 *
 * 🔴 وتفحص `paused` لا وجودَ الكائن: `play()` المرفوضة تترك الكائن قائماً
 *    ومتوقّفاً، فاختبارُ الوجود وحده كان سيراه «يعمل».
 */
export function retryAmbient(): boolean {
  if (!ambientKey || localMuted || ambientDone) return false;
  if (ambientAudio && !ambientAudio.paused) return false;
  // 🔴 يُعاد بمستوى الموجّه لا بحساب الشاشة: هي جهازٌ آخر بلا إعداداته،
  //    ولو حسبت بنفسها لعادت القاعةُ بمستوىً غير الذي ضُبط لها.
  const prev = volOverride;
  volOverride = ambientVol;
  try { _playAmbientSound(ambientKey); } finally { volOverride = prev; }
  return true;
}

// ══════════════════════════════════════════════════════
// ⏹️ إيقاف الصوت الخلفي
// ══════════════════════════════════════════════════════
export function stopAmbientSound(): void {
  if (!localPlaybackEnabled) return;
  intendedAmbientKey = null;
  mirrorEmit?.({ fn: 'stopAmbientSound', args: [] });
  if (!localMuted) _stopAmbientSound();
}
function _stopAmbientSound(): void {
  if (ambientCapTimer) { clearTimeout(ambientCapTimer); ambientCapTimer = null; }
  ambientDone = false;
  if (ambientAudio) {
    ambientAudio.pause();
    ambientAudio.currentTime = 0;
    ambientAudio = null;
    ambientKey = null;
    ambientVol = null;
  }
}

// ══════════════════════════════════════════════════════
// ⏹️ إيقاف كل الأصوات المقطعية الجارية (أغنية فوز، مؤثّر طويل…)
// يُستدعى عند العودة للوبي/إعادة اللعبة أو عند الكتم
// ══════════════════════════════════════════════════════
export function stopOneShotSounds(): void {
  if (!localPlaybackEnabled) return;
  mirrorEmit?.({ fn: 'stopOneShotSounds', args: [] });
  if (!localMuted) _stopOneShotSounds();
}
function _stopOneShotSounds(): void {
  oneShotAudios.forEach((_k, a) => {
    try { a.pause(); a.currentTime = 0; } catch {}
  });
  oneShotAudios.clear();
  stopSynths();
}

// ══════════════════════════════════════════════════════
// 🔉 خفض صوت الخلفية مؤقتاً (عند تشغيل حدث)
// ══════════════════════════════════════════════════════
export function duckAmbient(): void {
  if (!localPlaybackEnabled) return;
  mirrorEmit?.({ fn: 'duckAmbient', args: [] });
  if (!localMuted) _duckAmbient();
}
function _duckAmbient(): void {
  // 🔴 نسبةٌ من مستوى الفئة لا رقمٌ مطلق: من خفض الخلفيّة إلى ١٠٪
  //    كان الخفض التلقائيّ **يرفعها** إلى 0.08 بدل أن يخفضها.
  if (ambientAudio && ambientKey) {
    ambientAudio.volume = clampVol(ambientBaseVol() * AMBIENT_BASE * AMBIENT_DUCK);
  }
}

export function unduckAmbient(): void {
  if (!localPlaybackEnabled) return;
  mirrorEmit?.({ fn: 'unduckAmbient', args: [] });
  if (!localMuted) _unduckAmbient();
}
function _unduckAmbient(): void {
  if (ambientAudio && ambientKey) {
    ambientAudio.volume = clampVol(ambientBaseVol() * AMBIENT_BASE);
  }
}

// ══════════════════════════════════════════════════════
// 🎵 تشغيل صوت حدث مع Duck/Unduck تلقائي للخلفية
// ══════════════════════════════════════════════════════
export function playEventSound(eventKey: string, durationMs: number = 3000): void {
  if (!localPlaybackEnabled) return;
  mirrorEmit?.({ fn: 'playEventSound', args: [eventKey, durationMs], vol: resolveVol(eventKey) });
  if (!localMuted) _playEventSound(eventKey, durationMs);
}
function _playEventSound(eventKey: string, durationMs: number = 3000): void {
  // خفض الخلفية
  _duckAmbient();

  // تشغيل صوت الحدث
  _playGameSound(eventKey);

  // إعادة الخلفية بعد المدة — أو بعد مدّة المقطع المضبوطة إن كانت أقصر (متّسقةٌ مع القطع)
  const cap = customSoundDur[eventKey];
  const hold = cap && cap > 0 ? Math.min(cap, durationMs) : durationMs;
  setTimeout(() => _unduckAmbient(), hold);
}

// ══════════════════════════════════════════════════════
// 💀 تشغيل صوت الإقصاء حسب الدور (مع Fallback للفريق)
// ══════════════════════════════════════════════════════
const MAFIA_ROLE_KEYS = ['GODFATHER', 'SILENCER', 'CHAMELEON', 'WITCH', 'OLDER_BROTHER', 'MAFIA_REGULAR', 'DECEIVER'];

export function playEliminationSound(role: string | null): void {
  if (!localPlaybackEnabled) return;
  mirrorEmit?.({ fn: 'playEliminationSound', args: [role] });
  if (!localMuted) _playEliminationSound(role);
}
function _playEliminationSound(role: string | null): void {
  if (!role) {
    _playGameSound('elimination_citizen');
    return;
  }

  const roleUpper = role.toUpperCase();

  // 1. محاولة صوت الدور المحدد
  const roleKey = `elimination_${roleUpper.toLowerCase()}`;
  if (customSoundMap[roleKey]) {
    _playEventSound(roleKey, 5000);
    return;
  }

  // 2. Fallback لصوت الفريق
  const isMafia = MAFIA_ROLE_KEYS.includes(roleUpper);
  _playEventSound(isMafia ? 'elimination_mafia' : 'elimination_citizen', 5000);
}

// ══════════════════════════════════════════════════════
// 🌙 تشغيل صوت خلفي لخطوة ليلية (مع Fallback لـ ambient_night)
// ══════════════════════════════════════════════════════
const NIGHT_STEP_AMBIENT_MAP: Record<string, string> = {
  'GODFATHER': 'ambient_night_kill',
  'CHAMELEON': 'ambient_night_kill',
  'MAFIA_REGULAR': 'ambient_night_kill',
  'SILENCER': 'ambient_night_silence',
  'SHERIFF': 'ambient_night_investigate',
  'DOCTOR': 'ambient_night_protect',
  'NURSE': 'ambient_night_protect',
  'SNIPER': 'ambient_night_snipe',
  'ASSASSIN': 'ambient_night_assassin',
  'WITCH': 'ambient_night_witch',
  // Dynamic engine ability IDs
  'KILL': 'ambient_night_kill',
  'SILENCE': 'ambient_night_silence',
  'INVESTIGATE': 'ambient_night_investigate',
  'PROTECT': 'ambient_night_protect',
  'SNIPE': 'ambient_night_snipe',
  'DISABLE_ABILITY': 'ambient_night_witch',
  'ASSASSINATE': 'ambient_night_assassin',
};

export function playNightStepAmbient(stepType: string): void {
  if (!localPlaybackEnabled) return;
  // 🔴 المستوى يُرسَل معه كبقيّة الأصوات: كان يُبثّ عارياً فتحسبه الشاشة
  //    بمقابضها هي لا بمقابض الموجّه — فينفلت فراشُ الخطوة وحده من المازج.
  const stepKey = NIGHT_STEP_AMBIENT_MAP[stepType.toUpperCase()];
  if (stepKey && customSoundMap[stepKey]) intendedAmbientKey = stepKey;   // بلا ملفٍّ يبقى الجاري
  mirrorEmit?.({ fn: 'playNightStepAmbient', args: [stepType], vol: stepKey ? resolveVol(stepKey) : undefined });
  if (!localMuted) _playNightStepAmbient(stepType);
}
function _playNightStepAmbient(stepType: string): void {
  const stepKey = NIGHT_STEP_AMBIENT_MAP[stepType.toUpperCase()];
  if (stepKey && customSoundMap[stepKey]) {
    _playAmbientSound(stepKey);
  }
  // إذا لا يوجد صوت مخصص للخطوة → يبقى ambient_night الحالي يعمل
}

// ══════════════════════════════════════════════════════
// 🔊 الأصوات الافتراضية (Web Audio API Fallback)
// ══════════════════════════════════════════════════════
// ════════════════════════════════════════
// 🎚️ بوّابة الكسب — كي يسمع المستوى صوتُ Web Audio أيضاً
//
// 🔴 كانت الأصوات الافتراضيّة (٣٥ موضعاً) تصل ctx.destination مباشرةً،
//    فالمستوى يُطبّق على الملفّات المرفوعة وحدها. أيّ صوتٍ بلا ملفّ
//    مخصّص كان يتجاهل المازج تماماً — فيبدو المقبض معطّلاً وهو يعمل.
//
//    وعقدة الكسب **لكلّ نداء** لا واحدةٌ مشتركة: الأصوات تتداخل،
//    ومقبضٌ مشترك كان سيغيّر مستوى صوتٍ ما زال يعمل. وبناء الرسم
//    متزامنٌ داخل النداء، فالعقدة الجارية صحيحةٌ طوال بنائه.
// ════════════════════════════════════════
// 🔇 النغماتُ المركَّبة كانت **غيرَ قابلةٍ للإيقاف**: لا عنصرَ صوتٍ لها فلا تدخل
//    oneShotAudios. فنغمةُ حدثٍ مركَّبة تُكمل صداها فوق الطور التالي مهما فعلنا.
//    نتعقّب بوّابةَ كلّ نداء فنُخفِتها ونفصلها عند الإيقاف.
const activeSynthGains: Set<GainNode> = new Set();
function stopSynths(): void {
  activeSynthGains.forEach((g) => {
    try {
      const ctx = sharedCtx;
      if (ctx) {
        g.gain.cancelScheduledValues(ctx.currentTime);
        g.gain.setValueAtTime(g.gain.value, ctx.currentTime);
        g.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.08);
      }
      setTimeout(() => { try { g.disconnect(); } catch { /* مفصولةٌ سلفاً */ } }, 120);
    } catch { /* تجاهل */ }
  });
  activeSynthGains.clear();
}

let callGain: GainNode | null = null;
function dest(ctx: AudioContext): AudioNode { return callGain ?? ctx.destination; }

function playDefaultSound(eventKey: string, vol: number = 1): void {
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    const g = ctx.createGain();
    g.gain.value = Math.max(0, Math.min(1, vol));
    g.connect(ctx.destination);
    callGain = g;
    activeSynthGains.add(g);
    setTimeout(() => { activeSynthGains.delete(g); try { g.disconnect(); } catch { /* تجاهل */ } }, 8000);

    switch (eventKey) {
      // ── أحداث الليل ──
      case 'night_assassination':
      case 'morning_assassination_success': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(800, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(50, ctx.currentTime + 0.3);
        gain.gain.setValueAtTime(0.4, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.4);
        break;
      }

      // ══ 🔥 العنقاء — ثلاثةُ أصوات، لكلٍّ شكلُه ══
      // 🔴 افتراضيّاتٌ مركّبة كي لا يصمت الحدثُ قبل رفع الملفّات، ولا يُستعار
      //    صوتُ اغتيالٍ ناجحٍ لحدثٍ لم يُقتل فيه أحد.

      // نهوضٌ: صعودٌ من القرار — تردّدٌ يرتفع مع رنينٍ متأخّر
      case 'morning_phoenix_rebirth': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(120, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(900, ctx.currentTime + 0.55);
        gain.gain.setValueAtTime(0.05, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.38, ctx.currentTime + 0.35);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 1.0);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 1.0);
        break;
      }

      // احتراق: ضوضاءٌ بيضاءُ مرشَّحةٌ تهبط — لهبٌ يخبو
      case 'morning_phoenix_burn': {
        const dur = 0.9;
        const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1800, ctx.currentTime);
        filter.frequency.exponentialRampToValueAtTime(180, ctx.currentTime + dur);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.45, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + dur);
        src.connect(filter); filter.connect(gain); gain.connect(dest(ctx));
        src.start(ctx.currentTime); src.stop(ctx.currentTime + dur);
        break;
      }

      // سقوطُ العنقاء: لهبٌ يخبو ثمّ ضربةٌ منخفضة — لا نهوضَ هذه المرّة
      case 'morning_phoenix_fall': {
        const dur = 0.7;
        const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
        const src = ctx.createBufferSource(); src.buffer = buf;
        const filter = ctx.createBiquadFilter(); filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1400, ctx.currentTime);
        filter.frequency.exponentialRampToValueAtTime(120, ctx.currentTime + dur);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.4, ctx.currentTime);
        ng.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + dur);
        src.connect(filter); filter.connect(ng); ng.connect(dest(ctx));
        src.start(ctx.currentTime); src.stop(ctx.currentTime + dur);
        // الضربةُ بعد اللهب
        const osc = ctx.createOscillator(); const og = ctx.createGain();
        osc.connect(og); og.connect(dest(ctx)); osc.type = 'sine';
        const t0 = ctx.currentTime + 0.55;
        osc.frequency.setValueAtTime(90, t0);
        osc.frequency.exponentialRampToValueAtTime(35, t0 + 0.5);
        og.gain.setValueAtTime(0.5, t0);
        og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.6);
        osc.start(t0); osc.stop(t0 + 0.6);
        break;
      }

      // لعنةُ الرماد: نغمتان تهبطان معاً — اثنان يخرجان لا واحد
      case 'morning_phoenix_ash': {
        for (const [f, delay] of [[660, 0], [440, 0.18]] as [number, number][]) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.connect(gain); gain.connect(dest(ctx));
          osc.type = 'sawtooth';
          const t0 = ctx.currentTime + delay;
          osc.frequency.setValueAtTime(f, t0);
          osc.frequency.exponentialRampToValueAtTime(f * 0.25, t0 + 0.6);
          gain.gain.setValueAtTime(0.32, t0);
          gain.gain.exponentialRampToValueAtTime(0.01, t0 + 0.7);
          osc.start(t0); osc.stop(t0 + 0.7);
        }
        break;
      }

      case 'night_protection':
      case 'morning_protection_success': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1200, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(400, ctx.currentTime + 0.5);
        gain.gain.setValueAtTime(0.3, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.6);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.6);
        break;
      }

      case 'night_snipe':
      case 'morning_snipe_mafia':
      case 'morning_snipe_citizen': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'square';
        osc.frequency.setValueAtTime(2000, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(100, ctx.currentTime + 0.15);
        gain.gain.setValueAtTime(0.5, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.2);
        break;
      }

      case 'night_investigation': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sine';
        osc.frequency.setValueAtTime(60, ctx.currentTime);
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.setValueAtTime(0.3, ctx.currentTime + 0.3);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.8);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.8);
        break;
      }

      case 'night_silence':
      case 'morning_silenced': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sine';
        osc.frequency.setValueAtTime(200, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(50, ctx.currentTime + 0.6);
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.6);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.6);
        break;
      }

      // ── كشف الكروت ──
      case 'card_flip_godfather': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(120, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(60, ctx.currentTime + 0.8);
        gain.gain.setValueAtTime(0.3, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.8);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.8);
        break;
      }

      case 'card_flip_sheriff': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(523, ctx.currentTime);
        osc.frequency.setValueAtTime(659, ctx.currentTime + 0.15);
        osc.frequency.setValueAtTime(784, ctx.currentTime + 0.3);
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.5);
        break;
      }

      case 'card_flip_mafia': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'square';
        osc.frequency.setValueAtTime(200, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(80, ctx.currentTime + 0.4);
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.4);
        break;
      }

      case 'card_flip_citizen': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);
        gain.gain.setValueAtTime(0.1, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.2);
        break;
      }

      // ── فوز ──
      case 'win_mafia': {
        const playDarkNote = (freq: number, start: number, dur: number) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
          osc.frequency.exponentialRampToValueAtTime(freq * 0.7, ctx.currentTime + start + dur);
          gain.gain.setValueAtTime(0, ctx.currentTime + start);
          gain.gain.linearRampToValueAtTime(0.15, ctx.currentTime + start + 0.1);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
          osc.connect(gain).connect(dest(ctx));
          osc.start(ctx.currentTime + start); osc.stop(ctx.currentTime + start + dur);
        };
        playDarkNote(110, 0, 2); playDarkNote(92, 0.3, 2); playDarkNote(82, 0.6, 2.5);
        playDarkNote(65, 1, 3); playDarkNote(55, 1.5, 3);
        break;
      }

      case 'win_citizen': {
        const playBrightNote = (freq: number, start: number, dur: number) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
          gain.gain.setValueAtTime(0, ctx.currentTime + start);
          gain.gain.linearRampToValueAtTime(0.12, ctx.currentTime + start + 0.05);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
          osc.connect(gain).connect(dest(ctx));
          osc.start(ctx.currentTime + start); osc.stop(ctx.currentTime + start + dur);
        };
        [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => playBrightNote(f, i * 0.25, 0.6));
        playBrightNote(262, 0, 2.5); playBrightNote(330, 0.5, 2); playBrightNote(392, 1, 2);
        break;
      }

      // 🤡 فوز المهرج — ضحك هستيري مشوّه
      case 'win_jester': {
        const playJesterNote = (freq: number, start: number, dur: number) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
          osc.frequency.exponentialRampToValueAtTime(freq * 1.5, ctx.currentTime + start + dur * 0.3);
          osc.frequency.exponentialRampToValueAtTime(freq * 0.5, ctx.currentTime + start + dur);
          gain.gain.setValueAtTime(0, ctx.currentTime + start);
          gain.gain.linearRampToValueAtTime(0.12, ctx.currentTime + start + 0.05);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
          osc.connect(gain).connect(dest(ctx));
          osc.start(ctx.currentTime + start); osc.stop(ctx.currentTime + start + dur);
        };
        [440, 880, 330, 660, 550, 1100, 220].forEach((f, i) => playJesterNote(f, i * 0.2, 0.4));
        playJesterNote(110, 1.5, 2);
        break;
      }

      // 🔪 فوز السفّاح — طعنات متتابعة
      case 'win_assassin': {
        const playStabNote = (freq: number, start: number, dur: number) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
          osc.frequency.exponentialRampToValueAtTime(freq * 0.3, ctx.currentTime + start + dur);
          gain.gain.setValueAtTime(0.2, ctx.currentTime + start);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
          osc.connect(gain).connect(dest(ctx));
          osc.start(ctx.currentTime + start); osc.stop(ctx.currentTime + start + dur);
        };
        [600, 500, 400, 300, 200].forEach((f, i) => playStabNote(f, i * 0.3, 0.4));
        playStabNote(80, 1.5, 3);
        break;
      }

      // ── مؤقت (مستوى مرتفع وواضح — طبقة نقرة عالية فوق النبضة لأن 60Hz وحدها لا تُسمع على سماعات الأجهزة اللوحية) ──
      case 'timer_heartbeat_slow': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sine';
        osc.frequency.setValueAtTime(80, ctx.currentTime);
        gain.gain.setValueAtTime(0.4, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.1);
        gain.gain.setValueAtTime(0.28, ctx.currentTime + 0.15);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.3);
        // نقرة عالية مسموعة
        const click = ctx.createOscillator();
        const cg = ctx.createGain();
        click.connect(cg); cg.connect(dest(ctx));
        click.type = 'triangle';
        click.frequency.setValueAtTime(700, ctx.currentTime);
        cg.gain.setValueAtTime(0.18, ctx.currentTime);
        cg.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
        click.start(ctx.currentTime); click.stop(ctx.currentTime + 0.08);
        break;
      }

      case 'timer_heartbeat_fast': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sine';
        osc.frequency.setValueAtTime(90, ctx.currentTime);
        gain.gain.setValueAtTime(0.6, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.1);
        gain.gain.setValueAtTime(0.4, ctx.currentTime + 0.15);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.3);
        // نقرة عالية حادّة — تُسمع بوضوح في القاعة
        const click = ctx.createOscillator();
        const cg = ctx.createGain();
        click.connect(cg); cg.connect(dest(ctx));
        click.type = 'square';
        click.frequency.setValueAtTime(950, ctx.currentTime);
        cg.gain.setValueAtTime(0.3, ctx.currentTime);
        cg.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
        click.start(ctx.currentTime); click.stop(ctx.currentTime + 0.09);
        break;
      }

      case 'timer_tick': {
        // 🔴 كانت موجةً **مربّعة** عند 1100Hz — أقسى شكلٍ موجيّ (سلسلة توافقيّات
        //    فرديّة كاملة)، تُسمع صفيراً حادّاً يتكرّر عشر مرّات فيُتعب الأذن.
        //    الآن نغمةٌ خشبيّة: أساسٌ جيبيّ 880Hz + توافقيّتان تضمحلّان أسرع —
        //    نفسُ الوضوح فوق ضجيج القاعة بلا حدّة. مطابقةٌ لطابع الملفّ المرفوع
        //    كي لا يختلف الصوتُ حين يغيب الملفّ.
        const t0 = ctx.currentTime;
        const partials: [number, number, number][] = [
          [880, 0.42, 0.13],   // [تردّد، ذروة، مدّة الاضمحلال]
          [1760, 0.16, 0.05],
          [2640, 0.06, 0.03],
        ];
        for (const [freq, peak, dur] of partials) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.connect(gain); gain.connect(dest(ctx));
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t0);
          // هجومٌ قصيرٌ جدّاً بدل البدء من الذروة — يمنع نقرةَ الحافّة
          gain.gain.setValueAtTime(0.0001, t0);
          gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.0015);
          gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
          osc.start(t0); osc.stop(t0 + dur + 0.01);
        }
        break;
      }

      case 'timer_buzzer': {
        // صافرة نهاية أقوى وأطول — طبقتان متنافرتان للإلحاح
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'square';
        osc.frequency.setValueAtTime(180, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(110, ctx.currentTime + 1.1);
        gain.gain.setValueAtTime(0.55, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.1);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 1.1);
        const osc2 = ctx.createOscillator();
        const g2 = ctx.createGain();
        osc2.connect(g2); g2.connect(dest(ctx));
        osc2.type = 'sawtooth';
        osc2.frequency.setValueAtTime(360, ctx.currentTime);
        osc2.frequency.exponentialRampToValueAtTime(220, ctx.currentTime + 1.0);
        g2.gain.setValueAtTime(0.3, ctx.currentTime);
        g2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.0);
        osc2.start(ctx.currentTime); osc2.stop(ctx.currentTime + 1.0);
        break;
      }

      // ── 🕵️ تنبيه الليدر: لاعب فتح قائمة التعرف على المافيا — ثلاث نغمات صاعدة حادّة ──
      // 🚪 خروجٌ من التطبيق — نغمةٌ **نازلة** تميّزه عن فتح القائمة (صاعدة).
      //    المعنى في الاتّجاه: يصعد = فُتح شيء، ينزل = خرج أحد. فيميّزهما
      //    الموجّه بأذنه دون أن ينظر — وكانا نغمةً واحدة لحدثَين مختلفَين تماماً.
      case 'leader_departure_alert': {
        [740, 555, 415].forEach((f, i) => {
          const osc = ctx.createOscillator();
          const g2 = ctx.createGain();
          osc.connect(g2); g2.connect(dest(ctx));
          osc.type = 'triangle';
          const at = ctx.currentTime + i * 0.14;
          osc.frequency.setValueAtTime(f, at);
          g2.gain.setValueAtTime(0.34, at);
          g2.gain.exponentialRampToValueAtTime(0.001, at + 0.17);
          osc.start(at); osc.stop(at + 0.17);
        });
        break;
      }

      case 'leader_gallery_alert': {
        [880, 1320, 1760].forEach((f, i) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.connect(g); g.connect(dest(ctx));
          osc.type = 'square';
          osc.frequency.setValueAtTime(f, ctx.currentTime + i * 0.16);
          g.gain.setValueAtTime(0.4, ctx.currentTime + i * 0.16);
          g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.14);
          osc.start(ctx.currentTime + i * 0.16); osc.stop(ctx.currentTime + i * 0.16 + 0.14);
        });
        break;
      }

      // ── تصويت ──
      case 'vote_cast': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sine';
        osc.frequency.setValueAtTime(800, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(1200, ctx.currentTime + 0.1);
        gain.gain.setValueAtTime(0.5, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.1);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.1);
        break;
      }

      case 'vote_shift': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sine';
        osc.frequency.setValueAtTime(150, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(40, ctx.currentTime + 0.3);
        gain.gain.setValueAtTime(1, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.3);
        break;
      }

      // ── 💣 انفجار القنبلة ──
      case 'bomb_explosion': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(150, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(20, ctx.currentTime + 1);
        gain.gain.setValueAtTime(0.5, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 1.2);
        // طبقة ثانية — رنين
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.connect(gain2); gain2.connect(dest(ctx));
        osc2.type = 'square';
        osc2.frequency.setValueAtTime(80, ctx.currentTime);
        osc2.frequency.exponentialRampToValueAtTime(30, ctx.currentTime + 0.8);
        gain2.gain.setValueAtTime(0.3, ctx.currentTime);
        gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
        osc2.start(ctx.currentTime); osc2.stop(ctx.currentTime + 0.8);
        break;
      }

      // ── 🔪 السفّاح ليلاً ──
      case 'night_assassin': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(600, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(100, ctx.currentTime + 0.4);
        gain.gain.setValueAtTime(0.35, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.5);
        break;
      }

      // ── 🔪 اغتيال السفّاح صباحاً ──
      case 'morning_assassin_kill': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(900, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(60, ctx.currentTime + 0.5);
        gain.gain.setValueAtTime(0.4, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.6);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.6);
        break;
      }

      // ── 👮 الشرطية ──
      case 'morning_policewoman': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        osc.frequency.setValueAtTime(660, ctx.currentTime + 0.15);
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.3);
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.5);
        break;
      }

      // ── 🔄 تعادل ──
      case 'day_tie': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(440, ctx.currentTime);
        osc.frequency.setValueAtTime(440, ctx.currentTime + 0.3);
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.4);
        // نغمة ثانية
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.connect(gain2); gain2.connect(dest(ctx));
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(440, ctx.currentTime + 0.5);
        gain2.gain.setValueAtTime(0.15, ctx.currentTime + 0.5);
        gain2.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.9);
        osc2.start(ctx.currentTime + 0.5); osc2.stop(ctx.currentTime + 0.9);
        break;
      }

      // ── 🤐 كشف المُسكت في النهار ──
      case 'day_show_silenced': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sine';
        osc.frequency.setValueAtTime(300, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(100, ctx.currentTime + 0.4);
        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.4);
        break;
      }

      // ── ⚔️ بدء المواجهة: ضربتان متصاعدتان (سيفان يتقاطعان) ──
      case 'confrontation_start': {
        [0, 0.18].forEach((t, i) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.connect(gain); gain.connect(dest(ctx));
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(i === 0 ? 220 : 330, ctx.currentTime + t);
          osc.frequency.exponentialRampToValueAtTime(i === 0 ? 440 : 660, ctx.currentTime + t + 0.22);
          gain.gain.setValueAtTime(0.16, ctx.currentTime + t);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.45);
          osc.start(ctx.currentTime + t); osc.stop(ctx.currentTime + t + 0.45);
        });
        break;
      }

      // ── 🔁 انتقال الكلمة إلى المستهدَف: نغمة قصيرة هابطة ──
      case 'confrontation_switch': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(330, ctx.currentTime + 0.3);
        gain.gain.setValueAtTime(0.14, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.35);
        break;
      }

      // ── ✅ انتهاء التصويت ──
      case 'voting_complete': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx));
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, ctx.currentTime); // C5
        osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.1); // E5
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.3);
        break;
      }

      // ── انتقال المراحل (لا يوجد أصوات افتراضية) ──
      // ══ 🔄 انتقالات الأطوار — نغمتان قصيرتان، اتّجاهُهما يقول أين نحن ══
      // 🔴 كانت هذه الأربع حالاتٍ **فارغة** تسقط في default فتصمت — والكودُ يوهم
      //    بأنّ لها صوتاً. كلُّ انتقال طورٍ في كلّ ليلةٍ كان بلا نغمة.
      case 'phase_night_start': {          // هابطة: النهار ينطفئ
        for (const [f, d] of [[520, 0], [330, 0.22]] as [number, number][]) {
          const osc = ctx.createOscillator(); const gain = ctx.createGain();
          osc.connect(gain); gain.connect(dest(ctx)); osc.type = 'sine';
          const t0 = ctx.currentTime + d;
          osc.frequency.setValueAtTime(f, t0);
          gain.gain.setValueAtTime(0.001, t0); gain.gain.linearRampToValueAtTime(0.28, t0 + 0.05);
          gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.55);
          osc.start(t0); osc.stop(t0 + 0.55);
        }
        break;
      }
      case 'phase_day_start': {            // صاعدة: الصباح يطلع
        for (const [f, d] of [[330, 0], [520, 0.22]] as [number, number][]) {
          const osc = ctx.createOscillator(); const gain = ctx.createGain();
          osc.connect(gain); gain.connect(dest(ctx)); osc.type = 'triangle';
          const t0 = ctx.currentTime + d;
          osc.frequency.setValueAtTime(f, t0);
          gain.gain.setValueAtTime(0.001, t0); gain.gain.linearRampToValueAtTime(0.3, t0 + 0.05);
          gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.5);
          osc.start(t0); osc.stop(t0 + 0.5);
        }
        break;
      }
      case 'phase_voting_start': {         // ثلاث نقراتٍ متصاعدة: الطاولة تقرّر
        for (let i = 0; i < 3; i++) {
          const osc = ctx.createOscillator(); const gain = ctx.createGain();
          osc.connect(gain); gain.connect(dest(ctx)); osc.type = 'square';
          const t0 = ctx.currentTime + i * 0.13;
          osc.frequency.setValueAtTime(440 + i * 110, t0);
          gain.gain.setValueAtTime(0.18, t0); gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.11);
          osc.start(t0); osc.stop(t0 + 0.11);
        }
        break;
      }
      case 'phase_elimination': {          // ضربةٌ منخفضةٌ واحدة: الحكم
        const osc = ctx.createOscillator(); const gain = ctx.createGain();
        osc.connect(gain); gain.connect(dest(ctx)); osc.type = 'sine';
        osc.frequency.setValueAtTime(110, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(45, ctx.currentTime + 0.6);
        gain.gain.setValueAtTime(0.45, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.7);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.7);
        break;
      }
      // 🧙 الساحرة: ذبذبةٌ مرتجفة تهبط — قدرةٌ تُطفأ
      case 'night_witch': {
        const osc = ctx.createOscillator(); const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain(); const gain = ctx.createGain();
        lfo.frequency.value = 9; lfoGain.gain.value = 40;
        lfo.connect(lfoGain); lfoGain.connect(osc.frequency);
        osc.connect(gain); gain.connect(dest(ctx)); osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(700, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(140, ctx.currentTime + 0.8);
        gain.gain.setValueAtTime(0.22, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.85);
        lfo.start(ctx.currentTime); osc.start(ctx.currentTime);
        lfo.stop(ctx.currentTime + 0.85); osc.stop(ctx.currentTime + 0.85);
        break;
      }
      default:
        break;
    }
  } catch (_) {
    /* صامت */
  } finally {
    callGain = null;
  }
}

// ══════════════════════════════════════════════════════
// 🥁 Drumroll — يُستخدم في RevealCeremony و BombCeremony
// ══════════════════════════════════════════════════════
export function playDrumroll(): void {
  if (!localPlaybackEnabled) return;
  mirrorEmit?.({ fn: 'playDrumroll', args: [] });
  if (!localMuted) _playDrumroll();
}
function _playDrumroll(): void {
  if (customSoundMap['drumroll']) {
    _playGameSound('drumroll');
    return;
  }
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    // نبضات متسارعة تحاكي الدرامرول
    for (let i = 0; i < 20; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(dest(ctx));
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(100 + i * 3, ctx.currentTime + i * 0.06);
      gain.gain.setValueAtTime(0.06 + i * 0.005, ctx.currentTime + i * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.06 + 0.05);
      osc.start(ctx.currentTime + i * 0.06);
      osc.stop(ctx.currentTime + i * 0.06 + 0.05);
    }
  } catch {}
}

// ══════════════════════════════════════════════════════
// 💥 Impact Boom — صوت ارتطام عند الإقصاء النهائي
// ══════════════════════════════════════════════════════
export function playImpactBoom(): void {
  if (!localPlaybackEnabled) return;
  mirrorEmit?.({ fn: 'playImpactBoom', args: [] });
  if (!localMuted) _playImpactBoom();
}

/**
 * أصواتُ مراسم الكشف على شاشة العرض — الطبولُ وضربةُ الختام.
 *
 * 🔴 استثناءٌ مقصودٌ من قاعدة «الموجّه هو المصدر»، وشرطُه أنّ **الموجّه لا
 *    يعزفها أصلاً**: المراسمُ حركةٌ موقّتةٌ في الشاشة (خمسُ ثوانٍ لكلّ كرت)
 *    ولا يملك الموجّه إيقاعَها. فلمّا صار تابعاً في التشغيل المحلّيّ صمتت
 *    الطبولُ والضربةُ معاً — بلا خطأٍ يظهر، لأنّ النداء يعود بهدوء.
 *    ولا تزدوج: لا نداءَ لهما في صفحة الموجّه إطلاقاً.
 *
 * ⚠️ ولا يُوسَّع هذا الباب: أيُّ صوتٍ يعزفه الطرفان يُسمَع مرّتين في القاعة.
 *
 * 💣 `bomb` (2026-10-04) دخل بالشرط نفسه: كان الموجّه يعزف الانفجار لحظةَ قراره —
 *    قبل «كشف الأدوار» — فتسمع القاعةُ القنبلةَ وتعرف أنّ المُقصى شيخُ المافيا قبل
 *    أن يُقلب كرتُه. صار يُعزف مع مشهد القنبلة على الشاشة وحده، ولا نداءَ له عند الموجّه.
 */
export function playCeremonySound(kind: 'drumroll' | 'impact' | 'bomb'): void {
  if (localMuted) return;
  if (kind === 'drumroll') _playDrumroll();
  else if (kind === 'bomb') _playEventSound('bomb_explosion', 4000);
  else _playImpactBoom();
}
function _playImpactBoom(): void {
  if (customSoundMap['impact_boom']) {
    _playGameSound('impact_boom');
    return;
  }
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(dest(ctx));
    osc.type = 'sine';
    osc.frequency.setValueAtTime(80, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(30, ctx.currentTime + 0.3);
    gain.gain.setValueAtTime(0.4, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.4);
  } catch {}
}

// ══════════════════════════════════════════════════════
// 🔊 المُستقبِل (شاشة الليدر) — يُشغّل صوتاً مُرحَّلاً من شاشة العرض
// يوجّه إلى الـ impl الداخلية (بلا بثّ راجع، بلا حلقة)
// ══════════════════════════════════════════════════════
const REMOTE_SOUND_FNS: Record<string, (...a: any[]) => void> = {
  playGameSound: _playGameSound,
  playAmbientSound: _playAmbientSound,
  stopAmbientSound: _stopAmbientSound,
  stopOneShotSounds: _stopOneShotSounds,
  duckAmbient: _duckAmbient,
  unduckAmbient: _unduckAmbient,
  playEventSound: _playEventSound,
  playEliminationSound: _playEliminationSound,
  playNightStepAmbient: _playNightStepAmbient,
  playDrumroll: _playDrumroll,
  playImpactBoom: _playImpactBoom,
  setAmbientVolume: _setAmbientVolume,
  setCategoryLevel: _setCategoryLevel,
};

export function applyRemoteSound(payload: { fn: string; args?: any[]; vol?: number }): void {
  try {
    // 🔴 مستوى الموجّه يعلو حساب الشاشة: هي جهازٌ آخر بلا إعداداته،
    //    فلو حسبت بنفسها لسمعت القاعة مستوىً غير الذي ضبطه.
    volOverride = typeof payload?.vol === 'number' ? Math.max(0, Math.min(1, payload.vol)) : null;
    const fn = REMOTE_SOUND_FNS[payload?.fn];
    if (fn) fn(...(payload.args || []));
  } catch { /* صامت */ } finally {
    volOverride = null;
  }
}

// ══════════════════════════════════════════════════════
// 🎚️ للمازج — ما يُسمع، وما يحكمه المقبض، ومعاينةُ فراشٍ لا تُسكت الجاري
// ══════════════════════════════════════════════════════

/** المستوى المسموع فعلاً لمفتاح (الفئة × المفتاح) — لا مستوى الفئة الخام. */
export function heardLevel(eventKey: string): number {
  return Math.max(0, Math.min(1, resolveVol(eventKey)));
}

/** هل للمفتاح ملفٌّ فعّال محمَّل؟ */
export function hasCustomSound(eventKey: string): boolean {
  return !!customSoundMap[eventKey];
}

/**
 * تغطيةُ فئةٍ: كم مفتاحاً فيها بملفّ، وكم بنغمةٍ مركّبة فقط، وكم صامتاً تماماً.
 * النقطةُ الحمراء في المازج تُبنى على `silent` — «هذا المقبض يحكم صمتاً».
 */
export function categoryCoverage(cat: SoundCategory): { total: number; file: number; synth: number; silent: number } {
  const keys = keysOfCategory(cat);
  let file = 0, synth = 0, silent = 0;
  for (const k of keys) {
    if (customSoundMap[k]) file++;
    else if (soundKeyDef(k)?.synth) synth++;
    else silent++;
  }
  return { total: keys.length, file, synth, silent };
}

/**
 * معاينةُ فراشٍ لثوانٍ معدودة **بلا أن يُوقَف الفراشُ الجاري**: يُعزف كعنصرٍ
 * مستقلٍّ غير حلقيّ ويُوقَف بعد المدّة. محلّيٌّ على جهاز الموجّه فقط — لا بثّ.
 */
/**
 * 🎧 معاينةٌ محلّيّةٌ **مقطوعةٌ بمدّة** لأيّ مفتاح — للمازج.
 *
 * 🔴 كان المازج يعاين النغمات اللحظيّة بـ`playLocalSound`، وهي تعزف المقطعَ
 *    **كاملاً**: فمقبضُ الاحتفالات معاينتُه `win_citizen` — أغنيةُ فوزٍ كاملة
 *    تنطلق لمجرّد تحريك المقبض، ولا شيء يوقفها. المعاينةُ ثوانٍ لا أغنية.
 */
export function previewSound(eventKey: string, ms = 2500): void {
  if (localMuted) return;
  stopPreview();
  const url = customSoundMap[eventKey];
  if (!url) { _playGameSound(eventKey); return; }   // مركَّبةٌ قصيرةٌ أصلاً
  try {
    const a = new Audio(`${API_URL}${url}`);
    a.volume = clampVol(resolveVol(eventKey));
    previewEl = a;
    a.play().catch(() => {});
    previewTimer = setTimeout(() => stopPreview(), ms);
  } catch { /* تجاهل */ }
}

let previewEl: HTMLAudioElement | null = null;
let previewTimer: ReturnType<typeof setTimeout> | null = null;
/** يوقف معاينةً جارية — تُنادى قبل كلّ معاينةٍ جديدة وعند إغلاق المازج. */
export function stopPreview(): void {
  if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
  if (previewEl) { try { previewEl.pause(); previewEl.currentTime = 0; } catch { /* تجاهل */ } previewEl = null; }
}

export function previewAmbient(eventKey: string, ms = 3000): void {
  if (localMuted) return;
  stopPreview();
  const url = customSoundMap[eventKey];
  if (!url) { _playGameSound(eventKey); return; }   // بلا ملفٍّ — يمرّ للمركّب إن وُجد
  try {
    const a = new Audio(`${API_URL}${url}`);
    a.volume = clampVol(resolveVol(eventKey) * AMBIENT_BASE);
    // 🔴 خارجَ oneShotAudios عمداً: معاينةٌ محلّيّةٌ لا يجوز أن يُسكتها صوتُ لعبةٍ
    //    قادم، ولا أن تُحسب مقطعاً تُوقفه أوامرُ الإيقاف العامّة.
    previewEl = a;
    a.play().catch(() => {});
    previewTimer = setTimeout(() => stopPreview(), ms);
  } catch { /* تجاهل */ }
}

// ══════════════════════════════════════════════════════
// 🧪 نافذةُ تشخيصٍ للاختبار الحيّ — تُقرأ من Playwright عبر window.__mafiaSoundDebug()
// ══════════════════════════════════════════════════════
export function getSoundDebug(): Record<string, unknown> {
  return {
    follower: !localPlaybackEnabled, muted: localMuted, loaded: isLoaded,
    mapKeys: Object.keys(customSoundMap).length,
    ambientKey, intendedAmbientKey, ambientVol, ambientDone,
    ambientSrc: ambientAudio?.src ?? null,
    ambientPlaying: !!ambientAudio && !ambientAudio.paused,
    ambientVolume: ambientAudio?.volume ?? null,
    ambientLoop: ambientAudio?.loop ?? null,
    levels: { ...levels }, durations: { ...customSoundDur }, oneShots: oneShotAudios.size,
  };
}
if (typeof window !== 'undefined') (window as any).__mafiaSoundDebug = getSoundDebug;
