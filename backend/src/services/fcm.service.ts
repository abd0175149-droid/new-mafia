// ══════════════════════════════════════════════════════
// 🔔 خدمة Firebase Cloud Messaging — FCM Service
// إرسال Push Notifications للاعبين والموظفين
// ══════════════════════════════════════════════════════

import { eq, and, inArray, sql, like, isNull, desc } from 'drizzle-orm';
import { getDB } from '../config/db.js';
import { env } from '../config/env.js';
import { getMessaging } from '../config/firebase.js';
import { playerFcmTokens, staffFcmTokens, playerNotifications } from '../schemas/notification.schema.js';
import { notifications, staff } from '../schemas/admin.schema.js';
import { players } from '../schemas/player.schema.js';
import type { BatchOpts } from './push-receipts.service.js';

// ── Web Push لدعم Safari/iOS (lazy init) ──
// المفاتيح من مصدر واحد ثابت (config/vapid.ts) لضمان تطابقها مع ما يشترك به العميل
// وعدٌ واحد: الإرسال المتوازي قد يطلبه عشرون معاً قبل أن تكتمل التهيئة — كلّهم ينتظرونها
let webpushReady: Promise<any> | null = null;

function getWebPush(): Promise<any> {
  if (!webpushReady) webpushReady = (async () => {
    try {
      const { initWebPush } = await import('../config/vapid.js');
      const m = await initWebPush();
      if (m) console.log('✅ web-push initialized with stable VAPID keys');
      return m || null;
    } catch (err: any) {
      console.warn('⚠️ web-push module not available:', err.message);
      return null;
    }
  })();
  return webpushReady;
}

// ── إرسال عبر Web Push API (Safari/iOS) ──
async function sendWebPush(subscriptionJson: string, title: string, body: string, type: string, data: Record<string, any> = {}): Promise<{ ok: boolean; gone: boolean }> {
  const wp = await getWebPush();
  if (!wp) return { ok: false, gone: false };
  try {
    const subscription = JSON.parse(subscriptionJson);
    await wp.sendNotification(subscription, JSON.stringify({
      data: { title, body, type, url: data.url || '/player/home', ...data },
    }), { TTL: 86400, urgency: 'high' });
    return { ok: true, gone: false };
  } catch (err: any) {
    // 🔴 كان كلُّ خطأٍ يحذف الاشتراك — حمولةٌ كبيرة (413) أو عطلٌ مؤقّت كان يمحو جهاز آيفون
    //    إلى الأبد. وحده 404/410 يعني أنّ الاشتراك انتهى فعلاً.
    const code = Number(err?.statusCode || 0);
    console.error(`❌ WebPush send error (${code || '-'}):`, err.message);
    return { ok: false, gone: code === 404 || code === 410 };
  }
}

// ══════════════════════════════════════════════════════
// ✂️ حدودُ ما يُدفع للجهاز — الصندوقُ داخل التطبيق يحفظ النصَّ كاملاً
// ══════════════════════════════════════════════════════
// FCM وAPNs والويب ~٤ ك.ب لكلّ رسالة، والعربيّة ~٢ بايت للحرف، والنصّ يُرسل مرّتين
// (data وكتلة المنصّة). فوق ذلك تُرفض الرسالة — وكان رفضُ الويب يحذف الاشتراك.
const PUSH_TITLE_MAX = 120;
const PUSH_BODY_MAX = 400;
const DB_TITLE_MAX = 200;   // player_notifications.title VARCHAR(200) — أطول منه كان يُسقط الإدراج والإرسال كلَّه
const FCM_BATCH = 500;      // حدّ sendEachForMulticast — فوقه يُرمى خطأٌ فلا يصل أيُّ جهاز
const WEBPUSH_PARALLEL = 20; // اشتراكات الويب/آيفون تُرسَل عشرين معاً
function clip(s: string, max: number): string {
  const t = String(s || '').trim();
  return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + '…';
}

// ── فصل tokens: FCM عادي vs WebPush ──
function splitTokens(allTokens: { token: string }[]): { fcmTokens: string[]; webpushSubs: { token: string; sub: string }[] } {
  const fcmTokens: string[] = [];
  const webpushSubs: { token: string; sub: string }[] = [];

  for (const t of allTokens) {
    if (t.token.startsWith('WEBPUSH::')) {
      webpushSubs.push({ token: t.token, sub: t.token.slice(9) }); // إزالة "WEBPUSH::"
    } else {
      fcmTokens.push(t.token);
    }
  }
  return { fcmTokens, webpushSubs };
}

