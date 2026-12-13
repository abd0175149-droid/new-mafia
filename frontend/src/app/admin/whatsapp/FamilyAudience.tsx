'use client';
// ══════════════════════════════════════════════════════
// 👨‍👩‍👦 خطوة «لمن؟» في العيلة: من أيّ رقمٍ يخرج البثّ، وحالة كلّ رقم، ولوح التوزيع بالأوقات، ومن لا يصله ولماذا
// ══════════════════════════════════════════════════════
// صفرُ مستلمين بلا سبب كان يبدو عطلاً: هنا يظهر السبب من أوّل خطوة (المفاتيح مطفأة، أو رقمٌ في حمايته…).

import { Meter } from './wa-ui';

export const UNREACHABLE_AR: Record<string, string> = {
  optout: 'طلب إيقاف الرسائل',
  since: 'راسلَنا قبل «منذ»',
  line_off: 'راسل رقماً بثّه مطفأ أو في حمايته أو مستبعَد',
  meta_closed: 'راسل سالفو ومجلسه لا يتّسع الآن',
  old_only: 'راسل الرقم القديم وحده',
  never: 'لم يراسل أيّ رقم',
  excluded: 'استُثني (بثٌّ سابق، أو يدويّاً، أو فوق السقف)',
};

const SMALL = { font: '400 13px/20px var(--font-sans)' } as const;

export function UnreachableList({ unreachable }: { unreachable: Record<string, number> | null | undefined }) {
  if (!unreachable) return null;
  const rs = Object.entries(unreachable).filter(([, n]) => Number(n) > 0).sort((a, b) => Number(b[1]) - Number(a[1]));
  const sum = rs.reduce((s, [, n]) => s + Number(n), 0);
  if (!sum) return null;
  return (
    <details style={{ ...SMALL, marginTop: 4 }}>
      <summary className="muted" style={{ cursor: 'pointer', minHeight: 32 }}>لا يصلهم: <bdi className="ltr">{sum}</bdi> — لماذا؟</summary>
      <div style={{ display: 'grid', gap: 2, marginTop: 4 }}>
        {rs.map(([k, n]) => (
          <div key={k} className="muted" style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-2)' }}>
            <span>{UNREACHABLE_AR[k] || k}</span><bdi className="ltr">{String(n)}</bdi>
          </div>
        ))}
      </div>
    </details>
  );
}

export default function FamilyAudience({ aud, skip, onSkip, fmtAt, activityId }: {
  aud: any; skip: number[]; onSkip: (ids: number[]) => void;
  fmtAt: (iso?: string | null) => string; activityId: number | null;
}) {
  const states: any[] = Array.isArray(aud?.lineStates) ? aud.lineStates : [];
  if (!states.length) return null;
  const byLine: Record<string, number> = aud?.byLine || {};
  const eta = aud?.lineEta?.lines || {};
  const allClosed = states.every(s => !s.open);
  const mx = Math.max(1, ...Object.values(byLine).map(Number));
  const late = Object.keys(byLine).reduce((s, id) => s + Number(eta[id]?.late || 0), 0);
  const toggle = (id: number) => onSkip(skip.includes(id) ? skip.filter(x => x !== id) : [...skip, id]);

  return (
    <div className="wa-card stack" style={{ gap: 'var(--space-3)' }}>
      <div>
        <b style={{ font: '700 15px/22px var(--font-sans)' }}>من أيّ رقمٍ يخرج؟</b>
        <div className="muted" style={SMALL}>كلّ شخصٍ يصله البثّ من رقمٍ راسله هو، وسالفو أوّلاً لمن مجلسه مفتوح. أطفئ رقماً لتستبعده من هذا البثّ وحده.</div>
      </div>

      {allClosed && (
        <div className="wa-banner warn">
          <div>
            <b>البثّ مطفأ لكلّ أرقام العيلة، فلا أحد يصله الآن.</b>{' '}
            افتح مفتاح البثّ لرقمٍ واحدٍ على الأقلّ من{' '}
            <a href="/admin/whatsapp?tab=lines" style={{ textDecoration: 'underline' }}>شاشة الأرقام</a>.
          </div>
        </div>
      )}

      <div className="stack" style={{ gap: 'var(--space-2)' }}>
        {states.map(s => {
          const n = Number(byLine[s.id] || 0);
          const off = skip.includes(s.id);
          const e = eta[s.id];
          return (
            <div key={s.id} className="stack" style={{ gap: 2 }}>
              <div className="row" style={{ gap: 'var(--space-2)' }}>
                <button type="button" className="wa-chip" aria-pressed={!off && s.open} disabled={!s.open}
                  onClick={() => toggle(s.id)} title={s.open ? (off ? 'أعده إلى هذا البثّ' : 'استبعده من هذا البثّ') : s.why || ''}
                  style={{ flex: '0 1 140px', minWidth: 0, color: s.color || undefined, opacity: s.open && !off ? 1 : 0.55, minHeight: 40 }}>
                  <span className="trunc">{s.emoji} {s.name}</span>
                </button>
                <Meter pct={s.open && !off ? Math.round(n / mx * 100) : 0} tone="info" style={{ flex: 1, minWidth: 40 }} />
                <b className="ltr">{s.open && !off ? n : 0}</b>
              </div>
              <div className="muted" style={{ ...SMALL, paddingInlineStart: 4 }}>
                {!s.open ? s.why
                  : off ? 'استبعدتَه من هذا البثّ'
                  : !n ? 'لا أحد له من هذا الجمهور'
                  : e?.why ? e.why
                  : e?.salvo ? `يخرج من مجلسه أثناء الإرسال، وينتهي ${fmtAt(e.lastAt)}`
                  : e ? `من ${fmtAt(e.firstAt)} حتّى ${fmtAt(e.lastAt)} · سقف اليوم ${e.dayCap}${e.todaySent ? ` (خرج منه ${e.todaySent})` : ''}`
                  : ''}
              </div>
            </div>
          );
        })}
      </div>

      {late > 0 && (
        <div style={{ ...SMALL, color: 'var(--warn)' }}>
          تنتهي صلاحيّة الرسالة {fmtAt(aud?.lineEta?.expiresAt)}{activityId ? ' (موعد الفعاليّة)' : ' (بعد 48 ساعة)'}: <b className="ltr">{late}</b> لن يلحقوا، فلا تخرج رسائلهم. ضيّق الجمهور أو ابدأ أبكر.
        </div>
      )}
      <UnreachableList unreachable={aud?.unreachable} />
    </div>
  );
}
