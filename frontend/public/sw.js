// ══════════════════════════════════════════════════════
// 📦 Service Worker — Mafia Club PWA + Firebase FCM
// BUILD_HASH يُستبدل تلقائياً عند كل deploy (Dockerfile)
// ══════════════════════════════════════════════════════
const BUILD_HASH = '__BUILD_HASH__';
const CACHE_NAME = `mafia-club-${BUILD_HASH}`;

const PRECACHE_URLS = [
  '/player',
  '/player/profile',
  '/mafia_logo.png',
];

// ══════════════════════════════════════════════════════
// 📬 متابعة الإشعارات (ق٩): الجهاز يردّ «وصل» حين يستلم و«فُتح» حين يُضغط.
//    بلا رمز دخول (العامل لا يملكه): رقم الإشعار وتوقيعه (nid/ack) يأتيان في الحمولة.
//    لا يرمي أبداً ولا يؤخّر العرض — المتابعة تكميليّة.
// ══════════════════════════════════════════════════════
function ackPush(d, ev) {
  try {
    if (!d || !d.nid || !d.ack) return Promise.resolve();
    return fetch('/api/player-notifications/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nid: Number(d.nid), sig: String(d.ack), event: ev, platform: 'web' }),
      keepalive: true,
      credentials: 'omit',
    }).catch(() => {});
  } catch (e) {
    return Promise.resolve();
  }
}

// ══════════════════════════════════════════════════════
// 🔥 Firebase Messaging (للمتصفحات التي تدعم FCM)
// ══════════════════════════════════════════════════════
let firebaseInitialized = false;
try {
  importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js');

  firebase.initializeApp({
    apiKey: 'AIzaSyCPsBtXEVEP0aV2kMfFJJ0za-vbXr891Eo',
    authDomain: 'mafia-b1c74.firebaseapp.com',
    projectId: 'mafia-b1c74',
    storageBucket: 'mafia-b1c74.firebasestorage.app',
    messagingSenderId: '557623626620',
    appId: '1:557623626620:web:6f01e44a6d165008d032f9',
  });

  const messaging = firebase.messaging();

  // ── استقبال رسالة FCM في الخلفية (Chrome/Firefox/Edge) ──
  // data-only message — هذا هو المصدر الوحيد للعرض على المتصفحات الداعمة لـ FCM.
  // مستمع push أدناه يتخطّى العرض عندما يكون Firebase مُهيّأ (لمنع التكرار نهائياً).
  messaging.onBackgroundMessage((payload) => {
    const d = payload.data || {};
    const title = d.title || '🎭 نادي المافيا';
    const body = d.body || '';
    const tag = d.tag || 'default';
    const type = d.type || '';
    const url = d.url || '/player/home';

    // تحديث أي نافذة مفتوحة لإعادة جلب قائمة الإشعارات
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      clients.forEach((c) => c.postMessage({
        type: 'PUSH_RECEIVED',
        payload: { title, body, data: { url, type, ...d } },
      }));
    });

    ackPush(d, 'delivered');
    return self.registration.showNotification(title, {
      body,
      icon: '/mafia_logo.png',
      badge: '/mafia_logo.png',
      ...(d.imageUrl ? { image: d.imageUrl } : {}), // 🖼️ صورة كبيرة (أندرويد/سطح المكتب)
      tag,
      // 💬 tag مخصص (محادثات واتساب): يستبدل الإشعار السابق ويعيد التنبيه بكل تحديث
      ...(d.tag ? { renotify: true } : {}),
      data: { url, type, ...d },
      vibrate: [200, 100, 200],
    });
  });

  firebaseInitialized = true;
  console.log('✅ Firebase Messaging initialized in SW');
} catch (e) {
  // Safari/iOS لا يدعم importScripts لـ Firebase — نتجاهل
  console.log('ℹ️ Firebase not available in SW (expected on Safari/iOS)');
}

// ══════════════════════════════════════════════════════
// 📦 PWA Cache Management
// ══════════════════════════════════════════════════════

// ── Install: تخزين الملفات الأساسية ──
// بعض أجهزة آيفون (نظام قديم أو «وضع القفل» Lockdown Mode) لا تعرّف caches داخل الـSW أصلاً —
// استعماله بلا فحص يرمي ReferenceError فتفشل كلّ صفحة (2026-11-20). بلا كاش ⟵ شبكة فقط.
const HAS_CACHES = typeof caches !== 'undefined';
const cacheMatch = (req) => (HAS_CACHES ? caches.match(req).catch(() => undefined) : Promise.resolve(undefined));
const cachePut = (req, res) => { if (HAS_CACHES) caches.open(CACHE_NAME).then((c) => c.put(req, res)).catch(() => {}); };

