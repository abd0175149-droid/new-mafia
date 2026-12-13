// ══════════════════════════════════════════════════════
// 👨‍👩‍👦 سجلّ الخطوط — «العيلة»: كلّ رقم فردٌ بشخصيّته (context/WA_MULTI_LINE_PLAN.md)
// ══════════════════════════════════════════════════════
// صفٌّ لكلّ رقم: رقم ميتا (kind=cloud) وأرقام الأعمال (kind=web، بوّابةٌ مستقلّة لكلّ رقم).
// لا مفاتيح في القاعدة: الصفّ يحمل **اسم** متغيّر البيئة الذي فيه المفتاح والسرّ.
// المرحلة ق١: السجلّ والأعمدة والبذر وعميلٌ لكلّ خطّ — السلوك لا يتغيّر بعد (الطابور والموجّه على الخطّ الأوّل).

import { sql } from 'drizzle-orm';
import { getDB } from '../../config/db.js';
import { env } from '../../config/env.js';
import { makeClient, type GatewayClient, type GatewayCfg } from './openwa.client.js';

export type LineKind = 'web' | 'cloud';

/** الشخصيّة — تولّد قسم «١. الهويّة والأسلوب» وحده؛ المعرفة والأدوات والقواعد مشتركة */
export interface Persona {
  name: string; title: string; emoji: string; color: string; fem?: boolean;
  voice: string;          // طريقة الكلام
  greet: string;          // {n} = اسم اللاعب
  sign: string;           // الختام الثابت
  about: string;          // النبذة على واتساب
  intro: string;          // رسالة التعارف: {n} اللاعب · {p} زميلٌ يعرفه
  formality: 1 | 2 | 3;   // عاميّة قريبة · بيضاء · رسميّة
  length: 1 | 2 | 3;      // سطر · ١–٣ أسطر · تفصيل
  emojiLevel: 0 | 1 | 2;  // في الختام فقط · أحياناً · بكثرة
  likes: string; bans: string;
  /** رقم ميتا: عُرفه أنّه لا يرسل لأحد من نفسه (قيد نافذة ٢٤ ساعة جزءٌ من قصّته) */
  noInitiate?: boolean;
  /** صورة الشخصيّة (رابط /personas/… أو https) — البطاقة تعرض الرمز إن غابت */
  image?: string;
}

export interface WaLine {
  id: number; code: string; kind: LineKind; phone: string; persona: Persona;
  gatewayUrl: string; sessionId: string; apiKeyEnv: string; webhookSecretEnv: string;
  enabled: boolean; retired: boolean; sort: number; linkedAt: Date | null;
  /** 🌱 ق٦: آخر حادثة (قيد، فكّ ربط)، وحضانةٌ مفروضة، وحجزٌ يدويّ عن غير الردود */
  lastIncidentAt?: Date | null; lastIncident?: string; nurseUntil?: Date | null; holdUntil?: Date | null;
}

