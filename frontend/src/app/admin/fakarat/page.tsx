'use client';
// ══════════════════════════════════════════════════════
// 🎤 بنك الفقرات — /admin/fakarat
// محتوى فقرات ليلة البنجو بين الأرقام: الأسئلة، والتصنيفات، والإيموجي، والأغاني.
// • الأسئلة: بثلاثة خيارات خاطئة (تظهر على الجوّالات) أو «بدون خيارات» (يطرحها الليدر بصوته).
// • الأغاني: رابط يوتيوب ← معاينة ← إضافة، ثمّ تجهّزها المعالجة وحدها (تنزيل، تقطيع، فصل الصوت، الكلمات).
// • ما يُلعب في كلّ ليلة يُختار من «فقرات الليلة» داخل إعدادات لعبة البنجو.
// ══════════════════════════════════════════════════════
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Banner, Card, Empty, Field, Seg, Setting, Skel, Toggle } from '../whatsapp/wa-ui';
import { fk, norm, DIFF, KINDS } from '@/components/fakarat/fakarat-admin';
import type { FkBank, FkCategory, FkEmoji, FkQuestion } from '@/components/fakarat/fakarat-admin';
import { CatSelect, ConfirmDel, DiffSeg, N, WrongInputs, wrongProblem } from './fk-ui';
import SongsTab from './SongsTab';
import '../whatsapp/wa.css';
import '../dash.css';
import '@/components/fakarat/fakarat-admin.css';

type Tab = 'questions' | 'categories' | 'emoji' | 'songs';
type Say = (text: string, tone?: 'ok' | 'danger' | 'info') => void;
const EMPTY: FkBank = { categories: [], questions: [], emoji: [], songs: [], tags: [] };
const PAGE = 60;
const catName = (cats: FkCategory[], id: number | null) => (id == null ? '' : cats.find(c => c.id === id)?.name || '');
const sortCats = (cats: FkCategory[]) => cats.slice().sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name, 'ar'));

// ── الأسئلة ─────────────────────────────────────────────
interface QForm { categoryId: number | null; text: string; answer: string; open: boolean; wrong: string[]; difficulty: number; reveal: string; active: boolean }
const qBlank = (categoryId: number | null): QForm => ({ categoryId, text: '', answer: '', open: false, wrong: ['', '', ''], difficulty: 2, reveal: '', active: true });
const qFrom = (q: FkQuestion): QForm => ({
  categoryId: q.categoryId, text: q.text, answer: q.answer, open: !q.wrong?.length,
  wrong: q.wrong?.length === 3 ? q.wrong.slice() : ['', '', ''], difficulty: q.difficulty || 2, reveal: q.reveal || '', active: q.active !== false,
});

function QuestionForm({ q, cats, lastCat, onSaved, onCancel }: { q: FkQuestion | null; cats: FkCategory[]; lastCat: number | null; onSaved: (catId: number | null) => void; onCancel: () => void }) {
  const [f, setF] = useState<QForm>(() => (q ? qFrom(q) : qBlank(lastCat)));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<QForm>) => setF(x => ({ ...x, ...p }));
  const problem = !f.text.trim() ? 'اكتب السؤال' : !f.answer.trim() ? 'اكتب الجواب الصحيح' : f.open ? '' : wrongProblem(f.answer, f.wrong);
  const save = async () => {
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr('');
    try {
      const body = { categoryId: f.categoryId, text: f.text.trim(), answer: f.answer.trim(), wrong: f.open ? [] : f.wrong.map(w => w.trim()), difficulty: f.difficulty, reveal: f.reveal.trim(), active: f.active };
      if (q) await fk(`/admin/questions/${q.id}`, 'PUT', body); else await fk('/admin/questions', 'POST', body);
      onSaved(f.categoryId);
      if (!q) setF(x => ({ ...qBlank(x.categoryId), difficulty: x.difficulty, open: x.open }));
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="fk-stack">
      <div className="fk-grid">
        <Field label="التصنيف" htmlFor="q-cat"><CatSelect id="q-cat" cats={cats} value={f.categoryId} onChange={v => set({ categoryId: v })} count="questions" /></Field>
        <Field label="الصعوبة"><DiffSeg value={f.difficulty} onChange={v => set({ difficulty: v })} /></Field>
      </div>
      <Field label="السؤال" htmlFor="q-text"><textarea id="q-text" className="wa-textarea" style={{ minHeight: 72 }} value={f.text} maxLength={500} onChange={e => set({ text: e.target.value })} /></Field>
      <Field label="الجواب الصحيح" htmlFor="q-ans"><input id="q-ans" className="wa-input" value={f.answer} maxLength={200} onChange={e => set({ answer: e.target.value })} /></Field>
      <Setting title="بدون خيارات" hint={f.open ? 'يطرحه الليدر بصوته ويجاوب الناس بأصواتهم، ولا خيارات على الجوّالات' : 'أربعة خيارات على الجوّالات: الجواب الصحيح وثلاثة خاطئة'}>
        <Toggle on={f.open} onChange={v => set({ open: v })} label="بدون خيارات" />
      </Setting>
      {!f.open && <WrongInputs id="q-w" value={f.wrong} onChange={v => set({ wrong: v })} />}
      <Field label="سطر بعد الكشف (اختياريّ)" htmlFor="q-rev" hint="معلومة قصيرة يقولها الليدر بعد كشف الجواب">
        <input id="q-rev" className="wa-input" value={f.reveal} maxLength={300} onChange={e => set({ reveal: e.target.value })} />
      </Field>
      <Setting title="فعّال" hint="المطفأ لا يُختار في أيّ ليلة"><Toggle on={f.active} onChange={v => set({ active: v })} label="فعّال" /></Setting>
      {err && <Banner tone="danger">{err}</Banner>}
      <div className="fk-row">
        <button type="button" className="wa-btn primary" disabled={busy} onClick={save}>{busy ? 'يحفظ…' : q ? 'احفظ التعديل' : 'أضف السؤال'}</button>
        {q && <button type="button" className="wa-btn" onClick={onCancel}>إلغاء</button>}
      </div>
    </div>
  );
}

