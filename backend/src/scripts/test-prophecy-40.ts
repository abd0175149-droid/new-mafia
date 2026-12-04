// ══════════════════════════════════════════════════════
// 🧪 موسم النبوءة بطاولة ٤٠ — مبارياتٌ كاملة على مسار «الليلة الواحدة» الحقيقيّ
//
// تشغيل: npx tsx src/scripts/test-prophecy-40.ts [عدد المباريات لكلّ تركيبة=1000]
// بلا قاعدة ولا Redis. تعريفات القدرات = قيم الإنتاج (الطبيب يحمي نفسه، القناع والفنجان).
//
// كلّ ليلة كما في الغرفة: buildNightPlan (خطّة الليلة الواحدة) ← لكلّ خانة اختيار اللاعب من
// getAvailableTargets أو تخطٍّ، والمتأخّر يُعامَل كـ fillMissing (عشوائيّ، إلّا القنص والقناع: لا شيء) ←
// resolveNightDynamic. وبالظرف: العرّاف يفتح صندوقاً أو «لا الليلة»، القارئة تكشف فنجانها مرّة وتختم بعد رحيلها،
// المنقسم يختار ليلة الجولة ٣. والنهار بتصويته الحقيقيّ (resolveVoting) مع صفقة النبوءة والكفالة.
//
// تركيبتان (نفس composeDeck بشاشة الليدر):
//   A الافتراضيّة لـ٤٠: ٧ مافيا (الشيخ، المسكت، الحرباية، الساحرة، المُضلّل، ٢ عاديّ) · ٣١ مدينة
//     (الشريف، الطبيب، القنّاص، الشرطيّة، الممرّضة، العرّاف، العمدة، العنقاء، المنقسم، ٢٢ مواطن) · المهرّج والقارئة
//   B الكاملة: + الأخوان، السفّاح، الكفيل، وقناعان
//
// الثوابت: لا استثناء · كلّ مباراةٍ تنتهي بفائز · لا قناع قائم على مافيا · القناع والقنص ما بيتختاروا عشوائيّاً ·
// العرّاف ما بيفتح قبل الجولة ٣ ومرّة وحدة · الفنجان المكشوف مرّة · المنقسم يعبر مرّةً والعابر مافيا عاديّ ·
// عتبة القارئة ٣ عند ٤٠ · كلّ هدفٍ مختار من قائمة الأهداف المتاحة · العدّاد العلنيّ يُحسب بلا خطأ
// ══════════════════════════════════════════════════════
import { primeTestDefs } from './_game-fixtures.js';
import { __primeDefsForTest, getAbilityDefs, getRoleDefs } from '../game/definition-service.js';
import { setGameState, getGameState } from '../config/redis.js';
import { resolveNightDynamic, createDynamicNightState, actionKey, getAvailableTargets } from '../game/dynamic-night-resolver.js';
import { buildNightPlan, slotKey } from '../game/night-plan.js';
import { resolveVoting, buildVotingCandidates } from '../game/vote-engine.js';
import { initDeceiverState, activeMaskOn } from '../game/deceiver-engine.js';
import { initOracleState, requestOpen, placeProphecyDeal, openProphecyNow } from '../game/oracle-engine.js';
import { initCupState, requestPublicCup, requestSeal, sealVoteSeat } from '../game/cup-engine.js';
import { initDividedState, chooseSide, markDividedAnnounced } from '../game/divided-engine.js';
import { initGuarantorState, kafalaEligible, openKafalaWindow, applyKafala } from '../game/guarantor-engine.js';
import { initTwinState } from '../game/twin-engine.js';
import { initMayorState } from '../game/mayor-engine.js';
import { initPhoenixState } from '../game/phoenix-engine.js';
import { initAssassinStates } from '../game/assassin-engine.js';
import { publicTeamCounts } from '../game/public-counts.js';
import { checkWinCondition } from '../game/win-checker.js';
import { isMafiaRole, Role } from '../game/roles.js';

const N = Number(process.argv[2]) || 1000;
let seed = 20261203;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (a: any[]): any => a[Math.floor(rnd() * a.length)];
Math.random = rnd;

