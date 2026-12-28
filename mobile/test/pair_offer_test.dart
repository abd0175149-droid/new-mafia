import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mafia_club/features/games/pair_offer.dart';
import 'package:mafia_club/models/activity.dart';

void main() {
  test('شارة العرض: سعر الاثنين يُقرأ، والعروض الأخرى بلا سعر زوج', () {
    final p = GroupOfferBadge.fromJson({'name': 'x', 'rule': 'y', 'tag': 'z', 'split': {'half': 1.5, 'base': 3, 'N': 2}});
    expect(p.pair!.half, 1.5);
    expect(p.pair!.base, 3);
    expect(GroupOfferBadge.fromJson({'name': 'x'}).pair, isNull);
  });

  test('الأرقام عربيّة وبفاصلة', () {
    expect(pairMoney(1.5), '١٫٥');
    expect(pairMoney(3.0), '٣');
  });

  test('الدعوة المعلّقة تسبق السؤال، وسطر السعر لكلّ فعاليّة', () {
    final s = PairStatus.fromJson({
      'invites': [{'token': 'a', 'activityId': 1, 'ownerName': 'خالد', 'half': 1.5, 'base': 3}],
      'expected': [{'activityId': 2, 'ownerName': 'رنا', 'half': 1.5, 'base': 3}],
      'mine': [{'activityId': 3, 'why': 'half', 'text': 'دخوليتك ١٫٥'}, {'activityId': 4, 'why': 'waiting', 'text': 'بانتظار'}],
    });
    expect(s.inviteFor(1)!.token, 'a');
    expect(s.inviteFor(2)!.token, isNull);
    expect(s.inviteFor(3), isNull);
    expect(s.lines[4], 'بانتظار');
    expect(s.done, {3});
  });

  testWidgets('السؤال: خياران بالسعر، والشرط يظهر مع «معي صاحبي»', (t) async {
    String? v;
    await t.pumpWidget(MaterialApp(home: Scaffold(body: StatefulBuilder(builder: (_, set) => PairQuestion(pair: const PairPrice(half: 1.5, base: 3), value: v, onChanged: (x) => set(() => v = x))))));
    expect(find.text('جاي معك صاحبك؟'), findsOneWidget);
    expect(find.textContaining('ما أكّد أو ما حضر'), findsNothing);
    await t.tap(find.text('معي صاحبي'));
    await t.pump();
    expect(v, 'friend');
    expect(find.textContaining('ما أكّد أو ما حضر'), findsOneWidget);
  });
}
