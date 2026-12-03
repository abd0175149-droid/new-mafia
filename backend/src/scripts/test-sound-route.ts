// ══════════════════════════════════════════════════════
// 🧪 مصدر صوت المافيا (2026-12-03 — نفس منطق البنجو): شاشة العرض أو جهاز الليدر
//
// تشغيل: npx tsx src/scripts/test-sound-route.ts
// بلا قاعدة ولا Redis: معالجات lobby.socket الحقيقيّة على مقابس وهميّة (ليدر + ٣ شاشات + لاعب).
// الثوابت: «جهاز الليدر» ⇒ ولا شاشة تسمع · «شاشة العرض» بلا تحديد ⇒ كلّ الشاشات (السلوك القديم) ·
//          شاشةٌ أعلنت نفسها ⇒ هي وحدها · اللاعب لا يغيّر المصدر · الجهوزيّة والانقطاع يصلان الليدر.
// ══════════════════════════════════════════════════════
import { registerLobbyEvents } from '../sockets/lobby.socket.js';

let pass = 0, fail = 0;
const check = (n: string, c: boolean, d = '') => { if (c) { pass++; console.log('  ✅ ' + n); } else { fail++; console.log('  ❌ ' + n + (d ? ` — ${d}` : '')); } };

const all: any[] = [];
const io: any = {
  to: (room: string) => ({ emit: (ev: string, d: any) => { for (const s of all.filter(x => x.rooms.has(room))) s._got.push([ev, d]); return true; } }),
  in: (room: string) => ({ fetchSockets: async () => all.filter(s => s.rooms.has(room) && !s.gone), emit: () => true }),
  emit: () => true,
  sockets: { sockets: new Map<string, any>(), adapter: { rooms: new Map() } },
};
let seq = 0;
function mk(data: any) {
  const handlers = new Map<string, Function>();
  const s: any = { id: `s${++seq}`, data, rooms: new Set<string>(), _got: [] as any[], handshake: { auth: {}, headers: {}, query: {}, address: '127.0.0.1' },
    on: (ev: string, fn: Function) => { handlers.set(ev, fn); return s; }, emit: (ev: string, d: any) => { s._got.push([ev, d]); return true; },
    join: (r: string) => s.rooms.add(r), leave: () => {}, to: () => ({ emit: () => true }), broadcast: { emit: () => true } };
  all.push(s); io.sockets.sockets.set(s.id, s);
  registerLobbyEvents(io, s as any);
  const call = (ev: string, d: any) => new Promise<any>((res) => {
    const h = handlers.get(ev); if (!h) return res({ noHandler: ev });
    let done = false;
    Promise.resolve(h(d, (r: any) => { done = true; res(r); })).then(() => { if (!done) setTimeout(() => res(undefined), 30); });
  });
  return { s, call, fire: (ev: string, d: any) => handlers.get(ev)?.(d) };
}
const got = (x: any, ev: string) => x.s._got.filter((g: any) => g[0] === ev);
const clear = () => all.forEach(s => (s._got = []));
const wait = (ms = 40) => new Promise(r => setTimeout(r, ms));

