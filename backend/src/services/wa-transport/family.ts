// ══════════════════════════════════════════════════════
// 👨‍👩‍👦 «تعرّف على العيلة» — ق٥ (context/WA_MULTI_LINE_PLAN.md)
// ══════════════════════════════════════════════════════
// • أفراد العيلة: كلّ رقمٍ عامل له هاتف (الدون، لوتشيا، … وسالفو رقم ميتا).
// • بطاقة اللاعب: من راسل منهم (wa_conv_lines) ومن بقي، وزرٌّ يفتح محادثته والتحيّة جاهزة.
// • التحيّة الجاهزة («مرحبا لوتشيا») ⟵ يردّ الفرد برسالة تعارفه (persona.intro) بلا نموذج.
// • من راسل الكلّ ⟵ ٥٠ رقاقة مرّة واحدة (reward_wa_family، مفتاح wa_family:<لاعب>)، ورسالةٌ من الرقم نفسه.
// • حين ينضمّ فرد: الأساسيّ يكتب لكلّ لاعبٍ بصوته ومعه روابط من لم يراسلهم، وإشعارٌ في التطبيق (مرّة لكلّ فرد).
// كلّه في وضع العيلة وحده. رمز تأكيد الرقم الذي يرسله اللاعب (wa-number-gate) يعمل في كلّ الأوضاع.

import { sql } from 'drizzle-orm';
import { getDB } from '../../config/db.js';
import { transportSettings } from './settings.js';
import { activeLines, cloudLine, lineById, lineConfigured, resolveWebLine, type WaLine, type Persona } from './lines.js';

const rowsOf = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const digits = (p: unknown) => String(p ?? '').replace(/\D/g, '');
/** رقمٌ دوليّ للرابط: 07… ⟵ 9627… */
export const intlOf = (p: unknown): string => { const d = digits(p); return d.startsWith('0') ? '962' + d.slice(1) : d; };

export const familyOn = (): boolean => transportSettings().mode === 'family';

// ── الأفراد ──────────────────────────────────────────
/** أفراد العيلة: الخطوط العاملة المعدّة ولها هاتف — الأعمال بترتيبها ثمّ ميتا */
export function familyMembers(): WaLine[] {
  return activeLines()
    .filter(l => lineConfigured(l) && intlOf(l.phone).length >= 11)
    .sort((a, b) => (a.kind === b.kind ? a.sort - b.sort : a.kind === 'web' ? -1 : 1));
}

/** رقمٌ مسجَّل ومفعَّل لم يُربط بعد (بلا هاتف): العيلة ناقصة. يُحفظ الهاتف عند أوّل ربط، فهذا قبل الربط الأوّل وحده.
 *  درس 2026-12-11: تشغيل الوضع قبل ربط لوتشيا جعل «العيلة» الدون وسالفو وحدهما — إعلانٌ لـ٦٠٢ لاعباً وهديّتان. */
export function pendingMembers(): WaLine[] {
  return activeLines().filter(l => lineConfigured(l) && intlOf(l.phone).length < 11);
}
/** العيلة تعمل للاعب (بطاقة، هديّة، إعلان) حين يكون الوضع مفعّلاً وكلّ رقمٍ مسجَّل مربوطاً */
export const familyReady = (): boolean => familyOn() && pendingMembers().length === 0;

/** التحيّة الجاهزة في رابط الفرد — بلا إيموجي (wa.me يتلفها) */
export const greetingFor = (p: Persona): string => `مرحبا ${p.name}`;
export const memberLink = (l: WaLine): string => `https://wa.me/${intlOf(l.phone)}?text=${encodeURIComponent(greetingFor(l.persona))}`;
/** 🔗 رابط الصفحة العامّة (/links، بايو إنستغرام): التحيّة «أهلاً …» لا «مرحبا …» — كلمتها تكشف أنّ صاحبها
 *  جاء من الصفحة العامّة لا من بطاقة التطبيق، وHELLO يقبلها فيردّ الفرد بتعارفه كالعادة. */