self.addEventListener('install', (event) => {
  if (!HAS_CACHES) { self.skipWaiting(); return; }
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log(`📦 PWA: Caching app shell [${BUILD_HASH}]`);
      return cache.addAll(PRECACHE_URLS);
    })
  );
  // فرض التفعيل الفوري بدون انتظار الصفحات القديمة
  self.skipWaiting();
});

// ── Activate: حذف الكاشات القديمة ──
self.addEventListener('activate', (event) => {
  if (!HAS_CACHES) { self.clients.claim(); return; }
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => {
          console.log(`🗑️ PWA: Deleting old cache [${k}]`);
          return caches.delete(k);
        })
      )
    )
  );
  // السيطرة الفورية على كل الصفحات المفتوحة
  self.clients.claim();
});

// ── 🔁 إعادة المحاولة عند انقطاعٍ قصير بين الخادم وCloudflare (2026-11-20) ──
// منذ 2026-11-19 يتبدّل مسار الإنترنت إلى حافّات Cloudflare الأوروبيّة (مرسيليا ⇄ روما)
// فتُقطع وصلات النفق إليها ٣–٢٠ ثانية، وكلُّ طلبٍ يمرّ فيها لحظتها يعود 502.
// الطلبات المأمونة (GET/HEAD) تُعاد هنا بصمت: ثوانٍ من الانتظار بدل صفحة خطأ.
// الكتابة (POST…) لا تُعاد أبداً — قد تكون وصلت الخادم فتُنفَّذ مرّتين.
const RETRY_STATUS = [502, 503, 504, 520, 521, 522, 523, 524, 530];
const RETRY_DELAYS = [700, 1500, 3000, 5000];   // ≈ ١٠ ثوانٍ تغطّي انقطاع النفق المعتاد
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchWithRetry(request) {
  let last = null, lastErr = null;
  for (let i = 0; i <= RETRY_DELAYS.length; i++) {
    try {
      const res = await fetch(request);
      if (!RETRY_STATUS.includes(res.status)) return res;
      last = res;
    } catch (e) {
      // الصفحة ألغت الطلب بنفسها ⟵ لا نعيده
      if (request.signal && request.signal.aborted) throw e;
      // لا إنترنت على الجهاز أصلاً ⟵ الكاش فوراً بلا انتظار
      if (self.navigator && self.navigator.onLine === false) throw e;
      lastErr = e;
    }
    if (i < RETRY_DELAYS.length) await sleep(RETRY_DELAYS[i]);
  }
  if (last) return last;
  throw lastErr;
}

// ── Fetch: Network-first مع fallback للكاش ──
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const safe = request.method === 'GET' || request.method === 'HEAD';

  // API: لا تُخزَّن، لكن قراءاتها تُعاد عند انقطاعٍ قصير (طلبات نفس الموقع فقط)
  if (url.pathname.startsWith('/api/')) {
    if (safe && url.origin === self.location.origin) event.respondWith(fetchWithRetry(request));
    return;
  }

  // لا تخزن Socket.IO (يعيد الاتصال بنفسه) أو uploads
  if (
    url.pathname.startsWith('/socket.io/') ||
    url.pathname.startsWith('/uploads/') ||
    request.method !== 'GET'
  ) {
    return;
  }

  event.respondWith(
    fetchWithRetry(request)
      .then((response) => {
        // ما زال الخطأ بعد المحاولات ⟵ نسخة الكاش أفضل من صفحة 502
        if (RETRY_STATUS.includes(response.status)) {
          return cacheMatch(request).then((cached) => cached || response);
        }
        // خزّن النسخة الجديدة
        if (response.ok) {
          cachePut(request, response.clone());
        }
        return response;
      })
      .catch(() => {
        // إذا ما في إنترنت → ارجع الكاش
        return cacheMatch(request).then((cached) => {
          if (cached) return cached;
          // صفحة offline fallback
          if (request.destination === 'document') {
            return cacheMatch('/player').then((p) => p || new Response('Offline', { status: 503 }));
          }
          return new Response('Offline', { status: 503 });
        });
      })
  );
});

