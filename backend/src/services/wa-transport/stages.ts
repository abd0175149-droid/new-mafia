// ══════════════════════════════════════════════════════
// 🌱 مراحل تسخين الخطوط، والحوادث، وتبديل الأساسيّ، ونهاية فترة الانتقال — العيلة ق٦ وق١٠
// ══════════════════════════════════════════════════════
// كلّ رقمٍ يكبر بمراحل (المحاكي، قرار المالك 2026-12-11)، ويُحسب كلّ ١٠ دقائق من القاعدة:
//   ٠ الحضانة : أوّل الأيّام — الردود فقط
//   ١ الخدمة  : عمر ≥٤ أيّام، ٢٠ شخصاً راسلوه، ٣ أيّام بلا حادثة   — البديل ٣٠/يوم، لا بثّ
//   ٢ الدفء   : عمر ≥١٤، ٤٠ شخصاً (كانت ٨٠ — قرار المالك 2026-12-14)، ٧ أيّام بلا حادثة — بثّ ٣٠/يوم +١٠ أسبوعيّاً حتّى ١٥٠، البديل ٨٠
//   ٣ النضج   : عمر ≥٣٠، ٢٠٠ شخص، ١٤ يوماً بلا حادثة             — البديل ٢٠٠، والبارد المحدود (ق١٠)
// «البديل» = خدمةٌ تخرج من خطٍّ راسله اللاعب وليس أساسيّه (الأساسيّ معطّل أو غير دافئ).
// الحادثة: قيدٌ من واتساب أو فكّ ربطٍ نهائيّ — تعيد عدّاد «بلا حادثة» وتنبّه الإدارة.
// الأساسيّ المعطّل ٧ أيّام ⟵ يُنقل لاعبوه إلى أحدث خطٍّ راسلوه (قرار المحاكي ٥).
// فترة الانتقال (auto) تنتهي حين يبلغ الدفء النسبة المضبوطة ممّن حجزوا خلال ٣٠ يوماً.

import { sql } from 'drizzle-orm';
import { getDB } from '../../config/db.js';
import { transportSettings, saveTransportSettings, stageFreeCap } from './settings.js';
import { webLinesOrLegacy, loadLines, lineById, LEGACY_LINE_ID, type WaLine } from './lines.js';
import { bindStageGuard, bindColdPicker, isLineReady, transitionActive } from './router.js';
import { channelSuspendedReason } from './locks.js';
import { bindStageBulkCap } from './web.transport.js';
import type { Lane } from './types.js';

export type Stage = 0 | 1 | 2 | 3;
export const STAGE_NAMES = ['الحضانة', 'الخدمة', 'الدفء', 'النضج'] as const;
/** عتبات الدخول: العمر بالأيّام، ومن راسلوه، وأيّام بلا حادثة */
export const STAGE_ENTRY = [
  { age: 0, inbound: 0, clean: 0 },
  { age: 4, inbound: 20, clean: 3 },
  { age: 14, inbound: 40, clean: 7 },
  { age: 30, inbound: 200, clean: 14 },
] as const;
export const FAILOVER_CAP = [0, 30, 80, 200] as const;
export const SWAP_AFTER_DAYS = 7;

export interface LineStageInfo {
  lineId: number; code: string; stage: Stage; ageDays: number | null; inbound: number; cleanDays: number | null;
  /** لماذا لم يصعد للمرحلة التالية — للعرض */
  next: { stage: Stage; need: string[] } | null;
  bulkCap: number; failoverCap: number; coldCap: number;
  coldSentToday: number; failoverSentToday: number;
  nurse: boolean; hold: boolean;
  /** 🔓 قيود المراحل مرفوعة عنه (قرار المالك 2026-12-15): سقف بثّه اليوميّ، وإلّا null */
  free: number | null;
}

const info = new Map<number, LineStageInfo>();
const day = 86400e3;
const daysSince = (d: Date | string | null | undefined): number | null => (d ? Math.floor((Date.now() - new Date(d).getTime()) / day) : null);

