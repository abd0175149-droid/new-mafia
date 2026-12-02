// ══════════════════════════════════════════════════════
// 🎱 البنجو — /api/bingo
// • العامّ (بلا دخول): /time (ساعة الخادم للمزامنة) · /live (شاشة القاعة والجوّالات) · /access
// • اللاعب (حسابه): /me · /join · /claim · /vouchers/me — لا تُفتح إلّا لمن يرى البنجو:
//   المفتاح bingo_v1 مفعّل للجميع، أو حسابٌ مرتبط بأدمن (قرار المالك 2026-11-29).
// • الليدر: /host/state · /host/action        • الإدارة: /admin/* (الألعاب، الجوائز، القسائم، المفتاح)
// ══════════════════════════════════════════════════════

import { Router, type Request, type Response, type NextFunction } from 'express';
import { sql } from 'drizzle-orm';
import { authenticate, authorize, adminOnly, leaderOrAbove, managerOrAbove } from '../middleware/auth.js';
import { authenticatePlayer, verifyPlayerToken } from '../middleware/player-auth.middleware.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { getDB } from '../config/db.js';
import {
  BINGO_FLAG, BingoError, bingoAccess, testGameFor, liveState, soundBeat, claimTvSound, meState, join, claim, pickOffer, hostAction, hostState, currentGameId,
  gameForPlayer, hostNights, setupNight, unsetNight, listTemplates, saveTemplate, templateFromGame,
  listGames, gameDetail, createGame, updateGame, deleteGame, listPrizes, savePrize, myVouchers, findVoucher, redeemVoucher,
  type HostAction,
} from '../services/bingo.service.js';
import { PATTERNS, PATTERN_LABEL, DEFAULT_SETTINGS } from '../services/bingo-rules.js';

const router = Router();
const noStore = (res: Response) => res.set('Cache-Control', 'no-store, max-age=0');
const fail = (res: Response, e: any) => {
  if (e instanceof BingoError) return res.status(e.status).json({ error: e.message, code: e.code });
  console.warn('⚠️ bingo:', e?.message);
  return res.status(500).json({ error: 'خطأ في الخادم' });
};
const gid = (v: any) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

// ── عامّ ───────────────────────────────────────────────
// ساعة الخادم: الجوّال يسألها عدّة مرّات ويأخذ أقصر رحلة ليحسب فرق ساعته (قرار المالك: الفائز بلحظة الضغط)
router.get('/time', (_req: Request, res: Response) => { noStore(res); res.json({ now: Date.now() }); });

// كلّ القاعة خلف عنوان واحد (واي فاي المكان): حدّ العنوان واسع
const liveLimit = rateLimit({ windowMs: 60_000, max: 6000, keyPrefix: 'bingo-live' });
router.get('/live', liveLimit, async (req: Request, res: Response) => {
  noStore(res);
  try {
    const g = gid(req.query.game);
    // 🔊 شاشة الصوت بتبلّغ مع سؤالها: لعبتها (sg — الشاشة ممكن تكون بلا ?game) وجهازها (sd) وهل صوتها مفعّل (sa=1)
    const sg = gid(req.query.sg) || g;
    if (sg && typeof req.query.sd === 'string') soundBeat(sg, req.query.sd, req.query.sa === '1');
    res.json(await liveState(g));
  } catch (e) { fail(res, e); }
});

// 🔊 شاشة عرض بتصير مصدر صوت الفقرات (ضغطة على زرّ الصوت فيها). الليدر بيشوف من واجهته أيّ شاشة جاهزة.
const tvSoundLimit = rateLimit({ windowMs: 60_000, max: 30, keyPrefix: 'bingo-tv-sound' });
router.post('/tv-sound', tvSoundLimit, async (req: Request, res: Response) => {
  noStore(res);
  const g = gid(req.body?.gameId);
  if (!g) return res.status(400).json({ error: 'اللعبة غير محدّدة' });
  try { res.json(await claimTvSound(g, String(req.body?.dev || ''))); } catch (e) { fail(res, e); }
});

/** هل يرى هذا اللاعب البنجو؟ (رمز اللاعب اختياريّ هنا) */
router.get('/access', async (req: Request, res: Response) => {
  noStore(res);
  let pid: number | null = null;
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) pid = Number(verifyPlayerToken(h.slice(7))?.playerId) || null;
  try {
    const a = await bingoAccess(pid);
    // الحاجز يرى لعبة ليلته أوّلاً (ودخوله بلا رمز)
    const test = a.enabled && pid ? await testGameFor(pid) : null; // 🧪 حساب اختبار: لعبة الاختبار أوّلاً
    const mine = a.enabled && pid && !test ? await gameForPlayer(pid) : null;
    res.json({ success: true, ...a, gameId: a.enabled ? test || mine || await currentGameId() : null, booked: !!mine });
  } catch (e) { fail(res, e); }
});

