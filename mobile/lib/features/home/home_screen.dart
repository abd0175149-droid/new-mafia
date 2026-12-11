import 'dart:async';
import 'dart:ui' as ui;

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../core/ui/glass.dart';

import '../../app/router.dart';
import '../guide/guide_entries.dart';
import '../guide/guide_targets.dart';
import '../../app/theme/theme.dart';
import '../../core/api/api_client.dart';
import '../../core/api/loyalty_api.dart';
import '../../core/cities/city_service.dart';
import '../../core/cities/city_widgets.dart';
import '../../core/location/location_service.dart';
import '../../core/notifications/inbox_service.dart';
import '../../core/storage/session_store.dart';
import '../staff/admin_webview_screen.dart';
import '../launch/launch_entry_card.dart';
import '../bingo/bingo_entry_card.dart';
import 'wa_family_card.dart';
import '../games/games_widgets.dart' show BingoPill;
import '../../models/fnb.dart';
import '../../models/home.dart';
import '../../models/player.dart';
import '../../models/profile.dart' show Standing;
import '../gates/home_city_sheet.dart';
import '../loyalty/loyalty_widgets.dart';
import '../notifications/inbox_sheet.dart';
import '../shell/chips_balance_pill.dart';
import '../profile/profile_palette.dart';

// ══════════════════════════════════════════════════════
// 🏠 الرئيسية — الملفّ 12
// ══════════════════════════════════════════════════════
// مبنيّ منها: صف الرأس · بطاقة البروفايل بشريط الخبرة · شبكة الإحصاءات ·
// الأنشطة القادمة · زرّ التواصل · بطاقة طلب المطعم (§4.11).
//
// 📌 مؤجَّل بوعي، لا منسيّ:
//    لوحة الموظّف (§4.6) وبطاقة اللعبة النشطة (§4.8) وغرف الحجوزات
//    (§4.9) والاستضافة عن بُعد (§4.12) وخلاصة الأصدقاء (§4.15).
//    أوّلها يحتاج تنقّلاً إلى واجهات ويب، وثانيها طبقة اللعب في M4.

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  HomeProfile? _profile;
  List<UpcomingActivity> _upcoming = const [];
  List<FriendSession> _feed = const [];
  // 🍽️ منيو المكان («الرفّ»): سياقٌ مفتوح أو حجزٌ قادم — البطاقة في الحالتين
  FnbContextResult? _fnb;
  List<FnbMenuItem> _fnbQuick = const [];   // رفٌّ مصغّر: ٣ أصنافٍ من أقسامٍ مختلفة
  int _fnbTotal = 0, _fnbBundles = 0, _fnbOpen = 0;
  bool _loading = true;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = SessionStore.instance.player?.id;
    if (id == null) return;
    setState(() { _loading = true; _failed = false; });

    // النداءان مستقلّان: فشل الأنشطة لا يُفرغ البطاقة، وفشل الملفّ لا
    // يُخفي الأنشطة. تجميعهما في Future.wait يجعل أضعفهما يُسقط الاثنين.
    final profile = ApiClient.instance
        .get('/api/player/$id/profile')
        .then((r) => r is Map ? HomeProfile.fromJson(Map<String, dynamic>.from(r)) : null)
        .catchError((_) => null);

    final acts = ApiClient.instance
        .get('/api/player-app/activities/upcoming', query: {'playerId': id})
        .then((r) {
          final list = (r is Map ? r['activities'] : null) as List? ?? const [];
          return list
              .take(3)   // حدّ أقصى ثلاثة — المواصفة
              .map((e) => UpcomingActivity.fromJson(Map<String, dynamic>.from(e as Map)))
              .toList();
        })
        .catchError((_) => <UpcomingActivity>[]);

    // 👥 FEED-1: أخبار الأصدقاء — نداءٌ رابع مستقلّ بالمنطق نفسه.
    final feed = ApiClient.instance
        .get('/api/player-app/$id/following-feed')
        .then((r) => FriendSession.group(
            (r is Map ? r['feed'] : null) as List? ?? const []))
        .catchError((_) => <FriendSession>[]);

    // سياق الطلب نداءٌ ثالث مستقلّ: بطاقةٌ مشروطة، وفشلها يعني غيابها
    // لا سقوط الصفحة.
    final fnb = ApiClient.instance
        .get('/api/fnb/context')
        .then((r) => r is Map && r['success'] == true
            ? FnbContextResult.fromJson(Map<String, dynamic>.from(r))
            : null)
        .catchError((_) => null);

    // 🎟️ بطاقة الولاء — نداءٌ مستقلّ آخر. اللافتة تستمع إلى `LoyaltyApi`
    //    بنفسها فلا تحتاج نتيجةً هنا؛ وفشله أو `enabled:false` يعني غيابها.
    final loyalty = LoyaltyApi.instance.refresh();

    final p = await profile;
    final a = await acts;
    final f = await fnb;
    final fd = await feed;
    await loyalty;
    if (!mounted) return;
    setState(() {
      _profile = p;
      _upcoming = a;
      _fnb = f;
      _feed = fd;
      _loading = false;
      _failed = p == null;
    });
    if (f != null && f.hasAny) unawaited(_loadFnbShelf(f));

    // 🏙️ «أين تلعب عادةً؟» — مرّةً لمن لا مدينةَ له. الدالّة تقرّر بنفسها
    //    (علامة «سُئل»، عدد المدن، خلوّ الجذر من أوراقٍ أخرى) ولا تحجب شيئاً.
    if (p != null) unawaited(_maybeAskHomeCity(p));
  }

  Future<void> _maybeAskHomeCity(HomeProfile p) async {
    if (p.homeCityId != null) return;
    await maybeShowHomeCitySheet(
      context,
      homeCityId: p.homeCityId,
      onSaved: (_, __) {
        // الحبّة والافتراضيّات تقرأ المدينة من البروفايل — نعيد جلبه
        if (mounted) _load();
      },
    );
  }

  /// 🍽️ الرفّ المصغّر: أوّل صنفٍ من ثلاثة أقسامٍ مختلفة (النقطة العامّة بلا
  /// حصص النادي) + عدد الطلبات المفتوحة. فشله يعني بطاقةً بلا رفٍّ لا سقوطها.
  Future<void> _loadFnbShelf(FnbContextResult f) async {
    final locId = f.locationId;
    if (locId != null) {
      try {
        final r = await ApiClient.instance.get('/api/player-app/locations/$locId/menu');
        if (mounted && r is Map && r['success'] == true) {
          final all = (r['items'] as List? ?? const [])
              .whereType<Map>()
              .map((e) => FnbMenuItem.fromJson(Map<String, dynamic>.from(e)))
              .toList();
          final seen = <String>{};
          final quick = <FnbMenuItem>[];
          for (final it in all) {
            if (it.isBundle) continue;
            if (!seen.add('${it.category}|${it.subcategory}')) continue;
            quick.add(it);
            if (quick.length == 3) break;
          }
          setState(() {
            _fnbQuick = quick;
            _fnbTotal = all.where((i) => !i.isBundle).length;
            _fnbBundles = all.where((i) => i.isBundle).length;
          });
        }
      } catch (_) {}
    }
    final c = f.context;
    if (c != null) {
      try {
        final r = await ApiClient.instance
            .get('/api/fnb/my-orders', query: {'activityId': c.activityId});
        if (mounted && r is Map && r['success'] == true) {
          setState(() => _fnbOpen = (r['orders'] as List? ?? const [])
              .whereType<Map>()
              .where((o) => o['status'] == 'new' || o['status'] == 'preparing')
              .length);
        }
      } catch (_) {}
    }
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        onRefresh: _load,
        color: const Color(0xFFF59E0B),
        backgroundColor: Noir.charcoal,
        child: ListView(
          padding: EdgeInsets.fromLTRB(
              context.pagePadding, 12, context.pagePadding, 96),
          children: [
            _header(),
            const SizedBox(height: 12),
            if (_loading) const _Loading()
            else if (_failed) _error()
            else ...[
              // 🕴️ لمن أجّل جولة «الليلة الأولى» أو توقّف في منتصفها
              const GuideHomeBanner(),
              // 🎬 باب ليلة الإطلاق — يوم الإطلاق وحده (والأدمن دائماً للتجربة)
              const LaunchEntryCard(),
              // 🎱 باب البنجو — حين تُفتح أبواب ليلة بنجو حجزها اللاعب (يدخل بلا رمز)
              const BingoEntryCard(),
              // 🌹 «تعرّف على العيلة» — في وضع العيلة وحده، وتختفي حين يسلّم على الكلّ ويأخذ هديّته
              const WaFamilyCard(),
              GuideTarget(id: 'home-card', child: _ProfileCard(profile: _profile!)),
              const SizedBox(height: 16),
              _StatsGrid(stats: _profile!.stats),
              // 🌐 الاستضافة عن بُعد — يظهر للحسابات المصرّح لها وحدها
              //    (players.can_host_remote يضبطها الأدمن). الخادم يفرضها
              //    ثانيةً عند room:create-remote، فإخفاؤه هنا تجربةٌ لا أمان.
              if (_profile!.canHostRemote) ...[
                const SizedBox(height: 16),
                const _HostRoomButton(),
              ],
              if (_upcoming.isNotEmpty) ...[
                const SizedBox(height: 20),
                _UpcomingSection(items: _upcoming),
              ],
              if (_fnb?.hasAny == true) ...[
                const SizedBox(height: 20),
                _FnbCard(
                  fnb: _fnb!,
                  quick: _fnbQuick,
                  total: _fnbTotal,
                  bundles: _fnbBundles,
                  open: _fnbOpen,
                ),
              ],
              // 👥 FEED-1: يُعرض حين توجد أخبارٌ فقط — قسمٌ فارغٌ يدعو
              //    للمتابعة على كلّ زيارة إزعاجٌ لا تشجيع.
              if (_feed.isNotEmpty) ...[
                const SizedBox(height: 20),
                FriendsFeedSection(items: _feed),
              ],
              // 🎟️ بطاقة الولاء — فراغها العلويّ داخلها، فتزول كلّها حين
              //    تكون الميزة معطّلة (المفتاح الرئيسيّ).
              const LoyaltyHomeBanner(topGap: 20),
              // 🏦 HOME-2: لافتة الخزنة. حبّة الرصيد في الترويسة بابٌ صغير
              //    مخبوء — من لا يعرف أنها تُنقر لا يجد المتجر من هنا أبداً.
              const SizedBox(height: 20),
              const _StoreBanner(),
              // 🧑‍💼 STAFF-1: لوحة الموظّف — لمن حسابه مرتبطٌ بحساب موظّف.
              if (SessionStore.instance.staff != null) ...[
                const SizedBox(height: 20),
                _StaffPanel(staff: SessionStore.instance.staff!),
              ],
              // 📣 SOCIAL-1: قنوات النادي والدعم.
              const SizedBox(height: 20),
              const _SocialSection(),
            ],
          ],
        ),
      ),
    );
  }

  Widget _header() => const Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          ChipsBalancePill(),
          _BellButton(),
        ],
      );

  Widget _error() => Padding(
        padding: const EdgeInsets.symmetric(vertical: 48),
        child: Column(children: [
          Text('تعذّر تحميل بياناتك', style: Theme.of(context).textTheme.bodyMedium),
          const SizedBox(height: 12),
          FilledButton(onPressed: _load, child: const Text('أعد المحاولة')),
        ]),
      );
}

