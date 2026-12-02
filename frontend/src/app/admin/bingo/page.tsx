'use client';
// ══════════════════════════════════════════════════════
// 🎱 البنجو في لوحة التحكّم — /admin/bingo
// • الألعاب: إنشاء لعبة وإعداداتها قبل بدء الفعاليّة — المراحل بالترتيب، ولكلّ مرحلة نمطها وجائزتها،
//   وهل تُلعب بالورقة نفسها أم بورقة جديدة (قرار المالك 2026-11-29)، وقواعد السحب والمقارنة.
// • الجوائز: كتالوج النادي (دخول مجّانيّ، مشروب، خصم، هديّة) بصلاحيّة لكلّ جائزة.
// • القسائم: صرف قسيمة الفائز برمزها، مرّة واحدة.
// ══════════════════════════════════════════════════════
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge, Banner, Card, Empty, Field, Seg, Setting, Skel, Toggle } from '../whatsapp/wa-ui';
import GameEditor, { call, KIND, STATUS, N } from '@/components/bingo/BingoGameEditor';
import { TemplateEditor, type Tpl } from '@/components/bingo/BingoTemplates';
import { cleanFk } from '@/components/fakarat/FakaratGameConfig';
import '../whatsapp/wa.css';
import '../dash.css';

function PrizeForm({ p, onSaved }: { p: any | null; onSaved: (list: any[]) => void }) {
  const [f, setF] = useState<any>(p || { kind: 'drink', title: '', detail: '', value: '', validDays: 60, sponsor: '', active: true });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { setF(p ? { ...p, validDays: p.valid_days ?? p.validDays ?? 60 } : { kind: 'drink', title: '', detail: '', value: '', validDays: 60, sponsor: '', active: true }); }, [p]);
  const save = async () => { setBusy(true); setErr(''); try { const r = await call('/admin/prizes', 'POST', f); onSaved(r.prizes); if (!p) setF({ ...f, title: '', detail: '', value: '', sponsor: '' }); } catch (e: any) { setErr(e.message); } setBusy(false); };
  return <div style={{ display: 'grid', gap: 10 }}>
    <div className="wa-grid3">
      <Field label="النوع" htmlFor="pz-kind"><select id="pz-kind" className="wa-select" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="الاسم" htmlFor="pz-title"><input id="pz-title" className="wa-input" value={f.title} maxLength={120} onChange={e => setF({ ...f, title: e.target.value })} placeholder="مشروب مجّانيّ" /></Field>
      <Field label="الصلاحيّة (أيّام)" htmlFor="pz-days"><input id="pz-days" className="wa-input" type="number" min={1} max={365} value={f.validDays} onChange={e => setF({ ...f, validDays: e.target.value })} /></Field>
      <Field label="القيمة (اختياريّ)" htmlFor="pz-val" hint="للخصم: نسبة أو مبلغ"><input id="pz-val" className="wa-input" inputMode="decimal" value={f.value ?? ''} onChange={e => setF({ ...f, value: e.target.value })} /></Field>
      <Field label="الراعي (اختياريّ)" htmlFor="pz-sp"><input id="pz-sp" className="wa-input" value={f.sponsor} maxLength={120} onChange={e => setF({ ...f, sponsor: e.target.value })} /></Field>
      <Field label="تفاصيل (اختياريّ)" htmlFor="pz-det"><input id="pz-det" className="wa-input" value={f.detail} maxLength={500} onChange={e => setF({ ...f, detail: e.target.value })} /></Field>
    </div>
    <Setting title="فعّالة" hint="المطفأة لا تظهر عند اختيار جوائز لعبة جديدة"><Toggle on={f.active !== false} onChange={v => setF({ ...f, active: v })} label="فعّالة" /></Setting>
    {err && <Banner tone="danger">{err}</Banner>}
    <button type="button" className="wa-btn primary" style={{ justifySelf: 'start' }} disabled={busy || !f.title.trim()} onClick={save}>{p ? 'احفظ الجائزة' : 'أضف الجائزة'}</button>
  </div>;
}

