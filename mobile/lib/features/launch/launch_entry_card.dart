import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../app/router.dart' show Routes;
import '../../core/api/api_client.dart';
import '../../core/storage/session_store.dart';
import '../profile/profile_palette.dart';

// ══════════════════════════════════════════════════════
// 🎬 باب ليلة الإطلاق في الرئيسيّة — نظير `LaunchEntryCard.tsx` في الويب
// ══════════════════════════════════════════════════════
// • الخادم يقرّر متى يظهر (`entry.open`: يوم الإطلاق وحده)، فلا تاريخ في التطبيق.
// • الأدمن يراه دائماً بوسم «تجربة» ليجرّب الدخول قبل اليوم.
// • لا اسم موسم ولا كروت في نصّه.
class LaunchEntryCard extends StatefulWidget {
  const LaunchEntryCard({super.key, this.bottomGap = 16});
  final double bottomGap;

  @override
  State<LaunchEntryCard> createState() => _LaunchEntryCardState();
}

class _LaunchEntryCardState extends State<LaunchEntryCard> {
  Map<String, dynamic>? _s;
  int _offset = 0;
  Timer? _poll;
  Timer? _tick;

  bool get _admin => SessionStore.instance.staff?.role == 'admin';

  @override
  void initState() {
    super.initState();
    _pull();
    _poll = Timer.periodic(const Duration(seconds: 60), (_) => _pull());
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && _s != null) setState(() {});
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    _tick?.cancel();
    super.dispose();
  }

  Future<void> _pull() async {
    try {
      final t0 = DateTime.now().millisecondsSinceEpoch;
      final b = await ApiClient.instance.get('/api/launch-show/state');
      final t1 = DateTime.now().millisecondsSinceEpoch;
      if (b is Map && mounted) {
        setState(() {
          _s = Map<String, dynamic>.from(b);
          final n = b['now'];
          if (n is num) _offset = n.toInt() - (t0 + t1) ~/ 2;
        });
      }
    } catch (_) {
      // الشبكة: نحاول بعد دقيقة
    }
  }

  static String _ar(String v) => v.replaceAllMapped(RegExp('[0-9]'), (m) => '٠١٢٣٤٥٦٧٨٩'[int.parse(m[0]!)]);

  static String _left(int ms) {
    final s = (ms / 1000).floor().clamp(0, 1 << 31);
    final h = s ~/ 3600, m = (s % 3600) ~/ 60, x = s % 60;
    String p(int n) => n.toString().padLeft(2, '0');
    return _ar(h > 0 ? '$h:${p(m)}:${p(x)}' : '${p(m)}:${p(x)}');
  }

  @override
  Widget build(BuildContext context) {
    final s = _s;
    if (s == null) return const SizedBox.shrink();
    final open = s['entry'] is Map && s['entry']['open'] == true;
    if (!open && !_admin) return const SizedBox.shrink();

    final now = DateTime.now().millisecondsSinceEpoch + _offset;
    final breakAt = DateTime.tryParse('${s['breakAt'] ?? ''}')?.millisecondsSinceEpoch ?? 0;
    final stage = '${s['stage'] ?? ''}';
    final before = (stage == 'idle' || stage == 'countdown') && (breakAt == 0 || now < breakAt + 600000);
    final ended = stage == 'end';

    Widget sub;
    const subStyle = Color(0xFFCDBFA8);
    if (ended) {
      sub = Text('انتهت الليلة… شكراً إنّك كنت معنا', style: ar(13, color: subStyle));
    } else if (!before) {
      sub = Text('مباشر الآن… ادخل وتابع معنا', style: ar(13, color: subStyle));
    } else if (breakAt > now) {
      sub = Text.rich(TextSpan(style: ar(13, color: subStyle), children: [
        const TextSpan(text: 'الختم يُكسر بعد '),
        TextSpan(
          text: _left(breakAt - now),
          style: ar(13, color: const Color(0xFFE7CD86), weight: FontWeight.w800)
              .copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
        ),
      ]));
    } else {
      sub = Text('الختم يُكسر الآن… ادخل', style: ar(13, color: subStyle));
    }

    final base = ApiClient.instance.config.baseUrl;
    return Padding(
      padding: EdgeInsets.only(bottom: widget.bottomGap),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => context.push(Routes.launch),
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            gradient: const RadialGradient(
              center: Alignment(0.7, -0.6),
              radius: 1.4,
              colors: [Color(0xFF2A2119), Color(0xFF15110D), Color(0xFF0B0907)],
              stops: [0, 0.6, 1],
            ),
            border: Border.all(color: const Color(0x8CC9A24A)),
          ),
          child: Row(children: [
            SizedBox(
              width: 56,
              height: 56,
              child: Image.network(
                '$base/launch/${before ? 'seal-intact' : 'seal-broken'}.webp',
                fit: BoxFit.contain,
                errorBuilder: (_, __, ___) => const SizedBox.shrink(),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
                  const Text('ليلة الإطلاق',
                      style: TextStyle(fontFamily: 'Amiri', fontSize: 19, fontWeight: FontWeight.w700, color: Color(0xFFE7CD86), height: 1.3)),
                  if (!open && _admin)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      decoration: BoxDecoration(color: const Color(0x2EE39A5B), borderRadius: BorderRadius.circular(4)),
                      child: Text('تجربة — تظهر لك وحدك', style: ar(10, color: const Color(0xFFE39A5B))),
                    ),
                ]),
                const SizedBox(height: 2),
                sub,
              ]),
            ),
            const SizedBox(width: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              decoration: BoxDecoration(color: const Color(0xFFC9A24A), borderRadius: BorderRadius.circular(8)),
              child: Text('ادخل', style: ar(14, color: const Color(0xFF120F0C), weight: FontWeight.w900)),
            ),
          ]),
        ),
      ),
    );
  }
}
