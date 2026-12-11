import '../../core/api/api_client.dart';
import '../../models/game.dart';

// ══════════════════════════════════════════════════════
// 🔔 تنبيهات المكان على الجوّال (2026-12-11) — نفس عقد الويب (VenueAlertLayer)
//
// نوعان، والخادم يقرّر أيّهما الآن (التذكير أوّلاً):
//   - min_reminder: النادل أرسله من «في الغرفة» لمن عليه تكملة حدّ الطلب
//   - flash: مدير الطلبات أطلق «عرضاً سريعاً» — صنفٌ بسعرٍ أقلّ، وحدة لكلّ لاعب
// النصّ كلّه من الخادم (venue-alerts-copy) — لا نصوص هنا.
// ══════════════════════════════════════════════════════

/// المراحل التي لا يُقاطَع فيها اللاعب: توزيع الأدوار، الليل، التصويت والدفاع والحسم والإقصاء
const kVenueAlertHoldPhases = <String>{
  GamePhase.roleGeneration,
  GamePhase.roleBinding,
  GamePhase.night,
  GamePhase.dayVoting,
  GamePhase.dayJustification,
  GamePhase.dayTiebreaker,
  GamePhase.eliminationPending,
  'DAY_ELIMINATION',
};

/// 🧭 قاعدة الانتظار — دالّةٌ صافية تُختبر وحدها:
/// لا يظهر التنبيه فوق بوّابة، ولا فوق المنيو المفتوح، ولا في مرحلةٍ تهمّ اللعب.
bool venueAlertShouldHold({required bool blocked, required bool orderOpen, String? gamePhase}) =>
    blocked || orderOpen || (gamePhase != null && kVenueAlertHoldPhases.contains(gamePhase));

class VenueAlert {
  const VenueAlert({required this.kind, required this.id, required this.copy, this.itemId});
  final String kind;            // min_reminder | flash
  final int id;
  final int? itemId;            // صنف العرض (للعرض فقط)
  final Map<String, dynamic> copy;

  bool get isFlash => kind == 'flash';
  String s(String k) => (copy[k] ?? '').toString();
  String? opt(String k) {
    final v = copy[k];
    return v is String && v.isNotEmpty ? v : null;
  }

  static VenueAlert? fromJson(dynamic j) {
    if (j is! Map) return null;
    final id = j['id'];
    final copy = j['copy'];
    if (id is! num || copy is! Map) return null;
    final item = j['itemId'];
    return VenueAlert(
      kind: (j['kind'] ?? 'min_reminder').toString(),
      id: id.toInt(),
      itemId: item is num ? item.toInt() : null,
      copy: Map<String, dynamic>.from(copy),
    );
  }
}

class VenueAlertService {
  VenueAlertService._();
  static final VenueAlertService instance = VenueAlertService._();

  Future<VenueAlert?> pending() async {
    final r = await ApiClient.instance.get('/api/fnb/alerts/pending');
    if (r is! Map || r['success'] != true) throw StateError('pending');
    return VenueAlert.fromJson(r['alert']);
  }

  Future<void> shown(int id) async {
    try { await ApiClient.instance.post('/api/fnb/alerts/$id/shown', body: const {}); } catch (_) {}
  }

  /// menu/ok للتذكير · order/later للعرض
  Future<void> ack(int id, String action) async {
    try { await ApiClient.instance.post('/api/fnb/alerts/$id/ack', body: {'action': action}); } catch (_) {}
  }
}

/// 🌉 جسر «شوف المنيو / اطلبها»: شاشة اللعبة تسجّل فاتحاً لورقة طلبها
/// (بلا مغادرة الغرفة). بلا مسجَّلٍ قادر ⟵ صفحة الطلب.
class VenueAlertBridge {
  VenueAlertBridge._();
  static bool Function(int? offerItemId)? openInGame;
}