// ── بناء payload متوافق مع iOS Safari + Android + Desktop ──
// ⚠️ iOS يتطلب notification في المستوى الأعلى لإيقاظ الجهاز
//    لمنع التكرار: SW يتحقق من tag ويمنع العرض المتكرر
function buildFCMPayload(
  tokens: string[],
  title: string,
  body: string,
  type: string,
  data: Record<string, any> = {},
) {
  const stringifiedData = Object.fromEntries(
    Object.entries(data).map(([k, v]) => [k, String(v)])
  );
  const link = data.url || '/player/home';

  // 🖼️ صورة الإشعار: تُرفع بمسارٍ نسبيّ (/uploads/…) لكنّ FCM يجلبها من **خارج**
  //    خادمنا، فالمسار النسبيّ لا معنى له عنده — يتجاهله بصمت فلا تظهر الصورة.
  //    نحوّله لمطلقٍ بـPUBLIC_URL؛ وإن لم يُضبط لا نُرسل الحقل أصلاً بدل إرسال
  //    قيمةٍ مكسورة (إشعارٌ بلا صورة أفضل من إشعارٍ يفشل جلبها).
  const rawImage = String(data.imageUrl || '').trim();
  const imageUrl = !rawImage ? ''
    : /^https?:\/\//i.test(rawImage) ? rawImage
    : env.PUBLIC_URL ? `${env.PUBLIC_URL}${rawImage.startsWith('/') ? '' : '/'}${rawImage}`
    : '';
  // tag ثابت لكل نوع — يمنع تكرار نفس الإشعار
  const notifTag = `${type || 'default'}-${Date.now()}`;

  return {
    tokens,
    // ⚠️ لا نرسل notification في المستوى الأعلى — لمنع المتصفح من عرض إشعار تلقائي
    // العرض يتم فقط من sw.js (مصدر واحد = بلا تكرار)
    data: { type, title, body, tag: notifTag, url: link, ...stringifiedData },

    // ── WebPush (Chrome, Firefox, Safari iOS PWA) ──
    webpush: {
      headers: {
        Urgency: 'high',
        TTL: '86400',
      },
      // لا نرسل notification هنا أيضاً — sw.js يتولى العرض
      data: { type, title, body, tag: notifTag, url: link, ...stringifiedData },
      fcmOptions: { link },
    },

    // ── Android الأصليّ (تطبيق Flutter) ──
    // 🔴 بدون هذه الكتلة لا يظهر أيّ إشعار على تطبيق أندرويد إطلاقاً:
    //    الرسالة data-only عمداً (الويب يعرضها من sw.js)، وiOS يعرضها
    //    النظام من `aps.alert` — أمّا أندرويد الأصليّ فكان بلا عارض:
    //    النظام لا يعرض data-only في الخلفية، ومعالج الخلفية في التطبيق
    //    لا يعرض، وعارض الواجهة يقرأ `message.notification` الفارغة.
    //    هذه الكتلة تخصّ **قناة أندرويد وحدها** — متصفّحات كروم (حتى على
    //    أندرويد) تستلم عبر قناة `webpush` أعلاه، فلا تكرار على الويب.
    //    في خلفية التطبيق يعرضها النظام بنفسه، وفي واجهته تصل
    //    `message.notification` معبّأةً فيعرضها العارض المحليّ القائم.
    android: {
      priority: 'high' as const,
      collapseKey: type || 'default',
      notification: {
        title,
        body,
        // القناة التي ينشئها التطبيق عند التهيئة — إشعارٌ بلا قناة
        // على أندرويد 8+ يسقط في قناة fallback عامّة بإعدادات مبهمة.
        channelId: 'mafia_default',
        sound: 'default',
        // نفس دلالة apns-collapse-id: إشعارات النوع الواحد تتبادل المكان.
        tag: type || 'default',
        // 🖼️ الصورة: أندرويد يعرضها تلقائياً بنمط BigPicture حين يصل هذا الحقل
        //    (يجلبها النظام بنفسه). كانت الصورة تُرسل في `data` وحدها فلا يراها
        //    النظام إطلاقاً — وهذا سبب اختفائها في نسخة أندرويد.
        ...(imageUrl ? { imageUrl } : {}),
      },
    },

    // ── APNs (iOS Native + Safari) ──
    apns: {
      headers: {
        'apns-priority': '10',
        'apns-push-type': 'alert',
        'apns-collapse-id': type || 'default', // منع تكرار نفس النوع
      },
      payload: {
        aps: {
          alert: { title, body },
          badge: 1,
          sound: 'default',
          'mutable-content': 1,
          'content-available': 1,
        },
      },
    },
  };
}

