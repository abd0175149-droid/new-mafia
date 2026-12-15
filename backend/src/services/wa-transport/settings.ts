// ══════════════════════════════════════════════════════
// ⚙️ إعدادات القنوات — wa_runtime_flags.transport
// ══════════════════════════════════════════════════════
// تُقرأ متزامنةً من ذاكرةٍ مخبّأة (الموجِّه يُستدعى في كلّ إرسال)، وتُنعَّش من القاعدة
// كلّ ٣٠ ثانية وعند كلّ حفظ. الافتراضيّ cloud_only: النشر الأوّل لا يغيّر سلوكاً.

import { sql } from 'drizzle-orm';
import { getDB } from '../../config/db.js';
import { DEFAULT_TRANSPORT_SETTINGS, TRANSPORT_MODES, LINE_FILTERS, type TransportSettings } from './types.js';

let cached: TransportSettings = structuredClone(DEFAULT_TRANSPORT_SETTINGS);
let timer: NodeJS.Timeout | null = null;

const num = (v: any, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};
const hhmm = (v: any, d: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : d);

/** يدمج قيمةً محفوظة (قد تكون جزئيّة أو قديمة) مع الافتراضيّ ويضبط الحدود */
export function normalizeSettings(raw: any): TransportSettings {
  const d = DEFAULT_TRANSPORT_SETTINGS;
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    mode: TRANSPORT_MODES.includes(r.mode) ? r.mode : d.mode,
    failover: {
      reply: typeof r.failover?.reply === 'boolean' ? r.failover.reply : d.failover.reply,
      timely: typeof r.failover?.timely === 'boolean' ? r.failover.timely : d.failover.timely,
      bulk: typeof r.failover?.bulk === 'boolean' ? r.failover.bulk : d.failover.bulk,
      // الفواتير تصل دائماً: البديل مفعّل ولا يُطفأ من الإعدادات (قرار المالك 2026-10-30)
      invoice: true,
    },
    webBot: typeof r.webBot === 'boolean' ? r.webBot : d.webBot,
    webBotKnown: typeof r.webBotKnown === 'boolean' ? r.webBotKnown : d.webBotKnown,
    bulk: {
      dailyCap: num(r.bulk?.dailyCap, d.bulk.dailyCap, 0, 5000),
      hourlyCap: num(r.bulk?.hourlyCap, d.bulk.hourlyCap, 1, 1000),
      gapMinSec: num(r.bulk?.gapMinSec, d.bulk.gapMinSec, 1, 1200),
      gapMaxSec: Math.max(num(r.bulk?.gapMinSec, d.bulk.gapMinSec, 1, 1200), num(r.bulk?.gapMaxSec, d.bulk.gapMaxSec, 1, 1800)),
      from: hhmm(r.bulk?.from, d.bulk.from),
      to: hhmm(r.bulk?.to, d.bulk.to),
    },
    timely: {
      gapMinSec: num(r.timely?.gapMinSec, d.timely.gapMinSec, 0, 120),
      gapMaxSec: Math.max(num(r.timely?.gapMinSec, d.timely.gapMinSec, 0, 120), num(r.timely?.gapMaxSec, d.timely.gapMaxSec, 0, 300)),
      serviceDailyCap: num(r.timely?.serviceDailyCap, d.timely.serviceDailyCap, 0, 5000),
      confirmDailyCap: num(r.timely?.confirmDailyCap, d.timely.confirmDailyCap, 0, 5000),
    },
    cold: {
      dailyCap: num(r.cold?.dailyCap, d.cold.dailyCap, 0, 2000),
      gapMinSec: num(r.cold?.gapMinSec, d.cold.gapMinSec, 10, 1800),
      gapMaxSec: Math.max(num(r.cold?.gapMinSec, d.cold.gapMinSec, 10, 1800), num(r.cold?.gapMaxSec, d.cold.gapMaxSec, 10, 3600)),
    },
    warmup: {
      enabled: typeof r.warmup?.enabled === 'boolean' ? r.warmup.enabled : d.warmup.enabled,
      schedule: Array.isArray(r.warmup?.schedule) && r.warmup.schedule.length ? r.warmup.schedule.map((x: any) => num(x, 50, 1, 5000)).slice(0, 60) : d.warmup.schedule,
      coldSchedule: Array.isArray(r.warmup?.coldSchedule) && r.warmup.coldSchedule.length ? r.warmup.coldSchedule.map((x: any) => num(x, 20, 0, 2000)).slice(0, 60) : d.warmup.coldSchedule,
      warmExempt: typeof r.warmup?.warmExempt === 'boolean' ? r.warmup.warmExempt : d.warmup.warmExempt,
    },
    longPause: {
      everyN: num(r.longPause?.everyN, d.longPause.everyN, 0, 1000),
      seconds: num(r.longPause?.seconds, d.longPause.seconds, 0, 3600),
    },
    cloudRedirect: {
      enabled: typeof r.cloudRedirect?.enabled === 'boolean' ? r.cloudRedirect.enabled : d.cloudRedirect.enabled,
      businessNumber: String(r.cloudRedirect?.businessNumber ?? d.cloudRedirect.businessNumber).replace(/[^\d+ ]/g, '').slice(0, 20),
      oncePerDay: typeof r.cloudRedirect?.oncePerDay === 'boolean' ? r.cloudRedirect.oncePerDay : d.cloudRedirect.oncePerDay,
      // رابط واتساب فقط (wa.me/message/… أو wa.me/<رقم>) — غيره يُفرَّغ فيعود الزرّ إلى الرقم
      chatLink: (() => { const v = String(r.cloudRedirect?.chatLink ?? d.cloudRedirect.chatLink).trim();
        return /^https:\/\/wa\.me\/(message\/[A-Za-z0-9]{6,40}|\d{9,15})$/.test(v) ? v : ''; })(),
    },
    outreach: {
      direct: typeof r.outreach?.direct === 'boolean' ? r.outreach.direct : d.outreach.direct,
      cohortFreqDays: num(r.outreach?.cohortFreqDays, d.outreach.cohortFreqDays, 0, 60),
    },
    followupMaxAgeHours: num(r.followupMaxAgeHours, d.followupMaxAgeHours, 1, 24 * 30),
    lineDefault: LINE_FILTERS.includes(r.lineDefault) ? r.lineDefault : d.lineDefault,
    menus: r.menus === 'numbers' ? 'numbers' : r.menus === 'poll' ? 'poll' : d.menus,
    guard: {
      webBulk: typeof r.guard?.webBulk === 'boolean' ? r.guard.webBulk : d.guard.webBulk,
      serviceFrom: hhmm(r.guard?.serviceFrom, d.guard.serviceFrom),
      serviceTo: hhmm(r.guard?.serviceTo, d.guard.serviceTo),
      replyOnlyDays: num(r.guard?.replyOnlyDays, d.guard.replyOnlyDays, 0, 30),
      bulkLines: Object.fromEntries(Object.entries(r.guard?.bulkLines && typeof r.guard.bulkLines === 'object' ? r.guard.bulkLines : {})
        .filter(([k, v]) => /^[a-z0-9_-]{1,24}$/.test(k) && typeof v === 'boolean')) as Record<string, boolean>,
      // 🔓 رقمٌ بلا قيود المراحل ⟵ سقف بثّه اليوميّ (٠ أو غير رقم = يعود إلى مراحله)
      stageFree: Object.fromEntries(Object.entries(r.guard?.stageFree && typeof r.guard.stageFree === 'object' ? r.guard.stageFree : {})
        .filter(([k, v]) => /^[a-z0-9_-]{1,24}$/.test(k) && Number(v) >= 1)
        .map(([k, v]) => [k, num(v, 100, 1, 5000)])) as Record<string, number>,
    },
    family: {
      transition: ['auto', 'on', 'off'].includes(r.family?.transition) ? r.family.transition : d.family.transition,
      transitionPct: num(r.family?.transitionPct, d.family.transitionPct, 1, 100),
      transitionEndedAt: r.family?.transitionEndedAt && Number.isFinite(Date.parse(r.family.transitionEndedAt)) ? String(r.family.transitionEndedAt) : null,
      push: typeof r.family?.push === 'boolean' ? r.family.push : d.family.push,
      announce: typeof r.family?.announce === 'boolean' ? r.family.announce : d.family.announce,
      salvoIntro: typeof r.family?.salvoIntro === 'boolean' ? r.family.salvoIntro : d.family.salvoIntro,
      confirmFooter: typeof r.family?.confirmFooter === 'boolean' ? r.family.confirmFooter : d.family.confirmFooter,
      cold: {
        enabled: typeof r.family?.cold?.enabled === 'boolean' ? r.family.cold.enabled : d.family.cold.enabled,
        base: num(r.family?.cold?.base, d.family.cold.base, 0, 50),
        max: Math.max(num(r.family?.cold?.base, d.family.cold.base, 0, 50), num(r.family?.cold?.max, d.family.cold.max, 0, 50)),
        perPersonDays: num(r.family?.cold?.perPersonDays, d.family.cold.perPersonDays, 1, 365),
        cleanDays: num(r.family?.cold?.cleanDays, d.family.cold.cleanDays, 0, 365),
      },
      reward: {
        enabled: typeof r.family?.reward?.enabled === 'boolean' ? r.family.reward.enabled : d.family.reward.enabled,
        chips: num(r.family?.reward?.chips, d.family.reward.chips, 0, 1000),
      },
    },
  };
}

