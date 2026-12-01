import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../../app/router.dart' show Routes;
import '../../core/api/api_client.dart';
import '../../core/storage/session_store.dart';
import '../profile/profile_palette.dart';

// ══════════════════════════════════════════════════════
// 🎬 ليلة الإطلاق داخل التطبيق — صفحة الضيف «رسائل نجوى» نفسها في WebView
// ══════════════════════════════════════════════════════
// 🔴 لماذا WebView لا شاشةٌ أصليّة: الليلة كلّها (الحكاية، الكروت، النبوءة،
//    السحب) تُدار من الخادم مرحلةً مرحلة وتتغيّر حتّى يوم الإطلاق. نسخةٌ أصليّة
//    تعني تطبيقاً يتأخّر عن الويب، والتحديث لا يصل الجميع في يوم.
//
// 🔴 الجلسة تُزرع في تخزين الصفحة بنفس مفاتيح الويب (`mafia_player_auth`…)
//    فيختم اللاعب نبوءته بضغطة باسم حسابه. وللأدمن `token`/`user` كلوحة الإدارة،
//    فيرى الليلة كاملة في التجربة قبل يومها. والحساب غير الموظّف تُمسح منه
//    مفاتيح الموظّف: جهازٌ تبدّل صاحبه لا يحمل رمز أدمن قديماً.
//
// 🔴 الإغلاق من الصفحة: زرّ الرجوع فيها يرسل `close` على قناة `MafiaApp`.
//
// 🎱 الشاشة نفسها تعرض البنجو (`/bingo`): صفحة الويب بجلسة اللاعب، فالحاجز يدخل
//    لعبته مباشرةً بلا رمز، وأيّ تغييرٍ في البنجو يصل التطبيق بلا نسخة جديدة.
class LaunchScreen extends StatefulWidget {
  const LaunchScreen({super.key, this.path = '/launch?from=app', this.what = 'ليلة الإطلاق'});

  /// المسار على موقعنا (مع الاستعلام)
  final String path;

  /// اسم الصفحة في رسالة الخطأ
  final String what;

  @override
  State<LaunchScreen> createState() => _LaunchScreenState();
}

class _LaunchScreenState extends State<LaunchScreen> {
  late final WebViewController _c;
  bool _loading = true;
  String? _error;

  String get _base => ApiClient.instance.config.baseUrl;

  @override
  void initState() {
    super.initState();
    final host = Uri.parse(_base).host;
    _c = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(const Color(0xFF120F0C))
      ..addJavaScriptChannel('MafiaApp', onMessageReceived: (m) {
        if (m.message == 'close') _close();
      })
      ..setNavigationDelegate(NavigationDelegate(
        onPageStarted: (_) => _seed(),
        onPageFinished: (_) async {
          await _seed();
          if (mounted) setState(() => _loading = false);
        },
        onNavigationRequest: (req) {
          final u = Uri.tryParse(req.url);
          if (u == null) return NavigationDecision.prevent;
          if (u.host == host) {
            // صفحات اللاعب مكانها التطبيق نفسه لا هذه الشاشة
            if (u.path.startsWith('/player')) {
              _close();
              return NavigationDecision.prevent;
            }
            return NavigationDecision.navigate;
          }
          // أيّ رابطٍ خارجيّ (واتساب مثلاً) يفتح خارج الشاشة
          launchUrl(u, mode: LaunchMode.externalApplication).catchError((_) => false);
          return NavigationDecision.prevent;
        },
        onWebResourceError: (e) {
          // صورةٌ أو خطٌّ فشل لا يُسقط الصفحة
          if (e.isForMainFrame != true) return;
          if (mounted) {
            setState(() {
              _loading = false;
              _error = 'تعذّر فتح ${widget.what} — تحقّق من اتّصالك';
            });
          }
        },
      ))
      ..loadRequest(Uri.parse('$_base${widget.path}'));
  }

  Future<void> _seed() async {
    try {
      await _c.runJavaScript(_seedJs());
    } catch (_) {
      // الوثيقة لم تُنشأ بعد — المحاولة التالية (انتهاء التحميل) تكفي
    }
  }

  String _seedJs() {
    final s = SessionStore.instance;
    final p = s.player;
    final t = s.token;
    final b = StringBuffer('try {');
    if (p != null && t != null && t.isNotEmpty) {
      final auth = jsonEncode({'playerId': p.id, 'name': p.name, 'phone': p.phone, 'token': t});
      b.write("localStorage.setItem('mafia_player_auth', ${jsonEncode(auth)});");
      b.write("localStorage.setItem('mafia_player_token', ${jsonEncode(t)});");
      b.write("localStorage.setItem('mafia_playerId', ${jsonEncode('${p.id}')});");
    } else {
      b.write("localStorage.removeItem('mafia_player_auth');localStorage.removeItem('mafia_player_token');localStorage.removeItem('mafia_playerId');");
    }
    final st = s.staff;
    final stt = s.staffToken;
    if (st != null && stt != null && stt.isNotEmpty) {
      final user = jsonEncode({'id': st.staffId, 'username': st.username, 'displayName': st.displayName, 'role': st.role});
      b.write("localStorage.setItem('token', ${jsonEncode(stt)});");
      b.write("localStorage.setItem('user', ${jsonEncode(user)});");
    } else {
      b.write("localStorage.removeItem('token');localStorage.removeItem('user');");
    }
    b.write('} catch (e) {}');
    return b.toString();
  }

  /// من الرئيسيّة نرجع إليها؛ ومن إشعارٍ (المكدّس فارغ) نذهب إليها.
  void _close() {
    if (!mounted) return;
    if (context.canPop()) {
      context.pop();
    } else {
      context.go(Routes.home);
    }
  }

  void _retry() {
    setState(() {
      _loading = true;
      _error = null;
    });
    _c.reload();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: const Color(0xFF120F0C),
        body: PopScope(
          canPop: false,
          onPopInvokedWithResult: (didPop, _) {
            if (!didPop) _close();
          },
          child: SafeArea(
            child: Stack(children: [
              if (_error != null) _errorView() else WebViewWidget(controller: _c),
              if (_loading && _error == null)
                const Center(
                  child: SizedBox(
                    width: 30,
                    height: 30,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Color(0xFFC9A24A)),
                  ),
                ),
            ]),
          ),
        ),
      );

  Widget _errorView() => Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(_error!, textAlign: TextAlign.center, style: ar(14, color: const Color(0xFFCDBFA8))),
            const SizedBox(height: 16),
            Row(mainAxisSize: MainAxisSize.min, children: [
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: const Color(0xFFC9A24A), foregroundColor: const Color(0xFF120F0C)),
                onPressed: _retry,
                child: Text('أعد المحاولة', style: ar(14, color: const Color(0xFF120F0C), weight: FontWeight.w800)),
              ),
              const SizedBox(width: 10),
              TextButton(
                onPressed: _close,
                child: Text('رجوع', style: ar(14, color: const Color(0xFFA89B85))),
              ),
            ]),
          ]),
        ),
      );
}
