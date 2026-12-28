// ══════════════════════════════════════════════════════
// 📱 مسارات تطبيق اللاعب — Player App Routes
// ⚠️ ترتيب مهم: static routes أولاً ثم parameterized
// ══════════════════════════════════════════════════════

import { Router, type Request, type Response } from 'express';
import { eq, ne, desc, and, sql, inArray, or, isNull, ilike } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { players, playerFollows } from '../schemas/player.schema.js';
import { matchPlayers, matches, sessions } from '../schemas/game.schema.js';
import { bookings, activities, locations, reservations } from '../schemas/admin.schema.js';
import { menuItems } from '../schemas/fnb.schema.js';
import { buildPlayerMenu, effectiveMenuLocation } from './fnb.routes.js';
import { authenticatePlayer, requireConsent } from '../middleware/player-auth.middleware.js';
import { buildDisplayBreakdown } from '../services/progression.service.js';
import { getProgressionConfig } from './progression-settings.routes.js';
import { buildActivityPulse, hasBooking } from '../services/activity-pulse.query.js';
import { ownBookingCond, linkPhoneBookings, listPlayerBookings, claimPhoneBooking } from '../services/booking-link.service.js';

const router = Router();

// ════════════════════════════════════════════
// 🔒 STATIC ROUTES FIRST (قبل /:id)
// ════════════════════════════════════════════

// ── 🏙️ المدينة المطلوبة/الافتراضيّة لطلبٍ من التطبيق ──
// ?cityId= صريحاً، وإلا مدينةُ اللاعب الأساسيّة (?playerId=)، وإلا أوّلُ مدينةٍ فعّالة.
async function pickCity(req: Request): Promise<number | null> {
  const { getCity, defaultCityId } = await import('../services/cities.service.js');
  const raw = parseInt(String(req.query.cityId));
  if (Number.isFinite(raw) && raw > 0 && await getCity(raw)) return raw;
  const pid = parseInt(String(req.query.playerId));
  if (Number.isFinite(pid) && pid > 0) {
    const { getOrInferHomeCity } = await import('../services/season.service.js');
    const home = await getOrInferHomeCity(pid).catch(() => null);
    if (home) return home;
  }
  return defaultCityId();
}