/** استيراد دفعة: اسم تصنيف + قائمة JSON */
function parseImport(raw: string): { items?: { q: string; a: string; w?: string[]; reveal?: string; difficulty?: number }[]; err?: string } {
  if (!raw.trim()) return {};
  let v: any;
  try { v = JSON.parse(raw); } catch { return { err: 'النصّ ليس JSON صالحاً: راجع الأقواس والفواصل وعلامات التنصيص' }; }
  if (!Array.isArray(v)) return { err: 'المطلوب قائمة بين قوسين مربّعين [ … ]' };
  if (!v.length) return { err: 'القائمة فارغة' };
  const items: { q: string; a: string; w?: string[]; reveal?: string; difficulty?: number }[] = [];
  for (let i = 0; i < v.length; i++) {
    const it = v[i]; const n = i + 1;
    if (!it || typeof it !== 'object') return { err: `العنصر ${n} ليس سؤالاً` };
    const q = typeof it.q === 'string' ? it.q.trim() : '';
    const a = typeof it.a === 'string' || typeof it.a === 'number' ? String(it.a).trim() : '';
    if (!q) return { err: `العنصر ${n}: السؤال (q) فارغ` };
    if (!a) return { err: `العنصر ${n}: الجواب (a) فارغ` };
    const out: { q: string; a: string; w?: string[]; reveal?: string; difficulty?: number } = { q, a };
    if (it.w != null) {
      if (!Array.isArray(it.w) || (it.w.length !== 0 && it.w.length !== 3)) return { err: `العنصر ${n}: الخيارات الخاطئة (w) ثلاثة بالضبط، أو احذفها لسؤال بدون خيارات` };
      const w = it.w.map((x: any) => String(x ?? '').trim());
      if (w.length === 3) { const p = wrongProblem(a, w, 'أو احذف w'); if (p) return { err: `العنصر ${n}: ${p}` }; }
      out.w = w;
    }
    if (it.reveal != null) out.reveal = String(it.reveal).trim();
    if (it.difficulty != null) {
      const d = Number(it.difficulty);
      if (![1, 2, 3].includes(d)) return { err: `العنصر ${n}: الصعوبة (difficulty) ١ أو ٢ أو ٣` };
      out.difficulty = d;
    }
    items.push(out);
  }
  return { items };
}

