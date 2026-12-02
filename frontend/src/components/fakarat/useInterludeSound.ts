'use client';
// 🔊 صوت الفقرات على الجهاز اللي اختاره الليدر: شاشة العرض أو جوّاله (قرار المالك 2026-12-02 — بدل لابتوب الصوت ورابطه).
// • active: هالجهاز هو مصدر الصوت الآن. غير هيك ساكت تماماً (وبيسكت فوراً لو الليدر غيّر المصدر).
// • المتصفّح ما بيسمح بالصوت قبل ضغطة على الجهاز: unlock() من ضغطة. ready = الصوت مفتوح فعلاً.
// • كلّ مرحلة بالفقرة إلها صوتها: المقطع (بالعكس، المقدّمة، كمّل الكلمة، موسيقى الكاريوكي) بلحظة مشتركة مع الشاشة،
//   والمؤثّرات (بداية، قرعة، تفكير، تكتكة آخر ٥ ثواني، كشف، فائز). الأغنية الأصليّة بس لمّا الليدر يعلن الفائز.
// • cmd: أمر من الليدر للشاشة (نغمة تجربة / أسكت) — بيتنفّذ إذا وصل خلال ١٥ ثانية من إرساله.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { serverNow } from '@/components/bingo/bingo-client';
import { workerTimers } from '@/components/bingo/worker-timers';
import { TYPE_LABEL, secsLeft, type Interlude } from './fakarat-client';
import { createSnd } from './fakarat-sound';

export type SoundCmd = { k: 'test' | 'hush'; at: number } | null | undefined;

export function useInterludeSound(iv: Interlude | null, active: boolean, cmd?: SoundCmd) {
  const [status, setStatus] = useState<{ t: string; k: string }>({ t: 'ساكت', k: '' });
  const [ready, setReady] = useState(false);
  const snd = useMemo(() => (typeof window === 'undefined' ? null : createSnd((t, k) => setStatus({ t, k: k || '' }))), []);
  /** من ضغطة فقط */
  const unlock = useCallback(() => { snd?.unlock(); setTimeout(() => setReady(!!snd?.unlocked()), 150); }, [snd]);
  // الصوت ممكن ينقفل لحاله (مكالمة على الآيفون، الجهاز نام…) ← نراقبه كلّ ثانية
  useEffect(() => { const h = setInterval(() => setReady(!!snd?.unlocked()), 1000); return () => clearInterval(h); }, [snd]);
  const on = active && ready;
  const ivRef = useRef<Interlude | null>(iv); ivRef.current = iv;
  const prev = useRef<{ id: number | null; stage: string; score: number; tick: number }>({ id: null, stage: '', score: 0, tick: -1 });

  // مش مصدر الصوت ← ساكت، والمرحلة الحاليّة بتنعزف من أوّلها لمّا يرجع مصدراً
  useEffect(() => { if (!active) { snd?.stop(); prev.current = { id: null, stage: '', score: 0, tick: -1 }; } }, [active, snd]);

  // كلّ تغيير بالمرحلة ← صوته
  useEffect(() => {
    if (!snd || !on) return;
    const p = prev.current;
    if (!iv) { if (p.id) { snd.stop(); setStatus({ t: 'ساكت — رجعنا لسحب الأرقام', k: '' }); } prev.current = { id: null, stage: '', score: 0, tick: -1 }; return; }
    const changed = iv.id !== p.id || iv.stage !== p.stage;
    const score = (iv.score?.[0] || 0) + (iv.score?.[1] || 0);
    if (changed && iv.preload) snd.prefetch(iv.preload); // جاهز قبل «ابدأ»
    if (iv.type === 'duel' && iv.id === p.id && score > p.score) snd.fx.point();
    if (changed) {
      const name = iv.item.title || iv.item.answer || TYPE_LABEL[iv.type];
      if (iv.stage === 'title') { snd.stop(); snd.fx.sting(); }
      else if (iv.stage === 'spun') snd.fx.spin();
      else if (iv.stage === 'live') {
        if (iv.audio) snd.clip(iv.audio.url, iv.type === 'karaoke' ? `كاريوكي «${iv.item.title}»` : TYPE_LABEL[iv.type], iv.audio.at, iv.audio.offset, serverNow, iv.type === 'karaoke');
        else if (iv.type !== 'karaoke') snd.fx.think();
      } else if (iv.stage === 'rating') { snd.stop(); snd.fx.think(); }
      else if (iv.stage === 'reveal') { snd.stop(); snd.fx.chime(); }
      // إعلان الفائز: موسيقى الفوز، وبعدها الأغنية الأصليّة (بالعكس، المقدّمة، كمّل الكلمة)
      else if (iv.stage === 'winner') { snd.stop(); snd.fx.fanfare(); if (iv.audio) snd.clip(iv.audio.url, `الأغنية: «${name}»`, iv.audio.at, 0, serverNow); }
      else if (iv.stage === 'prize') snd.fx.chime();
    }
    prev.current = { id: iv.id, stage: iv.stage, score, tick: changed ? -1 : p.tick };
  }, [iv, on, snd]);

  // تكتكة آخر ٥ ثوانٍ للجواب من التطبيق (عامل خلفيّ: ما بيتبطّأ لو الصفحة تغطّت)
  useEffect(() => {
    if (!snd || !on) return;
    const T = workerTimers();
    T.setInterval(() => {
      const x = ivRef.current; if (!x || x.stage !== 'live' || x.mode !== 'app' || !x.item.options || !x.t0) return;
      const left = secsLeft(x, serverNow());
      if (left <= 5 && left > 0 && left !== prev.current.tick) { prev.current.tick = left; snd.fx.tick(); }
    }, 200);
    return () => T.close();
  }, [on, snd]);

  // أوامر الليدر للشاشة: نغمة تجربة / أسكت
  const lastCmd = useRef<number>(cmd?.at ?? 0);
  useEffect(() => {
    if (!cmd || cmd.at === lastCmd.current) return;
    lastCmd.current = cmd.at;
    if (!snd || !on || serverNow() - cmd.at > 15_000) return;
    if (cmd.k === 'test') snd.fx.chime(); else { snd.stop(); setStatus({ t: 'أسكتّه الليدر', k: '' }); }
  }, [cmd?.at, cmd?.k, on, snd]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    ready, on, unlock, status,
    /** من ضغطة: يفتح الصوت ويشغّل نغمة */
    test: () => { if (!snd) return; snd.unlock(); snd.fx.chime(); setTimeout(() => setReady(snd.unlocked()), 150); },
    stop: () => { snd?.stop(); setStatus({ t: 'ساكت', k: '' }); },
  };
}
