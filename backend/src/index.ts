// ══════════════════════════════════════════════════════
// 🎭 Unified Mafia Platform — Entry Point
// يجمع بين REST API (Club) + Socket.IO (Game Engine)
// ══════════════════════════════════════════════════════

import express from 'express';
import { isStaffTokenRevoked, startRevocationWatcher } from './middleware/token-revocation.js';
import { isRoomOnlyStaff, roomOnlyRestGuard, roomOnlySocketGuard, startRoomOnlyWatcher, staffPayloadFromRequest } from './middleware/room-only.js';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { env } from './config/env.js';
import { projectDisplayState } from './services/display-state.projection.js';
import { mintDisplayToken, pinAttemptKey, pinLockState, recordPinFailure, clearPinFailures, pinEquals } from './services/display-auth.service.js';
import { connectDB } from './config/db.js';
import { connectRedis } from './config/redis.js';
import { seedDatabase } from './utils/seed.js';
import jwt from 'jsonwebtoken';
import { verifyPlayerToken } from './middleware/player-auth.middleware.js';
import { touchLastActive, platformFromHeaders } from './lib/last-active.js';

// ── Routes (Club Admin) ─────────────────────────────
import authRoutes from './routes/auth.routes.js';
import activitiesRoutes from './routes/activities.routes.js';
import bookingsRoutes from './routes/bookings.routes.js';
import costsRoutes from './routes/costs.routes.js';
import foundationalRoutes from './routes/foundational.routes.js';
import expenseCategoriesRoutes from './routes/expense-categories.routes.js';
import staffRoutes from './routes/staff.routes.js';
import staffPlayerCardRoutes from './routes/staff-player-card.routes.js';
import waGroupsRoutes from './routes/wa-groups.routes.js';
import locationsRoutes from './routes/locations.routes.js';
import notificationsRoutes from './routes/notifications.routes.js';
import settingsRoutes from './routes/settings.routes.js';
import leaderRoutes from './routes/leader.routes.js';
import driveRoutes from './routes/drive.routes.js';
import playerRoutes from './routes/player.routes.js';
import playerAuthRoutes from './routes/player-auth.routes.js';
import playerAppRoutes from './routes/player-app.routes.js';
import playerPrivacyRoutes from './routes/player-privacy.routes.js';
import playerNotificationRoutes from './routes/player-notification.routes.js';
import staffNotificationRoutes from './routes/staff-notification.routes.js';
import playerFeedbackRoutes from './routes/player-feedback.routes.js';
import feedbackAnalyticsRoutes from './routes/feedback-analytics.routes.js';
import experienceRoutes from './routes/experience.routes.js';
import playerExperienceRoutes from './routes/player-experience.routes.js';
import experienceLinkRoutes from './routes/experience-link.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import soundsRoutes from './routes/sounds.routes.js';
import reportsRoutes from './routes/reports.routes.js';
import printLayoutRoutes from './routes/print-layout.routes.js';
import gameConfigRoutes from './routes/game-config.routes.js';
import prophecyRoutes from './routes/prophecy.routes.js';   // 🔮 سجلّ المخطوطتين و«مخطوطتك» ومقاييس الكروت
import ticketsRoutes from './routes/tickets.routes.js';
import progressionSettingsRoutes from './routes/progression-settings.routes.js';
import anticheatRoutes from './routes/anticheat.routes.js';
import whatsappRoutes from './routes/whatsapp.routes.js';
import whatsappInboxRoutes from './routes/whatsapp-inbox.routes.js';
import waChannelsRoutes from './routes/wa-channels.routes.js';
import waLinesRoutes from './routes/wa-lines.routes.js';
import waServiceRoutes from './routes/wa-service.routes.js';
import waOutreachRoutes from './routes/wa-outreach.routes.js';
import waRewardRoutes from './routes/wa-reward.routes.js';
import bookingOfferRoutes from './routes/booking-offers.routes.js';
import earlyPriceRoutes from './routes/early-price.routes.js';
import launchShowRoutes from './routes/launch-show.routes.js';
import bingoRoutes from './routes/bingo.routes.js';
import fakaratRoutes from './routes/fakarat.routes.js';
import carddavRoutes from './routes/carddav.routes.js';
import contactsSyncRoutes from './routes/contacts-sync.routes.js';
import seatingRoutes from './routes/seating.routes.js';
import seatTemplatesRoutes from './routes/seat-templates.routes.js';
import reservationsRoutes from './routes/reservations.routes.js';
import bookingRulesRoutes from './routes/booking-rules.routes.js';
import seasonsRoutes from './routes/seasons.routes.js';
import analyticsRoutes from './routes/analytics.routes.js';
import adminConsentsRoutes from './routes/admin-consents.routes.js';
import staffActionLogRoutes from './routes/staff-action-log.routes.js';
import { venueRouter, playerFnbRouter } from './routes/fnb.routes.js';
import venueSettlementsRoutes from './routes/venue-settlements.routes.js';
import invoiceWaRoutes from './routes/invoice-wa.routes.js';
import waGateRoutes from './routes/wa-gate.routes.js';
import resConfirmRoutes from './routes/res-confirm.routes.js';
import photoZoneRoutes from './routes/photo-zone.routes.js';
import leaderUiRoutes from './routes/leader-ui.routes.js';
import playerUiRoutes from './routes/player-ui.routes.js';
import playerGuideRoutes from './routes/player-guide.routes.js';
import venueAlertsRoutes from './routes/venue-alerts.routes.js';
import chipsRoutes from './routes/chips.routes.js';
import loyaltyRoutes from './routes/loyalty.routes.js';
import chipsStoreRoutes from './routes/chips-store.routes.js';
import appReleaseRoutes from './routes/app-release.routes.js';
import citiesRoutes from './routes/cities.routes.js';
import { registerVenueEvents } from './sockets/venue.socket.js';
import { registerGeofenceEvents } from './sockets/geofence.socket.js';

// ── Socket Handlers (Game Engine) ───────────────────
import { registerLobbyEvents, seedDummyGame, rehydrateActiveRooms } from './sockets/lobby.socket.js';
import { registerActivityPulseEvents } from './sockets/activity-pulse.socket.js';
import { registerAuditLogging } from './services/staff-action-log.service.js';
import { registerDayEvents } from './sockets/day.socket.js';
import { registerNightEvents } from './sockets/night.socket.js';
import { registerOneNightEvents } from './sockets/night-one.socket.js';
import { registerSetupV2Events } from './sockets/setup-v2.socket.js';
import { registerProphecyEvents } from './sockets/prophecy.socket.js';
import { registerLiveCardEvents } from './sockets/live-cards.socket.js';
import { registerMafiaChatEvents } from './sockets/mafia-chat.socket.js';
import { registerGameEvents } from './sockets/game.socket.js';
import { registerVoiceEvents } from './sockets/voice.socket.js';
import { registerConfrontationEvents } from './sockets/confrontation.socket.js';
import { registerDayConfrontationEvents } from './sockets/day-confrontation.socket.js';
import { isMafiaRole } from './game/roles.js';

// ── Game API Routes ─────────────────────────────────
import { getFinishedMatches, getMatchDetails, getMatchesBySession } from './services/match.service.js';
import { getClosedSessions, getAllSessions } from './services/session.service.js';

const app = express();
const server = createServer(app);

// ── Socket.IO ───────────────────────────────────────
const io = new Server(server, {
  cors: {
    origin: env.FRONTEND_URL ? env.FRONTEND_URL.split(',') : '*',
    methods: ['GET', 'POST'],
  },
  // 2026-09-15: 15 ثانية كانت تُسقط شاشة القاعة عند أيّ تجمّدٍ قصير في المتصفّح (تجميع تظليل/تبويب مخفيّ) فتبدو «معلّقة» — 40 ثانية توازن بين اكتشاف الانقطاع وصبرٍ على الشاشة
  pingTimeout: 40000,
  pingInterval: 12000,
});
(global as any).io = io;

// ── مصادقة السوكيت (إضافية — لا ترفض أي اتصال) ──────────
// تربط هوية موثّقة بالسوكيت من التوكن المرفق في handshake.auth:
//  • توكن موظف صالح (admin/manager/leader) → socket.data.role = 'leader' + authStaff
//  • توكن لاعب صالح → socket.data.authPlayer
// بهذا تعمل حُرّاس "role !== 'leader'" الموجودة أصلاً للموثّقين فقط، ويُمنع المجهول.
io.use((socket, next) => {
  try {
    const a: any = socket.handshake.auth || {};
    // ⚠️ نجرّب كل توكن موظف مرسَل حتى ينجح واحد — لا نكتفي بالأول.
    //    العميل يخزّن توكن الموظف في مفتاحين (`token` لدخول الأدمن/اللاعب
    //    المرتبط بموظف، و`leader_token` لدخول الليدر)، وقد يبقى أحدهما قديماً
    //    بعد تسجيل دخول ناجح بالآخر. الاكتفاء بالأول كان يترك الساكت غير
    //    مصادَق بصمت، فتفشل كل أوامر الليدر بينما الواجهة تبدو متصلة.
    const staffCandidates: string[] = [a.token, a.leaderToken]
      .filter((t: any) => typeof t === 'string' && t.length > 0);
    for (const staffTok of staffCandidates) {
      try {
        const dec: any = jwt.verify(staffTok, env.JWT_SECRET);
        // 🔒 المقبس بابٌ ثانٍ للجلسة — إغلاقُ الجلسات يجب أن يغلقه أيضاً
        if (isStaffTokenRevoked(dec)) throw new Error('SESSION_REVOKED');
        if (dec && ['admin', 'manager', 'leader'].includes(dec.role)) {
          // 🔐 roomOnly: حساب «فعالية خاصة» — غرفه وحده (حارس socket.use أدناه)
          socket.data.authStaff = { id: dec.id, role: dec.role, username: dec.username, roomOnly: isRoomOnlyStaff(dec) };
          socket.data.role = 'leader';
          break;
        } else if (dec && dec.role === 'location_owner') {
          // 🏪 حساب مكان — هويّة فقط، بلا دور leader (لا يدير ألعاباً)
          socket.data.authVenue = { id: dec.id };
          break;
        }
      } catch { /* توكن موظف غير صالح — نجرّب التالي بلا رفض الاتصال */ }
    }
    const playerTok: string | undefined = a.playerToken;
    if (playerTok) {
      const p = verifyPlayerToken(playerTok);
      if (p) socket.data.authPlayer = { playerId: p.playerId, phone: p.phone, name: p.name };
    }
  } catch { /* تجاهل — لا نمنع الاتصال */ }
  next();
});

// ── Middleware ───────────────────────────────────────
// 📇 CardDAV لجهات اتصال الآيفون — قبل CORS عمداً: وسيطه يجيب كلّ OPTIONS بنفسه فيضيع رأس DAV
app.all(['/.well-known/carddav', '/.well-known/carddav/'], (_req, res) => { res.redirect(301, '/api/carddav/'); });
app.use('/api/carddav', carddavRoutes);
app.use(cors({
  origin: env.FRONTEND_URL ? env.FRONTEND_URL.split(',') : '*',
  credentials: true,
}));
// ── رؤوس أمان أساسية (بلا تبعية؛ بلا CSP/CORP حتى لا تنكسر الصور و/uploads) ──
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '0');
  next();
});
app.use(express.json({
  limit: '10mb',
  // 💬 التقاط الجسم الخام — لازم للتحقق من توقيع webhook واتساب (X-Hub-Signature-256)
  verify: (req, _res, buf) => { (req as any).rawBody = buf; },
}));
// 🔐 رمز حساب «فعالية خاصة» لا يفتح شيئاً في /api غير غرفته (بعد express.json لقراءة roomId من الجسم)
app.use('/api', (req, res, next) => { void roomOnlyRestGuard(req, res, next); });
// 🔒 uploads/private: صور الفواتير وفيها اسمٌ ومبلغ — تُقرأ من القرص للإرسال ولا تُخدَم لأحد (2026-10-30)
app.use('/uploads/private', (_req, res) => { res.status(404).end(); });
app.use('/uploads', express.static('uploads'));

// ── Health Check ────────────────────────────────────
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    platform: 'Unified Mafia Platform v2.0',
    timestamp: new Date().toISOString(),
  });
});

