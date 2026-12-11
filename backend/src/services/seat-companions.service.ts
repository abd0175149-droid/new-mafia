// ══════════════════════════════════════════════════════
// 🤝 خدمة «الأصحاب لا يتلاصقون» — ما يحتاجه المحرّك من القاعدة
// ══════════════════════════════════════════════════════
// المنطق النقيّ في game/seating/companions.ts؛ هنا القراءة وحدها:
//   • الفهرس: ظهورات آخر ٢٠ مباراة منتهية حضوريّة في مدينة الغرفة (مخبّأ ١٠ دقائق)
//     + قواعد «لا يُفصلان» (seat_pair_rules.kind='together') + الحسابات الجديدة.
//   • المتوقَّعون: من حجز ولم يصل — حتّى تبدأ أوّل لعبة في الجلسة فقط.
//   • كرسيّ العائد، وسجلّ كلّ تعيين (seat_assignment_log) لنعرف أيّ مسارٍ أجلس مَن.
// لا شيء هنا يرمي: أيّ فشلٍ يُرجع فارغاً فيجلس الداخل بالمنطق القديم.
// ══════════════════════════════════════════════════════

import { sql } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { venueFlagActiveFor } from './venue-flags.js';
import {
  buildCompanionIndex, emptyCompanionIndex, companionTouches, COMPANION_DEFAULTS,
  type CompanionIndex, type CompanionKind,
} from '../game/seating/companions.js';
import { personKey, normalizeSeatPhone, type PlayerSeatData } from '../game/seating/types.js';

export const COMPANIONS_FLAG = 'seat_companions';

const rowsOf = (r: any): any[] => r?.rows ?? r ?? [];

/** هل يعمل الفصل بين الأصحاب في غرفة هذا المكان؟ (الغرف عن بُعد خارجه) */
export async function companionsActiveFor(state: any): Promise<boolean> {
  try {
    if (!state || state.config?.isRemote) return false;
    const loc = Number(state.locationId);
    if (!Number.isInteger(loc) || loc <= 0) return false;
    return await venueFlagActiveFor(COMPANIONS_FLAG, loc);
  } catch { return false; }
}

// ── ظهورات آخر ٢٠ مباراة لكلّ مدينة (٠ = كلّ الحضوريّ) + أوقات الوصول في جلساتها ──
type History = { appearances: Array<{ matchId: number; playerId: number }>; arrivals: Array<{ sessionId: number; playerId: number; atMs: number }> };
const histCache = new Map<number, { v: History; at: number }>();
const HIST_TTL_MS = 10 * 60_000;

async function recentHistory(cityId: number | null): Promise<History> {
  const key = cityId && cityId > 0 ? cityId : 0;
  const hit = histCache.get(key);
  if (hit && Date.now() - hit.at < HIST_TTL_MS) return hit.v;
  const db = getDB(); if (!db) return { appearances: [], arrivals: [] };
  const last = rowsOf(await db.execute(sql`
    SELECT m.id, m.session_id FROM matches m
      JOIN sessions s ON s.id = m.session_id
      LEFT JOIN locations lo ON lo.id = s.location_id
     WHERE m.deleted_at IS NULL AND m.ended_at IS NOT NULL
       AND COALESCE(s.is_remote, false) = false
       AND COALESCE(lo.is_test_location, false) = false
       AND (${key} = 0 OR m.city_id = ${key})
     ORDER BY m.created_at DESC
     LIMIT ${COMPANION_DEFAULTS.windowMatches}
  `));
  const matchIds = last.map(r => Number(r.id)).filter(Number.isInteger);
  const sessionIds = [...new Set(last.map(r => Number(r.session_id)).filter(Number.isInteger))];
  if (!matchIds.length) return { appearances: [], arrivals: [] };
  const apps = rowsOf(await db.execute(sql.raw(`
    SELECT DISTINCT match_id, player_id FROM match_players
     WHERE player_id IS NOT NULL AND match_id IN (${matchIds.join(',')})`)));
  const arr = sessionIds.length ? rowsOf(await db.execute(sql.raw(`
    SELECT session_id, player_id, EXTRACT(EPOCH FROM MIN(joined_at)) * 1000 AS ms FROM session_players
     WHERE player_id IS NOT NULL AND joined_at IS NOT NULL AND session_id IN (${sessionIds.join(',')})
     GROUP BY session_id, player_id`))) : [];
  const v: History = {
    appearances: apps.map(r => ({ matchId: Number(r.match_id), playerId: Number(r.player_id) })),
    arrivals: arr.map(r => ({ sessionId: Number(r.session_id), playerId: Number(r.player_id), atMs: Number(r.ms) })),
  };
  histCache.set(key, { v, at: Date.now() });
  return v;
}

