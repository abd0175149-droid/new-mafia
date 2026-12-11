// ══════════════════════════════════════════════════════
// 🧾 فواتير واتساب — ملفّ اللاعب صورةً على واتساب (2026-10-30، التصوّر المعتمد)
//   https://claude.ai/artifact/HUGZbxLhTWNPvinynEQSh2
//
// متى يُرسل شيء:
//   • «وُصِّل» على طلب ⟵ ملفٌّ «مطلوب» محدّث بعد دقيقة (طلبان متقاربان = صورة واحدة)
//   • لم يطلب ولعب جولة ومرّت ٩٠ دقيقة على دخوله الغرفة ⟵ ملفٌّ تلقائيّ (دخوليّة + تكملة الحدّ)
//   • «حصّل» ⟵ ختم «القضيّة مُغلقة» بعد مهلة التراجع؛ التراجع خلالها يلغيه
//   • البوت: «شو حسابي؟» ⟵ آخر ملفّ فوراً · الكونسول: «أعد الإرسال»
//   • صورة حوالة كليك من لاعبٍ عليه ملفٌّ مفتوح ⟵ تُقرأ بالذكاء، والحوالة وحدها تُحوَّل لرقم المكان
//
// قرارات المالك المقفلة: القناة = آخر رقم حكى منه اللاعب (والآخر بديلاً) · مسار «invoice» بلا أيّ
// سقفٍ ولا ساعاتٍ ولا فاصل ولا يُحسب مع غيره · الدخوليّة مرّة واحدة · الحدّ الأدنى تكملة كما هو ·
// الملفّ التلقائيّ ينتظر حتّى يلعب · الصورة لا PDF · مفتاحٌ واحد في الداشبورد يوقف كلّ هذا.
//
// السجلّ: invoice_wa_jobs — صفٌّ لكلّ إرسال (pending ⟵ sending ⟵ sent|failed|skipped|cancelled).
// الطابور في القاعدة لا في الذاكرة: إعادة التشغيل لا تُضيّع ختماً ولا تُكرّر فاتورة.
// ══════════════════════════════════════════════════════

import fs from 'fs';
import crypto from 'crypto';
import { eq, sql } from 'drizzle-orm';
import { getDB, type Database } from '../config/db.js';
import { locations } from '../schemas/admin.schema.js';
import { players } from '../schemas/player.schema.js';
import { buildInvoiceData, issueInvoiceNumber, invoiceImageHtml, nightRecordOf, type InvoiceData, type PaymentInfo } from './fnb-invoice.service.js';
import { UNDO_WINDOW_MS } from './fnb-ledger.service.js';
import { normalizeLocalPhone } from '../utils/phone.util.js';
import { reminderLine } from './venue-alerts-copy.js';

const FLAG = 'invoice_wa';
/** «وُصِّل» ثمّ دقيقة هدوء ثمّ صورة واحدة (القرار ٣) */
export const OPEN_DEBOUNCE_MS = 60_000;
/** الختم بعد مهلة التراجع وهامشٍ صغير — فلا يصل ختمٌ لتحصيلٍ تُراجع عنه */
export const PAID_DELAY_MS = UNDO_WINDOW_MS + 5_000;
/** الملفّ التلقائيّ: ساعة ونصف من دخول الغرفة */
export const AUTO_AFTER_MIN = 90;
const DIR = 'uploads/private/wa-invoices';
const rows = (r: any): any[] => r?.rows ?? r ?? [];
const n = (x: unknown) => { const v = parseFloat(String(x ?? '0')); return Number.isFinite(v) ? v : 0; };
const f2 = (x: number) => (Math.round((Number(x) || 0) * 100) / 100).toFixed(2);

let io: any = null;

/** 🧪 للفحوص وحدها (e2e-invoice-wa): مفتاحٌ مفروض بلا لمس علم القاعدة، والسماح بموقع الاختبار */
export const testHooks: { forceEnabled: boolean | null; allowTestLocation: boolean } = { forceEnabled: null, allowTestLocation: false };

