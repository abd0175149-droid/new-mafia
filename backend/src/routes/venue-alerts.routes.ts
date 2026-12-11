/**
 * 🔔 مفتاح «تذكير حدّ الطلب» — /api/venue-alerts (2026-12-11)
 * مطفأ افتراضاً: لا يُشغَّل إلا بعد وصول تطبيق الجوّال حتى يراه كلّ اللاعبين (قرار المالك).
 * موقع الاختبار يعمل دائماً بلا المفتاح.
 */
import { Router, type Request, type Response } from 'express';
import { authenticate, authorize } from '../middleware/auth.js';
import { reminderFlag, setReminderFlag } from '../services/venue-alerts.service.js';

const router = Router();

router.get('/admin', authenticate, async (_req: Request, res: Response) => {
  try { res.json({ success: true, ...(await reminderFlag()) }); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});

router.put('/', authenticate, authorize('admin'), async (req: Request, res: Response) => {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'enabled مطلوب (true/false)' });
  try {
    await setReminderFlag(req.body.enabled, (req as any).user?.displayName || (req as any).user?.username || '');
    res.json({ success: true, ...(await reminderFlag()) });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

export default router;
