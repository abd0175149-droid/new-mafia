import 'dart:async';

import 'package:flutter/material.dart';

import '../../app/router.dart';
import '../../core/socket/socket_service.dart';
import '../../core/storage/session_store.dart';
import '../game/game_session_controller.dart';
import '../order/order_screen.dart' show kOrderScreensOpen;
import '../profile/profile_palette.dart';
import 'venue_alert_service.dart';

// ══════════════════════════════════════════════════════
// 🔔 مضيف تنبيهات المكان — فوق كلّ المسارات، تحت البوّابات (كالجولة)
//
// نسأل عن المنتظر كلّ ٢٠ ثانية، وعند عودة التطبيق للواجهة، وفور بثّ `venue:alert`.
// ثمّ ننتظر لحظةً لا تهمّ اللعب (venueAlertShouldHold) قبل أن نظهره،
// ونبلّغ «ظهر» مرّةً واحدة. الزرّ الأوّل يفتح المنيو (والعرض على صنفه).
// ══════════════════════════════════════════════════════

class VenueAlertHost extends StatefulWidget {
  const VenueAlertHost({super.key, required this.blocked});
  final bool blocked;
  @override
  State<VenueAlertHost> createState() => _VenueAlertHostState();
}

class _VenueAlertHostState extends State<VenueAlertHost> with WidgetsBindingObserver {
  final _svc = VenueAlertService.instance;
  Timer? _poll, _tick;
  VenueAlert? _pending;
  bool _open = false;
  final _shown = <int>{};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _poll = Timer.periodic(const Duration(seconds: 20), (_) => _load());
    _tick = Timer.periodic(const Duration(seconds: 1), (_) => _decide());
    SocketService.instance.connected.addListener(_bindSocket);
    _bindSocket();
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    _tick?.cancel();
    SocketService.instance.connected.removeListener(_bindSocket);
    SocketService.instance.off('venue:alert', _onAlert);
    super.dispose();
  }

  // المقبس يُعاد إنشاؤه عند الدخول/إعادة الاتّصال — نعيد التسجيل كلّ مرّة
  void _bindSocket() {
    SocketService.instance.off('venue:alert', _onAlert);
    SocketService.instance.on('venue:alert', _onAlert);
  }

  void _onAlert(dynamic _) => _load();

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
  }

  bool _busy = false;
  Future<void> _load() async {
    if (_busy || !SessionStore.instance.isLoggedIn) return;
    if (WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) return;
    _busy = true;
    try {
      final a = await _svc.pending();
      if (!mounted) return;
      setState(() {
        final same = _pending != null && a != null && _pending!.id == a.id && _pending!.kind == a.kind;
        if (!same) _pending = a;
        if (a == null) _open = false;   // طلب فغطّى حدّه، أو انتهى العرض، أو قرأه من جهازٍ آخر
      });
    } catch (_) {
      // شبكةٌ متقطّعة — المسح التالي يكفي
    } finally {
      _busy = false;
    }
  }

  void _decide() {
    final p = _pending;
    if (p == null || !mounted) return;
    final hold = venueAlertShouldHold(
      blocked: widget.blocked,
      orderOpen: kOrderScreensOpen.value > 0,
      gamePhase: GameSessionController.instance.gamePhase,
    );
    if (!_open) {
      if (hold) return;
      setState(() => _open = true);
    } else if (hold) {
      setState(() => _open = false);   // يعود بعد انتهاء المرحلة — «ظهر» لا يُبلَّغ ثانيةً
      return;
    }
    if (_shown.add(p.id)) unawaited(_svc.shown(p.id));
  }

  void _close(bool go) {
    final p = _pending;
    if (p == null) return;
    setState(() {
      _open = false;
      _pending = null;
    });
    if (p.isFlash) {
      unawaited(_svc.ack(p.id, go ? 'order' : 'later'));
    } else {
      unawaited(_svc.ack(p.id, go ? 'menu' : 'ok'));
    }
    if (go) {
      final offerItem = p.isFlash ? p.itemId : null;
      final handled = VenueAlertBridge.openInGame?.call(offerItem) ?? false;
      if (!handled) pushTo(offerItem != null ? '${Routes.order}?offer=$offerItem' : Routes.order);
    }
    // التالي في الطابور (عرضٌ بعد تذكير) يأتي بعد لحظة
    Timer(const Duration(milliseconds: 1500), _load);
  }

  @override
  Widget build(BuildContext context) {
    final p = _pending;
    if (!_open || p == null) return const SizedBox.shrink();
    final bottom = MediaQuery.viewPaddingOf(context).bottom;
    return Positioned.fill(
      child: Material(
        color: const Color(0x9E000000),
        child: SafeArea(
          top: true,
          bottom: false,
          child: Align(
            alignment: Alignment.bottomCenter,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 448),
              child: Padding(
                padding: EdgeInsets.fromLTRB(12, 12, 12, 12 + bottom),
                child: Container(
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    color: const Color(0xFF0E0C09),
                    borderRadius: BorderRadius.circular(24),
                    border: Border.all(color: const Color(0x52E8A848)),
                    boxShadow: const [BoxShadow(color: Color(0x99000000), blurRadius: 60, offset: Offset(0, 18))],
                  ),
                  child: Semantics(
                    scopesRoute: true,
                    namesRoute: true,
                    explicitChildNodes: true,
                    label: p.isFlash ? p.s('name') : p.s('title'),
                    child: p.isFlash ? _flash(p) : _reminder(p),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  static const _gold = Color(0xFFF2C27A);
  static const _cream = Color(0xFFF5DDB4);
  static const _body = Color(0xFFE9E2D6);
  static const _dim = Color(0xFF8F8574);

  Widget _box(String text, {double size = 15}) => Container(
        width: double.infinity,
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
        decoration: BoxDecoration(
          color: const Color(0x17E8A848),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: const Color(0x38E8A848)),
        ),
        child: Text(text, style: ar(size, color: _cream, weight: FontWeight.w700, height: 1.6)),
      );

  Widget _buttons(String go, String no) => Padding(
        padding: const EdgeInsets.only(top: 16),
        child: Row(children: [
          Expanded(
            child: SizedBox(
              height: 52,
              child: FilledButton(
                autofocus: true,
                onPressed: () => _close(true),
                style: FilledButton.styleFrom(
                  backgroundColor: const Color(0xFFE8A848),
                  foregroundColor: const Color(0xFF1A1208),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                ),
                child: Text(go, style: ar(16, color: const Color(0xFF1A1208), weight: FontWeight.w800)),
              ),
            ),
          ),
          const SizedBox(width: 10),
          SizedBox(
            height: 52,
            child: OutlinedButton(
              onPressed: () => _close(false),
              style: OutlinedButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 24),
                backgroundColor: const Color(0x0DFFFFFF),
                side: const BorderSide(color: Color(0x24FFFFFF)),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
              ),
              child: Text(no, style: ar(16, color: _body, weight: FontWeight.w700)),
            ),
          ),
        ]),
      );

  // 🏷️ العرض السريع: الصنف، والسعران، والوقت، وإن كان يغطّي الحدّ
  Widget _flash(VenueAlert p) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(p.s('label'), style: ar(12.5, color: const Color(0xFFC9A15E), weight: FontWeight.w700)),
          const SizedBox(height: 6),
          Text(p.s('name'), style: ar(22, color: _gold, weight: FontWeight.w800, height: 1.3)),
          const SizedBox(height: 8),
          Row(crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
            Text(p.s('now'), textDirection: TextDirection.ltr, style: ar(30, color: _cream, weight: FontWeight.w800)),
            const SizedBox(width: 12),
            Text(p.s('was'),
                textDirection: TextDirection.ltr,
                style: ar(16, color: _dim).copyWith(decoration: TextDecoration.lineThrough, decorationColor: _dim)),
          ]),
          const SizedBox(height: 10),
          Text(p.s('line'), style: ar(14.5, color: _body, height: 1.6)),
          if (p.opt('covers') != null) _box(p.opt('covers')!, size: 14.5),
          _buttons(p.s('go'), p.s('no')),
        ],
      );

  Widget _reminder(VenueAlert p) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (p.opt('back') != null) ...[
            Text(p.opt('back')!, style: ar(12.5, color: _dim)),
            const SizedBox(height: 8),
          ],
          Text(p.s('title'), style: ar(19, color: _gold, weight: FontWeight.w800, height: 1.4)),
          const SizedBox(height: 10),
          Text(p.s('body'), style: ar(15, color: _body, height: 1.6)),
          _box(p.s('rule')),
          if (p.opt('tie') != null) ...[
            const SizedBox(height: 10),
            Text(p.opt('tie')!, style: ar(14, color: const Color(0xFFE8A848), weight: FontWeight.w700, height: 1.5)),
          ],
          const SizedBox(height: 12),
          Text(p.s('help'), style: ar(13, color: const Color(0xFF9C927F))),
          _buttons(p.s('go'), p.s('ok')),
        ],
      );
}