// ── اللاعب ─────────────────────────────────────────────
async function gate(req: Request, res: Response, next: NextFunction) {
  try {
    const a = await bingoAccess(Number(req.playerAccount?.playerId));
    if (!a.enabled) return res.status(403).json({ error: 'البنجو غير متاح بعد', code: 'OFF' });
    next();
  } catch (e) { fail(res, e); }
}
const pidOf = (req: Request) => Number(req.playerAccount?.playerId);

router.get('/me', authenticatePlayer, gate, async (req: Request, res: Response) => {
  noStore(res);
  const id = gid(req.query.game) || (await testGameFor(pidOf(req))) || (await gameForPlayer(pidOf(req))) || (await currentGameId());
  if (!id) return res.json({ success: true, gameId: null });
  try { res.json({ success: true, gameId: id, ...(await meState(id, pidOf(req))) }); } catch (e) { fail(res, e); }
});

const joinLimit = rateLimit({ windowMs: 60_000, max: 600, keyPrefix: 'bingo-join', identity: req => String(verifyPlayerToken(String(req.headers.authorization || '').slice(7))?.playerId || ''), identityMax: 12 });
router.post('/join', joinLimit, authenticatePlayer, gate, async (req: Request, res: Response) => {
  noStore(res);
  const id = gid(req.body?.gameId) || (await testGameFor(pidOf(req))) || (await gameForPlayer(pidOf(req))) || (await currentGameId());
  if (!id) return res.status(404).json({ error: 'لا لعبة بنجو الآن' });
  try {
    res.json({ success: true, gameId: id, ...(await join(id, req.playerAccount as any, {
      deviceId: req.body?.deviceId, code: req.body?.code, fix: req.body?.fix,
    })) });
  } catch (e) { fail(res, e); }
});

// ضغطة «بينجو!»: حدٌّ للحساب يمنع الإغراق، والقفل بعد الضغطات الخاطئة يأتي من القواعد نفسها
const claimLimit = rateLimit({ windowMs: 60_000, max: 1200, keyPrefix: 'bingo-claim', identity: req => String(verifyPlayerToken(String(req.headers.authorization || '').slice(7))?.playerId || ''), identityMax: 30 });
router.post('/claim', claimLimit, authenticatePlayer, gate, async (req: Request, res: Response) => {
  noStore(res);
  const id = gid(req.body?.gameId);
  if (!id) return res.status(400).json({ error: 'اللعبة غير محدّدة' });
  try {
    res.json({ success: true, ...(await claim(id, pidOf(req), {
      cardId: Number(req.body?.cardId), marks: req.body?.marks, pressAt: Number(req.body?.pressAt),
      rtt: Number(req.body?.rtt), offset: Number(req.body?.offset), deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId.slice(0, 64) : undefined,
    })) });
  } catch (e) { fail(res, e); }
});

// تصفّح الأوراق الأربع واعتماد واحدة قبل التوزيع (التصفّح يُرسل بعد توقّف السحب، فالحدّ واسع)
const pickLimit = rateLimit({ windowMs: 60_000, max: 3000, keyPrefix: 'bingo-pick', identity: req => String(verifyPlayerToken(String(req.headers.authorization || '').slice(7))?.playerId || ''), identityMax: 120 });
router.post('/pick', pickLimit, authenticatePlayer, gate, async (req: Request, res: Response) => {
  noStore(res);
  const id = gid(req.body?.gameId);
  if (!id) return res.status(400).json({ error: 'اللعبة غير محدّدة' });
  try { res.json({ success: true, ...(await pickOffer(id, pidOf(req), Number(req.body?.idx), req.body?.final === true)) }); } catch (e) { fail(res, e); }
});

router.get('/vouchers/me', authenticatePlayer, gate, async (req: Request, res: Response) => {
  noStore(res);
  try { res.json({ success: true, vouchers: await myVouchers(pidOf(req)) }); } catch (e) { fail(res, e); }
});

