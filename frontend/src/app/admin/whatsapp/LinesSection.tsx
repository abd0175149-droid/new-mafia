'use client';

// ══════════════════════════════════════════════════════
// 👨‍👩‍👦 العيلة — كلّ رقمٍ فرد (ق٧، context/WA_MULTI_LINE_PLAN.md)
// ══════════════════════════════════════════════════════
// أعلى الشاشة: العيلة نفسها — الوضع، فترة الانتقال ودفء من حجزوا، البارد المحدود، الهديّة، والإعلان.
// ثمّ بطاقة لكلّ رقم: شخصيّته (المحرّر ومعاينة كلامه)، صحّته، مرحلة تسخينه وما ينقصه، سقوف اليوم،
// طابوره، وأزرار القفل والحضانة والحجز والربط. وفي آخرها: فردٌ جديد.

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Check, Loader2, Lock, Megaphone, Plus, QrCode, RefreshCw, Save, ShieldCheck, Sprout, Undo2 } from 'lucide-react';
import { swalConfirm, swalToast } from '@/lib/swal';
import { Badge, Banner, Card, Field, HBar, Setting, Skel, Tile, Toggle } from './wa-ui';

type Fetcher = (path: string, opts?: RequestInit) => Promise<any>;

const STATUS_AR: Record<string, string> = {
  ready: 'متّصل', qr_ready: 'ينتظر الربط', initializing: 'يبدأ…', authenticating: 'يتحقّق…', created: 'لم يبدأ',
  disconnected: 'مفصول', failed: 'فشل', action_required: 'يحتاج إجراءً', unreachable: 'البوّابة لا تستجيب', unknown: '—',
};
const FORMALITY = ['', 'عاميّة قريبة', 'بيضاء مهذّبة', 'رزينة'];
const LENGTH = ['', 'سطر', 'سطر إلى ثلاثة', 'تفصيل'];
const EMOJI = ['في الختام فقط', 'أحياناً', 'بسخاء'];
const NOTE: CSSProperties = { font: '400 13px/20px var(--font-sans)', margin: 0 };
const SMALL: CSSProperties = { font: '500 12px/18px var(--font-sans)', color: 'var(--ink-3, #8a8f98)' };
const until = (iso?: string | null) => (iso && new Date(iso).getTime() > Date.now() ? new Date(iso).toLocaleString('ar-JO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null);
const fill = (t: string, n: string, p: string) => String(t || '').replace(/\{n\}/g, n).replace(/\{p\}/g, p);

function QrImage({ value }: { value: string }) {
  const [Svg, setSvg] = useState<any>(null);
  useEffect(() => {
    if (value.startsWith('data:')) return;
    import('qrcode.react').then((m: any) => setSvg(() => m.QRCodeSVG || m.default)).catch(() => {});
  }, [value]);
  if (value.startsWith('data:')) return <img src={value} alt="رمز ربط واتساب" className="wa-qrimg" />;
  return Svg ? <div className="wa-qrimg"><Svg value={value} size={180} /></div> : <Skel h={200} w={200} />;
}

function Avatar({ p, size = 52 }: { p: any; size?: number }) {
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', flex: 'none', display: 'grid', placeItems: 'center', overflow: 'hidden',
      background: `color-mix(in srgb, ${p.color} 20%, transparent)`, border: `2px solid ${p.color}`, fontSize: size * 0.42 }}>
      {p.image ? <img src={p.image} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span aria-hidden="true">{p.emoji}</span>}
    </div>
  );
}

export default function LinesSection({ apiFetch }: { apiFetch: Fetcher }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    apiFetch('/api/whatsapp/lines').then(setD).catch((e: any) => setErr(e.message || 'تعذّر التحميل'));
  }, [apiFetch]);
  useEffect(() => { load(); const t = setInterval(load, 30_000); return () => clearInterval(t); }, [load]);

  if (err && !d) return <Banner tone="danger">{err}</Banner>;
  if (!d) return <div style={{ display: 'grid', gap: 12 }}><Skel h={120} /><Skel h={220} /><Skel h={220} /></div>;

  return (
    <div style={{ display: 'grid', gap: 'var(--space-4, 16px)' }}>
      <FamilyPanel d={d} apiFetch={apiFetch} reload={load} />
      <SourcesBoard lines={d.lines} apiFetch={apiFetch} />
      {d.lines.filter((l: any) => !l.retired).map((l: any) => <LineCard key={l.id} l={l} all={d.lines} apiFetch={apiFetch} reload={load} />)}
      {d.lines.some((l: any) => l.retired) && (
        <p style={SMALL}>متقاعد (للتاريخ وحده): {d.lines.filter((l: any) => l.retired).map((l: any) => `${l.persona.name} ${l.phone ? '+' + l.phone : ''}`).join('، ')}</p>
      )}
      <AddLine apiFetch={apiFetch} reload={load} />
    </div>
  );
}