class _Loading extends StatelessWidget {
  const _Loading();
  @override
  Widget build(BuildContext context) => const Padding(
        padding: EdgeInsets.symmetric(vertical: 64),
        child: Center(
          child: SizedBox(
            width: 32, height: 32,
            child: CircularProgressIndicator(strokeWidth: 2, color: Color(0xFFF59E0B)),
          ),
        ),
      );
}

/// جرس الإشعارات وشارته — الملفّ 19.
class _BellButton extends StatelessWidget {
  const _BellButton();

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        // نسخة واحدة يستمع إليها الجرس والصندوق — العدّ لا يفترقان فيه
        animation: InboxService.instance,
        builder: (_, __) {
          final unread = InboxService.instance.unreadCount;
          return InkWell(
            onTap: () => showInbox(context),
            borderRadius: NoirRadius.soft,
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                // زجاجٌ موحّد مع الشريط السفليّ — ودجت لا Platform View
                const SizedBox(
                  width: 42,
                  height: 42,
                  child: GlassChip(
                    radius: 14,
                    padding: EdgeInsets.zero,
                    child: Center(child: Text('🔔', style: TextStyle(fontSize: 20))),
                  ),
                ),
                if (unread > 0)
                  // 🔴 `Positioned` لا `PositionedDirectional`: الشارة عنصر
                  //    بصريّ لا نصّيّ، وموضعها أعلى-يمين الأيقونة في كل اتجاه.
                  Positioned(
                    top: -4,
                    right: -4,
                    child: Container(
                      constraints: const BoxConstraints(minWidth: 20),
                      height: 20,
                      padding: const EdgeInsets.symmetric(horizontal: 5),
                      decoration: BoxDecoration(
                        color: const Color(0xFFEF4444),
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Center(
                        child: Text(InboxService.instance.badgeText,
                            style: const TextStyle(
                                fontFamily: 'Tajawal',
                                fontSize: 11,
                                fontWeight: FontWeight.bold,
                                color: Colors.white,
                                letterSpacing: 0)),
                      ),
                    ),
                  ),
              ],
            ),
          );
        },
      );
}