// ── المفتاح (الداشبورد) ───────────────────────────────
let flagCache: { on: boolean; at: number } | null = null;
export async function invoiceWaEnabled(): Promise<boolean> {
  if (testHooks.forceEnabled !== null) return testHooks.forceEnabled;
  if (flagCache && Date.now() - flagCache.at < 15_000) return flagCache.on;
  const db = getDB(); if (!db) return false;
  try {
    const [r] = rows(await db.execute(sql`SELECT value FROM wa_runtime_flags WHERE key = ${FLAG} LIMIT 1`));
    flagCache = { on: r?.value?.enabled === true, at: Date.now() };
  } catch { flagCache = { on: false, at: Date.now() }; }
  return flagCache.on;
}
export async function setInvoiceWaEnabled(on: boolean, by: string): Promise<void> {
  const db = getDB(); if (!db) throw new Error('DB unavailable');
  await db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at)
    VALUES (${FLAG}, ${JSON.stringify({ enabled: on, by, at: new Date().toISOString() })}::jsonb, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`);
  flagCache = { on, at: Date.now() };
  // الإطفاء يُسقط المنتظر — لا تخرج رسائل متراكمة لحظة إعادة التشغيل لاحقاً
  if (!on) await db.execute(sql`UPDATE invoice_wa_jobs SET status = 'cancelled', reason = 'أُطفئ الإرسال من الداشبورد'
    WHERE status = 'pending'`);
}

/** حالة البطاقة في الداشبورد: المفتاح + القناتان + عدّاد الليلة */
export async function invoiceWaStatus(): Promise<any> {
  const db = getDB();
  const on = await invoiceWaEnabled();
  let web = false, cloud = false;
  try { const r = await import('./wa-transport/router.js'); web = r.isWebReady(); } catch { /* */ }
  try { const c = await import('./wa-transport/cloud.transport.js'); cloud = c.cloudConfigured(); } catch { /* */ }
  const raw: any = db ? (await db.execute(sql`SELECT value FROM wa_runtime_flags WHERE key = ${FLAG}`)) : null;
  const meta = rows(raw)[0]?.value || {};
  const [t] = db ? rows(await db.execute(sql`SELECT
      COUNT(*) FILTER (WHERE kind IN ('open','auto','bot','manual') AND status = 'sent')::int AS invoices,
      COUNT(*) FILTER (WHERE kind = 'paid' AND status = 'sent')::int AS stamps,
      COUNT(*) FILTER (WHERE kind = 'transfer' AND status = 'sent')::int AS transfers,
      COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
    FROM invoice_wa_jobs WHERE created_at >= NOW() - INTERVAL '14 hours'`)) : [{}];
  return { enabled: on, by: meta.by || '', at: meta.at || null, channels: { web, cloud }, tonight: t || {}, testLocationAlwaysOn: true };
}

// ── التجدول ───────────────────────────────────────────
async function isTestLocation(db: Database, locId: number): Promise<boolean> {
  if (testHooks.allowTestLocation) return false;
  const [l] = await db.select({ t: locations.isTestLocation }).from(locations).where(eq(locations.id, locId)).limit(1);
  return l?.t === true;
}

/**
 * وضع المكان:
 *   live — مكانٌ حقيقيّ والمفتاح شغّال · off — المفتاح مطفأ
 *   test — موقع اختبار: يعمل **دائماً** ولو كان المفتاح مطفأً (قرار المالك 2026-10-30: «الاختبار على
 *          مكان الاختبار، لا ننتظر لعبةً حقيقيّة»)، ويصل **حسابات الموظّفين وحدها** (players.linked_staff_id)
 *          — استثناءٌ ضيّق من قاعدة «موقع الاختبار لا يصل واتساب» التي وُضعت كي لا يُراسَل عميلٌ حقيقيّ منه.
 */
export async function locMode(locId: number): Promise<'live' | 'test' | 'off'> {
  const db = getDB(); if (!db) return 'off';
  if (await isTestLocation(db, locId)) return 'test';
  return (await invoiceWaEnabled()) ? 'live' : 'off';
}
/** للمسارات والكونسول: هل يُرسل شيءٌ من هذا المكان الآن؟ */
export async function invoiceWaActiveFor(locId: number): Promise<boolean> {
  return (await locMode(locId)) !== 'off';
}

function emit(locId: number, payload: any): void {
  try { io?.to(`location:${locId}`).emit('fnb:invoice-wa', payload); } catch { /* تكميليّ */ }
}

/**
 * ملفٌّ مفتوح ينتظر الإرسال: «وُصِّل» يؤجّل موعد الصفّ المنتظر نفسه (لا رسالة ثانية)،
 * و«الآن» (البوت/أعد الإرسال) يُلغي المنتظر ويُرسل فوراً.
 */
export async function scheduleOpen(locId: number, activityId: number, playerId: number,
  opts: { kind?: 'open' | 'auto' | 'bot' | 'manual'; delayMs?: number; staffId?: number | null; invoiceId?: number | null; claim?: boolean } = {}): Promise<number | null> {
  const db = getDB(); if (!db) return null;
  if ((await locMode(locId)) === 'off') return null;
  const kind = opts.kind || 'open';
  const due = new Date(Date.now() + (opts.delayMs ?? (kind === 'open' ? OPEN_DEBOUNCE_MS : 0)));
  if (kind === 'open' || kind === 'auto') {
    const r = rows(await db.execute(sql`INSERT INTO invoice_wa_jobs (location_id, activity_id, player_id, kind, due_at, staff_id)
      VALUES (${locId}, ${activityId}, ${playerId}, ${kind}, ${due.toISOString()}::timestamptz, ${opts.staffId ?? null})
      ON CONFLICT (activity_id, player_id) WHERE status = 'pending' AND kind IN ('open', 'auto')
      DO UPDATE SET due_at = GREATEST(invoice_wa_jobs.due_at, EXCLUDED.due_at), kind = EXCLUDED.kind
      RETURNING id`));
    kick();
    return r[0]?.id ?? null;
  }
  // فوريّ: ما كان منتظراً صار هذا
  await db.execute(sql`UPDATE invoice_wa_jobs SET status = 'cancelled', reason = 'أُرسل فوراً بطلب'
    WHERE activity_id = ${activityId} AND player_id = ${playerId} AND status = 'pending' AND kind IN ('open', 'auto')`);
  // claim: من يطلبه يعالجه بنفسه الآن (البوت ينتظر النتيجة) — لا يلتقطه العامل قبله
  const r = rows(await db.execute(sql`INSERT INTO invoice_wa_jobs (location_id, activity_id, player_id, kind, invoice_id, due_at, staff_id, status)
    VALUES (${locId}, ${activityId}, ${playerId}, ${kind}, ${opts.invoiceId ?? null}, NOW(), ${opts.staffId ?? null}, ${opts.claim ? 'sending' : 'pending'}) RETURNING id`));
  if (!opts.claim) kick();
  return r[0]?.id ?? null;
}

/**
 * 🔁 تغيّر المال في ملفٍّ وصل اللاعبَ على واتساب (إلغاء طلب، إسقاط دخوليّة أو حدّ، خصم) ⟵ تحديثٌ بعد دقيقة الهدوء.
 * من لم تصله فاتورةٌ الليلة لا يُراسَل بسبب تعديلٍ داخليّ (قرار المالك 2026-12-11).
 */
export async function scheduleUpdateIfSent(locId: number, activityId: number, playerId: number, staffId: number | null): Promise<number | null> {
  const db = getDB(); if (!db) return null;
  const [s] = rows(await db.execute(sql`SELECT 1 FROM invoice_wa_jobs WHERE activity_id = ${activityId} AND player_id = ${playerId}
    AND status = 'sent' AND kind IN ('open', 'auto', 'bot', 'manual') LIMIT 1`));
  if (!s) return null;
  return scheduleOpen(locId, activityId, playerId, { staffId });
}

/** «حصّل» ⟵ الختم بعد مهلة التراجع */
export async function schedulePaidStamp(locId: number, activityId: number, playerId: number, invoiceId: number, staffId: number | null): Promise<void> {
  const db = getDB(); if (!db) return;
  if ((await locMode(locId)) === 'off') return;
  // ما كان ينتظر من «مطلوب» لهذه الفاتورة لم يعد صحيحاً — المحصَّل لا يُطالَب به
  await db.execute(sql`UPDATE invoice_wa_jobs SET status = 'cancelled', reason = 'حُصّلت قبل الإرسال'
    WHERE activity_id = ${activityId} AND player_id = ${playerId} AND status = 'pending' AND kind IN ('open', 'auto')`);
  await db.execute(sql`INSERT INTO invoice_wa_jobs (location_id, activity_id, player_id, kind, invoice_id, due_at, staff_id)
    VALUES (${locId}, ${activityId}, ${playerId}, 'paid', ${invoiceId}, ${new Date(Date.now() + PAID_DELAY_MS).toISOString()}::timestamptz, ${staffId})`);
}

/** «تراجع» خلال المهلة ⟵ لا ختم */
export async function cancelPaidStamp(invoiceId: number): Promise<number> {
  const db = getDB(); if (!db) return 0;
  const r = rows(await db.execute(sql`UPDATE invoice_wa_jobs SET status = 'cancelled', reason = 'تراجع الكاشير عن التحصيل'
    WHERE invoice_id = ${invoiceId} AND kind = 'paid' AND status = 'pending' RETURNING id`));
  return r.length;
}

// ── النصوص ────────────────────────────────────────────
const firstName = (s: string) => String(s || '').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').trim().split(/\s+/)[0] || '';

/** طرق الدفع كما تُكتب في الرسالة — نقدٌ وبطاقة سطرٌ واحد، وكليك بتفاصيله */
export function paymentText(p: PaymentInfo): string {
  const lines: string[] = [];
  const over = [p.cash ? 'نقداً' : '', p.card ? 'بطاقة (فيزا)' : ''].filter(Boolean).join(' أو ');
  if (over) lines.push(`• ${over} عند الكاشير`);
  if (p.cliq) {
    lines.push(`• كليك — ${p.cliq.method === 'phone' ? 'رقم الهاتف' : 'اسم المستخدم'}: ${p.cliq.value}`);
    const d = [p.cliq.bank ? `البنك: ${p.cliq.bank}` : '', p.cliq.name ? `يظهر باسم: ${p.cliq.name}` : ''].filter(Boolean).join(' · ');
    if (d) lines.push(`  ${d}`);
  }
  if (!lines.length) return '';
  let t = `طرق الدفع:\n${lines.join('\n')}`;
  if (p.cliq) t += '\n\nإذا حوّلت عبر كليك ردّ على هذه الرسالة بصورة الحوالة ليؤكّدها الموظّف.';
  return t;
}

/** سطر فاتورةٍ محصَّلة في «شو حسابي» — ومن دفعها إن دفعها غيره (2026-11-01) */
function paidLine(p: { no: number; total: number; payer?: string | null }): string {
  const file = `ملفّ #${String(p.no).padStart(4, '0')} (مغلق)`;
  return p.payer ? `• دفعه عنك ${firstName(p.payer) || p.payer} ${f2(p.total)} د.أ — ${file}` : `• حصّلنا منك ${f2(p.total)} د.أ — ${file}`;
}

