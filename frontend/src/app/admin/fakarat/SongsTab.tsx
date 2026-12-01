'use client';
// 🎵 بنك الفقرات — الأغاني: إضافة برابط يوتيوب، ومتابعة المعالجة، وتفاصيل كلّ أغنية
// (المقاطع، ونقطتا التقطيع، ومحرّر الكلمات مع معاينة الكاريوكي).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Banner, Card, Empty, Field, Meter, Seg, Setting, Skel, Toggle } from '../whatsapp/wa-ui';
import { fk, fileUrl, mmss, norm, songBusy, SONG_STATUS, USES } from '@/components/fakarat/fakarat-admin';
import type { FkBank, FkFileKey, FkLyric, FkSong, FkSongFull, FkUseKey, FkUses } from '@/components/fakarat/fakarat-admin';
import { ConfirmDel, N, TagInput, WrongInputs, wrongProblem } from './fk-ui';

type Say = (text: string, tone?: 'ok' | 'danger' | 'info') => void;
interface Preview { title: string; author: string; thumbnail: string; videoId: string; duplicateOf?: number | null }
const ALL_USES: Record<FkUseKey, boolean> = { rev: true, intro: true, complete: true, karaoke: true };
const FILES: ReadonlyArray<readonly [FkFileKey, string, string]> = [
  ['master', 'الأغنية كاملة', 'المصدر الذي تُقطَّع منه المقاطع'],
  ['rev', 'المقطع بالعكس', 'سؤال «الأغنية بالعكس» — ٩ ثوانٍ'],
  ['ans', 'المقطع نفسه للأمام', 'يُسمَع عند كشف الجواب'],
  ['intro', 'أوّل ٣ ثوانٍ', 'سؤال «خمّن من المقدّمة»'],
  ['lead', 'ما قبل المقطع', '«كمّل الكلمة» — ١٤ ثانية تنتهي عند بداية المقطع'],
  ['inst', 'الموسيقى بلا صوت', 'للكاريوكي'],
];
const r2 = (v: number) => Math.round(v * 100) / 100;
const fmt = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '' : String(r2(v)));

function StatusBadge({ s }: { s: Pick<FkSong, 'status' | 'paused'> }) {
  const [label, tone] = SONG_STATUS[s.status] || [s.status, undefined];
  return <><Badge tone={tone}>{label}</Badge>{s.paused && songBusy(s) && <Badge tone="warn">متوقّف مؤقتاً</Badge>}</>;
}

function Progress({ s }: { s: Pick<FkSong, 'status' | 'step' | 'progress' | 'paused' | 'error'> }) {
  if (s.status === 'failed') return s.error ? <span className="fk-err">{s.error}</span> : null;
  if (!songBusy(s)) return null;
  return <>
    <span className="fk-step">{s.step || (s.paused ? 'متوقّف مؤقتاً لأنّ في لعبة شغّالة' : SONG_STATUS[s.status]?.[0] || '…')} <N>{Math.round(s.progress || 0)}%</N></span>
    <Meter pct={s.progress || 0} tone={s.paused ? 'warn' : 'info'} />
  </>;
}

function UsesChecks({ value, onChange, idp }: { value: FkUses; onChange: (v: FkUses) => void; idp: string }) {
  return (
    <div className="fk-checks" role="group" aria-label="تُستعمل في">
      {USES.map(([k, l]) => (
        <label key={k} className="fk-check" htmlFor={`${idp}-${k}`}>
          <input id={`${idp}-${k}`} type="checkbox" checked={value[k] !== false} onChange={e => onChange({ ...value, [k]: e.target.checked })} />{l}
        </label>
      ))}
    </div>
  );
}

