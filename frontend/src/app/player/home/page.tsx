'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { usePlayer } from '@/context/PlayerContext';
import { PairInviteBanner, usePairStatus } from '@/components/player/PairOffer';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { RANK_NAMES_AR, RANK_BADGES } from '@/lib/ranks';
import { NotificationBell } from '@/components/NotificationBell';
import { ChipsBalancePill } from '@/components/ChipsBalancePill';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import { useModalScrollLock } from '@/hooks/useModalScrollLock';
import InstallGuide from '@/components/InstallGuide';
import { IcoPlate } from '@/components/fnb/icons';
import { useLoyalty } from '@/hooks/useLoyalty';
import { LoyaltyHomeBanner } from '@/components/LoyaltyStamps';
import { GuideHomeBanner } from '@/components/guide/GuideEntries';
import LaunchEntryCard from '@/components/LaunchEntryCard';
import BingoEntryCard from '@/components/bingo/BingoEntryCard';
import WaFamilyCard from '@/components/WaFamilyCard';

// مجموعة الواتساب ليست حساب أعمال — رابط دعوة عاديّ لا يمسّه إجراء ميتا، فيبقى.
// 🔴 المجموعةُ العامّة احتياطاً فقط: الخادمُ يقرّر أيَّ مجموعةٍ حسب مدينة
//    اللاعب وجنسه (`/api/player-app/whatsapp-group`)، وهذه قيمةُ ما قبل
//    وصول الردّ أو عند تعذّره — زرٌّ لا يعمل أسوأُ من زرٍّ يفتح الأعمّ.
// 📣 منذ 2026-09-30: القروب العامّ أُلغي، والزرّ والتنبيه يفتحان **قناة الواتساب** (الخادم يعيدها للجميع)
const WHATSAPP_GROUP_FALLBACK = 'https://whatsapp.com/channel/0029VbDvCna8F2p6cjMpJW3d';
const INSTAGRAM_URL = 'https://www.instagram.com/mafia_club_jo/';
// 💬 زرّ واتساب «الدون» يفتح محادثة رقم الأعمال (قرار المالك 2026-10-24) — الخادم يعيد الرابط، وهذا احتياطه
//    قبل وصول الردّ أو عند تعذّره. بلا نصّ مُسبق فيبقى wa.me آمناً
const WHATSAPP_BOT_URL = 'https://wa.me/message/EDWBBWGOYERMC1';
const SNAPCHAT_URL = 'https://www.snapchat.com/add/mafia_club26';

// 🏙️ ألوان المدن: المدينة ١ عنبريّة (الوجاهيّ الحاليّ)، وسائر المدن زرقاء — الأسماء من الخادم وحده
const cityTone = (cityId?: number | null) => cityId === 1
  ? { bg: 'rgba(251,191,36,0.12)', border: 'rgba(251,191,36,0.35)', text: '#FBBF24' }
  : { bg: 'rgba(79,157,222,0.12)', border: 'rgba(79,157,222,0.35)', text: '#8CC1F2' };

const DIFFICULTY_LABELS: Record<string, { label: string; color: string; icon: string }> = {
  easy: { label: 'سهل', color: '#22c55e', icon: '🟢' },
  medium: { label: 'متوسط', color: '#f59e0b', icon: '🟡' },
  hard: { label: 'صعب', color: '#ef4444', icon: '🔴' },
  expert: { label: 'خبير', color: '#a855f7', icon: '🟣' },
};

