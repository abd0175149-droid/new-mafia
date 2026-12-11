// 🔐 فحص حساب «فعالية خاصة» (middleware/room-only.ts) — بلا قاعدة بيانات
// التشغيل داخل الحاوية: docker compose exec -T -w /app backend npx tsx test-room-only.ts
import jwt from 'jsonwebtoken';
import { env } from './src/config/env.js';
import { hasRoomOnlyPerm, isRoomOnlyStaff, roomOnlyRestGuard, roomOnlySocketGuard } from './src/middleware/room-only.js';

let pass = 0, fail = 0;
const check = (ok: boolean, label: string) => { if (ok) { pass++; console.log('✅', label); } else { fail++; console.log('❌', label); } };

const tok = (p: any) => jwt.sign({ id: 999001, username: 't', role: 'leader', displayName: 'T', ...p }, env.JWT_SECRET, { expiresIn: '5m' });
const ROOM = tok({ roomOnly: true });
const NORMAL = tok({});

function call(method: string, path: string, token: string | null, body: any = {}): Promise<number> {
  return new Promise(resolve => {
    const req: any = { method, baseUrl: '/api', path: path.replace(/^\/api/, ''), headers: token ? { authorization: `Bearer ${token}` } : {}, body };
    const res: any = { status(c: number) { return { json: () => resolve(c) }; } };
    void roomOnlyRestGuard(req, res, () => resolve(200));
  });
}
function emit(socket: any, event: string, arg: any): Promise<string> {
  return new Promise(resolve => {
    roomOnlySocketGuard(socket)([event, arg], (err?: Error) => resolve(err ? 'DENY' : 'PASS'));
  });
}

(async () => {
  // ── الصلاحيّة ──
  check(hasRoomOnlyPerm(['activities', 'room_only']), 'مصفوفة فيها room_only');
  check(hasRoomOnlyPerm('["room_only"]'), 'نصّ JSON فيه room_only');
  check(!hasRoomOnlyPerm(['activities', 'bookings']), 'ليدر عادي ليس محصوراً');
  check(!hasRoomOnlyPerm(null), 'صلاحيّات فارغة لا تُسقط');
  check(isRoomOnlyStaff({ id: 1, roomOnly: true }), 'الختم في الرمز يكفي');
  check(!isRoomOnlyStaff({ id: 999002 }), 'بلا ختم ولا قائمة: غير محصور');

  // ── REST ──
  check(await call('GET', '/api/activities', NORMAL) === 200, 'ليدر عادي: المسارات لا تُمسّ');
  check(await call('GET', '/api/activities', null) === 200, 'بلا رمز: الحارس لا يتدخّل (المسار يقرّر)');
  check(await call('GET', '/api/activities', ROOM) === 403, 'محصور: الأنشطة 403');
  check(await call('GET', '/api/reservations/attendance/5', ROOM) === 403, 'محصور: حضور الليلة 403');
  check(await call('GET', '/api/players', ROOM) === 403, 'محصور: اللاعبون 403');
  check(await call('GET', '/api/dashboard/summary', ROOM) === 403, 'محصور: الداشبورد 403');
  check(await call('PUT', '/api/staff/me', ROOM) === 403, 'محصور: تعديل الموظّفين 403');
  check(await call('GET', '/api/leader/verify', ROOM) === 200, 'محصور: التحقّق من الدخول مسموح');
  check(await call('GET', '/api/leader-ui', ROOM) === 200, 'محصور: إعداد واجهة الليدر مسموح');
  check(await call('GET', '/api/game/leader-rooms', ROOM) === 200, 'محصور: قائمة غرفه مسموحة (تُصفّى في المسار)');
  check(await call('GET', '/api/leader/state/room_not_his', ROOM) === 403, 'محصور: حالة غرفة ليست له 403');
  check(await call('POST', '/api/leader/force-add-player', ROOM, { roomId: 'room_not_his' }) === 403, 'محصور: إضافة لاعب لغرفة غيره 403');
  check(await call('GET', '/api/leader/session-matches/1', ROOM) === 403, 'محصور: ألعاب جلسة ليست له 403');
  check(await call('GET', '/api/leader/match/1/points', ROOM) === 403, 'محصور: نقاط المباريات 403');

  // ── السوكِت ──
  const sock = (roomOnly: boolean) => ({ data: { authStaff: { id: 999001, role: 'leader', username: 't', roomOnly } } });
  const s = sock(true);
  check(await emit(sock(false), 'room:kick-player', { roomId: 'x' }) === 'PASS', 'سوكِت ليدر عادي لا يُمسّ');
  check(await emit(s, 'activity:subscribe', { activityId: 5 }) === 'DENY', 'محصور: نبض الليلة مرفوض');
  check(await emit(s, 'venue:join', {}) === 'DENY', 'محصور: غرف الأماكن مرفوضة');
  check(await emit(s, 'room:create-remote', {}) === 'DENY', 'محصور: الغرف البعيدة مرفوضة');
  check(await emit(s, 'room:create', { gameName: 'x', activityId: 5 }) === 'PASS', 'محصور: إنشاء غرفة يمرّ (والمعالج يُسقط النشاط)');
  check(await emit(s, 'room:rejoin-leader', { roomId: 'room_not_his' }) === 'DENY', 'محصور: دخول غرفة غيره مرفوض');
  check(await emit(s, 'room:kick-player', { roomId: 'room_not_his', physicalId: 1 }) === 'DENY', 'محصور: طرد من غرفة غيره مرفوض');
  check(await emit(s, 'geofence:map', { roomId: 'room_not_his' }) === 'DENY', 'محصور: خريطة حضور غرفة غيره مرفوضة');
  check(await emit(s, 'leader:get-game-defaults', {}) === 'PASS', 'محصور: إعداداته الافتراضيّة تمرّ');
  (s.data as any).ownedRooms = new Set(['room_his']);
  check(await emit(s, 'room:kick-player', { roomId: 'room_his', physicalId: 1 }) === 'PASS', 'محصور: غرفته تمرّ');
  check(await emit(s, 'room:kick-player', { roomId: 'room_his', sessionId: 9 }) === 'DENY', 'محصور: حدث يحمل جلسة مرفوض حتّى في غرفته');

  console.log(`\n${pass} ناجح · ${fail} فاشل`);
  process.exit(fail ? 1 : 0);
})();