/** المرحلة من المقاييس — دالّةٌ نقيّة (تُختبر بلا قاعدة) */
export function stageFor(ageDays: number | null, inbound: number, cleanDays: number | null): Stage {
  const age = ageDays ?? 0, clean = cleanDays ?? 0;
  let st: Stage = 0;
  for (const s of [1, 2, 3] as Stage[]) {
    const e = STAGE_ENTRY[s];
    if (age >= e.age && inbound >= e.inbound && clean >= e.clean) st = s; else break;
  }
  return st;
}
/** سقف البثّ اليوميّ في المرحلة: ٢ ⟵ ٣٠ +١٠ كلّ أسبوعٍ بعد اليوم ١٤ حتّى ١٥٠ */
export function stageBulkCapFor(stage: Stage, ageDays: number | null): number {
  if (stage < 2) return 0;
  const weeks = Math.max(0, Math.floor(((ageDays ?? 14) - 14) / 7));
  return Math.min(150, 30 + 10 * weeks);
}
/** سقف البارد اليوميّ (ق١٠): من ناضجٍ نظيفٍ cleanDays يوماً — base +١ أسبوعيّاً بعد اليوم ٣٠ حتّى max */
export function coldCapFor(stage: Stage, ageDays: number | null, cleanDays: number | null): number {
  const c = transportSettings().family.cold;
  if (!c.enabled || stage < 3 || (cleanDays ?? 0) < c.cleanDays) return 0;
  const weeks = Math.max(0, Math.floor(((ageDays ?? 30) - 30) / 7));
  return Math.min(c.max, c.base + weeks);
}

function nextNeed(stage: Stage, ageDays: number | null, inbound: number, cleanDays: number | null): LineStageInfo['next'] {
  if (stage >= 3) return null;
  const e = STAGE_ENTRY[stage + 1];
  const need: string[] = [];
  if ((ageDays ?? 0) < e.age) need.push(`عمر ${e.age} أيّام (الآن ${ageDays ?? 0})`);
  if (inbound < e.inbound) need.push(`${e.inbound} شخصاً يراسلونه (الآن ${inbound})`);
  if ((cleanDays ?? 0) < e.clean) need.push(`${e.clean} أيّام بلا حادثة (الآن ${cleanDays ?? 0})`);
  return { stage: (stage + 1) as Stage, need };
}

export function lineStage(lineId: number): LineStageInfo | null { return info.get(lineId) || null; }
export function allStages(): LineStageInfo[] { return webLinesOrLegacy().map(l => info.get(l.id)).filter(Boolean) as LineStageInfo[]; }

/** للاختبارات: حالة مرحلةٍ في الذاكرة بلا قاعدة */
export function __setStageForTest(lineId: number, partial: Partial<LineStageInfo>): void {
  const st = (partial.stage ?? 0) as Stage;
  info.set(lineId, {
    lineId, code: '', stage: st, ageDays: 0, inbound: 0, cleanDays: 0, next: null,
    bulkCap: stageBulkCapFor(st, partial.ageDays ?? 0), failoverCap: FAILOVER_CAP[st], coldCap: 0,
    coldSentToday: 0, failoverSentToday: 0, nurse: false, hold: false, free: null, ...partial,
  });
}

