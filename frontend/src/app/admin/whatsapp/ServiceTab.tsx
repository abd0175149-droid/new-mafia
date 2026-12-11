'use client';

// ══════════════════════════════════════════════════════
// 📮 رسائل الخدمات — ما يرسله النادي بنفسه، وأين وصل (ق٨، context/WA_MULTI_LINE_PLAN.md)
// ══════════════════════════════════════════════════════
// سؤال الموظّف ليلة اللعب: «هل وصل التثبيت لكلّ من حجز؟ مَن لم يصله شيء؟»
// فوق: أرقام النافذة كلّها. ثمّ شرائح الحالة والنوع والفعاليّة، ثمّ الرسائل مجمّعةً بفعاليّتها.
// «لم تصل» = لم يجد الموجّه رقماً يصل اللاعب، و«إشعار» = ذهبت إلى التطبيق بدل واتساب.
// الضغط على صفّ يفتح المحادثة.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, Snowflake, Smartphone } from 'lucide-react';
import { Badge, Banner, Card, Chip, Empty, HBar, PageHead, Seg, Skel, Tile, type Tone } from './wa-ui';
import { fmtDay, fmtTime, intlPhone } from './wa-lib';

type Fetcher = (path: string, opts?: RequestInit) => Promise<any>;
type Bucket = 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'undelivered' | 'push';
interface Row {
  id: number; conversationId: number; kind: string; bucket: Bucket; status: string; channel: string; lineId: number | null;
  at: string; dueAt: string | null; attempts: number; error: string; body: string; cold: boolean;
  name: string; phone: string; playerId: number | null; activityId: number | null; activityName: string | null;
  push: { deliveredAt: string | null; openedAt: string | null; readAt: string | null } | null;
}
interface Data {
  hours: number; kinds: Record<string, { ar: string; emoji: string }>; totals: Record<string, number>;
  byKind: Array<{ kind: string; ar: string; emoji: string; total: number } & Record<Bucket, number>>;
  activities: Array<{ id: number; name: string; date: string; total: number; bad: number }>;
  rows: Row[]; truncated: boolean;
}
interface LineBrief { id: number; name: string; emoji: string; color: string }

const BUCKET: Record<Bucket, { ar: string; tone: Tone }> = {
  queued: { ar: 'في الطابور', tone: 'info' },
  sent: { ar: 'خرجت', tone: 'web' },
  delivered: { ar: 'وصلت', tone: 'ok' },
  read: { ar: 'قُرئت', tone: 'ok' },
  failed: { ar: 'فشلت', tone: 'danger' },
  undelivered: { ar: 'لم تصل', tone: 'danger' },
  push: { ar: 'إشعار التطبيق', tone: 'violet' },
};
const ORDER: Bucket[] = ['undelivered', 'failed', 'queued', 'sent', 'delivered', 'read', 'push'];
const WINDOWS = [['6', '٦ ساعات'], ['24', 'يوم'], ['48', 'يومان'], ['168', 'أسبوع']] as const;
const n = (v: number | undefined) => (v || 0).toLocaleString('en');
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

/** حالة الإشعار البديل على الهاتف (ق٩) — أبعد ما بلغه */
function pushState(p: Row['push']): { ar: string; tone: Tone; at: string | null } {
  if (p?.readAt) return { ar: 'قُرئ', tone: 'ok', at: p.readAt };
  if (p?.openedAt) return { ar: 'فُتح', tone: 'ok', at: p.openedAt };
  if (p?.deliveredAt) return { ar: 'وصل الهاتف', tone: 'info', at: p.deliveredAt };
  return { ar: 'لم يؤكّد الهاتف', tone: 'warn', at: null };
}

const PUSH_TYPE_AR: Record<string, string> = {
  wa_fallback: 'بديل واتساب', booking_confirmed: 'تأكيد حجز', reminder: 'تذكير', custom: 'من صفحة الإشعارات',
  new_activity: 'فعاليّة جديدة', game_ended: 'نهاية لعبة', game_over: 'نهاية لعبة', friend_booked: 'صديقك حجز',
  level_up: 'ترقية مستوى', rank_up: 'صعود رتبة', rank_down: 'نزول رتبة', rank_bonus: 'مكافأة رتبة', promoted: 'ترقية',
  comeback: 'اشتقنالك', wa_family: 'العيلة', chips: 'رقاقات', survey: 'استبيان', feedback_survey: 'استبيان التجربة',
  experience_review: 'تقييم التجربة', whatsapp: 'محادثة واتساب', order_status: 'طلب المنيو', service_done: 'خدمة المكان',
  loyalty_reminder: 'تذكير الولاء', loyalty_missed: 'فاتك ختم', loyalty_stamp: 'ختم الولاء', loyalty_reset: 'تصفير الولاء',
  loyalty_reward: 'جائزة الولاء', wa_reward: 'مكافأة واتساب', activity_started: 'بدأت الفعاليّة',
  activity_schedule: 'موعد الفعاليّة', penalty: 'عقوبة', no_show: 'غياب', group_invite: 'دعوة مجموعة', wa_health: 'صحّة واتساب',
};
interface Batch {
  id: number; type: string; title: string; body: string; source: 'admin' | 'auto'; target: string; by: string;
  recipients: number; withDevice: number; sent: number; tracked: number; delivered: number; opened: number; read: number;
  createdAt: string | null; finishedAt: string | null;
}