// ── العيلة: الوضع، الانتقال، البارد، الهديّة، الإعلان ──────────
function FamilyPanel({ d, apiFetch, reload }: { d: any; apiFetch: Fetcher; reload: () => void }) {
  const f = d.family;
  const [draft, setDraft] = useState<any>(f.settings);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDraft(f.settings); }, [f.settings]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(f.settings);
  const set = (path: string, v: any) => setDraft((x: any) => {
    const n = structuredClone(x); const ks = path.split('.'); let o = n;
    for (const k of ks.slice(0, -1)) o = o[k];
    o[ks[ks.length - 1]] = v; return n;
  });
  const save = async () => {
    setBusy(true);
    try { await apiFetch('/api/whatsapp/channels', { method: 'PUT', body: JSON.stringify({ family: draft }) }); swalToast('حُفظت إعدادات العيلة', 'success'); reload(); }
    catch (e: any) { swalToast(e.message, 'error'); } finally { setBusy(false); }
  };
  const announce = async () => {
    if (!(await swalConfirm('إعلان العيلة الآن؟ يكتب الرقم الأساسيّ لكلّ لاعبٍ بمن لم يراسلهم (بسقوف البثّ)، ويصل إشعارٌ في التطبيق. لا يتكرّر لمن وصله.'))) return;
    setBusy(true);
    try {
      const r = await apiFetch('/api/whatsapp/lines/family/announce', { method: 'POST' });
      swalToast(r.result ? `في الطابور ${r.result.queued} رسالة · ${r.result.pushed} إشعار` : 'لا فرد جديداً لم يُعلَن', 'success'); reload();
    } catch (e: any) { swalToast(e.message, 'error'); } finally { setBusy(false); }
  };
  const t = f.transition;
  return (
    <Card title="👨‍👩‍👦 العيلة" aside={f.on ? 'الوضع مفعّل' : 'الوضع غير مفعّل'}>
      {!f.on && <Banner tone="info" flat>العيلة تعمل حين يُختار وضع «العيلة» في القنوات. حتّى ذلك الحين تبقى الأرقام والشخصيّات جاهزة ولا يتغيّر شيء.</Banner>}
      {!!f.pending?.length && <Banner tone="warn" flat>{f.pending.join(' و')} لم {f.pending.length > 1 ? 'تُربط' : 'يُربط'} بعد. بطاقة التعارف والإعلان والهديّة متوقّفة حتّى {f.pending.length > 1 ? 'تُربط' : 'يُربط'}، ووضع العيلة لا يُشغَّل قبل ذلك.</Banner>}
      <div className="wa-tiles" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, marginBlock: 12 }}>
        <Tile k="دفء من حجز (٣٠ يوماً)" v={`${t.pct}%`} h={`${t.warm} من ${t.booked} · الهدف ${t.target}%`} tone={t.pct >= t.target ? 'ok' : undefined} />
        <Tile k="فترة الانتقال" v={t.active ? 'جارية' : 'منتهية'} h={t.endedAt ? `انتهت ${new Date(t.endedAt).toLocaleDateString('ar-JO')}` : 'رسائل الخدمة من الأساسيّ لمن لم يراسله'} />
        <Tile k="سلّموا على الكلّ" v={f.reward.completeConversations} h={`${f.reward.granted} أخذوا الهديّة · ${f.reward.chips} رقاقة`} tone="gold" />
        <Tile k="الإعلان" v={f.announce.announced.length ? f.announce.announced.join('، ') : '—'} h={f.bulkOpen ? `إشعار: ${f.announce.pushed.join('، ') || '—'}` : 'الجماعيّ مطفأ: رسائل الإعلان تنتظر فتحه'} />
      </div>
      <Setting title="فترة الانتقال" hint={`تلقائيّة: تنتهي حين يبلغ الدفء ${draft.transitionPct}% ممّن حجزوا خلال ٣٠ يوماً.`}>
        <select className="wa-input" value={draft.transition} onChange={e => set('transition', e.target.value)} aria-label="فترة الانتقال">
          <option value="auto">تلقائيّة</option><option value="on">مستمرّة</option><option value="off">منتهية</option>
        </select>
      </Setting>
      <Setting title="هدف الدفء %"><input type="number" className="wa-input num" dir="ltr" min={1} max={100} value={draft.transitionPct} onChange={e => set('transitionPct', Number(e.target.value))} aria-label="هدف الدفء" /></Setting>
      <Setting title="إشعار التطبيق لمن لا يصله رقم" hint="تأكيدٌ أو تذكيرٌ لم يجد رقماً راسله ⟵ إشعارٌ في التطبيق بدل الصمت.">
        <Toggle on={draft.push} onChange={v => set('push', v)} label="إشعار التطبيق" />
      </Setting>
      <Setting title="البارد المحدود" hint={`من رقمٍ ناضج بلا حادثة منذ ${draft.cold.cleanDays} يوماً: ${draft.cold.base} يوميّاً يزيد حتّى ${draft.cold.max}، ورسالة للشخص كلّ ${draft.cold.perPersonDays} يوماً. تأكيد أو فاتورة فقط.`}>
        <Toggle on={draft.cold.enabled} onChange={v => set('cold.enabled', v)} label="البارد المحدود" />
      </Setting>
      {draft.cold.enabled && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <Field label="يوميّاً من" htmlFor="fam-cold-base"><input id="fam-cold-base" type="number" className="wa-input num" dir="ltr" min={0} max={50} value={draft.cold.base} onChange={e => set('cold.base', Number(e.target.value))} /></Field>
          <Field label="حتّى" htmlFor="fam-cold-max"><input id="fam-cold-max" type="number" className="wa-input num" dir="ltr" min={0} max={50} value={draft.cold.max} onChange={e => set('cold.max', Number(e.target.value))} /></Field>
          <Field label="للشخص كلّ (يوم)" htmlFor="fam-cold-pp"><input id="fam-cold-pp" type="number" className="wa-input num" dir="ltr" min={1} max={365} value={draft.cold.perPersonDays} onChange={e => set('cold.perPersonDays', Number(e.target.value))} /></Field>
          <Field label="بلا حادثة منذ (يوم)" htmlFor="fam-cold-clean"><input id="fam-cold-clean" type="number" className="wa-input num" dir="ltr" min={0} max={365} value={draft.cold.cleanDays} onChange={e => set('cold.cleanDays', Number(e.target.value))} /></Field>
        </div>
      )}
      <Setting title="هديّة من سلّم على الكلّ" hint="مرّة واحدة لكلّ لاعب، تلقائيّاً، في محفظته.">
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="number" className="wa-input num" dir="ltr" min={0} max={1000} value={draft.reward.chips} onChange={e => set('reward.chips', Number(e.target.value))} aria-label="عدد الرقائق" />
          <Toggle on={draft.reward.enabled} onChange={v => set('reward.enabled', v)} label="الهديّة" />
        </div>
      </Setting>
      <Setting title="إعلان من ينضمّ" hint="الأساسيّ يكتب لكلّ لاعبٍ بصوته ومعه رابط الفرد الجديد، وإشعارٌ في التطبيق. مرّة لكلّ فرد.">
        <Toggle on={draft.announce} onChange={v => set('announce', v)} label="إعلان من ينضمّ" />
      </Setting>
      <Setting title="سالفو يعرّف بالعيلة" hint="من يكتب لسالفو ولم يراسل الدون ولوتشيا تصله منه رسالةٌ بروابطهما، مرّة للشخص، داخل نافذته، بين ١١ و٩ مساءً.">
        <Toggle on={draft.salvoIntro !== false} onChange={v => set('salvoIntro', v)} label="سالفو يعرّف بالعيلة" />
      </Setting>
      <Setting title="سطر العيلة في رسالة التثبيت" hint="رسالة التثبيت تعرّف بمن لم يراسله الشخص من أرقام الأعمال، عدا الرقم الذي تخرج منه.">
        <Toggle on={draft.confirmFooter !== false} onChange={v => set('confirmFooter', v)} label="سطر العيلة في التثبيت" />
      </Setting>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
        <button type="button" className="wa-btn primary" disabled={!dirty || busy} onClick={save}>{busy ? <Loader2 className="spin" /> : <Save />}حفظ</button>
        {dirty && <button type="button" className="wa-btn ghost" onClick={() => setDraft(f.settings)}><Undo2 />تراجع</button>}
        <span style={{ flex: 1 }} />
        <button type="button" className="wa-btn" disabled={busy || !f.on || !!f.pending?.length} onClick={announce}><Megaphone />أعلن الآن</button>
      </div>
    </Card>
  );
}

