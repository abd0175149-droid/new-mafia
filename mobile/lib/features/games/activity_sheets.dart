import 'package:flutter/material.dart';

import '../../core/api/loyalty_api.dart';
import '../../core/cities/city_widgets.dart';
import '../../core/routing/destination.dart';
import '../../models/activity.dart';
import '../../models/loyalty.dart';
import '../loyalty/loyalty_widgets.dart';
import '../order/order_widgets.dart' show kEmeraldText;
import '../profile/profile_palette.dart';
import 'location_menu_sheet.dart';
import 'friends_picker.dart';
import 'pair_offer.dart';


// ══════════════════════════════════════════════════════
// 🎟️ ورقتا النشاط والحجز — §4.1.7 و§4.1.8 في الملفّ 14
// ══════════════════════════════════════════════════════
// 🔴 `useRootNavigator: true` — نقضٌ **مقصود** لقرارٍ سابق، بطلبٍ من المالك.
//
//    القرار السابق كان `false` محاكاةً للويب: حاجبه يقف عند ٨٠ بكسل فيبقى
//    شريط التنقّل ظاهراً وقابلاً للنقر. وهو صحيحٌ **على الويب** حيث الشريط
//    لوحٌ ملتصقٌ بالحافّة.
//
//    لكنّ شريط التطبيق **كبسولةٌ زجاجيّة طافية**، فبقاؤها فوق ورقةٍ مفتوحة
//    يبدو عطلاً في التركيب لا خياراً — وهو ما رآه المالك حرفياً. وورقة
//    الإشعارات وأوراق الطلب كلّها على الجذر أصلاً (ج3 في الملفّ 97 تحقّق
//    من تغطيتها الكاملة)، فالاستثناء هنا كان يكسر الاتّساق لا يحفظه.
//
//    والحشوة `kNavInset` أُزيلت معه: كانت تعويضاً عن شريطٍ لم يعد يعلو
//    الورقة — وبقاؤها تفتح فجوةً فارغة أسفلها.

BoxDecoration _sheetSkin() => const BoxDecoration(
      gradient: LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [Tw.gray900, Color(0xFF000000)],
      ),
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      border: Border(top: BorderSide(color: Color(0x1AFFFFFF))),
    );

Widget _grabHandle() => Center(
      child: Container(
        width: 48,
        height: 6,
        margin: const EdgeInsets.only(bottom: 16),
        decoration: BoxDecoration(
          color: const Color(0x33FFFFFF),
          borderRadius: BorderRadius.circular(999),
        ),
      ),
    );

// ══════════════════════════════════════════════════════
// (أ) ورقة تفاصيل النشاط
// ══════════════════════════════════════════════════════
/// تعيد `true` إن ضغط اللاعب «احجز الآن».
Future<bool?> showActivityDetails(
  BuildContext context, {
  required Activity activity,
  required bool booked,
  int? homeCityId,
  String? homeCityName,
}) {
  return showModalBottomSheet<bool>(
    context: context,
    useRootNavigator: true,
    backgroundColor: Colors.transparent,
    barrierColor: const Color(0xE6000000),
    isScrollControlled: true,
    constraints: BoxConstraints(
      maxWidth: 512,
      maxHeight: MediaQuery.sizeOf(context).height * 0.80,
    ),
    builder: (ctx) => _DetailsSheet(
      activity: activity,
      booked: booked,
      homeCityId: homeCityId,
      homeCityName: homeCityName,
    ),
  );
}

class _DetailsSheet extends StatelessWidget {
  const _DetailsSheet({
    required this.activity,
    required this.booked,
    this.homeCityId,
    this.homeCityName,
  });

  final Activity activity;
  final bool booked;
  final int? homeCityId;
  final String? homeCityName;

