// ══════════════════════════════════════════════════════
// 🛑 حارس الإشعار المكرّر — Push send guard
// ══════════════════════════════════════════════════════
// ١٢-١٢: إشعارٌ واحد للاعبين والموظّفين معاً وصل ثلاث مرّات خلال ستّ دقائق.
// السبب: طلب الإرسال كان ينتظر أجهزة الموظّفين جهازاً جهازاً — وأحدُهم عليه ٢٨٥ اشتراكاً
// قديماً من نفس الهاتف — فيعلّق الزرّ، فيُضغط ثانيةً وثالثة، وكلّ ضغطة إرسالةٌ كاملة.
// العلاج ثلاثة أشياء، وكلّها هنا دوالّ صافية تُختبر بلا قاعدة:
//   ١. نفسُ النصّ لنفس الجمهور يُرفض عشر دقائق (claimPushSend).
//   ٢. الطلب يُردّ فوراً والإرسال بالخلفية (في المسار نفسه).
//   ٣. الموظّف يُرسَل لأحدث أجهزته فقط، بلا حذف أيّ صفّ (latestDevices).

export const PUSH_DUP_WINDOW_MS = 10 * 60 * 1000;
/** أحدث كم اشتراكاً لكلّ موظّف من كلّ نوع (هاتفٌ وحاسوبٌ ولوحيّ تكفيهم خمسة) */
export const STAFF_DEVICES_MAX = 5;

const ids = (a: unknown): number[] =>
  Array.isArray(a) ? Array.from(new Set(a.map(Number).filter(n => Number.isInteger(n) && n > 0))).sort((x, y) => x - y) : [];

/** مفتاح «نفس الإشعار لنفس الجمهور» — النصّ والجمهور والهدف، لا الصورة ولا الرابط */
export function pushSendKey(b: any): string {
  const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
  return JSON.stringify([
    norm(b?.title), norm(b?.body),
    String(b?.targetAudience || 'players'), String(b?.target || ''),
    Number(b?.activityId) || null, Number(b?.cityId) || null,
    ids(b?.targetIds), ids(b?.staffIds),
  ]);
}

const recent = new Map<string, number>();

/** يحجز الإرسالة، أو يقول متى أُرسلت نفسُها */
export function claimPushSend(key: string, now = Date.now()): { ok: true } | { ok: false; agoMs: number; leftMs: number } {
  for (const [k, t] of recent) if (now - t >= PUSH_DUP_WINDOW_MS) recent.delete(k);
  const at = recent.get(key);
  if (at != null) return { ok: false, agoMs: now - at, leftMs: PUSH_DUP_WINDOW_MS - (now - at) };
  recent.set(key, now);
  return { ok: true };
}

/** للاختبارات فقط */
export function __resetPushGuard() { recent.clear(); }

const AR = '٠١٢٣٤٥٦٧٨٩';
const arNum = (n: number) => String(n).replace(/\d/g, d => AR[+d]);
function minutesAr(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m === 1) return 'دقيقة';
  if (m === 2) return 'دقيقتين';
  return `${arNum(m)} ${m <= 10 ? 'دقائق' : 'دقيقة'}`;
}

/** نصّ الرفض كما يراه المشرف */
export function duplicateMessage(agoMs: number, leftMs: number): string {
  const ago = agoMs < 60000 ? 'قبل أقلّ من دقيقة' : `قبل ${minutesAr(agoMs)}`;
  return `هذا الإشعار نفسه أُرسل لنفس الجمهور ${ago}، فلن يُرسَل مرّة ثانية. إن قصدتَ إعادته فانتظر ${minutesAr(leftMs)} أو غيّر نصّه.`;
}

/** عنوان اشتراك WebPush — اشتراكان بنفس العنوان جهازٌ واحد */
function endpointOf(token: string): string {
  if (!token.startsWith('WEBPUSH::')) return token;
  try { return String(JSON.parse(token.slice(9))?.endpoint || token); } catch { return token; }
}

/** أحدث أجهزة الموظّف: بلا تكرار، والأحدث أوّلاً، و`max` من كلّ نوع (FCM / WebPush) */
export function latestDevices<T extends { token: string; createdAt?: Date | string | null }>(rows: T[], max = STAFF_DEVICES_MAX): T[] {
  const sorted = rows.slice().sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  const seen = new Set<string>();
  let fcm = 0, wp = 0;
  const out: T[] = [];
  for (const r of sorted) {
    const ep = endpointOf(r.token);
    if (seen.has(ep)) continue;
    seen.add(ep);
    const isWp = r.token.startsWith('WEBPUSH::');
    if (isWp ? wp >= max : fcm >= max) continue;
    if (isWp) wp++; else fcm++;
    out.push(r);
  }
  return out;
}