// ══════════════════════════════════════════════════════
// §4.5 بطاقة البروفايل
// ══════════════════════════════════════════════════════
class _ProfileCard extends StatelessWidget {
  const _ProfileCard({required this.profile});
  final HomeProfile profile;

  @override
  Widget build(BuildContext context) {
    final r = RankInfo.of(profile.progression.rankTier);
    final pr = profile.progression;

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        gradient: const LinearGradient(
          begin: Alignment.topLeft, end: Alignment.bottomRight,
          colors: [Color(0x14FBBF24), Color(0xE6050505)],
        ),
        border: Border.all(color: const Color(0x26FBBF24)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(children: [
            _Avatar(url: profile.avatarUrl),
            const SizedBox(width: 16),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('أهلاً ${profile.name} 👋',
                      maxLines: 1, overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          fontFamily: 'Tajawal', fontSize: 18,
                          fontWeight: FontWeight.bold, color: Colors.white, letterSpacing: 0)),
                  const SizedBox(height: 2),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(
                      color: const Color(0x26FBBF24),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    // 🏙️ الحبّة تذكر المدينة الأساسيّة حين تُعرف: «كابو • Lv.7 • عمّان»
                    child: Text(
                        '${r.badge} ${r.nameAr} • Lv.${pr.level}'
                        '${profile.homeCityName != null ? ' • ${profile.homeCityName}' : ''}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                            fontFamily: 'Tajawal', fontSize: 12,
                            color: Color(0xFFFBBF24), letterSpacing: 0)),
                  ),
                ],
              ),
            ),
          ]),
          const SizedBox(height: 16),
          // شريط الخبرة
          Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            Text('XP ${pr.xp}', style: _xpLabel),
            Text('${pr.nextLevelXP}', style: _xpLabel),
          ]),
          const SizedBox(height: 4),
          ClipRRect(
            borderRadius: BorderRadius.circular(999),
            child: SizedBox(
              height: 6,
              child: Stack(children: [
                const ColoredBox(color: Color(0x0DFFFFFF), child: SizedBox.expand()),
                // يتحرّك من صفر عند الدخول — القيمة تُقرأ لا تُقفز
                TweenAnimationBuilder<double>(
                  tween: Tween(begin: 0, end: pr.xpProgress / 100),
                  duration: const Duration(milliseconds: 300),
                  curve: Curves.easeOut,
                  builder: (_, v, __) => FractionallySizedBox(
                    widthFactor: v.clamp(0, 1),
                    heightFactor: 1,   // بدونها ارتفاع التعبئة صفر — انظر ProgressBar
                    child: const DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(colors: [Color(0xFFFBBF24), Color(0xFFEF4444)]),
                      ),
                    ),
                  ),
                ),
              ]),
            ),
          ),
          // 🏙️ «رتبتي في المدن» — لمن له صفٌّ في أكثر من مدينة فقط؛ لاعب
          //    المدينة الواحدة يرى البطاقة كما هي اليوم تماماً.
          if (profile.standings.length > 1) ...[
            const SizedBox(height: 14),
            _StandingsRow(standings: profile.standings, homeCityId: profile.homeCityId),
          ],
        ],
      ),
    );
  }

  static const _xpLabel = TextStyle(
      fontFamily: 'Tajawal', fontSize: 10, color: Color(0xFF6B7280), letterSpacing: 0);
}

/// صفّ بطاقاتٍ مصغّرة: مدينة، شارة الرتبة واسمها، وRR بلون المدينة.
/// الأساسيّة أوّلاً (القائمة تصل مرتّبةً هكذا من النموذج).
class _StandingsRow extends StatelessWidget {
  const _StandingsRow({required this.standings, required this.homeCityId});

  final List<Standing> standings;
  final int? homeCityId;