export function openCaption(kind: string, d: InvoiceData, no: number, opts: { updated?: boolean; name?: string; paidBefore?: { no: number; total: number; payer?: string | null }[] } = {}): string {
  const first = firstName(opts.name || d.playerName);
  const file = `#${String(no).padStart(4, '0')}`;
  const total = f2(d.grandTotal);
  let head: string;
  if (kind === 'auto') {
    head = `🕵️ ${first}، هذا ملفّك الليلة ${file} — المطلوب ${total} د.أ.`;
    // 💬 بالعامّية (قرار المالك 2026-12-11): النبرة في الجملة نفسها، بلا «يفرضه المكان»
    if (d.minTopup > 0) head += `\nفيها ${f2(d.minTopup)} د.أ تكملة حدّ الطلب. اطلب من التطبيق بـ${f2(d.minTopup)} أو أكثر وبتنشال من فاتورتك.`;
  } else if (kind === 'bot' || kind === 'manual') {
    const paid = (opts.paidBefore || []).map(paidLine);
    head = paid.length
      ? `حسابك الليلة يا ${first}:\n${paid.join('\n')}\n• الباقي ${total} د.أ — ملفّ ${file}`
      : `ملفّك الليلة ${file} — المطلوب ${total} د.أ.`;
  } else {
    // 🔁 التحديث قد يكون طلباً أو إلغاءً أو خصماً ⟵ «حدّثنا ملفّك» وحدها. وما حُصّل قبله الليلة يُذكر
    //    قبل «المطلوب الآن» كي لا يظنّ أنّ المبلغ كلّ حسابه (2026-12-11)
    const paid = (opts.paidBefore || []).map(paidLine);
    const lead = opts.updated ? `حدّثنا ملفّك ${file}.` : `🕵️ ${first}، طلبك وصل الطاولة.`;
    const fee = d.gameFeeApplied && opts.updated ? ' (الدخوليّة محسوبة مرّة واحدة)' : '';
    head = paid.length
      ? `${lead}\n${paid.join('\n')}\nالمطلوب الآن ${total} د.أ — ملفّك ${file}${fee}`
      : opts.updated ? `${lead}\nالمطلوب الآن ${total} د.أ${fee}.` : `${lead}\nملفّك ${file} — المطلوب ${total} د.أ`;
  }
  // 🔔 ظهر له تذكير حدّ الطلب ولم يكمّل ⟵ نذكّره بالساعة (قرار المالك 2026-12-11)
  if (d.reminderShownAt && d.minTopup > 0) head += `\n${reminderLine(d.reminderShownAt)}.`;
  // 💳 تكملةٌ دفعها قبل وطلب بعدها ⟵ انخصمت من طلبه
  if ((d.minCredit || 0) > 0) head += `\nانخصم منه ${f2(d.minCredit)} د.أ من تكملة حدّ الطلب اللي دفعتها قبل.`;
  // 🧾 ضريبة الخدمة داخلةٌ في المطلوب — تُذكر بنسبتها كي لا يستغرب الفرق عن مجموع طلبه
  if ((d.serviceAmount || 0) > 0) head += `\nيشمل ضريبة خدمة ${Math.round((d.serviceRate || 0) * 100) / 100}% (${f2(d.serviceAmount)} د.أ).`;
  const pay = paymentText(d.payment);
  return pay ? `${head}\n\n${pay}` : head;
}

/** 🔁 صار المطلوب صفراً بعد ملفٍّ وصله بمبلغ (إلغاء، إسقاط، خصم) — نصٌّ بلا صورة ولا طرق دفع (2026-12-11) */
export function zeroCaption(no: number | null): string {
  const file = no ? ` #${String(no).padStart(4, '0')}` : '';
  return `حدّثنا ملفّك${file}.\nما عليك شي هلّق ✅ — المبلغ اللي وصلك قبل ما عاد مطلوب.`;
}

// ── 👥 الدفعة الجماعيّة ──
const METHOD_AR: Record<string, string> = { cash: 'كاش', card: 'فيزا', cliq: 'كليك' };
type GroupPay = { id: number; payerPlayerId: number | null; payerName: string; method: string; total: string; invoices: { id: number; playerId: number; invoiceNo: number; grandTotal: string | null; name: string }[] };

async function groupPaymentOfInvoice(db: Database, invoiceId: number): Promise<GroupPay | null> {
  const [inv] = rows(await db.execute(sql`SELECT payment_id FROM order_invoices WHERE id = ${invoiceId}`));
  return inv?.payment_id ? groupPayment(db, Number(inv.payment_id)) : null;
}
async function groupPayment(db: Database, paymentId: number): Promise<GroupPay | null> {
  const [p] = rows(await db.execute(sql`SELECT * FROM venue_payments WHERE id = ${paymentId} AND undone_at IS NULL`));
  if (!p) return null;
  const invs = rows(await db.execute(sql`SELECT i.id, i.player_id, i.invoice_no, i.grand_total, pl.name FROM order_invoices i
    LEFT JOIN players pl ON pl.id = i.player_id WHERE i.payment_id = ${paymentId} AND i.is_paid ORDER BY i.invoice_no`));
  return { id: Number(p.id), payerPlayerId: p.payer_player_id ? Number(p.payer_player_id) : null, payerName: p.payer_name, method: p.method, total: p.total,
    invoices: invs.map((x: any) => ({ id: Number(x.id), playerId: Number(x.player_id), invoiceNo: Number(x.invoice_no), grandTotal: x.grand_total, name: String(x.name || '') })) };
}
/** للدافع: المجموع ومن دفع عنهم */
export function payerCaption(pay: GroupPay, payerId: number): string {
  const others = pay.invoices.filter(i => i.playerId !== payerId).map(i => firstName(i.name));
  const list = pay.invoices.map(i => `• ${firstName(i.name)} — ملفّ #${String(i.invoiceNo).padStart(4, '0')} · ${f2(n(i.grandTotal))}`).join('\n');
  const self = pay.invoices.some(i => i.playerId === payerId);
  const who = !others.length ? '' : self ? ` عنك وعن: ${others.join('، ')}` : ` عن: ${others.join('، ')}`;
  return `✅ تمّ تحصيل ${f2(n(pay.total))} د.أ ${METHOD_AR[pay.method] || ''}${who}.\n${list}\nشكراً، نراك في الليلة القادمة.`;
}
/** لصاحبٍ دفع عنه غيره */
export function friendCaption(d: InvoiceData, no: number, name: string, payerName: string): string {
  return `✅ حسابك الليلة مدفوع يا ${firstName(name || d.playerName)} — دفعه عنك ${firstName(payerName) || payerName}.\nملفّك #${String(no).padStart(4, '0')} · ${f2(d.grandTotal)} د.أ — أُغلقت القضيّة.`;
}