// ── 🧭 من أين جاؤوا (ن١): أوّل رسالةٍ لكلّ رقم بكلمة تحيّتها ─────────
// كلّ باب يفتح واتساب بتحيّةٍ مختلفة: بطاقة التطبيق «مرحبا»، صفحة البايو «أهلاً»، الستوري «هلا»،
// بطاقة الطاولة «سلام»، تعريف سالفو «يا هلا»، رسالة التثبيت «يا مرحبا». العدّ: شخصٌ ورقم.
const SRC_ORDER = ['app', 'links', 'push', 'story', 'table', 'salvo', 'confirm', 'greet', 'free', 'media', ''];
function SourcesBoard({ lines, apiFetch }: { lines: any[]; apiFetch: Fetcher }) {
  const [days, setDays] = useState(7);
  const [d, setD] = useState<any>(null);
  useEffect(() => {
    let live = true;
    apiFetch(`/api/whatsapp/lines/sources?days=${days}`).then(r => { if (live) setD(r); }).catch(() => { if (live) setD({ rows: [], labels: {} }); });
    return () => { live = false; };
  }, [apiFetch, days]);
  const shown = lines.filter((l: any) => !l.retired && l.enabled);
  const rows: any[] = d?.rows || [];
  const cell = (src: string, lineId?: number) => rows.filter(r => r.src === src && (lineId == null || r.lineId === lineId)).reduce((a, r) => a + r.n, 0);
  const srcs = SRC_ORDER.filter(s => cell(s) > 0);
  const today = rows.length ? rows[0].day : '';
  const total = rows.reduce((a, r) => a + r.n, 0);
  return (
    <Card title="🧭 من أين جاؤوا" aside={d && total ? `${total} في المدّة` : undefined}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <p style={{ ...SMALL, flex: 1, minWidth: 220, margin: 0 }}>أوّل رسالةٍ لكلّ رقم بكلمة تحيّتها: كلّ بابٍ يفتح واتساب بتحيّةٍ مختلفة. من سلّم على ثلاثة أرقام يُعدّ ثلاثاً.</p>
        <select className="wa-input" value={days} onChange={e => setDays(Number(e.target.value))} aria-label="المدّة">
          <option value={1}>اليوم</option><option value={7}>٧ أيّام</option><option value={14}>١٤ يوماً</option><option value={30}>٣٠ يوماً</option>
        </select>
      </div>
      {!d ? <Skel h={120} /> : !srcs.length ? <p style={NOTE}>لا أحد راسل رقماً لأوّل مرّة في هذه المدّة.</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table className="wa-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>
              <th style={{ textAlign: 'start' }}>الباب</th>
              {shown.map((l: any) => <th key={l.id} title={l.persona.name}>{l.persona.emoji} {l.persona.name}</th>)}
              <th>المجموع</th>
            </tr></thead>
            <tbody>
              {srcs.map(s => (
                <tr key={s || 'none'}>
                  <td>{d.labels?.[s] || s}</td>
                  {shown.map((l: any) => <td key={l.id} className="num" style={{ textAlign: 'center' }}>{cell(s, l.id) || '·'}</td>)}
                  <td className="num" style={{ textAlign: 'center', fontWeight: 700 }}>{cell(s)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {days > 1 && today && <p style={{ ...SMALL, marginTop: 8 }}>آخر يومٍ جاء فيه أحد: {new Date(today + 'T12:00:00').toLocaleDateString('ar-JO', { weekday: 'long', day: 'numeric', month: 'short' })}</p>}
        </div>
      )}
    </Card>
  );
}

// ── بطاقة رقم ───────────────────────────────────────────
function LineCard({ l, all, apiFetch, reload }: { l: any; all: any[]; apiFetch: Fetcher; reload: () => void }) {
  const [open, setOpen] = useState<'' | 'persona' | 'gateway' | 'pair'>('');
  const [busy, setBusy] = useState(false);
  const [pair, setPair] = useState<any>(null);
  const web = l.kind === 'web';
  const h = l.health, st = l.stage, ob = l.outbox, c = l.counts || {};
  const act = async (path: string, body?: any, ok?: string) => {
    setBusy(true);
    try { const r = await apiFetch(`/api/whatsapp/lines/${l.id}/${path}`, { method: 'POST', body: JSON.stringify(body || {}) }); if (ok) swalToast(ok, 'success'); reload(); return r; }
    catch (e: any) { swalToast(e.message, 'error'); return null; } finally { setBusy(false); }
  };
  const statusTone = !web ? (l.configured ? 'ok' : 'warn') : h?.ready ? 'ok' : h?.status === 'qr_ready' ? 'warn' : 'danger';
  const nurse = until(l.nurseUntil), hold = until(l.holdUntil);

  return (
    <section className="wa-card" style={{ borderInlineStart: `4px solid ${l.persona.color}` }} aria-label={`الرقم ${l.persona.name}`}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <Avatar p={l.persona} />
        <div style={{ flex: 1, minWidth: 180 }}>
          <b style={{ font: '800 16px/22px var(--font-sans)' }}>{l.persona.name}<span style={{ fontWeight: 500, color: 'var(--ink-2)' }}>، {l.persona.title}</span></b>
          <div style={SMALL} dir="ltr">{l.phone ? '+' + l.phone : 'بلا هاتف'} · {web ? `بوّابة ${l.code}` : 'ميتا'}</div>
        </div>
        <Badge tone={statusTone as any}>{web ? (STATUS_AR[h?.status] || h?.status || '—') : l.configured ? 'ميتا جاهزة' : 'ميتا غير مهيّأة'}</Badge>
        {!l.enabled && <Badge tone="warn">معطّل</Badge>}
        {l.locked && <Badge tone="danger" title={l.locked}>مقفل</Badge>}
        {st && <Badge tone={st.stage >= 2 ? 'ok' : 'info'}>{st.name}</Badge>}
        {st?.free && <Badge tone="ok">بلا قيود المراحل</Badge>}
        {nurse && <Badge tone="info">حضانة حتّى {nurse}</Badge>}
        {hold && <Badge tone="warn">ردود فقط حتّى {hold}</Badge>}
      </div>

      {web && st && (
        <div style={{ marginTop: 12, display: 'grid', gap: 6 }}>
          <p style={NOTE}>
            عمر الربط {st.ageDays ?? '—'} يوماً · راسله {st.inbound} شخصاً · بلا حادثة منذ {st.cleanDays ?? '—'} يوماً
            {st.next && <> · للمرحلة «{st.nextName}» ينقصه: {st.next.need.join('، ')}</>}
          </p>
          {l.lastIncident && <p style={SMALL}>آخر حادثة: {l.lastIncident} {l.lastIncidentAt ? `(${new Date(l.lastIncidentAt).toLocaleDateString('ar-JO')})` : ''}</p>}
          <HBar label="بثّ اليوم" pct={st.bulkCap ? ((ob?.sentToday?.bulk || 0) / st.bulkCap) * 100 : 0} value={`${ob?.sentToday?.bulk ?? 0}/${st.bulkCap}`} tone={st.bulkCap === 0 ? undefined : 'info'} />
          <HBar label="بديلٌ لرقمٍ آخر" pct={st.failoverCap ? (st.failoverSentToday / st.failoverCap) * 100 : 0} value={`${st.failoverSentToday}/${st.failoverCap}`} />
          <HBar label="بارد محدود" pct={st.coldCap ? (st.coldSentToday / st.coldCap) * 100 : 0} value={`${st.coldSentToday}/${st.coldCap}`} tone="warn" />
        </div>
      )}
      <p style={{ ...SMALL, marginTop: 8 }}>
        راسله {c.warm ?? 0} · جديد هذا الأسبوع {c.new7 ?? 0} · نشط ٧ أيّام {c.active7 ?? 0} · آخر ٢٤ ساعة: وارد {c.in24 ?? 0} وصادر {c.out24 ?? 0}
        {ob?.queued && <> · في الطابور: ردود {ob.queued.reply} · خدمة {ob.queued.timely} · فواتير {ob.queued.invoice} · بثّ {ob.queued.bulk}</>}
      </p>

      {/* 📢 ب١: مفتاح البثّ لهذا الرقم وحده — سالفو داخل مجلسه، وأرقام الأعمال بسقوف مراحلها */}
      {l.bulk && !l.retired && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
          <Toggle on={!!l.bulk.on} label={`البثّ من «${l.persona.name}»`} onChange={async v => {
            const q = v
              ? (web ? `فتح البثّ من «${l.persona.name}»؟ يخرج لمن راسله وحده، بسقف مرحلته وفاصله.` : `فتح البثّ عبر «${l.persona.name}»؟ يصل من مجلسه مفتوحٌ وفيه ساعتان على الأقلّ، بين ١١ و٩ مساءً، ويُقدَّم على غيره.`)
              : `إطفاء البثّ من «${l.persona.name}»؟ ما ينتظر في طابوره يبقى حتّى يُفتح أو تنتهي صلاحيّته.`;
            if (!(await swalConfirm(q))) return;
            setBusy(true);
            try { await apiFetch('/api/whatsapp/channels', { method: 'PUT', body: JSON.stringify({ guard: { bulkLines: { [l.code]: v } } }) }); swalToast(v ? 'فُتح البثّ' : 'أُطفئ البثّ', 'success'); reload(); }
            catch (e: any) { swalToast(e.message, 'error'); } finally { setBusy(false); }
          }} />
          <span style={SMALL}>{l.bulk.set ? (l.bulk.on ? 'مفتوح لهذا الرقم' : 'مطفأ لهذا الرقم') : `يتبع المفتاح العامّ (${l.bulk.on ? 'مفتوح' : 'مطفأ'})`}</span>
        </div>
      )}

      {/* 🔓 رفع قيود المراحل عن هذا الرقم (قرار المالك 2026-12-15): يبثّ لمن راسله بسقف يومٍ ثابت، بلا انتظار العمر ولا الأيّام بلا حادثة */}
      {web && st && !l.retired && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
          <Toggle on={!!st.free} label={`بلا قيود المراحل («${l.persona.name}»)`} onChange={async v => {
            const q = v
              ? `رفع قيود المراحل عن «${l.persona.name}»؟ يبثّ لمن راسله وحده، حتّى ١٠٠ محادثة في اليوم، بلا انتظار العمر ولا الأيّام بلا حادثة. الفاصل والساعات والقفل كما هي.`
              : `إعادة «${l.persona.name}» إلى مراحله؟ يتوقّف بثّه حتّى يبلغ «الدفء».`;
            if (!(await swalConfirm(q))) return;
            setBusy(true);
            try { await apiFetch('/api/whatsapp/channels', { method: 'PUT', body: JSON.stringify({ guard: { stageFree: { [l.code]: v ? 100 : 0 } } }) }); swalToast(v ? 'رُفعت قيود المراحل' : 'عاد إلى مراحله', 'success'); reload(); }
            catch (e: any) { swalToast(e.message, 'error'); } finally { setBusy(false); }
          }} />
          <span style={SMALL}>{st.free ? `يبثّ لمن راسله حتّى ${st.free} في اليوم` : 'على مراحله'}</span>
        </div>
      )}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
        <button type="button" className="wa-btn sm" onClick={() => setOpen(open === 'persona' ? '' : 'persona')} aria-expanded={open === 'persona'}>الشخصيّة</button>
        {web && <button type="button" className="wa-btn sm" onClick={() => setOpen(open === 'gateway' ? '' : 'gateway')} aria-expanded={open === 'gateway'}>البوّابة</button>}
        {web && <button type="button" className="wa-btn sm" disabled={busy} onClick={() => act('check', {}, 'فُحص')}><RefreshCw />فحص</button>}
        {web && !h?.ready && <button type="button" className="wa-btn sm" onClick={() => setOpen(open === 'pair' ? '' : 'pair')}><QrCode />ربط</button>}
        {web && (l.locked
          ? <button type="button" className="wa-btn sm" disabled={busy} onClick={() => act('resume', {}, 'رُفع القفل')}><ShieldCheck />رفع القفل</button>
          : <button type="button" className="wa-btn sm" disabled={busy} onClick={async () => { if (await swalConfirm(`قفل الإرسال من «${l.persona.name}»؟ الرسائل تنتظر في طابوره.`)) act('lock', {}, 'قُفل'); }}><Lock />قفل</button>)}
        {web && (nurse
          ? <button type="button" className="wa-btn sm" disabled={busy} onClick={() => act('nurse', { days: 0 }, 'خرج من الحضانة')}><Sprout />إخراج من الحضانة</button>
          : <button type="button" className="wa-btn sm" disabled={busy} onClick={async () => { if (await swalConfirm(`«${l.persona.name}» إلى الحضانة ٧ أيّام؟ ردودٌ فقط، ولا بثّ ولا بديل.`)) act('nurse', { days: 7 }, 'في الحضانة'); }}><Sprout />حضانة ٧ أيّام</button>)}
        {web && (hold
          ? <button type="button" className="wa-btn sm" disabled={busy} onClick={() => act('hold', { hours: 0 }, 'رُفع الحجز')}>رفع «ردود فقط»</button>
          : <button type="button" className="wa-btn sm" disabled={busy} onClick={() => act('hold', { hours: 24 }, 'ردود فقط ٢٤ ساعة')}>ردود فقط ٢٤ ساعة</button>)}
      </div>

      {open === 'persona' && <PersonaEditor l={l} all={all} apiFetch={apiFetch} reload={reload} />}
      {open === 'gateway' && web && <GatewayEditor l={l} apiFetch={apiFetch} reload={reload} />}
      {open === 'pair' && web && (
        <div style={{ marginTop: 12, display: 'grid', gap: 8, justifyItems: 'start' }}>
          <p style={NOTE}>افتح واتساب الأعمال على هاتف «{l.persona.name}» ⟵ الأجهزة المرتبطة ⟵ ربط جهاز، ثمّ امسح الرمز.</p>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="wa-btn sm primary" disabled={busy} onClick={async () => setPair(await act('pair', { mode: 'qr' }))}>{busy ? <Loader2 className="spin" /> : <QrCode />}رمز QR</button>
            <button type="button" className="wa-btn sm" disabled={busy} onClick={async () => setPair(await act('pair', { mode: 'code', phone: l.phone }))}>رمز اقتران</button>
          </div>
          {pair?.linked && <Banner tone="ok" flat>مربوط: +{pair.phone}</Banner>}
          {pair?.qr && <QrImage value={pair.qr} />}
          {pair?.code && <b dir="ltr" style={{ font: '800 26px/32px var(--font-mono, monospace)', letterSpacing: '.2em' }}>{pair.code}</b>}
        </div>
      )}
    </section>
  );
}

// ── محرّر الشخصيّة ومعاينة كلامها ───────────────────────────
function PersonaEditor({ l, all, apiFetch, reload }: { l: any; all: any[]; apiFetch: Fetcher; reload: () => void }) {
  const [p, setP] = useState<any>({ ...l.persona });
  const [phone, setPhone] = useState(l.phone || '');
  const [enabled, setEnabled] = useState(!!l.enabled);
  const [busy, setBusy] = useState(false);
  const other = all.find((x: any) => x.id !== l.id && !x.retired && x.kind === 'web')?.persona?.name || 'الدون';
  const up = (k: string, v: any) => setP((x: any) => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/whatsapp/lines/${l.id}`, { method: 'PUT', body: JSON.stringify({ persona: p, phone, enabled }) });
      swalToast(`حُفظت «${p.name}»`, 'success'); reload();
    } catch (e: any) { swalToast(e.message, 'error'); } finally { setBusy(false); }
  };
  const txt = (k: string, label: string, hint?: string, area = false, max = 200) => (
    <Field label={label} hint={hint} htmlFor={`p-${l.id}-${k}`}>
      {area
        ? <textarea id={`p-${l.id}-${k}`} className="wa-textarea" maxLength={max} value={p[k] || ''} onChange={e => up(k, e.target.value)} style={{ minHeight: 64 }} />
        : <input id={`p-${l.id}-${k}`} className="wa-input" maxLength={max} value={p[k] || ''} onChange={e => up(k, e.target.value)} />}
    </Field>
  );
  return (
    <div style={{ marginTop: 12, display: 'grid', gap: 10 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
        {txt('name', 'الاسم', undefined, false, 30)}
        {txt('title', 'اللقب', undefined, false, 40)}
        {txt('emoji', 'الرمز', undefined, false, 8)}
        <Field label="اللون" htmlFor={`p-${l.id}-color`}><input id={`p-${l.id}-color`} type="color" className="wa-input" value={p.color || '#1f7a8c'} onChange={e => up('color', e.target.value)} /></Field>
        <Field label="الهاتف (دوليّ)" htmlFor={`p-${l.id}-phone`}><input id={`p-${l.id}-phone`} className="wa-input" dir="ltr" value={phone} onChange={e => setPhone(e.target.value)} placeholder="9627XXXXXXXX" /></Field>
        {txt('image', 'الصورة', '/personas/… أو رابط https', false, 300)}
      </div>
      {txt('voice', 'طريقة الكلام', 'تصفه للبوت: كيف يتكلّم ومن هو', true, 600)}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
        {txt('greet', 'التحيّة', '{n} = اسم اللاعب', false, 120)}
        {txt('sign', 'الختام', undefined, false, 120)}
        {txt('about', 'النبذة على واتساب', 'حتّى ١٣٩ حرفاً', false, 139)}
        {txt('likes', 'كلمات تشبهه', undefined, false, 200)}
        {txt('bans', 'لا يقولها أبداً', undefined, false, 200)}
      </div>
      {txt('intro', 'رسالة التعارف', '{n} اللاعب · {p} رقمه الأساسيّ. يردّ بها حين يسلّم عليه اللاعب أوّل مرّة', true, 500)}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={SMALL}>اللهجة <select className="wa-input" value={p.formality} onChange={e => up('formality', Number(e.target.value))}>{[1, 2, 3].map(i => <option key={i} value={i}>{FORMALITY[i]}</option>)}</select></label>
        <label style={SMALL}>الطول <select className="wa-input" value={p.length} onChange={e => up('length', Number(e.target.value))}>{[1, 2, 3].map(i => <option key={i} value={i}>{LENGTH[i]}</option>)}</select></label>
        <label style={SMALL}>الإيموجي <select className="wa-input" value={p.emojiLevel} onChange={e => up('emojiLevel', Number(e.target.value))}>{[0, 1, 2].map(i => <option key={i} value={i}>{EMOJI[i]}</option>)}</select></label>
        <Toggle on={!!p.fem} onChange={v => up('fem', v)} label="صيغة المؤنّث" /><span style={SMALL}>مؤنّث</span>
        {l.kind === 'cloud' && <><Toggle on={!!p.noInitiate} onChange={v => up('noInitiate', v)} label="لا يبدأ أحداً" /><span style={SMALL}>لا يبدأ أحداً</span></>}
        <Toggle on={enabled} onChange={setEnabled} label="مفعّل" /><span style={SMALL}>مفعّل</span>
      </div>
      <div className="wa-card" style={{ background: 'color-mix(in srgb, ' + (p.color || '#1f7a8c') + ' 8%, transparent)' }} aria-label="معاينة">
        <p style={SMALL}>هكذا يصل كلامه (مع لاعبٍ اسمه سامي، وأساسيّه {other}):</p>
        <p style={{ ...NOTE, whiteSpace: 'pre-line' }}>{fill(p.greet, 'سامي', other)}{'\n'}حجزك يوم الخميس الساعة ٨:٣٠ ✅{p.sign ? '\n' + p.sign : ''}</p>
        {p.intro && <p style={{ ...NOTE, whiteSpace: 'pre-line', marginTop: 8 }}>{fill(p.intro, 'سامي', other)}</p>}
      </div>
      <div><button type="button" className="wa-btn primary" disabled={busy} onClick={save}>{busy ? <Loader2 className="spin" /> : <Check />}حفظ الشخصيّة</button></div>
    </div>
  );
}

// ── البوّابة: العنوان والجلسة وأسماء متغيّرات البيئة (لا قيمها) ──
function GatewayEditor({ l, apiFetch, reload }: { l: any; apiFetch: Fetcher; reload: () => void }) {
  const [g, setG] = useState<any>({ url: l.gateway?.url || '', sessionId: l.gateway?.sessionId || '', apiKeyEnv: l.gateway?.apiKeyEnv || '', webhookSecretEnv: l.gateway?.webhookSecretEnv || '' });
  const [sort, setSort] = useState<number>(l.sort);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await apiFetch(`/api/whatsapp/lines/${l.id}`, { method: 'PUT', body: JSON.stringify({ gateway: g, sort }) }); swalToast('حُفظت البوّابة', 'success'); reload(); }
    catch (e: any) { swalToast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8, alignItems: 'end' }}>
      <Field label="عنوان البوّابة" hint="فارغ = OPENWA_URL" htmlFor={`g-${l.id}-url`}><input id={`g-${l.id}-url`} className="wa-input" dir="ltr" value={g.url} onChange={e => setG({ ...g, url: e.target.value })} placeholder="http://mafia-wa2:2785" /></Field>
      <Field label="معرّف الجلسة" htmlFor={`g-${l.id}-sid`}><input id={`g-${l.id}-sid`} className="wa-input" dir="ltr" value={g.sessionId} onChange={e => setG({ ...g, sessionId: e.target.value })} /></Field>
      <Field label="متغيّر المفتاح" hint={l.gateway?.keyEnvOk ? '✓ موجود في البيئة' : '✗ غير موجود في البيئة'} htmlFor={`g-${l.id}-key`}><input id={`g-${l.id}-key`} className="wa-input" dir="ltr" value={g.apiKeyEnv} onChange={e => setG({ ...g, apiKeyEnv: e.target.value.toUpperCase() })} /></Field>
      <Field label="متغيّر سرّ الخطّاف" hint={l.gateway?.secretEnvOk ? '✓ موجود في البيئة' : '✗ غير موجود في البيئة'} htmlFor={`g-${l.id}-sec`}><input id={`g-${l.id}-sec`} className="wa-input" dir="ltr" value={g.webhookSecretEnv} onChange={e => setG({ ...g, webhookSecretEnv: e.target.value.toUpperCase() })} /></Field>
      <Field label="الترتيب" hint="الأوّل هو الأساسيّ لمن لم يُحدَّد له" htmlFor={`g-${l.id}-sort`}><input id={`g-${l.id}-sort`} type="number" className="wa-input num" dir="ltr" value={sort} onChange={e => setSort(Number(e.target.value))} /></Field>
      <div><button type="button" className="wa-btn primary" disabled={busy} onClick={save}>{busy ? <Loader2 className="spin" /> : <Save />}حفظ</button></div>
    </div>
  );
}

// ── فردٌ جديد ────────────────────────────────────────────
function AddLine({ apiFetch, reload }: { apiFetch: Fetcher; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ code: '', name: '', phone: '', url: '', sessionId: '' });
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/whatsapp/lines', { method: 'POST', body: JSON.stringify({ code: f.code, phone: f.phone, persona: { name: f.name }, gateway: { url: f.url, sessionId: f.sessionId || undefined } }) });
      swalToast('أُضيف الرقم معطّلاً — أكمل شخصيّته وبوّابته ثمّ فعّله', 'success'); setOpen(false); setF({ code: '', name: '', phone: '', url: '', sessionId: '' }); reload();
    } catch (e: any) { swalToast(e.message, 'error'); } finally { setBusy(false); }
  };
  if (!open) return <div><button type="button" className="wa-btn" onClick={() => setOpen(true)}><Plus />فردٌ جديد</button></div>;
  return (
    <Card title="فردٌ جديد" aside="يُضاف معطّلاً">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8, alignItems: 'end' }}>
        <Field label="الرمز" hint="حروف إنجليزيّة صغيرة، مثل lucia" htmlFor="nl-code"><input id="nl-code" className="wa-input" dir="ltr" value={f.code} onChange={e => setF({ ...f, code: e.target.value.toLowerCase() })} /></Field>
        <Field label="الاسم" htmlFor="nl-name"><input id="nl-name" className="wa-input" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="الهاتف (دوليّ)" htmlFor="nl-phone"><input id="nl-phone" className="wa-input" dir="ltr" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} placeholder="9627XXXXXXXX" /></Field>
        <Field label="عنوان البوّابة" htmlFor="nl-url"><input id="nl-url" className="wa-input" dir="ltr" value={f.url} onChange={e => setF({ ...f, url: e.target.value })} placeholder="http://mafia-wa3:2785" /></Field>
        <Field label="معرّف الجلسة" hint="فارغ = mafia-<الرمز>" htmlFor="nl-sid"><input id="nl-sid" className="wa-input" dir="ltr" value={f.sessionId} onChange={e => setF({ ...f, sessionId: e.target.value })} /></Field>
      </div>
      <p style={{ ...SMALL, marginTop: 8 }}>متغيّرا البيئة يُسمّيان تلقائيّاً OPENWA_&lt;الرمز&gt;_API_KEY و…_WEBHOOK_SECRET، ويُضافان في الخادم قبل التفعيل.</p>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button type="button" className="wa-btn primary" disabled={busy || !/^[a-z][a-z0-9_]{1,23}$/.test(f.code) || !f.name.trim()} onClick={add}>{busy ? <Loader2 className="spin" /> : <Plus />}إضافة</button>
        <button type="button" className="wa-btn ghost" onClick={() => setOpen(false)}>إلغاء</button>
      </div>
    </Card>
  );
}