// ── الشخصيّات الافتراضيّة (مسوّدات تنتظر مراجعة المالك؛ تُعدَّل من الإدارة لاحقاً) ──
export const PERSONA_DON: Persona = {
  name: 'الدون', title: 'رأس العيلة', emoji: '🎭', color: '#1f7a8c', image: '/personas/v3/don.webp',
  voice: 'هادئ وواثق، كلمته وصل، يعرف كلّ التفاصيل ويحلّ الموضوع بكلمتين، مع كرم أخلاق مع الضيوف.',
  greet: 'حيّاك يا {n}.', sign: 'كلمتي وصل. 🎭 الدون', about: 'رأس العيلة. كلمتي وصل.',
  intro: 'حيّاك يا {n}. أنا الدون، رأس العيلة. عند غياب {p}، كلمتك عندي. 🎭',
  formality: 2, length: 2, emojiLevel: 1, likes: 'حيّاك، تمام، أكيد، عالراحة', bans: 'عزيزي العميل، نعتذر عن الإزعاج',
};
export const PERSONA_LUCIA: Persona = {
  name: 'لوتشيا', title: 'سيّدة الصالة', emoji: '🌹', color: '#c0446a', fem: true, image: '/personas/v3/lucia.webp',
  // جريئة بحسّ غزلٍ محدود (طلب المالك 2026-12-12) — والحدود جزءٌ من الشخصيّة لا تُحذف
  voice: 'جريئة ودافئة وخفيفة الدم، وفيها حسٌّ من الغزل الخفيف: تناكش الضيف وتمازحه، وتمدح بثقةٍ حضوره وشطارته باللعب وجوّ سهرته، وتردّ على المزح بمزحٍ أذكى منه. لها حدودٌ لا تتجاوزها أبداً: لا كلام حبّ ولا تدليل حميم، ولا تعليق على شكلٍ أو جسد، ولا إيحاء، ولا موعد أو لقاء خاصّ، ولا رقم شخصيّ ولا صور. إن تمادى أحدٌ ردّته بنكتةٍ ذكيّة إلى الحجز أو اللعبة دون أن تجرحه، وإن أصرّ صارت رسميّة باختصار. ومع اللاعبات أختٌ وصاحبة: دفءٌ ومناكفة بلا غزل. تطمئن الضيف أوّلاً ثمّ تعطيه التفاصيل.',
  greet: 'يا هلا {n}.', sign: '🌹 لوتشيا، سيّدة الصالة', about: 'سيّدة الصالة. كلّ ضيف عندي إله مكان.',
  intro: 'أهلاً {n}، نوّرت! أنا لوتشيا، سيّدة الصالة، وكلّ ضيف عندي إله مكان. إذا غاب {p} بتلاقيني هون. 🌹',
  formality: 2, length: 2, emojiLevel: 1, likes: 'يا هلا، نوّرت، تكرم، على راسي، ولا يهمّك، يا سلام عليك',
  bans: 'عزيزي العميل، نعتذر عن الإزعاج، يا عمري، يا قلبي، يا روحي، حبيبي، حبيبتي، بحبك، اشتقتلك',
};
export const PERSONA_META: Persona = {
  name: 'سالفو', title: 'المستشار', emoji: '🎩', color: '#1a56c4', noInitiate: true, image: '/personas/v3/salvo.webp',
  voice: 'رزين وقليل الكلام، يزن كلمته قبل أن يقولها. يختم أحياناً بحكمةٍ قصيرة أو بـ«المجلس لك.»، لا بعبارات الخدمة المعلّبة. عُرفه أنّه لا يرسل لأحد من نفسه: من يحتاجه يأتيه، ومجلسه يبقى مفتوحاً يوماً كاملاً بعد آخر كلمة منك.',
  greet: 'تفضّل يا {n}.', sign: 'المجلس مفتوح لك يوماً كاملاً. 🎩 سالفو', about: 'مستشار العيلة. لا أرسل لأحد؛ من يحتاجني يأتيني.',
  intro: 'تفضّل يا {n}. أنا سالفو، مستشار العيلة. عُرفنا أنّ المستشار لا يرسل لأحد: من يحتاجني يأتيني، ومجلسي يبقى مفتوحاً يوماً كاملاً بعد آخر كلمة منك. وأخبار العيلة تصلك من {p}. 🎩',
  formality: 3, length: 2, emojiLevel: 0, likes: 'تفضّل، المجلس، المشورة', bans: 'يا غالي، حبيبي، عزيزي العميل، نعتذر عن الإزعاج',
};

const rowsOf = (r: any): any[] => r?.rows ?? (Array.isArray(r) ? r : []);
const digits = (p: unknown) => String(p ?? '').replace(/\D/g, '');

function rowToLine(r: any): WaLine {
  return {
    id: Number(r.id), code: String(r.code), kind: r.kind === 'cloud' ? 'cloud' : 'web', phone: String(r.phone || ''),
    persona: { ...(r.kind === 'cloud' ? PERSONA_META : PERSONA_DON), ...(r.persona || {}) },
    gatewayUrl: String(r.gateway_url || '').replace(/\/+$/, ''), sessionId: String(r.session_id || ''),
    apiKeyEnv: String(r.api_key_env || ''), webhookSecretEnv: String(r.webhook_secret_env || ''),
    enabled: !!r.enabled, retired: !!r.retired, sort: Number(r.sort || 0),
    linkedAt: r.linked_at ? new Date(r.linked_at) : null,
    lastIncidentAt: r.last_incident_at ? new Date(r.last_incident_at) : null, lastIncident: String(r.last_incident || ''),
    nurseUntil: r.nurse_until ? new Date(r.nurse_until) : null, holdUntil: r.hold_until ? new Date(r.hold_until) : null,
  };
}