(async () => {
  const roomId = 'snd-test-1';
  const leader = mk({ role: 'leader', roomId, authStaff: true }); leader.s.rooms.add(roomId);
  const player = mk({ role: 'player', roomId, physicalId: 3 }); player.s.rooms.add(roomId);
  const tv: any[] = [];
  for (const dev of ['tvAAAA1', 'tvBBBB2', 'tvCCCC3']) {
    const d = mk({ authStaff: true });
    await d.call('display:join-room', { roomId, dev });
    tv.push(d);
  }
  check('الشاشات انضمّت بهويّة جهاز', tv.every(d => d.s.data.role === 'display' && /^tv/.test(d.s.data.soundDev)));

  console.log('\n— الافتراضيّ: شاشة العرض بلا تحديد');
  let r = await leader.call('room:sound-route-get', {});
  check('الافتراضيّ = شاشة العرض، بلا شاشة محدّدة', r?.success && r.route.src === 'display' && r.route.dev === null && r.route.displays === 3, JSON.stringify(r));
  clear(); await leader.fire('leader:sound-play', { fn: 'playGameSound', args: ['vote_cast'] }); await wait();
  check('كلّ الشاشات الثلاث تسمع (السلوك القديم)', tv.every(d => got(d, 'display:sound-play').length === 1));
  check('اللاعب لا يستلم صوتاً', got(player, 'display:sound-play').length === 0);

  console.log('\n— «جوالي»: جهاز الليدر وحده');
  clear(); r = await leader.call('room:sound-route-set', { src: 'leader' });
  check('الليدر يغيّر المصدر', r?.success && r.route.src === 'leader', JSON.stringify(r));
  check('الشاشات تُبلَّغ بالمصدر الجديد', tv.every(d => got(d, 'room:sound-route').some((g: any) => g[1].src === 'leader')));
  check('اللاعب لا يُبلَّغ', got(player, 'room:sound-route').length === 0);
  clear(); await leader.fire('leader:sound-play', { fn: 'playAmbientSound', args: ['ambient_night'] }); await wait();
  check('ولا شاشة تسمع', tv.every(d => got(d, 'display:sound-play').length === 0));
  const pr = await player.call('room:sound-route-set', { src: 'display' });
  check('اللاعب ما بيقدر يغيّر المصدر', pr?.success === false && (await leader.call('room:sound-route-get', {})).route.src === 'leader');
  const pc = await tv[0].call('display:sound-claim', {});
  check('الشاشة ما بتقدر تعلن نفسها والمصدر جوال الليدر', pc?.success === false);

  console.log('\n— رجوع لشاشة العرض: الليدر يُعيد الخلفيّة للشاشات');
  clear(); r = await leader.call('room:sound-route-set', { src: 'display' });
  check('المصدر شاشة العرض', r?.route?.src === 'display');
  check('الليدر طُلب منه إعادة الخلفيّة لكلّ شاشة', got(leader, 'leader:display-joined').length === 3);

  console.log('\n— شاشة تعلن نفسها «الصوت من هاي الشاشة»');
  clear(); const c = await tv[1].call('display:sound-claim', {});
  check('الإعلان قُبل', c?.success === true);
  r = await leader.call('room:sound-route-get', {});
  check('الشاشة المحدّدة = الثانية', r.route.dev === 'tvBBBB2' && r.route.tvSeen === true && r.route.tvReady === false, JSON.stringify(r.route));
  check('الليدر طُلب منه إعادة الخلفيّة لها وحدها', got(leader, 'leader:display-joined').length === 1 && got(leader, 'leader:display-joined')[0][1].socketId === tv[1].s.id);
  clear(); await leader.fire('leader:sound-play', { fn: 'playGameSound', args: ['timer_tick'] }); await wait();
  check('هي وحدها تسمع', got(tv[1], 'display:sound-play').length === 1 && got(tv[0], 'display:sound-play').length === 0 && got(tv[2], 'display:sound-play').length === 0);
  clear(); await leader.fire('leader:sound-play', { fn: 'playAmbientSound', args: ['ambient_day'], to: tv[0].s.id }); await wait();
  check('البثّ الموجَّه لشاشة غير شاشة الصوت لا يصل', got(tv[0], 'display:sound-play').length === 0);

  console.log('\n— الجهوزيّة والانقطاع');
  clear(); await tv[1].fire('display:sound-status', { ready: true }); await wait();
  const lr = got(leader, 'room:sound-route').pop()?.[1];
  check('الليدر يعرف أنّ صوت الشاشة مفتوح', lr?.tvReady === true, JSON.stringify(lr));
  clear(); await tv[0].fire('display:sound-status', { ready: true }); await wait();
  r = await leader.call('room:sound-route-get', {});
  check('جهوزيّة شاشة أخرى لا تغيّر حالة شاشة الصوت', r.route.tvReady === true && r.route.dev === 'tvBBBB2');
  tv[1].s.gone = true; clear(); await tv[1].fire('disconnect', 'transport close'); await wait();
  const ld = got(leader, 'room:sound-route').pop()?.[1];
  check('انقطاع شاشة الصوت يصل الليدر (ما في شاشة صوت)', ld?.tvSeen === false && ld?.tvReady === false, JSON.stringify(ld));
  clear(); await leader.fire('leader:sound-play', { fn: 'playGameSound', args: ['vote_cast'] }); await wait();
  check('والشاشات الباقية تضلّ صامتة (مثل البنجو) حتّى تُعلن واحدة', got(tv[0], 'display:sound-play').length === 0 && got(tv[2], 'display:sound-play').length === 0);
  clear(); await tv[2].call('display:sound-claim', {});
  await leader.fire('leader:sound-play', { fn: 'playGameSound', args: ['vote_cast'] }); await wait();
  check('شاشة ثالثة تعلن نفسها ⇒ تسمع وحدها', got(tv[2], 'display:sound-play').length === 1 && got(tv[0], 'display:sound-play').length === 0);

  console.log('\n— شاشة قديمة (بلا هويّة جهاز، قبل التحديث)');
  const old = mk({ authStaff: true }); await old.call('display:join-room', { roomId });
  clear(); await leader.fire('leader:sound-play', { fn: 'playGameSound', args: ['vote_cast'] }); await wait();
  check('الشاشة القديمة صامتة لمّا في شاشة صوت محدّدة', got(old, 'display:sound-play').length === 0);
  const oc = await old.call('display:sound-claim', {});
  check('والشاشة القديمة ما بتقدر تعلن نفسها', oc?.success === false);

  console.log(`\n══════ ${pass} نجح · ${fail} فشل ══════`);
  process.exit(fail ? 1 : 0);
})();