  @override
  Widget build(BuildContext context) {
    final svc = CityService.instance;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text('🏙️ رتبتي في المدن',
            style: TextStyle(
                fontFamily: 'Tajawal', fontSize: 11,
                color: Color(0xFF9CA3AF), letterSpacing: 0)),
        const SizedBox(height: 6),
        Row(children: [
          for (var i = 0; i < standings.length; i++) ...[
            if (i > 0) const SizedBox(width: 8),
            Expanded(child: _tile(standings[i], svc)),
          ],
        ]),
      ],
    );
  }

  Widget _tile(Standing s, CityService svc) {
    final r = RankInfo.of(s.rankTier);
    final accent = svc.accentFor(s.cityId);
    final text = svc.textFor(s.cityId);
    final home = s.cityId == homeCityId;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        color: accent.withValues(alpha: 0.08),
        border: Border.all(color: accent.withValues(alpha: 0.25)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text('${home ? '🏠 ' : ''}${s.cityName}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                  fontFamily: 'Tajawal', fontSize: 10,
                  color: text, letterSpacing: 0, fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Row(children: [
            Text(r.badge, style: const TextStyle(fontSize: 14)),
            const SizedBox(width: 4),
            Flexible(
              child: Text(r.nameAr,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                      fontFamily: 'Tajawal', fontSize: 11,
                      color: Colors.white, letterSpacing: 0)),
            ),
          ]),
          const SizedBox(height: 2),
          // الرقم واللاحقة مقطعٌ واحد بالاتجاه اللاتينيّ — وإلا انقلبت القراءة
          Directionality(
            textDirection: ui.TextDirection.ltr,
            child: Text('${s.rankRR} RR',
                style: TextStyle(
                    fontFamily: 'Tajawal', fontSize: 12, fontWeight: FontWeight.w900,
                    color: text, letterSpacing: 0,
                    fontFeatures: const [FontFeature.tabularFigures()])),
          ),
        ],
      ),
    );
  }
}

class _Avatar extends StatelessWidget {
  const _Avatar({required this.url});
  final String? url;

  @override
  Widget build(BuildContext context) {
    // 🖼️ المسار قد يصل نسبياً (`/uploads/…`) — يُحلّ عبر البوّابة الوحيدة
    final abs = ApiClient.instance.upload(url);
    return Container(
      width: 64, height: 64,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: Border.all(color: const Color(0x66FBBF24), width: 3),
        gradient: const LinearGradient(
          begin: Alignment.topLeft, end: Alignment.bottomRight,
          colors: [Color(0xFF1A1A1A), Color(0xFF2A2A2A)],
        ),
        boxShadow: const [BoxShadow(color: Color(0x1AFBBF24), blurRadius: 12)],
      ),
      clipBehavior: Clip.antiAlias,
      child: abs.isEmpty
          ? const Center(child: Text('🎭', style: TextStyle(fontSize: 30)))
          : CachedNetworkImage(
              imageUrl: abs,
              fit: BoxFit.cover,
              errorWidget: (_, __, ___) =>
                  const Center(child: Text('🎭', style: TextStyle(fontSize: 30))),
            ),
    );
  }
}

// ══════════════════════════════════════════════════════
// §4.7 شبكة الإحصاءات
// ══════════════════════════════════════════════════════
class _StatsGrid extends StatelessWidget {
  const _StatsGrid({required this.stats});
  final PlayerStats stats;

  @override
  Widget build(BuildContext context) {
    // الترتيب في RTL يبدأ من اليمين تلقائياً — لا تعكس المصفوفة
    final cells = <(String, String, Color)>[
      ('مباريات', '${stats.totalMatches}', const Color(0xFFFBBF24)),
      ('فوز', '${stats.winRate}%', const Color(0xFF22C55E)),
      ('نجاة', '${stats.survivalRate}%', const Color(0xFF3B82F6)),
      ('سلسلة', '${stats.longestWinStreak}', const Color(0xFFF97316)),
    ];

    return Row(
      children: [
        for (var i = 0; i < cells.length; i++) ...[
          if (i > 0) const SizedBox(width: 8),
          Expanded(child: _StatCell(label: cells[i].$1, value: cells[i].$2, color: cells[i].$3)),
        ],
      ],
    );
  }
}

class _StatCell extends StatelessWidget {
  const _StatCell({required this.label, required this.value, required this.color});
  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: const Color(0x08FFFFFF),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: const Color(0x0FFFFFFF)),
        ),
        child: Column(children: [
          Text(value,
              style: TextStyle(
                  fontFamily: 'Tajawal', fontSize: 18, fontWeight: FontWeight.bold,
                  color: color, letterSpacing: 0)),
          const SizedBox(height: 2),
          Text(label,
              style: const TextStyle(
                  fontFamily: 'Tajawal', fontSize: 10, color: Color(0xFF6B7280), letterSpacing: 0)),
        ]),
      );
}

// ══════════════════════════════════════════════════════
// §4.13 الأنشطة القادمة
// ══════════════════════════════════════════════════════
class _UpcomingSection extends StatelessWidget {
  const _UpcomingSection({required this.items});
  final List<UpcomingActivity> items;

  static const _difficulty = <String, (String, Color)>{
    'easy': ('🟢 سهل', Color(0xFF22C55E)),
    'medium': ('🟡 متوسط', Color(0xFFF59E0B)),
    'hard': ('🔴 صعب', Color(0xFFEF4444)),
    'expert': ('🟣 خبير', Color(0xFFA855F7)),
  };