function ImportBox({ cats, onDone }: { cats: FkCategory[]; onDone: (msg: string) => void }) {
  const [cat, setCat] = useState('');
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const parsed = useMemo(() => parseImport(raw), [raw]);
  const withW = parsed.items?.filter(i => i.w?.length === 3).length || 0;
  const exists = cats.some(c => norm(c.name) === norm(cat));
  const go = async () => {
    if (!parsed.items) return;
    setBusy(true); setErr('');
    try {
      const r = await fk<{ added: number }>('/admin/questions/import', 'POST', { categoryName: cat.trim(), items: parsed.items });
      setRaw(''); onDone(`أُضيف ${r.added} سؤالاً إلى «${cat.trim()}»`);
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="fk-stack">
      <Field label="التصنيف" htmlFor="imp-cat" hint={!cat.trim() ? 'اختر تصنيفاً موجوداً أو اكتب اسماً جديداً' : exists ? 'تصنيف موجود: تُضاف الأسئلة إليه' : 'تصنيف جديد: يُنشأ مع الاستيراد'}>
        <input id="imp-cat" className="wa-input" list="imp-cat-dl" value={cat} maxLength={80} onChange={e => setCat(e.target.value)} />
        <datalist id="imp-cat-dl">{cats.map(c => <option key={c.id} value={c.name} />)}</datalist>
      </Field>
      <Field label="الأسئلة (JSON)" htmlFor="imp-json" hint={<>كلّ سؤال: <N>q</N> السؤال، <N>a</N> الجواب، <N>w</N> ثلاثة خيارات خاطئة (اختياريّ، وبدونها يصير بدون خيارات)، <N>reveal</N> سطر بعد الكشف، <N>difficulty</N> من ١ إلى ٣.</>}>
        <textarea id="imp-json" className="wa-textarea fk-json" spellCheck={false} value={raw} onChange={e => setRaw(e.target.value)}
          placeholder={'[\n  {"q": "…", "a": "…", "w": ["…", "…", "…"], "reveal": "…", "difficulty": 2},\n  {"q": "…", "a": "…"}\n]'} />
      </Field>
      {parsed.err && <Banner tone="danger">{parsed.err}</Banner>}
      {parsed.items && <Banner tone="info"><N>{parsed.items.length}</N> سؤالاً جاهزاً: <N>{withW}</N> بخيارات و<N>{parsed.items.length - withW}</N> بدون خيارات.</Banner>}
      {err && <Banner tone="danger">{err}</Banner>}
      <button type="button" className="wa-btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy || !parsed.items || !cat.trim()} onClick={go}>{busy ? 'يستورد…' : 'استورد'}</button>
    </div>
  );
}

function QuestionsTab({ bank, reload, say }: { bank: FkBank; reload: () => Promise<void>; say: Say }) {
  const cats = useMemo(() => sortCats(bank.categories), [bank.categories]);
  const [edit, setEdit] = useState<FkQuestion | null>(null);
  const [mode, setMode] = useState<'one' | 'import'>('one');
  const [lastCat, setLastCat] = useState<number | null>(null);
  const [fl, setFl] = useState({ cat: 'all', diff: 'all', ch: 'all', act: 'all', q: '' });
  const [limit, setLimit] = useState(PAGE);
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setLimit(PAGE); }, [fl]);

  const list = useMemo(() => {
    const s = norm(fl.q);
    return bank.questions.filter(q =>
      (fl.cat === 'all' || (fl.cat === 'none' ? q.categoryId == null : q.categoryId === Number(fl.cat)))
      && (fl.diff === 'all' || q.difficulty === Number(fl.diff))
      && (fl.ch === 'all' || (fl.ch === 'open' ? !q.wrong?.length : q.wrong?.length > 0))
      && (fl.act === 'all' || (fl.act === 'on' ? q.active : !q.active))
      && (!s || norm(`${q.text} ${q.answer} ${(q.wrong || []).join(' ')} ${q.reveal}`).includes(s)),
    ).sort((a, b) => b.id - a.id);
  }, [bank.questions, fl]);
  const total = bank.questions.length;
  const open = bank.questions.filter(q => !q.wrong?.length).length;
  const off = bank.questions.filter(q => !q.active).length;
  const uncategorized = bank.questions.filter(q => q.categoryId == null).length;

  const del = async (id: number) => {
    try { await fk(`/admin/questions/${id}`, 'DELETE'); if (edit?.id === id) setEdit(null); await reload(); say('حُذف السؤال', 'ok'); } catch (e: any) { say(e.message, 'danger'); }
  };
  const startEdit = (q: FkQuestion) => { setEdit(q); setMode('one'); setTimeout(() => formRef.current?.scrollIntoView({ block: 'start' }), 0); };

  return <>
    <div ref={formRef}>
      <Card title={edit ? <>تعديل سؤال <N>#{edit.id}</N></> : 'إضافة أسئلة'} aside={edit && <button type="button" className="wa-btn sm" onClick={() => setEdit(null)}>سؤال جديد</button>}>
        {!edit && <div style={{ marginBottom: 12 }}><Seg value={mode} onChange={setMode} options={[['one', 'سؤال واحد'], ['import', 'دفعة JSON']] as const} label="طريقة الإضافة" /></div>}
        {mode === 'import' && !edit
          ? <ImportBox cats={cats} onDone={async msg => { await reload(); say(msg, 'ok'); }} />
          : <QuestionForm key={edit?.id ?? 'new'} q={edit} cats={cats} lastCat={lastCat} onCancel={() => setEdit(null)}
            onSaved={async c => { setLastCat(c); const was = !!edit; setEdit(null); await reload(); say(was ? 'حُفظ التعديل' : 'أُضيف السؤال', 'ok'); }} />}
      </Card>
    </div>

    <Card title="الأسئلة" aside={<><N>{total}</N> سؤالاً · <N>{open}</N> بدون خيارات · <N>{off}</N> مطفأ</>}>
      <div className="fk-stack">
        <div className="fk-filters">
          <Field label="التصنيف" htmlFor="qf-cat">
            <select id="qf-cat" className="wa-select" value={fl.cat} onChange={e => setFl({ ...fl, cat: e.target.value })}>
              <option value="all">كلّ التصنيفات</option>
              <option value="none">بلا تصنيف ({uncategorized})</option>
              {cats.map(c => <option key={c.id} value={c.id}>{c.name} ({c.questions})</option>)}
            </select>
          </Field>
          <Field label="الصعوبة" htmlFor="qf-diff">
            <select id="qf-diff" className="wa-select" value={fl.diff} onChange={e => setFl({ ...fl, diff: e.target.value })}>
              <option value="all">الكلّ</option>{[1, 2, 3].map(d => <option key={d} value={d}>{DIFF[d]}</option>)}
            </select>
          </Field>
          <Field label="الخيارات" htmlFor="qf-ch">
            <select id="qf-ch" className="wa-select" value={fl.ch} onChange={e => setFl({ ...fl, ch: e.target.value })}>
              <option value="all">الكلّ</option><option value="choices">بخيارات</option><option value="open">بدون خيارات</option>
            </select>
          </Field>
          <Field label="الحالة" htmlFor="qf-act">
            <select id="qf-act" className="wa-select" value={fl.act} onChange={e => setFl({ ...fl, act: e.target.value })}>
              <option value="all">الكلّ</option><option value="on">فعّال</option><option value="off">مطفأ</option>
            </select>
          </Field>
        </div>
        <input className="wa-input" type="search" aria-label="ابحث في الأسئلة" placeholder="ابحث في السؤال أو الجواب أو الخيارات…" value={fl.q} onChange={e => setFl({ ...fl, q: e.target.value })} />
        <span className="fk-count">يظهر <N>{Math.min(limit, list.length)}</N> من <N>{list.length}</N></span>

        {!total ? <Empty icon="❓" title="لا أسئلة بعد">أضف سؤالاً، أو الصق دفعة JSON من «دفعة JSON» في الأعلى.</Empty>
          : !list.length ? <Empty icon="🔎" title="لا نتائج">غيّر الفلاتر أو كلمة البحث.</Empty>
            : list.slice(0, limit).map(q => (
              <div key={q.id} className={`fk-item${q.active ? '' : ' off'}${edit?.id === q.id ? ' sel' : ''}`}>
                <div className="q">{q.text}</div>
                <div><span className="a">✓ {q.answer}</span>{q.wrong?.length ? <span className="w"> · {q.wrong.join(' · ')}</span> : null}</div>
                {q.reveal && <div className="rv">💬 {q.reveal}</div>}
                <div className="fk-row">
                  {q.categoryId != null && <Badge tone="info">{catName(cats, q.categoryId)}</Badge>}
                  <Badge tone={q.difficulty === 1 ? 'ok' : q.difficulty === 3 ? 'danger' : 'warn'}>{DIFF[q.difficulty] || q.difficulty}</Badge>
                  {!q.wrong?.length && <Badge tone="violet">بدون خيارات</Badge>}
                  {!q.active && <Badge>مطفأ</Badge>}
                  {q.usedCount > 0 && <span className="fk-count">طُرح <N>{q.usedCount}</N> مرّة</span>}
                  <span className="acts">
                    <button type="button" className="wa-btn sm" onClick={() => startEdit(q)}>تعديل</button>
                    <ConfirmDel onYes={() => del(q.id)} text="يُحذف السؤال نهائيّاً؟" />
                  </span>
                </div>
              </div>
            ))}
        {list.length > limit && <button type="button" className="wa-btn" style={{ alignSelf: 'center' }} onClick={() => setLimit(l => l + PAGE)}>اعرض المزيد</button>}
      </div>
    </Card>
  </>;
}

