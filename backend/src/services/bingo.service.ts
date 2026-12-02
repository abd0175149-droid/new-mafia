// ══════════════════════════════════════════════════════
// 🎱 محرّك البنجو — لعبةٌ واحدة يقودها الليدر، وتتبعها شاشة القاعة وجوّالات اللاعبين بالسحب الدوريّ
//
// • البنجو لا يكتب في جداول المافيا أبداً (قرار المالك p2): جداوله bingo_* وحدها، والقسائم club_vouchers.
// • الحالة في قاعدة البيانات لا في الذاكرة: إعادة تشغيل الخادم لا تُسقط اللعبة، والمؤقّتات (السحب
//   التلقائيّ وإغلاق نافذة المقارنة) تُقرأ من القاعدة كلّ نصف ثانية.
// • المراحل (phase): setup ← doors ← ready ← drawing ⇄ checking → won → (between ← ready) | drawing → ended
//   – doors:   الأبواب مفتوحة، اللاعبون يدخلون، لا أوراق بعد.
//   – ready:   وُلّدت أوراق المرحلة، والليدر يضغط «ابدأ السحب».
//   – drawing: السحب جارٍ (بضغطة الليدر أو تلقائيّاً).
//   – checking: أوّل ضغطة «بينجو!» صحيحة فتحت نافذة المقارنة (٢٠ ثانية افتراضيّاً)، والسحب متوقّف.
//   – won:     حُسم الفائز بأبكر لحظة ضغط، والليدر يكمل إلى المرحلة التالية.
//   – between: المرحلة التالية بورقة جديدة، تنتظر توليد أوراقها.
// • كلّ تغيير يرفع seq، فيعرف كلّ جهاز أنّ شيئاً تغيّر.
// ══════════════════════════════════════════════════════

import { randomInt } from 'crypto';
import { sql } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { flagOn } from './feature-flags.js';
import {
  newGrid, gridKey, validGrid, nextNumber, offerGrids, completion, effectivePress, rankClaims, closeClaims, nearness, voucherCode, hallCode, runId,
  cleanSettings, cleanStages, PATTERN_LABEL, type BingoSettings, type Stage, type Pattern,
} from './bingo-rules.js';

export const BINGO_FLAG = 'bingo_v1';
const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const ms = (t: any) => (t ? new Date(t).getTime() : null);
export class BingoError extends Error { constructor(msg: string, public status = 400, public code = '') { super(msg); } }
const err = (m: string, status = 400, code = '') => new BingoError(m, status, code);

