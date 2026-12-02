// ══════════════════════════════════════════════════════
// 🔗 /api/experience-link/:token — التقييم برابطٍ شخصيّ بلا تسجيل دخول (2026-12-02)
// الرابط يصل من واتساب (experience-outreach.service): يفتح حملةً واحدة للاعبٍ واحد، ولا يمنح غير ذلك.
// ══════════════════════════════════════════════════════
import { Router, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import * as X from '../services/experience.service.js';
import { readLinkToken, greetName } from '../services/experience-outreach.service.js';

const router = Router();
const rowsOf = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);

async function resolve(req: Request, res: Response) {
  const t = readLinkToken(String(req.params.token || ''));
  if (!t.ok) {
    const code = (t as { code: 'BAD' | 'EXPIRED' }).code;   // بلا strictNullChecks لا يضيّق TS الاتّحاد على ok
    res.status(code === 'EXPIRED' ? 410 : 404).json({
      success: false, code,
      error: code === 'EXPIRED' ? 'انتهت صلاحية الرابط — افتح التقييم من تطبيق Mafia Club' : 'الرابط غير صالح',
    });
    return null;
  }
  const { campaignId, playerId } = t as { campaignId: number; playerId: number };
  const c = await X.getCampaign(campaignId);
  if (!c || c.status === 'draft') { res.status(404).json({ success: false, error: 'التقييم غير موجود' }); return null; }
  const db = getDB();
  const [p] = db ? rowsOf(await db.execute(sql`SELECT id, name FROM players WHERE id = ${playerId} AND deleted_at IS NULL AND anonymized_at IS NULL`)) : [];
  if (!p) { res.status(404).json({ success: false, error: 'الحساب غير موجود' }); return null; }
  return { c, playerId: Number(p.id), name: String(p.name || '') };
}

router.get('/:token', async (req: Request, res: Response) => {
  try {
    const r = await resolve(req, res); if (!r) return;
    const mine = await X.myResponse(r.c.id, r.playerId);
    try { await X.recordOpen(r.c.id, r.playerId); } catch (e: any) { console.warn('⚠️ experience-link open:', e?.message); }
    res.json({
      success: true,
      campaign: {
        id: r.c.id, title: r.c.title, intro: r.c.intro, imageUrl: r.c.imageUrl, status: r.c.status,
        questions: r.c.questions.filter(q => q.enabled !== false),
      },
      response: mine,
      textMax: X.EXP_TEXT_MAX,
      name: greetName(r.name),
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/:token', async (req: Request, res: Response) => {
  try {
    const r = await resolve(req, res); if (!r) return;
    if (r.c.status !== 'open') return res.status(409).json({ success: false, error: 'انتهى استقبال الآراء — شكراً لك' });
    const v = X.validateAnswers(r.c.questions, req.body?.answers);
    if (!v.ok) return res.status(400).json({ success: false, error: v.error });
    const { created } = await X.saveResponse(r.c, r.playerId, v.answers!, 'wa');
    await X.alertAdminsOnResponse(r.c, r.name || `#${r.playerId}`, v.answers!, created);
    res.json({ success: true, created });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
