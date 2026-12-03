// ══════════════════════════════════════════════════════
// 🧪 الليلة الواحدة تحت الضغط — ٤٠ هاتفاً يرسلون بنفس اللحظة، والعرّاف يفتح صندوقه والمنقسم يختار معهم
//
// تشغيل: npx tsx src/scripts/test-one-night-concurrency.ts [جولات=20]
// بلا قاعدة ولا Redis. المعالجات حقيقيّة (night:one-start/submit/close، oracle:open، divided:choose) على مقابس وهميّة.
// الثابت: ولا اختيارٌ يضيع — كلّ إرسالٍ محفوظ بهدفه، وعبور المنقسم باقٍ بعد كلّ الكتابات.
// 🔮 2026-12-03: العرّاف بالليل مرفوض (ولا يفسد شيئاً)؛ بالنهار يفتح فوراً والصفقة تنزل بعد ١٠ ثواني إن بقي النقاش.
// (قبل إصلاح 2026-12-03 كان الإرسال يقرأ ويكتب الحالة كاملةً بلا قفل الغرفة.)
// ══════════════════════════════════════════════════════
import { primeTestDefs } from './_game-fixtures.js';
import { __primeDefsForTest, getAbilityDefs, getRoleDefs } from '../game/definition-service.js';
import { setGameState, getGameState } from '../config/redis.js';
import { registerOneNightEvents } from '../sockets/night-one.socket.js';
import { registerProphecyEvents } from '../sockets/prophecy.socket.js';
import { slotKey } from '../game/night-plan.js';
import { getAvailableTargets } from '../game/dynamic-night-resolver.js';
import { initDeceiverState } from '../game/deceiver-engine.js';
import { initOracleState } from '../game/oracle-engine.js';
import { initCupState } from '../game/cup-engine.js';
import { initDividedState } from '../game/divided-engine.js';
import { initGuarantorState } from '../game/guarantor-engine.js';
import { initMayorState } from '../game/mayor-engine.js';
import { initPhoenixState } from '../game/phoenix-engine.js';

const ROUNDS = Number(process.argv[2]) || 20;
let pass = 0, fail = 0; const failures: string[] = [];
const check = (n: string, c: boolean, d = '') => { if (c) pass++; else { fail++; failures.push(n + (d ? ` — ${d}` : '')); } };

const DECK = ['GODFATHER', 'SILENCER', 'CHAMELEON', 'WITCH', 'DECEIVER', 'MAFIA_REGULAR', 'MAFIA_REGULAR',
  'SHERIFF', 'DOCTOR', 'SNIPER', 'POLICEWOMAN', 'NURSE', 'ORACLE', 'MAYOR', 'PHOENIX', 'DIVIDED', ...Array(22).fill('CITIZEN'), 'JESTER', 'CUP_READER'];

const all: any[] = [];
const broadcasts: { room: string; ev: string; data: any }[] = [];
const io: any = {
  to: (room: string) => ({ emit(ev: string, data: any) { broadcasts.push({ room, ev, data }); return true; } }),
  in: (room: string) => ({ fetchSockets: async () => all.filter(s => s.rooms.has(room)), emit: () => true }),
  emit: () => true,
  sockets: { sockets: new Map<string, any>(), adapter: { rooms: new Map() } },
};
let seq = 0;
function mk(data: any) {
  const handlers = new Map<string, Function>();
  const s: any = { id: `s${++seq}`, data, rooms: new Set<string>(), handshake: { auth: {}, headers: {}, query: {} },
    on: (ev: string, fn: Function) => { handlers.set(ev, fn); return s; }, emit: () => true, join: (r: string) => s.rooms.add(r), leave: () => {} };
  all.push(s); io.sockets.sockets.set(s.id, s);
  registerOneNightEvents(io, s); registerProphecyEvents(io, s);
  const call = (ev: string, d: any) => new Promise<any>((res, rej) => {
    const h = handlers.get(ev); if (!h) return rej(new Error('no ' + ev));
    Promise.resolve(h(d, (r: any) => res(r))).catch(rej);
  });
  return { s, call };
}