// ── الجداول ─────────────────────────────────────────────
export async function ensureBingoTables(db: any) {
  // نوع الفعاليّة (قرار المالك 2026-12-01): البنجو فعاليّةٌ تُحجز مثل المافيا، والنوع يحدّد ما يُلعب فيها
  await db.execute(sql`ALTER TABLE activities ADD COLUMN IF NOT EXISTS game_kind VARCHAR(16) NOT NULL DEFAULT 'mafia'`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bingo_prizes (
    id SERIAL PRIMARY KEY, kind VARCHAR(16) NOT NULL DEFAULT 'gift', title VARCHAR(120) NOT NULL, detail TEXT NOT NULL DEFAULT '',
    value NUMERIC(10,2), valid_days INTEGER NOT NULL DEFAULT 60, sponsor VARCHAR(120) NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bingo_games (
    id SERIAL PRIMARY KEY, title VARCHAR(160) NOT NULL, activity_id INTEGER, location_id INTEGER,
    status VARCHAR(12) NOT NULL DEFAULT 'setup', phase VARCHAR(12) NOT NULL DEFAULT 'setup', phase_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    settings JSONB NOT NULL DEFAULT '{}'::jsonb, stages JSONB NOT NULL DEFAULT '[]'::jsonb,
    stage_idx INTEGER NOT NULL DEFAULT 0, deal_no INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL DEFAULT 0,
    run_id VARCHAR(16) NOT NULL DEFAULT substr(md5(random()::text), 1, 12), hall_code VARCHAR(8),
    auto BOOLEAN NOT NULL DEFAULT false, next_auto_at TIMESTAMPTZ, window_closes_at TIMESTAMPTZ,
    theme VARCHAR(12) NOT NULL DEFAULT 'club', is_test BOOLEAN NOT NULL DEFAULT false, created_by INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), opened_at TIMESTAMPTZ, started_at TIMESTAMPTZ, ended_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_bingo_games_status ON bingo_games (status, opened_at DESC)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bingo_players (
    game_id INTEGER NOT NULL REFERENCES bingo_games(id) ON DELETE CASCADE, player_id INTEGER NOT NULL,
    name VARCHAR(80) NOT NULL, phone_tail VARCHAR(4) NOT NULL DEFAULT '', device_id VARCHAR(64), via VARCHAR(8) NOT NULL DEFAULT 'code',
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(), strikes INTEGER NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ,
    PRIMARY KEY (game_id, player_id))`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bingo_cards (
    id SERIAL PRIMARY KEY, game_id INTEGER NOT NULL REFERENCES bingo_games(id) ON DELETE CASCADE, deal_no INTEGER NOT NULL,
    player_id INTEGER NOT NULL, slot INTEGER NOT NULL DEFAULT 1, no INTEGER NOT NULL, grid JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (game_id, deal_no, player_id, slot), UNIQUE (game_id, deal_no, no))`);
  // الأوراق المقترحة قبل التوزيع (قرار المالك 2026-11-30): أربع يتصفّحها اللاعب ويختار واحدة،
  // ومن لم يختر حين يضغط الليدر «ولّد الأوراق» تُعتمد له الورقة الظاهرة أمامه (shown_idx).
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bingo_offers (
    game_id INTEGER NOT NULL REFERENCES bingo_games(id) ON DELETE CASCADE, deal_no INTEGER NOT NULL, player_id INTEGER NOT NULL,
    grids JSONB NOT NULL, shown_idx INTEGER NOT NULL DEFAULT 0, picked BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (game_id, deal_no, player_id))`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bingo_draws (
    game_id INTEGER NOT NULL REFERENCES bingo_games(id) ON DELETE CASCADE, deal_no INTEGER NOT NULL, seq INTEGER NOT NULL,
    number INTEGER NOT NULL, reveal_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (game_id, deal_no, seq), UNIQUE (game_id, deal_no, number))`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bingo_claims (
    id SERIAL PRIMARY KEY, game_id INTEGER NOT NULL REFERENCES bingo_games(id) ON DELETE CASCADE,
    deal_no INTEGER NOT NULL, stage_idx INTEGER NOT NULL, card_id INTEGER, player_id INTEGER NOT NULL,
    press_raw BIGINT, press_at TIMESTAMPTZ NOT NULL, clamped VARCHAR(8) NOT NULL DEFAULT '', rtt_ms INTEGER, offset_ms INTEGER,
    arrived_at TIMESTAMPTZ NOT NULL, complete_at TIMESTAMPTZ, marks JSONB, cells JSONB,
    valid BOOLEAN NOT NULL, reason VARCHAR(40) NOT NULL DEFAULT '', outcome VARCHAR(10) NOT NULL DEFAULT 'pending',
    device_id VARCHAR(64), created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_bingo_claims_game ON bingo_claims (game_id, stage_idx)`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bingo_winners (
    id SERIAL PRIMARY KEY, game_id INTEGER NOT NULL REFERENCES bingo_games(id) ON DELETE CASCADE, stage_idx INTEGER NOT NULL,
    claim_id INTEGER, player_id INTEGER NOT NULL, card_id INTEGER, prize JSONB, voucher_id INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  // أكثر من فائز في المرحلة (قرار المالك 2026-11-30): تقاسم الجائزة، أو قرعة بين المتقاربين، وجوائز الترضية من الليدر.
  // kind: win | consolation — how: first | shared | draw | leader — share_of: عدد المتقاسمين — pool: من دخلوا القرعة
  await db.execute(sql`ALTER TABLE bingo_winners ADD COLUMN IF NOT EXISTS kind VARCHAR(12) NOT NULL DEFAULT 'win'`);
  await db.execute(sql`ALTER TABLE bingo_winners ADD COLUMN IF NOT EXISTS how VARCHAR(10) NOT NULL DEFAULT 'first'`);
  await db.execute(sql`ALTER TABLE bingo_winners ADD COLUMN IF NOT EXISTS share_of INTEGER NOT NULL DEFAULT 1`);
  await db.execute(sql`ALTER TABLE bingo_winners ADD COLUMN IF NOT EXISTS pool JSONB`);
  // 🔊 مصدر صوت الفقرات (قرار المالك 2026-12-02): شاشة العرض أو جوّال الليدر — لا لابتوب صوت ولا رابط خاصّ.
  //    عمودٌ وحده (لا settings): حفظ إعدادات اللعبة من لوحة التحكّم ينظّف settings فيمسحه.
  //    {src:'tv'|'leader', dev: جهاز الشاشة اللي بيطلع منها الصوت, cmd:{k:'test'|'hush', at}}
  await db.execute(sql`ALTER TABLE bingo_games ADD COLUMN IF NOT EXISTS sound JSONB NOT NULL DEFAULT '{}'::jsonb`);
  // 📋 قوالب ألعاب البنجو (قرار المالك 2026-12-02): المراحل وجوائزها، القواعد، الفقرات وفلاترها وجائزة كلّ نوع، وسعر الدخول.
  //    الفعاليّة البنجو بتنفتح لعبتها من قالب كما هو أو بعد التعديل. «الافتراضيّ» بيُستعمل لمّا ما يُختار قالب.
  await db.execute(sql`CREATE TABLE IF NOT EXISTS bingo_templates (
    id SERIAL PRIMARY KEY, name VARCHAR(120) NOT NULL, stages JSONB NOT NULL DEFAULT '[]'::jsonb, settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    fq_config JSONB NOT NULL DEFAULT '{}'::jsonb, price NUMERIC(10,2), theme VARCHAR(12) NOT NULL DEFAULT 'club',
    is_default BOOLEAN NOT NULL DEFAULT false, active BOOLEAN NOT NULL DEFAULT true, created_by INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.execute(sql`ALTER TABLE bingo_winners DROP CONSTRAINT IF EXISTS bingo_winners_game_id_stage_idx_key`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_bingo_winners_player ON bingo_winners (game_id, stage_idx, player_id, kind)`);
  // قسائم النادي (قرار المالك d3: نظامٌ عامّ للنادي، والبنجو أوّل مصدر). رقميّة فقط — لا ورق (r4).
  await db.execute(sql`CREATE TABLE IF NOT EXISTS club_vouchers (
    id SERIAL PRIMARY KEY, code VARCHAR(12) NOT NULL UNIQUE, player_id INTEGER NOT NULL,
    kind VARCHAR(16) NOT NULL DEFAULT 'gift', title VARCHAR(120) NOT NULL, detail TEXT NOT NULL DEFAULT '', value NUMERIC(10,2),
    sponsor VARCHAR(120) NOT NULL DEFAULT '', source VARCHAR(16) NOT NULL DEFAULT 'bingo', source_ref INTEGER,
    issued_at TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ, redeemed_at TIMESTAMPTZ, redeemed_by INTEGER,
    redeemed_by_name VARCHAR(100), cancelled_at TIMESTAMPTZ, is_test BOOLEAN NOT NULL DEFAULT false)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_club_vouchers_player ON club_vouchers (player_id)`);
}

// ── من يرى البنجو في واجهة اللاعب ───────────────────────
// قرار المالك 2026-11-29: أيّ تعديل على واجهة اللاعب لا يظهر إلّا للحسابات المرتبطة بأدمن،
// حتّى يُفعَّل للجميع من «مفاتيح النظام» في الداشبورد.
const adminLinkCache = new Map<number, { v: boolean; at: number }>();
export async function isAdminLinked(playerId: number): Promise<boolean> {
  if (!Number.isInteger(playerId) || playerId <= 0) return false;
  const c = adminLinkCache.get(playerId);
  if (c && Date.now() - c.at < 60_000) return c.v;
  let v = false;
  const db = getDB();
  if (db) {
    try {
      const [r] = rows(await db.execute(sql`SELECT 1 AS ok FROM players p JOIN staff s ON s.id = p.linked_staff_id
        WHERE p.id = ${playerId} AND s.role = 'admin' AND COALESCE(s.is_active, true) AND s.deleted_at IS NULL LIMIT 1`));
      v = !!r;
    } catch { v = false; }
  }
  adminLinkCache.set(playerId, { v, at: Date.now() });
  return v;
}
// ── 🧪 ألعاب الاختبار (قرار المالك 2026-12-02): لعبة is_test تظهر لحسابات الاختبار وحدها (players.is_test_account) ──
// اللاعب العادي ما بتوصله: لا بطاقة بالرئيسيّة، ولا تُختار له لعبةً حاليّة، والدخول إليها مرفوض حتّى لو عرف رقمها ورمزها.
const testerCache = new Map<number, { at: number; v: boolean }>();
export async function isTestAccount(playerId: number | null | undefined): Promise<boolean> {
  const pid = Number(playerId); if (!Number.isInteger(pid) || pid <= 0) return false;
  const c = testerCache.get(pid); if (c && Date.now() - c.at < 60_000) return c.v;
  let v = false;
  const db = getDB();
  if (db) { try { const [r] = rows(await db.execute(sql`SELECT is_test_account AS t FROM players WHERE id = ${pid} AND deleted_at IS NULL`)); v = r?.t === true; } catch { v = false; } }
  testerCache.set(pid, { at: Date.now(), v });
  return v;
}
/** لعبة اختبار مفتوحة لهذا الحساب (إن كان حساب اختبار) */
export async function testGameFor(playerId: number | null | undefined): Promise<number | null> {
  if (!(await isTestAccount(playerId))) return null;
  const db = getDB(); if (!db) return null;
  // ألعاب الفحص الآلي («فحص — …» من سكربتات الخادم) ما بتطلع لحدا: لاعبوها حسابات وهميّة
  const [g] = rows(await db.execute(sql`SELECT id FROM bingo_games WHERE is_test AND status IN ('doors','live') AND title NOT LIKE 'فحص%'
    ORDER BY opened_at DESC NULLS LAST, id DESC LIMIT 1`));
  return g ? Number(g.id) : null;
}

export async function bingoAccess(playerId: number | null | undefined): Promise<{ enabled: boolean; preview: boolean; night?: boolean }> {
  // حساب اختبار ولعبة اختبار مفتوحة: يدخلها بلا رمز (بوسم «تجربة»)
  if (playerId && (await testGameFor(playerId))) return { enabled: true, preview: true };
  const on = await flagOn(BINGO_FLAG);
  if (on) return { enabled: true, preview: false };
  // ليلة بنجو حقيقيّة مفتوحة: الصفحة للحاجزين على ليلتها (الدخول بالحجز وحده — قرار المالك 2026-12-02)؛
  // وغير الحاجز بيشوف «احجز أوّل» بدل الصفحة
  if (await realNightOpen()) return { enabled: !!(playerId && (await gameForPlayer(playerId))), preview: false, night: true };
  const pv = playerId ? await isAdminLinked(Number(playerId)) : false;
  return { enabled: pv, preview: pv };
}
let nightOpenCache: { at: number; v: boolean } | null = null;
async function realNightOpen(): Promise<boolean> {
  if (nightOpenCache && Date.now() - nightOpenCache.at < 5000) return nightOpenCache.v;
  const db = getDB(); if (!db) return false;
  let v = false;
  try {
    const [r] = rows(await db.execute(sql`SELECT 1 AS ok FROM bingo_games WHERE status IN ('doors','live') AND NOT is_test AND activity_id IS NOT NULL LIMIT 1`));
    v = !!r;
  } catch { v = false; }
  nightOpenCache = { at: Date.now(), v };
  return v;
}

// ── البنجو فعاليّةٌ مثل المافيا (قرار المالك 2026-12-01) ──
// تُحجز من صفحة الألعاب بمنطق المافيا نفسه، والحاجز يدخل مباشرةً بلا رمز القاعة (حجزه هو تذكرته)،
// ومن لم يحجز يدخل برمز القاعة الظاهر على الشاشة.
/** حجزٌ قائم لهذا اللاعب على الفعاليّة: حجز التطبيق أو حجز الموظّفين، بحسابه أو برقمه (رقمٌ بلا حسابٍ آخر) */
export async function hasBookingOn(activityId: number | null | undefined, playerId: number): Promise<boolean> {
  const aid = Number(activityId), pid = Number(playerId);
  if (!Number.isInteger(aid) || aid <= 0 || !Number.isInteger(pid) || pid <= 0) return false;
  const db = getDB(); if (!db) return false;
  const tail = (c: any) => sql`right(regexp_replace(COALESCE(${c}, ''), '[^0-9]', '', 'g'), 9)`;
  const [r] = rows(await db.execute(sql`
    WITH me AS (SELECT ${tail(sql`phone`)} AS t FROM players WHERE id = ${pid})
    SELECT 1 AS ok FROM bookings b, me
     WHERE b.activity_id = ${aid} AND b.deleted_at IS NULL
       AND (b.player_id = ${pid} OR (b.player_id IS NULL AND length(me.t) = 9 AND ${tail(sql`b.phone`)} = me.t))
    UNION ALL
    SELECT 1 FROM reservations r, me
     WHERE r.activity_id = ${aid} AND r.deleted_at IS NULL AND r.status NOT IN ('cancelled', 'waitlist')
       AND (r.player_id = ${pid} OR (r.player_id IS NULL AND length(me.t) = 9 AND ${tail(sql`r.phone`)} = me.t))
    LIMIT 1`));
  return !!r;
}
/** لعبة البنجو المفتوحة التي حجز اللاعب ليلتها (إن وُجدت) */
export async function gameForPlayer(playerId: number | null | undefined): Promise<number | null> {
  const pid = Number(playerId); if (!Number.isInteger(pid) || pid <= 0) return null;
  const db = getDB(); if (!db) return null;
  const gs = rows(await db.execute(sql`SELECT id, activity_id FROM bingo_games
    WHERE status IN ('doors','live') AND activity_id IS NOT NULL AND NOT is_test ORDER BY opened_at DESC NULLS LAST, id DESC LIMIT 5`));
  for (const g of gs) if (await hasBookingOn(g.activity_id, pid)) return Number(g.id);
  return null;
}
/** ليالي الليدر: فعاليّات اليوم والأيّام القريبة، بنوعها وحجوزاتها ولعبة البنجو المربوطة بها */
export async function hostNights() {
  const db = getDB(); if (!db) return [];
  return rows(await db.execute(sql`SELECT a.id, a.name, a.date, COALESCE(a.game_kind, 'mafia') AS kind, l.name AS location,
      (SELECT COUNT(*)::int FROM reservations r WHERE r.activity_id = a.id AND r.deleted_at IS NULL AND r.status NOT IN ('cancelled','waitlist')) AS bookings,
      (SELECT g.id FROM bingo_games g WHERE g.activity_id = a.id AND g.status <> 'ended' ORDER BY g.id DESC LIMIT 1) AS game_id,
      (SELECT g.status FROM bingo_games g WHERE g.activity_id = a.id AND g.status <> 'ended' ORDER BY g.id DESC LIMIT 1) AS game_status
    FROM activities a LEFT JOIN locations l ON l.id = a.location_id
    WHERE a.deleted_at IS NULL AND a.status <> 'cancelled' AND a.date > now() - interval '14 hours' AND a.date < now() + interval '4 days'
      AND NOT COALESCE(l.is_test_location, false)
    ORDER BY a.date, a.id LIMIT 30`)).map(x => ({
      id: x.id, name: x.name, date: ms(x.date), kind: x.kind, location: x.location || '', bookings: x.bookings || 0, gameId: x.game_id || null, gameStatus: x.game_status || null,
    }));
}
const DEFAULT_NIGHT_STAGES = [
  { pattern: 'line', newCard: true }, { pattern: 'two_lines', newCard: false }, { pattern: 'full', newCard: false },
];
// ── 📋 القوالب ──────────────────────────────────────────
const tplOut = (r: any) => ({
  id: r.id, name: r.name, stages: cleanStages(r.stages), settings: cleanSettings(r.settings), fqConfig: r.fq_config || {},
  price: r.price == null ? null : Number(r.price), theme: r.theme === 'launch' ? 'launch' : 'club', isDefault: !!r.is_default, active: !!r.active,
  updatedAt: ms(r.updated_at),
});
export async function listTemplates(all = false) {
  const db = getDB(); if (!db) return [];
  return rows(await db.execute(all ? sql`SELECT * FROM bingo_templates ORDER BY active DESC, is_default DESC, name`
    : sql`SELECT * FROM bingo_templates WHERE active ORDER BY is_default DESC, name`)).map(tplOut);
}
export async function getTemplate(id: number) {
  const db = getDB(); if (!db) return null;
  const [r] = rows(await db.execute(sql`SELECT * FROM bingo_templates WHERE id = ${id}`));
  return r ? tplOut(r) : null;
}
export async function saveTemplate(input: any, staffId: number | null) {
  const db = getDB(); if (!db) throw err('قاعدة البيانات غير متاحة', 503);
  const name = String(input?.name || '').trim().slice(0, 120);
  if (!name) throw err('اكتب اسم القالب');
  const stages = cleanStages(input?.stages); if (!stages.length) throw err('القالب بدّه مرحلة وحدة على الأقلّ');
  const settings = cleanSettings(input?.settings);
  const { cleanFqConfig } = await import('./fakarat.service.js');
  const fq = cleanFqConfig(input?.fqConfig || {});
  const p = input?.price === '' || input?.price == null ? null : Number(input.price);
  const price = p != null && Number.isFinite(p) && p >= 0 ? Math.round(p * 100) / 100 : null;
  const theme = input?.theme === 'launch' ? 'launch' : 'club';
  const isDefault = !!input?.isDefault, active = input?.active !== false;
  const id = Number(input?.id) || null;
  return inTx(async t => {
    if (isDefault) await t.execute(sql`UPDATE bingo_templates SET is_default = false WHERE is_default AND id <> ${id ?? 0}`);
    if (id) {
      const [r] = rows(await t.execute(sql`UPDATE bingo_templates SET name = ${name}, stages = ${JSON.stringify(stages)}::jsonb, settings = ${JSON.stringify(settings)}::jsonb,
        fq_config = ${JSON.stringify(fq)}::jsonb, price = ${price}, theme = ${theme}, is_default = ${isDefault}, active = ${active}, updated_at = now()
        WHERE id = ${id} RETURNING *`));
      if (!r) throw err('القالب غير موجود', 404);
      return tplOut(r);
    }
    const [r] = rows(await t.execute(sql`INSERT INTO bingo_templates (name, stages, settings, fq_config, price, theme, is_default, active, created_by)
      VALUES (${name}, ${JSON.stringify(stages)}::jsonb, ${JSON.stringify(settings)}::jsonb, ${JSON.stringify(fq)}::jsonb, ${price}, ${theme}, ${isDefault}, ${active}, ${staffId}) RETURNING *`));
    return tplOut(r);
  });
}
/** قالب من لعبة موجودة (مراحلها وقواعدها وفقراتها) */
export async function templateFromGame(gameId: number, name: string, staffId: number | null) {
  const g = await getGame(gameId); if (!g) throw err('اللعبة غير موجودة', 404);
  const { gameConfig } = await import('./fakarat.service.js');
  const { config } = await gameConfig(gameId);
  return saveTemplate({ name: name || g.title, stages: g.stages, settings: g.settings, fqConfig: config, theme: g.theme }, staffId);
}

/** الليدر/الإدارة يجعلون الفعاليّة ليلة بنجو: النوع على الفعاليّة نفسها (الحجوزات كما هي)، ولعبةٌ مربوطة بها تُجهَّز
 *  من قالب (أو القالب الافتراضيّ، أو المراحل الافتراضيّة) — مع تعديلات اختياريّة فوقه: stages/settings/fqConfig/title/theme.
 *  لعبة موجودة لسّا بالتجهيز بتتحدّث بالقالب الجديد؛ وبعد فتح الأبواب بترجع كما هي. applyPrice: سعر القالب يصير سعر الفعاليّة. */
export async function setupNight(activityId: number, staffId: number | null, opts: any = {}) {
  const tid = Number(opts?.templateId) || null;
  const tpl = tid ? await getTemplate(tid) : (await listTemplates()).find(x => x.isDefault) || null;
  if (tid && !tpl) throw err('القالب غير موجود', 404);
  const hasOverride = !!(tpl || opts?.stages || opts?.settings || opts?.fqConfig);
  const stages = cleanStages(opts?.stages ?? tpl?.stages ?? DEFAULT_NIGHT_STAGES);
  const settings = cleanSettings(opts?.settings ?? tpl?.settings ?? {});
  const fqConfig = opts?.fqConfig ?? tpl?.fqConfig ?? null;
  const title = String(opts?.title || '').trim().slice(0, 160) || 'ليلة بنجو';
  const theme = (opts?.theme ?? tpl?.theme) === 'launch' ? 'launch' : 'club';
  const price = opts?.applyPrice && tpl?.price != null ? tpl.price : null;
  const id = await inTx(async t => {
    const [a] = rows(await t.execute(sql`SELECT a.id, a.name, a.location_id, a.status, a.deleted_at FROM activities a WHERE a.id = ${activityId} FOR UPDATE`));
    if (!a || a.deleted_at || a.status === 'cancelled') throw err('الفعاليّة غير موجودة', 404);
    const [mafia] = rows(await t.execute(sql`SELECT 1 AS ok FROM sessions WHERE activity_id = ${activityId} AND deleted_at IS NULL LIMIT 1`));
    if (mafia) throw err('فُتحت لهذه الفعاليّة غرفة مافيا. لا تُحوَّل إلى بنجو');
    await t.execute(sql`UPDATE activities SET game_kind = 'bingo' WHERE id = ${activityId}`);
    if (price != null) await t.execute(sql`UPDATE activities SET base_price = ${price} WHERE id = ${activityId}`);
    const [g] = rows(await t.execute(sql`SELECT id, status FROM bingo_games WHERE activity_id = ${activityId} AND status <> 'ended' ORDER BY id DESC LIMIT 1`));
    if (g) {
      if (g.status === 'setup' && hasOverride) {
        await t.execute(sql`UPDATE bingo_games SET title = ${title}, stages = ${JSON.stringify(stages)}::jsonb, settings = ${JSON.stringify(settings)}::jsonb,
          theme = ${theme}, seq = seq + 1, updated_at = now() WHERE id = ${g.id}`);
        return { id: Number(g.id), fresh: true };
      }
      return { id: Number(g.id), fresh: false };
    }
    const [n] = rows(await t.execute(sql`INSERT INTO bingo_games (title, activity_id, location_id, settings, stages, theme, is_test, created_by)
      VALUES (${title}, ${activityId}, ${a.location_id ?? null}, ${JSON.stringify(settings)}::jsonb, ${JSON.stringify(stages)}::jsonb,
        ${theme}, false, ${staffId}) RETURNING id`));
    return { id: Number(n.id), fresh: true };
  });
  // فقرات الليلة وجوائزها من القالب (أو التعديل)
  if (id.fresh && fqConfig) { const { saveGameConfig } = await import('./fakarat.service.js'); await saveGameConfig(id.id, { config: fqConfig }); }
  dropCache(id.id);
  return gameDetail(id.id);
}
/** يرجع الفعاليّة مافيا ما دامت لعبة البنجو لم تُفتح أبوابها (تُحذف اللعبة غير المبدوءة) */
export async function unsetNight(activityId: number) {
  return inTx(async t => {
    const gs = rows(await t.execute(sql`SELECT id, status FROM bingo_games WHERE activity_id = ${activityId} AND status <> 'ended' FOR UPDATE`));
    if (gs.some(g => g.status !== 'setup')) throw err('فُتحت أبواب البنجو لهذه الليلة. أنهِ اللعبة أوّلاً');
    for (const g of gs) await t.execute(sql`DELETE FROM bingo_games WHERE id = ${g.id}`);
    await t.execute(sql`UPDATE activities SET game_kind = 'mafia' WHERE id = ${activityId}`);
    return { ok: true };
  });
}
/** أنواع الفعاليّات دفعةً واحدة (لصفحة الألعاب) */
export async function gameKinds(ids: number[]): Promise<Map<number, string>> {
  const m = new Map<number, string>();
  const db = getDB(); const u = [...new Set(ids.map(Number).filter(n => Number.isInteger(n) && n > 0))];
  if (!db || !u.length) return m;
  for (const r of rows(await db.execute(sql`SELECT id, COALESCE(game_kind, 'mafia') AS k FROM activities WHERE id IN ${sql.raw('(' + u.join(',') + ')')}`))) m.set(Number(r.id), String(r.k));
  return m;
}

// ── أدوات ───────────────────────────────────────────────
interface Game {
  id: number; title: string; activity_id: number | null; location_id: number | null; status: string; phase: string;
  phase_at: string; settings: BingoSettings; stages: Stage[]; stage_idx: number; deal_no: number; seq: number;
  run_id: string; hall_code: string | null; auto: boolean; next_auto_at: string | null; window_closes_at: string | null;
  theme: string; is_test: boolean; opened_at: string | null; started_at: string | null; ended_at: string | null; created_at: string;
}
function norm(g: any): Game {
  return { ...g, settings: cleanSettings(g.settings), stages: cleanStages(g.stages) };
}
async function inTx<T>(fn: (t: any) => Promise<T>): Promise<T> {
  const db = getDB(); if (!db) throw err('قاعدة البيانات غير متاحة', 503);
  return db.transaction(async (t: any) => fn(t));
}
async function lockGame(t: any, id: number): Promise<Game> {
  const [g] = rows(await t.execute(sql`SELECT * FROM bingo_games WHERE id = ${id} FOR UPDATE`));
  if (!g) throw err('اللعبة غير موجودة', 404);
  return norm(g);
}
async function getGame(id: number): Promise<Game | null> {
  const db = getDB(); if (!db) return null;
  const [g] = rows(await db.execute(sql`SELECT * FROM bingo_games WHERE id = ${id}`));
  return g ? norm(g) : null;
}
async function setPhase(t: any, id: number, phase: string, extra: Record<string, any> = {}) {
  const sets = [sql`phase = ${phase}`, sql`phase_at = now()`, sql`seq = seq + 1`, sql`updated_at = now()`];
  for (const [k, v] of Object.entries(extra)) {
    const col = sql.raw(k.replace(/[^a-z_]/g, ''));
    if (v === 'now()') sets.push(sql`${col} = now()`);
    else if (v instanceof Date) sets.push(sql`${col} = ${v.toISOString()}::timestamptz`);
    else sets.push(sql`${col} = ${v}`);
  }
  await t.execute(sql`UPDATE bingo_games SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`);
}
const bump = (t: any, id: number) => t.execute(sql`UPDATE bingo_games SET seq = seq + 1, updated_at = now() WHERE id = ${id}`);
const firstName = (n: string) => String(n || '').trim().split(/\s+/)[0]?.slice(0, 40) || 'لاعب';

async function drawsOf(t: any, gameId: number, dealNo: number): Promise<{ seq: number; number: number; reveal_at: string }[]> {
  return rows(await t.execute(sql`SELECT seq, number, reveal_at FROM bingo_draws WHERE game_id = ${gameId} AND deal_no = ${dealNo} ORDER BY seq`));
}

// ── الإدارة: الألعاب والجوائز ───────────────────────────
export async function listGames(limit = 30) {
  const db = getDB(); if (!db) return [];
  return rows(await db.execute(sql`SELECT g.id, g.title, g.status, g.phase, g.is_test, g.theme, g.activity_id, g.created_at, g.opened_at, g.ended_at,
      (SELECT COUNT(*)::int FROM bingo_players p WHERE p.game_id = g.id) AS joined,
      (SELECT COUNT(*)::int FROM bingo_winners w WHERE w.game_id = g.id) AS winners,
      jsonb_array_length(g.stages) AS stages
    FROM bingo_games g ORDER BY g.id DESC LIMIT ${limit}`));
}
export async function gameDetail(id: number) {
  const g = await getGame(id); if (!g) throw err('اللعبة غير موجودة', 404);
  return publicGame(g, true);
}
export async function createGame(input: any, staffId: number | null) {
  const db = getDB(); if (!db) throw err('قاعدة البيانات غير متاحة', 503);
  const title = String(input?.title || '').trim().slice(0, 160) || 'ليلة بنجو';
  const settings = cleanSettings(input?.settings), stages = cleanStages(input?.stages);
  const actId = Number(input?.activityId) || null, locId = Number(input?.locationId) || null;
  const theme = input?.theme === 'launch' ? 'launch' : 'club';
  const [g] = rows(await db.execute(sql`INSERT INTO bingo_games (title, activity_id, location_id, settings, stages, theme, is_test, created_by)
    VALUES (${title}, ${actId}, ${locId}, ${JSON.stringify(settings)}::jsonb, ${JSON.stringify(stages)}::jsonb, ${theme}, ${!!input?.isTest}, ${staffId})
    RETURNING id`));
  return gameDetail(g.id);
}
/** الإعدادات والمراحل والجوائز تُعدَّل قبل فتح الأبواب؛ وبعدها المراحل التي لم تبدأ وحدها */
export async function updateGame(id: number, input: any) {
  return inTx(async t => {
    const g = await lockGame(t, id);
    if (g.status === 'ended') throw err('انتهت اللعبة، لا تُعدَّل');
    const sets: any[] = [sql`updated_at = now()`, sql`seq = seq + 1`];
    if (input?.title !== undefined) sets.push(sql`title = ${String(input.title).trim().slice(0, 160) || g.title}`);
    if (input?.theme !== undefined) sets.push(sql`theme = ${input.theme === 'launch' ? 'launch' : 'club'}`);
    if (input?.isTest !== undefined && g.status === 'setup') sets.push(sql`is_test = ${!!input.isTest}`);
    if (input?.activityId !== undefined && g.status === 'setup') sets.push(sql`activity_id = ${Number(input.activityId) || null}`);
    if (input?.settings !== undefined) {
      const s = cleanSettings({ ...g.settings, ...input.settings });
      if (g.status !== 'setup') { s.cardsPerPlayer = g.settings.cardsPerPlayer; s.requireCode = g.settings.requireCode; }
      sets.push(sql`settings = ${JSON.stringify(s)}::jsonb`);
    }
    if (input?.stages !== undefined) {
      let st = cleanStages(input.stages);
      if (g.status !== 'setup') {
        // ما بدأ من المراحل يبقى كما هو، ويُعدَّل ما بعده
        const keep = g.stages.slice(0, g.stage_idx + 1);
        st = [...keep, ...st.slice(keep.length)];
      }
      sets.push(sql`stages = ${JSON.stringify(st)}::jsonb`);
    }
    await t.execute(sql`UPDATE bingo_games SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`);
    return true;
  }).then(() => gameDetail(id));
}
export async function deleteGame(id: number) {
  const g = await getGame(id); if (!g) throw err('اللعبة غير موجودة', 404);
  if (g.status !== 'setup' && !g.is_test) throw err('لا تُحذف لعبة بدأت. أنهِها بدل ذلك');
  const db = getDB()!;
  await db.execute(sql`UPDATE club_vouchers SET cancelled_at = now() WHERE source = 'bingo' AND source_ref = ${id} AND redeemed_at IS NULL AND cancelled_at IS NULL`);
  await db.execute(sql`DELETE FROM bingo_games WHERE id = ${id}`);
  return { deleted: true };
}

export async function listPrizes(all = true) {
  const db = getDB(); if (!db) return [];
  return rows(await db.execute(all
    ? sql`SELECT * FROM bingo_prizes ORDER BY active DESC, id DESC`
    : sql`SELECT * FROM bingo_prizes WHERE active ORDER BY id DESC`));
}
const KINDS = ['entry', 'drink', 'discount', 'gift'];
export async function savePrize(input: any) {
  const db = getDB(); if (!db) throw err('قاعدة البيانات غير متاحة', 503);
  const kind = KINDS.includes(input?.kind) ? input.kind : 'gift';
  const title = String(input?.title || '').trim().slice(0, 120);
  if (!title) throw err('اكتب اسم الجائزة');
  const detail = String(input?.detail || '').trim().slice(0, 500);
  const value = input?.value === '' || input?.value == null ? null : Number(input.value);
  const validDays = Math.min(365, Math.max(1, Math.round(Number(input?.validDays) || 60)));
  const sponsor = String(input?.sponsor || '').trim().slice(0, 120);
  const active = input?.active !== false;
  const id = Number(input?.id) || 0;
  if (id) {
    await db.execute(sql`UPDATE bingo_prizes SET kind=${kind}, title=${title}, detail=${detail}, value=${Number.isFinite(value as number) ? value : null},
      valid_days=${validDays}, sponsor=${sponsor}, active=${active}, updated_at=now() WHERE id = ${id}`);
    return { id };
  }
  const [r] = rows(await db.execute(sql`INSERT INTO bingo_prizes (kind, title, detail, value, valid_days, sponsor, active)
    VALUES (${kind}, ${title}, ${detail}, ${Number.isFinite(value as number) ? value : null}, ${validDays}, ${sponsor}, ${active}) RETURNING id`));
  return { id: r.id };
}

// ── عرض اللعبة ─────────────────────────────────────────
async function prizeMap(ids: number[]): Promise<Map<number, any>> {
  const m = new Map<number, any>(); const db = getDB();
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!db || !uniq.length) return m;
  for (const p of rows(await db.execute(sql`SELECT id, kind, title, detail, value, valid_days, sponsor FROM bingo_prizes WHERE id IN ${sql.raw('(' + uniq.map(Number).join(',') + ')')}`))) m.set(p.id, p);
  return m;
}
async function publicGame(g: Game, full = false) {
  const pm = await prizeMap(g.stages.map(s => s.prizeId || 0));
  const stages = g.stages.map((s, i) => {
    const p = s.prizeId ? pm.get(s.prizeId) : null;
    return {
      i, pattern: s.pattern, patternLabel: PATTERN_LABEL[s.pattern], label: s.label || PATTERN_LABEL[s.pattern], newCard: s.newCard,
      prize: p ? { kind: p.kind, title: p.title, sponsor: p.sponsor || '' } : s.prizeText ? { kind: 'gift', title: s.prizeText, sponsor: '' } : null,
      ...(full ? { prizeId: s.prizeId, prizeText: s.prizeText } : {}),
    };
  });
  return {
    id: g.id, title: g.title, theme: g.theme, status: g.status, phase: g.phase, phaseAt: ms(g.phase_at), seq: g.seq, run: g.run_id,
    stageIdx: g.stage_idx, dealNo: g.deal_no, stages, auto: g.auto, windowClosesAt: ms(g.window_closes_at), isTest: g.is_test,
    // لا رمز قاعة بعد اليوم: الدخول بالحجز (والرمز كان منشوراً بهالحالة العامّة لأيّ حدا)
    hallCode: null,
    settings: full ? g.settings : {
      claimWindowSec: g.settings.claimWindowSec, glowDelaySec: g.settings.glowDelaySec, countdownSec: g.settings.countdownSec,
      joinUntilDraw: g.settings.joinUntilDraw, revealDelayMs: g.settings.revealDelayMs, drawMode: g.settings.drawMode, autoSeconds: g.settings.autoSeconds,
    },
    ...(full ? { activityId: g.activity_id, locationId: g.location_id, createdAt: ms(g.created_at), openedAt: ms(g.opened_at), endedAt: ms(g.ended_at) } : {}),
    sound: soundOf(g),
  };
}

// ── 🔊 مصدر صوت الفقرات ─────────────────────────────────
// الشاشة اللي عليها الصوت بتبلّغ مع كلّ سؤال دوريّ: جهازها، وهل صوتها مفعّل (المتصفّح بيطلب ضغطة أوّل مرّة).
const soundBeats = new Map<number, { dev: string; ready: boolean; at: number }>();
export function soundBeat(gameId: number, dev: string, ready: boolean) {
  if (!/^[\w-]{8,64}$/.test(dev)) return;
  soundBeats.set(gameId, { dev, ready, at: Date.now() });
}
function soundOf(g: Game) {
  const x: any = (g as any).sound || {};
  const dev = typeof x.dev === 'string' ? x.dev : null;
  const b = soundBeats.get(g.id);
  const fresh = !!b && !!dev && b.dev === dev && Date.now() - b.at < 6000;
  return {
    src: x.src === 'leader' ? 'leader' : 'tv', dev,
    // شاشة الصوت متّصلة وصوتها مفعّل (آخر إشارة خلال ٦ ثوانٍ)
    tvReady: fresh && b!.ready, tvSeen: fresh,
    cmd: x.cmd && typeof x.cmd === 'object' && ['test', 'hush'].includes(x.cmd.k) ? { k: x.cmd.k, at: Number(x.cmd.at) || 0 } : null,
  };
}
/** شاشة عرض بتطلب تصير هي مصدر الصوت (ضغطة على زرّ الصوت فيها) */
export async function claimTvSound(gameId: number, dev: string) {
  if (!/^[\w-]{8,64}$/.test(dev)) throw err('جهاز غير معروف');
  const db = getDB(); if (!db) throw err('قاعدة البيانات غير متاحة', 503);
  const r = rows(await db.execute(sql`UPDATE bingo_games SET sound = COALESCE(sound, '{}'::jsonb) || jsonb_build_object('dev', ${dev}::text),
    seq = seq + 1, updated_at = now() WHERE id = ${gameId} AND status IN ('setup', 'doors', 'live') RETURNING id`));
  if (!r.length) throw err('اللعبة مش مفتوحة', 404);
  soundBeats.set(gameId, { dev, ready: true, at: Date.now() });
  dropCache(gameId);
  return { ok: true };
}

/** اللعبة «الحاليّة» لشاشات القاعة: آخر لعبة فُتحت أبوابها ولم تنتهِ، والحقيقيّة قبل التجريبيّة */
export async function currentGameId(): Promise<number | null> {
  const db = getDB(); if (!db) return null;
  // ألعاب الاختبار ما بتنختار لحالها أبداً (testGameFor لحسابات الاختبار، و?game=ID للشاشة والليدر)
  const [g] = rows(await db.execute(sql`SELECT id FROM bingo_games WHERE status IN ('doors','live') AND NOT is_test
    ORDER BY opened_at DESC NULLS LAST, id DESC LIMIT 1`));
  if (g) return g.id;
  const [e] = rows(await db.execute(sql`SELECT id FROM bingo_games WHERE status = 'ended' AND NOT is_test AND ended_at > now() - interval '3 hours'
    ORDER BY ended_at DESC LIMIT 1`));
  return e?.id ?? null;
}

const liveCache = new Map<number, { at: number; v: any }>();
/** الحالة العامّة (شاشة القاعة وكلّ الجوّالات): أسماء أولى فقط، بلا أرقام هواتف */
export async function liveState(gameId: number | null) {
  const now = Date.now();
  const id = gameId || (await currentGameId());
  if (!id) return { now, game: null };
  const c = liveCache.get(id);
  if (c && now - c.at < 250) return { ...c.v, now: Date.now() };
  const g = await getGame(id);
  if (!g) return { now, game: null };
  const db = getDB()!;
  const draws = g.deal_no ? (await drawsOf(db, g.id, g.deal_no)).map(d => ({ n: d.number, at: ms(d.reveal_at), s: d.seq })) : [];
  const [cnt] = rows(await db.execute(sql`SELECT
      (SELECT COUNT(*)::int FROM bingo_players WHERE game_id = ${g.id}) AS joined,
      (SELECT COUNT(*)::int FROM bingo_cards WHERE game_id = ${g.id} AND deal_no = ${g.deal_no}) AS cards,
      (SELECT COUNT(*)::int FROM bingo_claims WHERE game_id = ${g.id} AND stage_idx = ${g.stage_idx} AND deal_no = ${g.deal_no} AND valid AND outcome = 'pending') AS pending`));
  const names = rows(await db.execute(sql`SELECT name FROM bingo_players WHERE game_id = ${g.id} ORDER BY joined_at DESC LIMIT 60`)).map(r => r.name).reverse();
  const winners = rows(await db.execute(sql`SELECT w.stage_idx, b.name, c.no, c.grid, cl.cells, cl.press_at, cl.complete_at, w.prize, w.kind, w.how, w.share_of, w.pool
      FROM bingo_winners w JOIN bingo_players b ON b.game_id = w.game_id AND b.player_id = w.player_id
      LEFT JOIN bingo_cards c ON c.id = w.card_id LEFT JOIN bingo_claims cl ON cl.id = w.claim_id
      WHERE w.game_id = ${g.id} ORDER BY w.stage_idx, w.kind DESC, cl.press_at NULLS LAST, w.id`)).map(w => ({
        stage: w.stage_idx, name: w.name, cardNo: w.no, grid: w.kind === 'win' ? w.grid : null, cells: w.cells,
        afterMs: w.press_at && w.complete_at ? Math.max(0, ms(w.press_at)! - ms(w.complete_at)!) : null, prize: w.prize?.title || null,
        kind: w.kind, how: w.how, shareOf: w.share_of, pool: Array.isArray(w.pool) ? w.pool.map((x: any) => String(x?.name || '')) : null,
      }));
  // من ضغطوا في نافذة المقارنة الحاليّة (عددٌ فقط — الأسماء بعد الحسم)
  let interlude: any = null;
  try { interlude = fqHooks.live ? await fqHooks.live(g.id) : null; } catch { interlude = null; }
  const v = { game: await publicGame(g), draws, joined: cnt?.joined ?? 0, cards: cnt?.cards ?? 0, pending: cnt?.pending ?? 0, names, winners, interlude };
  liveCache.set(id, { at: now, v });
  return { ...v, now: Date.now() };
}
const dropCache = (id: number) => liveCache.delete(id);
/** للفقرات (fakarat.service): بعد كلّ تغيير تمسح نسخة الحالة الحيّة المؤقّتة */
export const touchBingo = (id: number) => { liveCache.delete(id); };
// الفقرات تُسجَّل هنا عند التشغيل (بلا استيراد دائريّ): حالتها العامّة، وهل في فقرة شغّالة
let fqHooks: { live?: (id: number) => Promise<any>; active?: (id: number) => Promise<boolean> } = {};
export function setInterludeHooks(h: typeof fqHooks) { fqHooks = h; }

// ── اللاعب ─────────────────────────────────────────────
export async function meState(gameId: number, playerId: number) {
  const db = getDB(); if (!db) throw err('قاعدة البيانات غير متاحة', 503);
  const g = await getGame(gameId); if (!g) throw err('اللعبة غير موجودة', 404);
  const [p] = rows(await db.execute(sql`SELECT name, strikes, locked_until, joined_at FROM bingo_players WHERE game_id = ${gameId} AND player_id = ${playerId}`));
  const cards = p ? rows(await db.execute(sql`SELECT id, no, grid, slot FROM bingo_cards WHERE game_id = ${gameId} AND deal_no = ${g.deal_no} AND player_id = ${playerId} ORDER BY slot`)) : [];
  const claims = p ? rows(await db.execute(sql`SELECT id, stage_idx, deal_no, outcome, reason, valid, press_at, arrived_at, card_id FROM bingo_claims
      WHERE game_id = ${gameId} AND player_id = ${playerId} ORDER BY id DESC LIMIT 20`)).map(c => ({
        id: c.id, stage: c.stage_idx, deal: c.deal_no, outcome: c.outcome, reason: c.reason, valid: c.valid, pressAt: ms(c.press_at), cardId: c.card_id,
      })) : [];
  const vouchers = rows(await db.execute(sql`SELECT code, kind, title, detail, sponsor, expires_at, redeemed_at FROM club_vouchers
      WHERE player_id = ${playerId} AND source = 'bingo' AND source_ref = ${gameId} AND cancelled_at IS NULL ORDER BY id DESC`)).map(v => ({
        code: v.code, kind: v.kind, title: v.title, detail: v.detail, sponsor: v.sponsor, expiresAt: ms(v.expires_at), redeemedAt: ms(v.redeemed_at),
      }));
  const waitNext = !!p && !cards.length && ['drawing', 'checking', 'tie', 'won'].includes(g.phase);
  const nextFresh = g.stages.findIndex((s, i) => i > g.stage_idx && s.newCard);
  const offers = p ? await offersFor(db, g, playerId) : null;
  const awards = p ? rows(await db.execute(sql`SELECT stage_idx, kind, how, share_of, prize FROM bingo_winners WHERE game_id = ${gameId} AND player_id = ${playerId} ORDER BY id`))
    .map(a => ({ stage: a.stage_idx, kind: a.kind, how: a.how, shareOf: a.share_of, title: a.prize?.title || null })) : [];
  const booked = !p && g.activity_id ? await hasBookingOn(g.activity_id, playerId) : false;
  return {
    joined: !!p, booked, name: p?.name || null, waitNext, nextFreshStage: nextFresh >= 0 ? nextFresh : null, strikes: p?.strikes ?? 0, lockedUntil: ms(p?.locked_until),
    cards: cards.map(c => ({ id: c.id, no: c.no, grid: c.grid, slot: c.slot })), claims, vouchers, offers, awards, now: Date.now(),
  };
}

/** الأوراق المقترحة للتوزيع القادم: تُعرض في «الأبواب» وبين المراحل بورقة جديدة فقط (قبل ظهور أيّ رقم من التوزيع القادم) */
const offerOpen = (g: Game) => g.status !== 'ended' && ['doors', 'between'].includes(g.phase) && g.settings.cardChoices > 1;
async function offersFor(db: any, g: Game, playerId: number) {
  if (!offerOpen(g)) return null;
  const deal = g.deal_no + 1;
  let [o] = rows(await db.execute(sql`SELECT grids, shown_idx, picked FROM bingo_offers WHERE game_id = ${g.id} AND deal_no = ${deal} AND player_id = ${playerId}`));
  if (!o) {
    await db.execute(sql`INSERT INTO bingo_offers (game_id, deal_no, player_id, grids)
      VALUES (${g.id}, ${deal}, ${playerId}, ${JSON.stringify(offerGrids(g.settings.cardChoices))}::jsonb) ON CONFLICT DO NOTHING`);
    [o] = rows(await db.execute(sql`SELECT grids, shown_idx, picked FROM bingo_offers WHERE game_id = ${g.id} AND deal_no = ${deal} AND player_id = ${playerId}`));
  }
  return o ? { deal, grids: o.grids as number[][], shown: o.shown_idx, picked: o.picked } : null;
}

/** اللاعب يتصفّح الأوراق (final=false: الظاهرة أمامه الآن) أو يعتمد واحدة (final=true). يغيّرها حتّى يوزّع الليدر */
export async function pickOffer(gameId: number, playerId: number, idx: number, final: boolean) {
  const db = getDB(); if (!db) throw err('قاعدة البيانات غير متاحة', 503);
  const g = await getGame(gameId); if (!g) throw err('اللعبة غير موجودة', 404);
  if (!offerOpen(g)) throw err('وُزّعت الأوراق', 400, 'DEALT');
  const i = Math.trunc(Number(idx));
  if (!Number.isInteger(i) || i < 0 || i >= g.settings.cardChoices) throw err('ورقة غير معروفة');
  // بعد الاعتماد يبقى الاعتماد كما هو مهما تصفّح، حتّى يعتمد ورقة أخرى
  await db.execute(sql`UPDATE bingo_offers SET shown_idx = ${i}, picked = picked OR ${!!final}, updated_at = now()
    WHERE game_id = ${gameId} AND deal_no = ${g.deal_no + 1} AND player_id = ${playerId} AND (${!!final} OR NOT picked)
      AND jsonb_array_length(grids) > ${i}`);
  return { ok: true };
}

/** يولّد أوراق لاعبٍ واحد للمرحلة الحاليّة (داخل معاملة) */
async function dealFor(t: any, g: Game, playerId: number) {
  const have = rows(await t.execute(sql`SELECT slot FROM bingo_cards WHERE game_id = ${g.id} AND deal_no = ${g.deal_no} AND player_id = ${playerId}`));
  const taken = new Set(rows(await t.execute(sql`SELECT grid FROM bingo_cards WHERE game_id = ${g.id} AND deal_no = ${g.deal_no}`)).map(r => gridKey(r.grid)));
  const [mx] = rows(await t.execute(sql`SELECT COALESCE(MAX(no), 0)::int AS m FROM bingo_cards WHERE game_id = ${g.id} AND deal_no = ${g.deal_no}`));
  let no = mx?.m ?? 0;
  // الورقة الأولى من اختياره (أو الظاهرة أمامه)، إن عُرضت عليه أوراق لهذا التوزيع
  const [o] = rows(await t.execute(sql`SELECT grids, shown_idx FROM bingo_offers WHERE game_id = ${g.id} AND deal_no = ${g.deal_no} AND player_id = ${playerId}`));
  const chosen: number[] | null = o && Array.isArray(o.grids) ? (o.grids[o.shown_idx] ?? o.grids[0] ?? null) : null;
  for (let slot = have.length + 1; slot <= g.settings.cardsPerPlayer; slot++) {
    let grid = slot === 1 && chosen && validGrid(chosen) && !taken.has(gridKey(chosen)) ? chosen : newGrid();
    for (let k = 0; k < 20 && taken.has(gridKey(grid)); k++) grid = newGrid();
    taken.add(gridKey(grid)); no++;
    await t.execute(sql`INSERT INTO bingo_cards (game_id, deal_no, player_id, slot, no, grid)
      VALUES (${g.id}, ${g.deal_no}, ${playerId}, ${slot}, ${no}, ${JSON.stringify(grid)}::jsonb) ON CONFLICT DO NOTHING`);
  }
}

export interface JoinInput { deviceId?: string; code?: string; fix?: any }
export async function join(gameId: number, player: { playerId: number; name?: string; phone?: string }, input: JoinInput) {
  const pid = Number(player.playerId);
  const db = getDB(); if (!db) throw err('قاعدة البيانات غير متاحة', 503);
  const [acc] = rows(await db.execute(sql`SELECT name, phone FROM players WHERE id = ${pid} AND deleted_at IS NULL`));
  if (!acc) throw err('الحساب غير موجود', 404);
  // 🎟️ الدخول (قرار المالك 2026-12-02، مثل غرفة المافيا): الحجز على فعاليّة اللعبة هو التذكرة، وبعده الموقع.
  //    لا رمز قاعة، ولا موقع بدل الحجز، ولا تجاوز لحساب الأدمن. لعبة الاختبار لحسابات الاختبار وحدها وبلا فحوص.
  const pre = await getGame(gameId); if (!pre) throw err('اللعبة غير موجودة', 404);
  const tester = pre.is_test ? await isTestAccount(pid) : false;
  if (pre.is_test && !tester) throw err('اللعبة غير موجودة', 404);
  const preview = tester;
  let via = preview ? 'preview' : 'booking';
  if (!['doors', 'live'].includes(pre.status)) throw err(pre.status === 'setup' ? 'الأبواب لم تُفتح بعد' : 'انتهت اللعبة', 400, 'CLOSED');
  if (!preview) {
    const { canEnterActivity } = await import('./entry-gate.service.js');
    const gate = await canEnterActivity(pre.activity_id, pid);
    if (!gate.ok) throw err(gate.message, 403, gate.code);
    // 📍 الموقع: نفس بوّابة المافيا (سياج الفعاليّة إن كان مشغّلاً، والإعفاء الشخصيّ، وآخر موقع خلال ١٠ دقائق)
    const { gateCheck } = await import('./geofence.service.js');
    const g = await gateCheck({ playerId: pid, activityId: pre.activity_id, fix: input.fix, gate: 'join', isRemote: false });
    if (!g.ok) throw err(g.message, 403, g.reason);
  }
  const deviceId = /^[\w-]{8,64}$/.test(String(input.deviceId || '')) ? String(input.deviceId) : null;
  return inTx(async t => {
    const g = await lockGame(t, gameId);
    if (!['doors', 'live'].includes(g.status)) throw err(g.status === 'setup' ? 'الأبواب لم تُفتح بعد' : 'انتهت اللعبة', 400, 'CLOSED');
    const [mine] = rows(await t.execute(sql`SELECT player_id FROM bingo_players WHERE game_id = ${gameId} AND player_id = ${pid}`));
    if (!mine) {
      // ورقة لكلّ حساب ولكلّ جهاز (r3)
      if (deviceId && !preview) {
        const [other] = rows(await t.execute(sql`SELECT player_id FROM bingo_players WHERE game_id = ${gameId} AND device_id = ${deviceId} AND player_id <> ${pid} LIMIT 1`));
        if (other) throw err('هذا الجوّال دخل اللعبة بحساب آخر. لكلّ شخص جوّاله', 400, 'DEVICE_USED');
      }
      const phone = String(acc.phone || '').replace(/\D/g, '');
      await t.execute(sql`INSERT INTO bingo_players (game_id, player_id, name, phone_tail, device_id, via)
        VALUES (${gameId}, ${pid}, ${firstName(acc.name)}, ${phone.slice(-3)}, ${deviceId}, ${via}) ON CONFLICT DO NOTHING`);
    }
    // أوراق المرحلة الجارية إن كانت وُلّدت ولم يفت الانضمام (مفتوح حتّى الرقم الثالث — r2)؛
    // ومن فاته يبقى داخلاً، وتصله ورقته مع أوّل مرحلة بأوراق جديدة
    if (g.deal_no > 0 && ['ready', 'drawing', 'checking'].includes(g.phase)) {
      const [n] = rows(await t.execute(sql`SELECT COUNT(*)::int AS n FROM bingo_draws WHERE game_id = ${gameId} AND deal_no = ${g.deal_no} AND reveal_at <= now()`));
      if ((n?.n ?? 0) < g.settings.joinUntilDraw || g.phase === 'ready') await dealFor(t, g, pid);
    }
    await bump(t, gameId);
    return true;
  }).then(async () => { dropCache(gameId); return meState(gameId, pid); });
}

// ── الضغطة ─────────────────────────────────────────────
export interface ClaimInput { cardId: number; marks: number[]; pressAt?: number; rtt?: number; offset?: number; deviceId?: string }
export async function claim(gameId: number, playerId: number, input: ClaimInput) {
  const arrival = Date.now();
  const marks = Array.isArray(input.marks) ? [...new Set(input.marks.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 75))].slice(0, 24) : [];
  const out = await inTx(async t => {
    const g = await lockGame(t, gameId);
    const stage = g.stages[g.stage_idx];
    if (!['drawing', 'checking', 'tie', 'won'].includes(g.phase)) throw err('لا سحب الآن', 400, 'NOT_DRAWING');
    const [p] = rows(await t.execute(sql`SELECT strikes, locked_until FROM bingo_players WHERE game_id = ${gameId} AND player_id = ${playerId} FOR UPDATE`));
    if (!p) throw err('ادخل اللعبة أوّلاً', 400, 'NOT_JOINED');
    const lockedMs = ms(p.locked_until);
    if (lockedMs && lockedMs > arrival) throw err(`الزرّ مقفل ${Math.ceil((lockedMs - arrival) / 1000)} ثانية بعد ضغطات خاطئة`, 429, 'LOCKED');
    const [card] = rows(await t.execute(sql`SELECT id, grid FROM bingo_cards WHERE id = ${Number(input.cardId)} AND game_id = ${gameId} AND player_id = ${playerId} AND deal_no = ${g.deal_no}`));
    if (!card) throw err('الورقة ليست لهذه المرحلة', 400, 'BAD_CARD');
    // ضغطة سابقة مقبولة في هذه المرحلة؟ نعيدها كما هي
    const [dup] = rows(await t.execute(sql`SELECT id, outcome, press_at FROM bingo_claims WHERE game_id = ${gameId} AND stage_idx = ${g.stage_idx}
      AND deal_no = ${g.deal_no} AND player_id = ${playerId} AND valid ORDER BY id LIMIT 1`));
    if (dup) return { outcome: dup.outcome, claimId: dup.id, closesAt: ms(g.window_closes_at), dup: true };
    const winClose = ms(g.window_closes_at);
    if (g.phase === 'won' || g.phase === 'tie' || (g.phase === 'checking' && winClose && arrival > winClose)) {
      await t.execute(sql`INSERT INTO bingo_claims (game_id, deal_no, stage_idx, card_id, player_id, press_raw, press_at, arrived_at, marks, valid, reason, outcome, device_id, rtt_ms, offset_ms)
        VALUES (${gameId}, ${g.deal_no}, ${g.stage_idx}, ${card.id}, ${playerId}, ${Number(input.pressAt) || null}, ${new Date(arrival).toISOString()}::timestamptz,
          ${new Date(arrival).toISOString()}::timestamptz, ${JSON.stringify(marks)}::jsonb, false, 'late', 'late', ${input.deviceId || null}, ${Number(input.rtt) || null}, ${Number(input.offset) || null})`);
      return { outcome: 'late', reason: 'late' };
    }
    const draws = await drawsOf(t, gameId, g.deal_no);
    const reveal = new Map<number, number>();
    for (const d of draws) { const at = ms(d.reveal_at)!; if (at <= arrival) reveal.set(d.number, at); }
    const grid: number[] = card.grid;
    const comp = completion(grid, marks, reveal, stage.pattern as Pattern);
    if (!comp) {
      const onCard = new Set(grid);
      const bad = marks.some(n => onCard.has(n) && !reveal.has(n));
      const reason = bad ? 'not_drawn' : 'incomplete';
      let strikes = (p.strikes ?? 0) + 1, lockUntil: Date | null = null;
      if (strikes >= g.settings.maxStrikes) { lockUntil = new Date(arrival + g.settings.lockSec * 1000); strikes = 0; }
      await t.execute(sql`UPDATE bingo_players SET strikes = ${strikes}, locked_until = ${lockUntil ? lockUntil.toISOString() : null}::timestamptz
        WHERE game_id = ${gameId} AND player_id = ${playerId}`);
      await t.execute(sql`INSERT INTO bingo_claims (game_id, deal_no, stage_idx, card_id, player_id, press_raw, press_at, arrived_at, marks, valid, reason, outcome, device_id, rtt_ms, offset_ms)
        VALUES (${gameId}, ${g.deal_no}, ${g.stage_idx}, ${card.id}, ${playerId}, ${Number(input.pressAt) || null}, ${new Date(arrival).toISOString()}::timestamptz,
          ${new Date(arrival).toISOString()}::timestamptz, ${JSON.stringify(marks)}::jsonb, false, ${reason}, 'invalid', ${input.deviceId || null}, ${Number(input.rtt) || null}, ${Number(input.offset) || null})`);
      await bump(t, gameId);
      return { outcome: 'invalid', reason, strikes: lockUntil ? g.settings.maxStrikes : strikes, maxStrikes: g.settings.maxStrikes, lockedUntil: lockUntil ? lockUntil.getTime() : null };
    }
    const press = effectivePress({ pressAt: input.pressAt, arrival, rtt: input.rtt, completeAt: comp.at });
    let closesAt = winClose;
    if (g.phase === 'drawing') {
      closesAt = arrival + g.settings.claimWindowSec * 1000;
      await setPhase(t, gameId, 'checking', { window_closes_at: new Date(closesAt), next_auto_at: null });
    } else await bump(t, gameId);
    const [c] = rows(await t.execute(sql`INSERT INTO bingo_claims (game_id, deal_no, stage_idx, card_id, player_id, press_raw, press_at, clamped, rtt_ms, offset_ms,
        arrived_at, complete_at, marks, cells, valid, outcome, device_id)
      VALUES (${gameId}, ${g.deal_no}, ${g.stage_idx}, ${card.id}, ${playerId}, ${Number(input.pressAt) || null}, ${new Date(press.at).toISOString()}::timestamptz,
        ${press.clamped}, ${Math.round(Number(input.rtt)) || null}, ${Math.round(Number(input.offset)) || null}, ${new Date(arrival).toISOString()}::timestamptz,
        ${new Date(comp.at).toISOString()}::timestamptz, ${JSON.stringify(marks)}::jsonb, ${JSON.stringify(comp.cells)}::jsonb, true, 'pending', ${input.deviceId || null})
      RETURNING id`));
    return { outcome: 'pending', claimId: c.id, closesAt };
  });
  dropCache(gameId);
  return { ...out, now: Date.now() };
}

// ── الحسم: بعد إغلاق النافذة، أبكر ضغطة صحيحة تفوز ────────
async function resolveWindow(gameId: number) {
  const done = await inTx(async t => {
    const g = await lockGame(t, gameId);
    const closes = ms(g.window_closes_at);
    if (g.phase !== 'checking' || !closes || closes > Date.now()) return false;
    const ranked = await rankedPending(t, g);
    if (!ranked.length) { await setPhase(t, gameId, 'drawing', { window_closes_at: null }); return true; }
    // ضغطات متقاربة: لا نحسم وحدنا — الليدر يقرّر (الأوّل وحده، أو تقاسم الجائزة، أو قرعة بينهم)
    if (closeClaims(ranked, g.settings.tieMs).length >= 2) {
      await setPhase(t, gameId, 'tie', { window_closes_at: null, auto: false, next_auto_at: null });
      return true;
    }
    await award(t, g, [ranked[0]], 'first');
    return true;
  });
  if (done) dropCache(gameId);
}

/** الضغطات الصحيحة المنتظرة في المرحلة الحاليّة، مرتّبة: الأسرع ضغطاً أوّلاً */
async function rankedPending(t: any, g: Game) {
  const cl = rows(await t.execute(sql`SELECT cl.id, cl.player_id, cl.card_id, cl.press_at, cl.arrived_at, cl.valid, b.name
      FROM bingo_claims cl JOIN bingo_players b ON b.game_id = cl.game_id AND b.player_id = cl.player_id
    WHERE cl.game_id = ${g.id} AND cl.stage_idx = ${g.stage_idx} AND cl.deal_no = ${g.deal_no} AND cl.outcome = 'pending'`));
  return rankClaims(cl.map(c => ({ ...c, pressAt: ms(c.press_at)!, arrival: ms(c.arrived_at)! })));
}

async function stagePrize(t: any, g: Game, stageIdx = g.stage_idx) {
  const stage = g.stages[stageIdx];
  if (stage?.prizeId) {
    const [p] = rows(await t.execute(sql`SELECT id, kind, title, detail, value, valid_days, sponsor FROM bingo_prizes WHERE id = ${stage.prizeId}`));
    if (p) return { id: p.id, kind: p.kind, title: p.title, detail: p.detail, value: p.value, validDays: p.valid_days, sponsor: p.sponsor };
  }
  return stage?.prizeText ? { id: null, kind: 'gift', title: stage.prizeText, detail: '', value: null, validDays: 60, sponsor: '' } : null;
}

/** قسيمة في حساب اللاعب (داخل المعاملة) */
async function issueVoucher(t: any, g: Game, playerId: number, prize: any): Promise<number | null> {
  for (let k = 0; k < 5; k++) {
    const [v] = rows(await t.execute(sql`INSERT INTO club_vouchers (code, player_id, kind, title, detail, value, sponsor, source, source_ref, expires_at, is_test)
      VALUES (${voucherCode()}, ${playerId}, ${prize.kind || 'gift'}, ${String(prize.title).slice(0, 120)}, ${prize.detail || ''}, ${prize.value ?? null}, ${prize.sponsor || ''}, 'bingo', ${g.id},
        now() + make_interval(days => ${Number(prize.validDays) || 60}), ${g.is_test}) ON CONFLICT (code) DO NOTHING RETURNING id`));
    if (v?.id) return v.id;
  }
  return null;
}

/**
 * يعلن فائزي المرحلة ويصدر قسائمهم ثمّ ينقل اللعبة إلى «فائز».
 * how = first (الأسرع وحده) | shared (يتقاسمون الجائزة: لكلٍّ قسيمة «مقسومة على N») | draw (قرعة بين المتقاربين، والجائزة كاملة لمن خرج اسمه)
 */
async function award(t: any, g: Game, winners: any[], how: 'first' | 'shared' | 'draw', pool: { playerId: number; name: string }[] | null = null) {
  const prize = await stagePrize(t, g);
  const n = how === 'shared' ? winners.length : 1;
  const ids = winners.map(w => Number(w.id));
  await t.execute(sql`UPDATE bingo_claims SET outcome = CASE WHEN id IN (${sql.join(ids.map(i => sql`${i}`), sql`, `)}) THEN 'won' ELSE 'beaten' END
    WHERE game_id = ${g.id} AND stage_idx = ${g.stage_idx} AND deal_no = ${g.deal_no} AND outcome = 'pending'`);
  for (const w of winners) {
    let p: any = prize;
    if (prize && n > 1) {
      const v = prize.value != null && Number.isFinite(Number(prize.value)) ? Math.round(Number(prize.value) / n * 100) / 100 : null;
      p = { ...prize, title: `${prize.title} (مقسومة على ${n})`, detail: [prize.detail, `حصّة من ${n} فائزين تقاسموا الجائزة`].filter(Boolean).join(' — '), value: v };
    }
    const voucherId = p ? await issueVoucher(t, g, w.player_id, p) : null;
    await t.execute(sql`INSERT INTO bingo_winners (game_id, stage_idx, claim_id, player_id, card_id, prize, voucher_id, kind, how, share_of, pool)
      VALUES (${g.id}, ${g.stage_idx}, ${w.id}, ${w.player_id}, ${w.card_id}, ${p ? JSON.stringify(p) : null}::jsonb, ${voucherId}, 'win', ${how}, ${n},
        ${pool ? JSON.stringify(pool) : null}::jsonb)
      ON CONFLICT (game_id, stage_idx, player_id, kind) DO NOTHING`);
  }
  await setPhase(t, g.id, 'won', { window_closes_at: null, auto: false, next_auto_at: null });
}

// ── أفعال الليدر ────────────────────────────────────────
export type HostAction = 'open' | 'deal' | 'start' | 'draw' | 'auto' | 'next' | 'end' | 'reset' | 'unlock' | 'decide' | 'console' | 'sound';
export async function hostAction(gameId: number, action: HostAction, body: any = {}) {
  // وقت الفقرة السحب متوقّف: لا سحب ولا تلقائيّ ولا مرحلة جديدة حتّى يسكّرها الليدر
  if (['draw', 'auto', 'start', 'next', 'deal'].includes(action) && fqHooks.active && (await fqHooks.active(gameId).catch(() => false)))
    throw err('في فقرة شغّالة. سكّرها أول وبعدين كمّل السحب');
  const r = await inTx(async t => {
    const g = await lockGame(t, gameId);
    switch (action) {
      case 'open': {
        if (g.status !== 'setup') throw err('الأبواب مفتوحة');
        await setPhase(t, gameId, 'doors', { status: 'doors', hall_code: hallCode(), opened_at: 'now()' });
        return 'opened';
      }
      case 'deal': {
        if (!(['doors', 'between'].includes(g.phase))) throw err('التوليد قبل بدء المرحلة فقط');
        const [n] = rows(await t.execute(sql`SELECT COUNT(*)::int AS n FROM bingo_players WHERE game_id = ${gameId}`));
        if (!(n?.n > 0)) throw err('لم يدخل أحد بعد');
        const next = { ...g, deal_no: g.deal_no + 1 };
        await t.execute(sql`UPDATE bingo_games SET deal_no = deal_no + 1 WHERE id = ${gameId}`);
        for (const p of rows(await t.execute(sql`SELECT player_id FROM bingo_players WHERE game_id = ${gameId} ORDER BY joined_at`))) await dealFor(t, next, p.player_id);
        await setPhase(t, gameId, 'ready', { status: 'live' });
        return 'dealt';
      }
      case 'start': {
        if (g.phase !== 'ready') throw err('ولّد الأوراق أوّلاً');
        const first = nextNumber([], 75)!;
        const at = new Date(Date.now() + g.settings.countdownSec * 1000 + 300);
        await t.execute(sql`INSERT INTO bingo_draws (game_id, deal_no, seq, number, reveal_at) VALUES (${gameId}, ${g.deal_no}, 1, ${first}, ${at.toISOString()}::timestamptz)`);
        const auto = g.settings.drawMode === 'auto';
        await setPhase(t, gameId, 'drawing', { ...(g.started_at ? {} : { started_at: 'now()' }), auto,
          next_auto_at: auto ? new Date(at.getTime() + g.settings.autoSeconds * 1000) : null });
        return 'started';
      }
      case 'draw': {
        if (g.phase === 'checking') throw err('نجمع الضغطات الآن، والسحب متوقّف حتّى النتيجة');
        if (g.phase !== 'drawing') throw err('لا سحب الآن');
        return (await drawOne(t, g)) ? 'drawn' : 'empty';
      }
      case 'auto': {
        const on = body?.on === undefined ? !g.auto : !!body.on;
        const draws = await drawsOf(t, gameId, g.deal_no);
        const last = draws.length ? ms(draws[draws.length - 1].reveal_at)! : Date.now();
        await t.execute(sql`UPDATE bingo_games SET auto = ${on}, next_auto_at = ${on ? new Date(Math.max(Date.now() + 1000, last + g.settings.autoSeconds * 1000)).toISOString() : null}::timestamptz,
          seq = seq + 1, updated_at = now() WHERE id = ${gameId}`);
        return on ? 'auto_on' : 'auto_off';
      }
      case 'next': {
        if (g.phase !== 'won') throw err('لم يُحسم فائز هذه المرحلة بعد');
        const ni = g.stage_idx + 1;
        if (ni >= g.stages.length) { await setPhase(t, gameId, 'ended', { status: 'ended', ended_at: 'now()', auto: false }); return 'ended'; }
        await t.execute(sql`UPDATE bingo_games SET stage_idx = ${ni} WHERE id = ${gameId}`);
        if (g.stages[ni].newCard) await setPhase(t, gameId, 'between');
        else {
          const auto = g.settings.drawMode === 'auto';
          await setPhase(t, gameId, 'drawing', { auto, next_auto_at: auto ? new Date(Date.now() + 3000) : null });
        }
        return 'next';
      }
      case 'end': {
        if (g.status === 'ended') return 'ended';
        await setPhase(t, gameId, 'ended', { status: 'ended', ended_at: 'now()', auto: false, next_auto_at: null, window_closes_at: null });
        return 'ended';
      }
      case 'reset': {
        // للتجارب: يمسح اللاعبين والأوراق والسحب والضغطات والفائزين، ويلغي قسائم اللعبة غير المصروفة
        await t.execute(sql`UPDATE club_vouchers SET cancelled_at = now() WHERE source = 'bingo' AND source_ref = ${gameId} AND redeemed_at IS NULL AND cancelled_at IS NULL`);
        for (const tb of ['bingo_winners', 'bingo_claims', 'bingo_draws', 'bingo_cards', 'bingo_offers', 'bingo_players'])
          await t.execute(sql`DELETE FROM ${sql.raw(tb)} WHERE game_id = ${gameId}`);
        await t.execute(sql`UPDATE bingo_games SET status = 'setup', phase = 'setup', phase_at = now(), stage_idx = 0, deal_no = 0, auto = false,
          next_auto_at = NULL, window_closes_at = NULL, hall_code = NULL, opened_at = NULL, started_at = NULL, ended_at = NULL,
          run_id = ${runId().slice(0, 12)}, seq = seq + 1, updated_at = now() WHERE id = ${gameId}`);
        return 'reset';
      }
      case 'decide': {
        // ضغطات متقاربة: الأوّل وحده، أو أكثر من فائز (تقاسم الجائزة أو قرعة بينهم) — قرار المالك 2026-11-30
        if (g.phase !== 'tie') throw err('لا ضغطات تنتظر قرارك');
        const ranked = await rankedPending(t, g);
        if (!ranked.length) { await setPhase(t, gameId, 'drawing'); return 'none'; }
        const mode = String(body?.mode || '');
        if (mode === 'first') { await award(t, g, [ranked[0]], 'first'); return 'first'; }
        const want = new Set((Array.isArray(body?.claimIds) ? body.claimIds : []).map(Number));
        const pick = ranked.filter(c => want.has(Number(c.id)));
        if (pick.length < 2) throw err('اختر فائزَين على الأقلّ');
        if (mode === 'shared') { await award(t, g, pick, 'shared'); return 'shared'; }
        if (mode === 'draw') {
          const w = pick[randomInt(pick.length)];
          await award(t, g, [w], 'draw', pick.map(c => ({ playerId: c.player_id, name: c.name })));
          return 'draw';
        }
        throw err('قرار غير معروف');
      }
      case 'console': {
        // جائزة ترضية يمنحها الليدر بعد إعلان فائز المرحلة (من الكتالوج أو بنصّ حرّ)
        const [last] = rows(await t.execute(sql`SELECT MAX(stage_idx)::int AS s FROM bingo_winners WHERE game_id = ${gameId} AND kind = 'win'`));
        if (last?.s == null) throw err('جائزة الترضية بعد إعلان فائز المرحلة');
        const stageIdx = g.phase === 'won' ? g.stage_idx : last.s;
        const pid = Number(body?.playerId);
        const [pl] = rows(await t.execute(sql`SELECT player_id FROM bingo_players WHERE game_id = ${gameId} AND player_id = ${pid}`));
        if (!pl) throw err('اللاعب ليس في هذه اللعبة');
        const [had] = rows(await t.execute(sql`SELECT 1 AS x FROM bingo_winners WHERE game_id = ${gameId} AND stage_idx = ${stageIdx} AND player_id = ${pid} AND kind = 'consolation'`));
        if (had) throw err('منحته جائزة ترضية في هذه المرحلة');
        let prize: any = null;
        const prizeId = Number(body?.prizeId);
        if (Number.isInteger(prizeId) && prizeId > 0) {
          const [p] = rows(await t.execute(sql`SELECT id, kind, title, detail, value, valid_days, sponsor FROM bingo_prizes WHERE id = ${prizeId}`));
          if (p) prize = { id: p.id, kind: p.kind, title: p.title, detail: p.detail, value: p.value, validDays: p.valid_days, sponsor: p.sponsor };
        }
        const text = String(body?.prizeText || '').trim().slice(0, 120);
        if (!prize && text) prize = { id: null, kind: 'gift', title: text, detail: '', value: null, validDays: 60, sponsor: '' };
        if (!prize) throw err('اختر الجائزة أو اكتبها');
        prize = { ...prize, detail: [prize.detail, 'جائزة ترضية من الليدر'].filter(Boolean).join(' — ') };
        const [card] = rows(await t.execute(sql`SELECT id FROM bingo_cards WHERE game_id = ${gameId} AND player_id = ${pid} ORDER BY deal_no DESC, slot LIMIT 1`));
        const voucherId = await issueVoucher(t, g, pid, prize);
        await t.execute(sql`INSERT INTO bingo_winners (game_id, stage_idx, claim_id, player_id, card_id, prize, voucher_id, kind, how, share_of)
          VALUES (${gameId}, ${stageIdx}, NULL, ${pid}, ${card?.id ?? null}, ${JSON.stringify(prize)}::jsonb, ${voucherId}, 'consolation', 'leader', 1)`);
        await bump(t, gameId);
        return 'consoled';
      }
      case 'sound': {
        // 🔊 مصدر صوت الفقرات: src = 'tv' | 'leader'، و cmd = 'test' (نغمة تجربة على الشاشة) | 'hush' (أسكت الشاشة)
        const patch: any = {};
        if (body?.src === 'tv' || body?.src === 'leader') patch.src = body.src;
        if (body?.cmd === 'test' || body?.cmd === 'hush') patch.cmd = { k: body.cmd, at: Date.now() };
        if (!Object.keys(patch).length) throw err('شو بدّك تغيّر بالصوت؟');
        await t.execute(sql`UPDATE bingo_games SET sound = COALESCE(sound, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb, seq = seq + 1, updated_at = now() WHERE id = ${gameId}`);
        return 'sound';
      }
      case 'unlock': {
        const pid = Number(body?.playerId);
        await t.execute(sql`UPDATE bingo_players SET strikes = 0, locked_until = NULL WHERE game_id = ${gameId} AND player_id = ${pid}`);
        await bump(t, gameId);
        return 'unlocked';
      }
      default: throw err('فعل غير معروف');
    }
  });
  dropCache(gameId);
  return { result: r, state: await hostState(gameId) };
}

/** يسحب رقماً جديداً: يظهر على كلّ الأجهزة في لحظة واحدة بعد revealDelayMs (r1) */
async function drawOne(t: any, g: Game): Promise<boolean> {
  const draws = await drawsOf(t, g.id, g.deal_no);
  const n = nextNumber(draws.map(d => d.number), 75);
  if (n === null) { await t.execute(sql`UPDATE bingo_games SET auto = false, next_auto_at = NULL, seq = seq + 1 WHERE id = ${g.id}`); return false; }
  const lastAt = draws.length ? ms(draws[draws.length - 1].reveal_at)! : 0;
  const at = new Date(Math.max(Date.now() + g.settings.revealDelayMs, lastAt + 1000));
  await t.execute(sql`INSERT INTO bingo_draws (game_id, deal_no, seq, number, reveal_at) VALUES (${g.id}, ${g.deal_no}, ${draws.length + 1}, ${n}, ${at.toISOString()}::timestamptz)`);
  await t.execute(sql`UPDATE bingo_games SET seq = seq + 1, updated_at = now(),
    next_auto_at = CASE WHEN auto THEN ${new Date(at.getTime() + g.settings.autoSeconds * 1000).toISOString()}::timestamptz ELSE NULL END WHERE id = ${g.id}`);
  return true;
}

// ── حالة الليدر: كلّ شيء، ومنه ما لا يظهر على الشاشة ──────
export async function hostState(gameId: number) {
  const db = getDB(); if (!db) throw err('قاعدة البيانات غير متاحة', 503);
  const live = await liveState(gameId);
  if (!live.game) throw err('اللعبة غير موجودة', 404);
  const g = (await getGame(gameId))!;
  const players = rows(await db.execute(sql`SELECT b.player_id, b.name, b.phone_tail, b.via, b.joined_at, b.strikes, b.locked_until,
      (SELECT COUNT(*)::int FROM bingo_cards c WHERE c.game_id = b.game_id AND c.player_id = b.player_id AND c.deal_no = ${g.deal_no}) AS cards,
      (SELECT o.picked FROM bingo_offers o WHERE o.game_id = b.game_id AND o.player_id = b.player_id AND o.deal_no = ${g.deal_no + 1}) AS picked
    FROM bingo_players b WHERE b.game_id = ${gameId} ORDER BY b.joined_at`)).map(p => ({
      playerId: p.player_id, name: p.name, tail: p.phone_tail, via: p.via, joinedAt: ms(p.joined_at), strikes: p.strikes, lockedUntil: ms(p.locked_until), cards: p.cards,
      // اختيار الورقة للتوزيع القادم: true اعتمد، false يتصفّح (تُعتمد الظاهرة أمامه)، null لم يفتح الأوراق
      picked: offerOpen(g) ? (p.picked ?? null) : null,
    }));
  const claims = rows(await db.execute(sql`SELECT cl.id, cl.stage_idx, cl.deal_no, cl.player_id, b.name, b.phone_tail, c.no, cl.press_at, cl.arrived_at, cl.complete_at,
      cl.clamped, cl.rtt_ms, cl.valid, cl.reason, cl.outcome
    FROM bingo_claims cl JOIN bingo_players b ON b.game_id = cl.game_id AND b.player_id = cl.player_id
    LEFT JOIN bingo_cards c ON c.id = cl.card_id
    WHERE cl.game_id = ${gameId} ORDER BY cl.id DESC LIMIT 80`)).map(c => ({
      id: c.id, stage: c.stage_idx, deal: c.deal_no, playerId: c.player_id, name: c.name, tail: c.phone_tail, cardNo: c.no,
      pressAt: ms(c.press_at), arrivedAt: ms(c.arrived_at), completeAt: ms(c.complete_at), clamped: c.clamped, rtt: c.rtt_ms,
      valid: c.valid, reason: c.reason, outcome: c.outcome,
    }));
  const winners = rows(await db.execute(sql`SELECT w.stage_idx, w.player_id, b.name, b.phone_tail, c.no, w.prize, v.code, w.kind, w.how, w.share_of, w.pool
    FROM bingo_winners w JOIN bingo_players b ON b.game_id = w.game_id AND b.player_id = w.player_id
    LEFT JOIN bingo_cards c ON c.id = w.card_id LEFT JOIN club_vouchers v ON v.id = w.voucher_id
    WHERE w.game_id = ${gameId} ORDER BY w.stage_idx, w.kind DESC, w.id`)).map(w => ({
      stage: w.stage_idx, playerId: w.player_id, name: w.name, tail: w.phone_tail, cardNo: w.no, prize: w.prize, code: w.code,
      kind: w.kind, how: w.how, shareOf: w.share_of, pool: Array.isArray(w.pool) ? w.pool.map((x: any) => String(x?.name || '')) : null,
    }));
  const near = await nearList(db, g);
  const prizes = rows(await db.execute(sql`SELECT id, kind, title FROM bingo_prizes WHERE active ORDER BY title LIMIT 60`)).map(p => ({ id: p.id, kind: p.kind, title: p.title }));
  return { ...live, host: { players, claims, winners, near, prizes, settings: g.settings, hallCode: g.hall_code, activityId: g.activity_id, choosing: offerOpen(g) } };
}

/**
 * القريبون من الفوز في المرحلة الحاليّة (للّيدر وحده): من ينقصه رقم أو رقمان بالأرقام الظاهرة،
 * ومن اكتملت ورقته ولم يضغط بعد. يُحسب من الأرقام المسحوبة لا من تعليم اللاعب (التعليم في جوّاله).
 */
async function nearList(db: any, g: Game) {
  if (!g.deal_no || !['drawing', 'checking', 'tie', 'won'].includes(g.phase)) return [];
  const stage = g.stages[g.stage_idx]; if (!stage) return [];
  const now = Date.now();
  const drawn = new Set((await drawsOf(db, g.id, g.deal_no)).filter(d => ms(d.reveal_at)! <= now).map(d => d.number as number));
  if (!drawn.size) return [];
  const cards = rows(await db.execute(sql`SELECT c.player_id, c.no, c.grid, b.name, b.phone_tail,
      EXISTS (SELECT 1 FROM bingo_claims cl WHERE cl.game_id = c.game_id AND cl.player_id = c.player_id AND cl.stage_idx = ${g.stage_idx}
        AND cl.deal_no = ${g.deal_no} AND cl.valid) AS pressed
    FROM bingo_cards c JOIN bingo_players b ON b.game_id = c.game_id AND b.player_id = c.player_id
    WHERE c.game_id = ${g.id} AND c.deal_no = ${g.deal_no}`));
  const out: { playerId: number; name: string; tail: string; cardNo: number; left: number; need: number[]; pressed: boolean }[] = [];
  for (const c of cards) {
    const r = nearness(c.grid, drawn, stage.pattern as Pattern);
    if (r.left <= 2) out.push({ playerId: c.player_id, name: c.name, tail: c.phone_tail, cardNo: c.no, left: r.left, need: r.need.slice(0, 8), pressed: !!c.pressed });
  }
  return out.sort((a, b) => a.left - b.left || a.cardNo - b.cardNo).slice(0, 60);
}

// ── المؤقّتات: إغلاق النوافذ والسحب التلقائيّ ─────────────
let ticking = false, timer: NodeJS.Timeout | null = null;
async function tick() {
  if (ticking) return; ticking = true;
  try {
    const db = getDB(); if (!db) return;
    for (const g of rows(await db.execute(sql`SELECT id FROM bingo_games WHERE phase = 'checking' AND window_closes_at <= now()`))) {
      try { await resolveWindow(g.id); } catch (e: any) { console.warn('⚠️ bingo resolve', g.id, e?.message); }
    }
    for (const g of rows(await db.execute(sql`SELECT id FROM bingo_games WHERE phase = 'drawing' AND auto AND next_auto_at <= now()`))) {
      try {
        await inTx(async t => {
          const gg = await lockGame(t, g.id);
          const due = ms(gg.next_auto_at);
          if (gg.phase === 'drawing' && gg.auto && due && due <= Date.now()) await drawOne(t, gg);
        });
        dropCache(g.id);
      } catch (e: any) { console.warn('⚠️ bingo auto', g.id, e?.message); }
    }
    // 🧹 لعبة منسيّة مفتوحة (ما تحرّكت ١٢ ساعة) بتتسكّر لحالها: غيرها بتضلّ الليلة «مفتوحة» والكروت ظاهرة للحاجزين
    if (Date.now() - lastSweep > 10 * 60_000) {
      lastSweep = Date.now();
      for (const g of rows(await db.execute(sql`SELECT id FROM bingo_games WHERE status IN ('doors','live') AND updated_at < now() - interval '12 hours'`))) {
        try { await hostAction(g.id, 'end'); console.log(`🧹 bingo: لعبة #${g.id} منسيّة مفتوحة — تسكّرت`); } catch (e: any) { console.warn('⚠️ bingo sweep', g.id, e?.message); }
      }
    }
  } catch { /* القاعدة مشغولة: نعيد بعد نصف ثانية */ } finally { ticking = false; }
}
let lastSweep = 0;
export function startBingoTicker() { if (!timer) timer = setInterval(tick, 500); }

// ── القسائم ────────────────────────────────────────────
export async function myVouchers(playerId: number) {
  const db = getDB(); if (!db) return [];
  return rows(await db.execute(sql`SELECT code, kind, title, detail, sponsor, issued_at, expires_at, redeemed_at, source FROM club_vouchers
    WHERE player_id = ${playerId} AND cancelled_at IS NULL ORDER BY (redeemed_at IS NULL) DESC, issued_at DESC LIMIT 50`)).map(v => ({
      code: v.code, kind: v.kind, title: v.title, detail: v.detail, sponsor: v.sponsor, source: v.source,
      issuedAt: ms(v.issued_at), expiresAt: ms(v.expires_at), redeemedAt: ms(v.redeemed_at),
    }));
}
export async function findVoucher(code: string) {
  const db = getDB(); if (!db) throw err('قاعدة البيانات غير متاحة', 503);
  const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length < 6) throw err('اكتب رمز القسيمة كاملاً');
  const [v] = rows(await db.execute(sql`SELECT v.*, p.name AS player_name, p.phone AS player_phone FROM club_vouchers v
    LEFT JOIN players p ON p.id = v.player_id WHERE v.code = ${c}`));
  if (!v) throw err('لا قسيمة بهذا الرمز', 404);
  return {
    id: v.id, code: v.code, kind: v.kind, title: v.title, detail: v.detail, sponsor: v.sponsor, source: v.source, playerName: v.player_name,
    phoneTail: String(v.player_phone || '').slice(-3), issuedAt: ms(v.issued_at), expiresAt: ms(v.expires_at), redeemedAt: ms(v.redeemed_at),
    redeemedBy: v.redeemed_by_name, cancelledAt: ms(v.cancelled_at), isTest: v.is_test,
  };
}
/** الصرف مرّة واحدة (r5) */
export async function redeemVoucher(code: string, staff: { id: number; name: string }) {
  const v = await findVoucher(code);
  if (v.cancelledAt) throw err('القسيمة ملغاة');
  if (v.redeemedAt) throw err(`صُرفت من قبل${v.redeemedBy ? ' بيد ' + v.redeemedBy : ''}`);
  if (v.expiresAt && v.expiresAt < Date.now()) throw err('انتهت صلاحيّة القسيمة');
  const db = getDB()!;
  const [r] = rows(await db.execute(sql`UPDATE club_vouchers SET redeemed_at = now(), redeemed_by = ${staff.id}, redeemed_by_name = ${staff.name}
    WHERE id = ${v.id} AND redeemed_at IS NULL AND cancelled_at IS NULL RETURNING id`));
  if (!r) throw err('صُرفت للتوّ من جهاز آخر');
  return findVoucher(code);
}