  @override
  Widget build(BuildContext context) {
    // التاريخ بتقويم عربيّ أردنيّ — «الجمعة، ٢٤ تموز»
    final fmt = DateFormat('EEEE، d MMMM', 'ar_JO');

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            const Text('📅 أنشطة قادمة',
                style: TextStyle(
                    fontFamily: 'Tajawal', fontSize: 14,
                    fontWeight: FontWeight.w600, color: Colors.white, letterSpacing: 0)),
            // 🔴 HOME-1: كان نصّاً ساكناً يوحي بالنقر ولا يستجيب — وعدٌ
            //    بصريّ لا يفي، وأسوأ من غيابه.
            GestureDetector(
              onTap: () => navigateTo(Routes.games),
              behavior: HitTestBehavior.opaque,
              child: const Padding(
                padding: EdgeInsets.symmetric(horizontal: 4, vertical: 6),
                child: Text('عرض الكل ←',
                    style: TextStyle(
                        fontFamily: 'Tajawal', fontSize: 10,
                        color: Color(0xE6F59E0B), letterSpacing: 0)),
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        for (final a in items) ...[
          // 🔴 HOME-1: الصفّ قابلٌ للنقر — ينقل إلى تبويب الألعاب مركّزاً
          //    على هذا النشاط، حيث التفاصيل والحجز. كان `Container` صامتاً
          //    يبدو قابلاً للنقر ولا يفعل شيئاً.
          GestureDetector(
            onTap: () => navigateTo('${Routes.games}?activityId=${a.id}'),
            behavior: HitTestBehavior.opaque,
            child: Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0x08FFFFFF),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0x0FFFFFFF)),
            ),
            child: Row(children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Flexible(
                        child: Text(a.name,
                            maxLines: 1, overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                fontFamily: 'Tajawal', fontSize: 14,
                                color: Colors.white, letterSpacing: 0)),
                      ),
                      const SizedBox(width: 8),
                      a.isBingo ? const BingoPill(size: 8) : _difficultyPill(a.difficulty),
                      // 🏙️ وسم المدينة — يفسّر أيَّ رتبةٍ تتحرّك بهذه الليلة
                      if (a.cityName != null) ...[
                        const SizedBox(width: 6),
                        CityTag(cityId: a.cityId, name: a.cityName!, size: 8, icon: false),
                      ],
                    ]),
                    const SizedBox(height: 2),
                    Text(
                      '${fmt.format(a.date)}${a.locationName != null ? ' • 📍 ${a.locationName}' : ''}',
                      style: const TextStyle(
                          fontFamily: 'Tajawal', fontSize: 10,
                          color: Color(0xFF6B7280), letterSpacing: 0),
                    ),
                    const SizedBox(height: 2),
                    Text('👥 ${a.bookedCount}/${a.maxPlayers} لاعب',
                        style: const TextStyle(
                            fontFamily: 'Tajawal', fontSize: 10,
                            color: Color(0xFF4B5563), letterSpacing: 0)),
                  ],
                ),
              ),
              const Text('🎟️', style: TextStyle(fontSize: 12)),
            ]),
            ),
          ),
        ],
      ],
    );
  }

  Widget _difficultyPill(String d) {
    final (label, color) = _difficulty[d] ?? _difficulty['medium']!;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(label,
          style: TextStyle(fontFamily: 'Tajawal', fontSize: 8, color: color, letterSpacing: 0)),
    );
  }
}

// ══════════════════════════════════════════════════════
// 👥 FEED-1 — أخبار الأصدقاء
// ══════════════════════════════════════════════════════
// 🔴 الخادم يعيد صفّاً لكلّ **مباراة** والتجميع في العميل: خمسُ مبارياتٍ
//    في ليلةٍ واحدة خبرٌ واحد لا خمسة أخبارٍ متطابقة تُغرق القائمة.
/// 🔴 عامّةٌ لأجل الاختبار: طيُّ القسم وبقاءُ اختياره سلوكٌ يستحقّ حارساً،
/// وحارسُه يحتاج بناءها مباشرةً بلا شاشةٍ كاملة وجلسةٍ وشبكة.
class FriendsFeedSection extends StatefulWidget {
  const FriendsFeedSection({super.key, required this.items});

  final List<FriendSession> items;

  @override
  State<FriendsFeedSection> createState() => _FriendsFeedState();
}

class _FriendsFeedState extends State<FriendsFeedSection> {
  /// 🔴 يُحفظ الاختيار: قسمٌ طواه اللاعب يجب أن يبقى مطويّاً في الزيارة
  ///    التالية — وإلّا صار الطيّ إزعاجاً يتكرّر كلّ مرّة.
  static const _kOpen = 'home_feed_open';

  bool _open = true;
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    unawaited(_restore());
  }

  Future<void> _restore() async {
    try {
      final p = await SharedPreferences.getInstance();
      if (!mounted) return;
      setState(() {
        _open = p.getBool(_kOpen) ?? true;
        _ready = true;
      });
    } catch (_) {
      // تعذّر القراءة ⇒ مفتوحٌ افتراضاً. الطيّ تفضيلٌ لا حالةُ بيانات.
      if (mounted) setState(() => _ready = true);
    }
  }

  Future<void> _toggle() async {
    setState(() => _open = !_open);
    try {
      (await SharedPreferences.getInstance()).setBool(_kOpen, _open);
    } catch (_) {
      // فشلُ الحفظ لا يمنع الطيّ الآن — يعود مفتوحاً في الجلسة التالية فقط.
    }
  }

  @override
  Widget build(BuildContext context) {
    final fmt = DateFormat('EEEE d MMMM', 'ar_JO');
    // حدٌّ أقصى ثمانية كما الويب — الرئيسيّة ليست سجلّاً.
    final shown = widget.items.take(8).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // الترويسة زرٌّ كامل: مساحةُ اللمس السطر كلّه لا السهم وحده.
        GestureDetector(
          onTap: _toggle,
          behavior: HitTestBehavior.opaque,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 2),
            child: Row(children: [
              const Expanded(
                child: Text('👥 أخبار أصدقائك',
                    style: TextStyle(
                        fontFamily: 'Tajawal',
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: Colors.white,
                        letterSpacing: 0)),
              ),
              // عدّادٌ يُغني عن الفتح حين يكون المطلوب نظرةً سريعة.
              Text('${shown.length}',
                  style: const TextStyle(
                      fontFamily: 'Tajawal',
                      fontSize: 11,
                      color: Color(0xFF6B7280),
                      letterSpacing: 0)),
              const SizedBox(width: 6),
              AnimatedRotation(
                turns: _open ? 0 : -0.25,
                duration: const Duration(milliseconds: 200),
                child: const Icon(Icons.keyboard_arrow_down,
                    size: 18, color: Color(0xFF6B7280)),
              ),
            ]),
          ),
        ),
        // 🔴 لا يُرسم المحتوى قبل قراءة التفضيل: ظهورٌ ثمّ طيٌّ فوريّ يبدو
        //    وميضاً في كلّ فتحةٍ للرئيسيّة.
        // 🔴 `AnimatedSize` مع إزالةٍ فعليّة لا `AnimatedCrossFade`: الأخير
        //    **يبني الطفلين معاً** ويُخفي أحدهما بصرياً — فيبقى المحتوى
        //    المطويّ في الشجرة، يقرؤه قارئ الشاشة ويُهدر بناؤه.
        if (_ready)
          AnimatedSize(
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
            alignment: Alignment.topCenter,
            child: _open
                ? _list(shown, fmt)
                : const SizedBox(width: double.infinity),
          ),
      ],
    );
  }

  Widget _list(List<FriendSession> shown, DateFormat fmt) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 12),
        for (final f in shown)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: const Color(0x08FFFFFF),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0x0FFFFFFF)),
              ),
              child: Row(children: [
                CircleAvatar(
                  radius: 17,
                  backgroundColor: const Color(0xFF1A1A1A),
                  backgroundImage: (f.avatarUrl?.isNotEmpty ?? false)
                      ? NetworkImage(ApiClient.instance.upload(f.avatarUrl!))
                      : null,
                  child: (f.avatarUrl?.isEmpty ?? true)
                      ? const Text('🎭', style: TextStyle(fontSize: 14))
                      : null,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(f.playerName.isEmpty ? 'لاعب' : f.playerName,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                              fontFamily: 'Tajawal',
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                              color: Colors.white,
                              letterSpacing: 0)),
                      const SizedBox(height: 2),
                      Text(
                        f.date == null
                            ? f.matchesAr
                            : 'لعب ${fmt.format(f.date!)} — ${f.matchesAr}',
                        style: const TextStyle(
                            fontFamily: 'Tajawal',
                            fontSize: 10,
                            color: Color(0xFF6B7280),
                            letterSpacing: 0),
                      ),
                    ],
                  ),
                ),
                const Text('🎮', style: TextStyle(fontSize: 14)),
              ]),
            ),
          ),
      ],
    );
  }
}