/** أزواج «لا يُفصلان» السارية (عالميّة أو لهذه الفعاليّة) */
async function togetherPairs(activityId: number | null): Promise<Array<[string, string]>> {
  const db = getDB(); if (!db) return [];
  const res = await db.execute(sql`
    SELECT person_a, person_b FROM seat_pair_rules
     WHERE kind = 'together' AND (expires_at IS NULL OR expires_at > NOW())
       AND (scope = 'global' OR (scope = 'activity' AND activity_id = ${activityId ?? -1}))
  `);
  return rowsOf(res).map(r => [String(r.person_a), String(r.person_b)] as [string, string]);
}

/** الحسابات التي لم تلعب بعد، مع وقت إنشائها */
async function newAccountsAmong(ids: number[]): Promise<Array<{ playerId: number; createdAtMs: number }>> {
  const db = getDB(); if (!db || !ids.length) return [];
  const res = await db.execute(sql.raw(`
    SELECT id, EXTRACT(EPOCH FROM created_at) * 1000 AS ms FROM players
     WHERE id IN (${ids.join(',')}) AND COALESCE(lifetime_matches, 0) = 0 AND created_at IS NOT NULL
  `));
  return rowsOf(res).map(r => ({ playerId: Number(r.id), createdAtMs: Number(r.ms) }));
}

/**
 * فهرس الأصحاب لغرفة: الحاضرون والمتوقَّعون معاً في `people`.
 * لا يرمي — فهرسٌ فارغ عند أيّ فشل.
 */
export async function loadCompanionIndex(
  scope: { activityId?: number | null; cityId?: number | null },
  people: Array<{ playerId?: number | null }>,
): Promise<CompanionIndex> {
  try {
    const ids = [...new Set(people.map(p => Number(p.playerId)).filter(x => Number.isInteger(x) && x > 0))];
    const [hist, together, newAccounts] = await Promise.all([
      recentHistory(scope.cityId ?? null).catch((): History => ({ appearances: [], arrivals: [] })),
      togetherPairs(scope.activityId ?? null).catch(() => []),
      newAccountsAmong(ids).catch(() => []),
    ]);
    return buildCompanionIndex({ ...hist, together, newAccounts });
  } catch (e: any) {
    console.warn('⚠️ companions: index skipped:', e.message);
    return emptyCompanionIndex();
  }
}

/**
 * من حجز ولم يصل بعد — يُحسب حسابُه حتّى تبدأ أوّل لعبة في الجلسة، ثمّ لا.
 * يُرجع ذوي الحسابات وحدهم (من لا حساب له لا يُعرف له صاحب).
 */
export async function loadExpectedBookers(
  activityId: number | null | undefined, sessionId: number | null | undefined, presentKeys: Set<string>,
): Promise<PlayerSeatData[]> {
  const db = getDB();
  if (!db || !activityId) return [];
  try {
    if (sessionId) {
      const started = rowsOf(await db.execute(sql`SELECT 1 FROM matches WHERE session_id = ${sessionId} AND deleted_at IS NULL LIMIT 1`));
      if (started.length) return [];
    }
    const res = await db.execute(sql`
      WITH booked AS (
        SELECT player_id, phone FROM bookings
         WHERE activity_id = ${activityId} AND deleted_at IS NULL
        UNION ALL
        SELECT player_id, phone FROM reservations
         WHERE activity_id = ${activityId} AND deleted_at IS NULL AND cancelled_at IS NULL
           AND declined_at IS NULL AND status IN ('confirmed', 'paid_all')
      )
      SELECT DISTINCT ON (p.id) p.id, p.name, p.phone, p.gender, p.lifetime_matches, p.rank_rr, p.rank_tier, p.gender_constraint
        FROM booked b
        JOIN players p ON p.deleted_at IS NULL AND p.merged_into_id IS NULL AND (
             p.id = b.player_id
          OR (b.player_id IS NULL AND length(regexp_replace(COALESCE(b.phone, ''), '\\D', '', 'g')) >= 9
              AND right(regexp_replace(p.phone, '\\D', '', 'g'), 9) = right(regexp_replace(b.phone, '\\D', '', 'g'), 9)))
    `);
    const out: PlayerSeatData[] = [];
    for (const r of rowsOf(res)) {
      const d: PlayerSeatData = {
        playerId: Number(r.id), phone: normalizeSeatPhone(r.phone), name: r.name || '',
        gender: r.gender || 'MALE', totalMatches: Number(r.lifetime_matches) || 0,
        activityCount: Math.floor((Number(r.lifetime_matches) || 0) / 3),
        rankRR: Number(r.rank_rr) || 0, rankTier: r.rank_tier || 'INFORMANT',
        genderConstraint: r.gender_constraint || 'NONE',
      };
      if (!presentKeys.has(personKey(d))) out.push(d);
    }
    return out;
  } catch (e: any) {
    console.warn('⚠️ companions: expected bookers skipped:', e.message);
    return [];
  }
}

