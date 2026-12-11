// ══════════════════════════════════════════════════════
// 📏 قياس «الأصحاب المتلاصقون» في المباريات الفعليّة — قراءة فقط
// ══════════════════════════════════════════════════════
// لكلّ مباراة من آخر N في المدينة: كم زوجاً من الأصحاب (بفهرس اليوم) جلسوا متلاصقين.
// خطّ الأساس قبل تشغيل المفتاح، ثمّ المقارنة بعده.
// وإن أُعطي --session=ID: ملخّص seat_assignment_log لتلك الجلسة (أيّ مسارٍ أجلس مَن).
//
// تشغيل (داخل الحاوية): npx tsx src/scripts/measure-seat-companions.ts [--matches=20] [--city=1] [--session=ID]
// ══════════════════════════════════════════════════════

import { connectDB, getDB } from '../config/db.js';
import { sql } from 'drizzle-orm';
import { buildCompanionIndex, companionTouches, COMPANION_DEFAULTS } from '../game/seating/companions.js';

const arg = (k: string) => process.argv.find(a => a.startsWith(`--${k}=`))?.split('=')[1];
const rowsOf = (r: any): any[] => r?.rows ?? r ?? [];

async function main() {
  await connectDB();
  const db = getDB()!;
  const n = Number(arg('matches')) || 20;
  let city = Number(arg('city')) || 0;
  if (!city) city = Number(rowsOf(await db.execute(sql`SELECT city_id FROM matches WHERE deleted_at IS NULL AND ended_at IS NOT NULL AND city_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`))[0]?.city_id) || 0;

  const lastSql = sql`
    SELECT m.id, m.session_id, m.created_at, COALESCE(NULLIF(m.max_players, 0), m.player_count) AS max_players
      FROM matches m JOIN sessions s ON s.id = m.session_id
      LEFT JOIN locations lo ON lo.id = s.location_id
     WHERE m.deleted_at IS NULL AND m.ended_at IS NOT NULL
       AND COALESCE(s.is_remote, false) = false AND COALESCE(lo.is_test_location, false) = false
       AND (${city} = 0 OR m.city_id = ${city})
     ORDER BY m.created_at DESC`;
  const window = rowsOf(await db.execute(sql`${lastSql} LIMIT ${COMPANION_DEFAULTS.windowMatches}`));
  const apps = rowsOf(await db.execute(sql.raw(`SELECT DISTINCT match_id, player_id FROM match_players WHERE player_id IS NOT NULL AND match_id IN (${window.map(r => Number(r.id)).join(',') || 0})`)));
  const together = rowsOf(await db.execute(sql`SELECT person_a, person_b FROM seat_pair_rules WHERE kind = 'together' AND (expires_at IS NULL OR expires_at > NOW())`))
    .map(r => [String(r.person_a), String(r.person_b)] as [string, string]);
  const idx = buildCompanionIndex({ appearances: apps.map(r => ({ matchId: Number(r.match_id), playerId: Number(r.player_id) })), together });
  console.log(`🏙️ مدينة ${city || 'الكلّ'} · دائمون ${idx.regulars.size} · لصيقان ${idx.close.size} · لا يُفصلان ${idx.together.size}`);

  const recent = rowsOf(await db.execute(sql`${lastSql} LIMIT ${n}`));
  let total = 0, withTouch = 0;
  const byKind: Record<string, number> = {};
  console.log('\nالمباراة       التاريخ (عمّان)      لاعبون  متلاصقون');
  for (const m of recent.reverse()) {
    const seats = rowsOf(await db.execute(sql`SELECT physical_id, player_id FROM match_players WHERE match_id = ${m.id} AND physical_id IS NOT NULL`));
    const bySeat = new Map<number, any>(seats.map(r => [Number(r.physical_id), { playerId: r.player_id ? Number(r.player_id) : null, phone: '', name: '' }]));
    const t = companionTouches(idx, bySeat, Number(m.max_players) || bySeat.size);
    total += t.length; if (t.length) withTouch++;
    for (const x of t) byKind[x.kind] = (byKind[x.kind] || 0) + 1;
    const at = new Date(new Date(m.created_at).getTime() + 3 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
    console.log(`#${String(m.id).padEnd(8)} ${at}   ${String(bySeat.size).padStart(3)}   ${String(t.length).padStart(3)}  ${t.map(x => `${x.a}-${x.b}`).join(' ')}`);
  }
  console.log(`\n📊 ${recent.length} مباراة · ${withTouch} فيها تلاصق · مجموع ${total} · ${JSON.stringify(byKind)}`);

  const session = Number(arg('session'));
  if (session) {
    const log = rowsOf(await db.execute(sql`
      SELECT path, COUNT(*) AS n, SUM(touching) AS touching FROM seat_assignment_log WHERE session_id = ${session} GROUP BY path ORDER BY n DESC`));
    console.log(`\n🧾 سجلّ الجلسة ${session}:`);
    for (const r of log) console.log(`  ${String(r.path).padEnd(20)} ${r.n} إجلاساً · ${r.touching} تلاصقاً`);
  }
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