/** إرسالةٌ جماعيّة: لمن، وكم وصل وفُتح وقُرئ — النسبة من «أُرسل» (من قبله المزوّد) */
function BatchRow({ b }: { b: Batch }) {
  const base = b.sent || b.tracked;
  return (
    <div className="wa-push-batch">
      <div className="hd">
        <b>{b.title || '—'}</b>
        <span>{b.createdAt ? `${fmtDay(b.createdAt)} ${fmtTime(b.createdAt)}` : ''}</span>
      </div>
      <div className="meta">
        <Badge tone={b.source === 'admin' ? 'gold' : 'info'}>{b.source === 'admin' ? 'من صفحة الإشعارات' : `تلقائيّ · ${PUSH_TYPE_AR[b.type] || b.type}`}</Badge>
        {b.target && <span>{b.target}</span>}
        {b.by && <span>أرسلها {b.by}</span>}
      </div>
      {b.body && <p className="body">{b.body}</p>}
      <div className="nums">
        المستهدفون {n(b.recipients)} · لهم جهاز {n(b.withDevice)} · أُرسل {n(b.sent)}
        {!b.finishedAt && <> · <b>يُرسَل الآن…</b></>}
      </div>
      <HBar label="وصل" pct={pct(b.delivered, base)} value={`${pct(b.delivered, base)}% · ${n(b.delivered)}`} tone={base && pct(b.delivered, base) < 60 ? 'danger' : 'info'} />
      <HBar label="فُتح" pct={pct(b.opened, base)} value={`${pct(b.opened, base)}% · ${n(b.opened)}`} tone="gold" />
      <HBar label="قُرئ" pct={pct(b.read, base)} value={`${pct(b.read, base)}% · ${n(b.read)}`} />
    </div>
  );
}
const secs = (v: number | null) => (v == null ? '—' : v < 60 ? `${v} ث` : v < 3600 ? `${Math.round(v / 60)} د` : `${Math.round(v / 3600)} س`);