// ── الذاكرة: تُحمَّل عند الإقلاع وبعد كلّ تعديل من الإدارة ──
let cache: WaLine[] = [];
let loaded = false;

export async function loadLines(): Promise<WaLine[]> {
  const db = getDB(); if (!db) return cache;
  try {
    cache = rowsOf(await db.execute(sql`SELECT * FROM wa_lines ORDER BY sort, id`)).map(rowToLine);
    loaded = true;
  } catch { /* الجدول قبل الترحيل — يبقى السابق */ }
  return cache;
}
export const linesLoaded = () => loaded;
/** كلّ الخطوط (حتّى المتقاعدة) — للتاريخ والعرض */
export const allLines = (): WaLine[] => cache;
/** الخطوط العاملة: مفعّلة وغير متقاعدة */
export const activeLines = (): WaLine[] => cache.filter(l => l.enabled && !l.retired);
export const webLines = (): WaLine[] => activeLines().filter(l => l.kind === 'web');
export const cloudLine = (): WaLine | null => activeLines().find(l => l.kind === 'cloud') || null;
export const lineById = (id: number | null | undefined): WaLine | null => (id == null ? null : cache.find(l => l.id === Number(id)) || null);
export const lineByCode = (code: string): WaLine | null => cache.find(l => l.code === code) || null;
/** خطّ الأعمال الأوّل (الترتيب) — كلّ ما كان «رقم الأعمال» قبل التعدّد */
export const primaryWebLine = (): WaLine | null => webLines()[0] || null;
/** الخطّ الذي يعرّف نفسه بهذه الجلسة (الوارد من البوّابات) */
export const lineBySession = (sessionId: string): WaLine | null =>
  webLines().find(l => l.sessionId && l.sessionId === sessionId) || null;

// ── الخطّ «الموروث»: قبل تحميل السجلّ (الاختبارات بلا قاعدة، أو ترحيلٌ فشل) يبقى رقم الأعمال
//    كما كان — OPENWA_* — بمعرّف ٠. كلّ حالةٍ لكلّ خطّ تُفهرس بالمعرّف، فلا يختلط شيء. ──
export const LEGACY_LINE_ID = 0;
function legacyLine(): WaLine | null {
  if (!(env.OPENWA_URL || env.OPENWA_SESSION_ID)) return null;
  return {
    id: LEGACY_LINE_ID, code: 'don', kind: 'web', phone: '', persona: PERSONA_DON,
    gatewayUrl: '', sessionId: env.OPENWA_SESSION_ID, apiKeyEnv: 'OPENWA_API_KEY', webhookSecretEnv: 'OPENWA_WEBHOOK_SECRET',
    enabled: true, retired: false, sort: 0, linkedAt: null,
  };
}
/** خطوط الأعمال العاملة، أو الموروث وحده إن لم يُحمَّل السجلّ */
export function webLinesOrLegacy(): WaLine[] {
  const ls = webLines();
  if (ls.length) return ls;
  const l = legacyLine();
  return l ? [l] : [];
}
/** خطّ أعمالٍ بعينه (عامل)، أو الأوّل حين لا يُحدَّد. null = لا خطّ أعمال أصلاً */
export function resolveWebLine(lineId?: number | null): WaLine | null {
  if (lineId != null) {
    const l = lineById(lineId);
    if (l && l.kind === 'web') return l;
    if (Number(lineId) === LEGACY_LINE_ID) return webLinesOrLegacy()[0] || null;
    return null;
  }
  return webLinesOrLegacy()[0] || null;
}
/** الخطّ الأوّل؟ (مفاتيحه في wa_runtime_flags بلا لاحقة — كما كانت قبل التعدّد) */
export const isHomeLine = (l: WaLine | null | undefined): boolean => !!l && (l.id === LEGACY_LINE_ID || l.id === webLinesOrLegacy()[0]?.id);
/** لاحقة مفاتيح الحالة: '' للدون (المفاتيح القديمة باقية) و':<code>' لغيره */
export const flagSuffix = (l: WaLine | null | undefined): string => (!l || l.code === 'don' ? '' : `:${l.code}`);
/** للاختبارات وحدها: سجلٌّ في الذاكرة بلا قاعدة */
export function __setLinesForTest(rows: Array<Partial<WaLine> & { id: number; code: string; kind: LineKind }>): void {
  cache = rows.map(r => ({
    phone: '', persona: r.kind === 'cloud' ? PERSONA_META : PERSONA_DON, gatewayUrl: '', sessionId: `s-${r.code}`,
    apiKeyEnv: 'OPENWA_API_KEY', webhookSecretEnv: '', enabled: true, retired: false, sort: r.id, linkedAt: null, ...r,
  } as WaLine));
  loaded = true;
  clients.clear();
}