async function round(r: number) {
  all.length = 0; io.sockets.sockets.clear();
  const roomId = `conc${r}`;
  const roles = [...DECK].sort(() => Math.random() - 0.5);
  const st: any = {
    roomId, round: 3, phase: 'NIGHT',
    players: roles.map((role, i) => ({ physicalId: i + 1, name: `#${i + 1}`, phone: null, playerId: 3000 + i, role, isAlive: true, isSilenced: false, justificationCount: 0 })),
    config: { useDynamicEngine: true, prophecy: true, prophecyCards: true, witchDisableRounds: 3, autoNightTime: 60, nightMode: 'manual' },
    performanceTracking: { dealOutcomes: [], abilityResults: [], eliminationLog: [] },
    dynamicNightState: { actions: {}, lastTargets: {} }, morningEvents: [], witchPreviousTargets: [],
  };
  st.mayorState = initMayorState(st); st.phoenixState = initPhoenixState(st);
  st.deceiverState = initDeceiverState(st); st.oracleState = initOracleState(st); st.cupState = initCupState(st);
  st.dividedState = initDividedState(st); st.guarantorState = initGuarantorState(st);
  await setGameState(roomId, st);

  const leader = mk({ role: 'leader', roomId }); leader.s.rooms.add(roomId);
  const phones = st.players.map((p: any) => { const x = mk({ role: 'player', roomId, physicalId: p.physicalId }); x.s.rooms.add(roomId); return x; });
  const started = await leader.call('night:one-start', { roomId, durationSeconds: 120 });
  check(`r${r} بدأت الليلة`, started?.success === true, JSON.stringify(started));
  const s1: any = await getGameState(roomId);
  const plan = s1.oneNight.plan as any[];

  // كلّ هاتف يجهّز اختياره (هدف صالح لكلّ خانة)، ثمّ الكلّ بنفس اللحظة + العرّاف والمنقسم
  const expected: Record<string, number | null> = {};
  const sends: Promise<any>[] = [];
  for (const p of st.players) {
    const mine = plan.filter(x => x.seat === p.physicalId);
    const picks: any[] = [];
    for (const slot of mine) {
      const ids = (await getAvailableTargets(s1, slot.abilityId, slot.seat, s1.dynamicNightState)).map((t: any) => t.physicalId);
      const t = slot.noRandom ? (Math.random() < 0.5 && ids.length ? ids[0] : null) : (ids.length ? ids[Math.floor(Math.random() * ids.length)] : null);
      picks.push({ abilityId: slot.abilityId, targetPhysicalId: t });
      expected[slotKey(slot.seat, slot.abilityId)] = t;
    }
    if (!mine.length) picks.push({ abilityId: null, targetPhysicalId: st.players[(p.physicalId % 40)].physicalId });
    sends.push(phones[p.physicalId - 1].call('night:one-submit', { roomId, picks }));
  }
  const oracle = st.players.find((p: any) => p.role === 'ORACLE');
  const divided = st.players.find((p: any) => p.role === 'DIVIDED');
  const box = Math.random() < 0.5 ? 'A' : 'B';
  const side = Math.random() < 0.5 ? 'MAFIA' : 'CITY';
  // نخلط مكان طلب العرّاف والمنقسم بين الإرسالات
  sends.splice(Math.floor(Math.random() * sends.length), 0, phones[oracle.physicalId - 1].call('oracle:open', { roomId, box }));
  sends.splice(Math.floor(Math.random() * sends.length), 0, phones[divided.physicalId - 1].call('divided:choose', { roomId, side }));
  const results = await Promise.all(sends);
  const oracleRes = results.find(x => x?.success === false && /بالنهار/.test(x?.error || ''));
  check(`r${r} العرّاف بالليل مرفوض`, !!oracleRes, JSON.stringify(results.filter(x => !x?.success)));
  check(`r${r} باقي الإرسالات قُبلت`, results.filter(x => x !== oracleRes).every(x => x?.success === true), JSON.stringify(results.filter(x => !x?.success && x !== oracleRes).slice(0, 2)));

  const s2: any = await getGameState(roomId);
  const on = s2.oneNight;
  const submitted = Object.keys(on.submitted || {}).length;
  check(`r${r} ٤٠ إرسالاً محفوظاً`, submitted === 40 || on.review === true, `submitted=${submitted}`);
  let lost = 0;
  for (const [k, t] of Object.entries(expected)) {
    if (t == null) continue;
    if (on.choices[k] !== t) lost++;
  }
  check(`r${r} ولا اختيار ضاع`, lost === 0, `ضاع ${lost}`);
  check(`r${r} العرّاف ما انفتح بالليل`, !s2.oracleState?.pendingBox && s2.oracleState?.used === false, `pendingBox=${s2.oracleState?.pendingBox}`);
  check(`r${r} اختيار المنقسم باقٍ`, s2.dividedState?.choice === side, `choice=${s2.dividedState?.choice}`);
  if (side === 'MAFIA') check(`r${r} العابر صار مافيا عاديّاً`, s2.players.find((p: any) => p.physicalId === divided.physicalId)?.role === 'MAFIA_REGULAR');
  check(`r${r} المراجعة فُتحت بعد آخر إرسال`, on.review === true);
}

