// ══════════════════════════════════════════════════════
// 🎬 عرض ليلة الإطلاق — /api/launch-show
// • العامّ: /state (مقتطعٌ حسب المرحلة) · /poll · /predict · /asset/card/:key (بعد كشفه)
// • الأدمن فقط (حساب لوحة التحكّم): /control/state · /control · /audio/:key
// ══════════════════════════════════════════════════════

import { Router, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { authenticate, adminOnly, type JwtPayload } from '../middleware/auth.js';
import { isStaffTokenRevoked } from '../middleware/token-revocation.js';
import { authenticatePlayer } from '../middleware/player-auth.middleware.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { publicState, launchRetired, staffState, control, vote, cardVote, predict, predictAs, cardAsset, certBgAsset, artAsset, guess, sponsorLogo, audioFile, normPhone, touch, touchSound } from '../services/launch-show.service.js';

const router = Router();
const noStore = (res: Response) => res.set('Cache-Control', 'no-store, max-age=0');
const fail = (res: Response, e: any) => res.status(e?.status || 500).json({ error: e?.message || 'خطأ' });
const DEVICE = /^[\w-]{8,64}$/;

/** رمز أدمن صالح في الطلب؟ (اختياريّ: غيابه أو فساده لا يردّ الطلب، يبقى عامّاً) */
function isAdminReq(req: Request): boolean {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return false;
  try {
    const d = jwt.verify(h.slice(7), env.JWT_SECRET) as JwtPayload;
    return d?.role === 'admin' && !isStaffTokenRevoked(d as any);
  } catch { return false; }
}

router.get('/state', async (req: Request, res: Response) => {
  noStore(res);
  try {
    // 🏁 بعد ليلة الإطلاق: لا عرض عامّ — الصفحات تحوّل زوّارها، وباب التطبيق (الويب وأندرويد) يختفي لأنّ الطلب لم ينجح
    if (await launchRetired(String(req.query.k || ''))) return res.status(410).json({ retired: true, error: 'انتهت ليلة الإطلاق' });
    touch(String(req.query.r || ''), String(req.query.c || ''));
    res.json(await publicState(String(req.query.k || ''), { admin: isAdminReq(req) }));
  } catch (e) { fail(res, e); }
});

// قاعةٌ كاملة على شبكة واحدة: حدّ العنوان واسع، والضيق على الجهاز أو الرقم
const voteLimit = rateLimit({ windowMs: 60_000, max: 600, keyPrefix: 'launch-poll', identity: req => String(req.body?.deviceId || ''), identityMax: 12 });
router.post('/poll', voteLimit, async (req: Request, res: Response) => {
  noStore(res);
  const deviceId = String(req.body?.deviceId || '');
  if (!DEVICE.test(deviceId)) return res.status(400).json({ error: 'جهاز غير معروف' });
  try { await vote(deviceId, String(req.body?.choice || '')); res.json({ success: true }); } catch (e) { fail(res, e); }
});

// تصويت الجمهور على الكروت الخمسة: صوتٌ لكلّ جهاز، يتغيّر ما دام مفتوحاً
const cvoteLimit = rateLimit({ windowMs: 60_000, max: 900, keyPrefix: 'launch-cvote', identity: req => String(req.body?.deviceId || ''), identityMax: 20 });
router.post('/cvote', cvoteLimit, async (req: Request, res: Response) => {
  noStore(res);
  const deviceId = String(req.body?.deviceId || '');
  if (!DEVICE.test(deviceId)) return res.status(400).json({ error: 'جهاز غير معروف' });
  try { res.json({ success: true, ...(await cardVote(deviceId, String(req.body?.key || ''))) }); } catch (e) { fail(res, e); }
});

const predictLimit = rateLimit({ windowMs: 60_000, max: 600, keyPrefix: 'launch-predict', identity: req => normPhone(req.body?.phone), identityMax: 8 });
router.post('/predict', predictLimit, async (req: Request, res: Response) => {
  noStore(res);
  try { res.json({ success: true, ...(await predict(req.body || {})) }); } catch (e) { fail(res, e); }
});

// لاعبٌ داخل التطبيق (الويب المثبّت أو أندرويد): ضغطة واحدة، والاسم والرقم من حسابه
const predictMeLimit = rateLimit({ windowMs: 60_000, max: 600, keyPrefix: 'launch-predict-me', identity: req => String(req.playerAccount?.playerId || ''), identityMax: 8 });
router.post('/predict/me', authenticatePlayer, predictMeLimit, async (req: Request, res: Response) => {
  noStore(res);
  try { res.json({ success: true, ...(await predictAs(req.playerAccount as any, req.body?.choice, req.body?.deviceId)) }); } catch (e) { fail(res, e); }
});

router.get('/asset/card/:key', async (req: Request, res: Response) => {
  noStore(res);
  try {
    const p = await cardAsset(String(req.params.key || ''), String(req.query.k || ''));
    if (!p) return res.status(404).end();
    res.sendFile(p);
  } catch { res.status(404).end(); }
});

// توقّع أرقام الموسم: من الجوّال (اسمٌ يكتبه الضيف) أو من داخل التطبيق (اسم حسابه وصورته)
const guessLimit = rateLimit({ windowMs: 60_000, max: 900, keyPrefix: 'launch-guess', identity: req => String(req.body?.deviceId || ''), identityMax: 10 });
router.post('/guess', guessLimit, async (req: Request, res: Response) => {
  noStore(res);
  const deviceId = String(req.body?.deviceId || '');
  if (!DEVICE.test(deviceId)) return res.status(400).json({ error: 'جهاز غير معروف' });
  try { res.json({ success: true, ...(await guess({ deviceId, name: req.body?.name, value: req.body?.value })) }); } catch (e) { fail(res, e); }
});
router.post('/guess/me', authenticatePlayer, guessLimit, async (req: Request, res: Response) => {
  noStore(res);
  const deviceId = String(req.body?.deviceId || '');
  if (!DEVICE.test(deviceId)) return res.status(400).json({ error: 'جهاز غير معروف' });
  const acct: any = req.playerAccount || {};
  try { res.json({ success: true, ...(await guess({ deviceId, name: acct.name, value: req.body?.value, playerId: Number(acct.playerId) || null })) }); } catch (e) { fail(res, e); }
});
router.get('/asset/sponsor/:file', (req: Request, res: Response) => {
  const p = sponsorLogo(String(req.params.file || ''));
  if (!p) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=3600');
  res.sendFile(p);
});

router.get('/asset/art/:name', async (req: Request, res: Response) => {
  noStore(res);
  try {
    const p = await artAsset(String(req.params.name || ''), String(req.query.k || ''));
    if (!p) return res.status(404).end();
    res.sendFile(p);
  } catch { res.status(404).end(); }
});

router.get('/asset/cert-bg', async (req: Request, res: Response) => {
  noStore(res);
  try {
    const p = await certBgAsset(String(req.query.k || ''));
    if (!p) return res.status(404).end();
    res.sendFile(p);
  } catch { res.status(404).end(); }
});

// ── الطاقم ──
router.get('/control/state', authenticate, adminOnly, async (req: Request, res: Response) => {
  noStore(res);
  if (req.query.r === 'sound') touchSound(String(req.query.p || ''), String(req.query.a || ''));
  try { res.json(await staffState()); } catch (e) { fail(res, e); }
});
router.post('/control', authenticate, adminOnly, async (req: Request, res: Response) => {
  noStore(res);
  try { res.json(await control(String(req.body?.action || ''), req.body || {})); } catch (e: any) { res.status(400).json({ error: e?.message || 'خطأ' }); }
});
router.get('/audio/:key', authenticate, adminOnly, (req: Request, res: Response) => {
  const p = audioFile(String(req.params.key || ''));
  if (!p) return res.status(404).json({ error: 'المقطع غير موجود' });
  res.set('Cache-Control', 'private, max-age=3600');
  res.sendFile(p);
});

export default router;