// ══════════════════════════════════════════════════════
// 🧑‍💼 STAFF-1 — لوحة الموظّف المرتبط
// ══════════════════════════════════════════════════════
// 🔴 وجهاتها **واجهاتُ ويبٍ لا شاشات تطبيق**: غرفة العمليّات ولوحة
//    الإدارة وشاشة العرض كلّها خارج نطاق التطبيق، فيصنّفها
//    `Destination.classify` كـ`ourWebOnly` وتُفتح في المتصفّح على مضيفنا.
//    محاولةُ حشرها في الراوتر كانت ستُسقطها في التوجيه الصامت.
class _StaffPanel extends StatelessWidget {
  const _StaffPanel({required this.staff});

  final StaffInfo staff;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(14),
          color: const Color(0x0F3B82F6),
          border: Border.all(color: const Color(0x333B82F6)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(children: [
              const Text('🧑‍💼', style: TextStyle(fontSize: 18)),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  'مرحباً ${staff.displayName} • ${staff.roleAr}',
                  style: const TextStyle(
                      fontFamily: 'Tajawal',
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF93C5FD),
                      letterSpacing: 0),
                ),
              ),
            ]),
            const SizedBox(height: 12),
            // 🔴 لوحة الإدارة وحدها — بقرار المالك: «الباقي مش مهم يكونوا
            //    موجودين أصلاً». غرفةُ العمليّات مصمَّمةٌ لشاشةٍ عريضة
            //    وشاشةُ العرض للقاعة، فوجودهما في هاتفٍ زحامٌ بلا استعمال.
            if (staff.canAdmin)
              const _StaffLink(
                emoji: '📊',
                title: 'لوحة الإدارة',
                sub: 'إحصائيّات وأنشطة ومالية',
              )
            else
              const Text('لا صلاحيّة إدارةٍ لحسابك',
                  style: TextStyle(
                      fontFamily: 'Tajawal',
                      fontSize: 11.5,
                      color: Color(0xFF6B7280),
                      letterSpacing: 0)),
          ],
        ),
      );
}

class _StaffLink extends StatelessWidget {
  const _StaffLink({
    required this.emoji,
    required this.title,
    required this.sub,
  });

  final String emoji, title, sub;

  @override
  Widget build(BuildContext context) => GestureDetector(
        // 🔴 تُفتح **داخل التطبيق** لا في المتصفّح: اللوحة تحتاج جلسةً
        //    مصادَقة، وفتحُها خارجاً يعني تسجيل دخولٍ من جديد — بينما
        //    توكن الموظّف محفوظٌ عندنا ويُحقن في الصفحة.
        onTap: () => Navigator.of(context).push(MaterialPageRoute(
          builder: (_) => const AdminWebViewScreen(),
        )),
        behavior: HitTestBehavior.opaque,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            color: const Color(0x0AFFFFFF),
            border: Border.all(color: const Color(0x1F3B82F6)),
          ),
          child: Row(children: [
            Text(emoji, style: const TextStyle(fontSize: 16)),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title,
                      style: const TextStyle(
                          fontFamily: 'Tajawal',
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: Colors.white,
                          letterSpacing: 0)),
                  const SizedBox(height: 1),
                  Text(sub,
                      style: const TextStyle(
                          fontFamily: 'Tajawal',
                          fontSize: 9.5,
                          color: Color(0xFF6B7280),
                          letterSpacing: 0)),
                ],
              ),
            ),
            const Icon(Icons.arrow_back_ios_new, size: 12, color: Color(0xFF60A5FA)),
          ]),
        ),
      );
}

