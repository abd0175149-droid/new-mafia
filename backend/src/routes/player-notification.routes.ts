// ══════════════════════════════════════════════════════
// 🔔 مسارات إشعارات اللاعبين — Player Notification Routes
// ══════════════════════════════════════════════════════

import { Router, type Request, type Response } from 'express';
import { eq, desc, and, sql } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { playerNotifications, playerFcmTokens } from '../schemas/notification.schema.js';
import { registerPlayerToken } from '../services/fcm.service.js';
import { authenticatePlayer } from '../middleware/player-auth.middleware.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { verifyAck, recordAck, markRead } from '../services/push-receipts.service.js';

const router = Router();

// ── Helper: استخراج playerId من JWT ──
function extractPlayerId(req: Request): number | null {
  return (req as any).playerAccount?.playerId || null;
}

// ── POST /register-token — تسجيل FCM Token ──
router.post('/register-token', authenticatePlayer, async (req: Request, res: Response) => {
  const playerId = extractPlayerId(req);
  if (!playerId) return res.status(401).json({ error: 'غير مصادق' });

  const { token, deviceInfo, deviceId, platform } = req.body;
  if (!token) return res.status(400).json({ error: 'token مطلوب' });

  await registerPlayerToken(playerId, token, deviceInfo || '', deviceId || '', String(platform || 'web'));
  res.json({ success: true });
});

// ── POST /ack — الجهاز يردّ: وصل / فُتح (ق٩) ──
// بلا جلسة عمداً: عامل الخدمة ومعالج الخلفية في أندرويد لا يملكان رمز الدخول.
// الحارس توقيع رقم الإشعار الذي حمله الإشعار نفسه — لا يؤكّد إشعاراً إلّا من استلمه.
router.post('/ack', rateLimit({ windowMs: 10 * 60 * 1000, max: 300, keyPrefix: 'push-ack' }), async (req: Request, res: Response) => {
  const nid = Number(req.body?.nid);
  const event = req.body?.event === 'opened' ? 'opened' : req.body?.event === 'delivered' ? 'delivered' : null;
  if (!event || !verifyAck(nid, req.body?.sig)) return res.status(400).json({ success: false });
  const db = getDB();
  if (!db) return res.status(503).json({ success: false });
  try {
    const found = await recordAck(db, nid, event, String(req.body?.platform || ''));
    res.json({ success: true, found });
  } catch {
    res.status(500).json({ success: false });
  }
});

// ── GET / — جلب إشعارات اللاعب ──
router.get('/', authenticatePlayer, async (req: Request, res: Response) => {
  const playerId = extractPlayerId(req);
  if (!playerId) return res.status(401).json({ error: 'غير مصادق' });

  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const limit = parseInt(req.query.limit as string) || 50;

  const rows = await db.select().from(playerNotifications)
    .where(eq(playerNotifications.playerId, playerId))
    .orderBy(desc(playerNotifications.createdAt))
    .limit(limit);

  res.json({ success: true, notifications: rows });
});

// ── GET /unread-count — عدد الغير مقروءة ──
router.get('/unread-count', authenticatePlayer, async (req: Request, res: Response) => {
  const playerId = extractPlayerId(req);
  if (!playerId) return res.status(401).json({ error: 'غير مصادق' });

  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const [result] = await db.select({
    count: sql<number>`COUNT(*)::int`,
  }).from(playerNotifications)
    .where(and(eq(playerNotifications.playerId, playerId), eq(playerNotifications.isRead, false)));

  res.json({ success: true, count: result?.count || 0 });
});

// ── PUT /:id/read — تعليم كمقروء ──
router.put('/:id/read', authenticatePlayer, async (req: Request, res: Response) => {
  const playerId = extractPlayerId(req);
  if (!playerId) return res.status(401).json({ error: 'غير مصادق' });

  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  await db.update(playerNotifications).set({ isRead: true } as any)
    .where(and(eq(playerNotifications.id, parseInt(req.params.id)), eq(playerNotifications.playerId, playerId)));
  await markRead(db, playerId, parseInt(req.params.id) || null).catch(() => {});
  res.json({ success: true });
});

// ── PUT /read-all — تعليم الكل كمقروء ──
router.put('/read-all', authenticatePlayer, async (req: Request, res: Response) => {
  const playerId = extractPlayerId(req);
  if (!playerId) return res.status(401).json({ error: 'غير مصادق' });

  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  await db.update(playerNotifications).set({ isRead: true } as any)
    .where(eq(playerNotifications.playerId, playerId));
  await markRead(db, playerId, null).catch(() => {});
  res.json({ success: true });
});

// ── DELETE /:id — حذف إشعار ──
router.delete('/:id', authenticatePlayer, async (req: Request, res: Response) => {
  const playerId = extractPlayerId(req);
  if (!playerId) return res.status(401).json({ error: 'غير مصادق' });

  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  await db.delete(playerNotifications)
    .where(and(eq(playerNotifications.id, parseInt(req.params.id)), eq(playerNotifications.playerId, playerId)));
  // حذفه من «إشعاراتي» بعد أن رآه = قرأه (إشعارات المحادثات تُحذف عند فتحها)
  await markRead(db, playerId, parseInt(req.params.id) || null).catch(() => {});
  res.json({ success: true });
});

export default router;
