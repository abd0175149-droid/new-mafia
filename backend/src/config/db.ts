// ══════════════════════════════════════════════════════
// 🗄️ اتصال PostgreSQL — Database Connection
// ══════════════════════════════════════════════════════

import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from './env.js';
import * as adminSchema from '../schemas/admin.schema.js';
import * as gameSchema from '../schemas/game.schema.js';
import * as playerSchema from '../schemas/player.schema.js';
import * as notificationSchema from '../schemas/notification.schema.js';
import * as gameConfigSchema from '../schemas/game-config.schema.js';
import * as seasonSchema from '../schemas/season.schema.js';
import * as printLayoutSchema from '../schemas/print-layout.schema.js';

const { Pool } = pg;

let pool: pg.Pool | null = null;
let db: ReturnType<typeof drizzle> | null = null;

export type Database = ReturnType<typeof drizzle>;

// ── الاتصال بقاعدة البيانات ─────────────────────────
export async function connectDB(): Promise<Database> {
  if (db) return db;

  pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });

  // اختبار الاتصال
  const client = await pool.connect();
  console.log('✅ PostgreSQL connected successfully');
  client.release();

  db = drizzle(pool, {
    schema: { ...adminSchema, ...gameSchema, ...playerSchema, ...notificationSchema, ...gameConfigSchema, ...seasonSchema, ...printLayoutSchema },
  });

  // ── Auto-migration: إضافة أعمدة جديدة تلقائياً ──
  await runAutoMigrations(pool);

  return db;
}