const violations: string[] = [];
const bad = (tag: string, msg: string) => { if (violations.length < 40) violations.push(`${tag}: ${msg}`); };

const DECK_A = ['GODFATHER', 'SILENCER', 'CHAMELEON', 'WITCH', 'DECEIVER', 'MAFIA_REGULAR', 'MAFIA_REGULAR',
  'SHERIFF', 'DOCTOR', 'SNIPER', 'POLICEWOMAN', 'NURSE', 'ORACLE', 'MAYOR', 'PHOENIX', 'DIVIDED', ...Array(22).fill('CITIZEN'),
  'JESTER', 'CUP_READER'];
const DECK_B = ['GODFATHER', 'SILENCER', 'CHAMELEON', 'WITCH', 'DECEIVER', 'MAFIA_REGULAR', 'OLDER_BROTHER',
  'SHERIFF', 'DOCTOR', 'SNIPER', 'POLICEWOMAN', 'NURSE', 'ORACLE', 'MAYOR', 'PHOENIX', 'DIVIDED', 'GUARANTOR', ...Array(19).fill('CITIZEN'), 'YOUNGER_BROTHER',
  'JESTER', 'ASSASSIN', 'CUP_READER'];

function table(deck: string[]): any[] {
  const roles = [...deck];
  for (let i = roles.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [roles[i], roles[j]] = [roles[j], roles[i]]; }
  return roles.map((role, i) => ({ physicalId: i + 1, name: `#${i + 1}`, phone: null, playerId: 900 + i, role, isAlive: true, isSilenced: false, justificationCount: 0 }));
}
const alive = (s: any) => s.players.filter((p: any) => p.isAlive);

