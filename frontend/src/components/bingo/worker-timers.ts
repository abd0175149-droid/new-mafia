// ⏱️ مؤقّتات من عامل خلفيّ (Worker): Chrome بيبطّئ مؤقّتات الصفحة المخفيّة (لمرّة بالدقيقة بعد ٥ دقايق)،
// ومؤقّتات العامل ما بتتبطّأ. لابتوب الصوت ممكن تتغطّى نافذته (VirtualDJ مثلاً) والمقاطع لازم تضلّ بوقتها.
// إذا ما انخلق العامل لأيّ سبب بنرجع لمؤقّتات الصفحة العاديّة.
export interface Timers { setTimeout(fn: () => void, ms: number): number; setInterval(fn: () => void, ms: number): number; clear(id: number): void; close(): void }

const SRC = `const m=new Map();onmessage=e=>{const d=e.data;if(d.c){clearTimeout(m.get(d.id));clearInterval(m.get(d.id));m.delete(d.id);return}
const f=()=>postMessage(d.id);m.set(d.id,d.r?setInterval(f,d.ms):setTimeout(()=>{m.delete(d.id);f()},d.ms))}`;

const pageTimers = (): Timers => {
  const kinds = new Map<number, 'i' | 't'>();
  return {
    setTimeout: (fn, ms) => { const id = window.setTimeout(() => { kinds.delete(id); fn(); }, ms); kinds.set(id, 't'); return id; },
    setInterval: (fn, ms) => { const id = window.setInterval(fn, ms); kinds.set(id, 'i'); return id; },
    clear: (id) => { if (kinds.get(id) === 'i') window.clearInterval(id); else window.clearTimeout(id); kinds.delete(id); },
    close: () => { kinds.forEach((k, id) => (k === 'i' ? window.clearInterval(id) : window.clearTimeout(id))); kinds.clear(); },
  };
};

export function workerTimers(): Timers {
  try {
    const url = URL.createObjectURL(new Blob([SRC], { type: 'text/javascript' }));
    const w = new Worker(url);
    URL.revokeObjectURL(url);
    let n = 0;
    const cbs = new Map<number, () => void>();
    w.onmessage = (e) => { const f = cbs.get(e.data); if (f) f(); };
    const start = (fn: () => void, ms: number, r: boolean) => {
      const id = ++n;
      cbs.set(id, r ? fn : () => { cbs.delete(id); fn(); });
      w.postMessage({ id, ms: Math.max(0, ms), r });
      return id;
    };
    return {
      setTimeout: (fn, ms) => start(fn, ms, false),
      setInterval: (fn, ms) => start(fn, ms, true),
      clear: (id) => { if (cbs.delete(id)) w.postMessage({ id, c: 1 }); },
      close: () => { cbs.clear(); w.terminate(); },
    };
  } catch { return pageTimers(); }
}