/** 🔮 النهار: العرّاف يفتح وقت النقاش — الاسم فوراً، والصفقة على الشاشة بعد ١٠ ثواني؛ وإن بلّش التصويت قبلها ⇒ لا */
async function dayOpen(voteEarly: boolean) {
  all.length = 0; io.sockets.sockets.clear(); broadcasts.length = 0;
  const tag = voteEarly ? 'نهار/تصويت مبكّر' : 'نهار';
  const roomId = `day${voteEarly ? 'v' : 'd'}`;
  const roles = [...DECK].sort(() => Math.random() - 0.5);
  const st: any = {
    roomId, round: 3, phase: 'DAY_DISCUSSION',
    players: roles.map((role, i) => ({ physicalId: i + 1, name: `#${i + 1}`, phone: null, playerId: 3000 + i, role, isAlive: true, isSilenced: false, justificationCount: 0 })),
    config: { useDynamicEngine: true, prophecy: true, prophecyCards: true, witchDisableRounds: 3, autoNightTime: 60, nightMode: 'manual' },
    performanceTracking: { dealOutcomes: [], abilityResults: [], eliminationLog: [] },
    dynamicNightState: { actions: {}, lastTargets: {} }, morningEvents: [], witchPreviousTargets: [],
    votingState: { totalVotesCast: 0, deals: [], candidates: [], hiddenPlayersFromVoting: [], tieBreakerLevel: 0, playerVotes: {} },
  };
  st.mayorState = initMayorState(st); st.phoenixState = initPhoenixState(st);
  st.deceiverState = initDeceiverState(st); st.oracleState = initOracleState(st); st.cupState = initCupState(st);
  st.dividedState = initDividedState(st); st.guarantorState = initGuarantorState(st);
  await setGameState(roomId, st);
  const oracle = st.players.find((p: any) => p.role === 'ORACLE');
  const ph = mk({ role: 'player', roomId, physicalId: oracle.physicalId }); ph.s.rooms.add(roomId);
  const other = mk({ role: 'player', roomId, physicalId: oracle.physicalId === 1 ? 2 : 1 }); other.s.rooms.add(roomId);
  const notOracle = await other.call('oracle:open', { roomId, box: 'A' });
  check(`${tag}: غير العرّاف مرفوض`, notOracle?.success === false);
  const t0 = Date.now();
  const res = await ph.call('oracle:open', { roomId, box: 'B' });
  check(`${tag}: انفتح ورأى الاسم فوراً`, res?.success === true && res?.opened === true && Number.isInteger(res?.seenPhysicalId) && typeof res?.seenName === 'string', JSON.stringify(res));
  check(`${tag}: الردّ ما فيه الحالة`, res && !('state' in res) && !('events' in res));
  const s1: any = await getGameState(roomId);
  check(`${tag}: استُعملت، وبلا صفقة لهلّق`, s1.oracleState.used === true && !s1.votingState.deals.length);
  const again = await ph.call('oracle:open', { roomId, box: 'A' });
  check(`${tag}: ما بيفتح مرّتين`, again?.success === false);
  if (voteEarly) { const sv: any = await getGameState(roomId); sv.phase = 'DAY_VOTING'; await setGameState(roomId, sv); }
  await new Promise(r => setTimeout(r, 10_600));
  const s2: any = await getGameState(roomId);
  const pd = (s2.votingState.deals || []).find((d: any) => d.kind === 'PROPHECY');
  const created = broadcasts.find(b => b.ev === 'day:deal-created' && b.room === roomId);
  if (voteEarly) {
    check(`${tag}: ما نزلت نصّ التصويت`, !pd && !created && s2.oracleState.dealRound == null);
  } else {
    check(`${tag}: الصفقة نزلت بعد ~١٠ ثواني`, !!pd && pd.targetPhysicalId === res.seenPhysicalId && pd.initiatorPhysicalId === 0 && s2.oracleState.dealRound === 3, JSON.stringify(s2.votingState.deals));
    check(`${tag}: انبعثت للشاشة بلا اسم صاحبها`, !!created && Date.now() - t0 >= 10_000 && JSON.stringify(created.data).indexOf(`"initiatorPhysicalId":${oracle.physicalId}`) < 0);
  }
}