// ── تسجيل FCM Token ─────────────────────────────────
// deviceId: معرّف جهاز ثابت وفريد لكل تثبيت (من localStorage في الواجهة) — مصدر الحقيقة
//           لإزالة التكرار حسب الجهاز الفعلي. deviceInfo: User-Agent (للعرض فقط).
export async function registerPlayerToken(
  playerId: number,
  token: string,
  deviceInfo: string = '',
  deviceId: string = '',
  platform: string = 'web',
) {
  const db = getDB();
  if (!db) return;

  // نخزّن المعرّف الثابت مع الـ UA: "<deviceId>|<UA>" لإتاحة الإزالة بالبادئة بلا تعديل المخطّط.
  const storedInfo = (deviceId ? `${deviceId}|${deviceInfo}` : deviceInfo).slice(0, 200);

  try {
    // نُسلسل التسجيل لكل لاعب عبر قفل استشاري داخل معاملة، لمنع السباق الذي يُنشئ توكنات مكررة.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${playerId})`);

      // ① إزالة هذا التوكن من أي ارتباط سابق (الجهاز انتقل لحساب آخر / إعادة تسجيل).
      await tx.delete(playerFcmTokens).where(eq(playerFcmTokens.fcmToken, token));

      if (deviceId) {
        // ② الإزالة حسب الجهاز الفعلي (معرّف ثابت) عبر كل اللاعبين:
        //    - نفس اللاعب نفس الجهاز → لا تكرار.
        //    - هاتف مشترك بين لاعبين → يُزال توكن اللاعب السابق ويُربط بالأخير.
        //    - أجهزة مختلفة (UA متطابق) → معرّفات مختلفة → تبقى كلها (تعدّد الأجهزة سليم).
        await tx.delete(playerFcmTokens).where(like(playerFcmTokens.deviceInfo, `${deviceId}|%`));
      } else if (deviceInfo) {
        // توافق خلفي (طلبات قديمة بلا معرّف جهاز): إزالة حسب (اللاعب + UA).
        await tx.delete(playerFcmTokens).where(
          and(eq(playerFcmTokens.playerId, playerId), eq(playerFcmTokens.deviceInfo, deviceInfo))
        );
      }

      await tx.insert(playerFcmTokens).values({
        playerId,
        fcmToken: token,
        deviceInfo: storedInfo,
        // قائمة مغلقة: أي قيمة أخرى تعود web — لا نخزّن ما يرسله عميل كما هو.
        platform: ['android', 'ios'].includes(platform) ? platform : 'web',
        isActive: true,
      } as any);
    });
    console.log(`📱 FCM token registered for player #${playerId} (${platform}, device=${deviceId || 'UA-fallback'})`);
  } catch (err: any) {
    console.error('❌ registerPlayerToken:', err.message);
  }
}

export async function registerStaffToken(staffId: number, token: string, deviceInfo: string = '') {
  const db = getDB();
  if (!db) return;

  try {
    await db.delete(staffFcmTokens).where(eq(staffFcmTokens.fcmToken, token));
    await db.insert(staffFcmTokens).values({
      staffId,
      fcmToken: token,
      deviceInfo,
      isActive: true,
    } as any);
    console.log(`📱 FCM token registered for staff #${staffId}`);
  } catch (err: any) {
    console.error('❌ registerStaffToken:', err.message);
  }
}