async function playOne(tag: string, deck: string[], full: boolean, st: any) {
  const roomId = `p40-${tag}`;
  const s: any = {
    roomId, players: table(deck), round: 1, phase: 'DAY_DISCUSSION',
    config: { bombEnabled: true, jesterSurviveRounds: 3, useDynamicEngine: true, witchDisableRounds: 3, prophecy: true, prophecyCards: true,
      oracleTestament: true, deceiverMasks: full ? 2 : 1, mayorVoteWeight: 2, phoenixRebirths: 1, assassinContractCount: 3, assassinMode: 'RIVALS', nightMode: 'manual' },
    performanceTracking: { dealOutcomes: [], abilityResults: [], eliminationLog: [] },
    votingState: { candidates: [], deals: [], totalVotesCast: 0, hiddenPlayersFromVoting: [], tieBreakerLevel: 0, playerVotes: {} },
    witchPreviousTargets: [], assassinState: null, assassinRivals: null, nurseActivated: false, winner: null,
    dynamicNightState: { actions: {}, lastTargets: {} }, morningEvents: [], voteHistory: [],
  };
  // binding-complete بنفس الترتيب
  s.twinState = initTwinState(s); s.mayorState = initMayorState(s); s.phoenixState = initPhoenixState(s);
  s.deceiverState = initDeceiverState(s); s.oracleState = initOracleState(s); s.cupState = initCupState(s);
  s.dividedState = initDividedState(s); s.guarantorState = initGuarantorState(s);
  if (s.cupState?.threshold !== 3) bad(tag, `عتبة القارئة ${s.cupState?.threshold} (المتوقّع ٣ عند ٤٠)`);
  let prev = createDynamicNightState();
  let state: any = s;
  let oracleOpenedRound: number | null = null, publicCups = 0;
  const dvSeat = s.dividedState?.dividedPhysicalId;

  for (let round = 1; round <= 30; round++) {
    if (round > 1) {
      state.round = round; state.phase = 'NIGHT';
      if (round === 2) initAssassinStates(state);
      // ── الظرف (قبل الإرسال، أثناء الليل) — 🔮 العرّاف ما إله أيّ خيار بالليل ──
      const or = alive(state).find((p: any) => p.role === 'ORACLE');
      if (or && !state.oracleState?.used && requestOpen(state, or.physicalId, rnd() < 0.5 ? 'A' : 'B').ok) bad(tag, `العرّاف فتح بالليل (الجولة ${round})`);
      const cr = alive(state).find((p: any) => p.role === 'CUP_READER');
      if (cr && rnd() < 0.2) requestPublicCup(state, cr.physicalId, true);
      const c = state.cupState;
      if (c?.departed && c.sealAvailable && round > (c.departedRound || 0) && rnd() < 0.9) requestSeal(state, c.readerPhysicalId, pick(alive(state)).physicalId);
      if (state.dividedState && round === 3) {
        const x = rnd(); if (x < 0.45) chooseSide(state, dvSeat, 'MAFIA'); else if (x < 0.85) chooseSide(state, dvSeat, 'CITY');
      }

      // ── خطّة الليلة الواحدة واختيارات اللاعبين ──
      const plan = await buildNightPlan(state);
      st.slots += plan.length; st.nights++;
      if (plan.some((p: any) => p.abilityId === 'MASK' && !p.noRandom)) bad(tag, 'القناع بيتختار عشوائيّاً');
      const bag = createDynamicNightState(prev);
      for (const slot of plan) {
        const targets = await getAvailableTargets(state, slot.abilityId, slot.seat, bag);
        const ids = targets.map((t: any) => t.physicalId);
        let t: number | null;
        const late = rnd() < 0.08;                                   // ما لحق يختار ⇒ fillMissing
        if (late) t = slot.noRandom ? null : (ids.length ? pick(ids) : null);
        else if (slot.abilityId === 'MASK') t = rnd() < 0.35 && ids.length ? pick(ids.filter((id: number) => !isMafiaRole(state.players.find((p: any) => p.physicalId === id)?.role))) ?? null : null;
        else if (slot.abilityId === 'SNIPE') t = rnd() < 0.2 && ids.length ? pick(ids) : null;
        else t = ids.length ? pick(ids) : null;
        if (t != null && !ids.includes(t)) bad(tag, `هدف خارج القائمة ${slot.abilityId}`);
        if (slot.abilityId === 'MASK' && t != null) st.maskUsed++;
        if (slot.abilityId === 'MASK' && t == null) st.maskSkipped++;
        const a = { abilityId: slot.abilityId, performerPhysicalId: slot.seat, targetPhysicalId: t, skipped: t == null };
        bag.actions[actionKey(a)] = a;
      }
      const ev = await resolveNightDynamic(state, bag);
      prev = bag;
      for (const e of ev) { if ((e as any).type === 'CUP_PUBLIC') publicCups++; if ((e as any).type === 'CUP_SEAL') st.seals++; }
      if (publicCups > 1) bad(tag, 'فنجان مكشوف أكثر من مرّة');
      for (const p of state.players) if (isMafiaRole(p.role as Role) && activeMaskOn(state, p.physicalId)) bad(tag, `قناع قائم على مافيا #${p.physicalId}`);
      state.morningEvents = ev;
      for (const e of ev) (e as any).revealed = true;
      markDividedAnnounced(state);
      try { publicTeamCounts(state); } catch (e: any) { bad(tag, `العدّاد: ${e.message}`); }
      const w = checkWinCondition(state) as any;
      if (w !== 'CONTINUE') { state.winner = String(w); break; }
    }

    // ── النهار: صفقة النبوءة، تصويت، كفالة ──
    state.phase = 'DAY_JUSTIFICATION';
    state.votingState = { candidates: [], deals: [], totalVotesCast: 0, hiddenPlayersFromVoting: [], tieBreakerLevel: 0, playerVotes: {} };
    placeProphecyDeal(state);   // فتحٌ سابق ما لحقت صفقته تنزل نهارها ⇒ الصبح
    {
      // 🔮 العرّاف يفتح وقت النقاش؛ الصفقة بعد ١٠ ثواني (المقبس) — ١٥٪ بلّش التصويت قبلها ⇒ الصبح الجاي
      const orD = alive(state).find((p: any) => p.role === 'ORACLE');
      if (orD && !state.oracleState?.used && rnd() < 0.5) {
        state.phase = 'DAY_DISCUSSION';
        const r: any = openProphecyNow(state, orD.physicalId, rnd() < 0.5 ? 'A' : 'B');
        if (r.ok) {
          oracleOpenedRound = round;
          if (round < 3) bad(tag, `العرّاف فتح قبل النهار الثالث (${round})`);
          if (state.votingState.deals.some((d: any) => d.kind === 'PROPHECY')) bad(tag, 'الصفقة نزلت قبل العشر ثواني');
          if (rnd() < 0.85) placeProphecyDeal(state);
        }
        state.phase = 'DAY_JUSTIFICATION';
      }
    }
    const living = alive(state);
    if (living.length < 3) break;
    // ☕ يومُ قدر الغد: الورقة للمختوم وحده، ويخرج حتماً (تصحيح المالك 2026-12-04)
    const sealedSeat = sealVoteSeat(state);
    if (sealedSeat != null) {
      if ((state.votingState.deals || []).some((d: any) => d.kind === 'PROPHECY')) bad(tag, 'صفقة النبوءة نزلت يوم الختم');
      const ballot = buildVotingCandidates(state).candidates;
      if (ballot.length !== 1 || ballot[0].targetPhysicalId !== sealedSeat) bad(tag, `ورقة يوم الختم ليست للمختوم وحده (${JSON.stringify(ballot)})`);
      state.votingState.candidates = ballot.map((c: any) => ({ ...c, votes: 5, voters: 5 }));
      state.voteHistory.push({ id: `r${round}`, round, seq: round, kind: 'DAY', candidates: [], outcome: { type: 'ELIMINATED', eliminated: [] } });
      await setGameState(roomId, state);
      await resolveVoting(roomId);
      state = await getGameState(roomId);
      if (state.players.find((p: any) => p.physicalId === sealedSeat)?.isAlive) bad(tag, `المختوم ${sealedSeat} نجا من تصويته`);
      if (state.cupState?.sealOutcome !== 'EXECUTED') bad(tag, 'الختم لم يُسجَّل منفّذاً');
      if (state.pendingBomb || state.pendingAshCurse) bad(tag, 'قنبلة/لعنة من خروج المختوم');
      st.sealVotes = (st.sealVotes || 0) + 1;
      if (state.winner) break;
      const w0 = checkWinCondition(state) as any;
      if (w0 !== 'CONTINUE') { state.winner = String(w0); break; }
      continue;
    }
    const pd = (state.votingState.deals || []).find((d: any) => d.kind === 'PROPHECY');
    const cands: any[] = [];
    if (pd) { st.prophecyDeals++; if (rnd() < 0.6) cands.push({ type: 'DEAL', id: pd.id, kind: 'PROPHECY', initiatorPhysicalId: 0, targetPhysicalId: pd.targetPhysicalId, votes: 15, voters: 15 }); }
    // القارئة: المدينة بتعدم المقروء أحياناً (تحدّي الفنجان)
    const cupRead = state.cupState?.reads?.find((r: any) => r.round === round);
    const readAlive = cupRead && living.find((p: any) => p.physicalId === cupRead.targetPhysicalId);
    const tgt = readAlive && rnd() < 0.35 ? readAlive : pick(living);
    cands.push({ type: 'PLAYER', targetPhysicalId: tgt.physicalId, votes: cands.length ? 6 : 15, voters: 6 });
    const filler = living.find((p: any) => !cands.some(c => c.targetPhysicalId === p.physicalId));
    if (filler) cands.push({ type: 'PLAYER', targetPhysicalId: filler.physicalId, votes: 2, voters: 2 });
    state.votingState.candidates = cands;
    state.voteHistory.push({ id: `r${round}`, round, seq: round, kind: 'DAY', candidates: cands.map(c => ({ ...c, name: '', people: c.voters, unnamed: 0, voters: [] })), outcome: { type: 'ELIMINATED', eliminated: [] } });
    const top = cands[0];
    let saved = false;
    if (full && kafalaEligible(state, top) && rnd() < 0.3) {
      openKafalaWindow(state, top, top.votes);
      const r = applyKafala(state);
      st.kaf++; if (r.ok && (r as any).outcome === 'SAVED') { saved = true; st.kafSaved++; }
    }
    if (!saved) {
      await setGameState(roomId, state);
      await resolveVoting(roomId);
      state = await getGameState(roomId);
      state.pendingBomb = null;
      if (state.winner) break;
    }
    const w = checkWinCondition(state) as any;
    if (w !== 'CONTINUE') { state.winner = String(w); break; }
    if (round === 30) bad(tag, 'لم تنتهِ في ٣٠ جولة');
  }

  if (!state.winner) bad(tag, 'بلا فائز');
  st.rounds.push(state.round || 1);
  const wn = String(state.winner || '');
  if (wn.startsWith('MAFIA')) st.mafia++; else if (wn.startsWith('CITIZEN') || wn.startsWith('CITY')) st.city++; else st.other++;
  if (state.cupState?.departed) st.cupWon++;
  if (state.cupState?.reads?.some((r: any) => r.isPublic)) st.cupPublic++;
  const o = state.oracleState; if (o?.outcome === 'TRUE') st.pTrue++; if (o?.outcome === 'FALSE') st.pFalse++;
  if (oracleOpenedRound) st.oracleOpened++;
  const dv = state.dividedState;
  if (dv?.choice === 'MAFIA') { st.crossed++; if (state.players.find((p: any) => p.physicalId === dv.dividedPhysicalId)?.role !== 'MAFIA_REGULAR') bad(tag, 'العابر مش مافيا عادي'); }
  if (dv?.choice === 'CITY') st.stayed++;
  st.masksBurned += (state.deceiverState?.masks || []).filter((m: any) => m.burned).length;
}

