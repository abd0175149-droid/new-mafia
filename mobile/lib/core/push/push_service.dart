import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:path_provider/path_provider.dart';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:app_settings/app_settings.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../models/notification.dart';
import '../notifications/inbox_service.dart';

import '../api/api_client.dart';
import '../storage/session_store.dart';

// ══════════════════════════════════════════════════════
// 🔔 الإشعارات
// ══════════════════════════════════════════════════════
// السبب الأول لبناء تطبيق أصليّ: إشعارات الـPWA على iOS كانت تتطلّب
// تثبيت التطبيق وبوابة حجب وحيلة في service worker، وتسقط باستمرار.

/// معالج الخلفية — **يجب أن يكون دالّة عليا** (top-level) وموسوماً
/// بـ@pragma، وإلا حذفه tree-shaking في نسخة release ووصل الإشعار
/// بلا معالجة وأنت لا تعرف لماذا.
@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage message) async {
  await Firebase.initializeApp();
  debugPrint('🔔 إشعار في الخلفية: ${message.messageId}');
  // 📬 ق٩: وصل الجهاز والتطبيق في الخلفيّة — لا ApiClient هنا (عزلةٌ منفصلة)،
  //    فالعنوان محفوظٌ مسبقاً، والردّ بلا جلسة (رقم الإشعار وتوقيعه يكفيان).
  await PushService.postAck(null, message.data, 'delivered');
}

/// حالة الإذن كما تحتاجها بوابة الإشعارات.
///
/// `unsupported` تقع على أندرويد بلا خدمات Google حين تفشل تهيئة FCM
/// نهائياً — لا تقع على iOS أبداً (APNs مدمج).
enum PushPermission { granted, prompt, denied, unsupported }

class PushService {
  PushService._();
  static final PushService instance = PushService._();

  // ⚠️ كسول عمداً — لا `final _fcm = FirebaseMessaging.instance`.
  //    حقل نهائيّ يُقيَّم لحظة إنشاء الوحدة المفردة، أي عند أوّل لمسة
  //    لـ`PushService.instance` في bootstrap — وهي تسبق
  //    `Firebase.initializeApp()`، فترمي [core/no-app] ويسقط الإقلاع
  //    قبل أن يبدأ التطبيق. الجالب يؤجّل الحلّ إلى ما بعد التهيئة.
  FirebaseMessaging get _fcm => FirebaseMessaging.instance;
  final _local = FlutterLocalNotificationsPlugin();

  // ── 📬 متابعة الإشعارات (ق٩) ─────────────────────────
  static const _kAckBase = 'push_ack_base';

  /// «وصل» أو «فُتح» — صامتٌ دائماً: المتابعة لا تُسقط إشعاراً ولا تؤخّره.
  static Future<void> postAck(String? base, Map<String, dynamic> data, String event) async {
    final nid = int.tryParse('${data['nid'] ?? ''}');
    final sig = '${data['ack'] ?? ''}';
    if (nid == null || sig.isEmpty) return;
    try {
      var b = base ?? '';
      if (b.isEmpty) b = (await SharedPreferences.getInstance()).getString(_kAckBase) ?? '';
      if (b.isEmpty) return;
      await Dio(BaseOptions(
        connectTimeout: const Duration(seconds: 6),
        receiveTimeout: const Duration(seconds: 6),
      )).post('$b/api/player-notifications/ack', data: {
        'nid': nid,
        'sig': sig,
        'event': event,
        'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
      });
    } catch (_) { /* تكميليّ */ }
  }

  void _ack(Map<String, dynamic> data, String event) {
    final b = ApiClient.instance.baseUrl;
    unawaited(postAck(b.isEmpty ? null : b, data, event));
  }

  /// إشعارات عرضناها نحن (التطبيق مفتوح): رقمها المحليّ ← حمولتها، لردّ «فُتح» عند الضغط
  final Map<int, Map<String, dynamic>> _localAcks = {};

  /// آخر مسار طُلب فتحه من إشعار — تستهلكه طبقة التوجيه.
  final ValueNotifier<String?> pendingRoute = ValueNotifier<String?>(null);

  String? _token;
  String? get token => _token;
  bool _ready = false;

