'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import CityBadge, { LocationOptgroups } from '@/components/admin/CityBadge';
import { useActiveSeason } from '@/hooks/useActiveSeason';
import { AR_MONTHS } from '@/lib/constants';
import { BingoNightPicker, nightPayload, type NightPick } from '@/components/bingo/BingoTemplates';

interface ActivityFormProps {
  locations: any[];
  onSubmit: (data: any) => Promise<void>;
  onCancel: () => void;
}

const CURRENCY = 'د.أ';
const API_URL = process.env.NEXT_PUBLIC_API_URL || '';
function getToken() { return typeof window !== 'undefined' ? localStorage.getItem('token') : null; }
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];



export default function ActivityForm({ locations, onSubmit, onCancel }: ActivityFormProps) {
  const [date, setDate] = useState('');
  const [locationId, setLocationId] = useState<string>('');
  const [basePrice, setBasePrice] = useState('0');
  const [description, setDescription] = useState('');
  const [maxCapacity, setMaxCapacity] = useState('20');
  const [difficulty, setDifficulty] = useState('medium');
  const [submitting, setSubmitting] = useState(false);
  // 🎱 نوع الفعاليّة (قرار المالك 2026-12-02): مافيا ← غرفة مافيا عادي؛ بنجو ← لعبة بنجو من قالب (كما هو أو معدّل)
  const [gameKind, setGameKind] = useState<'mafia' | 'bingo'>('mafia');
  const [bingoPick, setBingoPick] = useState<NightPick | null>(null);
  const [submitErr, setSubmitErr] = useState('');
  const onPick = (p: NightPick) => {
    // سعر البنجو منفصل: سعر القالب بيتعبّى بحقل السعر لمّا يتغيّر القالب
    if (p.price != null && p.templateId !== bingoPick?.templateId) setBasePrice(String(p.price));
    setBingoPick(p);
  };
  const [sendNotification, setSendNotification] = useState(true);
  // 🏙️ هدفُ الإشعار: لاعبو مدينة المكان افتراضاً، و«الكلّ» استثناءً لهذه المرّة (مدينةٌ بلا لاعبين بعد)
  const [notifyScope, setNotifyScope] = useState<'city' | 'all'>('city');
  // المكانُ إلزاميّ (الخادم يرفض بـ LOCATION_REQUIRED) — الخطأُ يظهر بعد اللمس أو محاولة الإرسال
  const [locTouched, setLocTouched] = useState(false);
  const { season } = useActiveSeason();
  const [requireTicket, setRequireTicket] = useState(false);
  const [manualSeatSelection, setManualSeatSelection] = useState(false);
  const [seatTemplateId, setSeatTemplateId] = useState<string>('');
  const [seatTemplates, setSeatTemplates] = useState<any[]>([]);
  // 🍽️ طلبات المنيو
  const [menuOrderingEnabled, setMenuOrderingEnabled] = useState(false);
  // 📍 سياج الفعاليّة — لا يُفعّل إلّا لمكانٍ مضبوط النقطة (والخادم يعيد الفحص)
  const [geofenceEnabled, setGeofenceEnabled] = useState(false);
  const [geofenceRadiusM, setGeofenceRadiusM] = useState<string>('');
  const [addGameFeeToBill, setAddGameFeeToBill] = useState(false);



  const selectedLocation = locations.find(l => l.id === Number(locationId));
  const venueHasPoint = !!(selectedLocation && selectedLocation.latitude !== null && selectedLocation.latitude !== undefined);
  const venueRadius = selectedLocation?.geofenceRadiusM ?? 200;
  // تغيير المكان إلى مكانٍ بلا نقطة يُطفئ المفتاح — وإلّا رُفِض الحفظ بلا سببٍ ظاهر
  useEffect(() => { if (!venueHasPoint && geofenceEnabled) setGeofenceEnabled(false); }, [venueHasPoint, geofenceEnabled]);

  // تحميل قوالب المقاعد
  useEffect(() => {
    (async () => {
      try {
        const token = getToken();
        const res = await fetch(`${API_URL}/api/seat-templates`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          setSeatTemplates(data.templates || []);
          // تعيين القالب الافتراضي
          const defaultTpl = (data.templates || []).find((t: any) => t.isDefault);
          if (defaultTpl) {
            setSeatTemplateId(String(defaultTpl.id));
            setMaxCapacity(String(defaultTpl.totalSeats));
          }
        }
      } catch {}
    })();
  }, []);

  // عند تغيير القالب → تحديث السعة
  useEffect(() => {
    if (seatTemplateId) {
      const tpl = seatTemplates.find(t => t.id === Number(seatTemplateId));
      if (tpl) setMaxCapacity(String(tpl.totalSeats));
    }
  }, [seatTemplateId, seatTemplates]);



  function generateName(): string {
    if (!date) return '';
    const d = new Date(date);
    const locName = selectedLocation?.name || '';
    return `${locName} ${d.getDate()} ${AR_MONTHS[d.getMonth()]}`.trim();
  }


  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!date) return;
    if (!locationId) { setLocTouched(true); return; }
    setSubmitting(true); setSubmitErr('');
    try {
      const d = new Date(date);
      const locName = selectedLocation?.name || 'Activity';
      const enDate = `${EN_MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
      let driveLink = '';
      try {
        const token = getToken();
        const res = await fetch(`${API_URL}/api/drive/folder`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ name: `${locName} ${enDate}`, parentId: '1MLgq3qx0by7pi_MStkAofEiUYb4n33ml' })
        });
        if (res.ok) { const d2 = await res.json(); driveLink = d2.webViewLink || ''; }
      } catch {}

      await onSubmit({
        name: generateName() || `نشاط ${d.toLocaleDateString('ar-EG')}`,
        date, description,
        // 🎯 توحيد 2026-08-06: سعر التذكرة هو السعر الوحيد — أُلغيت عروض الحجز
        basePrice: Number(basePrice) || 0,
        // 🏙️ إلزاميّ — المدينةُ والتصنيفُ يُشتقّان منه في الخادم
        locationId: Number(locationId),
        enabledOfferIds: [],
        status: 'planned',
        maxCapacity: Number(maxCapacity) || 20,
        difficulty, driveLink, sendNotification, notifyScope, requireTicket,
        manualSeatSelection,
        seatTemplateId: seatTemplateId ? Number(seatTemplateId) : null,
        menuOrderingEnabled,
        addGameFeeToBill: menuOrderingEnabled && addGameFeeToBill,
        geofenceEnabled: geofenceEnabled && venueHasPoint,
        geofenceRadiusM: geofenceRadiusM === '' ? null : Number(geofenceRadiusM),
        gameKind,
        bingo: gameKind === 'bingo' && bingoPick ? nightPayload(bingoPick) : null,
      });
    } catch (e: any) { setSubmitErr(e?.message || 'تعذّر الحفظ'); } finally { setSubmitting(false); }
  }



  return (
    <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
      className="bg-gray-800/60 border border-gray-700/40 rounded-2xl p-6 backdrop-blur-sm">
      <h3 className="text-lg font-bold text-white mb-4">إضافة نشاط جديد</h3>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-gray-400 mb-1.5">التاريخ والوقت *</label>
            <input type="datetime-local" value={date} onChange={e => setDate(e.target.value)} required
              className="w-full px-4 py-2.5 bg-gray-900/60 border border-gray-600/50 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 text-sm" />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1.5">موقع الفعالية <span className="text-rose-400">*</span></label>
            <select value={locationId} onChange={e => { setLocationId(e.target.value); setLocTouched(true); }} onBlur={() => setLocTouched(true)}
              className={`w-full px-4 py-2.5 bg-gray-900/60 border rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 text-sm ${locTouched && !locationId ? 'border-rose-500/50' : 'border-gray-600/50'}`}>
              <option value="" disabled>— اختر المكان —</option>
              <LocationOptgroups locations={locations} />
            </select>
            {locTouched && !locationId && <p className="text-[11px] text-rose-400 mt-1">المكان مطلوب</p>}
          </div>
        </div>

        {/* 🎱 نوع الفعاليّة */}
        <div>
          <label className="block text-xs text-gray-400 mb-1.5">نوع الفعاليّة</label>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="نوع الفعاليّة">
            {([['mafia', '🎭 مافيا', 'غرفة مافيا بالوضع العادي'], ['bingo', '🎱 بنجو', 'لعبة بنجو من قالب']] as const).map(([k, l, h]) => (
              <button key={k} type="button" role="radio" aria-checked={gameKind === k} onClick={() => setGameKind(k)}
                className={`text-right px-4 py-2.5 rounded-xl border text-sm transition-all ${gameKind === k ? 'bg-amber-500/15 border-amber-500/50 text-amber-200' : 'bg-gray-900/40 border-gray-700/40 text-gray-300'}`}>
                <b className="block">{l}</b><small className="text-[11px] text-gray-400">{h}</small>
              </button>))}
          </div>
          {gameKind === 'bingo' && <div className="mt-3 p-3 rounded-xl border border-amber-500/20 bg-gray-900/40">
            <BingoNightPicker value={bingoPick} onChange={onPick} idp="af-np" />
            <p className="text-[11px] text-gray-500 mt-2">سعر البنجو منفصل عن المافيا: سعر القالب بيتعبّى تحت بحقل السعر، وبتقدر تغيّره. الدخول للحاجزين على الفعاليّة بس.</p>
          </div>}
        </div>

        {/* 🏙️ سطرٌ مشتقّ: الاسمُ التلقائيّ والمدينةُ والتصنيفُ الذي ستُحتسب له المباريات — قبل الحفظ فلا مفاجأة */}
        {selectedLocation && (
          <div className="flex items-center gap-2 flex-wrap text-xs text-gray-500">
            {date && <span>اسم النشاط: <span className="text-amber-400 font-bold">{generateName()}</span></span>}
            {date && <span className="text-gray-700">|</span>}
            <span className="inline-flex items-center gap-1">
              المدينة:
              {selectedLocation.cityName
                ? <CityBadge cityId={selectedLocation.cityId} cityName={selectedLocation.cityName} />
                : <span className="text-rose-400">بلا مدينة — عدّل المكان أوّلاً</span>}
            </span>
            {selectedLocation.cityName && (
              <>
                <span className="text-gray-700">|</span>
                <span>
                  {selectedLocation.isTestLocation
                    ? '🧪 مكانُ اختبار — مبارياته لا تُحتسب للرانك'
                    : `🏆 مبارياتها تُحتسب لتصنيف ${selectedLocation.cityName}${season?.name ? ` — ${season.name}` : ''}`}
                </span>
              </>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-gray-400 mb-1.5">سعر التذكرة ({CURRENCY})</label>
            <input type="number" value={basePrice} onChange={e => setBasePrice(e.target.value)} min="0" step="0.5"
              className="w-full px-4 py-2.5 bg-gray-900/60 border border-gray-600/50 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 text-sm" />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1.5">الوصف</label>
            <input type="text" value={description} onChange={e => setDescription(e.target.value)} placeholder="وصف اختياري.."
              className="w-full px-4 py-2.5 bg-gray-900/60 border border-gray-600/50 rounded-xl text-white placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-amber-500/30 text-sm" />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-gray-400 mb-1.5">السعة القصوى (عدد اللاعبين)</label>
            <input type="number" value={maxCapacity} onChange={e => setMaxCapacity(e.target.value)} min="2" max="100"
              className="w-full px-4 py-2.5 bg-gray-900/60 border border-gray-600/50 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 text-sm" />
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1.5">مستوى الصعوبة</label>
            <select value={difficulty} onChange={e => setDifficulty(e.target.value)}
              className="w-full px-4 py-2.5 bg-gray-900/60 border border-gray-600/50 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 text-sm">
              <option value="easy">🟢 سهل</option>
              <option value="medium">🟡 متوسط</option>
              <option value="hard">🔴 صعب</option>
              <option value="expert">🟣 خبير</option>
            </select>
          </div>
        </div>

        {/* Seat Template Selector */}
        {seatTemplates.length > 0 && (
          <div>
            <label className="block text-xs text-gray-400 mb-1.5">📐 قالب المقاعد</label>
            <div className="flex gap-2 flex-wrap">
              <button type="button" onClick={() => { setSeatTemplateId(''); setMaxCapacity('20'); }}
                className={`text-xs px-3 py-2 rounded-lg border transition ${
                  !seatTemplateId ? 'bg-amber-500/15 border-amber-500/30 text-amber-400' : 'border-gray-600/30 text-gray-500 hover:text-white'
                }`}
              >
                بدون قالب
              </button>
              {seatTemplates.map((t: any) => (
                <button key={t.id} type="button" onClick={() => setSeatTemplateId(String(t.id))}
                  className={`text-xs px-3 py-2 rounded-lg border transition flex items-center gap-1.5 ${
                    seatTemplateId === String(t.id) ? 'bg-amber-500/15 border-amber-500/30 text-amber-400' : 'border-gray-600/30 text-gray-500 hover:text-white'
                  }`}
                >
                  {t.layoutType === 'circle' ? '⭕' : t.layoutType === 'rectangle' ? '🔳' : '📊'}
                  {t.name}
                  <span className="text-[10px] opacity-60">({t.totalSeats})</span>
                  {t.isDefault && <span className="text-[10px] text-emerald-400">⭐</span>}
                </button>
              ))}
            </div>
            {seatTemplateId && (
              <p className="text-[10px] text-gray-600 mt-1">
                💡 سيتم استخدام إعدادات القالب (المقاعد المثبتة، المؤخرة، القيود) تلقائياً
              </p>
            )}
          </div>
        )}

        {/* Notification */}
        <div onClick={() => setSendNotification(v => !v)}
          className={`flex items-center justify-between p-4 rounded-xl border cursor-pointer transition-all select-none ${sendNotification ? 'bg-amber-500/10 border-amber-500/30' : 'bg-gray-900/40 border-gray-700/30'}`}>
          <div className="flex items-center gap-3">
            <span className="text-2xl">🔔</span>
            <div>
              <p className="text-sm font-medium text-white">إرسال إشعار للاعبين</p>
              <p className="text-xs text-gray-500 mt-0.5">
                {!sendNotification
                  ? 'لن يتم إرسال إشعارات'
                  : notifyScope === 'all'
                    ? 'سيتلقى جميع اللاعبين إشعار Push بهذا النشاط الجديد'
                    : selectedLocation?.cityName
                      ? `سيتلقى لاعبو ${selectedLocation.cityName} إشعار Push بهذا النشاط الجديد`
                      : 'اختر المكان لتحديد المستهدفين — يُرسَل للاعبي مدينته'}
              </p>
              {/* 🏙️ الهدف — لمدينةٍ بلا لاعبين بعد يُرسَل للكلّ هذه المرّة فقط */}
              {sendNotification && (
                <div className="flex items-center gap-2 flex-wrap mt-1.5" onClick={e => e.stopPropagation()}>
                  <span className="text-[11px] text-gray-400 inline-flex items-center gap-1">
                    إلى:
                    {notifyScope === 'all'
                      ? <span className="text-white font-bold">كلّ اللاعبين</span>
                      : selectedLocation?.cityName
                        ? <CityBadge cityId={selectedLocation.cityId} cityName={selectedLocation.cityName}>لاعبي {selectedLocation.cityName}</CityBadge>
                        : <span className="text-gray-500">لاعبي مدينة المكان</span>}
                  </span>
                  <button type="button" onClick={() => setNotifyScope(s => (s === 'all' ? 'city' : 'all'))}
                    className={`text-[11px] px-2 py-0.5 rounded-lg border transition ${notifyScope === 'all' ? 'bg-amber-500/15 border-amber-500/40 text-amber-300' : 'border-gray-600/50 text-gray-400 hover:text-white'}`}>
                    {notifyScope === 'all' ? '✓ أرسل للكلّ هذه المرّة' : 'أرسل للكلّ هذه المرّة'}
                  </button>
                </div>
              )}
            </div>
          </div>
          <div className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${sendNotification ? 'bg-amber-500' : 'bg-gray-600'}`}>
            <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${sendNotification ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </div>
        </div>

        {/* 🖐️ اختيار المقعد اليدويّ — اللاعب يكتب رقم مقعده عند الدخول */}
        <div onClick={() => setManualSeatSelection((v: boolean) => !v)}
          className={`flex items-center justify-between p-4 rounded-xl border cursor-pointer transition-all select-none ${manualSeatSelection ? 'bg-sky-500/10 border-sky-500/30' : 'bg-gray-900/40 border-gray-700/30'}`}>
          <div className="flex items-center gap-3">
            <span className="text-2xl">{manualSeatSelection ? '🖐️' : '🎲'}</span>
            <div>
              <p className="text-sm font-medium text-white">{manualSeatSelection ? 'اختيار المقاعد اليدويّ' : 'توزيع المقاعد تلقائيّاً'}</p>
              <p className="text-xs text-gray-500 mt-0.5">{manualSeatSelection
                ? 'عند الدخول يكتب اللاعب رقم المقعد المتاح الذي يريده، ومن يغادر من جهازه يُفرَّغ مقعده فوراً — ومن نقله الليدر يعود لمقعده'
                : 'النظام يختار المقعد عند الدخول حسب القالب والقيود'}</p>
            </div>
          </div>
          <div className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${manualSeatSelection ? 'bg-sky-500' : 'bg-gray-600'}`}>
            <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${manualSeatSelection ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </div>
        </div>

        {/* Require Ticket Toggle */}
        <div onClick={() => setRequireTicket(v => !v)}
          className={`flex items-center justify-between p-4 rounded-xl border cursor-pointer transition-all select-none ${requireTicket ? 'bg-purple-500/10 border-purple-500/30' : 'bg-gray-900/40 border-gray-700/30'}`}>
          <div className="flex items-center gap-3">
            <span className="text-2xl">{requireTicket ? '🎫' : '🔓'}</span>
            <div>
              <p className="text-sm font-medium text-white">{requireTicket ? 'يتطلب رقم تذكرة للدخول' : 'دخول بدون تذكرة'}</p>
              <p className="text-xs text-gray-500 mt-0.5">{requireTicket ? 'اللاعب يجب أن يدخل رقم تذكرة صالح عند الانضمام' : 'اللاعب يدخل الغرفة مباشرة بدون الحاجة لتذكرة'}</p>
            </div>
          </div>
          <div className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${requireTicket ? 'bg-purple-500' : 'bg-gray-600'}`}>
            <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${requireTicket ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </div>
        </div>

        {requireTicket && (
          <div className="bg-purple-500/5 border border-purple-500/20 rounded-xl p-3 text-xs text-purple-400">
            💡 عند دخول اللاعب سيُطلب منه رقم تذكرة — النظام يبحث تلقائياً في كل التذاكر المتاحة
          </div>
        )}

        {/* 🍽️ Menu Ordering Toggle */}
        <div onClick={() => setMenuOrderingEnabled(v => { const nv = !v; if (!nv) setAddGameFeeToBill(false); return nv; })}
          className={`flex items-center justify-between p-4 rounded-xl border cursor-pointer transition-all select-none ${menuOrderingEnabled ? 'bg-sky-500/10 border-sky-500/30' : 'bg-gray-900/40 border-gray-700/30'}`}>
          <div className="flex items-center gap-3">
            <span className="text-2xl">🍽️</span>
            <div>
              <p className="text-sm font-medium text-white">تفعيل طلبات المنيو</p>
              <p className="text-xs text-gray-500 mt-0.5">اللاعبون يطلبون من منيو المكان عبر التطبيق وتصل الطلبات لحساب المكان</p>
            </div>
          </div>
          <div className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${menuOrderingEnabled ? 'bg-sky-500' : 'bg-gray-600'}`}>
            <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${menuOrderingEnabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </div>
        </div>

        {menuOrderingEnabled && (
          <div onClick={() => setAddGameFeeToBill(v => !v)}
            className={`flex items-center justify-between p-4 rounded-xl border cursor-pointer transition-all select-none ${addGameFeeToBill ? 'bg-amber-500/10 border-amber-500/30' : 'bg-gray-900/40 border-gray-700/30'}`}>
            <div className="flex items-center gap-3">
              <span className="text-2xl">💰</span>
              <div>
                <p className="text-sm font-medium text-white">إضافة رسوم اللعبة إلى فاتورة اللاعب</p>
                <p className="text-xs text-gray-500 mt-0.5">يظهر بند رسوم اللعبة (سعر العرض أو السعر الأساسي) في فاتورة كل لاعب حجزه غير مدفوع</p>
              </div>
            </div>
            <div className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${addGameFeeToBill ? 'bg-amber-500' : 'bg-gray-600'}`}>
              <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${addGameFeeToBill ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </div>
          </div>
        )}


        {/* 📍 Geofence Toggle — المكان يحمل النقطة والفعاليّة تحمل القرار */}
        <div onClick={() => { if (venueHasPoint) setGeofenceEnabled(v => !v); }}
          className={`flex items-center justify-between p-4 rounded-xl border transition-all select-none ${!venueHasPoint ? 'opacity-50 cursor-not-allowed bg-gray-900/40 border-gray-700/30' : geofenceEnabled ? 'cursor-pointer bg-emerald-500/10 border-emerald-500/30' : 'cursor-pointer bg-gray-900/40 border-gray-700/30'}`}>
          <div className="flex items-center gap-3">
            <span className="text-2xl">📍</span>
            <div>
              <p className="text-sm font-medium text-white">سياج الفعاليّة (تحديد الموقع)</p>
              <p className="text-xs text-gray-500 mt-0.5">
                {venueHasPoint
                  ? 'لا يدخل الغرفة ولا يطلب من المنيو إلّا من كان داخل المكان — والحجز يبقى متاحاً من أيّ مكان'
                  : selectedLocation
                    ? `⚠️ لم يُضبَط موقع «${selectedLocation.name}» بعد — اضبطه من كونسول المكان أوّلاً`
                    : 'اختر المكان أوّلاً'}
              </p>
            </div>
          </div>
          <div className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${geofenceEnabled && venueHasPoint ? 'bg-emerald-500' : 'bg-gray-600'}`}>
            <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${geofenceEnabled && venueHasPoint ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </div>
        </div>

        {geofenceEnabled && venueHasPoint && (
          <div className="p-4 rounded-xl border bg-gray-900/40 border-gray-700/30">
            <label className="block">
              <span className="text-sm font-medium text-white">نصف قطر السياج لهذه الفعاليّة</span>
              <p className="text-xs text-gray-500 mt-0.5 mb-2">
                {geofenceRadiusM === '' 
                  ? `الافتراضيّ من المكان (${venueRadius} م) — اكتب رقماً لتجاوزه في حدثٍ خارجيّ`
                  : 'يتجاوز نصف قطر المكان لهذه الفعاليّة وحدها'}
              </p>
              <input type="number" min={50} max={2000} step={10} value={geofenceRadiusM} dir="ltr"
                onChange={e => setGeofenceRadiusM(e.target.value)}
                placeholder={String(venueRadius)}
                className="w-32 bg-gray-900/60 border border-gray-700/50 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-emerald-500/50" />
            </label>
          </div>
        )}

        {submitErr && <p role="alert" className="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">{submitErr}</p>}
        {/* Buttons */}
        <div className="flex items-center gap-3 pt-2">
          <button type="submit" disabled={submitting || !date || !locationId || (gameKind === 'bingo' && !bingoPick)}
            title={!locationId ? 'المكان مطلوب' : undefined}
            className="flex-1 py-3 bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold rounded-xl hover:opacity-90 transition disabled:opacity-50">
            {submitting ? 'جاري الإضافة...' : 'إضافة النشاط'}
          </button>
          <button type="button" onClick={onCancel}
            className="px-6 py-3 bg-gray-700/50 text-gray-300 rounded-xl hover:bg-gray-700/70 transition text-sm">
            إلغاء
          </button>
        </div>
      </form>
    </motion.div>
  );
}
