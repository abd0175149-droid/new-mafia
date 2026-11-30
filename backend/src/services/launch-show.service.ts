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

// ترتيب الليلة (جدول المالك 2026-11-30): استقبال وعدّ ⟵ تعريف بالنادي ⟵ أرقام الموسم ⟵ الشهادات ⟵ كسر الختم ⟵ الكروت
// ⟵ الكروت معاً ⟵ سحب مسابقة إنستجرام ⟵ البنغو. (توقّع «أوّل لعبة» حُذف: لا لعب تلك الليلة)
export const STAGES = ['idle', 'countdown', 'club', 'stats', 'certs', 'break', 'cards', 'lineup', 'draw', 'bingo', 'end'] as const;
/** مراحل بخطوات داخلها (شريحة/رقم/شهادة) — موضعها في card_index */
const STEPPED: readonly string[] = ['club', 'stats', 'certs'];
export type Stage = typeof STAGES[number];
const rank = (s: string) => Math.max(0, STAGES.indexOf(s as Stage));

export const LAUNCH_DIR = path.resolve('uploads/private/launch');

const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);

interface Row {
  stage: Stage; seq: number; stage_at: string; card_index: number; poll_open: boolean;
  answer: string | null; winner: any; content: any; updated_at: string; last_action: string | null; run_id: string | null;
  extra: { certs?: Cert[]; pool?: string[] } | null;
}
type Cert = { name: string; nick: string; proof: string };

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
  const db = getDB(); if (!db) return { poll: {}, predictions: 0, byChoice: {} as Record<string, number> };
  const poll = rows(await db.execute(sql`SELECT choice, count(*)::int n FROM launch_poll_votes GROUP BY choice`));
  const pred = rows(await db.execute(sql`SELECT choice, count(*)::int n FROM launch_predictions GROUP BY choice`));
  const byChoice: Record<string, number> = {}; let total = 0;
  for (const p of pred) { byChoice[p.choice] = p.n; total += p.n; }
  return { poll: Object.fromEntries(poll.map((p: any) => [p.choice, p.n])), predictions: total, byChoice };
}
let countCache: { at: number; v: Awaited<ReturnType<typeof counts>> } | null = null;
async function cachedCounts() {
  if (countCache && Date.now() - countCache.at < 1000) return countCache.v;
  countCache = { at: Date.now(), v: await counts() };
  return countCache.v;
}

const cardsOf = (c: any): any[] => Array.isArray(c?.cards) ? c.cards : [];
const certsOf = (r: Row): Cert[] => (Array.isArray(r.extra?.certs) ? r.extra!.certs! : []);
const poolOf = (r: Row): string[] => (Array.isArray(r.extra?.pool) ? r.extra!.pool! : []);
/** عدد خطوات المرحلة ذات الخطوات */
function stepsOf(r: Row, stage: string): number {
  const c = r.content || {};
  if (stage === 'club') return Array.isArray(c.club?.slides) ? c.club.slides.length : 0;
  if (stage === 'stats') return Array.isArray(c.stats?.items) ? c.stats.items.length : 0;
  if (stage === 'certs') return certsOf(r).length;
  return 0;
}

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
    out.stats = { title: c.stats.title || null, sub: c.stats.sub || null, items: (c.stats.items || []).slice(0, upto('stats')), total: (c.stats.items || []).length };
  }
  if (st >= rank('certs')) {
    // الشهادات تُكشف واحدةً واحدة: لا يصل اسم صاحب الشهادة التالية قبل مناداته
    const list = certsOf(r);
    out.certs = { title: c.certs?.title || null, items: list.slice(0, upto('certs')), total: list.length, bg: certBgFile() ? '/api/launch-show/asset/cert-bg' : null };
  }
  out.step = STEPPED.includes(r.stage) ? Math.max(0, r.card_index) : null;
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
      // سطرٌ لكلّ شهادة: الاسم | اللقب | الدليل (أو مفصولة بـTab إن لُصقت من جدول)
      const list: Cert[] = String(body?.text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 300).map(l => {
        const [name, nick = '', ...rest] = l.split(/\s*[|\t]\s*/);
        return { name: String(name || '').slice(0, 60), nick: String(nick || '').slice(0, 80), proof: rest.join(' | ').slice(0, 240) };
      }).filter(x => x.name);
      await writeExtra({ ...(r.extra || {}), certs: list }, r.stage === 'certs');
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
        await db.execute(sql`DELETE FROM launch_poll_votes`); await db.execute(sql`DELETE FROM launch_predictions`);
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
const ART = new Set(['lineup', 'lineup-blur', 'alley-a', 'alley-b', 'alley-b-blur', 'title']);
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
