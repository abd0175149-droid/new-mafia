// 🔊 صوت الفقرات — Web Audio (الملف بـ fetch ثمّ فكّه وتشغيله) + مؤثّرات مولّدة بلا ملفات.
// بيشتغل على مصدر الصوت اللي اختاره الليدر: شاشة العرض أو جوّال الليدر (useInterludeSound).
// نفس المحرّك المجرَّب في محاكاة «فقرات البنغو».
export type SndStatus = (text: string, kind?: 'on' | 'bad' | '') => void;

export function createSnd(status: SndStatus) {
  let ctx: AudioContext | null = null, master: GainNode | null = null, cur: any[] = [], bed: any = null;
  const cache: Record<string, Promise<AudioBuffer>> = {};
  function ensure() {
    if (!ctx) { const C: any = (window as any).AudioContext || (window as any).webkitAudioContext; if (!C) { status('المتصفّح ما بيدعم الصوت', 'bad'); return null; }
      ctx = new C(); master = ctx!.createGain(); master.gain.value = 0.95; master.connect(ctx!.destination); }
    if (ctx!.state === 'suspended') ctx!.resume().catch(() => { });
    return ctx;
  }
  function buf(url: string) {
    if (!cache[url]) {
      cache[url] = fetch(url).then(r => { if (!r.ok) throw new Error('الملف ما وصل ' + r.status); return r.arrayBuffer(); })
        .then(x => new Promise<AudioBuffer>((ok, no) => ensure()!.decodeAudioData(x, ok, no)));
      cache[url].catch(() => { delete cache[url]; });
    }
    return cache[url];
  }
  function stop() { cur.forEach(n => { try { n.stop(); } catch { } }); cur = []; if (bed) { try { bed.disconnect(); } catch { } bed = null; } }
  /** يشغّل ملفاً عند لحظة بساعة الخادم (atMs) من موضع offset.
   *  sync (الكاريوكي: الكلمات على الشاشة ماشية بالوقت): لو تأخّرنا يدخل من مكانه الصحيح.
   *  بدونه (مقاطع التخمين والجواب، ثواني قليلة): لو تأخّر التحميل بينسمع كامل من أوّله بدل ما ينحذف. */
  async function clip(url: string, label: string, atMs: number | null, offset: number, serverNow: () => number, sync = false) {
    if (!ensure()) return; stop(); status('بحمّل ' + label + '…');
    const my = {}; cur.push(my);
    try {
      const b = await buf(url); if (!cur.includes(my)) return;
      const wait = atMs ? atMs - serverNow() : 0;
      const late = sync && wait < 0 ? -wait / 1000 : 0;
      const from = offset + late; if (from >= b.duration - 0.2) { status('خلص: ' + label); return; }
      const src = ctx!.createBufferSource(); src.buffer = b; src.connect(master!);
      src.start(ctx!.currentTime + Math.max(0, wait / 1000), from);
      cur = cur.filter(x => x !== my).concat(src);
      status('▶ ' + label, 'on');
      src.onended = () => { if (cur.includes(src)) status('خلص: ' + label); };
    } catch (e: any) { status('ما اشتغل ' + label + ': ' + (e?.message || e), 'bad'); }
  }
  function prefetch(url: string) { if (ctx) buf(url).catch(() => { }); }
  /** يُستدعى من ضغطة (المتصفّح ما بيسمح بالصوت قبلها): يفتح الصوت، ويشغّل صمتاً قصيراً (آيفون القديم)،
   *  وعلى آيفون يخلّي الصوت يطلع حتّى لو زرّ الصامت مفعّل (audioSession = playback). */
  function unlock() {
    try { const as = (navigator as any).audioSession; if (as && as.type !== 'playback') as.type = 'playback'; } catch { }
    const c = ensure(); if (!c) return;
    try { const b = c.createBuffer(1, 1, 22050); const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); } catch { }
  }
  function tone(f: number, t0: number, dur: number, type: OscillatorType = 'sine', vol = 0.2, dest?: AudioNode) {
    const o = ctx!.createOscillator(), g = ctx!.createGain(); o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(dest || master!); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  const fx = {
    sting() { if (!ensure()) return; const t = ctx!.currentTime; [392, 523, 659, 784].forEach((f, i) => tone(f, t + i * 0.08, 0.6, 'triangle', 0.2)); status('♪ بداية فقرة', 'on'); },
    chime() { if (!ensure()) return; const t = ctx!.currentTime; tone(880, t, 0.5, 'sine', 0.25); tone(1320, t + 0.12, 0.8, 'sine', 0.22); status('♪ كشف', 'on'); },
    point() { if (!ensure()) return; const t = ctx!.currentTime; tone(988, t, 0.25, 'triangle', 0.25); tone(1319, t + 0.08, 0.35, 'triangle', 0.2); status('♪ نقطة', 'on'); },
    fanfare() { if (!ensure()) return; const t = ctx!.currentTime; [523, 659, 784, 1047].forEach((f, i) => tone(f, t + i * 0.13, 0.5, 'triangle', 0.24)); [523, 659, 784, 1047].forEach(f => tone(f, t + 0.6, 1.6, 'triangle', 0.12)); status('♪ الفائز', 'on'); },
    spin() { if (!ensure()) return; let t = ctx!.currentTime, gap = 0.05; for (let i = 0; i < 34; i++) { tone(1400, t, 0.03, 'square', 0.06); t += gap; gap *= 1.06; } status('♪ القرعة', 'on'); },
    tick() { if (!ensure()) return; tone(1050, ctx!.currentTime, 0.06, 'square', 0.08); },
    // دقّتين كلّ ثانية، مجدولة مسبقاً على ساعة الصوت لدقيقتين (مش setInterval: الصفحة المخفيّة بتتبطّأ مؤقّتاتها)؛ stop() بيفصل الخطّ كلّه
    think() {
      if (!ensure()) return; stop();
      bed = ctx!.createGain(); bed.connect(master!);
      const t = ctx!.currentTime + 0.02;
      for (let k = 0; k < 240; k++) { const at = t + k * 0.5; tone(k % 4 < 2 ? 110 : 98, at, 0.32, 'sine', 0.22, bed); tone(k % 2 ? 660 : 880, at, 0.05, 'square', 0.035, bed); }
      status('♪ موسيقى التفكير', 'on');
    },
  };
  return { ensure, unlock, stop, clip, prefetch, fx, unlocked: () => !!ctx && ctx.state === 'running' };
}