/** كرسيّ اللاعب الأخير في هذه الجلسة (للعائد) */
export async function previousSeatFor(sessionId: number | null | undefined, playerId: number | null | undefined): Promise<number | undefined> {
  const db = getDB();
  if (!db || !sessionId || !playerId) return undefined;
  try {
    const [r] = rowsOf(await db.execute(sql`
      SELECT physical_id FROM session_players
       WHERE session_id = ${sessionId} AND player_id = ${playerId} AND physical_id IS NOT NULL
       ORDER BY joined_at DESC NULLS LAST, id DESC LIMIT 1
    `));
    const s = Number(r?.physical_id);
    return Number.isInteger(s) && s > 0 ? s : undefined;
  } catch { return undefined; }
}

/** سجلّ كلّ تعيين — بلا انتظار ولا رمي */
export function logSeatAssignment(row: {
  activityId?: number | null; sessionId?: number | null; roomId?: string | null;
  playerId?: number | null; name?: string | null; seat: number; path: string;
  touching?: number; violations?: string[] | null;
}): void {
  const db = getDB(); if (!db) return;
  db.execute(sql`
    INSERT INTO seat_assignment_log (activity_id, session_id, room_id, player_id, name, seat, path, touching, violations)
    VALUES (${row.activityId ?? null}, ${row.sessionId ?? null}, ${row.roomId ?? null}, ${row.playerId ?? null},
            ${(row.name || '').slice(0, 255)}, ${row.seat}, ${row.path.slice(0, 20)}, ${row.touching ?? 0},
            ${row.violations?.length ? JSON.stringify(row.violations) : null}::jsonb)
  `).catch((e: any) => console.warn('⚠️ seat_assignment_log:', e.message));
}

/** الأصحاب المتلاصقون الآن في الغرفة (لوحة الليدر) */
export async function companionIssuesFor(state: any, index?: CompanionIndex): Promise<Array<{ a: number; b: number; kind: CompanionKind; aName: string; bName: string }>> {
  try {
    const seated = (state?.players || []).filter((p: any) => Number(p.physicalId) > 0);
    const idx = index || await loadCompanionIndex({ activityId: state.activityId, cityId: state.cityId }, seated);
    const bySeat = new Map<number, any>(seated.map((p: any) => [Number(p.physicalId), { playerId: p.playerId ?? null, phone: p.phone, name: p.name }]));
    return companionTouches(idx, bySeat, state.config?.maxPlayers || 0, state.pinnedSeats || [])
      .map(t => ({ ...t, aName: bySeat.get(t.a)?.name || '', bName: bySeat.get(t.b)?.name || '' }));
  } catch { return []; }
}

/** صفحة المالك: الدائمون واللصيقون في المدينة، وأزواج «لا يُفصلان»، وحالة المفتاح */
export async function companionsOverview(cityId?: number | null) {
  const db = getDB();
  if (!db) return null;
  let city = Number(cityId) || 0;
  if (!city) {
    const [r] = rowsOf(await db.execute(sql`SELECT city_id FROM matches WHERE deleted_at IS NULL AND ended_at IS NOT NULL AND city_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`));
    city = Number(r?.city_id) || 0;
  }
  const idx = buildCompanionIndex(await recentHistory(city || null));
  const ids = [...(idx.apps?.keys() || [])].map(k => Number(k.slice(1))).filter(Number.isInteger);
  const names = new Map<number, string>();
  if (ids.length) for (const r of rowsOf(await db.execute(sql.raw(`SELECT id, name FROM players WHERE id IN (${ids.join(',')})`)))) names.set(Number(r.id), r.name || '');
  const nameOf = (k: string) => names.get(Number(k.slice(1))) || k;
  const regulars = [...idx.regulars]
    .map(k => ({ playerId: Number(k.slice(1)), name: nameOf(k), apps: idx.apps?.get(k) || 0 }))
    .sort((a, b) => b.apps - a.apps);
  const close = [...idx.close].map(pk => { const [a, b] = pk.split('|'); return { aId: Number(a.slice(1)), bId: Number(b.slice(1)), aName: nameOf(a), bName: nameOf(b) }; });
  const together = rowsOf(await db.execute(sql`
    SELECT id, person_a, person_b, name_a, name_b, scope, created_at FROM seat_pair_rules
     WHERE kind = 'together' AND (expires_at IS NULL OR expires_at > NOW()) ORDER BY created_at DESC
  `)).map(r => ({ id: Number(r.id), a: String(r.person_a), b: String(r.person_b), aName: r.name_a || r.person_a, bName: r.name_b || r.person_b }));
  const cities = rowsOf(await db.execute(sql`SELECT id, name FROM cities ORDER BY id`)).map(r => ({ id: Number(r.id), name: r.name }));
  const { readVenueFlag } = await import('./venue-flags.js');
  const flag = await readVenueFlag(COMPANIONS_FLAG);
  const locs = flag.locations.length
    ? rowsOf(await db.execute(sql.raw(`SELECT id, name FROM locations WHERE id IN (${flag.locations.join(',')})`))).map(r => ({ id: Number(r.id), name: r.name }))
    : [];
  return { cityId: city || null, cities, window: COMPANION_DEFAULTS.windowMatches, minApps: COMPANION_DEFAULTS.regularMinApps,
    flag: { enabled: flag.enabled, locations: locs }, regulars, close, together };
}
