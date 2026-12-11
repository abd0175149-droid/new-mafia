import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';

import '../../app/router.dart' show navigateTo;
import '../../core/api/api_client.dart';
import '../profile/profile_palette.dart';

// ══════════════════════════════════════════════════════
// 🌹 «تعرّف على العيلة» — مطابقةٌ لبطاقة الويب (frontend/src/components/WaFamilyCard.tsx)
// ══════════════════════════════════════════════════════
// كلّ رقمٍ من أرقامنا فردٌ في العيلة. اللاعب يسلّم على كلٍّ برسالة (الزرّ يفتح واتساب والتحيّة جاهزة)،
// ومن سلّم على الكلّ يأخذ هديّته مرّة واحدة. الخادم يقرّر (/api/player-app/wa-family):
// خارج وضع العيلة ⟵ enabled=false ⟵ لا شيء. من أكمل وأخذ هديّته ⟵ تختفي.
// العودة من واتساب ⟵ تُسأل من جديد (سلّم للتوّ).

const _rose = Color(0xFFC0446A);
const _gold = Color(0xFFE7CD86);
const _green = Color(0xFF25D366);

String _arNum(Object v) => v.toString().replaceAllMapped(RegExp('[0-9]'), (m) => '٠١٢٣٤٥٦٧٨٩'[int.parse(m[0]!)]);

Color _hex(String? h, Color fallback) {
  final s = (h ?? '').replaceAll('#', '');
  if (s.length != 6) return fallback;
  final v = int.tryParse(s, radix: 16);
  return v == null ? fallback : Color(0xFF000000 | v);
}

class WaFamilyCard extends StatefulWidget {
  const WaFamilyCard({super.key, this.bottomGap = 16});
  final double bottomGap;

  @override
  State<WaFamilyCard> createState() => _WaFamilyCardState();
}

class _WaFamilyCardState extends State<WaFamilyCard> with WidgetsBindingObserver {
  Map<String, dynamic>? _f;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
  }

  Future<void> _load() async {
    try {
      final r = await ApiClient.instance.get('/api/player-app/wa-family');
      if (mounted && r is Map) setState(() => _f = Map<String, dynamic>.from(r));
    } catch (_) {
      // بلا بطاقة — لا شيء يتعطّل
    }
  }

  @override
  Widget build(BuildContext context) {
    final f = _f;
    if (f == null || f['enabled'] != true) return const SizedBox.shrink();
    final members = (f['members'] as List? ?? const []).whereType<Map>().toList();
    if (members.isEmpty) return const SizedBox.shrink();
    final done = (f['done'] as num?)?.toInt() ?? 0;
    final total = (f['total'] as num?)?.toInt() ?? members.length;
    final reward = f['reward'] is Map && f['reward']['enabled'] == true ? Map<String, dynamic>.from(f['reward']) : null;
    final all = done >= total;
    if (all && (reward == null || reward['granted'] == true)) return const SizedBox.shrink();

    return Padding(
      padding: EdgeInsets.only(bottom: widget.bottomGap),
      child: Container(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(16),
          gradient: LinearGradient(
            begin: Alignment.topRight, end: Alignment.bottomLeft,
            colors: [_rose.withValues(alpha: .14), const Color(0xEB08080C)], stops: const [0, .55],
          ),
          border: Border.all(color: _rose.withValues(alpha: .3)),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(child: Text('تعرّف على العيلة', style: ar(15.5, color: Colors.white, weight: FontWeight.w900))),
            Text('${_arNum(done)} من ${_arNum(total)}', style: ar(12, color: const Color(0xFF9E978C))),
          ]),
          const SizedBox(height: 4),
          Text('كلّ رقمٍ من أرقامنا فردٌ في العيلة. سلّم على كلّ واحد برسالة، وبعرّفك على حاله.',
              style: ar(12.5, color: const Color(0xFFB3A895))),
          const SizedBox(height: 10),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: total == 0 ? 0 : done / total, minHeight: 5,
              backgroundColor: Colors.white.withValues(alpha: .1),
              valueColor: const AlwaysStoppedAnimation(_gold),
            ),
          ),
          const SizedBox(height: 10),
          for (final m in members) _member(Map<String, dynamic>.from(m)),
          if (reward != null) ...[
            const SizedBox(height: 6),
            Text(
              all ? '🎁 هديّتك في الطريق إلى محفظتك.' : '🎁 سلّم على العيلة كلّها، وخذ ${_arNum(reward['chips'] ?? 0)} رقاقة هديّة.',
              textAlign: TextAlign.center, style: ar(12.5, color: _gold, weight: FontWeight.w700),
            ),
          ],
        ]),
      ),
    );
  }

  Widget _member(Map<String, dynamic> m) {
    final color = _hex(m['color']?.toString(), _rose);
    // مسارٌ نسبيّ (/personas/…) يُحلّ على عنوان الخادم — لا بروكسي في التطبيق
    final image = ApiClient.instance.upload((m['image'] ?? '').toString());
    final isDone = m['done'] == true;
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(9),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: .03),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.white.withValues(alpha: .06)),
      ),
      child: Row(children: [
        Container(
          width: 44, height: 44,
          decoration: BoxDecoration(shape: BoxShape.circle, color: color.withValues(alpha: .2), border: Border.all(color: color, width: 1.5)),
          clipBehavior: Clip.antiAlias,
          alignment: Alignment.center,
          child: image.startsWith('http')
              ? CachedNetworkImage(imageUrl: image, fit: BoxFit.cover, width: 44, height: 44,
                  errorWidget: (_, __, ___) => Text('${m['emoji'] ?? ''}', style: const TextStyle(fontSize: 20)))
              : Text('${m['emoji'] ?? ''}', style: const TextStyle(fontSize: 20)),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text.rich(
              TextSpan(children: [
                TextSpan(text: '${m['name'] ?? ''}', style: ar(14, color: Colors.white, weight: FontWeight.w800)),
                TextSpan(text: '، ${m['title'] ?? ''}', style: ar(13, color: const Color(0xFF9E978C))),
              ]),
              maxLines: 1, overflow: TextOverflow.ellipsis,
            ),
            Text('${m['about'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: ar(11.5, color: const Color(0xFF6B655C))),
          ]),
        ),
        const SizedBox(width: 8),
        if (isDone)
          Text('✓ سلّمت', style: ar(12, color: const Color(0xFF34D399), weight: FontWeight.w800))
        else
          Semantics(
            button: true,
            label: 'سلّم على ${m['name'] ?? ''} على واتساب',
            child: GestureDetector(
              onTap: () => navigateTo((m['link'] ?? '').toString()),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                decoration: BoxDecoration(color: _green, borderRadius: BorderRadius.circular(10)),
                child: Text('سلّم', style: ar(13, color: Colors.black, weight: FontWeight.w900)),
              ),
            ),
          ),
      ]),
    );
  }
}