// ══════════════════════════════════════════════════════
// الحرّاس المربوطون بالموجّه والطابور
// ══════════════════════════════════════════════════════
/** ما يمنعه حارس المرحلة من هذا الخطّ (وضع العيلة وحده؛ الردّ لا يُمنع أبداً) */
export function stageBlockReason(lane: Lane, lineId: number, opts: { recentInbound?: boolean } = {}): string | null {
  if (lane === 'reply') return null;
  const x = info.get(lineId);
  if (!x) return null;   // لم تُحسب بعد (الإقلاع) — لا نمنع على جهل
  const name = lineById(lineId)?.persona.name || 'الرقم';
  if (x.hold) return `${name} محجوزٌ يدويّاً عن غير الردود`;
  // 🔓 قيود المراحل مرفوعة عنه (قرار المالك 2026-12-15): لا حضانة ولا «لا بثّ قبل الدفء» ولا «أيّام بلا حادثة».
  //    يبقى: البثّ لمن راسله وحده، والفاصل والساعات وسقف اليوم، والقفل والحجز اليدويّ وأيّام الردود بعد ربطٍ جديد
  if (stageFreeCap(lineById(lineId)?.code)) return null;
  // 💬 من راسل هذا الرقم خلال ٢٤ ساعة: فاتورته وتثبيت حجزه امتدادٌ للحديث لا مبادرة — يخرجان من الحضانة أيضاً
  //    (قرار المالك 2026-12-14: «شو الحساب» لعامر ذهبت إشعاراً لأنّ الرقمين في الحضانة). البثّ يبقى ممنوعاً.
  if (x.stage === 0 && opts.recentInbound && lane !== 'bulk') return null;
  if (x.stage === 0) return `${name} في «الحضانة»: الردود فقط حتّى يكبر (${(x.next?.need || []).join('، ')})`;
  if (lane === 'bulk' && x.stage < 2) return `${name} في مرحلة «${STAGE_NAMES[x.stage]}»: لا بثّ منه بعد`;
  return null;
}
/** سقف «البديل» اليوميّ وما خرج منه — الطابور يؤجّل ما زاد */
export function failoverRoom(lineId: number): number {
  const x = info.get(lineId);
  if (!x) return Infinity;
  return Math.max(0, x.failoverCap - x.failoverSentToday);
}
export function coldRoom(lineId: number): number {
  const x = info.get(lineId);
  if (!x) return 0;
  return Math.max(0, x.coldCap - x.coldSentToday);
}
/** خطّ البارد المحدود الآن: ناضجٌ نظيف، جاهز وغير مقفل، وبقي في سقف يومه — الأوسع أوّلاً */
export function pickColdLine(): number | null {
  let best: { id: number; room: number } | null = null;
  for (const l of webLinesOrLegacy()) {
    const room = coldRoom(l.id);
    if (room <= 0 || !isLineReady(l.id) || channelSuspendedReason('web', l.id)) continue;
    if (!best || room > best.room) best = { id: l.id, room };
  }
  return best?.id ?? null;
}
/** حُسبت رسالةٌ باردة الآن (قبل أن يعيد الحساب الدوريّ العدّ) */
export function noteColdSent(lineId: number): void { const x = info.get(lineId); if (x) x.coldSentToday++; }
export function noteFailoverSent(lineId: number): void { const x = info.get(lineId); if (x) x.failoverSentToday++; }

bindStageGuard(stageBlockReason);
bindColdPicker(pickColdLine);
bindStageBulkCap((lineId: number) => info.get(lineId)?.bulkCap ?? Infinity);

// ══════════════════════════════════════════════════════
// الحساب الدوريّ
// ══════════════════════════════════════════════════════
const rowsOf = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const joDayStartUtc = (): string => {
  const jo = new Date(Date.now() + 3 * 3600e3);
  return new Date(Date.UTC(jo.getUTCFullYear(), jo.getUTCMonth(), jo.getUTCDate()) - 3 * 3600e3).toISOString();
};

