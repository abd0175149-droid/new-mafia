// ══════════════════════════════════════════════════════
// 🧪 بوّابة الحجز (قرار المالك 2026-12-02) — مسار السوكِت الحقيقيّ (room:auto-join · room:force-add-player)
// بلا قاعدة بيانات: قرار «حاجز / مش حاجز» مركّب من الفحص (setEntryGateForTests)، والمعالجات حقيقيّة.
// تشغيل: npx tsx src/scripts/test-entry-gate-socket.ts
// ══════════════════════════════════════════════════════
import { registerLobbyEvents } from '../sockets/lobby.socket.js';
import { createRoom, getRoom, updateRoom } from '../game/state.js';
import { setEntryGateForTests, GATE_PASS, type GateResult } from '../services/entry-gate.service.js';
import { generatePlayerToken } from '../middleware/player-auth.middleware.js';

let pass = 0, fail = 0; const failures: string[] = [];
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}
// ── سوكِتات وخادم وهميّان ──
const all: any[] = [];
const emitted: Array<{ to: string; ev: string; payload: any }> = [];
let seq = 0;
function mkSocket(role?: string) {
  const handlers = new Map<string, Function>();
  const s: any = {
    id: `sk${++seq}`, data: role ? { role } : {}, rooms: new Set<string>(),
    handshake: { address: '127.0.0.1', headers: {}, auth: {}, query: {} },
    on: (ev: string, fn: Function) => { handlers.set(ev, fn); return s; },
    join: (r: string) => { s.rooms.add(r); }, leave: (r: string) => { s.rooms.delete(r); },
    emit: (ev: string, payload: any) => { emitted.push({ to: s.id, ev, payload }); return true; },
    to: () => ({ emit() { return true; } }), broadcast: { to: () => ({ emit() { return true; } }), emit() { return true; } },
    disconnect() {},
  };
  all.push(s);
  return {
    s,
    call: (ev: string, data: any): Promise<any> => new Promise((resolve, reject) => {
      const h = handlers.get(ev);
      if (!h) return reject(new Error(`no handler ${ev}`));
      const t = setTimeout(() => reject(new Error(`timeout ${ev}`)), 15000);
      Promise.resolve(h(data, (r: any) => { clearTimeout(t); resolve(r); })).catch((e) => { clearTimeout(t); reject(e); });
    }),
  };
}
const io: any = {
  to: (room: string) => ({ emit: (ev: string, payload: any) => { emitted.push({ to: room, ev, payload }); return true; } }),
  in: (room: string) => ({ fetchSockets: async () => all.filter((s) => s.rooms.has(room)), emit: () => true }),
  emit: () => true, sockets: { sockets: new Map(), adapter: { rooms: new Map() } },
};
io.of = () => io;


const BOOKED = new Set<number>([101, 102]);
const BOOKED_PHONES = new Set<string>(['0790000101', '0790000777']);
const NO: GateResult = { ok: false, code: 'BOOKING_REQUIRED', message: 'ما إلك حجز' };
const asked: Array<{ aid: number | null; pid: number }> = [];
setEntryGateForTests({
  activity: async (aid, pid) => { asked.push({ aid, pid }); return BOOKED.has(pid) ? GATE_PASS : NO; },
  phone: async (_aid, phone) => (BOOKED_PHONES.has(phone) ? GATE_PASS : NO),
});
const leader = mkSocket('leader');
registerLobbyEvents(io, leader.s);
function player(pid: number | null, opts: { handshake?: boolean } = { handshake: true }) {
  const p = mkSocket();
  if (pid && opts.handshake !== false) p.s.data.authPlayer = { playerId: pid, phone: `0790000${pid}` };
  registerLobbyEvents(io, p.s);
  return { ...p, body: { name: `لاعب ${pid ?? 'ضيف'}`, phone: `0790000${pid ?? 999}`, gender: 'MALE', dob: '2000-01-01' } };
}