(async () => {
  primeTestDefs();
  const abilities = (await getAbilityDefs()).map((a: any) => a.id === 'PROTECT' ? { ...a, excludeSelf: false } : a);
  const roles = await getRoleDefs();
  __primeDefsForTest({
    abilities: [...abilities,
      { id: 'MASK', nameAr: 'القناع', phase: 'NIGHT', priority: 2, targetType: 'ENEMY', excludeSelf: true, excludeLastTarget: false, maxTargets: 1, effectType: 'PASSIVE' } as any,
      { id: 'READ_CUP', nameAr: 'قراءة الفنجان', phase: 'NIGHT', priority: 7, targetType: 'ANY', excludeSelf: true, excludeLastTarget: true, maxTargets: 1, effectType: 'PASSIVE' } as any],
    roles: [...roles,
      { id: 'DECEIVER', team: 'MAFIA', abilities: ['MASK'], genPriority: 90, nameAr: 'المُضلّل' } as any,
      { id: 'ORACLE', team: 'CITIZEN', abilities: [], genPriority: 90, nameAr: 'العرّاف' } as any,
      { id: 'DIVIDED', team: 'CITIZEN', abilities: [], genPriority: 90, nameAr: 'المنقسم' } as any,
      { id: 'GUARANTOR', team: 'CITIZEN', abilities: [], genPriority: 90, nameAr: 'الكفيل' } as any,
      { id: 'MAYOR', team: 'CITIZEN', abilities: [], genPriority: 90, nameAr: 'العمدة' } as any,
      { id: 'PHOENIX', team: 'CITIZEN', abilities: [], genPriority: 90, nameAr: 'العنقاء' } as any,
      { id: 'CUP_READER', team: 'NEUTRAL', abilities: ['READ_CUP'], genPriority: 90, nameAr: 'قارئة الفنجان' } as any],
  });
  for (let r = 1; r <= ROUNDS; r++) {
    try { await round(r); } catch (e: any) { fail++; failures.push(`r${r} استثناء: ${e?.message}`); }
  }
  for (const v of [false, true]) {
    try { await dayOpen(v); } catch (e: any) { fail++; failures.push(`نهار استثناء: ${e?.message}`); }
  }
  console.log(`\n══════ ${pass} نجح · ${fail} فشل (${ROUNDS} ليلة × ٤٠ هاتفاً بنفس اللحظة) ══════`);
  for (const f of failures.slice(0, 15)) console.log('  ❌ ' + f);
  process.exit(fail ? 1 : 0);
})();
