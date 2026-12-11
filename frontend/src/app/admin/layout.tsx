'use client';

import { useEffect, useState, ReactNode } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { getSocket } from '@/lib/socket';
import { AdminScopeProvider, useAdminScope } from './scope-context';
import { CitySegment, CITY_TONE_HEX, cityTone } from '@/components/admin/CityBadge';
import { useVisibleViewport } from '@/hooks/useVisibleViewport';

const API_URL = process.env.NEXT_PUBLIC_API_URL || '';

interface User {
  id: number;
  username: string;
  displayName: string;
  role: string;
}

interface NavLink {
  href: string;
  icon: string;
  label: string;
  roles?: string[];
}

interface NavGroup {
  key: string;
  icon: string;
  label: string;
  items: NavLink[];
}

// ── بنية السايدبار: عناصر مفردة + مجموعات قابلة للطيّ ──
const NAV_TOP: NavLink[] = [
  { href: '/admin', icon: '📊', label: 'لوحة التحكم' },
];

const NAV_GROUPS: NavGroup[] = [
  {
    key: 'ops', icon: '🎯', label: 'التشغيل والحجوزات',
    items: [
      { href: '/admin/activities', icon: '🎯', label: 'الأنشطة' },
      // «الحجوزات» أُخفيت من القائمة 2026-11-13 (المالك لا يستعملها) — الصفحة /admin/bookings باقية
      { href: '/admin/reservations', icon: '📋', label: 'متابعة الحجوزات' },
      { href: '/admin/booking-rules', icon: '📜', label: 'قواعد الحجز والعروض', roles: ['admin'] },
      { href: '/admin/whatsapp', icon: '💬', label: 'واتساب', roles: ['admin'] },
      { href: '/admin/tickets', icon: '🎫', label: 'التذاكر', roles: ['admin', 'accountant'] },
    ],
  },
  {
    key: 'players', icon: '🎮', label: 'اللاعبون',
    items: [
      { href: '/admin/players', icon: '🎮', label: 'اللاعبون', roles: ['admin', 'accountant'] },
      { href: '/admin/analytics/players', icon: '📊', label: 'تحليل اللاعبين', roles: ['admin', 'manager'] },
      { href: '/admin/loyalty', icon: '🎟️', label: 'بطاقة الولاء', roles: ['admin', 'manager'] },
      { href: '/admin/analytics/explorer', icon: '🔎', label: 'مستكشف اللاعبين', roles: ['admin', 'manager'] },
      { href: '/admin/players/consents', icon: '⚖️', label: 'سجلّ الموافقات', roles: ['admin'] },
      { href: '/admin/players/map', icon: '🗺️', label: 'مواقع اللاعبين', roles: ['admin', 'manager'] },
      { href: '/admin/players/contacts', icon: '📇', label: 'جهات اتصال الآيفون', roles: ['admin'] },
      { href: '/admin/feedback', icon: '📋', label: 'تقييمات اللاعبين', roles: ['admin', 'manager'] },
      { href: '/admin/experience', icon: '🌟', label: 'رأيهم بالتجربة', roles: ['admin', 'manager'] },
      { href: '/admin/notifications', icon: '🔔', label: 'الإشعارات' },
    ],
  },
  {
    key: 'games', icon: '⚔️', label: 'الألعاب',
    items: [
      { href: '/admin/game-history', icon: '📜', label: 'سجل الألعاب' },
      { href: '/admin/bingo', icon: '🎱', label: 'البنجو', roles: ['admin', 'manager', 'leader'] },
      { href: '/admin/fakarat', icon: '🎤', label: 'بنك الفقرات', roles: ['admin'] },
      { href: '/admin/anticheat', icon: '🕵️', label: 'مكافحة الغش', roles: ['admin'] },
      { href: '/admin/game-config', icon: '🧩', label: 'الأدوار والشخصيات', roles: ['admin'] },
      { href: '/admin/progression', icon: '🏆', label: 'نظام التقدم', roles: ['admin'] },
      { href: '/admin/seasons', icon: '🗓️', label: 'المواسم', roles: ['admin'] },
      { href: '/admin/prophecy', icon: '🔮', label: 'مقاييس النبوءة', roles: ['admin'] },
      { href: '/admin/sounds', icon: '🔊', label: 'المؤثرات الصوتية', roles: ['admin', 'manager'] },
      { href: '/admin/seat-templates', icon: '📐', label: 'قوالب المقاعد', roles: ['admin', 'manager'] },
    ],
  },
  {
    // 🏪 كلّ ما يخصّ الأماكن في مكانٍ واحد — الأدمن لا يحتاج دخول كونسول المكان
    key: 'venues', icon: '🏪', label: 'الأماكن والمنيو',
    items: [
      { href: '/admin/locations', icon: '📍', label: 'الأماكن والحسابات' },
      // 🏙️ المدن — كلُّ مكانٍ يتبع مدينةً، ولكلّ مدينةٍ ترتيبُها المستقلّ في الموسم
      { href: '/admin/cities', icon: '🏙️', label: 'المدن', roles: ['admin', 'manager'] },
      { href: '/admin/venues/menu', icon: '🍽️', label: 'المنيو والباقات', roles: ['admin', 'manager'] },
      { href: '/admin/venues/orders', icon: '📥', label: 'طلبات الأماكن', roles: ['admin', 'manager'] },
      { href: '/admin/venues/invoices', icon: '🧾', label: 'فواتير وتحصيل', roles: ['admin', 'manager'] },
      { href: '/admin/venues/revenue', icon: '💰', label: 'حساب المكان', roles: ['admin', 'manager'] },
      { href: '/admin/venues/location', icon: '💳', label: 'طرق الدفع والموقع', roles: ['admin', 'manager'] },
      // 🤝 التسويات — ما للنادي بيد كلّ مكان وتأكيد تسليماته، عبر الأماكن كلّها
      { href: '/admin/venue-settlements', icon: '🤝', label: 'التسويات', roles: ['admin', 'manager'] },
    ],
  },
  {
    key: 'finance', icon: '💰', label: 'المالية والتقارير',
    items: [
      { href: '/admin/finance', icon: '💰', label: 'المالية' },
      { href: '/admin/reports', icon: '📋', label: 'التقارير', roles: ['admin', 'manager', 'accountant'] },
      { href: '/admin/reports/layout', icon: '🖨️', label: 'تخطيط الطباعة', roles: ['admin', 'manager'] },
      { href: '/admin/chips', icon: '🪙', label: 'اقتصاد التشبس', roles: ['admin'] },
    ],
  },
  {
    key: 'system', icon: '🏢', label: 'الإدارة والنظام',
    items: [
      { href: '/admin/staff', icon: '👥', label: 'الموظفون', roles: ['admin'] },
      { href: '/admin/staff-log', icon: '🕵️', label: 'سجل عمليات الموظفين', roles: ['admin'] },
      { href: '/admin/settings', icon: '⚙️', label: 'الإعدادات' },
      { href: '/admin/system-switches', icon: '🎚️', label: 'مفاتيح النظام', roles: ['admin', 'manager'] },
      { href: '/admin/settings/app-release', icon: '🚦', label: 'إصدار التطبيق', roles: ['admin'] },
      { href: '/admin/wa-groups', icon: '💬', label: 'مجموعات الواتساب', roles: ['admin'] },
    ],
  },
];