/** دافعٌ دفع عن أصحابه ولا فاتورة له في الدفعة ⟵ ملخّصٌ نصّيّ بعد مهلة التراجع */
export async function schedulePayerSummary(locId: number, activityId: number, paymentId: number, staffId: number | null): Promise<void> {
  const db = getDB(); if (!db) return;
  if ((await locMode(locId)) === 'off') return;
  const pay = await groupPayment(db, paymentId);
  if (!pay?.payerPlayerId || pay.invoices.some(i => i.playerId === pay.payerPlayerId)) return;
  await db.execute(sql`INSERT INTO invoice_wa_jobs (location_id, activity_id, player_id, kind, due_at, staff_id, details)
    VALUES (${locId}, ${activityId}, ${pay.payerPlayerId}, 'paysum', ${new Date(Date.now() + PAID_DELAY_MS).toISOString()}::timestamptz, ${staffId},
      ${JSON.stringify({ paymentId })}::jsonb)`);
}
export async function cancelPayerSummary(paymentId: number): Promise<number> {
  const db = getDB(); if (!db) return 0;
  const r = rows(await db.execute(sql`UPDATE invoice_wa_jobs SET status = 'cancelled', reason = 'تراجع الكاشير عن الدفعة'
    WHERE kind = 'paysum' AND status = 'pending' AND (details->>'paymentId')::int = ${paymentId} RETURNING id`));
  return r.length;
}

export function paidCaption(d: InvoiceData, no: number, name?: string): string {
  return `✅ تمّ تحصيل ${f2(d.grandTotal)} د.أ — أُغلقت القضيّة #${String(no).padStart(4, '0')}.\nشكراً ${firstName(name || d.playerName)}، نراك في الليلة القادمة.`;
}

// ── الإرسال ───────────────────────────────────────────
/** يُستبدل في الفحوص — الإرسال الحقيقيّ عبر sendMessage (المسار invoice) */
export const sender = {
  async image(phone: string, localPath: string, caption: string, meta: any): Promise<{ channel: string | null }> {
    const { sendMessage } = await import('./whatsapp-inbox.service.js');
    const r: any = await sendMessage({ kind: 'invoice', phone, image: { localPath, caption }, source: 'system', lane: 'invoice', meta });
    return { channel: r?.message?.channel ?? null };
  },
  async text(phone: string, text: string, meta: any): Promise<void> {
    const { sendMessage } = await import('./whatsapp-inbox.service.js');
    await sendMessage({ kind: meta?.cliqCopy ? 'cliq' : 'invoice', phone, text, source: 'system', lane: 'invoice', meta });
  },
  async render(html: string): Promise<Buffer> {
    const { renderRawHtmlImage } = await import('../reports/render/pdf.js');
    return renderRawHtmlImage(html, { selector: '.doc' });
  },
};

async function finish(id: number, status: string, patch: { reason?: string; channel?: string | null; invoiceNo?: number | null; total?: number | null; details?: any } = {}): Promise<any> {
  const db = getDB(); if (!db) return null;
  const [r] = rows(await db.execute(sql`UPDATE invoice_wa_jobs SET status = ${status}, reason = ${patch.reason ?? ''},
      channel = COALESCE(${patch.channel ?? null}, channel), invoice_no = COALESCE(${patch.invoiceNo ?? null}, invoice_no),
      total = COALESCE(${patch.total ?? null}, total), details = details || ${JSON.stringify(patch.details || {})}::jsonb,
      sent_at = CASE WHEN ${status} = 'sent' THEN NOW() ELSE sent_at END
    WHERE id = ${id} RETURNING *`));
  if (r) emit(Number(r.location_id), { activityId: Number(r.activity_id), playerId: Number(r.player_id), kind: r.kind, status });
  return r;
}

async function saveImage(buf: Buffer): Promise<string> {
  await fs.promises.mkdir(DIR, { recursive: true });
  const p = `${DIR}/${crypto.randomBytes(12).toString('hex')}.jpg`;
  await fs.promises.writeFile(p, buf);
  return p;
}