// ── ترحيل تلقائي — إضافة أعمدة وجداول مفقودة ──────────────
async function runAutoMigrations(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    // 1. التحقق من وجود عمود linked_staff_id في جدول players
    const checkCol = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'players' AND column_name = 'linked_staff_id'
    `);
    if (checkCol.rows.length === 0) {
      await client.query(`ALTER TABLE players ADD COLUMN linked_staff_id INTEGER`);
      console.log('🔄 Migration: Added linked_staff_id column to players table');
    }

    // التحقق من وجود عمود gender_constraint في جدول players
    const checkGenderConstraintCol = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'players' AND column_name = 'gender_constraint'
    `);
    if (checkGenderConstraintCol.rows.length === 0) {
      await client.query(`ALTER TABLE players ADD COLUMN gender_constraint VARCHAR(20) DEFAULT 'NONE'`);
      console.log('🔄 Migration: Added gender_constraint column to players table');
    }

    // 1.5 التحقق من وجود حقل الهاتف في جدول الموظفين
    const checkPhoneCol = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'staff' AND column_name = 'phone'
    `);
    if (checkPhoneCol.rows.length === 0) {
      await client.query(`ALTER TABLE staff ADD COLUMN phone VARCHAR(20) DEFAULT ''`);
      console.log('🔄 Migration: Added phone column to staff table');
    }

    // 2. إنشاء جدول تاريخ جيران اللاعبين المعاقبين
    await client.query(`
      CREATE TABLE IF NOT EXISTS penalty_neighbor_history (
        id              SERIAL PRIMARY KEY,
        player_a_id     INTEGER NOT NULL,
        player_b_id     INTEGER NOT NULL,
        session_id      INTEGER,
        match_id        INTEGER,
        seat_a          INTEGER NOT NULL,
        seat_b          INTEGER NOT NULL,
        penalty_player_id INTEGER NOT NULL,
        created_at      TIMESTAMP DEFAULT NOW()
      )
    `);

    // فهارس للبحث السريع
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_penalty_neighbor_a ON penalty_neighbor_history(player_a_id)
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_penalty_neighbor_b ON penalty_neighbor_history(player_b_id)
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_penalty_neighbor_session ON penalty_neighbor_history(session_id)
    `);

    // 3. التحقق من وجود عمود seat_constraints في جدول activities
    const checkSeatCol = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'activities' AND column_name = 'seat_constraints'
    `);
    if (checkSeatCol.rows.length === 0) {
      await client.query(`ALTER TABLE activities ADD COLUMN seat_constraints JSONB DEFAULT NULL`);
      console.log('🔄 Migration: Added seat_constraints column to activities table');
    }

    // 4. إنشاء جدول الأزواج الممنوعة العالمية (مستقل عن الأنشطة)
    await client.query(`
      CREATE TABLE IF NOT EXISTS blocked_pairs (
        id              SERIAL PRIMARY KEY,
        player1_id      INTEGER NOT NULL,
        player1_phone   VARCHAR(20) NOT NULL,
        player1_name    VARCHAR(100) NOT NULL,
        player2_id      INTEGER NOT NULL,
        player2_phone   VARCHAR(20) NOT NULL,
        player2_name    VARCHAR(100) NOT NULL,
        reason          TEXT,
        created_by      INTEGER,
        created_at      TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_blocked_pairs_unique
      ON blocked_pairs (LEAST(player1_id, player2_id), GREATEST(player1_id, player2_id))
    `);
    // مسافةٌ خاصّة بالزوج (عدد المقاعد بينهما على الأقلّ) — NULL ⇒ افتراضيّ القيد (2)
    await client.query(`ALTER TABLE blocked_pairs ADD COLUMN IF NOT EXISTS min_distance INTEGER`);

    // ── 4.2 🪑 قواعد أزواج المقاعد بنطاق وانتهاء (يُكمل blocked_pairs العالميّ الدائم) ──
    // القرار المقفل ٤: إيماءة الليدر «افصل هذين» تعرض ثلاثة نطاقات وافتراضيّها «دائم».
    // «الليلة» و«هذه الفعاليّة» يحتاجان نطاقاً وانتهاءً لا يملكهما blocked_pairs.
    // kind: 'block' = ممنوع صارم (أدمن) · 'separate' = تباعد مرن (ليدر) · 'affinity' = تقارب مشتقّ
    await client.query(`
      CREATE TABLE IF NOT EXISTS seat_pair_rules (
        id            SERIAL PRIMARY KEY,
        kind          VARCHAR(16) NOT NULL DEFAULT 'separate',
        person_a      VARCHAR(64) NOT NULL,
        person_b      VARCHAR(64) NOT NULL,
        name_a        VARCHAR(100),
        name_b        VARCHAR(100),
        weight        REAL NOT NULL DEFAULT 1.0,
        scope         VARCHAR(16) NOT NULL DEFAULT 'global',
        activity_id   INTEGER,
        room_id       VARCHAR(50),
        source        VARCHAR(16) NOT NULL DEFAULT 'leader',
        reason        TEXT,
        created_by    INTEGER,
        expires_at    TIMESTAMP,
        created_at    TIMESTAMP DEFAULT NOW()
      )
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_seat_pair_rules_unique
      ON seat_pair_rules (LEAST(person_a, person_b), GREATEST(person_a, person_b), scope,
                          COALESCE(activity_id, 0), COALESCE(room_id, ''))
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_seat_pair_rules_lookup
      ON seat_pair_rules (scope, activity_id, room_id)
    `);

    // ── 4.3 🤝 سجلّ تعيين المقاعد (2026-12-11): أيّ مسارٍ أجلس مَن، ومن لاصق من أصحابه ──
    // ليلة ١٠/١٢ خُرق فيها تباعد مجموعة السبعة ولم نعرف المسار؛ هذا يجيب عن السؤال لاحقاً.
    await client.query(`
      CREATE TABLE IF NOT EXISTS seat_assignment_log (
        id          SERIAL PRIMARY KEY,
        at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        activity_id INTEGER,
        session_id  INTEGER,
        room_id     VARCHAR(50),
        player_id   INTEGER,
        name        VARCHAR(255),
        seat        INTEGER,
        path        VARCHAR(20),
        touching    INTEGER NOT NULL DEFAULT 0,
        violations  JSONB
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_seat_assignment_log_session ON seat_assignment_log (session_id, at)`);

    // ── 4.5 🪑 عمود إعدادات التخطيط المستطيل (3D) في قوالب المقاعد ──
    try {
      const tblExists = await client.query(`SELECT to_regclass('public.seat_templates') AS t`);
      if (tblExists.rows[0]?.t) {
        const checkLayoutConfigCol = await client.query(`
          SELECT column_name FROM information_schema.columns
          WHERE table_name = 'seat_templates' AND column_name = 'layout_config'
        `);
        if (checkLayoutConfigCol.rows.length === 0) {
          await client.query(`ALTER TABLE seat_templates ADD COLUMN layout_config JSONB DEFAULT NULL`);
          console.log('🔄 Migration: Added layout_config column to seat_templates table');
        }
      }
    } catch (e: any) { console.warn('⚠️ layout_config migration skipped:', e.message); }

    // ── 5. 🏆 نظام المواسم: الجداول + الأعمدة + باك-فيل Season 1 ──
    await client.query(`
      CREATE TABLE IF NOT EXISTS seasons (
        id            SERIAL PRIMARY KEY,
        name          VARCHAR(100) NOT NULL,
        season_number INTEGER NOT NULL,
        type          VARCHAR(20) NOT NULL DEFAULT 'REGULAR',
        location_id   INTEGER,
        status        VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        progression_config_snapshot VARCHAR(20),
        started_at    TIMESTAMP DEFAULT NOW() NOT NULL,
        ended_at      TIMESTAMP,
        created_by    INTEGER,
        created_at    TIMESTAMP DEFAULT NOW() NOT NULL
      )
    `);
    // موسم عادي نشط واحد فقط
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_regular_season
      ON seasons (status) WHERE status = 'ACTIVE' AND type = 'REGULAR'
    `);
    // موسم بطولة نشط واحد لكل موقع
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_tournament_per_location
      ON seasons (location_id) WHERE status = 'ACTIVE' AND type = 'TOURNAMENT'
    `);
    // 🔮 محتوى الموسم + مسودّات المواسم (موسم النبوءة 2026-11-26) — قبل أيّ قراءةٍ للمواسم،
    //    لأنّ مخطّط seasons في الكود صار يحمل content_pack (وإلّا سقطت كلّ قراءةٍ حتّى يجري ترحيل النشر).
    await client.query(`ALTER TABLE seasons ADD COLUMN IF NOT EXISTS content_pack VARCHAR(30)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS season_drafts (
        id                  SERIAL PRIMARY KEY,
        name                VARCHAR(100) NOT NULL,
        content_pack        VARCHAR(30) NOT NULL,
        created_at          TIMESTAMP DEFAULT NOW() NOT NULL,
        activated_season_id INTEGER,
        activated_at        TIMESTAMP
      )
    `);
    await client.query(`ALTER TABLE season_drafts ADD COLUMN IF NOT EXISTS content JSONB`);
    // 🔮 سجلّ المخطوطتين (سطرٌ لكلّ مباراة نبوءة) و«مخطوطتك» (علامات كلّ مصوّت) — لا تُكتب إلّا لمباراة نبوءة
    await client.query(`
      CREATE TABLE IF NOT EXISTS prophecy_ledger (
        match_id   INTEGER PRIMARY KEY,
        season_id  INTEGER,
        city_id    INTEGER,
        line       VARCHAR(10) NOT NULL,
        truth      INTEGER NOT NULL DEFAULT 0,
        mask       INTEGER NOT NULL DEFAULT 0,
        withdrawn  INTEGER NOT NULL DEFAULT 0,
        summary    JSONB,
        is_test    BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_prophecy_ledger_scope ON prophecy_ledger (season_id, city_id)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS prophecy_marks (
        match_id   INTEGER NOT NULL,
        player_id  INTEGER NOT NULL,
        season_id  INTEGER,
        city_id    INTEGER,
        truth      INTEGER NOT NULL DEFAULT 0,
        mask       INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (match_id, player_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_prophecy_marks_player ON prophecy_marks (player_id, season_id)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS player_season_stats (
        id               SERIAL PRIMARY KEY,
        player_id        INTEGER NOT NULL,
        season_id        INTEGER NOT NULL,
        xp               INTEGER DEFAULT 0,
        level            INTEGER DEFAULT 1,
        rank_tier        VARCHAR(20) DEFAULT 'INFORMANT',
        rank_rr          INTEGER DEFAULT 0,
        total_matches    INTEGER DEFAULT 0,
        total_wins       INTEGER DEFAULT 0,
        total_survived   INTEGER DEFAULT 0,
        total_deals      INTEGER DEFAULT 0,
        successful_deals INTEGER DEFAULT 0,
        updated_at       TIMESTAMP DEFAULT NOW() NOT NULL,
        UNIQUE (player_id, season_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_pss_season ON player_season_stats(season_id)`);

    // ── 🪪 فهارسُ بطاقة اللاعب ──
    //
    // 🔴 البطاقةُ تستعلم بـplayer_id على أربعة جداولَ لا يملك أيٌّ منها فهرساً
    //    عليه: match_players (٦٦١٢ صفّاً) لا يملك إلّا مفتاحَه الأوّليّ، ويُمسَح
    //    كاملاً في كلّ فتحةِ بطاقةٍ ومرّتين في كلّ getPlayerProfile؛ وbookings
    //    كذلك، واستعلاما الدَّين والإيقاع يربطان بـ(player_id أو phone).
    //
    // 🔴 كلٌّ في try/catch مستقلّ: فشلُ فهرسٍ لا يوقف بقيّةَ الترحيل، والجداولُ
    //    صغيرةٌ فلا حاجة إلى CONCURRENTLY ولا نافذةِ صيانة.
    for (const ix of [
      `CREATE INDEX IF NOT EXISTS idx_match_players_player ON match_players (player_id, id DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_presence_checks_player ON presence_checks (player_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_bookings_player ON bookings (player_id) WHERE deleted_at IS NULL`,
      `CREATE INDEX IF NOT EXISTS idx_bookings_phone ON bookings (phone) WHERE deleted_at IS NULL`,
      `CREATE INDEX IF NOT EXISTS idx_player_fcm_player ON player_fcm_tokens (player_id, is_active)`,
    ]) {
      try { await client.query(ix); } catch (e: any) { console.warn('⚠️ index:', e.message); }
    }

    // أعمدة جديدة
    const checkSeasonIdCol = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'matches' AND column_name = 'season_id'
    `);
    if (checkSeasonIdCol.rows.length === 0) {
      await client.query(`ALTER TABLE matches ADD COLUMN season_id INTEGER`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_matches_season ON matches(season_id)`);
      console.log('🔄 Migration: Added season_id column to matches table');
    }
    const checkBreakdownCol = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'match_players' AND column_name = 'reward_breakdown'
    `);
    if (checkBreakdownCol.rows.length === 0) {
      await client.query(`ALTER TABLE match_players ADD COLUMN reward_breakdown JSONB`);
      console.log('🔄 Migration: Added reward_breakdown column to match_players');
    }

    const checkLifetimeCol = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'players' AND column_name = 'lifetime_matches'
    `);
    if (checkLifetimeCol.rows.length === 0) {
      await client.query(`ALTER TABLE players ADD COLUMN lifetime_matches INTEGER DEFAULT 0`);
      // باك-فيل: lifetime_matches = total_matches الحالي (موسم واحد حتى الآن)
      await client.query(`UPDATE players SET lifetime_matches = COALESCE(total_matches, 0)`);
      console.log('🔄 Migration: Added lifetime_matches column to players + backfilled');
    }

    // باك-فيل Season 1: إن لم يوجد أي موسم → كل التاريخ = الموسم العادي الأول
    const seasonCount = await client.query(`SELECT COUNT(*)::int AS c FROM seasons`);
    if (seasonCount.rows[0].c === 0) {
      await client.query(`
        INSERT INTO seasons (name, season_number, type, status, started_at)
        VALUES ('الموسم الأول', 1, 'REGULAR', 'ACTIVE',
                COALESCE((SELECT MIN(created_at) FROM matches), NOW()))
      `);
      const s1 = await client.query(`SELECT id FROM seasons WHERE season_number = 1 LIMIT 1`);
      const s1Id = s1.rows[0].id;
      await client.query(`UPDATE matches SET season_id = $1 WHERE season_id IS NULL`, [s1Id]);
      // إحصاءات الموسم 1 = القيم الحالية في players.* (كلها تخصّ الموسم 1 حتى الآن)
      await client.query(`
        INSERT INTO player_season_stats
          (player_id, season_id, xp, level, rank_tier, rank_rr, total_matches, total_wins, total_survived, total_deals, successful_deals)
        SELECT id, $1, COALESCE(xp,0), COALESCE(level,1), COALESCE(rank_tier,'INFORMANT'), COALESCE(rank_rr,0),
               COALESCE(total_matches,0), COALESCE(total_wins,0), COALESCE(total_survived,0), COALESCE(total_deals,0), COALESCE(successful_deals,0)
        FROM players
        ON CONFLICT (player_id, season_id) DO NOTHING
      `, [s1Id]);
      console.log(`🏆 Migration: Created Season 1 (id=${s1Id}), stamped all matches + seeded player_season_stats`);
    }

    // ── 6. 🖨️ نظام تخطيط الطباعة: الأوراق الرسمية + التخطيطات ──
    await client.query(`
      CREATE TABLE IF NOT EXISTS letterheads (
        id             SERIAL PRIMARY KEY,
        name           VARCHAR(150) NOT NULL,
        image_filename VARCHAR(255) NOT NULL,
        pdf_filename   VARCHAR(255),
        width_px       INTEGER DEFAULT 0,
        height_px      INTEGER DEFAULT 0,
        created_by     INTEGER,
        created_at     TIMESTAMP DEFAULT NOW() NOT NULL,
        deleted_at     TIMESTAMP
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS print_layouts (
        id            SERIAL PRIMARY KEY,
        report_key    VARCHAR(60) UNIQUE NOT NULL,
        letterhead_id INTEGER,
        layout        JSONB NOT NULL DEFAULT '{}',
        created_at    TIMESTAMP DEFAULT NOW() NOT NULL,
        updated_at    TIMESTAMP DEFAULT NOW() NOT NULL
      )
    `);

  } catch (err: any) {
    console.warn('⚠️ Auto-migration warning:', err.message);
  } finally {
    client.release();
  }
}

// ── جلب الاتصال الحالي ──────────────────────────────
export function getDB(): Database | null {
  return db;
}

// ── إغلاق الاتصال ──────────────────────────────────
export async function disconnectDB(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    db = null;
    console.log('🔌 PostgreSQL disconnected');
  }
}
