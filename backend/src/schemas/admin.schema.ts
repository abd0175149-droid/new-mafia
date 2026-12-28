// ══════════════════════════════════════════════════════
// 🏢 مخططات جداول الإدارة — Admin Schema (PostgreSQL + Drizzle)
// يشمل: staff, locations, activities, bookings, costs,
//        foundational_costs, notifications, user_settings, audit_log
// ══════════════════════════════════════════════════════

import {
  pgTable, pgEnum, serial, text, timestamp, integer,
  boolean, varchar, decimal, jsonb, date, numeric, unique,
} from 'drizzle-orm/pg-core';
import { players } from './player.schema.js';

// ── Enums ─────────────────────────────────────────────

export const staffRoleEnum = pgEnum('staff_role', ['admin', 'manager', 'leader', 'location_owner', 'accountant']);
export const activityStatusEnum = pgEnum('activity_status', ['planned', 'active', 'completed', 'cancelled']);
export const costTypeEnum = pgEnum('cost_type', ['activity', 'general']);
export const notificationTypeEnum = pgEnum('notification_type', [
  'new_booking', 'upcoming_activity', 'cost_alert',
  'financial', 'new_location', 'new_activity',
  'foundational_cost', 'game_started', 'game_ended',
  'new_order', // 🍽️ طلب منيو جديد (تُضاف على قاعدة البيانات بـ ALTER TYPE في إقلاع index.ts)
]);

// ── Cities (المدن) ───────────────────────────────────
// 🏙️ المدينةُ صفةٌ للمكان لا للاعب: تُختَم على المباراة لحظة احتسابها من مكان
// فعاليّتها، وتُقسِّم إحصاءات الموسم إلى صفٍّ لكلّ (لاعب، موسم، مدينة).
// لا حذف — المفاتيح مُشارٌ إليها من الأماكن والمباريات والإحصاءات؛ التعطيل بدلاً منه.
export const cities = pgTable('cities', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 60 }).notNull(),
  slug: varchar('slug', { length: 40 }).unique().notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  // 🗺️ نطاقُ المدينة على الخريطة: نقطةٌ ونصفُ قطر بالكيلومترات — لا اسمٌ ولا حدودٌ إداريّة.
  //    حدودُ المدن متداخلةٌ ولا يعرفها الجهاز، والدائرةُ تُرسم وتُفهم (نفسُ نموذج wa_groups).
  //    ⚠️ للاقتراح والقياس لا للقرار: الرتبةُ من مكان اللعب، والمدينةُ الأساسيّة اختيارُ اللاعب.
  //    فارغةٌ = مدينةٌ بلا نطاقٍ على الخريطة (لا تُطابَق ولا تُحسب في التغطية).
  centerLat: decimal('center_lat', { precision: 9, scale: 6 }),
  centerLng: decimal('center_lng', { precision: 9, scale: 6 }),
  radiusKm: decimal('radius_km', { precision: 6, scale: 2 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ── Locations (أماكن الاستضافة) ─────────────────────

export const locations = pgTable('locations', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  // 🏙️ المدينة — إلزاميّة: المصدرُ الوحيد لمدينة الفعاليّة والمباراة والتصنيف.
  //    تُعبَّأ للأماكن القديمة كلّها بعمّان (1) في الترحيل ثمّ تُفرَض NOT NULL.
  cityId: integer('city_id').notNull(),
  // 📍 المنطقة (الشميساني · عبدون · …) — تُذكر في رسالة تأكيد الحجز وتُعرض للاعب،
  // فاسم الكافيه وحده لا يكفي من لا يعرف موقعه.
  region: varchar('region', { length: 80 }).default(''),
  mapUrl: text('map_url').default(''),
  offers: jsonb('offers').default([]),
  isTestLocation: boolean('is_test_location').default(false),
  // 🧪 استعارة منيو: موقع الاختبار يعرض منيو المكان المُشار إليه في واجهة اللاعب
  // ويُسعّر منه — والطلبات تبقى معزولةً في موقع الاختبار فلا تصل موظّفي المكان
  // الحقيقيّ ولا تدخل حساباته. تُحترم القيمة لمواقع الاختبار حصراً (فرضٌ في الخادم).
  menuSourceLocationId: integer('menu_source_location_id'),
  // 💳 الحدّ الأدنى للاستهلاك: يُفعَّل ويُطفأ من الداشبورد، ويسري على كلّ لاعبٍ
  // لعب جولةً واحدة على الأقلّ في الفعاليّة — من طلب أقلّ من الحدّ (أو لم يطلب)
  // تُكمَّل فاتورته إليه. رسوم اللعبة خارج المقارنة وتُضاف فوقه.
  minChargeEnabled: boolean('min_charge_enabled').default(false),
  minimumCharge: decimal('minimum_charge', { precision: 10, scale: 2 }).default('2.00'),
  // 💧 ماءٌ تلقائيّ: كلّ فاتورة لاعبٍ تحمل ماءً واحداً بسعر صنف الماء في المنيو —
  // إلا من طلب ماءً بنفسه أو عرضاً يحويه. يُحتسب ضمن استهلاك الحدّ الأدنى.
  autoWater: boolean('auto_water').default(false),
  // 🧾 ضريبة الخدمة (2026-11-13): نسبةٌ مئويّة لكلّ مكان، 0 = بلا ضريبة خدمة. تُحسب على الطلبات
  // والماء (بعد خصم مشروب الولاء) فقط — لا على الدخوليّة ولا على تكملة الحدّ الأدنى. كلّها للمكان.
  serviceRate: decimal('service_rate', { precision: 5, scale: 2 }).default('0'),
  // 💳 طرق الدفع المفعّلة في المكان (2026-10-30) — تُكتب على كلّ ملفٍّ فيه مبلغ مطلوب وفي رسالة
  //    واتساب. كليك وحده بتفاصيله (طريقة التحويل · القيمة · البنك · الاسم الظاهر للمحوِّل).
  payCash: boolean('pay_cash').default(true).notNull(),
  payCard: boolean('pay_card').default(false).notNull(),
  payCliq: boolean('pay_cliq').default(false).notNull(),
  cliqMethod: varchar('cliq_method', { length: 10 }).default('alias').notNull(),   // alias | phone
  cliqValue: varchar('cliq_value', { length: 60 }).default('').notNull(),
  cliqBank: varchar('cliq_bank', { length: 80 }).default('').notNull(),
  cliqName: varchar('cliq_name', { length: 100 }).default('').notNull(),
  // 📲 رقم واتساب المكان — تصله صور الحوالات من رقم الأعمال
  waPhone: varchar('wa_phone', { length: 20 }).default('').notNull(),
  // 📍 سياج الفعاليّة — نقطة المكان ونصف قطره الافتراضيّ.
  // 🔴 تُضبَط يدويّاً من كونسول المكان لا من map_url: الرابط يحمل زوجَي
  //    إحداثيّات — مركز العرض والدبّوس — ويفترقان ٢٤٥ متراً في أحد مكانينا،
  //    ودبّوس جوجل أصلاً ليس باب المكان بالضرورة. المصدر الوحيد هو من يقف على الباب.
  latitude: decimal('latitude', { precision: 9, scale: 6 }),
  longitude: decimal('longitude', { precision: 9, scale: 6 }),
  geofenceRadiusM: integer('geofence_radius_m').default(200).notNull(),
  geofenceSetBy: integer('geofence_set_by'),        // staff.id — من ضبط النقطة
  geofenceSetAt: timestamp('geofence_set_at'),
  isActive: boolean('is_active').default(true).notNull(), // 💬 يجيب بوت واتساب عن الأماكن الفعالة فقط
  createdAt: timestamp('created_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
});

// ── Staff (الموظفون/الليدر) ─────────────────────────

export const staff = pgTable('staff', {
  id: serial('id').primaryKey(),
  username: varchar('username', { length: 50 }).unique().notNull(),
  phone: varchar('phone', { length: 20 }).default(''),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  displayName: varchar('display_name', { length: 100 }).notNull(),
  role: staffRoleEnum('role').default('manager').notNull(),
  photoUrl: text('photo_url'),
  permissions: jsonb('permissions').default(['activities', 'bookings', 'finances', 'locations']),
  lastLogin: timestamp('last_login'),
  // 🔒 كلّ رمزٍ صدر قبل هذه اللحظة يُرفض — «أغلق جلسات هذا الموظّف»
  tokensValidFrom: timestamp('tokens_valid_from'),
  isPartner: boolean('is_partner').default(false),
  isActive: boolean('is_active').default(true),
  locationId: integer('location_id').references(() => locations.id, { onDelete: 'set null' }),
  // 🎛️ قيمُ تجهيز اللعبة الافتراضيّة لهذا الليدر — كلُّ غرفةٍ يفتحها تبدأ بها
  gameDefaults: jsonb('game_defaults'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
});

// ── Activities (الأنشطة/جلسات الألعاب) ───────────────

export const activities = pgTable('activities', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 200 }).notNull(),
  date: timestamp('date').notNull(),
  description: text('description').default(''),
  basePrice: decimal('base_price', { precision: 10, scale: 2 }).default('0'),
  status: activityStatusEnum('status').default('planned').notNull(),
  locationId: integer('location_id').references(() => locations.id, { onDelete: 'set null' }),
  driveLink: text('drive_link').default(''),
  enabledOfferIds: jsonb('enabled_offer_ids').default([]),
  isLocked: boolean('is_locked').default(false),
  maxCapacity: integer('max_capacity').default(20),
  capEnabled: boolean('cap_enabled').default(false),                     // ق١: سقفٌ اختياريّ — مطفأ = بلا سقف في كلّ القنوات
  difficulty: varchar('difficulty', { length: 20 }).default('medium'),
  // ── نظام التذاكر والمقاعد ──
  requireTicket: boolean('require_ticket').default(false),
  seatConstraints: jsonb('seat_constraints').default(null),
  seatTemplateId: integer('seat_template_id'),           // ربط بقالب مقاعد
  // 🪑 تخصيص مقاعد مؤقّت لهذا النشاط فقط (لا يمسّ القالب المشترك) — يُدمج فوق pinnedSeats القالب عند تحميل الروم
  seatAssignments: jsonb('seat_assignments').default([]), // [{ seatNumber, playerId?, phone?, playerName }]
  // 🖐️ اختيار المقعد اليدويّ: اللاعب يكتب رقم مقعده عند الدخول، ومن يغادر من جهازه يُفرَّغ مقعده فوراً
  manualSeatSelection: boolean('manual_seat_selection').default(false),
  // 🗓️ برنامج الليلة — خطّةٌ تُكتب لا سجلٌّ يُشتقّ من الغرف.
  // الغرفُ تُنشأ ليلتَها وقد لا تُنشأ، والكشفُ يُطبع قبلها ليعرف الناسُ متى يحضرون،
  // فلا يصحّ أن يعتمد على شيءٍ يُولد بعده. عمودٌ واحد لا جدولٌ جديد.
  // [{ kind: 'game' | 'break', label, start: 'HH:MM', end: 'HH:MM' }]
  // المدّة تُحسب عند العرض ولا تُخزَّن — قيمتان لا ثلاث فلا تتناقض.
  gameSchedule: jsonb('game_schedule').default([]),
  // ── 🍽️ نظام طلبات المنيو (لكل فعاليّة) ──
  menuOrderingEnabled: boolean('menu_ordering_enabled').default(false),  // المفتاح الرئيس: طلبات المنيو من التطبيق
  // 📍 سياج الفعاليّة: المكان يحمل **النقطة** والفعاليّة تحمل **القرار**،
  // فليلةٌ واحدة يمكن أن تُقام بلا سياج بضغطةٍ من نموذج الفعاليّة.
  geofenceEnabled: boolean('geofence_enabled').default(false),
  geofenceRadiusM: integer('geofence_radius_m'),   // null = خذ نصف قطر المكان
  addGameFeeToBill: boolean('add_game_fee_to_bill').default(false),      // إضافة رسوم اللعبة لفاتورة اللاعب
  // ربط النشاط بغرفة اللعبة
  sessionId: integer('session_id'),
  // 👤 مُنشئ الفعالية (staff.id) — للتمييز عن بقية الأدمن لاحقاً (صلاحيات خاصة)
  createdBy: integer('created_by'),
  // 💰 من استلم حساب الفعالية (display_name) — يطغى على bookings.received_by في التقارير عند تعيينه
  receivedBy: varchar('received_by', { length: 100 }).default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
  // 🚫 متى حُكم على غياب حاجزيها (early-price.service) — مرّةً واحدة
  noShowJudgedAt: timestamp('no_show_judged_at'),
});