function Redeem() {
  const [code, setCode] = useState(''); const [v, setV] = useState<any>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const find = async () => { setBusy(true); setErr(''); setV(null); try { setV((await call(`/admin/vouchers/${encodeURIComponent(code.trim())}`)).voucher); } catch (e: any) { setErr(e.message); } setBusy(false); };
  const redeem = async () => { setBusy(true); setErr(''); try { setV((await call('/admin/vouchers/redeem', 'POST', { code: v.code })).voucher); } catch (e: any) { setErr(e.message); } setBusy(false); };
  const expired = v?.expiresAt && v.expiresAt < Date.now();
  return <div style={{ display: 'grid', gap: 10 }}>
    <div style={{ display: 'flex', gap: 8 }}>
      <input className="wa-input ltr" aria-label="رمز القسيمة" value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="ABCD2345" style={{ maxWidth: 220, letterSpacing: '.12em' }} onKeyDown={e => e.key === 'Enter' && code.trim() && find()} />
      <button type="button" className="wa-btn" disabled={busy || code.trim().length < 6} onClick={find}>ابحث</button>
    </div>
    {err && <Banner tone="danger">{err}</Banner>}
    {v && <div className="wa-card" style={{ padding: 12, display: 'grid', gap: 6 }}>
      <div className="wa-kv"><span>الجائزة</span><b>{KIND[v.kind]?.split(' ')[0]} {v.title}</b></div>
      <div className="wa-kv"><span>صاحبها</span><b>{v.playerName} <N>…{v.phoneTail}</N></b></div>
      <div className="wa-kv"><span>الصلاحيّة</span><b>{v.expiresAt ? new Date(v.expiresAt).toLocaleDateString('ar-JO-u-nu-latn') : '—'}</b></div>
      {v.isTest && <Badge tone="warn">قسيمة تجربة</Badge>}
      {v.cancelledAt ? <Badge tone="danger">ملغاة</Badge> : v.redeemedAt ? <Badge tone="ok">صُرفت {new Date(v.redeemedAt).toLocaleString('ar-JO-u-nu-latn')}{v.redeemedBy ? ` بيد ${v.redeemedBy}` : ''}</Badge>
        : expired ? <Badge tone="danger">منتهية الصلاحيّة</Badge>
          : <button type="button" className="wa-btn primary" style={{ justifySelf: 'start' }} disabled={busy} onClick={redeem}>اصرفها الآن</button>}
    </div>}
  </div>;
}

