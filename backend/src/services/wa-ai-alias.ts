// ══════════════════════════════════════════════════════
// 🪪 اسمٌ بديل يُرسَل للنموذج وحده (قرار المالك 2026-12-11)
// ──────────────────────────────────────────────────────
// مرشّحُ جوجل الإلزاميّ يرفض أيَّ طلبٍ فيه كلماتٌ بعينها (promptFeedback.blockReason =
// PROHIBITED_CONTENT) ولا يُطفأ من الإعدادات. عميلةٌ اسمها يحوي كلمةً كهذه صار البوت يصمت
// عنها في كلّ رسالة، لأنّ اسمها في بطاقتها وفي سجلّ المحادثة.
//
// الاستبدال يمسّ ما يذهب إلى النموذج فقط: الموجّه وبطاقة العميل والسجلّ ونتائج الأدوات.
// حسابُ اللاعب ورسائلُ القاعدة والفواتير تبقى كما هي.
//
// المصدر: wa_runtime_flags.key = 'wa_ai_name_aliases'
//   { "entries": [{ "playerId": 1766, "convId": 1578, "from": ["Loli"], "to": "لين" }] }
// القاعدة تنطبق إن طابقت المحادثةُ convId أو طابق لاعبُها playerId.
// ══════════════════════════════════════════════════════
import { sql } from 'drizzle-orm';
import { getDB } from '../config/db.js';

export const AI_ALIAS_FLAG = 'wa_ai_name_aliases';

export interface AliasEntry { playerId?: number; convId?: number; from: string[]; to: string }
export type AliasFn = (s: string) => string;

let cache: { at: number; list: AliasEntry[] } | null = null;
const TTL_MS = 60_000;

async function loadEntries(): Promise<AliasEntry[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.list;
  let list: AliasEntry[] = [];
  const db = getDB();
  if (db) {
    const r: any = await db.execute(sql`SELECT value FROM wa_runtime_flags WHERE key = ${AI_ALIAS_FLAG} LIMIT 1`);
    const v = (r?.rows ?? r ?? [])[0]?.value;
    if (Array.isArray(v?.entries)) list = v.entries;
  }
  cache = { at: Date.now(), list };
  return list;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** دالّة الاستبدال لهذه المحادثة، أو null إن لم تنطبق قاعدة */
export function makeAliasFn(list: AliasEntry[], conv: { id?: number | null; playerId?: number | null }): AliasFn | null {
  const rules: Array<[RegExp, string]> = [];
  for (const e of list || []) {
    if (!e || typeof e.to !== 'string' || !Array.isArray(e.from)) continue;
    const byConv = e.convId != null && conv.id != null && Number(e.convId) === Number(conv.id);
    const byPlayer = e.playerId != null && conv.playerId != null && Number(e.playerId) === Number(conv.playerId);
    if (!byConv && !byPlayer) continue;
    for (const f of e.from) {
      const w = String(f || '').trim();
      if (w) rules.push([new RegExp(escapeRe(w), 'gi'), e.to]);
    }
  }
  if (!rules.length) return null;
  return (s: string) => rules.reduce((acc, [re, to]) => acc.replace(re, to), s);
}

export async function aiAliasFor(conv: { id?: number | null; playerId?: number | null } | null | undefined): Promise<AliasFn | null> {
  if (!conv) return null;
  try { return makeAliasFn(await loadEntries(), conv); } catch { return null; }
}

/** كلّ نصٍّ داخل قيمةٍ متداخلة (نتيجة أداة) */
export function aliasDeep<T>(v: T, fn: AliasFn): T {
  if (typeof v === 'string') return fn(v) as any;
  if (Array.isArray(v)) return v.map(x => aliasDeep(x, fn)) as any;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const o: any = {};
    for (const [k, x] of Object.entries(v as any)) o[k] = aliasDeep(x, fn);
    return o;
  }
  return v;
}

/**
 * سجلّ Gemini: نصوص الأدوار ونتائج الأدوات فقط. جزءٌ يحمل توقيعَ تفكير أو استدعاءَ أداة
 * يُعاد حرفيّاً — جيميناي ٣ يرفض جزءاً من ردّه عُدِّل.
 */
export function aliasContents(contents: any[], fn: AliasFn): any[] {
  return (contents || []).map((c: any) => ({
    ...c,
    parts: (c?.parts || []).map((p: any) => {
      if (!p || p.thoughtSignature || p.functionCall) return p;
      if (typeof p.text === 'string') return { ...p, text: fn(p.text) };
      if (p.functionResponse) return { ...p, functionResponse: aliasDeep(p.functionResponse, fn) };
      return p;
    }),
  }));
}

/** رفضُ المرشّح: سببه من promptFeedback أو من finishReason، وإلا null */
export function geminiBlockReason(data: any): string | null {
  const pf = data?.promptFeedback?.blockReason;
  if (pf) return String(pf);
  const fr = data?.candidates?.[0]?.finishReason;
  if (fr && ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'IMAGE_SAFETY', 'RECITATION'].includes(String(fr))) return String(fr);
  return null;
}