export default function HomePage() {
  const { player, staffInfo } = usePlayer();
  const { status: pairStatus, refresh: refreshPair } = usePairStatus(player?.token);
  const router = useRouter();
  const [waGroup, setWaGroup] = useState(WHATSAPP_GROUP_FALLBACK);
  // 💬 رابط بوت الدون من الخادم (رقم ميتا أو رقم الأعمال بحسب وضع القنوات) — الثابت احتياطٌ قبل الردّ
  const [waBot, setWaBot] = useState(WHATSAPP_BOT_URL);
  const [profile, setProfile] = useState<any>(null);
  const [feed, setFeed] = useState<any[]>([]);
  const [upcoming, setUpcoming] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedActivity, setSelectedActivity] = useState<any>(null);
  const [activeRooms, setActiveRooms] = useState<any[]>([]);
  const [roomSelectActivity, setRoomSelectActivity] = useState<any>(null);
  const [staffPanelOpen, setStaffPanelOpen] = useState(false);
  // 💬 تنبيه الانضمام لمجموعة الواتساب — يظهر مرة واحدة لكل مستخدم (مفتاح جديد ⇒ يظهر للجميع بعد النشر)
  const [waGroupPrompt, setWaGroupPrompt] = useState(false);
  // 🍽️ منيو المكان («الرفّ»): سياقٌ مفتوح (طلبٌ الآن) أو حجزٌ قادم (يفتح الساعة …) —
  //    البطاقة تظهر في الحالتين؛ كانت تختفي كلّياً قبل فتح النافذة فلا يعرف اللاعب بالمنيو.
  const [fnb, setFnb] = useState<{ context: any | null; next: any | null } | null>(null);
  const [fnbShelf, setFnbShelf] = useState<{ items: any[]; total: number; bundles: number }>({ items: [], total: 0, bundles: 0 });
  const [fnbOpen, setFnbOpen] = useState(0);
  // 🎟️ بطاقة الولاء — لا تُرسم اللافتة إلا والميزة مفعَّلة من الداشبورد (enabled)
  const loyalty = useLoyalty();

  // ── منع السكرول + swipe-to-close ──
  const activityModal = useModalScrollLock({
    isOpen: !!selectedActivity,
    onClose: () => setSelectedActivity(null),
  });
  const roomSelectModal = useModalScrollLock({
    isOpen: !!roomSelectActivity,
    onClose: () => setRoomSelectActivity(null),
  });
  const staffPanelModal = useModalScrollLock({
    isOpen: staffPanelOpen,
    onClose: () => setStaffPanelOpen(false),
  });

  // 🔴 المجموعةُ تُسأل مرّةً عند الفتح: الموقعُ إن أذن به المتصفّح، وإلّا
  //    فبلا إحداثيّاتٍ — والخادمُ يردّ العامّةَ حينئذٍ. لا يُحبس الزرُّ على
  //    إذنِ موقعٍ قد لا يُمنح في المتصفّح.
  useEffect(() => {
    if (!player?.token) return;
    let cancelled = false;
    const ask = (q: string) => fetch(`/api/player-app/whatsapp-group${q}`, {
      headers: { Authorization: `Bearer ${player.token}` },
    }).then(r => r.json()).then(d => {
      if (!cancelled && d?.success && d.url) setWaGroup(d.url);
    }).catch(() => {});

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        pos => ask(`?lat=${pos.coords.latitude}&lng=${pos.coords.longitude}`),
        () => ask(''),
        { timeout: 8000, maximumAge: 300000 },
      );
    } else ask('');
    return () => { cancelled = true; };
  }, [player?.token]);

  useEffect(() => {
    if (!player?.token) return;
    let cancelled = false;
    fetch('/api/player-app/whatsapp-bot', { headers: { Authorization: `Bearer ${player.token}` } })
      .then(r => r.json()).then(d => { const u = d?.link || d?.url || ''; if (!cancelled && d?.success && /^https:\/\/wa\.me\/(\d+|message\/[A-Za-z0-9]+)$/.test(u)) setWaBot(u); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [player?.token]);

  useEffect(() => {
    if (!player) return;
    const token = localStorage.getItem('mafia_player_token');
    Promise.all([
      fetch(`/api/player/${player.playerId}/profile`, { headers: { Authorization: `Bearer ${player.token}` } }).then(r => r.json()),
      fetch(`/api/player-app/${player.playerId}/following-feed`, { headers: { Authorization: `Bearer ${player.token}` } }).then(r => r.json()),
      fetch(`/api/player-app/activities/upcoming?playerId=${player.playerId}`).then(r => r.json()),
      token ? fetch('/api/player-app/my-active-rooms', {
        headers: { 'Authorization': `Bearer ${token}` },
      }).then(r => r.json()).catch(() => ({ success: false })) : Promise.resolve({ success: false }),
    ]).then(([profileData, feedData, actData, roomsData]) => {
      if (profileData.success) setProfile(profileData);
      if (feedData.success) setFeed(feedData.feed || []);
      if (actData.success) setUpcoming((actData.activities || []).slice(0, 3));
      if (roomsData.success && roomsData.rooms?.length > 0) setActiveRooms(roomsData.rooms);
    }).finally(() => setLoading(false));

    // 🍽️ مستقلّ عن Promise.all حتى لا يؤخّر الصفحة
    if (token) {
      fetch('/api/fnb/context', { headers: { Authorization: `Bearer ${token}` } })
        .then(r => r.json())
        .then(d => {
          if (!d.success) return;
          const context = d.context || null, next = d.next || null;
          setFnb({ context, next });
          // رفٌّ مصغّر: أوّل صنفٍ من ثلاثة أقسامٍ مختلفة — من النقطة العامّة بلا حصص النادي
          const locId = context?.locationId ?? next?.locationId;
          if (locId) {
            fetch(`/api/player-app/locations/${locId}/menu`).then(r => r.json()).then(m => {
              if (!m.success) return;
              const all: any[] = m.items || [];
              const seen = new Set<string>(); const quick: any[] = [];
              for (const it of all) {
                if (it.isBundle) continue;
                const k = `${it.category || ''}|${it.subcategory || ''}`;
                if (seen.has(k)) continue;
                seen.add(k); quick.push(it);
                if (quick.length === 3) break;
              }
              setFnbShelf({ items: quick, total: all.filter(i => !i.isBundle).length, bundles: all.filter(i => i.isBundle).length });
            }).catch(() => {});
          }
          if (context) {
            fetch(`/api/fnb/my-orders?activityId=${context.activityId}`, { headers: { Authorization: `Bearer ${token}` } })
              .then(r => r.json())
              .then(o => { if (o.success) setFnbOpen((o.orders || []).filter((x: any) => x.status === 'new' || x.status === 'preparing').length); })
              .catch(() => {});
          }
        })
        .catch(() => {});
    }
  }, [player]);

  // 💬 إظهار تنبيه مجموعة الواتساب مرة واحدة (أول دخول بعد النشر)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    // v2: مفتاحٌ جديد ⇒ يظهر مرّةً للجميع (ومنهم من انضمّ للقروب الملغى) ليتابعوا القناة
    try { if (!localStorage.getItem('mafia_wa_channel_prompt_v2')) setWaGroupPrompt(true); } catch { /* ignore */ }
  }, []);
  const dismissWaGroupPrompt = () => {
    try { localStorage.setItem('mafia_wa_channel_prompt_v2', '1'); } catch { /* ignore */ }
    setWaGroupPrompt(false);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="w-10 h-10 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
      </div>
    );
  }

  const p = profile?.player;
  const stats = profile?.stats;
  const prog = profile?.progression;

  // تجميع فيد الأصدقاء بالجلسة
  const groupedFeed = groupFeedBySession(feed);

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 space-y-5 pb-6">
      {/* 🤝 صاحبه حجزله معه وينتظر تأكيده — تأكيده ينزّل سعر الاثنين */}
      <PairInviteBanner invites={pairStatus.invites} onAnswered={refreshPair} />
      {/* 💬 تنبيه الانضمام لمجموعة الواتساب — يظهر مرة واحدة عند أول دخول */}
      <AnimatePresence>
        {waGroupPrompt && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] flex items-center justify-center p-5 bg-black/75 backdrop-blur-sm"
            onClick={dismissWaGroupPrompt}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.9, opacity: 0 }}
              transition={{ type: 'spring', damping: 22, stiffness: 260 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-3xl p-6 text-center"
              style={{ background: '#0e1512', border: '1px solid rgba(37,211,102,0.35)', boxShadow: '0 0 40px rgba(37,211,102,0.2)' }}
              dir="rtl"
            >
              <div className="w-16 h-16 mx-auto rounded-full flex items-center justify-center mb-4" style={{ background: 'linear-gradient(135deg, #25d366, #128c7e)' }}>
                <svg width="34" height="34" viewBox="0 0 24 24" fill="white"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884"/></svg>
              </div>
              <h3 className="text-white text-lg font-bold mb-2">تابع قناة مافيا كلوب 📣</h3>
              <p className="text-gray-400 text-sm mb-5 leading-relaxed">آخر الأخبار ومواعيد الجلسات والعروض أولاً بأول عبر قناتنا على واتساب.</p>
              <a
                href={waGroup}
                target="_blank"
                rel="noopener noreferrer"
                onClick={dismissWaGroupPrompt}
                className="block w-full rounded-xl py-3 font-bold text-white mb-2"
                style={{ background: 'linear-gradient(135deg, #25d366, #128c7e)' }}
              >
                تابع القناة
              </a>
              <button onClick={dismissWaGroupPrompt} className="w-full py-2 text-gray-500 text-sm">لاحقاً</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 🔧 رابط تشخيص مؤقت — يُحذف لاحقاً */}
      <a href="/player/debug-push" style={{ display: 'block', textAlign: 'center', padding: 8, background: '#1a1a2e', borderRadius: 8, color: '#f59e0b', fontSize: 12, textDecoration: 'none' }}>
        🔧 تشخيص الإشعارات
      </a>

      {/* 📲 التثبيت من صفحة اللاعب — الجذر يعلن start_url=/player فتُنشأ
          أيقونة تطبيق اللاعب. تختفي البطاقة فور التثبيت (standalone). */}
      <InstallGuide app="player" />

      {/* ── الجرس + زر التحكم (للموظفين) ── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: -8 }}>
        {/* أزرار التحكم — تظهر فقط إذا الحساب مرتبط بموظف */}
        {staffInfo ? (
          <div className="flex items-center gap-2">
            <motion.button
              onClick={() => setStaffPanelOpen(true)}
              whileTap={{ scale: 0.92 }}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium transition-all"
              style={{
                background: 'linear-gradient(135deg, rgba(139,92,246,0.15), rgba(139,92,246,0.05))',
                border: '1px solid rgba(139,92,246,0.3)',
                color: '#a78bfa',
              }}
            >
              <span>🎛️</span>
              <span>لوحة التحكم</span>
            </motion.button>
            <motion.a
              href="/admin/reservations"
              whileTap={{ scale: 0.92 }}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium transition-all"
              style={{
                background: 'linear-gradient(135deg, rgba(245,158,11,0.15), rgba(245,158,11,0.05))',
                border: '1px solid rgba(245,158,11,0.3)',
                color: '#fbbf24',
                textDecoration: 'none',
              }}
            >
              <span>📋</span>
              <span>متابعة الحجوزات</span>
            </motion.a>
          </div>
        ) : <div />}
        {/* 🪙 رصيد التشبس + الجرس — مدخل «الخزنة» لاحقاً من هنا (قرار مقفل) */}
        <div className="flex items-center gap-2">
          <ChipsBalancePill />
          <NotificationBell />
        </div>
      </div>

      {/* ── بانر تفعيل الإشعارات ── */}
      <PushBanner />

      {/* ══ Staff Control Panel Bottom Sheet ══ */}
      <AnimatePresence>
        {staffPanelOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[100] flex items-end justify-center"
            onClick={() => setStaffPanelOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="w-full max-w-lg rounded-t-3xl p-6 pb-10"
              style={{
                background: 'linear-gradient(180deg, #1a1a2e 0%, #0a0a1a 100%)',
                border: '1px solid rgba(139,92,246,0.25)',
                borderBottom: 'none',
              }}
              onClick={(e) => e.stopPropagation()}
              ref={staffPanelModal.modalContentRef}
              onTouchStart={staffPanelModal.handleTouchStart}
              onTouchEnd={staffPanelModal.handleTouchEnd}
            >
              {/* Handle bar */}
              <div className="w-10 h-1 rounded-full bg-purple-400/30 mx-auto mb-5" />

              <h3 className="text-white text-lg font-bold text-center mb-1">
                🎛️ لوحة التحكم
              </h3>
              <p className="text-gray-500 text-xs text-center mb-5">
                مرحباً {staffInfo?.displayName} • {staffInfo?.role === 'admin' ? 'مدير' : staffInfo?.role === 'leader' ? 'قائد' : 'موظف'}
              </p>

              <div className="space-y-3">
                {/* لوحة الإدارة */}
                <motion.a
                  href="/admin"
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.05 }}
                  className="w-full rounded-xl p-4 flex items-center justify-between transition-all active:scale-[0.98] block"
                  style={{
                    background: 'linear-gradient(135deg, rgba(138,3,3,0.12), rgba(138,3,3,0.04))',
                    border: '1px solid rgba(138,3,3,0.25)',
                    textDecoration: 'none',
                  }}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{
                      background: 'linear-gradient(135deg, rgba(138,3,3,0.2), rgba(138,3,3,0.08))',
                      border: '1px solid rgba(138,3,3,0.4)',
                    }}>
                      <span className="text-lg">📊</span>
                    </div>
                    <div className="text-right">
                      <p className="text-white text-sm font-medium">لوحة الإدارة</p>
                      <p className="text-gray-500 text-[10px]">Dashboard • إحصائيات وأنشطة ومالية</p>
                    </div>
                  </div>
                  <span className="text-red-400 text-lg">←</span>
                </motion.a>

                {/* غرفة العمليات (ليدر) */}
                {['admin', 'manager', 'leader'].includes(staffInfo?.role || '') && (
                  <motion.a
                    href="/leader"
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.1 }}
                    className="w-full rounded-xl p-4 flex items-center justify-between transition-all active:scale-[0.98] block"
                    style={{
                      background: 'linear-gradient(135deg, rgba(197,160,89,0.12), rgba(197,160,89,0.04))',
                      border: '1px solid rgba(197,160,89,0.25)',
                      textDecoration: 'none',
                    }}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{
                        background: 'linear-gradient(135deg, rgba(197,160,89,0.2), rgba(197,160,89,0.08))',
                        border: '1px solid rgba(197,160,89,0.4)',
                      }}>
                        <span className="text-lg">🕹️</span>
                      </div>
                      <div className="text-right">
                        <p className="text-white text-sm font-medium">غرفة العمليات</p>
                        <p className="text-gray-500 text-[10px]">Leader • إدارة وتشغيل الألعاب</p>
                      </div>
                    </div>
                    <span className="text-amber-400 text-lg">←</span>
                  </motion.a>
                )}

                {/* شاشة العرض */}
                <motion.a
                  href="/display"
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.15 }}
                  className="w-full rounded-xl p-4 flex items-center justify-between transition-all active:scale-[0.98] block"
                  style={{
                    background: 'linear-gradient(135deg, rgba(59,130,246,0.12), rgba(59,130,246,0.04))',
                    border: '1px solid rgba(59,130,246,0.25)',
                    textDecoration: 'none',
                  }}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{
                      background: 'linear-gradient(135deg, rgba(59,130,246,0.2), rgba(59,130,246,0.08))',
                      border: '1px solid rgba(59,130,246,0.4)',
                    }}>
                      <span className="text-lg">📺</span>
                    </div>
                    <div className="text-right">
                      <p className="text-white text-sm font-medium">شاشة العرض</p>
                      <p className="text-gray-500 text-[10px]">Display • عرض حالة اللعبة</p>
                    </div>
                  </div>
                  <span className="text-blue-400 text-lg">←</span>
                </motion.a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* 🕴️ لمن أجّل جولة «الليلة الأولى» أو توقّف في منتصفها — لا شيء إن كانت مطفأة أو مُتمّة */}
      <GuideHomeBanner />
      {/* 🎬 باب ليلة الإطلاق — يوم الإطلاق وحده (وللأدمن دائماً للتجربة) */}
      <LaunchEntryCard />
      {/* 🎱 باب البنجو — حين تكون لعبة مفتوحة، ولمن فُتح له البنجو (المفتاح، أو حساب مرتبط بأدمن) */}
      <BingoEntryCard />
      {/* 🌹 «تعرّف على العيلة» — في وضع العيلة وحده، وتختفي حين يسلّم على الكلّ ويأخذ هديّته */}
      <WaFamilyCard />
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        data-guide="home-card"
        className="rounded-2xl p-5 relative overflow-hidden"
        style={{
          background: 'linear-gradient(135deg, rgba(251,191,36,0.08), rgba(5,5,5,0.9))',
          border: '1px solid rgba(251,191,36,0.15)',
        }}
      >
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-full flex items-center justify-center overflow-hidden shadow-lg shadow-amber-500/10" style={{border:'3px solid rgba(251,191,36,0.4)',background:'linear-gradient(145deg,#1a1a1a,#2a2a2a)'}}>
            {p?.avatarUrl ? (
              <img src={p.avatarUrl} alt="" className="w-full h-full object-cover" />
            ) : (
              <span className="text-3xl">🎭</span>
            )}
          </div>
          <div className="flex-1">
            <h1 className="text-lg font-bold text-white">أهلاً {p?.name || 'لاعب'} 👋</h1>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-xs px-2 py-0.5 rounded-full" style={{
                background: 'rgba(251,191,36,0.15)',
                color: '#fbbf24',
              }}>
                {RANK_BADGES[prog?.rankTier] || '🕵️'} {RANK_NAMES_AR[prog?.rankTier] || 'مُخبر'} • Lv.{prog?.level || 1}{profile?.homeCityName ? ` • ${profile.homeCityName}` : ''}
              </span>
            </div>
          </div>
        </div>

        {/* XP Progress */}
        <div className="mt-4">
          <div className="flex justify-between text-[10px] text-gray-500 mb-1">
            <span>XP {prog?.xp || 0}</span>
            <span>{prog?.nextLevelXP || 500}</span>
          </div>
          <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${prog?.xpProgress || 0}%` }}
              className="h-full rounded-full"
              style={{ background: 'linear-gradient(90deg, #fbbf24, #ef4444)' }}
            />
          </div>
        </div>
      </motion.div>

      {/* ── 🏙️ رتبتي في المدن — فقط لمن له صفٌّ في أكثر من مدينة؛ لاعب المدينة الواحدة يرى الصفحة كما هي ── */}
      {Array.isArray(profile?.standings) && profile.standings.length > 1 && (
        <div>
          <h2 className="text-white text-sm font-semibold mb-2">🏙️ رتبتي في المدن</h2>
          <div className="grid grid-cols-2 gap-2">
            {profile.standings.map((s: any) => {
              const tone = cityTone(s.cityId);
              const isHome = s.cityId === profile?.homeCityId;
              return (
                <Link
                  key={s.cityId}
                  href={`/player/rank?city=${s.cityId}`}
                  className="rounded-xl p-3 block active:scale-[0.98] transition-transform"
                  style={{ background: tone.bg, border: `1px solid ${tone.border}` }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold" style={{ color: tone.text }}>{s.cityName}</span>
                    {isHome && <span className="text-[9px] text-gray-500">الأساسيّة</span>}
                  </div>
                  <p className="text-white text-sm font-bold mt-1">{RANK_BADGES[s.rankTier] || '🕵️'} {RANK_NAMES_AR[s.rankTier] || 'مُخبر'}</p>
                  <p className="text-[10px] mt-0.5" style={{ color: tone.text }}>{s.rankRR ?? 0} RR • Lv.{s.level || 1}</p>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Quick Stats ── */}
      <div className="grid grid-cols-4 gap-2">
        {[
          { label: 'مباريات', value: stats?.totalMatches || 0, color: '#fbbf24' },
          { label: 'فوز', value: `${stats?.winRate || 0}%`, color: '#22c55e' },
          { label: 'نجاة', value: `${stats?.survivalRate || 0}%`, color: '#3b82f6' },
          { label: 'سلسلة', value: stats?.longestWinStreak || 0, color: '#f97316' },
        ].map((s, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className="rounded-xl p-3 text-center"
            style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}
          >
            <div className="text-lg font-bold" style={{ color: s.color }}>{s.value}</div>
            <div className="text-[10px] text-gray-500 mt-0.5">{s.label}</div>
          </motion.div>
        ))}
      </div>

      {/* ── لعبة نشطة ── */}
      {profile?.activeGame && (() => {
        const g = profile.activeGame;
        const isDead = g.isAlive === false;
        const isOver = g.phase === 'GAME_OVER';
        const canLeave = isDead || isOver;

        return (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="rounded-2xl p-4"
            style={{
              background: canLeave
                ? 'linear-gradient(135deg, rgba(239,68,68,0.1), rgba(5,5,5,0.9))'
                : 'linear-gradient(135deg, rgba(34,197,94,0.15), rgba(5,5,5,0.9))',
              border: canLeave
                ? '1px solid rgba(239,68,68,0.25)'
                : '1px solid rgba(34,197,94,0.3)',
            }}
          >
            <div className="flex items-center justify-between">
              <div>
                <span className={`text-xs font-medium ${canLeave ? 'text-red-400' : 'text-green-400'}`}>
                  {isOver ? '🏁 اللعبة انتهت' : isDead ? '💀 تم إقصاؤك' : '🟢 لعبة نشطة'}
                </span>
                <p className="text-white text-sm mt-1">{g.gameName}</p>
              </div>
              <div className="flex items-center gap-2">
                {canLeave && (
                  <button
                    onClick={async (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      try {
                        const { io } = await import('socket.io-client');
                        const socketUrl = process.env.NEXT_PUBLIC_SOCKET_URL || '';
                        const s = io(socketUrl, { transports: ['websocket'] });
                        s.emit('room:player-exit', {
                          roomId: g.roomId,
                          playerId: player?.playerId,
                        }, (res: any) => {
                          s.disconnect();
                          if (res?.success) {
                            setProfile((prev: any) => prev ? { ...prev, activeGame: null } : prev);
                          }
                        });
                        // timeout fallback
                        setTimeout(() => { s.disconnect(); }, 3000);
                      } catch {}
                    }}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-medium transition-all bg-red-500/20 text-red-400 border border-red-500/30 hover:bg-red-500/30"
                  >
                    🚪 مغادرة
                  </button>
                )}
                <button
                    onClick={() => {
                      localStorage.removeItem('mafia_user_exited');
                      router.push('/player/join');
                    }}
                    className={`text-xs ${canLeave ? 'text-gray-500' : 'text-green-400'} bg-transparent border-none cursor-pointer`}
                  >العودة ←</button>
              </div>
            </div>
          </motion.div>
        );
      })()}
      {/* ── غرف نشطة لحجوزاتك ── */}
      {activeRooms.length > 0 && (
        <div className="space-y-2">
          {activeRooms.map((entry: any) => (
            <motion.div
              key={entry.activityId}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-2xl p-4"
              style={{
                background: 'linear-gradient(135deg, rgba(251,191,36,0.12), rgba(5,5,5,0.9))',
                border: '1px solid rgba(251,191,36,0.25)',
              }}
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-amber-400 text-xs font-medium">🎮 غرفة مفتوحة لحجزك</span>
                  <p className="text-white text-sm mt-1">{entry.activityName}</p>
                  <p className="text-gray-500 text-[10px] mt-0.5">
                    {entry.rooms.length === 1 ? `كود الغرفة: ${entry.rooms[0].sessionCode}` : `${entry.rooms.length} غرف متاحة`}
                  </p>
                </div>
                <button
                  onClick={() => {
                    // مسح الجلسة القديمة لضمان عدم الدخول التلقائي لغرفة سابقة
                    localStorage.removeItem('mafia_session');
                    localStorage.removeItem('mafia_user_exited');
                    if (entry.rooms.length === 1) {
                      // غرفة واحدة → دخول مباشر
                      router.push(`/player/join?code=${entry.rooms[0].sessionCode}`);
                    } else {
                      // أكثر من غرفة → فتح موديل الاختيار
                      setRoomSelectActivity(entry);
                    }
                  }}
                  className="px-4 py-2 rounded-xl text-sm font-bold transition-all"
                  style={{
                    background: 'linear-gradient(135deg, #fbbf24, #d97706)',
                    color: '#000',
                    boxShadow: '0 0 20px rgba(251,191,36,0.2)',
                  }}
                >
                  🎯 ادخل
                </button>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* 🎟️ بطاقة الولاء — تظهر فقط عند تشغيل الميزة */}
      {loyalty.data?.enabled && <LoyaltyHomeBanner me={loyalty.data} />}

      {/* 🏦 خزنة الدون — باب ثانٍ للمتجر.
          ⚠️ كان قرص الرصيد في الترويسة **الباب الوحيد** إليه من الصفحة كلها،
             ويختفي عند أي فشل جلب. لافتة بنفس نمط لافتات الصفحة تجعل المتجر
             مرئياً بذاته لا مخبوءاً خلف رقاقة صغيرة بجوار الجرس. */}
      <button
        onClick={() => router.push('/player/store')}
        className="w-full rounded-2xl p-4 text-right transition-all"
        style={{
          background: 'linear-gradient(135deg, rgba(251,191,36,0.10), rgba(5,5,5,0.9))',
          border: '1px solid rgba(251,191,36,0.22)',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="text-amber-400 text-xs font-medium">🏦 خزنة الدون</span>
            <p className="text-white text-sm mt-1">إطارك ولقبك وتشريفة دخولك — يراها كل من في القاعة</p>
          </div>
          <span className="px-4 py-2 rounded-xl text-sm font-bold whitespace-nowrap"
            style={{ background: 'linear-gradient(135deg, #fbbf24, #d97706)', color: '#1a1206' }}>افتح →</span>
        </div>
      </button>

      {/* 🍽️ منيو المكان — «الرفّ»: مع سياقٍ مفتوح أو حجزٍ قادم. لا تختفي حتى تفتح النافذة. */}
      {fnb && (fnb.context || fnb.next) && (() => {
        const open = !!fnb.context;
        const name = fnb.context?.locationName || fnb.next?.locationName;
        const act = fnb.context?.activityName || fnb.next?.activityName;
        const ar = (v: number) => String(v).replace(/[0-9]/g, c => '٠١٢٣٤٥٦٧٨٩'[+c]);
        return (
          <button
            onClick={() => router.push('/player/order')}
            className="w-full rounded-2xl p-4 text-right transition-all"
            style={{ background: 'linear-gradient(135deg, rgba(197,160,89,0.14), rgba(5,5,5,0.9))', border: '1px solid rgba(197,160,89,0.35)' }}
          >
            <div className="flex items-center gap-2">
              <span style={{ color: '#e7cf8d' }}><IcoPlate size={18} /></span>
              <b className="flex-1 min-w-0 truncate text-white text-sm">منيو {name}</b>
              <span className="text-[10px] px-2 py-0.5 rounded-full shrink-0"
                style={open ? { background: 'rgba(74,222,128,0.15)', color: '#9be0b6' } : { background: 'rgba(197,160,89,0.15)', color: '#f3dea3' }}>
                {open ? 'الطلب مفتوح الآن' : `يفتح الطلب الساعة ${fnb.next.opensAt}`}
              </span>
            </div>
            <p className="text-[11px] text-gray-400 mt-1 truncate">
              {act}
              {fnbShelf.total ? ` · ${ar(fnbShelf.total)} صنفاً${fnbShelf.bundles ? ` و${ar(fnbShelf.bundles)} عروض` : ''}` : ''}
              {fnbOpen > 0 && <span style={{ color: '#fcd34d' }}> · {ar(fnbOpen)} طلبٌ قيد المتابعة</span>}
            </p>
            <div className="flex gap-1.5 mt-2.5">
              {fnbShelf.items.map((it: any) => (
                <div key={it.id} className="flex-1 min-w-0 rounded-xl p-2 flex flex-col gap-0.5" style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <b className="text-[11.5px] text-white truncate">{it.name}</b>
                  <span className="text-[12px] font-black tabular-nums" style={{ color: '#fcd34d' }}>{parseFloat(it.price).toFixed(2)}</span>
                </div>
              ))}
              <span className="shrink-0 px-4 py-2 rounded-xl text-[12.5px] font-extrabold flex items-center" style={{ background: 'linear-gradient(135deg, #d9b563, #a7833a)', color: '#150f04' }}>
                {open ? 'اطلب' : 'تصفّح'}
              </span>
            </div>
          </button>
        );
      })()}

      {/* 🌐 استضافة لعبة عن بُعد — تظهر فقط للحسابات المصرّح لها (can_host_remote) */}
      {p?.canHostRemote && (
        <button
          onClick={() => router.push('/player/host')}
          className="w-full rounded-2xl p-4 text-right transition-all"
          style={{
            background: 'linear-gradient(135deg, rgba(197,160,89,0.14), rgba(5,5,5,0.9))',
            border: '1px solid rgba(197,160,89,0.3)',
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="text-[#C5A059] text-xs font-medium">🌐 استضافة لعبة عن بُعد</span>
              <p className="text-white text-sm mt-1">أنشئ غرفةً وأدِرها كمُوجِّه — يشترك أصدقاؤك من أجهزتهم</p>
            </div>
            <span className="px-4 py-2 rounded-xl text-sm font-bold whitespace-nowrap" style={{ background: 'linear-gradient(135deg,#d8b25a,#c0912f)', color: '#1a1206' }}>استضِف →</span>
          </div>
        </button>
      )}

      {/* ── موديل اختيار الغرفة ── */}
      <AnimatePresence>
        {roomSelectActivity && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end justify-center"
            onClick={() => setRoomSelectActivity(null)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="w-full max-w-lg rounded-t-3xl p-6 pb-10"
              style={{
                background: 'linear-gradient(180deg, #1a1a1a 0%, #0a0a0a 100%)',
                border: '1px solid rgba(251,191,36,0.2)',
                borderBottom: 'none',
              }}
              onClick={(e) => e.stopPropagation()}
              ref={roomSelectModal.modalContentRef}
              onTouchStart={roomSelectModal.handleTouchStart}
              onTouchEnd={roomSelectModal.handleTouchEnd}
            >
              {/* Handle bar */}
              <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-5" />

              <h3 className="text-white text-lg font-bold text-center mb-1">
                اختر غرفة
              </h3>
              <p className="text-gray-500 text-xs text-center mb-5">
                {roomSelectActivity.activityName} — {roomSelectActivity.rooms.length} غرف متاحة
              </p>

              <div className="space-y-3">
                {roomSelectActivity.rooms.map((room: any, i: number) => (
                  <motion.button
                    key={room.sessionId}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: i * 0.08 }}
                    onClick={() => {
                      localStorage.removeItem('mafia_session');
                      localStorage.removeItem('mafia_user_exited');
                      setRoomSelectActivity(null);
                      router.push(`/player/join?code=${room.sessionCode}`);
                    }}
                    className="w-full rounded-xl p-4 flex items-center justify-between transition-all active:scale-[0.98]"
                    style={{
                      background: 'rgba(255,255,255,0.04)',
                      border: '1px solid rgba(255,255,255,0.08)',
                    }}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{
                        background: 'linear-gradient(135deg, rgba(251,191,36,0.15), rgba(251,191,36,0.05))',
                        border: '1px solid rgba(251,191,36,0.3)',
                      }}>
                        <span className="text-amber-400 text-sm font-bold">{i + 1}</span>
                      </div>
                      <div className="text-right">
                        <p className="text-white text-sm font-medium">{room.sessionName || `غرفة ${i + 1}`}</p>
                        <p className="text-gray-500 text-[10px] font-mono">كود: {room.sessionCode} • {room.maxPlayers} لاعب</p>
                      </div>
                    </div>
                    <span className="text-amber-400 text-lg">→</span>
                  </motion.button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── أنشطة قادمة ── */}
      {upcoming.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-white text-sm font-semibold">📅 أنشطة قادمة</h2>
            <Link href="/player/games" className="text-amber-500/60 text-[10px]">عرض الكل ←</Link>
          </div>
          <div className="space-y-2">
            {upcoming.map((act: any) => {
              const diff = DIFFICULTY_LABELS[act.difficulty] || DIFFICULTY_LABELS.medium;
              return (
                <motion.div
                  key={act.id}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => setSelectedActivity(act)}
                  className="rounded-xl p-3 flex items-center justify-between cursor-pointer active:bg-white/[0.06] transition-colors"
                  style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-white text-sm">{act.name}</p>
                      <span className="text-[8px] px-1.5 py-0.5 rounded-full" style={{
                        background: `${diff.color}15`,
                        color: diff.color,
                      }}>{diff.icon} {diff.label}</span>
                    </div>
                    <p className="text-gray-500 text-[10px] mt-0.5">
                      {new Date(act.date).toLocaleDateString('ar-JO', { weekday: 'short', month: 'short', day: 'numeric' })}
                      {act.locationName && ` • 📍 ${act.locationName}`}
                      {act.cityName && (
                        <span className="mr-1.5 text-[9px] px-1.5 py-0.5 rounded-full" style={{ background: cityTone(act.cityId).bg, color: cityTone(act.cityId).text }}>{act.cityName}</span>
                      )}
                    </p>
                    <p className="text-gray-600 text-[10px] mt-0.5">
                      👥 {act.bookedCount}/{act.maxPlayers || 20} لاعب
                    </p>
                  </div>
                  <span className="text-amber-400 text-xs">🎟️</span>
                </motion.div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── فيد الأصدقاء ── */}
      {groupedFeed.length > 0 ? (
        <div>
          <h2 className="text-white text-sm font-semibold mb-3">👥 أخبار أصدقائك</h2>
          <div className="space-y-2">
            {groupedFeed.slice(0, 8).map((item: any, i: number) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.03 }}
                className="rounded-xl p-3 flex items-center gap-3"
                style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}
              >
                <div className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center text-xs shrink-0 overflow-hidden">
                  {item.avatarUrl ? (
                    <img src={item.avatarUrl} className="w-full h-full rounded-full object-cover" alt="" />
                  ) : '🎭'}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-white text-xs font-medium truncate">{item.playerName}</p>
                  <p className="text-gray-500 text-[10px]">{item.description}</p>
                </div>
                {item.type === 'level_up' && (
                  <span className="text-amber-400 text-xs shrink-0">🎉</span>
                )}
                {item.type === 'session' && (
                  <span className="text-cyan-400 text-[10px] shrink-0">🎮 {item.matchCount}</span>
                )}
              </motion.div>
            ))}
          </div>
        </div>
      ) : (
        <div className="text-center py-6">
          <p className="text-gray-600 text-sm">لا أخبار بعد — تابع لاعبين من صفحة التصنيف!</p>
        </div>
      )}

      {/* ── تابعنا على وسائل التواصل ── */}
      <div className="space-y-2">
        <h2 className="text-white text-sm font-semibold">📱 تابعنا</h2>
        <div className="grid grid-cols-2 gap-2">
          <motion.a
            href={INSTAGRAM_URL}
            target="_blank"
            rel="noopener noreferrer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="block rounded-2xl p-4 text-center"
            style={{
              background: 'linear-gradient(135deg, rgba(225,48,108,0.1), rgba(131,58,180,0.1), rgba(253,29,29,0.05))',
              border: '1px solid rgba(225,48,108,0.2)',
            }}
          >
            <p className="text-sm font-medium" style={{ color: '#e1306c' }}>
              📸 Instagram
            </p>
            <p className="text-gray-500 text-[10px] mt-1">@mafia_club_jo</p>
          </motion.a>

          <motion.a
            href={SNAPCHAT_URL}
            target="_blank"
            rel="noopener noreferrer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="block rounded-2xl p-4 text-center"
            style={{
              background: 'linear-gradient(135deg, rgba(255,252,0,0.08), rgba(255,221,0,0.05))',
              border: '1px solid rgba(255,252,0,0.2)',
            }}
          >
            <p className="text-sm font-medium" style={{ color: '#FFFC00' }}>
              👻 Snapchat
            </p>
            <p className="text-gray-500 text-[10px] mt-1">@mafia_club26</p>
          </motion.a>
        </div>

        {/* 💬 زر الانضمام لمجموعة الواتساب */}
        <motion.a
          href={waGroup}
          target="_blank"
          rel="noopener noreferrer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="flex items-center justify-center gap-2 rounded-2xl p-4 mt-1"
          style={{
            background: 'linear-gradient(135deg, rgba(37,211,102,0.15), rgba(18,140,126,0.08))',
            border: '1px solid rgba(37,211,102,0.35)',
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="#25d366">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884"/>
          </svg>
          <span className="text-sm font-bold" style={{ color: '#25d366' }}>تابع قناة الواتساب</span>
        </motion.a>
      </div>

      {/* ── زر التواصل العائم ── يفتح بوت واتساب «الدون».
          تاريخه: عطّلت ميتا الحساب القديم في ٣١ يوليو ٢٠٢٦ فحُوِّل الزرّ مؤقّتاً إلى إنستغرام؛
          عاد إلى واتساب في ١٩ أيلول ٢٠٢٦ مع الرقم الجديد (0781495972) على حساب أعمال جديد،
          ومنذ ٢٤ تشرين الأوّل ٢٠٢٦ يفتح رقم الأعمال (0793390966) دائماً. */}
      <a
        href={waBot}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="راسلنا على واتساب"
        className="fixed left-4 z-50 w-14 h-14 rounded-full flex items-center justify-center shadow-lg shadow-emerald-500/30 transition-transform hover:scale-110 active:scale-95"
        style={{ bottom: 'calc(var(--nav-h) + 12px)', background: 'linear-gradient(135deg, #25d366, #128c7e)' }}
      >
        <svg width="30" height="30" viewBox="0 0 24 24" fill="white" aria-hidden="true">
          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884"/>
        </svg>
      </a>

      {/* ── Modal تفاصيل النشاط ── */}
      <AnimatePresence>
        {selectedActivity && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 z-[100] flex items-end justify-center"
            onClick={() => setSelectedActivity(null)}
            {...activityModal.backdropProps}
          >
            <motion.div
              initial={{ y: 300 }}
              animate={{ y: 0 }}
              exit={{ y: 300 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="w-full max-w-lg rounded-t-3xl p-6 max-h-[80vh] overflow-y-auto"
              style={{ background: '#111', border: '1px solid rgba(255,255,255,0.08)', ...activityModal.modalProps.style }}
              onClick={e => e.stopPropagation()}
              ref={activityModal.modalContentRef}
              onTouchStart={activityModal.handleTouchStart}
              onTouchEnd={activityModal.handleTouchEnd}
            >
              <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-4" />
              <h3 className="text-white text-lg font-bold mb-1">{selectedActivity.name}</h3>

              {selectedActivity.description && (
                <p className="text-gray-400 text-xs mb-3">{selectedActivity.description}</p>
              )}

              <div className="space-y-2 mb-4">
                <div className="flex items-center gap-2 text-sm text-gray-300">
                  <span>📅</span>
                  <span>{new Date(selectedActivity.date).toLocaleDateString('ar-JO', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                {selectedActivity.locationName && (
                  <div className="flex items-center gap-2 text-sm text-gray-300">
                    <span>📍</span>
                    <span>{selectedActivity.locationName}</span>
                  </div>
                )}
                <div className="flex items-center gap-2 text-sm text-gray-300">
                  <span>👥</span>
                  <span>{selectedActivity.bookedCount}/{selectedActivity.maxPlayers || 20} لاعب</span>
                </div>
                {(() => {
                  const d = DIFFICULTY_LABELS[selectedActivity.difficulty] || DIFFICULTY_LABELS.medium;
                  return (
                    <div className="flex items-center gap-2 text-sm">
                      <span>{d.icon}</span>
                      <span style={{ color: d.color }}>{d.label}</span>
                    </div>
                  );
                })()}
                {selectedActivity.basePrice && selectedActivity.basePrice !== '0' && (
                  <div className="flex items-center gap-2 text-sm text-gray-300">
                    <span>💰</span>
                    <span>{selectedActivity.basePrice} د.أ</span>
                  </div>
                )}
              </div>

              {/* عروض المكان */}
              {(() => {
                const offers: any[] = Array.isArray(selectedActivity.locationOffers) ? selectedActivity.locationOffers : [];
                if (offers.length === 0) return null;
                return (
                  <div className="mb-4">
                    <p className="text-gray-400 text-xs mb-2">🎁 العروض المتاحة:</p>
                    <div className="space-y-1.5">
                      {offers.map((offer: any, idx: number) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-xl text-xs bg-white/5 border border-white/5 text-gray-300"
                        >
                          <span className="text-amber-400">{offer.name || offer.title || `عرض ${idx + 1}`}</span>
                          {offer.price && <span className="text-gray-500 mr-2"> • {offer.price} د.أ</span>}
                          {offer.description && <p className="text-gray-500 text-[10px] mt-0.5">{offer.description}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setSelectedActivity(null);
                    router.push('/player/games');
                  }}
                  className="flex-1 py-3 rounded-xl text-sm font-medium text-black"
                  style={{ background: 'linear-gradient(135deg, #fbbf24, #f59e0b)' }}
                >
                  احجز الآن 🎟️
                </button>
                {selectedActivity.locationMapUrl && (
                  <a
                    href={selectedActivity.locationMapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-3 px-4 rounded-xl text-sm font-medium text-white flex items-center gap-1"
                    style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.1)' }}
                  >
                    📍 الموقع
                  </a>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── تجميع الفيد بالجلسة ──
function groupFeedBySession(feed: any[]): any[] {
  const groups: any[] = [];
  const sessionMap = new Map<string, any>();

  for (const item of feed) {
    const playerId = item.playerId;
    const dateKey = item.matchDate ? new Date(item.matchDate).toDateString() : '';
    const key = `${playerId}-${dateKey}`;

    if (sessionMap.has(key)) {
      sessionMap.get(key).matchCount++;
    } else {
      const entry = {
        type: 'session',
        playerId,
        playerName: item.playerInfo?.name || item.playerName,
        avatarUrl: item.playerInfo?.avatarUrl,
        matchCount: 1,
        dateKey,
        description: `لعب يوم ${dateKey ? new Date(dateKey).toLocaleDateString('ar-JO', { weekday: 'long', month: 'short', day: 'numeric' }) : ''}`,
      };
      sessionMap.set(key, entry);
    }
  }

  // تحديث الوصف بعد التجميع
  sessionMap.forEach((entry) => {
    entry.description += ` — ${entry.matchCount} ${entry.matchCount === 1 ? 'لعبة' : 'ألعاب'}`;
    groups.push(entry);
  });

  return groups;
}

// ══════════════════════════════════════════════════════
// 🔔 بانر تفعيل الإشعارات — يظهر مرة واحدة
// ══════════════════════════════════════════════════════
function PushBanner() {
  const { permissionState, needsInstall, requestPermission } = usePushNotifications();
  const [dismissed, setDismissed] = useState(false);
  const [enabling, setEnabling] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const d = localStorage.getItem('push_banner_dismissed');
      if (d) setDismissed(true);
    }
  }, []);

  const dismiss = () => {
    setDismissed(true);
    localStorage.setItem('push_banner_dismissed', '1');
  };

  // لا تعرض إذا: ممنوح / مرفوض / أخفاه المستخدم
  if (dismissed || permissionState === 'granted' || permissionState === 'denied') return null;

  // ── iOS بدون PWA ──
  if (needsInstall) {
    return (
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        style={{
          background: 'linear-gradient(135deg, rgba(245,158,11,0.1), rgba(245,158,11,0.03))',
          border: '1px solid rgba(245,158,11,0.2)',
          borderRadius: 14, padding: '14px 16px', position: 'relative',
        }}
      >
        <button onClick={dismiss} style={{
          position: 'absolute', top: 8, left: 8, background: 'none', border: 'none',
          color: 'rgba(255,255,255,0.3)', fontSize: 16, cursor: 'pointer', lineHeight: 1,
        }}>✕</button>
        <div style={{ color: '#f59e0b', fontWeight: 700, fontSize: 14, marginBottom: 6 }}>
          📱 فعّل الإشعارات على iPhone
        </div>
        <div style={{ color: 'rgba(255,255,255,0.6)', fontSize: 12, lineHeight: 1.7 }}>
          1. اضغط <span style={{ fontSize: 15 }}>⎙</span> (مشاركة) في أسفل Safari<br/>
          2. اختر <strong style={{ color: '#fff' }}>"إضافة إلى الشاشة الرئيسية"</strong><br/>
          3. افتح التطبيق من الشاشة الرئيسية ثم فعّل الإشعارات
        </div>
      </motion.div>
    );
  }

  // ── زر تفعيل عادي (Android / Desktop / iOS PWA) ──
  if (permissionState === 'prompt') {
    return (
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        style={{
          background: 'linear-gradient(135deg, rgba(59,130,246,0.1), rgba(59,130,246,0.03))',
          border: '1px solid rgba(59,130,246,0.2)',
          borderRadius: 14, padding: '14px 16px',
          display: 'flex', alignItems: 'center', gap: 12, position: 'relative',
        }}
      >
        <button onClick={dismiss} style={{
          position: 'absolute', top: 8, left: 8, background: 'none', border: 'none',
          color: 'rgba(255,255,255,0.3)', fontSize: 16, cursor: 'pointer', lineHeight: 1,
        }}>✕</button>
        <div style={{ fontSize: 28 }}>🔔</div>
        <div style={{ flex: 1 }}>
          <div style={{ color: '#fff', fontWeight: 600, fontSize: 14, marginBottom: 2 }}>
            لا تفوّت أي تحديث!
          </div>
          <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 12 }}>
            فعّل الإشعارات لتصلك أخبار الأنشطة والألعاب
          </div>
        </div>
        <button
          onClick={async () => {
            setEnabling(true);
            const ok = await requestPermission();
            setEnabling(false);
            if (ok) dismiss();
          }}
          disabled={enabling}
          style={{
            padding: '8px 18px', borderRadius: 10, border: 'none',
            background: enabling ? 'rgba(59,130,246,0.3)' : '#3b82f6',
            color: '#fff', fontWeight: 600, fontSize: 13,
            cursor: enabling ? 'wait' : 'pointer', whiteSpace: 'nowrap',
          }}
        >
          {enabling ? '⏳' : 'تفعيل'}
        </button>
      </motion.div>
    );
  }

  return null;
}