// ── Bookings (الحجوزات) ─────────────────────────────

export const bookings = pgTable('bookings', {
  id: serial('id').primaryKey(),
  activityId: integer('activity_id').references(() => activities.id, { onDelete: 'cascade' }).notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  phone: varchar('phone', { length: 20 }).default(''),
  count: integer('count').default(1),
  isPaid: boolean('is_paid').default(false),
  paidAmount: decimal('paid_amount', { precision: 10, scale: 2 }).default('0'),
  receivedBy: varchar('received_by', { length: 100 }).default(''),
  isFree: boolean('is_free').default(false),
  notes: text('notes').default(''),
  offerItems: jsonb('offer_items').default([]),
  createdBy: varchar('created_by', { length: 100 }).default(''),
  // 🔗 ربط الحجز بلاعب في الغرفة (FK → session_players.id — logical)
  playerId: integer('player_id'),
  ticketNumber: varchar('ticket_number', { length: 50 }),
  checkedIn: boolean('checked_in').default(false),
  // 🎟️ زيارة مجّانيّة من بطاقة الولاء — يربط الحجز بمكافأته (إلغاء الحجز يعيدها)
  loyaltyRewardId: integer('loyalty_reward_id'),
  // 👥 عضويّةُ مجموعة عرض الحجز (booking_groups) — والمجّانيّ بالعرض يحمل سببه كما يحمل الولاءُ loyalty_reward_id
  groupId: integer('group_id'),
  offerFree: boolean('offer_free').default(false),
  // 💸 سعر الدون المبكّر — السعر المقفول لحظة الحجز (فارغ = سعر الفعاليّة). اقرأه عبر entryPriceSql
  unitPrice: decimal('unit_price', { precision: 10, scale: 2 }),
  pricePromoId: integer('price_promo_id'),
  // 🧭 خطّة التوحيد م٢-أ: قناةٌ وفاعلٌ صريحان، ورابطٌ صريح بصفّ المتابعة (يملؤها مشغّلٌ عند الكتابة —
  //    app | bot | botadmin | group | door | staff | import | system)
  channel: varchar('channel', { length: 12 }),
  actor: varchar('actor', { length: 120 }),
  reservationId: integer('reservation_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
});

// ── Costs (التكاليف والمصاريف) ───────────────────────

export const costs = pgTable('costs', {
  id: serial('id').primaryKey(),
  activityId: integer('activity_id').references(() => activities.id, { onDelete: 'set null' }),
  item: varchar('item', { length: 200 }).notNull(),          // نوع المصروف (اسم الفئة)
  amount: decimal('amount', { precision: 10, scale: 2 }).default('0'),
  date: timestamp('date').notNull(),
  paidBy: varchar('paid_by', { length: 100 }).default(''),
  type: costTypeEnum('type').default('general').notNull(),   // توافق قديم: activity|general
  // الارتباط (5 حالات): general | activity | player | equipment | other
  scope: varchar('scope', { length: 20 }).default('general'),
  playerId: integer('player_id'),                            // عند الارتباط بلاعب
  deletedAt: timestamp('deleted_at'),
});

// ── Foundational Costs (التكاليف التأسيسية) ──────────

export const foundationalCosts = pgTable('foundational_costs', {
  id: serial('id').primaryKey(),
  item: varchar('item', { length: 200 }).notNull(),
  amount: decimal('amount', { precision: 10, scale: 2 }).default('0'),
  paidBy: varchar('paid_by', { length: 100 }).default(''),
  source: varchar('source', { length: 100 }).default(''),
  date: timestamp('date').notNull(),
  isProcessed: boolean('is_processed').default(false),
  deletedAt: timestamp('deleted_at'),
});

// ── Expense Categories (أنواع المصاريف — قائمة قابلة للإضافة) ──
export const expenseCategories = pgTable('expense_categories', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
});

