import '../features/guide/guide_host.dart';
import '../features/venue_alerts/venue_alert_host.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:go_router/go_router.dart';
import '../core/push/badge_service.dart';

import 'app_state.dart';
import 'config.dart';
import 'router.dart';
import 'theme/theme.dart';
import '../core/push/push_service.dart';
import '../core/consent_signal.dart';
import '../core/ui/atmosphere.dart';
import '../core/ui/in_app_banner.dart';
import '../features/gates/birthday_gate.dart';
import '../features/gates/location_required_gate.dart';
import '../features/gates/consent_gate.dart';
import '../features/gates/wa_number_gate.dart';
import '../core/api/auth_repository.dart';
import '../features/gates/notification_gate.dart';
import 'dart:async';

import '../core/app/release_gate.dart';
import '../features/gates/update_gate.dart';
import '../core/location/location_service.dart';
import 'welcome_scene.dart';

// ══════════════════════════════════════════════════════
// 📱 جذر التطبيق
// ══════════════════════════════════════════════════════
// الترتيب الصارم (§6.1 في الملفّ 11): مصادقة ← بوابة الإشعارات ←
// الغلاف. المصادقة صارت حارس الراوتر، والبوّابة **طبقة فوق المحتوى لا
// مسار** (§6.2 في الملفّ 08): الـURL يبقى على الوجهة المقصودة، فإن جاء
// اللاعب من رابط عميق وجد نفسه عليه بعد منح الإذن — لا على الرئيسية.

class MafiaApp extends StatefulWidget {
  const MafiaApp({super.key, required this.config});

  final AppConfig config;

  @override
  State<MafiaApp> createState() => _MafiaAppState();
}

class _MafiaAppState extends State<MafiaApp> with WidgetsBindingObserver {
  bool _showWelcome = true;
  late final GoRouter _router = buildRouter(widget.config);
  final _app = AppState.instance;

  @override
  void initState() {
    super.initState();
    _app.addListener(_onAppState);
    WidgetsBinding.instance.addObserver(this);
    _app.evaluate();
    // وجهة إشعارٍ أقلع منه التطبيق تصل عبر PushService قبل حسم الجلسة
    PushService.instance.pendingRoute.addListener(_onPushRoute);
    // شارة الأيقونة تُصفَّر عند الإقلاع وكلّ عودة إلى المقدّمة (91 §12)
    BadgeService.instance.start();
    // 🚦 بوّابة الإصدار — فحصٌ واحد عند الإقلاع، وفشله لا يحجب
    unawaited(ReleaseGate.instance.check().then((s) {
      if (mounted && s.blocked) setState(() => _blocked = s);
    }));
    // 🔐 بوّابة الموافقة — فحصُ الإقلاع يقع في `_onAppState` (أوّل حسمٍ للجلسة أعلاه)،
    //    وهنا يُستمع لرفض الخادم: CONSENT_REQUIRED من أيّ نداء ⟵ فحصٌ فوريّ.
    ConsentSignal.recheck.addListener(_onConsentSignal);
  }

  /// النسخة محجوبة — تحجب كلّ شيءٍ فوقها
  ReleaseStatus? _blocked;

  /// 🔐 حالةُ الموافقة — تُجلب من الخادم عند **كلّ تغيّرٍ للجلسة** (إقلاع · دخول ·
  ///    تسجيل · خروج) وحين يرفض الخادم فعلاً لنقصها.
  ///    فشلُ الشبكة **لا يمنح موافقةً ولا يحجب**: نُبقيها null فتمرّ الشاشة،
  ///    والحارسُ الحقيقيّ على الخادم يرفض الخدمة لغير الموافق.
  ///
  /// 🔴 كانت تُفحص عند الإقلاع وحده (2026-11-17): من أنشأ حسابه أو دخل من داخل التطبيق
  ///    لم تُفحص حالته قطّ، فقرأ «يلزم قبول الشروط» عند الانضمام ولا بوّابة أمامه يقبل
  ///    فيها. وحالةُ حسابٍ خرج كانت تبقى لمن يدخل بعده.
  ConsentState? _consent;