/** يعالج صفّاً واحداً — ثابتٌ أمام الإعادة: كلّ مسارٍ ينتهي بحالةٍ نهائيّة */
export async function processJob(job: any): Promise<any> {
  const db = getDB(); if (!db) return null;
  const id = Number(job.id);
  const locId = Number(job.location_id), activityId = Number(job.activity_id), playerId = Number(job.player_id);
  try {
    const mode = await locMode(locId);
    if (mode === 'off') return finish(id, 'skipped', { reason: 'الإرسال مطفأ من الداشبورد' });
    const [pl] = await db.select({ phone: players.phone, name: players.name, staff: players.linkedStaffId }).from(players).where(eq(players.id, playerId)).limit(1);
    if (mode === 'test' && !pl?.staff) return finish(id, 'skipped', { reason: 'موقع اختبار — يصل حسابات الموظّفين فقط' });
    const phone = normalizeLocalPhone(pl?.phone || '');
    if (!phone) return finish(id, 'failed', { reason: 'لا رقم هاتف صالح للّاعب' });

    // 👥 ملخّص الدافع (لا فاتورة له في الدفعة) — نصٌّ لا صورة
    if (job.kind === 'paysum') {
      const pay = await groupPayment(db, Number(job.details?.paymentId));
      if (!pay) return finish(id, 'cancelled', { reason: 'أُلغيت الدفعة' });
      await sender.text(phone, payerCaption(pay, playerId), { invoiceWa: id });
      return finish(id, 'sent', { total: n(pay.total) });
    }

    const record = await nightRecordOf(db, activityId, playerId).catch(() => null);
    const paidMode = job.kind === 'paid' || (job.kind === 'bot' && job.invoice_id) || (job.kind === 'manual' && job.invoice_id);

    if (paidMode) {
      const data = await buildInvoiceData(db, locId, activityId, playerId, { invoiceId: Number(job.invoice_id) });
      if ('error' in data) return finish(id, 'cancelled', { reason: data.error });
      if (!data.paidAt) return finish(id, 'cancelled', { reason: 'لم تعد محصَّلة' });
      const [inv] = rows(await db.execute(sql`SELECT invoice_no FROM order_invoices WHERE id = ${job.invoice_id}`));
      const no = Number(inv?.invoice_no) || 0;
      const file = await saveImage(await sender.render(invoiceImageHtml(data, no, '', record)));
      let cap = paidCaption(data, no, pl?.name || '');
      // 👥 من دفعة (2026-11-01): الدافع يصله ملخّصٌ بأسماء من دفع عنهم، وكلّ صاحبٍ «دفعه عنك فلان»
      const pay = job.kind === 'paid' ? await groupPaymentOfInvoice(db, Number(job.invoice_id)) : null;
      if (pay && pay.invoices.length > 1 || (pay && pay.payerPlayerId !== playerId)) {
        cap = pay!.payerPlayerId === playerId ? payerCaption(pay!, playerId) : friendCaption(data, no, pl?.name || '', pay!.payerName);
      }
      if (job.kind === 'bot') {
        const paid = rows(await db.execute(sql`SELECT i.invoice_no AS no, i.grand_total AS total,
            CASE WHEN vp.payer_player_id IS DISTINCT FROM i.player_id THEN vp.payer_name END AS payer
          FROM order_invoices i LEFT JOIN venue_payments vp ON vp.id = i.payment_id
          WHERE i.location_id = ${locId} AND i.activity_id = ${activityId} AND i.player_id = ${playerId} AND i.is_paid AND COALESCE(i.pay_method, '') NOT IN ('debt', 'loss') ORDER BY i.paid_at`));
        cap = `حسابك الليلة يا ${firstName(pl?.name || data.playerName)}:\n${paid.map((p: any) => paidLine({ no: Number(p.no), total: n(p.total), payer: p.payer || null })).join('\n')}\n\n✅ لا شيء عليك الآن.`;
      }
      const sent = await sender.image(phone, file, cap, { invoiceWa: id });
      return finish(id, 'sent', { channel: sent.channel, invoiceNo: no, total: data.grandTotal });
    }

    const data = await buildInvoiceData(db, locId, activityId, playerId);
    if ('error' in data || data.grandTotal <= 0) {
      // 🔁 (2026-12-11) آخر ما وصله ملفٌّ مطلوبٌ بمبلغ ثمّ صار صفراً (إلغاء، إسقاط، خصم) ⟵ «ما عليك شي» مرّةً واحدة.
      //    آخر ما وصله ختمُ تحصيلٍ أو «ما عليك شي» نفسها ⟵ يعرف أنّه لا شيء عليه، فلا رسالة.
      if (job.kind === 'open') {
        const [last] = rows(await db.execute(sql`SELECT kind, total, invoice_no, invoice_id FROM invoice_wa_jobs
          WHERE activity_id = ${activityId} AND player_id = ${playerId} AND status = 'sent' AND id <> ${id}
          ORDER BY sent_at DESC NULLS LAST, id DESC LIMIT 1`));
        const owedShown = !!last && n(last.total) > 0
          && (['open', 'auto'].includes(String(last.kind)) || (['bot', 'manual'].includes(String(last.kind)) && last.invoice_id == null));
        if (owedShown) {
          await sender.text(phone, zeroCaption(last.invoice_no ? Number(last.invoice_no) : null), { invoiceWa: id });
          return finish(id, 'sent', { invoiceNo: last.invoice_no ? Number(last.invoice_no) : null, total: 0, details: { zero: true } });
        }
      }
      return finish(id, 'skipped', { reason: 'error' in data ? data.error : 'لا مبلغ مطلوب' });
    }
    if (job.kind === 'auto') {
      // طلب في الأثناء ⟵ «وُصِّل» يرسل ملفّه بنفسه
      const [o] = rows(await db.execute(sql`SELECT 1 FROM orders WHERE activity_id = ${activityId} AND player_id = ${playerId} AND status <> 'cancelled' LIMIT 1`));
      if (o) return finish(id, 'skipped', { reason: 'طلب في الأثناء' });
    }
    const no = await issueInvoiceNumber(db, data, (job.staff_id ?? null) as any);
    const [prev] = rows(await db.execute(sql`SELECT total FROM invoice_wa_jobs WHERE activity_id = ${activityId} AND player_id = ${playerId}
      AND invoice_no = ${no} AND status = 'sent' AND kind IN ('open', 'auto', 'bot', 'manual') AND id <> ${id} ORDER BY id DESC LIMIT 1`));
    // 🔁 (2026-12-11) آخر ما وصله من هذا الملفّ بالمبلغ نفسه ⟵ لا رسالة ثانية بالرقم ذاته (التحديث للتغيير فقط).
    //    البوت و«أعد الإرسال» طلبٌ صريح فيُرسلان دائماً
    if (prev && job.kind === 'open' && prev.total != null && Math.abs(n(prev.total) - data.grandTotal) < 0.005) {
      return finish(id, 'skipped', { reason: 'لم يتغيّر المبلغ عمّا وصله', invoiceNo: no, total: data.grandTotal });
    }
    const paidBefore = rows(await db.execute(sql`SELECT i.invoice_no AS no, i.grand_total AS total,
        CASE WHEN vp.payer_player_id IS DISTINCT FROM i.player_id THEN vp.payer_name END AS payer
      FROM order_invoices i LEFT JOIN venue_payments vp ON vp.id = i.payment_id
      WHERE i.location_id = ${locId} AND i.activity_id = ${activityId} AND i.player_id = ${playerId} AND i.is_paid AND COALESCE(i.pay_method, '') NOT IN ('debt', 'loss') ORDER BY i.paid_at`))
      .map((x: any) => ({ no: Number(x.no), total: n(x.total), payer: x.payer || null }));
    const caption = openCaption(job.kind, data, no, { updated: !!prev, name: pl?.name || '', paidBefore });
    const file = await saveImage(await sender.render(invoiceImageHtml(data, no, '', record)));
    const sent = await sender.image(phone, file, caption, { invoiceWa: id });
    // 📋 القيمة وحدها في رسالة — ضغطةٌ مطوّلة تنسخها بلا نصٍّ زائد
    if (data.payment.cliq) await sender.text(phone, data.payment.cliq.value, { invoiceWa: id, cliqCopy: true }).catch(() => {});
    return finish(id, 'sent', { channel: sent.channel, invoiceNo: no, total: data.grandTotal });
  } catch (e: any) {
    const reason = e?.code === 'CHANNEL_UNAVAILABLE' || e?.code === 'WINDOW_EXPIRED' ? 'بانتظار القناة — رقم الأعمال غير متّصل ونافذة ميتا مغلقة'
      : e?.code === 'SENDING_SUSPENDED' ? `الإرسال مقفل: ${e.message}` : (e?.message || 'فشل');
    console.warn(`⚠️ invoice-wa job ${id}:`, reason);
    return finish(id, 'failed', { reason: String(reason).slice(0, 300) });
  }
}

// ── العامل ────────────────────────────────────────────
let busy = false;
function kick(): void { setTimeout(() => { void tick(); }, 50); }