const NAV_EXTERNAL: (NavLink & { external: true })[] = [
  { href: '/leader', icon: '🕹️', label: 'واجهة القائد', external: true, roles: ['admin', 'manager', 'leader'] },
  { href: '/', icon: '🏠', label: 'الصفحة الرئيسية', external: true },
];

const NAV_OPEN_KEY = 'admin_nav_open_groups';

// أدقّ تطابق يفوز: /admin/reports/layout لا يُفعّل «التقارير»
const ALL_NAV = [...NAV_TOP, ...NAV_GROUPS.flatMap(g => g.items)];
const ALL_HREFS = ALL_NAV.map(i => i.href);
function isLinkActive(href: string, pathname: string | null): boolean {
  if (!pathname) return false;
  if (pathname === href) return true;
  if (href === '/admin') return false;
  if (!pathname.startsWith(href + '/') && !pathname.startsWith(href + '?')) return false;
  // يوجد رابط آخر أطول يطابق؟ إذن هو الأولى
  return !ALL_HREFS.some(h => h !== href && h.startsWith(href) && (pathname === h || pathname.startsWith(h + '/')));
}

// ── 🏙️ نطاق العرض تحت الشعار: مدينةٌ أو «الكلّ» لكلّ اللوحة ──
//    مطويّاً: زرٌّ صغيرٌ بنقطةٍ بلون المدينة يفتح الشريط ليُبدَّل النطاق.
function SidebarScope({ expanded, onExpand }: { expanded: boolean; onExpand: () => void }) {
  const scope = useAdminScope();
  if (!scope.cities.length) return null;
  if (!expanded) {
    const tone = cityTone(scope.city?.id, scope.city?.name, scope.city?.slug);
    return (
      <div className="px-2 pt-2 shrink-0">
        <button
          type="button" onClick={onExpand} title={`نطاق العرض: ${scope.label}`}
          className="relative w-full h-9 flex items-center justify-center rounded-xl text-base text-gray-400 hover:text-white hover:bg-gray-800/60 transition"
        >
          🏙️
          {scope.cityId != null && (
            <i aria-hidden className="absolute top-1.5 left-2 w-2 h-2 rounded-full ring-2 ring-gray-900" style={{ background: CITY_TONE_HEX[tone] }} />
          )}
        </button>
      </div>
    );
  }
  return (
    <div className="px-3 pt-3 shrink-0">
      <p className="text-[10px] text-gray-500 mb-1.5 px-1">🏙️ نطاق العرض <span className="text-gray-600">— {scope.label}</span></p>
      <CitySegment cities={scope.cities} value={scope.cityId} onChange={scope.setCityId} size="xs" className="w-full" ariaLabel="نطاق العرض" />
    </div>
  );
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const vp = useVisibleViewport();   // 📱 انزياحُ آيفون بعد لوحة المفاتيح
  // مجموعات مفتوحة — تُسترجع من التخزين، والمجموعة الحاويّة للصفحة الحاليّة تُفتح تلقائيّاً
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [groupsLoaded, setGroupsLoaded] = useState(false);

  useEffect(() => {
    let saved: string[] = [];
    try { saved = JSON.parse(localStorage.getItem(NAV_OPEN_KEY) || '[]'); } catch { /* تجاهل */ }
    const initial = new Set(saved);
    const current = NAV_GROUPS.find(g => g.items.some(i => pathname === i.href || pathname?.startsWith(i.href + '/')));
    if (current) initial.add(current.key);
    setOpenGroups(initial);
    setGroupsLoaded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleGroup = (key: string) => {
    setOpenGroups(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      try { localStorage.setItem(NAV_OPEN_KEY, JSON.stringify(Array.from(next))); } catch { /* تجاهل */ }
      return next;
    });
  };

  useEffect(() => {
    // صفحة اللوقن لا تحتاج تحقق
    if (pathname === '/admin/login') {
      setLoading(false);
      return;
    }

    const token = localStorage.getItem('token');
    const savedUser = localStorage.getItem('user');

    if (!token || !savedUser) {
      router.push('/admin/login');
      return;
    }

    let parsed: User;
    try {
      parsed = JSON.parse(savedUser);
      setUser(parsed);
    } catch {
      router.push('/admin/login');
      return;
    }

    // 🔐 حساب «فعالية خاصة» لا داشبورد له (والخادم يرفض رمزه في كلّ مسارات الإدارة)
    if ((parsed as any).roomOnly) {
      router.replace('/leader');
      return;
    }

    // 🔴 حارسٌ على مستوى الصفحة لا إخفاءُ روابطَ فقط: `roles` في NAV كانت
    //    تُخفي البندَ من القائمة، ومن يكتب العنوانَ يدويّاً يفتح الصفحةَ
    //    كاملةً. الخادمُ يمنع البياناتِ الآن، فالنتيجةُ شاشةٌ تفشل نداءاتُها
    //    بلا تفسير — يُصرَف عنها بوضوحٍ بدل أن تُترك جداراً صامتاً.
    const entry = ALL_NAV.find(n => pathname === n.href || pathname.startsWith(n.href + '/'));
    if (entry?.roles && !entry.roles.includes(parsed.role)) {
      router.replace('/admin');
      return;
    }
    setLoading(false);
  }, [pathname, router]);

  // ── Responsive: detect mobile ──
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // على الموبايل: الـ sidebar مغلقة افتراضياً
  useEffect(() => {
    if (isMobile) setSidebarOpen(false);
  }, [isMobile]);

  // 💬 عدّاد واتساب غير المقروء (أدمن فقط) — لحظي عبر السوكيت + تحديث دوري
  const [waUnread, setWaUnread] = useState(0);
  useEffect(() => {
    if (user?.role !== 'admin') return;
    let alive = true;
    const refresh = async () => {
      try {
        const token = localStorage.getItem('token');
        const res = await fetch(`${API_URL}/api/whatsapp/unread-count`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        if (alive) setWaUnread(data.total || 0);
      } catch { /* غير حرج */ }
    };
    refresh();
    const iv = setInterval(refresh, 60_000);
    const s = getSocket();
    const onWa = () => refresh();
    s.on('wa:message:new', onWa);
    s.on('wa:conversation:update', onWa);
    return () => { alive = false; clearInterval(iv); s.off('wa:message:new', onWa); s.off('wa:conversation:update', onWa); };
  }, [user?.role]);

  // إغلاق الـ sidebar عند التنقل (موبايل)
  useEffect(() => {
    if (isMobile) setSidebarOpen(false);
  }, [pathname, isMobile]);

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    router.push('/admin/login');
  };

  // صفحة الـ Login لا تحتاج Layout
  if (pathname === '/admin/login') {
    return <>{children}</>;
  }

  if (loading) {
    return (
      <div className="admin-noir min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="animate-spin h-8 w-8 border-4 border-amber-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <AdminScopeProvider>
    {/* 📱 --admin-top: ارتفاعُ الشريط العلويّ الثابت (مع شريط الحالة في التطبيق المثبَّت) — تقيس منه
        كلُّ ترويسةٍ لاصقة في الصفحات كي لا تنزلق تحته. على الحاسوب صفر: لا شريط. */}
    <div className="admin-noir min-h-screen bg-gray-950 flex" dir="rtl"
      style={{ ['--admin-top' as any]: isMobile ? 'calc(56px + env(safe-area-inset-top, 0px))' : '0px' }}>
      {/* Mobile: Overlay backdrop */}
      {isMobile && sidebarOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[55]"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Mobile: Fixed top bar */}
      {isMobile && (
        // 🔴 التطبيقُ المثبَّت على آيفون يرسم تحت شريط الحالة (black-translucent): بلا حاشيته
        //    كان الشريطُ كلّه — زرُّ القائمة واسمُ النادي — تحت الساعة فلا تُفتح القائمة.
        <div data-admin-topbar className="fixed top-0 left-0 right-0 bg-gray-900/90 backdrop-blur-xl border-b border-gray-800/50 z-[54] flex items-center px-4 gap-3"
          style={{ paddingTop: 'env(safe-area-inset-top, 0px)', height: 'calc(56px + env(safe-area-inset-top, 0px))', transform: vp.shiftTop ? `translateY(${vp.shiftTop}px)` : undefined }}>
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="w-10 h-10 flex items-center justify-center rounded-xl bg-gray-800/80 hover:bg-gray-700 text-gray-300 hover:text-white transition-colors text-lg shrink-0"
          >
            ☰
          </button>
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 flex items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-rose-600 text-white text-xs shrink-0">
              🎭
            </div>
            <h2 className="font-bold text-white text-sm">نادي المافيا</h2>
          </div>
        </div>
      )}

      {/* Sidebar */}
      <motion.aside
        initial={false}
        animate={{ 
          width: isMobile ? 280 : (sidebarOpen ? 260 : 72),
          x: isMobile && !sidebarOpen ? 280 : 0,
        }}
        transition={{ duration: 0.3, ease: 'easeInOut' }}
        className={`fixed top-0 right-0 h-[100dvh] bg-gray-900/95 backdrop-blur-xl border-l border-gray-800/50 flex flex-col overflow-hidden ${
          isMobile ? 'z-[60]' : 'z-50'
        }`}
        style={{ paddingTop: isMobile ? 'env(safe-area-inset-top, 0px)' : undefined }}
      >
        {/* Header */}
        <div className="p-4 flex items-center gap-3 border-b border-gray-800/50 shrink-0">
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="w-10 h-10 flex items-center justify-center rounded-xl bg-gray-800/80 hover:bg-gray-700 text-gray-300 hover:text-white transition-colors text-lg shrink-0"
            title="فتح/إغلاق القائمة"
          >
            {isMobile && sidebarOpen ? '✕' : '☰'}
          </button>
          <AnimatePresence>
            {(sidebarOpen || isMobile) && (
              <motion.div
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 10 }}
                className="overflow-hidden whitespace-nowrap flex items-center gap-2"
              >
                <div className="w-8 h-8 flex items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-rose-600 text-white text-sm shrink-0">
                  🎭
                </div>
                <div>
                  <h2 className="font-bold text-white text-sm">نادي المافيا</h2>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* 🏙️ نطاق العرض */}
        <SidebarScope expanded={sidebarOpen || isMobile} onExpand={() => setSidebarOpen(true)} />

        {/* Nav Items — عناصر مفردة ثم مجموعات قابلة للطيّ */}
        <nav className="flex-1 min-h-0 p-2 space-y-1 overflow-y-auto overflow-x-hidden" style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.1) transparent' }}>
          {(() => {
            const showLabel = sidebarOpen || isMobile;
            const roleOk = (l: NavLink) => !l.roles || !user || l.roles.includes(user.role);

            const renderLink = (item: NavLink, indented = false) => {
              const isActive = isLinkActive(item.href, pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 rounded-xl transition-all ${indented && showLabel ? 'px-3 py-2 mr-4 border-r border-gray-800/70' : 'px-3 py-2.5'} ${
                    isActive
                      ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                      : 'text-gray-400 hover:text-white hover:bg-gray-800/50'
                  }`}
                >
                  <span className={`shrink-0 w-6 text-center relative ${indented && showLabel ? 'text-base' : 'text-lg'}`}>
                    {item.icon}
                    {item.href === '/admin/whatsapp' && waUnread > 0 && !showLabel && (
                      <span className="absolute -top-1 -left-1 w-2.5 h-2.5 rounded-full bg-rose-500" />
                    )}
                  </span>
                  <AnimatePresence>
                    {showLabel && (
                      <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className={`font-medium whitespace-nowrap flex items-center gap-2 ${indented ? 'text-[13px]' : 'text-sm'}`}>
                        {item.label}
                        {item.href === '/admin/whatsapp' && waUnread > 0 && (
                          <span className="bg-rose-500 text-white text-[10px] font-bold rounded-full px-1.5 min-w-[18px] h-[18px] flex items-center justify-center">
                            {waUnread > 99 ? '99+' : waUnread}
                          </span>
                        )}
                      </motion.span>
                    )}
                  </AnimatePresence>
                </Link>
              );
            };

            return (
              <>
                {NAV_TOP.filter(roleOk).map(item => renderLink(item))}

                {NAV_GROUPS.map(group => {
                  const items = group.items.filter(roleOk);
                  if (items.length === 0) return null;
                  const childActive = items.some(i => isLinkActive(i.href, pathname));
                  const isOpen = openGroups.has(group.key);

                  // الشريط المطويّ (أيقونات فقط): نقر المجموعة يفتح الشريط ويفرد المجموعة
                  if (!showLabel) {
                    return (
                      <button
                        key={group.key}
                        onClick={() => {
                          setSidebarOpen(true);
                          if (!isOpen) toggleGroup(group.key);
                        }}
                        title={group.label}
                        className={`w-full flex items-center justify-center px-3 py-2.5 rounded-xl transition-all ${
                          childActive ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' : 'text-gray-400 hover:text-white hover:bg-gray-800/50'
                        }`}
                      >
                        <span className="text-lg w-6 text-center">{group.icon}</span>
                      </button>
                    );
                  }

                  return (
                    <div key={group.key}>
                      <button
                        onClick={() => toggleGroup(group.key)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all ${
                          childActive && !isOpen
                            ? 'text-amber-400/90 bg-amber-500/5'
                            : 'text-gray-300 hover:text-white hover:bg-gray-800/50'
                        }`}
                      >
                        <span className="text-lg shrink-0 w-6 text-center">{group.icon}</span>
                        <span className="text-sm font-semibold whitespace-nowrap flex-1 text-right">{group.label}</span>
                        <motion.span
                          animate={{ rotate: isOpen ? 90 : 0 }}
                          transition={{ duration: 0.2 }}
                          className="text-[10px] text-gray-600 shrink-0"
                        >
                          ◀
                        </motion.span>
                      </button>
                      <AnimatePresence initial={false}>
                        {isOpen && groupsLoaded && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.22, ease: 'easeInOut' }}
                            className="overflow-hidden space-y-0.5 pt-0.5"
                          >
                            {items.map(item => renderLink(item, true))}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}

                <div className="border-t border-gray-800/50 my-2" />

                {NAV_EXTERNAL.filter(roleOk).map(item => (
                  <a
                    key={item.href}
                    href={item.href}
                    className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-gray-400 hover:text-amber-400 hover:bg-amber-500/5 border border-transparent hover:border-amber-500/20 transition-all"
                  >
                    <span className="text-lg shrink-0 w-6 text-center">{item.icon}</span>
                    <AnimatePresence>
                      {showLabel && (
                        <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-sm font-medium whitespace-nowrap">
                          {item.label}
                        </motion.span>
                      )}
                    </AnimatePresence>
                    {showLabel && <span className="mr-auto text-xs text-gray-600">↗</span>}
                  </a>
                ))}
              </>
            );
          })()}

          {/* ── رابط العودة لواجهة اللاعب (PWA) ── */}
          <div className="border-t border-gray-800/50 my-2" />
          <a
            href="/player/home"
            className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-purple-400 hover:text-purple-300 hover:bg-purple-500/5 border border-transparent hover:border-purple-500/20 transition-all"
          >
            <span className="text-lg shrink-0 w-6 text-center">🎮</span>
            <AnimatePresence>
              {(sidebarOpen || isMobile) && (
                <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-sm font-medium whitespace-nowrap">
                  واجهة اللاعب
                </motion.span>
              )}
            </AnimatePresence>
            {(sidebarOpen || isMobile) && <span className="mr-auto text-xs text-gray-600">↗</span>}
          </a>
        </nav>

        {/* User */}
        <div className="p-3 border-t border-gray-800/50">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-amber-500 to-rose-600 flex items-center justify-center text-white text-sm font-bold shrink-0">
              {user?.displayName?.[0] || 'U'}
            </div>
            <AnimatePresence>
              {(sidebarOpen || isMobile) && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="flex-1 min-w-0"
                >
                  <p className="text-sm font-medium text-white truncate">{user?.displayName}</p>
                  <button onClick={handleLogout} className="text-xs text-rose-400 hover:text-rose-300 transition">
                    تسجيل خروج
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </motion.aside>

      {/* Main Content */}
      <main
        // min-w-0: بدونها يتمدّد عنصرُ الفليكس بعرضِ أعرضِ محتوًى داخله،
        // فشريطُ شرائحَ أفقيٌّ في أيّ صفحة يجرّ اللوحةَ كلَّها لتمريرٍ جانبيّ
        className="flex-1 min-w-0 transition-all duration-300"
        style={{ 
          marginRight: isMobile ? 0 : (sidebarOpen ? 260 : 72),
          paddingTop: isMobile ? 'var(--admin-top)' : 0,
        }}
      >
        <div className={`max-w-7xl mx-auto ${isMobile ? 'p-3' : 'p-6'}`}>
          {children}
        </div>
      </main>
    </div>
    </AdminScopeProvider>
  );
}