// ── Notifications (الإشعارات) ────────────────────────

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => staff.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 200 }).notNull(),
  message: text('message').default(''),
  type: notificationTypeEnum('type').notNull(),
  read: boolean('read').default(false),
  targetId: varchar('target_id', { length: 50 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ── User Settings (إعدادات المستخدم) ─────────────────

export const userSettings = pgTable('user_settings', {
  userId: integer('user_id').primaryKey().references(() => staff.id, { onDelete: 'cascade' }),
  newBooking: boolean('new_booking').default(true),
  upcomingActivity: boolean('upcoming_activity').default(true),
  costAlert: boolean('cost_alert').default(true),
  dashboardLayout: jsonb('dashboard_layout').default(['revenue', 'costs', 'profit', 'bookings', 'upcoming']),
});

// ── Audit Log (سجل العمليات) ─────────────────────────

export const auditLog = pgTable('audit_log', {
  id: serial('id').primaryKey(),
  userId: integer('user_id'),
  action: varchar('action', { length: 50 }),
  entity: varchar('entity', { length: 50 }),
  entityId: varchar('entity_id', { length: 50 }),
  details: jsonb('details'),
  timestamp: timestamp('timestamp').defaultNow().notNull(),
});

// ── Staff Action Log (سجل عمليات الموظفين داخل اللعبة) ────────────────
// يوثّق كل تدخّل يدوي للّيدر داخل اللعبة (تصويت بالنيابة، عقوبة، تغيير مقعد، تعديل حدث ليلي…)
// مصنّفاً حسب النوع/المستخدم/الفعالية/الغرفة مع طابع زمني. منفصل عن audit_log (عالي التردّد).
export const staffActionLog = pgTable('staff_action_log', {
  id: serial('id').primaryKey(),
  staffId: integer('staff_id'),
  staffUsername: varchar('staff_username', { length: 50 }),
  staffRole: varchar('staff_role', { length: 20 }),
  source: varchar('source', { length: 10 }).default('socket'), // socket | rest | ui
  action: varchar('action', { length: 80 }).notNull(),          // اسم الحدث/المسار
  category: varchar('category', { length: 30 }).default('OTHER'),
  labelAr: varchar('label_ar', { length: 120 }),
  outcome: varchar('outcome', { length: 10 }), // success | blocked | null (محاولة بلا رد)
  activityId: integer('activity_id'),
  roomId: varchar('room_id', { length: 50 }),
  roomCode: varchar('room_code', { length: 20 }),
  matchId: integer('match_id'),
  targetPhysicalId: integer('target_physical_id'),
  targetName: varchar('target_name', { length: 100 }),
  details: jsonb('details'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ── Sound Effects (المؤثرات الصوتية المخصصة) ────────

export const soundEffects = pgTable('sound_effects', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  filename: varchar('filename', { length: 255 }).notNull(),
  originalName: varchar('original_name', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 50 }).notNull(),
  sizeBytes: integer('size_bytes').default(0),
  eventKeys: jsonb('event_keys').default([]),           // ["night_assassination", "phase_night_start"]
  isActive: boolean('is_active').default(true),
  uploadedBy: varchar('uploaded_by', { length: 100 }).default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  // 🏁 آخرُ تعيين — به يُحسم الفائزُ حين يحمل ملفّان فعّالان المفتاحَ نفسَه.
  //    كان الخادم **ينزع** المفتاحَ من الملفّ القديم نهائيّاً عند أيّ تداخل، فمن جرّب
  //    بديلاً خسر الأصل بلا رجعة. الآن يبقى الاثنان، والأحدثُ تعييناً هو ما يُسمع،
  //    والقديم «بديلٌ» يعود بضغطة. (`/:id/promote` يُحدّثه.)
  updatedAt: timestamp('updated_at').defaultNow(),
  // ⏱ مدّةُ التشغيل القصوى لكلّ حدثٍ يخدمه هذا الملفّ: { "ambient_night": 8000 }
  //    غيابُ المفتاح = المقطعُ كاملاً. لكلّ حدثٍ مدّتُه لأنّ الملفّ الواحد قد يخدم
  //    حدثاً يحتاج ثانيتين وآخرَ يحتاج دقيقة — فمدّةُ الملفّ وحدَه لا تكفي.
  durations: jsonb('durations').default({}),
});

// ── Tickets (نظام التذاكر المركزي — مستقل عن الأنشطة) ──

export const tickets = pgTable('tickets', {
  id: serial('id').primaryKey(),
  ticketNumber: varchar('ticket_number', { length: 50 }).notNull().unique(),
  batchName: varchar('batch_name', { length: 100 }),
  ticketType: varchar('ticket_type', { length: 30 }).default('regular'),  // regular | vip | free
  price: numeric('price', { precision: 10, scale: 2 }),
  details: text('details'),                                                // تفاصيل إضافية حرة
  sellerName: varchar('seller_name', { length: 100 }),
  sellerPhone: varchar('seller_phone', { length: 20 }),
  notes: text('notes'),
  // ── حالة الاستخدام ──
  isUsed: boolean('is_used').default(false),
  usedAt: timestamp('used_at'),
  usedByPlayerId: integer('used_by_player_id'),
  usedByName: varchar('used_by_name', { length: 100 }),
  usedByPhone: varchar('used_by_phone', { length: 20 }),
  usedInActivityId: integer('used_in_activity_id'),
  // ── ربط مسبق بنشاط ──
  assignedActivityId: integer('assigned_activity_id'),
  // ── metadata ──
  createdAt: timestamp('created_at').defaultNow().notNull(),
  createdBy: varchar('created_by', { length: 100 }),
  deletedAt: timestamp('deleted_at'),
});

// ── Activity Tickets (قديم — للتوافق فقط) ──

export const activityTickets = pgTable('activity_tickets', {
  id: serial('id').primaryKey(),
  activityId: integer('activity_id').references(() => activities.id, { onDelete: 'cascade' }).notNull(),
  ticketNumber: varchar('ticket_number', { length: 50 }).notNull(),
  isUsed: boolean('is_used').default(false),
  usedByPhone: varchar('used_by_phone', { length: 20 }),
  usedByName: varchar('used_by_name', { length: 100 }),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
});

// ── Progression Config (إعدادات نظام التقدم) ────────

export const progressionConfig = pgTable('progression_config', {
  id: serial('id').primaryKey(),
  key: varchar('key', { length: 50 }).unique().notNull(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ── 📊 تحليلات اللاعبين: كاش المقاييس + إعدادات قواعد الشرائح ──
export const analyticsCache = pgTable('analytics_cache', {
  key: varchar('key', { length: 40 }).primaryKey(),   // 'players'
  payload: jsonb('payload').notNull(),                 // المقاييس المحسوبة لكل اللاعبين
  refreshedAt: timestamp('refreshed_at').defaultNow().notNull(),
});
export const analyticsConfig = pgTable('analytics_config', {
  key: varchar('key', { length: 40 }).primaryKey(),   // 'segments'
  value: jsonb('value').notNull(),                     // قواعد الشرائح القابلة للتخصيص
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ══════════════════════════════════════════════════════
// 📲 WhatsApp — سجلات الإرسال وقوالب الرسائل
// ══════════════════════════════════════════════════════

// ── سجلات الإرسال ────────────────────────────────────
export const whatsappSendLogs = pgTable('whatsapp_send_logs', {
  id: serial('id').primaryKey(),
  activityId: integer('activity_id').references(() => activities.id, { onDelete: 'set null' }),
  messageTemplate: text('message_template').notNull(),
  totalSent: integer('total_sent').default(0),
  totalFailed: integer('total_failed').default(0),
  recipients: jsonb('recipients').notNull(),
  sentBy: varchar('sent_by', { length: 100 }).default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ── قوالب الرسائل ────────────────────────────────────
export const whatsappTemplates = pgTable('whatsapp_templates', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  category: varchar('category', { length: 50 }).default('general'),
  template: text('template').notNull(),
  variables: jsonb('variables').default([]),
  createdBy: varchar('created_by', { length: 100 }).default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ── سجل رسائل تغيير الرتبة ────────────────────────
export const whatsappRankNotifications = pgTable('whatsapp_rank_notifications', {
  id: serial('id').primaryKey(),
  playerId: integer('player_id').references(() => players.id, { onDelete: 'cascade' }).notNull(),
  // 🏙️ ترقيةٌ في الزرقاء غير ترقيةٍ في عمّان — القيدُ يحمل المدينة (الصفوف القديمة → 1)
  cityId: integer('city_id').default(1).notNull(),
  rankTier: varchar('rank_tier', { length: 20 }).notNull(),
  notificationType: varchar('notification_type', { length: 20 }).default('promotion'),
  sentAt: timestamp('sent_at').defaultNow().notNull(),
}, (table) => ({
  uniquePlayerCityRank: unique('uq_wa_rank_player_city_tier').on(table.playerId, table.cityId, table.rankTier),
}));

// ══════════════════════════════════════════════════════
// 💬 WhatsApp Inbox — مركز المحادثات (وارد + صادر + بوت)
// الهاتف يُخزَّن دائماً بالصيغة المحلية الموحّدة 07XXXXXXXX
// (التحويل من/إلى 962... يتم حصراً عبر utils/phone.util.ts)
// ══════════════════════════════════════════════════════

// ── المحادثات: محادثة واحدة لكل رقم ──────────────────
export const waConversations = pgTable('wa_conversations', {
  id: serial('id').primaryKey(),
  // الأردني: 07XXXXXXXX · غير الأردني: الصيغة الدولية كما وصلت (971…, 966…)
  // لا تصادم: المحلي يبدأ بـ0 دائماً والدولي (E.164) لا يبدأ بـ0 أبداً
  phone: varchar('phone', { length: 20 }).notNull().unique(),
  waPhone: varchar('wa_phone', { length: 20 }).notNull(),          // صيغة الإرسال (962… أو الدولية كما هي)
  playerId: integer('player_id').references(() => players.id, { onDelete: 'set null' }),
  displayName: varchar('display_name', { length: 150 }).default(''),   // اسم بروفايل واتساب أو اسم اللاعب
  botEnabled: boolean('bot_enabled').default(true).notNull(),          // إيقاف دائم بزر صريح
  botPausedUntil: timestamp('bot_paused_until'),                       // إيقاف مؤقت (رد بشري → +30 دقيقة)
  lastInboundAt: timestamp('last_inbound_at'),                         // أساس نافذة الـ24 ساعة
  lastMessageAt: timestamp('last_message_at'),
  lastMessagePreview: text('last_message_preview').default(''),
  unreadCount: integer('unread_count').default(0).notNull(),
  unreadWeb: integer('unread_web').default(0).notNull(),            // الجزء من unread_count الذي وصل على رقم الأعمال (ميتا = الفرق)
  needsAttention: boolean('needs_attention').default(false).notNull(), // ⚠️ handoff من البوت — تختفي عند رد الموظف
  // 🎯 مصدر الحملة: تُختم عند إرسال قالب حملة، ليعرف البوت أن المحادثة بدأت من تسويق
  //    (بحث O(1) بلا join مع كل رسالة — تُقرأ في بطاقة العميل)
  campaignId: integer('campaign_id'),
  campaignAt: timestamp('campaign_at'),
  // ⏱️ حالة المتابعة الآليّة: 0 لم تُرسل · 1 الأولى · 2 الثانية (وهي الأخيرة)
  followupStage: integer('followup_stage').default(0),
  followupLastAt: timestamp('followup_last_at'),
  followupStoppedAt: timestamp('followup_stopped_at'),
  followupStopReason: varchar('followup_stop_reason', { length: 40 }).default(''),
  // 🎟️ عروضُ الحجز التي أُعلنت لهذه المحادثة { offerId: ISO } — فرضُ «مرّةً واحدة» بالشيفرة لا بالموجّه
  offersAnnounced: jsonb('offers_announced').default({}),
  // 🔀 القناتان (ميتا + جلسة رقم الأعمال) — wa-transport/
  channel: varchar('channel', { length: 8 }).default('cloud').notNull(),   // قناة آخر وارد = قناة الردّ (لاصقة)
  channelPin: varchar('channel_pin', { length: 8 }),                       // تثبيت يدويّ من الأدمن
  cloudLastInboundAt: timestamp('cloud_last_inbound_at'),                  // نافذة ميتا (قيدٌ تفرضه ميتا)
  webLastInboundAt: timestamp('web_last_inbound_at'),
  webFirstContactAt: timestamp('web_first_contact_at'),                    // للعلم والإحصاء فقط — ليس شرطاً
  webChatId: varchar('web_chat_id', { length: 80 }),                       // 9627…@c.us أو …@lid
  phoneVerified: boolean('phone_verified').default(true).notNull(),        // false ⇒ @lid لم يُحلّ: لا أدوات حسّاسة
  // 👨‍👩‍👦 العيلة (wa-transport/lines.ts): الرقم الأساسيّ للاعب (أوّل رقم أعمالٍ راسله)، وخطّ آخر وارد (الردّ منه)
  primaryLineId: integer('primary_line_id'),
  lastLineId: integer('last_line_id'),
  status: varchar('status', { length: 20 }).default('open').notNull(), // open | closed
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ── الرسائل: كل وارد وصادر ───────────────────────────
export const waMessages = pgTable('wa_messages', {
  id: serial('id').primaryKey(),
  conversationId: integer('conversation_id').references(() => waConversations.id, { onDelete: 'cascade' }).notNull(),
  wamid: varchar('wamid', { length: 255 }).unique(),                   // معرّف Meta أو الجلسة — يمنع التكرار
  channel: varchar('channel', { length: 8 }).default('cloud').notNull(), // cloud | web
  direction: varchar('direction', { length: 3 }).notNull(),            // in | out
  source: varchar('source', { length: 16 }).notNull(),                 // customer | bot | staff | template | system
  msgType: varchar('msg_type', { length: 20 }).default('text').notNull(), // text | interactive | button | image | ...
  body: text('body').default(''),
  payload: jsonb('payload').default({}),                               // الحمولة الخام (وسائط/أزرار/أخطاء)
  status: varchar('status', { length: 16 }).default(''),               // '' | sent | delivered | read | failed
  errorMessage: text('error_message').default(''),
  staffId: integer('staff_id'),                                        // من ردّ (إن كان موظفاً)
  // 👨‍👩‍👦 الخطّ الذي وصلت عليه أو خرجت منه (wa_lines)، ونوع الرسالة («رسائل الخدمات»: res_confirm، reminder، invoice…)
  lineId: integer('line_id'),
  kind: varchar('kind', { length: 24 }).default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),                                  // حذف ناعم من سجلنا (واتساب لا يدعم السحب عبر API)
  deletedBy: varchar('deleted_by', { length: 100 }),
});

// ── قوالب الرسائل المحلية (للبث داخل النافذة المفتوحة — ليست قوالب ميتا) ──
export const waMessageTemplates = pgTable('wa_message_templates', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  body: text('body').notNull(),                                        // يدعم {الاسم} {اسم_اللاعب} {الرتبة} {الفعالية}
  usedCount: integer('used_count').default(0),
  createdBy: varchar('created_by', { length: 100 }).default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ── مرآة قوالب ميتا (استوديو القوالب — الحملات) ──
export const waTemplates = pgTable('wa_templates', {
  id: serial('id').primaryKey(),
  metaId: varchar('meta_id', { length: 40 }).unique(),                 // معرّف القالب عند ميتا
  name: varchar('name', { length: 512 }).notNull(),
  language: varchar('language', { length: 10 }).default('ar').notNull(),
  category: varchar('category', { length: 20 }).default(''),           // MARKETING | UTILITY
  status: varchar('status', { length: 24 }).default(''),               // APPROVED | PENDING | REJECTED | PAUSED …
  components: jsonb('components').default([]),
  rejectedReason: text('rejected_reason').default(''),
  qualityScore: varchar('quality_score', { length: 20 }).default(''),
  createdBy: varchar('created_by', { length: 100 }).default(''),
  lastSyncAt: timestamp('last_sync_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ── الحملات (قوالب معتمدة → شرائح من بياناتنا) ──
export const waCampaigns = pgTable('wa_campaigns', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 150 }).notNull(),
  templateName: varchar('template_name', { length: 512 }).notNull(),
  templateLanguage: varchar('template_language', { length: 10 }).default('ar'),
  varMapping: jsonb('var_mapping').default([]),            // لكل {{n}}: {type:'static'|'field', value}
  segment: jsonb('segment').default({}),                   // تعريف الشريحة وقت الإنشاء
  totalTargets: integer('total_targets').default(0),
  sentCount: integer('sent_count').default(0),
  deliveredCount: integer('delivered_count').default(0),
  readCount: integer('read_count').default(0),
  failedCount: integer('failed_count').default(0),
  skippedCount: integer('skipped_count').default(0),
  repliedCount: integer('replied_count').default(0),
  convertedCount: integer('converted_count').default(0),   // حجوزات خلال 24 ساعة (قرار المالك)
  status: varchar('status', { length: 20 }).default('running'), // running | paused | stopped | done
  createdBy: varchar('created_by', { length: 100 }).default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  finishedAt: timestamp('finished_at'),
});

export const waCampaignRecipients = pgTable('wa_campaign_recipients', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id').references(() => waCampaigns.id, { onDelete: 'cascade' }).notNull(),
  phone: varchar('phone', { length: 20 }).notNull(),
  name: varchar('name', { length: 150 }).default(''),
  playerId: integer('player_id'),
  vars: jsonb('vars').default([]),                         // قيم المتغيرات محلولة وقت الإنشاء
  status: varchar('status', { length: 16 }).default('pending'), // pending | sent | delivered | read | failed | skipped
  wamid: varchar('wamid', { length: 255 }),
  error: text('error').default(''),
  sentAt: timestamp('sent_at'),
  repliedAt: timestamp('replied_at'),
  convertedAt: timestamp('converted_at'),
});

// ── سجل الإرسالات الجماعية (بث النوافذ المفتوحة) ──
export const waBroadcasts = pgTable('wa_broadcasts', {
  id: serial('id').primaryKey(),
  body: text('body').notNull(),
  templateId: integer('template_id'),
  totalTargets: integer('total_targets').default(0),
  sentCount: integer('sent_count').default(0),
  skippedCount: integer('skipped_count').default(0),                   // نافذة أُغلقت/معتذر لحظة الإرسال
  failedCount: integer('failed_count').default(0),
  status: varchar('status', { length: 20 }).default('running'),        // running | done | stopped
  createdBy: varchar('created_by', { length: 100 }).default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  finishedAt: timestamp('finished_at'),
  // 📤 الدفعات من صفحات النظام تعيد استعمال جدول البثّ: inbox | reservations | analytics | explorer
  origin: varchar('origin', { length: 16 }).default('inbox').notNull(),
  lane: varchar('lane', { length: 8 }).default('bulk').notNull(),
  audienceLabel: text('audience_label').default(''),
});

// ── ملاحظات العميل: الذاكرة طويلة المدى للبوت والإدارة ──
export const waCustomerNotes = pgTable('wa_customer_notes', {
  id: serial('id').primaryKey(),
  phone: varchar('phone', { length: 20 }).notNull(),                   // 07XXXXXXXX
  playerId: integer('player_id'),
  note: text('note').notNull(),
  source: varchar('source', { length: 16 }).default('bot').notNull(),  // bot | staff
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ── قائمة إيقاف الرسائل التسويقية ─────────────────────
export const waOptouts = pgTable('wa_optouts', {
  id: serial('id').primaryKey(),
  phone: varchar('phone', { length: 20 }).notNull().unique(),          // 07XXXXXXXX
  reason: varchar('reason', { length: 200 }).default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ── إعدادات البوت الذكي (صف واحد — تُدار من /admin/whatsapp تبويب البوت) ──
export const waBotSettings = pgTable('wa_bot_settings', {
  id: serial('id').primaryKey(),
  enabled: boolean('enabled').default(false).notNull(),                // مفتاح التشغيل العام
  geminiApiKey: text('gemini_api_key').default(''),                    // لا يُعاد للواجهة إلا مقنّعاً
  model: varchar('model', { length: 60 }).default('gemini-2.5-flash').notNull(),
  systemPrompt: text('system_prompt').default('').notNull(),           // شخصية البوت
  knowledgeBase: text('knowledge_base').default('').notNull(),         // قاعدة المعرفة (Markdown)
  contextMessages: integer('context_messages').default(20).notNull(),  // عمق ذاكرة المحادثة
  pauseMinutes: integer('pause_minutes').default(30).notNull(),        // إيقاف البوت بعد رد بشري
  maxToolLoops: integer('max_tool_loops').default(4).notNull(),
  failMessage: text('fail_message').default('').notNull(),             // رسالة الاعتذار عند الخلل
  failHandoff: boolean('fail_handoff').default(true).notNull(),        // تحويل للإدارة عند الفشل
  toolsConfig: jsonb('tools_config').default({}),                      // مفاتيح تفعيل الأدوات
  adminOnlyTools: jsonb('admin_only_tools').default([]),               // 🔒 مفاتيح أدوات متاحة للمحادثات المرتبطة بحساب أدمن فقط
  // ⏱️ متابعة المحادثات الصامتة قبل الحجز — كلّ إعداداتها (التوقيت، الجمهور، نصّ التعليمة)
  followup: jsonb('followup').default({}),
  // ✨ صياغة ردود الموظّفين بصوت الدون — تشغيلها وحارسها وتوقيع التحويل
  restyle: jsonb('restyle').default({}),
  // 🕘 متابعة الوصول في صفحة الحجوزات — مفاتيح البوت، التذكير اللطيف، المتابعة الآليّة، القالب
  arrivalFollowup: jsonb('arrival_followup').default({}),
  // 💵 أسعار جوجل الرسمية للنموذج الحالي ($ لكل مليون توكن) — التكلفة الحقيقية = توكنز فعلية × هذه الأسعار
  priceInputPer1M: decimal('price_input_per_1m', { precision: 10, scale: 4 }).default('0.10'),
  priceOutputPer1M: decimal('price_output_per_1m', { precision: 10, scale: 4 }).default('0.40'),
  // خريطة سعر لكل نموذج {model: {in, out}} — تبديل النماذج لا يكسر حساب التاريخ:
  // كل صف استهلاك يُسعَّر بنموذجه هو، والتبديل يحمّل سعر النموذج الجديد تلقائياً
  modelPrices: jsonb('model_prices').default({}),
  updatedBy: varchar('updated_by', { length: 100 }).default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ── استهلاك Gemini الفعلي — صف لكل ردّ بوت (مجموع نداءات جولة الأدوات) ──
export const waBotUsage = pgTable('wa_bot_usage', {
  id: serial('id').primaryKey(),
  conversationId: integer('conversation_id'),                          // null = ساحة الاختبار
  source: varchar('source', { length: 12 }).default('live').notNull(), // live | playground
  model: varchar('model', { length: 60 }).default(''),
  calls: integer('calls').default(0),                                  // نداءات Gemini بهذا الرد
  promptTokens: integer('prompt_tokens').default(0),
  outputTokens: integer('output_tokens').default(0),                   // candidates + thoughts (ما يُفوتر كإخراج)
  thoughtsTokens: integer('thoughts_tokens').default(0),
  totalTokens: integer('total_tokens').default(0),
  cachedTokens: integer('cached_tokens').default(0),
  // 📈 قياس الجودة (منذ 2026-09-19): زمن الردّ، الأدوات المستدعاة، وأعلام (unknown/handoff/leak/fail/audio)
  replyMs: integer('reply_ms'),
  tools: jsonb('tools').default([]),
  flags: jsonb('flags').default({}),                  // من promptTokens — خُدمت من كاش المزوّد وتُفوتَر بخصم
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ══════════════════════════════════════════════════════
// 📋 Reservations — متابعة الحجوزات (مستقل عن نظام الحجوزات المالي)
// ══════════════════════════════════════════════════════

export const reservations = pgTable('reservations', {
  id: serial('id').primaryKey(),
  activityId: integer('activity_id').references(() => activities.id, { onDelete: 'set null' }),
  contactName: varchar('contact_name', { length: 150 }).notNull(),
  contactMethod: varchar('contact_method', { length: 200 }).default(''),
  phone: varchar('phone', { length: 30 }).default(''),
  peopleCount: integer('people_count').default(1),
  playerId: integer('player_id'),  // 🔗 ربط بحساب لاعب مسجّل (اختياريّ) — يُملأ عند اختيار لاعب أو مطابقة الهاتف
  status: varchar('status', { length: 20 }).default('pending').notNull(), // pending (غير مثبّت) | confirmed (مثبّت). paid_all قديم يُعامَل كمثبّت
  // 📱 اللاعب حجز فعليّاً من التطبيق (وسمٌ دائم — أقوى من تثبيت الواتساب): يُرفع عند حجز التطبيق
  appConfirmed: boolean('app_confirmed').default(false),
  appConfirmedAt: timestamp('app_confirmed_at'),
  attended: boolean('attended'),  // null = لم يُحدد بعد | true = حضر | false = لم يحضر
  // 🪑 طيُّ المجموعة: كم مرافقاً انطوى ومتى (العدد الأصليّ = 1 + هذا الرقم).
  //    عمودٌ رقميّ لا ملاحظة نصّيّة — الملاحظةُ لا تُجمع في تقرير ولا تُحصى.
  companionsCollapsed: integer('companions_collapsed').default(0),
  companionsCollapsedAt: timestamp('companions_collapsed_at'),
  notes: text('notes').default(''),
  createdBy: varchar('created_by', { length: 100 }).default(''),
  // 🔔 تذكير واتساب قبل اللعبة بساعة — موافقة ضمنيّة افتراضيّة (يُرسَل لمن نافذته مفتوحة وقت الإرسال)
  remindOptIn: boolean('remind_opt_in').default(true).notNull(),
  remindSentAt: timestamp('remind_sent_at'),
  // 💬 رسالةُ الواتساب اليدويّة — «موظّفٌ راسل هذا الشخص»، لا يخلط مع remindSentAt
  // (تذكيرُ البوت الآليّ قبل ساعة). التمييزُ مقصود: أحدهما فعلُ إنسانٍ والآخر فعلُ نظام.
  waSentAt: timestamp('wa_sent_at'),
  waSentBy: varchar('wa_sent_by', { length: 100 }).default(''),
  waMessageId: integer('wa_message_id'),                               // 📤 رسالة الحجز المرسلة من النظام ⟵ علامات التسليم
  // 🕘 متابعة الوصول (2026-11-13): موعد الوصول المتوقّع + رسالة «متى توصل؟» + اعتذار العميل.
  //    🔴 أعمدةٌ مستقلّة عن wa_sent_* عمداً: تلك تقود فلتر «لم تُرسل» ومنع تكرار رسالة التثبيت.
  //    🔴 «حضر» لا يكتبه البوت أبداً — البوت يكتب الموعد والاعتذار (بعد زرّ تأكيد) فقط.
  etaAt: timestamp('eta_at'),
  etaSource: varchar('eta_source', { length: 8 }),                     // staff | bot
  etaNote: text('eta_note'),                                           // كلام العميل أو ملاحظة الموظّف
  followupSentAt: timestamp('followup_sent_at'),
  followupMessageId: integer('followup_message_id'),                   // ⟵ wa_messages.id (علامات التسليم)
  declinedAt: timestamp('declined_at'),
  declinedVia: varchar('declined_via', { length: 12 }),                // followup | staff
  // 💸 سعر الدون المبكّر: السعر المقفول لحظة الحجز لأوّل promo_seats مقعداً (والباقي بسعر الفعاليّة)
  unitPrice: decimal('unit_price', { precision: 10, scale: 2 }),
  pricePromoId: integer('price_promo_id'),
  promoSeats: integer('promo_seats'),
  // 🧭 خطّة التوحيد م٢-أ: قناةٌ وفاعلٌ صريحان (يملؤهما مشغّلٌ من «أُنشئ بواسطة» حتّى تكتبهما الخدمة)
  channel: varchar('channel', { length: 12 }),
  actor: varchar('actor', { length: 120 }),
  // ❌ م٣ (ق٩): الإلغاء حالةٌ ظاهرة — يبقى deleted_at كما هو، وهذه تميّز الملغى بسببه عن الإدخال الخاطئ
  cancelledAt: timestamp('cancelled_at'),
  cancelReason: varchar('cancel_reason', { length: 200 }),
  cancelledBy: varchar('cancelled_by', { length: 120 }),
  cancelChannel: varchar('cancel_channel', { length: 12 }),
  // 🪑 م٥ج: الدور (wl_rank_at، وإلّا وقت الإنشاء) والمقعد المعروض بمهلة
  wlRankAt: timestamp('wl_rank_at'),
  wlOfferedAt: timestamp('wl_offered_at'),
  wlOfferUntil: timestamp('wl_offer_until'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
});

// ── 🕘 سجلّ متابعة الوصول: كلّ ما غيّره البوت أو الموظّف على موعد/اعتذار حجز، مع تراجع ──
export const reservationEvents = pgTable('reservation_events', {
  id: serial('id').primaryKey(),
  reservationId: integer('reservation_id').notNull(),
  activityId: integer('activity_id'),
  at: timestamp('at').defaultNow().notNull(),
  actor: varchar('actor', { length: 8 }).notNull(),                    // bot | staff | system
  actorName: varchar('actor_name', { length: 100 }).default(''),
  kind: varchar('kind', { length: 20 }).notNull(),                     // eta_set | eta_cleared | declined | followup_sent | needs_review | late_reminder | undo
  detail: jsonb('detail').default({}),                                 // { before, after, … }
  quote: text('quote'),                                                // نصّ العميل
  undoneAt: timestamp('undone_at'),
});

// ── 📱 إصدار التطبيق الأصليّ (صفّ واحد، id=1) ──
// بوابة التحديث القسريّ: تُضبط من اللوحة لا بإصدار جديد —
// فمن حُجبت نسخته لا يمكن دفع إصلاح إليه عبر التطبيق نفسه.
export const appRelease = pgTable('app_release', {
  id: integer('id').primaryKey(),
  minAndroid: varchar('min_android', { length: 40 }).default('0.0.0'),
  minIos: varchar('min_ios', { length: 40 }).default('0.0.0'),
  latestAndroid: varchar('latest_android', { length: 40 }).default('0.0.0'),
  latestIos: varchar('latest_ios', { length: 40 }).default('0.0.0'),
  androidUrl: varchar('android_url', { length: 300 }).default(''),
  iosUrl: varchar('ios_url', { length: 300 }).default(''),
  message: varchar('message', { length: 500 }).default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ══════════════════════════════════════════════════════
// 📍 سياج الفعاليّة — آخر موقعٍ معروف لكلّ لاعب
// 🔴 صفٌّ واحدٌ لكلّ لاعب يُستبدَل، لا سجلٌّ تاريخيّ: خريطة الليدر تحتاج آخر نقطةٍ
//    فقط، ولا سببَ لبناء أثرٍ زمنيّ لتحرّكات الناس. `capturedAt` هو ما يجعل النقطة
//    مقروءةً بصدق — التطبيق لا يُبلّغ في الخلفيّة، فالنقطة تتجمّد عند إغلاقه.
// ══════════════════════════════════════════════════════
export const playerLastFix = pgTable('player_last_fix', {
  playerId: integer('player_id').primaryKey(),
  latitude: decimal('latitude', { precision: 9, scale: 6 }).notNull(),
  longitude: decimal('longitude', { precision: 9, scale: 6 }).notNull(),
  accuracyM: integer('accuracy_m'),
  isMocked: boolean('is_mocked').default(false),
  source: varchar('source', { length: 10 }).default('web'),   // web | app
  capturedAt: timestamp('captured_at').notNull(),             // زمن القراءة على الجهاز
  updatedAt: timestamp('updated_at').defaultNow().notNull(),  // زمن وصولها للخادم
});

// ══════════════════════════════════════════════════════
// 🗺️ تاريخُ المواقع — صفٌّ لكلّ قراءةٍ تُقبل
// ══════════════════════════════════════════════════════
// بجانب player_last_fix لا بدلاً منه: الأخيرُ مؤشّرٌ سريع لـ«الآن» تقرؤه
// البوّابةُ (احتياطُ العشر دقائق) وخريطةُ الليدر والعرضُ الافتراضيّ للصفحة،
// وتحويلُه إلى تاريخٍ كان سيجعل كلَّ قراءةٍ منها ORDER BY … LIMIT 1.
//
// 🔴 لا يُكتب صفٌّ لكلّ قراءة: القراءاتُ تأتي عند البوّابات (دخول · طلب ·
//    خدمة)، ومن يطلب خمسةَ أصناف في ساعةٍ يترك خمسَ نقاطٍ متطابقة فيصير
//    «التدرّج الزمنيّ» بقعةً واحدة. العتبةُ في geofence.service.ts.
//
// 🔴 يُكنَس بعد ٩٠ يوماً ويُحذف مع الحساب — انظر retention.service.ts
//    و account-deletion.service.ts. تاريخُ مواقعَ يبقى بعد حذف الحساب
//    مخالفةٌ لقانون ٢٤/٢٠٢٣ لا ترتيبٌ مؤجَّل.
// ══════════════════════════════════════════════════════
export const playerFixes = pgTable('player_fixes', {
  id: serial('id').primaryKey(),
  playerId: integer('player_id').notNull(),
  latitude: decimal('latitude', { precision: 9, scale: 6 }).notNull(),
  longitude: decimal('longitude', { precision: 9, scale: 6 }).notNull(),
  accuracyM: integer('accuracy_m'),
  isMocked: boolean('is_mocked').default(false),
  source: varchar('source', { length: 10 }).default('web'),
  capturedAt: timestamp('captured_at').notNull(),            // زمن القراءة على الجهاز
  createdAt: timestamp('created_at').defaultNow().notNull(), // زمن وصولها للخادم
});

// ══════════════════════════════════════════════════════
// 📋 سجلّ فحوصات الحضور — النتيجة لا الإحداثيّات الخام
// يكفي لضبط نصف القطر من بياناتٍ حقيقيّة ولمراجعة نزاعٍ مع لاعب، بلا خريطة تحرّكات.
// ══════════════════════════════════════════════════════
export const presenceChecks = pgTable('presence_checks', {
  id: serial('id').primaryKey(),
  playerId: integer('player_id').notNull(),
  activityId: integer('activity_id'),
  gate: varchar('gate', { length: 12 }).notNull(),      // join | order | service
  result: varchar('result', { length: 24 }).notNull(),  // OK | TOO_FAR | LOCATION_REQUIRED | …
  distanceM: integer('distance_m'),
  accuracyM: integer('accuracy_m'),
  isMocked: boolean('is_mocked').default(false),
  enforced: boolean('enforced').default(true),          // false = وضع القياس (لا منع)
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ══════════════════════════════════════════════════════
// 🎟️ عروض الحجز الجماعيّ — «جيب صحابك» (2026-09-28)
// ══════════════════════════════════════════════════════
// عرضٌ = «كلّ N يدفع منهم K» على فعاليّاتٍ محدَّدة، في نافذة حجز، بمهلةٍ قبل الفعاليّة.
// المجموعةُ = مطالبةٌ بالعرض + هويّةُ كلّ عضو (اسمٌ ورقم يرسلهما صاحب الحجز للدون):
//   • صديقٌ له حساب ⟵ حجزٌ مستقلّ باسمه مربوطٌ بالمجموعة (وسم GROUP_BOOKING_TAG)
//   • صديقٌ جديد ⟵ عضوٌ معلَّق يُربط لحظة حجزه من التطبيق بنفس الرقم
// الحسمُ عند الباب على الحاضرين الدافعين بشروط اللقطة المحفوظة (terms) لا بما في لوحة العروض الآن.
export const bookingOffers = pgTable('booking_offers', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 120 }).notNull(),
  status: varchar('status', { length: 12 }).default('draft').notNull(),   // draft | live | paused (المجدول والمنتهي يُشتقّان من الوقت)
  groupSize: integer('group_size').notNull(),                            // N
  payFor: integer('pay_for').notNull(),                                  // K
  repeat: boolean('repeat').default(true).notNull(),                     // يتكرّر مع كلّ N
  bookFrom: timestamp('book_from').notNull(),                            // نافذةُ الحجز/الترقية
  bookUntil: timestamp('book_until').notNull(),
  leadHours: integer('lead_hours').default(0).notNull(),                 // الحجز قبل الفعاليّة بـX ساعة على الأقلّ
  activityIds: jsonb('activity_ids').default([]).notNull(),
  weekdays: jsonb('weekdays').default([]),                               // ق٢٣: كلّ فعاليّات هذه الأيّام في نافذة الحجز تُضاف تلقائيّاً
  excludeIds: jsonb('exclude_ids').default([]),                          // ق٢٣: مستثناة لا تُضاف
  maxGroups: integer('max_groups').default(0).notNull(),                 // 0 = بلا سقف
  perCustomer: integer('per_customer').default(1).notNull(),
  priorityHours: integer('priority_hours').default(24).notNull(),        // حصّةُ الحاجزين مسبقاً بعد الإبلاغ
  announce: boolean('announce').default(true).notNull(),
  announceText: text('announce_text').default(''),
  notifyExisting: boolean('notify_existing').default(true).notNull(),
  split: boolean('split').default(false).notNull(),                      // 🤝 سعر الاثنين: كلّ واحد يدفع K/N بدل مجّانيٍّ لواحد (pair-price.service)
  notifiedAt: timestamp('notified_at'),
  createdBy: varchar('created_by', { length: 100 }).default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
});

export const bookingGroups = pgTable('booking_groups', {
  id: serial('id').primaryKey(),
  activityId: integer('activity_id').notNull(),
  reservationId: integer('reservation_id'),                 // حجزُ صاحب المجموعة في المتابعة
  ownerPhone: varchar('owner_phone', { length: 20 }).notNull(),
  ownerPlayerId: integer('owner_player_id'),
  ownerName: varchar('owner_name', { length: 150 }).default(''),
  conversationId: integer('conversation_id'),
  offerId: integer('offer_id'),
  terms: jsonb('terms').default({}).notNull(),             // لقطةُ الشروط والسعر لحظة المطالبة
  declaredPeople: integer('declared_people').notNull(),    // حجمُ المجموعة المعلَن (الطيُّ يمحو people_count فيُحفظ هنا)
  promisedFree: integer('promised_free').default(0).notNull(),
  source: varchar('source', { length: 12 }).default('bot').notNull(),   // bot | upgrade | door
  priority: boolean('priority').default(false).notNull(),               // استهلك حصّةً محجوزة للحاجزين مسبقاً
  status: varchar('status', { length: 12 }).default('claimed').notNull(), // claimed | settled | void
  settledFree: integer('settled_free'),
  settledAt: timestamp('settled_at'),
  settledBy: varchar('settled_by', { length: 100 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const bookingGroupMembers = pgTable('booking_group_members', {
  id: serial('id').primaryKey(),
  groupId: integer('group_id').notNull(),
  activityId: integer('activity_id').notNull(),
  name: varchar('name', { length: 100 }).notNull(),         // كما كتبه صاحب المجموعة — لا اسمُ الحساب
  phone: varchar('phone', { length: 20 }),                  // مطبَّع (07XXXXXXXX)؛ يُمحى بالاحتفاظ
  playerId: integer('player_id'),
  bookingId: integer('booking_id'),
  status: varchar('status', { length: 12 }).default('pending').notNull(), // booked | pending | joined | declined | removed
  inviteToken: varchar('invite_token', { length: 48 }),
  acceptedAt: timestamp('accepted_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ══════════════════════════════════════════════════════
// 💸 سعر الدون المبكّر — early-price.service.ts
// ══════════════════════════════════════════════════════
export const earlyPricePromos = pgTable('early_price_promos', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 120 }).notNull(),
  status: varchar('status', { length: 12 }).default('draft').notNull(),   // draft | live | paused
  mode: varchar('mode', { length: 8 }).default('fixed').notNull(),        // fixed = سعرٌ ثابت · off = خصمُ مبلغ
  value: decimal('value', { precision: 10, scale: 2 }).notNull(),
  leadHours: integer('lead_hours').default(24).notNull(),
  actFrom: timestamp('act_from').notNull(),                               // الفترة تحكم موعد الفعاليّة
  actUntil: timestamp('act_until').notNull(),
  scope: varchar('scope', { length: 8 }).default('all').notNull(),        // all | cities | acts
  cityIds: jsonb('city_ids').default([]),
  activityIds: jsonb('activity_ids').default([]),
  excludeIds: jsonb('exclude_ids').default([]),
  announce: boolean('announce').default(true),
  announceText: text('announce_text').default(''),
  activatedAt: timestamp('activated_at'),                                 // أوّل تفعيل — لا غياب يُحكم قبله
  channels: jsonb('channels').default(['bot', 'admin']),                 // ق٣: قنوات العرض من الشاشة
  weekdays: jsonb('weekdays').default([]),                               // ق٢٣: أيّام الأسبوع (فارغة = كلّها)
  createdBy: varchar('created_by', { length: 100 }).default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  deletedAt: timestamp('deleted_at'),
});
export const noShowStrikes = pgTable('no_show_strikes', {
  id: serial('id').primaryKey(),
  playerId: integer('player_id'),
  phone: varchar('phone', { length: 20 }),
  activityId: integer('activity_id'),
  reservationId: integer('reservation_id'),
  kind: varchar('kind', { length: 16 }).default('no_show').notNull(),     // no_show | late_cancel
  status: varchar('status', { length: 12 }).default('active').notNull(),  // active | consumed | waived
  consumedByReservationId: integer('consumed_by_reservation_id'),
  consumedAt: timestamp('consumed_at'),
  waivedBy: varchar('waived_by', { length: 100 }),
  waivedAt: timestamp('waived_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