// ══════════════════════════════════════════════════════
// 📣 SOCIAL-1 — قنوات النادي وطريق الدعم
// ══════════════════════════════════════════════════════
// 🔴 لم يكن في التطبيق **أيّ طريقٍ لمراسلة النادي**: لا زرّ دعمٍ ولا قناة.
//    من واجه مشكلةً في حجزٍ أو رصيدٍ لا يجد إلى من يتوجّه، بينما الويب
//    يعرض القنوات الثلاث وزرّ محادثةٍ مباشرة.
//
// 🔴 الروابط منقولةٌ حرفياً من `frontend/src/app/player/home/page.tsx`
//    (الأسطر 15–18) — مصدرٌ واحد لا نسختان تتباعدان. وتعليق الويب يوثّق
//    أن محادثة إنستغرام هي **قناة التواصل الحاليّة** بعد تعطّل بوت واتساب.
//
// 🔴 وكلّها تمرّ بـ`navigateTo` فيصنّفها `Destination.classify` خارجيّةً
//    ويفتحها في المتصفّح — لا `launchUrl` مباشرةً، كي يبقى تصنيف الوجهات
//    في مكانٍ واحد.
const _kInstagram = 'https://www.instagram.com/mafia_club_jo/';
// 💬 زرّ واتساب «الدون» — يفتح محادثة رقم الأعمال (قرار المالك 2026-10-24). الخادم يعيد الرابط
//    (/api/player-app/whatsapp-bot)، وهذا احتياطه قبل الردّ أو عند تعذّره — لا رقم ميتا
// 2026-12-11: رابط المحادثة المختصر (حقل `link`)؛ الإصدارات القديمة تأخذ `url` (wa.me/<رقم>)
const _kWhatsappBot = 'https://wa.me/message/EDWBBWGOYERMC1';
const _kSnapchat = 'https://www.snapchat.com/add/mafia_club26';
// 🔴 المجموعةُ العامّة احتياطاً فقط: الخادمُ يقرّر أيَّ مجموعةٍ حسب مدينة
//    اللاعب وجنسه، وهذه قيمةُ ما قبل وصول الردّ أو عند تعذّره.
// 📣 منذ 2026-09-30: القروب العامّ أُلغي — الزرّ يفتح قناة الواتساب (الخادم يعيدها للجميع)
const _kWhatsappGroupFallback = 'https://whatsapp.com/channel/0029VbDvCna8F2p6cjMpJW3d';

// 🔴 حالةٌ لا ثابت: الرابطُ يُسأل عنه الخادمُ مرّةً عند بناء القسم، ومعه
//    موقعُ اللاعب الحاضر أصلاً (الموقعُ شرطُ تشغيل التطبيق). ولا يُحبس الزرُّ
//    على وصول الردّ — يُفتح بالعامّة ويُستبدَل حين يصل.
class _SocialSection extends StatefulWidget {
  const _SocialSection();

  @override
  State<_SocialSection> createState() => _SocialSectionState();
}

class _SocialSectionState extends State<_SocialSection> {
  String _waGroup = _kWhatsappGroupFallback;
  // 💬 رابط الدون من الخادم (رقم الأعمال من «القنوات») — الثابت احتياطٌ بنفس الرقم
  String _waBot = _kWhatsappBot;

  @override
  void initState() {
    super.initState();
    _loadGroup();
    _loadBot();
  }

  Future<void> _loadBot() async {
    try {
      final r = await ApiClient.instance.get('/api/player-app/whatsapp-bot');
      if (!mounted || r is! Map) return;
      final url = r['link'] ?? r['url'];
      if (url is String && RegExp(r'^https://wa\.me/(\d+|message/[A-Za-z0-9]+)$').hasMatch(url)) setState(() => _waBot = url);
    } catch (_) {
      // يبقى الاحتياطيّ: رقم الأعمال
    }
  }

  Future<void> _loadGroup() async {
    try {
      final fix = LocationService.instance.last;
      final q = fix != null ? {'lat': '${fix.lat}', 'lng': '${fix.lng}'} : null;
      final r = await ApiClient.instance.get('/api/player-app/whatsapp-group', query: q);
      if (!mounted || r is! Map) return;
      final url = r['url'];
      if (url is String && url.isNotEmpty) setState(() => _waGroup = url);
    } catch (_) {
      // يبقى الاحتياطيّ — زرٌّ لا يعمل أسوأُ من زرٍّ يفتح الأعمّ
    }
  }

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text('📣 تابعنا وتواصل معنا',
              style: TextStyle(
                  fontFamily: 'Tajawal',
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: Colors.white,
                  letterSpacing: 0)),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(
              child: _SocialTile(
                emoji: '📸',
                label: 'إنستغرام',
                tint: Color(0xFFE1306C),
                url: _kInstagram,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _SocialTile(
                emoji: '👻',
                label: 'سناب شات',
                tint: Color(0xFFFFFC00),
                url: _kSnapchat,
              ),
            ),
          ]),
          const SizedBox(height: 8),
          _SocialWide(
            emoji: '💬',
            title: 'قناة الواتساب',
            sub: 'تابع القناة: مواعيد الجلسات وأخبار النادي والعروض أوّلاً بأوّل',
            tint: const Color(0xFF25D366),
            url: _waGroup,
          ),
          const SizedBox(height: 8),
          _SocialWide(
            emoji: '🎩',
            title: 'راسل الدون على واتساب',
            sub: 'حجز، أسعار، أختامك ورتبتك — يردّ فوراً ويحوّلك للإدارة متى طلبت',
            tint: const Color(0xFF25D366),
            url: _waBot,
          ),
        ],
      );
}

class _SocialTile extends StatelessWidget {
  const _SocialTile({
    required this.emoji,
    required this.label,
    required this.tint,
    required this.url,
  });

  final String emoji, label, url;
  final Color tint;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: () => navigateTo(url),
        behavior: HitTestBehavior.opaque,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            color: tint.withValues(alpha: 0.08),
            border: Border.all(color: tint.withValues(alpha: 0.28)),
          ),
          child: Column(children: [
            Text(emoji, style: const TextStyle(fontSize: 22)),
            const SizedBox(height: 6),
            Text(label,
                style: TextStyle(
                    fontFamily: 'Tajawal',
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    color: tint,
                    letterSpacing: 0)),
          ]),
        ),
      );
}

class _SocialWide extends StatelessWidget {
  const _SocialWide({
    required this.emoji,
    required this.title,
    required this.sub,
    required this.tint,
    required this.url,
  });

  final String emoji, title, sub, url;
  final Color tint;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: () => navigateTo(url),
        behavior: HitTestBehavior.opaque,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            color: tint.withValues(alpha: 0.07),
            border: Border.all(color: tint.withValues(alpha: 0.25)),
          ),
          child: Row(children: [
            Text(emoji, style: const TextStyle(fontSize: 20)),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title,
                      style: TextStyle(
                          fontFamily: 'Tajawal',
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: tint,
                          letterSpacing: 0)),
                  const SizedBox(height: 2),
                  Text(sub,
                      style: const TextStyle(
                          fontFamily: 'Tajawal',
                          fontSize: 10,
                          color: Color(0xFF6B7280),
                          letterSpacing: 0)),
                ],
              ),
            ),
            Icon(Icons.open_in_new, size: 14, color: tint.withValues(alpha: 0.7)),
          ]),
        ),
      );
}