/** 📬 متابعة الإشعارات: لكلّ نوع — أُرسل، وصل الهاتف، فُتح، قُرئ (الإشعارات الفرديّة) */
function PushReceipts({ apiFetch }: { apiFetch: Fetcher }) {
  const [days, setDays] = useState<'1' | '7' | '30'>('7');
  const [src, setSrc] = useState<'' | 'admin' | 'auto'>('');
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setD(null);
    apiFetch(`/api/whatsapp/push-receipts?days=${days}`)
      .then((r: any) => { if (live) { setD(r); setErr(null); } })
      .catch((e: any) => { if (live) setErr(e?.message || 'تعذّر الجلب'); });
    return () => { live = false; };
  }, [apiFetch, days]);
  const T = d?.total || { sent: 0, delivered: 0, opened: 0, read: 0 };
  const batches: Batch[] = (d?.batches || []).filter((b: Batch) => !src || b.source === src);
  return (
    <div className="wa-service">
      <PageHead title="إشعارات التطبيق" sub="أُرسل لا يعني وصل: كلّ إشعار يردّ من الهاتف حين يصله وحين يُضغط — الفرديّ والجماعيّ.">
        <Seg label="النافذة" value={days} onChange={setDays} options={[['1', 'يوم'], ['7', 'أسبوع'], ['30', 'شهر']] as const} />
      </PageHead>
      {err && <Banner tone="danger">{err}</Banner>}
      <div className="wa-kpis">
        {!d ? Array.from({ length: 4 }, (_, i) => <Skel key={i} h={84} />) : <>
          <Tile k="أُرسل" v={n(T.sent)} h="قبله مزوّد الإشعارات" />
          <Tile k="وصل الهاتف" v={`${pct(T.delivered, T.sent)}%`} tone={pct(T.delivered, T.sent) >= 80 ? 'ok' : 'danger'} h={`${n(T.delivered)} من ${n(T.sent)}`} />
          <Tile k="فُتح" v={`${pct(T.opened, T.sent)}%`} h={`${n(T.opened)} ضغطة`} />
          <Tile k="قُرئ في «إشعاراتي»" v={`${pct(T.read, T.sent)}%`} tone="gold" h={`${n(T.read)} إشعاراً`} />
        </>}
      </div>
      {d && (
        <Card title="الإرسالات الجماعيّة" aside="من صفحة الإشعارات والتلقائيّ — الأحدث أوّلاً">
          <Seg label="المصدر" value={src} onChange={setSrc} options={[['', 'الكلّ'], ['admin', 'من صفحة الإشعارات'], ['auto', 'تلقائيّ']] as const} />
          {!batches.length
            ? <Empty title="لا إرسالات جماعيّة في هذه النافذة">متابعة الجماعيّ تبدأ مع هذا التحديث: كلّ إرسالةٍ من صفحة الإشعارات تظهر هنا بأعدادها.</Empty>
            : batches.map(b => <BatchRow key={b.id} b={b} />)}
        </Card>
      )}
      {d && !d.byType.length && <Empty title="لا إشعارات في هذه النافذة">الإيصالات تبدأ مع إصدار المتابعة.</Empty>}
      {d && !!d.byType.length && (
        <Card title="بالنوع" aside="وصل · فُتح · متوسّط زمن الوصول">
          {d.byType.map((t: any) => (
            <div key={t.type} className="wa-push-type">
              <div className="hd"><b>{PUSH_TYPE_AR[t.type] || t.type}</b><span>{n(t.sent)} أُرسل · وسيط الوصول {secs(t.med_deliver_sec)}</span></div>
              <HBar label="وصل" pct={pct(t.delivered, t.sent)} value={`${pct(t.delivered, t.sent)}%`} tone={pct(t.delivered, t.sent) < 60 ? 'danger' : 'info'} />
              <HBar label="فُتح" pct={pct(t.opened, t.sent)} value={`${pct(t.opened, t.sent)}%`} tone="gold" />
              <HBar label="قُرئ" pct={pct(t.read, t.sent)} value={`${pct(t.read, t.sent)}%`} />
            </div>
          ))}
        </Card>
      )}
      {d && !!d.platforms.length && (
        <Card title="أين وصل">
          <div className="wa-chips">
            {d.platforms.map((p: any) => <Badge key={p.platform}>{({ android: 'أندرويد', ios: 'آيفون', web: 'المتصفّح', unknown: 'غير معروف' } as Record<string, string>)[p.platform] || p.platform} · {n(p.n)}</Badge>)}
          </div>
        </Card>
      )}
    </div>
  );
}

export default function ServiceTab({ apiFetch, onOpenConv, initialView = 'wa' }: { apiFetch: Fetcher; onOpenConv: (id: number) => void; initialView?: 'wa' | 'push' }) {
  // ?view=push يفتح «إشعارات التطبيق» مباشرة (الرابط من صفحة الإشعارات بعد الإرسال) —
  // الصفحة تقرؤه قبل تنظيف الرابط وتمرّره؛ قراءته هنا كانت تجد الرابط نظيفاً فيفتح «رسائل واتساب»
  const [view, setView] = useState<'wa' | 'push'>(initialView);
  return (
    <div className="wa-service">
      <Seg block label="العرض" value={view} onChange={setView} options={[['wa', 'رسائل واتساب'], ['push', 'إشعارات التطبيق']] as const} />
      {view === 'wa' ? <ServiceMessages apiFetch={apiFetch} onOpenConv={onOpenConv} /> : <PushReceipts apiFetch={apiFetch} />}
    </div>
  );
}

