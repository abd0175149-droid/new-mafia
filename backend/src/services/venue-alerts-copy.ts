/**
 * 💬 نصوص تذكير حدّ الطلب (المرحلة ٢ من تنبيهات المكان، 2026-12-11).
 *
 * بالعامّيّة الأردنيّة كما اعتمدها المالك في المحاكي — النبرة في الجمل نفسها، لا وصفَ لها.
 * تُبنى هنا على الخادم وحده كي يقرأها الويب وتطبيق الجوّال (المرحلة ٤) حرفاً واحداً.
 * دوالّ نقيّة بلا قاعدة بيانات: فحصها scripts/test-reminder-copy.ts.
 */

const f2 = (n: number) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
/** الحدّ في الجملة: 2 لا 2.00، و2.50 كما هو */
const minNum = (n: number) => (Number.isInteger(Math.round(n * 100) / 100) ? String(Math.round(n)) : f2(n));
const hm = (d: Date) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Amman' });

/** «الدينارين محسوبين…» بحسب قيمة الحدّ */
function titleOf(minimum: number): string {
  const m = Math.round(minimum * 100) / 100;
  if (m === 1) return 'الدينار محسوب… خلّيه بإشي بتحبّه';
  if (m === 2) return 'الدينارين محسوبين… خلّيهم بإشي بتحبّه';
  if (Number.isInteger(m) && m >= 3 && m <= 10) return `الـ${m} دنانير محسوبين… خلّيهم بإشي بتحبّه`;
  return `الـ${minNum(m)} دينار محسوبين… خلّيهم بإشي بتحبّه`;
}

export interface ReminderCopy { title: string; body: string; rule: string; back: string | null; help: string; go: string; ok: string; tie: string | null }

export function reminderCopy(p: {
  venue: string; minimum: number; ordered: number; remaining: number; sentAt: Date; liveAtSend: boolean;
  /** 🏷️ عرضٌ شغّال سعره يغطّي الباقي — سطرٌ يربط التذكير به */
  tie?: { itemName: string; offerPrice: number } | null;
}): ReminderCopy {
  const some = p.ordered > 0.004;
  const y = f2(p.remaining);
  return {
    tie: p.tie ? `${p.tie.itemName} هسّا بـ${f2(p.tie.offerPrice)}، وبتغطّي حدّك كامل` : null,
    title: titleOf(p.minimum),
    body: `بـ ${p.venue} في حدّ أدنى للطلب ${minNum(p.minimum)} دينار للشخص، ${some ? `وطلباتك لحدّ هسّا ${f2(p.ordered)}.` : 'وإنت لسّا ما طلبت إشي.'}`,
    rule: some
      ? `كمّل بـ${y} أو أكثر وما بينضاف عليك ولا قرش. وإذا لا، بتنضاف ${y} على فاتورتك.`
      : `اطلب بـ${y} أو أكثر وما بينضاف عليك ولا قرش. وإذا ما طلبت بتنضاف ${y} على فاتورتك.`,
    back: p.liveAtSend ? null : `وصلتك الساعة ${hm(p.sentAt)} وإنت برّا التطبيق`,
    help: 'مش عارف كيف تطلب؟ الموجّه بساعدك.',
    go: 'شوف المنيو',
    ok: 'تمام',
  };
}

type Sent = { sentAt: Date; shownAt: Date | null; ackAt: Date | null; liveAtSend: boolean };

/** حالة اللاعب تحت اسمه في كونسول المكان */
export function consoleStatus(r: Sent | null, ordered: number): string {
  const base = ordered > 0.004 ? `طلب بـ${f2(ordered)} فقط` : 'ما طلب شي';
  if (!r) return base;
  if (r.ackAt) return `قرأه ${hm(r.ackAt)} · ${base}`;
  if (r.shownAt) return `ظاهر على شاشته منذ ${hm(r.shownAt)}`;
  return `أُرسل ${hm(r.sentAt)} · ${r.liveAtSend ? 'لم يظهر بعد' : 'التطبيق مغلق'}`;
}

/** ما يراه الكاشير تحت فاتورةٍ فيها تكملة */
export function cashierProof(r: Omit<Sent, 'liveAtSend'> | null): string {
  if (!r) return 'لم يُرسل له تذكير بعد';
  if (r.ackAt) return `ذُكّر ${hm(r.sentAt)} · قرأه ${hm(r.ackAt)}`;
  if (r.shownAt) return `ذُكّر ${hm(r.sentAt)} · ظهر ${hm(r.shownAt)}، لم يضغط بعد`;
  return `ذُكّر ${hm(r.sentAt)} · لم يره بعد، اشرح له بنفسك`;
}

/** سطر الفاتورة (واتساب والمطبوعة) — بساعة ظهور التذكير على شاشته */
export function reminderLine(shownAt: Date): string {
  return `وصلك تذكير بحدّ الطلب الساعة ${hm(shownAt)}`;
}

/** الشريط أعلى المنيو */
export function stripText(minimum: number, ordered: number, remaining: number): string {
  return remaining > 0.004 ? `حدّ الطلب الليلة ${minNum(minimum)} · طلبت ${f2(ordered)}` : 'غطّيت حدّ الطلب الليلة';
}

// ══════════════════════════════════════════════════════
// 🏷️ العرض السريع (المرحلة ٣) — نصوص المحاكي كما اعتمدها المالك
// ══════════════════════════════════════════════════════
export interface FlashCopy { label: string; name: string; was: string; now: string; line: string; covers: string | null; go: string; no: string }

export function flashCopy(p: { venue: string; itemName: string; basePrice: number; offerPrice: number; endsAt: Date; covers: boolean }): FlashCopy {
  const now = f2(p.offerPrice);
  return {
    label: `عرض هسّا بـ ${p.venue}`,
    name: p.itemName,
    was: f2(p.basePrice),
    now,
    line: `الليلة بس، لحدّ الساعة ${hm(p.endsAt)} · وحدة لكل لاعب`,
    covers: p.covers ? 'وبتغطّي حدّ الطلب كامل' : null,
    go: `اطلبها بـ${now}`,
    no: 'مش هسّا',
  };
}

/** «لنهاية الليلة»: الخامسة فجراً بتوقيت عمّان التالية (الأردن على +03:00 ثابتة) */
export function nightEnd(from: Date): Date {
  const AMMAN_MS = 3 * 60 * 60 * 1000;
  const local = new Date(new Date(from).getTime() + AMMAN_MS);           // ساعة عمّان على حقول UTC
  const five = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 5, 0, 0);
  const target = local.getTime() < five ? five : five + 24 * 60 * 60 * 1000;
  return new Date(target - AMMAN_MS);
}