  @override
  Widget build(BuildContext context) {
    final a = activity;
    final d = Difficulty.of(a.difficulty);
    final away = !a.isBingo && isAwayCity(a.cityId, homeCityId) && a.cityName != null;

    return DecoratedBox(
      decoration: _sheetSkin(),
      child: SingleChildScrollView(
        // 🔴 حشوة سفلية بقدر شريط التنقّل: الورقة تُعرض على navigator
        //    الفرع فتمتدّ خلف الشريط، فيغطّي الشريطُ أزرارها. رأيت
        //    «احجز الآن» نصفه تحت الشريط على الجهاز.
        padding: EdgeInsets.fromLTRB(
            24, 24, 24, 24 + MediaQuery.viewPaddingOf(context).bottom),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _grabHandle(),
            Text(a.name, style: ar(18, weight: FontWeight.bold)),
            if (a.description != null) ...[
              const SizedBox(height: 4),
              Text(a.description!, style: ar(12, color: Tw.gray400)),
            ],
            const SizedBox(height: 12),
            _row('📅', _longDate(a.date)),
            if (a.locationLine != null) _row('📍', a.locationLine!),
            if (a.cityName != null) _row('🏙️', a.cityName!),
            _row('👥', '${a.bookedCount}/${a.maxPlayers} لاعب'),
            if (a.isBingo)
              _row('🎱', 'ليلة بنجو: حجزك يُدخلك اللعبة مباشرةً من الرئيسيّة', color: const Color(0xFFE7CD86))
            else
              _row(d.icon, 'مستوى ${d.label}', color: d.color),
            if (!a.isFree) _row('💰', '${a.basePrice} د.أ'),
            if (away) ...[
              const SizedBox(height: 4),
              AwayCityNote(cityName: a.cityName!, homeCityName: homeCityName, size: 11),
              const SizedBox(height: 8),
            ],
            // 🍽️ منيو المكان — الكتالوج الموحّد، استعراضٌ قبل الحجز
            if (a.hasMenu && a.locationId != null) _menuButton(context, a),
            if (a.offers.isNotEmpty) _offers(a),
            const SizedBox(height: 20),
            Row(children: [
              // يختفي كلياً إذا كان محجوزاً — لا زرّ يحجز ما هو محجوز
              if (!booked)
                Expanded(
                  child: InkWell(
                    onTap: () => Navigator.of(context).pop(true),
                    borderRadius: BorderRadius.circular(12),
                    child: Container(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(12),
                        gradient: const LinearGradient(
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                          colors: [Color(0xFFFBBF24), Color(0xFFF59E0B)],
                        ),
                      ),
                      child: Center(
                        child: Text('احجز الآن 🎟️',
                            style: ar(14,
                                color: Colors.black, weight: FontWeight.w500)),
                      ),
                    ),
                  ),
                ),
              if (!booked && a.locationMapUrl != null) const SizedBox(width: 8),
              if (a.locationMapUrl != null)
                InkWell(
                  onTap: () => Destination.classify(a.locationMapUrl).openExternal(),
                  borderRadius: BorderRadius.circular(12),
                  child: Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      color: const Color(0x14FFFFFF),
                      border: Border.all(color: const Color(0x1AFFFFFF)),
                    ),
                    child: Text('📍 الموقع', style: ar(14)),
                  ),
                ),
            ]),
          ],
        ),
      ),
    );
  }

  Widget _row(String icon, String text, {Color? color}) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(children: [
          Text(icon, style: const TextStyle(fontSize: 14)),
          const SizedBox(width: 8),
          Expanded(child: Text(text, style: ar(14, color: color ?? Tw.gray300))),
        ]),
      );

  /// يُغلق ورقة التفاصيل ثمّ يفتح المنيو — ورقتان متراكبتان تحجبان الأزرار.
  Widget _menuButton(BuildContext context, Activity a) => Padding(
        padding: const EdgeInsets.only(top: 4, bottom: 8),
        child: InkWell(
          onTap: () {
            Navigator.of(context).pop();
            showLocationMenu(context,
                locationId: a.locationId!,
                locationName: a.locationName ?? 'المكان');
          },
          borderRadius: BorderRadius.circular(16),
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(16),
              gradient: const LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [Color(0x1F10B981), Color(0x0F0D9488)],
              ),
              border: Border.all(color: const Color(0x4010B981)),
            ),
            child: Row(children: [
              const Text('🍽️', style: TextStyle(fontSize: 22)),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text('استعرض منيو ${a.locationName ?? 'المكان'}',
                        style: ar(14, color: kEmeraldText, weight: FontWeight.bold)),
                    const SizedBox(height: 2),
                    Text('الأصناف والعروض وأسعارها — الطلب يفتح قبل موعد الفعاليّة بساعة',
                        style: ar(10, color: Tw.gray500, height: 1.4)),
                  ],
                ),
              ),
              Text('←', style: ar(14, color: kEmeraldText)),
            ]),
          ),
        ),
      );

  Widget _offers(Activity a) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 12),
          Text('🎁 العروض المتاحة (سيطلب تحديدها عند الحجز):',
              style: ar(12, color: Tw.gray400, weight: FontWeight.bold)),
          const SizedBox(height: 12),
          SizedBox(
            height: 130,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              physics: const PageScrollPhysics(),
              itemCount: a.offers.length,
              separatorBuilder: (_, __) => const SizedBox(width: 12),
              itemBuilder: (_, i) => _offerCard(a.offers[i], i),
            ),
          ),
        ],
      );

  Widget _offerCard(LocationOffer o, int i) => Container(
        width: 192,
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(16),
          gradient: const LinearGradient(
            begin: Alignment.topRight,
            end: Alignment.bottomLeft,
            colors: [Color(0x0DFFFFFF), Color(0x05FFFFFF)],
          ),
          border: Border.all(color: const Color(0x1AFFFFFF)),
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(o.labelAt(i),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: ar(14, color: Tw.amber400, weight: FontWeight.bold)),
            if (o.price != null) ...[
              const SizedBox(height: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(4),
                  color: const Color(0x1AF59E0B),
                ),
                child: Text('${o.price} د.أ',
                    style: ar(10, color: Tw.amber500, weight: FontWeight.bold)),
              ),
            ],
            if (o.description != null) ...[
              const SizedBox(height: 6),
              Flexible(
                child: Text(o.description!,
                    maxLines: 3,
                    overflow: TextOverflow.ellipsis,
                    style: ar(10, color: Tw.gray400, height: 1.5)),
              ),
            ],
          ],
        ),
      );

  static String _longDate(DateTime d) =>
      '${dayNameOf(d)} ${d.day} ${monthNameOf(d)} ${d.year} • '
      '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
}

