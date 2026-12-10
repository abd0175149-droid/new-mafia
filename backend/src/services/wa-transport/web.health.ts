// ══════════════════════════════════════════════════════
// 🩺 صحّة جلسة رقم الأعمال — الحالة، الحارس، الويبهوك، الإنذار
// ══════════════════════════════════════════════════════
// درسان من WB web: «ready» قد تكون جلسةً متجمّدة ⇒ فحصٌ حقيقيّ (contacts/check على رقمنا)؛
// والإنذار عبر FCM لا واتساب، لأنّ تنبيه واتساب يموت مع العطل نفسه.
// 🛡️ 2026-12-05: الفحص الحقيقيّ يسأل خوادم واتساب — كان كلّ دقيقتين بالضبط (٧٢٠ مرّة يوميّاً بإيقاع آلةٍ صريح).
//    صار كلّ ٨–١٣ دقيقة بتوقيتٍ عشوائيّ، ويُعاد بعد ٢–٤ دقائق إن فشل. حالة الجلسة المحلّيّة تبقى كلّ دقيقتين.
//
// الأقفال (sending_suspended:web):
//   • الجلسة غير مربوطة (LOGOUT/UNPAIRED/إعادة ربط)  ⟵ يُرفع تلقائيّاً متى عادت جاهزة وفحصها سليم
//   • قيد tos_block من واتساب                         ⟵ يدويّ حصراً (قرارٌ بشريّ كقيود ميتا)
//   • reachout_timelock                               ⟵ يوقف الجماعيّ وحده حتّى expiresAt (لا قفل)

import { sql } from 'drizzle-orm';
import { getDB } from '../../config/db.js';
import { env } from '../../config/env.js';
import * as gw from './openwa.client.js';
import { webConfigured, setWebReady, setWebLinkedAt } from './router.js';
import { suspendSending, resumeSending, channelSuspendedReason } from './locks.js';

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
}

const state: WebHealth = {
  configured: false, status: 'unknown', phone: null, pushName: null, linked: false, ready: false,
  lastProbeAt: null, lastProbeOk: null, probeFailStreak: 0, lastEventAt: null, lastEvent: null,
  disconnectReason: null, restriction: null, webhook: null, pollVotes: false, locked: null, linkedAt: null, checkedAt: new Date().toISOString(),
};

/** هل تصلنا أصوات الاستفتاء؟ بلاها لا يُرسل استفتاءٌ أبداً — يبقى العميل على الأرقام */
export function pollVotesReady(): boolean { return state.pollVotes && !!state.webhook?.ok; }
const POLL_EVENT = 'poll.vote';
let pollRetryAt = 0;

/** أيّام منذ ربط الرقم الحاليّ (٠ في يوم الربط). ∞ إن لم يكن مربوطاً بعد — فالتسخين يمنع الإرسال */
export function webSessionAgeDays(): number {
  if (!state.linkedAt) return state.linked ? 0 : Infinity;
  return Math.floor((Date.now() - new Date(state.linkedAt).getTime()) / 86400e3);
}
let timer: NodeJS.Timeout | null = null;
let lastRestartAt = 0;
let lastSig = '';
let nextProbeAt = 0;
const jitter = (minMin: number, maxMin: number) => (minMin + Math.random() * (maxMin - minMin)) * 60e3;

export function getWebHealth(): WebHealth {
  return { ...state, configured: webConfigured(), locked: channelSuspendedReason('web') };
}

/** الجماعيّ موقوفٌ مؤقّتاً بقيد reachout_timelock؟ */
export function bulkPausedUntil(): number {
  const r = state.restriction;
  if (!r || r.kind !== 'reachout_timelock') return 0;
  const t = r.expiresAt ? new Date(r.expiresAt).getTime() : Date.now() + 3600e3;
  return t > Date.now() ? t : 0;
}