  /// آخر جلسةٍ فُحصت لها الموافقة — تغيّرها هو ما يُعيد الفحص.
  SessionState? _consentSession;

  /// رقم آخر فحص: ردٌّ قديم يصل بعد ردٍّ أحدث لا يكتب فوقه.
  int _consentSeq = 0;

  Future<void> _checkConsent() async {
    final seq = ++_consentSeq;
    if (_app.session != SessionState.authenticated) {
      if (mounted && _consent != null) setState(() => _consent = null);
      return;
    }
    try {
      final st = await fetchConsentState();
      if (mounted && seq == _consentSeq) setState(() => _consent = st);
    } catch (_) { /* الشبكةُ ساقطة — لا نحجب */ }
  }

  void _onConsentSignal() => unawaited(_checkConsent());

  /// 📱 العودة للمقدّمة تُعيد قراءة بوّابة رقم الواتساب — لاعبٌ أنهى لعبته تظهر له الآن (القرار ٢)
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _app.session == SessionState.authenticated) {
      unawaited(AuthRepository.instance.refresh());
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _app.removeListener(_onAppState);
    ConsentSignal.recheck.removeListener(_onConsentSignal);
    PushService.instance.pendingRoute.removeListener(_onPushRoute);
    BadgeService.instance.stop();
    super.dispose();
  }

  void _onPushRoute() {
    final r = PushService.instance.pendingRoute.value;
    if (r == null) return;
    PushService.instance.pendingRoute.value = null;
    _app.setPending(r);
    _consumePending();
  }

  void _onAppState() {
    if (mounted) setState(() {});
    // 🔐 الجلسة تغيّرت (إقلاع · دخول · تسجيل · خروج) ⟵ تُقرأ الموافقة لصاحبها الحاليّ
    if (_app.session != _consentSession) {
      _consentSession = _app.session;
      unawaited(_checkConsent());
    }
    _consumePending();
  }

  /// 🔴 الاستهلاك **لا ينتظر البوّابة**: في الويب يقع التنقّل خلف الطبقة.
  ///    فتبقى البوّابة فوق الوجهة الصحيحة، وتنكشف عنها عند منح الإذن.
  void _consumePending() {
    if (_app.session != SessionState.authenticated) return;
    final target = _app.pending;
    if (target == null) return;

    // مطابقة الموقع الحاليّ تمنع تنقّلاً لا يغيّر شيئاً
    if (currentLocation == target) {
      _app.takePending();
      return;
    }
    _app.takePending();
    WidgetsBinding.instance.addPostFrameCallback((_) => navigateTo(target));
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp.router(
      title: widget.config.appName,
      debugShowCheckedModeBanner: false,
      theme: buildNoirTheme(),
      routerConfig: _router,

      // ── عربيّ RTL فقط ──
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],

      builder: (context, child) {
        // تكبير خطّ النظام مقيَّد: بلا قيد يلتفّ نصّ الأزرار ويتجاوز
        // اللقب حدود البطاقة على أجهزة ضبطت الخطّ على أكبر مقاس.
        final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
        final clamped = scale > 1.3 ? 1.3 : scale;

        return MediaQuery(
          data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(clamped)),
          child: Directionality(
            textDirection: TextDirection.rtl,
            // ⚠️ StackFit.expand إلزاميّ. المكدّس الافتراضيّ `loose`،
            //    فيمرّر لابنه غير المموضَع قيوداً فضفاضة فيتقلّص إلى حجم
            //    محتواه — والنتيجة Scaffold لا يملأ الشاشة، وشريط التنقّل
            //    يستقرّ في منتصفها.
            child: Stack(
              fit: StackFit.expand,
              children: [
                child ?? const SizedBox.shrink(),
                // 🕴️ جولة «الليلة الأولى» — فوق كلّ المسارات (الأوراق والحوارات) وتحت البوّابات:
                //    تنتظر حتى تُغلق كلّها، ومطفأةً من الداشبورد لا ترسم شيئاً
                GuideHost(blocked: _showWelcome || _showGate || _showLocationGate || _showBirthday || _showConsent || _showWaGate || _blocked != null),
                // 🔔 تنبيهات المكان (تذكير حدّ الطلب · العرض السريع) — تنتظر البوّابات ولحظةً لا تهمّ اللعب
                VenueAlertHost(blocked: _showWelcome || _showGate || _showLocationGate || _showBirthday || _showConsent || _showWaGate || _blocked != null),
                // 🚶 شاشة الترحيب فوق كلّ شيء عند كلّ فتحٍ للتطبيق (مسجَّلاً أم لا) — قرار المالك 2026-09-12
                if (_showWelcome) Positioned.fill(child: WelcomeScene(onDone: () => setState(() => _showWelcome = false))),
                if (_showGate) const Positioned.fill(child: _Gate()),
                // 🎂 BDAY-1 — **بعد** بوّابة الإشعارات لا قبلها: بوّابتان
                //    معاً تعنيان جداراً مضاعفاً على أوّل دخول. وهذه تُسأل
                //    مرّةً واحدةً في العمر، تلك تتكرّر.
                // 📍 الموقعُ شرطُ تشغيل — فوق بوّابتَي الميلاد والموافقة
                if (_showLocationGate)
                  Positioned.fill(
                    child: LocationRequiredGate(
                      status: LocationService.instance.status,
                      onResolved: () => setState(() {}),
                    ),
                  ),
                if (_showBirthday)
                  Positioned.fill(
                    child: BirthdayGate(
                      // 🔴 بعد حفظ الميلاد يُعاد جلبُ حالة الموافقة: القاصرُ لا
                      //    يُعرف إلّا بعد التاريخ، فبوّابةُ وليّ الأمر تُحسب الآن
                      //    لا في الجلسة القادمة.
                      onSaved: () {
                        AppState.instance.markBirthdaySaved();
                        unawaited(_checkConsent());
                      },
                    ),
                  ),
                // ⬆️ التحديث المطلوب **أعلى المكدّس**: نسخةٌ قديمة قد تتحدّث مع خادمٍ
                //    تغيّر عقده فتُنتج أعطالاً غامضة على طاولةٍ حيّة — والحجب أصدق.
                // 🔐 بوّابة الموافقة — فوق بوّابتَي الإشعارات والميلاد لأنّ كلتيهما
                //    تجمع بياناً، ودون بوّابة الإصدار لأنّ نسخةً قديمةً قد لا تفهم
                //    عقدَ الموافقة أصلاً.
                if (_showConsent)
                  Positioned.fill(
                    child: ConsentGate(
                      state: _consent!,
                      onResolved: () { setState(() => _consent = null); unawaited(_checkConsent()); },
                    ),
                  ),
                // 📱 رقم الواتساب — فوق الميلاد والموافقة وتحت الإصدار: لا يُستعمل التطبيق برقمٍ
                //    بلا واتساب (الخادم لا يطلبها أثناء لعبةٍ جارية)
                if (_showWaGate)
                  Positioned.fill(child: WaNumberGate(gate: _app.waGate!)),
                if (_blocked != null)
                  Positioned.fill(child: UpdateGate(status: _blocked!)),
                // 📣 ORDER-3: بانر الإشعار — تحت الضجيج وفوق كلّ شيءٍ آخر،
                //    ولا يُعرض على أندرويد (هناك إشعارٌ نظاميّ يُرسم أصلاً).
                if (defaultTargetPlatform == TargetPlatform.iOS)
                  const InAppBanner(),
                // الضجيج فوق كل شيء دائماً — آخر عنصر في المكدّس
                const Positioned.fill(child: NoiseOverlay()),
              ],
            ),
          ),
        );
      },
    );
  }

  /// 📍 بوّابة الموقع الإلزاميّة — أعلى بوّابات البيانات وأدنى من الإصدار.
  ///
  /// 🔴 قرارُ المالك: التطبيقُ لا يعمل بلا موقع. تسبق الميلادَ والموافقة لأنّ
  ///    كلتيهما تطلب من اللاعب فعلاً، وطلبُ ثلاثةِ أشياءَ معاً جدارٌ ثلاثيّ —
  ///    والموقعُ أوّلُها لأنّه شرطُ التشغيل لا شرطُ سند.
  ///
  /// 🔴 وتُعرض للمسجَّل وحدَه وخارجَ المسارات العامّة: حجبُ شاشةِ الدخول يمنع
  ///    من لا حسابَ له من إنشاء واحد، ولا موقعَ يُفيد قبل وجود حساب.
  bool get _showLocationGate {
    if (_app.session != SessionState.authenticated) return false;
    final st = LocationService.instance.status;
    if (st == LocationStatus.granted || st == LocationStatus.unknown) return false;
    final loc = currentLocation ?? '';
    final path = Uri.tryParse(loc)?.path ?? loc;
    return !Routes.publicPaths.contains(path);
  }

  /// 📱 بوّابة رقم الواتساب: للمسجّل حين يطلبها الخادم، خارج المسارات العامّة
  bool get _showWaGate {
    if (_app.session != SessionState.authenticated || !_app.needsWaNumber) return false;
    final loc = currentLocation ?? '';
    final path = Uri.tryParse(loc)?.path ?? loc;
    return !Routes.publicPaths.contains(path);
  }

  /// 🎂 بوّابة الميلاد: للمسجّل الذي لا تاريخ له، وخارج مسار الانضمام.
  ///
  /// 🔴 تسبق الموافقة الآن ولا تتبعها: بلا تاريخِ ميلادٍ لا يُعرف أقاصرٌ هو
  ///    أم بالغ، فبوّابةُ وليّ الأمر داخل الموافقة لا تفتح أصلاً. الترتيبُ
  ///    ميلادٌ ← وليٌّ ← موافقة، لا العكس.
  bool get _showBirthday {
    if (_app.session != SessionState.authenticated) return false;
    if (_showGate || _showLocationGate) return false;
    if (!_app.needsBirthday) return false;
    final loc = currentLocation ?? '';
    final path = Uri.tryParse(loc)?.path ?? loc;
    if (path.startsWith('/join/')) return false;
    return !Routes.publicPaths.contains(path);
  }

  /// 🔐 بوّابة الموافقة: للمسجّل الذي ينقصه إذنٌ أو جُدول حسابه للحذف.
  ///    وتُعرض حتّى في مسار الانضمام — الموافقة شرطُ معالجةٍ لا رفاهيّةَ توقيت.
  bool get _showConsent {
    if (_app.session != SessionState.authenticated) return false;
    // 🔴 الموقعُ ثمّ الميلادُ ثمّ الموافقة — لا يُطلب ثلاثةُ أشياءَ معاً.
    if (_showLocationGate || _app.needsBirthday) return false;
    final c = _consent;
    if (c == null) return false;
    if (!c.required_ && c.deletionDueAt == null) return false;
    final loc = currentLocation ?? '';
    final path = Uri.tryParse(loc)?.path ?? loc;
    return !Routes.publicPaths.contains(path);
  }

  /// البوّابة تُعرض للمسجّل وحده، وخارج المسارات العامّة ومسار الكود.
  bool get _showGate {
    if (_app.session != SessionState.authenticated || _app.gatePassed) return false;
    if (_showConsent) return false;   // 🔐 الموافقةُ أوّلاً
    final loc = currentLocation ?? '';
    final path = Uri.tryParse(loc)?.path ?? loc;
    if (path.startsWith('/join/')) return false;
    return !Routes.publicPaths.contains(path);
  }
}

class _Gate extends StatelessWidget {
  const _Gate();

  @override
  Widget build(BuildContext context) => NotificationGate(
        status: AppState.instance.permission,
        onResolved: AppState.instance.evaluate,
        onSkip: AppState.instance.skipGate,
      );
}