// ══════════════════════════════════════════════════════
// (ب) ورقة تأكيد الحجز
// ══════════════════════════════════════════════════════
/// ما اختاره اللاعب في ورقة التأكيد.
///
/// `offerIndex` فهرس العرض أو `null` بلا عروض. و`useLoyaltyReward` تُرسل
/// `false` حين يطفئ اللاعب تطبيق زيارته المجّانيّة على هذا الحجز — الخادم
/// يطبّقها افتراضاً، فلا تُرسل إلّا عند الإطفاء.
class BookingChoice {
  const BookingChoice({this.offerIndex, this.useLoyaltyReward = true, this.friends});
  final int? offerIndex;
  final bool useLoyaltyReward;
  /// 👥 م٥ب: «مين جاي معك؟» — `null` أو فارغة = لنفسه فقط
  final FriendsSelection? friends;
}

/// تعيد اختيار اللاعب، أو `null` إلغاءً.
Future<BookingChoice?> showBookingConfirm(
  BuildContext context, {
  required Activity activity,
  int? homeCityId,
  String? homeCityName,
  PairInvite? invitedBy,
}) {
  return showModalBottomSheet<BookingChoice>(
    context: context,
    useRootNavigator: true,
    backgroundColor: Colors.transparent,
    barrierColor: const Color(0xE6000000),
    isScrollControlled: true,
    constraints: BoxConstraints(
      maxWidth: 384,
      maxHeight: MediaQuery.sizeOf(context).height * 0.80,
    ),
    builder: (_) => _ConfirmSheet(
      invitedBy: invitedBy,
      activity: activity,
      homeCityId: homeCityId,
      homeCityName: homeCityName,
    ),
  );
}

