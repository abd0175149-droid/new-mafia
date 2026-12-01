import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../app/router.dart' show Routes;
import '../../core/api/api_client.dart';
import '../profile/profile_palette.dart';

// ══════════════════════════════════════════════════════
// 🎱 باب البنجو في الرئيسيّة — نظير `BingoEntryCard.tsx` في الويب
// ══════════════════════════════════════════════════════
// • يظهر حين تكون لعبة بنجو مفتوحة الأبواب أو جارية، ولمن فُتح له البنجو وحده
//   (الخادم يقرّر في `/api/bingo/access`).
// • ليلة بنجو حقيقيّة: البطاقة للحاجز وحده (`booked`)، ويدخل لعبته بلا رمز — مثل
//   غرفة المافيا من الحجز. ومن لم يحجز يدخل من رابط القاعة برمزها.
// • الدخول يفتح صفحة الويب `/bingo` بجلسة اللاعب داخل التطبيق.
class BingoEntryCard extends StatefulWidget {
  const BingoEntryCard({super.key, this.bottomGap = 16});
  final double bottomGap;

  @override
  State<BingoEntryCard> createState() => _BingoEntryCardState();
}

class _BingoEntryCardState extends State<BingoEntryCard> {
  Map<String, dynamic>? _a;
  Map<String, dynamic>? _live;
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _pull();
    _poll = Timer.periodic(const Duration(seconds: 30), (_) => _pull());
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _pull() async {
    try {
      final a = await ApiClient.instance.get('/api/bingo/access');
      Map<String, dynamic>? live;
      if (a is Map && a['enabled'] == true && a['gameId'] != null) {
        final l = await ApiClient.instance.get('/api/bingo/live', query: {'game': a['gameId']});
        if (l is Map) live = Map<String, dynamic>.from(l);
      }
      if (!mounted) return;
      setState(() {
        _a = a is Map ? Map<String, dynamic>.from(a) : null;
        _live = live;
      });
    } catch (_) {
      // الشبكة: نعيد بعد نصف دقيقة
    }
  }

  static String _ar(Object v) =>
      '$v'.replaceAllMapped(RegExp('[0-9]'), (m) => '٠١٢٣٤٥٦٧٨٩'[int.parse(m[0]!)]);

  @override
  Widget build(BuildContext context) {
    final a = _a;
    final g = _live?['game'];
    if (a == null || a['enabled'] != true || g is! Map) return const SizedBox.shrink();
    final status = '${g['status']}';
    if (status != 'doors' && status != 'live') return const SizedBox.shrink();
    final booked = a['booked'] == true;
    if (a['night'] == true && !booked) return const SizedBox.shrink();

    final id = g['id'];
    final stages = g['stages'] is List ? (g['stages'] as List).length : 0;
    final idx = g['stageIdx'] is num ? (g['stageIdx'] as num).toInt() : 0;
    final joined = _live?['joined'] ?? 0;
    final sub = (booked ? 'حجزك جاهز، تدخل مباشرةً — ' : '') +
        (status == 'doors'
            ? 'الأبواب مفتوحة، دخل ${_ar(joined)}'
            : 'جارية، المرحلة ${_ar(idx + 1)} من ${_ar(stages)}');

    return Padding(
      padding: EdgeInsets.only(bottom: widget.bottomGap),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => context.push('${Routes.bingo}?game=$id'),
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            gradient: const LinearGradient(
              begin: Alignment.topRight,
              end: Alignment.bottomLeft,
              colors: [Color(0xFF16120B), Color(0xFF0B0A08)],
            ),
            border: Border.all(color: const Color(0x73C5A059)),
          ),
          child: Row(children: [
            const Text('🎱', style: TextStyle(fontSize: 30)),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
                  Text('${g['title'] ?? 'البنجو'}',
                      style: const TextStyle(fontFamily: 'Amiri', fontSize: 19, fontWeight: FontWeight.w700, color: Color(0xFFC5A059), height: 1.3)),
                  if (a['preview'] == true)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      decoration: BoxDecoration(color: const Color(0x2EE39A5B), borderRadius: BorderRadius.circular(4)),
                      child: Text('تجربة — تظهر لك وحدك', style: ar(10, color: const Color(0xFFE39A5B))),
                    ),
                ]),
                const SizedBox(height: 2),
                Text(sub, style: ar(12.5, color: const Color(0xFF9A8F7E))),
              ]),
            ),
            const SizedBox(width: 8),
            Container(
              constraints: const BoxConstraints(minHeight: 44),
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
                gradient: const LinearGradient(colors: [Color(0xFFFBBF24), Color(0xFFD97706)]),
              ),
              child: Text('🎯 ادخل', style: ar(14, color: Colors.black, weight: FontWeight.w800)),
            ),
          ]),
        ),
      ),
    );
  }
}
