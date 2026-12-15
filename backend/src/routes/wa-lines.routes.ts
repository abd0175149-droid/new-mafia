// ══════════════════════════════════════════════════════
// 👨‍👩‍👦 شاشة أرقام العيلة — /api/whatsapp/lines (أدمن فقط) — ق٧ (context/WA_MULTI_LINE_PLAN.md)
// ══════════════════════════════════════════════════════
// كلّ رقم: شخصيّته (المحرّر)، هاتفه وبوّابته (أسماء متغيّرات البيئة لا قيمها)، صحّته، مرحلة تسخينه وسقوفها،
// طابوره، قفله، وأزرار الحضانة والحجز والربط. ومعها صورة العيلة: الوضع، الانتقال، الدفء، الهديّة، الإعلان.
// كلّ تغييرٍ يُسجَّل في staff_action_log.

import { Router, type Request, type Response } from 'express';
import { sql } from 'drizzle-orm';
import { authenticate, adminOnly } from '../middleware/auth.js';
import { getDB } from '../config/db.js';
import { allLines, lineById, loadLines, lineConfigured, PERSONA_DON, type Persona, type WaLine } from '../services/wa-transport/lines.js';
import { transportSettings, stageFreeCap } from '../services/wa-transport/settings.js';
import { bulkOnFor } from '../services/wa-transport/router.js';
import { channelSuspendedReason, suspendSending, resumeSending } from '../services/wa-transport/locks.js';

const router = Router();
const rowsOf = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const digits = (p: unknown) => String(p ?? '').replace(/\D/g, '');

async function audit(req: Request, action: string, labelAr: string, details: any) {
  try {
    const { logStaffAction } = await import('../services/staff-action-log.service.js');
    const u = (req as any).user;
    void logStaffAction({ staffId: u?.id, staffUsername: u?.username, staffRole: u?.role, source: 'rest', action, category: 'WHATSAPP_ADMIN', labelAr, details });
  } catch { /* غير حاجب */ }
}