class _ConfirmSheet extends StatefulWidget {
  const _ConfirmSheet({required this.activity, this.homeCityId, this.homeCityName, this.invitedBy});
  final PairInvite? invitedBy;
  final Activity activity;
  final int? homeCityId;
  final String? homeCityName;

  @override
  State<_ConfirmSheet> createState() => _ConfirmSheetState();
}

class _ConfirmSheetState extends State<_ConfirmSheet> {
  int? _offer;
  bool _error = false;
  final FriendsSelection _friends = FriendsSelection();

  // 🎟️ الزيارة المجّانيّة: تُطبَّق افتراضاً — من يريد ادّخارها يطفئها
  bool _useFreeVisit = true;

  /// زيارةٌ مجّانيّة جاهزة — من حمولة `/me` المحفوظة، ومقفلةٌ على المفتاح
  /// الرئيسيّ (`enabled`) ثمّ على وجود القطع لهذه الفعاليّة (مكانٌ داخل
  /// البرنامج).
  LoyaltyReward? get _freeVisit {
    final me = LoyaltyApi.instance.me;
    if (me == null || !me.enabled) return null;
    if (widget.activity.loyaltyCutoffAt == null) return null;
    return me.availableFreeVisit;
  }

  /// 🤝 العرض قائمٌ ولم يسبقه صاحبه ⟵ السؤال إلزاميّ، ومع «معي صاحبي» اسمٌ واحد على الأقلّ
  bool get _mustAsk => widget.activity.groupOffer?.pair != null && widget.invitedBy == null;
  bool get _pairReady => !_mustAsk || _friends.companion == 'solo' || (_friends.companion == 'friend' && _friends.hasNamed);

  void _confirm() {
    final a = widget.activity;
    if (!_pairReady) return;
    if (a.offers.isNotEmpty && _offer == null) {
      setState(() => _error = true);
      return;
    }
    Navigator.of(context).pop(BookingChoice(
      offerIndex: _offer,
      useLoyaltyReward: _freeVisit == null || _useFreeVisit,
      friends: _friends.isEmpty && _friends.companion == null ? null : _friends,
    ));
  }