// ── التصنيفات ───────────────────────────────────────────
function CategoryRow({ c, i, n, onMove, reload, say }: { c: FkCategory; i: number; n: number; onMove: (dir: -1 | 1) => void; reload: () => Promise<void>; say: Say }) {
  const [name, setName] = useState(c.name);
  const [sort, setSort] = useState(String(c.sort));
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(c.name); setSort(String(c.sort)); }, [c.name, c.sort]);
  const put = async (body: Partial<FkCategory>, msg?: string) => {
    setBusy(true);
    try { await fk(`/admin/categories/${c.id}`, 'PUT', body); await reload(); if (msg) say(msg, 'ok'); } catch (e: any) { say(e.message, 'danger'); setName(c.name); setSort(String(c.sort)); }
    setBusy(false);
  };
  const saveSort = () => { const v = Number(sort); if (sort.trim() !== '' && Number.isFinite(v) && v !== c.sort) put({ sort: Math.round(v) }); else setSort(String(c.sort)); };
  const dirty = name.trim() !== c.name && !!name.trim();
  return (
    <div className={`fk-item${c.active ? '' : ' off'}`}>
      <div className="fk-row">
        <input className="wa-input grow" aria-label="اسم التصنيف" value={name} maxLength={80} onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && dirty) put({ name: name.trim() }, 'تغيّر الاسم'); }} />
        {dirty && <button type="button" className="wa-btn sm primary" disabled={busy} onClick={() => put({ name: name.trim() }, 'تغيّر الاسم')}>احفظ الاسم</button>}
      </div>
      <div className="fk-row">
        <Badge tone="info">❓ <N>{c.questions}</N> سؤالاً</Badge>
        <Badge tone="gold">😀 <N>{c.emoji}</N> إيموجي</Badge>
        {!c.active && <Badge>مخفيّ</Badge>}
        <span className="acts">
          <label className="fk-count" htmlFor={`cs-${c.id}`}>الترتيب</label>
          <input id={`cs-${c.id}`} className="wa-input fk-num sm" type="number" step={1} value={sort} onChange={e => setSort(e.target.value)} onBlur={saveSort} onKeyDown={e => e.key === 'Enter' && saveSort()} />
          <button type="button" className="wa-btn sm" aria-label="أعلى" disabled={busy || i === 0} onClick={() => onMove(-1)}>↑</button>
          <button type="button" className="wa-btn sm" aria-label="أسفل" disabled={busy || i === n - 1} onClick={() => onMove(1)}>↓</button>
          <Toggle on={c.active} onChange={v => put({ active: v }, v ? 'ظهر التصنيف' : 'أُخفي التصنيف')} label={c.active ? 'ظاهر' : 'مخفيّ'} disabled={busy} />
          <ConfirmDel onYes={async () => { try { await fk(`/admin/categories/${c.id}`, 'DELETE'); await reload(); say('حُذف التصنيف، وصارت عناصره بلا تصنيف', 'ok'); } catch (e: any) { say(e.message, 'danger'); } }}
            text={c.questions + c.emoji ? `عناصره (${c.questions + c.emoji}) تصير بلا تصنيف ولا تُحذف. متأكّد؟` : 'متأكّد؟'} />
        </span>
      </div>
    </div>
  );
}