export async function tick(): Promise<number> {
  if (busy) return 0;
  busy = true;
  let done = 0;
  try {
    const db = getDB(); if (!db) return 0;
    for (;;) {
      const [job] = rows(await db.execute(sql`UPDATE invoice_wa_jobs SET status = 'sending'
        WHERE id = (SELECT id FROM invoice_wa_jobs WHERE status = 'pending' AND due_at <= NOW() AND kind <> 'transfer'
                     ORDER BY due_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING *`));
      if (!job) break;
      await processJob(job);
      done++;
    }
  } catch (e: any) { console.warn('⚠️ invoice-wa tick:', e?.message); }
  finally { busy = false; }
  return done;
}

/**
 * ⏱ الملفّ التلقائيّ: لعب جولة على الأقلّ (القرار ٢: ينتظر حتّى يلعب)، ومرّت ٩٠ دقيقة على دخوله الغرفة،
 * ولا طلبات له، ولا ملفّ أُرسل له الليلة. يُرسل مرّةً واحدة في الليلة.
 */
export async function sweepAuto(delayMs = 0, onlyActivityId: number | null = null): Promise<number> {
  const db = getDB(); if (!db) return 0;
  // المفتاح مطفأ ⟵ مواقع الاختبار وحدها (تعمل دائماً لحسابات الموظّفين)
  const on = await invoiceWaEnabled();
  // الحضور: جلوس بغرفة مافيا، أو دخول لعبة بنجو الفعاليّة (2026-12-02). الوقت UTC بلا منطقة مثل session_players.
  const cands = rows(await db.execute(sql`
    WITH pres AS (
      SELECT s.activity_id, sp.player_id, sp.joined_at FROM session_players sp JOIN sessions s ON s.id = sp.session_id
       WHERE sp.player_id IS NOT NULL
      UNION ALL
      SELECT bg.activity_id, bp.player_id, (bp.joined_at AT TIME ZONE 'UTC') FROM bingo_players bp JOIN bingo_games bg ON bg.id = bp.game_id
       WHERE bg.activity_id IS NOT NULL AND NOT bg.is_test
    )
    SELECT a.id AS activity_id, a.location_id, pr.player_id
    FROM pres pr
    JOIN activities a ON a.id = pr.activity_id
    JOIN locations l ON l.id = a.location_id
    WHERE a.deleted_at IS NULL
      AND (${testHooks.allowTestLocation} OR COALESCE(l.is_test_location, false) = true OR ${on})
      AND (${onlyActivityId}::int IS NULL OR a.id = ${onlyActivityId}::int)
      AND pr.joined_at > NOW() - INTERVAL '12 hours'
    GROUP BY a.id, a.location_id, pr.player_id
    HAVING MIN(pr.joined_at) <= NOW() - (${AUTO_AFTER_MIN} * INTERVAL '1 minute')
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.activity_id = a.id AND o.player_id = pr.player_id AND o.status <> 'cancelled')
       AND NOT EXISTS (SELECT 1 FROM invoice_wa_jobs j WHERE j.activity_id = a.id AND j.player_id = pr.player_id
                        AND j.kind IN ('open', 'auto', 'bot', 'manual') AND j.status <> 'cancelled')
       -- لعب = جلس في لعبةٍ **بدأت** (match_participants) — لا ننتظر نهايتها (2026-10-30) — أو أخذ ورقة بنجو
       AND (EXISTS (SELECT 1 FROM match_participants mpt WHERE mpt.activity_id = a.id AND mpt.player_id = pr.player_id)
         OR EXISTS (SELECT 1 FROM match_players mp JOIN matches m ON m.id = mp.match_id JOIN sessions s2 ON s2.id = m.session_id
                    WHERE s2.activity_id = a.id AND mp.player_id = pr.player_id)
         OR EXISTS (SELECT 1 FROM bingo_cards bc JOIN bingo_games bg2 ON bg2.id = bc.game_id
                    WHERE bg2.activity_id = a.id AND NOT bg2.is_test AND bc.player_id = pr.player_id))
    LIMIT 50`));
  for (const c of cands) await scheduleOpen(Number(c.location_id), Number(c.activity_id), Number(c.player_id), { kind: 'auto', delayMs });
  return cands.length;
}

export function startInvoiceWa(ioRef: any): void {
  io = ioRef;
  const db = getDB();
  // ما بقي «sending» من تشغيلٍ انقطع ⟵ يعود منتظراً (الإرسال قبل الانقطاع غير مؤكَّد — الأسلم إعادته)
  if (db) db.execute(sql`UPDATE invoice_wa_jobs SET status = 'pending' WHERE status = 'sending' AND created_at > NOW() - INTERVAL '1 day'`).catch(() => {});
  const t1 = setInterval(() => { void tick(); }, 5_000); t1.unref?.();
  const t2 = setInterval(() => { void sweepAuto().catch(e => console.warn('⚠️ invoice-wa auto:', e?.message)); }, 60_000); t2.unref?.();
  console.log('🧾 invoice-wa worker started');
}

// ══════════════════════════════════════════════════════
// 🤖 البوت: «شو حسابي؟» — آخر ملفّ صورةً + ما حُصّل وما بقي
// ══════════════════════════════════════════════════════
export async function invoiceForBot(locId: number, activityId: number, playerId: number): Promise<any> {
  const db = getDB(); if (!db) return { imageSent: false };
  const paid = rows(await db.execute(sql`SELECT id, invoice_no AS no, grand_total AS total FROM order_invoices
    WHERE location_id = ${locId} AND activity_id = ${activityId} AND player_id = ${playerId} AND is_paid AND COALESCE(pay_method, '') NOT IN ('debt', 'loss') ORDER BY paid_at`))
    .map((x: any) => ({ id: Number(x.id), no: Number(x.no), total: n(x.total) }));
  const open = await buildInvoiceData(db, locId, activityId, playerId);
  const hasOpen = !('error' in open) && open.grandTotal > 0;
  const summary: any = {
    paidInvoices: paid.map(p => ({ invoiceNo: p.no, totalJOD: p.total })),
    paidTotalJOD: Math.round(paid.reduce((s, p) => s + p.total, 0) * 100) / 100,
    remainingJOD: hasOpen ? (open as InvoiceData).grandTotal : 0,
  };
  if ((await locMode(locId)) === 'off') return { ...summary, imageSent: false, imageNote: 'إرسال الصور مطفأ — أجبه نصّاً بالأرقام' };
  const last = paid[paid.length - 1];
  if (!hasOpen && !last) return { ...summary, imageSent: false };
  const jobId = await scheduleOpen(locId, activityId, playerId, hasOpen ? { kind: 'bot', claim: true } : { kind: 'bot', invoiceId: last.id, claim: true });
  if (!jobId) return { ...summary, imageSent: false };
  const [job] = rows(await db.execute(sql`SELECT * FROM invoice_wa_jobs WHERE id = ${jobId}`));
  const r = job ? await processJob(job) : null;
  return { ...summary, imageSent: r?.status === 'sent', imageNote: r?.status === 'sent' ? 'أُرسلت له صورة ملفّه الآن مع طرق الدفع — لا تكرّر الأرقام كلّها، لخّص ما حُصّل وما بقي فقط' : `لم تُرسل الصورة: ${r?.reason || ''}` };
}