// ══════════════════════════════════════════════════════
// 🔔 Push Notifications (iOS Web Push + Android FCM)
// ══════════════════════════════════════════════════════

// ── تحديد URL التوجيه حسب نوع الإشعار ──
function resolveNotificationUrl(type, data) {
  switch (type) {
    case 'activity_started':
      return data.roomCode
        ? `/player/join?code=${data.roomCode}`
        : '/player/home';
    case 'room_invite':
      return data.url || (data.roomCode
        ? `/player/join?code=${data.roomCode}&invite=1${data.inviterName ? `&by=${encodeURIComponent(data.inviterName)}` : ''}`
        : '/player/home');
    case 'new_activity':
      return data.activityId
        ? `/player/games?activityId=${data.activityId}`
        : '/player/games';
    case 'booking_confirmed':
      return '/player/home';
    case 'game_ended':
      return '/player/home';
    case 'rank_bonus':
    case 'rank_up':
    case 'rank_down':
      return '/player/rank';
    case 'loyalty_stamp': case 'loyalty_reward': case 'loyalty_missed': case 'loyalty_reset': case 'loyalty_expiring':
      return data.url || '/player/loyalty';
    case 'loyalty_reminder':
      return data.url || '/player/games';
    case 'feedback_survey':
      return data.sessionId ? `/player/feedback?sessionId=${data.sessionId}` : '/player/feedback';
    case 'experience_review':
      return data.url || (data.campaignId ? `/player/experience?c=${data.campaignId}` : '/player/experience');
    case 'order_status':
      return data.url || '/player/order';
    case 'new_order':
      return data.url || '/venue/orders';
    case 'custom':
      return data.url || '/player/home';
    default:
      return data.url || '/player/home';
  }
}

// ── استقبال Push عندما التطبيق مغلق/background (Web Push API — Safari/iOS) ──
self.addEventListener('push', (event) => {
  if (!event.data) return;

  // على المتصفحات الداعمة لـ FCM (Android/Chrome/Firefox) يتولّى onBackgroundMessage
  // العرض. هنا نعالج فقط Web Push الخام (iOS/Safari) حيث Firebase غير مُهيّأ.
  // → مصدر عرض واحد لكل بيئة = بلا تكرار وبلا اعتماد على توقيت هشّ.
  if (firebaseInitialized) {
    return;
  }

  let payload;
  try {
    payload = event.data.json();
  } catch {
    payload = { notification: { title: 'نادي المافيا', body: event.data.text() } };
  }

  const notification = payload.notification || {};
  const fcmData = payload.data || {};

  const title = notification.title || fcmData.title || '🎭 نادي المافيا';
  const body = notification.body || fcmData.body || '';
  const type = fcmData.type || notification.tag || '';
  const url = resolveNotificationUrl(type, fcmData);
  const tag = fcmData.tag || `${type || 'default'}-${Date.now()}`;

  event.waitUntil(Promise.all([ackPush(fcmData, 'delivered'),
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      // إرسال postMessage لتحديث الواجهة إذا التطبيق مفتوح
      const focusedClient = clients.find((c) => c.focused);
      if (focusedClient) {
        focusedClient.postMessage({
          type: 'PUSH_RECEIVED',
          payload: { title, body, data: { url, type, ...fcmData } },
        });
      }

      return self.registration.showNotification(title, {
        body,
        icon: '/mafia_logo.png',
        badge: '/mafia_logo.png',
        ...(fcmData.imageUrl ? { image: fcmData.imageUrl } : {}), // 🖼️ صورة كبيرة (المتصفحات الداعمة)
        tag,
        // 💬 tag مخصص (مثل محادثات واتساب) = إشعار مجمّع يستبدل السابق — renotify يعيد التنبيه
        ...(fcmData.tag ? { renotify: true } : {}),
        data: { url, type, ...fcmData },
        vibrate: [200, 100, 200],
      });
    })
  ]));
});