async function main() {
  const st = await createRoom('فحص بوّابة الحجز', 10);
  const roomId = st.roomId;
  await updateRoom(roomId, { activityId: 777 } as any);
  leader.s.join(roomId); leader.s.data.roomId = roomId;

  console.log('━━━ الدخول بالحجز ━━━');
  const anon = await player(null).call('room:auto-join', { roomId, name: 'ضيف', phone: '0790000999', gender: 'MALE', dob: '2000-01-01' });
  check('بلا حساب: مرفوض (LOGIN_REQUIRED)', anon?.success === false && anon?.code === 'LOGIN_REQUIRED', JSON.stringify(anon));

  const nb = player(200);
  const r1 = await nb.call('room:auto-join', { roomId, ...nb.body });
  check('حساب مش حاجز: مرفوض (BOOKING_REQUIRED)', r1?.success === false && r1?.code === 'BOOKING_REQUIRED', JSON.stringify(r1));
  check('…والفحص صار على فعاليّة الغرفة وحساب اللاعب', asked.some(a => a.aid === 777 && a.pid === 200));

  const spoof = player(200);
  const r2 = await spoof.call('room:auto-join', { roomId, ...spoof.body, playerId: 101 });
  check('مش حاجز بيبعت رقم حاجز من جهازه: مرفوض (الهويّة من الحساب)', r2?.success === false && r2?.code === 'BOOKING_REQUIRED', JSON.stringify(r2));

  const b1 = player(101);
  const r3 = await b1.call('room:auto-join', { roomId, ...b1.body });
  check('حاجز: بيدخل', r3?.success === true, JSON.stringify({ ok: r3?.success, err: r3?.error }));
  const seated = (await getRoom(roomId))!.players.find((p: any) => Number(p.playerId) === 101);
  check('…وانسجّل بمعرّف حسابه', !!seated);

  // التوكن مرفق بالحدث (مقبس فُتح قبل تسجيل الدخول)
  const b2 = player(102, { handshake: false });
  const r4 = await b2.call('room:auto-join', { roomId, ...b2.body, playerToken: generatePlayerToken({ playerId: 102, phone: '0790000102', name: 'لاعب 102' } as any) });
  check('حاجز توكنه بالحدث مش بالمصافحة: بيدخل', r4?.success === true, JSON.stringify({ ok: r4?.success, err: r4?.error, code: r4?.code }));

  // الجالس أصلاً بيرجع حتّى لو صار «مش حاجز» (انقطاع ورجوع)
  BOOKED.delete(101);
  const back = player(101);
  const r5 = await back.call('room:auto-join', { roomId, ...back.body });
  // (الرجوع الفعليّ للمقعد مساره room:rejoin-player؛ هون المهمّ إنّ البوّابة ما ردّته لأنّه «مش حاجز»)
  check('الجالس أصلاً: البوّابة ما بتردّه (ما بنفحص حجز الجالس)', r5?.code !== 'BOOKING_REQUIRED' && r5?.code !== 'LOGIN_REQUIRED', JSON.stringify({ ok: r5?.success, err: r5?.error, code: r5?.code }));

  console.log('━━━ إضافة الليدر ━━━');
  const f1 = await leader.call('room:force-add-player', { roomId, physicalId: 9, name: 'غريب', phone: '0790000555', dob: '2000-01-01', gender: 'MALE' });
  check('الليدر ما بيضيف حدا مش حاجز', f1?.success === false && f1?.code === 'BOOKING_REQUIRED', JSON.stringify(f1));
  const f2 = await leader.call('room:force-add-player', { roomId, physicalId: 9, name: 'حاجز برقمه', phone: '0790000777', dob: '2000-01-01', gender: 'MALE' });
  check('الليدر بيضيف حاجز (بيتخطّى الموقع بس)', f2?.success === true, JSON.stringify({ ok: f2?.success, err: f2?.error }));

  console.log('━━━ غرفة بلا فعاليّة ━━━');
  const st2 = await createRoom('غرفة تجربة', 6);
  const t1 = player(300);
  const r6 = await t1.call('room:auto-join', { roomId: st2.roomId, ...t1.body });
  check('غرفة بلا فعاليّة: الفحص بلا فعاليّة (حسابات الاختبار بس)', r6?.success === false && asked.some(a => a.aid === null && a.pid === 300), JSON.stringify(r6));

  console.log(`══════ ${pass} نجح · ${fail} فشل ══════`);
  if (failures.length) for (const f of failures) console.log(f);
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