// ── 🏆 GET /leaderboard?cityId=&playerId= (ترتيب الموسم العادي النشط **في مدينة** — من player_season_stats) ──
// ⚠️ لاعبو المدينة فقط (total_matches > 0): بعد بدء موسم جديد يتساوى الجميع على صفر/مُخبر،
// فبلا هذا الشرط تعرض اللوحة خمسين اسماً بترتيبٍ اعتباطي وكأنهم متصدّرون بلا لعب.
router.get('/leaderboard', async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  try {
    const { getActiveRegularSeason, getSeasonLeaderboard } = await import('../services/season.service.js');
    const { listCities, cityNameOf } = await import('../services/cities.service.js');
    const season = await getActiveRegularSeason();
    const cityId = await pickCity(req);
    const cities = (await listCities({ activeOnly: true })).map(c => ({ id: c.id, name: c.name }));
    if (!season || !cityId) {
      return res.json({ success: true, leaderboard: [], cityId, cityName: await cityNameOf(cityId), seasonId: season?.id ?? null, seasonName: season?.name ?? null, cities });
    }
    const rows = await getSeasonLeaderboard(season.id, cityId, 50);
    const leaderboard = rows.map((r: any) => ({
      id: r.playerId, name: r.name, avatarUrl: r.avatarUrl, level: r.level, xp: r.xp,
      rankTier: r.rankTier, rankRR: r.rankRR, totalMatches: r.totalMatches, totalWins: r.totalWins,
    }));
    res.json({ success: true, leaderboard, cityId, cityName: await cityNameOf(cityId), seasonId: season.id, seasonName: season.name, cities });
  } catch (err: any) {
    console.error('❌ leaderboard error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// 🗺️ GET /city-suggestion?lat=&lng= — أيُّ مدينةٍ يقف فيها اللاعب الآن؟
// ══════════════════════════════════════════════════════
// 🔴 اقتراحٌ لا قرار: يُستعمل لاختيار المدينة مسبقاً في ورقة أوّل تشغيل، ولعرض
//    شريطٍ سياقيّ لمن هو في مدينةٍ غير مدينته. لا يُغيّر مدينةً أساسيّة ولا رتبةً
//    ولا يُخفي فعاليّة — الرتبةُ من مكان اللعب، والمدينةُ اختيارُ اللاعب وحدَه.
// 🔴 ولا يُخزَّن شيء: الإحداثيّاتُ تُقرأ في الذاكرة وتُطابَق بدائرةٍ ثمّ تُنسى.
//    (تخزينُ الموقع له مساره الخاصّ بموافقته — /api/fnb/fix.)
// 🔴 وبلا إحداثيّاتٍ صالحة يردّ null بهدوء: حالةُ iOS الموثّقة (إذنٌ ممنوحٌ بلا
//    إحداثيّاتٍ أبداً) يجب أن تُنتج «لا اقتراح» لا خطأً يُعطّل شاشة.
router.get('/city-suggestion', authenticatePlayer, async (req: Request, res: Response) => {
  try {
    const playerId = (req as any).player?.playerId ?? (req as any).player?.id;
    const { resolveCityByCoords } = await import('../services/cities.service.js');
    const hit = await resolveCityByCoords(req.query.lat, req.query.lng);

    let homeCityId: number | null = null;
    const db = getDB();
    if (db && playerId) {
      const [p] = await db.select({ home: players.homeCityId }).from(players).where(eq(players.id, playerId)).limit(1);
      homeCityId = p?.home ?? null;
    }

    res.json({
      success: true,
      cityId: hit?.city.id ?? null,
      cityName: hit?.city.name ?? null,
      distanceKm: hit ? Math.round(hit.distanceKm * 10) / 10 : null,
      homeCityId,
      // 🎯 المفتاحُ الذي تبني عليه الواجهةُ الشريطَ السياقيّ — محسوبٌ في الخادم كي لا تتباعد النسختان
      awayFromHome: !!(hit && homeCityId != null && hit.city.id !== homeCityId),
    });
  } catch (err: any) {
    // اقتراحٌ فاشلٌ ليس عطلاً — الشاشةُ تعمل بلا اقتراح
    console.warn('⚠️ city-suggestion:', err?.message || err);
    res.json({ success: true, cityId: null, cityName: null, distanceKm: null, homeCityId: null, awayFromHome: false });
  }
});

// ── 🏙️ PUT /me/home-city — اختيارُ المدينة الأساسيّة (تفضيلُ عرضٍ فقط، لا يمسّ أيّ احتساب) ──
router.put('/me/home-city', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });
  try {
    const playerId = (req as any).player?.playerId ?? (req as any).player?.id;
    const cityId = parseInt(String(req.body?.cityId));
    const { getCity } = await import('../services/cities.service.js');
    const city = Number.isFinite(cityId) && cityId > 0 ? await getCity(cityId) : null;
    if (!city || !city.isActive) return res.status(400).json({ error: 'المدينة غير موجودة أو معطّلة', code: 'CITY_NOT_FOUND' });
    await db.update(players).set({ homeCityId: city.id, homeCitySource: 'chosen' } as any).where(eq(players.id, playerId));
    // المرآة تتبع المدينة الأساسيّة الجديدة فوراً
    try {
      const { syncPlayerMirror, ensureWelcomeBonusLedger } = await import('../services/season.service.js');
      // 🎁 مَن سجّل بلا مدينة: تُسجَّل مكافأة ترحيبه في الدفتر الآن — قبل أوّل مصالحةٍ تمحوها
      await ensureWelcomeBonusLedger(playerId, city.id);
      await syncPlayerMirror(playerId);
    } catch { /* المرآة توافقٌ خلفيّ — تصحّحها المصالحة التالية */ }
    res.json({ success: true, homeCityId: city.id, homeCityName: city.name });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── 🔎 GET /search?q= — بحث عن لاعب لإرسال دعوة (بالاسم جزئيّاً أو برقم الهاتف تامّاً) ──
// الخصوصيّة: الاسم مطابقة جزئيّة، أمّا الهاتف فمطابقة تامّة حصريّاً (لا تخمين بجزءٍ من الرقم)،
// ولا يُعاد الهاتف في النتائج إطلاقاً. يستبعد الباحث نفسه.
// ── 💬 مجموعةُ الواتساب المناسبة — حسب المدينة والجنس ──
//
// 🔴 القرارُ في الخادم لا في العميلين: القاعدةُ ستتغيّر (مجموعةٌ ثالثة، مدينةٌ
//    رابعة، رابطٌ ينتهي)، ونسختان في فلاتر والويب تعنيان لاعباً في الزرقاء
//    يُوجَّه إلى مجموعتين مختلفتين حسب الجهاز الذي فتح منه.
//
// 🔴 والجنسُ من **الحساب** لا من الطلب: قيمةٌ يرسلها العميلُ تُزوَّر بنقرة،
//    ومجموعةُ الإناث ليست تفصيلاً تجميليّاً.
router.get('/whatsapp-group', authenticatePlayer, async (req: Request, res: Response) => {
  try {
    const acc = (req as any).playerAccount;
    const db = getDB();
    if (!db) throw new Error('DB unavailable');

    void acc;
    // 📣 منذ 2026-09-30 (قرار المالك): القروب العامّ أُلغي، والزرّ يفتح **قناة الواتساب للجميع** —
    //    القاعدةُ الافتراضيّة في wa_groups (يُعدَّل رابطها من لوحة «مجموعات الواتساب»)، وقواعدُ
    //    المناطق لا تُستعمل للزرّ. رابطُ مجموعة (chat.whatsapp.com) في الافتراضيّة لا يُعاد أبداً.
    const { loadRules, WA_CHANNEL_URL } = await import('../lib/city-groups.js');
    const def = (await loadRules()).find(r => r.isActive && r.isDefault);
    const url = def?.url && !/chat\.whatsapp\.com/i.test(def.url) ? def.url : WA_CHANNEL_URL;
    return res.json({ success: true, url, groupName: def?.name || 'قناة مافيا كلوب', matchedById: def?.id ?? null, kind: 'channel' });
  } catch (err: any) {
    console.error('❌ whatsapp-group error:', err.message);
    // 🔴 لا يفشل الزرُّ أبداً: زرٌّ لا يعمل أسوأُ من زرٍّ يفتح المجموعةَ الأعمّ.
    const { GROUP_HARD_FALLBACK } = await import('../lib/city-groups.js');
    return res.json({ success: true, url: GROUP_HARD_FALLBACK, groupName: '', matchedById: null });
  }
});

// ══════════════════════════════════════════════════════
// 📸 «تقبل التصوير؟» — جواب اللاعب (2026-11-01)
// ══════════════════════════════════════════════════════
// الويب وفلاتر يسألان قبل كلّ دخولٍ لغرفة بجوابه السابق مختاراً مسبقاً. enabled=false ⟵ لا سؤال.
// القاصر: بلا تصوير دائماً (يُعرض له تنبيه بدل السؤال)، وحسابه لا يُكتب عليه «يقبل».
router.get('/photo-consent', authenticatePlayer, async (req: Request, res: Response) => {
  try {
    const playerId = (req as any).player?.playerId ?? (req as any).player?.id;
    const pz = await import('../services/photo-zone.service.js');
    // ?roomId= ⟵ غرفة موقع الاختبار تعمل ولو كان المفتاح مطفأً
    let enabled = await pz.photoZoneEnabled();
    const roomId = String(req.query.roomId || '').trim();
    if (!enabled && roomId) {
      const { getRoom } = await import('../game/state.js');
      const st = await getRoom(roomId).catch(() => null);
      if (st) enabled = await pz.zoneEnabledFor(st);
    }
    const a = await pz.readPhotoConsent(playerId);
    res.json({ success: true, enabled, consent: a.consent, isMinor: a.isMinor });
  } catch (err: any) {
    // لا يُحجب الدخول بعطلٍ هنا: بلا سؤال، والخادم يطبّق الافتراضيّ الآمن عند الانضمام
    res.json({ success: true, enabled: false, consent: null, isMinor: false, error: err.message });
  }
});

router.put('/photo-consent', authenticatePlayer, async (req: Request, res: Response) => {
  if (typeof req.body?.consent !== 'boolean') return res.status(400).json({ error: 'consent مطلوب (true/false)' });
  try {
    const playerId = (req as any).player?.playerId ?? (req as any).player?.id;
    const pz = await import('../services/photo-zone.service.js');
    const a = await pz.readPhotoConsent(playerId);
    if (a.isMinor && req.body.consent === true) {
      return res.status(409).json({ error: 'تحت ١٨ سنة: التصوير بموافقة وليّ الأمر — اطلبها من الموجّه', code: 'MINOR' });
    }
    await pz.recordPhotoConsent(playerId, req.body.consent, 'profile');
    res.json({ success: true, consent: req.body.consent, isMinor: a.isMinor });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ══════════════════════════════════════════════════════
// 💬 رابط بوت «الدون» — من الخادم لا من العميلين
// ══════════════════════════════════════════════════════
// كان رقم ميتا مكتوباً في الويب وفلاتر، فتغييره يحتاج إصدار APK. صار الخادم يقرّر.
// 🔒 قرار المالك (2026-10-24): زرّ واتساب في واجهة اللاعب يفتح محادثة **رقم الأعمال** دائماً، أيّاً كان
//    وضع القنوات — الرقم من «القنوات» (cloudRedirect.businessNumber)، واحتياطه الثابت رقم الأعمال نفسه لا رقم ميتا.
//    (الرقم هاتفٌ حقيقيّ: تصله الرسالة حتّى لو تعطّلت البوّابة.) wa.me بلا نصّ ⟵ آمن.
// 🔒 قرار المالك (2026-12-11): الزرّ يفتح رابط المحادثة المختصر (cloudRedirect.chatLink، wa.me/message/…).
//    `url` يبقى wa.me/<رقم> لأنّ تطبيقات الأندرويد المثبّتة تقبل هذا الشكل وحده (وإلّا رجعت لرقمٍ قديم
//    مكتوبٍ فيها)، و`link` هو الرابط المختصر يأخذه الويب والإصدارات الجديدة.
const BUSINESS_BOT_URL = 'https://wa.me/962789842240';
router.get('/whatsapp-bot', authenticatePlayer, async (_req: Request, res: Response) => {
  try {
    const { transportSettings } = await import('../services/wa-transport/settings.js');
    const num = String(transportSettings().cloudRedirect.businessNumber || '').replace(/\D/g, '');
    const intl = num.startsWith('0') ? '962' + num.slice(1) : num;
    const url = intl.length >= 11 ? `https://wa.me/${intl}` : BUSINESS_BOT_URL;
    res.json({ success: true, url, link: transportSettings().cloudRedirect.chatLink || url, channel: 'web' });
  } catch {
    res.json({ success: true, url: BUSINESS_BOT_URL, link: BUSINESS_BOT_URL, channel: 'web' });
  }
});

// ══════════════════════════════════════════════════════
// 👨‍👩‍👦 «تعرّف على العيلة» (ق٥): أفراد العيلة، من راسله اللاعب منهم، ورابط كلٍّ بتحيّته الجاهزة، والهديّة.
//    enabled=false خارج وضع العيلة أو بفردٍ واحد — البطاقة لا تظهر.
// ══════════════════════════════════════════════════════
router.get('/wa-family', authenticatePlayer, async (req: Request, res: Response) => {
  try {
    const { playerFamily } = await import('../services/wa-transport/family.js');
    res.json({ success: true, ...(await playerFamily(req.playerAccount!.playerId)) });
  } catch (e: any) {
    res.json({ success: true, enabled: false, members: [], done: 0, total: 0 });
  }
});

// ══════════════════════════════════════════════════════
// 🔗 GET /public-links — صفحة الروابط العامّة (/links، بايو إنستغرام). بلا تسجيل دخول.
//    أفراد العيلة بأرقامهم العامّة وروابطهم (تحيّة «أهلاً …» تكشف المصدر)، وقناة الواتساب، والهديّة.
//    خارج وضع العيلة: family فارغة، وbot = زرّ الدون القديم (رابط رقم الأعمال).
// ══════════════════════════════════════════════════════
router.get('/public-links', async (req: Request, res: Response) => {
  // 📣 ?from=push: الصفحة فُتحت من إشعار التطبيق ⟵ تحيّة «أهلين …» تكشف ذلك
  const src = req.query.from === 'push' ? 'push' as const : 'links' as const;
  res.set('Cache-Control', 'public, max-age=300');
  let channel = 'https://whatsapp.com/channel/0029VbDvCna8F2p6cjMpJW3d';
  let bot = BUSINESS_BOT_URL;
  let family: any[] = [];
  let reward = { enabled: false, chips: 0 };
  try {
    const { loadRules, WA_CHANNEL_URL } = await import('../lib/city-groups.js');
    const def = (await loadRules()).find(r => r.isActive && r.isDefault);
    channel = def?.url && !/chat\.whatsapp\.com/i.test(def.url) ? def.url : WA_CHANNEL_URL;
  } catch { /* الاحتياط */ }
  try {
    const { transportSettings } = await import('../services/wa-transport/settings.js');
    const t = transportSettings();
    bot = t.cloudRedirect.chatLink || bot;
    const F = await import('../services/wa-transport/family.js');
    const members = F.familyReady() ? F.familyMembers() : [];
    if (members.length >= 2) {
      family = members.map(l => ({
        code: l.code, name: l.persona.name, title: l.persona.title, emoji: l.persona.emoji, color: l.persona.color,
        about: l.persona.about || '', image: (l.persona as any).image || null, link: F.publicMemberLink(l, src),
      }));
      reward = { enabled: !!t.family.reward.enabled && t.family.reward.chips > 0, chips: t.family.reward.chips || 0 };
    }
  } catch { /* بلا عيلة */ }
  res.json({ success: true, family, bot, channel, reward });
});

router.get('/search', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const callerId = req.playerAccount?.playerId;
  const raw = String(req.query.q || '').trim();
  if (raw.length < 2) return res.json({ success: true, results: [] });

  // مطابقة جزئيّة لكليهما (بلا حساسيّة لحالة الأحرف): بالاسم أو بجزءٍ من الرقم — لا يلزم الرقم كاملاً.
  // النتائج لا تُعيد الهاتف إطلاقاً (id/name/avatar فقط).
  const nameQ = raw.replace(/[%_]/g, '');       // تحييد رموز LIKE
  const phoneQ = raw.replace(/[\s%_-]/g, '');   // أرقام/رمز فقط

  try {
    const match = or(ilike(players.name, `%${nameQ}%`), ilike(players.phone, `%${phoneQ}%`));

    const results = await db.select({
      id: players.id,
      name: players.name,
      avatarUrl: players.avatarUrl,
    })
      .from(players)
      .where(callerId ? and(ne(players.id, callerId), match) : match)
      .limit(20);

    res.json({ success: true, results });
  } catch (err: any) {
    console.error('❌ player search error:', err.message);
    res.status(500).json({ error: err.message });
  }
});
// ══════════════════════════════════════════════════════
// ❌ DELETE /book/:activityId — اللاعب يُلغي حجزه بنفسه
// ══════════════════════════════════════════════════════
// 🔴 يمرّ بالمرآة كما يمرّ حذفُ الموظّف: يُحذف صفُّ الحجز **ويُنزَّل وسمُ المتابعة**
//    ويعود صفُّها «غير مثبَّت». وإلّا بقيت المتابعة تقول «له حجز» ولا حجز، فيسقط
//    من العدّ ويُردّ إن حاول الحجز ثانيةً.
// 🔴 حارسان لا ثالث لهما: المدفوع لا يُلغى من التطبيق (مالٌ يحتاج يداً بشريّة)،
//    والفعاليّةُ التي بدأت لا يُنسحب منها — الإلغاء بعد البدء إخلالٌ لا اعتذار.
router.delete('/book/:activityId', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const player = (req as any).playerAccount;
  if (!player?.playerId) return res.status(401).json({ error: 'غير مصادق' });

  const activityId = parseInt(req.params.activityId);
  if (!Number.isFinite(activityId)) return res.status(400).json({ error: 'معرّف غير صالح' });

  try {
    const [act] = await db.select({ id: activities.id, name: activities.name, date: activities.date })
      .from(activities)
      .where(and(eq(activities.id, activityId), isNull(activities.deletedAt)))
      .limit(1);
    if (!act) return res.status(404).json({ error: 'النشاط غير موجود' });

    if (act.date && new Date(act.date).getTime() <= Date.now()) {
      return res.status(409).json({ error: 'بدأت الفعاليّة — تعذّر الإلغاء. كلّم موجّه اللعبة' });
    }

    const [bk] = await db.select()
      .from(bookings)
      .where(and(
        eq(bookings.activityId, activityId),
        isNull(bookings.deletedAt),
        // 🔗 الشرط نفسه الذي تُبنى به قائمة حجوزاته — ما يراه «✅ محجوز» يستطيع إلغاءه
        ownBookingCond(player.playerId, player.phone),
      ))
      .limit(1);
    if (!bk) return res.status(404).json({ error: 'لا حجزَ لك في هذه الفعاليّة' });

    if (bk.isPaid === true && bk.isFree !== true) {
      return res.status(409).json({ error: 'حجزك مدفوع — راجع الإدارة للإلغاء' });
    }

    // ⏳ ق٢ (معتمد 2026-11-21): قاعدةٌ واحدة للتطبيق والدون — الإلغاء الذاتيّ حتّى مهلة «سياسة الحجز»
    //    (٣ ساعات) قبل اللعبة، وبعدها طلبٌ للإدارة. كان التطبيق وحده يلغي حتّى البدء.
    {
      const { bookingPolicyFresh } = await import('../services/booking-policy.service.js');
      const pol = await bookingPolicyFresh();
      if (act.date && new Date(act.date).getTime() - Date.now() < pol.selfCancelHours * 3600e3) {
        try {
          const { sendPushToStaffByPermission } = await import('../services/fcm.service.js');
          sendPushToStaffByPermission('bookings', '⚠️ طلب إلغاء متأخّر (تطبيق)', `${player.name} يطلب إلغاء حجزه في ${act.name} — قبل اللعبة بأقلّ من ${pol.selfCancelHours} ساعات`,
            'booking_cancelled', { activityId: String(activityId), url: `/admin/reservations?activityId=${activityId}` });
        } catch { /* الإشعار خدمةٌ لا شرط */ }
        return res.status(409).json({ error: `بقي أقلّ من ${pol.selfCancelHours} ساعات على اللعبة — وصل طلب إلغائك للإدارة وسيتواصلون معك`, lateCancelRequested: true });
      }
    }

    const appWho = { channel: 'app' as const, actor: String(player.name || `لاعب #${player.playerId}`).slice(0, 120) };
    const Cmd = await import('../services/booking-commands.service.js');
    await Cmd.withActor(appWho, (tx) => tx.update(bookings).set({ deletedAt: new Date() } as any).where(eq(bookings.id, bk.id)));
    // 🧹 عضوٌ في مجموعة عرض يخرج منها، وزيارةٌ مجّانيّة مطبَّقة تعود — الدالّة نفسها لكلّ مسارات الإلغاء
    try { const { afterBookingRemoved } = await import('../services/booking-lifecycle.service.js'); await afterBookingRemoved(bk.id); } catch { /* غير حاجب */ }
    // ❌ م٣ (ق٩): حجز المتابعة لشخصٍ واحد يُلغى بالأمر الموحّد — يظهر تحت «ملغى» بسببه وقناته
    //    (والغياب على الإلغاء المتأخّر داخله). حجزٌ لعدّة أشخاص يعود «غير مثبّت» كما كان:
    //    مرافقوه قد يأتون، والموظّف يقرّر.
    try {
      const rs = await db.select({ id: reservations.id, peopleCount: reservations.peopleCount }).from(reservations).where(and(
        eq(reservations.activityId, activityId), isNull(reservations.deletedAt),
        or(eq(reservations.playerId, player.playerId), player.phone ? eq(reservations.phone, player.phone) : sql`false`),
      ));
      const { onReservationCancelled } = await import('../services/early-price.service.js');
      for (const r of rs) {
        // 🤝 مرافقوه كلّهم أصحابٌ مسمَّون بحجوزاتهم المستقلّة ⟵ إلغاؤه إلغاءٌ كامل، ويُبلَّغون برجوع السعر
        const [ng] = ((await db.execute(sql`SELECT COUNT(m.id)::int AS n FROM booking_groups g JOIN booking_group_members m ON m.group_id = g.id AND m.status IN ('booked', 'pending', 'joined')
           WHERE g.reservation_id = ${r.id} AND g.status <> 'void' AND g.terms->>'split' = 'true'`)) as any).rows as any[];
        const named = Number(ng?.n || 0);
        if (Number(r.peopleCount || 1) - named <= 1) { await Cmd.cancelReservation(r.id, appWho, 'ألغاه اللاعب من التطبيق', { byCustomer: true }); continue; }
        // 💸 في آخر ٦ ساعات = غياب، وغيابٌ استهلكه حجزُه يعود قائماً
        await onReservationCancelled(r.id, { byCustomer: true });
        // 🔗 المرآة — نفس ما يفعله فكُّ التثبيت
        await Cmd.withActor(appWho, (tx) => tx.update(reservations).set({
          appConfirmed: false, appConfirmedAt: null, status: 'pending', updatedAt: new Date(),
        } as any).where(eq(reservations.id, r.id)));
      }
    } catch (e: any) { console.warn('⚠️ app cancel → follow-up:', e?.message); }
    try { const Q = await import('../services/capacity-queue.service.js'); void Q.seatFreed(activityId, 'إلغاء من التطبيق'); } catch { /* تكميليّ */ }

    console.log(`❌ [player-app] اللاعب #${player.playerId} ألغى حجزه في الفعاليّة #${activityId}`);

    // 🔔 الإدارة تعرف بالإلغاء كما تعرف بالحجز — الغيابُ المفاجئ يُربك الطاولة
    try {
      const { sendPushToStaffByPermission } = await import('../services/fcm.service.js');
      sendPushToStaffByPermission(
        'bookings', '❌ إلغاء حجز (تطبيق)',
        `${player.name} ألغى حجزه في ${act.name}`,
        'booking_cancelled', { activityId: String(activityId), url: `/admin/reservations?activityId=${activityId}` },
      );
    } catch { /* الإشعار خدمةٌ لا شرط */ }

    res.json({ success: true, activityId });
  } catch (err: any) {
    console.error('❌ cancel booking error:', err.message);
    res.status(500).json({ error: err.message });
  }
});



// ══════════════════════════════════════════════════════
// 👥 م٥ب: «أصحابي» و«مجموعاتي» والحجز للأصحاب (ق١٥–ق١٨، ق٢٥)
// ══════════════════════════════════════════════════════
const ownerOf = (req: Request) => { const p = (req as any).playerAccount; return { playerId: Number(p.playerId), phone: String(p.phone || ''), name: String(p.name || '') }; };

router.get('/friends', authenticatePlayer, async (req: Request, res: Response) => {
  try { const F = await import('../services/friends.service.js'); res.json({ success: true, ...(await F.friendsOf(ownerOf(req).playerId)) }); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});
router.post('/friends', authenticatePlayer, async (req: Request, res: Response) => {
  try {
    const F = await import('../services/friends.service.js');
    const r = await F.addFriend(ownerOf(req).playerId, { playerId: req.body?.playerId ?? null, name: req.body?.name, phone: req.body?.phone, source: req.body?.source || 'manual' });
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json({ success: true, ...(await F.friendsOf(ownerOf(req).playerId)) });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});
router.delete('/friends/:id', authenticatePlayer, async (req: Request, res: Response) => {
  try { const F = await import('../services/friends.service.js'); await F.removeFriend(ownerOf(req).playerId, parseInt(req.params.id)); res.json({ success: true, ...(await F.friendsOf(ownerOf(req).playerId)) }); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});
router.post('/friends/groups', authenticatePlayer, async (req: Request, res: Response) => {
  try {
    const F = await import('../services/friends.service.js');
    const r = await F.saveGroup(ownerOf(req).playerId, String(req.body?.name || ''), Array.isArray(req.body?.keys) ? req.body.keys : [], req.body?.id ? Number(req.body.id) : null);
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json({ success: true, ...(await F.friendsOf(ownerOf(req).playerId)) });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});
router.delete('/friends/groups/:id', authenticatePlayer, async (req: Request, res: Response) => {
  try { const F = await import('../services/friends.service.js'); await F.deleteGroup(ownerOf(req).playerId, parseInt(req.params.id)); res.json({ success: true, ...(await F.friendsOf(ownerOf(req).playerId)) }); }
  catch (err: any) { res.status(500).json({ error: err.message }); }
});
// معاينة «مين جاي معك؟»: السعر والعرض ومن محجوزٌ أصلاً — قبل الضغط
router.post('/book/preview', authenticatePlayer, async (req: Request, res: Response) => {
  try {
    const F = await import('../services/friends.service.js');
    const r = await F.previewFriendsBooking(ownerOf(req), { activityId: Number(req.body?.activityId), keys: req.body?.keys || [], newFriends: req.body?.newFriends || [], companions: Number(req.body?.companions) || 0 });
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json({ success: true, ...r });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});
// 🤝 «سعر الاثنين»: دعواتٌ تنتظر تأكيده، وسعره الآن في حجوزاته مع أصحابه
router.get('/pair-status', authenticatePlayer, async (req: Request, res: Response) => {
  try {
    const o = ownerOf(req);
    const P = await import('../services/pair-price.service.js');
    const { kunyaFirst } = await import('../services/friends.service.js');
    const { fmtWhen } = await import('../services/booking-offers.service.js');
    const [inv, mine] = await Promise.all([P.pendingPairInvites({ phone: o.phone, playerId: o.playerId }), P.pairStatusFor(o)]);
    res.json({ success: true,
      invites: inv.filter((i) => i.token && i.status === 'booked').map((i) => ({ token: i.token, activityId: i.activityId, activityName: i.activityName, when: fmtWhen(i.when), ownerName: kunyaFirst(i.ownerName), half: i.half, base: i.base })),
      // ضمّه صاحبه برقمه قبل أن يحجز هو ⟵ حجزُه نفسه تأكيد، فلا يُسأل «معك صاحبك؟»
      expected: inv.filter((i) => i.status === 'pending').map((i) => ({ activityId: i.activityId, ownerName: kunyaFirst(i.ownerName), half: i.half, base: i.base })),
      mine });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});
// أضف أصحاباً لحجزٍ قائم (أو مرافقين برمز انضمام)
router.post('/book/:activityId/friends', authenticatePlayer, requireConsent, async (req: Request, res: Response) => {
  const activityId = parseInt(req.params.activityId);
  if (!Number.isFinite(activityId)) return res.status(400).json({ error: 'معرّف غير صالح' });
  try {
    const db = getDB()!;
    const o = ownerOf(req);
    const [mine] = await db.select({ id: reservations.id }).from(reservations).where(and(eq(reservations.activityId, activityId), isNull(reservations.deletedAt),
      or(eq(reservations.playerId, o.playerId), o.phone ? eq(reservations.phone, o.phone) : sql`false`))).limit(1);
    if (!mine) return res.status(404).json({ error: 'احجز لنفسك أوّلاً ثمّ أضف أصحابك' });
    const { bookingPolicyFresh } = await import('../services/booking-policy.service.js');
    const pol = await bookingPolicyFresh();
    const [act] = await db.select({ date: activities.date }).from(activities).where(eq(activities.id, activityId)).limit(1);
    // 🤝 عرض «سعر الاثنين» مفتوح ⟵ إضافة صاحبه مسموحة حتّى بداية الفعاليّة
    const { splitOfferFor } = await import('../services/booking-offers.service.js');
    const so = await splitOfferFor({ activityId, phone: o.phone, playerId: o.playerId });
    if (!so && act?.date && new Date(act.date).getTime() - Date.now() < pol.changeHours * 3600e3) return res.status(409).json({ error: `بقي أقلّ من ${pol.changeHours} ساعات — التعديل عبر الإدارة` });
    const F = await import('../services/friends.service.js');
    const r = await F.bookForFriends(o, { activityId, keys: req.body?.keys || [], newFriends: req.body?.newFriends || [], companions: Number(req.body?.companions) || 0, payer: req.body?.payer === 'owner' ? 'owner' : 'each' });
    if (!r.ok) return res.status(409).json({ error: r.error });
    res.json({ success: true, ...r });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});
// 🎟️ رمز انضمامٍ لمرافقين بلا اسم (ق٢٥) — ورسالةٌ جاهزة للتحويل
router.post('/book/:activityId/join-code', authenticatePlayer, async (req: Request, res: Response) => {
  const activityId = parseInt(req.params.activityId);
  try {
    const db = getDB()!;
    const o = ownerOf(req);
    const [mine] = await db.select({ id: reservations.id, people: reservations.peopleCount }).from(reservations).where(and(eq(reservations.activityId, activityId), isNull(reservations.deletedAt),
      or(eq(reservations.playerId, o.playerId), o.phone ? eq(reservations.phone, o.phone) : sql`false`))).limit(1);
    if (!mine) return res.status(404).json({ error: 'لا حجز لك في هذه الفعاليّة' });
    const F = await import('../services/friends.service.js');
    const seats = Math.max(1, Math.min(10, Number(req.body?.seats) || Math.max(1, Number(mine.people || 1) - 1)));
    const code = await F.createJoinCode(Number(mine.id), seats);
    if (!code) return res.status(500).json({ error: 'تعذّر إنشاء الرمز' });
    const [act] = await db.select({ name: activities.name, date: activities.date }).from(activities).where(eq(activities.id, activityId)).limit(1);
    const { fmtWhen } = await import('../services/early-price.service.js');
    res.json({ success: true, code, message: F.joinMessage(code, o.name, String(act?.name || ''), fmtWhen(new Date(act?.date as any).getTime())) });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ── 🎟️ POST /book — حجز نشاط (لنفسه، ومعه أصحابه إن اختارهم — م٥ب) ──
//
// 🔴 أُلغي حجبُ الاستبيان (قرارُ المالك). كان المُسنَدُ الحاجب يقيس على
//    الإنتاج ٢١٥ من ٢٤١ لاعباً نشطاً محجوبين في اللحظة نفسِها — تسعةً من كلّ
//    عشرة — ولم يكن في النظام كلِّه مسارٌ يفكّ الحجب: مسارا الاستبيان
//    الإداريّان كلاهما GET. أي حاجزٌ بلا مفتاح، تسعَ ليالٍ من كلّ عشر.
//    الاستبيانُ يبقى تذكيراً بإشعار، ولا يمنع حجزاً ولا انضماماً.
router.post('/book', authenticatePlayer, requireConsent, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const { activityId } = req.body;
  const player = (req as any).playerAccount;

  if (!activityId) return res.status(400).json({ error: 'activityId مطلوب' });
  if (!player) return res.status(401).json({ error: 'غير مصادق' });

  try {
    // التحقق من النشاط
    const actRows = await db.select().from(activities)
      .where(and(eq(activities.id, activityId), isNull(activities.deletedAt))).limit(1);

    if (actRows.length === 0) return res.status(404).json({ error: 'النشاط غير موجود' });
    const activity = actRows[0];

    // 🚫 الفحص نفسه الذي يستعمله الدون: ملغاةٌ أو منتهيةٌ لا تُحجز (الغرفة الحيّة تُحجز دائماً).
    //    الواجهة كانت تُخفيها وحدها، والخادم يقبل حجزها لو وصله الطلب (خطّة التوحيد، م١).
    {
      const { notBookable } = await import('../services/whatsapp-bot.service.js');
      const nb = await notBookable(db, Number(activityId));
      if (nb) return res.status(409).json({ error: nb.cancelled ? 'أُلغيت هذه الفعاليّة — لا حجز فيها' : nb.ended ? 'انتهت هذه الفعاليّة — لا حجز فيها' : 'الفعاليّة غير متاحة للحجز' });
    }

    // 🎟️ الحجز مفتوح بلا سقف (قرار تشغيلي): اللاعبون يتناوبون بين الألعاب،
    // فالعبرة بالحضور الفعلي لا بعدد الحجوزات. سعة المقاعد تخص الغرفة فقط
    // (انظر services/capacity.service.ts — شجرة قرار سعة الغرفة).

    // التحقق من عدم الحجز المسبق (بالهاتف أو playerId) — بالشرط نفسه الذي تُبنى به قائمة حجوزاته
    const existingBooking = await db.select({ id: bookings.id })
      .from(bookings)
      .where(and(
        eq(bookings.activityId, activityId),
        isNull(bookings.deletedAt),
        ownBookingCond(player.playerId, player.phone),
      ))
      .limit(1);

    // 🤝 عرض «سعر الاثنين»: لا حجز فرديّ قبل أن يُسأل «جاي معك صاحبك؟» ويعرف الشرط. التطبيق الجديد يرسل
    //    جوابه (companion)، والقديم لا يعرف السؤال ⟵ يُردّ مرّةً بنصّ السؤال، وضغطتُه الثانية جوابٌ «لحالي».
    if (!existingBooking.length && player.playerId && req.body?.companion !== 'solo'
      && !(Array.isArray(req.body?.keys) && req.body.keys.length) && !(Array.isArray(req.body?.newFriends) && req.body.newFriends.length)) {
      const { splitOfferFor } = await import('../services/booking-offers.service.js');
      const { pendingPairInvites } = await import('../services/pair-price.service.js');
      const so = await splitOfferFor({ activityId: Number(activityId), phone: player.phone, playerId: player.playerId });
      if (so && !(await pendingPairInvites({ phone: player.phone, playerId: player.playerId, activityId: Number(activityId) })).length) {
        const { getAux, setAux } = await import('../config/redis.js');
        const key = `pairask:${player.playerId}:${activityId}`;
        const asked: any = await getAux(key).catch(() => null);
        if (!asked || Date.now() - Number(asked.at || 0) > 30 * 60e3 || req.body?.companion === 'friend') {
          await setAux(key, { at: Date.now() }).catch(() => {});
          const ar = (x: number) => String(x).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]).replace('.', '٫');
          return res.status(409).json({ askCompanion: true, pair: so,
            error: `جاي معك صاحبك؟ إذا أكّدتوا حجزكم الاثنين بتصير دخوليّة كل واحد ${ar(so.half)} د.أ بدل ${ar(so.base)}.\n\nمعك صاحبك: افتح «مين جاي معك؟» وضيفه، ولازم يأكّد حجزه هو كمان.\nلحالك: اضغط تأكيد الحجز كمان مرّة.` });
        }
      }
    }

    if (existingBooking.length > 0) {
      // 👥 حجزٌ أنشأه صاحبٌ له ضمن مجموعة عرض ⟵ حجزُه من التطبيق = تأكيدُه بنفسه، لا «محجوز مسبقاً»
      try {
        const { acceptByAppBooking } = await import('../services/booking-offers.service.js');
        const acc = await acceptByAppBooking({ playerId: player.playerId ?? null, phone: player.phone, activityId });
        if (acc) return res.status(201).json({ success: true, booking: acc, loyalty: null, groupAccepted: true });
      } catch (e: any) { console.warn('⚠️ group accept on app booking:', e?.message); }
      // 🔗 حجزٌ أُدخل برقمه قبل أن يكون له حساب ⟵ يُربط به الآن ويُعاد «تمّ».
      //    كان يُردّ «محجوز مسبقاً» والتطبيق لا يعرض له حجزاً ولا زرّ دخول (فعاليّة ٣٩٢).
      if (player.playerId) {
        try {
          const claimed = await claimPhoneBooking(player.playerId, player.phone, activityId);
          if (claimed) return res.status(201).json({ success: true, booking: claimed, loyalty: null, linked: true });
        } catch (e: any) { console.warn('⚠️ claim phone booking:', e?.message); }
      }
      return res.status(409).json({ error: 'محجوز مسبقاً لهذا النشاط' });
    }

    // 🪑 م٥ج (ق١): فعاليّةٌ سقفها مشغَّل وامتلأت ⟵ قائمة الانتظار بالدور (لا مقعد في التطبيق بعد).
    //    السقف مطفأ (الافتراض) ⟵ بلا سقف كما كان. حجزٌ أدخلته الإدارة له مسبقاً يُربط ولا ينتظر.
    try {
      const Q = await import('../services/capacity-queue.service.js');
      if (await Q.capEnabled(activityId)) {
        const [mine] = await db.select({ id: reservations.id, status: reservations.status }).from(reservations).where(and(
          eq(reservations.activityId, activityId), isNull(reservations.deletedAt),
          or(player.playerId ? eq(reservations.playerId, player.playerId) : sql`false`, player.phone ? eq(reservations.phone, player.phone) : sql`false`),
        )).limit(1);
        const pos = async (id: number) => ((await Q.queueOf(activityId)).find((x: any) => Number(x.id) === id)?.position) ?? null;
        if (mine?.status === 'waitlist') {
          return res.status(409).json({ error: `أنت على قائمة الانتظار${(await pos(mine.id)) ? ` بالدور ${await pos(mine.id)}` : ''} — بنبلغك أوّل ما يفضى مقعد`, waitlisted: true });
        }
        if (!mine && !(await Q.fits(activityId, 1)).ok) {
          const [w] = await db.insert(reservations).values({
            activityId, contactName: player.name, phone: player.phone || '', peopleCount: 1, playerId: player.playerId ?? null,
            status: 'waitlist', notes: '⏳ قائمة انتظار — الفعاليّة ممتلئة (حجز من التطبيق)', createdBy: 'player-app',
          } as any).returning({ id: reservations.id });
          // ق٢١: السعر يُقفل لحظة دخول الانتظار
          try { const { applyOnNewReservation } = await import('../services/early-price.service.js'); await applyOnNewReservation(w.id); } catch { /* تكميليّ */ }
          try {
            const { sendPushToStaffByPermission } = await import('../services/fcm.service.js');
            sendPushToStaffByPermission('bookings', '⏳ قائمة انتظار (تطبيق)', `${player.name} — الفعاليّة ممتلئة`, 'reservation', { url: `/admin/reservations?activityId=${activityId}` });
          } catch { /* خدمة */ }
          return res.status(409).json({ error: `الفعاليّة ممتلئة — سجّلناك على قائمة الانتظار${(await pos(w.id)) ? ` بالدور ${await pos(w.id)}` : ''}، وبنبلغك أوّل ما يفضى مقعد`, waitlisted: true });
        }
      }
    } catch (e: any) { console.warn('⚠️ app cap check:', e?.message); }

    // التحقق من حالة الحساب المجاني
    let isFreeAccount = false;
    // 🤝 حجز مع صاحبه على عرض «سعر الاثنين» ⟵ زيارة الولاء تبقى له: الدخول المجّانيّ يكسر الزوج فيدفع صاحبه كاملاً
    if ((req.body?.keys?.length || req.body?.newFriends?.length) && req.body?.useLoyaltyReward !== false) {
      const { splitOfferFor } = await import('../services/booking-offers.service.js');
      if (await splitOfferFor({ activityId: Number(activityId), phone: player.phone, playerId: player.playerId ?? null })) req.body.useLoyaltyReward = false;
    }
    if (player.playerId) {
      const pRow = await db.select({ isFreeAccount: players.isFreeAccount }).from(players).where(eq(players.id, player.playerId)).limit(1);
      isFreeAccount = pRow[0]?.isFreeAccount || false;
    }

    // إنشاء الحجز (count=1 دائماً — لنفسه فقط)
    // 🔴 offerId هو **فهرس** في locations.offers، وصفرٌ فهرسٌ صحيح.
    //    كان الشرط `offerId ? [offerId] : []` يبتلع الاختيار الأول صامتاً:
    //    فاللاعب الذي يختار أول باقة يُسجَّل كمن لم يختر شيئاً — يختفي من
    //    تقرير مبيعات الإضافات، وتُتخطّى بوّابة سعر التذكرة في اللوبي التي
    //    تمنع الدخول عند دفعٍ ناقص. وُجد بالاختبار من التطبيق.
    const rawOfferId = req.body.offerId;
    const offerId = Number.isInteger(rawOfferId) && rawOfferId >= 0 ? rawOfferId : null;
    const result = await db.insert(bookings).values({
      activityId,
      name: player.name,
      phone: player.phone,
      count: 1,
      isPaid: isFreeAccount,
      paidAmount: '0',
      isFree: isFreeAccount,
      playerId: player.playerId,
      createdBy: 'player-app',
      offerItems: offerId === null ? [] : [offerId],
    } as any).returning();

    // 👥 صاحبٌ سجّله برقمه في مجموعة عرض قبل أن يكون له حساب ⟵ يُربط بها تلقائيّاً
    try {
      const { linkOnAppBooking } = await import('../services/booking-offers.service.js');
      await linkOnAppBooking({ playerId: player.playerId ?? null, phone: player.phone, activityId, bookingId: result[0].id });
    } catch (e: any) { console.warn('⚠️ group link on app booking:', e?.message); }

    let newAppResId: number | null = null;   // صفّ متابعةٍ أنشأه هذا الحجز (لا القائم مسبقاً) — له يُقفل المبكّر
    // 📋 حجز المتابعة: حجز اللاعب بنفسه من التطبيق = تثبيتٌ تلقائيّ (أقوى تأكيدٍ من ردّ الواتساب).
    // إن وُجد حجزٌ مُدخَل مسبقاً (يدويّاً) → يُوسم ويُثبَّت ويُربط بحسابه. وإن لم يوجد → يُنشأ
    // «مثبّتاً» مباشرةً (لا «غير مثبّت») بالوسم نفسه.
    try {
      const existingRes = await db.select({ id: reservations.id, status: reservations.status, playerId: reservations.playerId })
        .from(reservations)
        .where(and(
          eq(reservations.activityId, activityId),
          isNull(reservations.deletedAt),
          or(
            player.playerId ? eq(reservations.playerId, player.playerId) : sql`false`,
            player.phone ? eq(reservations.phone, player.phone) : sql`false`,
          ),
        ))
        .limit(1);
      let confirmResId: number | null = null;
      if (existingRes.length === 0) {
        const [ins] = await db.insert(reservations).values({
          activityId,
          contactName: player.name,
          phone: player.phone || '',
          peopleCount: 1,
          playerId: player.playerId ?? null,
          status: 'confirmed',   // ✅ تثبيت تلقائيّ لحجز التطبيق
          notes: 'حجز تلقائيّ من تطبيق اللاعب',
          createdBy: 'player-app',
          appConfirmed: true,
          appConfirmedAt: new Date(),
        } as any).returning({ id: reservations.id });
        confirmResId = ins?.id ?? null;
        newAppResId = confirmResId;
      } else {
        const ex = existingRes[0];
        await db.update(reservations).set({
          appConfirmed: true,
          appConfirmedAt: new Date(),
          // رفع «غير مثبّت» إلى «مثبّت» فقط — الحالات الأقوى (paid_all القديمة) تبقى كما هي
          ...(ex.status === 'pending' ? { status: 'confirmed' } : {}),
          // مطابقة بالهاتف بلا ربط؟ اربطه بحسابه الآن
          ...(!ex.playerId && player.playerId ? { playerId: player.playerId } : {}),
          updatedAt: new Date(),
        } as any).where(eq(reservations.id, ex.id));
        console.log(`📱 Reservation #${ex.id} app-confirmed by player booking (activity ${activityId})`);
        confirmResId = ex.id;
      }
      // 📋 رسالة التثبيت فوراً (القرار ١) — حجزٌ بقي على قائمة الانتظار لا يُرسل له (الجدولة تفحص الحالة)
      if (confirmResId) {
        const { scheduleReservationConfirm } = await import('../services/reservation-confirm.service.js');
        await scheduleReservationConfirm(confirmResId, 'app');
      }
    } catch (e: any) {
      console.warn('⚠️ auto-reservation on player booking failed:', e?.message);
    }

    // 🎟️ بطاقة الولاء: هل يُحتسب هذا الحجز ختماً؟ وهل لديه زيارة مجّانيّة تُطبَّق؟
    let loyalty: any = null;
    // 💸 ق٣: السعر المبكّر في التطبيق إن أضاف المالك «التطبيق» لقنوات العرض — يُقفل قبل حكم الختم
    //    (المبكّر بلا ختم). وزيارة الولاء حصريّة (ق١٣): من طلبها (الافتراض) لا يأخذ المبكّر معها.
    let earlyApplied: any = null;
    if (newAppResId && !isFreeAccount) {
      try {
        let wantsVisit = false;
        if (player.playerId && req.body?.useLoyaltyReward !== false) {
          const L = await import('../services/loyalty.service.js');
          const cfg = await L.getLoyaltyConfig();
          wantsVisit = cfg.enabled && cfg.rewards.freeVisit.enabled && L.isLocationEnabled(cfg, activity.locationId ?? null)
            && !!(await L.availableReward(Number(player.playerId), 'free_visit'));
        }
        if (!wantsVisit) { const { applyOnNewReservation } = await import('../services/early-price.service.js'); earlyApplied = await applyOnNewReservation(newAppResId); }
      } catch (e: any) { console.warn('⚠️ app early price:', e?.message); }
    }
    try {
      const { bookingOutcome, applyFreeVisit } = await import('../services/loyalty.service.js');
      loyalty = await bookingOutcome(player.playerId, { id: activity.id, date: activity.date as any, locationId: activity.locationId ?? null }, new Date(result[0].createdAt || Date.now()));
      if (loyalty && player.playerId && req.body?.useLoyaltyReward !== false && !isFreeAccount) {
        const fv = await applyFreeVisit(player.playerId, result[0].id, { id: activity.id, name: activity.name, basePrice: activity.basePrice as any });
        loyalty.freeVisitApplied = fv.applied; if (fv.applied) { loyalty.rewardId = fv.rewardId; result[0].isFree = true; result[0].isPaid = true; }
      }
    } catch (e: any) { console.warn('⚠️ loyalty on booking:', e?.message); }

    // 👥 م٥ب: «مين جاي معك؟» — أصحابٌ بأسمائهم ومرافقون، بالأمر نفسه الذي يستعمله الدون
    let friends: any = null;
    const fk = Array.isArray(req.body?.keys) ? req.body.keys : []; const nf = Array.isArray(req.body?.newFriends) ? req.body.newFriends : [];
    const comp = Math.max(0, Math.trunc(Number(req.body?.companions) || 0));
    if (fk.length || nf.length || comp) {
      try {
        const F = await import('../services/friends.service.js');
        friends = await F.bookForFriends({ playerId: Number(player.playerId), phone: String(player.phone || ''), name: String(player.name || '') },
          { activityId, keys: fk, newFriends: nf, companions: comp, payer: req.body?.payer === 'owner' ? 'owner' : 'each' });
      } catch (e: any) { friends = { ok: false, error: e?.message }; }
    }
    res.status(201).json({ success: true, booking: result[0], loyalty, friends, earlyPrice: earlyApplied?.applied ? { price: earlyApplied.price, base: earlyApplied.base, name: earlyApplied.name } : null });

    // 🔔 Push للموظفين (حجز جديد من تطبيق اللاعب) + تأكيد للاعب
    import('../services/fcm.service.js').then(({ sendPushToStaffByPermission, sendPushToPlayer }) => {
      sendPushToStaffByPermission('bookings', '🎟️ حجز جديد (تطبيق)', `${player.name} حجز في ${activity.name}`, 'new_booking', {
        targetId: `booking-${result[0].id}`,
        url: `/admin/reservations?activityId=${activity.id}`,
      });
      if (player.playerId) {
        sendPushToPlayer(player.playerId, '✅ تم الحجز', `تم تأكيد حجزك في ${activity.name}`, 'booking_confirmed', {
          activityId,
          url: '/player/home',
        });
      }
    }).catch(() => {});
  } catch (err: any) {
    console.error('❌ book error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── 📅 GET /activities/upcoming — الأنشطة القادمة ──
router.get('/activities/upcoming', async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const playerIdParam = parseInt(req.query.playerId as string);

  try {
    // جلب الأنشطة مع بيانات المكان
    const rows = await db.select({
      id: activities.id,
      name: activities.name,
      date: activities.date,
      description: activities.description,
      basePrice: activities.basePrice,
      status: activities.status,
      locationId: activities.locationId,
      maxCapacity: activities.maxCapacity,
      difficulty: activities.difficulty,
      enabledOfferIds: activities.enabledOfferIds,
      // 🗓️ برنامج الليلة كما كتبه الأدمن — يعرضه اللاعب ليعرف متى يحضر.
      //    خطّةٌ مكتوبة لا تُشتقّ من الغرف (انظر تعليق العمود في المخطّط)،
      //    وقد يكون فارغاً فتختفي القائمة عند اللاعب.
      gameSchedule: activities.gameSchedule,
      locationName: locations.name,
      locationRegion: locations.region,
      locationMapUrl: locations.mapUrl,
      locationOffers: locations.offers,
      isTestLocation: locations.isTestLocation,
      cityId: locations.cityId,
    })
      .from(activities)
      .leftJoin(locations, eq(activities.locationId, locations.id))
      .where(and(
        or(eq(activities.status, 'planned'), eq(activities.status, 'active')),
        isNull(activities.deletedAt)
      ))
      // 🔴 الأقربُ موعداً أوّلاً: القائمة تُقرأ من أعلاها، ومَن يفتحها الليلة
      //    يريد ليلته لا ليلةَ الشهر القادم. (كان desc فيتصدّرها الأبعد.)
      .orderBy(activities.date);

    // فلترة أنشطة الاختبار: لا تظهر إلا لحسابات الاختبار
    let isTestUser = false;
    let homeCityId: number | null = null;
    if (playerIdParam) {
      const [playerRow] = await db.select({ isTestAccount: players.isTestAccount, homeCityId: players.homeCityId })
        .from(players).where(eq(players.id, playerIdParam)).limit(1);
      isTestUser = playerRow?.isTestAccount || false;
      homeCityId = playerRow?.homeCityId ?? null;
      if (homeCityId == null) {
        // تُستنتج من تاريخ اللعب (وتُخزَّن) — لاعبٌ بلا تاريخ يبقى بلا مدينة فيرى الكلّ ويُسأل في التطبيق
        try { const { getOrInferHomeCity } = await import('../services/season.service.js'); homeCityId = await getOrInferHomeCity(playerIdParam); } catch { /* الكلّ */ }
      }
    }

    // 🏙️ فلتر المدينة: ?cityId=<id> | all؛ الافتراضيّ مدينةُ اللاعب الأساسيّة إن وُجدت، وإلا الكلّ (قرار ٥ — افتراضٌ لا قيد)
    const { listCities, cityMap } = await import('../services/cities.service.js');
    const cm = await cityMap();
    const cityParam = String(req.query.cityId ?? '').trim();
    let appliedCityId: number | null = null;
    if (cityParam && cityParam !== 'all') {
      const n = parseInt(cityParam);
      appliedCityId = Number.isFinite(n) && cm.has(n) ? n : null;
    } else if (!cityParam) {
      appliedCityId = homeCityId;
    }
    const cities = (await listCities({ activeOnly: true })).map(c => ({ id: c.id, name: c.name }));

    const filtered = (isTestUser
      ? rows  // حساب اختبار → يرى كل شيء
      : rows.filter(r => !r.isTestLocation))  // حساب عادي → يخفي أنشطة الاختبار
      .filter(r => appliedCityId == null || r.cityId === appliedCityId)
      .map(r => ({ ...r, cityName: r.cityId != null ? (cm.get(r.cityId)?.name ?? null) : null }));

    // 🍽️ أيّ الأماكن لديها منيو متاح؟ (استعلامٌ واحد — لتمييز الفعاليّات التي يُعرض فيها زرّ المنيو)
    const menuLocRows = await db.selectDistinct({ locationId: menuItems.locationId })
      .from(menuItems)
      .where(and(eq(menuItems.isAvailable, true), isNull(menuItems.deletedAt)));
    const menuLocIds = new Set(menuLocRows.map(r => r.locationId));
    // 🧪 الاستعارة تنعكس هنا أيضاً: موقع اختبارٍ بلا أصنافٍ خاصّة كان يفقد زرّ
    //    المنيو أصلاً — فيبدو الاختبار «معطّلاً» وهو يعمل. خريطة استعارةٍ واحدة.
    const borrowRows = await db.select({ id: locations.id, src: locations.menuSourceLocationId })
      .from(locations)
      .where(and(eq(locations.isTestLocation, true), isNull(locations.deletedAt)));
    // مصدرٌ محذوفٌ يُسقط الاستعارة هنا كما يُسقطها effectiveMenuLocation — وإلّا
    // أضاء الزرّ على منيو الموقع نفسه الفارغ
    const srcIds = [...new Set(borrowRows.map(r => r.src).filter(Boolean))] as number[];
    const liveSrc = srcIds.length
      ? new Set((await db.select({ id: locations.id }).from(locations)
          .where(and(inArray(locations.id, srcIds), isNull(locations.deletedAt)))).map(r => r.id))
      : new Set<number>();
    const borrowMap = new Map(borrowRows.filter(r => r.src && liveSrc.has(r.src)).map(r => [r.id, r.src as number]));

    // 👥 عدد الحاجزين — من المصدر الموحّد، دفعةً واحدة لكلّ الفعاليّات.
    // 🔴 كان هنا `SUM(bookings.count)` وحده داخل حلقة: لا يرى متابعةَ الحجوزات،
    //    فمن أُدخل يدويّاً بلا حساب ومرافقو اللاعبين يختفون من الرقم الذي يقرؤه
    //    اللاعب ليقرّر أفيه مجالٌ أم لا. (فعاليّة ٢٢٤: ٢٠ معروضاً و٢٧ حقيقةً.)
    const { countBookedPeopleBatch } = await import('../services/booking-count.service.js');
    const bookedMap = await countBookedPeopleBatch(filtered.map((a: any) => a.id));

    // 🎟️ بطاقة الولاء: ساعة القطع لكلّ فعاليّة (null عند إيقاف الميزة أو خارج أماكنها — فلا يظهر شيء)
    let loyaltyCfg: any = null;
    try { const { activityHints } = await import('../services/loyalty.service.js'); const h = await activityHints(); loyaltyCfg = h.enabled ? h.cfg : null; } catch { /* بلا تلميح */ }
    const { cutoffFor: loyaltyCutoff, isLocationEnabled: loyaltyLoc } = await import('../services/loyalty.service.js');

    // 🎁 م٧: عروض المجموعة الفعّالة على كلّ فعاليّة — يراها اللاعب قبل الحجز (اللمة احلا: ٢ بسعر ١)
    let groupBadges = new Map<number, any>();
    try { const { offerBadgesFor } = await import('../services/booking-offers.service.js'); groupBadges = await offerBadgesFor(filtered.map((a: any) => Number(a.id))); } catch { /* بلا عروض */ }
    // 🎱 نوع الفعاليّة: مافيا أو بنجو (البنجو يُحجز بالمنطق نفسه)
    let kinds = new Map<number, string>();
    try { const { gameKinds } = await import('../services/bingo.service.js'); kinds = await gameKinds(filtered.map((a: any) => Number(a.id))); } catch { /* مافيا */ }
    const enriched = await Promise.all(filtered.map(async (act) => {

      // 🎯 توحيد 2026-08-06: العروض مسارٌ مهجور يخدم الفعاليّات القديمة فقط.
      // لا يُعرض عرضٌ إلا إذا اختاره الأدمن صراحةً — أُلغيت قاعدة «الفارغ = اعرض الكل»
      // كي لا ترث الفعاليّات الجديدة عروض المكان القديمة (الكتالوج الآن هو المنيو).
      const allOffers: any[] = Array.isArray(act.locationOffers) ? act.locationOffers : [];
      const enabledIds: number[] = Array.isArray(act.enabledOfferIds) ? act.enabledOfferIds : [];
      const activeOffers = enabledIds.length > 0
        ? allOffers.filter((_: any, idx: number) => enabledIds.includes(idx))
        : [];

      return {
        ...act,
        locationOffers: activeOffers,
        // 🍽️ للاعب: زرّ استعراض المنيو وقت الحجز — بالمنيو الفعّال (قد يكون مستعاراً)
        hasMenu: act.locationId ? menuLocIds.has(borrowMap.get(act.locationId) ?? act.locationId) : false,
        bookedCount: bookedMap.get(act.id) ?? 0,
        maxPlayers: act.maxCapacity || 20,
        loyaltyCutoffAt: loyaltyCfg && loyaltyLoc(loyaltyCfg, act.locationId) ? loyaltyCutoff(loyaltyCfg, act.date as any).toISOString() : null,
        loyaltyMinLeadHours: loyaltyCfg && loyaltyLoc(loyaltyCfg, act.locationId) ? loyaltyCfg.minLeadHours : null,
        groupOffer: groupBadges.get(Number(act.id)) || null,
        gameKind: kinds.get(Number(act.id)) || 'mafia',
      };
    }));

    res.json({ success: true, activities: enriched, cityId: appliedCityId, homeCityId, cities });
  } catch (err: any) {
    console.error('❌ activities/upcoming error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── 🍽️ GET /locations/:locId/menu — استعراض منيو المكان وقت الحجز (عرضٌ فقط) ──
// 🎯 توحيد 2026-08-06: المنيو هو الكتالوج الوحيد، فيراه اللاعب قبل الحجز ليعرف
// ماذا يقدّم المكان وبكم. **بلا طلب** — الطلب يبقى داخل نافذته (ساعة قبل ← 12 بعد).
// مفتوحٌ بلا مصادقة كبقيّة مسارات الاستكشاف، ولا يكشف حصّة النادي إطلاقاً.
router.get('/locations/:locId/menu', async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });
  const locId = parseInt(req.params.locId);
  if (!Number.isFinite(locId)) return res.status(400).json({ error: 'معرّف غير صالح' });
  try {
    const [loc] = await db.select({ id: locations.id, name: locations.name })
      .from(locations).where(and(eq(locations.id, locId), isNull(locations.deletedAt))).limit(1);
    if (!loc) return res.status(404).json({ error: 'المكان غير موجود' });
    // 🧪 الاستعارة: موقع الاختبار يعرض منيو مصدره — وباسم المصدر ليصدُق العنوان
    const effLocId = await effectiveMenuLocation(db, locId);
    let displayName = loc.name;
    if (effLocId !== locId) {
      const [src] = await db.select({ name: locations.name }).from(locations)
        .where(eq(locations.id, effLocId)).limit(1);
      if (src) displayName = `${src.name} (تجربة)`;
    }
    res.json({ success: true, locationName: displayName, items: await buildPlayerMenu(db, effLocId) });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ── 👥 GET /activities/:actId/bookers — جميع الحاجزين لنشاط مع تمييز المتابَعين ──
router.get('/activities/:actId/following-bookers', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const activityId = parseInt(req.params.actId);
  const playerId = parseInt(req.query.playerId as string);

  if (!activityId || !playerId) {
    return res.status(400).json({ error: 'activityId و playerId مطلوبان' });
  }

  try {
    // 1. جلب قائمة المتابَعين
    const followRows = await db.select({ followingId: playerFollows.followingId })
      .from(playerFollows)
      .where(eq(playerFollows.followerId, playerId));
    const followingSet = new Set(followRows.map(f => f.followingId));

    // 2. جلب كل الحاجزين لهذا النشاط (عدا نفسي)
    const allBookerRows = await db.select({
      bookingId: bookings.id,
      playerId: bookings.playerId,
      name: bookings.name,
    })
      .from(bookings)
      .where(eq(bookings.activityId, activityId));

    const bookerPlayerIds = allBookerRows
      .map(b => b.playerId)
      .filter(pid => pid && pid !== playerId) as number[];

    if (bookerPlayerIds.length === 0) {
      return res.json({ success: true, count: 0, bookers: [] });
    }

    // 3. إضافة بيانات اللاعبين
    const playerDetails = await db.select({
      id: players.id,
      name: players.name,
      avatarUrl: players.avatarUrl,
      level: players.level,
    })
      .from(players)
      .where(inArray(players.id, bookerPlayerIds));

    // 4. إضافة علامة المتابعة — المتابَعون أولاً
    const enrichedBookers = playerDetails.map(p => ({
      ...p,
      isFollowing: followingSet.has(p.id),
    })).sort((a, b) => (b.isFollowing ? 1 : 0) - (a.isFollowing ? 1 : 0));

    res.json({ success: true, count: enrichedBookers.length, bookers: enrichedBookers });
  } catch (err: any) {
    console.error('❌ bookers error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── 🎮 GET /my-active-rooms — الغرف النشطة لأنشطة اللاعب الحاجز ──
router.get('/my-active-rooms', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const player = (req as any).playerAccount;
  if (!player) return res.status(401).json({ error: 'غير مصادق' });

  try {
    // 1. جلب حجوزات اللاعب القائمة (بالهاتف أو playerId) — الشرط نفسه في القائمة والحجز والإلغاء.
    //    الملغى لا يفتح غرفة: كان الحجز المحذوف يُبقي بطاقة «غرفة مفتوحة لحجزك» ظاهرة.
    const myBookings = await db.select({
      activityId: bookings.activityId,
      activityName: activities.name,
      activityDate: activities.date,
      activityStatus: activities.status,
      linkedTo: bookings.playerId,
    })
      .from(bookings)
      .innerJoin(activities, eq(bookings.activityId, activities.id))
      .where(and(
        isNull(bookings.deletedAt),
        ownBookingCond(player.playerId, player.phone),
      ));

    if (myBookings.length === 0) {
      return res.json({ success: true, rooms: [] });
    }

    // 🔗 حجزٌ على رقمه بلا حساب في فعاليّةٍ قائمة ⟵ يُربط الآن (الرئيسيّة تمرّ من هنا قبل المنيو)
    if (player.playerId && myBookings.some(b => b.linkedTo == null && ['planned', 'active'].includes(String(b.activityStatus)))) {
      try { await linkPhoneBookings(player.playerId, player.phone); }
      catch (e: any) { console.warn('⚠️ link on my-active-rooms:', e?.message); }
    }

    // 2. جلب الغرف النشطة لهذه الأنشطة
    const activityIds = [...new Set(myBookings.map(b => b.activityId))];
    
    const activeRooms = await db.select({
      sessionId: sessions.id,
      sessionCode: sessions.sessionCode,
      sessionName: sessions.sessionName,
      maxPlayers: sessions.maxPlayers,
      isActive: sessions.isActive,
      activityId: sessions.activityId,
    })
      .from(sessions)
      .where(
        and(
          inArray(sessions.activityId, activityIds),
          eq(sessions.isActive, true),
        )
      );

    if (activeRooms.length === 0) {
      return res.json({ success: true, rooms: [] });
    }

    // 3. تجميع النتائج: كل نشاط مع غرفه
    const result = activityIds
      .map(actId => {
        const booking = myBookings.find(b => b.activityId === actId);
        const rooms = activeRooms.filter(r => r.activityId === actId);
        if (rooms.length === 0) return null;
        return {
          activityId: actId,
          activityName: booking?.activityName || '',
          activityDate: booking?.activityDate || '',
          rooms: rooms.map(r => ({
            sessionId: r.sessionId,
            sessionCode: r.sessionCode,
            sessionName: r.sessionName,
            maxPlayers: r.maxPlayers,
          })),
        };
      })
      .filter(Boolean);

    res.json({ success: true, rooms: result });
  } catch (err: any) {
    console.error('❌ my-active-rooms error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── 🌙 GET /pulse — نبض الليلة: أين نحن الآن في غرفةٍ مختارة ──
// البوّابةُ الوحيدة هي الحجز: غيرُ الحاجز لا يرى التبويب أصلاً ويُردّ هنا بـ403.
// المعاملان اختياريّان — بدونهما تُختار الفعاليّة الأقرب زمناً والغرفةُ التي
// للّاعب مقعدٌ فيها، وإلّا فأبكرُ الغرف بدايةً.
router.get('/pulse', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const account = (req as any).playerAccount;
  if (!account) return res.status(401).json({ error: 'غير مصادق' });

  try {
    const num = (v: any) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    const activityId = num(req.query.activityId);
    const roomId = num(req.query.roomId);

    // 🔒 حارسُ الحجز يسبق أيّ قراءة: فعاليّةٌ مطلوبةٌ بلا حجزٍ عليها تُردّ فوراً.
    if (activityId != null) {
      const ok = await hasBooking(activityId, account.playerId ?? null, account.phone ?? null);
      if (!ok) return res.status(403).json({ error: 'لا حجز لك على هذه الفعاليّة' });
    }

    const pulse = await buildActivityPulse({
      playerId: account.playerId ?? null,
      phone: account.phone ?? null,
      activityId,
      roomId,
    });

    // لا فعاليّةَ جاريةً محجوزة ⇒ التبويب لا يظهر أصلاً
    if (!pulse) return res.status(403).json({ error: 'لا فعاليّة جارية محجوزة' });

    res.json({ success: true, pulse });
  } catch (err: any) {
    console.error('❌ pulse error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ════════════════════════════════════════════
// 🔓 PARAMETERIZED ROUTES (بعد static)
// ════════════════════════════════════════════

// ── 👥 GET /:id/co-players — لاعبون لعبت معهم ──
router.get('/:id/co-players', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const playerId = parseInt(req.params.id);
  if (!playerId || isNaN(playerId)) return res.status(400).json({ error: 'معرّف غير صالح' });

  try {
    const myMatches = await db.select({ matchId: matchPlayers.matchId })
      .from(matchPlayers)
      .where(eq(matchPlayers.playerId, playerId));

    const matchIds = myMatches.map(m => m.matchId).filter(Boolean) as number[];
    if (matchIds.length === 0) return res.json({ success: true, coPlayers: [] });

    const coPlayerRows = await db.select({
      playerId: matchPlayers.playerId,
      playerName: matchPlayers.playerName,
      matchId: matchPlayers.matchId,
    })
      .from(matchPlayers)
      .where(and(
        inArray(matchPlayers.matchId, matchIds),
        sql`${matchPlayers.playerId} IS NOT NULL AND ${matchPlayers.playerId} != ${playerId}`
      ));

    const coMap = new Map<number, { playerId: number; playerName: string; matchCount: number }>();
    for (const row of coPlayerRows) {
      if (!row.playerId) continue;
      const existing = coMap.get(row.playerId);
      if (existing) existing.matchCount++;
      else coMap.set(row.playerId, { playerId: row.playerId, playerName: row.playerName, matchCount: 1 });
    }

    const coPlayerIds = Array.from(coMap.keys());
    let enriched: any[] = [];

    if (coPlayerIds.length > 0) {
      const playerDetails = await db.select({
        id: players.id,
        name: players.name,
        avatarUrl: players.avatarUrl,
        level: players.level,
        rankTier: players.rankTier,
      })
        .from(players)
        .where(inArray(players.id, coPlayerIds));

      // هل متابعهم؟
      const myFollowing = await db.select({ followingId: playerFollows.followingId })
        .from(playerFollows)
        .where(eq(playerFollows.followerId, playerId));
      const followingSet = new Set(myFollowing.map(f => f.followingId));

      enriched = playerDetails.map(p => ({
        ...p,
        matchCount: coMap.get(p.id)?.matchCount || 0,
        isFollowing: followingSet.has(p.id),
      })).sort((a, b) => b.matchCount - a.matchCount);
    }

    res.json({ success: true, coPlayers: enriched });
  } catch (err: any) {
    console.error('❌ co-players error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── ⭐ POST /:id/follow/:targetId — متابعة لاعب ──
router.post('/:id/follow/:targetId', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  // المتابِع = اللاعب الموثّق دائماً (نتجاهل :id لمنع المتابعة نيابةً عن غيره)
  const followerId = (req as any).playerAccount?.playerId;
  const followingId = parseInt(req.params.targetId);

  if (!followerId || !followingId || followerId === followingId) {
    return res.status(400).json({ error: 'معرّفات غير صالحة' });
  }

  try {
    // التحقق: هل لعبوا سوا؟
    const myMatches = await db.select({ matchId: matchPlayers.matchId })
      .from(matchPlayers)
      .where(eq(matchPlayers.playerId, followerId));
    const myMatchIds = myMatches.map(m => m.matchId).filter(Boolean) as number[];

    if (myMatchIds.length === 0) {
      return res.status(403).json({ error: 'لا يمكن متابعة لاعب لم تلعب معه' });
    }

    const sharedMatch = await db.select({ id: matchPlayers.id })
      .from(matchPlayers)
      .where(and(
        inArray(matchPlayers.matchId, myMatchIds),
        eq(matchPlayers.playerId, followingId)
      ))
      .limit(1);

    if (sharedMatch.length === 0) {
      return res.status(403).json({ error: 'لا يمكن متابعة لاعب لم تلعب معه' });
    }

    // التحقق من عدم التكرار
    const existing = await db.select({ id: playerFollows.id })
      .from(playerFollows)
      .where(and(
        eq(playerFollows.followerId, followerId),
        eq(playerFollows.followingId, followingId)
      ))
      .limit(1);

    if (existing.length > 0) {
      return res.json({ success: true, message: 'متابع مسبقاً' });
    }

    await db.insert(playerFollows).values({ followerId, followingId } as any);
    res.json({ success: true, message: 'تمت المتابعة' });
  } catch (err: any) {
    console.error('❌ follow error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── ❌ DELETE /:id/follow/:targetId — إلغاء متابعة ──
router.delete('/:id/follow/:targetId', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  // المتابِع = اللاعب الموثّق دائماً (نتجاهل :id)
  const followerId = (req as any).playerAccount?.playerId;
  const followingId = parseInt(req.params.targetId);

  try {
    await db.delete(playerFollows).where(and(
      eq(playerFollows.followerId, followerId),
      eq(playerFollows.followingId, followingId)
    ));
    res.json({ success: true, message: 'تم إلغاء المتابعة' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── 📋 GET /:id/following — قائمة المتابَعين ──
router.get('/:id/following', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const playerId = parseInt(req.params.id);

  try {
    const followRows = await db.select({ followingId: playerFollows.followingId })
      .from(playerFollows)
      .where(eq(playerFollows.followerId, playerId));

    const ids = followRows.map(f => f.followingId);
    if (ids.length === 0) return res.json({ success: true, following: [] });

    const followingPlayers = await db.select({
      id: players.id,
      name: players.name,
      avatarUrl: players.avatarUrl,
      level: players.level,
      rankTier: players.rankTier,
      rankRR: players.rankRR,
      totalMatches: players.totalMatches,
      totalWins: players.totalWins,
    })
      .from(players)
      .where(inArray(players.id, ids));

    res.json({ success: true, following: followingPlayers });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── 📰 GET /:id/following-feed — فيد أخبار المتابَعين ──
router.get('/:id/following-feed', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const playerId = parseInt(req.params.id);

  try {
    // 1. جلب قائمة المتابَعين
    const followRows = await db.select({ followingId: playerFollows.followingId })
      .from(playerFollows)
      .where(eq(playerFollows.followerId, playerId));

    const followingIds = followRows.map(f => f.followingId);
    if (followingIds.length === 0) return res.json({ success: true, feed: [] });

    // 2. آخر 20 مباراة لعبها المتابَعون
    const recentMatches = await db.select({
      playerId: matchPlayers.playerId,
      playerName: matchPlayers.playerName,
      role: matchPlayers.role,
      survived: matchPlayers.survivedToEnd,
      xpEarned: matchPlayers.xpEarned,
      rrChange: matchPlayers.rrChange,
      matchWinner: matches.winner,
      matchDate: matches.createdAt,
    })
      .from(matchPlayers)
      .innerJoin(matches, eq(matchPlayers.matchId, matches.id))
      .where(inArray(matchPlayers.playerId, followingIds))
      .orderBy(desc(matches.createdAt))
      .limit(20);

    // 3. إضافة أسماء وصور
    const playerInfoMap = new Map<number, any>();
    const pInfo = await db.select({
      id: players.id,
      name: players.name,
      avatarUrl: players.avatarUrl,
      level: players.level,
      rankTier: players.rankTier,
    })
      .from(players)
      .where(inArray(players.id, followingIds));

    for (const p of pInfo) playerInfoMap.set(p.id, p);

    const feed = recentMatches.map(m => ({
      ...m,
      playerInfo: m.playerId ? playerInfoMap.get(m.playerId) : null,
    }));

    res.json({ success: true, feed });
  } catch (err: any) {
    console.error('❌ following-feed error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── 📋 GET /:id/bookings — حجوزات اللاعب ──
router.get('/:id/bookings', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const playerId = parseInt(req.params.id);

  try {
    // 🔗 هذه القائمة هي ما يقرّر به التطبيق «✅ محجوز» وزرّ «دخول ←». كانت تطابق بالحساب
    //    وحده، و«احجز» يطابق بالهاتف أيضاً — فمن حُجز له برقمه قبل أن يُنشئ حسابه رُدّ
    //    «محجوز مسبقاً» ولم يظهر له حجز. الآن: اللاعب يقرأ قائمته هو بالشرط نفسه، وحجزُ رقمه
    //    اليتيم يُربط به. قائمةُ لاعبٍ آخر تبقى بالحساب وحده.
    const me = (req as any).playerAccount;
    const self = !!me?.playerId && me.playerId === playerId;
    let playerBookings: any[] = await listPlayerBookings(playerId, self ? (me.phone ?? '') : null);
    // 🤝 مقعدٌ حجزه له صاحبُه بعرض «سعر الاثنين» ولم يؤكّده ⟵ يبقى له زرّ «احجز» (وضغطُه تأكيد — acceptByAppBooking).
    //    كان يظهر «✅ محجوز» بلا أيّ مكانٍ يؤكّد منه في النسخ المثبَّتة، فلا ينزل السعر لأحد.
    if (self && playerBookings.length) {
      try {
        const { pendingPairInvites } = await import('../services/pair-price.service.js');
        const wait = new Set((await pendingPairInvites({ phone: me.phone, playerId })).filter((i) => i.status === 'booked').map((i) => i.activityId));
        if (wait.size) playerBookings = playerBookings.filter((b: any) => !wait.has(Number(b.activityId)));
      } catch { /* القائمة كما هي */ }
    }

    res.json({ success: true, bookings: playerBookings });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── 🎮 GET /:id/matches — سجل مباريات اللاعب وتفاصيل النقاط ──
router.get('/:id/matches', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });

  const playerId = parseInt(req.params.id);
  const MAFIA_ROLES = ['GODFATHER', 'SILENCER', 'CHAMELEON', 'MAFIA_REGULAR', 'DECEIVER'];

  try {
    const playerMatches = await db.select({
      matchId: matches.id,
      gameName: matches.gameName,
      matchDate: matches.createdAt,
      matchWinner: matches.winner,
      durationSeconds: matches.durationSeconds,
      totalRounds: matches.totalRounds,
      playerCount: matches.playerCount,
      seasonId: matches.seasonId,
      cityId: matches.cityId,
      role: matchPlayers.role,
      survivedToEnd: matchPlayers.survivedToEnd,
      eliminatedDuring: matchPlayers.eliminatedDuring,
      eliminatedAtRound: matchPlayers.eliminatedAtRound,
      roundsSurvived: matchPlayers.roundsSurvived,
      dealInitiated: matchPlayers.dealInitiated,
      dealSuccess: matchPlayers.dealSuccess,
      abilityUsed: matchPlayers.abilityUsed,
      abilityCorrect: matchPlayers.abilityCorrect,
      xpEarned: matchPlayers.xpEarned,
      rrChange: matchPlayers.rrChange,
      penaltyCount: matchPlayers.penaltyCount,
      penaltyRRDeduction: matchPlayers.penaltyRRDeduction,
      bombRRChange: matchPlayers.bombRRChange,
      rewardBreakdown: matchPlayers.rewardBreakdown,
      // 🗳️ هل حُفظ سجلّ التصويت مع المباراة؟ (السجلّ نفسه من /matches/:matchId/votes — لا يُثقل القائمة)
      hasVoteLog: sql<boolean>`(matches.vote_log IS NOT NULL)`,
    })
      .from(matchPlayers)
      .innerJoin(matches, eq(matchPlayers.matchId, matches.id))
      .where(eq(matchPlayers.playerId, playerId))
      .orderBy(desc(matches.createdAt));

    // 🧮 تفصيل دقيق موحّد: من المخزّن إن وُجد وإلا إعادة بناء + بند تسوية يضمن مطابقة المجموع
    let cfg: any; try { cfg = await getProgressionConfig(); } catch { cfg = undefined; }
    const { cityMap } = await import('../services/cities.service.js');
    const cm = await cityMap();
    const enriched = playerMatches.map(m => ({
      ...m, breakdown: buildDisplayBreakdown(m, cfg),
      cityName: m.cityId != null ? (cm.get(Number(m.cityId))?.name ?? null) : null,
    }));

    res.json({ success: true, matches: enriched });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── 🗳️ GET /:id/matches/:matchId/votes — سجلّ تصويت مباراةٍ لعبها **الطالب نفسه** ──
// التصويتُ كان علنيّاً في الغرفة؛ بعدها لا يقرؤه إلّا من كان فيها.
router.get('/:id/matches/:matchId/votes', authenticatePlayer, async (req: Request, res: Response) => {
  const db = getDB();
  if (!db) return res.status(503).json({ error: 'DB unavailable' });
  const matchId = parseInt(req.params.matchId);
  const me = Number((req as any).playerAccount?.playerId);
  if (!Number.isFinite(matchId) || !Number.isFinite(me)) return res.status(400).json({ error: 'معرّف غير صالح' });
  try {
    const rowsOf = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
    const played = rowsOf(await db.execute(sql`SELECT 1 FROM match_players WHERE match_id = ${matchId} AND player_id = ${me} LIMIT 1`));
    if (!played.length) return res.status(403).json({ error: 'سجلّ التصويت لمن لعب المباراة فقط' });
    const m = rowsOf(await db.execute(sql`SELECT vote_log FROM matches WHERE id = ${matchId}`))[0];
    const myPhysicalId = rowsOf(await db.execute(sql`SELECT physical_id FROM match_players WHERE match_id = ${matchId} AND player_id = ${me} LIMIT 1`))[0]?.physical_id ?? null;
    res.json({ success: true, rounds: Array.isArray(m?.vote_log) ? m.vote_log : [], myPhysicalId });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
