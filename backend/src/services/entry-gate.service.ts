// ══════════════════════════════════════════════════════
// 🎟️ بوّابة الدخول لكلّ الألعاب (قرار المالك 2026-12-02)
// ──────────────────────────────────────────────────────
// ممنوع أيّ حدا يدخل أيّ لعبة (مافيا أو بنجو) إلّا إذا إله حجز على الفعاليّة اللي انفتحت فيها اللعبة.
// • الحجز: صفّ في bookings، أو حجز في reservations مش ملغي ومش بقائمة الانتظار («بانتظار التأكيد» بيدخل).
//   بحسابه، أو برقمه إذا الصفّ بلا حساب (hasBookingOn).
// • الحجز ممكن بأيّ وقت حتّى بعد بدء اللعبة، ولا سقف — فما في استثناء: لا رمز، ولا إضافة من الليدر بلا حجز.
// • لعبة بلا فعاليّة = لعبة تجربة: لحسابات الاختبار (players.is_test_account) وحدها.
// • الموقع (سياج الفعاليّة والإعفاء الشخصيّ) بوّابة ثانية بعد الحجز، بنفس gateCheck تبع المافيا.
// ══════════════════════════════════════════════════════
import { sql } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { hasBookingOn, isTestAccount } from './bingo.service.js';

// شكل واحد (المشروع بلا strictNullChecks، فالاتّحاد ما بيتضيّق)
export type GateResult = { ok: boolean; code: '' | 'BOOKING_REQUIRED' | 'TEST_ROOM_ONLY'; message: string };
const PASS: GateResult = { ok: true, code: '', message: '' };

const rows = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const MSG_BOOK = 'ما إلك حجز على هاي الليلة. احجز من التطبيق أو من بوت الواتساب (حتّى لو اللعبة بلّشت)، وبعدها ادخل.';
const MSG_TEST = 'هاي لعبة تجربة: بتدخلها حسابات الاختبار بس.';

// 🧪 فحوص السوكِت بلا قاعدة بيانات (test-*-socket.ts) بتركّب قرارها هون — ما في مفتاح بيئة ولا تجاوز بالإنتاج
let testOverride: null | { activity?: (aid: number | null, pid: number) => Promise<GateResult>; phone?: (aid: number | null, phone: string) => Promise<GateResult> } = null;
export function setEntryGateForTests(o: typeof testOverride) { testOverride = o; }
export const GATE_PASS = PASS;

/** نوع الفعاليّة: مافيا أو بنجو */
export async function activityKind(activityId: number | null | undefined): Promise<'mafia' | 'bingo' | null> {
  const aid = Number(activityId); if (!Number.isInteger(aid) || aid <= 0) return null;
  const db = getDB(); if (!db) return null;
  try {
    const [r] = rows(await db.execute(sql`SELECT COALESCE(game_kind, 'mafia') AS k FROM activities WHERE id = ${aid}`));
    return r ? (r.k === 'bingo' ? 'bingo' : 'mafia') : null;
  } catch { return null; }
}

/** لاعب بحسابه: بيدخل لعبة هالفعاليّة؟ */
export async function canEnterActivity(activityId: number | null | undefined, playerId: number): Promise<GateResult> {
  if (testOverride?.activity) return testOverride.activity(Number(activityId) || null, playerId);
  const aid = Number(activityId);
  if (!Number.isInteger(aid) || aid <= 0) {
    return (await isTestAccount(playerId)) ? PASS : { ok: false, code: 'TEST_ROOM_ONLY', message: MSG_TEST };
  }
  return (await hasBookingOn(aid, playerId)) ? PASS : { ok: false, code: 'BOOKING_REQUIRED', message: MSG_BOOK };
}

/** الليدر بيضيف لاعب برقمه: لازم يكون حاجز (بصفّ برقمه، أو بحساب هالرقم) */
export async function canEnterByPhone(activityId: number | null | undefined, phone: string | null | undefined): Promise<GateResult> {
  if (testOverride?.phone) return testOverride.phone(Number(activityId) || null, String(phone || ''));
  const digits = String(phone || '').replace(/\D/g, '');
  const tail = digits.slice(-9);
  const db = getDB(); if (!db) return { ok: false, code: 'BOOKING_REQUIRED', message: 'قاعدة البيانات مش متاحة' };
  const t = (c: any) => sql`right(regexp_replace(COALESCE(${c}, ''), '[^0-9]', '', 'g'), 9)`;
  const acc = tail.length === 9
    ? rows(await db.execute(sql`SELECT id FROM players WHERE deleted_at IS NULL AND ${t(sql`phone`)} = ${tail} ORDER BY id LIMIT 3`)).map(r => Number(r.id))
    : [];
  const aid = Number(activityId);
  if (!Number.isInteger(aid) || aid <= 0) {
    for (const id of acc) if (await isTestAccount(id)) return PASS;
    return { ok: false, code: 'TEST_ROOM_ONLY', message: MSG_TEST };
  }
  if (tail.length === 9) {
    const [r] = rows(await db.execute(sql`
      SELECT 1 AS ok FROM bookings b WHERE b.activity_id = ${aid} AND b.deleted_at IS NULL AND ${t(sql`b.phone`)} = ${tail}
      UNION ALL
      SELECT 1 FROM reservations r WHERE r.activity_id = ${aid} AND r.deleted_at IS NULL AND r.status NOT IN ('cancelled', 'waitlist') AND ${t(sql`r.phone`)} = ${tail}
      LIMIT 1`));
    if (r) return PASS;
  }
  for (const id of acc) if (await hasBookingOn(aid, id)) return PASS;
  return { ok: false, code: 'BOOKING_REQUIRED', message: 'ما إله حجز على هاي الليلة. لازم يحجز من التطبيق أو من بوت الواتساب أوّل.' };
}
