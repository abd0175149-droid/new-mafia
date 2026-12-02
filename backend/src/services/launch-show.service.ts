// ══════════════════════════════════════════════════════
// 🎬 عرض ليلة الإطلاق — حالةٌ واحدة يقودها الليدر، وتتبعها التلفازات والهواتف ولابتوب الصوت
//
// • المراحل مرتّبة (STAGES). كلّ ضغطة من الليدر ترفع seq، فيعرف كلّ عارضٍ أنّ شيئاً تغيّر.
// • المحتوى (النصوص، الكروت، التوقيتات) في قاعدة البيانات launch_show.content — لا في الكود،
//   لأنّ المستودع علنيّ. ما يُرسل للعموم يُقتطع حسب المرحلة: لا سطر ولا كرت قبل وقته.
// • الملفّات (صور الكروت والصوت) في uploads/private/launch — لا تُخدم ثابتةً أبداً؛
//   الصور بعد كشف كرتها فقط، والصوت للطاقم فقط (لابتوب الصوت).
// ══════════════════════════════════════════════════════

import { sql } from 'drizzle-orm';
import { randomInt } from 'crypto';
import fs from 'fs';
import path from 'path';
import { getDB } from '../config/db.js';

// ترتيب الليلة (جدول المالك 2026-11-30): استقبال وعدّ ⟵ تعريف بالنادي ⟵ أرقام الموسم ⟵ تتويج أبطاله ⟵ الشهادات ⟵ كسر الختم
// ⟵ الكروت ⟵ الكروت معاً ⟵ سحب مسابقة إنستجرام ⟵ البنغو. (توقّع «أوّل لعبة» حُذف: لا لعب تلك الليلة)
// تتويج الأبطال (طلب المالك 2026-12-01): أوّل ٣ في ترتيب الموسم — مقدّمة بثلاثة ملفّات مختومة، ثمّ الثالث فالثاني فالبطل
export const STAGES = ['idle', 'countdown', 'club', 'stats', 'champs', 'certs', 'sponsors', 'break', 'cards', 'lineup', 'draw', 'bingo', 'end'] as const;
/** مراحل بخطوات داخلها (شريحة/رقم/بطل/شهادة) — موضعها في card_index */
const STEPPED: readonly string[] = ['club', 'stats', 'champs', 'certs'];
/** خطوات التتويج: ٠ مقدّمة، ١ المركز الثالث، ٢ الثاني، ٣ الأوّل */
const CHAMP_STEPS = 4;
/** الإيقاف المؤقّت مسموحٌ فيه فقط حيث يتكلّم صوتٌ مع نصّ: حكاية نجوى والكروت */
const PAUSABLE: readonly string[] = ['break', 'cards'];
export type Stage = typeof STAGES[number];
const rank = (s: string) => Math.max(0, STAGES.indexOf(s as Stage));

export const LAUNCH_DIR = path.resolve('uploads/private/launch');

const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);

interface Row {
  stage: Stage; seq: number; stage_at: string; card_index: number; poll_open: boolean;
  answer: string | null; winner: any; content: any; updated_at: string; last_action: string | null; run_id: string | null;
  extra: { certs?: Cert[]; pool?: string[]; guessOn?: number[]; revealed?: Record<string, number>; winners?: Record<string, GuessWinner>;
    champSkip?: number[]; champNames?: Record<string, string>; pause?: Pause; cvote?: CVote } | null;
}
/** تصويت الجمهور على الكروت الخمسة (طلب المالك 2026-12-01): السؤال، مفتوح أم لا، ومتى سُكّر (لحظة إعلان النتيجة).
 *  يُكتب بلا رفع seq: الشاشة لا تعيد رسم الكروت، والأعمدة تتحرّك مع العدّ فقط */
type CVote = { open: boolean; q: string; at: number | null; closedAt: number | null };
const CVOTE_Q = 'مين أكثر شخصية حبّيتها؟';
/** pos: مركز صاحب الشهادة في ترتيب الموسم (الشهادات مرتّبة به)؛ pids: حسابه (أو حساباهما لشهادةٍ مشتركة) */
type Cert = { name: string; nick: string; proof: string; noLabel?: boolean; pos?: number | null; pids?: number[] };
/** إيقافٌ مؤقّت لضغطةٍ واحدة (seq): at = متى أُوقف (بساعة السيرفر) أو null وهو يعمل، total = مجموع ما توقّف قبل ذلك.
 *  كلّ عارضٍ يحسب «ساعة العرض» = ساعة السيرفر − total (وتقف عند at)، فتقف الكلمة المضاءة والصوت معاً ثمّ يكملان */
type Pause = { seq: number; at: number | null; total: number };
/** لعبة «توقّع الرقم» في أرقام الموسم: أيّ الأرقام فيها توقّع، ومتى كُشف كلٌّ منها، ومن فاز */
type GuessWinner = { id: number; name: string; value: number; photo: string | null; diff: number; ms: number };

let cache: { at: number; row: Row } | null = null;
const CACHE_MS = 250;