export default function AdminBingoPage() {
  const [games, setGames] = useState<any[] | null>(null);
  const [prizes, setPrizes] = useState<any[]>([]);
  const [meta, setMeta] = useState<{ patterns: any[]; defaults: any } | null>(null);
  const [edit, setEdit] = useState<any | null | 'new'>(null);
  const [editPrize, setEditPrize] = useState<any | null>(null);
  const [tab, setTab] = useState<'games' | 'templates' | 'prizes' | 'vouchers'>('templates');
  const [templates, setTemplates] = useState<Tpl[] | null>(null);
  const [editTpl, setEditTpl] = useState<Tpl | null | 'new'>(null);
  const [err, setErr] = useState('');
  const [role, setRole] = useState('');

  const load = useCallback(async () => {
    try {
      const [g, p, m, t] = await Promise.all([call('/admin/games'), call('/admin/prizes'), call('/admin/meta'), call('/admin/templates?all=1')]);
      setGames(g.games); setPrizes(p.prizes); setMeta(m); setTemplates(t.templates || []); setErr('');
    } catch (e: any) { setErr(e.message); setGames([]); }
  }, []);
  useEffect(() => { load(); try { setRole(JSON.parse(localStorage.getItem('user') || '{}')?.role || ''); } catch { /* */ } }, [load]);
  const canEdit = role === 'admin' || role === 'manager';

  const openEdit = async (id: number) => { try { setEdit((await call(`/admin/games/${id}`)).game); } catch (e: any) { setErr(e.message); } };
  const del = async (id: number) => { try { await call(`/admin/games/${id}`, 'DELETE'); load(); } catch (e: any) { setErr(e.message); } };

  return (
    <div className="wa dash dash-sw" dir="rtl" style={{ background: 'transparent' }}>
      <header className="dash-h"><div><h1>البنجو</h1><p>قوالب الألعاب (بتختار منها لمّا تكون الفعاليّة بنجو)، والألعاب، وكتالوج الجوائز، وصرف القسائم.</p></div></header>
      <Seg value={tab} onChange={setTab} options={[['templates', 'القوالب'], ['games', 'الألعاب'], ['prizes', 'الجوائز'], ['vouchers', 'صرف قسيمة']] as const} label="الأقسام" />
      {err && <Banner tone="danger">{err}</Banner>}

      {tab === 'games' && (edit ? (
        meta && <GameEditor game={edit === 'new' ? null : edit} prizes={prizes} patterns={meta.patterns} defaults={meta.defaults}
          onSaved={g => { setEdit(null); load(); void g; }} onClose={() => setEdit(null)} />
      ) : (
        <Card title="الألعاب" aside={canEdit && <button type="button" className="wa-btn primary" onClick={() => setEdit('new')}>+ لعبة جديدة</button>}>
          {games === null ? <div className="stack"><Skel h={44} /><Skel h={44} /></div>
            : !games.length ? <Empty icon="🎱" title="لا ألعاب بعد">أنشئ لعبة، وحدّد مراحلها وجوائزها، ثمّ افتح أبوابها من جوّال الليدر.</Empty>
              : <div style={{ display: 'grid', gap: 8 }}>{games.map(g => (
                <div key={g.id} className="wa-card" style={{ padding: 12, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 180 }}><b>{g.title}</b> {g.is_test && <Badge tone="warn">تجربة</Badge>}
                    <div className="dash-sw-more" style={{ margin: 0 }}><N>#{g.id}</N> · <N>{g.stages}</N> مراحل · دخل <N>{g.joined}</N> · فائزون <N>{g.winners}</N></div></div>
                  <Badge tone={STATUS[g.status]?.[1]}>{STATUS[g.status]?.[0] || g.status}</Badge>
                  <Link className="wa-btn" href={`/bingo/host?game=${g.id}`} target="_blank">جوّال الليدر</Link>
                  <Link className="wa-btn" href={`/bingo/tv?game=${g.id}`} target="_blank">شاشة القاعة</Link>
                  {canEdit && g.status !== 'ended' && <button type="button" className="wa-btn" onClick={() => openEdit(g.id)}>الإعدادات</button>}
                  {role === 'admin' && (g.status === 'setup' || g.is_test) && <button type="button" className="wa-btn" onClick={() => del(g.id)}>حذف</button>}
                </div>))}</div>}
          <p className="dash-sw-more">شاشة القاعة بلا رقم لعبة (<N>/bingo/tv</N>) تعرض اللعبة المفتوحة الآن وحدها. واللاعبون يدخلون من <N>/bingo</N> أو من بطاقة البنجو في رئيسيّة التطبيق حين يُفعَّل المفتاح في «مفاتيح النظام».</p>
        </Card>
      ))}

      {tab === 'templates' && (editTpl && meta ? (
        <TemplateEditor key={editTpl === 'new' ? 'new' : editTpl.id} tpl={editTpl === 'new' ? null : editTpl} prizes={prizes} meta={meta}
          onSaved={list => { setTemplates(list); setEditTpl(null); }} onClose={() => setEditTpl(null)} />
      ) : (
        <Card title="قوالب الألعاب" aside={canEdit && <button type="button" className="wa-btn primary" onClick={() => setEditTpl('new')}>+ قالب جديد</button>}>
          <p className="dash-sw-more" style={{ marginTop: 0 }}>القالب فيه مراحل اللعبة وجوائزها، والقواعد، والفقرات المسموحة وجائزة كلّ فقرة، وسعر الدخول. لمّا تعمل فعاليّة بنجو بتختار القالب كما هو، أو بتعدّل عليه لهالليلة.</p>
          {templates === null ? <div className="stack"><Skel h={44} /><Skel h={44} /></div>
            : !templates.length ? <Empty icon="📋" title="ما في قوالب بعد">أنشئ قالب، أو افتح لعبة من «الألعاب» واضغط «احفظها قالباً».</Empty>
              : <div style={{ display: 'grid', gap: 8 }}>{templates.map(t => (
                <div key={t.id} className="wa-card" style={{ padding: 12, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, opacity: t.active ? 1 : .55 }}>
                  <div style={{ flex: 1, minWidth: 180 }}><b>{t.name}</b> {t.isDefault && <Badge tone="ok">الافتراضيّ</Badge>} {!t.active && <Badge>مطفأ</Badge>}
                    <div className="dash-sw-more" style={{ margin: 0 }}><N>{t.stages.length}</N> مراحل · الفقرات: {cleanFk(t.fqConfig).types.length ? <N>{cleanFk(t.fqConfig).types.length}</N> : 'بدون'}{t.price != null ? <> · الدخول <N>{t.price}</N> د.أ</> : null}</div></div>
                  {canEdit && <button type="button" className="wa-btn" onClick={() => setEditTpl(t)}>تعديل</button>}
                </div>))}</div>}
        </Card>
      ))}

      {tab === 'prizes' && <>
        <Card title={editPrize ? `تعديل: ${editPrize.title}` : 'جائزة جديدة'} aside={editPrize && <button type="button" className="wa-btn" onClick={() => setEditPrize(null)}>جديدة</button>}>
          {canEdit ? <PrizeForm p={editPrize} onSaved={list => { setPrizes(list); setEditPrize(null); }} /> : <p className="dash-sw-more">للأدمن والمدير.</p>}
        </Card>
        <Card title="كتالوج الجوائز">
          {!prizes.length ? <Empty icon="🎁" title="لا جوائز بعد">أضف جائزة، ثمّ اخترها لمراحل اللعبة.</Empty>
            : <div style={{ display: 'grid', gap: 8 }}>{prizes.map(p => (
              <div key={p.id} className="wa-card" style={{ padding: 10, display: 'flex', alignItems: 'center', gap: 10, opacity: p.active ? 1 : .55 }}>
                <span style={{ fontSize: 22 }}>{KIND[p.kind]?.split(' ')[0]}</span>
                <div style={{ flex: 1, minWidth: 0 }}><b>{p.title}</b><div className="dash-sw-more" style={{ margin: 0 }}>{KIND[p.kind]?.split(' ').slice(1).join(' ')} · صالحة <N>{p.valid_days}</N> يوماً{p.sponsor ? ` · ${p.sponsor}` : ''}</div></div>
                {!p.active && <Badge>مطفأة</Badge>}
                {canEdit && <button type="button" className="wa-btn" onClick={() => setEditPrize(p)}>تعديل</button>}
              </div>))}</div>}
        </Card>
      </>}

      {tab === 'vouchers' && <Card title="صرف قسيمة"><Redeem /><p className="dash-sw-more">الفائز يعرض الرمز من جوّاله. تُصرف مرّة واحدة، ولا ورق.</p></Card>}
    </div>
  );
}