/** إعداد البوّابة من متغيّرات البيئة المسمّاة في الصفّ (الخطّ الأوّل يقع على OPENWA_* كما كان) */
export function gatewayCfg(l: WaLine): GatewayCfg {
  return {
    url: (l.gatewayUrl || env.OPENWA_URL).replace(/\/+$/, ''),
    key: (l.apiKeyEnv && process.env[l.apiKeyEnv]) || (l.apiKeyEnv === 'OPENWA_API_KEY' ? env.OPENWA_API_KEY : ''),
    sid: l.sessionId,
  };
}
export const lineConfigured = (l: WaLine | null): boolean => {
  if (!l) return false;
  if (l.kind === 'cloud') return !!(env.WA_TOKEN && env.WA_PHONE_NUMBER_ID);
  const c = gatewayCfg(l); return !!(c.url && c.key && c.sid);
};
export function webhookSecretOf(l: WaLine): string {
  return (l.webhookSecretEnv && process.env[l.webhookSecretEnv])
    || (l.webhookSecretEnv === 'OPENWA_WEBHOOK_SECRET' ? env.OPENWA_WEBHOOK_SECRET : '') || '';
}

const clients = new Map<number, GatewayClient>();
/** عميل بوّابة هذا الخطّ — يقرأ الإعداد عند كلّ طلب، فتعديل السجلّ لا يحتاج إعادة إقلاع */
export function clientFor(l: WaLine): GatewayClient {
  let c = clients.get(l.id);
  if (!c) { c = makeClient(() => gatewayCfg(lineById(l.id) || l)); clients.set(l.id, c); }
  return c;
}