  @override
  Widget build(BuildContext context) {
    final a = widget.activity;

    return DecoratedBox(
      decoration: _sheetSkin(),
      child: SingleChildScrollView(
        // 🔴 حشوة سفلية بقدر شريط التنقّل: الورقة تُعرض على navigator
        //    الفرع فتمتدّ خلف الشريط، فيغطّي الشريطُ أزرارها. رأيت
        //    «احجز الآن» نصفه تحت الشريط على الجهاز.
        padding: EdgeInsets.fromLTRB(
            24, 24, 24, 24 + MediaQuery.viewPaddingOf(context).bottom),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _grabHandle(),
            Center(child: Text('تأكيد الحجز', style: ar(18, weight: FontWeight.bold))),
            const SizedBox(height: 2),
            Center(
              child: Text(a.name,
                  textAlign: TextAlign.center, style: ar(14, color: Tw.gray400)),
            ),
            const SizedBox(height: 16),
            _line('📅 ${_ConfirmSheetState._date(a.date)}'),
            if (a.locationLine != null) _line('📍 ${a.locationLine}'),
            if (a.cityName != null) _line('🏙️ ${a.cityName}'),
            _line('👥 ${a.bookedCount}/${a.maxPlayers} لاعب'),
            if (!a.isFree) _line('💰 ${a.basePrice} د.أ'),
            // 🏆 تأكيد حجزٍ في مدينةٍ أخرى: يوضّح أين تُحتسب النقاط
            if (isAwayCity(a.cityId, widget.homeCityId) && a.cityName != null) ...[
              const SizedBox(height: 4),
              AwayCityNote(
                  cityName: a.cityName!, homeCityName: widget.homeCityName, size: 11),
              const SizedBox(height: 6),
            ],
            // 🎟️ حكم الختم — أخضر قبل القطع وورديّ بعده، بشرط اللعب
            if (a.loyaltyCutoffAt != null) ...[
              const SizedBox(height: 8),
              LoyaltyVerdictBox(cutoffAt: a.loyaltyCutoffAt!),
            ],
            if (_freeVisit != null && _friends.companion != 'friend') ...[
              const SizedBox(height: 10),
              _freeVisitBox(_freeVisit!),
            ],
            // 👥 م٥ب: مين جاي معك؟ — والعرض يظهر بسعره من الخادم
            if (widget.invitedBy != null) PairExpectedNote(invite: widget.invitedBy!),
            if (_mustAsk)
              PairQuestion(
                pair: a.groupOffer!.pair!,
                value: _friends.companion,
                onChanged: (v) => setState(() {
                  _friends.companion = v;
                  if (v == 'solo') { _friends.keys.clear(); _friends.newFriends.clear(); _friends.companions = 0; }
                }),
              ),
            if (widget.invitedBy == null && (!_mustAsk || _friends.companion == 'friend'))
              FriendsPicker(activity: a, selection: _friends, startOpen: _mustAsk, onChanged: () => setState(() {})),
            if (a.offers.isNotEmpty) _offerPicker(a),
            if (_error) ...[
              const SizedBox(height: 12),
              Center(
                child: Text('⚠️ يرجى اختيار عرض قبل تأكيد الحجز',
                    style: ar(12,
                        color: const Color(0xFFF87171), weight: FontWeight.bold)),
              ),
            ],
            // 🍽️ MENU-2: المنيو **داخل ورقة التأكيد** أيضاً — من ضغط
            //    «احجز» من البطاقة مباشرةً لا يمرّ بورقة التفاصيل، فيلتزم
            //    بحجزٍ دون أن يرى ما يُقدَّم في المكان.
            if (a.hasMenu && a.locationId != null) ...[
              const SizedBox(height: 14),
              GestureDetector(
                onTap: () => showLocationMenu(context,
                    locationId: a.locationId!,
                    locationName: a.locationName ?? 'المكان'),
                behavior: HitTestBehavior.opaque,
                child: Container(
                  padding: const EdgeInsets.symmetric(vertical: 11),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(12),
                    color: const Color(0x1410B981),
                    border: Border.all(color: const Color(0x3310B981)),
                  ),
                  child: Text('🍽️ استعرض منيو المكان قبل الحجز',
                      style: ar(12.5,
                          color: kEmeraldText, weight: FontWeight.w700)),
                ),
              ),
            ],
            const SizedBox(height: 20),
            Row(children: [
              Expanded(
                child: InkWell(
                  onTap: () => Navigator.of(context).pop(),
                  borderRadius: BorderRadius.circular(12),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      color: const Color(0x0DFFFFFF),
                      border: Border.all(color: const Color(0x14FFFFFF)),
                    ),
                    child: Center(child: Text('إلغاء', style: ar(14, color: Tw.gray400))),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: InkWell(
                  onTap: _confirm,
                  borderRadius: BorderRadius.circular(12),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      gradient: LinearGradient(
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                        colors: _pairReady
                            ? const [Color(0xFFFBBF24), Color(0xFFF59E0B)]
                            : const [Color(0x66FBBF24), Color(0x66F59E0B)],
                      ),
                    ),
                    child: Center(
                      child: Text(_pairReady ? '✅ تأكيد الحجز' : (_friends.companion == null ? 'جاوب السؤال أوّل' : 'اختار صاحبك'),
                          style: ar(14, color: Colors.black, weight: FontWeight.w500)),
                    ),
                  ),
                ),
              ),
            ]),
          ],
        ),
      ),
    );
  }

  Widget _line(String t) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Text(t, style: ar(14, color: Tw.gray300)),
      );

  /// 🎟️ «لديك زيارة مجّانيّة» مع مفتاح تطبيقها — مفعّلٌ افتراضاً.
  Widget _freeVisitBox(LoyaltyReward r) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(12),
          color: const Color(0x1AF59E0B),
          border: Border.all(color: const Color(0x59F59E0B)),
        ),
        child: Row(children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('🎟️ لديك زيارة مجّانيّة من بطاقة ${periodMonthName(r.period)}',
                    style: ar(12.5, color: Tw.amber400, weight: FontWeight.w700)),
                const SizedBox(height: 2),
                Text(
                  _useFreeVisit
                      ? 'ستُطبَّق على هذا الحجز — رسم اللعبة ٠ د.أ'
                      : 'لن تُطبَّق — تبقى لحجزٍ قادم',
                  style: ar(10.5, color: Tw.gray400),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Switch(
            value: _useFreeVisit,
            onChanged: (v) => setState(() => _useFreeVisit = v),
            activeThumbColor: Colors.black,
            activeTrackColor: Tw.amber400,
            inactiveThumbColor: Tw.gray400,
            inactiveTrackColor: const Color(0x33FFFFFF),
            trackOutlineColor: WidgetStateProperty.all(Colors.transparent),
          ),
        ]),
      );

  Widget _offerPicker(Activity a) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 16),
          Text.rich(TextSpan(children: [
            TextSpan(
                text: '🎁 اختر العرض المناسب لك ',
                style: ar(12, color: Tw.gray400, weight: FontWeight.bold)),
            TextSpan(
                text: '*',
                style: ar(12,
                    color: const Color(0xFFF87171), weight: FontWeight.bold)),
            TextSpan(text: ':', style: ar(12, color: Tw.gray400)),
          ])),
          const SizedBox(height: 8),
          ConstrainedBox(
            constraints:
                BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.30),
            child: ListView.separated(
              shrinkWrap: true,
              itemCount: a.offers.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (_, i) => _offerOption(a.offers[i], i),
            ),
          ),
        ],
      );

  Widget _offerOption(LocationOffer o, int i) {
    final on = _offer == i;
    return InkWell(
      // 🔴 نقر الخيار المحدَّد **يلغيه**. لا Radio قياسيّ: لا يدعم الإلغاء،
      //    ولاعبٌ اختار بالخطأ ولا يجد كيف يتراجع سيغلق الورقة كلها.
      onTap: () => setState(() {
        _offer = on ? null : i;
        _error = false;
      }),
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(16),
          color: on ? const Color(0x1AF59E0B) : const Color(0x0DFFFFFF),
          border: Border.all(
              color: on ? Tw.amber500 : const Color(0x1AFFFFFF)),
          boxShadow: on
              ? [const BoxShadow(color: Color(0x26F59E0B), blurRadius: 15)]
              : null,
        ),
        child: Row(children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(o.labelAt(i),
                    style: ar(14,
                        color: on ? Tw.amber400 : Tw.gray300,
                        weight: on ? FontWeight.bold : FontWeight.w400)),
                if (o.price != null) ...[
                  const SizedBox(height: 4),
                  Text('${o.price} د.أ',
                      style: ar(10, color: const Color(0xCCF59E0B))),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          Container(
            width: 20,
            height: 20,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: on ? const Color(0x33F59E0B) : const Color(0x80000000),
              border: Border.all(color: on ? Tw.amber500 : Tw.gray600, width: 2),
            ),
            child: on
                ? Center(
                    child: Container(
                      width: 10,
                      height: 10,
                      decoration: const BoxDecoration(
                          shape: BoxShape.circle, color: Tw.amber400),
                    ),
                  )
                : null,
          ),
        ]),
      ),
    );
  }

  static String _date(DateTime d) =>
      '${dayNameOf(d)} ${d.day} ${monthNameOf(d)} • '
      '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
}