function CategoriesTab({ bank, reload, say }: { bank: FkBank; reload: () => Promise<void>; say: Say }) {
  const cats = useMemo(() => sortCats(bank.categories), [bank.categories]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try { await fk('/admin/categories', 'POST', { name: name.trim() }); setName(''); await reload(); say('أُضيف التصنيف', 'ok'); } catch (e: any) { say(e.message, 'danger'); }
    setBusy(false);
  };
  // ↑↓: يُعاد ترقيم الكلّ (10، 20، 30…) ويُحفظ ما تغيّر وحده
  const move = async (i: number, dir: -1 | 1) => {
    const arr = cats.slice(); const j = i + dir;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    try {
      await Promise.all(arr.map((c, k) => ((k + 1) * 10 !== c.sort ? fk(`/admin/categories/${c.id}`, 'PUT', { sort: (k + 1) * 10 }) : null)));
    } catch (e: any) { say(e.message, 'danger'); }
    await reload();
  };
  return <>
    <Card title="تصنيف جديد">
      <div className="fk-row">
        <input className="wa-input grow" aria-label="اسم التصنيف" placeholder="مثل: رياضة، أفلام، الأردن" value={name} maxLength={80}
          onChange={e => setName(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} />
        <button type="button" className="wa-btn primary" disabled={busy || !name.trim()} onClick={add}>أضف</button>
      </div>
    </Card>
    <Card title="التصنيفات" aside={<><N>{cats.length}</N> تصنيفاً</>}>
      <div className="fk-stack">
        <p className="fk-note">الترتيب هنا ترتيب ظهورها عند اختيار فقرات الليلة. المخفيّ لا تُختار منه أسئلة ولا إيموجي، وتبقى عناصره محفوظة.</p>
        {!cats.length ? <Empty icon="🗂️" title="لا تصنيفات بعد">أضف تصنيفاً، أو اكتب اسمه عند استيراد دفعة أسئلة فيُنشأ وحده.</Empty>
          : cats.map((c, i) => <CategoryRow key={c.id} c={c} i={i} n={cats.length} onMove={d => move(i, d)} reload={reload} say={say} />)}
      </div>
    </Card>
  </>;
}

// ── الإيموجي ────────────────────────────────────────────
interface EForm { categoryId: number | null; clue: string; answer: string; kind: string; withW: boolean; wrong: string[]; difficulty: number; active: boolean }
const eBlank = (categoryId: number | null, kind = KINDS[0] as string): EForm => ({ categoryId, clue: '', answer: '', kind, withW: false, wrong: ['', '', ''], difficulty: 2, active: true });
const eFrom = (e: FkEmoji): EForm => ({ categoryId: e.categoryId, clue: e.clue, answer: e.answer, kind: e.kind || KINDS[0], withW: e.wrong?.length === 3, wrong: e.wrong?.length === 3 ? e.wrong.slice() : ['', '', ''], difficulty: e.difficulty || 2, active: e.active !== false });

function EmojiForm({ item, cats, last, onSaved, onCancel }: { item: FkEmoji | null; cats: FkCategory[]; last: { cat: number | null; kind: string }; onSaved: (cat: number | null, kind: string) => void; onCancel: () => void }) {
  const [f, setF] = useState<EForm>(() => (item ? eFrom(item) : eBlank(last.cat, last.kind)));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<EForm>) => setF(x => ({ ...x, ...p }));
  const kindOpts: string[] = (KINDS as readonly string[]).includes(f.kind) ? [...KINDS] : [...KINDS, f.kind];
  const problem = !f.clue.trim() ? 'اكتب الإيموجي' : !f.answer.trim() ? 'اكتب الجواب' : f.withW ? wrongProblem(f.answer, f.wrong, 'أو أطفئ «خيارات خاطئة»') : '';
  const save = async () => {
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr('');
    try {
      const body = { categoryId: f.categoryId, clue: f.clue.trim(), answer: f.answer.trim(), kind: f.kind, wrong: f.withW ? f.wrong.map(w => w.trim()) : [], difficulty: f.difficulty, active: f.active };
      if (item) await fk(`/admin/emoji/${item.id}`, 'PUT', body); else await fk('/admin/emoji', 'POST', body);
      onSaved(f.categoryId, f.kind);
      if (!item) setF(x => ({ ...eBlank(x.categoryId, x.kind), difficulty: x.difficulty, withW: x.withW }));
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="fk-stack">
      <div className="fk-grid">
        <Field label="الإيموجي" htmlFor="e-clue"><input id="e-clue" className="wa-input fk-clue" value={f.clue} maxLength={80} onChange={e => set({ clue: e.target.value })} placeholder="🌙👀💃" /></Field>
        <Field label="الجواب" htmlFor="e-ans"><input id="e-ans" className="wa-input" value={f.answer} maxLength={120} onChange={e => set({ answer: e.target.value })} /></Field>
      </div>
      <Field label="النوع"><Seg value={f.kind} onChange={v => set({ kind: v })} options={kindOpts.map(k => [k, k] as const)} label="النوع" /></Field>
      <div className="fk-grid">
        <Field label="التصنيف" htmlFor="e-cat"><CatSelect id="e-cat" cats={cats} value={f.categoryId} onChange={v => set({ categoryId: v })} count="emoji" /></Field>
        <Field label="الصعوبة"><DiffSeg value={f.difficulty} onChange={v => set({ difficulty: v })} /></Field>
      </div>
      <Setting title="خيارات خاطئة" hint={f.withW ? 'أربعة خيارات على الجوّالات: الجواب الصحيح وثلاثة خاطئة' : 'بدونها يطرحه الليدر بصوته ويجاوب الناس بأصواتهم'}>
        <Toggle on={f.withW} onChange={v => set({ withW: v })} label="خيارات خاطئة" />
      </Setting>
      {f.withW && <WrongInputs id="e-w" value={f.wrong} onChange={v => set({ wrong: v })} />}
      <Setting title="فعّال" hint="المطفأ لا يُختار في أيّ ليلة"><Toggle on={f.active} onChange={v => set({ active: v })} label="فعّال" /></Setting>
      {err && <Banner tone="danger">{err}</Banner>}
      <div className="fk-row">
        <button type="button" className="wa-btn primary" disabled={busy} onClick={save}>{busy ? 'يحفظ…' : item ? 'احفظ التعديل' : 'أضف'}</button>
        {item && <button type="button" className="wa-btn" onClick={onCancel}>إلغاء</button>}
      </div>
    </div>
  );
}

function EmojiTab({ bank, reload, say }: { bank: FkBank; reload: () => Promise<void>; say: Say }) {
  const cats = useMemo(() => sortCats(bank.categories), [bank.categories]);
  const [edit, setEdit] = useState<FkEmoji | null>(null);
  const [last, setLast] = useState<{ cat: number | null; kind: string }>({ cat: null, kind: KINDS[0] });
  const [fl, setFl] = useState({ cat: 'all', kind: 'all', diff: 'all', act: 'all', q: '' });
  const [limit, setLimit] = useState(PAGE);
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setLimit(PAGE); }, [fl]);
  const kinds = useMemo(() => {
    const a: string[] = [...KINDS];
    bank.emoji.forEach(e => { if (e.kind && !a.includes(e.kind)) a.push(e.kind); });
    return a;
  }, [bank.emoji]);
  const list = useMemo(() => {
    const s = norm(fl.q);
    return bank.emoji.filter(e =>
      (fl.cat === 'all' || (fl.cat === 'none' ? e.categoryId == null : e.categoryId === Number(fl.cat)))
      && (fl.kind === 'all' || e.kind === fl.kind)
      && (fl.diff === 'all' || e.difficulty === Number(fl.diff))
      && (fl.act === 'all' || (fl.act === 'on' ? e.active : !e.active))
      && (!s || norm(`${e.answer} ${(e.wrong || []).join(' ')}`).includes(s) || e.clue.includes(fl.q.trim())),
    ).sort((a, b) => b.id - a.id);
  }, [bank.emoji, fl]);
  const del = async (id: number) => {
    try { await fk(`/admin/emoji/${id}`, 'DELETE'); if (edit?.id === id) setEdit(null); await reload(); say('حُذف', 'ok'); } catch (e: any) { say(e.message, 'danger'); }
  };
  const startEdit = (e: FkEmoji) => { setEdit(e); setTimeout(() => formRef.current?.scrollIntoView({ block: 'start' }), 0); };
  return <>
    <div ref={formRef}>
      <Card title={edit ? <>تعديل إيموجي <N>#{edit.id}</N></> : 'إيموجي جديد'} aside={edit && <button type="button" className="wa-btn sm" onClick={() => setEdit(null)}>جديد</button>}>
        <EmojiForm key={edit?.id ?? 'new'} item={edit} cats={cats} last={last} onCancel={() => setEdit(null)}
          onSaved={async (cat, kind) => { setLast({ cat, kind }); const was = !!edit; setEdit(null); await reload(); say(was ? 'حُفظ التعديل' : 'أُضيف', 'ok'); }} />
      </Card>
    </div>
    <Card title="الإيموجي" aside={<><N>{bank.emoji.length}</N> · <N>{bank.emoji.filter(e => !e.active).length}</N> مطفأ</>}>
      <div className="fk-stack">
        <div className="fk-filters">
          <Field label="التصنيف" htmlFor="ef-cat">
            <select id="ef-cat" className="wa-select" value={fl.cat} onChange={e => setFl({ ...fl, cat: e.target.value })}>
              <option value="all">كلّ التصنيفات</option>
              <option value="none">بلا تصنيف ({bank.emoji.filter(e => e.categoryId == null).length})</option>
              {cats.map(c => <option key={c.id} value={c.id}>{c.name} ({c.emoji})</option>)}
            </select>
          </Field>
          <Field label="النوع" htmlFor="ef-kind">
            <select id="ef-kind" className="wa-select" value={fl.kind} onChange={e => setFl({ ...fl, kind: e.target.value })}>
              <option value="all">الكلّ</option>{kinds.map(k => <option key={k} value={k}>{k} ({bank.emoji.filter(e => e.kind === k).length})</option>)}
            </select>
          </Field>
          <Field label="الصعوبة" htmlFor="ef-diff">
            <select id="ef-diff" className="wa-select" value={fl.diff} onChange={e => setFl({ ...fl, diff: e.target.value })}>
              <option value="all">الكلّ</option>{[1, 2, 3].map(d => <option key={d} value={d}>{DIFF[d]}</option>)}
            </select>
          </Field>
          <Field label="الحالة" htmlFor="ef-act">
            <select id="ef-act" className="wa-select" value={fl.act} onChange={e => setFl({ ...fl, act: e.target.value })}>
              <option value="all">الكلّ</option><option value="on">فعّال</option><option value="off">مطفأ</option>
            </select>
          </Field>
        </div>
        <input className="wa-input" type="search" aria-label="ابحث في الإيموجي" placeholder="ابحث في الجواب أو الخيارات…" value={fl.q} onChange={e => setFl({ ...fl, q: e.target.value })} />
        <span className="fk-count">يظهر <N>{Math.min(limit, list.length)}</N> من <N>{list.length}</N></span>
        {!bank.emoji.length ? <Empty icon="😀" title="لا إيموجي بعد">اكتب إيموجي يرمز لأغنية أو فيلم أو مسلسل، وجوابه.</Empty>
          : !list.length ? <Empty icon="🔎" title="لا نتائج">غيّر الفلاتر أو كلمة البحث.</Empty>
            : list.slice(0, limit).map(e => (
              <div key={e.id} className={`fk-item${e.active ? '' : ' off'}${edit?.id === e.id ? ' sel' : ''}`}>
                <div className="fk-row">
                  <span className="fk-clue">{e.clue}</span>
                  <span className="a" style={{ fontWeight: 700 }}>✓ {e.answer}</span>
                  {e.wrong?.length ? <span className="w">· {e.wrong.join(' · ')}</span> : null}
                </div>
                <div className="fk-row">
                  <Badge tone="gold">{e.kind}</Badge>
                  {e.categoryId != null && <Badge tone="info">{catName(cats, e.categoryId)}</Badge>}
                  <Badge tone={e.difficulty === 1 ? 'ok' : e.difficulty === 3 ? 'danger' : 'warn'}>{DIFF[e.difficulty] || e.difficulty}</Badge>
                  {!e.wrong?.length && <Badge tone="violet">بدون خيارات</Badge>}
                  {!e.active && <Badge>مطفأ</Badge>}
                  {e.usedCount > 0 && <span className="fk-count">طُرح <N>{e.usedCount}</N> مرّة</span>}
                  <span className="acts">
                    <button type="button" className="wa-btn sm" onClick={() => startEdit(e)}>تعديل</button>
                    <ConfirmDel onYes={() => del(e.id)} text="يُحذف نهائيّاً؟" />
                  </span>
                </div>
              </div>
            ))}
        {list.length > limit && <button type="button" className="wa-btn" style={{ alignSelf: 'center' }} onClick={() => setLimit(l => l + PAGE)}>اعرض المزيد</button>}
      </div>
    </Card>
  </>;
}

