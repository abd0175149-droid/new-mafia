// ══════════════════════════════════════════════════════
// 🎤 الفقرات — /api/fakarat
// • الإدارة (البنك المشترك، التعديل للأدمن): /admin/*   • الليدر وقت اللعبة: /host/:gameId
// • اللاعب (حسابه): /answer · /rate · /me                 • الحالة العامّة تطلع مع /api/bingo/live (interlude)
// ══════════════════════════════════════════════════════
import { Router, type Request, type Response } from 'express';
import { authenticate, adminOnly, leaderOrAbove } from '../middleware/auth.js';
import { authenticatePlayer, verifyPlayerToken } from '../middleware/player-auth.middleware.js';
import { rateLimit } from '../middleware/rate-limit.js';
import {
  FqError, bank, addCategory, updateCategory, deleteCategory, addQuestion, updateQuestion, deleteQuestion, importQuestions,
  addEmoji, updateEmoji, deleteEmoji, previewSong, addSong, getSong, updateSong, retrySong, relyricsSong, deleteSong,
  gameConfig, saveGameConfig, hostView, hostAct, answer, rate, me,
} from '../services/fakarat.service.js';

const router = Router();
const noStore = (res: Response) => res.set('Cache-Control', 'no-store, max-age=0');
const fail = (res: Response, e: any) => {
  if (e instanceof FqError) return res.status(e.status).json({ error: e.message });
  console.warn('⚠️ fakarat:', e?.message);
  return res.status(500).json({ error: 'خطأ في الخادم' });
};
const id = (v: any) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const h = (fn: (req: Request) => Promise<any>) => async (req: Request, res: Response) => { noStore(res); try { res.json({ success: true, ...(await fn(req)) }); } catch (e) { fail(res, e); } };
const need = (v: number | null) => { if (!v) throw new FqError('رقم غير صحيح', 400); return v; };

// ── البنك ──────────────────────────────────────────────
router.get('/admin/bank', authenticate, leaderOrAbove, h(() => bank()));
router.post('/admin/categories', authenticate, adminOnly, h(req => addCategory(req.body)));
router.put('/admin/categories/:id', authenticate, adminOnly, h(req => updateCategory(need(id(req.params.id)), req.body)));
router.delete('/admin/categories/:id', authenticate, adminOnly, h(req => deleteCategory(need(id(req.params.id)))));
router.post('/admin/questions/import', authenticate, adminOnly, h(req => importQuestions(req.body)));
router.post('/admin/questions', authenticate, adminOnly, h(req => addQuestion(req.body)));
router.put('/admin/questions/:id', authenticate, adminOnly, h(req => updateQuestion(need(id(req.params.id)), req.body)));
router.delete('/admin/questions/:id', authenticate, adminOnly, h(req => deleteQuestion(need(id(req.params.id)))));
router.post('/admin/emoji', authenticate, adminOnly, h(req => addEmoji(req.body)));
router.put('/admin/emoji/:id', authenticate, adminOnly, h(req => updateEmoji(need(id(req.params.id)), req.body)));
router.delete('/admin/emoji/:id', authenticate, adminOnly, h(req => deleteEmoji(need(id(req.params.id)))));
router.post('/admin/songs/preview', authenticate, adminOnly, h(req => previewSong(req.body?.url)));
router.post('/admin/songs', authenticate, adminOnly, h(req => addSong(req.body, Number((req as any).user?.id) || null)));
router.get('/admin/songs/:id', authenticate, leaderOrAbove, h(req => getSong(need(id(req.params.id)))));
router.put('/admin/songs/:id', authenticate, adminOnly, h(req => updateSong(need(id(req.params.id)), req.body)));
router.post('/admin/songs/:id/retry', authenticate, adminOnly, h(req => retrySong(need(id(req.params.id)))));
router.post('/admin/songs/:id/relyrics', authenticate, adminOnly, h(req => relyricsSong(need(id(req.params.id)))));
router.delete('/admin/songs/:id', authenticate, adminOnly, h(req => deleteSong(need(id(req.params.id)))));
router.get('/admin/game-config/:gameId', authenticate, leaderOrAbove, h(req => gameConfig(need(id(req.params.gameId)))));
router.put('/admin/game-config/:gameId', authenticate, leaderOrAbove, h(req => saveGameConfig(need(id(req.params.gameId)), req.body)));

// ── الليدر ─────────────────────────────────────────────
router.get('/host/:gameId', authenticate, leaderOrAbove, h(req => hostView(need(id(req.params.gameId)))));
router.post('/host/:gameId/action', authenticate, leaderOrAbove, h(req => hostAct(need(id(req.params.gameId)), Number((req as any).user?.id) || null, req.body)));

// ── اللاعب ─────────────────────────────────────────────
const pidOf = (req: Request) => Number((req as any).playerAccount?.playerId);
const ident = (req: Request) => String(verifyPlayerToken(String(req.headers.authorization || '').slice(7))?.playerId || '');
const ansLimit = rateLimit({ windowMs: 60_000, max: 3000, keyPrefix: 'fq-answer', identity: ident, identityMax: 40 });
router.post('/answer', ansLimit, authenticatePlayer, h(req => answer(pidOf(req), req.body)));
router.post('/rate', ansLimit, authenticatePlayer, h(req => rate(pidOf(req), req.body)));
router.get('/me', authenticatePlayer, h(req => me(pidOf(req), need(id(req.query.game)))));

export default router;