// ── الليدر ─────────────────────────────────────────────
router.get('/host/state', authenticate, leaderOrAbove, async (req: Request, res: Response) => {
  noStore(res);
  const id = gid(req.query.game) || (await currentGameId());
  if (!id) return res.json({ success: true, game: null });
  try { res.json({ success: true, ...(await hostState(id)) }); } catch (e) { fail(res, e); }
});
const ACTIONS: HostAction[] = ['open', 'deal', 'start', 'draw', 'auto', 'next', 'end', 'reset', 'unlock', 'decide', 'console', 'sound'];
router.post('/host/action', authenticate, leaderOrAbove, async (req: Request, res: Response) => {
  noStore(res);
  const id = gid(req.body?.gameId);
  const action = String(req.body?.action || '') as HostAction;
  if (!id) return res.status(400).json({ error: 'اللعبة غير محدّدة' });
  if (!ACTIONS.includes(action)) return res.status(400).json({ error: 'فعل غير معروف' });
  if (action === 'reset' && req.user?.role !== 'admin') return res.status(403).json({ error: 'إعادة اللعبة من الصفر للأدمن فقط' });
  try { res.json({ success: true, ...(await hostAction(id, action, req.body || {})) }); } catch (e) { fail(res, e); }
});

// ── ليالي البنجو من جوّال الليدر (قرار المالك 2026-12-01): النوع والمراحل والجوائز ──
router.get('/host/nights', authenticate, leaderOrAbove, async (_req: Request, res: Response) => {
  noStore(res);
  try { res.json({ success: true, nights: await hostNights() }); } catch (e) { fail(res, e); }
});
router.post('/host/night', authenticate, leaderOrAbove, async (req: Request, res: Response) => {
  noStore(res);
  const aid = gid(req.body?.activityId);
  if (!aid) return res.status(400).json({ error: 'الفعاليّة غير محدّدة' });
  try {
    if (req.body?.kind === 'mafia') return res.json({ success: true, ...(await unsetNight(aid)) });
    // 📋 من قالب (templateId) كما هو، أو مع تعديلات فوقه (stages/settings/fqConfig/title/theme)، وapplyPrice لسعره
    const b = req.body || {};
    res.json({ success: true, game: await setupNight(aid, req.user?.id ?? null, {
      templateId: b.templateId, stages: b.stages, settings: b.settings, fqConfig: b.fqConfig, title: b.title, theme: b.theme, applyPrice: b.applyPrice === true,
    }) });
  } catch (e) { fail(res, e); }
});
// المراحل والجوائز: ما بدأ منها يبقى كما هو (الخادم يحفظه)، ويُعدَّل ما بعده ويُضاف
router.put('/host/stages', authenticate, leaderOrAbove, async (req: Request, res: Response) => {
  noStore(res);
  const id = gid(req.body?.gameId);
  if (!id) return res.status(400).json({ error: 'اللعبة غير محدّدة' });
  if (!Array.isArray(req.body?.stages) || !req.body.stages.length) return res.status(400).json({ error: 'مرحلة واحدة على الأقلّ' });
  try { res.json({ success: true, game: await updateGame(id, { stages: req.body.stages }) }); } catch (e) { fail(res, e); }
});

// ── الإدارة ────────────────────────────────────────────
// غرفة الليلة في صفحة تفاصيل الفعاليّة: نوعها (مافيا/بنجو) ولعبة البنجو المربوطة بها إن وُجدت
router.get('/admin/activity/:id', authenticate, leaderOrAbove, async (req: Request, res: Response) => {
  noStore(res);
  const aid = gid(req.params.id); if (!aid) return res.status(400).json({ error: 'فعاليّة غير معروفة' });
  const db = getDB(); if (!db) return res.status(503).json({ error: 'قاعدة البيانات غير متاحة' });
  try {
    const rs = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
    const [a] = rs(await db.execute(sql`SELECT COALESCE(game_kind, 'mafia') AS kind FROM activities WHERE id = ${aid}`));
    if (!a) return res.status(404).json({ error: 'الفعاليّة غير موجودة' });
    const [g] = rs(await db.execute(sql`SELECT id, status FROM bingo_games WHERE activity_id = ${aid} ORDER BY (status <> 'ended') DESC, id DESC LIMIT 1`));
    res.json({ success: true, kind: a.kind, gameId: g ? Number(g.id) : null, gameStatus: g?.status || null });
  } catch (e) { fail(res, e); }
});

router.get('/admin/meta', authenticate, (_req: Request, res: Response) => {
  res.json({ success: true, patterns: PATTERNS.map(p => ({ id: p, label: PATTERN_LABEL[p] })), defaults: DEFAULT_SETTINGS });
});
// ── 📋 قوالب الألعاب: الليدر يقرأها (يختار منها من جوّاله)، والإدارة تكتبها ──
router.get('/admin/templates', authenticate, leaderOrAbove, async (req: Request, res: Response) => {
  noStore(res);
  try { res.json({ success: true, templates: await listTemplates(req.query.all === '1') }); } catch (e) { fail(res, e); }
});
router.post('/admin/templates', authenticate, managerOrAbove, async (req: Request, res: Response) => {
  noStore(res);
  try { res.json({ success: true, template: await saveTemplate(req.body || {}, req.user?.id ?? null), templates: await listTemplates(true) }); } catch (e) { fail(res, e); }
});
router.post('/admin/templates/from-game/:id', authenticate, managerOrAbove, async (req: Request, res: Response) => {
  noStore(res);
  const id = gid(req.params.id); if (!id) return res.status(400).json({ error: 'اللعبة غير محدّدة' });
  try { res.json({ success: true, template: await templateFromGame(id, String(req.body?.name || ''), req.user?.id ?? null) }); } catch (e) { fail(res, e); }
});

