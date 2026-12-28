import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../models/activity.dart';
import '../profile/profile_palette.dart';

// ══════════════════════════════════════════════════════
// 🤝 عرض «سعر الاثنين» — السؤال قبل التثبيت، وتأكيد الدعوة، وسطر السعر
//   مرآة frontend/src/components/player/PairOffer.tsx. الأرقام كلّها من الخادم.
// ══════════════════════════════════════════════════════

String pairMoney(num n) {
  final s = n == n.roundToDouble() ? n.toInt().toString() : n.toString();
  return s.replaceAllMapped(RegExp(r'\d'), (m) => '٠١٢٣٤٥٦٧٨٩'[int.parse(m[0]!)]).replaceAll('.', '٫');
}

num _n(dynamic v) => v is num ? v : (num.tryParse('$v') ?? 0);

/// صاحبٌ حجز له، أو ضمّه برقمه قبل أن يحجز (`token` فارغ).
class PairInvite {
  const PairInvite({required this.activityId, required this.ownerName, required this.half, required this.base, this.token, this.activityName = '', this.when = ''});
  final int activityId;
  final String ownerName, activityName, when;
  final num half, base;
  final String? token;
  factory PairInvite.fromJson(Map<String, dynamic> j) => PairInvite(
        activityId: _n(j['activityId']).toInt(),
        ownerName: '${j['ownerName'] ?? 'صاحبك'}',
        activityName: '${j['activityName'] ?? ''}',
        when: '${j['when'] ?? ''}',
        half: _n(j['half']),
        base: _n(j['base']),
        token: j['token'] as String?,
      );
}

class PairStatus {
  const PairStatus({this.invites = const [], this.expected = const [], this.lines = const {}, this.done = const {}});

  /// بانتظار تأكيده هو
  final List<PairInvite> invites;

  /// ضمّه صاحبه ولم يحجز بعد — حجزُه نفسه تأكيد
  final List<PairInvite> expected;

  /// سطر سعره لكلّ فعاليّة، وأيّها نزل سعرها فعلاً
  final Map<int, String> lines;
  final Set<int> done;

  PairInvite? inviteFor(int activityId) {
    for (final i in [...invites, ...expected]) {
      if (i.activityId == activityId) return i;
    }
    return null;
  }

  factory PairStatus.fromJson(Map<String, dynamic> j) {
    List<PairInvite> l(String k) => (j[k] as List? ?? const []).whereType<Map>().map((e) => PairInvite.fromJson(Map<String, dynamic>.from(e))).toList();
    final mine = (j['mine'] as List? ?? const []).whereType<Map>().toList();
    return PairStatus(
      invites: l('invites'),
      expected: l('expected'),
      lines: {for (final m in mine) if ('${m['text'] ?? ''}'.isNotEmpty) _n(m['activityId']).toInt(): '${m['text']}'},
      done: {for (final m in mine) if (m['why'] == 'half') _n(m['activityId']).toInt()},
    );
  }

  /// فشلُه يعني غياب البطاقات لا غياب القائمة
  static Future<PairStatus> load() async {
    try {
      final r = await ApiClient.instance.get('/api/player-app/pair-status');
      if (r is Map && r['success'] == true) return PairStatus.fromJson(Map<String, dynamic>.from(r));
    } catch (_) {}
    return const PairStatus();
  }
}

BoxDecoration _box(Color bg, Color bd, [double r = 16]) => BoxDecoration(borderRadius: BorderRadius.circular(r), color: bg, border: Border.all(color: bd));

/// «خالد حجزلك معه — أكّد إنك جاي»
class PairInviteCard extends StatefulWidget {
  const PairInviteCard({super.key, required this.invite, required this.onAnswered});
  final PairInvite invite;
  final VoidCallback onAnswered;
  @override
  State<PairInviteCard> createState() => _PairInviteCardState();
}

class _PairInviteCardState extends State<PairInviteCard> {
  bool _busy = false;
  String? _err;

