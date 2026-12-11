/**
 * 🎛️ مفتاحا تنبيهات المكان — /api/venue-alerts (2026-12-11)
 * «تذكير حدّ الطلب» (/) و«العرض السريع» (/flash). كلٌّ منهما: للكلّ أو لأماكن بعينها.
 * مطفآن افتراضاً: لا يُشغَّلان إلا بعد وصول تطبيق الجوّال حتى يراهما كلّ اللاعبين (قرار المالك).
 * موقع الاختبار يعمل دائماً بلا المفتاح.
 */
import { Router, type Request, type Response } from 'express';
import { sql } from 'drizzle-orm';
import { authenticate, authorize } from '../middleware/auth.js';
import { getDB } from '../config/db.js';
import { readVenueFlag, setVenueFlag, REMINDER_FLAG, FLASH_FLAG } from '../services/venue-flags.js';

const router = Router();

/** الأماكن الحقيقيّة لاختيار «أماكن بعينها» */
async function venues(): Promise<{ id: number; name: string }[]> {
  const db = getDB(); if (!db) return [];
  const r: any = await db.execute(sql`SELECT id, name FROM locations
    WHERE deleted_at IS NULL AND is_active = true AND COALESCE(is_test_location, false) = false ORDER BY name`);
  return (r?.rows ?? r ?? []).map((x: any) => ({ id: Number(x.id), name: String(x.name) }));
}

const byOf = (req: Request) => (req as any).user?.displayName || (req as any).user?.username || '';

function mount(path: string, key: string) {
  router.get(`${path === '/' ? '' : path}/admin`, authenticate, async (_req: Request, res: Response) => {
    try { res.json({ success: true, ...(await readVenueFlag(key)), venues: await venues() }); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  });
  router.put(path, authenticate, authorize('admin'), async (req: Request, res: Response) => {
    const enabled = req.body?.enabled;
    const locations = req.body?.locations;
    if (enabled !== undefined && typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled يجب أن يكون true/false' });
    if (locations !== undefined && !Array.isArray(locations)) return res.status(400).json({ error: 'locations قائمة أرقام' });
    if (enabled === undefined && locations === undefined) return res.status(400).json({ error: 'enabled أو locations مطلوب' });
    try {
      await setVenueFlag(key, { enabled, locations }, byOf(req));
      res.json({ success: true, ...(await readVenueFlag(key)), venues: await venues() });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });
}

mount('/', REMINDER_FLAG);
mount('/flash', FLASH_FLAG);

export default router;
