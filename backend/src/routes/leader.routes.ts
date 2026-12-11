// ══════════════════════════════════════════════════════
// 🕹️ مسارات القائد — Leader Routes (Unified Auth)
// تستخدم JWT الموحد بدل نظام التوكنات المنفصل
// ══════════════════════════════════════════════════════

import { Router, type Request, type Response, type NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { getRoom, addPlayer, updatePlayer } from '../game/state.js';
import { activeRooms } from '../sockets/lobby.socket.js';
import { addPlayerToSession } from '../services/session.service.js';
import { createPlayer, findPlayerByPhone } from '../services/player.service.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { isRoomOnlyStaff } from '../middleware/room-only.js';

const router = Router();

// ── Helper: فك JWT ──
function verifyJWT(token: string): { valid: boolean; payload?: any } {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    return { valid: true, payload };
  } catch {
    return { valid: false };
  }
}

// ── Middleware: requireLeader ──
export function requireLeader(req: Request, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) {
    return res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
  }

  const result = verifyJWT(token);
  if (!result.valid) {
    return res.status(401).json({ error: 'توكن غير صالح' });
  }

  // فقط admin أو leader أو manager يمكنهم الوصول
  const role = result.payload.role;
  if (!['admin', 'leader', 'manager'].includes(role)) {
    return res.status(403).json({ error: 'غير مصرح' });
  }

  (req as any).leader = result.payload;
  next();
}