// ── إرسال Push للاعب واحد ────────────────────────────
export async function sendPushToPlayer(
  playerId: number,
  title: string,
  body: string,
  type: string,
  data: Record<string, any> = {},
) {
  const db = getDB();
  if (!db) return { id: null, delivered: false };
  // ✂️ نفسُ حدود sendPushToPlayers: الصندوق كاملاً، والجهاز مقصوصاً
  title = clip(title, DB_TITLE_MAX);
  const pushTitle = clip(title, PUSH_TITLE_MAX);
  const pushBody = clip(body, PUSH_BODY_MAX);

  // حفظ الإشعار في قاعدة البيانات والتقاط معرف السجل
  const [insertedNotif] = await db.insert(playerNotifications).values({
    playerId, title, body, type, data,
    isPushSent: false,
  } as any).returning({ id: playerNotifications.id });

  // ملاحظة: يُحدَّث التطبيق لحظياً عبر رسالة SW (PUSH_RECEIVED) + onMessage (FCM) + polling.
  // أُزيل بثّ io.emit('notification:new') العام لأنه لم يكن مُستهلَكاً في الواجهة وكان
  // يسرّب محتوى الإشعار لكل المتصلين. للبثّ اللحظي مستقبلاً استخدم غرفة اللاعب: io.to(`player:${id}`).

  // إرسال Push
  const tokens = await db.select({ token: playerFcmTokens.fcmToken })
    .from(playerFcmTokens)
    .where(and(eq(playerFcmTokens.playerId, playerId), eq(playerFcmTokens.isActive, true)));

  if (tokens.length === 0) return { id: insertedNotif?.id ?? null, delivered: false };

  const { fcmTokens, webpushSubs } = splitTokens(tokens);
  let isDelivered = false;
  // 📬 متابعة الإشعارات (ق٩): رقم الإشعار وتوقيعه للجهاز وحده — يردّ بهما «وصل» و«فُتح»
  const { ackFields, recordSent, dropUnsent } = await import('./push-receipts.service.js');
  const pushData = { ...data, ...ackFields(insertedNotif?.id) };
  // الإيصال قبل الإرسال — ردّ «وصل» قد يسبق نهاية الإرسال (انظر sendPushToPlayers)
  if (insertedNotif?.id) {
    try { await recordSent(db, insertedNotif.id, playerId, type, typeof data?.kind === 'string' ? data.kind : ''); }
    catch (e: any) { console.warn('⚠️ push receipt:', e?.message); }
  }

  // إرسال عبر FCM (Chrome/Firefox/Edge)
  if (fcmTokens.length > 0) {
    const messaging = getMessaging();
    if (messaging) {
      try {
        const response = await messaging.sendEachForMulticast(
          buildFCMPayload(fcmTokens, pushTitle, pushBody, type, pushData)
        );
        if (response.successCount > 0) {
          isDelivered = true;
        }
        response.responses.forEach((r, i) => {
          if (!r.success && r.error?.code === 'messaging/registration-token-not-registered') {
            db.delete(playerFcmTokens).where(eq(playerFcmTokens.fcmToken, fcmTokens[i])).catch(() => {});
          }
        });
        console.log(`🔔 FCM push to player #${playerId}: ${response.successCount}/${fcmTokens.length}`);
      } catch (err: any) {
        console.error(`❌ FCM push to player #${playerId}:`, err.message);
      }
    }
  }

  // إرسال عبر Web Push API (Safari/iOS)
  for (const wp of webpushSubs) {
    const r = await sendWebPush(wp.sub, pushTitle, pushBody, type, pushData);
    if (r.ok) {
      isDelivered = true;
      console.log(`🍎 WebPush sent to player #${playerId}`);
    } else if (r.gone) {
      // إزالة الاشتراك المنتهي وحده (404/410)
      db.delete(playerFcmTokens).where(eq(playerFcmTokens.fcmToken, wp.token)).catch(() => {});
    }
  }

  // تحديث حالة الإرسال في قاعدة البيانات عند النجاح الفعلي
  if (isDelivered && insertedNotif?.id) {
    await db.update(playerNotifications)
      .set({ isPushSent: true } as any)
      .where(eq(playerNotifications.id, insertedNotif.id));
    console.log(`✅ Push notification #${insertedNotif.id} status updated to isPushSent=true`);
  } else if (insertedNotif?.id) {
    // لم يقبله المزوّد لأيّ جهاز ⟵ لم يُرسَل، فلا إيصال
    dropUnsent(db, [insertedNotif.id]).catch((e: any) => console.warn('⚠️ push receipt:', e?.message));
  }
  // 👨‍👩‍👦 بديل واتساب (العيلة) يحتاج أن يعرف: هل وصل، وأيّ إشعارٍ هو (متابعة الإشعارات ق٩)
  return { id: insertedNotif?.id ?? null, delivered: isDelivered };
}