  /// قناة أندرويد — تُنشأ مرّة. بلا قناة لا يظهر إشعار على API 26+
  /// إطلاقاً، ويُبتلع بصمت.
  static const _channel = AndroidNotificationChannel(
    'mafia_default',
    'إشعارات نادي المافيا',
    description: 'الحجوزات والألعاب والتنبيهات',
    importance: Importance.high,
  );

  Future<void> init() async {
    if (_ready) return;
    try {
      await Firebase.initializeApp();

      await _local.initialize(
        const InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
          iOS: DarwinInitializationSettings(
            requestAlertPermission: false, // نطلبها بأنفسنا أدناه
            requestBadgePermission: false,
            requestSoundPermission: false,
          ),
        ),
        onDidReceiveNotificationResponse: (r) {
          final d = r.id == null ? null : _localAcks.remove(r.id);
          if (d != null) _ack(d, 'opened');
          _routeFromPayload(r.payload);
        },
      );

      await _local
          .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()
          ?.createNotificationChannel(_channel);

      FirebaseMessaging.onBackgroundMessage(firebaseBackgroundHandler);

      // 🔴 مستمع التدوير يُثبَّت في التهيئة لا داخل `requestPermissionAndRegister`.
      //    جوجل تدوّر التوكن من حين لآخر، وتثبيتُه في مسار طلب الإذن يعني
      //    أنه لا يعمل إلّا في الجلسة التي مُنح فيها الإذن أوّل مرّة — وفي
      //    كلّ جلسةٍ بعدها يمرّ التدوير بلا تسجيل فتتوقّف الإشعارات صامتاً.
      _fcm.onTokenRefresh.listen((t) {
        _token = t;
        _sendToken(t);
      });

      // تحصينٌ لقرار 91 §4.6: النظام لا يعرض شيئاً في foreground على iOS.
      // هذه هي القيم الافتراضية، لكن تثبيتها صراحةً يمنع تغيّرها بترقية
      // حزمة من أن يُعيد البانر المكرَّر صامتاً.
      if (defaultTargetPlatform == TargetPlatform.iOS) {
        await _fcm.setForegroundNotificationPresentationOptions(
          alert: false,
          badge: false,
          sound: false,
        );
      }

      // إشعار وصل والتطبيق مفتوح: أندرويد لا يعرضه تلقائياً، فنعرضه محلياً.
      // عنوان الخادم لمعالج الخلفية (عزلةٌ بلا ApiClient) — يُحفظ كلّما عُرف
      final base = ApiClient.instance.baseUrl;
      if (base.isNotEmpty) {
        unawaited(SharedPreferences.getInstance().then((p) => p.setString(_kAckBase, base)));
      }

      FirebaseMessaging.onMessage.listen((m) {
        _ack(m.data, 'delivered');
        _showForeground(m);
        // الرسالة نفسها ليست مصدر الصندوق — الخادم هو. المحتوى هنا
        // مجرّد محفّز لإعادة الجلب (نفس منطق الويب).
        unawaited(InboxService.instance.refresh());
      });

      // نقرة على إشعار والتطبيق في الخلفية
      FirebaseMessaging.onMessageOpenedApp.listen((m) {
        _ack(m.data, 'opened');
        _routeFromData(m.data);
      });

      // نقرة أقلعت التطبيق من الصفر — تُقرأ مرّة
      final initial = await _fcm.getInitialMessage();
      if (initial != null) {
        _ack(initial.data, 'opened');
        _routeFromData(initial.data);
      }

      _ready = true;
    } catch (e) {
      // بلا إشعارات يبقى التطبيق صالحاً للاستعمال بالكامل
      debugPrint('⚠️ تعذّرت تهيئة الإشعارات: $e');
    }
  }

  static const _kAsked = 'push_permission_asked';

  /// حالة الإذن الآن — تُقرأ من النظام لا من علم محليّ، فالمستخدم قد
  /// يغيّرها من الإعدادات ونحن في الخلفية.
  ///
  /// 🔴 على أندرويد لا يوجد «لم يُسأل بعد»: قبل الطلب وبعد الرفض كلاهما
  ///    `denied`. فالاعتماد على النظام وحده يعرض شاشة «الإشعارات محظورة
  ///    بالخطأ» لمن لم يُسأل قطّ — رأيتها كذلك على الجهاز، وهي تتّهم
  ///    المستخدم بفعل لم يفعله وتطلب منه إصلاحاً في الإعدادات بلا سبب.
  ///
  ///    فنحفظ بأنفسنا أننا سألنا. لم نسأل ⇒ prompt مهما قال النظام.
  ///    (iOS يميّز notDetermined فعلاً، والعلم لا يضرّه.)
  /// إذنٌ مرفوض على أندرويد ١٣+ **لا يُطلب ثانيةً** — النظام يردّ فوراً
  /// بالرفض بلا حوار. الطريق الوحيد إعدادات التطبيق.
  Future<void> openSettings() async {
    try {
      await AppSettings.openAppSettings(type: AppSettingsType.notification);
    } catch (_) {
      // بعض المصنّعين لا يملك شاشة إشعارات مستقلّة — نفتح صفحة التطبيق
      try { await AppSettings.openAppSettings(); } catch (_) {}
    }
  }

  Future<PushPermission> permission() async {
    if (!_ready) await init();
    if (!_ready) return PushPermission.unsupported; // فشلت التهيئة نهائياً
    try {
      final s = await _fcm.getNotificationSettings();
      switch (s.authorizationStatus) {
        case AuthorizationStatus.authorized:
        case AuthorizationStatus.provisional:
          return PushPermission.granted;
        case AuthorizationStatus.denied:
          final prefs = await SharedPreferences.getInstance();
          return prefs.getBool(_kAsked) == true
              ? PushPermission.denied
              : PushPermission.prompt;
        default:
          return PushPermission.prompt;
      }
    } catch (_) {
      return PushPermission.unsupported;
    }
  }

  /// يفتح إعدادات إشعارات التطبيق في النظام — لمن رفض الإذن نهائياً.
  ///
  /// 🔴 المسار يختلف بالمنصّة. النسخة الأولى كانت تستخرج تطبيق أندرويد من
  ///    flutter_local_notifications وحده، وعلى iOS تُرجع الدالّةُ null
  ///    **بصمت** فلا يحدث شيء. والبوابة حاجبة: أي أن مستخدم iOS الذي رفض
  ///    الإذن كان يُحبَس في شاشةٍ زرُّها الوحيد ميت، بلا مخرج ولا رسالة.
  ///    (الملفّ 94 — F1.)
  Future<void> openSystemSettings() async {
    if (defaultTargetPlatform == TargetPlatform.iOS) {
      // نفس مسار `openSettings()` المستعمل في صندوق الوارد.
      await openSettings();
      return;
    }
    try {
      await _local
          .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()
          ?.requestNotificationsPermission();
    } catch (e) {
      debugPrint('⚠️ تعذّر فتح الإعدادات: $e');
    }
  }

  /// يُطلب الإذن **بعد** الدخول لا عند أوّل إقلاع: طلبٌ قبل أن يفهم
  /// اللاعب لماذا يُرفض غالباً، ورفضُ أندرويد ١٣ نهائيّ لا يُعاد طلبه.
  Future<bool> requestPermissionAndRegister() async {
    if (!_ready) await init();
    try {
      // يُوسم أوّلاً: الرفض يجب أن يُسجَّل كما يُسجَّل القبول، وإلا بقيت
      // البوابة تعرض «اطلب الإذن» إلى الأبد لمن رفض.
      (await SharedPreferences.getInstance()).setBool(_kAsked, true);
      final s = await _fcm.requestPermission(alert: true, badge: true, sound: true);
      final granted = s.authorizationStatus == AuthorizationStatus.authorized ||
          s.authorizationStatus == AuthorizationStatus.provisional;
      if (!granted) {
        debugPrint('🔕 رُفض إذن الإشعارات');
        return false;
      }
      await registerToken();
      return true;
    } catch (e) {
      debugPrint('⚠️ إذن الإشعارات: $e');
      return false;
    }
  }

  /// 🔴 تسجيلٌ صامت عند كلّ جلسةٍ مصادَقة إن كان الإذن ممنوحاً سلفاً.
  ///
  /// بدونه: من أقلع بإذنٍ ممنوح لا تُعرض له البوّابة (فـ`gatePassed` صحيحة)
  /// ولا يُستدعى `registerToken` من أيّ مسار — فيبقى التوكن مربوطاً بالحساب
  /// **السابق** على الجهاز نفسه، وتصل إشعارات حسابٍ خرج منه إلى من دخل بعده.
  /// نظير أثر `auto-register` في الويب الذي يعيد الربط عند كلّ تحميل جلسة.
  ///
  /// صامتٌ عمداً: لا يطلب إذناً ولا يعرض شيئاً — يُستدعى بعد حسم الجلسة.
  Future<void> registerIfAlreadyGranted() async {
    if (!SessionStore.instance.isLoggedIn) return;
    try {
      if (!_ready) await init();
      final s = await _fcm.getNotificationSettings();
      final granted =
          s.authorizationStatus == AuthorizationStatus.authorized ||
              s.authorizationStatus == AuthorizationStatus.provisional;
      if (!granted) return;
      await registerToken();
    } catch (e) {
      // فشل التسجيل لا يعطّل الإقلاع — الإشعارات ميزةٌ لا شرط تشغيل.
      debugPrint('⚠️ تسجيل التوكن التلقائيّ: $e');
    }
  }

  // ══════════════════════════════════════════════════════
  // 📣 ORDER-3 — بانر المقدّمة الداخليّ (iOS)
  // ══════════════════════════════════════════════════════
  /// آخر إشعارٍ وصل والتطبيقُ مفتوح. الغلاف يرصده ويعرضه ثمّ يصفّره.
  final inAppAlert = ValueNotifier<InAppAlert?>(null);

  /// وجهة الإشعار من حمولته — نفس المنطق الذي يستعمله مسار النقر.
  String? _routeOf(Map<String, dynamic> data) {
    final r = (data['route'] ?? data['url'] ?? data['path'])?.toString();
    return (r == null || r.trim().isEmpty) ? null : r.trim();
  }

  Future<void> registerToken() async {
    try {
      final t = await _fcm.getToken();
      if (t == null || t.isEmpty) return;
      _token = t;
      await _sendToken(t);
    } catch (e) {
      debugPrint('⚠️ تعذّر جلب توكن الإشعارات: $e');
    }
  }

  Future<void> _sendToken(String token) async {
    if (!SessionStore.instance.isLoggedIn) return;
    final base = ApiClient.instance.baseUrl;
    if (base.isNotEmpty) {
      unawaited(SharedPreferences.getInstance().then((p) => p.setString(_kAckBase, base)));
    }
    try {
      await ApiClient.instance.post('/api/player-notifications/register-token', body: {
        'token': token,
        'deviceInfo': await SessionStore.instance.deviceLabel(),
        'deviceId': await SessionStore.instance.deviceId(),
        // 📱 المنصّة — العمود الذي أُضيف للخادم في 1 أغسطس. بدونه لا
        //    يمكن تمييز من انتقل إلى التطبيق عمّن بقي على الـPWA.
        'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
      });
      debugPrint('📱 سُجّل توكن الإشعارات (${token.substring(0, 12)}…)');
    } catch (e) {
      debugPrint('⚠️ تعذّر تسجيل التوكن: $e');
    }
  }

  Future<void> _showForeground(RemoteMessage m) async {
    // 🔴 iOS: لا إشعار **نظام** — قرارٌ مقفول في 91 §4.6 و06 §6.3 تفادياً
    //    للتكرار. لكنّ التعليق السابق قال «النظام يعرضه بنفسه» وهو غير
    //    دقيق: نحن نُعطّله صراحةً بـ
    //    `setForegroundNotificationPresentationOptions(alert:false,…)`،
    //    فالنتيجة أن لاعب iOS **لا يرى شيئاً** — يتحدّث عدّاد الجرس فقط،
    //    وقد يفوته إشعارٌ حسّاسٌ زمنياً (بدء نشاط، حالة طلب) وهو يتصفّح.
    //
    // ✅ ORDER-3: بانرٌ **داخل التطبيق** لا إشعار نظام — يسدّ الفجوة بلا
    //    نقض القرار: لا تكرار، ولا يخرج من التطبيق، ويُنقر فينقل لوجهته.
    if (defaultTargetPlatform == TargetPlatform.iOS) {
      final n = m.notification;
      if (n != null) {
        inAppAlert.value = InAppAlert(
          title: n.title ?? 'نادي المافيا',
          body: n.body ?? '',
          route: _routeOf(m.data),
        );
      }
      return;
    }

    final n = m.notification;
    if (n == null) return;

    // 🖼️ صورة الإشعار: النظام يعرضها وحده حين يصل الإشعار والتطبيقُ في الخلفيّة،
    //    أمّا هنا (التطبيق مفتوح) فنحن من نرسم الإشعار — و`flutter_local_notifications`
    //    لا يجلب رابطاً، يقرأ **ملفّاً** فقط. فننزّلها لملفٍّ مؤقّت ثمّ نعرضها بنمط
    //    BigPicture. الفشل لا يُسقط الإشعار: يُعرض نصّاً كما كان.
    final imageUrl = n.android?.imageUrl ?? (m.data['imageUrl'] as String?) ?? '';
    BigPictureStyleInformation? style;
    if (imageUrl.startsWith('http')) {
      try {
        final res = await Dio().get<List<int>>(
          imageUrl,
          options: Options(
            responseType: ResponseType.bytes,
            receiveTimeout: const Duration(seconds: 8),
            sendTimeout: const Duration(seconds: 8),
          ),
        );
        final bytes = res.data;
        if (res.statusCode == 200 && bytes != null && bytes.isNotEmpty) {
          final dir = await getTemporaryDirectory();
          final f = File('${dir.path}/notif_${m.hashCode}.jpg');
          await f.writeAsBytes(bytes);
          style = BigPictureStyleInformation(
            FilePathAndroidBitmap(f.path),
            contentTitle: n.title,
            summaryText: n.body,
            hideExpandedLargeIcon: true,
          );
        }
      } catch (_) { /* بلا صورة — النصّ يكفي */ }
    }

    if (m.data['nid'] != null) _localAcks[m.hashCode] = Map<String, dynamic>.from(m.data);
    await _local.show(
      m.hashCode,
      n.title,
      n.body,
      NotificationDetails(
        android: AndroidNotificationDetails(
          _channel.id, _channel.name,
          channelDescription: _channel.description,
          importance: Importance.high,
          priority: Priority.high,
          // شارة أحادية اللون + لون التمييز — أيقونة ملوّنة تظهر مربّعاً
          // أبيض على أندرويد ٨ فأحدث. (كانت `@mipmap/ic_launcher` الملوّنة،
          // فتختلف عن إشعارات الخلفيّة التي يرسمها النظام بأيقونة المانيفست.)
          icon: '@drawable/ic_stat_mafia',
          styleInformation: style,
        ),
        iOS: const DarwinNotificationDetails(presentAlert: true, presentBadge: true, presentSound: true),
      ),
      payload: m.data['route'] as String? ?? m.data['url'] as String?,
    );
  }

  /// 🔴 `data.url` يتغلّب على الجدول (قاعدة `notificationclick` المنقولة)،
  ///    ثم يُحلّ النوع عبر **نفس** المحلّل الذي يقرأه صندوق الوارد. كان
  ///    في الويب محلّلان — واحد هنا وآخر في الصندوق — فالإشعار نفسه ينقل
  ///    حين يصل من النظام ولا ينقل حين يُفتح من القائمة.
  void _routeFromData(Map<String, dynamic> data) {
    final explicit = (data['route'] ?? data['url'])?.toString().trim();
    if (explicit != null && explicit.isNotEmpty) {
      _routeFromPayload(explicit);
      return;
    }
    _routeFromPayload(resolveNotificationUrl(
        (data['type'] ?? '').toString(), Map<String, dynamic>.from(data)));
  }

  void _routeFromPayload(String? route) {
    if (route == null || route.isEmpty) return;
    debugPrint('🧭 إشعار يطلب: $route');
    pendingRoute.value = route;
  }

  /// يُستدعى عند الخروج — وإلا استمرّ إشعار الحساب السابق يصل الجهاز.
  Future<void> clear() async {
    try { await _fcm.deleteToken(); } catch (_) { /* تجاهل */ }
    _token = null;
  }
}

// ══════════════════════════════════════════════════════
// 📣 ORDER-3 — إشعارٌ يُعرض داخل التطبيق
// ══════════════════════════════════════════════════════
/// بديلُ إشعار النظام على iOS حين يكون التطبيق في المقدّمة.
class InAppAlert {
  const InAppAlert({required this.title, required this.body, this.route});

  final String title, body;
  final String? route;
}