export const publicGreetingFor = (p: Persona): string => `أهلاً ${p.name}`;
export const publicMemberLink = (l: WaLine): string => `https://wa.me/${intlOf(l.phone)}?text=${encodeURIComponent(publicGreetingFor(l.persona))}`;

const fill = (t: string, n: string, p: string) => String(t || '').replace(/\{n\}/g, n).replace(/\{p\}/g, p);
const firstName = (s: unknown) => String(s || '').trim().split(/\s+/)[0] || '';

// ── رقم ميتا: هاتفه من ميتا نفسها إن لم يُكتب ──────────
/** صفّ ميتا بلا هاتف ⟵ يُسأل Graph عن الرقم المعروض ويُحفظ (مرّة). فشلٌ صامت */
export async function ensureCloudPhone(): Promise<void> {
  const cl = cloudLine(); const db = getDB();
  if (!cl || !db || digits(cl.phone).length >= 9) return;
  const token = process.env.WA_TOKEN, id = process.env.WA_PHONE_NUMBER_ID;
  if (!token || !id) return;
  try {
    const { GRAPH_BASE } = await import('./cloud.transport.js');
    const r = await fetch(`${GRAPH_BASE}/${id}?fields=display_phone_number`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    const j: any = await r.json().catch(() => ({}));
    const ph = digits(j?.display_phone_number);
    if (ph.length < 9) return;
    await db.execute(sql`UPDATE wa_lines SET phone = ${ph} WHERE id = ${cl.id} AND COALESCE(phone, '') = ''`);
    const { loadLines } = await import('./lines.js');
    await loadLines();
  } catch { /* يُكتب من شاشة الأرقام */ }
}

// ── من راسل من ───────────────────────────────────────
/** محادثات اللاعب (المربوطة به أو برقمه) */
async function playerConvIds(db: any, playerId: number): Promise<number[]> {
  // رقم المحادثة بصيغة رقم اللاعب نفسها (07… للأردنيّ، الدوليّة لغيره)
  const r = rowsOf(await db.execute(sql`SELECT c.id FROM wa_conversations c
    WHERE c.player_id = ${playerId} OR c.phone = (SELECT p.phone FROM players p WHERE p.id = ${playerId})`));
  return r.map((x: any) => Number(x.id));
}
/** الخطوط التي راسلها اللاعب (من كلّ محادثاته) */
export async function playerDoneLines(playerId: number): Promise<Set<number>> {
  const db = getDB(); if (!db) return new Set();
  const ids = await playerConvIds(db, playerId);
  if (!ids.length) return new Set();
  const r = rowsOf(await db.execute(sql`SELECT DISTINCT line_id FROM wa_conv_lines
    WHERE conversation_id IN (${sql.join(ids.map(i => sql`${i}`), sql`, `)}) AND first_inbound_at IS NOT NULL`));
  return new Set(r.map((x: any) => Number(x.line_id)));
}

/** بطاقة «تعرّف على العيلة» للاعب */
export async function playerFamily(playerId: number): Promise<any> {
  const members = familyMembers();
  const s = transportSettings().family;
  if (!familyReady() || members.length < 2) return { enabled: false, members: [], done: 0, total: 0 };
  const done = await playerDoneLines(playerId);
  const granted = await rewardGranted(playerId);
  const list = members.map(l => ({
    code: l.code, name: l.persona.name, title: l.persona.title, emoji: l.persona.emoji, color: l.persona.color,
    about: l.persona.about, image: (l.persona as any).image || null, phone: '+' + intlOf(l.phone),
    link: memberLink(l), greeting: greetingFor(l.persona), done: done.has(l.id),
  }));
  const n = list.filter(m => m.done).length;
  // من أكمل قبل أن يُربط حسابه بمحادثته: الهديّة تُصرف عند أوّل فتحٍ للبطاقة
  let justGranted = false;
  if (n === list.length && !granted && s.reward.enabled && s.reward.chips > 0) justGranted = await grantFamilyReward(playerId);
  return {
    enabled: true, members: list, done: n, total: list.length,
    reward: { enabled: s.reward.enabled && s.reward.chips > 0, chips: s.reward.chips, granted: granted || justGranted },
  };
}

// ── الهديّة ──────────────────────────────────────────
const rewardKey = (playerId: number) => `wa_family:${playerId}`;
async function rewardGranted(playerId: number): Promise<boolean> {
  const db = getDB(); if (!db) return false;
  const r = rowsOf(await db.execute(sql`SELECT 1 FROM chips_ledger WHERE idempotency_key = ${rewardKey(playerId)} LIMIT 1`).catch(() => null));
  return r.length > 0;
}
const grantedSeen = new Set<number>();   // من أخذها — لا استعلام مع كلّ واردٍ بعدها
/** يصرف الهديّة إن راسل الكلّ ولم يأخذها. true = صُرفت الآن */
export async function grantFamilyReward(playerId: number): Promise<boolean> {
  const s = transportSettings().family;
  if (!familyReady() || !s.reward.enabled || s.reward.chips <= 0 || grantedSeen.has(playerId)) return false;
  const members = familyMembers();
  if (members.length < 2) return false;
  const done = await playerDoneLines(playerId);
  if (!members.every(l => done.has(l.id))) return false;
  const { applyChipsTx } = await import('../chips.service.js');
  const res = await applyChipsTx({
    playerId, amount: s.reward.chips, reason: 'reward_wa_family', idempotencyKey: rewardKey(playerId),
    refType: 'wa_family', refId: String(playerId),
    note: `هديّة العيلة: راسل ${members.map(l => l.persona.name).join(' و')}`,
    notify: { title: '🌹 هديّة العيلة', body: `سلّمت على العيلة كلّها، و${s.reward.chips} رقاقة صارت بمحفظتك.` },
  });
  if (res.ok || res.duplicate) grantedSeen.add(playerId);
  return !!res.ok && !res.duplicate;
}

// ── الوارد: الرمز · التحيّة · الهديّة ─────────────────
const TO_LATIN = (t: string) => t.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
// الأطول أوّلاً: «أهلاً» قبل «أهلا» وإلّا بقي التنوين في الاسم
const HELLO = /^\s*(?:مرحباً|مرحبًا|مرحبا|أهلاً|أهلا|اهلاً|اهلا|يا هلا|هلا|السلام عليكم|سلام)\s*(?:يا\s+)?/;

/** هل هذه تحيّة البطاقة لهذا الفرد؟ («مرحبا لوتشيا» وما يشبهها، قصيرة) */
export function isFamilyGreeting(text: string, p: Persona): boolean {
  const t = String(text || '').trim();
  if (!t || t.length > 40) return false;
  const m = HELLO.exec(t);
  if (!m) return false;
  const rest = t.slice(m[0].length).replace(/[!.،,؟?\s]+$/g, '').trim();
  return rest === p.name || rest === `${p.name} ${p.title}` || rest.startsWith(p.name + ' ');
}

/**
 * يُنادى من الوارد قبل البوت. true = عولج (لا بوت).
 * ١) رمز تأكيد رقمٍ يرسله اللاعب (كلّ الأوضاع) ٢) تحيّة التعارف (العيلة) ٣) الهديّة (العيلة، صامت)
 */
export async function onFamilyInbound(conv: any, body: string, lineId: number | null, msgType: string): Promise<boolean> {
  const send = async (text: string, kind: string, meta: Record<string, any> = {}) => {
    const { sendMessage } = await import('../whatsapp-inbox.service.js');
    await sendMessage({ conversationId: conv.id, source: 'system', text, kind, meta } as any).catch((e: any) => console.warn('⚠️ family reply:', e?.message));
  };
  const text = msgType === 'text' ? TO_LATIN(String(body || '')) : '';

  // ١) رمز تأكيد الرقم: ستّة أرقام في رسالة قصيرة، ومعلّقٌ لهذا الرقم
  const code = text.length <= 80 ? /(?:^|\D)(\d{6})(?:\D|$)/.exec(text)?.[1] : undefined;
  if (code) {
    const { verifyInboundCode } = await import('../wa-number-gate.service.js');
    const r = await verifyInboundCode(conv.phone, code);
    if (r) {
      await send(r.ok
        ? '✅ وصلني رمزك، وتأكّد رقمك. ارجع للتطبيق وكمّل.'
        : `⚠️ ${r.message}`, 'system_ack', { phoneOtpIn: true, noWrap: !r.ok });
      if (r.ok && r.playerId) void grantFamilyReward(r.playerId).catch(() => {});
      return true;
    }
  }

  if (!familyOn() || lineId == null) return false;
  const line = lineById(lineId);
  const playerId = conv.playerId ? Number(conv.playerId) : null;

  // ٢) تحيّة البطاقة ⟵ رسالة تعارف الفرد (بصوته، فلا لفّ)
  if (line && text && isFamilyGreeting(text, line.persona) && line.persona.intro) {
    const home = resolveWebLine(conv.primaryLineId ?? null);
    const p = home && home.id !== line.id ? home.persona.name : (familyMembers().find(l => l.id !== line.id)?.persona.name || 'الدون');
    await send(fill(line.persona.intro, firstName(conv.displayName) || 'ضيفنا', p), 'family_intro', { noWrap: true });
    if (playerId) await rewardAfter(playerId, send);
    return true;
  }

  // ٣) الهديّة: صامتة، والبوت يردّ كالعادة
  if (playerId) void rewardAfter(playerId, send).catch(() => {});
  return false;
}

async function rewardAfter(playerId: number, send: (t: string, k: string, m?: any) => Promise<void>): Promise<void> {
  if (await grantFamilyReward(playerId)) {
    const chips = transportSettings().family.reward.chips;
    await send(`🎁 سلّمت على العيلة كلّها، و${chips} رقاقة صارت بمحفظتك. أهلاً فيك بيننا.`, 'reward');
  }
}

// ── حين ينضمّ فرد: الإعلان ────────────────────────────
// علمان منفصلان: الإشعار يخرج متى جهز الفرد، ورسالة واتساب تنتظر فتح الجماعيّ (guard.webBulk) — لا تُعلَّم قبله
const ANNOUNCED = 'wa_family_announced';
const PUSHED = 'wa_family_pushed';

async function flagCodes(db: any, key: string): Promise<string[]> {
  const r = rowsOf(await db.execute(sql`SELECT value FROM wa_runtime_flags WHERE key = ${key} LIMIT 1`).catch(() => null))[0]?.value;
  return Array.isArray(r?.codes) ? r.codes.map(String) : [];
}
async function markCodes(db: any, key: string, codes: string[], by: string): Promise<void> {
  await db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at)
    VALUES (${key}, ${JSON.stringify({ codes, by, at: new Date().toISOString() })}::jsonb, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`);
}
/** حالة الإعلان (لشاشة الأرقام) */
export async function announceState(): Promise<{ announced: string[]; pushed: string[] }> {
  const db = getDB(); if (!db) return { announced: [], pushed: [] };
  return { announced: await flagCodes(db, ANNOUNCED), pushed: await flagCodes(db, PUSHED) };
}

/** نصّ الإعلان بصوت من يكتبه: تحيّته، ثمّ من لم يراسلهم مع روابطهم، ثمّ الهديّة، ثمّ ختامه */
export function announceText(writer: Persona, missing: WaLine[], name: string, chips: number): string {
  const n = firstName(name);
  const head = n && writer.greet ? fill(writer.greet, n, '') : '';
  const who = missing.map(l => `${l.persona.emoji} ${l.persona.name}، ${l.persona.title}\n${memberLink(l)}`).join('\n\n');
  const one = missing.length === 1;
  return [
    head,
    one ? `صار في العيلة فردٌ جديد. سلّم ${missing[0].persona.fem ? 'عليها' : 'عليه'} برسالة، وبعرّفك على حاله:` : 'العيلة كبرت. سلّم على كلّ واحد برسالة، وكلّ واحد بعرّفك على حاله:',
    who,
    chips > 0 ? `🎁 ومن يسلّم على العيلة كلّها، إله ${chips} رقاقة هديّة.` : '',
    writer.sign || '',
  ].filter(Boolean).join('\n\n');
}

/**
 * الإعلان (مرّة لكلّ فرد):
 *  • واتساب (حين يُفتح الجماعيّ): لكلّ محادثةٍ مرتبطةٍ بلاعب أو نشطةٍ خلال ١٨٠ يوماً، راسلت رقم أعمال، ولم توقف التسويق
 *    — رسالة بثٍّ من أساسيّها (أو أحدث رقمٍ راسلته) بكلّ من لم تراسلهم. علم الفرد يمنع تكراره.
 *  • إشعار التطبيق: لكلّ لاعبٍ له جهاز ولم يراسل الجديد (حتّى من لا محادثة له).
 * يُستدعى كلّ دورة مراحل؛ لا يفعل شيئاً حتّى يجهز فردٌ لم يُعلَن.
 */
export async function runFamilyAnnounce(opts: { force?: boolean; by?: string } = {}): Promise<{ queued: number; pushed: number; codes: string[] } | null> {
  const db = getDB(); if (!db) return null;
  const s = transportSettings();
  if (s.mode !== 'family' || (!s.family.announce && !opts.force)) return null;
  // رقمٌ مسجَّل لم يُربط: لا إعلان ولو يدويّاً — إعلان عيلةٍ ناقصة يذهب للكلّ ولا يُسترجع
  if (pendingMembers().length) return null;
  const members = familyMembers();
  if (members.length < 2) return null;
  const { isLineReady } = await import('./router.js');
  const ready = members.filter(l => l.kind === 'cloud' || isLineReady(l.id));
  const waDone = await flagCodes(db, ANNOUNCED), pushDone = await flagCodes(db, PUSHED);
  // الإعلان الأوّل (الإطلاق) ينتظر العيلة كلّها جاهزة — لا رسالتان متتاليتان لأنّ رقماً تأخّر دقائق (force يتجاوز)
  if (!waDone.length && !pushDone.length && ready.length < members.length && !opts.force) return null;
  const waFresh = s.guard.webBulk ? ready.filter(l => !waDone.includes(l.code)) : [];
  const pushFresh = ready.filter(l => !pushDone.includes(l.code));
  if (!waFresh.length && !pushFresh.length) return null;
  // يُثبَّت أوّلاً — دورةٌ ثانية متزامنة لا تعيده، وعطلٌ في المنتصف لا يكرّره على من وصلهم
  const by = opts.by || 'auto';
  if (waFresh.length) await markCodes(db, ANNOUNCED, [...new Set([...waDone, ...waFresh.map(l => l.code)])], by);
  if (pushFresh.length) await markCodes(db, PUSHED, [...new Set([...pushDone, ...pushFresh.map(l => l.code)])], by);
  const chips = s.family.reward.enabled ? s.family.reward.chips : 0;

  let queued = 0;
  if (waFresh.length) {
    const convs = rowsOf(await db.execute(sql`SELECT c.id, c.display_name, c.player_id, c.primary_line_id,
        COALESCE((SELECT json_agg(json_build_object('lineId', cl.line_id, 'last', cl.last_inbound_at)) FROM wa_conv_lines cl
                  WHERE cl.conversation_id = c.id AND cl.first_inbound_at IS NOT NULL), '[]'::json) AS lines
      FROM wa_conversations c
      WHERE (c.player_id IS NOT NULL OR c.last_inbound_at > NOW() - INTERVAL '180 days')
        AND NOT EXISTS (SELECT 1 FROM wa_optouts o WHERE o.phone = c.phone)`));
    const webIds = new Set(members.filter(l => l.kind === 'web').map(l => l.id));
    const freshIds = new Set(waFresh.map(l => l.id));
    const { sendMessage } = await import('../whatsapp-inbox.service.js');
    for (const c of convs) {
      const lines: Array<{ lineId: number; last: string }> = (c.lines || []).map((x: any) => ({ lineId: Number(x.lineId), last: x.last }));
      const warm = new Set(lines.map(x => x.lineId));
      const missing = members.filter(l => !warm.has(l.id));
      if (!missing.some(l => freshIds.has(l.id))) continue;              // الجديد راسله أصلاً
      const pick = pickWriter(lines, webIds, c.primary_line_id);
      const writer = pick != null ? lineById(pick) : null;
      if (!writer) continue;                                              // راسل ميتا وحدها: البطاقة والإشعار يكفيانه
      try {
        await sendMessage({
          conversationId: Number(c.id), source: 'system', lane: 'bulk', lineId: writer.id, kind: 'family_intro',
          text: announceText(writer.persona, missing, c.display_name || '', chips), meta: { noWrap: true, familyAnnounce: waFresh.map(l => l.code) },
        });
        queued++;
      } catch { /* مقفل أو بلا مسار — البطاقة تبقى */ }
    }
  }

  let pushed = 0;
  if (pushFresh.length) {
    try {
      const rows = rowsOf(await db.execute(sql`SELECT p.id,
          COALESCE(array_agg(DISTINCT cl.line_id) FILTER (WHERE cl.line_id IS NOT NULL), '{}') AS done
        FROM players p
        LEFT JOIN wa_conversations c ON (c.player_id = p.id OR c.phone = p.phone)
        LEFT JOIN wa_conv_lines cl ON cl.conversation_id = c.id AND cl.first_inbound_at IS NOT NULL
        WHERE p.deleted_at IS NULL AND p.anonymized_at IS NULL AND p.merged_into_id IS NULL
          AND EXISTS (SELECT 1 FROM player_fcm_tokens t WHERE t.player_id = p.id)
        GROUP BY p.id`));
      const ids = rows.filter((r: any) => { const d = new Set((r.done || []).map(Number)); return pushFresh.some(l => !d.has(l.id)); }).map((r: any) => Number(r.id));
      if (ids.length) {
        const { sendPushToPlayers } = await import('../fcm.service.js');
        await sendPushToPlayers(ids, announcePushTitle(pushFresh), chips > 0 ? `سلّم على العيلة كلّها على واتساب، وخذ ${chips} رقاقة هديّة.` : 'سلّم على العيلة كلّها على واتساب.',
          'wa_family', { url: '/player/home?family=1' });
        pushed = ids.length;
      }
    } catch (e: any) { console.warn('⚠️ family push:', e?.message); }
  }
  const codes = [...new Set([...waFresh, ...pushFresh].map(l => l.code))];
  console.log(`👨‍👩‍👦 [family] إعلان ${codes.join(',')}: ${queued} رسالة · ${pushed} إشعار${s.guard.webBulk ? '' : ' (الجماعيّ مطفأ: الرسائل تنتظر)'}`);
  return { queued, pushed, codes };
}

/** من يكتب الإعلان: الأساسيّ إن راسله، وإلّا أحدث رقم أعمالٍ راسله. null = لم يراسل رقم أعمال */
export function pickWriter(lines: Array<{ lineId: number; last: string | null }>, webIds: Set<number>, primaryLineId: number | null): number | null {
  const warmWeb = lines.filter(x => webIds.has(x.lineId)).sort((a, b) => Date.parse(b.last || '0') - Date.parse(a.last || '0'));
  if (primaryLineId != null && warmWeb.some(x => x.lineId === Number(primaryLineId))) return Number(primaryLineId);
  return warmWeb[0]?.lineId ?? null;
}
export function announcePushTitle(fresh: WaLine[]): string {
  if (fresh.length !== 1) return '🌹 تعرّف على العيلة';
  const p = fresh[0].persona;
  return `${p.emoji} ${p.name} ${p.fem ? 'انضمّت' : 'انضمّ'} للعيلة`;
}