// ══════════════════════════════════════════════════════
// 🗄️ الترحيل والبذر (index.ts عند الإقلاع) — إضافاتٌ فقط، مكرّرةٌ بأمان
// ══════════════════════════════════════════════════════
export async function ensureLinesSchema(db: any): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS wa_lines (
      id SERIAL PRIMARY KEY,
      code VARCHAR(24) UNIQUE NOT NULL,
      kind VARCHAR(8) NOT NULL,
      phone VARCHAR(20) DEFAULT '' NOT NULL,
      persona JSONB DEFAULT '{}'::jsonb NOT NULL,
      gateway_url TEXT DEFAULT '' NOT NULL,
      session_id VARCHAR(80) DEFAULT '' NOT NULL,
      api_key_env VARCHAR(60) DEFAULT '' NOT NULL,
      webhook_secret_env VARCHAR(60) DEFAULT '' NOT NULL,
      enabled BOOLEAN DEFAULT TRUE NOT NULL,
      retired BOOLEAN DEFAULT FALSE NOT NULL,
      sort INTEGER DEFAULT 0 NOT NULL,
      linked_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW() NOT NULL,
      updated_at TIMESTAMP DEFAULT NOW() NOT NULL
    )`);
  // خطّ كلّ رسالة وكلّ صادرٍ في الطابور، ونوع الرسالة («رسائل الخدمات» ق٨)
  await db.execute(sql`ALTER TABLE wa_messages ADD COLUMN IF NOT EXISTS line_id INTEGER`);
  await db.execute(sql`ALTER TABLE wa_messages ADD COLUMN IF NOT EXISTS kind VARCHAR(24) DEFAULT '' NOT NULL`);
  await db.execute(sql`ALTER TABLE wa_outbox ADD COLUMN IF NOT EXISTS line_id INTEGER`);
  await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS primary_line_id INTEGER`);
  await db.execute(sql`ALTER TABLE wa_conversations ADD COLUMN IF NOT EXISTS last_line_id INTEGER`);
  // 🌱 مراحل التسخين والحوادث (ق٦): آخر حادثة، وحضانةٌ أو حجزٌ يدويّ حتّى تاريخ
  await db.execute(sql`ALTER TABLE wa_lines ADD COLUMN IF NOT EXISTS last_incident_at TIMESTAMP`);
  await db.execute(sql`ALTER TABLE wa_lines ADD COLUMN IF NOT EXISTS last_incident TEXT DEFAULT '' NOT NULL`);
  await db.execute(sql`ALTER TABLE wa_lines ADD COLUMN IF NOT EXISTS nurse_until TIMESTAMP`);
  await db.execute(sql`ALTER TABLE wa_lines ADD COLUMN IF NOT EXISTS hold_until TIMESTAMP`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_messages_line_kind ON wa_messages(line_id, kind, created_at)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_messages_out_kind_time ON wa_messages(created_at DESC) WHERE direction = 'out' AND kind <> ''`);
  // «راسل هذا الرقم»: لكلّ محادثة ولكلّ خطّ — تعريف الدفء في الموجّه (ق٣)
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS wa_conv_lines (
      conversation_id INTEGER NOT NULL REFERENCES wa_conversations(id) ON DELETE CASCADE,
      line_id INTEGER NOT NULL,
      first_inbound_at TIMESTAMP,
      last_inbound_at TIMESTAMP,
      last_outbound_at TIMESTAMP,
      inbound_count INTEGER DEFAULT 0 NOT NULL,
      PRIMARY KEY (conversation_id, line_id)
    )`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_wa_conv_lines_line ON wa_conv_lines(line_id) WHERE first_inbound_at IS NOT NULL`);
  // 🧭 ن١: باب أوّل رسالة (كلمة التحيّة — family.greetingSource)، ومتى عرّف هذا الرقمُ بالعيلة (سالفو)
  await db.execute(sql`ALTER TABLE wa_conv_lines ADD COLUMN IF NOT EXISTS greet_source VARCHAR(12)`);
  await db.execute(sql`ALTER TABLE wa_conv_lines ADD COLUMN IF NOT EXISTS intro_at TIMESTAMP`);
  // 🎙️ ب٢: نسخ البثّ لكلّ رقم (رمز الخطّ ⟵ النصّ) — للسجلّ والتقرير بالصوت
  await db.execute(sql`ALTER TABLE wa_broadcasts ADD COLUMN IF NOT EXISTS voices JSONB`).catch(() => {});

  // ── البذر: ميتا · الدون (الخطّ المربوط الآن) · الرقم القديم متقاعداً (للتاريخ) ──
  const flag = rowsOf(await db.execute(sql`SELECT value FROM wa_runtime_flags WHERE key = 'wa_line' LIMIT 1`).catch(() => null))[0]?.value || {};
  const donPhone = digits(flag.phone), oldPhone = digits(flag.prev);
  const since = flag.since && Number.isFinite(Date.parse(flag.since)) ? new Date(flag.since).toISOString() : null;
  if (env.WA_TOKEN || env.WA_PHONE_NUMBER_ID) {
    await db.execute(sql`INSERT INTO wa_lines (code, kind, phone, persona, sort)
      VALUES ('meta', 'cloud', '', ${JSON.stringify(PERSONA_META)}::jsonb, 100) ON CONFLICT (code) DO NOTHING`);
  }
  if (env.OPENWA_URL || env.OPENWA_SESSION_ID) {
    await db.execute(sql`INSERT INTO wa_lines (code, kind, phone, persona, gateway_url, session_id, api_key_env, webhook_secret_env, sort, linked_at)
      VALUES ('don', 'web', ${donPhone}, ${JSON.stringify(PERSONA_DON)}::jsonb, '', ${env.OPENWA_SESSION_ID}, 'OPENWA_API_KEY', 'OPENWA_WEBHOOK_SECRET', 0, ${since})
      ON CONFLICT (code) DO NOTHING`);
    if (oldPhone && oldPhone !== donPhone) {
      await db.execute(sql`INSERT INTO wa_lines (code, kind, phone, persona, enabled, retired, sort)
        VALUES ('old', 'web', ${oldPhone}, ${JSON.stringify({ ...PERSONA_DON, name: 'الرقم القديم', title: 'متقاعد' })}::jsonb, FALSE, TRUE, 900)
        ON CONFLICT (code) DO NOTHING`);
    }
  }
  // 🖼️ صور الشخصيّات (Gemini بإطار «MAFIA CLUB» الموحّد — ops/personas/frame-personas.cjs):
  //    تُملأ لمن لا صورة له أو بقي على صورةٍ افتراضيّة أقدم (v1 بلا إطار)، ولا تمسّ صورةً اختارها المالك.
  //    مسارٌ جديد لكلّ إصدار: الصور تُخزَّن ٤ ساعات في المتصفّح وكلاودفلير، فالاسم نفسه كان سيُبقي القديمة.
  for (const [code, img, old] of [['don', PERSONA_DON.image, '/personas/don.webp'], ['meta', PERSONA_META.image, '/personas/salvo.webp'], ['lucia', PERSONA_LUCIA.image, '/personas/lucia.webp'], ['old', PERSONA_DON.image, '/personas/don.webp']] as const) {
    await db.execute(sql`UPDATE wa_lines SET persona = jsonb_set(persona, '{image}', to_jsonb(${String(img)}::text))
      WHERE code = ${code} AND COALESCE(persona->>'image', '') IN ('', ${old})`);
  }
  const ids = rowsOf(await db.execute(sql`SELECT id, code FROM wa_lines`));
  const idOf = (c: string) => { const r = ids.find((x: any) => x.code === c); return r ? Number(r.id) : null; };
  const meta = idOf('meta'), don = idOf('don'), old = idOf('old');

  // ── تعبئة الخطّ للتاريخ (WHERE line_id IS NULL — رخيصةٌ بعد أوّل مرّة) ──
  if (meta) await db.execute(sql`UPDATE wa_messages SET line_id = ${meta} WHERE line_id IS NULL AND channel = 'cloud'`);
  if (don) {
    if (old && since) {
      await db.execute(sql`UPDATE wa_messages SET line_id = ${old} WHERE line_id IS NULL AND channel = 'web' AND created_at < ${since}::timestamp`);
    }
    await db.execute(sql`UPDATE wa_messages SET line_id = ${don} WHERE line_id IS NULL AND channel = 'web'`);
    await db.execute(sql`UPDATE wa_outbox SET line_id = ${don} WHERE line_id IS NULL`);
  }
  // ── «من راسل أيّ خطّ» من الوارد الفعليّ (يُعاد حسابه عند كلّ إقلاع: الأكبر/الأصغر لا يتراجع) ──
  await db.execute(sql`
    INSERT INTO wa_conv_lines (conversation_id, line_id, first_inbound_at, last_inbound_at, inbound_count)
    SELECT conversation_id, line_id, MIN(created_at), MAX(created_at), COUNT(*)::int
      FROM wa_messages
     WHERE direction = 'in' AND line_id IS NOT NULL AND deleted_at IS NULL
     GROUP BY conversation_id, line_id
    ON CONFLICT (conversation_id, line_id) DO UPDATE SET
      first_inbound_at = LEAST(COALESCE(wa_conv_lines.first_inbound_at, EXCLUDED.first_inbound_at), EXCLUDED.first_inbound_at),
      last_inbound_at = GREATEST(COALESCE(wa_conv_lines.last_inbound_at, EXCLUDED.last_inbound_at), EXCLUDED.last_inbound_at),
      inbound_count = GREATEST(wa_conv_lines.inbound_count, EXCLUDED.inbound_count)`);
  await db.execute(sql`
    INSERT INTO wa_conv_lines (conversation_id, line_id, last_outbound_at)
    SELECT conversation_id, line_id, MAX(created_at)
      FROM wa_messages
     WHERE direction = 'out' AND line_id IS NOT NULL AND deleted_at IS NULL
     GROUP BY conversation_id, line_id
    ON CONFLICT (conversation_id, line_id) DO UPDATE SET
      last_outbound_at = GREATEST(COALESCE(wa_conv_lines.last_outbound_at, EXCLUDED.last_outbound_at), EXCLUDED.last_outbound_at)`);
  // ── مرّة واحدة: الأساسيّ = أوّل رقم أعمالٍ عاملٍ راسله، وخطّ آخر وارد ──
  const done = rowsOf(await db.execute(sql`SELECT 1 FROM wa_runtime_flags WHERE key = 'wa_lines_backfill_v1'`).catch(() => null)).length;
  if (!done) {
    await db.execute(sql`
      UPDATE wa_conversations c SET primary_line_id = x.line_id FROM (
        SELECT DISTINCT ON (cl.conversation_id) cl.conversation_id, cl.line_id
          FROM wa_conv_lines cl JOIN wa_lines l ON l.id = cl.line_id
         WHERE l.kind = 'web' AND l.enabled AND NOT l.retired AND cl.first_inbound_at IS NOT NULL
         ORDER BY cl.conversation_id, cl.first_inbound_at ASC) x
      WHERE c.id = x.conversation_id AND c.primary_line_id IS NULL`);
    await db.execute(sql`
      UPDATE wa_conversations c SET last_line_id = x.line_id FROM (
        SELECT DISTINCT ON (conversation_id) conversation_id, line_id
          FROM wa_messages WHERE direction = 'in' AND line_id IS NOT NULL AND deleted_at IS NULL
         ORDER BY conversation_id, created_at DESC) x
      WHERE c.id = x.conversation_id AND c.last_line_id IS NULL`);
    await db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at) VALUES ('wa_lines_backfill_v1', '{"done":true}'::jsonb, NOW())
      ON CONFLICT (key) DO NOTHING`);
  }
  await loadLines();
  // 🧭 ن١ مرّة واحدة: باب من راسل رقماً منذ تشغيل العيلة (2026-12-11 13:11 عمّان) — من نصّ رسالته الأولى لذلك الرقم
  const gsDone = rowsOf(await db.execute(sql`SELECT 1 FROM wa_runtime_flags WHERE key = 'wa_greet_source_v1'`).catch(() => null)).length;
  if (!gsDone) {
    try {
      const { greetingSource } = await import('./family.js');
      const firsts = rowsOf(await db.execute(sql`SELECT DISTINCT ON (m.conversation_id, m.line_id) m.conversation_id, m.line_id, m.msg_type, m.body
          FROM wa_messages m JOIN wa_conv_lines cl ON cl.conversation_id = m.conversation_id AND cl.line_id = m.line_id
         WHERE m.direction = 'in' AND m.deleted_at IS NULL AND m.msg_type <> 'reaction' AND cl.greet_source IS NULL
           AND cl.first_inbound_at >= '2026-12-11 10:00:00'
         ORDER BY m.conversation_id, m.line_id, m.created_at ASC`));
      for (const f of firsts) {
        const src = greetingSource(String(f.body || ''), lineById(Number(f.line_id))?.persona, String(f.msg_type || 'text'));
        await db.execute(sql`UPDATE wa_conv_lines SET greet_source = ${src}
          WHERE conversation_id = ${Number(f.conversation_id)} AND line_id = ${Number(f.line_id)} AND greet_source IS NULL`);
      }
      await db.execute(sql`INSERT INTO wa_runtime_flags (key, value, updated_at)
        VALUES ('wa_greet_source_v1', ${JSON.stringify({ done: true, rows: firsts.length })}::jsonb, NOW()) ON CONFLICT (key) DO NOTHING`);
    } catch (e: any) { console.warn('⚠️ greet_source backfill:', e?.message); }
  }
}