/** 🔓 رقمٌ رُفعت عنه قيود المراحل (العيلة وحدها): سقف بثّه اليوميّ، أو null = على مراحله */
export function stageFreeCap(code?: string | null): number | null {
  if (!code || cached.mode !== 'family') return null;
  const v = cached.guard.stageFree?.[code];
  return typeof v === 'number' && v >= 1 ? v : null;
}

/** القيمة الحاليّة (متزامنة، من الذاكرة) */
export function transportSettings(): TransportSettings {
  return cached;
}

export async function loadTransportSettings(): Promise<TransportSettings> {
  try {
    const db = getDB();
    if (!db) return cached;
    const r: any = await db.execute(sql`SELECT value FROM wa_runtime_flags WHERE key = 'transport' LIMIT 1`);
    const v = (r?.rows ?? r ?? [])[0]?.value;
    cached = normalizeSettings(v);
  } catch { /* الجدول قد لا يكون موجوداً بعد — نبقى على المخبّأ */ }
  return cached;
}

export async function saveTransportSettings(patch: Partial<TransportSettings>): Promise<TransportSettings> {
  const db = getDB();
  if (!db) throw new Error('DB unavailable');
  const merged = normalizeSettings({
    ...cached, ...patch,
    failover: { ...cached.failover, ...(patch.failover || {}) },
    bulk: { ...cached.bulk, ...(patch.bulk || {}) },
    timely: { ...cached.timely, ...(patch.timely || {}) },
    cold: { ...cached.cold, ...(patch.cold || {}) },
    warmup: { ...cached.warmup, ...(patch.warmup || {}) },
    longPause: { ...cached.longPause, ...(patch.longPause || {}) },
    cloudRedirect: { ...cached.cloudRedirect, ...(patch.cloudRedirect || {}) },
    outreach: { ...cached.outreach, ...(patch.outreach || {}) },
    guard: { ...cached.guard, ...(patch.guard || {}), bulkLines: { ...(cached.guard.bulkLines || {}), ...((patch.guard as any)?.bulkLines || {}) },
      stageFree: { ...(cached.guard.stageFree || {}), ...((patch.guard as any)?.stageFree || {}) } },
    family: {
      ...cached.family, ...(patch.family || {}),
      cold: { ...cached.family.cold, ...((patch.family as any)?.cold || {}) },
      reward: { ...cached.family.reward, ...((patch.family as any)?.reward || {}) },
    },
  });
  await db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at) VALUES ('transport', ${JSON.stringify(merged)}::jsonb, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`);
  cached = merged;
  return cached;
}

export function startTransportSettingsRefresh(): void {
  if (timer) return;
  void loadTransportSettings();
  timer = setInterval(() => { void loadTransportSettings(); }, 30_000);
  timer.unref?.();
}

/** للاختبارات وحدها */
export function __setTransportSettingsForTest(s: Partial<TransportSettings>): void {
  cached = normalizeSettings({ ...DEFAULT_TRANSPORT_SETTINGS, ...s });
}
