// ══════════════════════════════════════════════════════
// 🔔 مسارات إشعارات الموظفين — Staff Notification Routes
// تسجيل FCM Token + إرسال إشعار مخصص
// ══════════════════════════════════════════════════════

import { Router, type Request, type Response } from 'express';
import { eq, desc, sql } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { authenticate, adminOnly } from '../middleware/auth.js';
import { registerStaffToken, sendPushToAllPlayers, sendPushToPlayers, sendPushToStaff, sendPushToAdmins, sendPushToStaffByPermission } from '../services/fcm.service.js';
import { playerNotifications } from '../schemas/notification.schema.js';
import { players } from '../schemas/player.schema.js';
import { bookings } from '../schemas/admin.schema.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';

const router = Router();

// ── رفع وسائط الإشعارات الغنيّة (صور/فيديو) → uploads/notifications ──
const NOTIF_MEDIA_DIR = path.resolve(process.cwd(), 'uploads/notifications');
if (!fs.existsSync(NOTIF_MEDIA_DIR)) fs.mkdirSync(NOTIF_MEDIA_DIR, { recursive: true });

const notifMediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, NOTIF_MEDIA_DIR),
    filename: (_req, file, cb) => {
      const ext = (path.extname(file.originalname) || '').toLowerCase() || '.bin';
      cb(null, `n${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
    },
  }),
  limits: { fileSize: 60 * 1024 * 1024 }, // 60MB — يكفي صورة أو فيديو قصير
  fileFilter: (_req, file, cb) => {
    const img = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];
    const vid = ['video/mp4', 'video/webm', 'video/quicktime'];
    if (img.includes(file.mimetype) || vid.includes(file.mimetype)) cb(null, true);
    else cb(new Error(`صيغة غير مدعومة: ${file.mimetype} (المسموح: صور PNG/JPG/WEBP/GIF أو فيديو MP4/WEBM)`));
  },
});

// ── POST /upload-media — رفع صورة/فيديو لإشعار غنيّ (Admin only) ──
router.post('/upload-media', authenticate, adminOnly, (req: Request, res: Response) => {
  notifMediaUpload.single('media')(req, res, (err: any) => {
    if (err) return res.status(400).json({ error: err.message || 'فشل رفع الملف' });
    const f = (req as any).file;
    if (!f) return res.status(400).json({ error: 'لا يوجد ملف' });
    const url = `/uploads/notifications/${f.filename}`;
    const mediaType = String(f.mimetype).startsWith('video/') ? 'video' : 'image';
    res.json({ success: true, url, mediaType });
  });
});

// ── POST /register-token — تسجيل FCM Token للموظف ──
router.post('/register-token', authenticate, async (req: Request, res: Response) => {
  const staffId = req.user!.id;
  const { token, deviceInfo } = req.body;
  if (!token) return res.status(400).json({ error: 'token مطلوب' });

  await registerStaffToken(staffId, token, deviceInfo || '');
  res.json({ success: true });
});

// ── POST /send-custom — إرسال إشعار مخصص (Admin only) ──
router.post('/send-custom', authenticate, adminOnly, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const { title, body, target, targetIds, activityId, targetAudience, data } = req.body;
  // targetAudience: 'players' | 'staff' | 'both'
  // staffIds: الموظّفون المختارون (كانوا يُخلطون مع اللاعبين في targetIds فيصل إشعار
  //           «الموظّف ٢٦» للّاعب ٢٦ — يبقى targetIds للموظّفين فقط حين يغيب staffIds)

  if (!title || !body) return res.status(400).json({ error: 'العنوان والنص مطلوبان' });

  const audience = targetAudience || 'players';
  let sentCount = 0;
  // 📣 متابعة الإرسالة (واتساب ← رسائل الخدمات ← إشعارات التطبيق): مصدرها، ولمن، ومن أرسلها
  const by = String((req.user as any)?.displayName || (req.user as any)?.username || '');
  const staffIds: number[] = Array.isArray(req.body.staffIds) ? req.body.staffIds
    : (audience === 'staff' && Array.isArray(targetIds) ? targetIds : []);
  const playerIds: number[] = Array.isArray(targetIds) && !(audience === 'staff' && !Array.isArray(req.body.staffIds)) ? targetIds : [];
  // 🛑 الإرسال يجري بالخلفية والطلب يُردّ فوراً — كان ينتظر كلّ أجهزة الموظّفين فيعلّق الزرّ
  //    فيُضغط ثانيةً، فيصل الإشعار نفسه مرّتين وثلاثاً (انظر push-send-guard)
  const jobs: Array<() => Promise<unknown>> = [];

  try {
    // ── إرسال للاعبين ──
    if (audience === 'players' || audience === 'both') {
      if (target === 'all') {
        jobs.push(() => sendPushToAllPlayers(title, body, 'custom', data || {}, { source: 'admin', by }));
        const [count] = await db.select({ c: sql<number>`COUNT(*)::int` }).from(players);
        sentCount += count?.c || 0;
      } else if (target === 'booked' && activityId) {
        const bookers = await db.select({ playerId: bookings.playerId }).from(bookings)
          .where(eq(bookings.activityId, activityId));
        const ids = bookers.filter(b => b.playerId).map(b => b.playerId!);
        if (ids.length > 0) {
          const an: any = await db.execute(sql`SELECT name FROM activities WHERE id = ${Number(activityId)}`).catch(() => null);
          const actName = String((an?.rows ?? an ?? [])[0]?.name || `#${activityId}`);
          jobs.push(() => sendPushToPlayers(ids, title, body, 'custom', data || {}, { source: 'admin', by, target: `حاجزو «${actName}»` }));
          sentCount += ids.length;
        }
      } else if (target === 'specific' && playerIds.length > 0) {
        jobs.push(() => sendPushToPlayers(playerIds, title, body, 'custom', data || {}, { source: 'admin', by, target: `قائمة مختارة (${playerIds.length})` }));
        sentCount += playerIds.length;
      } else if (target === 'city') {
        // 🏙️ لاعبو مدينة (مدينتُهم الأساسيّة أو لعبوا/حجزوا فيها)
        const cityId = parseInt(String(req.body.cityId));
        if (!Number.isFinite(cityId) || cityId <= 0) return res.status(400).json({ error: 'المدينة مطلوبة', code: 'CITY_REQUIRED' });
        const { sendPushToCityPlayers } = await import('../services/fcm.service.js');
        jobs.push(() => sendPushToCityPlayers(cityId, title, body, 'custom', data || {}, { source: 'admin', by }));
        const cnt: any = await db.execute(sql`
          SELECT COUNT(DISTINCT p.id)::int AS n FROM players p
          WHERE p.deleted_at IS NULL AND (p.home_city_id = ${cityId}
            OR EXISTS (SELECT 1 FROM player_season_stats pss WHERE pss.player_id = p.id AND pss.city_id = ${cityId} AND COALESCE(pss.total_matches,0) > 0))`);
        sentCount += Number((cnt?.rows ?? cnt ?? [])[0]?.n || 0);
      }
    }

    // ── إرسال للموظفين ──
    if (audience === 'staff' || audience === 'both') {
      let ids: number[] = [];
      if (target === 'all') {
        const { staff } = await import('../schemas/admin.schema.js');
        ids = (await db.select({ id: staff.id }).from(staff)).map(s => s.id);
      } else if (target === 'specific') {
        ids = Array.from(new Set(staffIds.map(Number).filter(n => Number.isInteger(n) && n > 0)));
      }
      if (ids.length) {
        jobs.push(async () => {
          for (const id of ids) {
            await sendPushToStaff(id, title, body, 'new_activity', data || {})
              .catch((e: any) => console.warn(`⚠️ push to staff #${id}:`, e?.message));
          }
        });
        sentCount += ids.length;
      }
    }

    if (jobs.length === 0) return res.json({ success: true, sentCount: 0 });

    // 🛑 نفسُ الإشعار لنفس الجمهور خلال عشر دقائق ⟵ يُرفض (force لزرّ «إشعار اختبار» وحده)
    const { pushSendKey, claimPushSend, duplicateMessage } = await import('../services/push-send-guard.js');
    if (req.body.force !== true) {
      const claim = claimPushSend(pushSendKey({ ...req.body, targetAudience: audience, staffIds }));
      if ('agoMs' in claim) return res.status(409).json({ success: false, code: 'DUPLICATE_PUSH', error: duplicateMessage(claim.agoMs, claim.leftMs) });
    }

    setImmediate(() => {
      (async () => {
        for (const job of jobs) {
          try { await job(); } catch (e: any) { console.error('❌ send-custom job:', e?.message); }
        }
        console.log(`📢 Custom notification sent by staff #${req.user!.id}: "${title}" → ${sentCount} recipients`);
      })();
    });
    res.json({ success: true, sentCount, queued: true });
  } catch (err: any) {
    console.error('❌ send-custom error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /players/search — بحث عن لاعبين (للإرسال المخصص) ──
router.get('/players/search', authenticate, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const q = (req.query.q as string || '').trim();
  try {
    let rows;
    if (q) {
      const { or, ilike } = await import('drizzle-orm');
      rows = await db.select({
        id: players.id,
        name: players.name,
        phone: players.phone,
        avatarUrl: players.avatarUrl,
        totalMatches: players.totalMatches,
      }).from(players)
        .where(or(
          ilike(players.name, `%${q}%`),
          ilike(players.phone, `%${q}%`),
        ))
        .orderBy(desc(players.id))
        .limit(50);
    } else {
      rows = await db.select({
        id: players.id,
        name: players.name,
        phone: players.phone,
        avatarUrl: players.avatarUrl,
        totalMatches: players.totalMatches,
      }).from(players)
        .orderBy(desc(players.id))
        .limit(50);
    }
    res.json({ success: true, players: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── أدوات تحليل User-Agent ──
function detectOS(ua: string): string {
  if (/iPhone|iPod/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Mac OS X|Macintosh/.test(ua)) return 'Mac';
  if (/Linux/.test(ua)) return 'Linux';
  return 'غير معروف';
}
function detectBrowser(ua: string): string {
  if (/CriOS/.test(ua)) return 'Chrome';
  if (/FxiOS|Firefox/.test(ua)) return 'Firefox';
  if (/EdgA?|Edg\//.test(ua)) return 'Edge';
  if (/Chrome/.test(ua)) return 'Chrome';
  if (/Safari/.test(ua) && !/Chrome/.test(ua)) return 'Safari';
  return 'غير معروف';
}

// ── GET /devices — اللاعبون المفعّلون للإشعارات وأجهزتهم ──
router.get('/devices', authenticate, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  try {
    const { playerFcmTokens } = await import('../schemas/notification.schema.js');
    const rows = await db.select({
      playerId: playerFcmTokens.playerId,
      name: players.name,
      phone: players.phone,
      avatarUrl: players.avatarUrl,
      token: playerFcmTokens.fcmToken,
      deviceInfo: playerFcmTokens.deviceInfo,
      createdAt: playerFcmTokens.createdAt,
    }).from(playerFcmTokens)
      .innerJoin(players, eq(playerFcmTokens.playerId, players.id))
      .where(eq(playerFcmTokens.isActive, true))
      .orderBy(desc(playerFcmTokens.createdAt));

    const map = new Map<number, any>();
    for (const r of rows) {
      if (!r.playerId) continue;
      if (!map.has(r.playerId)) {
        map.set(r.playerId, {
          playerId: r.playerId, name: r.name, phone: r.phone,
          avatarUrl: r.avatarUrl, deviceCount: 0, devices: [],
        });
      }
      const isWebpush = (r.token || '').startsWith('WEBPUSH::');
      const di = r.deviceInfo || '';
      const sep = di.indexOf('|');
      const deviceId = sep > 0 ? di.slice(0, sep) : null;
      const ua = sep > 0 ? di.slice(sep + 1) : di;
      const entry = map.get(r.playerId);
      entry.deviceCount++;
      entry.devices.push({
        channel: isWebpush ? 'WebPush (iOS/Safari)' : 'FCM (Android/Chrome)',
        os: detectOS(ua),
        browser: detectBrowser(ua),
        hasDeviceId: !!deviceId,
        registeredAt: r.createdAt,
      });
    }

    const list = Array.from(map.values()).sort((a, b) => b.deviceCount - a.deviceCount || a.name.localeCompare(b.name));
    res.json({
      success: true,
      totalPlayers: list.length,
      totalDevices: rows.length,
      players: list,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
