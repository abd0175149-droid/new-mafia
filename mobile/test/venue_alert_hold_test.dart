import 'package:flutter_test/flutter_test.dart';
import 'package:mafia_club/features/venue_alerts/venue_alert_service.dart';

void main() {
  group('venueAlertShouldHold', () {
    test('quiet lobby/discussion shows', () {
      expect(venueAlertShouldHold(blocked: false, orderOpen: false, gamePhase: null), isFalse);
      expect(venueAlertShouldHold(blocked: false, orderOpen: false, gamePhase: 'LOBBY'), isFalse);
      expect(venueAlertShouldHold(blocked: false, orderOpen: false, gamePhase: 'DAY_DISCUSSION'), isFalse);
      expect(venueAlertShouldHold(blocked: false, orderOpen: false, gamePhase: 'MORNING_RECAP'), isFalse);
    });
    test('game-critical phases hold', () {
      for (final p in ['ROLE_GENERATION', 'ROLE_BINDING', 'NIGHT', 'DAY_VOTING', 'DAY_JUSTIFICATION', 'DAY_TIEBREAKER', 'ELIMINATION_PENDING', 'DAY_ELIMINATION']) {
        expect(venueAlertShouldHold(blocked: false, orderOpen: false, gamePhase: p), isTrue, reason: p);
      }
    });
    test('open gate or open order sheet holds', () {
      expect(venueAlertShouldHold(blocked: true, orderOpen: false, gamePhase: null), isTrue);
      expect(venueAlertShouldHold(blocked: false, orderOpen: true, gamePhase: 'DAY_DISCUSSION'), isTrue);
    });
  });

  group('VenueAlert.fromJson', () {
    test('flash carries item id and copy', () {
      final a = VenueAlert.fromJson({'kind': 'flash', 'id': 31, 'itemId': 502, 'sentAt': 'x', 'copy': {'name': 'موهيتو', 'covers': null}})!;
      expect(a.isFlash, isTrue);
      expect(a.itemId, 502);
      expect(a.s('name'), 'موهيتو');
      expect(a.opt('covers'), isNull);
    });
    test('reminder defaults kind and rejects junk', () {
      final a = VenueAlert.fromJson({'id': 7, 'copy': {'title': 't', 'tie': ''}})!;
      expect(a.kind, 'min_reminder');
      expect(a.opt('tie'), isNull);
      expect(VenueAlert.fromJson(null), isNull);
      expect(VenueAlert.fromJson({'id': 'x', 'copy': {}}), isNull);
    });
  });
}