// ── إرسال Push لمجموعة لاعبين ────────────────────────
export async function sendPushToPlayers(
  playerIds: number[],
  title: string,
  body: string,
  type: string,
  data: Record<string, any> = {},
  opts: BatchOpts = {},
): Promise<{ batchId: number | null; sent: number } | void> {
  const db = getDB();
  playerIds = Array.from(new Set(playerIds.map(Number).filter(n => Number.isInteger(n) && n > 0)));
  if (!db || playerIds.length === 0) return;
  // ✂️ الصندوق: العنوانُ في حدود عموده والنصُّ كاملاً · الجهاز: مقصوصان (انظر PUSH_*_MAX)
  const fullBody = body;
  title = clip(title, DB_TITLE_MAX);
  const pushTitle = clip(title, PUSH_TITLE_MAX);
  const pushBody = clip(fullBody, PUSH_BODY_MAX);
  body = fullBody;

  // حفظ إشعار لكل لاعب والتقاط المعرفات.
  // 📌 دمج بالوسم (قرار المالك — إشعارات محادثات الواتساب): وجود data.tag يعني
  // «إشعار واحد حي لكل وسم»: إن وُجد صف غير مقروء بنفس الوسم يُحدَّث بمكانه
  // (آخر رسالة + العدد بالعنوان + يصعد لأعلى القائمة) بدل إغراق الصندوق بصف
  // لكل رسالة — وبعد فتحه (يُحذف عند القراءة) تبدأ الرسائل الجديدة دورة بصف جديد.
  const collapseTag = data && typeof (data as any).tag === 'string' && (data as any).tag ? String((data as any).tag) : '';
  let insertedRows: Array<{ id: number; playerId: number | null }>;
  if (collapseTag) {
    insertedRows = [];
    for (const pid of playerIds) {
      const [existing] = await db
        .select({ id: playerNotifications.id })
        .from(playerNotifications)
        .where(and(
          eq(playerNotifications.playerId, pid),
          eq(playerNotifications.isRead, false),
          sql`${playerNotifications.data}->>'tag' = ${collapseTag}`,
        ))
        .orderBy(desc(playerNotifications.id))
        .limit(1);
      if (existing) {
        await db.update(playerNotifications)
          .set({ title, body, type, data, isPushSent: false, createdAt: new Date() } as any)
          .where(eq(playerNotifications.id, existing.id));
        insertedRows.push({ id: existing.id, playerId: pid });
      } else {
        const [row] = await db.insert(playerNotifications)
          .values({ playerId: pid, title, body, type, data, isPushSent: false } as any)
          .returning({ id: playerNotifications.id, playerId: playerNotifications.playerId });
        insertedRows.push(row);
      }
    }
  } else {
    insertedRows = await db.insert(playerNotifications).values(
      playerIds.map(pid => ({ playerId: pid, title, body, type, data, isPushSent: false }))
    ).returning({ id: playerNotifications.id, playerId: playerNotifications.playerId });
  }

  // ملاحظة: أُزيل بثّ io.emit('notification:new') العام (غير مُستهلَك في الواجهة + يسرّب
  // محتوى الإشعار لكل المتصلين). التحديث اللحظي يتم عبر SW (PUSH_RECEIVED) + onMessage + polling.

  // 📣 متابعة الإرسال الجماعيّ: صفّ الإرسالة، ولكلّ لاعب رقم إشعاره وتوقيعه في حمولته وحده
  const { ackFields, startBatch, recordSentMany, dropUnsent, finishBatch } = await import('./push-receipts.service.js');
  const nidOf = new Map<number, number>();
  for (const r of insertedRows) if (r.playerId && !nidOf.has(r.playerId)) nidOf.set(r.playerId, r.id);
  const dataFor = (pid: number | null) => ({ ...data, ...ackFields(pid ? nidOf.get(pid) : null) });
  // إشعارٌ تلقائيٌّ للاعبٍ واحد ليس «إرسالة»، ولا المدموجُ بالوسم (تنبيه محادثة واتساب لثلاثةٍ من الإدارة
  // كان يفتح صفّاً مع كلّ رسالة فيُغرق القائمة): إيصاله يُحفظ ويُحسب في نوعه، بلا صفّ إرسالة
  const batchId = opts.source === 'admin' || (playerIds.length > 1 && !collapseTag)
    ? await startBatch(db, { type, title, body, recipients: playerIds.length, ...opts })
    : null;

  // جلب tokens مع معرّف اللاعب — لتتبّع النجاح الفعلي لكل لاعب
  const tokenRows = await db.select({ playerId: playerFcmTokens.playerId, token: playerFcmTokens.fcmToken })
    .from(playerFcmTokens)
    .where(and(inArray(playerFcmTokens.playerId, playerIds), eq(playerFcmTokens.isActive, true)));

  if (tokenRows.length === 0) { await finishBatch(db, batchId, { withDevice: 0, sent: 0 }); return { batchId, sent: 0 }; }

  // فصل FCM عن WebPush مع الاحتفاظ بمعرّف اللاعب لكل توكن
  const fcmRows = tokenRows.filter(r => !r.token.startsWith('WEBPUSH::'));
  const webpushRows = tokenRows.filter(r => r.token.startsWith('WEBPUSH::'));

  const successfulPlayerIds = new Set<number>();
  const kind = typeof data?.kind === 'string' ? data.kind : '';
  const devicePlayers = Array.from(new Set(tokenRows.map(r => r.playerId).filter((p): p is number => !!p && nidOf.has(p))));

  // 📬 الإيصال قبل الإرسال: الهاتف يردّ «وصل» خلال ثوانٍ، وإرسالةٌ لألف لاعب تطول —
  //    لو كُتب بعدها لضاع كلّ ردٍّ وصل أثناءها (أوّل إرسالةٍ للكلّ: ٣ من ٦١١)
  try {
    await recordSentMany(db, devicePlayers.map(pid => ({ nid: nidOf.get(pid)!, playerId: pid })), type, kind, batchId);
  } catch (e: any) { console.warn('⚠️ push receipts (batch):', e?.message); }

  // FCM (Android/Chrome/Edge/Firefox)
  if (fcmRows.length > 0) {
    const messaging = getMessaging();
    if (messaging) {
      // 🔴 دفعاتٌ من ٥٠٠: نداءٌ واحدٌ بأكثر منها يُرمى فلا يصل أيُّ جهاز أندرويد/كروم
      // رسالةٌ لكلّ جهاز (sendEach) بدل حمولةٍ واحدة للكلّ: كلّ لاعب يحمل رقم إشعاره، فيردّ «وصل» و«فُتح» عنه وحده
      let delivered = 0;
      for (let off = 0; off < fcmRows.length; off += FCM_BATCH) {
        const batch = fcmRows.slice(off, off + FCM_BATCH);
        try {
          const response = await messaging.sendEach(batch.map(r => {
            const { tokens: _t, ...msg } = buildFCMPayload([], pushTitle, pushBody, type, dataFor(r.playerId));
            return { ...msg, token: r.token };
          }));
          delivered += response.successCount;
          response.responses.forEach((r, i) => {
            const row = batch[i];
            if (r.success) {
              if (row.playerId) successfulPlayerIds.add(row.playerId);
            } else if (r.error?.code === 'messaging/registration-token-not-registered') {
              db.delete(playerFcmTokens).where(eq(playerFcmTokens.fcmToken, row.token)).catch(() => {});
            }
          });
        } catch (err: any) {
          console.error(`❌ FCM push to players (batch ${off / FCM_BATCH + 1}):`, err.message);
        }
      }
      console.log(`🔔 FCM push to ${playerIds.length} players: ${delivered}/${fcmRows.length} devices`);
    }
  }

  // WebPush (Safari/iOS)
  // ⚡ عشرون اشتراكاً معاً: واحداً واحداً كانت ٥٠٠ اشتراكٍ تأخذ دقيقةً ونصفاً، فيصل آخرهم متأخّراً
  let wpSuccessCount = 0;
  let wpNext = 0;
  const wpWorker = async () => {
    while (wpNext < webpushRows.length) {
      const wp = webpushRows[wpNext++];
      const r = await sendWebPush(wp.token.slice(9), pushTitle, pushBody, type, dataFor(wp.playerId)); // إزالة "WEBPUSH::"
      if (r.ok) {
        wpSuccessCount++;
        if (wp.playerId) successfulPlayerIds.add(wp.playerId);
      } else if (r.gone) {
        db.delete(playerFcmTokens).where(eq(playerFcmTokens.fcmToken, wp.token)).catch(() => {});
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(WEBPUSH_PARALLEL, webpushRows.length) }, wpWorker));
  if (webpushRows.length > 0) {
    console.log(`🍎 WebPush sent: ${wpSuccessCount}/${webpushRows.length}`);
  }

  // تحديث isPushSent فقط للاعبين الذين نجح الإرسال إليهم فعلياً
  if (successfulPlayerIds.size > 0 && insertedRows.length > 0) {
    const successfulRowIds = insertedRows
      .filter(row => row.playerId && successfulPlayerIds.has(row.playerId))
      .map(row => row.id);
    
    if (successfulRowIds.length > 0) {
      await db.update(playerNotifications)
        .set({ isPushSent: true } as any)
        .where(inArray(playerNotifications.id, successfulRowIds));
      console.log(`✅ Updated isPushSent=true for ${successfulRowIds.length} notification rows`);
    }
  }

  // 📬 من لم يقبله المزوّد لأيٍّ من أجهزته يُرفع إيصاله — الإيصال لمن أُرسل له فعلاً، والإرسالة تُغلق بأعدادها
  try {
    await dropUnsent(db, devicePlayers.filter(pid => !successfulPlayerIds.has(pid)).map(pid => nidOf.get(pid)!));
  } catch (e: any) { console.warn('⚠️ push receipts (unsent):', e?.message); }
  const withDevice = new Set(tokenRows.map(r => r.playerId).filter(Boolean)).size;
  await finishBatch(db, batchId, { withDevice, sent: successfulPlayerIds.size });
  return { batchId, sent: successfulPlayerIds.size };
}