// ── تنقية الشخصيّة: الحقول المعروفة وحدها، بحدود ──────────
const STR: Record<string, number> = { name: 30, title: 40, emoji: 8, color: 9, voice: 600, greet: 120, sign: 120, about: 139, intro: 500, likes: 200, bans: 200, image: 300 };
export function cleanPersona(raw: any, base: Persona): Persona {
  const out: any = { ...base };
  for (const [k, max] of Object.entries(STR)) if (typeof raw?.[k] === 'string') out[k] = raw[k].trim().slice(0, max);
  for (const k of ['formality', 'length'] as const) if (raw?.[k] != null) out[k] = Math.min(3, Math.max(1, Math.round(Number(raw[k]) || base[k])));
  if (raw?.emojiLevel != null) out.emojiLevel = Math.min(2, Math.max(0, Math.round(Number(raw.emojiLevel) || 0)));
  for (const k of ['fem', 'noInitiate'] as const) if (typeof raw?.[k] === 'boolean') out[k] = raw[k];
  if (out.color && !/^#[0-9a-fA-F]{6}$/.test(out.color)) out.color = base.color;
  if (out.image && !/^(https:\/\/|\/)[^\s"'<>]+$/.test(out.image)) out.image = base.image || '';
  if (!out.name) out.name = base.name;
  return out as Persona;
}

async function lineCounts(db: any): Promise<Map<number, any>> {
  const r = rowsOf(await db.execute(sql`SELECT l.id,
      (SELECT COUNT(*)::int FROM wa_conv_lines cl WHERE cl.line_id = l.id AND cl.first_inbound_at IS NOT NULL) AS warm,
      (SELECT COUNT(*)::int FROM wa_conv_lines cl WHERE cl.line_id = l.id AND cl.last_inbound_at > NOW() - INTERVAL '7 days') AS active7,
      (SELECT COUNT(*)::int FROM wa_conv_lines cl WHERE cl.line_id = l.id AND cl.first_inbound_at > NOW() - INTERVAL '7 days') AS new7,
      (SELECT COUNT(*)::int FROM wa_messages m WHERE m.line_id = l.id AND m.direction = 'out' AND m.created_at > NOW() - INTERVAL '24 hours') AS out24,
      (SELECT COUNT(*)::int FROM wa_messages m WHERE m.line_id = l.id AND m.direction = 'in' AND m.created_at > NOW() - INTERVAL '24 hours') AS in24
    FROM wa_lines l`).catch(() => null));
  return new Map(r.map((x: any) => [Number(x.id), x]));
}

async function lineView(l: WaLine, counts: Map<number, any>): Promise<any> {
  const { getWebHealth } = await import('../services/wa-transport/web.health.js');
  const { outboxStats } = await import('../services/wa-transport/web.transport.js');
  const { lineStage, STAGE_NAMES, stageBulkCapFor } = await import('../services/wa-transport/stages.js');
  const web = l.kind === 'web';
  const st0 = web ? lineStage(l.id) : null;
  // 🔓 رفع قيود المراحل يظهر فوراً (الحساب الدوريّ كلّ ١٠ دقائق) — من الإعداد نفسه الذي يحكم به الحارس
  const free = web ? stageFreeCap(l.code) : null;
  const st = st0 ? { ...st0, free, bulkCap: free ?? stageBulkCapFor(st0.stage, st0.ageDays) } : null;
  const keyEnvOk = web ? !!(l.apiKeyEnv && process.env[l.apiKeyEnv]) || (l.apiKeyEnv === 'OPENWA_API_KEY' && !!process.env.OPENWA_API_KEY) : !!process.env.WA_TOKEN;
  const secretEnvOk = web ? !!(l.webhookSecretEnv && process.env[l.webhookSecretEnv]) : !!process.env.WA_APP_SECRET;
  return {
    id: l.id, code: l.code, kind: l.kind, phone: l.phone, persona: l.persona,
    enabled: l.enabled, retired: l.retired, sort: l.sort,
    linkedAt: l.linkedAt, lastIncidentAt: l.lastIncidentAt || null, lastIncident: l.lastIncident || '',
    nurseUntil: l.nurseUntil || null, holdUntil: l.holdUntil || null,
    gateway: web ? { url: l.gatewayUrl, sessionId: l.sessionId, apiKeyEnv: l.apiKeyEnv, webhookSecretEnv: l.webhookSecretEnv, keyEnvOk, secretEnvOk } : null,
    configured: lineConfigured(l),
    locked: channelSuspendedReason(l.kind === 'cloud' ? 'cloud' : 'web', web ? l.id : undefined),
    health: web ? getWebHealth(l.id) : null,
    stage: st ? { ...st, name: STAGE_NAMES[st.stage], nextName: st.next ? STAGE_NAMES[st.next.stage] : null } : null,
    outbox: web && !l.retired ? await outboxStats(l.id).catch(() => null) : null,
    counts: counts.get(l.id) || {},
    // 📢 ب١: مفتاح البثّ لهذا الرقم (guard.bulkLines[code]، وإلّا العامّ) — set=ضُبط له وحده
    bulk: { on: bulkOnFor(l), set: typeof transportSettings().guard.bulkLines?.[l.code] === 'boolean' },
  };
}

async function familyView(db: any): Promise<any> {
  const s = transportSettings();
  const { warmShare } = await import('../services/wa-transport/stages.js');
  const { transitionActive } = await import('../services/wa-transport/router.js');
  const F = await import('../services/wa-transport/family.js');
  const share = await warmShare().catch(() => ({ booked: 0, warm: 0, pct: 0 }));
  const reward = rowsOf(await db.execute(sql`SELECT COUNT(*)::int AS n, COALESCE(SUM(amount), 0)::int AS chips FROM chips_ledger WHERE reason = 'reward_wa_family'`).catch(() => null))[0] || {};
  const complete = rowsOf(await db.execute(sql`SELECT COUNT(*)::int AS n FROM (
      SELECT c.id FROM wa_conversations c JOIN wa_conv_lines cl ON cl.conversation_id = c.id AND cl.first_inbound_at IS NOT NULL
      WHERE cl.line_id IN (${sql.join([...F.familyMembers().map(l => sql`${l.id}`), sql`-1`], sql`, `)})
      GROUP BY c.id HAVING COUNT(DISTINCT cl.line_id) >= ${F.familyMembers().length}) x`).catch(() => null))[0]?.n || 0;
  return {
    mode: s.mode, on: s.mode === 'family', settings: s.family, bulkOpen: s.guard.webBulk,
    transition: { active: transitionActive(), ...share, target: s.family.transitionPct, endedAt: s.family.transitionEndedAt },
    members: F.familyMembers().map(l => l.code),
    // رقمٌ مسجَّل لم يُربط: البطاقة والإعلان والهديّة متوقّفة حتّى يُربط
    pending: F.pendingMembers().map(l => l.persona.name),
    reward: { granted: Number(reward.n || 0), chips: Number(reward.chips || 0), completeConversations: Number(complete) },
    announce: await F.announceState(),
  };
}

// ── المختصر للمركز والبثّ: هويّة كلّ رقم (اسم، رمز، لون) والوضع — بلا عدّادات ──
router.get('/lines/brief', authenticate, async (_req: Request, res: Response) => {
  const { pendingMembers } = await import('../services/wa-transport/family.js');
  res.json({
    success: true, mode: transportSettings().mode,
    pending: pendingMembers().map(l => l.persona.name),
    lines: allLines().map(l => ({ id: l.id, code: l.code, kind: l.kind, enabled: l.enabled, retired: l.retired,
      name: l.persona.name, title: l.persona.title, emoji: l.persona.emoji, color: l.persona.color, fem: !!l.persona.fem, image: l.persona.image || null,
      bans: l.persona.bans || '' })),   // 🎙️ ب٢: فحص النسخ في صفحة البثّ
  });
});

router.get('/lines', authenticate, adminOnly, async (_req: Request, res: Response) => {
  const db = getDB(); if (!db) return res.status(503).json({ error: 'DB unavailable' });
  try {
    await loadLines();
    const counts = await lineCounts(db);
    const lines = [];
    for (const l of allLines()) lines.push(await lineView(l, counts));
    res.json({ success: true, lines, family: await familyView(db) });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// ── تعديل رقم: الشخصيّة، الهاتف، التفعيل، الترتيب، البوّابة ──
router.put('/lines/:id', authenticate, adminOnly, async (req: Request, res: Response) => {
  const db = getDB(); if (!db) return res.status(503).json({ error: 'DB unavailable' });
  const l = lineById(Number(req.params.id));
  if (!l) return res.status(404).json({ error: 'الرقم غير موجود' });
  const b = req.body || {};
  try {
    const persona = b.persona ? cleanPersona(b.persona, l.persona) : l.persona;
    const phone = b.phone != null ? digits(b.phone).slice(0, 15) : l.phone;
    const enabled = typeof b.enabled === 'boolean' ? b.enabled : l.enabled;
    const retired = typeof b.retired === 'boolean' ? b.retired : l.retired;
    const sort = Number.isFinite(Number(b.sort)) ? Math.round(Number(b.sort)) : l.sort;
    const g = l.kind === 'web' && b.gateway ? b.gateway : {};
    const envName = (v: any, cur: string) => (typeof v === 'string' && /^[A-Z][A-Z0-9_]{1,59}$/.test(v.trim()) ? v.trim() : cur);
    const gatewayUrl = typeof g.url === 'string' && (g.url === '' || /^https?:\/\/[\w.\-:]+\/?$/.test(g.url.trim())) ? g.url.trim().replace(/\/+$/, '') : l.gatewayUrl;
    const sessionId = typeof g.sessionId === 'string' && /^[\w\-]{0,80}$/.test(g.sessionId.trim()) ? g.sessionId.trim() : l.sessionId;
    await db.execute(sql`UPDATE wa_lines SET persona = ${JSON.stringify(persona)}::jsonb, phone = ${phone}, enabled = ${enabled}, retired = ${retired},
        sort = ${sort}, gateway_url = ${gatewayUrl}, session_id = ${sessionId},
        api_key_env = ${envName(g.apiKeyEnv, l.apiKeyEnv)}, webhook_secret_env = ${envName(g.webhookSecretEnv, l.webhookSecretEnv)}
      WHERE id = ${l.id}`);
    await loadLines();
    await audit(req, 'rest:wa-line-edit', `واتساب: تعديل الرقم «${persona.name}»`, { id: l.id, code: l.code, before: { persona: l.persona, phone: l.phone, enabled: l.enabled, sort: l.sort }, after: { persona, phone, enabled, sort } });
    const counts = await lineCounts(db);
    res.json({ success: true, line: await lineView(lineById(l.id)!, counts) });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// ── رقم أعمالٍ جديد (فرد جديد) ───────────────────────────
router.post('/lines', authenticate, adminOnly, async (req: Request, res: Response) => {
  const db = getDB(); if (!db) return res.status(503).json({ error: 'DB unavailable' });
  const b = req.body || {};
  const code = String(b.code || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{1,23}$/.test(code)) return res.status(400).json({ error: 'الرمز: حروف إنجليزيّة صغيرة وأرقام، يبدأ بحرف (مثل lucia)' });
  if (allLines().some(x => x.code === code)) return res.status(409).json({ error: 'هذا الرمز مستعمل' });
  try {
    const persona = cleanPersona(b.persona || {}, { ...PERSONA_DON, name: String(b.persona?.name || code).slice(0, 30), title: '', intro: '', greet: 'أهلاً {n}.', sign: '' });
    const envOf = (v: any, def: string) => (typeof v === 'string' && /^[A-Z][A-Z0-9_]{1,59}$/.test(v) ? v : def);
    const up = code.toUpperCase();
    const r = rowsOf(await db.execute(sql`INSERT INTO wa_lines (code, kind, phone, persona, gateway_url, session_id, api_key_env, webhook_secret_env, enabled, sort)
      VALUES (${code}, 'web', ${digits(b.phone).slice(0, 15)}, ${JSON.stringify(persona)}::jsonb,
        ${String(b.gateway?.url || '').trim().replace(/\/+$/, '')}, ${String(b.gateway?.sessionId || `mafia-${code}`).trim()},
        ${envOf(b.gateway?.apiKeyEnv, `OPENWA_${up}_API_KEY`)}, ${envOf(b.gateway?.webhookSecretEnv, `OPENWA_${up}_WEBHOOK_SECRET`)},
        ${b.enabled === true}, ${Number(b.sort) || (allLines().length + 1)})
      RETURNING id`));
    await loadLines();
    await audit(req, 'rest:wa-line-add', `واتساب: رقمٌ جديد «${persona.name}»`, { code });
    res.json({ success: true, id: Number(r[0]?.id) });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// ── الحضانة (أيّام) والحجز عن غير الردود (ساعات) — ٠ يرفعهما ──
router.post('/lines/:id/nurse', authenticate, adminOnly, async (req: Request, res: Response) => {
  const db = getDB(); if (!db) return res.status(503).json({ error: 'DB unavailable' });
  const l = lineById(Number(req.params.id));
  if (!l || l.kind !== 'web') return res.status(404).json({ error: 'رقم أعمال غير موجود' });
  const days = Math.min(60, Math.max(0, Number(req.body?.days) || 0));
  const until = days > 0 ? new Date(Date.now() + days * 86400e3) : null;
  await db.execute(sql`UPDATE wa_lines SET nurse_until = ${until} WHERE id = ${l.id}`);
  await loadLines();
  const { refreshStages } = await import('../services/wa-transport/stages.js');
  await refreshStages().catch(() => {});
  await audit(req, 'rest:wa-line-nurse', days ? `واتساب: «${l.persona.name}» في الحضانة ${days} يوماً` : `واتساب: «${l.persona.name}» خرج من الحضانة`, { id: l.id, days });
  res.json({ success: true, nurseUntil: until });
});
router.post('/lines/:id/hold', authenticate, adminOnly, async (req: Request, res: Response) => {
  const db = getDB(); if (!db) return res.status(503).json({ error: 'DB unavailable' });
  const l = lineById(Number(req.params.id));
  if (!l || l.kind !== 'web') return res.status(404).json({ error: 'رقم أعمال غير موجود' });
  const hours = Math.min(24 * 30, Math.max(0, Number(req.body?.hours) || 0));
  const until = hours > 0 ? new Date(Date.now() + hours * 3600e3) : null;
  await db.execute(sql`UPDATE wa_lines SET hold_until = ${until} WHERE id = ${l.id}`);
  await loadLines();
  const { refreshStages } = await import('../services/wa-transport/stages.js');
  await refreshStages().catch(() => {});
  await audit(req, 'rest:wa-line-hold', hours ? `واتساب: «${l.persona.name}» للردود وحدها ${hours} ساعة` : `واتساب: رفع حجز «${l.persona.name}»`, { id: l.id, hours });
  res.json({ success: true, holdUntil: until });
});

// ── قفل الإرسال من رقمٍ ورفعه ─────────────────────────────
router.post('/lines/:id/lock', authenticate, adminOnly, async (req: Request, res: Response) => {
  const l = lineById(Number(req.params.id));
  if (!l || l.kind !== 'web') return res.status(404).json({ error: 'رقم أعمال غير موجود' });
  const reason = String(req.body?.reason || 'قفلٌ يدويّ من الإدارة').slice(0, 200);
  suspendSending(reason, 'web', l.id);
  await audit(req, 'rest:wa-line-lock', `واتساب: قفل الإرسال من «${l.persona.name}»`, { id: l.id, reason });
  res.json({ success: true, locked: channelSuspendedReason('web', l.id) });
});
router.post('/lines/:id/resume', authenticate, adminOnly, async (req: Request, res: Response) => {
  const l = lineById(Number(req.params.id));
  if (!l || l.kind !== 'web') return res.status(404).json({ error: 'رقم أعمال غير موجود' });
  await resumeSending('web', l.id);
  await audit(req, 'rest:wa-line-resume', `واتساب: رفع قفل «${l.persona.name}»`, { id: l.id });
  res.json({ success: true, locked: channelSuspendedReason('web', l.id) });
});

// ── فحصٌ فوريّ وربط (QR أو رمز اقتران) لرقمٍ بعينه ──────────
router.post('/lines/:id/check', authenticate, adminOnly, async (req: Request, res: Response) => {
  const l = lineById(Number(req.params.id));
  if (!l || l.kind !== 'web') return res.status(404).json({ error: 'رقم أعمال غير موجود' });
  try {
    const { checkWebNow, ensureWebhook } = await import('../services/wa-transport/web.health.js');
    await ensureWebhook(l.id).catch(() => {});
    res.json({ success: true, health: await checkWebNow(l.id) });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
router.post('/lines/:id/pair', authenticate, adminOnly, async (req: Request, res: Response) => {
  const l = lineById(Number(req.params.id));
  if (!l || l.kind !== 'web') return res.status(404).json({ error: 'رقم أعمال غير موجود' });
  if (!lineConfigured(l)) return res.status(409).json({ error: `بوّابة «${l.persona.name}» غير مهيّأة: العنوان والجلسة ومتغيّر المفتاح` });
  try {
    const { clientFor } = await import('../services/wa-transport/lines.js');
    const { isLinked } = await import('../services/wa-transport/openwa.client.js');
    const gw = clientFor(l);
    const s = await gw.session().catch(() => null);
    if (isLinked(s)) return res.json({ success: true, linked: true, phone: s.phone });
    if (!['qr_ready', 'initializing', 'authenticating'].includes(String(s?.status || ''))) await gw.start().catch(() => {});
    if (req.body?.mode === 'code') {
      const phone = digits(req.body?.phone || l.phone);
      if (!/^\d{8,15}$/.test(phone)) return res.status(400).json({ error: 'اكتب الرقم بصيغة دوليّة 9627XXXXXXXX' });
      let last: any = null;
      for (let i = 0; i < 12; i++) {
        try {
          const r = await gw.pairingCode(phone);
          await audit(req, 'rest:wa-line-pair', `واتساب: رمز ربط «${l.persona.name}»`, { id: l.id });
          return res.json({ success: true, mode: 'code', code: r?.pairingCode || r?.code, status: r?.status });
        } catch (e: any) { last = e; await new Promise(r => setTimeout(r, 4000)); }
      }
      return res.status(502).json({ error: last?.message || 'تعذّر طلب الرمز' });
    }
    let q: any = null;
    for (let i = 0; i < 15; i++) {
      q = await gw.qr().catch(() => null);
      if (q?.qrCode || q?.qr) break;
      await new Promise(r => setTimeout(r, 3000));
    }
    if (!(q?.qrCode || q?.qr)) return res.status(502).json({ error: 'لم يظهر رمز QR بعد — أعد المحاولة بعد لحظات' });
    res.json({ success: true, mode: 'qr', qr: q.qrCode || q.qr, status: q.status });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// ── الإعلان يدويّاً (يتجاوز «الإطلاق ينتظر الكلّ») ─────────
router.post('/lines/family/announce', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const { runFamilyAnnounce } = await import('../services/wa-transport/family.js');
    const u = (req as any).user;
    const r = await runFamilyAnnounce({ force: true, by: String(u?.username || 'admin') });
    await audit(req, 'rest:wa-family-announce', 'واتساب: إعلان العيلة يدويّاً', r || {});
    res.json({ success: true, result: r });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// ── 🧭 من أين جاؤوا (ن١): أوّل رسالةٍ لكلّ رقم بكلمة تحيّتها، يوماً بيوم بتوقيت عمّان ─────────
//    مَن راسل رقماً لأوّل مرّة في المدّة، بحسب الباب. كلّ صفّ = شخصٌ ورقم (من سلّم على ثلاثة يُعدّ ثلاثاً).
router.get('/lines/sources', authenticate, adminOnly, async (req: Request, res: Response) => {
  try {
    const db = getDB(); if (!db) return res.json({ success: true, days: [], labels: {} });
    const days = Math.min(60, Math.max(1, Number(req.query.days) || 14));
    const { SOURCE_LABEL } = await import('../services/wa-transport/family.js');
    const r: any = await db.execute(sql`SELECT to_char((cl.first_inbound_at + INTERVAL '3 hours')::date, 'YYYY-MM-DD') AS day,
        cl.line_id, COALESCE(cl.greet_source, '') AS src, COUNT(*)::int AS n
      FROM wa_conv_lines cl
      WHERE cl.first_inbound_at >= (date_trunc('day', NOW() + INTERVAL '3 hours') - INTERVAL '3 hours') - make_interval(days => ${days - 1})
      GROUP BY 1, 2, 3 ORDER BY 1 DESC, 2`);
    const rows = (r?.rows ?? r ?? []).map((x: any) => ({ day: String(x.day), lineId: Number(x.line_id), src: String(x.src), n: Number(x.n) }));
    res.json({ success: true, days, rows, labels: { ...SOURCE_LABEL, '': 'قبل التسجيل' } });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

export default router;
