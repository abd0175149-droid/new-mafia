// ══════════════════════════════════════════════════════
// 🔐 مسارات المصادقة — Auth Routes
// POST /api/auth/login  — تسجيل الدخول
// GET  /api/auth/me     — جلب الملف الشخصي
// ══════════════════════════════════════════════════════

import { Router, type Request, type Response } from 'express';
import { eq } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { staff } from '../schemas/admin.schema.js';
import {
  generateToken, verifyPassword, authenticate,
  type JwtPayload,
} from '../middleware/auth.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { hasRoomOnlyPerm } from '../middleware/room-only.js';

const router = Router();

// كبح القوة الغاشمة على تسجيل دخول الموظفين
// max = per-IP (wide: a whole venue can share one NAT) · identityMax = per-account (tight)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60, keyPrefix: 'staff-login',
  identity: (req) => req.body?.username, identityMax: 8,
});

// POST /api/auth/login
router.post('/login', loginLimiter, async (req: Request, res: Response) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'اسم المستخدم وكلمة المرور مطلوبان' });
  }

  const db = getDB();
  if (!db) return res.status(503).json({ error: 'قاعدة البيانات غير متوفرة' });

  const users = await db.select().from(staff).where(eq(staff.username, username)).limit(1);
  const user = users[0];
  if (!user) {
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  }

  // Update last login
  await db.update(staff).set({ lastLogin: new Date() } as any).where(eq(staff.id, user.id));

  const permissions = (user.permissions as string[]) || [];

  const tokenPayload: JwtPayload = {
    id: user.id,
    username: user.username,
    role: user.role as JwtPayload['role'],
    displayName: user.displayName,
    // 🔐 حساب «فعالية خاصة» — يُختم في الرمز فيُحصر من أوّل طلب
    ...(hasRoomOnlyPerm(user.permissions) ? { roomOnly: true } : {}),
  };

  const token = generateToken(tokenPayload);
  res.json({
    token,
    profile: {
      ...tokenPayload,
      permissions,
      photoURL: user.photoUrl || null,
      locationId: user.locationId || null,
      isPartner: user.isPartner || false,
    },
  });
});

// GET /api/auth/me
router.get('/me', authenticate, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'قاعدة البيانات غير متوفرة' });

  const users = await db.select({
    id: staff.id,
    username: staff.username,
    displayName: staff.displayName,
    role: staff.role,
    photoUrl: staff.photoUrl,
    permissions: staff.permissions,
    locationId: staff.locationId,
    isPartner: staff.isPartner,
  }).from(staff).where(eq(staff.id, req.user!.id)).limit(1);

  const user = users[0];
  if (!user) return res.status(404).json({ error: 'المستخدم غير موجود' });

  res.json({
    profile: {
      ...user,
      photoURL: user.photoUrl || null,
      permissions: (user.permissions as string[]) || [],
    },
  });
});

export default router;
