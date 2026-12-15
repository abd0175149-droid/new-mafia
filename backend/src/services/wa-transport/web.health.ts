// ══════════════════════════════════════════════════════
// 🩺 صحّة جلسات أرقام الأعمال — الحالة، الحارس، الويبهوك، الإنذار — لكلّ خطّ
// ══════════════════════════════════════════════════════
// درسان من WB web: «ready» قد تكون جلسةً متجمّدة ⇒ فحصٌ حقيقيّ (contacts/check على رقمنا)؛
// والإنذار عبر FCM لا واتساب، لأنّ تنبيه واتساب يموت مع العطل نفسه.
// 🛡️ 2026-12-05: الفحص الحقيقيّ يسأل خوادم واتساب — كان كلّ دقيقتين بالضبط (٧٢٠ مرّة يوميّاً بإيقاع آلةٍ صريح).
//    صار كلّ ٨–١٣ دقيقة بتوقيتٍ عشوائيّ، ويُعاد بعد ٢–٤ دقائق إن فشل. حالة الجلسة المحلّيّة تبقى كلّ دقيقتين.
// 👨‍👩‍👦 2026-12-11: لكلّ رقم أعمالٍ (wa_lines) حالته وبوّابته وويبهوكه وقفله. الدون يبقى على مفاتيحه القديمة
//    (web_session، sending_suspended:web)، وغيره بلاحقة :<code>. ويبهوك الخطّ يحمل ?line=<code>.
//
// الأقفال (sending_suspended:web[:<code>]):
//   • الجلسة غير مربوطة (LOGOUT/UNPAIRED/إعادة ربط)  ⟵ يُرفع تلقائيّاً متى عادت جاهزة وفحصها سليم
//   • قيد tos_block من واتساب                         ⟵ يدويّ حصراً (قرارٌ بشريّ كقيود ميتا)
//   • reachout_timelock                               ⟵ يوقف الجماعيّ وحده حتّى expiresAt (لا قفل)

import { sql } from 'drizzle-orm';
import { getDB } from '../../config/db.js';
import { env } from '../../config/env.js';
import { webConfigured, setWebReady, setWebLinkedAt } from './router.js';
import { suspendSending, resumeSending, channelSuspendedReason } from './locks.js';
import { clientFor, resolveWebLine, webLinesOrLegacy, flagSuffix, webhookSecretOf, isHomeLine, LEGACY_LINE_ID, type WaLine } from './lines.js';

const UNLINKED_PREFIX = 'رقم الأعمال غير مربوط';
const WEBHOOK_EVENTS = [
  'message.received', 'message.sent', 'message.ack', 'message.failed', 'message.reaction', 'message.revoked',
  'session.status', 'session.disconnected', 'session.restriction', 'session.reconnect_loop', 'session.authenticated',
];

export interface WebHealth {
  configured: boolean;
  status: string;                 // ready | qr_ready | disconnected | … | unreachable
  phone: string | null;
  pushName: string | null;
  linked: boolean;
  ready: boolean;                 // جاهزة + آخر فحص حقيقيّ سليم
  lastProbeAt: string | null;
  lastProbeOk: boolean | null;
  probeFailStreak: number;
  lastEventAt: string | null;
  lastEvent: string | null;
  disconnectReason: string | null;
  restriction: { kind: string; code?: string; expiresAt: string | null } | null;
  webhook: { ok: boolean; error?: string; at: string } | null;
  /** 📊 البوّابة قبلت الاشتراك في أصوات الاستفتاء (poll.vote) — شرط إرسال الخيارات استفتاءً */
  pollVotes: boolean;
  locked: string | null;
  /** يوم ربط الرقم الحاليّ (ISO) — يُصفَّر عند كلّ فكّ ربط (LOGOUT): به يُحسب تدرّج التسخين */
  linkedAt: string | null;
  checkedAt: string;
  /** 👨‍👩‍👦 الخطّ */
  lineId?: number;
  lineCode?: string;
  persona?: { name: string; emoji: string; color: string };
}

