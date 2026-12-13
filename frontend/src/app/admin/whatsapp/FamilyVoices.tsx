'use client';
// ══════════════════════════════════════════════════════
// 🎙️ ب٢: البثّ بأصوات العيلة — نسخةٌ لكلّ رقمٍ مشارك، تُكتب بالنموذج وتُعدَّل باليد
// ══════════════════════════════════════════════════════
// الفحوص نفسها التي يفرضها الخادم (wa-transport/voices.ts · checkVoice): المتغيّرات كما هي، والأرقام
// والأسعار كما هي، والروابط كما هي، ولا كلمة ممنوعة في صوت صاحبها، و٩٠٠ حرف حدّاً.
// بلا نسخ: تخرج رسالتك بتحيّة كلّ رقم وختامه — النسخ تحسينٌ لا شرط.

import { useState } from 'react';
import { Check, Loader2, RefreshCw, Sparkles, TriangleAlert, X } from 'lucide-react';
import { swalToast } from '@/lib/swal';

export const VOICE_MAX = 900;
const VRE = /\{[^{}\n]{1,30}\}/g;
const LRE = /https?:\/\/[^\s)»"']+|www\.[^\s)»"']+/gi;
const latin = (s: string) => s.replace(/[٠-٩۰-۹]/g, d => { const c = d.charCodeAt(0); return String(c >= 0x06f0 ? c - 0x06f0 : c - 0x0660); });
const uniq = <T,>(a: T[]) => Array.from(new Set(a));
const varsOf = (s: string) => uniq(s.match(VRE) || []);
const numsOf = (s: string) => uniq(latin(s.replace(VRE, ' ').replace(LRE, ' ')).match(/\d+(?:[.,]\d+)?/g) || []);
const linksOf = (s: string) => uniq((s.match(LRE) || []).map(u => u.replace(/[.,،؛]+$/, '')));

export type VoiceCheck = { ok: boolean; text: string };
export type VoiceLine = { code: string; name: string; emoji: string; color?: string; bans?: string };

export function checkVoice(original: string, version: string, l: VoiceLine): VoiceCheck[] {
  const v = String(version || '');
  if (!v.trim()) return [{ ok: false, text: 'النسخة فارغة' }];
  const r: VoiceCheck[] = [];
  const ov = varsOf(original), tv = varsOf(v);
  const miss = ov.filter(x => !tv.includes(x)), extra = tv.filter(x => !ov.includes(x) && x !== '{الاسم}');
  r.push(miss.length ? { ok: false, text: `سقط متغيّر: ${miss.join('، ')}` } : extra.length ? { ok: false, text: `متغيّر جديد: ${extra.join('، ')}` } : { ok: true, text: `المتغيّرات كما هي (${ov.length})` });
  const on = numsOf(original), tn = numsOf(v);
  const nm = on.filter(x => !tn.includes(x)), ne = tn.filter(x => !on.includes(x));
  r.push(nm.length ? { ok: false, text: `سقط رقم: ${nm.join('، ')}` } : ne.length ? { ok: false, text: `رقم جديد: ${ne.join('، ')}` } : { ok: true, text: on.length ? 'الأرقام والأسعار كما هي' : 'لا أرقام في النصّ' });
  const ol = linksOf(original), tl = linksOf(v);
  r.push(ol.every(x => tl.includes(x)) && tl.every(x => ol.includes(x)) ? { ok: true, text: ol.length ? 'الروابط كما هي' : 'لا روابط' } : { ok: false, text: 'الروابط تغيّرت' });
  const bans = uniq(String(l.bans || '').split(/[،,]/).map(s => s.trim()).filter(Boolean)).filter(b => v.includes(b));
  r.push(bans.length ? { ok: false, text: `كلمة ممنوعة في صوت ${l.name}: ${bans.join('، ')}` } : { ok: true, text: 'لا كلمات ممنوعة' });
  r.push(v.length <= VOICE_MAX ? { ok: true, text: `${v.length} حرفاً من ${VOICE_MAX}` } : { ok: false, text: `أطول من ${VOICE_MAX} حرف` });
  if (/(?:لست|مش|مو|ما ني)\s*(?:بوت|روبوت|آلة)/.test(v)) r.push({ ok: false, text: 'ادّعاء أنّه ليس بوتاً' });
  return r;
}

/** كلّ النسخ المكتوبة سليمة؟ (لا نسخ = سليم: تخرج بتحيّة الرقم وختامه) */
export function voicesValid(body: string, voices: Record<string, string>, lines: VoiceLine[]): boolean {
  return lines.every(l => voices[l.code] == null || checkVoice(body.trim(), voices[l.code], l).every(c => c.ok));
}