export async function refreshStages(): Promise<void> {
  const db = getDB(); if (!db) return;
  await loadLines();
  const { webSessionAgeDays } = await import('./web.health.js');
  const dayStart = joDayStartUtc();
  // ⚖️ ب١: أرضيّة توازن البثّ من القاعدة — ما كُتب من بثٍّ لكلّ رقمٍ اليوم (العدّاد في الذاكرة يعود صفراً مع إعادة التشغيل)
  try {
    const { setBulkLoadFloor } = await import('./router.js');
    const bl = rowsOf(await db.execute(sql`SELECT line_id, COUNT(*)::int AS n FROM wa_messages
      WHERE direction = 'out' AND source = 'broadcast' AND line_id IS NOT NULL AND created_at >= ${dayStart}::timestamptz GROUP BY line_id`));
    for (const x of bl) setBulkLoadFloor(Number(x.line_id), Number(x.n));
  } catch { /* التوازن يكمل من الذاكرة */ }
  for (const l of webLinesOrLegacy()) {
    if (l.id === LEGACY_LINE_ID) continue;
    const q: any = await db.execute(sql`SELECT
        (SELECT COUNT(*)::int FROM wa_conv_lines WHERE line_id = ${l.id} AND first_inbound_at IS NOT NULL) AS inbound,
        (SELECT COUNT(*)::int FROM wa_messages WHERE line_id = ${l.id} AND direction = 'out' AND payload->>'_route' = 'cold'
           AND (payload->>'_sentAt')::timestamptz >= ${dayStart}::timestamptz) AS cold_today,
        (SELECT COUNT(*)::int FROM wa_messages WHERE line_id = ${l.id} AND direction = 'out' AND payload->>'_route' = 'warm'
           AND (payload->>'_sentAt')::timestamptz >= ${dayStart}::timestamptz) AS warm_today`);
    const x = rowsOf(q)[0] || {};
    const liveAge = webSessionAgeDays(l.id);
    const ageDays = Number.isFinite(liveAge) ? liveAge : daysSince(l.linkedAt);
    const cleanFrom = l.lastIncidentAt && (!l.linkedAt || l.lastIncidentAt > l.linkedAt) ? l.lastIncidentAt : l.linkedAt;
    const cleanDays = daysSince(cleanFrom);
    const nurse = !!(l.nurseUntil && l.nurseUntil.getTime() > Date.now());
    const hold = !!(l.holdUntil && l.holdUntil.getTime() > Date.now());
    const inbound = Number(x.inbound || 0);
    const stage: Stage = nurse ? 0 : stageFor(ageDays, inbound, cleanDays);
    const free = stageFreeCap(l.code);
    const prev = info.get(l.id);
    info.set(l.id, {
      lineId: l.id, code: l.code, stage, ageDays, inbound, cleanDays, next: nextNeed(stage, ageDays, inbound, cleanDays),
      bulkCap: free ?? stageBulkCapFor(stage, ageDays), failoverCap: FAILOVER_CAP[stage], coldCap: coldCapFor(stage, ageDays, cleanDays),
      coldSentToday: Number(x.cold_today || 0), failoverSentToday: Number(x.warm_today || 0), nurse, hold, free,
    });
    // 📣 صعود مرحلةٍ أو نزولها ⟵ تنبيه الإدارة (لا عند الإقلاع)
    if (prev && prev.stage !== stage) {
      const up = stage > prev.stage;
      import('../whatsapp-inbox.service.js').then(m => m.notifyAdmins(
        `${up ? '🌱' : '⚠️'} ${l.persona.name}: مرحلة «${STAGE_NAMES[stage]}»`,
        up ? `انتقل من «${STAGE_NAMES[prev.stage]}». ${stage >= 2 ? 'صار البثّ منه ممكناً بسقف المرحلة.' : 'صار يرسل رسائل الخدمة بسقفها.'}`
          : `نزل من «${STAGE_NAMES[prev.stage]}» بعد حادثة. الردود مستمرّة.`,
        { url: '/admin/whatsapp?tab=lines', tag: `wa-stage-${l.code}` },
      )).catch(() => {});
    }
  }
}

// ══════════════════════════════════════════════════════
// الحوادث
// ══════════════════════════════════════════════════════
export async function recordIncident(lineId: number, what: string): Promise<void> {
  const db = getDB(); if (!db || lineId === LEGACY_LINE_ID) return;
  await db.execute(sql`UPDATE wa_lines SET last_incident_at = NOW(), last_incident = ${String(what).slice(0, 200)}, updated_at = NOW() WHERE id = ${lineId}`).catch(() => {});
  await refreshStages().catch(() => {});
}

// ══════════════════════════════════════════════════════
// 🔁 تبديل الأساسيّ بعد ٧ أيّام تعطّل
// ══════════════════════════════════════════════════════
const downSince = new Map<number, number>();
async function swapDeadPrimaries(): Promise<void> {
  const db = getDB(); if (!db) return;
  const lines = webLinesOrLegacy().filter(l => l.id !== LEGACY_LINE_ID);
  for (const l of lines) {
    const down = !isLineReady(l.id) || !!channelSuspendedReason('web', l.id);
    if (!down) { downSince.delete(l.id); continue; }
    if (!downSince.has(l.id)) {
      // يُستعاد من الصحّة المحفوظة: آخر مرّةٍ كانت جاهزة (checkedAt) — وإلّا من الآن
      downSince.set(l.id, Date.now());
    }
    if (Date.now() - downSince.get(l.id)! < SWAP_AFTER_DAYS * day) continue;
    const others = lines.filter(o => o.id !== l.id && isLineReady(o.id) && !channelSuspendedReason('web', o.id)).map(o => o.id);
    if (!others.length) continue;
    const r: any = await db.execute(sql`
      UPDATE wa_conversations c SET primary_line_id = x.line_id, updated_at = NOW() FROM (
        SELECT DISTINCT ON (cl.conversation_id) cl.conversation_id, cl.line_id
          FROM wa_conv_lines cl
         WHERE cl.first_inbound_at IS NOT NULL AND cl.line_id IN (${sql.join(others.map(i => sql`${i}`), sql`, `)})
         ORDER BY cl.conversation_id, cl.last_inbound_at DESC NULLS LAST) x
      WHERE c.id = x.conversation_id AND c.primary_line_id = ${l.id}
      RETURNING c.id`);
    const n = rowsOf(r).length;
    if (n) {
      console.warn(`🔁 WA family: ${l.code} down ${SWAP_AFTER_DAYS}d — ${n} players moved to another primary`);
      import('../whatsapp-inbox.service.js').then(m => m.notifyAdmins(
        `🔁 ${l.persona.name} معطّل منذ ${SWAP_AFTER_DAYS} أيّام`,
        `نُقل ${n} لاعباً إلى أحدث رقمٍ راسلوه من العيلة.`,
        { url: '/admin/whatsapp?tab=lines', tag: `wa-swap-${l.code}` },
      )).catch(() => {});
    }
  }
}

