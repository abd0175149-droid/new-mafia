// ══════════════════════════════════════════════════════
// 🩹 ردم: أحداث بوّابة رقم الأعمال التي لم تصل الخادم (2026-12-11)
// ══════════════════════════════════════════════════════
// السبب: بوّابة لوتشيا (mafia-wa2) وبوّابة الدون كانتا تعملان على نفس طابور
// BullMQ ‏(bull:webhook-queue) في redis الخادم، لأنّ REDIS_HOST=redis يُحلّ على
// الشبكة المشتركة mafia-prod_default إلى redis المافيا لا إلى redis البوّابة.
// عامل لوتشيا كان يسحب بعض أحداث الدون ويُسقطها («webhook removed…»):
// 12 وارد، 14 صادر، 44 حالة، 5 أصوات استفتاء — من 10:55 إلى 13:34 UTC.
//
// المدخلات (تُستخرج من قاعدة البوّابة على الخادم، سطر JSON لكلّ رسالة):
//   in.jsonl  {id, chatId, body, timestamp, quotedId?, bump?, lineId?}   الواردة الضائعة
//   (lineId: الخطّ الذي وصلت عليه — بلا قيمة: خطّ آخر واردٍ في المحادثة)
//   st.jsonl  {id, status}                                       حالة الصادر عند البوّابة
// الواردة تُخزَّن «مستوردة» بوقتها الأصليّ: بلا بوت ولا إشعار ولا ردّ متأخّر.
// bump=true ⟵ تُعدّ غير مقروءة في محادثتها ليراها الموظّف.
//
// التشغيل (داخل حاوية الخادم):
//   npx tsx src/scripts/backfill-lost-webhooks.ts /tmp/in.jsonl /tmp/st.jsonl           ← معاينة
//   npx tsx src/scripts/backfill-lost-webhooks.ts /tmp/in.jsonl /tmp/st.jsonl --apply   ← تنفيذ

import fs from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { connectDB, getDB } from '../config/db.js';
import { waMessages } from '../schemas/admin.schema.js';
import { normalizeAnyPhone } from '../utils/phone.util.js';
import { toMetaMessage, applyWebStatus } from '../services/wa-transport/web.inbound.js';
import { ingestInbound } from '../services/whatsapp-inbox.service.js';

const APPLY = process.argv.includes('--apply');
const [inFile, stFile] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const readJsonl = (f?: string): any[] =>
  f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').map(s => s.trim()).filter(Boolean).map(s => JSON.parse(s)) : [];
const rows = (r: any) => (r?.rows ?? r ?? []) as any[];
const short = (id: string) => String(id).slice(-12);

async function main() {
  await connectDB();
  const db = getDB();
  if (!db) throw new Error('DB unavailable');
  console.log(APPLY ? '— تنفيذ —' : '— معاينة (بلا --apply لا يُكتب شيء) —');

  let restored = 0, bumped = 0;
  for (const d of readJsonl(inFile)) {
    const [dup] = await db.select({ id: waMessages.id }).from(waMessages).where(eq(waMessages.wamid, d.id)).limit(1);
    if (dup) { console.log(`= موجودة أصلاً ${short(d.id)}`); continue; }

    const [ident] = rows(await db.execute(sql`SELECT phone FROM wa_identities WHERE lid = ${d.chatId} AND phone IS NOT NULL LIMIT 1`));
    const phone = String(d.chatId).endsWith('@c.us') ? String(d.chatId).split('@')[0] : ident?.phone;
    const norm = phone ? normalizeAnyPhone(String(phone)) : null;
    if (!norm) { console.log(`✗ رقمٌ غير معروف لـ ${d.chatId} — تُترك`); continue; }
    const [conv] = rows(await db.execute(sql`SELECT id, display_name FROM wa_conversations WHERE phone = ${norm.local} LIMIT 1`));
    if (!conv) { console.log(`✗ لا محادثة لـ ${norm.local} — تُترك`); continue; }
    const [sib] = rows(await db.execute(sql`SELECT line_id FROM wa_messages
      WHERE conversation_id = ${conv.id} AND direction = 'in' AND line_id IS NOT NULL ORDER BY id DESC LIMIT 1`));
    const lineId = d.lineId != null ? Number(d.lineId) : sib?.line_id != null ? Number(sib.line_id) : null;
    const at = new Date(Number(d.timestamp) * 1000);
    console.log(`+ ${norm.local} (${conv.display_name || '—'}) ${at.toISOString().slice(11, 19)}Z خطّ ${lineId ?? '—'}${d.bump ? ' ★غير مقروءة' : ''}: ${String(d.body).slice(0, 50)}`);
    if (!APPLY) continue;

    const msg = toMetaMessage({ id: d.id, chatId: d.chatId, type: 'text', body: d.body, timestamp: d.timestamp,
      ...(d.quotedId ? { quotedMessage: { id: d.quotedId } } : {}) }, String(phone).replace(/\D/g, ''), null);
    await ingestInbound(msg, [], 'web', { webChatId: d.chatId, phoneVerified: true, imported: true,
      ...(lineId != null ? { lineId } : {}) });
    const [saved] = await db.select({ id: waMessages.id, conversationId: waMessages.conversationId })
      .from(waMessages).where(eq(waMessages.wamid, d.id)).limit(1);
    if (!saved) { console.log(`  ✗ لم تُخزَّن`); continue; }
    restored++;
    // سجلّ الخطوط لا يُحمَّل في عمليّة السكربت ⟵ ingestInbound يكتب line_id فارغاً ولا يلمس wa_conv_lines
    if (lineId != null) {
      await db.execute(sql`UPDATE wa_messages SET line_id = ${lineId} WHERE id = ${saved.id} AND line_id IS NULL`);
      await db.execute(sql`INSERT INTO wa_conv_lines (conversation_id, line_id, first_inbound_at, last_inbound_at, inbound_count)
        VALUES (${saved.conversationId}, ${lineId}, ${at}, ${at}, 1)
        ON CONFLICT (conversation_id, line_id) DO UPDATE SET
          first_inbound_at = LEAST(COALESCE(wa_conv_lines.first_inbound_at, EXCLUDED.first_inbound_at), EXCLUDED.first_inbound_at),
          last_inbound_at = GREATEST(COALESCE(wa_conv_lines.last_inbound_at, EXCLUDED.last_inbound_at), EXCLUDED.last_inbound_at),
          inbound_count = wa_conv_lines.inbound_count + 1`);
    }
    if (d.bump) {
      await db.execute(sql`UPDATE wa_conversations SET
          unread_count = unread_count + 1, unread_web = unread_web + 1, status = 'open',
          last_message_preview = CASE WHEN last_message_at IS NULL OR last_message_at <= ${at} THEN ${String(d.body).slice(0, 120)} ELSE last_message_preview END,
          last_message_at = GREATEST(last_message_at, ${at}), updated_at = NOW()
        WHERE id = ${saved.conversationId}`);
      bumped++;
    }
  }

  let statuses = 0;
  for (const s of readJsonl(stFile)) {
    const [row] = await db.select({ status: waMessages.status }).from(waMessages).where(eq(waMessages.wamid, s.id)).limit(1);
    if (!row || row.status === s.status || row.status === 'read' || (row.status === 'delivered' && s.status !== 'read')) continue;
    console.log(`~ ${short(s.id)}: ${row.status} ⟵ ${s.status}`);
    if (APPLY && await applyWebStatus(s.id, s.status)) statuses++;
  }

  console.log(APPLY ? `تمّ: ${restored} رسالة، ${bumped} غير مقروءة، ${statuses} حالة` : 'معاينة فقط');
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