/** حالاتٌ لا يُتدخَّل فيها: الجلسة تعمل أو تقلع أو تنتظر الربط */
const LIVE_STATUSES = new Set(['ready', 'qr_ready', 'initializing', 'authenticating']);
const REVIVE_EVERY_MS = 5 * 60e3;
const TERMINAL_REASON = /logout|unpaired|banned|tos/i;

/** 🩹 2026-12-15 — جلسةٌ أُطفئ محرّكها والرقم ما زال مربوطاً عند واتساب؟ (لوتشيا ١٧:٠٧–١٩:٤٢: إعادة التشغيل
 *  أوقفتها وفشل تشغيلها بصمت، والحارس لا يعيد إلّا «جاهزةً لا تستجيب» — فبقيت مُطفأةً حتّى شُغّلت يدويّاً).
 *  لا نمسّ فكّ الربط النهائيّ (نحن أوقفناها عمداً، والربط قرارٌ بشريّ)، ولا بوّابةً لا تخبر عن محرّكها. */
export function needsRevive(x: {
  status: string; engineLoaded: boolean | undefined; linkedAt: string | null;
  disconnectReason: string | null; locked: string | null; msSinceRevive: number;
}): boolean {
  if (x.engineLoaded !== false) return false;
  if (LIVE_STATUSES.has(String(x.status || '').toLowerCase())) return false;
  if (!x.linkedAt) return false;
  if (TERMINAL_REASON.test(x.disconnectReason || '')) return false;
  if (x.locked && x.locked.startsWith(UNLINKED_PREFIX)) return false;
  return x.msSinceRevive >= REVIVE_EVERY_MS;
}

interface LineRuntime {
  state: WebHealth;
  lastRestartAt: number;
  lastReviveAt: number;
  lastSig: string;
  nextProbeAt: number;
  pollRetryAt: number;
  started: boolean;
  /** استعادة يوم الربط المحفوظ — مرّةً لكلّ عمليّة، ويسبقها كلّ ضبطٍ للحالة (انظر restoreLinkedAt) */
  restoring?: Promise<void>;
}

const runtimes = new Map<number, LineRuntime>();
const freshState = (): WebHealth => ({
  configured: false, status: 'unknown', phone: null, pushName: null, linked: false, ready: false,
  lastProbeAt: null, lastProbeOk: null, probeFailStreak: 0, lastEventAt: null, lastEvent: null,
  disconnectReason: null, restriction: null, webhook: null, pollVotes: false, locked: null, linkedAt: null, checkedAt: new Date().toISOString(),
});
function rt(l: WaLine): LineRuntime {
  let r = runtimes.get(l.id);
  if (!r) { r = { state: freshState(), lastRestartAt: 0, lastReviveAt: 0, lastSig: '', nextProbeAt: 0, pollRetryAt: 0, started: false }; runtimes.set(l.id, r); }
  return r;
}
/** الخطّ المقصود (أو الأوّل) */
const lineOf = (lineId?: number | null): WaLine | null => resolveWebLine(lineId);
const POLL_EVENT = 'poll.vote';
let timer: NodeJS.Timeout | null = null;
const jitter = (minMin: number, maxMin: number) => (minMin + Math.random() * (maxMin - minMin)) * 60e3;

/** هل تصلنا أصوات الاستفتاء من هذا الخطّ؟ بلاها لا يُرسل استفتاءٌ أبداً — يبقى العميل على الأرقام */
export function pollVotesReady(lineId?: number | null): boolean {
  const l = lineOf(lineId); if (!l) return false;
  const s = rt(l).state;
  return s.pollVotes && !!s.webhook?.ok;
}

/** أيّام منذ ربط رقم الخطّ (٠ في يوم الربط). ∞ إن لم يكن مربوطاً بعد — فالتسخين يمنع الإرسال */
export function webSessionAgeDays(lineId?: number | null): number {
  const l = lineOf(lineId); if (!l) return Infinity;
  const s = rt(l).state;
  if (!s.linkedAt) return s.linked ? 0 : Infinity;
  return Math.floor((Date.now() - new Date(s.linkedAt).getTime()) / 86400e3);
}