// ══════════════════════════════════════════════════════
// 💳 صورة حوالة من اللاعب — تُقرأ قبل البوت (القرار ٤: الحوالة وحدها تُحوَّل)
// ══════════════════════════════════════════════════════
export interface TransferRead { ok: boolean; isTransfer: boolean; amount: number | null; payee: string; method: string }

/** يُستبدل في الفحوص — قراءةٌ بـGemini بالمفتاح والنموذج نفسيهما للبوت */
export const reader = {
  async read(bin: Buffer, mime: string): Promise<TransferRead> {
    const { getBotSettings } = await import('./whatsapp-bot.service.js');
    const st: any = await getBotSettings();
    if (!st?.geminiApiKey) return { ok: false, isTransfer: false, amount: null, payee: '', method: '' };
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 25_000);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${st.model || 'gemini-2.5-flash'}:generateContent?key=${encodeURIComponent(st.geminiApiKey)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [
            { inline_data: { mime_type: mime, data: bin.toString('base64') } },
            { text: 'هل هذه الصورة لقطةُ شاشةٍ أو إيصالٌ لتحويلٍ ماليّ ناجح (كليك CliQ، تحويل بنكيّ، محفظة إلكترونيّة)؟ أجب JSON فقط: {"is_transfer": true|false, "amount": رقم أو null, "currency": "JOD" أو غيره, "payee": "اسم المستفيد أو المستلم كما يظهر" أو "", "method": "cliq|bank|wallet|other"}. صورةٌ لطاولة أو أشخاص أو طلبٍ أو فاتورتنا نفسها ليست تحويلاً.' },
          ] }],
          generationConfig: { temperature: 0, maxOutputTokens: 300, responseMimeType: 'application/json' },
        }),
      });
      const j: any = await res.json().catch(() => ({}));
      const txt = j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || '';
      const o = JSON.parse(txt.replace(/^```json|```$/g, '').trim());
      const amt = o?.amount == null ? null : parseFloat(String(o.amount).replace(/[^\d.]/g, ''));
      return { ok: true, isTransfer: o?.is_transfer === true, amount: Number.isFinite(amt) ? amt : null, payee: String(o?.payee || '').slice(0, 100), method: String(o?.method || '') };
    } catch {
      return { ok: false, isTransfer: false, amount: null, payee: '', method: '' };
    } finally { clearTimeout(t); }
  },
};

/** الاسم المقروء من الحوالة مقابل اسم كليك المكان: يكفي جزءٌ مشترك (القراءة تقصّ أحرفاً)؛ ونصّان بخطّين
 *  مختلفين (عربيّ/لاتينيّ) لا يُحكم عليهما — لا إنذار كاذب لاسمٍ صحيحٍ مكتوبٍ بالإنجليزيّة */
export function payeeDiffers(read: string, expected: string): boolean {
  const norm = (s: string) => String(s || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^a-z\u0621-\u064A\s]/g, ' ').split(/\s+/).filter(t => t.length >= 3);
  const a = norm(read), b = norm(expected);
  if (!a.length || !b.length) return false;
  const latin = (t: string[]) => t.some(x => /[a-z]/.test(x));
  if (latin(a) !== latin(b)) return false;
  return !a.some(x => b.some(y => x.includes(y) || y.includes(x)));
}

const TRANSFER_ACK = 'وصلتنا صورة الحوالة 👍 حوّلناها للمكان، وأوّل ما يتأكّد الموظّف بيوصلك ختم «القضيّة مُغلقة».';

/**
 * true = عولجت (لا تمرّ للبوت). شروطها: المفتاح شغّال، صورة، لاعبٌ معروف، وصله ملفّ مطلوب الليلة
 * ولا يزال عليه مبلغ، والمكان يقبل كليك. غير الحوالة تعود للبوت؛ وتعطّل القراءة يُحوِّل احتياطاً.
 */
export async function handleTransferImage(conv: any, msg: any): Promise<boolean> {
  const db = getDB(); if (!db) return false;
  if (msg?.type !== 'image' || !msg?.image?.id) return false;
  let playerId: number | null = conv?.playerId ?? null;
  if (!playerId) {
    const local = normalizeLocalPhone(conv?.phone || '');
    if (local) { const [p] = await db.select({ id: players.id }).from(players).where(eq(players.phone, local)).limit(1); playerId = p?.id ?? null; }
  }
  if (!playerId) return false;
  const [ctx] = rows(await db.execute(sql`SELECT location_id, activity_id FROM invoice_wa_jobs
    WHERE player_id = ${playerId} AND kind IN ('open', 'auto', 'bot', 'manual') AND status = 'sent'
      AND created_at > NOW() - INTERVAL '16 hours' ORDER BY id DESC LIMIT 1`));
  if (!ctx) return false;
  const locId = Number(ctx.location_id), activityId = Number(ctx.activity_id);
  if ((await locMode(locId)) === 'off') return false;
  const data = await buildInvoiceData(db, locId, activityId, playerId);
  if ('error' in data || data.grandTotal <= 0 || !data.payment.cliq) return false;

  const { fetchWaMedia, waMediaPath } = await import('./wa-bot-ext.service.js');
  const media = await fetchWaMedia(String(msg.image.id));
  const read: TransferRead = media ? await reader.read(media.bin, media.mime) : { ok: false, isTransfer: false, amount: null, payee: '', method: '' };
  if (read.ok && !read.isTransfer) return false;

  const [loc] = await db.select({ waPhone: locations.waPhone, name: locations.name }).from(locations).where(eq(locations.id, locId)).limit(1);
  const [pl] = await db.select({ name: players.name, phone: players.phone }).from(players).where(eq(players.id, playerId)).limit(1);
  const [inv] = rows(await db.execute(sql`SELECT invoice_no FROM order_invoices WHERE location_id = ${locId} AND activity_id = ${activityId}
    AND player_id = ${playerId} AND NOT is_paid ORDER BY id DESC LIMIT 1`));
  const no = Number(inv?.invoice_no) || null;
  const due = data.grandTotal;
  const short = read.amount != null && read.amount < due - 0.005;
  const over = read.amount != null && read.amount > due + 0.005;
  const amountLine = read.amount != null
    ? (!short && !over ? `في الصورة ${f2(read.amount)} = المطلوب ✓` : short ? `⚠️ في الصورة ${f2(read.amount)} أقلّ من المطلوب ${f2(due)}` : `⚠️ في الصورة ${f2(read.amount)} أكثر من المطلوب ${f2(due)} — قد تكون حوالةً قديمة أو لشيءٍ آخر`)
    : `المطلوب ${f2(due)} — لم يُقرأ مبلغٌ من الصورة`;
  // 🔎 حوالةٌ لاسمٍ غير حساب المكان = أخطر ما يفوت الكاشير (أوّل حوالةٍ حقيقيّة في الاختبار كانت لغيره)
  const payeeMismatch = !!read.payee && payeeDiffers(read.payee, data.payment.cliq.name);
  const caption = [
    `💳 ${read.ok ? 'حوالة كليك' : 'صورة قد تكون حوالة'} من ${pl?.name || 'لاعب'} · ${normalizeLocalPhone(pl?.phone || '') || conv?.phone || ''}`,
    `${data.seat != null ? `مقعد ${data.seat} · ` : ''}${no ? `ملفّ #${String(no).padStart(4, '0')} · ` : ''}${amountLine}`,
    read.payee ? (payeeMismatch ? `⚠️ المستفيد في الصورة «${read.payee}» لا يطابق اسم كليك المكان «${data.payment.cliq.name}»` : `المستفيد في الصورة: ${read.payee} ✓`) : '',
    'تحقّق من حسابك ثمّ اضغط «حصّل» في الكونسول.',
  ].filter(Boolean).join('\n');

  const venuePhone = normalizeLocalPhone(loc?.waPhone || '');
  let forwarded = false, fwdErr = '';
  if (venuePhone && media) {
    try { await sender.image(venuePhone, waMediaPath(String(msg.image.id), media.mime), caption, { invoiceWaTransfer: true }); forwarded = true; }
    catch (e: any) { fwdErr = e?.message || 'فشل'; }
  } else fwdErr = venuePhone ? 'تعذّر قراءة الصورة' : 'لا رقم واتساب للمكان';

  await db.execute(sql`INSERT INTO invoice_wa_jobs (location_id, activity_id, player_id, kind, invoice_no, total, status, reason, due_at, sent_at, details)
    VALUES (${locId}, ${activityId}, ${playerId}, 'transfer', ${no}, ${due}, ${forwarded ? 'sent' : 'failed'}, ${fwdErr},
      NOW(), NOW(), ${JSON.stringify({ amountRead: read.amount, payee: read.payee, aiOk: read.ok, method: read.method, short, over, payeeMismatch })}::jsonb)`);
  emit(locId, { activityId, playerId, kind: 'transfer', status: forwarded ? 'sent' : 'failed' });
  try { await sender.text(conv.phone, TRANSFER_ACK, { invoiceWaAck: true }); } catch { /* الردّ تكميليّ */ }
  return true;
}