// ══════════════════════════════════════════════════════
// 🏦 HOME-2 — لافتة خزنة الدون
// ══════════════════════════════════════════════════════
class _StoreBanner extends StatelessWidget {
  const _StoreBanner();

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: () => navigateTo(Routes.store),
        behavior: HitTestBehavior.opaque,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            gradient: const LinearGradient(
              begin: Alignment.topRight,
              end: Alignment.bottomLeft,
              colors: [Color(0x26C5A059), Color(0x0DC5A059)],
            ),
            border: Border.all(color: const Color(0x40C5A059)),
          ),
          child: Row(children: [
            const Text('🏦', style: TextStyle(fontSize: 26)),
            const SizedBox(width: 12),
            const Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('خزنة الدون',
                      style: TextStyle(
                          fontFamily: 'Amiri',
                          fontSize: 17,
                          fontWeight: FontWeight.w900,
                          color: Color(0xFFC5A059),
                          letterSpacing: 0)),
                  SizedBox(height: 2),
                  Text('إطارات وألقاب وتشريفاتٌ ونغمات — غيّر ما يراه الجميع',
                      style: TextStyle(
                          fontFamily: 'Tajawal',
                          fontSize: 10.5,
                          color: Color(0xFF9A8F7E),
                          letterSpacing: 0)),
                ],
              ),
            ),
            const Icon(Icons.arrow_back_ios_new,
                size: 14, color: Color(0xFFC5A059)),
          ]),
        ),
      );
}

// ══════════════════════════════════════════════════════
// §4.11 بطاقة طلب F&B — مشروطة بوجود سياق طلبٍ فعّال
// ══════════════════════════════════════════════════════
class _FnbCard extends StatelessWidget {
  const _FnbCard({
    required this.fnb,
    required this.quick,
    required this.total,
    required this.bundles,
    required this.open,
  });
  final FnbContextResult fnb;
  final List<FnbMenuItem> quick;
  final int total, bundles, open;

  @override
  Widget build(BuildContext context) {
    final isOpen = fnb.context != null;
    final name = fnb.locationName ?? 'المكان';
    final act = fnb.activityName ?? '';
    final opensAt = fnb.next?.opensAt ?? '';
    return InkWell(
      onTap: () => pushTo(Routes.order),
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(16),
          gradient: const LinearGradient(
            begin: Alignment.topRight,
            end: Alignment.bottomLeft,
            colors: [Color(0x24C5A059), Color(0xE6050505)],
          ),
          border: Border.all(color: const Color(0x59C5A059)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(children: [
              const Icon(Icons.restaurant_outlined, size: 18, color: Color(0xFFE7CF8D)),
              const SizedBox(width: 8),
              Expanded(
                child: Text('منيو $name',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: ar(14, weight: FontWeight.bold)),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(999),
                  color: isOpen ? const Color(0x264ADE80) : const Color(0x26C5A059),
                ),
                child: Text(isOpen ? 'الطلب مفتوح الآن' : 'يفتح الطلب الساعة $opensAt',
                    style: ar(10,
                        color: isOpen ? const Color(0xFF9BE0B6) : const Color(0xFFF3DEA3))),
              ),
            ]),
            const SizedBox(height: 4),
            Text.rich(
              TextSpan(children: [
                TextSpan(text: act),
                if (total > 0)
                  TextSpan(
                      text: ' · ${arDigits(total)} صنفاً${bundles > 0 ? ' و${arDigits(bundles)} عروض' : ''}'),
                if (open > 0)
                  TextSpan(
                      text: ' · ${arDigits(open)} طلبٌ قيد المتابعة',
                      style: const TextStyle(color: Color(0xFFFCD34D))),
              ]),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: ar(11, color: Tw.gray400),
            ),
            const SizedBox(height: 10),
            Row(children: [
              for (final it in quick) ...[
                Expanded(
                  child: Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      color: const Color(0x0DFFFFFF),
                      border: Border.all(color: const Color(0x14FFFFFF)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(it.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: ar(11.5, weight: FontWeight.bold)),
                        ltrText(it.priceValue.toStringAsFixed(2),
                            num_(12, color: const Color(0xFFFCD34D))),
                      ],
                    ),
                  ),
                ),
                const SizedBox(width: 6),
              ],
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(12),
                  gradient: const LinearGradient(
                    colors: [Color(0xFFD9B563), Color(0xFFA7833A)],
                  ),
                ),
                child: Text(isOpen ? 'اطلب' : 'تصفّح',
                    style: ar(12.5, color: const Color(0xFF150F04), weight: FontWeight.w800)),
              ),
            ]),
          ],
        ),
      ),
    );
  }
}

/// زرّ إنشاء غرفة عن بُعد — للحسابات المصرّح لها (الملفّ 30 §4.1).
class _HostRoomButton extends StatelessWidget {
const _HostRoomButton();

@override
Widget build(BuildContext context) => GestureDetector(
      onTap: () => pushTo(Routes.host),
      behavior: HitTestBehavior.opaque,
      child: GlassChip(
        radius: 14,
        padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 16),
        tintColor: const Color(0xFFC5A059),
        borderColor: const Color(0x66C5A059),
        child: Row(children: [
          const Text("🌐", style: TextStyle(fontSize: 18)),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text("استضافة غرفة عن بُعد",
                    style: TextStyle(
                        fontFamily: "Tajawal",
                        fontSize: 14,
                        fontWeight: FontWeight.w900,
                        color: Color(0xFFC5A059),
                        letterSpacing: 0)),
                SizedBox(height: 2),
                Text("أنت المُوجِّه — يشترك أصدقاؤك من أجهزتهم",
                    style: TextStyle(
                        fontFamily: "Tajawal",
                        fontSize: 11,
                        color: Color(0xFF9A9A9A),
                        letterSpacing: 0)),
              ],
            ),
          ),
          const Icon(Icons.chevron_left, color: Color(0xFFC5A059), size: 20),
        ]),
      ),
    );
}