export async function ensureLaunchTables(db: any) {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS launch_show (
    id INTEGER PRIMARY KEY DEFAULT 1,
    stage VARCHAR(24) NOT NULL DEFAULT 'idle',
    seq INTEGER NOT NULL DEFAULT 0,
    stage_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    card_index INTEGER NOT NULL DEFAULT -1,
    poll_open BOOLEAN NOT NULL DEFAULT false,
    answer VARCHAR(24),
    winner JSONB,
    content JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`INSERT INTO launch_show (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
  await db.execute(sql`ALTER TABLE launch_show ADD COLUMN IF NOT EXISTS last_action VARCHAR(16)`);
  // رقم الجولة: يتغيّر مع «ارجع للبداية + امسح» فتنسى الجوّالات ما حفظته من التجربة السابقة
  await db.execute(sql`ALTER TABLE launch_show ADD COLUMN IF NOT EXISTS run_id VARCHAR(16)`);
  await db.execute(sql`UPDATE launch_show SET run_id = substr(md5(random()::text), 1, 12) WHERE run_id IS NULL`);
  // قوائم يلصقها الليدر في الليلة نفسها (أصحاب الشهادات، ومن خمّن اسم الموسم على إنستجرام) — لا في المحتوى المرفوع
  await db.execute(sql`ALTER TABLE launch_show ADD COLUMN IF NOT EXISTS extra JSONB NOT NULL DEFAULT '{}'::jsonb`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS launch_poll_votes (
    device_id VARCHAR(64) PRIMARY KEY, choice VARCHAR(24) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  // توقّعات الجمهور لأرقام الموسم: توقّعٌ واحد لكلّ جهاز (ولكلّ لاعبٍ مسجّل) في كلّ رقم — الأوّل هو المحسوب (السرعة جزءٌ من الحكم)
  await db.execute(sql`CREATE TABLE IF NOT EXISTS launch_guesses (
    id SERIAL PRIMARY KEY, stat_idx INTEGER NOT NULL, device_id VARCHAR(64) NOT NULL, player_id INTEGER, name VARCHAR(60) NOT NULL,
    value BIGINT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (stat_idx, device_id)
  )`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS launch_guesses_player ON launch_guesses (stat_idx, player_id) WHERE player_id IS NOT NULL`);
  // صوتٌ واحد لكلّ جهاز على الكروت الخمسة (يتغيّر ما دام التصويت مفتوحاً)
  await db.execute(sql`CREATE TABLE IF NOT EXISTS launch_card_votes (
    device_id VARCHAR(64) PRIMARY KEY, card_key VARCHAR(40) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS launch_predictions (
    id SERIAL PRIMARY KEY, phone VARCHAR(20) NOT NULL UNIQUE, name VARCHAR(80) NOT NULL, choice VARCHAR(24) NOT NULL,
    device_id VARCHAR(64), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
}

async function load(fresh = false): Promise<Row> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.row;
  const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
  const [r] = rows(await db.execute(sql`SELECT stage, seq, stage_at, card_index, poll_open, answer, winner, content, updated_at, last_action, run_id, extra FROM launch_show WHERE id = 1`));
  if (!r) throw new Error('عرض الإطلاق غير مهيّأ');
  cache = { at: Date.now(), row: r };
  return r;
}

async function counts() {
  const db = getDB(); if (!db) return { poll: {}, predictions: 0, byChoice: {} as Record<string, number>, cvote: {} as Record<string, number> };
  const poll = rows(await db.execute(sql`SELECT choice, count(*)::int n FROM launch_poll_votes GROUP BY choice`));
  const pred = rows(await db.execute(sql`SELECT choice, count(*)::int n FROM launch_predictions GROUP BY choice`));
  const cv = rows(await db.execute(sql`SELECT card_key, count(*)::int n FROM launch_card_votes GROUP BY card_key`));
  const byChoice: Record<string, number> = {}; let total = 0;
  for (const p of pred) { byChoice[p.choice] = p.n; total += p.n; }
  return { poll: Object.fromEntries(poll.map((p: any) => [p.choice, p.n])), predictions: total, byChoice, cvote: Object.fromEntries(cv.map((p: any) => [p.card_key, p.n])) as Record<string, number> };
}
let countCache: { at: number; v: Awaited<ReturnType<typeof counts>> } | null = null;
async function cachedCounts() {
  if (countCache && Date.now() - countCache.at < 1000) return countCache.v;
  countCache = { at: Date.now(), v: await counts() };
  return countCache.v;
}

const cardsOf = (c: any): any[] => Array.isArray(c?.cards) ? c.cards : [];
/** حالة تصويت الكروت كما تراها الشاشات والجوّالات: مفتوح فقط وقت «الكروت معاً»، والعدّ لكلّ كرت، والأعلى بعد التسكير */
function cvoteView(r: Row, counts: Record<string, number>) {
  const v = r.extra?.cvote; if (!v) return null;
  const keys = cardsOf(r.content).map((x: any) => String(x.key));
  const c: Record<string, number> = {}; let total = 0;
  for (const k of keys) { c[k] = Number(counts[k] || 0); total += c[k]; }
  const open = !!v.open && r.stage === 'lineup';
  const closed = !open && (v.closedAt != null || v.at != null);
  const max = Math.max(0, ...Object.values(c));
  return { open, closed, question: v.q || CVOTE_Q, openedAt: v.at, closedAt: v.closedAt, counts: c, total, top: closed && max > 0 ? keys.filter(k => c[k] === max) : [] };
}
const certsOf = (r: Row): Cert[] => (Array.isArray(r.extra?.certs) ? r.extra!.certs! : []);
const poolOf = (r: Row): string[] => (Array.isArray(r.extra?.pool) ? r.extra!.pool! : []);
const guessOn = (r: Row): number[] => (Array.isArray(r.extra?.guessOn) ? r.extra!.guessOn! : []);
const revealedAt = (r: Row, i: number): number | null => { const v = r.extra?.revealed?.[String(i)]; return typeof v === 'number' ? v : null; };
/** هل هذا الرقم مخفيٌّ الآن لأنّ الجمهور يتوقّعه؟ */
const guessHidden = (r: Row, i: number) => guessOn(r).includes(i) && revealedAt(r, i) == null;
/** التوقّع مفتوحٌ الآن: نحن على هذا الرقم نفسه، وفيه توقّع، ولم يُكشف */
const guessOpenNow = (r: Row) => r.stage === 'stats' && guessHidden(r, Math.max(0, r.card_index));
const sponsorsOf = (c: any): any[] => (Array.isArray(c?.sponsors) ? c.sponsors : []);

/** أقرب التوقّعات للرقم الصحيح: الفرق أوّلاً، ثمّ الأسرع؛ ومعها الصورة إن كان لاعباً له صورة */
async function guessBoard(r: Row, idx: number, limit = 5) {
  const db = getDB(); if (!db) return { count: 0, top: [] as any[] };
  const items = Array.isArray(r.content?.stats?.items) ? r.content.stats.items : [];
  const truth = Number(items[idx]?.n);
  const [{ n }] = rows(await db.execute(sql`SELECT count(*)::int n FROM launch_guesses WHERE stat_idx = ${idx}`));
  if (!Number.isFinite(truth)) return { count: n, top: [] };
  const top = rows(await db.execute(sql`SELECT g.id, g.name, g.value, g.player_id, g.created_at, p.avatar_url
      FROM launch_guesses g LEFT JOIN players p ON p.id = g.player_id
     WHERE g.stat_idx = ${idx} ORDER BY abs(g.value - ${truth}) ASC, g.created_at ASC, g.id ASC LIMIT ${limit}`));
  return { count: n, truth, top: top.map((g: any) => ({ id: Number(g.id), name: g.name, value: Number(g.value), diff: Math.abs(Number(g.value) - truth), at: new Date(g.created_at).getTime(), photo: g.avatar_url || null, player: g.player_id ? Number(g.player_id) : null })) };
}
/** عدد خطوات المرحلة ذات الخطوات */
function stepsOf(r: Row, stage: string): number {
  const c = r.content || {};
  if (stage === 'club') return Array.isArray(c.club?.slides) ? c.club.slides.length : 0;
  if (stage === 'stats') return Array.isArray(c.stats?.items) ? c.stats.items.length : 0;
  if (stage === 'champs') return CHAMP_STEPS;
  if (stage === 'certs') return certsOf(r).length;
  return 0;
}

/** الإيقاف المؤقّت الساري (لهذه الضغطة نفسها فقط — أيّ ضغطة جديدة تُلغيه) */
function pauseOf(r: Row): { at: number | null; total: number } | null {
  const p = r.extra?.pause;
  if (!p || p.seq !== r.seq || !PAUSABLE.includes(r.stage)) return null;
  if (p.at == null && !(p.total > 0)) return null;
  return { at: typeof p.at === 'number' ? p.at : null, total: Math.max(0, Number(p.total) || 0) };
}

// ── أبطال الموسم ──
type Champ = { id: number; pos: number; name: string; raw: string; photo: string | null; tier: string; rr: number; games: number; wins: number; skipped: boolean };
let champCache: { at: number; key: string; list: Champ[] } | null = null;
/** أوّل المرشّحين في ترتيب الموسم العادي النشط لمدينة الحفل (بترتيب التطبيق نفسه: الرتبة ثمّ النقاط ثمّ المستوى)؛
 *  skipped: من استبعده الليدر (حساب طاقمٍ مثلاً) فيأخذ التالي مكانه. الاسم المعروض قابلٌ للتعديل من جهاز التحكّم */
async function champPool(r: Row, limit = 8): Promise<Champ[]> {
  const skip = Array.isArray(r.extra?.champSkip) ? r.extra!.champSkip!.map(Number) : [];
  const names = r.extra?.champNames || {};
  const city = Number(r.content?.champs?.cityId) || 1;
  const key = JSON.stringify([skip, names, city, limit]);
  if (champCache && champCache.key === key && Date.now() - champCache.at < 60_000) return champCache.list;
  const db = getDB(); if (!db) return [];
  const rs = rows(await db.execute(sql`SELECT s.player_id, p.name, p.avatar_url, s.rank_tier, s.rank_rr, s.level, s.total_matches, s.total_wins
      FROM player_season_stats s JOIN players p ON p.id = s.player_id
      JOIN seasons se ON se.id = s.season_id AND se.type = 'REGULAR' AND se.status = 'ACTIVE'
     WHERE s.city_id = ${city} AND COALESCE(s.total_matches, 0) > 0
     ORDER BY CASE s.rank_tier WHEN 'GODFATHER' THEN 5 WHEN 'UNDERBOSS' THEN 4 WHEN 'CAPO' THEN 3 WHEN 'SOLDIER' THEN 2 ELSE 1 END DESC,
              s.rank_rr DESC, s.level DESC, s.total_wins DESC, s.player_id ASC
     LIMIT ${limit + skip.length}`));
  // المستبعَدون خارج الترتيب تماماً: لا مركز لهم، ومن بعدهم يصعد مكانهم
  let k = 0;
  const list: Champ[] = rs.map((x: any) => {
    const id = Number(x.player_id); const raw = String(x.name || '').trim(); const skipped = skip.includes(id);
    return { id, pos: skipped ? 0 : ++k, raw, name: String(names[String(id)] || raw).trim() || raw, photo: x.avatar_url || null, tier: x.rank_tier || 'INFORMANT',
      rr: Number(x.rank_rr) || 0, games: Number(x.total_matches) || 0, wins: Number(x.total_wins) || 0, skipped };
  });
  champCache = { at: Date.now(), key, list };
  return list;
}
/** الأبطال الثلاثة بالترتيب (الأوّل أوّلاً) بعد الاستبعاد */
async function champsOf(r: Row): Promise<Champ[]> {
  return (await champPool(r)).filter(x => !x.skipped).slice(0, 3);
}
const PUBLIC_CHAMP = (x: Champ, place: number) => ({ place, name: x.name, photo: x.photo, tier: x.tier, games: x.games, wins: x.wins });

// ── الحضور: من يتّصل الآن (للأضواء في جهاز الليدر) — في الذاكرة فقط، لا يُحفظ ──
const seen = { tv: new Map<string, number>(), guest: new Map<string, number>() };
let soundSeen = { at: 0, playing: '' };
// متى بدأ المقطع فعلاً على لابتوب الصوت (بساعة السيرفر، مقيساً من موضع التشغيل لا من الموعد المخطّط):
// الشاشات تضيء الكلمة من هذا الوقت، فلا يدخل تأخّرُ بدء التشغيل في التزامن
let soundClip = { seq: -1, key: '', at: 0 };
export function touch(role: string, id: string) {
  if ((role === 'tv' || role === 'guest') && /^[\w-]{6,64}$/.test(id)) seen[role].set(id, Date.now());
}
export function touchSound(playing: string, clip?: string) {
  soundSeen = { at: Date.now(), playing: String(playing || '').slice(0, 40) };
  const m = /^(\d{1,9})\|([\w-]{1,40})\|(\d{12,14})$/.exec(String(clip || ''));
  if (m) soundClip = { seq: Number(m[1]), key: m[2], at: Number(m[3]) };
}
/** بدء المقطع الفعليّ إن كان المقطعَ المنتظر لهذه المرحلة نفسها (seq)، وإلّا null فتعود الشاشات للموعد المخطّط */
function clipAt(r: Row, key?: string | null): number | null {
  return key && soundClip.seq === r.seq && soundClip.key === key && Math.abs(soundClip.at - Date.now()) < 3600_000 ? soundClip.at : null;
}
const nums = (v: any): number[] | null => (Array.isArray(v) && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? v : null);
function presence() {
  const now = Date.now();
  const cnt = (m: Map<string, number>, ms: number) => { let n = 0; for (const [k, t] of m) { if (now - t < ms) n++; else if (now - t > 600_000) m.delete(k); } return n; };
  return { tvs: cnt(seen.tv, 9000), guests: cnt(seen.guest, 25_000), sound: { alive: now - soundSeen.at < 6000, playing: now - soundSeen.at < 6000 ? soundSeen.playing : '' } };
}

/** كم كرتاً كُشف حتّى الآن (يحكم الصور والبيانات) */
function revealedCards(r: Row): number {
  const n = cardsOf(r.content).length;
  if (r.stage === 'cards') return Math.max(0, Math.min(n, r.card_index + 1));
  return rank(r.stage) > rank('cards') ? n : 0;
}

const ENTRY_BEFORE = 12 * 3600_000;
const ENTRY_AFTER = 6 * 3600_000;

/** 🏁 انتهت ليلة الإطلاق: مرّت نافذة الدخول (٦ ساعات بعد الكسر). الصفحات العامّة تتوقّف والتطبيق يخفي بابها.
 *  إطلاقٌ قادم بموعد كسرٍ جديد يعيدها تلقائيّاً، ومفتاح المعاينة يبقى يفتحها للتجربة. */
export async function launchRetired(previewKey = ''): Promise<boolean> {
  const r = await load();
  const c = r.content || {};
  const breakAt = c.breakAt ? new Date(c.breakAt).getTime() : 0;
  if (!breakAt || Date.now() <= breakAt + ENTRY_AFTER) return false;
  return !(c.previewKey && previewKey === c.previewKey);
}

/** ما يراه العموم (التلفاز والهاتف): مقتطعٌ حسب المرحلة */
export async function publicState(previewKey?: string, opts: { admin?: boolean } = {}) {
  const r = await load();
  const c = r.content || {};
  // قبل يوم الإطلاق: التجربة بمحتوى حقيقيّ لا تُكشف إلّا لشاشةٍ معها مفتاح المعاينة (المحفوظ في المحتوى، لا في الكود)
  // أو لحساب أدمن (يجرّب الدخول من تطبيق اللاعب حيث لا رابط بمفتاح)
  const breakAt = c.breakAt ? new Date(c.breakAt).getTime() : 0;
  const early = !!breakAt && Date.now() < breakAt - 3 * 3600_000;
  const allowed = !early || (!!c.previewKey && previewKey === c.previewKey) || !!opts.admin;
  const st = allowed ? rank(r.stage) : Math.min(rank(r.stage), rank('countdown'));
  const k = await cachedCounts();
  const out: any = {
    stage: allowed ? r.stage : (st >= rank('countdown') ? 'countdown' : r.stage), seq: allowed ? r.seq : 0, stageAt: new Date(r.stage_at).getTime(), now: Date.now(),
    cardIndex: r.card_index, run: r.run_id || null,
    breakAt: c.breakAt || null, qrUrl: c.qrUrl || null,
    poll: { open: !!r.poll_open, question: c.poll?.question || null, options: c.poll?.options || [], counts: k.poll },
    pause: allowed ? pauseOf(r) : null,
    // باب الدخول من تطبيق اللاعب (الويب المثبّت وأندرويد): يوم الإطلاق، من ١٢ ساعة قبل الكسر إلى ٦ ساعات بعده
    entry: { open: !!breakAt && Date.now() >= breakAt - ENTRY_BEFORE && Date.now() <= breakAt + ENTRY_AFTER },
  };
  // الأدمن داخل التطبيق: مفتاح المعاينة يصله من الخادم لتظهر صور الكروت في التجربة (لا يُكتب في التطبيق ولا الكود)
  if (opts.admin && early && c.previewKey) out.pk = c.previewKey;
  // ما كُشف من المرحلة ذات الخطوات: حتّى الخطوة الحاليّة، وكلّه بعد تجاوزها
  const upto = (stage: string) => (r.stage === stage ? Math.max(0, r.card_index) + 1 : rank(r.stage) > rank(stage) ? undefined : 0);
  if (st >= rank('club') && c.club) {
    out.club = { title: c.club.title || null, slides: (c.club.slides || []).slice(0, upto('club')), total: (c.club.slides || []).length };
  }
  if (st >= rank('stats') && c.stats) {
    const items = (c.stats.items || []).slice(0, upto('stats')).map((x: any, i: number) => (guessHidden(r, i)
      ? { label: x.label, sub: x.sub || null, n: null, digits: String(Math.round(Number(x.n) || 0)).length, guess: true }
      : { ...x, guess: guessOn(r).includes(i) }));
    out.stats = { title: c.stats.title || null, sub: c.stats.sub || null, items, total: (c.stats.items || []).length };
    if (r.stage === 'stats') {
      const i = Math.max(0, r.card_index);
      if (guessOn(r).includes(i)) {
        const db = getDB(); let count = 0;
        if (db) { const [x] = rows(await db.execute(sql`SELECT count(*)::int n FROM launch_guesses WHERE stat_idx = ${i}`)); count = x?.n || 0; }
        out.guess = { idx: i, open: guessOpenNow(r), revealedAt: revealedAt(r, i), count, winner: r.extra?.winners?.[String(i)] || null };
      }
    }
  }
  if (st >= rank('champs')) {
    // الأبطال يُكشفون من الثالث إلى الأوّل: لا يصل اسم أيٍّ منهم قبل كشفه
    const ch = await champsOf(r);
    const shown = r.stage === 'champs' ? Math.max(0, Math.min(3, r.card_index)) : 3;
    out.champs = { title: c.champs?.title || null, total: ch.length, items: ch.map((x, i) => ({ x, place: i + 1 })).filter(({ place }) => place > ch.length - shown).map(({ x, place }) => PUBLIC_CHAMP(x, place)) };
  }
  if (st >= rank('certs')) {
    // الشهادات تُكشف واحدةً واحدة: لا يصل اسم صاحب الشهادة التالية قبل مناداته
    const list = certsOf(r);
    out.certs = { title: c.certs?.title || null, items: list.slice(0, upto('certs')), total: list.length, bg: certBgFile() ? '/api/launch-show/asset/cert-bg' : null };
  }
  out.step = STEPPED.includes(r.stage) ? Math.max(0, r.card_index) : null;
  // الرعاة: على شاشة الاستقبال بالتناوب، وجدارهم قبل الكسر، وفي الختام (أسماؤهم وشعاراتهم ليست سرّاً)
  out.sponsors = sponsorsOf(c).map((x: any) => ({ name: x.name, logo: x.logo ? `/api/launch-show/asset/sponsor/${encodeURIComponent(x.logo)}` : null, main: !!x.main, prize: x.prize || null }));
  if (st >= rank('break')) {
    out.title = c.title || null; out.motto = c.motto || null;
    // ws/we: بداية كلّ كلمة ونهايتها (ثوانٍ من بدء صوت نجوى) من محاذاة الصوت بالنصّ؛ at: بدؤه الفعليّ
    out.prophecy = c.prophecy ? {
      lead: c.prophecy.lead ?? 4, lines: c.prophecy.lines || [], ws: nums(c.prophecy.ws), we: nums(c.prophecy.we),
      at: r.stage === 'break' ? clipAt(r, c.prophecy.audio) : null,
    } : null;
  }
  if (st >= rank('cards')) {
    // wt: أوقات ظهور الكلمات (ثوانٍ من بدء مقطع الراوي) — النصّ يظهر مع الصوت لا قبله (الجوّال)
    // ws/we: بداية كلّ كلمة ونهايتها من محاذاة صوت الراوي بالنصّ — الكلمة المضاءة على التلفاز
    out.cardsIntro = c.cardsIntro ? { text: c.cardsIntro.text || '', wt: Array.isArray(c.cardsIntro.wt) ? c.cardsIntro.wt : null, ws: nums(c.cardsIntro.ws), we: nums(c.cardsIntro.we) } : null;
    out.cards = cardsOf(c).slice(0, revealedCards(r)).map((x: any) => ({
      key: x.key, name: x.name, slogan: x.slogan, text: x.text, entry: x.entry, image: `/api/launch-show/asset/card/${encodeURIComponent(x.key)}`,
      wt: Array.isArray(x.wt) ? x.wt : null, ws: nums(x.ws), we: nums(x.we),
    }));
    out.cardsTotal = cardsOf(c).length;
    out.clipAt = r.stage === 'cards' ? clipAt(r, r.card_index === -1 ? c.cardsIntro?.audio : cardsOf(c)[r.card_index]?.audio) : null;
  }
  // تصويت الجمهور على الكروت الخمسة: بعد كشفها كلّها
  if (st >= rank('lineup')) { const cv = cvoteView(r, k.cvote || {}); if (cv) out.cardVote = cv; }
  if (st >= rank('draw')) {
    out.draw = { title: c.draw?.title || null, prize: c.draw?.prize || null, count: poolOf(r).length };
    if (r.winner) { out.winner = { name: r.winner.name, at: r.winner.at }; out.drawNames = r.winner.pool || []; }
  }
  // البنغو: التلفاز والجوّال ينتقلان إلى صفحتي البنغو الجاهزتين
  if (st >= rank('bingo')) out.bingo = { tv: c.bingo?.tv || '/bingo/tv', player: c.bingo?.player || '/bingo' };
  if (st >= rank('end')) out.end = c.end || null;
  return out;
}

/** ما يراه الليدر ولابتوب الصوت: كلّ شيء + الإحصاءات + مفاتيح الصوت */
export async function staffState() {
  const r = await load(true);
  const k = await counts();
  return {
    stage: r.stage, seq: r.seq, stageAt: new Date(r.stage_at).getTime(), now: Date.now(), cardIndex: r.card_index,
    pollOpen: r.poll_open, answer: r.answer, winner: r.winner ? { name: r.winner.name, phone: r.winner.phone, at: r.winner.at } : null,
    counts: k, stages: STAGES, lastAction: r.last_action, presence: presence(),
    content: r.content || {},
    hasContent: !!(r.content && Object.keys(r.content).length),
    step: STEPPED.includes(r.stage) ? Math.max(0, r.card_index) : null,
    steps: STEPPED.includes(r.stage) ? stepsOf(r, r.stage) : 0,
    certs: certsOf(r), pool: poolOf(r), certBg: !!certBgFile(),
    pause: pauseOf(r), champPool: await champPool(r), champs: (await champsOf(r)).map((x, i) => PUBLIC_CHAMP(x, i + 1)),
    guessOn: guessOn(r), revealed: r.extra?.revealed || {}, winners: r.extra?.winners || {},
    cvote: cvoteView(r, k.cvote || {}),
    guess: r.stage === 'stats' && guessOn(r).includes(Math.max(0, r.card_index))
      ? { idx: Math.max(0, r.card_index), open: guessOpenNow(r), revealedAt: revealedAt(r, Math.max(0, r.card_index)), openedAt: new Date(r.stage_at).getTime(), ...(await guessBoard(r, Math.max(0, r.card_index))) }
      : null,
  };
}

/** القوائم الملصقة؛ bump: الشاشات تعيد القراءة فوراً (الشهادات أثناء عرضها) */
async function writeExtra(extra: any, bump = false) {
  const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
  await db.execute(sql`UPDATE launch_show SET extra = ${JSON.stringify(extra)}::jsonb, updated_at = now()${bump ? sql`, seq = seq + 1` : sql``} WHERE id = 1`);
  cache = null;
}

async function write(patch: Partial<{ stage: Stage; card_index: number; poll_open: boolean; answer: string | null; winner: any }>, bump = true, action = '') {
  const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
  const cur = await load(true);
  const stage = patch.stage ?? cur.stage;
  const card = patch.card_index ?? cur.card_index;
  const poll = patch.poll_open ?? cur.poll_open;
  const answer = patch.answer !== undefined ? patch.answer : cur.answer;
  const winner = patch.winner !== undefined ? patch.winner : cur.winner;
  if (bump) {
    await db.execute(sql`UPDATE launch_show SET stage = ${stage}, card_index = ${card}, poll_open = ${poll}, answer = ${answer},
      winner = ${winner == null ? null : JSON.stringify(winner)}::jsonb, seq = seq + 1, stage_at = now(), updated_at = now(), last_action = ${action || null} WHERE id = 1`);
  } else {
    await db.execute(sql`UPDATE launch_show SET stage = ${stage}, card_index = ${card}, poll_open = ${poll}, answer = ${answer},
      winner = ${winner == null ? null : JSON.stringify(winner)}::jsonb, updated_at = now() WHERE id = 1`);
  }
  cache = null; countCache = null;
}


/** أوامر الليدر */
export async function control(action: string, body: any) {
  const r = await load(true);
  const nCards = cardsOf(r.content).length;
  switch (action) {
    case 'goto': {
      const s = String(body?.stage || '');
      if (!STAGES.includes(s as Stage)) throw new Error('مرحلة غير معروفة');
      await write({ stage: s as Stage, card_index: s === 'cards' ? -1 : STEPPED.includes(s) ? 0 : r.card_index, poll_open: s === 'countdown' ? r.poll_open : false }, true, 'goto');
      break;
    }
    case 'step': {   // الخطوة التالية/السابقة داخل التعريف أو الأرقام أو الشهادات
      if (!STEPPED.includes(r.stage)) throw new Error('لا خطوات في هذه المرحلة');
      const back = Number(body?.dir) < 0;
      const n = stepsOf(r, r.stage); const to = Math.max(0, r.card_index) + (back ? -1 : 1);
      if (to < 0 || to >= n) throw new Error(to < 0 ? 'هذه أوّل خطوة' : 'هذه آخر خطوة');
      await write({ card_index: to }, true, back ? 'back' : 'next');
      break;
    }
    case 'set_certs': {
      // سطرٌ لكلّ شهادة: الاسم | اللقب | الدليل (أو مفصولة بـTab إن لُصقت من جدول).
      // ما كان معروفاً من الشهادة نفسها (مركزها في الترتيب، حسابها، بلا «والدليل:») يبقى لها إن بقي اسمها
      const old = new Map(certsOf(r).map(x => [x.name, x] as const));
      const list: Cert[] = String(body?.text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 300).map(l => {
        const [name, nick = '', ...rest] = l.split(/\s*[|\t]\s*/);
        const nm = String(name || '').slice(0, 60); const o = old.get(nm);
        return { name: nm, nick: String(nick || '').slice(0, 80), proof: rest.join(' | ').slice(0, 240),
          ...(o?.noLabel ? { noLabel: true } : {}), ...(o?.pos != null ? { pos: o.pos } : {}), ...(o?.pids ? { pids: o.pids } : {}) };
      }).filter(x => x.name);
      await writeExtra({ ...(r.extra || {}), certs: list }, r.stage === 'certs');
      break;
    }
    case 'set_guess_on': {   // هل يتوقّع الجمهور هذا الرقم؟ (قبل عرضه)
      const i = Number(body?.idx); const n = stepsOf(r, 'stats');
      if (!Number.isInteger(i) || i < 0 || i >= n) throw new Error('رقم غير معروف');
      if (revealedAt(r, i) != null) throw new Error('هذا الرقم كُشف');
      const on = new Set(guessOn(r)); if (body?.on) on.add(i); else on.delete(i);
      await writeExtra({ ...(r.extra || {}), guessOn: [...on].sort((a, b) => a - b) }, r.stage === 'stats' && Math.max(0, r.card_index) === i);
      break;
    }
    case 'guess_reveal': {   // اكشف الرقم: يقف العدّاد على الشاشة ويُغلق التوقّع
      if (!guessOpenNow(r)) throw new Error('لا توقّع مفتوح الآن');
      const i = Math.max(0, r.card_index);
      await writeExtra({ ...(r.extra || {}), revealed: { ...(r.extra?.revealed || {}), [String(i)]: Date.now() } });
      break;
    }
    case 'guess_winner': {   // اعرض هذا الفائز على الشاشة (أو امسحه)
      if (r.stage !== 'stats') throw new Error('لسنا في أرقام الموسم');
      const i = Math.max(0, r.card_index); const winners = { ...(r.extra?.winners || {}) };
      if (body?.clear) delete winners[String(i)];
      else {
        const b = await guessBoard(r, i, 200); const g = b.top.find((x: any) => x.id === Number(body?.id));
        if (!g) throw new Error('توقّع غير معروف');
        winners[String(i)] = { id: g.id, name: g.name, value: g.value, photo: g.photo, diff: g.diff, ms: Math.max(0, g.at - new Date(r.stage_at).getTime()) };
      }
      await writeExtra({ ...(r.extra || {}), winners });
      break;
    }
    case 'pause': {   // إيقافٌ مؤقّت للحكاية أو الكرت (الصوت والكلمة المضاءة يقفان معاً)، ثمّ استئناف من نفس النقطة
      if (!PAUSABLE.includes(r.stage)) throw new Error('الإيقاف المؤقّت لكسر الختم والكروت فقط');
      const cur = r.extra?.pause && r.extra.pause.seq === r.seq ? r.extra.pause : { seq: r.seq, at: null, total: 0 };
      const now = Date.now(); let next: Pause;
      if (body?.on) next = cur.at != null ? cur : { seq: r.seq, at: now, total: cur.total || 0 };
      else next = cur.at != null ? { seq: r.seq, at: null, total: (cur.total || 0) + Math.max(0, now - cur.at) } : cur;
      await writeExtra({ ...(r.extra || {}), pause: next });
      break;
    }
    case 'champ_skip': {   // استبعد مرشّحاً من التتويج (أو أعده) — يأخذ التالي في الترتيب مكانه
      const id = Number(body?.id); if (!Number.isInteger(id) || id <= 0) throw new Error('لاعب غير معروف');
      const skip = new Set((r.extra?.champSkip || []).map(Number)); if (body?.skip) skip.add(id); else skip.delete(id);
      champCache = null;
      await writeExtra({ ...(r.extra || {}), champSkip: [...skip] }, r.stage === 'champs');
      break;
    }
    case 'champ_name': {   // الاسم كما يُقرأ على الشاشة (الاسم في التطبيق أحياناً بالإنجليزيّ أو فيه رموز)
      const id = Number(body?.id); if (!Number.isInteger(id) || id <= 0) throw new Error('لاعب غير معروف');
      const v = String(body?.name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      const names = { ...(r.extra?.champNames || {}) }; if (v) names[String(id)] = v; else delete names[String(id)];
      champCache = null;
      await writeExtra({ ...(r.extra || {}), champNames: names }, r.stage === 'champs');
      break;
    }
    case 'set_pool': {
      // من خمّن اسم الموسم صحيحاً على إنستجرام: اسمٌ أو حسابٌ في كلّ سطر، بلا تكرار
      const seen = new Set<string>(); const list: string[] = [];
      for (const l of String(body?.text || '').split(/[\r\n,،]+/)) {
        const v = l.trim().replace(/\s+/g, ' ').slice(0, 60); const key = v.toLowerCase().replace(/^@/, '');
        if (v && !seen.has(key)) { seen.add(key); list.push(v); }
        if (list.length >= 5000) break;
      }
      await writeExtra({ ...(r.extra || {}), pool: list });
      break;
    }
    case 'card_next': {
      if (r.stage !== 'cards') { await write({ stage: 'cards', card_index: -1 }, true, 'next'); break; }
      if (r.card_index + 1 >= nCards) { await write({ stage: 'lineup' }, true, 'next'); break; }
      await write({ card_index: r.card_index + 1 }, true, 'next');
      break;
    }
    case 'card_prev': {
      if (r.stage === 'lineup') { await write({ stage: 'cards', card_index: nCards - 1 }, true, 'back'); break; }
      if (r.stage !== 'cards') throw new Error('لسنا في مرحلة الكروت');
      await write({ card_index: Math.max(-1, r.card_index - 1) }, true, 'back');
      break;
    }
    case 'back': {   // رجوع خطوة: داخل الكروت كرتاً، وداخل التعريف/الأرقام/الشهادات خطوةً، وغير ذلك مرحلةً (بلا تشغيل صوت)
      if (r.stage === 'cards' && r.card_index >= 0) { await write({ card_index: r.card_index - 1 }, true, 'back'); break; }
      if (STEPPED.includes(r.stage) && r.card_index > 0) { await write({ card_index: r.card_index - 1 }, true, 'back'); break; }
      if (r.stage === 'lineup') { await write({ stage: 'cards', card_index: nCards - 1 }, true, 'back'); break; }
      const i = rank(r.stage); if (i <= 0) throw new Error('هذه أوّل مرحلة');
      let prev: Stage = STAGES[i - 1];
      if (prev === 'draw') prev = 'lineup';
      const ci = prev === 'cards' ? nCards - 1 : STEPPED.includes(prev) ? Math.max(0, stepsOf(r, prev) - 1) : r.card_index;
      await write({ stage: prev, card_index: ci, winner: rank(prev) < rank('draw') ? null : r.winner }, true, 'back');
      break;
    }
    case 'cvote': {   // افتح/سكّر تصويت الجمهور على الكروت (والسؤال معه). التسكير = لحظة إعلان الأعلى
      const open = !!body?.open; const cur = r.extra?.cvote;
      const q = String(body?.question ?? cur?.q ?? '').trim().replace(/\s+/g, ' ').slice(0, 90) || CVOTE_Q;
      if (open && r.stage !== 'lineup') throw new Error('التصويت على الكروت وقت «الكروت معاً» بس');
      const next: CVote = open
        ? { open: true, q, at: cur?.open ? cur.at : Date.now(), closedAt: null }
        : { open: false, q, at: cur?.at ?? null, closedAt: cur?.open ? Date.now() : (cur?.closedAt ?? null) };
      await writeExtra({ ...(r.extra || {}), cvote: next });
      countCache = null;
      break;
    }
    case 'cvote_clear': {   // امسح أصوات الكروت (للتجربة) وارجع لما قبل التصويت
      const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
      await db.execute(sql`DELETE FROM launch_card_votes`);
      const { cvote: _drop, ...rest } = r.extra || {};
      await writeExtra(rest);
      countCache = null;
      break;
    }
    case 'replay': await write({}, true, 'replay'); break;   // يعيد مقطع المرحلة الحاليّة وتوقيتها على كلّ الشاشات
    case 'poll': await write({ poll_open: !!body?.open }, false); break;
    case 'draw': {
      // سحب مسابقة إنستجرام: بين الأسماء الملصقة؛ «أعد السحب» يستبعد كلّ من فاز قبله
      const exclude: string[] = body?.redraw && r.winner?.name ? [r.winner.name, ...(r.winner.excluded || [])] : [];
      const pool = poolOf(r).filter(p => !exclude.includes(p));
      if (!pool.length) throw new Error(poolOf(r).length ? 'استُبعد الجميع' : 'الصق قائمة المشاركين أوّلاً');
      const w = pool[randomInt(pool.length)];
      // أسماء الدوران: الفائز ضمنها، والباقي عيّنة عشوائيّة
      const others = pool.filter(p => p !== w);
      for (let j = others.length - 1; j > 0; j--) { const q = randomInt(j + 1); [others[j], others[q]] = [others[q], others[j]]; }
      await write({ stage: 'draw', winner: { name: w, at: Date.now(), pool: [w, ...others.slice(0, 59)], excluded: exclude } }, true, 'draw');
      break;
    }
    case 'reset': {
      const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
      if (body?.wipe) {
        await db.execute(sql`DELETE FROM launch_poll_votes`); await db.execute(sql`DELETE FROM launch_predictions`); await db.execute(sql`DELETE FROM launch_guesses`);
        await db.execute(sql`DELETE FROM launch_card_votes`);
        const { cvote: _drop, ...rest } = r.extra || {};
        await writeExtra({ ...rest, revealed: {}, winners: {} });
        await db.execute(sql`UPDATE launch_show SET run_id = substr(md5(random()::text), 1, 12) WHERE id = 1`);
      }
      await write({ stage: 'idle', card_index: -1, poll_open: false, answer: null, winner: null }, true, 'reset');
      break;
    }
    default: throw new Error('أمر غير معروف');
  }
  return staffState();
}

export function normPhone(p: any): string | null {
  let d = String(p || '').replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/\D/g, '');
  if (d.startsWith('00962')) d = d.slice(5); else if (d.startsWith('962')) d = d.slice(3);
  if (d.length === 9 && d.startsWith('7')) d = '0' + d;
  return /^07[789]\d{7}$/.test(d) ? d : null;
}

/** توقّع رقمٍ من أرقام الموسم: مرّة واحدة لكلّ جهاز ولكلّ لاعب، وفقط والرقم مفتوحٌ للتوقّع */
export async function guess(input: { deviceId: string; name?: any; value: any; playerId?: number | null }) {
  const r = await load(true);
  if (!guessOpenNow(r)) throw Object.assign(new Error('التوقّع مغلق الآن'), { status: 409 });
  const idx = Math.max(0, r.card_index);
  const value = Math.round(Number(String(input.value ?? '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[^\d]/g, '')));
  if (!Number.isFinite(value) || value < 0 || value > 1e9) throw Object.assign(new Error('اكتب رقماً'), { status: 400 });
  const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
  // لاعبٌ مسجّل: اسمه من حسابه (ما في الرمز قد يكون قديماً أو فارغاً)
  let raw = String(input.name || '');
  if (input.playerId) { const [p] = rows(await db.execute(sql`SELECT name FROM players WHERE id = ${input.playerId} LIMIT 1`)); if (p?.name) raw = p.name; }
  const name = raw.trim().replace(/\s+/g, ' ').slice(0, 40);
  if (name.length < 2) throw Object.assign(new Error('اكتب اسمك'), { status: 400 });
  const ins = rows(await db.execute(sql`INSERT INTO launch_guesses (stat_idx, device_id, player_id, name, value)
      VALUES (${idx}, ${input.deviceId}, ${input.playerId ?? null}, ${name}, ${value}) ON CONFLICT DO NOTHING RETURNING id, value`));
  if (ins[0]) return { idx, id: Number(ins[0].id), value: Number(ins[0].value), first: true };
  const [old] = rows(await db.execute(sql`SELECT id, value FROM launch_guesses WHERE stat_idx = ${idx} AND (device_id = ${input.deviceId} OR (${input.playerId ?? null}::int IS NOT NULL AND player_id = ${input.playerId ?? null}::int)) LIMIT 1`));
  return { idx, id: Number(old?.id), value: Number(old?.value), first: false };
}

/** شعار راعٍ (ليس سرّاً، لكنّه خارج المستودع العلنيّ) */
export function sponsorLogo(file: string): string | null {
  if (!/^[\w.-]{1,80}$/.test(file)) return null;
  const p = path.join(LAUNCH_DIR, 'sponsors', file);
  return fs.existsSync(p) ? p : null;
}

export async function vote(deviceId: string, choice: string) {
  const r = await load();
  if (!r.poll_open) throw Object.assign(new Error('التصويت مغلق'), { status: 409 });
  const keys = (r.content?.poll?.options || []).map((o: any) => o.key);
  if (!keys.includes(choice)) throw Object.assign(new Error('خيار غير معروف'), { status: 400 });
  const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
  await db.execute(sql`INSERT INTO launch_poll_votes (device_id, choice) VALUES (${deviceId}, ${choice})
    ON CONFLICT (device_id) DO UPDATE SET choice = EXCLUDED.choice, created_at = now()`);
  countCache = null;
}

/** صوت جهازٍ على كرتٍ من الخمسة — يتغيّر ما دام التصويت مفتوحاً */
export async function cardVote(deviceId: string, key: string) {
  const r = await load();
  if (r.stage !== 'lineup' || !r.extra?.cvote?.open) throw Object.assign(new Error('التصويت مسكّر'), { status: 409 });
  if (!cardsOf(r.content).some((x: any) => String(x.key) === key)) throw Object.assign(new Error('كرت غير معروف'), { status: 400 });
  const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
  await db.execute(sql`INSERT INTO launch_card_votes (device_id, card_key) VALUES (${deviceId}, ${key})
    ON CONFLICT (device_id) DO UPDATE SET card_key = EXCLUDED.card_key, created_at = now()`);
  countCache = null;
  return { key };
}

export async function predict(input: { name: any; phone: any; choice: any; deviceId?: any }) {
  const r = await load();
  if ((r.stage as string) !== 'predict') throw Object.assign(new Error('باب النبوءات مغلق الآن'), { status: 409 });   // لا مرحلة توقّع في ترتيب الليلة الحاليّ
  const name = String(input.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 40) throw Object.assign(new Error('اكتب اسمك (من حرفين إلى ٤٠ حرفاً)'), { status: 400 });
  const phone = normPhone(input.phone);
  if (!phone) throw Object.assign(new Error('رقم الهاتف غير صحيح: اكتبه مثل 0791234567'), { status: 400 });
  const keys = (r.content?.predict?.options || []).map((o: any) => o.key);
  const choice = String(input.choice || '');
  if (!keys.includes(choice)) throw Object.assign(new Error('اختر نبوءتك'), { status: 400 });
  const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
  await db.execute(sql`INSERT INTO launch_predictions (phone, name, choice, device_id) VALUES (${phone}, ${name}, ${choice}, ${String(input.deviceId || '').slice(0, 64) || null})
    ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name, choice = EXCLUDED.choice, device_id = EXCLUDED.device_id, updated_at = now()`);
  countCache = null;
  return { phone, choice };
}

/** نبوءة لاعبٍ داخل التطبيق: الاسم والرقم من حسابه، لا يكتب شيئاً.
 *  رقمٌ غير أردنيّ يُحفظ بأرقامه كما هي (أو بمعرّف الحساب) فلا يُرفض لاعبٌ مسجّل. */
export async function predictAs(acct: { playerId: number; name: string; phone: string }, choice: any, deviceId?: any) {
  const digits = String(acct.phone || '').replace(/\D/g, '');
  const phone = normPhone(acct.phone) || (digits.length >= 8 ? digits.slice(-15) : `p${acct.playerId}`);
  const name = String(acct.name || '').trim().replace(/\s+/g, ' ').slice(0, 40) || 'لاعب';
  const r = await load();
  if ((r.stage as string) !== 'predict') throw Object.assign(new Error('باب النبوءات مغلق الآن'), { status: 409 });   // لا مرحلة توقّع في ترتيب الليلة الحاليّ
  const keys = (r.content?.predict?.options || []).map((o: any) => o.key);
  const ch = String(choice || '');
  if (!keys.includes(ch)) throw Object.assign(new Error('اختر نبوءتك'), { status: 400 });
  const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
  await db.execute(sql`INSERT INTO launch_predictions (phone, name, choice, device_id) VALUES (${phone}, ${name}, ${ch}, ${String(deviceId || '').slice(0, 64) || null})
    ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name, choice = EXCLUDED.choice, device_id = EXCLUDED.device_id, updated_at = now()`);
  countCache = null;
  return { phone, name, choice: ch };
}

/** صورة كرت — فقط بعد كشفه */
export async function cardAsset(key: string, previewKey?: string): Promise<string | null> {
  const r = await load();
  const c = r.content || {};
  const breakAt = c.breakAt ? new Date(c.breakAt).getTime() : 0;
  if (breakAt && Date.now() < breakAt - 3 * 3600_000 && !(c.previewKey && previewKey === c.previewKey)) return null;
  const list = cardsOf(r.content);
  const i = list.findIndex((x: any) => x.key === key);
  if (i < 0 || i >= revealedCards(r)) return null;
  const file = String(list[i].image || '');
  if (!/^[\w.-]+$/.test(file)) return null;
  const p = path.join(LAUNCH_DIR, 'cards', file);
  return fs.existsSync(p) ? p : null;
}

/** خلفيّة الشهادة (تصميمها المعتمد بلا نصوص) — من مرحلة الشهادات فما بعد */
function certBgFile(): string | null {
  for (const ext of ['.webp', '.jpg', '.png']) { const p = path.join(LAUNCH_DIR, 'cert-bg' + ext); if (fs.existsSync(p)) return p; }
  return null;
}
export async function certBgAsset(previewKey?: string): Promise<string | null> {
  const r = await load(); const c = r.content || {};
  const breakAt = c.breakAt ? new Date(c.breakAt).getTime() : 0;
  if (breakAt && Date.now() < breakAt - 3 * 3600_000 && !(c.previewKey && previewKey === c.previewKey)) return null;
  if (rank(r.stage) < rank('certs')) return null;
  return certBgFile();
}

/** صور حملة الموسم على التلفاز (الشخصيّات في الزقاق، وعنوان الموسم المجسّم) — خاصّة لا ثابتة:
 *  قبل يوم الإطلاق بمفتاح المعاينة فقط (فيها شخصيّات الكروت الجديدة)، والعنوان لا يُخدم قبل كسر الختم (اسم الموسم). */
// season-1/2: لقطة صفحة الرانك لموسمَي الانطلاقة والعهد (شريحة «٣ مواسم» — فيها أسماء لاعبين، فخاصّة لا ثابتة في المستودع)
const ART = new Set(['lineup', 'lineup-blur', 'alley-a', 'alley-b', 'alley-b-blur', 'title', 'season-1', 'season-2']);
export async function artAsset(name: string, previewKey?: string): Promise<string | null> {
  if (!ART.has(name)) return null;
  const r = await load(); const c = r.content || {};
  const breakAt = c.breakAt ? new Date(c.breakAt).getTime() : 0;
  const keyOk = !!(c.previewKey && previewKey === c.previewKey);
  if (breakAt && Date.now() < breakAt - 3 * 3600_000 && !keyOk) return null;
  if (name === 'title' && rank(r.stage) < rank('break')) return null;
  for (const ext of ['.webp', '.jpg', '.png']) { const p = path.join(LAUNCH_DIR, 'art', name + ext); if (fs.existsSync(p)) return p; }
  return null;
}

/** مقطع صوت — للطاقم فقط */
export function audioFile(key: string): string | null {
  if (!/^[\w-]+$/.test(key)) return null;
  for (const ext of ['.mp3', '.m4a', '.wav']) {
    const p = path.join(LAUNCH_DIR, 'audio', key + ext);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** تحميل المحتوى من ملفّ JSON على السيرفر (سكربت launch-show-content) */
export async function setContent(content: any) {
  const db = getDB(); if (!db) throw new Error('قاعدة البيانات غير متّصلة');
  await db.execute(sql`UPDATE launch_show SET content = ${JSON.stringify(content)}::jsonb, updated_at = now() WHERE id = 1`);
  cache = null;
}