export default function FamilyVoices({ body, lines, voices, setVoices, writtenFor, setWrittenFor, apiFetch }: {
  body: string; lines: VoiceLine[]; voices: Record<string, string>;
  setVoices: (f: (v: Record<string, string>) => Record<string, string>) => void;
  writtenFor: string; setWrittenFor: (s: string) => void;
  apiFetch: (url: string, opts?: any) => Promise<any>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const text = body.trim();
  const any = lines.some(l => voices[l.code] != null);
  const stale = any && writtenFor !== text;

  const write = async (codes: string[]) => {
    if (text.length < 5) { swalToast('اكتب الرسالة أوّلاً', 'error'); return; }
    setBusy(codes.length === 1 ? codes[0] : 'all');
    try {
      const r = await apiFetch('/api/whatsapp/open-window-broadcast/voices', { method: 'POST', body: JSON.stringify({ body: text, codes }) });
      const drafts: any[] = r.drafts || [];
      setVoices(v => { const n = { ...v }; for (const d of drafts) n[d.code] = d.text; return n; });
      setNotes(o => { const n = { ...o }; for (const d of drafts) n[d.code] = d.source === 'model' ? '' : (d.note || ''); return n; });
      setWrittenFor(text);
    } catch (e: any) { swalToast(e.message || 'تعذّرت الكتابة', 'error'); }
    setBusy(null);
  };

  return (
    <div className="wa-card stack" style={{ gap: 'var(--space-3)', borderColor: 'var(--gold, #c5a059)' }}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 'var(--space-2)' }}>
        <div className="grow" style={{ minWidth: 0 }}>
          <b style={{ font: '700 15px/22px var(--font-sans)' }}>بأصوات العيلة</b>
          <div className="muted" style={{ font: '400 13px/20px var(--font-sans)' }}>
            كلّ رقمٍ مشارك يكتبها بأسلوبه. المتغيّرات تبقى متغيّرات، والأرقام والروابط لا تتغيّر.
          </div>
        </div>
        <button type="button" disabled={!!busy || text.length < 5} onClick={() => write(lines.map(l => l.code))} className="wa-btn primary">
          {busy === 'all' ? <Loader2 aria-hidden className="animate-spin" /> : <Sparkles aria-hidden />}
          {any ? 'أعد كتابتها كلّها' : 'اكتبها بأصوات العيلة'}
        </button>
      </div>
      {!any && (
        <p className="muted" style={{ margin: 0, font: '400 13px/20px var(--font-sans)' }}>
          بلا نسخ: تخرج رسالتك كما هي، بتحيّة كلّ رقم وختامه.
        </p>
      )}
      {stale && (
        <p className="row" style={{ margin: 0, font: '500 13px/20px var(--font-sans)', color: 'var(--warn)', alignItems: 'flex-start' }}>
          <TriangleAlert aria-hidden />تغيّر نصّك بعد كتابة النسخ — راجعها أو أعد كتابتها.
        </p>
      )}
      {any && lines.map(l => {
        const v = voices[l.code];
        if (v == null) return (
          <div key={l.code} className="row" style={{ gap: 'var(--space-2)' }}>
            <span style={{ font: '700 14px/20px var(--font-sans)', color: l.color }}>{l.emoji} {l.name}</span>
            <span className="muted grow" style={{ font: '400 13px/20px var(--font-sans)' }}>بلا نسخة: بتحيّته وختامه</span>
            <button type="button" disabled={!!busy} onClick={() => write([l.code])} className="wa-btn">
              {busy === l.code ? <Loader2 aria-hidden className="animate-spin" /> : <Sparkles aria-hidden />}اكتبها
            </button>
          </div>
        );
        const c = checkVoice(text, v, l);
        const ok = c.every(x => x.ok);
        return (
          <div key={l.code} className="stack" style={{ gap: 6, padding: 'var(--space-2)', borderRadius: 'var(--radius-md)', border: `1px solid ${ok ? 'var(--line, #2f2a24)' : 'var(--danger)'}` }}>
            <div className="row" style={{ gap: 'var(--space-2)' }}>
              <label htmlFor={`voice-${l.code}`} className="grow" style={{ font: '700 14px/20px var(--font-sans)', color: l.color }}>{l.emoji} {l.name}</label>
              <button type="button" disabled={!!busy} onClick={() => write([l.code])} className="wa-btn" title="أعد كتابة هذه النسخة">
                {busy === l.code ? <Loader2 aria-hidden className="animate-spin" /> : <RefreshCw aria-hidden />}أعد كتابتها
              </button>
              <button type="button" onClick={() => setVoices(o => { const n = { ...o }; delete n[l.code]; return n; })} className="wa-iconbtn" aria-label={`احذف نسخة ${l.name}`} title="احذف النسخة: يخرج نصّك بتحيّته وختامه">
                <X aria-hidden />
              </button>
            </div>
            <textarea id={`voice-${l.code}`} value={v} dir="rtl" rows={6} maxLength={VOICE_MAX + 100} className="wa-textarea"
              onChange={e => { const t = e.target.value; setVoices(o => ({ ...o, [l.code]: t })); }} />
            {notes[l.code] && <div className="muted" style={{ font: '400 13px/20px var(--font-sans)' }}>{notes[l.code]}</div>}
            <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 2, font: '400 13px/20px var(--font-sans)' }}>
              {c.map((x, i) => (
                <li key={i} className="row" style={{ gap: 4, color: x.ok ? 'var(--ok)' : 'var(--danger)' }}>
                  {x.ok ? <Check className="s" aria-hidden /> : <X className="s" aria-hidden />}{x.text}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