(async () => {
  primeTestDefs();
  const abilities = (await getAbilityDefs()).map((a: any) => a.id === 'PROTECT' ? { ...a, excludeSelf: false } : a);   // قيمة الإنتاج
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
  const out: any = {};
  for (const [name, deck, full] of [['A', DECK_A, false], ['B', DECK_B, true]] as const) {
    if (deck.length !== 40) { console.log(`❌ التركيبة ${name} فيها ${deck.length}`); process.exit(1); }
    const st: any = { mafia: 0, city: 0, other: 0, rounds: [], slots: 0, nights: 0, maskUsed: 0, maskSkipped: 0, seals: 0, prophecyDeals: 0, kaf: 0, kafSaved: 0,
      cupWon: 0, cupPublic: 0, pTrue: 0, pFalse: 0, oracleOpened: 0, crossed: 0, stayed: 0, masksBurned: 0, errors: 0 };
    for (let g = 1; g <= N; g++) {
      try { await playOne(`${name}${g}`, deck, full, st); } catch (e: any) { st.errors++; bad(`${name}${g}`, `استثناء: ${e?.stack?.split('\n').slice(0, 3).join(' | ')}`); }
    }
    const r = st.rounds.sort((a: number, b: number) => a - b);
    out[name] = { games: N, errors: st.errors, wins: { mafia: st.mafia, city: st.city, other: st.other },
      rounds: { median: r[Math.floor(r.length / 2)], p90: r[Math.floor(r.length * 0.9)], max: r[r.length - 1] },
      slotsPerNight: Math.round((st.slots / Math.max(1, st.nights)) * 10) / 10,
      mask: { used: st.maskUsed, skipped: st.maskSkipped, burned: st.masksBurned },
      oracle: { opened: st.oracleOpened, prophecyDeals: st.prophecyDeals, trueP: st.pTrue, falseP: st.pFalse },
      cup: { won: st.cupWon, publicUsed: st.cupPublic, seals: st.seals, sealVotes: st.sealVotes || 0 },
      divided: { crossed: st.crossed, stayed: st.stayed }, kafala: { used: st.kaf, saved: st.kafSaved } };
  }
  console.log(JSON.stringify(out, null, 1));
  if (violations.length) console.log('\n' + violations.map(v => '  ❌ ' + v).join('\n'));
  const ok = violations.length === 0 && out.A.errors === 0 && out.B.errors === 0;
  console.log(`\n${ok ? '✅' : '❌'} ${N * 2} مباراة بطاولة ٤٠ · ${violations.length} خرق · ${out.A.errors + out.B.errors} استثناء`);
  process.exit(ok ? 0 : 1);
})();