async function persist(): Promise<void> {
  setWebLinkedAt(state.linkedAt);   // أيّام «الردود فقط» بعد الربط تُحسب منه (الموجِّه)
  const db = getDB(); if (!db) return;
  await db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at) VALUES ('web_session', ${JSON.stringify(getWebHealth())}::jsonb, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`).catch(() => {});
}

function emit(): void {
  try { const io = (global as any).io; if (io) io.to('wa:inbox').emit('wa:web:health', getWebHealth()); } catch { /* غير حرج */ }
}

/** إشعار الأدمن عند تغيّر الحالة فقط (لا عند كلّ فحص) */
async function notifyOnChange(): Promise<void> {
  const h = getWebHealth();
  const sig = `${h.linked}|${h.ready}|${h.restriction?.kind || ''}|${h.locked || ''}`;
  if (sig === lastSig) return;
  const first = lastSig === '';
  lastSig = sig;
  if (first) return;   // الإقلاع ليس تغيّراً
  let title = '', body = '';
  if (h.restriction?.kind === 'tos_block') { title = '⛔ واتساب قيّد رقم الأعمال'; body = 'الإرسال من رقم الأعمال مقفل حتّى يُراجع يدويّاً.'; }
  else if (h.restriction?.kind === 'reachout_timelock') { title = '⏸️ واتساب أوقف الرسائل الجماعيّة مؤقّتاً'; body = `الردود مستمرّة، والجماعيّ موقوف حتّى ${h.restriction.expiresAt || 'إشعارٍ آخر'}.`; }
  else if (!h.linked) { title = '📵 رقم الأعمال غير مربوط'; body = 'اربط الرقم من مركز واتساب ← الصحّة ← ربط الجلسة.'; }
  else if (!h.ready) { title = '⚠️ جلسة رقم الأعمال لا تستجيب'; body = 'الرسائل تنتظر في الطابور، وتُعاد الجلسة تلقائيّاً.'; }
  else { title = '✅ رقم الأعمال يعمل'; body = 'عادت جلسة واتساب للعمل.'; }
  try {
    const { notifyAdmins } = await import('../whatsapp-inbox.service.js');
    await notifyAdmins(title, body, { url: '/admin/whatsapp?tab=health', tag: 'wa-web-health' });
  } catch { /* غير حاجب */ }
}

async function applyStatus(status: string, extra: { phone?: string | null; pushName?: string | null } = {}): Promise<void> {
  state.status = status || state.status;
  if (extra.phone !== undefined) state.phone = extra.phone;
  if (extra.pushName !== undefined) state.pushName = extra.pushName;
  state.linked = String(state.status).toLowerCase() === 'ready' && !!String(state.phone || '').replace(/\D/g, '');
  // يوم الربط يُضبط عند أوّل جاهزيّة بعد فكّ ربط — به يبدأ التسخين من الصفر لكلّ جهازٍ جديد
  if (state.linked && !state.linkedAt) state.linkedAt = new Date().toISOString();
}

/** حدثٌ وصل من البوّابة (أيّ نوع) — دليل حياة */
export function noteWebEvent(event: string): void {
  state.lastEventAt = new Date().toISOString();
  state.lastEvent = event;
}

export async function onSessionEvent(event: string, d: any): Promise<void> {
  switch (event) {
    case 'session.status':
      await applyStatus(String(d.status || ''));
      if (String(d.status).toLowerCase() === 'ready') void tick(true);
      break;
    case 'session.authenticated':
      await applyStatus('ready', { phone: String(d.phone || '').replace(/\D/g, '') || state.phone, pushName: d.pushName ?? state.pushName });
      // 🔢 رقمٌ غير رقم الخطّ المسجَّل ⟵ حقبةٌ جديدة: محادثات الرقم السابق تصير باردة (2026-12-11)
      await import('./line-roster.js').then(m => m.ensureLineEpoch(state.phone)).catch(() => {});
      pollRetryAt = 0;   // بوّابةٌ أُعيد تشغيلها قد تكون صارت تعرف الأصوات — نسأل من جديد
      void ensureWebhook();
      void tick(true);
      // 📇 مزامنة سجلّ جهات الخطّ — إن لم تجرِ خلال ٢٤ ساعة فقط: المصادقة تتكرّر مع كلّ إعادة تشغيلٍ للبوّابة،
      //    وكانت كلّ مرّةٍ تقرأ ٢٠٠٠ محادثة وتسأل واتساب عن أرقامها دفعةً واحدة. المعروف مسبقاً لا يُسأل عنه.
      setTimeout(() => { import('./line-roster.js').then(m => m.syncLineContactsIfStale()).catch(() => {}); }, 20_000 + Math.random() * 40_000);
      break;
    case 'session.disconnected': {
      state.disconnectReason = String(d.reason || '');
      await applyStatus('disconnected');
      const terminal = /logout|unpaired|conflict|banned|tos/i.test(state.disconnectReason);
      if (terminal) {
        if (!channelSuspendedReason('web')) suspendSending(`${UNLINKED_PREFIX}: ${state.disconnectReason}`, 'web');
        // فكُّ ربطٍ نهائيّ ⟵ الجهاز التالي جديدٌ عند واتساب: يُصفَّر التسخين ليبدأ من أدنى سقف
        state.linkedAt = null;
      }
      // 🛑 واتساب فكّ الربط بنفسه (خروج/حظر) ⟵ نوقف الجلسة في البوّابة بدل إعادة الاتّصال وتوليد رموز ربطٍ بلا نهاية.
      //    الربط من جديد قرارٌ بشريّ: زرّ «ربط الجلسة» يشغّلها (POST /channels/web/pair). «conflict» ليس فكّ ربط — لا يُوقف.
      if (/logout|unpaired|banned|tos/i.test(state.disconnectReason)) {
        console.warn(`🛑 WA web: ${state.disconnectReason} — stopping the gateway session until a manual re-link`);
        void gw.stop().catch(() => {});
      }
      setWebReady(false);
      break;
    }
    case 'session.restriction':
      if (d.active === false) {
        state.restriction = null;
      } else {
        state.restriction = { kind: String(d.kind || ''), code: d.code, expiresAt: d.expiresAt || null };
        if (state.restriction.kind === 'tos_block' || state.restriction.kind === 'proxy_block') {
          suspendSending(`قيد واتساب على رقم الأعمال (${state.restriction.kind}${d.code ? ` ${d.code}` : ''})`, 'web');
        }
      }
      break;
    case 'session.reconnect_loop':
      state.ready = false; setWebReady(false);
      break;
  }
  state.checkedAt = new Date().toISOString();
  await persist(); emit(); await notifyOnChange();
}

// ── الويبهوك: يُسجَّل بالرابط (upsert) — آمن للتكرار ────
export async function ensureWebhook(): Promise<void> {
  if (!webConfigured() || !env.OPENWA_WEBHOOK_SECRET) return;
  try {
    const list = await gw.listWebhooks();
    // الإنشاء لا يقبل `active` (whitelist صارم ⟵ 400)؛ التحديث يقبله
    // 📊 نطلب أصوات الاستفتاء أيضاً. بوّابةٌ لا تعرف الحدث ترفض الطلب كلّه (400)، فنعيده بدونه
    //    ونبقى على القوائم المرقّمة — لا استفتاء بلا أصواتٍ ترجع (خطّة التوحيد م١ج).
    const hit = list.find((w: any) => w?.url === env.OPENWA_WEBHOOK_URL);
    const withPoll = !(Date.now() < pollRetryAt);
    const send = async (events: string[]) => {
      const body = { url: env.OPENWA_WEBHOOK_URL, events, secret: env.OPENWA_WEBHOOK_SECRET, retryCount: 5 };
      if (!hit) return gw.createWebhook(body);
      const same = Array.isArray(hit.events) && events.every(e => hit.events.includes(e)) && hit.active !== false && (hit.retryCount ?? 5) === 5;
      if (!same) return gw.updateWebhook(String(hit.id), { ...body, active: true });
    };
    if (withPoll) {
      try { await send([...WEBHOOK_EVENTS, POLL_EVENT]); state.pollVotes = true; }
      catch (e: any) {
        if (Number(e?.status) !== 400) throw e;
        console.warn('⚠️ WA web: البوّابة لا تعرف poll.vote — الخيارات تبقى أرقاماً:', e?.message);
        state.pollVotes = false; pollRetryAt = Date.now() + 3600e3;
        await send(WEBHOOK_EVENTS);
      }
    } else { state.pollVotes = false; await send(WEBHOOK_EVENTS); }
    state.webhook = { ok: true, at: new Date().toISOString() };
  } catch (e: any) {
    state.webhook = { ok: false, error: String(e?.message || e), at: new Date().toISOString() };
    console.warn('⚠️ WA web ensureWebhook:', e?.message);
  }
}

// ── الحارس: حالة الجلسة كلّ دقيقتين، والفحص الحقيقيّ كلّ ٨–١٣ دقيقة ────────
async function tick(forceProbe = false): Promise<void> {
  if (!webConfigured()) return;
  try {
    const s = await gw.session();
    await applyStatus(String(s?.status || ''), {
      phone: String(s?.phone || '').replace(/\D/g, '') || null,
      pushName: s?.pushName ?? null,
    });
    if (s?.restriction) state.restriction = { kind: String(s.restriction.kind || ''), code: s.restriction.code, expiresAt: s.restriction.expiresAt || null };
  } catch (e: any) {
    state.status = 'unreachable';
    state.linked = false;
  }

  if (state.linked && state.phone) {
    if (forceProbe || Date.now() >= nextProbeAt) {
      const ok = await gw.probe(state.phone);
      state.lastProbeAt = new Date().toISOString();
      state.lastProbeOk = ok;
      state.probeFailStreak = ok ? 0 : state.probeFailStreak + 1;
      nextProbeAt = Date.now() + (ok ? jitter(8, 13) : jitter(2, 4));
    }
  } else {
    state.probeFailStreak = 0;
    nextProbeAt = 0;
  }
  state.ready = state.linked && state.lastProbeOk !== false;
  setWebReady(state.ready);

  // رفع قفل «غير مربوط» تلقائيّاً متى عادت الجلسة سليمة — لا يُمسّ قفل القيود
  const lock = channelSuspendedReason('web');
  if (state.ready && lock && lock.startsWith(UNLINKED_PREFIX)) await resumeSending('web');

  // جلسة «جاهزة» لا تستجيب مرّتين متتاليتين (الثانية بعد ٢–٤ دقائق) ⟵ إعادة تشغيل (مرّة كلّ ٣٠ دقيقة على الأكثر)
  if (state.probeFailStreak >= 2 && Date.now() - lastRestartAt > 30 * 60e3) {
    lastRestartAt = Date.now();
    console.warn('🔁 WA web session wedged — restarting');
    void gw.restart().catch(() => {});
  }
  state.checkedAt = new Date().toISOString();
  await persist(); emit(); await notifyOnChange();
}

export async function checkWebNow(): Promise<WebHealth> {
  await tick(true);
  return getWebHealth();
}

export async function startWebHealth(): Promise<void> {
  if (timer || !webConfigured()) return;
  // يوم الربط يُستعاد من آخر حالةٍ محفوظة فلا يُصفَّر التسخين عند كلّ نشر
  try {
    const db = getDB();
    if (db) {
      const r: any = await db.execute(sql`SELECT value->>'linkedAt' AS at FROM wa_runtime_flags WHERE key = 'web_session' LIMIT 1`);
      const at = (r?.rows ?? r ?? [])[0]?.at;
      if (at) state.linkedAt = String(at);
    }
  } catch { /* الجدول قد لا يكون جاهزاً */ }
  setWebLinkedAt(state.linkedAt);
  await ensureWebhook();
  await tick(true).catch(() => {});
  timer = setInterval(() => {
    void tick().catch(() => {});
    // 📊 أصواتٌ لم تُقبل بعد ⟵ نعيد السؤال بعد مهلة الساعة (بوّابةٌ رُقّيت دون حدث مصادقة)
    if (!state.webhook?.ok || (!state.pollVotes && Date.now() >= pollRetryAt)) void ensureWebhook();
  }, 2 * 60e3);
  timer.unref?.();
  console.log(`📱 WA web session monitor started (${state.status}${state.phone ? ` · ${state.phone}` : ''})`);
}