export function getWebHealth(lineId?: number | null): WebHealth {
  const l = lineOf(lineId);
  if (!l) return { ...freshState(), configured: false, locked: null };
  return {
    ...rt(l).state, configured: webConfigured(l.id), locked: channelSuspendedReason('web', l.id),
    lineId: l.id, lineCode: l.code, persona: { name: l.persona.name, emoji: l.persona.emoji, color: l.persona.color },
  };
}
/** 👨‍👩‍👦 صحّة كلّ الخطوط — لشاشة الخطوط */
export function getAllWebHealth(): WebHealth[] {
  return webLinesOrLegacy().map(l => getWebHealth(l.id));
}

/** الجماعيّ موقوفٌ مؤقّتاً على هذا الخطّ بقيد reachout_timelock؟ */
export function bulkPausedUntil(lineId?: number | null): number {
  const l = lineOf(lineId); if (!l) return 0;
  const r = rt(l).state.restriction;
  if (!r || r.kind !== 'reachout_timelock') return 0;
  const t = r.expiresAt ? new Date(r.expiresAt).getTime() : Date.now() + 3600e3;
  return t > Date.now() ? t : 0;
}

async function persist(l: WaLine): Promise<void> {
  setWebLinkedAt(rt(l).state.linkedAt, l.id);   // أيّام «الردود فقط» بعد الربط تُحسب منه (الموجِّه)
  const db = getDB(); if (!db) return;
  const key = `web_session${flagSuffix(l)}`;
  await db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at) VALUES (${key}, ${JSON.stringify(getWebHealth(l.id))}::jsonb, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`).catch(() => {});
  // يوم الربط في السجلّ أيضاً — مراحل التسخين (ق٦) تقرؤه من هناك
  if (l.id !== LEGACY_LINE_ID) {
    await db.execute(sql`UPDATE wa_lines SET linked_at = ${rt(l).state.linkedAt}::timestamp, updated_at = NOW()
      WHERE id = ${l.id} AND linked_at IS DISTINCT FROM ${rt(l).state.linkedAt}::timestamp`).catch(() => {});
    const ph = String(rt(l).state.phone || '').replace(/\D/g, '');
    if (ph && ph !== l.phone) await db.execute(sql`UPDATE wa_lines SET phone = ${ph}, updated_at = NOW() WHERE id = ${l.id}`).catch(() => {});
  }
}

function emit(l: WaLine): void {
  try {
    const io = (global as any).io;
    if (io) {
      io.to('wa:inbox').emit('wa:web:health', getWebHealth(l.id));   // الحدث القديم: الواجهة تقرأ الخطّ الأوّل منه
      io.to('wa:inbox').emit('wa:line:health', getWebHealth(l.id));
    }
  } catch { /* غير حرج */ }
}

/** إشعار الأدمن عند تغيّر الحالة فقط (لا عند كلّ فحص) */
async function notifyOnChange(l: WaLine): Promise<void> {
  const r = rt(l);
  const h = getWebHealth(l.id);
  const sig = `${h.linked}|${h.ready}|${h.restriction?.kind || ''}|${h.locked || ''}`;
  if (sig === r.lastSig) return;
  const first = r.lastSig === '';
  r.lastSig = sig;
  if (first) return;   // الإقلاع ليس تغيّراً
  const who = webLinesOrLegacy().length > 1 ? `رقم ${l.persona.name}` : 'رقم الأعمال';
  let title = '', body = '';
  if (h.restriction?.kind === 'tos_block') { title = `⛔ واتساب قيّد ${who}`; body = `الإرسال من ${who} مقفل حتّى يُراجع يدويّاً.`; }
  else if (h.restriction?.kind === 'reachout_timelock') { title = `⏸️ واتساب أوقف الرسائل الجماعيّة من ${who} مؤقّتاً`; body = `الردود مستمرّة، والجماعيّ موقوف حتّى ${h.restriction.expiresAt || 'إشعارٍ آخر'}.`; }
  else if (!h.linked) { title = `📵 ${who} غير مربوط`; body = 'اربط الرقم من مركز واتساب ← الخطوط ← ربط الجلسة.'; }
  else if (!h.ready) { title = `⚠️ جلسة ${who} لا تستجيب`; body = 'الرسائل تنتظر في الطابور، وتُعاد الجلسة تلقائيّاً.'; }
  else { title = `✅ ${who} يعمل`; body = 'عادت جلسة واتساب للعمل.'; }
  try {
    const { notifyAdmins } = await import('../whatsapp-inbox.service.js');
    await notifyAdmins(title, body, { url: '/admin/whatsapp?tab=health', tag: `wa-web-health${flagSuffix(l)}` });
  } catch { /* غير حاجب */ }
  // 🚨 حوادث الخطّ (ق٦): قيدٌ أو فكّ ربطٍ نهائيّ يُسجَّل فيعيد عدّاد «أيّام بلا حادثة»
  if (h.restriction?.kind || (!h.linked && /logout|unpaired|banned|tos/i.test(h.disconnectReason || ''))) {
    import('./stages.js').then(m => m.recordIncident(l.id, h.restriction?.kind || h.disconnectReason || 'unlinked')).catch(() => {});
  }
}

async function applyStatus(l: WaLine, status: string, extra: { phone?: string | null; pushName?: string | null } = {}): Promise<void> {
  // ⏳ يوم الربط المحفوظ أوّلاً: بعد إعادة تشغيل الخادم قد يصل «جاهز» من البوّابة قبل startLine،
  //    فيُعدّ الخطّ مربوطاً الآن ويُصفَّر تسخينه (لوتشيا 2026-12-14 00:15 بعد إعادة تشغيل الجهاز)
  await restoreLinkedAt(l);
  const state = rt(l).state;
  state.status = status || state.status;
  if (extra.phone !== undefined) state.phone = extra.phone;
  if (extra.pushName !== undefined) state.pushName = extra.pushName;
  state.linked = String(state.status).toLowerCase() === 'ready' && !!String(state.phone || '').replace(/\D/g, '');
  // يوم الربط يُضبط عند أوّل جاهزيّة بعد فكّ ربط — به يبدأ التسخين من الصفر لكلّ جهازٍ جديد
  if (state.linked && !state.linkedAt) state.linkedAt = new Date().toISOString();
}

/** حدثٌ وصل من بوّابة الخطّ (أيّ نوع) — دليل حياة */
export function noteWebEvent(event: string, lineId?: number | null): void {
  const l = lineOf(lineId); if (!l) return;
  const state = rt(l).state;
  state.lastEventAt = new Date().toISOString();
  state.lastEvent = event;
}

export async function onSessionEvent(event: string, d: any, lineId?: number | null): Promise<void> {
  const l = lineOf(lineId); if (!l) return;
  const r = rt(l), state = r.state;
  const gw = clientFor(l);
  switch (event) {
    case 'session.status':
      await applyStatus(l, String(d.status || ''));
      if (String(d.status).toLowerCase() === 'ready') void tick(l, true);
      break;
    case 'session.authenticated':
      await applyStatus(l, 'ready', { phone: String(d.phone || '').replace(/\D/g, '') || state.phone, pushName: d.pushName ?? state.pushName });
      // 🔢 سجلّ جهات الخطّ وحقبته للخطّ الأوّل وحده (الخطوط الجديدة بلا تاريخٍ قبلنا: دفؤها من wa_conv_lines)
      if (isHomeLine(l)) await import('./line-roster.js').then(m => m.ensureLineEpoch(state.phone)).catch(() => {});
      r.pollRetryAt = 0;   // بوّابةٌ أُعيد تشغيلها قد تكون صارت تعرف الأصوات — نسأل من جديد
      void ensureWebhook(l.id);
      void tick(l, true);
      // 📇 مزامنة سجلّ جهات الخطّ — إن لم تجرِ خلال ٢٤ ساعة فقط: المصادقة تتكرّر مع كلّ إعادة تشغيلٍ للبوّابة،
      //    وكانت كلّ مرّةٍ تقرأ ٢٠٠٠ محادثة وتسأل واتساب عن أرقامها دفعةً واحدة. المعروف مسبقاً لا يُسأل عنه.
      if (isHomeLine(l)) setTimeout(() => { import('./line-roster.js').then(m => m.syncLineContactsIfStale()).catch(() => {}); }, 20_000 + Math.random() * 40_000);
      break;
    case 'session.disconnected': {
      state.disconnectReason = String(d.reason || '');
      await applyStatus(l, 'disconnected');
      const terminal = /logout|unpaired|conflict|banned|tos/i.test(state.disconnectReason);
      if (terminal) {
        if (!channelSuspendedReason('web', l.id)) suspendSending(`${UNLINKED_PREFIX}: ${state.disconnectReason}`, 'web', l.id);
        // فكُّ ربطٍ نهائيّ ⟵ الجهاز التالي جديدٌ عند واتساب: يُصفَّر التسخين ليبدأ من أدنى سقف
        state.linkedAt = null;
      }
      // 🛑 واتساب فكّ الربط بنفسه (خروج/حظر) ⟵ نوقف الجلسة في البوّابة بدل إعادة الاتّصال وتوليد رموز ربطٍ بلا نهاية.
      //    الربط من جديد قرارٌ بشريّ: زرّ «ربط الجلسة» يشغّلها. «conflict» ليس فكّ ربط — لا يُوقف.
      if (/logout|unpaired|banned|tos/i.test(state.disconnectReason)) {
        console.warn(`🛑 WA web[${l.code}]: ${state.disconnectReason} — stopping the gateway session until a manual re-link`);
        void gw.stop().catch(() => {});
      }
      setWebReady(false, l.id);
      break;
    }
    case 'session.restriction':
      if (d.active === false) {
        state.restriction = null;
      } else {
        state.restriction = { kind: String(d.kind || ''), code: d.code, expiresAt: d.expiresAt || null };
        if (state.restriction.kind === 'tos_block' || state.restriction.kind === 'proxy_block') {
          suspendSending(`قيد واتساب على ${webLinesOrLegacy().length > 1 ? `رقم ${l.persona.name}` : 'رقم الأعمال'} (${state.restriction.kind}${d.code ? ` ${d.code}` : ''})`, 'web', l.id);
        }
      }
      break;
    case 'session.reconnect_loop':
      state.ready = false; setWebReady(false, l.id);
      break;
  }
  state.checkedAt = new Date().toISOString();
  await persist(l); emit(l); await notifyOnChange(l);
}

/** رابط ويبهوك الخطّ: الأوّل على الرابط كما كان، وغيره بـ?line=<code> */
export function webhookUrlFor(l: WaLine): string {
  const base = env.OPENWA_WEBHOOK_URL;
  if (!base || isHomeLine(l) || l.code === 'don') return base;
  return `${base}${base.includes('?') ? '&' : '?'}line=${encodeURIComponent(l.code)}`;
}

// ── الويبهوك: يُسجَّل بالرابط (upsert) — آمن للتكرار ────
export async function ensureWebhook(lineId?: number | null): Promise<void> {
  const l = lineOf(lineId); if (!l) return;
  const r = rt(l), state = r.state;
  const secret = webhookSecretOf(l);
  const url = webhookUrlFor(l);
  if (!webConfigured(l.id) || !secret || !url) return;
  const gw = clientFor(l);
  try {
    const list = await gw.listWebhooks();
    // الإنشاء لا يقبل `active` (whitelist صارم ⟵ 400)؛ التحديث يقبله
    // 📊 نطلب أصوات الاستفتاء أيضاً. بوّابةٌ لا تعرف الحدث ترفض الطلب كلّه (400)، فنعيده بدونه
    //    ونبقى على القوائم المرقّمة — لا استفتاء بلا أصواتٍ ترجع (خطّة التوحيد م١ج).
    const hit = list.find((w: any) => w?.url === url);
    const withPoll = !(Date.now() < r.pollRetryAt);
    const send = async (events: string[]) => {
      const body = { url, events, secret, retryCount: 5 };
      if (!hit) return gw.createWebhook(body);
      const same = Array.isArray(hit.events) && events.every(e => hit.events.includes(e)) && hit.active !== false && (hit.retryCount ?? 5) === 5;
      if (!same) return gw.updateWebhook(String(hit.id), { ...body, active: true });
    };
    if (withPoll) {
      try { await send([...WEBHOOK_EVENTS, POLL_EVENT]); state.pollVotes = true; }
      catch (e: any) {
        if (Number(e?.status) !== 400) throw e;
        console.warn(`⚠️ WA web[${l.code}]: البوّابة لا تعرف poll.vote — الخيارات تبقى أرقاماً:`, e?.message);
        state.pollVotes = false; r.pollRetryAt = Date.now() + 3600e3;
        await send(WEBHOOK_EVENTS);
      }
    } else { state.pollVotes = false; await send(WEBHOOK_EVENTS); }
    state.webhook = { ok: true, at: new Date().toISOString() };
  } catch (e: any) {
    state.webhook = { ok: false, error: String(e?.message || e), at: new Date().toISOString() };
    console.warn(`⚠️ WA web[${l.code}] ensureWebhook:`, e?.message);
  }
}

// ── الحارس: حالة الجلسة كلّ دقيقتين، والفحص الحقيقيّ كلّ ٨–١٣ دقيقة ────────
async function tick(l: WaLine, forceProbe = false): Promise<void> {
  if (!webConfigured(l.id)) return;
  const r = rt(l), state = r.state;
  const gw = clientFor(l);
  let engineLoaded: boolean | undefined;
  try {
    const s = await gw.session();
    engineLoaded = typeof s?.engineLoaded === 'boolean' ? s.engineLoaded : undefined;
    await applyStatus(l, String(s?.status || ''), {
      phone: String(s?.phone || '').replace(/\D/g, '') || null,
      pushName: s?.pushName ?? null,
    });
    if (s?.restriction) state.restriction = { kind: String(s.restriction.kind || ''), code: s.restriction.code, expiresAt: s.restriction.expiresAt || null };
  } catch {
    state.status = 'unreachable';
    state.linked = false;
  }

  if (state.linked && state.phone) {
    if (forceProbe || Date.now() >= r.nextProbeAt) {
      const ok = await gw.probe(state.phone);
      state.lastProbeAt = new Date().toISOString();
      state.lastProbeOk = ok;
      state.probeFailStreak = ok ? 0 : state.probeFailStreak + 1;
      r.nextProbeAt = Date.now() + (ok ? jitter(8, 13) : jitter(2, 4));
    }
  } else {
    state.probeFailStreak = 0;
    r.nextProbeAt = 0;
  }
  state.ready = state.linked && state.lastProbeOk !== false;
  setWebReady(state.ready, l.id);

  // رفع قفل «غير مربوط» تلقائيّاً متى عادت الجلسة سليمة — لا يُمسّ قفل القيود
  const lock = channelSuspendedReason('web', l.id);
  if (state.ready && lock && lock.startsWith(UNLINKED_PREFIX)) await resumeSending('web', l.id);

  // جلسة «جاهزة» لا تستجيب مرّتين متتاليتين (الثانية بعد ٢–٤ دقائق) ⟵ إعادة تشغيل (مرّة كلّ ٣٠ دقيقة على الأكثر)
  if (state.probeFailStreak >= 2 && Date.now() - r.lastRestartAt > 30 * 60e3) {
    r.lastRestartAt = Date.now();
    r.lastReviveAt = Date.now();   // لا يسابق الإحياءُ تشغيلَ إعادةٍ جارية (محاولاتها تمتدّ حتّى ~٥٠ ثانية)
    console.warn(`🔁 WA web[${l.code}] session wedged — restarting`);
    void gw.restart().catch(e => console.warn(`⚠️ WA web[${l.code}] restart: start failed after 3 tries —`, e?.message || e));
  }

  // 🩹 مُطفأةٌ وهي مربوطة (إعادة تشغيلٍ فشل نصفها الثاني، أو أيّ إيقافٍ لم يتبعه تشغيل) ⟵ نشغّلها، مرّةً كلّ ٥ دقائق
  if (needsRevive({
    status: state.status, engineLoaded, linkedAt: state.linkedAt, disconnectReason: state.disconnectReason,
    locked: channelSuspendedReason('web', l.id), msSinceRevive: Date.now() - r.lastReviveAt,
  })) {
    r.lastReviveAt = Date.now();
    console.warn(`🩹 WA web[${l.code}] session is stopped while still linked (${state.status}) — starting it`);
    void gw.start().catch(e => console.warn(`⚠️ WA web[${l.code}] revive start failed —`, e?.message || e));
  }
  state.checkedAt = new Date().toISOString();
  await persist(l); emit(l); await notifyOnChange(l);
}

export async function checkWebNow(lineId?: number | null): Promise<WebHealth> {
  const l = lineOf(lineId);
  if (l) await tick(l, true);
  return getWebHealth(l?.id);
}

/** يوم الربط يُستعاد من آخر حالةٍ محفوظة فلا يُصفَّر التسخين عند كلّ نشرٍ أو إعادة تشغيل.
 *  مرّةً لكلّ عمليّة، وتنتظرها applyStatus: حدث «جاهز» يصل قبل startLine كان يضبط اليوم «الآن» ثمّ يحفظه فوق المحفوظ. */
function restoreLinkedAt(l: WaLine): Promise<void> {
  const r = rt(l);
  if (!r.restoring) {
    const db = getDB();
    if (!db) return Promise.resolve();   // القاعدة لم تتّصل بعد — المحاولة التالية تعيد السؤال
    r.restoring = (async () => {
      try {
        const q: any = await db.execute(sql`SELECT value->>'linkedAt' AS at FROM wa_runtime_flags WHERE key = ${`web_session${flagSuffix(l)}`} LIMIT 1`);
        const at = (q?.rows ?? q ?? [])[0]?.at;
        if (at && !r.state.linkedAt) r.state.linkedAt = String(at);
      } catch { /* الجدول قد لا يكون جاهزاً */ }
    })();
  }
  return r.restoring;
}

/** يبدأ مراقبة خطٍّ (مرّةً واحدة): يستعيد يوم ربطه، ويسجّل ويبهوكه، ويفحصه */
async function startLine(l: WaLine): Promise<void> {
  const r = rt(l);
  if (r.started || !webConfigured(l.id)) return;
  r.started = true;
  await restoreLinkedAt(l);
  setWebLinkedAt(r.state.linkedAt, l.id);
  await ensureWebhook(l.id);
  await tick(l, true).catch(() => {});
  console.log(`📱 WA web[${l.code}] session monitor started (${r.state.status}${r.state.phone ? ` · ${r.state.phone}` : ''})`);
}

export async function startWebHealth(): Promise<void> {
  if (timer || !webConfigured()) return;
  for (const l of webLinesOrLegacy()) await startLine(l).catch(() => {});
  timer = setInterval(() => {
    // خطٌّ أُضيف من الإدارة يبدأ هنا بلا إعادة تشغيل
    for (const l of webLinesOrLegacy()) {
      const r = rt(l);
      if (!r.started) { void startLine(l).catch(() => {}); continue; }
      void tick(l).catch(() => {});
      // 📊 أصواتٌ لم تُقبل بعد ⟵ نعيد السؤال بعد مهلة الساعة (بوّابةٌ رُقّيت دون حدث مصادقة)
      if (!r.state.webhook?.ok || (!r.state.pollVotes && Date.now() >= r.pollRetryAt)) void ensureWebhook(l.id);
    }
  }, 2 * 60e3);
  timer.unref?.();
}

/** الخطّ الذي يتكلّم برقمٍ ما (رقم الهاتف من حالة الجلسة) — لمعرفة صدى رسائلنا بين الخطوط */
export function lineIdByPhone(phoneDigits: string): number | null {
  const p = String(phoneDigits || '').replace(/\D/g, '');
  if (!p) return null;
  for (const l of webLinesOrLegacy()) {
    const s = rt(l).state;
    if ((s.phone && s.phone === p) || (l.phone && l.phone === p)) return l.id;
  }
  return null;
}