// ── الصفحة ──────────────────────────────────────────────
export default function AdminFakaratPage() {
  const [bank, setBank] = useState<FkBank | null>(null);
  const [tab, setTab] = useState<Tab>('questions');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState<{ text: string; tone: 'ok' | 'danger' | 'info' } | null>(null);
  const msgT = useRef<ReturnType<typeof setTimeout>>();

  const reload = useCallback(async () => {
    try {
      const b = await fk<FkBank>('/admin/bank');
      setBank({ ...EMPTY, ...b }); setErr('');
    } catch (e: any) { setErr(e.message); setBank(x => x || EMPTY); }
  }, []);
  useEffect(() => {
    reload();
    try { const t = sessionStorage.getItem('fk_tab'); if (t === 'questions' || t === 'categories' || t === 'emoji' || t === 'songs') setTab(t); } catch { /* */ }
  }, [reload]);
  const pick = (t: Tab) => { setTab(t); try { sessionStorage.setItem('fk_tab', t); } catch { /* */ } };

  // ⏳ ما دامت أغنية قيد المعالجة: تحديث كلّ ٥ ثوانٍ
  const busySongs = !!bank?.songs.some(s => s.status !== 'ready' && s.status !== 'failed');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!busySongs) return;
    let alive = true;
    const t = setTimeout(async () => { await reload(); if (alive) setTick(x => x + 1); }, 5000);
    return () => { alive = false; clearTimeout(t); };
  }, [busySongs, tick, reload]);

  const say: Say = useCallback((text, tone = 'ok') => {
    setMsg({ text, tone });
    if (msgT.current) clearTimeout(msgT.current);
    msgT.current = setTimeout(() => setMsg(null), tone === 'danger' ? 9000 : 4000);
  }, []);
  useEffect(() => () => { if (msgT.current) clearTimeout(msgT.current); }, []);

  const n = bank ? { q: bank.questions.length, c: bank.categories.length, e: bank.emoji.length, s: bank.songs.length } : null;

  return (
    <div className="wa dash dash-sw fk" dir="rtl" style={{ background: 'transparent' }}>
      <header className="dash-h"><div><h1>بنك الفقرات</h1><p>أسئلة وإيموجي وأغانٍ لفقرات ليلة البنجو بين الأرقام. ما يُلعب في كلّ ليلة يُختار من إعدادات اللعبة في «البنجو».</p></div></header>
      <Seg value={tab} onChange={pick} label="الأقسام" options={[
        ['questions', <>الأسئلة {n && <N>{n.q}</N>}</>], ['categories', <>التصنيفات {n && <N>{n.c}</N>}</>],
        ['emoji', <>الإيموجي {n && <N>{n.e}</N>}</>], ['songs', <>الأغاني {n && <N>{n.s}</N>}</>],
      ] as const} />
      {err && <Banner tone="danger" action="أعد المحاولة" onAction={reload}>{err}</Banner>}
      {msg && <Banner tone={msg.tone}>{msg.text}</Banner>}

      {!bank ? <div className="fk-stack"><Skel h={120} /><Skel h={64} /><Skel h={64} /></div> : <>
        {tab === 'questions' && <QuestionsTab bank={bank} reload={reload} say={say} />}
        {tab === 'categories' && <CategoriesTab bank={bank} reload={reload} say={say} />}
        {tab === 'emoji' && <EmojiTab bank={bank} reload={reload} say={say} />}
        {tab === 'songs' && <SongsTab bank={bank} reload={reload} say={say} />}
      </>}
    </div>
  );
}