// ── إرسال Push لكل اللاعبين ──────────────────────────
// 🔴 كان يشمل المحذوفين والمجهَّلين — حسابٌ معطَّل لا يُرسَل إليه خبرُ فعاليّة.
export async function sendPushToAllPlayers(title: string, body: string, type: string, data: Record<string, any> = {}, opts: BatchOpts = {}) {
  const db = getDB();
  if (!db) return;

  const allPlayers = await db.select({ id: players.id }).from(players)
    .where(and(isNull(players.deletedAt), isNull(players.anonymizedAt)));
  const ids = allPlayers.map(p => p.id);
  if (ids.length === 0) return;

  return sendPushToPlayers(ids, title, body, type, data, { target: 'كلّ اللاعبين', ...opts });
}

// ── 🏙️ إرسال Push للاعبي مدينة ──────────────────────
// المستهدفون = مدينتُهم الأساسيّة هي هذه المدينة ∪ لهم صفُّ إحصاءاتٍ فيها هذا الموسم ∪ حجزوا فعاليّةً في أماكنها.
// (قرار ٤ — فعاليّةٌ جديدة تصل من يعنيه أمرُها؛ إطلاقُ مدينةٍ جديدة يستعمل «الكلّ» صراحةً.)
export async function sendPushToCityPlayers(cityId: number, title: string, body: string, type: string, data: Record<string, any> = {}, opts: BatchOpts = {}) {
  const db = getDB();
  if (!db || !cityId) return;
  const res: any = await db.execute(sql`
    SELECT DISTINCT p.id FROM players p
    WHERE p.deleted_at IS NULL AND p.anonymized_at IS NULL AND (
      p.home_city_id = ${cityId}
      OR EXISTS (SELECT 1 FROM player_season_stats pss WHERE pss.player_id = p.id AND pss.city_id = ${cityId} AND COALESCE(pss.total_matches,0) > 0)
      OR EXISTS (SELECT 1 FROM bookings b JOIN activities a ON a.id = b.activity_id JOIN locations l ON l.id = a.location_id
                 WHERE b.player_id = p.id AND b.deleted_at IS NULL AND l.city_id = ${cityId})
      OR EXISTS (SELECT 1 FROM reservations r JOIN activities a ON a.id = r.activity_id JOIN locations l ON l.id = a.location_id
                 WHERE r.player_id = p.id AND r.deleted_at IS NULL AND l.city_id = ${cityId})
    )`);
  const ids = (res?.rows ?? res ?? []).map((r: any) => Number(r.id)).filter((n: number) => n > 0);
  console.log(`🏙️ City push → city #${cityId}: ${ids.length} recipients`);
  if (ids.length === 0) return;
  let cityName = '';
  try { cityName = String(((await db.execute(sql`SELECT name FROM cities WHERE id = ${cityId}`)) as any)?.rows?.[0]?.name || ''); } catch { /* الاسم للعرض فقط */ }
  return sendPushToPlayers(ids, title, body, type, { ...data, cityId: String(cityId) }, { target: cityName ? `مدينة ${cityName}` : `مدينة #${cityId}`, ...opts });
}