// ── إضافة أغنية ─────────────────────────────────────────
function AddSong({ tags, onAdded, onOpen }: { tags: string[]; onAdded: (id: number) => void; onOpen: (id: number) => void }) {
  const [url, setUrl] = useState('');
  const [pv, setPv] = useState<Preview | null>(null);
  const [pvErr, setPvErr] = useState('');
  const [pvFor, setPvFor] = useState('');
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [tg, setTg] = useState<string[]>([]);
  const [uses, setUses] = useState<FkUses>(ALL_USES);
  const [busy, setBusy] = useState<'' | 'pv' | 'add'>('');
  const [err, setErr] = useState('');
  const u = url.trim();
  const ready = !!u && pvFor === u;
  const preview = async () => {
    if (!u) return;
    setBusy('pv'); setPv(null); setPvErr(''); setErr('');
    try { setPv(await fk<Preview>('/admin/songs/preview', 'POST', { url: u })); } catch (e: any) { setPvErr(e.message); }
    setPvFor(u); setBusy('');
  };
  const add = async () => {
    setBusy('add'); setErr('');
    try {
      const r = await fk<{ id: number }>('/admin/songs', 'POST', { url: u, title: title.trim() || undefined, artist: artist.trim() || undefined, tags: tg, uses });
      setUrl(''); setPv(null); setPvErr(''); setPvFor(''); setTitle(''); setArtist(''); setTg([]); setUses(ALL_USES);
      onAdded(r.id);
    } catch (e: any) { setErr(e.message); }
    setBusy('');
  };
  return (
    <div className="fk-stack">
      <div className="fk-row">
        <input className="wa-input grow fk-ltr" type="url" inputMode="url" aria-label="رابط يوتيوب" placeholder="https://www.youtube.com/watch?v=…" value={url}
          onChange={e => setUrl(e.target.value)} onKeyDown={e => e.key === 'Enter' && u && preview()} />
        <button type="button" className="wa-btn" disabled={!u || busy !== ''} onClick={preview}>{busy === 'pv' ? 'يجلب…' : 'معاينة'}</button>
      </div>
      {ready && pvErr && <Banner tone="danger">{pvErr}</Banner>}
      {ready && pv && <div className="fk-pv">
        {pv.thumbnail && <img src={pv.thumbnail} alt="" />}
        <div className="fk-stack" style={{ gap: 4, flex: 1, minWidth: 200 }}>
          <b>{pv.title || '—'}</b>
          <span className="fk-count">القناة: {pv.author || '—'}</span>
          {pv.duplicateOf ? <Banner tone="warn" action="افتحها" onAction={() => onOpen(pv.duplicateOf as number)}>هذه الأغنية موجودة في البنك (<N>#{pv.duplicateOf}</N>).</Banner> : null}
        </div>
      </div>}
      {ready && (pv || pvErr) && <>
        <div className="fk-grid">
          <Field label="اسم الأغنية (اختياريّ)" htmlFor="sa-title" hint="فارغاً: يؤخذ من يوتيوب"><input id="sa-title" className="wa-input" value={title} maxLength={160} placeholder={pv?.title || ''} onChange={e => setTitle(e.target.value)} /></Field>
          <Field label="المطرب (اختياريّ)" htmlFor="sa-artist" hint="فارغاً: يؤخذ من يوتيوب"><input id="sa-artist" className="wa-input" value={artist} maxLength={160} placeholder={pv?.author || ''} onChange={e => setArtist(e.target.value)} /></Field>
        </div>
        <Field label="الوسوم" htmlFor="sa-tags" hint="لاختيار أغاني ليلة معيّنة من إعدادات اللعبة"><TagInput id="sa-tags" value={tg} onChange={setTg} suggest={tags} /></Field>
        <Field label="تُستعمل في"><UsesChecks idp="sa-u" value={uses} onChange={setUses} /></Field>
        {err && <Banner tone="danger">{err}</Banner>}
        <button type="button" className="wa-btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy !== '' || !USES.some(([k]) => uses[k] !== false)} onClick={add}>
          {busy === 'add' ? 'يضيف…' : pv?.duplicateOf ? 'أضفها مع ذلك' : 'أضف'}
        </button>
        <p className="fk-note">بعد الإضافة تبدأ المعالجة وحدها: تنزيل، ثمّ تقطيع، ثمّ فصل الصوت عن الموسيقى، ثمّ كتابة الكلمات. قد تأخذ عدّة دقائق، وتتوقّف مؤقتاً أثناء أيّ لعبة شغّالة.</p>
      </>}
    </div>
  );
}

// ── سطر في قائمة الأغاني ────────────────────────────────
function SongRow({ s, onOpen }: { s: FkSong; onOpen: () => void }) {
  const on = USES.filter(([k]) => s.uses?.[k] !== false).map(([, l]) => l);
  return (
    <div className={`fk-song${s.active ? '' : ' off'}`}>
      <div className="t">
        <b>{s.title || 'بلا اسم بعد'}{s.artist ? <span className="muted"> — {s.artist}</span> : null}</b>
        <div className="fk-row">
          <StatusBadge s={s} />
          {s.duration ? <span className="fk-count"><N>{mmss(s.duration)}</N></span> : null}
          {s.hasLyrics && <Badge tone="violet">كلمات</Badge>}
          {!s.active && <Badge>مطفأة</Badge>}
          {(s.tags || []).map(t => <Badge key={t} tone="gold">{t}</Badge>)}
          {s.usedCount > 0 && <span className="fk-count">لُعبت <N>{s.usedCount}</N> مرّة</span>}
        </div>
        {s.status === 'ready' && <span className="fk-count">{on.length ? `تُستعمل في: ${on.join('، ')}` : 'لا تُستعمل في أيّ فقرة'}</span>}
        <Progress s={s} />
      </div>
      <button type="button" className="wa-btn sm" onClick={onOpen}>التفاصيل</button>
    </div>
  );
}

// ── الاسم والوسوم والاستعمال ─────────────────────────────
function SongMeta({ s, tags, onSaved, say }: { s: FkSongFull; tags: string[]; onSaved: () => Promise<void>; say: Say }) {
  const [title, setTitle] = useState(s.title || '');
  const [artist, setArtist] = useState(s.artist || '');
  const [tg, setTg] = useState<string[]>(s.tags || []);
  const [uses, setUses] = useState<FkUses>({ ...ALL_USES, ...(s.uses || {}) });
  const [active, setActive] = useState(s.active !== false);
  const [withW, setWithW] = useState(s.wrong?.length === 3);
  const [wrong, setWrong] = useState<string[]>(s.wrong?.length === 3 ? s.wrong.slice() : ['', '', '']);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // يُرسَل ما تغيّر وحده، فلا يُمسح اسمٌ ملأته المعالجة بعد فتح الصفحة
  const save = async () => {
    if (withW) { const p = wrongProblem(title, wrong, 'أو أطفئ «عناوين خاطئة من عندك»'); if (p) { setErr(p); return; } }
    const next: Record<string, any> = { title: title.trim(), artist: artist.trim(), tags: tg, uses, active, wrong: withW ? wrong.map(w => w.trim()) : [] };
    const was: Record<string, any> = { title: s.title || '', artist: s.artist || '', tags: s.tags || [], uses: { ...ALL_USES, ...(s.uses || {}) }, active: s.active !== false, wrong: s.wrong || [] };
    const body: Record<string, any> = {};
    Object.keys(next).forEach(k => { if (JSON.stringify(next[k]) !== JSON.stringify(was[k])) body[k] = next[k]; });
    if (!Object.keys(body).length) { say('لا تغيير لحفظه', 'info'); return; }
    setBusy(true); setErr('');
    try { await fk(`/admin/songs/${s.id}`, 'PUT', body); await onSaved(); say('حُفظت الأغنية', 'ok'); } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="fk-stack">
      <div className="fk-grid">
        <Field label="اسم الأغنية" htmlFor="sm-title"><input id="sm-title" className="wa-input" value={title} maxLength={160} onChange={e => setTitle(e.target.value)} /></Field>
        <Field label="المطرب" htmlFor="sm-artist"><input id="sm-artist" className="wa-input" value={artist} maxLength={160} onChange={e => setArtist(e.target.value)} /></Field>
      </div>
      <Field label="الوسوم" htmlFor="sm-tags"><TagInput id="sm-tags" value={tg} onChange={setTg} suggest={tags} /></Field>
      <Field label="تُستعمل في"><UsesChecks idp="sm-u" value={uses} onChange={setUses} /></Field>
      <Setting title="عناوين خاطئة من عندك" hint={withW ? 'تظهر مع الاسم الصحيح في الخيارات الأربعة' : 'مطفأ: تُختار ثلاثة عناوين من أغاني البنك الأخرى'}>
        <Toggle on={withW} onChange={setWithW} label="عناوين خاطئة من عندك" />
      </Setting>
      {withW && <WrongInputs id="sm-w" value={wrong} onChange={setWrong} />}
      <Setting title="فعّالة" hint="المطفأة لا تُختار في أيّ ليلة"><Toggle on={active} onChange={setActive} label="فعّالة" /></Setting>
      {err && <Banner tone="danger">{err}</Banner>}
      <button type="button" className="wa-btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={save}>{busy ? 'يحفظ…' : 'احفظ'}</button>
    </div>
  );
}

// ── نقطتا التقطيع ───────────────────────────────────────
function SongTiming({ s, masterRef, onSaved, say }: { s: FkSongFull; masterRef: React.RefObject<HTMLAudioElement>; onSaved: () => Promise<void>; say: Say }) {
  const [hook, setHook] = useState(fmt(s.hookStart));
  const [intro, setIntro] = useState(fmt(s.introStart));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const h = Number(hook); const i = Number(intro); const dur = s.duration || 0;
  const changed = (hook !== fmt(s.hookStart)) || (intro !== fmt(s.introStart));
  const canClip = !!s.files?.master && (s.status === 'ready' || s.status === 'failed');
  const problem = hook.trim() === '' || !Number.isFinite(h) || h < 0 || (dur > 0 && h > dur - 9) ? 'بداية المقطع خارج طول الأغنية: يلزم بعدها ٩ ثوانٍ'
    : intro.trim() === '' || !Number.isFinite(i) || i < 0 || (dur > 0 && i > dur - 3) ? 'بداية المقدّمة خارج طول الأغنية' : '';
  const tryAt = (sec: number) => { const a = masterRef.current; if (!a || !Number.isFinite(sec)) return; a.currentTime = Math.max(0, sec); a.play().catch(() => { /* */ }); };
  const reclip = async () => {
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr('');
    try { await fk(`/admin/songs/${s.id}`, 'PUT', { hookStart: r2(h), introStart: r2(i) }); await onSaved(); say('بدأت إعادة التقطيع', 'info'); } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="fk-stack">
      <div className="fk-grid">
        <Field label="بداية المقطع (ثانية)" htmlFor="st-hook" hint="منها يبدأ مقطع «بالعكس» ٩ ثوانٍ، وعندها ينتهي مقطع «كمّل الكلمة»">
          <div className="fk-row">
            <input id="st-hook" className="wa-input fk-num" type="number" step={0.1} min={0} max={dur || undefined} value={hook} onChange={e => setHook(e.target.value)} />
            <button type="button" className="wa-btn sm" disabled={!s.files?.master} onClick={() => tryAt(h)}>▶ اسمع</button>
            <span className="fk-count"><N>{mmss(h)}</N></span>
          </div>
        </Field>
        <Field label="بداية المقدّمة (ثانية)" htmlFor="st-intro" hint="منها تؤخذ أوّل ٣ ثوانٍ لـ«خمّن من المقدّمة»">
          <div className="fk-row">
            <input id="st-intro" className="wa-input fk-num" type="number" step={0.1} min={0} max={dur || undefined} value={intro} onChange={e => setIntro(e.target.value)} />
            <button type="button" className="wa-btn sm" disabled={!s.files?.master} onClick={() => tryAt(i)}>▶ اسمع</button>
            <span className="fk-count"><N>{mmss(i)}</N></span>
          </div>
        </Field>
      </div>
      {err && <Banner tone="danger">{err}</Banner>}
      <div className="fk-row">
        <button type="button" className="wa-btn primary" disabled={busy || !changed || !canClip} onClick={reclip}>{busy ? 'يرسل…' : 'أعد التقطيع'}</button>
        {changed && <button type="button" className="wa-btn" onClick={() => { setHook(fmt(s.hookStart)); setIntro(fmt(s.introStart)); setErr(''); }}>تراجع</button>}
        {!canClip && <span className="fk-count">{s.files?.master ? 'بعد انتهاء المعالجة' : 'بعد تنزيل الأغنية'}</span>}
      </div>
    </div>
  );
}

// ── خانة وقت لسطر من الكلمات ─────────────────────────────
function TimeInput({ value, onChange, label, disabled }: { value: number; onChange: (v: number) => void; label: string; disabled?: boolean }) {
  const [txt, setTxt] = useState(fmt(value));
  useEffect(() => { if (Number(txt) !== r2(value)) setTxt(fmt(value)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [value]);
  return <input className="wa-input fk-num sm" type="number" step={0.1} min={0} aria-label={label} value={txt} disabled={disabled}
    onChange={e => { const t = e.target.value; setTxt(t); const v = Number(t); if (t.trim() !== '' && Number.isFinite(v) && v >= 0) onChange(v); }}
    onBlur={() => setTxt(fmt(value))} />;
}

// ── الكلمات + معاينة الكاريوكي ───────────────────────────
function LyricsEditor({ s, canEdit, onSaved, say }: { s: FkSongFull; canEdit: boolean; onSaved: () => Promise<void>; say: Say }) {
  const server = useMemo(() => (Array.isArray(s.lyrics) ? s.lyrics : []), [s.lyrics]);
  const [rows, setRows] = useState<FkLyric[]>(server);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const instRef = useRef<HTMLAudioElement>(null);
  const curRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef(rows); rowsRef.current = rows;
  const [at, setAt] = useState<{ i: number; live: boolean }>({ i: -1, live: false });
  const src = fileUrl(s.files?.inst);

  // المعالجة أعادت الكلمات ولم يبدأ تعديل: نأخذ الجديد
  const serverKey = JSON.stringify(server);
  useEffect(() => { if (!dirty) setRows(server); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [serverKey]);

  const edit = (fn: (r: FkLyric[]) => FkLyric[]) => { setRows(fn); setDirty(true); };
  const upd = (i: number, p: Partial<FkLyric>) => edit(r => r.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const setStart = (i: number, v: number) => edit(r => r.map((x, k) => (k === i ? { ...x, s: v, e: x.e > v ? x.e : v + 2 } : x)));
  const nudge = (i: number, d: number) => edit(r => r.map((x, k) => { if (k !== i) return x; const ns = Math.max(0, r2(x.s + d)); return { ...x, s: ns, e: r2(x.e + (ns - x.s)) }; }));
  const addAfter = (i: number) => edit(r => {
    const prev = r[i]; const s0 = prev ? r2(prev.e > prev.s ? prev.e : prev.s + 2) : 0;
    const nextS = r.filter(x => x.s > s0).reduce((m, x) => Math.min(m, x.s), Infinity);
    const row: FkLyric = { s: s0, e: r2(Math.min(s0 + 3, Number.isFinite(nextS) ? nextS : s0 + 3)) || s0 + 3, t: '', c: 1 };
    const out = r.slice(); out.splice(i + 1, 0, row); return out;
  });
  const listen = (sec: number) => { const a = instRef.current; if (!a) return; a.currentTime = Math.max(0, sec); a.play().catch(() => { /* */ }); };

  // ترتيب الأسطر حسب البداية (للمعاينة)، والسطر الحاليّ من وقت تشغيل الموسيقى
  const order = useMemo(() => rows.map((_, k) => k).sort((a, b) => rows[a].s - rows[b].s), [rows]);
  const orderRef = useRef(order); orderRef.current = order;
  useEffect(() => {
    const a = instRef.current; if (!a) return;
    let raf = 0;
    const tick = () => {
      const t = a.currentTime; const L = rowsRef.current; const O = orderRef.current;
      let pos = -1;
      for (let k = 0; k < O.length; k++) { if (L[O[k]].s <= t) pos = k; else break; }
      const i = pos >= 0 ? O[pos] : -1;
      const line = i >= 0 ? L[i] : null;
      const live = !!line && t <= line.e + 0.6;
      if (curRef.current && line) curRef.current.style.setProperty('--p', String(Math.max(0, Math.min(1, (t - line.s) / Math.max(0.3, line.e - line.s)))));
      setAt(x => (x.i === i && x.live === live ? x : { i, live }));
      if (!a.paused) raf = requestAnimationFrame(tick);
    };
    const kick = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); };
    a.addEventListener('play', kick); a.addEventListener('seeked', kick); a.addEventListener('pause', kick); a.addEventListener('loadedmetadata', kick);
    return () => { cancelAnimationFrame(raf); a.removeEventListener('play', kick); a.removeEventListener('seeked', kick); a.removeEventListener('pause', kick); a.removeEventListener('loadedmetadata', kick); };
  }, [src]);

  const save = async () => {
    const clean = rows.filter(r => r.t.trim()).map(r => ({ ...r, s: r2(r.s), t: r.t.trim() })).sort((a, b) => a.s - b.s)
      .map((r, k, arr) => ({ ...r, e: r2(r.e > r.s ? r.e : Math.min(r.s + 3, arr[k + 1]?.s ?? r.s + 3)), c: Number.isFinite(r.c) ? r.c : 1 }));
    setBusy(true); setErr('');
    try { await fk(`/admin/songs/${s.id}`, 'PUT', { lyrics: clean }); setDirty(false); setRows(clean); await onSaved(); say('حُفظت الكلمات', 'ok'); } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  const pos = at.i >= 0 ? order.indexOf(at.i) : -1;
  const curLine = at.i >= 0 ? rows[at.i] : null;
  const nextLine = order[pos + 1] != null ? rows[order[pos + 1]] : null;
  const prevLine = pos > 0 ? rows[order[pos - 1]] : null;
  const low = rows.filter(r => r.c < 0.5).length;

  return (
    <div className="fk-stack">
      {src ? <>
        <audio ref={instRef} controls preload="metadata" src={src} style={{ width: '100%' }} />
        <div className="fk-kara" aria-live="off">
          <div className="prev">{at.live ? prevLine?.t : curLine?.t}</div>
          <div ref={curRef} className={`cur${at.live ? '' : ' wait'}`}>{at.live ? curLine?.t : nextLine ? '…' : rows.length ? '' : 'لا كلمات'}</div>
          <div className="next">{nextLine?.t}</div>
        </div>
        <div className="fk-row">
          {s.karaokeStart != null && <button type="button" className="wa-btn sm" onClick={() => listen(s.karaokeStart as number)}>▶ من بداية الكاريوكي (<N>{mmss(s.karaokeStart)}</N>)</button>}
          <span className="fk-count">المعاينة تتبع ما في المحرّر الآن، حتّى قبل الحفظ.</span>
        </div>
      </> : <Banner tone="info">الموسيقى بلا صوت لم تجهز بعد، فالمعاينة تنتظرها.</Banner>}

      {s.lyricsEdited && <Banner tone="violet">الكلمات معدّلة يدويّاً: المعالجة لن تكتب فوقها.</Banner>}
      {low > 0 && <span className="fk-count">الأسطر المعلَّمة بخطّ برتقاليّ على طرفها (<N>{low}</N>) ثقة الكتابة فيها منخفضة: راجعها أوّلاً.</span>}

      {!rows.length ? <Empty icon="🎤" title="لا كلمات بعد">{songBusy(s) ? 'تُكتب الكلمات في آخر خطوة من المعالجة.' : 'أضف الأسطر يدويّاً، أو اطلب «أعد كتابة الكلمات».'}</Empty>
        : <div className="fk-lyr">
          {rows.map((r, i) => (
            <div key={i} className={`${at.i === i && at.live ? 'now' : ''}${r.c < 0.5 ? ' low' : ''}`} title={r.c < 0.5 ? 'ثقة منخفضة' : undefined}>
              <TimeInput value={r.s} onChange={v => setStart(i, v)} label={`بداية السطر ${i + 1}`} disabled={!canEdit} />
              <button type="button" className="wa-btn sm" aria-label="أبكر نصف ثانية" disabled={!canEdit} onClick={() => nudge(i, -0.5)}>−½</button>
              <button type="button" className="wa-btn sm" aria-label="أبطأ نصف ثانية" disabled={!canEdit} onClick={() => nudge(i, 0.5)}>+½</button>
              <input className="wa-input txt" aria-label={`نصّ السطر ${i + 1}`} value={r.t} maxLength={200} disabled={!canEdit} onChange={e => upd(i, { t: e.target.value })} />
              <button type="button" className="wa-btn sm" disabled={!src} onClick={() => listen(r.s)}>اسمع من هون</button>
              <button type="button" className="wa-btn sm" aria-label="سطر بعده" disabled={!canEdit} onClick={() => addAfter(i)}>+</button>
              <button type="button" className="wa-btn sm danger" aria-label="احذف السطر" disabled={!canEdit} onClick={() => edit(x => x.filter((_, k) => k !== i))}>×</button>
            </div>
          ))}
        </div>}

      {err && <Banner tone="danger">{err}</Banner>}
      <div className="fk-row">
        <button type="button" className="wa-btn" disabled={!canEdit} onClick={() => addAfter(rows.length - 1)}>+ سطر</button>
        <button type="button" className="wa-btn primary" disabled={!canEdit || !dirty || busy} onClick={save}>{busy ? 'يحفظ…' : 'احفظ الكلمات'}</button>
        {dirty && <button type="button" className="wa-btn" disabled={busy} onClick={() => { setRows(server); setDirty(false); setErr(''); }}>تراجع</button>}
        {!canEdit && <span className="fk-count">التعديل بعد انتهاء المعالجة</span>}
      </div>
      <p className="fk-note">الأوقات بالثواني من بداية الأغنية الكاملة. «اسمع من هون» يشغّل الموسيقى من بداية السطر لتتأكّد أنّه في وقته. الأسطر الفارغة تُحذف عند الحفظ.</p>
    </div>
  );
}

// ── تفاصيل أغنية ────────────────────────────────────────
function SongDetail({ id, tags, onBack, reload, say }: { id: number; tags: string[]; onBack: () => void; reload: () => Promise<void>; say: Say }) {
  const [s, setS] = useState<FkSongFull | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [tick, setTick] = useState(0);
  const masterRef = useRef<HTMLAudioElement>(null);
  const load = useCallback(async () => {
    try { const d = await fk<any>(`/admin/songs/${id}`); setS(d?.song || d); setErr(''); } catch (e: any) { setErr(e.message); }
  }, [id]);
  useEffect(() => { setS(null); load(); }, [load]);
  const busyNow = !!s && songBusy(s);
  useEffect(() => {
    if (!busyNow) return;
    let alive = true;
    const t = setTimeout(async () => { await load(); if (alive) setTick(x => x + 1); }, 5000);
    return () => { alive = false; clearTimeout(t); };
  }, [busyNow, tick, load]);
  const refresh = useCallback(async () => { await Promise.all([load(), reload()]); }, [load, reload]);
  const act = async (key: string, fn: () => Promise<any>, msg: string) => {
    setBusy(key);
    try { await fn(); await refresh(); say(msg, 'info'); } catch (e: any) { say(e.message, 'danger'); }
    setBusy('');
  };

  if (!s) return <Card title="الأغنية" aside={<button type="button" className="wa-btn sm" onClick={onBack}>رجوع للقائمة</button>}>
    {err ? <Banner tone="danger" action="أعد المحاولة" onAction={load}>{err}</Banner> : <div className="fk-stack"><Skel h={28} /><Skel h={80} /></div>}
  </Card>;

  const canEdit = s.status === 'ready' || s.status === 'failed';
  return <>
    <Card title={<>{s.title || 'بلا اسم بعد'}{s.artist ? ` — ${s.artist}` : ''}</>} aside={<button type="button" className="wa-btn sm" onClick={onBack}>رجوع للقائمة</button>}>
      <div className="fk-stack">
        <div className="fk-row">
          <StatusBadge s={s} />
          {s.duration ? <Badge><N>{mmss(s.duration)}</N></Badge> : null}
          {!s.active && <Badge>مطفأة</Badge>}
          {s.usedCount > 0 && <span className="fk-count">لُعبت <N>{s.usedCount}</N> مرّة</span>}
        </div>
        <Progress s={s} />
        {s.official && <span className="fk-count">{s.official}</span>}
        <div className="fk-row">
          {s.channel && <span className="fk-count">القناة: {s.channel}</span>}
          {s.url && <a className="fk-count fk-ltr" href={s.url} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: 'anywhere' }}>{s.url}</a>}
        </div>
        {err && <Banner tone="danger">{err}</Banner>}
        <div className="fk-row">
          {s.status === 'failed' && <button type="button" className="wa-btn primary" disabled={!!busy} onClick={() => act('retry', () => fk(`/admin/songs/${s.id}/retry`, 'POST'), 'رجعت الأغنية للدور')}>{busy === 'retry' ? '…' : 'أعد المحاولة'}</button>}
          <button type="button" className="wa-btn" disabled={!!busy || !['ready', 'failed'].includes(s.status)} title={s.lyricsEdited ? 'رح تنمسح تعديلاتك اليدويّة وتنكتب الكلمات من جديد' : undefined}
            onClick={() => act('relyrics', () => fk(`/admin/songs/${s.id}/relyrics`, 'POST'), 'بدأت إعادة كتابة الكلمات')}>{busy === 'relyrics' ? '…' : 'أعد كتابة الكلمات'}</button>
          <span style={{ marginInlineStart: 'auto' }}>
            <ConfirmDel label="احذف الأغنية" text="تُحذف الأغنية وكلّ مقاطعها نهائيّاً؟" disabled={!!busy}
              onYes={async () => { try { await fk(`/admin/songs/${s.id}`, 'DELETE'); await reload(); say('حُذفت الأغنية', 'ok'); onBack(); } catch (e: any) { say(e.message, 'danger'); } }} />
          </span>
        </div>
        {s.lyricsEdited && s.status === 'ready' && <span className="fk-count">«أعد كتابة الكلمات» بيمسح تعديلاتك اليدويّة.</span>}
      </div>
    </Card>

    <Card title="المقاطع">
      <div className="fk-audio">
        {FILES.map(([k, label, hint]) => (
          <div key={k}>
            <b>{label}</b><span>{hint}</span>
            {s.files?.[k] ? <audio ref={k === 'master' ? masterRef : undefined} controls preload="none" src={fileUrl(s.files[k])} /> : <span>لم يجهز بعد</span>}
          </div>
        ))}
      </div>
    </Card>

    <Card title="نقطتا التقطيع">
      <SongTiming key={`${s.id}:${s.hookStart}:${s.introStart}`} s={s} masterRef={masterRef} onSaved={refresh} say={say} />
    </Card>

    <Card title="الكلمات والكاريوكي" aside={s.lyrics?.length ? <><N>{s.lyrics.length}</N> سطراً</> : undefined}>
      <LyricsEditor key={s.id} s={s} canEdit={canEdit} onSaved={refresh} say={say} />
    </Card>

    <Card title="الاسم والوسوم والاستعمال">
      <SongMeta key={`${s.id}:${s.title}:${s.artist}`} s={s} tags={tags} onSaved={refresh} say={say} />
    </Card>
  </>;
}

// ── القسم ───────────────────────────────────────────────
export default function SongsTab({ bank, reload, say }: { bank: FkBank; reload: () => Promise<void>; say: Say }) {
  const [open, setOpen] = useState<number | null>(null);
  const [st, setSt] = useState<'all' | 'busy' | 'ready' | 'failed' | 'off'>('all');
  const [q, setQ] = useState('');
  const songs = bank.songs;
  const counts = {
    busy: songs.filter(songBusy).length, ready: songs.filter(s => s.status === 'ready').length,
    failed: songs.filter(s => s.status === 'failed').length, off: songs.filter(s => !s.active).length,
  };
  const list = useMemo(() => {
    const n = norm(q);
    return songs.filter(s =>
      (st === 'all' || (st === 'busy' ? songBusy(s) : st === 'off' ? !s.active : s.status === st))
      && (!n || norm(`${s.title} ${s.artist} ${(s.tags || []).join(' ')}`).includes(n)),
    ).sort((a, b) => b.id - a.id);
  }, [songs, st, q]);

  if (open != null) return <SongDetail id={open} tags={bank.tags} onBack={() => setOpen(null)} reload={reload} say={say} />;
  return <>
    <Card title="أغنية جديدة">
      <AddSong tags={bank.tags} onOpen={setOpen} onAdded={async () => { await reload(); say('أُضيفت الأغنية، وبدأت معالجتها', 'ok'); }} />
    </Card>
    <Card title="الأغاني" aside={<><N>{songs.length}</N> · جاهزة <N>{counts.ready}</N></>}>
      <div className="fk-stack">
        <Seg value={st} onChange={setSt} label="الحالة" options={[
          ['all', 'الكلّ'], ['busy', <>قيد المعالجة <N>{counts.busy}</N></>], ['ready', 'جاهزة'],
          ['failed', <>فشلت <N>{counts.failed}</N></>], ['off', 'مطفأة'],
        ] as const} />
        <input className="wa-input" type="search" aria-label="ابحث في الأغاني" placeholder="ابحث بالاسم أو المطرب أو الوسم…" value={q} onChange={e => setQ(e.target.value)} />
        {counts.busy > 0 && <span className="fk-count">تتحدّث الحالة كلّ ٥ ثوانٍ ما دامت أغنية قيد المعالجة. المعالجة أغنية واحدة في كلّ مرّة.</span>}
        {!songs.length ? <Empty icon="🎵" title="لا أغاني بعد">الصق رابط أغنية من يوتيوب في الأعلى.</Empty>
          : !list.length ? <Empty icon="🔎" title="لا نتائج">غيّر الحالة أو كلمة البحث.</Empty>
            : list.map(s => <SongRow key={s.id} s={s} onOpen={() => setOpen(s.id)} />)}
      </div>
    </Card>
  </>;
}