function ServiceMessages({ apiFetch, onOpenConv }: { apiFetch: Fetcher; onOpenConv: (id: number) => void }) {
  const [hours, setHours] = useState<'6' | '24' | '48' | '168'>('24');
  const [bucket, setBucket] = useState<Bucket | ''>('');
  const [kind, setKind] = useState('');
  const [act, setAct] = useState(0);
  const [q, setQ] = useState('');
  const [qLive, setQLive] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [lines, setLines] = useState<Map<number, LineBrief>>(new Map());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const p = new URLSearchParams({ hours });
      if (bucket) p.set('status', bucket);
      if (kind) p.set('kind', kind);
      if (act) p.set('activityId', String(act));
      if (qLive) p.set('q', qLive);
      const r = await apiFetch(`/api/whatsapp/service-messages?${p}`);
      setData(r); setErr(null);
    } catch (e: any) { setErr(e?.message || 'تعذّر الجلب'); }
    finally { setBusy(false); }
  }, [apiFetch, hours, bucket, kind, act, qLive]);

  useEffect(() => { void load(); }, [load]);
  // ليلة اللعب تتحرّك الحالات كلّ دقيقة — تحديثٌ هادئ كلّ ٣٠ ثانية والصفحة ظاهرة
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => { const t = setTimeout(() => setQLive(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    apiFetch('/api/whatsapp/lines/brief').then((r: any) => {
      setLines(new Map((r?.lines || []).map((l: any) => [Number(l.id), l])));
    }).catch(() => {});
  }, [apiFetch]);

  const T = data?.totals || {};
  const bad = (T.undelivered || 0) + (T.failed || 0);
  const groups = useMemo(() => {
    const out: Array<{ key: string; title: string; sub: string; rows: Row[] }> = [];
    const byKey = new Map<string, Row[]>();
    for (const r of data?.rows || []) {
      const k = r.activityId ? `a${r.activityId}` : 'none';
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k)!.push(r);
    }
    const actOf = new Map((data?.activities || []).map(a => [`a${a.id}`, a]));
    for (const [k, rows] of Array.from(byKey.entries())) {
      const a = actOf.get(k);
      out.push({
        key: k,
        title: a ? a.name : rows[0]?.activityName || (k === 'none' ? 'بلا فعاليّة' : 'فعاليّة'),
        sub: a ? `${fmtDay(a.date)} · ${fmtTime(a.date)}` : 'نقاط، رموز، ردود آليّة…',
        rows,
      });
    }
    // الفعاليّات بترتيب موعدها (الأقرب فوق)، و«بلا فعاليّة» آخراً
    return out.sort((x, y) => (x.key === 'none' ? 1 : y.key === 'none' ? -1
      : new Date(actOf.get(y.key)?.date || 0).getTime() - new Date(actOf.get(x.key)?.date || 0).getTime()));
  }, [data]);

  const lineChip = (id: number | null, ch: string) => {
    if (ch === 'push') return <Badge tone="violet"><Smartphone size={12} />التطبيق</Badge>;
    if (ch === 'cloud') return <Badge tone="meta">ميتا</Badge>;
    const l = id != null ? lines.get(id) : null;
    return l ? <span className="wa-linechip" style={{ ['--lc' as any]: l.color || 'var(--gold)' }}>{l.emoji} {l.name}</span> : null;
  };

  return (
    <div className="wa-service">
      <PageHead title="رسائل الخدمات" sub="ما يرسله النادي بنفسه: تثبيت، تذكير، فاتورة، إلغاء… وهل وصل.">
        <Seg label="النافذة" value={hours} onChange={setHours} options={WINDOWS} />
        <button type="button" className="wa-btn sm" onClick={() => void load()} disabled={busy} aria-label="تحديث">
          <RefreshCw className={busy ? 'spin' : undefined} />تحديث
        </button>
      </PageHead>

      {err && <Banner tone="danger">{err}</Banner>}
      {bad > 0 && !bucket && (
        <Banner tone="warn" action="اعرضها" onAction={() => setBucket(T.undelivered ? 'undelivered' : 'failed')}>
          {n(bad)} رسالة لم تصل أصحابها في هذه النافذة. افتح كلّ واحدة وتابعها بنفسك أو باتّصال.
        </Banner>
      )}

      <div className="wa-kpis">
        {!data ? Array.from({ length: 5 }, (_, i) => <Skel key={i} h={84} />) : <>
          <Tile k="كلّ رسائل الخدمات" v={n(T.total)} h={`آخر ${WINDOWS.find(w => w[0] === hours)?.[1]}`} />
          <Tile k="وصلت أو قُرئت" v={n((T.delivered || 0) + (T.read || 0))} tone="ok" h={`منها قُرئت ${n(T.read)}`} />
          <Tile k="في الطابور" v={n(T.queued)} h="تنتظر دورها على الرقم" />
          <Tile k="إشعار التطبيق" v={n(T.push)} h="بدل واتساب: لا رقم يصله" />
          <Tile k="لم تصل أو فشلت" v={n(bad)} tone={bad ? 'danger' : undefined} h={bad ? 'تحتاج متابعة' : 'لا شيء عالق'} />
        </>}
      </div>

      <Card title="الحالة">
        <div className="wa-chips">
          <Chip on={!bucket} onClick={() => setBucket('')} n={n(T.total)}>الكلّ</Chip>
          {ORDER.map(b => (T[b] || bucket === b) ? (
            <Chip key={b} on={bucket === b} onClick={() => setBucket(bucket === b ? '' : b)} n={n(T[b])}>{BUCKET[b].ar}</Chip>
          ) : null)}
        </div>
        {!!data?.byKind.length && <>
          <h4 className="wa-service-h">النوع</h4>
          <div className="wa-chips">
            <Chip on={!kind} onClick={() => setKind('')}>كلّ الأنواع</Chip>
            {data.byKind.map(k => (
              <Chip key={k.kind} on={kind === k.kind} onClick={() => setKind(kind === k.kind ? '' : k.kind)}
                n={(k.undelivered || 0) + (k.failed || 0) ? <span style={{ color: 'var(--danger)' }}>{n(k.total)} · ✗{n((k.undelivered || 0) + (k.failed || 0))}</span> : n(k.total)}>
                {k.emoji} {k.ar}
              </Chip>
            ))}
          </div>
        </>}
        {!!data?.activities.length && <>
          <h4 className="wa-service-h">الفعاليّة</h4>
          <div className="wa-chips">
            <Chip on={!act} onClick={() => setAct(0)}>كلّها</Chip>
            {data.activities.map(a => (
              <Chip key={a.id} on={act === a.id} onClick={() => setAct(act === a.id ? 0 : a.id)}
                n={a.bad ? <span style={{ color: 'var(--danger)' }}>{n(a.total)} · ✗{n(a.bad)}</span> : n(a.total)}>
                {a.name} · {fmtDay(a.date)}
              </Chip>
            ))}
          </div>
        </>}
        <div className="wa-search" style={{ marginTop: 'var(--space-3)' }}>
          <Search size={18} />
          <input className="wa-input" style={{ paddingInlineStart: 40 }} value={q} onChange={e => setQ(e.target.value)}
            placeholder="ابحث باسم أو رقم أو كلمة من الرسالة" aria-label="بحث في رسائل الخدمات" />
        </div>
      </Card>

      {!data ? <Card><Skel h={56} /><Skel h={56} /><Skel h={56} /></Card>
        : !data.rows.length ? (
          <Empty title={bucket || kind || act || qLive ? 'لا رسائل بهذه الفلاتر' : 'لا رسائل خدمات في هذه النافذة'}>
            {bucket || kind || act || qLive ? 'خفّف الفلاتر أو وسّع النافذة.' : 'حين يثبّت النادي حجزاً أو يذكّر أو يرسل فاتورة تظهر هنا.'}
          </Empty>
        ) : groups.map(g => (
          <Card key={g.key} title={g.title} aside={`${g.sub} · ${n(g.rows.length)}`}>
            <div className="wa-list wa-svc-list">
              {g.rows.map(r => {
                const k = data.kinds[r.kind] || { ar: r.kind, emoji: '•' };
                const B = BUCKET[r.bucket];
                return (
                  <button type="button" key={r.id} className={`wa-svc-row b-${r.bucket}`} onClick={() => onOpenConv(r.conversationId)}
                    title="افتح المحادثة">
                    <span className="em" aria-hidden="true">{k.emoji}</span>
                    <span className="t">
                      <b>{r.name || intlPhone(r.phone)} <small>{k.ar}</small></b>
                      <span className="body">{r.body || '—'}</span>
                      {(r.bucket === 'failed' || r.bucket === 'undelivered') && r.error && <span className="err">{r.error}</span>}
                      {r.bucket === 'queued' && r.dueAt && <span className="due">تخرج {fmtTime(r.dueAt)}{r.attempts ? ` · محاولة ${r.attempts + 1}` : ''}</span>}
                    </span>
                    <span className="side">
                      <Badge tone={B.tone}>{B.ar}</Badge>
                      {r.bucket === 'push' && (() => { const ps = pushState(r.push); return <Badge tone={ps.tone} title={ps.at ? new Date(ps.at).toLocaleString('ar-JO-u-nu-latn') : 'لم يصل ردّ من الهاتف بعد'}>{ps.ar}{ps.at ? ` ${fmtTime(ps.at)}` : ''}</Badge>; })()}
                      <span className="meta">
                        {r.cold && <Badge tone="info" title="بارد محدود: من رقمٍ لم يراسله اللاعب، ويطلب ردّاً"><Snowflake size={12} />بارد</Badge>}
                        {lineChip(r.lineId, r.channel)}
                        <time dateTime={r.at}>{fmtTime(r.at)}</time>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </Card>
        ))}
      {data?.truncated && <Banner flat>تظهر أحدث ٤٠٠ رسالة. ضيّق النافذة أو الفلاتر لترى الباقي.</Banner>}
    </div>
  );
}