  Future<void> _answer(String kind) async {
    setState(() { _busy = true; _err = null; });
    try {
      await ApiClient.instance.post('/api/booking-offers/invite/${widget.invite.token}/$kind', body: const {});
      widget.onAnswered();
    } on ApiException catch (e) {
      if (mounted) setState(() => _err = e.message);
    } catch (_) {
      if (mounted) setState(() => _err = 'تعذّر الاتصال — جرّب كمان مرّة');
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final i = widget.invite;
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: _box(const Color(0x17FBBF24), const Color(0x73FBBF24)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('${i.ownerName} حجزلك معه — أكّد إنك جاي', style: ar(15, weight: FontWeight.bold)),
        const SizedBox(height: 4),
        Text('${i.activityName} · ${i.when}', style: ar(12.5, color: Tw.gray300)),
        const SizedBox(height: 8),
        Text('بتأكيدك بتصير دخوليّة كل واحد فيكم ${pairMoney(i.half)} د.أ بدل ${pairMoney(i.base)}. بدونه كل واحد بيدفع ${pairMoney(i.base)}.', style: ar(13, color: Tw.amber400, height: 1.5)),
        if (_err != null) ...[const SizedBox(height: 6), Text(_err!, style: ar(12, color: const Color(0xFFFDA4AF)))],
        const SizedBox(height: 12),
        Row(children: [
          Expanded(
            child: ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: Tw.amber400, foregroundColor: Colors.black, padding: const EdgeInsets.symmetric(vertical: 13), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
              onPressed: _busy ? null : () => _answer('accept'),
              child: Text('أكّد حجزي ✓', style: ar(14, color: Colors.black, weight: FontWeight.bold)),
            ),
          ),
          const SizedBox(width: 8),
          TextButton(onPressed: _busy ? null : () => _answer('decline'), child: Text('مش جاي', style: ar(13, color: Tw.gray300))),
        ]),
      ]),
    );
  }
}

/// السؤال الإلزاميّ قبل «تأكيد الحجز»
class PairQuestion extends StatelessWidget {
  const PairQuestion({super.key, required this.pair, required this.value, required this.onChanged});
  final PairPrice pair;
  final String? value; // friend | solo
  final ValueChanged<String> onChanged;

  Widget _opt(String v, String title, String sub) {
    final on = value == v;
    return Semantics(
      button: true,
      selected: on,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => onChanged(v),
        child: Container(
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: _box(on ? const Color(0x24FBBF24) : const Color(0x0AFFFFFF), on ? Tw.amber400 : const Color(0x1FFFFFFF), 12),
          child: Row(children: [
            Icon(on ? Icons.radio_button_checked : Icons.radio_button_off, size: 20, color: on ? Tw.amber400 : Tw.gray500),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: ar(14, weight: FontWeight.bold)),
                const SizedBox(height: 2),
                Text(sub, style: ar(12, color: on ? Tw.amber400 : Tw.gray400)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const SizedBox(height: 12),
        Text('جاي معك صاحبك؟', style: ar(15, weight: FontWeight.bold)),
        const SizedBox(height: 8),
        _opt('friend', 'معي صاحبي', '${pairMoney(pair.half)} د.أ إلك و${pairMoney(pair.half)} إله، بعد ما يأكّد حجزه'),
        _opt('solo', 'جاي لحالي', '${pairMoney(pair.base)} د.أ'),
        if (value == 'friend')
          Text('اختار صاحبك تحت. السعر بينزل لحاله لما الاثنين تأكّدوا قبل اللعبة. إذا ما أكّد أو ما حضر، كل واحد بيدفع عن حاله ${pairMoney(pair.base)} د.أ.', style: ar(12, color: Tw.gray300, height: 1.6)),
      ]);
}

/// «ضمّك معه: بتأكيد حجزك…» — بدل السؤال لمن سبقه صاحبه
class PairExpectedNote extends StatelessWidget {
  const PairExpectedNote({super.key, required this.invite});
  final PairInvite invite;
  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.all(12),
        decoration: _box(const Color(0x17FBBF24), const Color(0x59FBBF24), 12),
        child: Text('${invite.ownerName} ضمّك معه. بتأكيد حجزك بتصير دخوليّة كل واحد فيكم ${pairMoney(invite.half)} د.أ بدل ${pairMoney(invite.base)}.', style: ar(13, color: Tw.amber400, height: 1.6)),
      );
}