// ══════════════════════════════════════════════════════
// 🏢 Club Admin REST API Routes
// ══════════════════════════════════════════════════════
app.use('/api/auth', authRoutes);
app.use('/api/activities', activitiesRoutes);
app.use('/api/bookings', bookingsRoutes);
app.use('/api/costs', costsRoutes);
app.use('/api/foundational', foundationalRoutes);
app.use('/api/expense-categories', expenseCategoriesRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/staff', staffPlayerCardRoutes);   // 🪪 بطاقةُ اللاعب — راوترٌ مستقلٌّ لا يخلط الكيانين
app.use('/api/wa-groups', waGroupsRoutes);      // 💬 مجموعاتُ الواتساب حسب المنطقة والجنس
app.use('/api/locations', locationsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/leader', leaderRoutes);
app.use('/api/drive', driveRoutes);
app.use('/api/player', playerRoutes);
app.use('/api/player-auth', playerAuthRoutes);
app.use('/api/player-app', playerAppRoutes);
app.use('/api/privacy', playerPrivacyRoutes);   // 🔐 الوثائق العامّة + حقوق صاحب البيانات
app.use('/api/player-notifications', playerNotificationRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/staff-notifications', staffNotificationRoutes);
app.use('/api/player-feedback', playerFeedbackRoutes);
app.use('/api/feedback', feedbackAnalyticsRoutes);
app.use('/api/experience', experienceRoutes);                 // 🌟 «رأيك بتجربتك» — إدارة الحملات والنتائج
app.use('/api/player-experience', playerExperienceRoutes);    // 🌟 صفحة اللاعب
app.use('/api/experience-link', experienceLinkRoutes);       // 🔗 التقييم برابطٍ شخصيّ بلا دخول (من واتساب)
app.use('/api/sounds', soundsRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/print-layouts', printLayoutRoutes);
app.use('/api/staff-action-log', staffActionLogRoutes);
app.use('/api/game-config', gameConfigRoutes);
app.use('/api/prophecy', prophecyRoutes);
app.use('/api/tickets', ticketsRoutes);
app.use('/api/progression-settings', progressionSettingsRoutes);
app.use('/api/anticheat', anticheatRoutes);
app.use('/api/seasons', seasonsRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/admin/consents', adminConsentsRoutes); // ⚖️ سجلّ الموافقات (adminOnly · قراءةٌ فقط)
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/whatsapp', whatsappInboxRoutes);  // 💬 مركز المحادثات: webhook + send + inbox
app.use('/api/whatsapp', waRewardRoutes);
app.use('/api/whatsapp', waOutreachRoutes);     // 📤 الإرسال المباشر من الحجوزات والتحليلات والمستكشف
app.use('/api/whatsapp', waLinesRoutes);        // 👨‍👩‍👦 أرقام العيلة: الشخصيّات، الصحّة، المراحل، الربط، الحضانة
app.use('/api/whatsapp', waServiceRoutes);      // 📮 رسائل الخدمات: ما يرسله النادي بنفسه وحالته
app.use('/api/whatsapp', waChannelsRoutes);     // 🔀 القناتان: الوضع، الصحّة، الربط، الاستيراد، الأقفال       // 🎁 عروض الحديث مع البوت (نقاط هديّة)
app.use('/api/booking-offers', bookingOfferRoutes); // 🎟️ عروض الحجز الجماعيّ («جيب صحابك»)
app.use('/api/early-price', earlyPriceRoutes);        // 💸 سعر الدون المبكّر + الغياب
app.use('/api/launch-show', launchShowRoutes);        // 🎬 عرض ليلة الإطلاق (التلفازات + الهواتف + الصوت)
app.use('/api/fakarat', fakaratRoutes);                // 🎤 فقرات البنجو (البنك المشترك + الفقرة الحيّة)
app.use('/api/bingo', bingoRoutes);                    // 🎱 البنجو (شاشة القاعة + اللاعب + الليدر + القسائم)
app.use('/api/contacts-sync', contactsSyncRoutes);    // 📇 دفتر أرقام MC — إعدادات وأجهزة المزامنة
app.use('/api/seating', seatingRoutes);
app.use('/api/seat-templates', seatTemplatesRoutes);
app.use('/api/reservations', reservationsRoutes);
app.use('/api/booking-rules', bookingRulesRoutes);   // 📜 قواعد الحجز والعروض (خطّة التوحيد م٢-ب)
app.use('/api/venue', venueRouter);      // 🏪 كونسول حساب المكان (منيو/طلبات/فواتير)
app.use('/api/admin/venue-settlements', venueSettlementsRoutes); // 🤝 تسويات الأماكن (admin/manager)
app.use('/api/admin/invoice-wa', invoiceWaRoutes);               // 🧾 مفتاح فواتير واتساب (الداشبورد)
app.use('/api/admin/wa-gate', waGateRoutes);                    // 📱 بوّابة رقم الواتساب (الداشبورد)
app.use('/api/admin/res-confirm', resConfirmRoutes);             // 📋 رسالة تثبيت الحجز التلقائيّة (الداشبورد)
app.use('/api/player-ui', playerUiRoutes);                       // 📱 مفتاح شاشة اللاعب الجديدة (الداشبورد)
app.use('/api/venue-alerts', venueAlertsRoutes);                   // 🔔 مفتاح تذكير حدّ الطلب
app.use('/api/player-guide', playerGuideRoutes);                 // 🕴️ جولة «الليلة الأولى» — المفتاح وحالة كلّ لاعب
app.use('/api/leader-ui', leaderUiRoutes);                       // 🎛️ مفتاح قمرة الليدر (الداشبورد)
app.use('/api/admin/photo-zone', photoZoneRoutes);              // 📸 زاوية بلا تصوير (الداشبورد)
app.use('/api/fnb', playerFnbRouter);    // 🍽️ طلبات المنيو — جهة اللاعب
app.use('/api/chips', chipsRoutes);      // 🪙 اقتصاد التشبس (محفظة + دفتر + شحن إداري)
app.use('/api/loyalty', loyaltyRoutes);  // 🎟️ بطاقة الولاء (ختم الدون)
app.use('/api/chips', chipsStoreRoutes); // 🏦 خزنة الدون (كتالوج + إيجار + تجهيز)
app.use('/api/app', appReleaseRoutes);   // 📱 بوابة إصدار التطبيق + ملفّا روابط المنصّتين
app.use('/api/cities', citiesRoutes);    // 🏙️ المدن (عامّ: الفعّالة · إداريّ: إضافة/تسمية/تفعيل)

// ── VAPID Public Key لـ Web Push (iOS Safari) ──
// مصدر واحد ثابت (config/vapid.ts) — نفس المفتاح الذي يوقّع به السيرفر الإرسال
app.get('/api/push/vapid-public-key', async (_req, res) => {
  try {
    const { getVapidKeys } = await import('./config/vapid.js');
    const keys = await getVapidKeys();
    res.json({ publicKey: keys?.publicKey || '' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════
// 🎮 Game REST API Routes (History & Stats + Frontend Endpoints)
// ══════════════════════════════════════════════════════

// GET /api/leader/history — الألعاب المنتهية
app.get('/api/leader/history', async (_req, res) => {
  const matches = await getFinishedMatches(50);
  res.json(matches);
});

// GET /api/leader/match/:id — تفاصيل مباراة
app.get('/api/leader/match/:id', async (req, res) => {
  const match = await getMatchDetails(parseInt(req.params.id));
  if (!match) return res.status(404).json({ error: 'Match not found' });
  res.json(match);
});

// GET /api/leader/sessions — كل الغرف (نشطة + مغلقة) مع إحصائياتها
app.get('/api/leader/sessions', async (_req, res) => {
  const sessions = await getAllSessions();
  res.json(sessions);
});

// GET /api/leader/sessions/:id/matches — ألعاب غرفة محددة
app.get('/api/leader/sessions/:id/matches', async (req, res) => {
  const matches = await getMatchesBySession(parseInt(req.params.id));
  res.json(matches);
});

// DELETE /api/leader/sessions/:id — حذف غرفة نهائياً
app.delete('/api/leader/sessions/:id', async (req, res) => {
  try {
    const sessionId = parseInt(req.params.id);
    const { deleteSession } = await import('./services/session.service.js');
    const deleted = await deleteSession(sessionId);
    if (!deleted) return res.status(500).json({ error: 'فشل حذف الغرفة' });
    console.log(`🗑️ Game History: Deleted Session #${sessionId}`);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/leader/sessions/:id/close — إغلاق غرفة
app.patch('/api/leader/sessions/:id/close', async (req, res) => {
  try {
    const sessionId = parseInt(req.params.id);
    const { getDB } = await import('./config/db.js');
    const db = getDB();
    if (!db) return res.status(503).json({ error: 'قاعدة البيانات غير متوفرة' });

    const { sessions } = await import('./schemas/game.schema.js');
    const { eq } = await import('drizzle-orm');

    const [sessionData] = await db.select({ sessionCode: sessions.sessionCode })
      .from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    const sessionCode = sessionData?.sessionCode;

    const { closeSession } = await import('./services/session.service.js');
    const closed = await closeSession(sessionId);
    if (!closed) return res.status(500).json({ error: 'فشل إغلاق الغرفة' });

    if (sessionCode) {
      try {
        const { getRoomByCode } = await import('./game/state.js');
        const { deleteGameState } = await import('./config/redis.js');
        const { activeRooms } = await import('./sockets/lobby.socket.js');
        
        const existingState = await getRoomByCode(sessionCode);
        if (existingState) {
           const io = req.app.get('io');
           if (io) {
             io.to(existingState.roomId).emit('game:kicked', { reason: 'تم إنهاء الفعالية وإغلاق الغرفة من قبل الإدارة.' });
           }

           await deleteGameState(existingState.roomId);
           await deleteGameState(`code:${sessionCode}`);
           activeRooms.delete(existingState.roomId);
           console.log(`🧹 Cleared Session #${sessionId} (${sessionCode}) from Redis and activeRooms after close`);
        }
      } catch (e: any) {
        console.warn('⚠️ Could not clear Redis room on close:', e.message);
      }
    }

    console.log(`🔒 Game History: Closed Session #${sessionId}`);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── Game frontend endpoints (used by leader page) ──

// GET /api/game/leader-rooms — الغرف النشطة
import { activeRooms } from './sockets/lobby.socket.js';
import { getRoom } from './game/state.js';
import { registerPhoneHoldEvents } from './sockets/phone-hold.js';

app.get('/api/game/leader-rooms', (req, res) => {
  // 🔐 حساب «فعالية خاصة» يرى غرفه وحده؛ والغرف الخاصّة لا تظهر إلّا لرمز موظّف
  const staffTok = staffPayloadFromRequest(req);
  const roomOnlyId = staffTok && isRoomOnlyStaff(staffTok) ? Number(staffTok.id) : null;
  const visible = Array.from(activeRooms.values()).filter(r =>
    roomOnlyId != null ? Number(r.createdByStaffId) === roomOnlyId : (!r.privateEvent || !!staffTok));
  // 🏙️ + الفعاليّة والمكان والمدينة وحالة الاحتساب لكلّ غرفة (تُعرض في قائمة الليدر)
  const rooms = visible.map(r => ({
    ...r,
    activityName: r.activityName || null,
    locationName: r.locationName ?? null,
    cityId: r.cityId ?? null,
    cityName: r.cityName ?? null,
    seasonName: r.seasonName ?? null,
    counted: r.counted !== false,
  }));
  res.json({ success: true, rooms });
});

// GET /api/game/active — الألعاب النشطة (لشاشة العرض)
app.get('/api/game/active', (_req, res) => {
  const rooms = Array.from(activeRooms.values()).filter(r => !r.privateEvent).map(r => ({
    roomId: r.roomId,
    roomCode: r.roomCode,
    gameName: r.gameName,
    playerCount: r.playerCount,
    maxPlayers: r.maxPlayers,
    activityId: r.activityId || null,
    activityName: r.activityName || null,
    cityName: r.cityName ?? null,
  }));
  res.json({ success: true, rooms });
});

// GET /api/game/activities-with-rooms — الأنشطة مع غرفها (لشاشة العرض)
app.get('/api/game/activities-with-rooms', async (_req, res) => {
  try {
    // 🔐 الغرفة الخاصّة لا تُعرض في قائمة الشاشة — تُفتح بكودها ورقمها السرّيّ
    const rooms = Array.from(activeRooms.values()).filter(r => !r.privateEvent);

    // تجميع الغرف حسب النشاط (🏙️ + اسم المدينة لكلّ مجموعة)
    const activitiesMap = new Map<string, { activityId: number | null; activityName: string; cityName: string | null; rooms: any[] }>();

    for (const r of rooms) {
      const key = r.activityId ? String(r.activityId) : 'unlinked';
      if (!activitiesMap.has(key)) {
        activitiesMap.set(key, {
          activityId: r.activityId || null,
          activityName: r.activityName || (r.activityId ? 'نشاط #' + r.activityId : 'بدون نشاط'),
          cityName: r.cityName ?? null,
          rooms: [],
        });
      }
      activitiesMap.get(key)!.rooms.push({
        roomId: r.roomId,
        roomCode: r.roomCode,
        gameName: r.gameName,
        playerCount: r.playerCount,
        maxPlayers: r.maxPlayers,
      });
    }

    // جلب أسماء الأنشطة من DB (دائماً — لضمان دقة الاسم)
    const { getDB } = await import('./config/db.js');
    const db = getDB();
    if (db) {
      const { inArray } = await import('drizzle-orm');
      const { activities } = await import('./schemas/admin.schema.js');

      // جمع كل الـ activityIds
      const activityIds = Array.from(activitiesMap.values())
        .filter(g => g.activityId)
        .map(g => g.activityId!);

      if (activityIds.length > 0) {
        try {
          const acts = await db.select({ id: activities.id, name: activities.name })
            .from(activities)
            .where(inArray(activities.id, activityIds));

          for (const act of acts) {
            for (const [, group] of activitiesMap) {
              if (group.activityId === act.id) {
                group.activityName = act.name;
              }
            }
          }
        } catch (err: any) {
          console.warn('⚠️ Failed to fetch activity names:', err.message);
        }
      }
    }

    res.json({ success: true, activities: Array.from(activitiesMap.values()) });
  } catch (err: any) {
    res.json({ success: false, error: err.message });
  }
});

// POST /api/game/verify-pin — التحقق من PIN شاشة العرض
app.post('/api/game/verify-pin', async (req, res) => {
  try {
    const { roomId, pin } = req.body;
    if (!roomId || !pin) {
      return res.json({ success: false, error: 'roomId and pin are required' });
    }

    // 🔒 قفل التخمين: الرمز ٤–٦ أرقام، والمسار غير مصادَق، وردّه عند النجاح
    //    يحمل أدوار كل اللاعبين — فمسح فضاء المفاتيح كان ممكناً في ثوانٍ.
    const attemptKey = pinAttemptKey(req, String(roomId));
    const lock = pinLockState(attemptKey);
    if (lock.locked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      return res.status(429).json({ success: false, error: `محاولات كثيرة — أعد المحاولة بعد ${Math.ceil(lock.retryAfterSec / 60)} دقيقة` });
    }

    const room = activeRooms.get(roomId);
    if (!room) {
      return res.json({ success: false, error: 'اللعبة غير موجودة' });
    }

    if (!pinEquals(String(room.displayPin ?? ''), String(pin ?? ''))) {
      const after = recordPinFailure(attemptKey);
      if (after.locked) res.setHeader('Retry-After', String(after.retryAfterSec));
      return res.status(after.locked ? 429 : 401).json({
        success: false,
        error: after.locked ? 'محاولات كثيرة — الرمز مقفل مؤقتاً' : 'الرقم السري غير صحيح',
      });
    }
    clearPinFailures(attemptKey);

    // جلب حالة الغرفة الكاملة
    const state = await getRoom(roomId);

    res.json({
      success: true,
      // 📺 توكن الشاشة — يُشترط لاحقاً في `display:join-room`.
      //    بلا هذا كان أي ساكت ينضم للغرفة ويقرأ أدوار الجميع.
      displayToken: mintDisplayToken(String(roomId)),
      gameName: room.gameName,
      roomCode: room.roomCode,
      playerCount: room.playerCount,
      maxPlayers: room.maxPlayers,
      state: projectDisplayState(state),
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/game/verify-pin-by-code — التحقق عبر sessionCode (من صفحة النشاط)
app.post('/api/game/verify-pin-by-code', async (req, res) => {
  try {
    const { sessionCode, pin } = req.body;
    if (!sessionCode || !pin) {
      return res.json({ success: false, error: 'sessionCode and pin are required' });
    }

    // البحث عن الغرفة النشطة: أولاً بـ roomCode، ثم بقراءة state.sessionCode من Redis
    let room = Array.from(activeRooms.values()).find(r => r.roomCode === sessionCode);
    if (!room) {
      // sessionCode من DB مختلف عن roomCode — نبحث في Redis
      const { getAllGameStates } = await import('./config/redis.js');
      const allStates = await getAllGameStates();
      const matchingState = allStates.find((s: any) => s.sessionCode === sessionCode || s.roomCode === sessionCode);
      if (matchingState) {
        room = activeRooms.get(matchingState.roomId) || undefined;
      }
    }
    if (!room) {
      return res.json({ success: false, error: 'الغرفة غير نشطة — تأكد أن القائد دخلها' });
    }

    // 🔒 نفس قفل التخمين — هذا المسار يُعيد الأدوار أيضاً، فتأمين أحدهما وحده لا يكفي
    const attemptKey2 = pinAttemptKey(req, String(room.roomId));
    const lock2 = pinLockState(attemptKey2);
    if (lock2.locked) {
      res.setHeader('Retry-After', String(lock2.retryAfterSec));
      return res.status(429).json({ success: false, error: `محاولات كثيرة — أعد المحاولة بعد ${Math.ceil(lock2.retryAfterSec / 60)} دقيقة` });
    }

    if (!pinEquals(String(room.displayPin ?? ''), String(pin ?? ''))) {
      const after = recordPinFailure(attemptKey2);
      if (after.locked) res.setHeader('Retry-After', String(after.retryAfterSec));
      return res.status(after.locked ? 429 : 401).json({
        success: false,
        error: after.locked ? 'محاولات كثيرة — الرمز مقفل مؤقتاً' : 'الرقم السري غير صحيح',
      });
    }
    clearPinFailures(attemptKey2);

    const state = await getRoom(room.roomId);
    res.json({
      success: true,
      roomId: room.roomId,
      displayToken: mintDisplayToken(String(room.roomId)),
      gameName: room.gameName,
      roomCode: room.roomCode,
      playerCount: room.playerCount,
      maxPlayers: room.maxPlayers,
      state: projectDisplayState(state),
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/game/closed-sessions — الغرف المنتهية
app.get('/api/game/closed-sessions', async (req, res) => {
  // 🔐 حساب «فعالية خاصة» يرى غرفه المنتهية وحدها
  const staffTok = staffPayloadFromRequest(req);
  const sessions = await getClosedSessions(staffTok && isRoomOnlyStaff(staffTok) ? Number(staffTok.id) : null);
  res.json({ success: true, sessions });
});

// GET /api/game/history/:id — تفاصيل لعبة
app.get('/api/game/history/:id', async (req, res) => {
  const match = await getMatchDetails(parseInt(req.params.id));
  res.json({ success: true, match });
});

// GET /api/game/session-history/:id — ألعاب غرفة
app.get('/api/game/session-history/:id', async (req, res) => {
  const matches = await getMatchesBySession(parseInt(req.params.id));
  res.json({ success: true, matches });
});

// ══════════════════════════════════════════════════════
// 🔌 Socket.IO Connection Handler
// ══════════════════════════════════════════════════════
// حفظ io كـ app setting ليتم الوصول إليه من الـ routes
app.set('io', io);

io.on('connection', (socket) => {
  console.log(`🔌 Client connected: ${socket.id}`);

  // 💬 غرفة مركز محادثات واتساب — أدمن فقط (قرار المالك):
  // ينضم تلقائياً فيستقبل wa:message:new / wa:status:update لحظياً
  if (socket.data?.authStaff?.role === 'admin') {
    socket.join('wa:inbox');
  }
  // 📋 غرفة متابعة الحجوزات — كلّ موظّفٍ موثَّق (admin/manager/leader، من io.use أعلاه).
  //    الحمولة إشارةٌ فقط ({ activityId }) والصفحة تسحب بياناتها بطلبها الموثَّق.
  if (socket.data?.authStaff && !socket.data.authStaff.roomOnly) {   // 🔐 حساب الفعالية الخاصّة لا يتابع حجوزات الليلة
    socket.join('staff:reservations');
  }

  // 🪙 غرفة اللاعب الخاصة — قناة لحظية شخصية (الرصيد/المشتريات/الإشعارات).
  // تُشتق من توكن اللاعب الموثّق في io.use أعلاه، فلا يمكن لأحد الانضمام لغرفة غيره.
  const authPlayerId = socket.data?.authPlayer?.playerId;
  if (authPlayerId) {
    socket.join(`player:${authPlayerId}`);

    // ══════════════════════════════════════════════════════
    // 📡 ختمُ الجلسة — طرفاها لا طرفُها الأوّل وحده
    //
    // 🔴 لاعبٌ في مباراةٍ يبقى ساعاتٍ على السوكِت بلا طلبٍ واحد. والختمُ عند
    //    الاتّصال وحدَه يسجّل ٧:٠٠ لمن خرج ١١:٣٠ — خطأٌ أربعُ ساعاتٍ ونصف،
    //    وقوعُه بالضبط في أنشط لحظاته.
    //
    // 🔴 ولذلك يُختم الفصلُ بلا خنق (force): هو اللحظةُ الوحيدة التي نعرف فيها
    //    يقيناً أنّ الجلسة انتهت، فتُكتب نهايتُها بدقّةٍ تامّة.
    // ══════════════════════════════════════════════════════
    const sockPlatform = platformFromHeaders(socket.handshake?.headers);
    void touchLastActive(authPlayerId, null, 'socket', sockPlatform, true);
    socket.on('disconnect', () => {
      void touchLastActive(authPlayerId, null, 'socket_end', sockPlatform, true);
    });
  }

  // 🔒 حصر اللاعب-المُضيف بغرفته فقط: أي حدثٍ يحمل roomId مختلفاً عن غرفة استضافته يُرفض.
  // المُضيف يُمنح role='leader' مسوّرة بـ hostRoomId، فهذا يمنع استغلاله للتحكّم بغرفٍ أخرى.
  // لا يمسّ الموظّفين/اللاعبين/الشاشة (يعمل فقط عند socket.data.isPlayerHost).
  socket.use((packet, next) => {
    try {
      if (socket.data?.isPlayerHost && socket.data?.hostRoomId) {
        const arg: any = packet[1];
        if (arg && typeof arg === 'object' && typeof arg.roomId === 'string' && arg.roomId !== socket.data.hostRoomId) {
          return next(new Error('forbidden: host is scoped to its own room'));
        }
      }
    } catch { /* لا نمنع في حال خطأ غير متوقّع */ }
    next();
  });

  // 🔐 حساب «فعالية خاصة»: أيّ حدثٍ لغرفةٍ ليست من إنشائه، أو لفعاليّةٍ/مكانٍ/جلسة، يُرفض
  socket.use(roomOnlySocketGuard(socket));

  // 📋 مُلتقِط سجل عمليات الموظفين — يوثّق كل تدخّل يدوي للّيدر تلقائياً (قبل تسجيل الأحداث)
  registerAuditLogging(socket);

  // تسجيل كل مجموعات الأحداث
  registerLobbyEvents(io, socket);
  registerDayEvents(io, socket);
  registerNightEvents(io, socket);
  registerOneNightEvents(io, socket);
  registerSetupV2Events(io, socket);
  registerProphecyEvents(io, socket);   // 🔮 العرّاف: فتح الصندوق وحقّ الشكّ
  registerLiveCardEvents(io, socket);
  registerPhoneHoldEvents(io, socket);   // 📺 الشاشة تُبلغ بقلب البطاقات ⇒ تُطلق الهواتف
  registerGameEvents(io, socket);
  registerMafiaChatEvents(io, socket);
  registerVoiceEvents(io, socket);
  registerConfrontationEvents(io, socket);
  registerDayConfrontationEvents(io, socket);  // ⚔️ مواجهة النهار الوجاهيّة
  registerVenueEvents(io, socket);  // 🏪 انضمام حسابات الأماكن لغرف location:{id}
  registerGeofenceEvents(io, socket);  // 🗺️ خريطة الحضور — لليدر وحده
  registerActivityPulseEvents(io, socket);  // 🌙 نبض الليلة — الحاجزون خارج غرف اللعب
});

// ══════════════════════════════════════════════════════
// 🚀 Server Start
// ══════════════════════════════════════════════════════
async function main() {
  // ── الاتصال بالخدمات ──
  console.log('🔄 Connecting to Redis...');
  await connectRedis();

  console.log('🔄 Connecting to PostgreSQL...');
  await connectDB();
  // 🔐 قائمة حسابات «فعالية خاصة» — قبل أيّ طلب (التحميل الأوّل + كلّ ٣٠ ثانية)
  startRoomOnlyWatcher();

  // ── بذر البيانات ──
  await seedDatabase();

  // ── 🏆 تحميل إعدادات التقدّم على معاملات الحساب في الذاكرة ──
  // بدونها تُخدَم عتبات البروفايل (rrRequired/nextLevelXP) بالقيم الافتراضية المدمجة في الكود
  // بعد كل إعادة تشغيل، حتى تنتهي أول مباراة في العملية. (تُحدَّث أيضاً عند حفظ الإعدادات.)
  try {
    const { getProgressionConfig } = await import('./routes/progression-settings.routes.js');
    const { applyProgressionConfig } = await import('./services/progression.service.js');
    applyProgressionConfig(await getProgressionConfig());
    console.log('✅ Progression config loaded into runtime parameters');
  } catch (err: any) {
    console.warn('⚠️ Progression config boot load failed (defaults in effect):', err.message);
  }

  // ── إعادة بناء الغرف النشطة من Redis ──
  await rehydrateActiveRooms();

  // ── هجرة اللاعبين القدامى (تعيين كلمة سر افتراضية) ──
  try {
    const { migratePlayersWithDefaultPassword } = await import('./services/player.service.js');
    await migratePlayersWithDefaultPassword();
  } catch (err: any) {
    console.error('⚠️ Player migration skipped:', err.message);
  }

  // ── إضافة عمود welcome_bonus_applied (إن لم يكن موجوداً) ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS welcome_bonus_applied BOOLEAN DEFAULT false`);
      console.log('✅ welcome_bonus_applied column ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ welcome_bonus_applied migration:', err.message);
  }

  // ── إضافة أعمدة اللعب عن بُعد على sessions (إن لم تكن موجودة) — إضافيّ لا يمسّ غرف القاعة ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS is_remote BOOLEAN DEFAULT false`);
      await db.execute(sql`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS host_player_id INTEGER`);
      console.log('✅ sessions remote-play columns ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ sessions remote-play columns migration:', err.message);
  }

  // ── إضافة أعمدة صلاحيّات اللعب عن بُعد على players (إن لم تكن موجودة) — بوّابتا الاستضافة والانضمام ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS can_host_remote BOOLEAN DEFAULT false`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS remote_access_until TIMESTAMP`);
      // 📍 إعفاء لاعبٍ بعينه من سياج الفعاليّة (جهازٌ لا يُنتج قراءة موقع)
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS geofence_exempt BOOLEAN DEFAULT false`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS geofence_exempt_reason VARCHAR(200) DEFAULT ''`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS geofence_exempt_by INTEGER`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS geofence_exempt_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS player_id INTEGER`);
      // 🎁 مكافآت التقدّم اليدويّة (حجز مبكر وغيرها) — تدخل في إعادة الاحتساب فلا تُمحى
      await db.execute(sql`CREATE TABLE IF NOT EXISTS rank_bonuses (
        id SERIAL PRIMARY KEY,
        player_id INTEGER NOT NULL,
        rr INTEGER NOT NULL,
        reason VARCHAR(200) DEFAULT '',
        season_id INTEGER,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL
      )`);
      // 🧪 توسعة الدفتر ليحمل الخبرة أيضاً — شرطُ بقاءِ منح XP.
      // المصالحة (reconcile.service) تُعيد اشتقاق players.* و player_season_stats من الصفر
      // من match_players بعد كل مباراة وعند إنهاء كل فعالية؛ الناجي الوحيد هو هذا الدفتر.
      // فمنحُ خبرةٍ لا يُسجَّل هنا يُمحى تلقائياً خلال ساعات. لا تُلغِ هذه الأعمدة.
      await db.execute(sql`ALTER TABLE rank_bonuses ADD COLUMN IF NOT EXISTS xp INTEGER DEFAULT 0`);
      await db.execute(sql`ALTER TABLE rank_bonuses ADD COLUMN IF NOT EXISTS activity_id INTEGER`);
      await db.execute(sql`ALTER TABLE rank_bonuses ADD COLUMN IF NOT EXISTS granted_by INTEGER`);
      await db.execute(sql`ALTER TABLE rank_bonuses ADD COLUMN IF NOT EXISTS meta JSONB`);
      // rr كان NOT NULL بلا افتراضيّ — ومنحُ خبرةٍ صرفٍ يُدرج rr=0، فنُرخي القيد بافتراضيّ
      await db.execute(sql`ALTER TABLE rank_bonuses ALTER COLUMN rr SET DEFAULT 0`);
      // 🔒 حارس الازدواج على مستوى القاعدة — لا يعتمد على فحصٍ سابقٍ قد يتسابق.
      // ⚠️ مغلَّف بـDO لأنّ فشلَه (صفوفٌ قديمة مكرّرة) داخل هذه الـtry الواحدة يُجهض
      //    ~١٥٠ سطر ميغريشن بعده عند كلّ إقلاع. سببٌ صامتٌ لا يستحقّ ذلك الثمن.
      //    جزئيّ على reason غير الفارغ: الافتراضيّ '' وقد يتكرّر لنفس اللاعب بلا ضرر.
      await db.execute(sql`DO $$ BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS rank_bonuses_player_reason_uniq
          ON rank_bonuses (player_id, reason) WHERE reason <> '';
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'rank_bonuses unique index skipped: %', SQLERRM;
      END $$`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS rank_bonuses_activity_idx ON rank_bonuses (activity_id)`);
      // 📉 موضعُ سطر الدفتر بين المباريات (خصم الغياب 2026-10-04): المصالحة تطبّق كلَّ سطرٍ في زمنه
      //    لا بعد كلّ المباريات — وإلّا عاد خصمٌ أُخذ من لاعبٍ منخفضٍ يأكل مكاسبه اللاحقة (دَين).
      //    مُشغِّلٌ يملؤه لكلّ سطرٍ جديد من أيّ مسار؛ والقديمةُ تُثبَّت مرّةً على لحظة الترحيل
      //    (= بعد كلّ ما جرى) فلا يتغيّر ترتيبُ أحدٍ اليوم.
      try {
        await db.execute(sql`ALTER TABLE rank_bonuses ADD COLUMN IF NOT EXISTS apply_after_match_id INTEGER`);
        await db.execute(sql`CREATE TABLE IF NOT EXISTS one_time_migrations (key VARCHAR(100) PRIMARY KEY, ran_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
        await db.execute(sql`WITH claim AS (
            INSERT INTO one_time_migrations (key) VALUES ('rank-ledger-anchor-2026-10-04') ON CONFLICT DO NOTHING RETURNING key)
          UPDATE rank_bonuses SET apply_after_match_id = COALESCE((SELECT max(id) FROM matches), 0)
           WHERE apply_after_match_id IS NULL AND EXISTS (SELECT 1 FROM claim)`);
        await db.execute(sql`CREATE OR REPLACE FUNCTION rank_bonuses_anchor() RETURNS trigger AS $fn$
          BEGIN
            IF NEW.apply_after_match_id IS NULL THEN
              NEW.apply_after_match_id := COALESCE((SELECT max(id) FROM matches), 0);
            END IF;
            RETURN NEW;
          END $fn$ LANGUAGE plpgsql`);
        await db.execute(sql`DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'rank_bonuses_anchor_trg') THEN
            CREATE TRIGGER rank_bonuses_anchor_trg BEFORE INSERT ON rank_bonuses FOR EACH ROW EXECUTE FUNCTION rank_bonuses_anchor();
          END IF;
        END $$`);
      } catch (e: any) { console.warn('⚠️ rank ledger anchor migration:', e?.message || e); }
      // ── 🤖 بوت الواتساب: توكنز الكاش + أعلام تشغيل دائمة (قفل الإرسال يصمد عبر إعادة التشغيل) ──
      await db.execute(sql`ALTER TABLE wa_bot_usage ADD COLUMN IF NOT EXISTS cached_tokens INTEGER DEFAULT 0`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_bot_usage ADD COLUMN IF NOT EXISTS reply_ms INTEGER`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_bot_usage ADD COLUMN IF NOT EXISTS tools JSONB DEFAULT '[]'::jsonb`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_bot_usage ADD COLUMN IF NOT EXISTS flags JSONB DEFAULT '{}'::jsonb`).catch(() => {});
      await db.execute(sql`CREATE TABLE IF NOT EXISTS wa_runtime_flags (key VARCHAR(40) PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS wa_bot_settings_history (id SERIAL PRIMARY KEY, saved_at TIMESTAMP DEFAULT NOW(), reason TEXT, system_prompt TEXT, knowledge_base TEXT)`);
      // ── 🎟️ بطاقة الولاء (ختم الدون) ──
      await db.execute(sql`CREATE TABLE IF NOT EXISTS loyalty_config (id SERIAL PRIMARY KEY, key VARCHAR(40) UNIQUE NOT NULL, value JSONB NOT NULL, updated_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS loyalty_stamps (
        id SERIAL PRIMARY KEY,
        player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        activity_id INTEGER NOT NULL,
        booking_id INTEGER,
        location_id INTEGER,
        period VARCHAR(7) NOT NULL,
        lead_hours NUMERIC(7,1),
        match_id INTEGER,
        source VARCHAR(10) DEFAULT 'auto' NOT NULL,
        granted_by INTEGER,
        note TEXT,
        voided_at TIMESTAMP,
        voided_by INTEGER,
        void_reason TEXT,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL,
        UNIQUE (player_id, activity_id)
      )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS loyalty_stamps_period_idx ON loyalty_stamps (period, player_id)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS loyalty_rewards (
        id SERIAL PRIMARY KEY,
        player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        period VARCHAR(7) NOT NULL,
        seq INTEGER NOT NULL,
        kind VARCHAR(12),
        status VARCHAR(16) DEFAULT 'pending_choice' NOT NULL,
        value JSONB DEFAULT '{}'::jsonb,
        earned_at TIMESTAMP DEFAULT NOW() NOT NULL,
        choose_by TIMESTAMP,
        expires_at TIMESTAMP,
        redeemed_at TIMESTAMP,
        redeemed_ref_type VARCHAR(12),
        redeemed_ref_id INTEGER,
        redeemed_by INTEGER,
        celebrated_at TIMESTAMP,
        void_reason TEXT,
        note TEXT,
        UNIQUE (player_id, period, seq)
      )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS loyalty_rewards_player_status_idx ON loyalty_rewards (player_id, status)`);
      await db.execute(sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS loyalty_reward_id INTEGER`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS loyalty_discount NUMERIC(10,2) DEFAULT 0`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS loyalty_reward_id INTEGER`);
      // ── 🎁 عروضُ الحديث مع البوت (نقاطٌ هديّة لمن يحادث الدون خلال ساعاتٍ محدَّدة) ──
      //
      // 🔴 المطالبةُ صفٌّ مستقلٌّ عن الدفتر عمداً: الدفترُ يحمل **ما مُنح**،
      //    والمطالبةُ تحمل **ما لم يُمنح بعد ولماذا** (بلا حساب، بلا مدينة،
      //    مستبعَد) — وهذا نصفُ قيمة الميزة: «٣١ حادثوا البوت ولم يأخذوا لأنّهم
      //    بلا حساب» رقمٌ يقود قراراً، بخلاف صمتٍ لا يُفسَّر.
      // ── 🪑 طيُّ مجموعات المتابعة (علاج العدّ المزدوج) ──
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS companions_collapsed INTEGER DEFAULT 0`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS companions_collapsed_at TIMESTAMP`);
      // ── 🕘 متابعة الوصول: موعد الوصول المتوقّع + رسالة المتابعة + اعتذار العميل + سجلّ بتراجع ──
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS eta_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS eta_source VARCHAR(8)`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS eta_note TEXT`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS followup_sent_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS followup_message_id INTEGER`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS declined_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS declined_via VARCHAR(12)`);
      await db.execute(sql`ALTER TABLE wa_bot_settings ADD COLUMN IF NOT EXISTS arrival_followup JSONB DEFAULT '{}'::jsonb`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS reservation_events (
          id SERIAL PRIMARY KEY,
          reservation_id INTEGER NOT NULL,
          activity_id INTEGER,
          at TIMESTAMP NOT NULL DEFAULT NOW(),
          actor VARCHAR(8) NOT NULL,
          actor_name VARCHAR(100) DEFAULT '',
          kind VARCHAR(20) NOT NULL,
          detail JSONB DEFAULT '{}'::jsonb,
          quote TEXT,
          undone_at TIMESTAMP
        )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS reservation_events_activity_idx ON reservation_events (activity_id, id DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS reservation_events_res_idx ON reservation_events (reservation_id, id DESC)`);
      // ── ⏱️ متابعة المحادثات الصامتة قبل الحجز ──
      await db.execute(sql`ALTER TABLE wa_bot_settings ADD COLUMN IF NOT EXISTS followup JSONB DEFAULT '{}'::jsonb`);
      await db.execute(sql`ALTER TABLE wa_bot_settings ADD COLUMN IF NOT EXISTS restyle JSONB DEFAULT '{}'::jsonb`);
      await db.execute(sql`ALTER TABLE staff ADD COLUMN IF NOT EXISTS tokens_valid_from TIMESTAMP`);
      await db.execute(sql`ALTER TABLE room_feedback ADD COLUMN IF NOT EXISTS answers JSONB DEFAULT '{}'::jsonb`);
      await db.execute(sql`ALTER TABLE room_feedback ADD COLUMN IF NOT EXISTS source VARCHAR(8)`);
      // 🔎 وسمُ الصفوف التاريخيّة مرّةً واحدة بالاستنتاج الذي كان صحيحاً حتّى
      //    2026-09-25: الواتساب يملأ `overall` وحده، والتطبيق يملأ الأبعاد كلّها.
      //    الصفوفُ الجديدة تُوسَم عند كتابتها فلا يعود الاستنتاج مستعملاً.
      await db.execute(sql`
        UPDATE room_feedback SET source = CASE WHEN venue IS NULL AND gameplay IS NULL THEN 'wa' ELSE 'app' END
         WHERE source IS NULL AND submitted_at IS NOT NULL`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS survey_questions (
          id SERIAL PRIMARY KEY,
          key VARCHAR(40) NOT NULL UNIQUE,
          text TEXT NOT NULL,
          type VARCHAR(12) NOT NULL DEFAULT 'likert',
          channel VARCHAR(8) NOT NULL DEFAULT 'app',
          options JSONB DEFAULT '[]'::jsonb,
          sort_order INTEGER NOT NULL DEFAULT 100,
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          column_name VARCHAR(40),
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          retired_at TIMESTAMP
        )`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS followup_stage SMALLINT DEFAULT 0`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS followup_last_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS followup_stopped_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS followup_stop_reason VARCHAR(40) DEFAULT ''`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_conv_followup ON wa_conversations (followup_stage, last_message_at) WHERE status = 'open'`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS wa_reward_config (key VARCHAR(40) PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS wa_reward_events (
        id SERIAL PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        status VARCHAR(16) DEFAULT 'scheduled' NOT NULL,
        starts_at TIMESTAMP NOT NULL,
        ends_at TIMESTAMP NOT NULL,
        kind VARCHAR(8) DEFAULT 'RR' NOT NULL,
        amount INTEGER NOT NULL,
        season_id INTEGER,
        only_city_id INTEGER,
        min_messages INTEGER DEFAULT 1 NOT NULL,
        max_players INTEGER DEFAULT 0 NOT NULL,
        max_total_points INTEGER DEFAULT 0 NOT NULL,
        grace_hours INTEGER DEFAULT 24 NOT NULL,
        cooldown_days INTEGER DEFAULT 7 NOT NULL,
        exclude_staff BOOLEAN DEFAULT true NOT NULL,
        skip_activity_hours BOOLEAN DEFAULT false NOT NULL,
        promote_in_bot BOOLEAN DEFAULT true NOT NULL,
        announce JSONB DEFAULT '{}'::jsonb,
        awarded_count INTEGER DEFAULT 0 NOT NULL,
        awarded_points INTEGER DEFAULT 0 NOT NULL,
        created_by VARCHAR(100) DEFAULT '',
        meta JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL,
        updated_at TIMESTAMP DEFAULT NOW() NOT NULL,
        ended_at TIMESTAMP
      )`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS wa_reward_claims (
        id SERIAL PRIMARY KEY,
        event_id INTEGER NOT NULL REFERENCES wa_reward_events(id) ON DELETE CASCADE,
        conversation_id INTEGER NOT NULL,
        phone VARCHAR(20) DEFAULT '' NOT NULL,
        player_id INTEGER,
        messages_counted INTEGER DEFAULT 0 NOT NULL,
        first_message_at TIMESTAMP DEFAULT NOW() NOT NULL,
        last_message_at TIMESTAMP DEFAULT NOW() NOT NULL,
        state VARCHAR(20) DEFAULT 'counting' NOT NULL,
        reject_code VARCHAR(32) DEFAULT '',
        city_id INTEGER,
        amount INTEGER DEFAULT 0 NOT NULL,
        kind VARCHAR(8) DEFAULT '',
        awarded_at TIMESTAMP,
        ledger_ref VARCHAR(64) DEFAULT '',
        expires_at TIMESTAMP,
        meta JSONB DEFAULT '{}'::jsonb
      )`);
      // مطالبةٌ واحدة لكلّ محادثة، ومنحةٌ واحدة لكلّ لاعب — القاعدة تمنع الازدواج لا الكود
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_reward_claim_conv ON wa_reward_claims (event_id, conversation_id)`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_reward_claim_player ON wa_reward_claims (event_id, player_id) WHERE player_id IS NOT NULL`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_reward_claims_state ON wa_reward_claims (state, expires_at)`);
      // عرضٌ واحد يعمل في اللحظة الواحدة — وإلّا فمطالبتان لنفس المحادثة
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_reward_one_running ON wa_reward_events ((status)) WHERE status = 'running'`);
      // ── 🎟️ عروض الحجز الجماعيّ «جيب صحابك» (booking-offers.service) ──
      await db.execute(sql`CREATE TABLE IF NOT EXISTS booking_offers (
        id SERIAL PRIMARY KEY, name VARCHAR(120) NOT NULL, status VARCHAR(12) DEFAULT 'draft' NOT NULL,
        group_size INTEGER NOT NULL, pay_for INTEGER NOT NULL, repeat BOOLEAN DEFAULT true NOT NULL,
        book_from TIMESTAMP NOT NULL, book_until TIMESTAMP NOT NULL, lead_hours INTEGER DEFAULT 0 NOT NULL,
        activity_ids JSONB DEFAULT '[]'::jsonb NOT NULL, max_groups INTEGER DEFAULT 0 NOT NULL, per_customer INTEGER DEFAULT 1 NOT NULL,
        priority_hours INTEGER DEFAULT 24 NOT NULL, announce BOOLEAN DEFAULT true NOT NULL, announce_text TEXT DEFAULT '',
        notify_existing BOOLEAN DEFAULT true NOT NULL, notified_at TIMESTAMP, created_by VARCHAR(100) DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW() NOT NULL, updated_at TIMESTAMP DEFAULT NOW() NOT NULL, deleted_at TIMESTAMP)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS booking_groups (
        id SERIAL PRIMARY KEY, activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
        reservation_id INTEGER REFERENCES reservations(id) ON DELETE SET NULL, owner_phone VARCHAR(20) NOT NULL,
        owner_player_id INTEGER, owner_name VARCHAR(150) DEFAULT '', conversation_id INTEGER,
        offer_id INTEGER REFERENCES booking_offers(id) ON DELETE SET NULL, terms JSONB DEFAULT '{}'::jsonb NOT NULL,
        declared_people INTEGER NOT NULL, promised_free INTEGER DEFAULT 0 NOT NULL, source VARCHAR(12) DEFAULT 'bot' NOT NULL,
        priority BOOLEAN DEFAULT false NOT NULL, status VARCHAR(12) DEFAULT 'claimed' NOT NULL,
        settled_free INTEGER, settled_at TIMESTAMP, settled_by VARCHAR(100),
        created_at TIMESTAMP DEFAULT NOW() NOT NULL, updated_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      // مجموعةٌ فعّالة واحدة لصاحب الحجز في الفعاليّة — الترقيةُ تعدّلها لا تُنشئ ثانية
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_group_owner ON booking_groups (activity_id, owner_phone) WHERE status <> 'void'`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_booking_groups_res ON booking_groups (reservation_id)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS booking_group_members (
        id SERIAL PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES booking_groups(id) ON DELETE CASCADE,
        activity_id INTEGER NOT NULL, name VARCHAR(100) NOT NULL, phone VARCHAR(20), player_id INTEGER, booking_id INTEGER,
        status VARCHAR(12) DEFAULT 'pending' NOT NULL, invite_token VARCHAR(48), accepted_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL, updated_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      // الشخصُ في مجموعةٍ فعّالة واحدة للفعاليّة — الأسبق يثبت
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_bgm_phone_activity ON booking_group_members (activity_id, phone) WHERE phone IS NOT NULL AND status IN ('booked','pending','joined')`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_bgm_token ON booking_group_members (invite_token) WHERE invite_token IS NOT NULL`);
      // ── 🎬 عرض ليلة الإطلاق (launch-show.service) ──
      try { const { ensureLaunchTables } = await import('./services/launch-show.service.js'); await ensureLaunchTables(db); } catch (e: any) { console.warn('⚠️ launch show tables:', e.message); }
      // ── 🎱 البنجو (bingo.service): الجداول، ثمّ مؤقّت إغلاق نوافذ المقارنة والسحب التلقائيّ ──
      try { const { ensureBingoTables, startBingoTicker } = await import('./services/bingo.service.js'); await ensureBingoTables(db); startBingoTicker(); } catch (e: any) { console.warn('⚠️ bingo tables:', e.message); }
      try { const { ensureFakaratTables } = await import('./services/fakarat.service.js'); await ensureFakaratTables(db); } catch (e: any) { console.warn('⚠️ fakarat tables:', e.message); }
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_bgm_group ON booking_group_members (group_id)`);
      await db.execute(sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS group_id INTEGER`);
      await db.execute(sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS offer_free BOOLEAN DEFAULT false`);
      // 🤝 «سعر الاثنين» (pair-price.service): نوع العرض، ووسمُ السعر الذي كتبه المُصالِح، وتذكيرٌ واحد لمن لم يؤكّد
      await db.execute(sql`ALTER TABLE booking_offers ADD COLUMN IF NOT EXISTS split BOOLEAN DEFAULT false NOT NULL`);
      await db.execute(sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS pair_group_id INTEGER`);
      await db.execute(sql`ALTER TABLE booking_group_members ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS offers_announced JSONB DEFAULT '{}'::jsonb`);
      // ── 💸 سعر الدون المبكّر (early-price.service) ──
      await db.execute(sql`CREATE TABLE IF NOT EXISTS early_price_promos (
        id SERIAL PRIMARY KEY, name VARCHAR(120) NOT NULL, status VARCHAR(12) DEFAULT 'draft' NOT NULL,
        mode VARCHAR(8) DEFAULT 'fixed' NOT NULL, value NUMERIC(10,2) NOT NULL, lead_hours INTEGER DEFAULT 24 NOT NULL,
        act_from TIMESTAMP NOT NULL, act_until TIMESTAMP NOT NULL, scope VARCHAR(8) DEFAULT 'all' NOT NULL,
        city_ids JSONB DEFAULT '[]'::jsonb, activity_ids JSONB DEFAULT '[]'::jsonb, exclude_ids JSONB DEFAULT '[]'::jsonb,
        announce BOOLEAN DEFAULT true, announce_text TEXT DEFAULT '', activated_at TIMESTAMP, created_by VARCHAR(100) DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW() NOT NULL, updated_at TIMESTAMP DEFAULT NOW() NOT NULL, deleted_at TIMESTAMP)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS no_show_strikes (
        id SERIAL PRIMARY KEY, player_id INTEGER, phone VARCHAR(20), activity_id INTEGER, reservation_id INTEGER,
        kind VARCHAR(16) DEFAULT 'no_show' NOT NULL, status VARCHAR(12) DEFAULT 'active' NOT NULL,
        consumed_by_reservation_id INTEGER, consumed_at TIMESTAMP, waived_by VARCHAR(100), waived_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      // حجزٌ واحد = غيابٌ واحد على الأكثر (غيابٌ أو إلغاءٌ متأخّر)
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_nss_reservation ON no_show_strikes (reservation_id) WHERE reservation_id IS NOT NULL`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_nss_active ON no_show_strikes (status, player_id, phone)`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS unit_price NUMERIC(10,2)`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS price_promo_id INTEGER`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS promo_seats INTEGER`);
      await db.execute(sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS unit_price NUMERIC(10,2)`);
      await db.execute(sql`ALTER TABLE bookings ADD COLUMN IF NOT EXISTS price_promo_id INTEGER`);
      await db.execute(sql`ALTER TABLE activities ADD COLUMN IF NOT EXISTS no_show_judged_at TIMESTAMP`);
      // 🗳️ سجلّ التصويت مع المباراة (يُقرأ بـSQL خام — لا عمود في مخطّط Drizzle كي لا يسبق الترحيل)
      await db.execute(sql`ALTER TABLE matches ADD COLUMN IF NOT EXISTS vote_log JSONB`);
      // 🌙 سجلُّ الليالي والقدرات (2026-12-06) — أفعالُ الليل كانت تضيع مع الغرفة فلا يُعاد حسابُها
      await db.execute(sql`ALTER TABLE matches ADD COLUMN IF NOT EXISTS night_log JSONB`);
      // 💾 إعداداتُ التقدّم كاملةً في القاعدة (لا مفاتيح تُقرأ من الكود بصمت)
      try {
        const { persistFullConfig } = await import('./routes/progression-settings.routes.js');
        const r = await persistFullConfig();
        if (r.written) console.log(`💾 [progression] config persisted — added: ${r.added.join(', ') || '(none)'}`);
      } catch (e: any) { console.warn('⚠️ [progression] persist config:', e?.message); }
      // 📉 خصم الغياب: إعفاءُ فعاليّة (مناسبةٌ خاصّة) + وسمُ الحكم مرّةً واحدة
      await db.execute(sql`ALTER TABLE activities ADD COLUMN IF NOT EXISTS absence_exempt BOOLEAN NOT NULL DEFAULT false`);
      await db.execute(sql`ALTER TABLE activities ADD COLUMN IF NOT EXISTS absence_judged_at TIMESTAMP`);
      // ── 🧭 خطّة توحيد الحجز م٢-أ: القناة والفاعل صريحان، ورابطٌ صريح من صفّ الحجز إلى صفّ المتابعة ──
      try {
        const { migrateBookingChannelLink } = await import('./migrations-booking-channel.js');
        await migrateBookingChannelLink(db);
        // 📜 م٣: سجلّ الحجز، والإلغاء حالةٌ ظاهرة
        const { migrateBookingEvents } = await import('./migrations-booking-events.js');
        await migrateBookingEvents(db);
        // 🪑 م٥ج: السقف الاختياريّ وقائمة الانتظار بالدور (ق١، ق٢٠)
        const { migrateCapacityQueue, startQueueJobs } = await import('./services/capacity-queue.service.js');
        await migrateCapacityQueue(db);
        startQueueJobs();
        // 👥 م٥ب: «أصحابي» و«مجموعاتي» والثقة ورموز الانضمام
        const { migrateFriends } = await import('./services/friends.service.js');
        await migrateFriends(db);
        // 🪑 م٥: مقعدٌ لكلّ شخص بسعره وحالة دفعه
        const { migrateSeats } = await import('./services/seats.service.js');
        await migrateSeats(db);
        // 💸 م٤-ب: قنوات العرض ونطاق الأيّام (ق٣، ق٢٣)
        await db.execute(sql`ALTER TABLE early_price_promos ADD COLUMN IF NOT EXISTS channels JSONB DEFAULT '["bot","admin"]'::jsonb`);
        await db.execute(sql`ALTER TABLE early_price_promos ADD COLUMN IF NOT EXISTS weekdays JSONB DEFAULT '[]'::jsonb`);
        await db.execute(sql`ALTER TABLE booking_offers ADD COLUMN IF NOT EXISTS weekdays JSONB DEFAULT '[]'::jsonb`);
        await db.execute(sql`ALTER TABLE booking_offers ADD COLUMN IF NOT EXISTS exclude_ids JSONB DEFAULT '[]'::jsonb`);
      } catch (e: any) { console.warn('⚠️ booking channel/link migration:', e?.message || e); }
      // ما انتهى قبل هذه الميزة يحكمه الخصمُ الرجعيّ (scripts/apply-absence-retro.ts) لا المجدول —
      // وإلّا حكم المجدولُ آخرَ أربعة أيّام منفردةً قبله وتضاعفت الإشعارات. ما زال يلعب يبقى للحكم عند نهايته.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS one_time_migrations (key VARCHAR(100) PRIMARY KEY, ran_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`WITH claim AS (
          INSERT INTO one_time_migrations (key) VALUES ('absence-judged-backfill-2026-10-04') ON CONFLICT DO NOTHING RETURNING key)
        UPDATE activities a SET absence_judged_at = NOW()
         WHERE a.absence_judged_at IS NULL AND a.date < NOW() AND EXISTS (SELECT 1 FROM claim)
           AND (a.status IN ('completed', 'cancelled') OR a.date < NOW() - INTERVAL '8 hours')
           AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.activity_id = a.id AND s.deleted_at IS NULL AND s.is_active = TRUE)`);
      // 📣 القروب العامّ أُلغي (2026-09-30): الافتراضيّة في wa_groups تصير قناة الواتساب — آمنٌ للتكرار
      await db.execute(sql`UPDATE wa_groups SET url = 'https://whatsapp.com/channel/0029VbDvCna8F2p6cjMpJW3d', name = 'قناة مافيا كلوب', updated_at = NOW()
        WHERE is_default = true AND url LIKE '%Bz1ipm8YxR31u5OEUOxeJZ%'`).catch(async () => {
          await db.execute(sql`UPDATE wa_groups SET url = 'https://whatsapp.com/channel/0029VbDvCna8F2p6cjMpJW3d', name = 'قناة مافيا كلوب' WHERE is_default = true AND url LIKE '%Bz1ipm8YxR31u5OEUOxeJZ%'`).catch(() => {});
        });
      // ── 📇 دفتر أرقام MC: مزامنة CardDAV (contacts-sync.service) ──
      await db.execute(sql`CREATE TABLE IF NOT EXISTS contacts_sync_config (key VARCHAR(40) PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`CREATE SEQUENCE IF NOT EXISTS carddav_version_seq`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS carddav_cards (
        uid VARCHAR(40) PRIMARY KEY, etag VARCHAR(40) NOT NULL, vcard TEXT NOT NULL DEFAULT '', source VARCHAR(12),
        version BIGINT NOT NULL, deleted BOOLEAN DEFAULT false NOT NULL, updated_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_carddav_cards_version ON carddav_cards (version)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS carddav_devices (
        id SERIAL PRIMARY KEY, label VARCHAR(80) NOT NULL, username VARCHAR(20) NOT NULL UNIQUE, password_hash TEXT NOT NULL,
        created_by VARCHAR(100) DEFAULT '', created_at TIMESTAMP DEFAULT NOW() NOT NULL, last_seen_at TIMESTAMP, last_ip VARCHAR(64), revoked_at TIMESTAMP)`);
      // رابط ملفّ الإعداد لمرّة: الرمز مُجزَّأ، وكلمة السرّ مُعمّاة حتّى أوّل استعمالٍ أو ٣٠ دقيقة
      await db.execute(sql`ALTER TABLE carddav_devices ADD COLUMN IF NOT EXISTS setup_token_hash VARCHAR(64)`);
      await db.execute(sql`ALTER TABLE carddav_devices ADD COLUMN IF NOT EXISTS setup_secret TEXT`);
      await db.execute(sql`ALTER TABLE carddav_devices ADD COLUMN IF NOT EXISTS setup_expires_at TIMESTAMP`);
      // ── 📣 إشعار إلغاء الفعاليّة (activity-cancel-notice.service) — إشعارٌ لكلّ فعاليّة + مستلمٌ لكلّ رقم ──
      await db.execute(sql`CREATE TABLE IF NOT EXISTS activity_cancel_notices (
        id SERIAL PRIMARY KEY, activity_id INTEGER NOT NULL UNIQUE, created_at TIMESTAMP DEFAULT NOW() NOT NULL, created_by VARCHAR(100) DEFAULT '',
        text TEXT NOT NULL DEFAULT '', before_start BOOLEAN DEFAULT true NOT NULL, skipped_reason VARCHAR(30), runs INTEGER DEFAULT 1 NOT NULL, last_run_at TIMESTAMP)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS activity_cancel_recipients (
        id SERIAL PRIMARY KEY, activity_id INTEGER NOT NULL, phone VARCHAR(20) NOT NULL, name VARCHAR(150) DEFAULT '', player_id INTEGER,
        source VARCHAR(12), people INTEGER DEFAULT 1, conversation_id INTEGER, window_open BOOLEAN DEFAULT false, opted_out BOOLEAN DEFAULT false,
        outcome VARCHAR(20) NOT NULL, error TEXT, wa_message_id INTEGER, sent_at TIMESTAMP, created_at TIMESTAMP DEFAULT NOW() NOT NULL,
        UNIQUE (activity_id, phone))`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS analytics_cache (key VARCHAR(40) PRIMARY KEY, payload JSONB NOT NULL, refreshed_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS analytics_config (key VARCHAR(40) PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      // ── 🍽️ نظام طلبات المنيو والفواتير (F&B) ──
      await db.execute(sql`ALTER TABLE activities ADD COLUMN IF NOT EXISTS menu_ordering_enabled BOOLEAN DEFAULT false`);
      // 🗓️ برنامج الليلة (الجدول الزمنيّ للألعاب) — يُطبع في كشف الحضور
      await db.execute(sql`ALTER TABLE activities ADD COLUMN IF NOT EXISTS game_schedule JSONB DEFAULT '[]'::jsonb`);
      // 🔊 آخرُ تعيينٍ للملفّ الصوتيّ — حسمُ المفتاح المشترك بلا نزع
      await db.execute(sql`ALTER TABLE sound_effects ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW()`);
      await db.execute(sql`UPDATE sound_effects SET updated_at = COALESCE(updated_at, created_at)`);
      // ⏱ مدّةُ التشغيل لكلّ حدث — { eventKey: ms }
      await db.execute(sql`ALTER TABLE sound_effects ADD COLUMN IF NOT EXISTS durations JSONB DEFAULT '{}'::jsonb`);
      await db.execute(sql`ALTER TABLE activities ADD COLUMN IF NOT EXISTS add_game_fee_to_bill BOOLEAN DEFAULT false`);

      // ── 💬 مجموعاتُ الواتساب حسب المنطقة والجنس ──
      //
      // 🔴 جدولٌ لا ثابتٌ في الشفرة: الروابطُ تنتهي صلاحيّتُها، والمجموعاتُ
      //    تُنشأ وتُغلق، والمناطقُ تتوسّع — وكلُّ واحدةٍ من هذه كانت ستعني
      //    نشرةً كاملة. المالكُ يديرها من اللوحة.
      //
      // 🔴 والمنطقةُ نقطةٌ ونصفُ قطر لا اسمُ مدينة: حدودُ المدن الإداريّة
      //    متداخلةٌ ولا يعرفها الجهاز، والدائرةُ تُرسم على الخريطة وتُفهم.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS wa_groups (
        id SERIAL PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        latitude DOUBLE PRECISION,
        longitude DOUBLE PRECISION,
        radius_km DOUBLE PRECISION DEFAULT 20,
        gender VARCHAR(10) DEFAULT 'ANY' NOT NULL,
        url TEXT NOT NULL,
        is_default BOOLEAN DEFAULT false NOT NULL,
        is_active BOOLEAN DEFAULT true NOT NULL,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL,
        updated_at TIMESTAMP DEFAULT NOW() NOT NULL
      )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_groups_active ON wa_groups (is_active)`);

      // بذرةٌ لمرّةٍ واحدة — القواعدُ الثلاث القائمة، ثمّ تُدار من اللوحة
      await db.execute(sql`
        INSERT INTO wa_groups (name, latitude, longitude, radius_km, gender, url, is_default)
        SELECT * FROM (VALUES
          ('قناة مافيا كلوب', NULL::double precision, NULL::double precision, NULL::double precision, 'ANY', 'https://whatsapp.com/channel/0029VbDvCna8F2p6cjMpJW3d', true),
          ('الزرقاء — ذكور', 32.0728, 36.0880, 20, 'MALE', 'https://chat.whatsapp.com/I4WdkfLH16125VWkFa6AlZ?s=cl&p=i&mlu=4&ilr=4', false),
          ('الزرقاء — إناث', 32.0728, 36.0880, 20, 'FEMALE', 'https://chat.whatsapp.com/JMTnVWMsPie3Bny0kits0C?s=cl&p=i&mlu=4&ilr=4', false)
        ) AS v(name, latitude, longitude, radius_km, gender, url, is_default)
        WHERE NOT EXISTS (SELECT 1 FROM wa_groups)
      `);

      // ── 📝 ملاحظاتُ الموظّفين عن اللاعب ──
      //
      // 🔴 اثنان وثمانون جدولاً في القاعدة وليس فيها حقلُ ملاحظةٍ واحدٌ على
      //    مستوى اللاعب — والحاجةُ مثبتةٌ بالالتفاف عليها: ثلاثون ملاحظةً
      //    بخطّ إنسانٍ كُتبت في حقلِ ملاحظةِ **الحجز**، فيها أوصافٌ اجتماعيّةٌ
      //    وعمرُ قاصرةٍ يقرؤها كلُّ من يفتح الحجز. الجدولُ يعطيها مكاناً
      //    محروساً بدل أن تتسرّب إلى حيث لا تنتمي.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS player_notes (
        id SERIAL PRIMARY KEY,
        player_id INTEGER NOT NULL,
        staff_id INTEGER,
        staff_username VARCHAR(60),
        text TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL
      )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_player_notes_player ON player_notes (player_id, created_at DESC)`);

      // ── 🏆 لحاقُ lifetime_matches بالواقع ──
      //
      // 🔴 GREATEST لا إسناد: العمودُ قد يحمل مبارياتٍ من قبل جدول
      //    match_players نفسِه (النظامُ أقدمُ من الجدول)، فالإسنادُ المباشر
      //    كان سيُنقص تاريخَ القدامى. ولا يضرّ تكرارُه — لا-عمليٌّ بعد أوّل مرّة.
      await db.execute(sql`
        UPDATE players p
        SET lifetime_matches = GREATEST(COALESCE(p.lifetime_matches, 0), r.n)
        FROM (SELECT player_id, count(*)::int AS n FROM match_players
              WHERE player_id IS NOT NULL GROUP BY player_id) r
        WHERE r.player_id = p.id AND COALESCE(p.lifetime_matches, 0) < r.n
      `);

      // ── ⚧ تطبيعُ الجنس لمرّةٍ واحدة ──
      //
      // 🔴 العمودُ حمل أربعَ قيمٍ لمعنيَين (MALE/FEMALE/male/female)، والواجهاتُ
      //    تقارن `=== 'FEMALE'` حرفيّاً — فسبعُ لاعباتٍ كنّ يظهرن «ذكر» في كلّ
      //    شاشة، ويُبنى على ذلك قرارُ الإجلاس والأدوارُ المؤنّثة. الكتابةُ صارت
      //    مطبَّعةً في المصدر (utils/gender.util)، وهذا يُصلح ما مضى.
      //
      // 🔴 لا يضرّ تكرارُه: يمسّ الصفوفَ المخالفةَ وحدَها، ويصير لا-عمليّاً
      //    بعد أوّل تنفيذ.
      await db.execute(sql`UPDATE players SET gender = upper(gender) WHERE gender <> upper(gender)`);

      // ── 🔐 الخصوصيّة والموافقة (قانون ٢٤/٢٠٢٣) ──
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS deletion_due_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS deletion_reason VARCHAR(30)`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS anonymized_at TIMESTAMP`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS players_deleted_idx ON players (deleted_at)`);

      await db.execute(sql`CREATE TABLE IF NOT EXISTS policy_versions (
        id SERIAL PRIMARY KEY,
        kind VARCHAR(20) NOT NULL,
        version VARCHAR(20) NOT NULL,
        lang VARCHAR(5) DEFAULT 'ar' NOT NULL,
        title VARCHAR(200) NOT NULL,
        body TEXT NOT NULL,
        change_summary TEXT DEFAULT '',
        requires_reconsent BOOLEAN DEFAULT true NOT NULL,
        published_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL
      )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS policy_versions_kind_idx ON policy_versions (kind, version)`);

      await db.execute(sql`CREATE TABLE IF NOT EXISTS player_consents (
        id SERIAL PRIMARY KEY,
        player_id INTEGER NOT NULL,
        kind VARCHAR(20) NOT NULL,
        version VARCHAR(20) NOT NULL,
        action VARCHAR(12) NOT NULL,
        platform VARCHAR(10) DEFAULT 'web',
        guardian_phone VARCHAR(20),
        guardian_name VARCHAR(100),
        guardian_relation VARCHAR(30),
        created_at TIMESTAMP DEFAULT NOW() NOT NULL
      )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS player_consents_player_idx ON player_consents (player_id, kind)`);

      await db.execute(sql`CREATE TABLE IF NOT EXISTS deletion_requests (
        id SERIAL PRIMARY KEY,
        player_id INTEGER NOT NULL,
        reason VARCHAR(30) NOT NULL,
        requested_at TIMESTAMP DEFAULT NOW() NOT NULL,
        due_at TIMESTAMP NOT NULL,
        status VARCHAR(12) DEFAULT 'pending' NOT NULL,
        restored_at TIMESTAMP,
        completed_at TIMESTAMP,
        chips_at_request INTEGER DEFAULT 0,
        note VARCHAR(300) DEFAULT '',
        platform VARCHAR(10) DEFAULT 'web'
      )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS deletion_requests_due_idx ON deletion_requests (status, due_at)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS deletion_requests_player_idx ON deletion_requests (player_id)`);
      await db.execute(sql`DO $$ BEGIN CREATE TYPE order_status AS ENUM ('new','preparing','delivered','cancelled'); EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS menu_items (
        id SERIAL PRIMARY KEY, location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        category VARCHAR(50) DEFAULT '', name VARCHAR(150) NOT NULL, description TEXT DEFAULT '',
        price DECIMAL(10,2) NOT NULL, club_share DECIMAL(10,2) DEFAULT 0, image_url TEXT,
        is_available BOOLEAN DEFAULT true, sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL, deleted_at TIMESTAMP)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY, activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
        location_id INTEGER NOT NULL REFERENCES locations(id), player_id INTEGER NOT NULL REFERENCES players(id),
        player_name VARCHAR(100) NOT NULL, booking_id INTEGER NOT NULL, session_id INTEGER, physical_id INTEGER,
        status order_status DEFAULT 'new' NOT NULL, total DECIMAL(10,2) NOT NULL, note TEXT DEFAULT '',
        status_changed_by INTEGER, status_changed_at TIMESTAMP, created_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS order_items (
        id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        menu_item_id INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
        name_snapshot VARCHAR(150) NOT NULL, unit_price_snapshot DECIMAL(10,2) NOT NULL,
        club_share_snapshot DECIMAL(10,2) DEFAULT 0, quantity INTEGER DEFAULT 1 NOT NULL)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS order_invoices (
        id SERIAL PRIMARY KEY, invoice_no INTEGER NOT NULL, location_id INTEGER NOT NULL,
        activity_id INTEGER NOT NULL, player_id INTEGER NOT NULL, booking_id INTEGER,
        orders_total DECIMAL(10,2) DEFAULT 0, game_fee_applied BOOLEAN DEFAULT false,
        game_fee_amount DECIMAL(10,2) DEFAULT 0, grand_total DECIMAL(10,2) DEFAULT 0,
        printed_by INTEGER, printed_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'new_order'`);
      // ── 🎯 توحيد الكتالوج (2026-08-06): الباقات داخل المنيو + تحصيل الفاتورة ──
      await db.execute(sql`ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS is_bundle BOOLEAN DEFAULT false NOT NULL`);
      await db.execute(sql`ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS bundle_items JSONB DEFAULT '[]'::jsonb`);
      await db.execute(sql`ALTER TABLE order_items ADD COLUMN IF NOT EXISTS components_snapshot JSONB DEFAULT '[]'::jsonb`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS is_paid BOOLEAN DEFAULT false NOT NULL`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS paid_by INTEGER`);
      // ── 🗂️ أقسام المنيو بمستويين + ⚙️ مجموعات الخيارات (2026-08-06) ──
      await db.execute(sql`CREATE TABLE IF NOT EXISTS menu_categories (
        id SERIAL PRIMARY KEY, location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        parent_id INTEGER, name VARCHAR(60) NOT NULL, sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL, deleted_at TIMESTAMP)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS menu_option_groups (
        id SERIAL PRIMARY KEY, location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        name VARCHAR(80) NOT NULL, selection_type VARCHAR(10) DEFAULT 'single' NOT NULL,
        is_required BOOLEAN DEFAULT false NOT NULL, max_select INTEGER DEFAULT 1, sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL, deleted_at TIMESTAMP)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS menu_option_values (
        id SERIAL PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES menu_option_groups(id) ON DELETE CASCADE,
        name VARCHAR(80) NOT NULL, price_delta DECIMAL(10,2) DEFAULT 0 NOT NULL,
        is_available BOOLEAN DEFAULT true NOT NULL, sort_order INTEGER DEFAULT 0, deleted_at TIMESTAMP)`);
      await db.execute(sql`ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS category_id INTEGER`);
      await db.execute(sql`ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS option_group_ids JSONB DEFAULT '[]'::jsonb`);
      await db.execute(sql`ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS custom_options JSONB DEFAULT '[]'::jsonb`);
      await db.execute(sql`ALTER TABLE order_items ADD COLUMN IF NOT EXISTS options_snapshot JSONB DEFAULT '[]'::jsonb`);
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS region VARCHAR(80) DEFAULT ''`);
      // 🧪 استعارة منيو لمواقع الاختبار (2026-08-09)
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS menu_source_location_id INTEGER`);
      // 💳 الحدّ الأدنى للاستهلاك (2026-08-10) — تفعيلٌ ومبلغٌ لكلّ مكان، وتكملته تتجمّد في لقطة الفاتورة
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS min_charge_enabled BOOLEAN DEFAULT FALSE`);
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS minimum_charge DECIMAL(10,2) DEFAULT 2.00`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS min_topup DECIMAL(10,2) DEFAULT 0`);
      // 💳 خصم التكملة المدفوعة من طلبٍ لاحق في الليلة نفسها (2026-12-11)
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS min_credit DECIMAL(10,2) DEFAULT 0`);
      // 💧 الماء التلقائيّ على الفواتير (2026-08-11)
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS auto_water BOOLEAN DEFAULT FALSE`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS water_charge DECIMAL(10,2) DEFAULT 0`);
      // 🏪 إعادة بناء الكونسول (2026-10-30): فاتورةٌ جديدة بعد التحصيل، تراجعٌ عن التحصيل،
      //    تسليم دخوليّات النادي، وسجلّ إسقاط الدخوليّة
      await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_id INTEGER`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_orders_open ON orders(activity_id, player_id) WHERE invoice_id IS NULL`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS fee_booking_flipped BOOLEAN DEFAULT false NOT NULL`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS unpaid_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS unpaid_by INTEGER`);
      // 💵 طريقة الدفع والدفعة الجماعيّة (2026-11-01)
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS pay_method VARCHAR(8)`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS payment_id INTEGER`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS venue_payments (
        id SERIAL PRIMARY KEY, location_id INTEGER NOT NULL, activity_id INTEGER NOT NULL,
        payer_player_id INTEGER, payer_name VARCHAR(150) DEFAULT '' NOT NULL, method VARCHAR(8) DEFAULT 'cash' NOT NULL,
        total DECIMAL(10,2) NOT NULL, invoice_count INTEGER NOT NULL, staff_id INTEGER,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL, undone_at TIMESTAMP, undone_by INTEGER)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_venue_payments_act ON venue_payments(activity_id)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_order_invoices_payment ON order_invoices(payment_id)`);
      // 🎁 ضيافة كاملة · 🧾 فواتير لم تُحصَّل (دين/خسارة) — 2026-11-01
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS comp_amount DECIMAL(10,2) DEFAULT 0`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS writeoff_reason TEXT`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS debt_settled_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS debt_settled_by INTEGER`);
      // 🏷️ خصم المكان (2026-11-20): مبلغٌ يُطرح من قيمة طلبات المكان — يتحمّله المكان لا النادي
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS venue_discount DECIMAL(10,2) DEFAULT 0`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS venue_discount_reason TEXT`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS venue_discount_by INTEGER`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS venue_discount_at TIMESTAMP`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_order_invoices_debt ON order_invoices(location_id, player_id) WHERE pay_method = 'debt'`);
      // 🧾 ضريبة الخدمة لكلّ مكان (2026-11-13): نسبةٌ على المكان (0 = بلا)، ولقطتها ومبلغها على الفاتورة
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS service_rate DECIMAL(5,2) DEFAULT 0`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS service_rate DECIMAL(5,2) DEFAULT 0`);
      await db.execute(sql`ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS service_amount DECIMAL(10,2) DEFAULT 0`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS full_comp BOOLEAN DEFAULT false NOT NULL`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS full_comp_by VARCHAR(100)`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS full_comp_at TIMESTAMP`);
      // 📸 زاوية بلا تصوير — جواب اللاعب + سجلّ كلّ تغيير (2026-11-01)
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS photo_consent BOOLEAN`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS photo_consent_at TIMESTAMP`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS photo_consent_log (
        id SERIAL PRIMARY KEY, player_id INTEGER NOT NULL, consent BOOLEAN NOT NULL,
        source VARCHAR(20) NOT NULL, room_id VARCHAR(60), staff_id INTEGER,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_photo_consent_log_player ON photo_consent_log(player_id, created_at DESC)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS venue_handovers (
        id SERIAL PRIMARY KEY, location_id INTEGER NOT NULL, amount DECIMAL(10,2) NOT NULL,
        to_label VARCHAR(80) DEFAULT '', note TEXT DEFAULT '', status VARCHAR(12) DEFAULT 'pending' NOT NULL,
        declared_by INTEGER, declared_at TIMESTAMP DEFAULT NOW() NOT NULL, resolved_by INTEGER, resolved_at TIMESTAMP)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_venue_handovers_loc ON venue_handovers(location_id, status)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS fee_waivers (
        id SERIAL PRIMARY KEY, location_id INTEGER NOT NULL, activity_id INTEGER NOT NULL, player_id INTEGER NOT NULL,
        booking_id INTEGER, waived BOOLEAN NOT NULL, reason TEXT DEFAULT '', staff_id INTEGER,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      // 💳 سجلّ إسقاط الحدّ الأدنى عن لاعبٍ في ليلة (2026-11-14)
      await db.execute(sql`CREATE TABLE IF NOT EXISTS min_charge_waivers (
        id SERIAL PRIMARY KEY, location_id INTEGER NOT NULL, activity_id INTEGER NOT NULL, player_id INTEGER NOT NULL,
        waived BOOLEAN NOT NULL, reason TEXT DEFAULT '', staff_id INTEGER,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS min_charge_waivers_act_idx ON min_charge_waivers (activity_id, player_id)`);
      // 💳 حدٌّ أدنى خاصّ بلاعبٍ في ليلة (2026-12-11): waived=true + مبلغ = تكملةٌ من هذا المبلغ لا إسقاطٌ كامل
      await db.execute(sql`ALTER TABLE min_charge_waivers ADD COLUMN IF NOT EXISTS min_amount NUMERIC(10,2)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS one_time_migrations (key VARCHAR(100) PRIMARY KEY, ran_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      // 💳 طرق الدفع لكلّ مكان + كليك + رقم واتساب المكان، وسجلّ إرسال الفواتير عبر واتساب (2026-10-30)
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS pay_cash BOOLEAN DEFAULT TRUE NOT NULL`);
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS pay_card BOOLEAN DEFAULT FALSE NOT NULL`);
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS pay_cliq BOOLEAN DEFAULT FALSE NOT NULL`);
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS cliq_method VARCHAR(10) DEFAULT 'alias' NOT NULL`);
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS cliq_value VARCHAR(60) DEFAULT '' NOT NULL`);
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS cliq_bank VARCHAR(80) DEFAULT '' NOT NULL`);
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS cliq_name VARCHAR(100) DEFAULT '' NOT NULL`);
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS wa_phone VARCHAR(20) DEFAULT '' NOT NULL`);
      // 📱 بوّابة رقم الواتساب (2026-10-30): رموز تغيير الرقم، سجلّ التغييرات، والحسابات المدموجة
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS merged_into_id INTEGER`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS phone_change_otps (
        id SERIAL PRIMARY KEY, player_id INTEGER NOT NULL, phone VARCHAR(20) NOT NULL, code_hash VARCHAR(64) NOT NULL,
        attempts INTEGER DEFAULT 0 NOT NULL, expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_phone_otps_player ON phone_change_otps(player_id, created_at)`);
      // 👨‍👩‍👦 العيلة ق٥: الرمز يرسله اللاعب من واتسابه (mode='in') — يُعتمد لحظة وصوله (verified_at · outcome)
      await db.execute(sql`ALTER TABLE phone_change_otps ADD COLUMN IF NOT EXISTS mode VARCHAR(4) DEFAULT 'out' NOT NULL`);
      await db.execute(sql`ALTER TABLE phone_change_otps ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ`);
      await db.execute(sql`ALTER TABLE phone_change_otps ADD COLUMN IF NOT EXISTS outcome VARCHAR(20)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_phone_otps_in ON phone_change_otps(phone) WHERE mode = 'in' AND used_at IS NULL`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS player_phone_changes (
        id SERIAL PRIMARY KEY, player_id INTEGER NOT NULL, old_phone VARCHAR(30), new_phone VARCHAR(30) NOT NULL,
        source VARCHAR(20) NOT NULL, details JSONB DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL)`);
      // 🎲 من جلس في لعبةٍ عند بدئها (2026-10-30) — «لعب» للفاتورة والحدّ الأدنى من بداية اللعبة لا نهايتها.
      //    match_players (الرتبة والنقاط والدور) يبقى عند الاحتساب؛ activity_id هنا مباشرةً فيبقى السجلّ
      //    ولو أُلغيت المباراة بلا فائز (cancelMatch يحذف صفّها) — جلس ولعب فعلاً.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS match_participants (
        id SERIAL PRIMARY KEY, match_id INTEGER NOT NULL, activity_id INTEGER, session_id INTEGER,
        player_id INTEGER NOT NULL, physical_id INTEGER, created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
        UNIQUE (match_id, player_id))`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_match_participants_act ON match_participants(activity_id, player_id)`);
      // 📋 رسالة تثبيت الحجز (2026-10-30): مهمّةٌ لكلّ (مرجع، فعاليّة) — res:<حجز متابعة> أو mem:<عضو مجموعة>
      await db.execute(sql`CREATE TABLE IF NOT EXISTS reservation_confirm_jobs (
        id SERIAL PRIMARY KEY, ref VARCHAR(40) NOT NULL, reservation_id INTEGER, member_id INTEGER, activity_id INTEGER NOT NULL,
        via VARCHAR(16) DEFAULT '' NOT NULL, status VARCHAR(12) DEFAULT 'pending' NOT NULL, reason TEXT DEFAULT '' NOT NULL,
        due_at TIMESTAMPTZ DEFAULT NOW() NOT NULL, attempts INTEGER DEFAULT 0 NOT NULL, channel VARCHAR(8),
        wa_message_id INTEGER, staff_name VARCHAR(100) DEFAULT '' NOT NULL, phone VARCHAR(40),
        created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL, sent_at TIMESTAMPTZ, UNIQUE (ref, activity_id))`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_res_confirm_due ON reservation_confirm_jobs(status, due_at)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_res_confirm_res ON reservation_confirm_jobs(reservation_id)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS invoice_wa_jobs (
        id SERIAL PRIMARY KEY, location_id INTEGER NOT NULL, activity_id INTEGER NOT NULL, player_id INTEGER NOT NULL,
        kind VARCHAR(12) NOT NULL, invoice_id INTEGER, invoice_no INTEGER, total DECIMAL(10,2),
        status VARCHAR(12) DEFAULT 'pending' NOT NULL, reason TEXT DEFAULT '', channel VARCHAR(8),
        due_at TIMESTAMPTZ DEFAULT NOW() NOT NULL, details JSONB DEFAULT '{}'::jsonb, staff_id INTEGER,
        created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL, sent_at TIMESTAMPTZ)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_invoice_wa_due ON invoice_wa_jobs(due_at) WHERE status = 'pending'`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_invoice_wa_night ON invoice_wa_jobs(activity_id, player_id)`);
      // 🔔 تذكير حدّ الطلب (2026-12-11): صفٌّ لكلّ تذكيرٍ أُرسل — متى أُرسل، هل كان الهاتف متّصلاً، متى ظهر وقُرئ أو أُلغي
      await db.execute(sql`CREATE TABLE IF NOT EXISTS venue_alerts (
        id SERIAL PRIMARY KEY, location_id INTEGER NOT NULL, activity_id INTEGER NOT NULL, player_id INTEGER NOT NULL,
        kind VARCHAR(16) NOT NULL DEFAULT 'min_reminder', remaining DECIMAL(10,2), sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        sent_by INTEGER, live_at_send BOOLEAN NOT NULL DEFAULT false, shown_at TIMESTAMPTZ, ack_at TIMESTAMPTZ,
        ack_action VARCHAR(8), cancelled_at TIMESTAMPTZ, cancel_reason TEXT)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_venue_alerts_night ON venue_alerts(activity_id, player_id)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_venue_alerts_player ON venue_alerts(player_id, sent_at)`);
      // 🏷️ العرض السريع (2026-12-11): عرضٌ واحد شغّال لكلّ مكان، ووحدةٌ لكلّ لاعب بسعره (flash_offer_id على البند)
      await db.execute(sql`CREATE TABLE IF NOT EXISTS flash_offers (
        id SERIAL PRIMARY KEY, location_id INTEGER NOT NULL, menu_item_id INTEGER NOT NULL, item_name VARCHAR(150) NOT NULL,
        base_price DECIMAL(10,2) NOT NULL, offer_price DECIMAL(10,2) NOT NULL, started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ends_at TIMESTAMPTZ NOT NULL, stopped_at TIMESTAMPTZ, stop_reason TEXT, created_by INTEGER, stopped_by INTEGER)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_flash_offers_loc ON flash_offers(location_id, started_at DESC)`);
      await db.execute(sql`ALTER TABLE order_items ADD COLUMN IF NOT EXISTS flash_offer_id INTEGER`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_order_items_flash ON order_items(flash_offer_id) WHERE flash_offer_id IS NOT NULL`);
      // نافذة العرض لكلّ لاعب: صفٌّ واحد في venue_alerts (ظهر / قرأه) لكلّ عرض
      await db.execute(sql`ALTER TABLE venue_alerts ADD COLUMN IF NOT EXISTS offer_id INTEGER`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_venue_alerts_flash ON venue_alerts(offer_id, player_id) WHERE kind = 'flash'`);
      // 🔁 ملفٌّ مفتوحٌ واحد ينتظر الإرسال لكلّ لاعبٍ في الليلة — «وُصِّل» متتالٍ يؤجّل الموعد ولا يضيف رسالة
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_wa_open_pending ON invoice_wa_jobs(activity_id, player_id)
        WHERE status = 'pending' AND kind IN ('open', 'auto')`);
      // مرّةً واحدة: الطلبات التي غطّتها فاتورةٌ محصَّلة تُختم بها (ما طُلب قبل لحظة التحصيل).
      // وصاحب المكان (منيو + تحصيل) يُمنح «الحساب» و«موقع المكان» — الثاني كان ناقصاً من القائمة
      // فلم يظهر تبويبه لمن أُنشئ حسابه من صفحة الأماكن.
      await db.execute(sql`WITH claim AS (
          INSERT INTO one_time_migrations (key) VALUES ('venue-console-rebuild-2026-10-30')
          ON CONFLICT (key) DO NOTHING RETURNING key
        ), stamp AS (
          UPDATE orders o SET invoice_id = i.id
            FROM order_invoices i, claim
           WHERE i.is_paid = true AND o.invoice_id IS NULL AND o.status <> 'cancelled'
             AND o.location_id = i.location_id AND o.activity_id = i.activity_id AND o.player_id = i.player_id
             AND o.created_at <= i.paid_at
          RETURNING o.id
        )
        UPDATE staff s SET permissions = (
            SELECT jsonb_agg(DISTINCT p) FROM jsonb_array_elements_text(
              COALESCE(s.permissions, '[]'::jsonb) || '["finance.view","location.geofence"]'::jsonb) p)
          FROM claim
         WHERE s.role = 'location_owner'
           AND s.permissions @> '["menu.manage","payments.record"]'::jsonb`);
      // 🕵️ إشارات مكافحة الغش (2026-08-12) — سلوكٌ مشبوه من جهاز اللاعب أثناء المباراة
      await db.execute(sql`CREATE TABLE IF NOT EXISTS cheat_signals (
        id SERIAL PRIMARY KEY,
        match_id INTEGER,
        room_id VARCHAR(50),
        activity_id INTEGER,
        player_id INTEGER,
        physical_id INTEGER,
        player_name VARCHAR(255),
        role VARCHAR(50),
        team VARCHAR(20),
        kind VARCHAR(40) NOT NULL,
        weight INTEGER NOT NULL DEFAULT 1,
        details JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_cheat_signals_player ON cheat_signals(player_id, created_at)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_cheat_signals_match ON cheat_signals(match_id)`);
      // 🕵️ مسار الوصول الفعليّ لكل استعلام «من غاب مع من»: نطاقٌ زمنيّ داخل غرفة
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_cheat_signals_room_time ON cheat_signals(room_id, created_at)`);
      // 🕵️ حالات مراجعة الأدمن لدرجات الاشتباه (2026-08-12)
      await db.execute(sql`CREATE TABLE IF NOT EXISTS cheat_reviews (
        player_id INTEGER PRIMARY KEY,
        status VARCHAR(20) NOT NULL,
        note VARCHAR(500) DEFAULT '',
        reviewed_by INTEGER,
        reviewed_at TIMESTAMP DEFAULT NOW()
      )`);
      await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS reminder_count INTEGER DEFAULT 0 NOT NULL`);
      // ── 💨 طلبات خدمة الأرجيلة (2026-08-08) — فحمٌ أو تزبيط، بلا سعرٍ ولا فاتورة ──
      await db.execute(sql`CREATE TABLE IF NOT EXISTS service_requests (
        id SERIAL PRIMARY KEY,
        activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
        location_id INTEGER NOT NULL REFERENCES locations(id),
        player_id INTEGER NOT NULL REFERENCES players(id),
        player_name VARCHAR(100) NOT NULL,
        kind VARCHAR(20) NOT NULL, note TEXT DEFAULT '',
        physical_id INTEGER, status VARCHAR(12) DEFAULT 'open' NOT NULL,
        resolved_by INTEGER, resolved_at TIMESTAMP,
        reminder_sent_at TIMESTAMP, reminder_count INTEGER DEFAULT 0 NOT NULL,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL)`);
      // فهرسٌ للاستعلام الساخن: المفتوح لكلّ فعاليّة (شاشة المكان + الماسح كلّ دقيقة)
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_service_requests_open
        ON service_requests (activity_id, status)`);
      // 🔁 مفتاح تكرار الطلب (2026-08-10) — فريدٌ لكلّ (فعاليّة، لاعب) حين يوجد
      await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS client_key VARCHAR(40)`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uniq_orders_client_key
        ON orders (activity_id, player_id, client_key) WHERE client_key IS NOT NULL`);
      // ترحيل لمرّة واحدة: كل قيمة category نصّيّة قائمة تصير قسماً رئيساً ويُربط بها أصنافها
      await db.execute(sql`
        INSERT INTO menu_categories (location_id, name, sort_order)
        SELECT DISTINCT m.location_id, TRIM(m.category), 0 FROM menu_items m
        WHERE m.deleted_at IS NULL AND COALESCE(TRIM(m.category), '') <> ''
          AND NOT EXISTS (SELECT 1 FROM menu_categories c
                          WHERE c.location_id = m.location_id AND c.name = TRIM(m.category) AND c.deleted_at IS NULL)`);
      await db.execute(sql`
        UPDATE menu_items m SET category_id = c.id FROM menu_categories c
        WHERE m.category_id IS NULL AND c.location_id = m.location_id
          AND c.name = TRIM(m.category) AND c.deleted_at IS NULL`);
      // 📱 وسم «تأكّد من التطبيق» على حجوزات المتابعة (+ تعبئة رجعيّة لما أنشأه التطبيق سابقاً)
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS app_confirmed BOOLEAN DEFAULT false`);
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS app_confirmed_at TIMESTAMP`);
      await db.execute(sql`UPDATE reservations SET app_confirmed = true, app_confirmed_at = COALESCE(app_confirmed_at, created_at) WHERE created_by = 'player-app' AND app_confirmed = false`);
      // 🎩 دور العمدة في المحرّك الديناميكيّ — إدراج آمن لا يمسّ أدوار الإنتاج المعدَّلة يدويّاً
      await db.execute(sql`
        INSERT INTO role_definitions (id, name_ar, name_en, team, abilities, gen_priority, gen_max_count, gen_min_players, gen_is_required, card_template_id, description, card_overrides)
        VALUES ('MAYOR', 'العمدة', 'Mayor', 'CITIZEN', '[]'::jsonb, 6, 1, 9, false, 'mayor_card',
                'مرّة واحدة بعد فرز التصويت: يكشف نفسه ويلغي الإعدام — تصويت جديد على الجميع أو تأجيل بلا موت. بعد الكشف صوته ×2',
                '{"icon":{"type":"EMOJI","value":"🎩"}}'::jsonb)
        ON CONFLICT (id) DO NOTHING`);
      // 🎩 قالب بطاقة العمدة الذهبيّ + ربط الدور به (مرّة واحدة — تعديلات المالك اللاحقة تُحترم)
      await db.execute(sql`
        INSERT INTO card_templates (id, gradient, border_color, text_color, glow_effect, team_badge, icon, secret_face, elements)
        VALUES ('mayor_card', 'from-amber-700 via-yellow-900 to-stone-950', '#eab308', '#fde68a', '0 0 30px rgba(234,179,8,0.35)',
                '{"text":"مواطنون","bgColor":"#064e3b","textColor":"#a7f3d0","borderColor":"#10b981"}'::jsonb,
                '{"type":"EMOJI","value":"🎩"}'::jsonb, '{"type":"GENERATED"}'::jsonb,
                '{"showPlayerNumber":true,"showClubBranding":true,"showDescription":false}'::jsonb)
        ON CONFLICT (id) DO NOTHING`);
      await db.execute(sql`
        UPDATE role_definitions SET card_template_id = 'mayor_card', card_overrides = '{"icon":{"type":"EMOJI","value":"🎩"}}'::jsonb
        WHERE id = 'MAYOR' AND card_template_id = 'master'`);
      // 🔮 كروت موسم النبوءة (2026-11-26) — إدراجٌ آمن لا يمسّ صفّاً قائماً.
      //    gen_min_players=99 و gen_max_count=0: لا يولّدها أيّ مولّدٍ تلقائيّ (والمولّد يستثنيها بالكود أيضاً).
      //    القدراتُ تُضاف في مراحلها، والوجوه حين تصل الرسوم (قرار البناء ب٨).
      await db.execute(sql`
        INSERT INTO role_definitions (id, name_ar, name_en, team, abilities, gen_priority, gen_max_count, gen_min_players, gen_is_required, card_template_id, description, card_overrides)
        VALUES
          ('ORACLE', 'العرّاف', 'Oracle', 'CITIZEN', '[]'::jsonb, 90, 0, 99, false, 'master',
           'مرّةً في اللعبة يفتح صندوقاً من صندوقين: في أحدهما مافيا وفي الآخر مواطن. صباحاً تُسجَّل «صفقة النبوءة» على الاسم الذي رآه',
           '{"icon":{"type":"lucide","value":"Eye"}}'::jsonb),
          ('DECEIVER', 'المُضلّل', 'Deceiver', 'MAFIA', '[]'::jsonb, 90, 0, 99, false, 'master',
           'مرّةً في اللعبة يضع قناعاً على بريء: أوّل من يقرؤه يراه مافيا',
           '{"icon":{"type":"lucide","value":"VenetianMask"}}'::jsonb),
          ('CUP_READER', 'قارئة الفنجان', 'Cup Reader', 'NEUTRAL', '[]'::jsonb, 90, 0, 99, false, 'master',
           'كلّ ليلةٍ تقرأ من ستعدمه المدينة غداً. إن صدقت حتّى عتبتها رحلت فائزةً وختمت قدر الغد',
           '{"icon":{"type":"lucide","value":"Coffee"}}'::jsonb),
          ('DIVIDED', 'المنقسم', 'Divided', 'CITIZEN', '[]'::jsonb, 90, 0, 99, false, 'master',
           'يبدأ مواطناً، وفي الليلة الثانية يختار: يبقى مع المدينة، أو يعبر إلى المافيا',
           '{"icon":{"type":"lucide","value":"Split"}}'::jsonb),
          ('GUARANTOR', 'الكفيل', 'Guarantor', 'CITIZEN', '[]'::jsonb, 90, 0, 99, false, 'master',
           'مرّةً في اللعبة يكفل من حكمت عليه المدينة: إن كان مواطناً نجا، وإلّا مات الكفيل معه',
           '{"icon":{"type":"lucide","value":"Handshake"}}'::jsonb)
        ON CONFLICT (id) DO NOTHING`);
      // 📖 نصوص «مهامّي» للكروت الخمسة (المرحلة ٩) — تُكتب إن كانت فارغة وحدها: لا فوق تعديل الإدارة
      {
        const { ROLE_TEXTS } = await import('./game/prophecy-content.js');
        for (const [id, t] of Object.entries(ROLE_TEXTS)) {
          await db.execute(sql`
            UPDATE role_definitions SET one_liner = ${t.oneLiner}, how_it_works = ${t.howItWorks},
              tips = ${JSON.stringify(t.tips)}::jsonb, extra_limits = ${JSON.stringify(t.extraLimits)}::jsonb,
              interacts_with = ${JSON.stringify(t.interactsWith)}::jsonb, phase_notes = ${JSON.stringify(t.phaseNotes)}::jsonb,
              acts_in_phases = ${JSON.stringify(t.actsInPhases)}::jsonb
            WHERE id = ${id} AND one_liner IS NULL`);
        }
        // ☕ تصحيح المالك 2026-12-04: «قدر الغد» تصويتٌ إجباريٌّ بعد النقاش لا إعدامٌ أوّل النهار —
        //    تبديلُ العبارة القديمة وحدها (لا يمسّ بقيّة تعديل الإدارة، ولا يتكرّر بعد أوّل مرّة)
        await db.execute(sql`
          UPDATE role_definitions SET how_it_works = replace(how_it_works,
            'تختمين اسماً يُعدم أوّل النهار بلا تصويت: «قدر الغد».',
            'تختمين اسماً: يظهر صباحاً على الشاشة، وبعد النقاش تصوّت المدينة عليه وحده ويخرج حتماً. هذا «قدر الغد».')
          WHERE id = 'CUP_READER' AND how_it_works LIKE '%يُعدم أوّل النهار بلا تصويت%'`);
      }
      // 🎭 قدرةُ القناع (المرحلة ١): ليلاً، على غير المافيا وغير النفس، قبل التحقيق (أولويّة ٢)، تُتخطّى.
      //    effect_type = PASSIVE (لا قيمة جديدة في التعداد) — المحرّك يميّزها بمعرّفها.
      //    وربطُها بالمُضلّل مرّةً: لا يُكتب فوق تعديلٍ يدويّ لاحق من لوحة الإدارة.
      await db.execute(sql`
        INSERT INTO ability_definitions (id, name_ar, name_en, phase, priority, target_type, exclude_self, exclude_last_target, max_targets, effect_type, can_skip, is_inheritable)
        VALUES ('MASK', 'القناع', 'Mask', 'NIGHT', 2, 'ENEMY', true, false, 1, 'PASSIVE', true, false)
        ON CONFLICT (id) DO NOTHING`);
      await db.execute(sql`UPDATE role_definitions SET abilities = '["MASK"]'::jsonb WHERE id = 'DECEIVER' AND abilities = '[]'::jsonb`);
      // ☕ قراءةُ الفنجان (المرحلة ٣): كلّ ليلة، على أيّ حيّ غيرها، لا الهدفَ نفسه ليلتين (excludeLastTarget).
      await db.execute(sql`
        INSERT INTO ability_definitions (id, name_ar, name_en, phase, priority, target_type, exclude_self, exclude_last_target, max_targets, effect_type, can_skip, is_inheritable)
        VALUES ('READ_CUP', 'قراءة الفنجان', 'Read Cup', 'NIGHT', 7, 'ANY', true, true, 1, 'PASSIVE', true, false)
        ON CONFLICT (id) DO NOTHING`);
      await db.execute(sql`UPDATE role_definitions SET abilities = '["READ_CUP"]'::jsonb WHERE id = 'CUP_READER' AND abilities = '[]'::jsonb`);
      console.log('✅ players remote-access + reservations.player_id + analytics + fnb tables + MAYOR role ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ players remote-access columns migration:', err.message);
  }

  // ── إنشاء جداول الإشعارات (إن لم تكن موجودة) ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS player_fcm_tokens (
          id SERIAL PRIMARY KEY,
          player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          fcm_token TEXT NOT NULL,
          device_info VARCHAR(200) DEFAULT '',
          is_active BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS staff_fcm_tokens (
          id SERIAL PRIMARY KEY,
          staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
          fcm_token TEXT NOT NULL,
          device_info VARCHAR(200) DEFAULT '',
          is_active BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS player_notifications (
          id SERIAL PRIMARY KEY,
          player_id INTEGER REFERENCES players(id) ON DELETE CASCADE,
          title VARCHAR(200) NOT NULL,
          body TEXT DEFAULT '',
          type VARCHAR(30) NOT NULL,
          data JSONB DEFAULT '{}',
          is_read BOOLEAN DEFAULT false,
          is_push_sent BOOLEAN DEFAULT false,
          created_at TIMESTAMP DEFAULT NOW()
        )
      `);
      console.log('✅ Notification tables ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ Notification tables migration:', err.message);
  }

  // ── إنشاء جدول المؤثرات الصوتية ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS sound_effects (
          id SERIAL PRIMARY KEY,
          name VARCHAR(100) NOT NULL,
          filename VARCHAR(255) NOT NULL,
          original_name VARCHAR(255) NOT NULL,
          mime_type VARCHAR(50) NOT NULL,
          size_bytes INTEGER DEFAULT 0,
          event_keys JSONB DEFAULT '[]',
          is_active BOOLEAN DEFAULT true,
          uploaded_by VARCHAR(100) DEFAULT '',
          created_at TIMESTAMP DEFAULT NOW()
        )
      `);
      console.log('✅ Sound effects table ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ Sound effects table migration:', err.message);
  }

  // ── إنشاء جداول نظام Data-Driven (Game Config) ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      // Enums
      await db.execute(sql`DO $$ BEGIN CREATE TYPE ability_phase AS ENUM ('NIGHT','DAY','BOTH'); EXCEPTION WHEN duplicate_object THEN null; END $$`);
      await db.execute(sql`DO $$ BEGIN CREATE TYPE target_type AS ENUM ('ENEMY','ALLY','ANY','SELF','NONE'); EXCEPTION WHEN duplicate_object THEN null; END $$`);
      await db.execute(sql`DO $$ BEGIN CREATE TYPE effect_type AS ENUM ('ELIMINATE','BLOCK_ELIMINATE','REVEAL_TEAM','SILENCE','CONDITIONAL_ELIMINATE','PASSIVE'); EXCEPTION WHEN duplicate_object THEN null; END $$`);
      await db.execute(sql`DO $$ BEGIN CREATE TYPE team_type AS ENUM ('MAFIA','CITIZEN','NEUTRAL'); EXCEPTION WHEN duplicate_object THEN null; END $$`);
      await db.execute(sql`DO $$ BEGIN CREATE TYPE interaction_condition AS ENUM ('SAME_TARGET','ALWAYS','SPECIFIC_TARGET'); EXCEPTION WHEN duplicate_object THEN null; END $$`);
      await db.execute(sql`DO $$ BEGIN CREATE TYPE interaction_resolution AS ENUM ('B_CANCELS_A','A_CANCELS_B','BOTH_CANCEL'); EXCEPTION WHEN duplicate_object THEN null; END $$`);

      // Tables
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS ability_definitions (
          id VARCHAR(50) PRIMARY KEY,
          name_ar VARCHAR(100) NOT NULL,
          name_en VARCHAR(100) NOT NULL,
          phase ability_phase NOT NULL,
          priority INTEGER NOT NULL,
          target_type target_type NOT NULL,
          exclude_self BOOLEAN DEFAULT true,
          exclude_last_target BOOLEAN DEFAULT false,
          max_targets INTEGER DEFAULT 1,
          effect_type effect_type NOT NULL,
          effect_on_success VARCHAR(100),
          effect_on_fail VARCHAR(100),
          can_skip BOOLEAN DEFAULT false,
          is_inheritable BOOLEAN DEFAULT false,
          inheritance_order JSONB,
          deception_rule VARCHAR(200),
          sound_event VARCHAR(100),
          animation_type VARCHAR(100),
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS card_templates (
          id VARCHAR(50) PRIMARY KEY,
          gradient VARCHAR(200) NOT NULL,
          border_color VARCHAR(100) NOT NULL,
          text_color VARCHAR(100) NOT NULL,
          glow_effect VARCHAR(200),
          team_badge JSONB NOT NULL,
          icon JSONB NOT NULL,
          secret_face JSONB,
          elements JSONB,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS role_definitions (
          id VARCHAR(50) PRIMARY KEY,
          name_ar VARCHAR(100) NOT NULL,
          name_en VARCHAR(100) NOT NULL,
          team team_type NOT NULL,
          abilities JSONB NOT NULL,
          gen_priority INTEGER NOT NULL,
          gen_max_count INTEGER DEFAULT 1,
          gen_min_players INTEGER DEFAULT 6,
          gen_is_required BOOLEAN DEFAULT false,
          win_condition_type VARCHAR(50),
          win_condition_description VARCHAR(255),
          win_condition_reveal_target BOOLEAN DEFAULT false,
          card_template_id VARCHAR(50),
          card_overrides JSONB,
          description TEXT,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS interaction_rules (
          id SERIAL PRIMARY KEY,
          ability_a VARCHAR(50) NOT NULL,
          ability_b VARCHAR(50) NOT NULL,
          condition interaction_condition NOT NULL,
          resolution interaction_resolution NOT NULL,
          result_event VARCHAR(100) NOT NULL,
          priority INTEGER DEFAULT 1,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      console.log('✅ Data-Driven game config tables ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ Data-Driven tables migration:', err.message);
  }

  // ── إنشاء جداول WhatsApp (سجلات الإرسال + القوالب) ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS whatsapp_send_logs (
          id SERIAL PRIMARY KEY,
          activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
          message_template TEXT NOT NULL,
          total_sent INTEGER DEFAULT 0,
          total_failed INTEGER DEFAULT 0,
          recipients JSONB NOT NULL DEFAULT '[]',
          sent_by VARCHAR(100) DEFAULT '',
          created_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS whatsapp_templates (
          id SERIAL PRIMARY KEY,
          name VARCHAR(100) NOT NULL,
          category VARCHAR(50) DEFAULT 'general',
          template TEXT NOT NULL,
          variables JSONB DEFAULT '[]',
          created_by VARCHAR(100) DEFAULT '',
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      console.log('✅ WhatsApp tables ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ WhatsApp tables migration:', err.message);
  }

  // ── إنشاء جدول سجل رسائل تغيير الرتبة ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS whatsapp_rank_notifications (
          id SERIAL PRIMARY KEY,
          player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          rank_tier VARCHAR(20) NOT NULL,
          notification_type VARCHAR(20) DEFAULT 'promotion',
          sent_at TIMESTAMP DEFAULT NOW() NOT NULL,
          UNIQUE(player_id, rank_tier)
        )
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_rank_notif_player
        ON whatsapp_rank_notifications(player_id)
      `);
      console.log('✅ WhatsApp rank notifications table ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ WhatsApp rank notifications migration:', err.message);
  }

  // ══════════════════════════════════════════════════════
  // 🏙️ المدن — ترتيبٌ لكلّ مدينة داخل الموسم الواحد (2026-09)
  // المدينةُ صفةٌ للمكان؛ تُختَم على المباراة وتُجمَّد؛ وتُقسِّم إحصاءات الموسم إلى صفٍّ لكلّ (لاعب، موسم، مدينة).
  // كلُّ خطوةٍ idempotent؛ التعبئةُ الأوّليّة كلُّها عمّان (1) لأنّ كلَّ تاريخ اللعب فيها.
  // نفسُ الكتلة موجودةٌ في deploy.sh (تُنفَّذ قبل إقلاع الصورة الجديدة) — هذه شبكةُ أمانٍ لبيئات أخرى.
  // ══════════════════════════════════════════════════════
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS cities (
        id SERIAL PRIMARY KEY,
        name VARCHAR(60) NOT NULL,
        slug VARCHAR(40) UNIQUE NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT true,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      )`);
      // 🗺️ نطاقُ المدينة على الخريطة (نقطة + نصف قطر) — للاقتراح والقياس لا للقرار
      await db.execute(sql`ALTER TABLE cities ADD COLUMN IF NOT EXISTS center_lat NUMERIC(9,6)`);
      await db.execute(sql`ALTER TABLE cities ADD COLUMN IF NOT EXISTS center_lng NUMERIC(9,6)`);
      await db.execute(sql`ALTER TABLE cities ADD COLUMN IF NOT EXISTS radius_km NUMERIC(6,2)`);
      const { ensureDefaultCities } = await import('./services/cities.service.js');
      await ensureDefaultCities();

      // الأماكن: المدينة إلزاميّة بعد التعبئة
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS city_id INTEGER REFERENCES cities(id)`);
      await db.execute(sql`UPDATE locations SET city_id = 1 WHERE city_id IS NULL`);
      await db.execute(sql`ALTER TABLE locations ALTER COLUMN city_id SET NOT NULL`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_locations_city ON locations (city_id)`);

      // الغرف: مكانٌ مجمَّد (من الفعاليّة)
      await db.execute(sql`ALTER TABLE sessions ADD COLUMN IF NOT EXISTS location_id INTEGER`);
      await db.execute(sql`UPDATE sessions s SET location_id = a.location_id
        FROM activities a WHERE a.id = s.activity_id AND s.location_id IS NULL AND COALESCE(s.is_remote, false) = false`);

      // المباريات: ختمُ المدينة — من مكان الفعاليّة، وإلا (مباريات الموسم العادي التاريخيّة بلا نشاط) عمّان
      await db.execute(sql`ALTER TABLE matches ADD COLUMN IF NOT EXISTS city_id INTEGER`);
      await db.execute(sql`UPDATE matches m SET city_id = l.city_id
        FROM sessions s JOIN activities a ON a.id = s.activity_id JOIN locations l ON l.id = a.location_id
        WHERE s.id = m.session_id AND m.city_id IS NULL AND COALESCE(s.is_remote, false) = false`);
      await db.execute(sql`UPDATE matches m SET city_id = 1
        FROM seasons se WHERE se.id = m.season_id AND se.type = 'REGULAR' AND m.city_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = m.session_id AND COALESCE(s.is_remote, false) = true)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_matches_season_city ON matches (season_id, city_id)`);

      // إحصاءات الموسم: بُعدُ المدينة + قيدُ الوحدانيّة الجديد (player, season, COALESCE(city,0))
      await db.execute(sql`ALTER TABLE player_season_stats ADD COLUMN IF NOT EXISTS city_id INTEGER`);
      await db.execute(sql`UPDATE player_season_stats pss SET city_id = 1
        FROM seasons se WHERE se.id = pss.season_id AND se.type = 'REGULAR' AND pss.city_id IS NULL`);
      await db.execute(sql`ALTER TABLE player_season_stats DROP CONSTRAINT IF EXISTS player_season_stats_player_id_season_id_key`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_pss_player_season_city
        ON player_season_stats (player_id, season_id, COALESCE(city_id, 0))`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_pss_season_city_rank
        ON player_season_stats (season_id, city_id, rank_tier, rank_rr DESC)`);

      // دفترُ المكافآت: المدينة من الفعاليّة، وإلا عمّان للمواسم العاديّة
      await db.execute(sql`ALTER TABLE rank_bonuses ADD COLUMN IF NOT EXISTS city_id INTEGER`);
      await db.execute(sql`UPDATE rank_bonuses rb SET city_id = l.city_id
        FROM activities a JOIN locations l ON l.id = a.location_id
        WHERE a.id = rb.activity_id AND rb.city_id IS NULL`);
      await db.execute(sql`UPDATE rank_bonuses rb SET city_id = 1
        FROM seasons se WHERE se.id = rb.season_id AND se.type = 'REGULAR' AND rb.city_id IS NULL`);

      // اللاعب: مدينةٌ أساسيّة (تفضيلُ عرض) — تُستنتج لمن له مباراة
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS home_city_id INTEGER`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS home_city_source VARCHAR(10)`);
      await db.execute(sql`UPDATE players p SET home_city_id = 1, home_city_source = 'inferred'
        WHERE p.home_city_id IS NULL AND COALESCE(p.lifetime_matches, 0) > 0`);

      // رسائل الترقية: القيد يحمل المدينة
      await db.execute(sql`ALTER TABLE whatsapp_rank_notifications ADD COLUMN IF NOT EXISTS city_id INTEGER NOT NULL DEFAULT 1`);
      await db.execute(sql`ALTER TABLE whatsapp_rank_notifications DROP CONSTRAINT IF EXISTS whatsapp_rank_notifications_player_id_rank_tier_key`);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_rank_player_city_tier
        ON whatsapp_rank_notifications (player_id, city_id, rank_tier)`);

      console.log('✅ 🏙️ city-scoped standings schema ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ cities migration:', err.message);
  }

  // ── 💬 جداول مركز محادثات واتساب (وارد + صادر + بوت) ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_conversations (
          id SERIAL PRIMARY KEY,
          phone VARCHAR(20) NOT NULL UNIQUE,
          wa_phone VARCHAR(20) NOT NULL,
          player_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
          display_name VARCHAR(150) DEFAULT '',
          bot_enabled BOOLEAN DEFAULT TRUE NOT NULL,
          bot_paused_until TIMESTAMP,
          last_inbound_at TIMESTAMP,
          last_message_at TIMESTAMP,
          last_message_preview TEXT DEFAULT '',
          unread_count INTEGER DEFAULT 0 NOT NULL,
          status VARCHAR(20) DEFAULT 'open' NOT NULL,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_messages (
          id SERIAL PRIMARY KEY,
          conversation_id INTEGER NOT NULL REFERENCES wa_conversations(id) ON DELETE CASCADE,
          wamid VARCHAR(255) UNIQUE,
          direction VARCHAR(3) NOT NULL,
          source VARCHAR(16) NOT NULL,
          msg_type VARCHAR(20) DEFAULT 'text' NOT NULL,
          body TEXT DEFAULT '',
          payload JSONB DEFAULT '{}',
          status VARCHAR(16) DEFAULT '',
          error_message TEXT DEFAULT '',
          staff_id INTEGER,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_customer_notes (
          id SERIAL PRIMARY KEY,
          phone VARCHAR(20) NOT NULL,
          player_id INTEGER,
          note TEXT NOT NULL,
          source VARCHAR(16) DEFAULT 'bot' NOT NULL,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_optouts (
          id SERIAL PRIMARY KEY,
          phone VARCHAR(20) NOT NULL UNIQUE,
          reason VARCHAR(200) DEFAULT '',
          created_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_messages_conv ON wa_messages(conversation_id, id DESC)`);
      // الخيط يُرتَّب بالزمن لا بالمعرّف: المستورد من تاريخ رقم الأعمال أُدرج متأخّراً بتواريخ قديمة
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_messages_conv_time ON wa_messages(conversation_id, created_at DESC, id DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_messages_wamid ON wa_messages(wamid)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_conv_last_msg ON wa_conversations(last_message_at DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_notes_phone ON wa_customer_notes(phone)`);
      // 🤖 البوت الذكي: عمود «بحاجة تدخل» + جدول الإعدادات (صف واحد)
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS needs_attention BOOLEAN DEFAULT FALSE NOT NULL`);
      // 🎯 مصدر الحملة على المحادثة — يعرف البوت أن العميل وصل من رسالة تسويقية
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS campaign_id INTEGER`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS campaign_at TIMESTAMP`);
      // 💬 تفعيل/تعطيل الأماكن لإجابات البوت
      await db.execute(sql`ALTER TABLE locations ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE NOT NULL`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_bot_settings (
          id SERIAL PRIMARY KEY,
          enabled BOOLEAN DEFAULT FALSE NOT NULL,
          gemini_api_key TEXT DEFAULT '',
          model VARCHAR(60) DEFAULT 'gemini-2.5-flash' NOT NULL,
          system_prompt TEXT DEFAULT '' NOT NULL,
          knowledge_base TEXT DEFAULT '' NOT NULL,
          context_messages INTEGER DEFAULT 20 NOT NULL,
          pause_minutes INTEGER DEFAULT 30 NOT NULL,
          max_tool_loops INTEGER DEFAULT 4 NOT NULL,
          fail_message TEXT DEFAULT '' NOT NULL,
          fail_handoff BOOLEAN DEFAULT TRUE NOT NULL,
          tools_config JSONB DEFAULT '{}',
          updated_by VARCHAR(100) DEFAULT '',
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      // 🗑️ حذف ناعم للرسائل + 📢 البث الجماعي وقوالبه المحلية
      await db.execute(sql`ALTER TABLE wa_messages ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE wa_messages ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(100)`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_message_templates (
          id SERIAL PRIMARY KEY,
          name VARCHAR(100) NOT NULL,
          body TEXT NOT NULL,
          used_count INTEGER DEFAULT 0,
          created_by VARCHAR(100) DEFAULT '',
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_broadcasts (
          id SERIAL PRIMARY KEY,
          body TEXT NOT NULL,
          template_id INTEGER,
          total_targets INTEGER DEFAULT 0,
          sent_count INTEGER DEFAULT 0,
          skipped_count INTEGER DEFAULT 0,
          failed_count INTEGER DEFAULT 0,
          status VARCHAR(20) DEFAULT 'running',
          created_by VARCHAR(100) DEFAULT '',
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          finished_at TIMESTAMP
        )
      `);
      // 📢 مستلمو كلّ بثّ — لخيار «استثنِ من وصلهم بثّ سابق»
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_broadcast_recipients (
          broadcast_id INTEGER NOT NULL,
          conversation_id INTEGER NOT NULL,
          sent_at TIMESTAMP DEFAULT NOW() NOT NULL,
          PRIMARY KEY (broadcast_id, conversation_id)
        )
      `).catch(() => {});
      // 👁 معرّف رسالة البثّ لكلّ مستلم — تقرير القراءة (قرأها/وصلت/لم تصل) دون مطابقةٍ بالوقت
      await db.execute(sql`ALTER TABLE wa_broadcast_recipients ADD COLUMN IF NOT EXISTS wa_message_id INTEGER`).catch(() => {});
      // 📋 مرآة قوالب ميتا (استوديو القوالب)
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_templates (
          id SERIAL PRIMARY KEY,
          meta_id VARCHAR(40) UNIQUE,
          name VARCHAR(512) NOT NULL,
          language VARCHAR(10) DEFAULT 'ar' NOT NULL,
          category VARCHAR(20) DEFAULT '',
          status VARCHAR(24) DEFAULT '',
          components JSONB DEFAULT '[]',
          rejected_reason TEXT DEFAULT '',
          quality_score VARCHAR(20) DEFAULT '',
          created_by VARCHAR(100) DEFAULT '',
          last_sync_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      // 📣 الحملات: القوالب المعتمدة ← شرائح ← موزّع ذكي
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_campaigns (
          id SERIAL PRIMARY KEY,
          name VARCHAR(150) NOT NULL,
          template_name VARCHAR(512) NOT NULL,
          template_language VARCHAR(10) DEFAULT 'ar',
          var_mapping JSONB DEFAULT '[]',
          segment JSONB DEFAULT '{}',
          total_targets INTEGER DEFAULT 0,
          sent_count INTEGER DEFAULT 0,
          delivered_count INTEGER DEFAULT 0,
          read_count INTEGER DEFAULT 0,
          failed_count INTEGER DEFAULT 0,
          skipped_count INTEGER DEFAULT 0,
          replied_count INTEGER DEFAULT 0,
          converted_count INTEGER DEFAULT 0,
          status VARCHAR(20) DEFAULT 'running',
          created_by VARCHAR(100) DEFAULT '',
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          finished_at TIMESTAMP
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_campaign_recipients (
          id SERIAL PRIMARY KEY,
          campaign_id INTEGER REFERENCES wa_campaigns(id) ON DELETE CASCADE NOT NULL,
          phone VARCHAR(20) NOT NULL,
          name VARCHAR(150) DEFAULT '',
          player_id INTEGER,
          vars JSONB DEFAULT '[]',
          status VARCHAR(16) DEFAULT 'pending',
          wamid VARCHAR(255),
          error TEXT DEFAULT '',
          sent_at TIMESTAMP,
          replied_at TIMESTAMP,
          converted_at TIMESTAMP
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_camp_rcpt ON wa_campaign_recipients(campaign_id, status)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_camp_rcpt_phone ON wa_campaign_recipients(phone, sent_at)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_camp_rcpt_wamid ON wa_campaign_recipients(wamid)`);
      // 📊 استهلاك Gemini الحقيقي + أسعار الفوترة الرسمية
      await db.execute(sql`ALTER TABLE wa_bot_settings ADD COLUMN IF NOT EXISTS price_input_per_1m NUMERIC(10,4) DEFAULT 0.10`);
      await db.execute(sql`ALTER TABLE wa_bot_settings ADD COLUMN IF NOT EXISTS price_output_per_1m NUMERIC(10,4) DEFAULT 0.40`);
      await db.execute(sql`ALTER TABLE wa_bot_settings ADD COLUMN IF NOT EXISTS model_prices JSONB DEFAULT '{}'`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_bot_usage (
          id SERIAL PRIMARY KEY,
          conversation_id INTEGER,
          source VARCHAR(12) DEFAULT 'live' NOT NULL,
          model VARCHAR(60) DEFAULT '',
          calls INTEGER DEFAULT 0,
          prompt_tokens INTEGER DEFAULT 0,
          output_tokens INTEGER DEFAULT 0,
          thoughts_tokens INTEGER DEFAULT 0,
          total_tokens INTEGER DEFAULT 0,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_bot_usage_at ON wa_bot_usage(created_at DESC)`);
      console.log('✅ WhatsApp inbox tables ensured');

      // ── 🔀 القناتان: Cloud API + جلسة رقم الأعمال (OpenWA) — wa-transport/ ──
      // كلّها إضافات بقيمٍ افتراضيّة تحفظ السلوك: الوضع الأوّل cloud_only.
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS channel VARCHAR(8) DEFAULT 'cloud' NOT NULL`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS channel_pin VARCHAR(8)`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS cloud_last_inbound_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS web_last_inbound_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS web_first_contact_at TIMESTAMP`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS web_chat_id VARCHAR(80)`);
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN DEFAULT TRUE NOT NULL`);
      // 🔀 غير المقروء لكلّ رقم: unread_web جزءٌ من unread_count — فعرضُ رقمٍ واحد لا يقرأ رسائل الرقم الآخر
      await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS unread_web INTEGER DEFAULT 0 NOT NULL`);
      // نافذة ميتا كانت last_inbound_at وحده — قبل القناة الثانية كلّ وارد كان من ميتا
      await db.execute(sql`UPDATE wa_conversations SET cloud_last_inbound_at = last_inbound_at
        WHERE cloud_last_inbound_at IS NULL AND last_inbound_at IS NOT NULL AND channel = 'cloud'`);
      await db.execute(sql`ALTER TABLE wa_messages ADD COLUMN IF NOT EXISTS channel VARCHAR(8) DEFAULT 'cloud' NOT NULL`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_conv_web_chat ON wa_conversations(web_chat_id) WHERE web_chat_id IS NOT NULL`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_identities (
          lid VARCHAR(80) PRIMARY KEY,
          phone VARCHAR(20),
          source VARCHAR(16) DEFAULT '',
          resolved_at TIMESTAMP,
          seen_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_outbox (
          message_id INTEGER PRIMARY KEY REFERENCES wa_messages(id) ON DELETE CASCADE,
          lane VARCHAR(8) NOT NULL,
          priority SMALLINT DEFAULT 5 NOT NULL,
          not_before TIMESTAMP DEFAULT NOW() NOT NULL,
          attempts INTEGER DEFAULT 0 NOT NULL,
          lease_until TIMESTAMP,
          last_error TEXT DEFAULT '',
          content JSONB NOT NULL,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_outbox_due ON wa_outbox(lane, priority, not_before)`);
      await db.execute(sql`ALTER TABLE wa_outbox ADD COLUMN IF NOT EXISTS cold BOOLEAN DEFAULT FALSE NOT NULL`);
      // 📬 إيصالات الإشعارات (ق٩): أُرسل · وصل الجهاز · فُتح · قُرئ
      await (await import('./services/push-receipts.service.js')).ensurePushReceipts(db);
      // 🔎 هل للرقم واتساب؟ — نتائج فحص البوّابة (معاينة الإرسال من الصفحات)
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_number_checks (
          phone VARCHAR(20) PRIMARY KEY,
          on_wa BOOLEAN NOT NULL,
          wa_id VARCHAR(80),
          checked_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      // أرقامٌ لها محادثة سابقة على رقم الأعمال وليست لاعبين (استيراد التاريخ) — تُفتح بالبوت مطفأً
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_web_known (
          phone VARCHAR(20) PRIMARY KEY,
          chat_id VARCHAR(80),
          last_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      // 📇 سجلّ جهات خطّ الأعمال — الركيزة: مَن يملك الخطّ محادثةً معه فعلاً (line-roster.ts)
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS wa_line_contacts (
          phone VARCHAR(20) PRIMARY KEY,
          wa_id VARCHAR(80),
          chat_exists BOOLEAN DEFAULT FALSE NOT NULL,
          inbound_at TIMESTAMP,
          outbound_at TIMESTAMP,
          last_chat_at TIMESTAMP,
          unread INTEGER DEFAULT 0,
          name VARCHAR(150),
          player_id INTEGER,
          source VARCHAR(16) DEFAULT '',
          synced_at TIMESTAMP,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_line_warm ON wa_line_contacts (phone) WHERE inbound_at IS NOT NULL OR chat_exists`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_line_player ON wa_line_contacts (player_id) WHERE player_id IS NOT NULL`);
      // 📜 تاريخ الوارد الكامل (مسحُ كلّ رسائل الخطّ لا المباشر فقط): أوّل وارد، عدده، واكتمال التاريخ المفحوص
      //   history_state: complete = لا رسائل أقدم على الهاتف · partial = تاريخٌ أقدم بقي على الهاتف · NULL = لم يُفحص
      await db.execute(sql`ALTER TABLE wa_line_contacts ADD COLUMN IF NOT EXISTS first_inbound_at TIMESTAMP`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_line_contacts ADD COLUMN IF NOT EXISTS inbound_count INTEGER DEFAULT 0 NOT NULL`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_line_contacts ADD COLUMN IF NOT EXISTS history_state VARCHAR(10)`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_line_contacts ADD COLUMN IF NOT EXISTS history_checked_at TIMESTAMP`).catch(() => {});
      // بذرٌ من المحادثات القائمة: راسلَنا (web_last_inbound_at) + خيطٌ قائم (web_chat_id/صادر)
      // 🔒 مرّةً واحدة (جدولٌ فارغ) — لا عند كلّ إقلاع: بعد تبديل الرقم (2026-12-11، 0793390966 ⟵ 0789842240)
      //    صُفّر السجلّ للخطّ الجديد، وكان هذا البذر سيعيد كلّ محادثات الرقم القديم «دافئةً» عند أوّل إقلاع.
      const seedProbe: any = await db.execute(sql`SELECT 1 FROM wa_line_contacts LIMIT 1`);
      const rosterSeeded = (seedProbe?.rows ?? (Array.isArray(seedProbe) ? seedProbe : [])).length > 0;
      if (!rosterSeeded) await db.execute(sql`INSERT INTO wa_line_contacts (phone, wa_id, chat_exists, inbound_at, last_chat_at, name, player_id, source, synced_at, updated_at)
        SELECT phone, web_chat_id, TRUE, web_last_inbound_at, GREATEST(web_last_inbound_at, last_message_at), NULLIF(display_name,''), player_id, 'seed', NOW(), NOW()
          FROM wa_conversations
         WHERE phone NOT LIKE 'lid:%' AND (web_last_inbound_at IS NOT NULL OR channel = 'web' OR web_chat_id IS NOT NULL OR web_first_contact_at IS NOT NULL)
        ON CONFLICT (phone) DO NOTHING`).catch(() => {});
      // ودمج wa_web_known (أرقامٌ معروفة ليست لاعبين) — يُلغى عمليّاً لصالح السجلّ (مرّةً واحدة كذلك)
      if (!rosterSeeded) await db.execute(sql`INSERT INTO wa_line_contacts (phone, wa_id, chat_exists, last_chat_at, source, synced_at, updated_at)
        SELECT phone, chat_id, TRUE, last_at, 'seed', NOW(), NOW() FROM wa_web_known
        ON CONFLICT (phone) DO NOTHING`).catch(() => {});
      // الدفعات (البثّ + الإرسال المباشر من الصفحات) تعيد استعمال جداول البثّ
      await db.execute(sql`ALTER TABLE wa_broadcasts ADD COLUMN IF NOT EXISTS origin VARCHAR(16) DEFAULT 'inbox' NOT NULL`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_broadcasts ADD COLUMN IF NOT EXISTS lane VARCHAR(8) DEFAULT 'bulk' NOT NULL`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_broadcasts ADD COLUMN IF NOT EXISTS audience_label TEXT DEFAULT ''`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_broadcast_recipients ADD COLUMN IF NOT EXISTS body TEXT`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_broadcast_recipients ADD COLUMN IF NOT EXISTS player_id INTEGER`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_broadcast_recipients ADD COLUMN IF NOT EXISTS reservation_id INTEGER`).catch(() => {});
      await db.execute(sql`ALTER TABLE wa_broadcast_recipients ADD COLUMN IF NOT EXISTS skip_reason VARCHAR(24)`).catch(() => {});
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS wa_message_id INTEGER`).catch(() => {});
      await db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at) VALUES ('transport', '{"mode":"cloud_only"}'::jsonb, NOW())
        ON CONFLICT (key) DO NOTHING`).catch(() => {});
      console.log('✅ WhatsApp dual-channel columns ensured');
      // 👨‍👩‍👦 سجلّ الخطوط «العيلة» (context/WA_MULTI_LINE_PLAN.md ق١): الجدول والأعمدة والبذر وتعبئة التاريخ
      try {
        const { ensureLinesSchema } = await import('./services/wa-transport/lines.js');
        await ensureLinesSchema(db);
        console.log('✅ WhatsApp lines registry ensured');
      } catch (e: any) { console.error('❌ WhatsApp lines registry:', e?.message || e); }

      // ── 📱 تهيئة التطبيق الأصليّ (Flutter) ──
      // منصّة التوكن: كل الصفوف القائمة توكنات ويب، فالافتراضيّ web صحيح أثريّاً.
      await db.execute(sql`ALTER TABLE player_fcm_tokens ADD COLUMN IF NOT EXISTS platform VARCHAR(10) DEFAULT 'web'`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_player_fcm_platform ON player_fcm_tokens(platform)`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS app_release (
          id INTEGER PRIMARY KEY,
          min_android VARCHAR(40) DEFAULT '0.0.0',
          min_ios VARCHAR(40) DEFAULT '0.0.0',
          latest_android VARCHAR(40) DEFAULT '0.0.0',
          latest_ios VARCHAR(40) DEFAULT '0.0.0',
          android_url VARCHAR(300) DEFAULT '',
          ios_url VARCHAR(300) DEFAULT '',
          message VARCHAR(500) DEFAULT '',
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      // صفّ الإعدادات الوحيد — حدّ صفر يعني «لا حجب أحداً» حتّى يُضبط.
      await db.execute(sql`
        INSERT INTO app_release (id, message) VALUES (1, 'صدر تحديث مطلوب للتطبيق — حدّثه للمتابعة.')
        ON CONFLICT (id) DO NOTHING
      `);
      console.log('✅ Native app tables ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ WhatsApp inbox migration:', err.message);
  }

  // ── إنشاء جدول متابعة الحجوزات (مستقل عن الحجوزات المالية) ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS reservations (
          id SERIAL PRIMARY KEY,
          activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
          contact_name VARCHAR(150) NOT NULL,
          contact_method VARCHAR(200) DEFAULT '',
          phone VARCHAR(30) DEFAULT '',
          people_count INTEGER DEFAULT 1,
          status VARCHAR(20) DEFAULT 'pending' NOT NULL,
          notes TEXT DEFAULT '',
          created_by VARCHAR(100) DEFAULT '',
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL,
          deleted_at TIMESTAMP
        )
      `);
      // إضافة عمود الهاتف إن لم يكن موجوداً (للجداول الموجودة مسبقاً)
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS phone VARCHAR(30) DEFAULT ''`);
      // إضافة عمود الحضور
      await db.execute(sql`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS attended BOOLEAN DEFAULT NULL`);
      console.log('✅ Reservations tracker table ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ Reservations table migration:', err.message);
  }

  // ── إنشاء جدول قوالب المقاعد ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS seat_templates (
          id SERIAL PRIMARY KEY,
          name VARCHAR(100) NOT NULL,
          layout_type VARCHAR(20) DEFAULT 'circle' NOT NULL,
          total_seats INTEGER NOT NULL,
          reserved_tail_count INTEGER DEFAULT 5,
          pinned_seats JSONB DEFAULT '[]',
          constraints_config JSONB DEFAULT '[]',
          seat_positions JSONB,
          is_default BOOLEAN DEFAULT false,
          created_by INTEGER REFERENCES staff(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL,
          deleted_at TIMESTAMP
        )
      `);
      // إضافة عمود seat_template_id في activities
      await db.execute(sql`ALTER TABLE activities ADD COLUMN IF NOT EXISTS seat_template_id INTEGER`);
      console.log('✅ Seat templates table ensured');
    }
  } catch (err: any) {
    console.warn('⚠️ Seat templates migration:', err.message);
  }

  // ── 📋 سجل عمليات الموظفين + ربط المنشئ ──
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (!db) throw new Error('DB unavailable');
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS staff_action_log (
        id SERIAL PRIMARY KEY,
        staff_id INTEGER,
        staff_username VARCHAR(50),
        staff_role VARCHAR(20),
        source VARCHAR(10) DEFAULT 'socket',
        action VARCHAR(80) NOT NULL,
        category VARCHAR(30) DEFAULT 'OTHER',
        label_ar VARCHAR(120),
        activity_id INTEGER,
        room_id VARCHAR(50),
        room_code VARCHAR(20),
        match_id INTEGER,
        target_physical_id INTEGER,
        target_name VARCHAR(100),
        details JSONB,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL
      )
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_sal_activity ON staff_action_log (activity_id)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_sal_room ON staff_action_log (room_id)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_sal_staff ON staff_action_log (staff_id)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_sal_created ON staff_action_log (created_at DESC)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_sal_category ON staff_action_log (category)`);
    await db.execute(sql`ALTER TABLE staff_action_log ADD COLUMN IF NOT EXISTS outcome VARCHAR(10)`);
    // ربط المنشئ: الفعالية والمباراة (sessions.created_by موجود مسبقاً)
    await db.execute(sql`ALTER TABLE activities ADD COLUMN IF NOT EXISTS created_by INTEGER`);
    await db.execute(sql`ALTER TABLE matches ADD COLUMN IF NOT EXISTS created_by INTEGER`);
    // ── مصاريف: أنواع (expense_categories) + ارتباط (costs.scope/player_id) ──
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS expense_categories (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL,
        deleted_at TIMESTAMP
      )
    `);
    // بذر أنواع افتراضية عند فراغ الجدول فقط
    await db.execute(sql`
      INSERT INTO expense_categories (name)
      SELECT v.name FROM (VALUES ('إيجار'),('رواتب'),('ضيافة'),('مشتريات'),('تسويق'),('صيانة'),('مواصلات')) AS v(name)
      WHERE NOT EXISTS (SELECT 1 FROM expense_categories)
    `);
    await db.execute(sql`ALTER TABLE costs ADD COLUMN IF NOT EXISTS scope VARCHAR(20) DEFAULT 'general'`);
    await db.execute(sql`ALTER TABLE costs ADD COLUMN IF NOT EXISTS player_id INTEGER`);
    // نقل البيانات القديمة: المصاريف المرتبطة بنشاط → scope='activity'
    await db.execute(sql`UPDATE costs SET scope='activity' WHERE activity_id IS NOT NULL AND (scope IS NULL OR scope='general')`);
    // 💰 مستلم حساب الفعالية (يُعدَّل من صفحة المالية — يطغى على مستلمي الحجوزات في التقارير)
    await db.execute(sql`ALTER TABLE activities ADD COLUMN IF NOT EXISTS received_by VARCHAR(100) DEFAULT ''`);
    console.log('✅ Staff action log + creator columns + expense categories/scope ensured');
  } catch (err: any) {
    console.warn('⚠️ Staff action log migration:', err.message);
  }

  // ══════════════════════════════════════════════════
  // 🪙 اقتصاد التشبس Chips — المرحلة 0 (الأساس المالي)
  // الدفتر append-only + كاش الرصيد + خانات التجهيز.
  // ⚠️ chips_balance مستثنى من تصفير الموسم (season.service.ts
  //    يستخدم قائمة بيضاء صريحة — لا wildcard — فالاستثناء مضمون).
  // ══════════════════════════════════════════════════
  try {
    const { getDB } = await import('./config/db.js');
    const { sql } = await import('drizzle-orm');
    const db = getDB();
    if (db) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS chips_ledger (
          id SERIAL PRIMARY KEY,
          player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          amount INTEGER NOT NULL,
          balance_after INTEGER NOT NULL,
          reason VARCHAR(40) NOT NULL,
          ref_type VARCHAR(20),
          ref_id VARCHAR(60),
          idempotency_key VARCHAR(120) NOT NULL,
          staff_id INTEGER,
          note TEXT,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      // 🔑 حجر الزاوية: التكرار يفشل هنا لا في المنطق التطبيقي
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_chips_ledger_idem ON chips_ledger(idempotency_key)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_chips_ledger_player ON chips_ledger(player_id, id DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_chips_ledger_at ON chips_ledger(created_at DESC)`);
      // كاش الرصيد + خانات التجهيز (خاملة حتى المرحلة 1)
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS chips_balance INTEGER DEFAULT 0 NOT NULL`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS chips_frame_item_id INTEGER`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS chips_title_item_id INTEGER`);
      await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS chips_name_fx_item_id INTEGER`);
      // ── 🏦 المرحلة 1: كتالوج الخزنة + الإيجارات (نموذج الإيجار الزمني) ──
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS chips_items (
          id SERIAL PRIMARY KEY,
          kind VARCHAR(20) NOT NULL,
          item_key VARCHAR(40) NOT NULL,
          name_ar VARCHAR(80) NOT NULL,
          description_ar TEXT DEFAULT '',
          hook_ar TEXT DEFAULT '',
          rarity VARCHAR(20) DEFAULT 'common' NOT NULL,
          price_chips INTEGER DEFAULT 0 NOT NULL,
          duration_days INTEGER DEFAULT 30 NOT NULL,
          emblem_id VARCHAR(30),
          config JSONB DEFAULT '{}'::jsonb,
          is_active BOOLEAN DEFAULT true NOT NULL,
          is_purchasable BOOLEAN DEFAULT true NOT NULL,
          closed_at TIMESTAMP,
          sort_order INTEGER DEFAULT 0,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_chips_items_key ON chips_items(item_key)`);
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS chips_rentals (
          id SERIAL PRIMARY KEY,
          player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          item_id INTEGER NOT NULL REFERENCES chips_items(id) ON DELETE CASCADE,
          starts_at TIMESTAMP DEFAULT NOW() NOT NULL,
          expires_at TIMESTAMP NOT NULL,
          source VARCHAR(20) DEFAULT 'rent' NOT NULL,
          ledger_id INTEGER,
          warned_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      // الملكية = إيجار نشط → الفهرس على (اللاعب، الانتهاء) هو مسار القراءة الساخن
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_chips_rentals_player ON chips_rentals(player_id, expires_at DESC)`);
      await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_chips_rentals_item ON chips_rentals(item_id)`);
      // إعدادات الاقتصاد القابلة للتعديل من اللوحة (مكافآت التوب-3 والعيديّة)
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS chips_config (
          id SERIAL PRIMARY KEY,
          key VARCHAR(40) NOT NULL,
          value JSONB NOT NULL,
          updated_at TIMESTAMP DEFAULT NOW() NOT NULL
        )
      `);
      await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_chips_config_key ON chips_config(key)`);
      console.log('✅ Chips economy tables ensured (ledger + balance cache + store catalog + rentals)');

      // ══════════════════════════════════════════════════
      // 🛡️ المرحلة ٢ — ديمومة الدفتر (كتلة مستقلّة، آمنة التكرار)
      //
      // ⚠️ العلّة: الدفتر يُوصف بأنه «append-only لا يُحذف إطلاقاً» بينما مرجعه
      //    كان ON DELETE CASCADE — فحذف لاعب واحد يمحو سجلّه المالي كاملاً،
      //    ودمج حسابين مكرّرين (عملية نادٍ روتينية) يحرق رصيد لاعب دافع
      //    وكل تاريخ شرائه. الوعد كان تعليقاً، لا قيداً.
      //
      // كتلة منفصلة عن كتلة المرحلة ٠ عمداً: فشلٌ هنا يجب ألّا يمنع بذر
      // الكتالوج، والعكس.
      // ══════════════════════════════════════════════════
      try {
        // ① تحويل المراجع من CASCADE إلى RESTRICT — **بلا افتراض اسم القيد**
        //    (الاسم مولَّد تلقائياً لأن المرجع كُتب inline في CREATE TABLE).
        for (const t of [
          { table: 'chips_ledger', col: 'player_id' },
          { table: 'chips_rentals', col: 'player_id' },
        ]) {
          const conRows: any = await db.execute(sql.raw(`
            SELECT c.conname
              FROM pg_constraint c
              JOIN pg_class rel ON rel.oid = c.conrelid
              JOIN pg_attribute a ON a.attrelid = rel.oid AND a.attnum = ANY(c.conkey)
             WHERE rel.relname = '${t.table}' AND c.contype = 'f'
               AND a.attname = '${t.col}' AND c.confdeltype = 'c'
          `));
          const rows = conRows?.rows ?? (Array.isArray(conRows) ? conRows : []);
          for (const r of rows) {
            await db.execute(sql.raw(`ALTER TABLE ${t.table} DROP CONSTRAINT "${r.conname}"`));
            // NOT VALID ثم VALIDATE: القفل الحصري لحظيّ بدل مسح الجدول كاملاً
            await db.execute(sql.raw(`
              ALTER TABLE ${t.table}
                ADD CONSTRAINT ${t.table}_${t.col}_restrict_fk
                FOREIGN KEY (${t.col}) REFERENCES players(id) ON DELETE RESTRICT NOT VALID
            `));
            await db.execute(sql.raw(`ALTER TABLE ${t.table} VALIDATE CONSTRAINT ${t.table}_${t.col}_restrict_fk`));
            console.log(`🛡️ ${t.table}.${t.col} → ON DELETE RESTRICT (كان CASCADE)`);
          }
        }

        // ② الوعد يصير قيداً: لا UPDATE ولا DELETE على الدفتر.
        //    مخرج الصيانة الوحيد إعلان صريح داخل المعاملة:
        //      SET LOCAL app.chips_ledger_admin = 'on';
        //    فلا يقع تعديل بالمصادفة، ويبقى الإصلاح المتعمّد ممكناً وموثَّقاً.
        await db.execute(sql`
          CREATE OR REPLACE FUNCTION chips_ledger_immutable() RETURNS trigger AS $$
          BEGIN
            IF COALESCE(current_setting('app.chips_ledger_admin', true), '') = 'on' THEN
              RETURN COALESCE(NEW, OLD);
            END IF;
            RAISE EXCEPTION 'chips_ledger is append-only (% blocked). Set app.chips_ledger_admin to override.', TG_OP;
          END;
          $$ LANGUAGE plpgsql
        `);
        await db.execute(sql`DROP TRIGGER IF EXISTS trg_chips_ledger_immutable ON chips_ledger`);
        await db.execute(sql`
          CREATE TRIGGER trg_chips_ledger_immutable
          BEFORE UPDATE OR DELETE ON chips_ledger
          FOR EACH ROW EXECUTE FUNCTION chips_ledger_immutable()
        `);

        // ③ فهارس واجهة المتجر — بلاها تصير كل فتحة متجر مسحاً كاملاً
        //    لجدول الإيجارات (وهو أسرع جداول التشبس نموّاً).
        await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_chips_rentals_item_exp ON chips_rentals(item_id, expires_at)`);
        await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_chips_rentals_player_exp ON chips_rentals(player_id, expires_at)`);
        await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_chips_ledger_ref ON chips_ledger(ref_type, ref_id)`);

        console.log('🛡️ Chips ledger durability ensured (RESTRICT + append-only trigger + store indexes)');
      } catch (e: any) {
        console.warn('⚠️ Chips ledger durability migration:', e?.message);
      }

      // ══════════════════════════════════════════════════
      // 💰 المرحلة ٣ — المحاسبة (كتلة مستقلّة، إضافية بالكامل)
      //
      // ⚠️ العلّة: إيراد الدينار كان يُعاد اشتقاقه **وقت القراءة** من ثوابت
      //    الباقات في الكود — فتعديل سعر باقة يُعيد كتابة كل تاريخ الإيراد،
      //    وسحب باقة يُخفي إيرادها. ولا سعر مسجَّل على الإيجار، فاسترجاع
      //    بالتناسب مستحيل بصدق. ولا رابط بين حركة واسترجاعها.
      //
      // كل ما هنا **إضافة**: أعمدة nullable وجداول جديدة. لا تعديل صفّ قائم
      //    ولا حذف — التاريخ يبقى كما هو ويُصنَّف عند القراءة.
      // ══════════════════════════════════════════════════
      try {
        // ① قيمة الدينار وقت الحركة — تُكتب للشحن فقط، وتبقى NULL لما قبلها
        await db.execute(sql`ALTER TABLE chips_ledger ADD COLUMN IF NOT EXISTS jod_amount NUMERIC(10,3)`);
        await db.execute(sql`ALTER TABLE chips_ledger ADD COLUMN IF NOT EXISTS pack_id VARCHAR(20)`);

        // ② ربط الاسترجاع بحركته — وقيد يمنع استرجاع الحركة مرتين
        await db.execute(sql`ALTER TABLE chips_ledger ADD COLUMN IF NOT EXISTS reverses_ledger_id INTEGER`);
        await db.execute(sql`
          CREATE UNIQUE INDEX IF NOT EXISTS idx_chips_ledger_reverses
            ON chips_ledger(reverses_ledger_id) WHERE reverses_ledger_id IS NOT NULL
        `);

        // ③ السعر المدفوع فعلاً على الإيجار — بدونه الاسترجاع بالتناسب تخمين
        await db.execute(sql`ALTER TABLE chips_rentals ADD COLUMN IF NOT EXISTS price_paid_chips INTEGER`);
        await db.execute(sql`ALTER TABLE chips_rentals ADD COLUMN IF NOT EXISTS duration_days_snapshot INTEGER`);
        // ⚠️ لا backfill: ملء السعر من سعر العنصر **الحالي** يخترع رقماً
        //    ماليّاً ثم يُصرف منه استرجاع. الصفوف القديمة تبقى NULL،
        //    ومسار الاسترجاع يرفض التناسب عليها صراحةً.

        // ④ تاريخ الأسعار — تعديل السعر يُغيّر الحاضر ولا يُعيد كتابة الماضي
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS chips_item_price_history (
            id SERIAL PRIMARY KEY,
            item_id INTEGER NOT NULL REFERENCES chips_items(id) ON DELETE CASCADE,
            price_chips INTEGER NOT NULL,
            duration_days INTEGER NOT NULL,
            changed_by INTEGER,
            changed_at TIMESTAMP DEFAULT NOW() NOT NULL
          )
        `);
        await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_chips_price_hist_item ON chips_item_price_history(item_id, changed_at DESC)`);

        // بذر نقطة البداية لكل عنصر لا تاريخ له — فالسعر الحالي مؤرَّخ من الآن
        await db.execute(sql`
          INSERT INTO chips_item_price_history (item_id, price_chips, duration_days, changed_at)
          SELECT i.id, i.price_chips, i.duration_days, i.created_at
            FROM chips_items i
           WHERE NOT EXISTS (SELECT 1 FROM chips_item_price_history h WHERE h.item_id = i.id)
        `);

        await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_chips_ledger_reason_at ON chips_ledger(reason, created_at DESC)`);

        console.log('💰 Chips accounting schema ensured (jod snapshot + refund link + price history)');
      } catch (e: any) {
        console.warn('⚠️ Chips ledger durability migration:', e?.message);
      }

      // ── قمع المتجر: جدول أحداث خفيف ──
      //
      // ⚠️ الظهور مُقيَّد **يومياً لكل (لاعب، عنصر)**: بلا هذا القيد يكتب
      //    ٣٠ لاعباً × ٢٠ عنصراً صفوفاً مع كل تمريرة — آلاف يومياً بلا أي
      //    معنى إضافي، وجدول تحليلات يتضخّم حتى يُبطئ ما جاء ليقيسه.
      try {
        await db.execute(sql`
          CREATE TABLE IF NOT EXISTS chips_store_events (
            id SERIAL PRIMARY KEY,
            player_id INTEGER NOT NULL,
            event VARCHAR(20) NOT NULL,
            item_id INTEGER,
            created_at TIMESTAMP NOT NULL DEFAULT NOW()
          )
        `);
        await db.execute(sql`
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_store_impression_day
            ON chips_store_events (player_id, item_id, (created_at::date))
            WHERE event = 'impression'
        `);
        await db.execute(sql`
          CREATE INDEX IF NOT EXISTS idx_store_events_at ON chips_store_events (created_at DESC)
        `);
        await db.execute(sql`
          CREATE INDEX IF NOT EXISTS idx_store_events_event ON chips_store_events (event, created_at DESC)
        `);
        console.log('📉 Chips store funnel table ensured');
      } catch (e: any) {
        console.warn('⚠️ Chips store funnel migration:', e?.message);
      }

      // ── التجربة المجانية: مرّة واحدة للأبد، بقيدٍ لا بشرط ──
      //
      // ⚠️ فهرس **جزئي فريد على اللاعب وحده** حين يكون المصدر تجربة.
      //    الشرط في الكود يكفي للاستعمال العادي، لكن هذا مسار مجّاني:
      //    سباقٌ فيه يُنتج تجربتين ولا أثر مالي يكشفه لاحقاً.
      try {
        // دمج أي ازدواج سابق قبل القيد (لا يوجد اليوم — لكن الترحيل يجب
        // أن يصحّ على أي بيئة، وإلا فشل الإنشاء وبقيت القاعدة بلا قيد)
        await db.execute(sql`
          DELETE FROM chips_rentals a
           USING chips_rentals b
           WHERE a.player_id = b.player_id
             AND a.source IN ('trial','trial_converted')
             AND b.source IN ('trial','trial_converted')
             AND a.id > b.id
        `);
        await db.execute(sql`
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_chips_trial_once_per_player
            ON chips_rentals(player_id)
            WHERE source IN ('trial', 'trial_converted')
        `);
        console.log('🎁 Chips free-trial uniqueness ensured (once per player, ever)');
      } catch (e: any) {
        console.warn('⚠️ Chips trial index migration:', e?.message);
      }

      // ── ضبط التسويق: تجاوز يدوي للإشارات المشتقّة ──
      //
      // «الأكثر طلباً» و«جديد» يُحسبان من البيانات، وهذا صحيح افتراضاً —
      // لكن المالك لا يملك وسيلة لإبراز عنصر أطلقه للتوّ أو كتم آخر.
      // العمودان يسمحان بالتجاوز بلا تعطيل الاشتقاق.
      try {
        await db.execute(sql`
          ALTER TABLE chips_items ADD COLUMN IF NOT EXISTS hot_override BOOLEAN;
        `);
        await db.execute(sql`
          ALTER TABLE chips_items ADD COLUMN IF NOT EXISTS new_override BOOLEAN;
        `);
        console.log('🛍️ Chips merchandising overrides ensured');
      } catch (e: any) {
        console.warn('⚠️ Chips merch overrides migration:', e?.message);
      }

      // ── صفّ إيجار واحد لكل (لاعب، عنصر) — قيدٌ لا اتفاق ──
      //
      // الشيفرة صارت غير قادرة على إنتاج صفّ ثانٍ، لكن «غير قادرة» وعدٌ
      // يبقى صحيحاً حتى يكتب أحدهم مساراً رابعاً. القيد يجعله مستحيلاً.
      //
      // ⚠️ الدمج قبل الفهرس إلزامي: بيئة فيها صفّ مكرّر واحد تُفشل الإنشاء
      //    وتترك القاعدة بلا قيد بينما السجلّ يقول «تمّ».
      try {
        const merged: any = await db.execute(sql`
          WITH ranked AS (
            SELECT id, player_id, item_id, expires_at,
                   ROW_NUMBER() OVER (PARTITION BY player_id, item_id ORDER BY expires_at DESC, id DESC) AS rn
              FROM chips_rentals
          ),
          winners AS (SELECT * FROM ranked WHERE rn = 1),
          losers  AS (SELECT * FROM ranked WHERE rn > 1),
          -- الفائز يرث أبعد انتهاء (وهو أصلاً الأبعد بحكم الترتيب)
          gone AS (DELETE FROM chips_rentals WHERE id IN (SELECT id FROM losers) RETURNING id)
          SELECT (SELECT COUNT(*) FROM gone)::int AS removed,
                 (SELECT COUNT(*) FROM winners)::int AS kept
        `);
        const removed = Number((merged?.rows ?? merged)?.[0]?.removed ?? 0);
        if (removed > 0) console.log(`🧹 Chips rentals de-duplicated: ${removed} row(s) merged away`);

        await db.execute(sql`
          CREATE UNIQUE INDEX IF NOT EXISTS idx_chips_rentals_player_item
            ON chips_rentals(player_id, item_id)
        `);
        console.log('🔒 Chips rentals uniqueness ensured (one row per player+item)');
      } catch (e: any) {
        console.warn('⚠️ Chips rentals uniqueness migration:', e?.message);
      }

      // بذر الكتالوج المعتمد (آمن التكرار — لا يلمس تعديلات الأدمن)
      try {
        const { seedChipsCatalog } = await import('./services/chips-catalog.seed.js');
        const n = await seedChipsCatalog();
        if (n > 0) console.log(`🌱 Chips catalog seeded: ${n} new item(s)`);

        // ⚡🔊 العنصران صارا منفَّذين: معزّز الخبرة (مضاعِف XP في محرك المكافآت)
        //    ونغمة النصر (تُبثّ من finalizeMatch وتُعزف من جهاز القائد).
        //    نعيد عرضهما مرة واحدة، ولا نلمس ما عدّله الأدمن بنفسه.
        //    ملاحظة: نغمة النصر تبقى محجوبة عن المتجر ديناميكياً ما لم يُربط
        //    ملف صوت بمفتاحها — الفحص لحظي في مسار المتجر لا هنا.
        await db.execute(sql`
          UPDATE chips_items SET is_active = true
           WHERE kind IN ('xp_boost', 'victory_sting')
             AND is_active = false
             AND updated_at = created_at
        `);
        // ربط مفتاح الصوت للنغمة المبذورة قديماً بقيمة غير مستخدمة
        await db.execute(sql`
          UPDATE chips_items
             SET config = jsonb_build_object('soundKey', 'chips_victory_sting')
           WHERE item_key = 'sting_classic'
             AND updated_at = created_at
             AND NOT (config ? 'soundKey')
        `);
      } catch (e: any) {
        console.warn('⚠️ Chips catalog seed:', e.message);
      }
    }
  } catch (err: any) {
    console.warn('⚠️ Chips migration:', err.message);
  }

  // ── تهيئة Firebase ──
  try {
    const { initFirebase } = await import('./config/firebase.js');
    initFirebase();
  } catch (err: any) {
    console.warn('⚠️ Firebase init skipped:', err.message);
  }

  // ── 🌟 جداول «رأيك بتجربتك» + الحملة الأولى (مسوّدة) ──
  try {
    const { ensureExperienceTables } = await import('./services/experience.service.js');
    await ensureExperienceTables();
  } catch (err: any) {
    console.warn('⚠️ ensureExperienceTables skipped:', err.message);
  }

  // ── إنشاء جدول الفيدباك إن لم يكن موجوداً (idempotent) ──
  try {
    const { ensureFeedbackTable } = await import('./services/feedback.service.js');
    await ensureFeedbackTable();
  } catch (err: any) {
    console.warn('⚠️ ensureFeedbackTable skipped:', err.message);
  }

  // ── تهيئة web-push (VAPID keys) مبكراً — مفاتيح ثابتة من البيئة أو ملف محفوظ ──
  try {
    const { initWebPush } = await import('./config/vapid.js');
    const wp = await initWebPush();
    if (wp) {
      console.log('✅ web-push initialized with stable VAPID keys at startup');
    } else {
      console.warn('⚠️ web-push init skipped: no VAPID keys available');
    }
  } catch (err: any) {
    console.warn('⚠️ web-push init skipped:', err.message);
  }

  // ── بذر لعبة تجريبية (تطوير فقط) ──
  if (env.NODE_ENV === 'development') {
    await seedDummyGame();
  }

  // ── حماية من الانهيار: التقاط الأخطاء غير المعالَجة (يمنع توقّف العملية) ──
  process.on('unhandledRejection', (reason: any) => {
    console.error('⚠️ Unhandled Rejection:', reason?.message || reason);
  });
  process.on('uncaughtException', (err: any) => {
    console.error('⚠️ Uncaught Exception:', err?.message || err);
  });

  // ── معالج أخطاء عام (آخر middleware) — رسالة عامة بلا تسريب تفاصيل داخلية ──
  app.use((err: any, _req: any, res: any, _next: any) => {
    console.error('❌ Route error:', err?.message || err);
    if (!res.headersSent) res.status(500).json({ error: 'حدث خطأ داخلي' });
  });

  // ── بدء الاستماع ──
  server.listen(env.PORT, () => {
    console.log(`
╔══════════════════════════════════════════════════╗
║  🎭 Unified Mafia Platform v2.0                 ║
║  ─────────────────────────────────────────────── ║
║  Server:      http://localhost:${env.PORT}               ║
║  Environment: ${env.NODE_ENV}                      ║
║  Frontend:    ${env.FRONTEND_URL}            ║
║  ─────────────────────────────────────────────── ║
║  🏢 Club API:  /api/auth, /api/activities, ...   ║
║  🎮 Game API:  /api/leader/history, sessions     ║
║  🔌 Socket.IO: ws://localhost:${env.PORT}               ║
╚══════════════════════════════════════════════════╝
    `);
  });

  // ── 🔔 مجدول تذكير الحجوزات (قبل اللعبة بساعة) — ماسح كل 60 ثانية ──
  try {
    const { startReminderScheduler } = await import('./services/whatsapp-reminder.service.js');
    startReminderScheduler();
  } catch (e: any) { console.warn('⚠️ reminder scheduler init:', e.message); }

  // ── ⏰ ماسح الطلبات المتأخّرة — تذكير موظّفي المكان كل 5 دقائق (سقف 3) ──
  try {
    const { startStalledOrderScheduler } = await import('./services/fnb-reminder.service.js');
    startStalledOrderScheduler(io);
  } catch (e: any) { console.warn('⚠️ fnb reminder scheduler init:', e.message); }

  // ── 🎂 مجدول عيديّة الميلاد — ماسح كل 30 دقيقة بتوقيت الأردن ──
  // المنح محروس بمفتاح دفتر سنوي، فتكرار الفحص لا يمنح مرتين أبداً.
  try {
    const { startBirthdayScheduler } = await import('./services/chips-rewards.service.js');
    // 🔒 قائمةُ الجلسات المُغلقة — تُحمَّل عند الإقلاع وتُنعَّش كلّ ٣٠ ثانية
    startRevocationWatcher();
    // 📝 بذرُ الأحد عشر سؤالاً بأعمدتها — لا يلمس صفّاً عُدّل من اللوحة
    (await import('./services/survey.service.js')).seedSurveyQuestions().catch(e =>
      console.warn('⚠️ seedSurveyQuestions:', e?.message));
    startBirthdayScheduler();
    const { startExpiryScheduler } = await import('./services/chips-store.service.js');
    startExpiryScheduler();
  } catch (e: any) { console.warn('⚠️ birthday scheduler init:', e.message); }
  // ── 📝 استبيان ما بعد الأمسية عبر واتساب (داخل النافذة المفتوحة فقط) ──
  try { const { startWaSurveyScheduler } = await import('./services/wa-bot-ext.service.js'); startWaSurveyScheduler(); } catch (e: any) { console.warn('⚠️ WA survey scheduler init:', e.message); }
  // ── ⛔ قفل إرسال واتساب المحفوظ (إن وُجد) يُستعاد قبل أيّ إرسال ──
  try { const { loadSendingSuspension } = await import('./services/whatsapp-inbox.service.js'); await loadSendingSuspension(); } catch { /* غير حرج */ }
  // ── 🔀 إعدادات القناتين (الوضع، السقوف، البديل) — تُقرأ من القاعدة وتُنعَّش كلّ ٣٠ ثانية ──
  try { const { loadTransportSettings, startTransportSettingsRefresh } = await import('./services/wa-transport/settings.js'); await loadTransportSettings(); startTransportSettingsRefresh(); } catch (e: any) { console.warn('⚠️ WA transport settings init:', e.message); }
  // ── 📱 رقم الأعمال (جلسة OpenWA): الحارس + الويبهوك + طابور الإرسال + استرجاع ما فات ──
  //    كلّها لا تعمل إن لم تُضبط OPENWA_* — ولا ترسل شيئاً في وضع cloud_only (الطابور يبقى فارغاً)
  try {
    const { startWebHealth } = await import('./services/wa-transport/web.health.js');
    const { startWebOutbox } = await import('./services/wa-transport/web.transport.js');
    startWebOutbox();
    // 👨‍👩‍👦 العيلة: مراحل تسخين الخطوط وحوادثها، وتبديل الأساسيّ المعطّل، ونهاية فترة الانتقال (كلّ ١٠ دقائق)
    const { startStages } = await import('./services/wa-transport/stages.js');
    startStages();
    const { startLineRosterSync } = await import('./services/wa-transport/line-roster.js');
    startLineRosterSync();
    // 🎯 حملات «رأيك» الموجّهة عبر واتساب: التجربة والإرسال والتذكير (أعلامٌ في القاعدة)
    const { startExperienceOutreach } = await import('./services/experience-outreach.service.js');
    startExperienceOutreach();
    void startWebHealth().then(async () => {
      const { catchUpWeb } = await import('./services/wa-transport/web.history.js');
      await catchUpWeb().catch((e: any) => console.warn('⚠️ WA web catch-up:', e?.message));
    }).catch((e: any) => console.warn('⚠️ WA web health init:', e?.message));
  } catch (e: any) { console.warn('⚠️ WA web init:', e.message); }
  // ── 🧾 فواتير واتساب: طابورٌ في القاعدة + ماسح الساعة والنصف ──
  try { const { startInvoiceWa } = await import('./services/invoice-wa.service.js'); startInvoiceWa(app.get('io')); } catch (e: any) { console.warn('⚠️ invoice-wa init:', e.message); }
  try { const { startResConfirm } = await import('./services/reservation-confirm.service.js'); startResConfirm(); } catch (e: any) { console.warn('⚠️ res-confirm init:', e.message); }
  try { const { startWaHealthMonitor } = await import('./services/wa-health.service.js'); await startWaHealthMonitor(); } catch (e: any) { console.warn('⚠️ WA health monitor init:', e.message); }
  // ── 🎁 عروضُ الحديث مع البوت: بدءٌ وإنهاءٌ آليّان + مسحُ مصالحةٍ احتياطيّ ──
  //    المسحُ عند الإقلاع ليس ترفاً: سقوطُ الخادم بين إدراج الدفتر والمصالحة
  //    يترك نقاطاً مُنحت ولا يراها صاحبها — وهذا ما يُعيد إظهارها.
  try { const { startRewardScheduler } = await import('./services/wa-reward.service.js'); startRewardScheduler(); } catch (e: any) { console.warn('⚠️ WA reward scheduler init:', e.message); }
  try { const { startBookingOfferJobs } = await import('./services/booking-offers.service.js'); startBookingOfferJobs(); } catch (e: any) { console.warn('⚠️ booking offers jobs init:', e.message); }
  try { const { startPairPriceJobs } = await import('./services/pair-price.service.js'); startPairPriceJobs(); } catch (e: any) { console.warn('⚠️ pair price jobs init:', e.message); }
  try { const { startEarlyPriceJobs } = await import('./services/early-price.service.js'); startEarlyPriceJobs(); } catch (e: any) { console.warn('⚠️ early price jobs init:', e.message); }
  try { const { startAbsenceJobs } = await import('./services/absence-penalty.service.js'); startAbsenceJobs(); } catch (e: any) { console.warn('⚠️ absence jobs init:', e.message); }
  // ── ⏱️ متابعةُ من راسلنا ولم يحجز — ماسحٌ يقرأ القاعدة، فلا تُضيّع إعادةُ التشغيل متابعةً ولا تُكرّرها ──
  try { const { startFollowupScheduler } = await import('./services/wa-followup.service.js'); startFollowupScheduler(); } catch (e: any) { console.warn('⚠️ WA follow-up scheduler init:', e.message); }
  // ── 🕘 متابعة الوصول — التذكير اللطيف لمن تأخّر عن موعده + المتابعة الآليّة + ردودٌ لم تُفهم ──
  try { const { startArrivalFollowupScheduler } = await import('./services/arrival-followup.service.js'); startArrivalFollowupScheduler(); } catch (e: any) { console.warn('⚠️ arrival follow-up scheduler init:', e.message); }
  // ── 🎟️ مجدول بطاقة الولاء — انتهاء المكافآت، الاختيار التلقائيّ، التذكيرات ──
  try {
    const { startLoyaltyScheduler } = await import('./services/loyalty.service.js');
    startLoyaltyScheduler();
  } catch (e: any) { console.warn('⚠️ loyalty scheduler init:', e.message); }

  // ── 📊 تحديث كاش التحليلات: عند الإقلاع إن كان قديماً + ليليّاً الساعة ٤ فجراً ──
  try {
    const { refreshCache, isCacheStale } = await import('./services/analytics.service.js');
    if (await isCacheStale(26)) {
      refreshCache().then(r => console.log(`📊 analytics cache refreshed on boot: ${r.count} players`)).catch(e => console.warn('⚠️ analytics boot refresh:', e.message));
    }
    // فحص كل ساعة: عند بلوغ الساعة ٤ فجراً ولم يُحدَّث اليوم → أعِد الحساب
    let lastRefreshDay = -1;
    setInterval(async () => {
      const now = new Date();
      if (now.getHours() === 4 && now.getDate() !== lastRefreshDay) {
        lastRefreshDay = now.getDate();
        try { const r = await refreshCache(); console.log(`📊 nightly analytics refresh: ${r.count} players`); }
        catch (e: any) { console.warn('⚠️ nightly analytics refresh:', e.message); }
      }
    }, 60 * 60 * 1000);
  } catch (e: any) { console.warn('⚠️ analytics scheduler init:', e.message); }

  // ── 📜 نشرُ نسخة السياسة والشروط (مرّةً واحدة) ──
  try {
    const { seedPolicies } = await import('./services/policy-seed.service.js');
    await seedPolicies();
  } catch (e: any) { console.warn('⚠️ policy seed:', e.message); }

  // ── 🔐 الخصوصيّة: إتمامُ الحذف المؤجّل ثمّ تطبيقُ مدد الاحتفاظ ──
  // 🔴 الترتيب مقصود: التجهيلُ أوّلاً ثمّ التنظيف، وإلّا حُذفت صفوفٌ كان
  //    التجهيلُ سيمرّ عليها فبقيت آثارٌ في جداولَ أخرى تشير إليها.
  try {
    const { runDeletionSweep } = await import('./services/account-deletion.service.js');
    const { runRetentionSweep } = await import('./services/retention.service.js');
    let lastPrivacyDay = -1;
    const sweep = async () => {
      try { await runDeletionSweep(); } catch (e: any) { console.warn('⚠️ deletion sweep:', e.message); }
      try { await runRetentionSweep(); } catch (e: any) { console.warn('⚠️ retention sweep:', e.message); }
    };
    setInterval(async () => {
      const now = new Date();
      if (now.getHours() === 3 && now.getDate() !== lastPrivacyDay) {
        lastPrivacyDay = now.getDate();
        await sweep();
      }
    }, 60 * 60 * 1000);
    // مرّةً عند الإقلاع بعد دقيقتين — خادمٌ توقّف أيّاماً لا ينتظر الثالثة فجراً
    setTimeout(sweep, 120_000);
  } catch (e: any) { console.warn('⚠️ privacy scheduler init:', e.message); }
}

main().catch(console.error);
