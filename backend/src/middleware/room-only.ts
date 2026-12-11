// ══════════════════════════════════════════════════════
// 🔐 حساب «فعالية خاصة» — ليدرٌ يدير غرفه وحده (طلب المالك 2026-12-11)
// ──────────────────────────────────────────────────────
// موظّفٌ دوره leader وفي صلاحيّاته 'room_only':
//   • لا داشبورد: رمزه لا يفتح أيّ مسارٍ في /api إلّا ما تحتاجه واجهة الليدر لغرفته.
//   • لا غرفة غير غرفه: كلّ حدث سوكِت يحمل roomId يُقبل فقط إن كان هو منشئ الغرفة
//     (state.createdByStaffId)، وكلّ حدثٍ يحمل فعاليّةً أو مكاناً أو جلسةً يُرفض.
//   • غرفته خاصّة: بلا فعاليّة ولا مكان (لا تُحتسب لرتبة ولا تلمس حجزاً أو فاتورة)،
//     ولا تظهر في قوائم الغرف العامّة؛ الدخول إليها بكودها فقط.
//
// 🔴 الحكم من مصدرين معاً: ختمُ roomOnly داخل الرمز (يُوضع عند كلّ تسجيل دخول)،
//    وقائمةٌ في الذاكرة من قاعدة البيانات تُنعش كلّ ٣٠ ثانية — فرمزٌ يصدر من بابٍ
//    نسي الختم يبقى محصوراً. الخطأ في جانب الحصر لا في جانب الفتح.
// ══════════════════════════════════════════════════════
import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { isStaffTokenRevoked } from './token-revocation.js';

export const ROOM_ONLY_PERM = 'room_only';
export const PRIVATE_EVENT_NAME = 'فعالية خاصة';
const MSG = 'هذا الحساب لإدارة غرفته فقط';

/** صلاحيّات الموظّف (jsonb) فيها room_only؟ */
export function hasRoomOnlyPerm(perms: unknown): boolean {
  let p: any = perms;
  if (typeof p === 'string') { try { p = JSON.parse(p); } catch { return false; } }
  return Array.isArray(p) && p.includes(ROOM_ONLY_PERM);
}

let roomOnlyIds = new Set<number>();
let timer: NodeJS.Timeout | null = null;
let lastError = 0;

export async function reloadRoomOnlyStaff(): Promise<void> {
  try {
    const { getDB } = await import('../config/db.js');
    const db = getDB();
    if (!db) return;
    const res: any = await db.execute(sql`SELECT id FROM staff WHERE permissions @> ${JSON.stringify([ROOM_ONLY_PERM])}::jsonb`);
    const rows: any[] = res.rows || res || [];
    roomOnlyIds = new Set(rows.map(r => Number(r.id)));
  } catch (e: any) {
    // لا نُفرغ القائمة عند الفشل: إفراغها يعني فتح الداشبورد لحسابٍ محصور
    if (Date.now() - lastError > 60_000) { lastError = Date.now(); console.warn('⚠️ [room-only] تعذّر تحميل القائمة:', e?.message); }
  }
}

export function startRoomOnlyWatcher(everyMs = 30_000): void {
  if (timer) return;
  void reloadRoomOnlyStaff();
  timer = setInterval(() => void reloadRoomOnlyStaff(), everyMs);
  timer.unref?.();
}

/** حمولة رمز موظّف ⇒ هل هو محصورٌ بغرفه؟ (متزامنة) */
export function isRoomOnlyStaff(dec: { id?: number; roomOnly?: boolean } | null | undefined): boolean {
  if (!dec) return false;
  if (dec.roomOnly === true) return true;
  return dec.id != null && roomOnlyIds.has(Number(dec.id));
}

/** هل هذا الموظّف منشئ الغرفة؟ (من حالة Redis — المصدر الوحيد للحقيقة) */
export async function staffOwnsRoom(staffId: number, roomId: unknown): Promise<boolean> {
  if (typeof roomId !== 'string' || !roomId) return false;
  try {
    const { getRoom } = await import('../game/state.js');
    const st: any = await getRoom(roomId);
    return !!st && Number(st.createdByStaffId) === Number(staffId);
  } catch { return false; }
}

export async function staffOwnsSession(staffId: number, sessionId: unknown): Promise<boolean> {
  const sid = Number(sessionId);
  if (!Number.isInteger(sid) || sid <= 0) return false;
  try {
    const { getDB } = await import('../config/db.js');
    const db = getDB(); if (!db) return false;
    const res: any = await db.execute(sql`SELECT 1 AS ok FROM sessions WHERE id = ${sid} AND created_by = ${Number(staffId)} LIMIT 1`);
    return ((res.rows || res || []) as any[]).length > 0;
  } catch { return false; }
}