// ══════════════════════════════════════════════════════
// 🖥️ الكونسول: آخر حالة إرسال لكلّ لاعب في الليلة
// ══════════════════════════════════════════════════════
export async function nightWaStatus(activityId: number): Promise<Record<number, any>> {
  const db = getDB(); if (!db) return {};
  const r = rows(await db.execute(sql`
    SELECT DISTINCT ON (player_id) player_id, kind, status, reason, channel, invoice_no, created_at, sent_at, due_at
      FROM invoice_wa_jobs WHERE activity_id = ${activityId} AND kind <> 'transfer' AND status <> 'cancelled'
     ORDER BY player_id, id DESC`));
  const t = rows(await db.execute(sql`
    SELECT DISTINCT ON (player_id) player_id, status, details, created_at
      FROM invoice_wa_jobs WHERE activity_id = ${activityId} AND kind = 'transfer'
     ORDER BY player_id, id DESC`));
  const out: Record<number, any> = {};
  for (const x of r) out[Number(x.player_id)] = { kind: x.kind, status: x.status, reason: x.reason || '', channel: x.channel, invoiceNo: x.invoice_no, at: x.sent_at || x.due_at };
  for (const x of t) {
    const o = out[Number(x.player_id)] || (out[Number(x.player_id)] = {});
    o.transfer = { at: x.created_at, forwarded: x.status === 'sent', amountRead: x.details?.amountRead ?? null, short: x.details?.short === true,
      over: x.details?.over === true, payeeMismatch: x.details?.payeeMismatch === true };
  }
  return out;
}

// ══════════════════════════════════════════════════════
// 🧾 «شو حسابي؟» — حتميّ قبل البوت (2026-10-30)
// «حسابي» تعني الفاتورة وتعني حساب اللاعب (نقاطه ورتبته): البوت اختار النقاط للمالك في الاختبار الحيّ.
// من له ليلةٌ فيها طلبٌ أو حجزٌ اليوم يُجاب بملفّه مباشرةً بلا نموذج؛ وسؤالٌ فيه نقاط/رتبة يبقى للبوت.
// ══════════════════════════════════════════════════════
const AR = (s: string) => String(s || '').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim();
export function isBillQuestion(text: string): boolean {
  const t = AR(text);
  if (!t || t.length > 80) return false;
  if (/نقاط|نقطه|رتب|رانك|rank|xp|خبره|مستوا|مستوي|تصنيف|موسم|ترتيب|احصا|تشبس|chips|ختم|ختوم|بطاقه الولاء/i.test(t)) return false;
  if (/فاتور/.test(t)) return true;
  if (/(قديش|قداش|كم|شو)\s*(صار\s*)?(علي|عليا|عليي|عليه)(\s|$|\?|؟)/.test(t)) return true;
  if (/(بدي|ابي|بدنا)\s*(ادفع|احاسب)|(كيف|وين)\s*(ادفع|بدفع)/.test(t)) return true;
  if (/حسابي|الحساب|حساب الليله/.test(t) && /^(شو|قديش|كم|بدي|ابعث|ابعت|ابعتلي|ابعثلي|اعرف|ممكن|وين|حسابي|الحساب)|(\?|؟)$|حسابي$/.test(t)) return true;
  return false;
}

/** true = أُجيب بملفّه (لا يمرّ للبوت). شرطه: سؤال حساب، ولاعبٌ له ليلةٌ اليوم في مكانٍ يعمل فيه الإرسال */
export async function handleBillQuestion(conv: any, text: string): Promise<boolean> {
  const db = getDB(); if (!db) return false;
  if (!isBillQuestion(text)) return false;
  let playerId: number | null = conv?.playerId ?? null;
  if (!playerId) {
    const local = normalizeLocalPhone(conv?.phone || '');
    if (local) { const [p] = await db.select({ id: players.id }).from(players).where(eq(players.phone, local)).limit(1); playerId = p?.id ?? null; }
  }
  if (!playerId) return false;
  const [hit] = rows(await db.execute(sql`
    SELECT activity_id, location_id FROM (
      SELECT o.activity_id, o.location_id, o.created_at AS t FROM orders o
       WHERE o.player_id = ${playerId} AND o.status <> 'cancelled' AND o.created_at > NOW() - INTERVAL '16 hours'
      UNION ALL
      SELECT a.id, a.location_id, a.date AS t FROM bookings b JOIN activities a ON a.id = b.activity_id
       WHERE b.player_id = ${playerId} AND b.deleted_at IS NULL AND a.deleted_at IS NULL
         AND a.date > NOW() - INTERVAL '16 hours' AND a.date < NOW() + INTERVAL '3 hours'
    ) x ORDER BY t DESC LIMIT 1`));
  if (!hit) return false;
  const r = await invoiceForBot(Number(hit.location_id), Number(hit.activity_id), playerId);
  return r?.imageSent === true;
}