// ── POST /api/leader/login ──
// يقبل نفس بيانات الإدارة ويرجع JWT
router.post('/login', rateLimit({ windowMs: 15 * 60 * 1000, max: 60, keyPrefix: 'staff-login', identity: (req) => req.body?.username, identityMax: 8 }), async (req: Request, res: Response) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ success: false, error: 'اسم المستخدم وكلمة المرور مطلوبان' });
  }

  try {
    // نستدعي نفس منطق الـ auth العادي
    const { getDB } = await import('../config/db.js');
    const { staff } = await import('../schemas/admin.schema.js');
    const { eq } = await import('drizzle-orm');
    const { verifyPassword, generateToken } = await import('../middleware/auth.js');

    const db = getDB();
    if (!db) return res.status(503).json({ success: false, error: 'قاعدة البيانات غير متوفرة' });

    const users = await db.select().from(staff).where(eq(staff.username, username)).limit(1);
    const user = users[0];
    if (!user) {
      return res.status(401).json({ success: false, error: 'بيانات غير صحيحة' });
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      return res.status(401).json({ success: false, error: 'كلمة المرور غير صحيحة' });
    }

    const { hasRoomOnlyPerm } = await import('../middleware/room-only.js');
    const roomOnly = hasRoomOnlyPerm(user.permissions);
    const token = generateToken({
      id: user.id,
      username: user.username,
      role: user.role as any,
      displayName: user.displayName,
      ...(roomOnly ? { roomOnly: true } : {}),   // 🔐 حساب «فعالية خاصة»
    });

    res.json({
      success: true,
      token,
      displayName: user.displayName,
      username: user.username,
      roomOnly,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── GET /api/leader/verify ──
router.get('/verify', (req: Request, res: Response) => {
  const token = req.headers.authorization?.replace('Bearer ', '');

  if (!token) {
    return res.status(401).json({ valid: false, error: 'لا يوجد توكن' });
  }

  const result = verifyJWT(token);
  if (!result.valid) {
    return res.status(401).json({ valid: false, error: 'توكن غير صالح' });
  }

  res.json({
    valid: true,
    username: result.payload.username,
    displayName: result.payload.displayName,
    // 🔐 الواجهة تُخفي ما ليس لغرفته (الحصر الحقيقيّ في الخادم: room-only.ts)
    roomOnly: isRoomOnlyStaff(result.payload),
  });
});

// ── GET /api/leader/state/:roomId ──
router.get('/state/:roomId', requireLeader, async (req: Request, res: Response) => {
  try {
    const { roomId } = req.params;
    const state = await getRoom(roomId);

    if (!state) {
      return res.status(404).json({ success: false, error: 'Room not found' });
    }

    return res.json({ success: true, state });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ── POST /api/leader/force-add-player ──
router.post('/force-add-player', requireLeader, async (req: Request, res: Response) => {
  try {
    const { roomId, physicalId, name, phone, dob, gender, playerId, noPhoto } = req.body;

    if (!roomId || physicalId === undefined || !name) {
      return res.status(400).json({ success: false, error: 'بيانات غير مكتملة' });
    }

    // 🔒 حارس المرحلة — نظير المسار عبر السوكِت.
    // كان هذا المسار بلا حارس إطلاقاً: إضافةٌ أثناء لعبةٍ جارية تدفع «حيّاً بلا دور»
    // إلى state.players فيدخل التصويت والليل ومعادلة الفوز، والأسوأ أنّه لا يبثّ
    // game:state-sync فتتباعد حالة الليدر عن الشاشة.
    {
      const cur = await getRoom(roomId);
      if (cur && cur.phase !== 'LOBBY' && cur.phase !== 'ROLE_GENERATION') {
        return res.status(409).json({
          success: false,
          code: 'GAME_IN_PROGRESS',
          error: 'اللعبة جارية — استخدم «إجلاس متفرّج» من لوحة الوصول بدل الإضافة المباشرة',
        });
      }
    }

    // ── تسجيل اللاعب في جدول players الموحد (PostgreSQL) ──
    // هذا يضمن أن findPlayerByPhone سيجده عند دخوله من واجهة اللاعب
    let resolvedPlayerId = playerId || null;
    const realPhone = phone && phone !== '0700000000' ? phone : null;
    if (realPhone) {
      try {
        // إذا لم يكن مسجلاً بعد → أنشئ حساب
        const existing = await findPlayerByPhone(realPhone);
        if (existing) {
          resolvedPlayerId = existing.id;
          console.log(`[Leader] 🔗 Player found in DB: ${existing.name} (id=${existing.id})`);
        } else {
          const newPlayer = await createPlayer({
            phone: realPhone,
            name,
            gender: gender || 'MALE',
            dob: dob || undefined,
          });
          if (newPlayer) {
            resolvedPlayerId = newPlayer.id;
            console.log(`[Leader] ✅ New player created in DB: ${name} (id=${newPlayer.id})`);
          }
        }
      } catch (dbErr: any) {
        console.warn(`[Leader] ⚠️ DB player create skipped:`, dbErr.message);
      }
    }

    // 📸 زاوية بلا تصوير: جواب الليدر (سأله) أو جواب حسابه، وإلّا بلا تصوير (القرار ٢)
    const pz = await import('../services/photo-zone.service.js');
    const zoneCur = await getRoom(roomId);
    const zoneCtx = zoneCur ? await pz.zoneCtxFor(zoneCur).catch(() => null) : null;
    let addNoPhoto: boolean | undefined;
    if (zoneCtx) {
      const acc = await pz.readPhotoConsent(resolvedPlayerId);
      if (typeof noPhoto === 'boolean') {
        addNoPhoto = noPhoto;
        if (resolvedPlayerId && !acc.isMinor) {
          try { await pz.recordPhotoConsent(resolvedPlayerId, !noPhoto, 'leader', { roomId, staffId: (req as any).user?.id ?? null }); } catch { /* */ }
        }
      } else addNoPhoto = pz.effectiveNoPhoto(acc);
    }

    const state = await addPlayer(roomId, Number(physicalId), name, phone || '0700000000', resolvedPlayerId, 'leader');
    await updatePlayer(roomId, Number(physicalId), { dob, gender, ...(addNoPhoto !== undefined ? { noPhoto: addNoPhoto } : {}) });

    // حفظ اللاعب في الـ Session (PostgreSQL)
    const fullState = await getRoom(roomId);
    if (fullState?.sessionId) {
      await addPlayerToSession(fullState.sessionId, Number(physicalId), name, phone, gender, dob, resolvedPlayerId);
    }

    const room = activeRooms.get(roomId);
    if (room) {
      room.playerCount = state.players.length;
    }

    const io = req.app.get('io');
    if (io) {
      io.to(roomId).emit('room:player-joined', {
        physicalId: Number(physicalId),
        name,
        totalPlayers: state.players.length,
        maxPlayers: state.config.maxPlayers,
        gender: gender || 'MALE',
      });
      if (zoneCtx) { try { await pz.afterZoneSeatIO(io, roomId, zoneCtx, addNoPhoto ? Number(physicalId) : null, name); } catch { /* */ } }
    }

    return res.json({ success: true, ...(addNoPhoto !== undefined ? { noPhoto: addNoPhoto } : {}) });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// ── GET /api/leader/session-matches/:sessionId — ألعاب غرفة محددة ──
router.get('/session-matches/:sessionId', requireLeader, async (req: Request, res: Response) => {
  try {
    const { getMatchesBySession, getMatchDetails } = await import('../services/match.service.js');
    const sessionId = parseInt(req.params.sessionId);
    if (!sessionId) return res.status(400).json({ error: 'sessionId مطلوب' });

    const matches = await getMatchesBySession(sessionId);

    // جلب تفاصيل اللاعبين لكل مباراة
    const detailed = await Promise.all(
      matches.map(async (m: any) => {
        const details = await getMatchDetails(m.id);
        return details || m;
      })
    );

  res.json({ success: true, matches: detailed });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── GET /api/leader/manual-players/:roomId — جميع لاعبي الغرفة (مع حقل addedBy) ──
router.get('/manual-players/:roomId', requireLeader, async (req: Request, res: Response) => {
  try {
    const { roomId } = req.params;
    const state = await getRoom(roomId);

    if (!state) {
      return res.status(404).json({ success: false, error: 'Room not found' });
    }

    // إرجاع كل اللاعبين مع حقل addedBy
    const allPlayers = state.players.map((p: any) => ({
      physicalId: p.physicalId,
      name: p.name,
      role: state.rolesConfirmed ? (p.role || null) : null,
      isAlive: p.isAlive,
      gender: p.gender || 'MALE',
      addedBy: p.addedBy || 'self',
    }));

    return res.json({ success: true, players: allPlayers, gameName: state.config.gameName });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ── GET /api/leader/match/:matchId/points — نقاط الرانك لكل لاعب (ملخص نهاية اللعبة) ──
router.get('/match/:matchId/points', requireLeader, async (req: Request, res: Response) => {
  try {
    const matchId = parseInt(req.params.matchId);
    if (!matchId) return res.status(400).json({ success: false, error: 'matchId مطلوب' });
    const { getMatchPlayerPoints } = await import('../services/match.service.js');
    const players = await getMatchPlayerPoints(matchId);
    res.json({ success: true, players });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── POST /api/leader/match-player/:matchPlayerId/adjust — تعديل يدوي لنقاط لاعب في لعبة ──
// نفس منطق التعديل اليدوي في صفحة نظام التقدم (دلتا على match_players + players).
router.post('/match-player/:matchPlayerId/adjust', requireLeader, async (req: Request, res: Response) => {
  try {
    const matchPlayerId = parseInt(req.params.matchPlayerId);
    if (!matchPlayerId) return res.status(400).json({ success: false, error: 'matchPlayerId مطلوب' });
    const { xpDelta, rrDelta, reason } = req.body || {};
    const xp = Number(xpDelta || 0), rr = Number(rrDelta || 0);
    if (!xp && !rr) return res.status(400).json({ success: false, error: 'يجب إدخال تعديل XP أو RR' });
    const { adjustMatchPlayerPoints } = await import('../services/match.service.js');
    const result = await adjustMatchPlayerPoints(matchPlayerId, {
      xpDelta: xp, rrDelta: rr, reason, by: (req as any).leader?.username || 'leader',
    });
    if (!result) return res.status(404).json({ success: false, error: 'سجل اللاعب غير موجود' });
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