// ══════════════════════════════════════════════════════
// 🚦 نهاية فترة الانتقال (auto)
// ══════════════════════════════════════════════════════
/** نسبة الدفء: من حجزوا خلال ٣٠ يوماً وراسلوا رقم أعمالٍ عاملاً واحداً على الأقلّ */
export async function warmShare(): Promise<{ booked: number; warm: number; pct: number }> {
  const db = getDB(); if (!db) return { booked: 0, warm: 0, pct: 0 };
  const ids = webLinesOrLegacy().filter(l => l.id !== LEGACY_LINE_ID).map(l => l.id);
  if (!ids.length) return { booked: 0, warm: 0, pct: 0 };
  const r: any = await db.execute(sql`
    WITH booked AS (
      SELECT DISTINCT c.id AS conv_id
        FROM reservations r
        JOIN wa_conversations c ON (r.player_id IS NOT NULL AND c.player_id = r.player_id) OR (r.phone <> '' AND c.phone = r.phone)
       WHERE r.created_at >= NOW() - INTERVAL '30 days')
    SELECT COUNT(*)::int AS booked,
           COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM wa_conv_lines cl WHERE cl.conversation_id = b.conv_id
              AND cl.first_inbound_at IS NOT NULL AND cl.line_id IN (${sql.join(ids.map(i => sql`${i}`), sql`, `)})))::int AS warm
      FROM booked b`);
  const x = rowsOf(r)[0] || {};
  const booked = Number(x.booked || 0), warm = Number(x.warm || 0);
  return { booked, warm, pct: booked ? Math.round((warm / booked) * 1000) / 10 : 0 };
}

async function checkTransition(): Promise<void> {
  const s = transportSettings();
  if (s.mode !== 'family' || s.family.transition !== 'auto' || !transitionActive()) return;
  const w = await warmShare();
  if (w.booked >= 20 && w.pct >= s.family.transitionPct) {
    await saveTransportSettings({ family: { ...s.family, transitionEndedAt: new Date().toISOString() } });
    console.log(`🚦 WA family: transition ended — ${w.pct}% of ${w.booked} recent bookers are warm`);
    import('../whatsapp-inbox.service.js').then(m => m.notifyAdmins(
      '🚦 انتهت فترة الانتقال',
      `${w.pct}٪ ممّن حجزوا خلال ٣٠ يوماً راسلوا أرقام العيلة. من الآن لا يبدأ رقمٌ محادثةً مع من لم يراسله.`,
      { url: '/admin/whatsapp?tab=channels', tag: 'wa-transition' },
    )).catch(() => {});
  }
}

let timer: NodeJS.Timeout | null = null;
export function startStages(): void {
  if (timer) return;
  const run = async () => {
    try { await refreshStages(); } catch (e: any) { console.warn('⚠️ WA stages:', e?.message); }
    try { await swapDeadPrimaries(); } catch (e: any) { console.warn('⚠️ WA primary swap:', e?.message); }
    try { await checkTransition(); } catch (e: any) { console.warn('⚠️ WA transition:', e?.message); }
    // 👨‍👩‍👦 ق٥: هاتف ميتا من ميتا (مرّة) · إعلان من انضمّ (مرّة لكلّ فرد)
    try {
      const F = await import('./family.js');
      await F.ensureCloudPhone();
      await F.runFamilyAnnounce();
    } catch (e: any) { console.warn('⚠️ WA family announce:', e?.message); }
  };
  void run();
  timer = setInterval(() => { void run(); }, 10 * 60e3);
  timer.unref?.();
}