// ── فتح التطبيق + التوجيه الدقيق عند الضغط على الإشعار ──
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const data = event.notification.data || {};
  const url = data.url || resolveNotificationUrl(data.type, data) || '/player/home';

  // 🔗 رابط خارجيّ (http لأصلٍ مختلف): افتحه بنافذة/تبويب جديد بدل إخراج التطبيق من مكانه
  const isExternal = /^https?:\/\//i.test(url) && !url.startsWith(self.location.origin);

  event.waitUntil((async () => {
    await ackPush(data, 'opened');
    if (isExternal) {
      return self.clients.openWindow(url);
    }
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

    // التطبيق مفتوح بالفعل → وجّه ثم ركّز (داخل التطبيق — يعمل بدقّة)
    for (const client of clients) {
      if (client.url.includes(self.location.origin)) {
        try { await client.navigate(url); } catch (e) {}
        return client.focus();
      }
    }

    // فتح بارد (التطبيق مغلق): نخزّن الوجهة كاحتياط لأن iOS قد يفتح start_url
    // متجاهلاً الرابط العميق — يقرأها التطبيق عند الإقلاع ويوجّه إليها بدقّة.
    try {
      const cache = await caches.open('mafia-auth');
      await cache.put('/__pending_nav', new Response(url));
    } catch (e) {}
    return self.clients.openWindow(url);
  })());
});

// ══════════════════════════════════════════════════════
// 🔁 تجديد اشتراك Web Push (iOS) + إعادة تسجيله في السيرفر
// ══════════════════════════════════════════════════════

const AUTH_CACHE = 'mafia-auth';
const AUTH_KEY = '/__player_token';
const DEVICE_KEY = '/__device_id';

// تحويل VAPID key (Base64URL) إلى Uint8Array
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

// تخزين/قراءة توكن اللاعب (يبقى متاحاً للـ SW حتى بعد إعادة تشغيله)
async function storePlayerToken(token) {
  try {
    const cache = await caches.open(AUTH_CACHE);
    await cache.put(AUTH_KEY, new Response(token));
  } catch (e) { /* تجاهل */ }
}
async function getPlayerToken() {
  try {
    const cache = await caches.open(AUTH_CACHE);
    const res = await cache.match(AUTH_KEY);
    if (res) return await res.text();
  } catch (e) { /* تجاهل */ }
  return null;
}
async function storeDeviceId(id) {
  try {
    const cache = await caches.open(AUTH_CACHE);
    await cache.put(DEVICE_KEY, new Response(id));
  } catch (e) { /* تجاهل */ }
}
async function getDeviceId() {
  try {
    const cache = await caches.open(AUTH_CACHE);
    const res = await cache.match(DEVICE_KEY);
    if (res) return await res.text();
  } catch (e) { /* تجاهل */ }
  return '';
}

// استقبال توكن اللاعب + معرّف الجهاز من التطبيق لتخزينهما (لإعادة التسجيل لاحقاً)
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SET_AUTH_TOKEN' && data.token) {
    event.waitUntil(Promise.all([
      storePlayerToken(data.token),
      data.deviceId ? storeDeviceId(data.deviceId) : Promise.resolve(),
    ]));
  }
});

// عند تدوير الاشتراك (شائع على iOS): أنشئ اشتراكاً جديداً بنفس مفتاح السيرفر وأعد تسجيله
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      // جلب نفس المفتاح العام الذي يوقّع به السيرفر (لتفادي عدم التطابق)
      let appServerKey;
      try {
        const vpRes = await fetch('/api/push/vapid-public-key');
        const { publicKey } = await vpRes.json();
        if (publicKey) appServerKey = urlBase64ToUint8Array(publicKey);
      } catch (e) { /* fallback أدناه */ }

      const subscription = await self.registration.pushManager.subscribe(
        appServerKey
          ? { userVisibleOnly: true, applicationServerKey: appServerKey }
          : (event.oldSubscription && event.oldSubscription.options) || { userVisibleOnly: true }
      );

      const token = await getPlayerToken();
      const deviceId = await getDeviceId();
      if (token && subscription) {
        await fetch('/api/player-notifications/register-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
          body: JSON.stringify({
            token: 'WEBPUSH::' + JSON.stringify(subscription.toJSON()),
            deviceId: deviceId, // نفس معرّف الجهاز الثابت لإزالة التكرار حسب الجهاز
            deviceInfo: (self.navigator && self.navigator.userAgent ? self.navigator.userAgent.slice(0, 150) : 'sw-resubscribe'),
          }),
        });
        console.log('🔄 Push subscription renewed and re-registered with server');
      } else {
        console.log('🔄 Push subscription renewed (no stored auth token — skipped server re-register)');
      }
    } catch (err) {
      console.error('❌ Failed to renew push subscription:', err);
    }
  })());
});