// ══════════════════════════════════════════════════════
// 👔 إشعارات الموظفين
// ══════════════════════════════════════════════════════

// ── إرسال Push لموظف واحد ────────────────────────────
export async function sendPushToStaff(
  staffId: number,
  title: string,
  body: string,
  type: string,
  data: Record<string, any> = {},
) {
  const db = getDB();
  if (!db) return;

  // حفظ في جدول notifications الموجود (للعرض الداخلي)
  await db.insert(notifications).values({
    userId: staffId,
    title,
    message: body,
    type: type as any,
    targetId: data.targetId || null,
  } as any).catch(() => {
    // نوع الإشعار قد لا يكون في الـ enum — نتجاهل
  });


  // إرسال Push
  // 🔴 لا خروج مبكّراً عند غياب FCM: مفاتيح VAPID مستقلّة عنه، والخروج هنا كان
  //    يُسقط اشتراكات WEBPUSH (آيفون الموظّفين) كلّها إذا تعطّل Firebase وحده —
  //    بعكس مسار اللاعب الذي يحرس فرع FCM فقط
  const messaging = getMessaging();

  // 📱 أحدث أجهزته فقط: هاتفٌ واحد تراكم عليه ٢٨٥ اشتراكاً (يُسجَّل جديدٌ مع كلّ تثبيت)،
  //    والإرسال لها كلّها كان يعلّق طلب الإشعار دقائق. لا يُحذف شيء — يُختار الأحدث وقت الإرسال.
  const allTokens = await db.select({ token: staffFcmTokens.fcmToken, createdAt: staffFcmTokens.createdAt })
    .from(staffFcmTokens)
    .where(and(eq(staffFcmTokens.staffId, staffId), eq(staffFcmTokens.isActive, true)));
  const { latestDevices } = await import('./push-send-guard.js');
  const tokens = latestDevices(allTokens);

  if (tokens.length === 0) {
    // 🔇 حسابٌ بلا جهازٍ مسجَّل — كان يخرج بصمتٍ تامّ فيظنّ المكان أنّ الإشعارات
    //    تعمل وهي معطّلة. السجلّ هنا هو ما يكشف طلباتٍ تضيع بلا أثر.
    console.warn(`🔕 لا أجهزة مسجّلة للموظّف #${staffId} — لم يُرسَل إشعار «${title}»`);
    return;
  }

  // 🍎 نفس تقسيم مسار اللاعب: توكن يبدأ بـ WEBPUSH:: هو اشتراك Safari/iOS
  //    لا توكن FCM. تمريره لـFCM كما كان يفشل دائماً — وهو سبب صمت الآيفون.
  const { fcmTokens, webpushSubs } = splitTokens(tokens);
  const staffData = { ...data, url: data.url || '/admin' };
  let ok = 0;

  if (fcmTokens.length > 0 && messaging) {
    try {
      const response = await messaging.sendEachForMulticast(
        buildFCMPayload(fcmTokens, clip(title, PUSH_TITLE_MAX), clip(body, PUSH_BODY_MAX), type, staffData)
      );
      ok += response.successCount;
      response.responses.forEach((r, i) => {
        if (!r.success && r.error?.code === 'messaging/registration-token-not-registered') {
          db.delete(staffFcmTokens).where(eq(staffFcmTokens.fcmToken, fcmTokens[i])).catch(() => {});
        }
      });
    } catch (err: any) {
      console.error(`❌ FCM push to staff #${staffId}:`, err.message);
    }
  }

  for (const wp of webpushSubs) {
    const r = await sendWebPush(wp.sub, clip(title, PUSH_TITLE_MAX), clip(body, PUSH_BODY_MAX), type, staffData);
    if (r.ok) {
      ok++;
    } else if (r.gone) {
      // اشتراكٌ منتهٍ (المستخدم أزال التطبيق أو أوقف الإذن) — يُنظَّف
      db.delete(staffFcmTokens).where(eq(staffFcmTokens.fcmToken, wp.token)).catch(() => {});
    }
  }

  console.log(`🔔 Push to staff #${staffId}: ${ok}/${tokens.length} (fcm ${fcmTokens.length} · webpush ${webpushSubs.length}${allTokens.length > tokens.length ? ` · من ${allTokens.length} مسجّلة` : ''})`);
}