router.get('/admin/games', authenticate, leaderOrAbove, async (_req: Request, res: Response) => {
  noStore(res);
  try { res.json({ success: true, games: await listGames() }); } catch (e) { fail(res, e); }
});
router.post('/admin/games', authenticate, managerOrAbove, async (req: Request, res: Response) => {
  try { res.json({ success: true, game: await createGame(req.body || {}, req.user?.id ?? null) }); } catch (e) { fail(res, e); }
});
router.get('/admin/games/:id', authenticate, leaderOrAbove, async (req: Request, res: Response) => {
  noStore(res);
  try { res.json({ success: true, game: await gameDetail(Number(req.params.id)) }); } catch (e) { fail(res, e); }
});
router.put('/admin/games/:id', authenticate, managerOrAbove, async (req: Request, res: Response) => {
  try { res.json({ success: true, game: await updateGame(Number(req.params.id), req.body || {}) }); } catch (e) { fail(res, e); }
});
router.delete('/admin/games/:id', authenticate, adminOnly, async (req: Request, res: Response) => {
  try { res.json({ success: true, ...(await deleteGame(Number(req.params.id))) }); } catch (e) { fail(res, e); }
});
router.get('/admin/prizes', authenticate, leaderOrAbove, async (_req: Request, res: Response) => {
  noStore(res);
  try { res.json({ success: true, prizes: await listPrizes(true) }); } catch (e) { fail(res, e); }
});
router.post('/admin/prizes', authenticate, managerOrAbove, async (req: Request, res: Response) => {
  try { res.json({ success: true, ...(await savePrize(req.body || {})), prizes: await listPrizes(true) }); } catch (e) { fail(res, e); }
});
// القسائم: أيّ موظّف يصرف (الكاشير والليدر)، مرّة واحدة
router.get('/admin/vouchers/:code', authenticate, async (req: Request, res: Response) => {
  noStore(res);
  try { res.json({ success: true, voucher: await findVoucher(String(req.params.code)) }); } catch (e) { fail(res, e); }
});
router.post('/admin/vouchers/redeem', authenticate, async (req: Request, res: Response) => {
  try { res.json({ success: true, voucher: await redeemVoucher(String(req.body?.code || ''), { id: req.user!.id, name: req.user!.displayName || req.user!.username }) }); }
  catch (e) { fail(res, e); }
});

// ── مفتاح النظام: البنجو في واجهة اللاعب للجميع ──────────
async function flagStatus() {
  const db = getDB();
  if (!db) return { enabled: false, by: '', at: null as string | null };
  const r: any = await db.execute(sql`SELECT value FROM wa_runtime_flags WHERE key = ${BINGO_FLAG} LIMIT 1`);
  const v = (r?.rows ?? r ?? [])[0]?.value || {};
  return { enabled: v.enabled === true, by: v.by || '', at: v.at || null };
}
router.get('/flag/admin', authenticate, async (_req: Request, res: Response) => {
  noStore(res);
  try {
    const db = getDB();
    let preview = 0;
    if (db) {
      const r: any = await db.execute(sql`SELECT COUNT(*)::int AS n FROM players p JOIN staff s ON s.id = p.linked_staff_id
        WHERE s.role = 'admin' AND COALESCE(s.is_active, true) AND s.deleted_at IS NULL`);
      preview = (r?.rows ?? r ?? [])[0]?.n ?? 0;
    }
    res.json({ success: true, ...(await flagStatus()), preview });
  } catch (e) { fail(res, e); }
});
router.put('/flag', authenticate, authorize('admin'), async (req: Request, res: Response) => {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'enabled مطلوب (true/false)' });
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });
  try {
    const by = req.user?.displayName || req.user?.username || '';
    await db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at)
      VALUES (${BINGO_FLAG}, ${JSON.stringify({ enabled: req.body.enabled, by, at: new Date().toISOString() })}::jsonb, NOW())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`);
    res.json({ success: true, ...(await flagStatus()) });
  } catch (e) { fail(res, e); }
});

export default router;