/** حمولة رمز الموظّف من الطلب إن وُجدت وصحّت (وإلّا null) */
export function staffPayloadFromRequest(req: Request): any | null {
  const h = req.headers.authorization;
  const token = h && h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return null;
  try {
    const dec: any = jwt.verify(token, env.JWT_SECRET);
    if (isStaffTokenRevoked(dec)) return null;
    return dec && dec.role ? dec : null;
  } catch { return null; }
}

// ── المسموح لرمزٍ محصور (كلّ ما عداه 403) ──
// own: فحص الملكيّة — 'room' من المسار/الجسم، أو 'session'.
// المقطع الرابع من المسار الكامل: /api/leader/<x>/<المعرّف>
const seg4 = (path: string) => { try { return decodeURIComponent(path.split('/')[4] || ''); } catch { return ''; } };
type Rule = { m: string; re: RegExp; own?: (req: Request, path: string, staffId: number) => Promise<boolean> };
const RULES: Rule[] = [
  { m: 'GET', re: /^\/api\/leader\/verify\/?$/ },
  { m: 'GET', re: /^\/api\/leader\/state\/([^/]+)\/?$/, own: (_q, p, id) => staffOwnsRoom(id, seg4(p)) },
  { m: 'GET', re: /^\/api\/leader\/manual-players\/([^/]+)\/?$/, own: (_q, p, id) => staffOwnsRoom(id, seg4(p)) },
  { m: 'POST', re: /^\/api\/leader\/force-add-player\/?$/, own: (q, _p, id) => staffOwnsRoom(id, (q.body as any)?.roomId) },
  { m: 'GET', re: /^\/api\/leader\/session-matches\/(\d+)\/?$/, own: (_q, p, id) => staffOwnsSession(id, seg4(p)) },
  { m: 'GET', re: /^\/api\/leader-ui\/?$/ },
  { m: 'GET', re: /^\/api\/auth\/me\/?$/ },
  // مساراتٌ عامّة أصلاً (بلا مصادقة) تستعملها واجهة الليدر
  { m: 'GET', re: /^\/api\/game\// },
  { m: 'GET', re: /^\/api\/game-config\/roles-guide/ },
  { m: 'GET', re: /^\/api\/sounds\/active-map/ },
  { m: 'GET', re: /^\/api\/seasons\/public\// },
  { m: 'GET', re: /^\/api\/prophecy\/week/ },
  { m: 'POST', re: /^\/api\/player\/(lookup|register)\/?$/ },
  { m: 'POST', re: /^\/api\/game\/verify-pin(-by-code)?\/?$/ },
];

/** وسيطٌ على /api: لا يمسّ أيّ طلبٍ إلّا ما يحمل رمز حسابٍ محصور */
export async function roomOnlyRestGuard(req: Request, res: Response, next: NextFunction): Promise<void> {
  const dec = staffPayloadFromRequest(req);
  if (!dec || !isRoomOnlyStaff(dec)) { next(); return; }
  const path = (req.baseUrl || '') + req.path;
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  if (method === 'OPTIONS') { next(); return; }
  const rule = RULES.find(r => r.m === method && r.re.test(path));
  if (!rule) { res.status(403).json({ error: MSG, code: 'ROOM_ONLY' }); return; }
  if (rule.own && !(await rule.own(req, path, Number(dec.id)))) { res.status(403).json({ error: MSG, code: 'ROOM_ONLY' }); return; }
  next();
}

// ── حارس السوكِت ──
const DENY_EVENT = /^(activity:|venue:|bingo|wa:|room:create-remote$|room:invite-player$)/;

/** يُركَّب بـ socket.use — لا يعمل إلّا على مقبس حسابٍ محصور */
export function roomOnlySocketGuard(socket: any) {
  return (packet: any[], next: (err?: Error) => void) => {
    const st = socket.data?.authStaff;
    if (!st?.roomOnly) return next();
    const event = String(packet?.[0] || '');
    const arg: any = packet?.[1];
    const deny = () => next(new Error('forbidden: room-only staff'));
    if (DENY_EVENT.test(event)) return deny();
    if (arg && typeof arg === 'object') {
      // فعاليّة/مكان/جلسة: غرفته بلا شيءٍ منها — room:create يتجاهلها بنفسه
      if (event !== 'room:create' && (arg.activityId != null || arg.locationId != null || arg.sessionId != null)) return deny();
      if (arg.roomId != null) {
        const rid = String(arg.roomId);
        const owned: Set<string> = socket.data.ownedRooms || (socket.data.ownedRooms = new Set<string>());
        if (owned.has(rid)) return next();
        staffOwnsRoom(Number(st.id), rid).then(ok => {
          if (!ok) return deny();
          owned.add(rid);
          next();
        }).catch(() => deny());
        return;
      }
    }
    next();
  };
}