// ── إرسال Push حسب الصلاحية ──────────────────────────
export async function sendPushToStaffByPermission(
  permission: string,
  title: string,
  body: string,
  type: string,
  data: Record<string, any> = {},
  excludeStaffId?: number,
) {
  const db = getDB();
  if (!db) return;

  // جلب كل الموظفين
  const allStaff = await db.select({
    id: staff.id,
    role: staff.role,
    permissions: staff.permissions,
  }).from(staff);

  const targetIds = allStaff
    .filter(s => {
      if (excludeStaffId && s.id === excludeStaffId) return false;
      if (s.role === 'admin') return true;
      const perms = (s.permissions as string[]) || [];
      return perms.includes(permission);
    })
    .map(s => s.id);

  for (const sid of targetIds) {
    await sendPushToStaff(sid, title, body, type, data);
  }
}

// ── 🏪 إرسال Push لحسابات مكان محدّد (حسب الصلاحيّة) ──
// لا يشمل الأدمن — إشعارات المكان تخصّ حساباته المرتبطة فقط.
// 🔊 تعيد عدد الحسابات التي تملك جهازاً مسجَّلاً فعلاً — صفرٌ يعني أنّ
//    الإشعار ضاع في الفراغ ويستحقّ تصعيداً لا صمتاً.
export async function sendPushToLocationStaff(
  locationId: number,
  permission: string,
  title: string,
  body: string,
  type: string,
  data: Record<string, any> = {},
): Promise<number> {
  const db = getDB();
  if (!db) return 0;

  const rows = await db.select({ id: staff.id, permissions: staff.permissions })
    .from(staff)
    .where(and(
      eq(staff.locationId, locationId),
      eq(staff.role, 'location_owner' as any),
      eq(staff.isActive, true),
      isNull(staff.deletedAt),
    ));

  const eligible = rows.filter(s => ((s.permissions as string[]) || []).includes(permission));
  const withDevices = eligible.length > 0
    ? await db.select({ staffId: staffFcmTokens.staffId })
        .from(staffFcmTokens)
        .where(and(
          inArray(staffFcmTokens.staffId, eligible.map(s => s.id)),
          eq(staffFcmTokens.isActive, true),
        ))
    : [];
  const reachable = new Set(withDevices.map(t => t.staffId));

  for (const s of eligible) {
    await sendPushToStaff(s.id, title, body, type, data);
  }
  return reachable.size;
}

// ── إرسال Push لكل الأدمنز ───────────────────────────
export async function sendPushToAdmins(
  title: string,
  body: string,
  type: string,
  data: Record<string, any> = {},
  excludeStaffId?: number,
) {
  const db = getDB();
  if (!db) return;

  const admins = await db.select({ id: staff.id }).from(staff).where(eq(staff.role, 'admin'));
  for (const admin of admins) {
    if (excludeStaffId && admin.id === excludeStaffId) continue;
    await sendPushToStaff(admin.id, title, body, type, data);
  }
}
