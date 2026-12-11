// ══════════════════════════════════════════════════════
// 🟢 أحداث اللوبي (Lobby Socket Events)
// المرجع: docs/02_LOBBY_AND_SETUP.md
// ══════════════════════════════════════════════════════

import { Server, Socket } from 'socket.io';
import { dropPhoneHolds } from './phone-hold.js';
import { notifyPulseForRoom } from './activity-pulse.socket.js';
import { notifyScheduleDrift } from '../services/activity-pulse.notify.js';
import {
  verifyDisplayToken, displayAuthEnforced, pinAttemptKeyFromSocket, pinLockState, recordPinFailure, clearPinFailures, pinEquals, mintDisplayToken,
} from '../services/display-auth.service.js';
import { projectDisplayState } from '../services/display-state.projection.js';
import { lastArrivalSeats, createRoom, addPlayer, updatePlayer, updateRoom, getRoom, getRoomByCode, setPhase, Phase, withRoomLock, presentPlayers, getSpectators, findSpectator } from '../game/state.js';
import type { Spectator } from '../game/state.js';
import { allocateSeat } from '../game/seat-allocator.js';
import { reshuffleSeating } from '../game/seating/engine.js';
import { zoneRank } from '../game/seating/photo-zone.js';
import { resolveManualSeat, freeSeatsFor, exitDisposition, isSeatFail } from '../game/seating/manual-seat.js';
import * as SeatLocks from '../game/seating/seat-locks.js';
import { isManualSeatActivity, stampManualSeats } from '../services/manual-seat.service.js';
import type { SeatConstraints } from '../game/seat-allocator.js';
import { generateRoles, validateRoleDistribution, Role, getTeamCounts, isMafiaRole, MAFIA_ROLES, ROLE_NAMES_AR, isProphecyRole, WITCH_DISABLE_ROUNDS } from '../game/roles.js';
import { generateRolesDynamic } from '../game/dynamic-role-generator.js';
import { getGameState, setGameState, deleteGameState, getAux, setAux } from '../config/redis.js';
import { createMatch, finalizeIfDecided } from '../services/match.service.js';
import { createSession, addPlayerToSession, getSessionPlayers, removePlayerFromSession, closeSession, unlinkSessionFromActivity, deleteSession, remapSessionPlayerSeats, updateSessionMaxPlayers } from '../services/session.service.js';
import { remapPhysicalIds, validateRenumberChanges, planSeatInsert, applySeatInsert } from '../game/seat-remap.js';
import { resolveSeatClaim, SEAT_CLAIM_ERRORS } from './seat-claim.js';
import { mergeActivityPins } from '../game/seat-merge.js';
import { PRIVATE_EVENT_NAME } from '../middleware/room-only.js';
import { dealLockedList } from '../game/deal-engine.js';
import { publicConfrontations } from '../game/confrontation-engine.js';
import { resolveRoomCapacity, clampCapacity } from '../services/capacity.service.js';
import { startGameTimer, clearGameTimer, getRemainingSeconds, restoreGameTimer } from '../game/game-timer.js';
import { initTwinState, getSiblingInfoFor } from '../game/twin-engine.js';
import { initMayorState, mayorVoteWeight, configuredMayorWeight } from '../game/mayor-engine.js';
import { initPhoenixState } from '../game/phoenix-engine.js';
import { initDeceiverState } from '../game/deceiver-engine.js';
import { initOracleState, canOpenProphecy } from '../game/oracle-engine.js';
import { initCupState } from '../game/cup-engine.js';
import { initDividedState, dividedNoticeFor } from '../game/divided-engine.js';
import { initGuarantorState } from '../game/guarantor-engine.js';
import { oneNightResumeFor } from './night-one.socket.js';
import { assassinStateFor, assassinContractsPayload, initAssassinStates, assassinRecipients } from '../game/assassin-engine.js';
import { analyzeDuplicates, isAssassinMode } from '../game/role-duplicates.js';
import { bindingDiff, sendableIssues, exactIssues, canBindRole, bumpBindingRev, bindingSnapshot } from '../game/role-binding.js';
import { getProgressionConfig } from '../routes/progression-settings.routes.js';
import { sendPushToPlayer } from '../services/fcm.service.js';
import { getDB } from '../config/db.js';
import { matchPlayers, cheatSignals } from '../schemas/game.schema.js';
import { staff as staffTable } from '../schemas/admin.schema.js';
import { eq, sql, and } from 'drizzle-orm';
import { emitStateSanitized, emitPhaseChangedSanitized, emitTrustedOnly, emitLeaderAndDisplay, spectatorRoom, stripSecrets, publicJustification, publicPendingResolution } from './broadcast.util.js';
import { buildAffinityPairs, loadPairRules, mergeRulesIntoAffinity, mergeGlobalBlockedPairs, upsertPairRule } from '../services/seat-affinity.service.js';
import { personKey, pairKey } from '../game/seating/types.js';
import { seatCompanionScore, KIND_AR } from '../game/seating/companions.js';
import {
  companionsActiveFor, loadCompanionIndex, loadExpectedBookers, previousSeatFor,
  logSeatAssignment, companionIssuesFor,
} from '../services/seat-companions.service.js';
import { publicTeamCounts, unrevealedDeadSeats, phoneMafiaTeam, phoneAlive, announcedRoleOf } from '../game/public-counts.js';


export const activeRooms: Map<string, {
  roomId: string; roomCode: string; gameName: string; playerCount: number; maxPlayers: number; displayPin: string;
  activityId?: number; activityName?: string;
  // 🏙️ نطاق الاحتساب (للعرض في قوائم الليدر وشاشة العرض)
  locationId?: number | null; locationName?: string | null; cityId?: number | null; cityName?: string | null;
  seasonName?: string | null; counted?: boolean;
  // 🔐 غرفة «فعالية خاصة»: لا تظهر في القوائم العامّة، ومنشئها وحده يديرها
  privateEvent?: boolean; createdByStaffId?: number | null;
}> = new Map();

/**
 * ✅ حقيقة حضورٍ واحدة: دخول الغرفة يعلّم الحجز حاضراً فوراً.
 *
 * كان الحضور يُعلّم يدويّاً على الباب أو يُستنتَج بزرٍّ بعد الليلة، فلا موظّف الباب
 * يعرف من جلس فعلاً ولا الليدر يعرف من عُلّم حاضراً ولم يدخل. لا يرمي أبداً.
 * المطابقة بالحساب ثمّ بآخر تسعة أرقام — ولا مطابقة بالاسم («محمد» يُعلّم غيره).
 */
export async function markArrivalAttended(
  activityId: number | undefined,
  playerId: number | null,
  phone: string | null,
  _name?: string,
): Promise<void> {
  if (!activityId) return;
  const db = getDB();
  if (!db) return;
  try {
    const digits = String(phone || '').replace(/\D/g, '');
    const tail = digits.length >= 9 ? digits.slice(-9) : '';
    if (!playerId && !tail) return;
    // 🕘 حضورٌ فعليّ يمحو اعتذاراً سابقاً (declined_*) — من قال «مش جاي» ثمّ دخل الغرفة حاضرٌ لا معتذر.
    //    القيمُ السابقة تُعاد من الاستعلام نفسه ليُسجَّل المحوُ في سجلّ المتابعة.
    const upd: any = await db.execute(sql`
      WITH prev AS (
        SELECT id, declined_at, declined_via FROM reservations
        WHERE activity_id = ${activityId}
          AND (attended IS NULL OR attended = FALSE)
          AND (
            (${playerId}::int IS NOT NULL AND player_id = ${playerId}::int)
            OR (${tail} <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 9) = ${tail})
          )
        FOR UPDATE
      )
      UPDATE reservations r SET attended = TRUE, declined_at = NULL, declined_via = NULL
      FROM prev WHERE r.id = prev.id
      RETURNING r.id, prev.declined_via,
                to_char(prev.declined_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS declined_at
    `);
    const changed: any[] = upd?.rows ?? (Array.isArray(upd) ? upd : []);
    if (changed.length) {
      // 📋 صفحة متابعة الحجوزات تتحدّث لحظيّاً (كانت تنتظر سحب الثلاثين ثانية)
      void import('../services/arrival-followup.service.js')
        .then(m => m.onArrivalMarked(activityId, changed.map(c => ({ id: Number(c.id), declinedAt: c.declined_at || null, declinedVia: c.declined_via || null }))))
        .catch(() => {});
    }
  } catch (e: any) {
    console.warn('⚠️ markArrivalAttended skipped:', e.message);
  }
}


// 🔊 قائمة بيضاء لدوالّ مرآة الأصوات (display → leader) — تطابق أسماء دوالّ soundManager العامّة
const SOUND_MIRROR_FNS = new Set([
  'playGameSound', 'playAmbientSound', 'stopAmbientSound', 'duckAmbient', 'unduckAmbient',
  'playEventSound', 'playEliminationSound', 'playNightStepAmbient', 'playDrumroll', 'playImpactBoom',
  'stopOneShotSounds',
  // 🎚️ تغيير مستوى فراش الخلفيّة وهو يعمل — لا ينفع مستوىً يسري على «المرّة القادمة»
  'setAmbientVolume',
  // 🎚️ مستوى فئةٍ كاملة: يسري على ما يعمل الآن، وعلى ما تعزفه الشاشةُ بنفسها
  //    (نغمةُ النصر المشتراة) — تلك لا رسالةَ صوتٍ لها فلا مستوى يركبها.
  'setCategoryLevel',
]);

// ══════════════════════════════════════════════════════
// 🔊 مصدر الصوت (قرار المالك 2026-12-03 — نفس منطق البنجو):
//    src = 'display' ⇒ الصوت من شاشة العرض، وجهاز الليدر صامت.
//          dev = جهاز الشاشة اللي انضغط فيها «🔊 الصوت من هاي الشاشة» — وحدها بتطلّع الصوت.
//          dev = null ⇒ كلّ شاشات العرض المفتوحة (السلوك القديم) — كي لا تصمت القاعة إن لم يُحدَّد أحد.
//    src = 'leader'  ⇒ الصوت من جهاز الليدر وحده، وشاشات العرض صامتة (المرآة لا تُمرَّر).
//    في مفتاح aux لا في حالة اللعبة: لا يمسّه حفظ الحالة ولا تصفيرها.
// ══════════════════════════════════════════════════════
type SoundRoute = { src: 'display' | 'leader'; dev: string | null };
const soundRouteCache = new Map<string, SoundRoute>();
const cleanDev = (d: unknown): string | null => (typeof d === 'string' && /^[A-Za-z0-9_-]{4,40}$/.test(d) ? d : null);
export async function getSoundRoute(roomId: string): Promise<SoundRoute> {
  const c = soundRouteCache.get(roomId);
  if (c) return c;
  let r: SoundRoute = { src: 'display', dev: null };
  try {
    const j: any = await getAux(`sound-route:${roomId}`);
    if (j) r = { src: j.src === 'leader' ? 'leader' : 'display', dev: cleanDev(j.dev) };
  } catch { /* الافتراضيّ */ }
  soundRouteCache.set(roomId, r);
  return r;
}
async function saveSoundRoute(roomId: string, r: SoundRoute): Promise<void> {
  soundRouteCache.set(roomId, r);
  try { await setAux(`sound-route:${roomId}`, r); } catch { /* الذاكرة تكفي لليلة */ }
}
/** الحالة كما يراها الليدر والشاشات: من وين الصوت، وهل شاشة الصوت متّصلة وصوتها مفتوح */
export async function soundRouteState(io: Server, roomId: string) {
  const r = await getSoundRoute(roomId);
  const socks = await io.in(roomId).fetchSockets();
  const displays = socks.filter(s => (s as any).data?.role === 'display');
  const target = r.dev ? displays.filter(s => (s as any).data?.soundDev === r.dev) : displays;
  return { src: r.src, dev: r.dev, displays: displays.length,
    tvSeen: target.length > 0, tvReady: target.some(s => (s as any).data?.soundReady === true) };
}
async function broadcastSoundRoute(io: Server, roomId: string): Promise<void> {
  try {
    const st = await soundRouteState(io, roomId);
    for (const s of await io.in(roomId).fetchSockets()) {
      const role = (s as any).data?.role;
      if (role === 'leader' || role === 'display') s.emit('room:sound-route', st);
    }
  } catch { /* تحسين — لا يُفشل شيئاً */ }
}
/** هل تُمرَّر أصوات الليدر إلى هذه الشاشة؟ */
function displayGetsSound(r: SoundRoute, s: any): boolean {
  if (r.src !== 'display') return false;
  return !r.dev || s?.data?.soundDev === r.dev;
}

// 🔒 فتح مؤقّت للأدوات الحسّاسة (تعديل الأرقام/الأسماء) — يتطلب رقماً سرّياً يُضبط في env (RENUMBER_SECRET).
// يُخزَّن وقت انتهاء الصلاحية على الاتصال نفسه (socket.data)، فلا يدوم بعد قطع الاتصال أو انتهاء المدة.
const TOOLS_UNLOCK_MS = 10 * 60 * 1000; // 10 دقائق
/**
 * 🔑 فتحُ الأدوات مفهرساً بهويّة الموظّف — يعيش عبر انقطاعات الاتصال.
 * كان مخزَّناً على socket.data وحده، فينقطع الـWi-Fi في القاعة فيُطالَب الليدر
 * بالسرّ من جديد عند أوّل نقلة، وفي ذروة الوصول يتكرّر ذلك مراراً.
 */
const toolsUnlockByStaff = new Map<string, number>();
export function toolsUnlocked(socket: any): boolean {
  const now = Date.now();
  if ((socket?.data?.toolsUnlockedUntil || 0) > now) return true;
  // سقوطٌ على الفتح المفهرس بالموظّف: نفس الشخص على اتّصالٍ جديد بعد انقطاع
  const staffId = socket?.data?.authStaff?.id;
  if (!staffId) return false;
  const until = toolsUnlockByStaff.get(String(staffId)) || 0;
  if (until <= now) { toolsUnlockByStaff.delete(String(staffId)); return false; }
  socket.data.toolsUnlockedUntil = until;   // يُرطَّب على الاتصال الجديد
  return true;
}

// ══════════════════════════════════════════════════════
// 🕵️ رصد سلوك اللاعب (مكافحة الغش) — البنية العامّة
// ══════════════════════════════════════════════════════
// `app_left`     : اللاعب خرج **الآن** (بلا مدّة بعد) — يُسجَّل فور الانقطاع.
// `app_departure`: غيابٌ **مكتمل** بمدّته — يُسجَّل عند العودة. هو ما تُحسب عليه الإحصاءات.
// الفصل بينهما هو ما يجعل «غادر ولم يعد» مرئيّاً: كان يختفي تماماً لأن كلا العميلين
// (ويب/موبايل) لا يبثّان إلا على حافة العودة، والخادم لم يكن يرصد الانقطاع إطلاقاً.
export type CheatKind = 'app_departure' | 'app_left' | 'screenshot' | 'screen_recording';

/** مفتاح Redis لغياباتٍ مفتوحة في غرفة: physicalId → لحظة الخروج وسياقها */
const absenceKey = (roomId: string) => `absence:${roomId}`;

/**
 * المسار الوحيد لتسجيل إشارة اشتباه — بلا اعتمادٍ على سوكِت حيّ.
 * يبثّ للّيدر، ويخزّن الصفّ، ويسجّل عملية مراقبة.
 */
export async function recordCheatSignalFor(
  io: Server, roomId: string, physicalId: number,
  kind: CheatKind, weight: number, details: Record<string, any>, labelAr: string,
): Promise<void> {
  if (!roomId || !physicalId) return;
  const state = await getGameState(roomId);
  if (!state || state.phase === 'GAME_OVER') return;         // خارج اللعب لا معنى للإشارة
  const player = state.players.find((p: any) => p.physicalId === physicalId);
  if (!player?.role) return;
  const mafia = isMafiaRole(player.role as Role);
  const team = mafia ? 'MAFIA' : (player.role === 'JESTER' || player.role === 'ASSASSIN') ? 'NEUTRAL' : 'CITIZEN';
  const teamAr = mafia ? 'المافيا' : team === 'NEUTRAL' ? 'محايد' : 'المواطنون';
  const now = Date.now();

  // 🧭 سياقٌ يرفع قيمة التحليل كثيراً ولا يكلّف شيئاً: المرحلة والجولة وحالة الحياة
  //    وعدد الأحياء (مقام قاعدة «استراحة عامّة» التي تُميّز الضجيج عن التواطؤ).
  const enriched = {
    ...details,
    phase: state.phase, round: state.round ?? 0,
    alive: player.isAlive !== false,
    aliveCount: state.players.filter((p: any) => p.isAlive !== false).length,
  };

  // بثّ فوريّ للّيدر وحده (يحمل الدور — لا يُبثّ للغرفة)
  const allSockets = await io.in(roomId).fetchSockets();
  for (const s of allSockets) {
    if ((s as any).data?.role === 'leader') {
      s.emit('leader:cheat-signal', {
        roomId, physicalId, kind, weight, labelAr,
        name: player.name, role: player.role, team, teamAr,
        avatarUrl: (player as any).avatarUrl || null, details: enriched, at: now,
      });
    }
  }

  try {
    const db = getDB();
    if (db) {
      await db.insert(cheatSignals).values({
        matchId: (state as any).matchId ?? null,
        roomId, activityId: (state as any).activityId ?? null,
        playerId: (player as any).playerId ?? null,
        physicalId, playerName: player.name, role: player.role, team,
        kind, weight, details: enriched,
      } as any);
    }
  } catch { /* التخزين لا يحجب التنبيه */ }

  try {
    const { logStaffAction } = await import('../services/staff-action-log.service.js');
    const roleAr = ROLE_NAMES_AR[player.role as Role] || player.role;
    logStaffAction({
      source: 'socket',
      action: `cheat:${kind === 'app_departure' ? 'app-departure' : kind === 'app_left' ? 'app-left' : kind === 'screenshot' ? 'screenshot' : 'screen-recording'}`,
      category: 'MONITORING', labelAr, outcome: 'success',
      roomId, roomCode: (state as any).roomCode, matchId: (state as any).matchId,
      activityId: (state as any).activityId, targetPhysicalId: physicalId,
      targetName: `${player.name} — ${roleAr}`,
      details: { ...enriched, physicalId, role: player.role, team, weight },
    });
  } catch { /* غير حاجب */ }
}

/**
 * 🚪 فتح غياب: اللاعب انقطع أثناء لعبةٍ حيّة.
 * يُسجَّل فوراً (`app_left`) فيبقى أثرٌ دائمٌ حتى لو لم يعد أبداً — وهي الحالة
 * التي كانت غير مرئيّة إطلاقاً. اللحظة تُحفظ في Redis لتُغلَق عند العودة.
 */
export async function openAbsence(
  io: Server, roomId: string, physicalId: number, secretOpen: boolean,
): Promise<void> {
  try {
    const state = await getGameState(roomId);
    if (!state || state.phase === 'GAME_OVER') return;
    const player = state.players.find((p: any) => p.physicalId === physicalId);
    if (!player?.role) return;                                  // قبل ربط الأدوار لا أسرار

    // 🏁 حارس السباق: على iOS يُعلَّق التطبيق فيبقى السوكِت القديم «حيّاً» حتى تنتهي
    //    مهلته — وقد يعود اللاعب بسوكِتٍ جديد **قبل** أن يصل حدث انقطاع القديم.
    //    عندها كان يُفتح غيابٌ للاعبٍ حاضرٍ الآن فيظلّ العدّاد يجري بلا نهاية.
    //    إن وُجد سوكِتٌ متّصلٌ بهذا المقعد فاللاعب حاضر — لا غياب.
    const live = await io.in(roomId).fetchSockets();
    if (live.some((s: any) => s.data?.role === 'player' && s.data?.physicalId === physicalId)) {
      console.log(`↩️ openAbsence skipped for #${physicalId} in ${roomId} — player already reconnected (late disconnect)`);
      return;
    }

    const { getAux, setAux } = await import('../config/redis.js');
    const open = (await getAux(absenceKey(roomId))) || {};
    open[String(physicalId)] = { at: Date.now(), secretOpen, phase: state.phase, round: state.round ?? 0 };
    await setAux(absenceKey(roomId), open);

    await recordCheatSignalFor(io, roomId, physicalId,
      'app_left', secretOpen ? 4 : 1,
      { source: 'disconnect', secretOpen, ongoing: true },
      secretOpen ? 'خرج من التطبيق وشاشة السرّ مفتوحة' : 'خرج من التطبيق (لم يعد بعد)');
  } catch (e: any) {
    console.warn('⚠️ openAbsence failed:', e?.message || e);
  }
}

/**
 * 🚪 إغلاق غياب: اللاعب عاد. يحسب المدّة الحقيقيّة من لحظة الانقطاع المحفوظة
 * (لا من قياس الجهاز) ويسجّلها كغيابٍ مكتمل. يعيد true إن أُغلق غيابٌ فعلاً.
 */
export async function closeAbsence(
  io: Server, roomId: string, physicalId: number,
): Promise<boolean> {
  try {
    const { getAux, setAux } = await import('../config/redis.js');
    const open = (await getAux(absenceKey(roomId))) || {};
    const rec = open[String(physicalId)];
    if (!rec?.at) return false;
    delete open[String(physicalId)];
    await setAux(absenceKey(roomId), open);

    const durationMs = Math.max(0, Math.min(600000, Date.now() - Number(rec.at)));
    const secs = Math.round(durationMs / 1000);
    // نفس نموذج الوزن المستعمل في المسار الذي يبلّغه الجهاز — كي تتقارن الإشارتان
    let weight = 1;
    if (rec.secretOpen) weight += 3;
    if (durationMs > 30000) weight += 2; else if (durationMs > 10000) weight += 1;

    await recordCheatSignalFor(io, roomId, physicalId,
      'app_departure', weight,
      { durationMs, secretOpen: !!rec.secretOpen, source: 'disconnect', departedAt: Number(rec.at) },
      `عاد بعد غياب ${secs}ث${rec.secretOpen ? ' (خرج وشاشة السرّ مفتوحة)' : ''}`);
    return true;
  } catch (e: any) {
    console.warn('⚠️ closeAbsence failed:', e?.message || e);
    return false;
  }
}

// ══════════════════════════════════════════════════════
// 🪑 نقل المقاعد أثناء اللعب — البنية المساندة
// ══════════════════════════════════════════════════════

// قفل تسلسل لكل غرفة: عملية نقل واحدة في كل لحظة (إعادة الترقيم تلمس الحالة كلها)
const seatMoveInFlight = new Set<string>();

export interface SeatMoveHazard {
  kind: 'BOMB' | 'VOTING' | 'NIGHT_STEP' | 'DECISION_WINDOW' | 'TIEBREAKER';
  message: string;
  blocking?: boolean;   // true ⇒ يُمنع النقل حتى يُحسم (لا يكفي التأكيد)
}

/**
 * يرصد «القرار الجاري» الذي يتقاطع مع إعادة الترقيم.
 * القاعدة: النقل مسموح في كل المراحل — لكن ما يغيّر نتيجةَ قرارٍ منظورٍ أمام الليدر يُمنع،
 * وما يحتاج انتباهه فقط يُمرَّر بتأكيد صريح.
 */
/**
 * يعدّ التجاورات المخالفة الآن: كم زوجاً متقارباً يجلس على بُعد مقعد واحد.
 * يُستعمل لعرض «قبل/بعد» في معاينة إعادة الترتيب، ولإظهار زرّ «رتّب» عند اللزوم.
 */
export function countAdjacencyIssues(state: any, affinity?: Map<string, number>): number {
  if (!affinity || affinity.size === 0) return 0;
  const cap = state.config?.maxPlayers || 27;
  const bySeat = new Map<number, any>();
  for (const p of state.players) bySeat.set(p.physicalId, p);
  let n = 0;
  for (const p of state.players) {
    const right = p.physicalId === cap ? 1 : p.physicalId + 1;
    const other = bySeat.get(right);
    if (!other) continue;
    const w = affinity.get(pairKey(
      personKey({ playerId: p.playerId, phone: p.phone, name: p.name }),
      personKey({ playerId: other.playerId, phone: other.phone, name: other.name }),
    )) ?? 0;
    if (w >= 0.3) n++;
  }
  return n;
}

export function detectSeatMoveHazard(state: any): SeatMoveHazard | null {
  // 💣 القنبلة: هدفاها يُحدَّدان بالجيرة الرقمية، والنقل يغيّر الجيران — فيتبدّل الضحايا
  //    الذين يراهم الليدر على شاشته الآن. الحسم ثوانٍ، فالمنع أنظف من إعادة الحساب.
  if (state.pendingBomb) {
    return { kind: 'BOMB', blocking: true,
      message: 'احسم قدرة القنبلة أولاً — النقل الآن يغيّر جارَي شيخ المافيا فيبدّل ضحايا القنبلة' };
  }

  // 🗳️ تصويت مفتوح بأصوات مُدلاة: الأصوات تتبع أصحابها بإعادة الربط، لكن أجهزة اللاعبين
  //    تعرض أرقاماً قديمة لحظةَ التصويت → تأكيد صريح مع إظهار عدد الأصوات.
  const votesCast = Object.keys(state.votingState?.playerVotes || {}).length;
  if (state.phase === Phase.DAY_VOTING && votesCast > 0) {
    return { kind: 'VOTING',
      message: `التصويت مفتوح و${votesCast} صوتاً مُدلى — ستتبع الأصوات أصحابها، وسيُطلب من اللاعبين تحديث شاشاتهم` };
  }

  // ⚖️ كسر التعادل المعروض
  if (state.phase === Phase.DAY_TIEBREAKER && (state.tiedCandidates?.length || 0) > 0) {
    return { kind: 'TIEBREAKER', message: 'كسر التعادل معروض الآن — تأكّد قبل النقل' };
  }

  // 🌙 خطوة ليل مفتوحة تنتظر منفّذاً: تُعاد للسوكِت الصحيح بعد النقل، لكن نافذة
  //    الطُّعم عند بقية اللاعبين تُغلق وتُبنى من جديد → تأكيد.
  if (state.phase === Phase.NIGHT && (state.currentNightStep || state.nightStep || state.autoNightPerformerId)) {
    return { kind: 'NIGHT_STEP',
      message: 'خطوة الليل مفتوحة — ستُعاد للاعب المعنيّ بعد النقل وتُحدَّث شاشات الجميع' };
  }

  // 👮‍♀️🎩 نافذة قرار مفتوحة (الشرطية جاهزة أو نافذة العمدة)
  if ((state.policewomanState?.isReady && !state.policewomanState?.isUsed) || state.mayorState?.window) {
    return { kind: 'DECISION_WINDOW', message: 'هناك نافذة قرار مفتوحة — ستُغلق وتُعاد لصاحبها بعد النقل' };
  }

  return null;
}

/**
 * إعادة ترقيم سجلّ دردشة المافيا السرّية — يعيش في مفتاح Redis منفصل
 * (aux:mafia-chat) فلا يمسّه جوّال حالة اللعبة، فتنكسر نسبة الرسائل بعد التبديل.
 */
export async function remapMafiaChatSeats(roomId: string, idMap: Map<number, number>): Promise<void> {
  if (!idMap.size) return;
  try {
    const { getAux, setAux } = await import('../config/redis.js');
    const key = `mafia-chat:${roomId}`;
    const msgs = await getAux(key);   // getAux يعيد القيمة مفكوكة أصلاً
    if (!Array.isArray(msgs) || msgs.length === 0) return;
    let changed = 0;
    for (const m of msgs) {
      if (typeof m?.physicalId === 'number' && idMap.has(m.physicalId)) {
        m.physicalId = idMap.get(m.physicalId);
        changed++;
      }
    }
    if (changed > 0) {
      await setAux(key, msgs);        // setAux يتولّى التحويل
      console.log(`🗣️ Mafia chat: remapped ${changed} message seat(s) after seat move in ${roomId}`);
    }
  } catch (e: any) {
    console.warn('⚠️ Mafia chat seat remap skipped:', e?.message || e);
  }
}

/**
 * إعادة الدفع الخاصّة بعد النقل: كل لاعب متأثّر يستعيد دوره وفريقه وتوأمه وعقوده،
 * وتُعاد خطوة الليل الجارية إلى السوكِت الصحيح.
 * بدونها تبقى شاشة الطُّعم مفتوحة عند من ليس منفّذاً، أو تضيع الخطوة عن صاحبها.
 */
export async function republishAfterSeatMove(
  io: Server, roomId: string, state: any, affectedSeats: number[],
): Promise<void> {
  try {
    const shouldShowRole = state.rolesConfirmed
      || (state.phase !== Phase.LOBBY && state.phase !== Phase.ROLE_GENERATION && state.phase !== Phase.ROLE_BINDING);
    if (!shouldShowRole) return;

    const sockets = await io.in(roomId).fetchSockets();
    for (const seat of affectedSeats) {
      const player = state.players.find((p: any) => p.physicalId === seat);
      if (!player) continue;
      const target = sockets.find((s: any) => s.data?.role === 'player' && s.data?.physicalId === seat);
      if (!target) continue;

      // الدور + فريق المافيا + التوأم
      const mafiaTeam = (player.role && isMafiaRole(player.role as Role) && state.config.allowMafiaReveal !== false)
        ? phoneMafiaTeam(state, seat)
        : undefined;

      target.emit('player:role-assigned', {
        role: player.role || null,
        physicalId: seat,
        mafiaTeam,
        sibling: getSiblingInfoFor(state, seat),
      });

      // 🔪 عقود السفّاح — عقودُ هذا المقعد بعينه (المتنافسون لكلٍّ عقودُه)
      const mineA = assassinStateFor(state, seat);
      if (mineA) {
        const { currentIndex: _ci, ...payload } = assassinContractsPayload(mineA);
        target.emit('assassin:contracts-update', payload);
      }
    }

    // 🌙 خطوة الليل الجارية: تُعاد لكل اللاعبين ليعيدوا اشتقاق منفّذ/طُعم بالأرقام الجديدة
    if (state.phase === Phase.NIGHT && (state.nightStep || state.currentNightStep)) {
      io.to(roomId).emit('night:refresh-required', { reason: 'seat-move' });
    }
  } catch (e: any) {
    console.warn('⚠️ republishAfterSeatMove failed (clients will self-heal via poll):', e?.message || e);
  }
}

// 📐 تحميل مقاعد قالب الفعالية إلى حالة الغرفة (المقاعد المثبّتة + المؤخّرة + الأبواب + سعة المقاعد).
// يُستدعى عند إنشاء الغرفة لتظهر «المقاعد المحجوزة» فوراً في الغرفة الفارغة (قبل جلوس أي لاعب) —
// بدلاً من تحميلها كسولاً عند أول توزيع مقعد. الاستدعاء idempotent. لا يحفظ الحالة (المُستدعي يحفظ).
// 🎨 مظهرُ اللاعب من قاعدة البيانات: الصورة والرتبة والمظهر المشترى.
// كانت هذه القراءة محشورةً في مسار الانضمام العاديّ وحده، فكلُّ مسارٍ آخر
// يُنشئ لاعباً (المتفرّج مثلاً) كان يضع `null` ويظنّها تُملأ لاحقاً — ولا شيء
// يملؤها. استُخرجت هنا كي يكون للمظهر مصدرٌ واحد.
async function fetchAppearance(playerId: number | null | undefined): Promise<{
  avatarUrl: string | null; rankTier: string | null; cosmetics: any;
}> {
  const empty = { avatarUrl: null, rankTier: null, cosmetics: null };
  if (!playerId) return empty;
  try {
    const { getDB } = await import('../config/db.js');
    const { players } = await import('../schemas/player.schema.js');
    const { eq } = await import('drizzle-orm');
    const db = getDB();
    if (!db) return empty;
    const [row] = await db.select({ avatarUrl: players.avatarUrl, rankTier: players.rankTier })
      .from(players).where(eq(players.id, playerId)).limit(1);
    let cosmetics: any = null;
    try {
      const { getPlayerCosmetics } = await import('../services/chips-store.service.js');
      cosmetics = await getPlayerCosmetics(playerId);
    } catch { /* المظهر تحسينٌ بصريّ — لا يعطّل شيئاً */ }
    return {
      avatarUrl: row?.avatarUrl ?? null,
      rankTier: row?.rankTier ?? null,
      cosmetics: cosmetics ?? null,
    };
  } catch { return empty; }
}

/**
 * 🖐️ قرار الليدر بمقعد لاعبٍ يبقى بعد مغادرته: يُختم على من نقله الليدر (نقلاً أو
 * تبديلاً أو ترقيماً أو ترتيباً أو إضافةً يدويّة). يُختم في كلّ الأوضاع ولا يُقرأ إلّا في
 * وضع اختيار المقعد اليدويّ (exitDisposition) — فتفعيلُه لاحقاً لا يُضيّع قراراً سابقاً.
 * يُستدعى **بعد** remapPhysicalIds فالأرقام هنا هي المقاعد الجديدة.
 */
function markLeaderSeated(state: any, seats: Iterable<number>): void {
  const set = new Set<number>(seats);
  for (const p of (state?.players || [])) if (set.has(p.physicalId)) p.leaderSeat = true;
}

// ── 🔒 إغلاق المقاعد: البثّ والمنتظرون ──────────────────
// من وصل ولا كرسيّ مفتوح ليس في الغرفة بعد، فيدخل غرفة انتظارٍ جانبيّة تُنبَّه حين يُفتح
// كرسيّ ليعيد طلبه (ومعها إعادة محاولةٍ بطيئة في العميل إن انقطع السوكِت).
const seatWaitRoom = (roomId: string) => `${roomId}:seat-wait`;
/** مفتاح «أنماطي» داخل staff.game_defaults (بجانب «قيمي» — بلا عمودٍ جديد) */
const SEAT_PATTERNS_KEY = '_seatPatterns';

function pokeSeatWaiters(io: Server, roomId: string): void {
  io.to(seatWaitRoom(roomId)).emit('room:seats-opened', { roomId, at: Date.now() });
}

/** حالة الإغلاق للموثوقين وحدهم (الليدر والشاشة) — اللاعب لا يرى إلّا قائمة المتاح له */
async function emitSeatLocks(
  io: Server, roomId: string, seatLocks: any,
  event?: { type: 'opened' | 'reclosed' | 'waiting'; chairs?: number[]; by?: 'auto' | 'leader'; name?: string } | null,
): Promise<void> {
  try {
    await emitTrustedOnly(io, roomId, 'room:seat-locks', { roomId, seatLocks: seatLocks ?? null, event: event ?? null, at: Date.now() });
  } catch { /* البثّ لا يعطّل الفعل */ }
}

async function loadSeatTemplateIntoState(state: any): Promise<boolean> {
  const db = getDB();
  const activityId = state?.activityId;
  if (!activityId || !db) return false;
  try {
    const [actRow] = await db.execute(sql`
      SELECT seat_template_id, seat_assignments FROM activities WHERE id = ${activityId} LIMIT 1
    `).then((r: any) => (r.rows || r || []));
    if (!actRow?.seat_template_id) return false;
    const [tplRow] = await db.execute(sql`
      SELECT pinned_seats, reserved_tail_count, total_seats, layout_config FROM seat_templates
      WHERE id = ${actRow.seat_template_id} AND deleted_at IS NULL LIMIT 1
    `).then((r: any) => (r.rows || r || []));
    if (!tplRow) return false;
    const templatePinned = Array.isArray(tplRow.pinned_seats) ? tplRow.pinned_seats : JSON.parse(tplRow.pinned_seats || '[]');
    // 🪑 تخصيص النشاط المؤقّت يُدمج فوق تثبيت القالب (النشاط يتفوّق)
    const activityPins = Array.isArray(actRow.seat_assignments) ? actRow.seat_assignments : JSON.parse(actRow.seat_assignments || '[]');
    const pinnedSeats = mergeActivityPins(templatePinned, activityPins);
    const reservedTailSeats = Number(tplRow.reserved_tail_count || 0);
    const templateTotalSeats = Number(tplRow.total_seats || 0);
    let doors: any[] = [];
    let doorSeats: number[] = [];
    const layout = typeof tplRow.layout_config === 'string'
      ? (tplRow.layout_config ? JSON.parse(tplRow.layout_config) : null)
      : tplRow.layout_config;
    // 🏛️ التخطيط الهندسيّ كاملاً — القاعةُ الحقيقيّة لا حلقةٌ مجرّدة.
    //    `sides` و`numbering` هما ما يحوّل رقمَ المقعد إلى كرسيٍّ على ضلعٍ
    //    بإحداثيّاتٍ ودوران، وبدونهما لا يستطيع الليدر رؤية قاعته كما هي.
    //    غيرُ سرّيّ إطلاقاً (لا دور ولا نيّة) فيمرّ بالمعقّم بلا استثناء.
    let seatLayout: any = null;
    if (layout) {
      doors = Array.isArray(layout.doors) ? layout.doors : [];
      doorSeats = Array.isArray(layout.doorSeats)
        ? layout.doorSeats.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n))
        : [];
      if (layout.shape === 'rectangle' && layout.sides) {
        seatLayout = {
          shape: 'rectangle',
          sides: layout.sides,
          numbering: layout.numbering || { start: null, direction: 'cw' },
          doors,
          totalSeats: templateTotalSeats,
        };
      }
    }
    // سعة المقاعد من القالب (القالب يفرض السعة الافتراضية) — إلا إذا عدّلها الليدر يدوياً
    if (templateTotalSeats >= 6 && !state.config.maxPlayersManual) {
      const targetMax = Math.min(templateTotalSeats, 50);
      if (targetMax !== state.config.maxPlayers) {
        state.config.maxPlayers = targetMax;
        const r = activeRooms.get(state.roomId);
        if (r) r.maxPlayers = targetMax;
        // 🗄️ write-through: اتساق DB مع سعة القالب
        if (state.sessionId) { updateSessionMaxPlayers(state.sessionId, targetMax).catch(() => {}); }
      }
    }
    state.pinnedSeats = pinnedSeats;
    state.reservedTailSeats = reservedTailSeats;
    // 🔒 «المقاعد المؤخّرة» تُحمَّل دفعةً أخيرة مغلقة — مرّةً واحدة عند أوّل تحميل:
    //    إعادة التحميل لا تُغلق دفعةً فُتحت ولا تطمس ما قرّره الليدر.
    if (state.seatLocks === undefined) SeatLocks.locksFromTail(state, reservedTailSeats);
    state.doors = doors;
    state.doorSeats = doorSeats;
    state.seatLayout = seatLayout;
    // 📸 مرساة «زاوية بلا تصوير» من القالب (أوّل كرسيّ في الجانب البعيد عن الكاميرا)
    const npA = Number(layout?.noPhotoAnchor);
    if (Number.isFinite(npA) && npA >= 1) state.photoAnchorTemplate = Math.floor(npA); else delete state.photoAnchorTemplate;
    console.log(`📐 [template] Preloaded seat template #${actRow.seat_template_id} into room ${state.roomId}: ${pinnedSeats.length} pinned (${activityPins.length} من تخصيص النشاط), ${reservedTailSeats} tail, ${doorSeats.length} doorSeats`);
    return true;
  } catch (e: any) {
    console.warn('⚠️ loadSeatTemplateIntoState failed:', e.message);
    return false;
  }
}

// 🔄 تحديث صريح لبيانات القالب في غرفة LOBBY (دمج آمن + تقرير تعارضات).
// يُستدعى من room:resync-template عندما يُعدّل الأدمن القالب بعد إنشاء الغرفة.
// لا يطرد لاعباً ولا يعيد جلوسه تلقائياً — يبلّغ عن التعارضات فقط ليقرّرها الليدر.
async function resyncSeatTemplate(state: any): Promise<{
  ok: boolean; reason?: string; conflicts: string[]; capacityWarning?: string; pinned: number; deleted?: boolean;
}> {
  const db = getDB();
  const activityId = state?.activityId;
  const conflicts: string[] = [];
  if (!activityId || !db) return { ok: false, reason: 'no-activity', conflicts, pinned: 0 };

  const [actRow] = await db.execute(sql`SELECT seat_template_id, seat_assignments FROM activities WHERE id = ${activityId} LIMIT 1`).then((r: any) => (r.rows || r || []));
  if (!actRow?.seat_template_id) return { ok: false, reason: 'no-template', conflicts, pinned: 0 };
  const [tplRow] = await db.execute(sql`
    SELECT pinned_seats, reserved_tail_count, total_seats, layout_config FROM seat_templates
    WHERE id = ${actRow.seat_template_id} AND deleted_at IS NULL LIMIT 1
  `).then((r: any) => (r.rows || r || []));
  if (!tplRow) return { ok: false, reason: 'template-deleted', deleted: true, conflicts, pinned: 0 }; // لا نطمس اللقطة

  const templatePinned: any[] = Array.isArray(tplRow.pinned_seats) ? tplRow.pinned_seats : JSON.parse(tplRow.pinned_seats || '[]');
  // 🪑 دمج تخصيص النشاط المؤقّت فوق تثبيت القالب (النشاط يتفوّق)
  const activityPins: any[] = Array.isArray(actRow.seat_assignments) ? actRow.seat_assignments : JSON.parse(actRow.seat_assignments || '[]');
  const newPinned: any[] = mergeActivityPins(templatePinned, activityPins);
  const newTail = Number(tplRow.reserved_tail_count || 0);
  const newTotal = Number(tplRow.total_seats || 0);
  const layout = typeof tplRow.layout_config === 'string' ? (tplRow.layout_config ? JSON.parse(tplRow.layout_config) : null) : tplRow.layout_config;
  const newDoors = layout && Array.isArray(layout.doors) ? layout.doors : [];
  const newDoorSeats = layout && Array.isArray(layout.doorSeats) ? layout.doorSeats.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n)) : [];

  const normPhone = (p?: string) => { if (!p) return ''; let c = p.replace(/[\s\-()+]/g, ''); if (c.startsWith('00962')) c = c.slice(5); else if (c.startsWith('962')) c = c.slice(3); return c.startsWith('0') ? c : '0' + c; };
  const matchPin = (pin: any, pl: any) =>
    (pin.playerId && pl.playerId && Number(pin.playerId) === Number(pl.playerId)) ||
    (!!normPhone(pin.phone) && normPhone(pin.phone) === normPhone(pl.phone)) ||
    (pin.playerName && pl.name && String(pin.playerName).trim().toLowerCase() === String(pl.name).trim().toLowerCase());

  const seated = (state.players || []).filter((p: any) => !p.seatHeld);
  const occupancy = seated.length;
  const seatOf = new Map<number, any>(seated.map((p: any) => [p.physicalId, p]));

  // كشف التعارضات (بلا طرد/إعادة جلوس تلقائي)
  for (const pin of newPinned) {
    const seat = Number(pin.seatNumber);
    const occ = seatOf.get(seat);
    if (occ && !matchPin(pin, occ)) conflicts.push(`المقعد ${seat}: محجوز بالقالب لـ«${pin.playerName || '—'}» بينما يجلس فيه «${occ.name}»`);
    const assignee = seated.find((p: any) => matchPin(pin, p));
    if (assignee && assignee.physicalId !== seat) conflicts.push(`«${assignee.name}» مثبّت للمقعد ${seat} لكنه جالس في المقعد ${assignee.physicalId} — غيّر رقمه يدوياً إن أردت`);
  }

  // السعة: تُحدَّث فقط إن لم تُعدَّل يدوياً ولا تُصغَّر تحت عدد الجالسين
  let capacityWarning: string | undefined;
  if (newTotal >= 6 && !state.config.maxPlayersManual) {
    const target = Math.min(newTotal, 50);
    if (target < occupancy) capacityWarning = `سعة القالب (${target}) أقل من عدد اللاعبين الحاليين (${occupancy}) — لم تُغيَّر.`;
    else if (target !== state.config.maxPlayers) {
      state.config.maxPlayers = target;
      const r = activeRooms.get(state.roomId); if (r) r.maxPlayers = target;
    }
  }

  // تحديث بيانات العرض/التوزيع من القالب الجديد
  state.pinnedSeats = newPinned;
  state.reservedTailSeats = newTail;
  // 🔒 «تحديث من القالب» يعيد بناء دفعة المؤخّرة ما لم يكن الليدر قد عدّل الإغلاق بيده
  SeatLocks.locksFromTail(state, newTail);
  state.doors = newDoors;
  state.doorSeats = newDoorSeats;
  {
    const npA = Number(layout?.noPhotoAnchor);
    if (Number.isFinite(npA) && npA >= 1) state.photoAnchorTemplate = Math.floor(npA); else delete state.photoAnchorTemplate;
  }
  state.seatLayout = (layout && layout.shape === 'rectangle' && layout.sides)
    ? { shape: 'rectangle', sides: layout.sides, numbering: layout.numbering || { start: null, direction: 'cw' }, doors: newDoors, totalSeats: newTotal }
    : null;
  await setGameState(state.roomId, state);
  return { ok: true, conflicts, capacityWarning, pinned: newPinned.length };
}

export function getActiveRooms() {
  return Array.from(activeRooms.values());
}

// ── حذف الغرفة من activeRooms عند انتهاء اللعبة ──
export function markRoomAsFinished(roomId: string) {
  activeRooms.delete(roomId);
}

// ── 📨 كبح دعوات اللعب عن بُعد — على مستوى العمليّة (لا لكل اتصال) لمنع التحايل بفتح عدّة سوكِتات ──
const inviteRateWindow = new Map<number, number[]>();       // مُرسِل → طوابع الدقيقة الأخيرة (≤10/دقيقة)
const inviteDedupe = new Map<string, number>();             // "senderId:inviteeId" → آخر طابع (منع تكرار نفس الدعوة خلال دقيقة)

// ── إعادة بناء activeRooms من Redis عند بدء السيرفر ──
export async function rehydrateActiveRooms(): Promise<void> {
  try {
    const { getAllGameStates } = await import('../config/redis.js');
    const allStates = await getAllGameStates();

    for (const state of allStates) {
      // تخطي البيانات التالفة فقط — GAME_OVER تبقى لأن الليدر قد يريد بدء لعبة جديدة
      if (!state || !state.roomId) continue;

      activeRooms.set(state.roomId, {
        roomId: state.roomId,
        roomCode: state.roomCode || '',
        gameName: state.config?.gameName || 'Unknown',
        playerCount: state.players?.filter((p: any) => !p.seatHeld).length || 0,
        maxPlayers: state.config?.maxPlayers || 10,
        displayPin: state.config?.displayPin || '',
        activityId: state.activityId || undefined,
        privateEvent: (state as any).privateEvent === true,
        createdByStaffId: (state as any).createdByStaffId ?? null,
      });
    }

    // 🎨 تعويضُ المظاهر الناقصة — شبكةُ أمانٍ لا مسارٌ عاديّ.
    // بطاقةٌ بلا صورة لا يُصلحها تحديثُ الصفحة، لأنّ الفراغ محفوظٌ في Redis
    // ولا أحد يعود ليملأه. أيّ صفٍّ له حسابٌ وبلا صورة يُقرأ مرّةً هنا.
    // (بضعُ قراءاتٍ عند الإقلاع وحده؛ ولا شيء يُقرأ إن كانت المظاهر كاملة.)
    try {
      let healed = 0;
      for (const state of allStates) {
        if (!state?.roomId || !Array.isArray(state.players)) continue;
        const gaps = state.players.filter((p: any) => p.playerId && !p.avatarUrl);
        if (gaps.length === 0) continue;
        for (const p of gaps) {
          const look = await fetchAppearance(p.playerId);
          if (!look.avatarUrl && !look.rankTier && !look.cosmetics) continue;
          if (look.avatarUrl) p.avatarUrl = look.avatarUrl;
          if (look.rankTier) p.rankTier = look.rankTier;
          if (look.cosmetics) p.cosmetics = look.cosmetics;
          healed++;
        }
        const { setGameState } = await import('../config/redis.js');
        await setGameState(state.roomId, state);
      }
      if (healed > 0) console.log(`🎨 عُوّض مظهرُ ${healed} لاعباً عند الإقلاع`);
    } catch (e: any) { console.warn('⚠️ appearance backfill skipped:', e.message); }

    // ⏱️ إعادة تسليح مؤقّتات اللعبة — الحرج: مؤقّت اللعبة هو setTimeout في ذاكرة السيرفر،
    // فيضيع عند أيّ إعادة تشغيل/نشر. بدون هذا لا يُعلَن فوز المافيا عند انتهاء الوقت.
    // restoreGameTimer إمّا يُعيد التسليح بالمدة المتبقية أو يُنهي اللعبة فوراً إن مضى الوقت.
    const rehydrateIo = (global as any).io as Server | undefined;
    if (rehydrateIo) {
      for (const state of allStates) {
        if (!state?.roomId || !state.gameTimer) continue;
        if (state.phase === Phase.GAME_OVER || state.phase === Phase.LOBBY) continue;
        try {
          restoreGameTimer(rehydrateIo, state.roomId, state.gameTimer);
        } catch (e: any) {
          console.warn(`⚠️ Failed to restore game timer for ${state.roomId}:`, e?.message);
        }
      }
    }

    // ⏳ كنسُ حجوزات المقاعد المنتهية — مؤقّتاتها setTimeout في ذاكرة العملية
    //    تضيع مع كلّ نشرٍ أو إعادة تشغيل، فتبقى المقاعد محجوزةً إلى الأبد ويعدّها
    //    المحرّك مشغولةً حتّى يفكّها الليدر يدويّاً.
    for (const state of allStates) {
      if (!state?.roomId || !Array.isArray(state.players)) continue;
      const now = Date.now();
      let touched = false;
      for (const p of state.players as any[]) {
        if (!p.seatHeld || !p.heldUntil || p.heldUntil > now) continue;
        const inLobby = state.phase === Phase.LOBBY || state.phase === Phase.GAME_OVER;
        if (inLobby) {
          // انتهت المهلة والغرفة في اللوبي ⇒ يُحرَّر المقعد
          state.players = state.players.filter((x: any) => x.physicalId !== p.physicalId);
        } else {
          // لعبةٌ جارية ⇒ يُجمَّد ودورُه محفوظ (نفس سلوك المؤقّت الأصليّ)
          p.seatHeld = false;
          p.heldUntil = undefined;
          p.frozen = true;
          p.isConnected = false;
        }
        touched = true;
      }
      if (touched) {
        await setGameState(state.roomId, state);
        console.log(`⏳ Swept expired seat-holds in ${state.roomId} (phase: ${state.phase})`);
      }
    }

    // 🌙 مؤقّت خطوة الليل الآليّة يعيش في الذاكرة ولا يُعاد تسليحه هنا عمداً:
    //    إعادةُ الإرسال تمسح اختيارات اللاعبين المُرسَلة فعلاً. بدل الصمت
    //    نُعلِم الموجّه أنّ العدّاد سقط ليمرّر الخطوة يدويّاً — الأدوات موجودة.
    if (rehydrateIo) {
      for (const state of allStates) {
        if (!state?.roomId) continue;
        if (state.phase !== Phase.NIGHT) continue;
        if (!(state as any).autoNightStepDispatched) continue;
        try {
          rehydrateIo.to(state.roomId).emit('night:refresh-required', {});
          await emitTrustedOnly(rehydrateIo, state.roomId, 'leader:auto-night-timer-lost', {
            role: (state as any).autoNightStepRole || null,
            note: 'أُعيد تشغيل الخادم وسط خطوة ليل آليّة — العدّاد سقط، مرّر الخطوة يدويّاً',
          });
          console.warn(`⚠️ Auto-night timer lost on restart for ${state.roomId} — leader notified`);
        } catch {}
      }
    }

    if (activeRooms.size > 0) {
      console.log(`♻️  Rehydrated ${activeRooms.size} active room(s) from Redis`);

      // ── جلب أسماء الأنشطة من DB ──
      try {
        const { getDB } = await import('../config/db.js');
        const { inArray } = await import('drizzle-orm');
        const { activities } = await import('../schemas/admin.schema.js');
        const db = getDB();
        if (db) {
          const activityIds = Array.from(activeRooms.values())
            .filter(r => r.activityId)
            .map(r => r.activityId!);

          if (activityIds.length > 0) {
            const uniqueIds = [...new Set(activityIds)];
            const acts = await db.select({ id: activities.id, name: activities.name })
              .from(activities)
              .where(inArray(activities.id, uniqueIds));

            for (const act of acts) {
              for (const [, room] of activeRooms) {
                if (room.activityId === act.id) {
                  room.activityName = act.name;
                }
              }
            }
            console.log(`📛 Loaded activity names for ${acts.length} activity(s)`);
          }
        }
      } catch (err: any) {
        console.warn('⚠️ Failed to load activity names:', err.message);
      }

      // ── إعادة فتح Sessions المغلقة في DB إذا الغرفة لا زالت في Redis ──
      try {
        const { getDB } = await import('../config/db.js');
        const { eq, and, isNull } = await import('drizzle-orm');
        const { sessions } = await import('../schemas/game.schema.js');
        const db = getDB();
        if (db) {
          for (const state of allStates) {
            if (!state || !state.sessionId) continue;
            const [session] = await db.select({ id: sessions.id, isActive: sessions.isActive })
              .from(sessions)
              .where(and(eq(sessions.id, state.sessionId), isNull(sessions.deletedAt)))
              .limit(1);
            if (session && !session.isActive) {
              const updateData: any = { isActive: true, status: 'active' };
              // إعادة ربط activity_id من Redis إذا كان مفقوداً في DB
              if (state.activityId) {
                updateData.activityId = state.activityId;
              }
              await db.update(sessions)
                .set(updateData)
                .where(eq(sessions.id, state.sessionId));
              console.log(`♻️ Reopened closed DB session #${state.sessionId} (room still in Redis, activityId=${state.activityId || 'none'})`);
            }
          }
        }
      } catch (err: any) {
        console.warn('⚠️ Failed to reopen sessions:', err.message);
      }
    } else {
      console.log(`ℹ️  No active rooms found in Redis to rehydrate`);
    }
  } catch (err) {
    console.error('❌ Failed to rehydrate active rooms:', err);
  }
}

export async function seedDummyGame() {
  try {
    console.log('🌱 Seeding Dummy Game for quick testing from lobby.socket.ts...');
    const state = await createRoom('لعبة تجريبية (Auto Seeded)', 10, 2, '2026');
    console.log('🌱 Room created in Redis:', state.roomId);
    
    const names = ['أحمد', 'محمد', 'علي', 'خالد', 'عمر', 'سارة', 'فاطمة', 'تسنيم', 'ريم', 'نور'];
    const genders: ('MALE'|'FEMALE')[] = ['MALE', 'MALE', 'MALE', 'MALE', 'MALE', 'FEMALE', 'FEMALE', 'FEMALE', 'FEMALE', 'FEMALE'];
    
    for (let i = 0; i < 10; i++) {
      await addPlayer(state.roomId, i + 1, names[i], `070000000${i}`, null);
      await updatePlayer(state.roomId, i + 1, { gender: genders[i], dob: '1995-01-01' });
    }
    console.log('🌱 Players inserted successfully!');

    activeRooms.set(state.roomId, {
      roomId: state.roomId,
      roomCode: state.roomCode,
      gameName: state.config.gameName,
      playerCount: 10,
      maxPlayers: state.config.maxPlayers,
      displayPin: state.config.displayPin || '2026',
    });

    console.log(`✅ Dummy Game seeded successfully. RoomId: ${state.roomId}`);
    console.log(`🎮 Current Active Rooms size now: ${activeRooms.size}`);
  } catch (e) {
    console.error('❌ Failed to seed dummy game:', e);
  }
}

export function registerLobbyEvents(io: Server, socket: Socket) {

  // ── إنشاء غرفة جديدة ──────────────────────────
  socket.on('room:create', async (data: {
    gameName: string;
    maxPlayers?: number;
    maxJustifications?: number;
    displayPin?: string;
    activityId?: number;
    existingSessionId?: number;
    sessionCode?: string;
    nightMode?: 'manual' | 'auto'; // جديد: نمط الليل — افتراضي: manual
    maxPenalties?: number; // نظام عقوبات اللاعبين
    penaltyScope?: 'game' | 'room'; // مستوى العقوبات (يطابق GameConfig.penaltyScope)
    locationId?: number; // 📍 مكانٌ صريح لغرفةٍ «بدون نشاط» — بدونه (وبلا نشاط) لا تُحتسب النقاط
  }, callback) => {
    try {
      // 🔐 حساب «فعالية خاصة»: غرفته بلا فعاليّة ولا مكان ولا جلسةٍ من الإدارة — فلا رتبة
      //    ولا حجز ولا فاتورة ولا إشعار للحاجزين، ولا تمسّ لعبة الليلة بشيء.
      const privateEvent = !!socket.data.authStaff?.roomOnly;
      if (privateEvent) {
        data = { ...data, activityId: undefined, existingSessionId: undefined, sessionCode: undefined, locationId: undefined };
        if (!String(data.gameName || '').trim()) data.gameName = PRIVATE_EVENT_NAME;
      }
      const gameName = data.gameName || 'لعبة مافيا';
      // 🎱 ليلة بنجو ما بتنفتح فيها غرفة مافيا (قرار المالك 2026-12-02) — كانت الواجهة بس بتقول هيك
      if (data.activityId) {
        const { activityKind } = await import('../services/entry-gate.service.js');
        if ((await activityKind(Number(data.activityId))) === 'bingo') {
          if (typeof callback === 'function') callback({ success: false, code: 'BINGO_NIGHT', error: 'هاي الليلة بنجو: ما بتنفتح فيها غرفة مافيا' });
          return;
        }
      }
      // 🏙️ نطاق الاحتساب — يُجمَّد على الحالة عند الإنشاء ليعرضه الليدر ويستعمله الاحتساب
      const explicitLocationId = Number.isFinite(Number(data.locationId)) && Number(data.locationId) > 0 ? Number(data.locationId) : null;
      const roomScope = await (async () => {
        try {
          const { resolveSeasonForGame, describeScope } = await import('../services/season.service.js');
          const s = await resolveSeasonForGame(data.activityId, false, explicitLocationId);
          return await describeScope(s);
        } catch {
          return { seasonId: null, isRegular: false, cityId: null, locationId: explicitLocationId, counted: false, kind: 'NONE' as const, locationName: null, cityName: null, seasonName: null };
        }
      })();
      const stampScope = (st: any) => {
        st.locationId = roomScope.locationId ?? null;
        st.locationName = roomScope.locationName ?? null;
        st.cityId = roomScope.cityId ?? null;
        st.cityName = roomScope.cityName ?? null;
        st.seasonName = roomScope.seasonName ?? null;
        st.counted = !!roomScope.counted;
      };
      // 🪑 مصدر السعة الموحّد: إدخال الليدر الصريح ← قالب المقاعد ← سعة الفعالية ← 27
      // (نفس منطق REST add-room — services/capacity.service.ts). مفصول كلياً عن عدد الحجوزات.
      const resolvedCapacity = data.maxPlayers || await resolveRoomCapacity(data.activityId);
      const maxPlayers = clampCapacity(resolvedCapacity);

      // إذا فيه sessionCode من DB → نستخدمه ككود للغرفة (توحيد الأكواد)
      const overrideCode = data.existingSessionId && data.sessionCode
        ? data.sessionCode
        : undefined;

      // ── حماية: منع تكرار إنشاء الغرفة في Redis لنفس الجلسة ──
      if (overrideCode) {
        const existingState = await getRoomByCode(overrideCode);
        
        // التحقق أن الغرفة تنتمي لنفس الـ SessionId (لمنع تداخل الغرف)
        if (existingState && existingState.sessionId === data.existingSessionId) {
          console.log(`♻️ Leader re-entered existing active room ${existingState.roomId} for session ${data.existingSessionId}`);
          
          socket.join(existingState.roomId);
          if (!socket.data.authStaff) { if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح — صلاحية الليدر مطلوبة' }); return; } socket.data.role = 'leader';
          socket.data.roomId = existingState.roomId;

          // 📐 تأكد من تحميل مقاعد القالب (لرومات أُنشئت قبل هذا الإصلاح ولم يُحمَّل لها القالب بعد)
          if (existingState.activityId && (existingState as any).pinnedSeats === undefined) {
            if (await loadSeatTemplateIntoState(existingState)) await setGameState(existingState.roomId, existingState);
          }
          // 🏙️ غرفةٌ أُنشئت قبل ختم النطاق → نختمه الآن مرّةً واحدة
          if ((existingState as any).counted === undefined) {
            stampScope(existingState);
            await setGameState(existingState.roomId, existingState);
          }

          return callback({
            success: true,
            roomId: existingState.roomId,
            roomCode: existingState.roomCode,
            displayPin: existingState.config.displayPin,
            gameName: existingState.config.gameName,
            sessionId: existingState.sessionId || data.existingSessionId,
            activityId: existingState.activityId || data.activityId,
            maxPlayers: existingState.config.maxPlayers,
            locationId: (existingState as any).locationId ?? null,
            locationName: (existingState as any).locationName ?? null,
            cityId: (existingState as any).cityId ?? null,
            cityName: (existingState as any).cityName ?? null,
            seasonName: (existingState as any).seasonName ?? null,
            counted: (existingState as any).counted !== false,
          });
        } else if (existingState && existingState.sessionId !== data.existingSessionId) {
          console.log(`⚠️ Room Code Collision: Code ${overrideCode} was used by Session ${existingState.sessionId}, but requested for Session ${data.existingSessionId}. Creating new room.`);
        }
      }

      const state = await createRoom(
        gameName,
        maxPlayers,
        data.maxJustifications || 2,
        data.displayPin,
        overrideCode,
        data.maxPenalties ?? 3,
        data.penaltyScope || 'room',
      );

      // 👤 مُنشئ الغرفة (staff) — يُخزَّن على الحالة + الجلسة + المباراة للتمييز عن بقية الأدمن لاحقاً
      const creatorStaffId: number | null = socket.data.authStaff?.id || null;
      (state as any).createdByStaffId = creatorStaffId;
      (state as any).createdByStaffUsername = socket.data.authStaff?.username || null;
      if (privateEvent) (state as any).privateEvent = true;

      let sessionId: number | null = null;

      if (data.existingSessionId) {
        // ── الغرفة موجودة في DB (من واجهة الإدارة) — لا ننشئ session جديد ──
        sessionId = data.existingSessionId;
        state.sessionId = sessionId;
        state.sessionCode = state.roomCode;
        if (data.activityId) {
          state.activityId = data.activityId;
        }
        stampScope(state);
        // 📍 غرفةٌ أُنشئت من الإدارة قبل عمود المكان → نجمّد مكانها الآن إن كان فارغاً
        if (roomScope.locationId) {
          try {
            const db0 = getDB();
            if (db0) await db0.execute(sql`UPDATE sessions SET location_id = COALESCE(location_id, ${roomScope.locationId}) WHERE id = ${sessionId}`);
          } catch { /* غير حاجب */ }
        }
        // تطبيق نمط الليل لو حدده الليدر
        if (data.nightMode && (data.nightMode === 'manual' || data.nightMode === 'auto')) {
          state.config.nightMode = data.nightMode;
        }
        await setGameState(state.roomId, state);
        console.log(`🔗 Room created using existing Session #${sessionId}`);
      } else {
        // ── إنشاء Session جديد في PostgreSQL ──
        sessionId = await createSession(gameName, state.roomCode, state.config.displayPin, maxPlayers, data.activityId || undefined, creatorStaffId, false, null, roomScope.locationId ?? null);
        if (sessionId) {
          state.sessionId = sessionId;
          state.sessionCode = state.roomCode;
          if (data.activityId) {
            state.activityId = data.activityId;
          }
          stampScope(state);
          // تطبيق نمط الليل
          if (data.nightMode && (data.nightMode === 'manual' || data.nightMode === 'auto')) {
            state.config.nightMode = data.nightMode;
          }
          await setGameState(state.roomId, state);
        }
      }

      // لا يتم إنشاء لاعبين افتراضيين — الليدر يضيفهم يدوياً

      socket.join(state.roomId);
      if (!socket.data.authStaff) { if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح — صلاحية الليدر مطلوبة' }); return; } socket.data.role = 'leader';
      socket.data.roomId = state.roomId;

      // 📋 سجل: إنشاء غرفة (تسجيل صريح — المُلتقِط لا يملك roomId قبل الإنشاء)
      try {
        const { logStaffAction } = await import('../services/staff-action-log.service.js');
        logStaffAction({
          staffId: creatorStaffId, staffUsername: socket.data.authStaff?.username, staffRole: socket.data.authStaff?.role,
          source: 'socket', action: 'room:create', category: 'ROOM_LIFECYCLE', labelAr: 'إنشاء غرفة', outcome: 'success',
          activityId: data.activityId || null, roomId: state.roomId, roomCode: state.roomCode,
          details: { gameName, maxPlayers, activityId: data.activityId || null },
        });
      } catch { /* غير حاجب */ }

      // تتبع الغرفة النشطة
      activeRooms.set(state.roomId, {
        roomId: state.roomId,
        roomCode: state.roomCode,
        gameName,
        playerCount: 0,
        maxPlayers,
        displayPin: state.config.displayPin,
        activityId: data.activityId || undefined,
        locationId: roomScope.locationId ?? null,
        locationName: roomScope.locationName ?? null,
        cityId: roomScope.cityId ?? null,
        cityName: roomScope.cityName ?? null,
        seasonName: roomScope.seasonName ?? null,
        counted: !!roomScope.counted,
        privateEvent,
        createdByStaffId: creatorStaffId,
      });

      // 📐 تحميل مقاعد القالب فوراً عند إنشاء الغرفة — تظهر «المقاعد المحجوزة» في الغرفة الفارغة مباشرةً
      // (قبل هذا الإصلاح كانت تُحمَّل كسولاً عند أول توزيع مقعد، فلا تظهر لحظة دخول الليدر للغرفة الفارغة).
      if (state.activityId) {
        if (await loadSeatTemplateIntoState(state)) await setGameState(state.roomId, state);
      }

      // جلب اسم النشاط وتحديث activeRooms
      if (data.activityId) {
        import('../config/db.js').then(async ({ getDB }) => {
          const { eq } = await import('drizzle-orm');
          const { activities } = await import('../schemas/admin.schema.js');
          const db = getDB();
          if (!db) return;
          const [act] = await db.select({ name: activities.name }).from(activities).where(eq(activities.id, data.activityId!)).limit(1);
          if (act) {
            const room = activeRooms.get(state.roomId);
            if (room) { room.activityName = act.name; }
          }
        }).catch(() => {});
      }

      callback({
        success: true,
        roomId: state.roomId,
        roomCode: state.roomCode,
        displayPin: state.config.displayPin,
        gameName,
        sessionId: sessionId || undefined,
        activityId: data.activityId || undefined,
        maxPlayers: state.config.maxPlayers,
        locationId: roomScope.locationId ?? null,
        locationName: roomScope.locationName ?? null,
        cityId: roomScope.cityId ?? null,
        cityName: roomScope.cityName ?? null,
        seasonName: roomScope.seasonName ?? null,
        counted: !!roomScope.counted,
      });
      console.log(`🏠 Room created: ${state.roomId} (code: ${state.roomCode}, session: #${sessionId}, activity: ${data.activityId || 'none'}, venue: ${roomScope.locationName || '-'}, city: ${roomScope.cityName || '-'}, ${roomScope.counted ? 'RANKED' : 'UNRANKED'}) — empty, max ${state.config.maxPlayers}`);

      // ── إشعار اللاعبين الحاجزين عند وقت النشاط ──
      if (data.activityId) {
        const notifyBookedPlayers = async () => {
          try {
            const { getDB } = await import('../config/db.js');
            const { eq, and, isNotNull } = await import('drizzle-orm');
            const { bookings } = await import('../schemas/admin.schema.js');
            const db = getDB();
            if (!db) return;

            // جلب الحاجزين مع playerId
            const bookedPlayers = await db.select({
              playerId: bookings.playerId,
              name: bookings.name,
            }).from(bookings)
              .where(and(
                eq(bookings.activityId, data.activityId!),
                isNotNull(bookings.playerId),
              ));

            if (bookedPlayers.length === 0) return;

            // 🪑 مَن له مقعدٌ مثبَّت في القالب يُخبَر برقمه؛ والنصّ القديم كان يَعِد
            //    باختيار المقعد بينما الواجهة لا ترسل تفضيلاً أصلاً والخادم يوزّع.
            const pinned = new Map<number, number>();
            for (const pin of ((state as any).pinnedSeats || [])) {
              if (pin?.playerId) pinned.set(Number(pin.playerId), Number(pin.seatNumber));
            }
            const withSeat = bookedPlayers.filter(b => b.playerId && pinned.has(b.playerId!));
            const withoutSeat = bookedPlayers.filter(b => b.playerId && !pinned.has(b.playerId!));

            import('../services/fcm.service.js').then(async ({ sendPushToPlayers, sendPushToPlayer }) => {
              for (const b of withSeat) {
                await sendPushToPlayer(b.playerId!, '🎮 النشاط بدأ!',
                  `${gameName} — مقعدك رقم ${pinned.get(b.playerId!)}`,
                  'activity_started',
                  { roomCode: state.roomCode, seat: pinned.get(b.playerId!), url: `/player/join?code=${state.roomCode}` });
              }
              const ids = withoutSeat.map(b => b.playerId!);
              if (ids.length === 0) return;
              sendPushToPlayers(ids,
                '🎮 النشاط بدأ!',
                `${gameName} — ادخل ليُخصَّص لك مقعدك`,
                'activity_started',
                { roomCode: state.roomCode, url: `/player/join?code=${state.roomCode}` }
              );
            }).catch(() => {});

            console.log(`🔔 Notified ${bookedPlayers.length} booked players for room ${state.roomId} (${withSeat.length} with a pinned seat)`);
          } catch (err: any) {
            console.error('❌ Notify booked players error:', err.message);
          }
        };

        // ── إشعار فوري بمجرد فتح الليدر للغرفة ──
        // فتح الليدر للغرفة هو إشارة "ابدأوا الآن"، فنُخطر الحاجزين فوراً للدخول
        // ومعرفة أرقام مقاعدهم (يُستدعى مرّة واحدة عند الإنشاء الجديد للغرفة فقط).
        notifyBookedPlayers();
      }
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── قائمة الألعاب النشطة ──────────────────────
  socket.on('room:list-active', (data: any, callback) => {
    const rooms = getActiveRooms().filter(r => !r.privateEvent).map(r => ({   // 🔐 الخاصّة لا تُدرج
      roomId: r.roomId,
      roomCode: r.roomCode,
      gameName: r.gameName,
      playerCount: r.playerCount,
      maxPlayers: r.maxPlayers,
    }));
    callback({ success: true, rooms });
  });

  // ── التحقق من PIN شاشة العرض ──────────────────
  //
  // 🔒 هذا المعالج كان يتجاوز كل ما بُني في مصادقة الشاشة:
  //    يقارن رمزاً من أرقام قليلة **بلا أي قفل**، ثم يمنح
  //    `socket.data.role = 'display'` — وهو الحقل الذي يقرؤه `isTrusted`
  //    ليُرسل الحالة بلا تنقية — ثم يُعيد `getRoom()` **خاماً** بدور كل لاعب.
  //    مُسجَّل لكل اتصال، و`io.use` لا يرفض غير المصادَق. فكان الطريق
  //    الخلفي الذي يُفرغ حراسة مسار REST من معناها.
  //
  //    الآن: نفس العدّاد ونفس القفل ونفس الإسقاط المنقّى الذي يبنيه REST،
  //    ومقارنة ثابتة الزمن، ويُمنح توكن الشاشة كما في المسار الآخر.
  socket.on('room:verify-display-pin', async (data: { roomId: string; pin: string }, callback) => {
    const reply = typeof callback === 'function' ? callback : () => {};
    try {
      const roomId = String(data?.roomId || '');
      const attemptKey = pinAttemptKeyFromSocket(socket, roomId);
      const lock = pinLockState(attemptKey);
      if (lock.locked) {
        return reply({
          success: false,
          error: `محاولات كثيرة — أعد المحاولة بعد ${Math.ceil(lock.retryAfterSec / 60)} دقيقة`,
          retryAfter: lock.retryAfterSec,
        });
      }

      const room = activeRooms.get(roomId);
      if (!room) {
        // ⚠️ غرفة غير موجودة تُعدّ محاولة فاشلة أيضاً — وإلا صار مسحُ
        //    معرّفات الغرف مجّانياً بينما الرمز وحده محمي.
        recordPinFailure(attemptKey);
        return reply({ success: false, error: 'اللعبة غير موجودة' });
      }

      if (!pinEquals(String(room.displayPin ?? ''), String(data?.pin ?? ''))) {
        const after = recordPinFailure(attemptKey);
        return reply({
          success: false,
          error: after.locked ? 'محاولات كثيرة — الرمز مقفل مؤقتاً' : 'الرقم السري غير صحيح',
          ...(after.locked ? { retryAfter: after.retryAfterSec } : {}),
        });
      }
      clearPinFailures(attemptKey);

      socket.join(roomId);
      socket.data.role = 'display';
      socket.data.roomId = roomId;

      const state = await getRoom(roomId);
      reply({
        success: true,
        displayToken: mintDisplayToken(roomId),
        gameName: room.gameName,
        roomCode: room.roomCode,
        playerCount: room.playerCount,
        maxPlayers: room.maxPlayers,
        // 🧹 نفس حقول مسار REST بالضبط — لا حالة خام، ولا حقول لا تحتاجها الشاشة
        state: state ? projectDisplayState(state) : null,
      });
    } catch (err: any) {
      reply({ success: false, error: err.message });
    }
  });

  // ── البحث عن غرفة بالكود ──────────────────────
  socket.on('room:find-by-code', async (data: { roomCode: string }, callback) => {
    try {
      const state = await getRoomByCode(data.roomCode);
      if (!state) {
        return callback({ success: false, error: 'لم يتم العثور على لعبة بهذا الكود' });
      }

      // ── جلب requireTicket فقط (السعة لم تعد من maxCapacity — بل من القالب/الافتراضي 27) ──
      let requireTicket = false;
      if (state.activityId) {
        try {
          const { getDB } = await import('../config/db.js');
          const { activities } = await import('../schemas/admin.schema.js');
          const { eq } = await import('drizzle-orm');
          const db = getDB();
          if (db) {
            const [act] = await db.select({
              requireTicket: activities.requireTicket,
            }).from(activities).where(eq(activities.id, state.activityId)).limit(1);
            if (act) {
              requireTicket = act.requireTicket ?? false;
            }
          }
        } catch (e) { /* DB unavailable */ }
      }

      callback({
        success: true,
        roomId: state.roomId,
        roomCode: state.roomCode,
        gameName: state.config.gameName,
        playerCount: state.players.length,
        maxPlayers: state.config.maxPlayers,
        requireTicket,
      });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── انضمام لاعب — توزيع تلقائي للمقعد ──────────────────
  socket.on('room:auto-join', async (data: {
    roomId: string;
    name: string;
    phone?: string;
    playerId?: number;
    gender?: string;
    dob?: string;
    ticketNumber?: string;
    forceJoin?: boolean;
    preferredSeat?: number;
    fix?: any;                 // 📍 قراءة موقع طازجة — سياج الفعاليّة
    photoConsent?: boolean;    // 📸 جوابه على «تقبل التصوير؟» (العميل الجديد يسأل قبل كلّ دخول)
    supportsSeatChoice?: boolean;   // 🖐️ العميل يعرض حقل «رقم المقعد» — العميل القديم يُوزَّع آليّاً كما كان
    chosenSeat?: number | string;   // 🖐️ الرقم الذي كتبه اللاعب
  }, callback) => {
    try {
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'الغرفة غير موجودة' });

      // ── 🎟️ الحجز شرط الدخول (قرار المالك 2026-12-02): غرف القاعة لحاجزي فعاليّتها وحدهم ──
      // • الهويّة من حساب اللاعب (توكن المصافحة، وإلّا التوكن المرفق بالحدث) — لا من رقمٍ يرسله الجهاز.
      // • الحجز ممكن بأيّ وقت حتّى بعد بدء اللعبة، ولا استثناء: لا دخول بالرمز وحده، ولا من الليدر بلا حجز.
      // • غرفة بلا فعاليّة = غرفة تجربة لحسابات الاختبار وحدها. والجالس أصلاً (عودة بعد انقطاع) يمرّ.
      if (!(state.config as any)?.isRemote) {
        let authId: number | undefined = socket.data.authPlayer?.playerId;
        if (!authId && (data as any).playerToken) {
          const { verifyPlayerToken } = await import('../middleware/player-auth.middleware.js');
          const t: any = verifyPlayerToken(String((data as any).playerToken));
          if (t?.playerId) { authId = Number(t.playerId); (socket.data as any).authPlayer = { playerId: authId, phone: t.phone, name: t.name }; }
        }
        if (authId) data.playerId = authId;
        const seated = !!authId && (state.players.some((p: any) => Number(p.playerId) === authId) || getSpectators(state).some((sp: any) => Number(sp.playerId) === authId));
        if (!seated) {
          if (!authId) return callback({ success: false, code: 'LOGIN_REQUIRED', error: 'سجّل دخولك بحسابك عشان تدخل الغرفة' });
          // 🔐 غرفة «فعالية خاصة»: كودها هو التذكرة — بلا فعاليّة فلا حجز يُطلب (الحساب والموافقة يبقيان)
          if ((state as any).privateEvent !== true) {
            const { canEnterActivity } = await import('../services/entry-gate.service.js');
            const gate = await canEnterActivity(Number((state as any).activityId) || null, authId);
            if (!gate.ok) return callback({ success: false, code: gate.code, activityId: (state as any).activityId ?? null, error: gate.message });
          }
        }
      }

      // ── 🌐 بوّابة الانضمام للغرف البعيدة فقط (غرف القاعة لا تتأثّر إطلاقاً) ──
      // تُطبَّق على الوافدين الجدد فقط؛ العائد (موجودٌ في state.players) يمرّ. مجّانيّ أثناء الإطلاق.
      if ((state.config as any)?.isRemote) {
        const joinerPlayerId = socket.data.authPlayer?.playerId;
        // 👑 المُضيف مُوجِّهٌ لا لاعب — لا يجوز أن ينضمّ كلاعب في غرفته (يرى الأدوار كموجّه فتُكسَر النزاهة)
        if (joinerPlayerId && joinerPlayerId === (state.config as any)?.hostPlayerId) {
          return callback({ success: false, error: 'أنت مُضيف هذه الغرفة (مُوجِّه) — لا يمكنك الانضمام كلاعب', code: 'HOST_CANNOT_PLAY' });
        }
        const alreadyIn = joinerPlayerId
          ? state.players.some((p: any) => p.playerId === joinerPlayerId)
          : false;
        if (!alreadyIn) {
          if (!joinerPlayerId) {
            return callback({ success: false, error: 'يجب تسجيل الدخول للانضمام لغرفة عن بُعد' });
          }
          const { getPlayerRemoteAccess, canJoinRemote } = await import('../services/remote-access.service.js');
          const access = await getPlayerRemoteAccess(joinerPlayerId);
          if (!canJoinRemote(access)) {
            return callback({ success: false, error: 'انضمامك للغرف البعيدة يتطلّب اشتراكاً', code: 'REMOTE_SUB_REQUIRED' });
          }
        }
      }

      // 🔴 أُزيلت بوّابةُ الفيدباك (قرارُ المالك): كانت تمنع الانضمامَ لغرفةٍ
      //    جديدةٍ عند وجود استبياناتٍ معلّقة، و٢١٥ من ٢٤١ لاعباً نشطاً كانوا
      //    محجوبين بها في اللحظة نفسِها بلا مفتاحٍ يفكّها. الاستبيانُ تذكيرٌ
      //    بإشعارٍ الآن، لا حاجزٌ عند الباب.

      // ── 🪪 الاسم من الحساب لا من الجهاز ──
      // صاحب التوكن معروف ⇒ اسمه في الغرفة اسمُ حسابه. الاسم الذي يرسله الجهاز قد
      // يكون لغيره (حادثة 2026-11-06: جوّال مجدلاوي حمل اسم حازم بعد طرده، ودخل به).
      {
        const authId: number | undefined = (socket.data as any)?.authPlayer?.playerId;
        const nameDb = authId ? getDB() : null;
        if (authId && nameDb && (data.playerId == null || Number(data.playerId) === Number(authId))) {
          try {
            const { players: playersTable } = await import('../schemas/player.schema.js');
            const [row] = await nameDb.select({ name: playersTable.name }).from(playersTable).where(eq(playersTable.id, authId)).limit(1);
            const dbName = (row?.name || '').trim();
            if (dbName && dbName !== data.name) {
              if (data.name) console.log(`🪪 Join name corrected from account #${authId}: "${data.name}" → "${dbName}"`);
              data.name = dbName;
            }
          } catch (e: any) {
            console.warn('⚠️ join name lookup failed:', e.message);
          }
        }
      }

      // ── بوّابةُ السند: ميلادٌ ← وليُّ أمرٍ ← موافقة ──
      //
      // 🔴 الهويّةُ من **التوكن** لا من جسم العميل: `data.playerId` يرسله
      //    العميلُ فيمكن تزويرُه، و`socket.data.authPlayer` يضعه الخادمُ عند
      //    المصادقة (index.ts:128). بوّابةٌ تثق بجسم العميل ليست بوّابة.
      const joinerId = (socket.data as any)?.authPlayer?.playerId;
      if (joinerId && !state.players.some((p: any) => p.playerId === joinerId)) {
        try {
          const { consentStatus } = await import('../services/consent.service.js');
          const st = await consentStatus(joinerId);
          if (st.required) {
            return callback({
              success: false,
              code: 'CONSENT_REQUIRED',
              error: st.needsDob
                ? 'أكمِل تاريخَ ميلادك للمتابعة'
                : st.needsGuardian
                  ? 'يلزم تسجيلُ وليّ أمرٍ للمتابعة'
                  // النسخ الأقدم من التطبيق (≤ 0.4.25) لا تعرض البوّابة لمن سجّل بعد الإقلاع — الجملة الثانية مخرجُه
                  : 'يلزم قبولُ الشروط وسياسة الخصوصيّة للمتابعة. إن لم تظهر صفحة الموافقة أغلِق التطبيق وافتحه من جديد.',
              needsDob: st.needsDob, needsGuardian: st.needsGuardian,
            });
          }
        } catch (e: any) {
          // لا حجبَ عند عطلٍ تقنيّ — سندٌ قانونيٌّ لا قفلُ أمان.
          console.warn('⚠️ consent gate (join) error:', e.message);
        }
      }

      // ── 📍 بوّابة سياج الفعاليّة ──
      // تُطبّق على **الوافد الجديد وحده**. من هو في state.players أصلاً يمرّ —
      // ومسار العودة (room:rejoin-player) غير محروسٍ أصلاً ويجب ألّا يُحرَس:
      // لاعبٌ سقط اتّصاله وسط اللعبة لا يُطالَب بقراءة GPS ليعود إلى مقعده.
      {
        const joinerId = data.playerId || socket.data.authPlayer?.playerId;
        const alreadySeated = joinerId
          ? state.players.some((p: any) => p.playerId === joinerId)
          : false;
        if (joinerId && !alreadySeated) {
          const { gateCheck } = await import('../services/geofence.service.js');
          const g = await gateCheck({
            playerId: joinerId,
            activityId: (state as any).activityId,
            fix: data.fix,
            gate: 'join',
            isRemote: !!(state.config as any)?.isRemote,
          });
          if (!g.ok) {
            return callback({
              success: false, error: g.message, code: g.reason,
              distanceM: g.distanceM, radiusM: g.radiusM,
            });
          }
        }
      }

      // ══ 📸 زاوية بلا تصوير: جوابه الآن أو المحفوظ، والقاصر وغير المجيب بلا تصوير ══
      // الهويّة من التوكن وحده (كبوّابة السند): جوابٌ في جسمٍ مزوَّر لا يكتب على حساب غيره.
      const zoneCtx = await (await import('../services/photo-zone.service.js')).zoneCtxFor(state).catch(() => null);
      let joinNoPhoto = false;
      if (zoneCtx) {
        const pz = await import('../services/photo-zone.service.js');
        const authId: number | undefined = (socket.data as any)?.authPlayer?.playerId;
        const stored = await pz.readPhotoConsent(authId);
        const answer = typeof data.photoConsent === 'boolean' ? data.photoConsent : stored.consent;
        // القاصر لا يُكتب على حسابه «يقبل» — التصوير بموافقة وليّه عبر الليدر (القرار ٧)
        if (authId && typeof data.photoConsent === 'boolean' && !(stored.isMinor && data.photoConsent)) {
          try { await pz.recordPhotoConsent(authId, data.photoConsent, 'join', { roomId: data.roomId }); } catch (e: any) { console.warn('⚠️ photo consent save:', e.message); }
        }
        joinNoPhoto = pz.effectiveNoPhoto({ consent: answer, isMinor: stored.isMinor });
      }
      /** العائد لمقعده: إن أجاب الآن بغير ما في الغرفة يُحدَّث العلم ويُنبَّه الليدر (لا نقل) */
      const syncReturnNoPhoto = async (pl: any): Promise<boolean> => {
        if (!zoneCtx || !pl || typeof data.photoConsent !== 'boolean') return false;
        if ((pl.noPhoto === true) === joinNoPhoto) return false;
        pl.noPhoto = joinNoPhoto;
        void notifyPhotoZone(state.roomId, state, joinNoPhoto ? 'changed' : 'changed-ok', pl.physicalId, pl.name);
        return true;
      };

      // ══ بوّابة «اللعبة بدأت»: عودةٌ لمقعده، أو دخولٌ متفرّجاً (لا رفض) ══
      const isGameStarted = state.phase !== 'LOBBY' && state.phase !== 'ROLE_GENERATION';
      // 👁️ يُضبط للوافد الجديد أثناء لعبةٍ جارية: يكمل كلّ البوّابات (التذكرة،
      //    الحجز، الغرفة الأخرى، القالب) ثمّ يتفرّع عند التخصيص إلى مقعدٍ محجوز.
      let joinAsSpectator = false;

      if (isGameStarted) {
        // ── فحص: هل هذا لاعب كان في اللعبة ويحاول العودة؟ ──
        // 🔐 الهويّة من التوكن أوّلاً: كانت المطابقة على data.playerId/data.phone
        //    القادمَين من العميل، فأيّ جهازٍ يعرف هاتف غائبٍ يسترجع مقعده ودوره.
        //    والتطبيع كان بإضافة 0 فقط، فرقمٌ بصيغة 962… يُرفض كوافدٍ جديد.
        const claim = resolveSeatClaim(state, socket, { playerId: data.playerId, phone: data.phone, playerToken: (data as any).playerToken });
        if (claim.error) {
          return callback({ success: false, code: claim.error, error: SEAT_CLAIM_ERRORS[claim.error] });
        }
        const existingPlayer = claim.player;

        if (existingPlayer) {
          // ── فك التجميد والحجز عند العودة ──
          let stateChanged = false;
          if (existingPlayer.frozen) {
            existingPlayer.frozen = false;
            existingPlayer.isConnected = true;
            stateChanged = true;
          }
          if (existingPlayer.seatHeld) {
            existingPlayer.seatHeld = false;
            existingPlayer.heldUntil = undefined;
            existingPlayer.isConnected = true;
            stateChanged = true;
          }
          if (await syncReturnNoPhoto(existingPlayer)) stateChanged = true;
          if (stateChanged) {
            await setGameState(data.roomId, state);
            await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
          }

          socket.join(data.roomId);
          socket.data.role = 'player';
          socket.data.roomId = data.roomId;
          socket.data.physicalId = existingPlayer.physicalId;

          console.log(`🛡️ Redirected existing player ${data.name} to seat #${existingPlayer.physicalId} during active game (phase: ${state.phase}, role: ${existingPlayer.role})`);
          return callback({
            success: true,
            assignedSeat: existingPlayer.physicalId,
            gameName: state.config.gameName,
            constraintViolation: false,
            restoredSeat: true,
            isRemote: !!state.config?.isRemote,
          });
        }

        // ── وافدٌ جديد أثناء لعبةٍ جارية → متفرّج بمقعدٍ محجوز، لا رفض ──
        // كان يُردّ بنصٍّ ثابت بلا رمز: الليدر لا يُخطَر، والتذكرة لا تُستهلك،
        // وفي تطبيق فلاتر لا تظهر الرسالة أصلاً (سبينر أبديّ). يكمل الآن بقيّة
        // البوّابات ثمّ يجلس **داخل الحلقة** في الذيل والأبعد عن الأحياء.
        // 🔒 عودةٌ لمتفرّجٍ سبق تسجيله: يُعاد لمقعده نفسه بلا تكرار.
        const already = findSpectator(state, { playerId: socket.data.authPlayer?.playerId ?? data.playerId, phone: data.phone });
        if (already) {
          socket.join(spectatorRoom(data.roomId));
          socket.data.role = 'spectator';
          socket.data.roomId = data.roomId;
          socket.data.physicalId = already.physicalId;
          console.log(`👁️ Spectator ${already.name} reconnected to seat #${already.physicalId} (${state.phase})`);
          return callback({
            success: true,
            spectator: true,
            code: 'GAME_IN_PROGRESS',
            assignedSeat: already.physicalId,
            gameName: state.config.gameName,
            phase: state.phase,
            round: state.round,
            restoredSeat: true,
            isRemote: !!state.config?.isRemote,
          });
        }
        joinAsSpectator = true;
        console.log(`👁️ Late arrival ${data.name} → spectator path (phase: ${state.phase})`);
      }

      // ── 1. جلب constraints + requireTicket من DB (السعة تُحسم لاحقاً من القالب/الافتراضي) ──
      let constraints: SeatConstraints | null = null;
      let requireTicket = false;
      let manualSeatMode = false;   // 🖐️ activities.manual_seat_selection
      if (state.activityId) {
        try {
          const { getDB } = await import('../config/db.js');
          const { activities, tickets: globalTickets } = await import('../schemas/admin.schema.js');
          const { eq, and } = await import('drizzle-orm');
          const db = getDB();
          if (db) {
            const [act] = await db.select({
              requireTicket: activities.requireTicket,
              seatConstraints: activities.seatConstraints,
              basePrice: activities.basePrice,
              manualSeatSelection: activities.manualSeatSelection,
            }).from(activities).where(eq(activities.id, state.activityId)).limit(1);

            if (act) {
              requireTicket = act.requireTicket ?? false;
              manualSeatMode = act.manualSeatSelection === true;
              constraints = act.seatConstraints as SeatConstraints | null;
              // ملاحظة: السعة لا تُحسم من maxCapacity — بل من قالب المقاعد (totalSeats) إن وُجد،
              // وإلا تبقى السعة الحالية (افتراضي 27 عند الإنشاء، أو ما عدّله الليدر). مفصولة عن الحجز.

              // ── دمج الأزواج الممنوعة العالمية من جدول blocked_pairs ──
              try {
                const { sql } = await import('drizzle-orm');
                const bpRows = await db.execute(sql`SELECT * FROM blocked_pairs`);
                const globalPairs: any[] = (bpRows as any).rows || bpRows || [];
                if (globalPairs.length > 0) {
                  if (!constraints) constraints = { genderSeparation: false, noAdjacentPairs: [] };
                  if (!constraints.noAdjacentPairs) constraints.noAdjacentPairs = [];
                  for (const gp of globalPairs) {
                    constraints.noAdjacentPairs.push({
                      player1Phone: gp.player1_phone,
                      player1Name: gp.player1_name,
                      player2Phone: gp.player2_phone,
                      player2Name: gp.player2_name,
                      minDistance: gp.min_distance ?? null, // مسافةٌ خاصّة بالزوج إن ضُبطت
                    });
                  }
                  // تأكيد تفعيل المحرك
                  if (!constraints.engineEnabled && constraints.noAdjacentPairs.length > 0) {
                    constraints.engineEnabled = true;
                    if (!constraints.constraints) constraints.constraints = [];
                    const hasNAP = constraints.constraints.some((c: any) => c.type === 'NO_ADJACENT_PAIRS');
                    if (!hasNAP) {
                      constraints.constraints.push({
                        type: 'NO_ADJACENT_PAIRS',
                        enabled: true,
                        priority: 1,
                        params: { pairs: constraints.noAdjacentPairs },
                      });
                    }
                  }
                }
              } catch (bpErr: any) {
                console.warn('⚠️ Failed to load global blocked pairs:', bpErr.message);
              }
            }

            // ── 2. فحص الحساب المجاني ──
            let isFreeAccount = false;
            if (data.playerId || data.phone) {
              try {
                const { players: playersTable } = await import('../schemas/player.schema.js');
                const normalizedLookup = data.phone?.startsWith('0') ? data.phone : (data.phone ? '0' + data.phone : '');
                const playerConditions: any[] = [];
                if (data.playerId) playerConditions.push(eq(playersTable.id, data.playerId));
                if (normalizedLookup) playerConditions.push(eq(playersTable.phone, normalizedLookup));
                
                if (playerConditions.length > 0) {
                  const { or: orOp } = await import('drizzle-orm');
                  const [playerRow] = await db.select({ isFreeAccount: playersTable.isFreeAccount })
                    .from(playersTable)
                    .where(orOp(...playerConditions))
                    .limit(1);
                  if (playerRow?.isFreeAccount) {
                    isFreeAccount = true;
                    console.log(`🏷️ Free account detected: ${data.name} — skipping ticket requirement`);
                  }
                }
              } catch (e: any) {
                console.warn('⚠️ Free account check failed:', e.message);
              }
            }

            // ── 3. إذا حساب مجاني → تخطي التذكرة + تعليم الحجز كمجاني ──
            if (isFreeAccount) {
              try {
                const { bookings } = await import('../schemas/admin.schema.js');
                const { or: orOp } = await import('drizzle-orm');
                const normalizedPhone = data.phone?.startsWith('0') ? data.phone : (data.phone ? '0' + data.phone : '');
                const bookingConditions: any[] = [];
                if (normalizedPhone) bookingConditions.push(eq(bookings.phone, normalizedPhone));
                if (data.playerId) bookingConditions.push(eq(bookings.playerId, data.playerId));

                if (bookingConditions.length > 0) {
                  const [existingBooking] = await db.select({ id: bookings.id })
                    .from(bookings)
                    .where(and(
                      eq(bookings.activityId, state.activityId!),
                      orOp(...bookingConditions),
                    ))
                    .limit(1);

                  if (existingBooking) {
                    await db.update(bookings)
                      .set({ isFree: true, isPaid: false, paidAmount: '0' } as any)
                      .where(eq(bookings.id, existingBooking.id));
                    console.log(`🏷️ Booking #${existingBooking.id} marked as FREE for ${data.name}`);
                  }
                }
              } catch (e: any) {
                console.warn('⚠️ Free booking update failed:', e.message);
              }
            }

            // ── 4. التحقق من التذكرة (فقط إذا ليس حساب مجاني) ──
            if (requireTicket && !isFreeAccount) {
              // ── 4أ. فحص: هل اللاعب استخدم تذكرة مسبقاً لنفس النشاط؟ ──
              let alreadyHasTicket = false;
              if (data.playerId || data.phone) {
                const { or } = await import('drizzle-orm');
                const conditions: any[] = [];
                if (data.playerId) conditions.push(eq(globalTickets.usedByPlayerId, data.playerId));
                if (data.phone) {
                  const normalizedPhone = data.phone.startsWith('0') ? data.phone : '0' + data.phone;
                  conditions.push(eq(globalTickets.usedByPhone, normalizedPhone));
                }
                const existingTickets = await db.select({ id: globalTickets.id })
                  .from(globalTickets)
                  .where(and(
                    eq(globalTickets.isUsed, true),
                    eq(globalTickets.usedInActivityId, state.activityId!),
                    or(...conditions),
                  ))
                  .limit(1);
                if (existingTickets.length > 0) {
                  alreadyHasTicket = true;
                  console.log(`🎫 Player ${data.name} already has a ticket for activity #${state.activityId} — skipping ticket check`);
                }
              }

              // ── 4ب. إذا ما عنده تذكرة مسبقة → يطلب رقم تذكرة جديد ──
              if (!alreadyHasTicket) {
                if (!data.ticketNumber || !data.ticketNumber.trim()) {
                  return callback({ success: false, error: 'يرجى إدخال رقم التذكرة' });
                }
                const [ticket] = await db.select()
                  .from(globalTickets)
                  .where(eq(globalTickets.ticketNumber, data.ticketNumber.trim()))
                  .limit(1);

                if (!ticket) {
                  return callback({ success: false, error: 'رقم التذكرة غير صالح' });
                }
                if (ticket.isUsed) {
                  return callback({ success: false, error: 'هذه التذكرة مستخدمة مسبقاً — يرجى إدخال رقم تذكرة فعّال' });
                }

                // ── 4ج. فحص تطابق سعر التذكرة مع العرض/السعر المتوقع ──
                const ticketPrice = parseFloat(ticket.price || '0');
                let expectedPrice = parseFloat(act.basePrice || '0');
                let selectedOfferName = '';

                // البحث عن حجز اللاعب لمعرفة العرض المختار
                try {
                  const { bookings } = await import('../schemas/admin.schema.js');
                  const { locations } = await import('../schemas/admin.schema.js');
                  const { or: orOp } = await import('drizzle-orm');
                  const normalizedPhone = data.phone?.startsWith('0') ? data.phone : (data.phone ? '0' + data.phone : '');
                  const bConditions: any[] = [];
                  if (normalizedPhone) bConditions.push(eq(bookings.phone, normalizedPhone));
                  if (data.playerId) bConditions.push(eq(bookings.playerId, data.playerId));

                  if (bConditions.length > 0) {
                    const [playerBooking] = await db.select({
                      id: bookings.id,
                      offerItems: bookings.offerItems,
                    })
                      .from(bookings)
                      .where(and(
                        eq(bookings.activityId, state.activityId!),
                        orOp(...bConditions),
                      ))
                      .limit(1);

                    // 💸 سعرُ حجزه المقفول (سعر الدون المبكّر) إن وُجد — وإلّا سعر الفعاليّة
                    if (playerBooking?.id) {
                      try { const { entryPriceForBooking } = await import('../services/early-price.service.js'); const ep = await entryPriceForBooking(playerBooking.id); if (ep != null) expectedPrice = ep; } catch { /* سعر الفعاليّة */ }
                    }
                    if (playerBooking?.offerItems && (playerBooking.offerItems as any[]).length > 0) {
                      // اللاعب اختار عرض → نجلب سعره
                      const [actFull] = await db.select({
                        locationId: activities.locationId,
                        enabledOfferIds: activities.enabledOfferIds,
                      }).from(activities).where(eq(activities.id, state.activityId!)).limit(1);

                      if (actFull?.locationId) {
                        const [loc] = await db.select({ offers: locations.offers })
                          .from(locations).where(eq(locations.id, actFull.locationId)).limit(1);

                        const allOffers: any[] = Array.isArray(loc?.offers) ? loc.offers : [];
                        const selectedOfferId = (playerBooking.offerItems as any[])[0];
                        const selectedOffer = allOffers[selectedOfferId];
                        if (selectedOffer) {
                          expectedPrice = parseFloat(selectedOffer.price || '0');
                          selectedOfferName = selectedOffer.name || '';
                        }
                      }
                    }
                  }
                } catch (e: any) {
                  console.warn('⚠️ Offer price lookup failed:', e.message);
                }

                // ── 4د. مقارنة الأسعار — إذا غير مطابق → منع الدخول ──
                if (expectedPrice > 0 && ticketPrice < expectedPrice) {
                  return callback({
                    success: false,
                    error: `سعر التذكرة (${ticketPrice}) غير مطابق للعرض المطلوب (${expectedPrice})${selectedOfferName ? ' — ' + selectedOfferName : ''}. استخدم تذكرة أخرى أو اختر عرضاً مناسباً.`,
                    priceMismatch: true,
                    ticketPrice,
                    expectedPrice,
                    selectedOfferName,
                  });
                }

                // تعليم التذكرة كمستخدمة مع ربطها بالنشاط
                await db.update(globalTickets)
                  .set({
                    isUsed: true,
                    usedByPhone: data.phone || null,
                    usedByName: data.name || null,
                    usedByPlayerId: data.playerId || null,
                    usedInActivityId: state.activityId,
                    usedAt: new Date(),
                  } as any)
                  .where(eq(globalTickets.id, ticket.id));

                console.log(`🎫 Global Ticket ${data.ticketNumber} validated & used by ${data.name} in activity #${state.activityId}`);

                // ── 4هـ. ربط التذكرة بالدفع التلقائي في الحجز ──
                try {
                  const { bookings } = await import('../schemas/admin.schema.js');
                  const { or: orOp } = await import('drizzle-orm');
                  const normalizedPhone = data.phone?.startsWith('0') ? data.phone : (data.phone ? '0' + data.phone : '');
                  const bConditions: any[] = [];
                  if (normalizedPhone) bConditions.push(eq(bookings.phone, normalizedPhone));
                  if (data.playerId) bConditions.push(eq(bookings.playerId, data.playerId));

                  if (bConditions.length > 0) {
                    const [playerBooking] = await db.select({ id: bookings.id })
                      .from(bookings)
                      .where(and(
                        eq(bookings.activityId, state.activityId!),
                        orOp(...bConditions),
                      ))
                      .limit(1);

                    if (playerBooking) {
                      await db.update(bookings)
                        .set({
                          isPaid: true,
                          paidAmount: String(ticketPrice),
                          receivedBy: ticket.sellerName || 'بائع التذكرة',
                          ticketNumber: ticket.ticketNumber,
                          isFree: false,
                        } as any)
                        .where(eq(bookings.id, playerBooking.id));

                      console.log(`💰 Booking #${playerBooking.id} auto-paid: ${ticketPrice} via ticket ${ticket.ticketNumber} (seller: ${ticket.sellerName})`);
                    }
                  }
                } catch (e: any) {
                  console.warn('⚠️ Auto-payment update failed:', e.message);
                }
              }
            }
          }
        } catch (e: any) {
          console.error('⚠️ Failed to fetch activity data:', e.message);
        }
      }

      // ── 3. حماية: فحص هل اللاعب في غرفة أخرى *نشطة فعلاً* ──
      // نتجاهل الغرف المنتهية/المغلقة/القديمة (التي تبقى في Redis بمهلة 24 ساعة) حتى لا يعلق اللاعب.
      // أي حالة (حيّ أو مُقصى) قابلة للحلّ: تأكيد ثم إزالة تلقائية من الغرفة القديمة (forceJoin).
      if (data.playerId) {
        const { getAllGameStates } = await import('../config/redis.js');
        const allStates = await getAllGameStates();
        for (const otherState of allStates) {
          if (!otherState || otherState.roomId === data.roomId) continue;
          const existing = otherState.players?.find((p: any) => p.playerId === data.playerId);
          if (!existing) continue;

          // غرفة منتهية أو غير حيّة (ليست في activeRooms) → تجاهلها تماماً (لا تحجب الدخول)
          const isLive = otherState.phase !== 'GAME_OVER' && activeRooms.has(otherState.roomId);
          if (!isLive) continue;

          // غرفة نشطة فعلاً → تأكيد ثم إزالة (سواء كان حيّاً أو مُقصى)
          if (!data.forceJoin) {
            return callback({
              success: false,
              requiresConfirmation: true,
              error: existing.isAlive
                ? 'أنت متواجد بالفعل في غرفة أخرى نشطة، هل تريد مغادرتها والانضمام إلى هذه الغرفة؟'
                : 'أنت في غرفة أخرى نشطة (كلاعب مُقصى)، هل تريد مغادرتها والانضمام إلى هذه الغرفة؟',
            });
          }
          // forceJoin → إزالة اللاعب من الغرفة السابقة
          const oldState = await getGameState(otherState.roomId);
          if (oldState) {
            const pIndex = oldState.players.findIndex((p: any) => p.playerId === data.playerId);
            if (pIndex !== -1) {
              oldState.players.splice(pIndex, 1);
              await setGameState(otherState.roomId, oldState);
              await emitStateSanitized(io, otherState.roomId, 'game:state-sync', oldState);
              const oldRoom = activeRooms.get(otherState.roomId);
              if (oldRoom) oldRoom.playerCount = presentPlayers(oldState).length;
              console.log(`🚪 Auto-removed Player #${existing.physicalId} from room ${otherState.roomId}`);
            }
          }
        }
      }


      // ═══ 4. فحص المقعد المحجوز (Seat Hold) ═══
      const normalizedJoinPhone = data.phone?.startsWith('0') ? data.phone : (data.phone ? '0' + data.phone : '');
      const heldPlayer = state.players.find((p: any) =>
        p.seatHeld === true && (
          (data.playerId && p.playerId === data.playerId) ||
          (normalizedJoinPhone && p.phone === normalizedJoinPhone)
        )
      );

      if (heldPlayer) {
        // ── اللاعب عنده مقعد محجوز → إعادته لنفس المقعد ──
        heldPlayer.seatHeld = false;
        heldPlayer.heldUntil = undefined;
        heldPlayer.isConnected = true;
        heldPlayer.name = data.name || heldPlayer.name;
        await syncReturnNoPhoto(heldPlayer);
        await setGameState(data.roomId, state);

        socket.join(data.roomId);
        socket.data.role = 'player';
        socket.data.roomId = data.roomId;
        socket.data.physicalId = heldPlayer.physicalId;

        // تحديث العداد
        const room = activeRooms.get(data.roomId);
        if (room) {
          room.playerCount = presentPlayers(state).length;
        }

        await emitStateSanitized(io, data.roomId, 'game:state-sync', state);

        console.log(`♻️ Player ${data.name} returned to held seat #${heldPlayer.physicalId} in room ${data.roomId}`);
        // 🪑 طيُّ مجموعة المتابعة: دخل الغرفة ⟵ انتهت مهمّة «الرقم المجهول»،
        //    فأصدقاؤه صاروا لاعبين مستقلّين يعدّهم حجزُ كلٍّ منهم. (reservation-collapse.service)
        //    fire-and-forget: تصحيحُ عدٍّ لا بوّابةُ دخول — لا يُفشل الانضمام أبداً.
        void import('../services/reservation-collapse.service.js')
          .then(m => m.collapseGroupOnRoomJoin(
            (socket.data as any)?.authPlayer?.playerId ?? data.playerId ?? null,
            (state as any)?.activityId ?? null,
            data.phone ?? null,
          ))
          .catch(() => { /* تكميليّ */ });

        return callback({
          success: true,
          assignedSeat: heldPlayer.physicalId,
          gameName: state.config.gameName,
          constraintViolation: false,
          restoredSeat: true,
        });
      }

      // ══ 🖐️ اختيار المقعد اليدويّ: اللاعب يكتب الرقم والخادم يتحقّق أنّه متاح ══
      // بعد كلّ البوّابات وبعد العودة لمقعدٍ محجوز — من حُفظ له مقعده (نقله الليدر) لا يُسأل.
      // المثبَّت له مقعدٌ من الطاقم يجلس فيه بلا سؤال. بلا قيودٍ ولا محرّك: الاختيار للّاعب.
      // العميل القديم (بلا supportsSeatChoice) يُوزَّع آليّاً كما كان — كي لا يعلق على شاشةٍ لا يفهمها.
      const seatChoiceFail = (r: { code: string; error: string; maxPlayers: number; freeSeats: number[] }) => callback({
        success: false, code: r.code, error: r.error,
        seatChoice: { maxPlayers: r.maxPlayers, freeSeats: r.freeSeats },
      });
      const seatJoiner = { playerId: data.playerId ?? socket.data.authPlayer?.playerId ?? null, phone: data.phone ?? null, name: data.name };

      // ══ 🔒 إغلاق المقاعد: هل للداخل كرسيّ مفتوح؟ (قبل اختيار أيّ مقعد) ══
      // تحت قفل الغرفة: داخلان في اللحظة نفسها لا يفتحان دفعتين. القاعدة «وحدها» تفتح الدفعة
      // التالية هنا؛ وإلّا ينتظر الداخل على شاشته ويُنبَّه الليدر، ويعيد طلبه حين يُفتح كرسيّ.
      // المتفرّج المتأخّر لا يمرّ من هنا: مقاعد الدفعات مفضَّلةٌ له (spectatorSeatPrefs).
      if (!joinAsSpectator && SeatLocks.readLocks(state)) {
        const { withRoomLock } = await import('../game/state.js');
        const gate = await withRoomLock(data.roomId, async () => {
          const cur: any = await getRoom(data.roomId);
          if (!cur) return null;
          const g = SeatLocks.gateForJoiner(cur, seatJoiner, Date.now());
          if (g.changed) await setGameState(data.roomId, cur);
          return { ...g, locks: cur.seatLocks, cap: Number(cur.config?.maxPlayers) || state.config.maxPlayers };
        });
        if (gate) {
          (state as any).seatLocks = gate.locks;   // اللقطة المحلّيّة تتبع ما فُتح تحت القفل
          if (gate.changed) {
            await emitSeatLocks(io, data.roomId, gate.locks,
              gate.opened.length ? { type: 'opened', chairs: gate.opened, by: 'auto' }
                : gate.wait ? { type: 'waiting', name: data.name } : null);
          }
          if (gate.opened.length) pokeSeatWaiters(io, data.roomId);
          if (gate.wait) {
            socket.join(seatWaitRoom(data.roomId));
            // العميل القديم يفهم ROOM_FULL (اختيار يدويّ) أو يعرض نصّ الخطأ (توزيع آليّ) ويعيد بيده؛
            // الجديد يقرأ seatWait فينتظر ويعيد الطلب وحده.
            return callback({
              success: false,
              code: manualSeatMode && data.supportsSeatChoice === true ? 'ROOM_FULL' : 'SEAT_WAIT',
              seatWait: true,
              error: 'لا مقعد مفتوح الآن — انتظر لحظة، يفتح المنظّم مقاعد جديدة',
              seatChoice: { maxPlayers: gate.cap, freeSeats: [], wait: true },
            });
          }
        }
      }

      let manualSeat: number | null = null;
      let manualSeatVia: 'choice' | 'pin' | null = null;
      if (manualSeatMode && data.supportsSeatChoice === true) {
        // حالةٌ طازجة: بين أوّل القراءة وهنا استعلاماتُ البوّابات، وقد جلس غيره أو ثُبّت مقعد
        const seatState = (await getRoom(data.roomId)) || state;
        const r = resolveManualSeat(seatState, seatJoiner, data.chosenSeat);
        if (!isSeatFail(r)) {
          manualSeat = r.seat;
          manualSeatVia = r.via;
        } else if (!(r.code === 'ROOM_FULL' && joinAsSpectator)) {
          // (المتفرّج في قاعةٍ ممتلئة ينتظر بلا رقم كما في التوزيع الآليّ)
          return seatChoiceFail(r);
        }
      }

      // ── 5. تخصيص مقعد جديد (لا يوجد مقعد محجوز) ──
      // جلب بيانات اللاعبين الموسّعة للمحرك الذكي
      let penaltyNeighborHistory: Map<string, number> | undefined;
      let enrichedPlayers: any[] = [];
      // مرفوعان إلى هنا لأنّ إعادةَ الاختيار عند تصادُم المقاعد (أسفل) تحتاجهما
      let newPlayerEnriched: any = null;
      let affinityPairs: Map<string, number> | undefined;
      // 🤝 الأصحاب لا يتلاصقون (مفتاح seat_companions لكلّ مكان) — مرفوعٌ لأنّ إعادة الاختيار تحتاجه
      let companionsCtx: any = undefined;
      let seatPath = 'legacy';
      const db = getDB();

      // استرجاع activityId من قاعدة البيانات كـ fallback إذا كان مفقوداً في Redis
      let activityId = state.activityId;
      if (!activityId && state.sessionId && db) {
        try {
          const [sessRow] = await db.execute(sql`
            SELECT activity_id FROM sessions WHERE id = ${state.sessionId} LIMIT 1
          `).then((r: any) => (r.rows || r || []));
          if (sessRow?.activity_id) {
            activityId = Number(sessRow.activity_id);
            state.activityId = activityId;
            await setGameState(state.roomId, state);
            console.log(`♻️ Recovered missing activityId #${activityId} for room ${state.roomId} from DB session #${state.sessionId}`);
          }
        } catch (e: any) {
          console.warn('⚠️ Failed to recover activityId from database session:', e.message);
        }
      }

      // ── بيانات القالب من لقطة الغرفة (snapshot) — لا نُعيد قراءتها من DB هنا ──
      // كي لا نطمس الحجوزات/تعديلات الليدر عند كل انضمام (كان هذا يسبب: مسح الحجوزات عند حذف
      // القالب، وتعارضات عند تعديله). التحديث من القالب المُعدّل يتم صراحةً عبر room:resync-template.
      if ((state as any).pinnedSeats === undefined && activityId && db) {
        // تحميل أوّلي لمرّة واحدة إن لم تُحمَّل اللقطة بعد (غرف قديمة/حالات حافّة)
        try { if (await loadSeatTemplateIntoState(state)) await setGameState(state.roomId, state); } catch {}
      }
      const pinnedSeatsFromTemplate: any[] = (state as any).pinnedSeats || [];
      const reservedTailFromTemplate: number = (state as any).reservedTailSeats || 0;
      const doorSeatsFromTemplate: number[] = (state as any).doorSeats || [];
      const hasTemplate = (state as any).pinnedSeats !== undefined;

      // ── إدراج قيد «تجنّب الأبواب» تلقائياً عند وجود أبواب (من اللقطة) ──
      if (doorSeatsFromTemplate.length > 0) {
        if (!constraints) constraints = { genderSeparation: false, noAdjacentPairs: [] } as any;
        (constraints as any).engineEnabled = true;
        if (!(constraints as any).constraints) (constraints as any).constraints = [];
        const hasDoor = (constraints as any).constraints.some((c: any) => c.type === 'DOOR_PROXIMITY_AVOIDANCE');
        if (!hasDoor) {
          (constraints as any).constraints.push({ type: 'DOOR_PROXIMITY_AVOIDANCE', enabled: true, priority: 5, params: {} });
        }
      }

      // التحقق من تفعيل المحرك الذكي (أو وجود قالب مقاعد نشط للفعالية)
      // 📸 الزاوية تحتاج المحرّك ولو بلا قالبٍ ولا قيود (الوضع القديم عشوائيّ لا يجمع أحداً)
      // 🤝 الأصحاب يحتاجون المحرّك ولو بلا قالبٍ ولا قيود (والاختيار اليدويّ خارجهم)
      const compOn = manualSeat === null && await companionsActiveFor(state);
      const engineEnabled = (constraints && (constraints as any).engineEnabled) || hasTemplate || !!zoneCtx || compOn;

      // 🔒 ما أغلقه الليدر: للّاعب كلّه مستبعد؛ وللمتفرّج المتأخّر الدائم وحده، ومقاعد
      //    الدفعات غير المفتوحة مفضَّلةٌ له (كما كانت «المقاعد المؤخّرة»).
      const lockPrefs: { closed: number[]; bonus?: Record<number, number> } = joinAsSpectator
        ? SeatLocks.spectatorSeatPrefs(state)
        : { closed: SeatLocks.closedChairs(state) };

      if (manualSeat !== null) {
        // 🖐️ المقعد الذي اختاره (أو ثبّته الطاقم) — لا محرّك ولا إثراء
        seatPath = manualSeatVia === 'pin' ? 'manual-pin' : 'manual';
        var assignedSeat = manualSeat;
        var constraintViolation = false;
        var seatViolations: string[] = [];
      } else if (engineEnabled) {
        // ── 🚀 إثراء دفعي لبيانات اللاعبين الحاليين ──
        // كان استعلامَين لكل لاعب جالس (N+1: انضمام واحد = 30-50+ استعلاماً وثوانٍ انتظار)
        // → الآن استعلامان إجمالاً مهما كان عدد الجالسين.
        const { players: playersTable } = await import('../schemas/player.schema.js');
        const seatedIds = state.players.map(p => p.playerId).filter((x): x is number => typeof x === 'number' && x > 0);
        const dbById = new Map<number, any>();
        const actCountById = new Map<number, number>();
        let actQueryOk = false;
        if (db && seatedIds.length > 0) {
          try {
            const { inArray } = await import('drizzle-orm');
            const rows = await db.select({
              id: playersTable.id,
              totalMatches: playersTable.lifetimeMatches,  // 🏆 مدى الحياة (لا يُصفَّر بالموسم) — لكشف اللاعب الجديد
              rankRR: playersTable.rankRR,
              rankTier: playersTable.rankTier,
              genderConstraint: playersTable.genderConstraint,
            }).from(playersTable).where(inArray(playersTable.id, seatedIds));
            for (const r of rows) dbById.set(r.id, r);
          } catch {}
          try {
            const idList = seatedIds.map(Number).join(',');   // أرقام فقط — آمنة
            const activityRows = await db.execute(sql.raw(`
              SELECT sp.player_id AS pid, COUNT(DISTINCT s.activity_id) AS activity_count
              FROM session_players sp
              JOIN sessions s ON sp.session_id = s.id
              WHERE sp.player_id IN (${idList}) AND s.activity_id IS NOT NULL
              GROUP BY sp.player_id
            `));
            for (const row of ((activityRows as any).rows || activityRows || [])) {
              actCountById.set(Number((row as any).pid), Number((row as any).activity_count || 0));
            }
            actQueryOk = true;
          } catch {}
        }
        enrichedPlayers = state.players.map(p => {
          const dbp = p.playerId ? dbById.get(p.playerId) : undefined;
          const totalMatches = dbp?.totalMatches || 0;
          return {
            physicalId: p.physicalId,
            phone: p.phone,
            gender: p.gender || null,
            seatHeld: p.seatHeld || false,
            playerId: p.playerId || null,
            name: p.name || `لاعب #${p.physicalId}`,
            totalMatches,
            activityCount: p.playerId
              ? (actQueryOk ? (actCountById.get(p.playerId) ?? 0) : Math.floor(totalMatches / 3))
              : 0,
            rankRR: dbp?.rankRR || 0,
            rankTier: dbp?.rankTier || 'INFORMANT',
            genderConstraint: dbp?.genderConstraint || 'NONE',
            noPhoto: (p as any).noPhoto === true,
          };
        });

        // ── حقن اللاعبين المثبّتين (من القالب) كشاغلين افتراضيين للمقاعد ──
        // الهدف: تُفحَص الشروط (مثل «لا يجلس بجانب X») ضدّ مقعد X المثبّت حتى لو لم يدخل X بعد.
        if (pinnedSeatsFromTemplate.length > 0) {
          const normPin = (p: string) => {
            if (!p) return '';
            let c = p.replace(/[\s\-()+]/g, '');
            if (c.startsWith('00962')) c = c.slice(5); else if (c.startsWith('962')) c = c.slice(3);
            return c.startsWith('0') ? c : '0' + c;
          };
          const normJoin = normPin(data.phone || '');

          // 🚀 جلب دفعي لبيانات المثبّتين (كان استعلاماً لكل مقعد مثبّت)
          const pinById = new Map<number, any>();
          const pinByPhone = new Map<string, any>();
          if (db) {
            try {
              const { inArray, or: orOp } = await import('drizzle-orm');
              const { players: pTable } = await import('../schemas/player.schema.js');
              const pinIds = pinnedSeatsFromTemplate.map((p: any) => Number(p.playerId)).filter((n: number) => Number.isFinite(n) && n > 0);
              const pinPhones = pinnedSeatsFromTemplate.map((p: any) => p.phone).filter(Boolean);
              if (pinIds.length > 0 || pinPhones.length > 0) {
                const conds = [] as any[];
                if (pinIds.length > 0) conds.push(inArray(pTable.id, pinIds));
                if (pinPhones.length > 0) conds.push(inArray(pTable.phone, pinPhones));
                const rows = await db.select({
                  id: pTable.id,
                  phone: pTable.phone,
                  gender: pTable.gender,
                  rankRR: pTable.rankRR,
                  rankTier: pTable.rankTier,
                  genderConstraint: pTable.genderConstraint,
                  lifetimeMatches: pTable.lifetimeMatches,
                }).from(pTable).where(conds.length === 1 ? conds[0] : orOp(...conds));
                for (const r of rows) {
                  pinById.set(r.id, r);
                  if (r.phone) pinByPhone.set(String(r.phone), r);
                }
              }
            } catch {}
          }
          for (const pin of pinnedSeatsFromTemplate) {
            const seatNum = Number(pin.seatNumber);
            if (!seatNum || seatNum < 1 || seatNum > state.config.maxPlayers) continue;
            // المقعد مشغول فعلاً بلاعب حقيقي؟ تخطّاه
            if (enrichedPlayers.some((p: any) => p.physicalId === seatNum)) continue;
            // المثبّت هو اللاعب الداخل نفسه؟ سيأخذ مقعده عبر المسار المباشر — لا تحجزه افتراضياً
            const pinPhone = normPin(pin.phone || '');
            const isJoiner =
              (pin.playerId && data.playerId && Number(pin.playerId) === Number(data.playerId)) ||
              (pinPhone && normJoin && pinPhone === normJoin) ||
              (pin.playerName && data.name && String(pin.playerName).trim().toLowerCase() === data.name.trim().toLowerCase());
            if (isJoiner) continue;

            const v: any = {
              physicalId: seatNum,
              phone: pin.phone || '',
              gender: 'MALE',
              seatHeld: false,
              playerId: pin.playerId || null,
              name: pin.playerName || `محجوز #${seatNum}`,
              totalMatches: 0, activityCount: 0, rankRR: 0, rankTier: 'INFORMANT',
              genderConstraint: 'NONE',
              _virtualPinned: true,
            };
            {
              // من الجلب الدفعي أعلاه — بلا استعلام لكل مقعد
              const dbp = (pin.playerId && pinById.get(Number(pin.playerId))) || (pin.phone && pinByPhone.get(String(pin.phone))) || null;
              if (dbp) {
                v.playerId = dbp.id;
                v.gender = dbp.gender || 'MALE';
                v.rankRR = dbp.rankRR || 0;
                v.rankTier = dbp.rankTier || 'INFORMANT';
                v.genderConstraint = dbp.genderConstraint || 'NONE';
                v.totalMatches = dbp.lifetimeMatches || 0;
              }
            }
            enrichedPlayers.push(v);
            console.log(`📌 Virtual pinned occupant: ${v.name} @ seat #${seatNum} (constraints will respect it)`);
          }
        }

        // ── 👁️ المتفرّجون شاغلون فعليّون: يجلسون في الحلقة على مقاعد مرقَّمة ──
        // بدونهم يُمنح مقعد المتفرّج لعائدٍ آخر فيجلس اثنان على كرسيّ واحد.
        for (const sp of getSpectators(state)) {
          if (enrichedPlayers.some((e: any) => e.physicalId === sp.physicalId)) continue;
          enrichedPlayers.push({
            physicalId: sp.physicalId,
            phone: sp.phone,
            gender: sp.gender || 'MALE',
            seatHeld: false,
            playerId: sp.playerId,
            name: sp.name,
            totalMatches: 0,
            activityCount: 0,
            rankRR: 0,
            rankTier: sp.rankTier || 'INFORMANT',
            hasPenalty: false,
            genderConstraint: 'NONE',
            noPhoto: (sp as any).noPhoto === true,
          } as any);
        }

        // جلب تاريخ جيران المعاقبين — يقتصر على آخر 3 مباريات للّاعب الداخل (عبر كل الجلسات).
        // الفكرة: إن عوقب اللاعب وكان X بجانبه ضمن آخر 3 مباريات، يُمنع جلوسه بجانب X الآن.
        penaltyNeighborHistory = new Map();
        if (db && data.playerId) {
          try {
            const rows = await db.execute(sql`
              WITH last3 AS (
                SELECT m.id
                FROM matches m
                JOIN match_players mp ON mp.match_id = m.id
                WHERE mp.player_id = ${data.playerId}
                ORDER BY m.created_at DESC
                LIMIT 3
              )
              SELECT player_a_id, player_b_id, COUNT(*) as cnt
              FROM penalty_neighbor_history
              WHERE match_id IN (SELECT id FROM last3)
                AND (player_a_id = ${data.playerId} OR player_b_id = ${data.playerId})
              GROUP BY player_a_id, player_b_id
            `);
            for (const row of (rows as any).rows || rows || []) {
              const aId = Math.min(Number(row.player_a_id), Number(row.player_b_id));
              const bId = Math.max(Number(row.player_a_id), Number(row.player_b_id));
              penaltyNeighborHistory.set(`${aId}-${bId}`, Number(row.cnt));
            }
          } catch (e: any) {
            console.warn('⚠️ Failed to load penalty-neighbor history (last 3 matches):', e.message);
          }
        }

        // جلب بيانات اللاعب الجديد
        newPlayerEnriched = {
          phone: data.phone || '',
          gender: data.gender || 'MALE',
          playerId: data.playerId || null,
          name: data.name || 'لاعب جديد',
          totalMatches: 0,
          activityCount: 0,
          rankRR: 0,
          rankTier: 'INFORMANT',
          genderConstraint: 'NONE',
          noPhoto: joinNoPhoto,
        };

        if (data.playerId && db) {
          try {
            const { players: playersTable } = await import('../schemas/player.schema.js');
            const [dbPlayer] = await db.select({
              totalMatches: playersTable.lifetimeMatches,  // 🏆 مدى الحياة (متّسق مع اللاعبين الجالسين) — لكشف الجديد
              rankRR: playersTable.rankRR,
              rankTier: playersTable.rankTier,
              genderConstraint: playersTable.genderConstraint,
            }).from(playersTable).where(eq(playersTable.id, data.playerId)).limit(1);

            if (dbPlayer) {
              newPlayerEnriched.totalMatches = dbPlayer.totalMatches || 0;
              newPlayerEnriched.rankRR = dbPlayer.rankRR || 0;
              newPlayerEnriched.rankTier = dbPlayer.rankTier || 'INFORMANT';
              newPlayerEnriched.genderConstraint = dbPlayer.genderConstraint || 'NONE';
              // حساب activityCount الحقيقي من DB
              try {
                const activityRows = await db.execute(sql`
                  SELECT COUNT(DISTINCT s.activity_id) as activity_count
                  FROM session_players sp
                  JOIN sessions s ON sp.session_id = s.id
                  WHERE sp.player_id = ${data.playerId}
                  AND s.activity_id IS NOT NULL
                `);
                const actRow = ((activityRows as any).rows || activityRows || [])[0];
                newPlayerEnriched.activityCount = Number(actRow?.activity_count || 0);
              } catch {
                newPlayerEnriched.activityCount = Math.floor((dbPlayer.totalMatches || 0) / 3);
              }
            }
          } catch {}
        }

        // ── 🤝 أوزان التقارب الاجتماعيّ (الوصول المتزامن أثقلها — قرار مقفل ٣) ──
        try {
          affinityPairs = await buildAffinityPairs({
            sessionId: state.sessionId,
            activityId,
            people: [
              ...enrichedPlayers.map((e: any) => ({ playerId: e.playerId ?? null, phone: e.phone, name: e.name })),
              { playerId: data.playerId ?? null, phone: data.phone ?? null, name: data.name },
            ],
          });
          const rules = await loadPairRules({ activityId, roomId: state.roomId });
          affinityPairs = mergeRulesIntoAffinity(affinityPairs, rules);
          // القواعد الصارمة (block) تُحقن كأزواج ممنوعة بأولويّة ١
          const hardPairs = rules.filter(r => r.kind === 'block' && r.personA.startsWith('h') && r.personB.startsWith('h'));
          if (hardPairs.length > 0) {
            if (!constraints) constraints = { genderSeparation: false, noAdjacentPairs: [] } as any;
            (constraints as any).engineEnabled = true;
            if (!(constraints as any).constraints) (constraints as any).constraints = [];
            const extra = hardPairs.map(r => ({
              player1Phone: r.personA.slice(1), player1Name: r.nameA || '',
              player2Phone: r.personB.slice(1), player2Name: r.nameB || '',
            }));
            const nap = (constraints as any).constraints.find((c: any) => c.type === 'NO_ADJACENT_PAIRS');
            if (nap) nap.params = { ...(nap.params || {}), pairs: [...(((nap.params || {}).pairs) || []), ...extra] };
            else (constraints as any).constraints.push({ type: 'NO_ADJACENT_PAIRS', enabled: true, priority: 1, params: { pairs: extra } });
          }
        } catch (e: any) { console.warn('⚠️ affinity build skipped:', e.message); }

        // 🎲 مقاعد التباعد: للمتفرّج = الأحياء (يجلس بعيداً عن الهمس)،
        //    وللاعب العاديّ = آخر ثلاثة واصلين (يكسر تجاور من وصلوا معاً).
        const spreadFromSeats = joinAsSpectator
          ? state.players.filter((p: any) => p.isAlive !== false).map((p: any) => p.physicalId)
          : lastArrivalSeats(state.players as any);

        // ── 🤝 الأصحاب: الجالسون + من حجز ولم يصل (حتّى أوّل لعبة) + كرسيّ العائد ──
        seatPath = compOn ? 'companions' : 'engine';
        if (compOn) {
          try {
            const present = [...enrichedPlayers, newPlayerEnriched];
            const presentKeys = new Set<string>(present.map((e: any) => personKey(e)));
            const expected = await loadExpectedBookers(activityId, state.sessionId, presentKeys);
            const index = await loadCompanionIndex({ activityId, cityId: (state as any).cityId }, [...present, ...expected]);
            const previousSeat = joinAsSpectator ? undefined : await previousSeatFor(state.sessionId, data.playerId);
            companionsCtx = { index, expected, previousSeat };
          } catch (e: any) { console.warn('⚠️ companions ctx skipped:', e.message); }
        }

        const { seat: assignedSeatResult, constraintViolation: cvResult, violations: vioResult } = allocateSeat({
          maxPlayers: state.config.maxPlayers,
          players: enrichedPlayers,
          constraints,
          newPlayer: newPlayerEnriched,
          // 🔒 preferredSeat من الليدر وحده: عميلٌ معدَّل كان يستطيع اختيار مقعد صديقه
          preferredSeat: socket.data.role === 'leader' ? data.preferredSeat : undefined,
          penaltyNeighborHistory,
          sessionId: state.sessionId,
          pinnedSeats: pinnedSeatsFromTemplate,
          reservedTailSeats: reservedTailFromTemplate,
          doorSeats: doorSeatsFromTemplate,
          affinityPairs,
          spreadFromSeats,
          preferTailSeats: joinAsSpectator,
          photoZone: zoneCtx || undefined,
          closedSeats: lockPrefs.closed,
          seatBonus: lockPrefs.bonus,
          companions: companionsCtx,
        });
        var assignedSeat = assignedSeatResult;
        var constraintViolation = cvResult;
        var seatViolations: string[] = vioResult || [];
      } else {
        // الوضع القديم — بيانات أساسية فقط
        const seatPlayers = state.players.map(p => ({
          physicalId: p.physicalId,
          phone: p.phone,
          gender: p.gender || null,
          seatHeld: p.seatHeld || false,
        }));

        const { seat: assignedSeatResult, constraintViolation: cvResult } = allocateSeat({
          maxPlayers: state.config.maxPlayers,
          players: seatPlayers,
          constraints,
          newPlayer: {
            phone: data.phone || '',
            gender: data.gender || 'MALE',
          },
          preferredSeat: socket.data.role === 'leader' ? data.preferredSeat : undefined,
          closedSeats: lockPrefs.closed,
          seatBonus: lockPrefs.bonus,
        });
        var assignedSeat = assignedSeatResult;
        var constraintViolation = cvResult;
        var seatViolations: string[] = [];
      }

      if (constraintViolation) {
        console.warn(`⚠️ Seat constraints violated for player ${data.name} — assigned seat #${assignedSeat} anyway`);
        // 🔔 الليدر يرى المخالفة لحظة وقوعها (كانت console.warn صامتة تماماً)
        try {
          await emitTrustedOnly(io, data.roomId, 'leader:seat-constraint-warning', {
            physicalId: assignedSeat,
            name: data.name,
            violations: (typeof seatViolations !== 'undefined' ? seatViolations : []).slice(0, 4),
            spectator: joinAsSpectator,
            at: Date.now(),
          });
        } catch {}
      }

      // ══ 👁️ مسار المتفرّج: يجلس في الحلقة ولا يدخل players ══
      // كلُّ محرّكات اللعبة تشتقّ طوابيرها من state.players، فأيّ إضافةٍ هناك تجعل الوافد
      // متحدّثاً ومرشّحاً وهدفاً ليليّاً وتدخله في معادلة الفوز.
      if (joinAsSpectator) {
        const fresh = await getRoom(data.roomId);
        if (!fresh) return callback({ success: false, error: 'الغرفة غير موجودة' });
        if (!Array.isArray((fresh as any).spectators)) (fresh as any).spectators = [];

        // سباقٌ ضيّق: قد يكون المقعد شُغل بين الحساب والكتابة
        const taken = new Set<number>([
          ...fresh.players.map((pp: any) => pp.physicalId),
          ...getSpectators(fresh).map(sp => sp.physicalId),
        ]);
        let seat = assignedSeat;
        if (manualSeat !== null && taken.has(seat)) {
          // 🖐️ سبقه أحدٌ إلى الرقم نفسه — لا نختار عنه بديلاً
          const again = resolveManualSeat(fresh, seatJoiner, seat);
          return seatChoiceFail(isSeatFail(again)
            ? again
            : { code: 'SEAT_TAKEN', error: `المقعد ${seat} محجوز — اختر رقماً آخر`, maxPlayers: fresh.config.maxPlayers, freeSeats: freeSeatsFor(fresh, seatJoiner) });
        }
        if (taken.has(seat)) {
          let alt = 0;
          const permClosed = new Set<number>(SeatLocks.permanentChairs(fresh));   // 🔒 الدائم لا يجلس عليه أحد
          if (companionsCtx) {
            // 🤝 كان هذا المسار يأخذ أعلى كرسيٍّ شاغر بلا أيّ قاعدة — فيُلصق المتأخّر بصاحبه
            const occ: any[] = [...enrichedPlayers];
            const known = new Set<number>(occ.map((e: any) => e.physicalId));
            for (const t of taken) if (!known.has(t)) occ.push({ physicalId: t, phone: '', gender: null, seatHeld: false });
            const again = allocateSeat({
              maxPlayers: fresh.config.maxPlayers, players: occ, constraints, newPlayer: newPlayerEnriched,
              penaltyNeighborHistory, sessionId: fresh.sessionId, pinnedSeats: pinnedSeatsFromTemplate,
              reservedTailSeats: reservedTailFromTemplate, doorSeats: doorSeatsFromTemplate, affinityPairs,
              spreadFromSeats: fresh.players.filter((p: any) => p.isAlive !== false).map((p: any) => p.physicalId),
              preferTailSeats: true, photoZone: zoneCtx || undefined,
              closedSeats: SeatLocks.spectatorSeatPrefs(fresh).closed, seatBonus: SeatLocks.spectatorSeatPrefs(fresh).bonus,
              companions: companionsCtx,
            });
            if (again.seat && !taken.has(again.seat) && !permClosed.has(again.seat)) { alt = again.seat; seatPath = 'companions-retry'; }
          }
          if (!alt) for (let i = fresh.config.maxPlayers; i >= 1; i--) if (!taken.has(i) && !permClosed.has(i)) { alt = i; seatPath = 'spectator-fallback'; break; }
          seat = alt || 0;
        }
        if (!seat) {
          // القاعة ممتلئة — ينتظر بلا رقم مقعد ويُنبّه الليدر
          seat = 0;
        }

        // 🔴 المظهرُ يُجلب هنا لا يُترك فارغاً: المتفرّج يُرقّى لاعباً في اللعبة
        //    التالية، والترقيةُ تنسخ ما وجدت. تركُ `null` هنا يعني بطاقةً بلا
        //    صورة لا يُصلحها تحديثُ الصفحة، لأنّ لا أحد يعود ليملأها.
        const look = await fetchAppearance(data.playerId);
        const spec: Spectator = {
          physicalId: seat,
          name: data.name,
          phone: data.phone || null,
          playerId: data.playerId || null,
          gender: data.gender || null,
          dob: data.dob || null,
          avatarUrl: look.avatarUrl,
          rankTier: look.rankTier,
          cosmetics: look.cosmetics,
          joinedAt: Date.now(),
          addedBy: 'self',
          ...(zoneCtx ? { noPhoto: joinNoPhoto } : {}),
        };
        (fresh as any).spectators.push(spec);
        await setGameState(data.roomId, fresh);
        void afterSeatAssigned(data.roomId, fresh, spec, seat, `spec-${seatPath}`.slice(0, 20),
          typeof seatViolations !== 'undefined' ? seatViolations : [], companionsCtx);
        if (zoneCtx && seat > 0) {
          try { await afterZoneSeat(data.roomId, zoneCtx, joinNoPhoto ? seat : null, data.name); } catch {}
        }

        // 📝 القرار المقفل ٢: يُسجّل في session_players والحضور فوراً،
        //    ولا يُحسب في السعة إلّا عند الترقية. حدّ F&B سليم لأنّ أساسه «لعب مباراة».
        if (fresh.sessionId && seat > 0) {
          try {
            await addPlayerToSession(fresh.sessionId, seat, data.name, data.phone || undefined,
              data.gender || undefined, data.dob || undefined, data.playerId || null);
          } catch (e: any) { console.warn('⚠️ spectator session row failed:', e.message); }
        }
        void markArrivalAttended(activityId, data.playerId || null, data.phone || null, data.name);

        socket.join(spectatorRoom(data.roomId));
        socket.data.role = 'spectator';
        socket.data.roomId = data.roomId;
        socket.data.physicalId = seat;

        // 📢 الليدر والشاشة فقط (القرار المقفل ٦: الاسم الأوّل + رقم المقعد)
        const firstName = String(data.name || '').trim().split(/\s+/)[0] || data.name;
        try {
          await emitTrustedOnly(io, data.roomId, 'room:spectator-joined', {
            physicalId: seat, name: data.name, firstName,
            phone: data.phone || null, playerId: data.playerId || null,
            gender: data.gender || null, joinedAt: spec.joinedAt,
            waitingCount: getSpectators(fresh).length,
            phase: fresh.phase, round: fresh.round,
          });
        } catch {}

        // بثّ الحالة كي تظهر قائمة الوصول عند الليدر والشاشة فوراً
        // (قائمة المتفرّجين بلا أسرار — لا دور ولا نيّة ليل)
        await emitStateSanitized(io, data.roomId, 'game:state-sync', fresh);

        console.log(`👁️ Spectator ${data.name} seated #${seat} (phase: ${fresh.phase})`);
        // 🪑 طيُّ مجموعة المتابعة: دخل الغرفة ⟵ انتهت مهمّة «الرقم المجهول»،
        //    فأصدقاؤه صاروا لاعبين مستقلّين يعدّهم حجزُ كلٍّ منهم. (reservation-collapse.service)
        //    fire-and-forget: تصحيحُ عدٍّ لا بوّابةُ دخول — لا يُفشل الانضمام أبداً.
        void import('../services/reservation-collapse.service.js')
          .then(m => m.collapseGroupOnRoomJoin(
            (socket.data as any)?.authPlayer?.playerId ?? data.playerId ?? null,
            (fresh as any)?.activityId ?? (state as any)?.activityId ?? null,
            data.phone ?? null,
          ))
          .catch(() => { /* تكميليّ */ });

        return callback({
          success: true,
          spectator: true,
          code: 'GAME_IN_PROGRESS',
          assignedSeat: seat,
          gameName: fresh.config.gameName,
          phase: fresh.phase,
          round: fresh.round,
          constraintViolation,
          isRemote: !!fresh.config?.isRemote,
        });
      }

      void markArrivalAttended(activityId, data.playerId || null, data.phone || null, data.name);

      // ── 5. إضافة اللاعب ──
      // 🔴 اختيارُ المقعد يقرأ الحالة، والإضافةُ تكتبها، وبينهما استعلاماتُ
      //    التقارب الاجتماعيّ. صديقان يضغطان «انضمّ» في اللحظة نفسها يخرجان
      //    من `allocateSeat` بالمقعد نفسه، فيفوز الأوّل ويُصفع الثاني بخطأ
      //    «الرقم N مسجل مسبقاً» — وهو بالضبط الحدث الذي بُنيت هذه الميزةُ له.
      //    (القفل في state.ts يمنع ضياع اللاعب، لا تصادمَ الاختيار.)
      //
      //    فنُعيد الاختيار على حالةٍ طازجة بدل إسقاط الوافد. ونُعيد الحساب
      //    كاملاً لا «ننزلق للمقعد التالي»: الانزلاقُ قد يُجلسه بجانب صاحبه
      //    فيُبطل السبب كلّه. مسارُ المتفرّج يفعل هذا منذ البداية.
      const MAX_SEAT_RETRIES = 3;
      let addedState: Awaited<ReturnType<typeof addPlayer>> | null = null;
      for (let attempt = 0; attempt <= MAX_SEAT_RETRIES; attempt++) {
        try {
          addedState = await addPlayer(
            data.roomId,
            assignedSeat,
            data.name,
            data.phone || null,
            data.playerId || null,
          );
          break;
        } catch (e: any) {
          const seatTaken = /الرقم \d+ مسجل مسبقاً/.test(String(e?.message || ''));
          if (seatTaken && manualSeat !== null) {
            // 🖐️ سبقه أحدٌ إلى الرقم نفسه — يختار من جديد، لا ننقله إلى مقعدٍ لم يطلبه
            const fresh = await getRoom(data.roomId);
            const free = fresh ? freeSeatsFor(fresh, seatJoiner) : [];
            return seatChoiceFail({
              code: free.length ? 'SEAT_TAKEN' : 'ROOM_FULL',
              error: free.length ? `المقعد ${assignedSeat} أُخذ للتوّ — اختر رقماً آخر` : 'لا مقعد شاغر — القاعة ممتلئة',
              maxPlayers: fresh?.config.maxPlayers ?? state.config.maxPlayers, freeSeats: free,
            });
          }
          if (!seatTaken || attempt === MAX_SEAT_RETRIES) throw e;

          const fresh = await getRoom(data.roomId);
          if (!fresh) return callback({ success: false, error: 'الغرفة غير موجودة' });
          const takenNow = new Set<number>([
            ...fresh.players.map((pp: any) => pp.physicalId),
            ...getSpectators(fresh).map(sp => sp.physicalId),
          ]);
          // الجالسون الذين لم نكن نعرفهم يدخلون كشاغلين بلا سماتٍ اجتماعيّة:
          // يكفي أن يحجبوا مقاعدهم عن المحرّك.
          const known = new Set<number>(enrichedPlayers.map((p: any) => p.physicalId));
          for (const t of takenNow) {
            if (!known.has(t)) {
              const src = fresh.players.find((pp: any) => pp.physicalId === t);
              enrichedPlayers.push({
                physicalId: t,
                phone: src?.phone || '',
                gender: src?.gender || null,
                seatHeld: false,
                noPhoto: (src as any)?.noPhoto === true || getSpectators(fresh).some(sp => sp.physicalId === t && (sp as any).noPhoto === true),
              } as any);
            }
          }
          const retry = allocateSeat({
            maxPlayers: fresh.config.maxPlayers,
            players: enrichedPlayers.length ? enrichedPlayers : fresh.players.map((pp: any) => ({
              physicalId: pp.physicalId, phone: pp.phone, gender: pp.gender || null, seatHeld: pp.seatHeld || false,
            })),
            constraints,
            newPlayer: newPlayerEnriched || { phone: data.phone || '', gender: data.gender || 'MALE' },
            preferredSeat: undefined,        // المفضّل سقط مع أوّل تصادم
            penaltyNeighborHistory,
            sessionId: fresh.sessionId,
            pinnedSeats: pinnedSeatsFromTemplate,
            reservedTailSeats: reservedTailFromTemplate,
            doorSeats: doorSeatsFromTemplate,
            affinityPairs,
            spreadFromSeats: lastArrivalSeats(fresh.players as any),
            photoZone: zoneCtx || undefined,
            closedSeats: SeatLocks.closedChairs(fresh),
            companions: companionsCtx,
          });
          if (!retry.seat || takenNow.has(retry.seat)) {
            return callback({ success: false, error: 'لا مقعد شاغر — القاعة ممتلئة' });
          }
          console.warn(`♻️ تصادمُ مقعد #${assignedSeat} لـ${data.name} — يُعاد الاختيار (${attempt + 1}) → #${retry.seat}`);
          assignedSeat = retry.seat;
          seatViolations = retry.violations || [];
          seatPath = `${seatPath}-retry`.slice(0, 20);
        }
      }
      if (!addedState) return callback({ success: false, error: 'تعذّر إجلاسك — أعد المحاولة' });

      // 🔒 بعد الجلوس: الداخل يُشطب من المنتظرين، ويُفحص هل بلغ المفتوح عتبة الفتح.
      //    تحت القفل نفسه الذي جلس به (addPlayer) — لا يتداخل معه، ولا يعطّل الانضمام إن أخفق.
      if (SeatLocks.readLocks(addedState)) {
        try {
          const { withRoomLock } = await import('../game/state.js');
          const post = await withRoomLock(data.roomId, async () => {
            const cur: any = await getRoom(data.roomId);
            if (!cur || !SeatLocks.readLocks(cur)) return null;
            const dropped = SeatLocks.dropWaiter(cur, seatJoiner);
            const r = SeatLocks.ruleCheck(cur, Date.now());
            if (dropped || r.changed) await setGameState(data.roomId, cur);
            return { dropped, r, locks: cur.seatLocks };
          });
          if (post && (post.dropped || post.r.changed)) {
            await emitSeatLocks(io, data.roomId, post.locks, post.r.opened.length ? { type: 'opened', chairs: post.r.opened, by: 'auto' } : null);
            if (post.r.opened.length) pokeSeatWaiters(io, data.roomId);
          }
        } catch (e: any) { console.warn('⚠️ seat-locks rule check skipped:', e?.message); }
      }
      socket.leave(seatWaitRoom(data.roomId));

      // البحث عن اللاعب الفعلي (قد يكون تم ربطه بمقعد ليدر موجود)
      const actualPlayer = data.phone
        ? addedState.players.find(p => p.phone === data.phone) || addedState.players.find(p => p.physicalId === assignedSeat)
        : addedState.players.find(p => p.physicalId === assignedSeat);

      const actualPhysicalId = actualPlayer?.physicalId ?? assignedSeat;
      void afterSeatAssigned(data.roomId, addedState,
        { playerId: data.playerId ?? null, phone: data.phone || '', name: data.name },
        actualPhysicalId, actualPhysicalId === assignedSeat ? seatPath : 'linked',
        typeof seatViolations !== 'undefined' ? seatViolations : [], companionsCtx);

      // ── 🔔 تنبيه الليدر عند تعارض مقعد مثبّت (كان console.warn صامتاً فقط) ──
      // اللاعب مُثبّت في القالب على مقعد معيّن لكنه جلس في مقعد آخر (مقعده مأخوذ غالباً)
      try {
        if (pinnedSeatsFromTemplate.length > 0) {
          const normPhone = (s: any) => String(s || '').replace(/\D/g, '').replace(/^(00962|962)/, '0');
          const joinPhone = normPhone(data.phone);
          const joinName = String(data.name || '').trim().toLowerCase();
          const pinnedEntry = pinnedSeatsFromTemplate.find((ps: any) =>
            (data.playerId && ps.playerId && Number(ps.playerId) === Number(data.playerId)) ||
            (joinPhone && ps.phone && normPhone(ps.phone) === joinPhone) ||
            (joinName && ps.playerName && String(ps.playerName).trim().toLowerCase() === joinName)
          );
          if (pinnedEntry && Number(pinnedEntry.seatNumber) !== actualPhysicalId) {
            const occupant = addedState.players.find(p => p.physicalId === Number(pinnedEntry.seatNumber));
            const sockets = await io.in(data.roomId).fetchSockets();
            for (const s of sockets) if ((s as any).data?.role === 'leader') {
              s.emit('leader:pinned-seat-conflict', {
                roomId: data.roomId,
                playerName: data.name,
                assignedSeat: actualPhysicalId,
                pinnedSeat: Number(pinnedEntry.seatNumber),
                occupantName: occupant?.name || null,
              });
            }
            console.warn(`📌 Pinned conflict: ${data.name} pinned to #${pinnedEntry.seatNumber} but seated at #${actualPhysicalId}`);
          }
        }
      } catch { /* التنبيه لا يعطّل الانضمام */ }

      // تحديث الجنس وتاريخ الميلاد
      if (data.gender || data.dob) {
        await updatePlayer(data.roomId, actualPhysicalId, {
          gender: data.gender || 'MALE',
          dob: data.dob || '2000-01-01',
        });
      }

      // ── جلب صورة اللاعب من قاعدة البيانات وحفظها في Redis ──
      if (data.playerId) {
        try {
          const { getDB } = await import('../config/db.js');
          const { players } = await import('../schemas/player.schema.js');
          const { eq } = await import('drizzle-orm');
          const db = getDB();
          if (db) {
            const [dbPlayer] = await db.select({ avatarUrl: players.avatarUrl, rankTier: players.rankTier })
              .from(players).where(eq(players.id, data.playerId)).limit(1);
            // 🪙 المظهر المشترى (الإيجارات النشطة فقط — الفحص كسول داخل الخدمة)
            let cosmetics: any = null;
            try {
              const { getPlayerCosmetics } = await import('../services/chips-store.service.js');
              cosmetics = await getPlayerCosmetics(data.playerId);
            } catch { /* المظهر تحسين بصري — لا يعطّل الانضمام */ }
            if (dbPlayer?.avatarUrl || dbPlayer?.rankTier || cosmetics) {
              await updatePlayer(data.roomId, actualPhysicalId, {
                ...(dbPlayer.avatarUrl ? { avatarUrl: dbPlayer.avatarUrl } : {}),
                ...(dbPlayer.rankTier ? { rankTier: dbPlayer.rankTier } : {}),
                ...(cosmetics ? { cosmetics } : {}),
              });
            }
          }
        } catch (e) { /* DB might be unavailable */ }
      }

      // ── حفظ اللاعب في قاعدة البيانات (Session Players) ──
      if (addedState.sessionId) {
        try {
          const finalName = data.name || actualPlayer?.name || 'غير معروف';
          await addPlayerToSession(
            addedState.sessionId,
            actualPhysicalId,
            finalName,
            data.phone || undefined,
            data.gender || undefined,
            data.dob || undefined,
            data.playerId || undefined
          );
        } catch (e: any) {
          console.error(`⚠️ Failed to save player to session_players in DB:`, e.message);
        }
      }

      socket.join(data.roomId);
      socket.data.role = 'player';
      socket.data.roomId = data.roomId;
      socket.data.physicalId = actualPhysicalId;

      // 🕵️ شبكة أمان: بعض العودات تمرّ بالانضمام لا بإعادة الاتصال — أغلق أيّ غيابٍ
      //    مفتوحٍ لهذا المقعد وإلّا ظلّ عدّاد «خارج الآن» يجري عند الليدر بلا نهاية.
      void closeAbsence(io, data.roomId, actualPhysicalId).then((closed) => {
        if (closed) socket.data.serverAbsenceClosedAt = Date.now();
      }).catch(() => {});

      // تحديث العداد
      const room = activeRooms.get(data.roomId);
      if (room) {
        room.playerCount = presentPlayers(addedState).length;
      }

      // 📸 العلم على اللاعب + المرساة والمنتظرون للّيدر + تنبيه إن جلس خارج الكتلة
      if (zoneCtx) {
        try {
          await updatePlayer(data.roomId, actualPhysicalId, { noPhoto: joinNoPhoto });
          await afterZoneSeat(data.roomId, zoneCtx, joinNoPhoto ? actualPhysicalId : null, data.name);
        } catch (e: any) { console.warn('⚠️ photo zone stamp:', e.message); }
      }

      // جلب الحالة المحدثة بعد كل التعديلات
      const updatedState = await getRoom(data.roomId);
      const finalPlayer = updatedState?.players.find((p: any) => p.physicalId === actualPhysicalId);

      // بث للجميع في الغرفة
      io.to(data.roomId).emit('room:player-joined', {
        physicalId: actualPhysicalId,
        name: finalPlayer?.name || actualPlayer?.name || data.name,
        totalPlayers: addedState.players.length,
        maxPlayers: addedState.config.maxPlayers,
        gender: data.gender || 'MALE',
        avatarUrl: finalPlayer?.avatarUrl || null,
        // 🪙 المظهر المشترى — تحتاجه الشاشة لرسم البطاقة ولتشغيل تشريفة الدخول
        playerId: finalPlayer?.playerId || data.playerId || null,
        rankTier: finalPlayer?.rankTier || null,
        cosmetics: (finalPlayer as any)?.cosmetics || null,
      });

        // 🪑 طيُّ مجموعة المتابعة: دخل الغرفة ⟵ انتهت مهمّة «الرقم المجهول»،
        //    فأصدقاؤه صاروا لاعبين مستقلّين يعدّهم حجزُ كلٍّ منهم. (reservation-collapse.service)
        //    fire-and-forget: تصحيحُ عدٍّ لا بوّابةُ دخول — لا يُفشل الانضمام أبداً.
        void import('../services/reservation-collapse.service.js')
          .then(m => m.collapseGroupOnRoomJoin(
            (socket.data as any)?.authPlayer?.playerId ?? data.playerId ?? null,
            activityId ?? (addedState as any)?.activityId ?? null,
            data.phone ?? null,
          ))
          .catch(() => { /* تكميليّ */ });

      callback({
        success: true,
        assignedSeat: actualPhysicalId,
        gameName: addedState.config.gameName,
        constraintViolation,
        ...(zoneCtx ? { noPhoto: joinNoPhoto } : {}),
        ...(manualSeatVia ? { seatVia: manualSeatVia } : {}),
      });
      // 🎟️ صاحب بطاقة ولاء مكتملة لم يُحتفَ به بعد → تحيّة «دخول الدون» على شاشة القاعة (مرّة لكلّ بطاقة)
      {
        const pidForLoyalty = Number(finalPlayer?.playerId || data.playerId || 0);
        if (pidForLoyalty > 0) {
          import('../services/loyalty.service.js').then(({ celebrateOnJoin }) => celebrateOnJoin(io, data.roomId, {
            playerId: pidForLoyalty, physicalId: actualPhysicalId, name: finalPlayer?.name || data.name, avatarUrl: finalPlayer?.avatarUrl || null,
          }, (addedState as any).locationId ?? null)).catch(() => {});
        }
      }
      console.log(`🪑 Player auto-joined: #${actualPhysicalId} - ${data.name} (${data.gender || 'MALE'})${constraintViolation ? ' [CONSTRAINT VIOLATED]' : ''}`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── إعادة اتصال لاعب (Rejoin) ──────────────────
  socket.on('room:rejoin-player', async (data: {
    roomId: string;
    physicalId: number;
    phone?: string;
    playerId?: number;   // 🪪 هوية الحساب — الأقوى، تُرسلها الأجهزة المسجّلة
  }, callback) => {
    try {
      const state = await getRoom(data.roomId);
      if (!state) {
        return callback({ success: false, error: 'Room not found' });
      }

      // ══════════════════════════════════════════════════════
      // 🪪 تحديد الهوية — بالشخص لا بالمقعد
      // ══════════════════════════════════════════════════════
      // رقم المقعد **ليس هوية**: قد يُعاد ترقيمه أو يُنقل اللاعب، فيصير رقمُ جهازٍ
      // منقطعٍ خاصّاً بشخص آخر. السقوط عليه كان يسلّم للعائد دورَ غيره وفريقَ مافياه
      // وتوأمه وعقوده، ويربط سوكِته بذلك المقعد فيتصرّف بهويته.
      // الترتيب: حساب → هاتف (بالمطابقة التامة ثم بالتطبيع) → مقعد بشروط صارمة.
      // 🪪 الهويّةُ من التوكن (resolveSeatClaim) — حسابٌ بتوكنه، وضيفٌ بهاتفه
      const claim = resolveSeatClaim(state, socket, { playerId: data.playerId, phone: data.phone, playerToken: (data as any).playerToken });
      if (claim.error) {
        console.warn(`⛔ Rejoin refused in ${data.roomId}: ${claim.error} (seat #${data.physicalId})`);
        return callback({ success: false, code: claim.error, error: SEAT_CLAIM_ERRORS[claim.error] });
      }
      let player = claim.player;
      const identifiedByPerson = !!player;

      if (!player) {
        // لم تُحسم الهوية بالشخص. المقعد مسموح كملاذ أخير في حالتين فقط:
        //   • لا أسرار بعد (قبل اعتماد الأدوار) — لا شيء يمكن تسريبه.
        //   • ضيفٌ خالصٌ يجلس في المقعد (بلا حساب وبلا هاتف) — لا هوية أقوى له أصلاً،
        //     ولاعبٌ معرَّف لن تُحسم هويته إلى مقعده إطلاقاً.
        const seatOccupant = state.players.find((p: any) => p.physicalId === data.physicalId);
        const secretsLive = !!state.rolesConfirmed
          || (state.phase !== Phase.LOBBY && state.phase !== Phase.ROLE_GENERATION && state.phase !== Phase.ROLE_BINDING);
        const isPureGuest = !!seatOccupant && !seatOccupant.phone && !seatOccupant.playerId;
        // 🔴 جهازٌ يحمل هويّةً (حساب/هاتف) لم تُطابق أحداً ⇒ صاحبها ليس في الغرفة (طُرد/غادر).
        //    المقعد المحفوظ عنده صار لغيره — إعطاؤه إيّاه سلّمه اسمَ الشاغل الجديد
        //    (حادثة 2026-11-06: طُرد مجدلاوي من ١٧ وجلس حازم مكانه، فعاد جوّال مجدلاوي
        //    «حازم» ودخل بعدها باسمه). المقعد ملاذٌ لمن لا هويّة له وحده.
        const requesterHasIdentity = !!(socket.data?.authPlayer?.playerId || data.playerId || data.phone);
        const occupantIdentified = !!seatOccupant && !!(seatOccupant.playerId || seatOccupant.phone);
        const seatBelongsToOther = requesterHasIdentity && occupantIdentified;

        if (seatOccupant && !seatBelongsToOther && (!secretsLive || isPureGuest)) {
          player = seatOccupant;
          console.log(`♻️ Rejoin by seat #${data.physicalId} (${secretsLive ? 'pure guest' : 'pre-roles'}) — no person identity available`);
        } else {
          // ⛔ رفض صريح بدل التخمين — الجهاز يعيد التعريف بنفسه (هاتف/حساب)
          console.warn(`⛔ Rejoin refused for seat #${data.physicalId} in ${data.roomId} — identity not resolved (phone/account required)`);
          return callback({
            success: false,
            code: 'IDENTITY_REQUIRED',
            error: 'تعذّر التعرّف عليك — أعد الدخول برقم هاتفك أو من حسابك',
          });
        }
      }

      if (identifiedByPerson && player.physicalId !== data.physicalId) {
        console.log(`♻️ Rejoin seat corrected by identity: requested #${data.physicalId} → actual #${player.physicalId}`);
      }

      // ── فك التجميد عند العودة ──
      let stateChanged = false;
      if (player.frozen) {
        player.frozen = false;
        stateChanged = true;
      }

      // ── فك حجز المقعد عند العودة ──
      if (player.seatHeld) {
        player.seatHeld = false;
        player.heldUntil = undefined;
        player.isConnected = true;
        stateChanged = true;
        console.log(`♻️ Held seat #${player.physicalId} restored for returning player in room ${data.roomId}`);
      }

      if (stateChanged) {
        await setGameState(data.roomId, state);
        // تحديث العداد
        const room = activeRooms.get(data.roomId);
        if (room) {
          room.playerCount = presentPlayers(state).length;
        }
        await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
      }

      // ربط الـ socket بالغرفة
      socket.join(data.roomId);
      socket.data.role = 'player';
      socket.data.roomId = data.roomId;
      socket.data.physicalId = player.physicalId;

      // 🕵️ إغلاق الغياب المفتوح (إن كان انقطع أثناء لعبةٍ حيّة): تُحسب المدّة من
      // لحظة الانقطاع المسجّلة خادميّاً لا من قياس الجهاز. والعلَم يمنع ازدواج
      // التسجيل إن أرسل الجهاز بلاغه الخاصّ عن نفس الغياب بعد لحظات.
      void closeAbsence(io, data.roomId, player.physicalId).then((closed) => {
        if (closed) socket.data.serverAbsenceClosedAt = Date.now();
      }).catch(() => {});

      // إخفاء الدور إذا لم يتم تأكيد الأدوار بعد
      const shouldShowRole = state.rolesConfirmed || 
        (state.phase !== Phase.ROLE_BINDING && state.phase !== Phase.ROLE_GENERATION && state.phase !== Phase.LOBBY);

      // جمع زملاء المافيا إذا اللاعب مافيا
      let mafiaTeamData: any[] | undefined;
      if (shouldShowRole && player.role && isMafiaRole(player.role as Role) && state.config.allowMafiaReveal !== false) {
        mafiaTeamData = phoneMafiaTeam(state, player.physicalId);   // 📱 بلا موتٍ أو تحوّلٍ لم يُعلن
      }

      // 👥 تعارف الأخوين (إعادة التسليم عند rejoin)
      const siblingData = shouldShowRole ? getSiblingInfoFor(state, player.physicalId) : null;

      // بيانات التصويت للاستعادة الفورية عند rejoin
      const votingData = state.phase === Phase.DAY_VOTING && state.votingState?.candidates?.length > 0 ? {
        candidates: state.votingState.candidates,
        totalVotesCast: state.votingState.totalVotesCast,
        playerVotes: state.votingState.playerVotes || {},
        hiddenPlayers: state.votingState.hiddenPlayersFromVoting,
        playersInfo: state.players.filter((p: any) => phoneAlive(state, p)).map((p: any) => ({
          physicalId: p.physicalId,
          name: p.name,
          avatarUrl: p.avatarUrl || null,
        })),
      } : null;

      // جمع عقود السفّاح إذا اللاعب هو السفّاح
      let assassinContractsData: any = null;
      const myAssassin = assassinStateFor(state, player.physicalId);
      if (shouldShowRole && player.role === 'ASSASSIN' && myAssassin) {
        assassinContractsData = assassinContractsPayload(myAssassin);
      }

      callback({
        success: true,
        player: {
          physicalId: player.physicalId,
          name: player.name,
          // 👥 الأصغرُ المتحوّل يرى دورَه القديم حتّى يُعلن موتُ أخيه
          role: shouldShowRole ? announcedRoleOf(state, player) : null,
          // 👁️ موتُه يصل هاتفَه مع قلب كرته على الشاشة لا قبله — هاتفُ ضحيّة القنبلة كان يُعلن موتَها قبل «كشف الأدوار»
          isAlive: player.isAlive === false && unrevealedDeadSeats(state, { forPhones: true }).has(Number(player.physicalId)) ? true : player.isAlive,
          gender: player.gender || 'MALE',
          playerId: player.playerId || null,
          penalties: player.penalties || 0,
        },
        mafiaTeam: mafiaTeamData || [],
        sibling: siblingData,
        assassinContracts: assassinContractsData,
        phase: state.phase,
        gameName: state.config?.gameName || '',
        roomCode: state.roomCode || '',
        votingState: votingData,
        maxPenalties: state.config?.maxPenalties || 3,
        mafiaChatEnabled: state.config?.mafiaChatEnabled === true,   // 🗣️ علم إعداد عام — لا يكشف هوية
        confrontationEnabled: state.config?.confrontationEnabled === true,   // ⚔️ علم إعداد عام
        confrontationsPerPlayer: state.config?.confrontationsPerPlayer ?? 1,
      });

      console.log(`♻️  Player rejoin: #${player.physicalId} - ${player.name} (alive: ${player.isAlive})`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تجميد لاعب في غرفة (للتنقل بين الغرف) ──────
  socket.on('room:freeze-player', async (data: {
    roomId: string;
    phone?: string;
    playerId?: number;
  }, callback) => {
    try {
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // البحث عن اللاعب
      const player = state.players.find((p: any) =>
        (data.playerId && p.playerId === data.playerId) ||
        (data.phone && p.phone === data.phone)
      );

      if (!player) return callback({ success: false, error: 'Player not found' });

      // ── شرط: اللاعب لازم يكون ميت (مُقصى) عشان ينتقل ──
      if (player.isAlive) {
        return callback({ success: false, error: 'لا يمكنك الانتقال إلا بعد إقصائك من اللعبة الحالية' });
      }

      // تجميد اللاعب
      player.frozen = true;
      await setGameState(data.roomId, state);

      // خروج الـ socket من الغرفة القديمة
      socket.leave(data.roomId);

      console.log(`🧊 Player #${player.physicalId} (${player.name}) frozen in room ${data.roomId}`);
      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── صلاحية الليدر: تغيير أرقام اللاعبين جماعياً ──
  // ── 🔄 تحديث مقاعد الغرفة من القالب المُعدّل (LOBBY فقط، دمج آمن + تقرير تعارضات) ──
  socket.on('room:resync-template', async (data: { roomId: string }, callback) => {
    const reply = (r: any) => { if (typeof callback === 'function') callback(r); };
    try {
      if (socket.data.role !== 'leader') return reply({ success: false, error: 'Only leader' });
      const state = await getRoom(data.roomId);
      if (!state) return reply({ success: false, error: 'Room not found' });
      if (state.phase !== Phase.LOBBY) return reply({ success: false, error: 'لا يمكن تحديث القالب أثناء اللعب — الغرفة يجب أن تكون في اللوبي' });
      const res = await resyncSeatTemplate(state);
      if (!res.ok) {
        const msg = res.reason === 'template-deleted' ? 'القالب محذوف — أُبقيت الحجوزات الحالية كما هي'
          : res.reason === 'no-template' ? 'الفعالية غير مرتبطة بقالب مقاعد'
          : 'تعذّر التحديث';
        return reply({ success: false, error: msg, deleted: res.deleted });
      }
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
      console.log(`🔄 Room ${data.roomId} re-synced from template — ${res.pinned} pinned, ${res.conflicts.length} conflicts`);
      reply({ success: true, conflicts: res.conflicts, capacityWarning: res.capacityWarning, pinned: res.pinned });
    } catch (e: any) { reply({ success: false, error: e.message }); }
  });

  // ── فتح مؤقّت للأدوات الحسّاسة (اسم محايد) — يتحقق من الرقم السرّي ويفتح لمدة محدودة ──
  // الواجهة ترسل الرقم المُدخَل عبر إيماءة مموّهة؛ السرّ يعيش في env فقط (لا في كود الواجهة).
  socket.on('leader:tools-ping', (data: { code?: string | number }, callback) => {
    // success مطلوب لغلاف emit() في الواجهة (يرفض أي رد بدونه) — ok يبقى للتوافق
    const reply = (ok: boolean, extra: any = {}) => {
      if (typeof callback === 'function') callback({ ok, success: ok, ...extra });
    };
    try {
      if (socket.data.role !== 'leader') return reply(false);
      const now = Date.now();
      // تحديد المحاولات: 5 كل 10 دقائق لكل اتصال (يمنع التخمين بالقوة)
      let rl = socket.data._toolsRL as { count: number; resetAt: number } | undefined;
      if (!rl || now > rl.resetAt) rl = { count: 0, resetAt: now + 10 * 60 * 1000 };
      if (rl.count >= 5) {
        socket.data._toolsRL = rl;
        // ⏳ ردٌّ مميَّز: كان يعود «رقم غير صحيح» فيظنّ الليدر أنّه أخطأ الكتابة
        //    ويكرّر بلا جدوى عشر دقائق كاملة.
        return reply(false, { code: 'RATE_LIMITED', retryInSec: Math.max(1, Math.ceil((rl.resetAt - now) / 1000)) });
      }
      rl.count++;
      socket.data._toolsRL = rl;

      const secret = process.env.RENUMBER_SECRET || '';
      if (secret.length === 0) {
        // 🚨 سرٌّ فارغ في البيئة ⇒ كلّ أدوات المقاعد ميّتة صامتة. يُشخَّص بدل أن يُخمَّن.
        console.error('❌ RENUMBER_SECRET is empty — every seat tool is permanently locked');
        return reply(false, { code: 'SECRET_NOT_CONFIGURED' });
      }
      const ok = String(data?.code ?? '') === secret;
      if (ok) {
        socket.data.toolsUnlockedUntil = now + TOOLS_UNLOCK_MS;
        socket.data._toolsRL = { count: 0, resetAt: now + 10 * 60 * 1000 };
        // 🔑 الفتح يتبع هويّة الموظّف لا الاتصال: كان يموت مع كلّ انقطاع Wi-Fi
        //    فيُعاد إدخال السرّ عند أوّل نقلة بعد كلّ إعادة اتصال.
        const staffId = socket.data.authStaff?.id;
        if (staffId) toolsUnlockByStaff.set(String(staffId), socket.data.toolsUnlockedUntil);
      }
      reply(ok, ok ? { until: socket.data.toolsUnlockedUntil } : { code: 'BAD_CODE' });
    } catch { reply(false); }
  });

  socket.on('room:renumber-players', async (data: {
    roomId: string;
    changes: Array<{ oldPhysicalId: number; newPhysicalId: number }>;
    confirmHazard?: boolean;
    reason?: string;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }
      // 🔒 الأداة مقفلة حتى يُدخَل الرقم السرّي.
      // كان الردّ خطأً عامّاً «مشكلة مؤقتة» بلا code، فيظلّ الليدر يعيد المحاولة
      // دون أن يعرف أنّ عليه الضغط المطوّل على كود الغرفة لفتح حقلٍ مخفيّ.
      if (!toolsUnlocked(socket)) {
        return callback({ success: false, code: 'TOOLS_LOCKED', error: 'الأدوات مقفلة — أدخل الرقم السرّي' });
      }

      let state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // أثناء اللعب يُسمح الآن بالدفعة خلف رصد المخاطر نفسه الذي يحرس النقل الفرديّ
      // — بتأكيدٍ **واحد للدفعة كلّها** بدل تأكيدٍ لكلّ نقلة على حدة.
      const inPlay = state.phase !== Phase.LOBBY && state.phase !== Phase.ROLE_GENERATION && state.phase !== Phase.GAME_OVER;
      if (inPlay) {
        const hz = detectSeatMoveHazard(state);
        if (hz?.blocking) {
          return callback({ success: false, code: 'HAZARD_BLOCKED', error: hz.message });
        }
        if (hz && !data.confirmHazard) {
          return callback({ success: false, code: 'HAZARD_CONFIRM', hazard: hz.kind, error: hz.message });
        }
      }

      // 🔒 قفل تسلسل لكلّ غرفة — كان الترقيم يتقاطع مع نقلٍ جارٍ فيتلف الترتيب
      if (seatMoveInFlight.has(data.roomId)) {
        return callback({ success: false, error: 'هناك عملية نقل جارية — أعد المحاولة' });
      }
      seatMoveInFlight.add(data.roomId);
      try {

      // فلترة التغييرات الفعلية فقط
      const actualChanges = data.changes.filter(c => c.oldPhysicalId !== c.newPhysicalId);
      if (actualChanges.length === 0) {
        return callback({ success: true });
      }

      // التحقق من عدم وجود أرقام جديدة مكررة
      const allNewIds = data.changes.map(c => c.newPhysicalId);
      const uniqueNewIds = new Set(allNewIds);
      if (uniqueNewIds.size !== allNewIds.length) {
        return callback({ success: false, error: 'يوجد أرقام مكررة في القائمة الجديدة' });
      }

      // النطاق = سعة الغرفة (كان 1..99 فيُرقّم لاعبٌ إلى مقعد خارج السعة فيختفي)
      const capMax = state.config.maxPlayers;
      if (allNewIds.some(id => id < 1 || id > capMax)) {
        return callback({ success: false, error: `الأرقام يجب أن تكون بين 1 و ${capMax}` });
      }
      // 👁️ مقاعد المتفرّجين مشغولة — لا يُرقّم أحد إليها
      const specSeats = new Set(getSpectators(state).map(sp => sp.physicalId));
      const hitSpec = allNewIds.find(id => specSeats.has(id));
      if (hitSpec) {
        return callback({ success: false, error: `المقعد ${hitSpec} محجوز لمتفرّج` });
      }

      // 🛡️ التحقق من التصادم مع لاعبين خارج قائمة التغييرات
      // (كان ترقيم 5→7 والمقعد 7 مشغولاً بلاعب غير مشمول يُنتج لاعبَين بنفس الرقم!)
      const collisionError = validateRenumberChanges(state.players, data.changes);
      if (collisionError) {
        return callback({ success: false, error: collisionError });
      }

      // تطبيق التغييرات بأمان (بدون تعارض عند مبادلة الأرقام)
      // بناء خريطة oldId → newId من كل التغييرات
      const idMap = new Map<number, number>();
      for (const change of actualChanges) {
        idMap.set(change.oldPhysicalId, change.newPhysicalId);
      }

      // 🔁 إعادة ربط شاملة: players + كل البنى المرتبطة برقم المقعد
      // (أصوات التصويت، التوائم، السفّاح، الشرطية، النقاش، القنبلة، أهداف الليل…)
      remapPhysicalIds(state, idMap);
      markLeaderSeated(state, idMap.values());

      await setGameState(data.roomId, state);

      // 🗄️ مزامنة أرقام المقاعد في قاعدة البيانات (session_players)
      if (state.sessionId) {
        await remapSessionPlayerSeats(state.sessionId, actualChanges);
      }

      // ── إرسال تحديث الرقم لكل لاعب متأثر عبر WebSocket ──
      // نبني خريطة socket → change أولاً لتجنب مشاكل الـ swap
      const allSockets = await io.in(data.roomId).fetchSockets();
      const socketChanges: Array<{ socket: any; oldId: number; newId: number }> = [];
      
      for (const change of actualChanges) {
        for (const s of allSockets) {
          if (s.data.role === 'player' && s.data.physicalId === change.oldPhysicalId) {
            socketChanges.push({ socket: s, oldId: change.oldPhysicalId, newId: change.newPhysicalId });
          }
        }
      }

      // تطبيق التغييرات دفعة واحدة (بعد الانتهاء من البحث)
      for (const sc of socketChanges) {
        sc.socket.data.physicalId = sc.newId;
        sc.socket.emit('player:seat-changed', {
          oldPhysicalId: sc.oldId,
          newPhysicalId: sc.newId,
        });
        console.log(`📤 Seat change notification sent: #${sc.oldId} → #${sc.newId}`);
      }

      // 🗺️ إشارة الإبطال العامّة — كانت غائبة عن هذا المسار وحده.
      // بدونها لا تمسح الأجهزة ذاكرتها المفهرسة بالمقاعد (خطرٌ ظاهر في GAME_OVER
      // حيث للعرض طبقات كشفٍ مثبّتة على المقاعد).
      io.to(data.roomId).emit('room:seats-remapped', {
        map: Object.fromEntries(idMap),
        swapped: actualChanges.length > 1,
        bulk: true,
        at: Date.now(),
      });

      // 🗣️ سجلّ دردشة المافيا يعيش خارج حالة اللعبة فلا يراه الجوّال — يُرقّم يدويّاً
      try { await remapMafiaChatSeats(data.roomId, idMap); } catch {}

      // بث التحديث الكامل لكل الشاشات (الآلية الرئيسية للمزامنة)
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);

      // إعادة دفع الأسرار للمنقولين (الدور، فريق المافيا، التوأم، عقود السفّاح)
      try { await republishAfterSeatMove(io, data.roomId, state, actualChanges.map(c => c.newPhysicalId)); } catch {}

      try {
        const { logStaffAction } = await import('../services/staff-action-log.service.js');
        logStaffAction({
          staffId: socket.data.authStaff?.id, staffUsername: socket.data.authStaff?.username, staffRole: socket.data.authStaff?.role,
          source: 'socket', action: 'socket:renumber-players',
          details: { roomId: data.roomId, phase: state.phase, changes: actualChanges, reason: data.reason || null },
        });
      } catch { /* غير حاجب */ }

      callback({ success: true, applied: actualChanges.length });
      } finally {
        seatMoveInFlight.delete(data.roomId);
      }
    } catch (err: any) {
      seatMoveInFlight.delete(data.roomId);
      callback({ success: false, error: err.message });
    }
  });

  // ── 🌙 «الليلة الآن» للطاقم (C3) ──
  // نفس حساب نبض الليلة، بلا حارس «هل لديه حجز؟». يخدم الليدر وموظّف الباب:
  // أيّ لعبةٍ جارية في كلّ غرفة، ومتى تبدأ القادمة، وكم جالساً وكم ينتظر.
  socket.on('staff:activity-pulse', async (data: { activityId: number }, callback) => {
    try {
      if (socket.data.role !== 'leader' && socket.data.role !== 'display' && !socket.data.authStaff) {
        return callback?.({ success: false, error: 'غير مصرّح' });
      }
      const { buildStaffActivityPulse } = await import('../services/activity-pulse.query.js');
      const pulse = await buildStaffActivityPulse(Number(data.activityId));
      callback?.({ success: true, pulse });
    } catch (err: any) { callback?.({ success: false, error: err.message }); }
  });

  // ── 📢 رسالة حرّة من الليدر إلى شاشة القاعة (D4) ──
  // كانت أحداث display:* محصورة في الإعادة والقرعة والصوت وعيد الميلاد، فالليدر
  // يُعلن الاستراحة وموعد الجولة بالنداء الصوتي. القناة هنا للشاشات وحدها.
  socket.on('leader:display-notice', async (data: {
    roomId: string; text: string; kind?: 'break' | 'info' | 'warn'; ttlMs?: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback?.({ success: false, error: 'Only leader' });
      const text = String(data.text || '').slice(0, 160).trim();
      if (!text) return callback?.({ success: false, error: 'النصّ فارغ' });
      const payload = { text, kind: data.kind || 'info', ttlMs: Math.min(60000, Math.max(3000, data.ttlMs || 12000)), at: Date.now() };
      const sockets = await io.in(data.roomId).fetchSockets();
      for (const sk of sockets) if (sk.data.role === 'display') sk.emit('display:notice', payload);
      // يُحفظ كي تستعيده شاشةٌ تنضمّ بعد الإعلان مباشرةً
      try {
        const { setAux } = await import('../config/redis.js');
        await setAux(`display-notice:${data.roomId}`, payload);
      } catch {}
      callback?.({ success: true });
    } catch (err: any) { callback?.({ success: false, error: err.message }); }
  });

  // ── ⏱️ موعد الجولة القادمة (D2) ──
  // يُضبط تلقائيّاً من جدول الفعاليّة عند العودة للوبي، ويتجاوزه الليدر بزرّ استراحة.
  socket.on('room:set-next-game-at', async (data: { roomId: string; at: number | null }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback?.({ success: false, error: 'Only leader' });
      const state = await getRoom(data.roomId);
      if (!state) return callback?.({ success: false, error: 'Room not found' });
      (state as any).nextGameAt = data.at && data.at > Date.now() ? data.at : null;
      await setGameState(data.roomId, state);
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
      callback?.({ success: true, nextGameAt: (state as any).nextGameAt });
    } catch (err: any) { callback?.({ success: false, error: err.message }); }
  });

  // ── 🪑 نقل/تبديل مقعد بلمستين — خاضع لنفس قفل السرّ الخاص بمودال تعديل الأرقام ──
  // الهدف فارغ → نقل؛ مشغول → تبديل ذرّي. يعيد ربط كل البنى + يزامن DB + يُخطر الأجهزة.
  socket.on('room:move-seat', async (data: {
    roomId: string;
    fromPhysicalId: number;
    toSeat: number;
    confirmHazard?: boolean;   // ⚠️ تأكيد صريح لتنفيذ النقل رغم وجود قرار جارٍ
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }
      // 🔒 نفس منطق السرّ (RENUMBER_SECRET عبر leader:tools-ping).
      // الرمز TOOLS_LOCKED يسمح لواجهة الليدر بطلب السرّ فوراً في مكانه بدل إرسال الليدر
      // للبحث عن مدخل الفتح في شاشة أخرى. النصّ يبقى عاماً لمن يقرأ الشاشة من بعيد.
      if (!toolsUnlocked(socket)) {
        return callback({ success: false, code: 'TOOLS_LOCKED', error: 'تعذّر تنفيذ النقل — مشكلة مؤقتة، حاول لاحقاً' });
      }

      // 🔒 قفل تسلسل لكل غرفة — يمنع نقلين متزامنين يتقاطعان على نفس الحالة
      if (seatMoveInFlight.has(data.roomId)) {
        return callback({ success: false, error: 'هناك عملية نقل جارية — انتظر لحظة' });
      }
      seatMoveInFlight.add(data.roomId);
      try {
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      const toSeat = Math.floor(Number(data.toSeat));
      if (!Number.isFinite(toSeat) || toSeat < 1 || toSeat > (state.config.maxPlayers || 50)) {
        return callback({ success: false, error: `المقعد يجب أن يكون بين 1 و ${state.config.maxPlayers}` });
      }

      const mover = state.players.find(p => p.physicalId === data.fromPhysicalId);
      if (!mover) return callback({ success: false, error: 'اللاعب غير موجود' });
      if (toSeat === data.fromPhysicalId) return callback({ success: true, swapped: false });

      // ⚠️ رصد «القرار الجاري»: النقل مسموح في كل المراحل، لكن بعض النوافذ تحتاج قراراً واعياً
      // من الليدر (أو منعاً صريحاً) لأن إعادة الترقيم تقع في منتصف حسمٍ جارٍ.
      const hazard = detectSeatMoveHazard(state);
      if (hazard?.blocking) {
        return callback({ success: false, code: 'HAZARD_BLOCKED', error: hazard.message });
      }
      // 🤝 نقلٌ يُلصق صاحبين: مسموحٌ للّيدر بتأكيدٍ واحد (قرار المالك)
      const compWarn = data.confirmHazard ? null : await companionMoveWarning(state, data.fromPhysicalId, toSeat);
      if (hazard && !data.confirmHazard) {
        return callback({ success: false, code: 'HAZARD_CONFIRM', hazard: hazard.kind, error: compWarn ? `${hazard.message}\n${compWarn}` : hazard.message });
      }
      if (compWarn) {
        return callback({ success: false, code: 'HAZARD_CONFIRM', hazard: 'companions', error: compWarn });
      }

      const occupant = state.players.find(p => p.physicalId === toSeat);
      const changes = occupant
        ? [ { oldPhysicalId: data.fromPhysicalId, newPhysicalId: toSeat }, { oldPhysicalId: toSeat, newPhysicalId: data.fromPhysicalId } ]
        : [ { oldPhysicalId: data.fromPhysicalId, newPhysicalId: toSeat } ];

      const idMap = new Map<number, number>(changes.map(c => [c.oldPhysicalId, c.newPhysicalId]));
      // 🔁 إعادة ربط شاملة (players + الأصوات/التوائم/السفّاح/الشرطية…)
      remapPhysicalIds(state, idMap);
      markLeaderSeated(state, idMap.values());
      await setGameState(data.roomId, state);

      // 🗄️ مزامنة قاعدة البيانات
      if (state.sessionId) { await remapSessionPlayerSeats(state.sessionId, changes); }

      // 🗣️ إعادة ترقيم سجلّ دردشة المافيا (خارج حالة اللعبة — لا يمسّه الجوّال)
      await remapMafiaChatSeats(data.roomId, idMap);

      // إخطار أجهزة اللاعبين المتأثرين + تحديث هوية سوكتاتهم
      // (اجمع المطابقات أولاً ثم طبّق — وإلا في التبديل يُطابق السوكت المعدَّل التغيير الثاني)
      const allSockets = await io.in(data.roomId).fetchSockets();
      const socketChanges: Array<{ s: any; oldId: number; newId: number }> = [];
      for (const change of changes) {
        for (const s of allSockets) {
          if ((s as any).data?.role === 'player' && (s as any).data?.physicalId === change.oldPhysicalId) {
            socketChanges.push({ s, oldId: change.oldPhysicalId, newId: change.newPhysicalId });
          }
        }
      }
      for (const sc of socketChanges) {
        sc.s.data.physicalId = sc.newId;
        sc.s.emit('player:seat-changed', { oldPhysicalId: sc.oldId, newPhysicalId: sc.newId });
      }

      // 🧹 إشارة الإبطال للغرفة كلها — الذاكرة المشتقّة الخاطئة عند **الجميع** لا عند المنقولَين
      // فقط (خرائط الأدوار المكشوفة/المقصيين/المُسكتين، أحداث الصباح، الملاحظات، نوافذ القرار).
      // العقد: امحُ ما هو مفهرس بالمقاعد ← رحّل ملاحظاتك ← اسأل الخادم ← أعد الاشتقاق.
      const seatMap: Record<string, number> = {};
      for (const c of changes) seatMap[String(c.oldPhysicalId)] = c.newPhysicalId;
      io.to(data.roomId).emit('room:seats-remapped', {
        map: seatMap,
        swapped: !!occupant,
        at: Date.now(),
      });

      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);

      // 🔄 إعادة الدفع الخاصّة: كل لاعب متأثّر يستعيد دوره/فريقه/توأمه/عقوده، وتُعاد
      // خطوة الليل الجارية إلى السوكِت الصحيح — وإلا بقيت شاشة الطُّعم أو ضاعت الخطوة.
      await republishAfterSeatMove(io, data.roomId, state, socketChanges.map(sc => sc.newId));

      console.log(`🪑 Seat ${occupant ? 'swap' : 'move'} [${state.phase}]: #${data.fromPhysicalId} → #${toSeat}${occupant ? ` (تبادل مع «${occupant.name}»)` : ''}`);

      // 📋 سجلّ عمليات — النقل أثناء اللعب إجراء إداري حسّاس
      try {
        const { logStaffAction } = await import('../services/staff-action-log.service.js');
        logStaffAction({
          staffId: socket.data.authStaff?.id, staffUsername: socket.data.authStaff?.username, staffRole: socket.data.authStaff?.role,
          source: 'socket', action: 'socket:move-seat',
          details: { roomId: data.roomId, phase: state.phase, from: data.fromPhysicalId, to: toSeat,
            swappedWith: occupant?.name || null, moverName: mover.name, hazard: hazard?.kind || null },
        });
      } catch { /* غير حاجب */ }

      callback({ success: true, swapped: !!occupant, occupantName: occupant?.name || null });
      } finally {
        seatMoveInFlight.delete(data.roomId);
      }
    } catch (err: any) {
      seatMoveInFlight.delete(data.roomId);
      callback({ success: false, error: err.message });
    }
  });

  // ── ➕ إضافة مقاعد فارغة بعد مقعدٍ معيّن (طلب المالك 2026-10-30) ──
  // «أضف ٤ بعد ١٠»: كلّ من رقمه بعد ١٠ (لاعبون ومتفرّجون) يُزاح ٤، فيصير ١١ ⟵ ١٥ وتبقى ١١–١٤ فارغة،
  // وتكبر السعة بالقدر نفسه. عقد النقل نفسه: قفل السرّ، رصد القرار الجاري، ربطٌ عميق، DB، أجهزة.
  socket.on('room:insert-seats', async (data: {
    roomId: string;
    afterSeat: number;          // ٠ = قبل المقعد ١
    count: number;
    confirmHazard?: boolean;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });
      if (!toolsUnlocked(socket)) {
        return callback({ success: false, code: 'TOOLS_LOCKED', error: 'تعذّر تنفيذ الإضافة — مشكلة مؤقتة، حاول لاحقاً' });
      }
      if (seatMoveInFlight.has(data.roomId)) {
        return callback({ success: false, error: 'هناك عملية نقل جارية — انتظر لحظة' });
      }
      seatMoveInFlight.add(data.roomId);
      try {
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      const plan = planSeatInsert(state, data.afterSeat, data.count);
      if ('error' in plan) return callback({ success: false, error: plan.error });
      const { after, count, oldMax, newMax, changes } = plan;

      const hazard = changes.length ? detectSeatMoveHazard(state) : null;
      if (hazard?.blocking) return callback({ success: false, code: 'HAZARD_BLOCKED', error: hazard.message });
      if (hazard && !data.confirmHazard) {
        return callback({ success: false, code: 'HAZARD_CONFIRM', hazard: hazard.kind, error: hazard.message });
      }

      const idMap = applySeatInsert(state, plan);
      await setGameState(data.roomId, state);
      // 🔒 خريطة الإغلاق أُزيحت مع الكراسي، والمقاعد الجديدة مفتوحة — من ينتظر يعيد طلبه
      if (SeatLocks.readLocks(state)) await emitSeatLocks(io, data.roomId, (state as any).seatLocks);
      pokeSeatWaiters(io, data.roomId);
      const room = activeRooms.get(data.roomId);
      if (room) room.maxPlayers = newMax;

      if (state.sessionId) {
        await remapSessionPlayerSeats(state.sessionId, changes);
        await updateSessionMaxPlayers(state.sessionId, newMax);
      }
      await remapMafiaChatSeats(data.roomId, idMap);

      // الأجهزة: هويّة كلّ سوكِت لاعبٍ ومتفرّجٍ مُزاح (المطابقة قبل التعديل كي لا تُطابَق مرّتين)
      const [roomSockets, specSockets] = await Promise.all([
        io.in(data.roomId).fetchSockets(),
        io.in(spectatorRoom(data.roomId)).fetchSockets(),
      ]);
      const moved: Array<{ sk: any; oldId: number; newId: number }> = [];
      for (const sk of roomSockets) {
        const id = sk.data?.physicalId;
        if (sk.data?.role === 'player' && idMap.has(id)) moved.push({ sk, oldId: id, newId: idMap.get(id)! });
      }
      for (const sk of specSockets) {
        const id = sk.data?.physicalId;
        if (idMap.has(id)) sk.data.physicalId = idMap.get(id);
      }
      for (const m of moved) {
        m.sk.data.physicalId = m.newId;
        m.sk.emit('player:seat-changed', { oldPhysicalId: m.oldId, newPhysicalId: m.newId });
      }

      io.to(data.roomId).emit('room:seats-remapped', {
        map: Object.fromEntries(idMap), swapped: false, bulk: true, at: Date.now(),
      });
      io.to(data.roomId).emit('room:config-updated', { maxPlayers: newMax });
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
      if (moved.length) {
        try { await republishAfterSeatMove(io, data.roomId, state, moved.map(m => m.newId)); } catch {}
      }

      console.log(`🪑 Insert ${count} seat(s) after #${after} [${state.phase}]: ${changes.length} shifted, capacity ${oldMax} → ${newMax}`);
      try {
        const { logStaffAction } = await import('../services/staff-action-log.service.js');
        logStaffAction({
          staffId: socket.data.authStaff?.id, staffUsername: socket.data.authStaff?.username, staffRole: socket.data.authStaff?.role,
          source: 'socket', action: 'socket:insert-seats',
          details: { roomId: data.roomId, phase: state.phase, after, count, shifted: changes, oldMax, newMax, hazard: hazard?.kind || null },
        });
      } catch { /* غير حاجب */ }

      callback({ success: true, shifted: changes.length, maxPlayers: newMax });
      } finally {
        seatMoveInFlight.delete(data.roomId);
      }
    } catch (err: any) {
      seatMoveInFlight.delete(data.roomId);
      callback({ success: false, error: err.message });
    }
  });

  // ── صلاحية الليدر: تعديل/إضافة لاعب يدوياً ──
  // ══════════════════════════════════════════════════════
  // 🪄 أدواتُ المقاعد الجماعيّة (القرارات المقفلة ٣ · ٤ · ٥ · ٨)
  // ══════════════════════════════════════════════════════

  /** يطبّق دفعةَ تغييرات بعقد النقل الكامل: ربط عميق ← DB ← دردشة ← أجهزة ← بثّ. */
  async function applySeatChanges(
    roomId: string,
    changes: Array<{ oldPhysicalId: number; newPhysicalId: number }>,
    meta: { action: string; reason?: string | null; confirmHazard?: boolean },
  ): Promise<{ ok: true } | { ok: false; code?: string; error: string }> {
    const state = await getRoom(roomId);
    if (!state) return { ok: false, error: 'Room not found' };

    const actual = changes.filter(c => c.oldPhysicalId !== c.newPhysicalId);
    if (actual.length === 0) return { ok: true };

    const inPlay = state.phase !== Phase.LOBBY && state.phase !== Phase.ROLE_GENERATION && state.phase !== Phase.GAME_OVER;
    if (inPlay) {
      const hz = detectSeatMoveHazard(state);
      if (hz?.blocking) return { ok: false, code: 'HAZARD_BLOCKED', error: hz.message };
      if (hz && !meta.confirmHazard) return { ok: false, code: 'HAZARD_CONFIRM', error: hz.message };
    }

    const collision = validateRenumberChanges(state.players, actual);
    if (collision) return { ok: false, error: collision };

    const specSeats = new Set(getSpectators(state).map(sp => sp.physicalId));
    const hitSpec = actual.find(c => specSeats.has(c.newPhysicalId));
    if (hitSpec) return { ok: false, error: `المقعد ${hitSpec.newPhysicalId} محجوز لمتفرّج` };

    const idMap = new Map<number, number>(actual.map(c => [c.oldPhysicalId, c.newPhysicalId]));
    remapPhysicalIds(state, idMap);
    markLeaderSeated(state, idMap.values());
    await setGameState(roomId, state);
    if (state.sessionId) { try { await remapSessionPlayerSeats(state.sessionId, actual); } catch {} }

    const allSockets = await io.in(roomId).fetchSockets();
    const pending: Array<{ sk: any; oldId: number; newId: number }> = [];
    for (const c of actual) {
      for (const sk of allSockets) {
        if (sk.data.role === 'player' && sk.data.physicalId === c.oldPhysicalId) {
          pending.push({ sk, oldId: c.oldPhysicalId, newId: c.newPhysicalId });
        }
      }
    }
    for (const q of pending) {
      q.sk.data.physicalId = q.newId;
      q.sk.emit('player:seat-changed', { oldPhysicalId: q.oldId, newPhysicalId: q.newId });
    }

    io.to(roomId).emit('room:seats-remapped', {
      map: Object.fromEntries(idMap), swapped: actual.length > 1, bulk: true, at: Date.now(),
    });
    try { await remapMafiaChatSeats(roomId, idMap); } catch {}
    await emitStateSanitized(io, roomId, 'game:state-sync', state);
    try { await republishAfterSeatMove(io, roomId, state, actual.map(c => c.newPhysicalId)); } catch {}

    try {
      const { logStaffAction } = await import('../services/staff-action-log.service.js');
      logStaffAction({
        staffId: socket.data.authStaff?.id, staffUsername: socket.data.authStaff?.username, staffRole: socket.data.authStaff?.role,
        source: 'socket', action: meta.action,
        details: { roomId, phase: state.phase, changes: actual, reason: meta.reason || null },
      });
    } catch {}

    return { ok: true };
  }

  // ══ 🤝 هل يُلصق هذا النقلُ (أو التبادل) صاحبين لم يكونا متلاصقين؟ نصّ التأكيد أو null ══
  async function companionMoveWarning(state: any, from: number, to: number): Promise<string | null> {
    try {
      if (!(await companionsActiveFor(state))) return null;
      const occ = new Map<number, any>();
      for (const p of state.players || []) if (p.physicalId > 0) occ.set(p.physicalId, p);
      for (const sp of getSpectators(state)) if (sp.physicalId > 0) occ.set(sp.physicalId, sp);
      const mover = occ.get(from); if (!mover) return null;
      const other = occ.get(to);
      const index = await loadCompanionIndex({ activityId: state.activityId, cityId: state.cityId }, [...occ.values()]);
      const max = state.config.maxPlayers, pins = state.pinnedSeats || [];
      const after = new Map(occ);
      after.delete(from); after.delete(to);
      after.set(to, mover);
      if (other) after.set(from, other);
      const lines: string[] = [];
      // الجديد فقط: من صار ملاصقاً له ولم يكن قبل النقل
      const fresh = (who: any, was: number, now: number) => {
        const before = new Set(seatCompanionScore(index, was, who, occ, max, pins).touching.map(t => personKey(occ.get(t.seat))));
        const added = seatCompanionScore(index, now, who, after, max, pins).touching.filter(t => !before.has(personKey(after.get(t.seat))));
        if (added.length) lines.push(`«${who.name}» سيجلس بجانب ${added.map(t => `«${after.get(t.seat)?.name || '#' + t.seat}» (${KIND_AR[t.kind]})`).join(' و')}`);
      };
      fresh(mover, from, to);
      if (other) fresh(other, to, from);
      return lines.length ? `${lines.join('\n')} — انقل رغم ذلك؟` : null;
    } catch { return null; }
  }

  // ══ 🤝 بعد كلّ إجلاس: سطرٌ في seat_assignment_log، وقائمة الأصحاب المتلاصقين للّيدر ══
  async function afterSeatAssigned(roomId: string, st: any, who: any, seat: number, path: string, violations: string[], comp?: any) {
    try {
      let touching = 0;
      if (comp?.index && seat > 0) {
        const occ = new Map<number, any>();
        for (const p of st?.players || []) if (p.physicalId > 0 && p.physicalId !== seat) occ.set(p.physicalId, p);
        for (const sp of getSpectators(st)) if (sp.physicalId > 0 && sp.physicalId !== seat) occ.set(sp.physicalId, sp);
        touching = seatCompanionScore(comp.index, seat, who, occ, st.config.maxPlayers, st.pinnedSeats || []).touching.length;
      }
      logSeatAssignment({
        activityId: st?.activityId ?? null, sessionId: st?.sessionId ?? null, roomId,
        playerId: who?.playerId ?? null, name: who?.name ?? null, seat, path, touching, violations,
      });
      if (comp?.index) {
        const issues = await companionIssuesFor(st, comp.index);
        await emitTrustedOnly(io, roomId, 'leader:companion-issues', {
          issues: issues.map(i => ({ ...i, kindAr: KIND_AR[i.kind] })), at: Date.now(),
        });
      }
    } catch (e: any) { console.warn('⚠️ afterSeatAssigned:', e?.message); }
  }

  // ══ 📸 زاوية بلا تصوير — تنبيهات الليدر (المنطق في photo-zone.service) ══
  async function notifyPhotoZone(roomId: string, state: any, kind: 'outside' | 'changed' | 'changed-ok', seat: number, name?: string) {
    const { notifyPhotoZoneIO } = await import('../services/photo-zone.service.js');
    await notifyPhotoZoneIO(io, roomId, state, kind, seat, name);
  }
  async function afterZoneSeat(roomId: string, ctx: { anchor: number; pending: number }, noPhotoSeat: number | null, name?: string) {
    const { afterZoneSeatIO } = await import('../services/photo-zone.service.js');
    await afterZoneSeatIO(io, roomId, ctx, noPhotoSeat, name);
  }

  /** يبني بيانات الجلوس المُثراة + سياق التقييم لغرفةٍ كاملة (مشترك بين الاقتراح والتحذيرات). */
  async function buildSeatingContextFor(state: any) {
    const db = getDB();
    const dbById = new Map<number, any>();
    const ids = state.players.map((p: any) => p.playerId).filter((x: any) => typeof x === 'number' && x > 0);
    if (db && ids.length > 0) {
      try {
        const { inArray } = await import('drizzle-orm');
        const { players: pTable } = await import('../schemas/player.schema.js');
        const rows = await db.select({
          id: pTable.id, totalMatches: pTable.lifetimeMatches, rankRR: pTable.rankRR,
          rankTier: pTable.rankTier, genderConstraint: pTable.genderConstraint,
        }).from(pTable).where(inArray(pTable.id, ids));
        for (const r of rows) dbById.set(r.id, r);
      } catch {}
    }
    const toSeatData = (p: any) => {
      const d = p.playerId ? dbById.get(p.playerId) : undefined;
      return {
        playerId: p.playerId ?? null, phone: p.phone || '', name: p.name,
        gender: p.gender || 'MALE', totalMatches: d?.totalMatches || 0,
        activityCount: Math.floor((d?.totalMatches || 0) / 3),
        rankRR: d?.rankRR || 0, rankTier: d?.rankTier || 'INFORMANT',
        hasPenalty: (p.penalties || 0) > 0, physicalId: p.physicalId,
        seatHeld: !!p.seatHeld, genderConstraint: d?.genderConstraint || 'NONE',
        noPhoto: p.noPhoto === true,
      };
    };

    let affinityPairs = new Map<string, number>();
    try {
      affinityPairs = await buildAffinityPairs({
        sessionId: state.sessionId, activityId: state.activityId,
        people: state.players.map((p: any) => ({ playerId: p.playerId ?? null, phone: p.phone, name: p.name })),
      });
      const rules = await loadPairRules({ activityId: state.activityId, roomId: state.roomId });
      affinityPairs = mergeRulesIntoAffinity(affinityPairs, rules);
    } catch {}

    let seatingConfig: any = null;
    if (state.activityId && db) {
      try {
        const rows: any = await db.execute(sql`SELECT seat_constraints FROM activities WHERE id = ${state.activityId}`);
        seatingConfig = ((rows as any).rows || rows || [])[0]?.seat_constraints || null;
      } catch {}
    }
    if (!seatingConfig) seatingConfig = { engineEnabled: true, strictness: 'relaxed' };
    else seatingConfig.engineEnabled = true;

    // 🔴 الأزواجُ الممنوعة العالميّة من صفحة اللاعبين — قيدٌ صلب لا وزن.
    //    كان هذا المسار يقرأ `seat_constraints` وحدها ويتجاهلها، فتُحترَم
    //    حين ينضمّ اللاعب وتُتجاهَل حين يضغط الليدر «اقترح ترتيباً» — ويضع
    //    المحرّكُ زوجاً ممنوعاً متجاورَين وهو يظنّ نفسه محسناً.
    seatingConfig = await mergeGlobalBlockedPairs(seatingConfig);

    // 🤝 الأصحاب لا يتلاصقون — «رتّب» يفصلهم أوّلاً (حين يعمل المفتاح في هذا المكان)
    let companions: any = undefined;
    if (await companionsActiveFor(state)) {
      try {
        const people = [...state.players, ...getSpectators(state)];
        companions = { index: await loadCompanionIndex({ activityId: state.activityId, cityId: state.cityId }, people) };
      } catch {}
    }

    // 📸 «رتّب» يبني الكتلة أوّلاً عند مرساتها ثمّ يوزّع الباقين (القرار ٧)
    let photoZone: { anchor: number; pending: number } | undefined;
    try {
      const { zoneCtxFor } = await import('../services/photo-zone.service.js');
      photoZone = (await zoneCtxFor(state)) || undefined;
    } catch {}

    return {
      toSeatData,
      seatingConfig,
      context: {
        photoZone,
        maxPlayers: state.config.maxPlayers,
        sessionId: state.sessionId,
        penaltyNeighborHistory: new Map<string, number>(),
        constraintParams: {},
        pinnedSeats: (state as any).pinnedSeats || [],
        reservedTailSeats: (state as any).reservedTailSeats || 0,
        doorSeats: (state as any).doorSeats || [],
        affinityPairs,
        closedSeats: SeatLocks.closedChairs(state),   // 🔒 «رتّب» يتجنّب المغلق ما دام في المفتوح متّسع
        companions,
      },
    };
  }

  // ── 🪄 «رتّب تلقائيّاً»: اقتراحٌ بمعاينة ثمّ تطبيقٌ ذرّيّ (S2) ──
  // القرار المقفل ٨: المقاعد ثابتة عبر الليلة، وهذا الزرّ يدويّ يظهر عند وجود تعارض.
  // القرار المقفل ٥: بلا رقمٍ سرّيّ في اللوبي (مع سجلّ موظّفين لكلّ عمليّة).
// 📐 قراءةُ هندسة القالب وحدها — بلا أيّ أثرٍ على حالة الغرفة.
// (نظيرتُها loadSeatTemplateIntoState تكتب السعةَ والتثبيتَ والأبواب، وهذا
//  ما لا نريده لمجرّد عرض خريطة.)
async function readSeatLayoutOnly(activityId: any): Promise<any> {
  const db = getDB();
  if (!activityId || !db) return null;
  try {
    const [actRow] = await db.execute(sql`
      SELECT seat_template_id FROM activities WHERE id = ${activityId} LIMIT 1
    `).then((r: any) => (r.rows || r || []));
    if (!actRow?.seat_template_id) return null;
    const [tplRow] = await db.execute(sql`
      SELECT total_seats, layout_config FROM seat_templates
      WHERE id = ${actRow.seat_template_id} AND deleted_at IS NULL LIMIT 1
    `).then((r: any) => (r.rows || r || []));
    if (!tplRow) return null;
    const layout = typeof tplRow.layout_config === 'string'
      ? (tplRow.layout_config ? JSON.parse(tplRow.layout_config) : null)
      : tplRow.layout_config;
    if (!layout || layout.shape !== 'rectangle' || !layout.sides) return null;
    return {
      shape: 'rectangle',
      sides: layout.sides,
      numbering: layout.numbering || { start: null, direction: 'cw' },
      doors: Array.isArray(layout.doors) ? layout.doors : [],
      totalSeats: Number(tplRow.total_seats || 0),
    };
  } catch { return null; }
}

  // ── 🏛️ تخطيطُ القاعة الهندسيّ (للخريطة ثلاثيّة الأبعاد عند الليدر) ──
  // غرفٌ أُنشئت قبل إضافة `seatLayout` لا تحمله، فنقرأه هنا مرّةً ونُثبّته في
  // الحالة كي تحمله كلُّ مزامنةٍ بعدها. ليس مساراً ساخناً: يُنادى عند فتح
  // تبويب الخريطة لا مع كلّ تحديث.
  socket.on('room:get-seat-layout', async (data: { roomId: string }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // 🔴 قراءةٌ محضة — لا تستدعي loadSeatTemplateIntoState هنا مهما بدا مغرياً:
      //    تلك تُعيد ضبط السعة والتثبيت والأبواب من القالب. غرفةٌ رفع ليدرُها
      //    السعةَ يدويّاً فوق كراسي القالب وأجلس لاعبين في المقاعد الزائدة
      //    كانت ستفقدهم لمجرّد أنّه فتح تبويب الخريطة.
      if ((state as any).seatLayout === undefined) {
        (state as any).seatLayout = await readSeatLayoutOnly(state.activityId);
        await setGameState(state.roomId, state);
      }
      return callback({
        success: true,
        seatLayout: (state as any).seatLayout || null,
        doorSeats: (state as any).doorSeats || [],
        reservedTailSeats: (state as any).reservedTailSeats || 0,
        pinnedSeats: (state as any).pinnedSeats || [],
        maxPlayers: state.config.maxPlayers,
      });
    } catch (e: any) {
      return callback({ success: false, error: e.message });
    }
  });

  // 🤝 الأصحاب المتلاصقون الآن (لوحة الوصول عند الليدر) — قائمة فارغة حين يكون المفتاح مطفأً
  socket.on('room:companion-issues', async (data: { roomId: string }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback?.({ success: false, error: 'Only leader' });
      const state = await getRoom(data.roomId);
      if (!state) return callback?.({ success: false, error: 'Room not found' });
      const on = await companionsActiveFor(state);
      const issues = on ? await companionIssuesFor(state) : [];
      return callback?.({ success: true, enabled: on, issues: issues.map(i => ({ ...i, kindAr: KIND_AR[i.kind] })) });
    } catch (e: any) {
      return callback?.({ success: false, error: e.message });
    }
  });

  socket.on('room:reshuffle-seats', async (data: {
    roomId: string; dryRun?: boolean; lockedSeats?: number[];
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // ⚠️ إعادةُ ترتيبٍ شاملة أثناء اللعب تُغيّر جيرانَ القنبلة وأهدافَ الليل دفعةً
      //    واحدة — تبقى محصورةً في نوافذ إدارة الروستر.
      if (state.phase !== Phase.LOBBY && state.phase !== Phase.ROLE_GENERATION && state.phase !== Phase.GAME_OVER) {
        return callback({ success: false, error: 'إعادة الترتيب متاحة في اللوبي أو بعد انتهاء اللعبة فقط' });
      }
      if (seatMoveInFlight.has(data.roomId)) {
        return callback({ success: false, error: 'هناك عملية نقل جارية — أعد المحاولة' });
      }

      const { toSeatData, seatingConfig, context } = await buildSeatingContextFor(state);
      const lockedIds = new Set<number>(data.lockedSeats || []);
      const locked = new Map<number, any>();
      const movable: any[] = [];
      for (const p of state.players) {
        // المحجوز والمجمّد ومن قفله الليدر لا يتحرّكون
        if (p.seatHeld || p.frozen || lockedIds.has(p.physicalId)) locked.set(p.physicalId, toSeatData(p));
        else movable.push(toSeatData(p));
      }
      // 👁️ مقاعد المتفرّجين مشغولة ولا تدخل التوزيع
      for (const sp of getSpectators(state)) {
        if (sp.physicalId > 0 && !locked.has(sp.physicalId)) {
          locked.set(sp.physicalId, {
            playerId: sp.playerId ?? null, phone: sp.phone || '', name: sp.name,
            gender: sp.gender || 'MALE', totalMatches: 0, activityCount: 0,
            rankRR: 0, rankTier: 'INFORMANT', physicalId: sp.physicalId, genderConstraint: 'NONE',
            noPhoto: (sp as any).noPhoto === true,
          });
        }
      }

      if (movable.length === 0) return callback({ success: false, error: 'لا يوجد لاعبون قابلون للنقل' });

      const before = countAdjacencyIssues(state, context.affinityPairs);
      const result = reshuffleSeating({
        maxPlayers: state.config.maxPlayers,
        players: movable,
        seatingConfig,
        context: context as any,
        lockedSeats: locked,
      });

      const changes = result.arrangement
        .filter(a => a.fromSeat && a.fromSeat !== a.seatNumber && !locked.has(a.fromSeat))
        .map(a => ({ oldPhysicalId: a.fromSeat as number, newPhysicalId: a.seatNumber }));

      const preview = changes.map(c => {
        const pl = state.players.find((x: any) => x.physicalId === c.oldPhysicalId);
        return { from: c.oldPhysicalId, to: c.newPhysicalId, name: pl?.name || '' };
      });

      // 📸 الكتلة قبل الترتيب وبعده — تُعرض في المعاينة («مقطّعة ٣ ⟵ متّصلة ✓»)
      let zone: any = undefined;
      if ((context as any).photoZone) {
        try {
          const { zoneOccupancy } = await import('../services/photo-zone.service.js');
          const { breaksZone, zoneReport } = await import('../game/seating/photo-zone.js');
          const occ = zoneOccupancy(state);
          const map = new Map<number, number>(changes.map(c => [c.oldPhysicalId, c.newPhysicalId]));
          const z = breaksZone(occ, map, (context as any).photoZone, state.config.maxPlayers);
          const moved = new Map<number, any>();
          for (const [seat, o] of occ) moved.set(map.get(seat) ?? seat, o);
          zone = { segmentsBefore: z.before, segmentsAfter: z.after, labelAfter: zoneReport(moved, (context as any).photoZone, state.config.maxPlayers).label };
        } catch {}
      }

      // 🤝 الأصحاب المتلاصقون قبل الترتيب وبعده
      let comp: any = undefined;
      if ((context as any).companions) {
        try {
          const idx = (context as any).companions.index;
          const map = new Map<number, number>(changes.map(c => [c.oldPhysicalId, c.newPhysicalId]));
          const moved = { ...state, players: state.players.map((p: any) => ({ ...p, physicalId: map.get(p.physicalId) ?? p.physicalId })) };
          const b = await companionIssuesFor(state, idx), a = await companionIssuesFor(moved, idx);
          comp = { before: b.length, after: a.length, left: a.map(i => ({ ...i, kindAr: KIND_AR[i.kind] })) };
        } catch {}
      }

      if (data.dryRun !== false) {
        return callback({
          success: true, dryRun: true, changes: preview,
          violationsBefore: before, violationsAfter: result.violations.length,
          score: Number(result.totalScore.toFixed(2)),
          ...(zone ? { zone } : {}),
          ...(comp ? { companions: comp } : {}),
        });
      }

      if (changes.length === 0) return callback({ success: true, applied: 0, changes: [] });
      seatMoveInFlight.add(data.roomId);
      let res;
      try {
        res = await applySeatChanges(data.roomId, changes, { action: 'socket:reshuffle-seats', reason: 'auto-arrange' });
      } finally {
        seatMoveInFlight.delete(data.roomId);
      }
      if (!res.ok) return callback({ success: false, code: (res as any).code, error: (res as any).error });
      for (const c of preview) logSeatAssignment({
        activityId: state.activityId ?? null, sessionId: state.sessionId ?? null, roomId: data.roomId,
        playerId: state.players.find((x: any) => x.physicalId === c.from)?.playerId ?? null, name: c.name,
        seat: c.to, path: 'reshuffle',
      });
      if (comp) {
        try {
          const st = await getRoom(data.roomId);
          if (st) await emitTrustedOnly(io, data.roomId, 'leader:companion-issues', {
            issues: (await companionIssuesFor(st, (context as any).companions.index)).map(i => ({ ...i, kindAr: KIND_AR[i.kind] })), at: Date.now(),
          });
        } catch {}
      }
      return callback({ success: true, applied: changes.length, changes: preview, ...(comp ? { companions: comp } : {}) });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ══════════════════════════════════════════════════════
  // 📸 زاوية بلا تصوير — أحداث اللاعب والليدر (2026-11-01)
  // ══════════════════════════════════════════════════════

  /** شاغل المقعد (لاعب أو متفرّج) */
  const zoneSeatOwner = (state: any, seat: number): any =>
    state.players.find((p: any) => p.physicalId === seat) || getSpectators(state).find((sp: any) => sp.physicalId === seat) || null;

  // ── اللاعب يغيّر رأيه من داخل الغرفة: يُحفظ في حسابه ويُعلَّم في الغرفة، ولا يُنقل (القرار ٦) ──
  socket.on('room:set-photo-consent', async (data: { roomId: string; photoConsent: boolean }, callback?: Function) => {
    const cb = typeof callback === 'function' ? callback : () => {};
    try {
      if (typeof data?.photoConsent !== 'boolean') return cb({ success: false, error: 'photoConsent مطلوب' });
      const pz = await import('../services/photo-zone.service.js');
      const stZ = await getRoom(data.roomId);
      if (!stZ || !(await pz.zoneEnabledFor(stZ))) return cb({ success: false, code: 'DISABLED', error: 'الميزة غير مفعّلة' });
      const authId: number | undefined = (socket.data as any)?.authPlayer?.playerId;
      // 🔒 المقعد من المقبس نفسه (عُيّن عند الانضمام) — لا من الجسم
      const seat = Number(socket.data?.physicalId) || 0;
      if (socket.data?.roomId !== data.roomId || !seat) return cb({ success: false, error: 'لست في هذه الغرفة' });
      const stored = await pz.readPhotoConsent(authId);
      if (authId && !(stored.isMinor && data.photoConsent)) await pz.recordPhotoConsent(authId, data.photoConsent, 'room', { roomId: data.roomId });
      const noPhoto = pz.effectiveNoPhoto({ consent: data.photoConsent, isMinor: stored.isMinor });
      const { withRoomLock } = await import('../game/state.js');
      const res = await withRoomLock(data.roomId, async () => {
        const st = await getRoom(data.roomId);
        if (!st) return null;
        const owner = zoneSeatOwner(st, seat);
        if (!owner) return null;
        const changed = (owner.noPhoto === true) !== noPhoto;
        owner.noPhoto = noPhoto;
        if (changed) await setGameState(data.roomId, st);
        return { st, owner, changed };
      });
      if (!res) return cb({ success: false, error: 'لم يُعثر على مقعدك' });
      if (res.changed) {
        await emitStateSanitized(io, data.roomId, 'game:state-sync', res.st);
        await notifyPhotoZone(data.roomId, res.st, noPhoto ? 'changed' : 'changed-ok', seat, res.owner.name);
      }
      cb({ success: true, noPhoto, isMinor: stored.isMinor });
    } catch (e: any) { cb({ success: false, error: e.message }); }
  });

  // ── الليدر يعلّم لاعباً (أو متفرّجاً) — للّيلة، ويُحفظ في حساب البالغ ──
  socket.on('room:set-no-photo', async (data: { roomId: string; physicalId: number; noPhoto: boolean }, callback?: Function) => {
    const cb = typeof callback === 'function' ? callback : () => {};
    try {
      if (socket.data.role !== 'leader') return cb({ success: false, error: 'Only leader' });
      if (typeof data?.noPhoto !== 'boolean') return cb({ success: false, error: 'noPhoto مطلوب' });
      const { withRoomLock } = await import('../game/state.js');
      const res = await withRoomLock(data.roomId, async () => {
        const st = await getRoom(data.roomId);
        if (!st) return null;
        const owner = zoneSeatOwner(st, Number(data.physicalId));
        if (!owner) return null;
        owner.noPhoto = data.noPhoto;
        await setGameState(data.roomId, st);
        return { st, owner };
      });
      if (!res) return cb({ success: false, error: 'المقعد فارغ' });
      if (res.owner.playerId) {
        const pz = await import('../services/photo-zone.service.js');
        const acc = await pz.readPhotoConsent(res.owner.playerId);
        // القاصر: قرار الليدر للّيلة وحدها (وليّه حاضر مثلاً) — لا يُكتب على حسابه
        if (!acc.isMinor) { try { await pz.recordPhotoConsent(res.owner.playerId, !data.noPhoto, 'leader', { roomId: data.roomId, staffId: socket.data.authStaff?.id ?? null }); } catch {} }
      }
      await emitStateSanitized(io, data.roomId, 'game:state-sync', res.st);
      if (data.noPhoto) await notifyPhotoZone(data.roomId, res.st, 'outside', Number(data.physicalId), res.owner.name);
      cb({ success: true });
    } catch (e: any) { cb({ success: false, error: e.message }); }
  });

  // ── 🔒 إغلاق المقاعد — تحكّم الليدر الكامل (seat-locks.ts) ──
  //   save      «تمّ» في المحرّر: خريطةٌ كاملة {كرسيّ: 0 دائم | n دفعة} + القاعدة
  //   patch     لمسةٌ من لوح المقعد: {كرسيّ: null يفتح | 0 | n}
  //   rule      {mode: auto|ask|off, threshold}
  //   open-next افتح الدفعة التالية الآن · undo تراجع عن آخر فتح · later «لاحقاً» على شريط السؤال
  // في كلّ المراحل: لا يحرّك أحداً ولا يمسّ اللعبة — أثره على من يصل بعده فقط.
  socket.on('room:seat-locks', async (data: {
    roomId: string; op: 'save' | 'patch' | 'rule' | 'open-next' | 'undo' | 'later';
    map?: Record<string, number | null>; patch?: Record<string, number | null>;
    rule?: { mode?: string; threshold?: number };
  }, callback?: Function) => {
    const cb = typeof callback === 'function' ? callback : () => {};
    try {
      if (socket.data.role !== 'leader') return cb({ success: false, error: 'Only leader' });
      const { withRoomLock } = await import('../game/state.js');
      const now = Date.now();
      const out = await withRoomLock(data.roomId, async () => {
        const cur: any = await getRoom(data.roomId);
        if (!cur) return { err: 'Room not found' } as const;
        let opened: number[] = [];
        let reclosed: number[] = [];
        switch (data.op) {
          case 'save': opened = SeatLocks.saveLocks(cur, data.map, data.rule).opened; break;
          case 'patch': opened = SeatLocks.patchLocks(cur, data.patch).opened; break;
          case 'rule': {
            const l = SeatLocks.ensureLocks(cur);
            l.rule = SeatLocks.normalizeRule(data.rule);
            l.origin = 'leader';
            l.snoozed = false;
            break;
          }
          case 'open-next':
            opened = SeatLocks.openNextBatch(cur, now);
            if (!opened.length) return { err: 'لا دفعة مغلقة باقية' } as const;
            break;
          case 'undo': reclosed = SeatLocks.undoLastOpen(cur); break;
          case 'later': {
            const l = SeatLocks.ensureLocks(cur);
            l.pending = false;
            l.snoozed = true;
            break;
          }
          default: return { err: 'عمليّة غير معروفة' } as const;
        }
        // بعد تعديلٍ يدويّ تُفحص القاعدة (قد يكون المفتوح الباقي عند العتبة أصلاً) —
        // عدا «تراجع» و«لاحقاً»: كلاهما قرارٌ بألّا يُفتح شيءٌ الآن.
        let auto: number[] = [];
        if (data.op === 'save' || data.op === 'patch' || data.op === 'rule') auto = SeatLocks.ruleCheck(cur, now).opened;
        SeatLocks.pruneWaiters(cur, now);
        await setGameState(data.roomId, cur);
        return { locks: cur.seatLocks, opened, reclosed, auto };
      });
      if ('err' in out) return cb({ success: false, error: out.err });

      const allOpened = [...out.opened, ...out.auto];
      await emitSeatLocks(io, data.roomId, out.locks,
        out.auto.length ? { type: 'opened', chairs: out.auto, by: 'auto' }
          : out.reclosed.length ? { type: 'reclosed', chairs: out.reclosed, by: 'leader' } : null);
      if (allOpened.length) pokeSeatWaiters(io, data.roomId);
      console.log(`🔒 [seat-locks] ${data.op} room=${data.roomId} opened=[${allOpened.join(',')}] reclosed=[${out.reclosed.join(',')}]`);
      cb({ success: true, seatLocks: out.locks, opened: out.opened, autoOpened: out.auto, reclosed: out.reclosed });
    } catch (e: any) { cb({ success: false, error: e.message }); }
  });

  // ── ⚓ مرساة الزاوية للّيلة (null = عُد لمرساة القالب) ──
  socket.on('room:set-photo-anchor', async (data: { roomId: string; anchor: number | null }, callback?: Function) => {
    const cb = typeof callback === 'function' ? callback : () => {};
    try {
      if (socket.data.role !== 'leader') return cb({ success: false, error: 'Only leader' });
      const pz = await import('../services/photo-zone.service.js');
      const { withRoomLock } = await import('../game/state.js');
      const n0 = Number((await getRoom(data.roomId))?.config?.maxPlayers) || 27;
      const a = Number(data.anchor);
      if (data.anchor != null && !(Number.isFinite(a) && a >= 1 && a <= n0)) return cb({ success: false, error: 'رقم مقعد غير صالح' });
      const st = await withRoomLock(data.roomId, async () => {
        const cur: any = await getRoom(data.roomId);
        if (!cur) return null;
        if (data.anchor == null) delete cur.photoAnchor;
        else cur.photoAnchor = Math.floor(a);
        await setGameState(data.roomId, cur);
        return cur;
      });
      if (!st) return cb({ success: false, error: 'Room not found' });
      // المنتظرون يُعاد عدّهم، والختم تحت القفل نفسه (afterZoneSeatIO) ثمّ البثّ
      pz.forgetPending(data.roomId);
      const ctx = await pz.zoneCtxFor(st);
      if (ctx) await pz.afterZoneSeatIO(io, data.roomId, ctx, null);
      const fresh = await getRoom(data.roomId);
      if (fresh) await emitStateSanitized(io, data.roomId, 'game:state-sync', fresh);
      cb({ success: true, anchor: pz.anchorOf(fresh || st) });
    } catch (e: any) { cb({ success: false, error: e.message }); }
  });

  // ── 🧩 إصلاح الكتلة بلمسة: ينقل رافضاً خارجها إلى طرفها (تبديلٌ مع قابل إن لزم) ──
  // يعيد الخادم حساب الاقتراح بنفسه ولا يثق بأرقام العميل — ثمّ عقد النقل الكامل.
  // مثل «افصل» و«رتّب»: بلا سرّ في نوافذ الروستر، وبالسرّ أثناء اللعب (القرار المقفل ٥).
  socket.on('room:photo-zone-fix', async (data: { roomId: string; physicalId?: number; confirmHazard?: boolean }, callback?: Function) => {
    const cb = typeof callback === 'function' ? callback : () => {};
    try {
      if (socket.data.role !== 'leader') return cb({ success: false, error: 'Only leader' });
      const state = await getRoom(data.roomId);
      if (!state) return cb({ success: false, error: 'Room not found' });
      const inPlay = state.phase !== Phase.LOBBY && state.phase !== Phase.ROLE_GENERATION && state.phase !== Phase.GAME_OVER;
      if (inPlay && !toolsUnlocked(socket)) return cb({ success: false, code: 'TOOLS_LOCKED', error: 'الأدوات مقفلة — أدخل الرقم السرّي' });
      if (seatMoveInFlight.has(data.roomId)) return cb({ success: false, error: 'هناك عملية نقل جارية — أعد المحاولة' });

      const pz = await import('../services/photo-zone.service.js');
      const { suggestFix } = await import('../game/seating/photo-zone.js');
      const ctx = await pz.zoneCtxFor(state);
      if (!ctx) return cb({ success: false, code: 'DISABLED', error: 'الميزة غير مفعّلة' });
      const n = state.config.maxPlayers;
      const occ = pz.zoneOccupancy(state);
      const report = pz.roomZoneReport(state, ctx);
      const from = Number(data.physicalId) || report.outside[0] || 0;
      if (!from || !report.outside.includes(from)) return cb({ success: true, applied: 0, report });
      // المتفرّج لا ينقله applySeatChanges (مقعده محجوز) — يُصلح بعد ترقيته
      const specSeats = new Set(getSpectators(state).map(sp => sp.physicalId));
      if (specSeats.has(from)) return cb({ success: false, code: 'SPECTATOR', error: 'متفرّج — يُصلح مقعده عند دخوله اللعبة' });
      const fix = suggestFix(from, occ, ctx, n, (s) => !specSeats.has(s));
      if (!fix) return cb({ success: false, code: 'NO_FIX', error: 'لا مقعد ملاصق للزاوية يمكن تحريره — انقل يدويّاً', report });

      const changes = fix.swapWith
        ? [{ oldPhysicalId: fix.from, newPhysicalId: fix.to }, { oldPhysicalId: fix.to, newPhysicalId: fix.from }]
        : [{ oldPhysicalId: fix.from, newPhysicalId: fix.to }];
      seatMoveInFlight.add(data.roomId);
      let res;
      try {
        res = await applySeatChanges(data.roomId, changes, { action: 'socket:photo-zone-fix', reason: 'photo-zone', confirmHazard: data.confirmHazard });
      } finally { seatMoveInFlight.delete(data.roomId); }
      if (!res.ok) return cb({ success: false, code: (res as any).code, error: (res as any).error });
      const after = await getRoom(data.roomId);
      cb({ success: true, applied: changes.length, fix, report: after ? pz.roomZoneReport(after, ctx) : null });
    } catch (e: any) { cb({ success: false, error: e.message }); }
  });

  // ── ✂️ «افصل هذين» (S5 · القرار المقفل ٤: الافتراضيّ «دائم») ──
  socket.on('room:separate-pair', async (data: {
    roomId: string;
    aPhysicalId: number;
    bPhysicalId: number;
    scope?: 'room' | 'activity' | 'global';
    autoMove?: boolean;
    confirmHazard?: boolean;
    reason?: string;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      const a = state.players.find((p: any) => p.physicalId === data.aPhysicalId);
      const b = state.players.find((p: any) => p.physicalId === data.bPhysicalId);
      if (!a || !b) return callback({ success: false, error: 'أحد اللاعبَين غير موجود' });

      // 🔐 القرار المقفل ٥: بلا سرّ في نوافذ إدارة الروستر، وبالسرّ أثناء اللعب.
      const inPlay = state.phase !== Phase.LOBBY && state.phase !== Phase.ROLE_GENERATION && state.phase !== Phase.GAME_OVER;
      if (inPlay && !toolsUnlocked(socket)) {
        return callback({ success: false, code: 'TOOLS_LOCKED', error: 'الأدوات مقفلة — أدخل الرقم السرّي' });
      }

      // 📏 القاعدة تُخزَّن بالهويّة لا بالمقعد: المقاعد تتغيّر، والأشخاص لا.
      const scope = data.scope || 'global';   // ← الافتراضيّ «دائم» بقرار المالك
      const keyA = personKey({ playerId: a.playerId, phone: a.phone, name: a.name });
      const keyB = personKey({ playerId: b.playerId, phone: b.phone, name: b.name });
      const saved = await upsertPairRule({
        // ⚖️ «يثرثران» ليست عداوة: تُسجَّل تباعداً مرناً لا منعاً صارماً، وإلّا تراكمت
        //    أزواجٌ صارمة دائمة حتّى تعجز الغرفة الممتلئة عن الحلّ فتُجلسهم متجاورين بصمت.
        kind: 'separate',
        personA: keyA, personB: keyB, nameA: a.name, nameB: b.name,
        weight: 1.0, scope,
        activityId: scope === 'activity' ? (state.activityId ?? null) : null,
        roomId: scope === 'room' ? data.roomId : null,
        source: 'leader',
        reason: data.reason || null,
        createdBy: socket.data.authStaff?.id ?? null,
        expiresAt: null,
      });

      // ══ 🚫 «دائماً» ⇒ منعٌ صلب في blocked_pairs (قرار المالك) ══
      //
      // كان النطاقُ «دائماً» يُسجَّل وزناً ليّناً كبقيّة النطاقات، فيبقى أضعفَ
      // ممّا يُسجّله المالك بيده في صفحة اللاعبين رغم أنّ الكلمة نفسها.
      // الآن يكتب في الجدول نفسِه فيصير قيداً لا يُخرَق.
      //
      // 🔴 والوزنُ الليّن يبقى معه لا بدلاً منه: القيدُ الصلب يمنع التجاور،
      //    والوزنُ يُبقي الزوجَ ظاهراً في لوحة التعارضات وفي ترجيح المسافة.
      //
      // ⚠️ والحارسُ الذي دفع للتصميم الليّن أوّلاً ما زال قائماً: أزواجٌ صلبةٌ
      //    متراكمة قد تجعل غرفةً ممتلئة غيرَ قابلةٍ للحلّ. لا تُبتلع تلك
      //    الحالة — المحرّك يُرجع constraintViolation والليدر يُنبَّه بـ
      //    `leader:seat-constraint-warning`، فيرى أنّ القيد خُرق ولا يُفاجأ.
      let hardBlocked = false;
      let hardSkip: string | null = null;
      if (scope === 'global') {
        const db = getDB();
        if (!db) hardSkip = 'قاعدة البيانات غير متاحة';
        else if (!a.playerId || !b.playerId) {
          // الجدولُ يفهرس بالمعرّف، فمن لا حساب له لا يُسجَّل فيه
          hardSkip = 'أحدهما بلا حساب — سُجّل تباعداً مرناً فقط';
        } else {
          try {
            await db.execute(sql`
              INSERT INTO blocked_pairs
                (player1_id, player1_phone, player1_name, player2_id, player2_phone, player2_name, reason, created_by)
              VALUES (${a.playerId}, ${a.phone || ''}, ${a.name || ''},
                      ${b.playerId}, ${b.phone || ''}, ${b.name || ''},
                      ${data.reason || 'فُصلا من لوحة الليلة'},
                      ${socket.data.authStaff?.id ?? null})
              ON CONFLICT DO NOTHING
            `);
            hardBlocked = true;
          } catch (e: any) {
            hardSkip = e.message;
            console.warn('⚠️ [separate-pair] تعذّر المنع الصلب:', e.message);
          }
        }
      }

      let moved: { from: number; to: number } | null = null;
      if (data.autoMove !== false) {
        // أفضل وجهة للطرف الثاني: أبعد مقعدٍ فارغ عن الأوّل (أو تبديل إن امتلأت)
        const taken = new Set<number>([
          ...state.players.map((p: any) => p.physicalId),
          ...getSpectators(state).map(sp => sp.physicalId),
        ]);
        const cap = state.config.maxPlayers;
        let best = 0, bestDist = -1;
        // 📸 الزاوية أوّلاً: الرافض يُفصل **داخل** الكتلة (على بُعد مقعدين على الأقلّ)، والقابل خارجها
        const zp = (state as any).photoZone?.on ? (state as any).photoZone : null;
        let bestZone = Infinity;
        const occ = new Map<number, { noPhoto?: boolean }>();
        if (zp) {
          for (const pp of state.players as any[]) if (pp.physicalId !== b.physicalId) occ.set(pp.physicalId, { noPhoto: pp.noPhoto === true });
          for (const sp of getSpectators(state)) occ.set(sp.physicalId, { noPhoto: (sp as any).noPhoto === true });
        }
        for (let seat = 1; seat <= cap; seat++) {
          if (taken.has(seat)) continue;
          const d = Math.min(Math.abs(seat - a.physicalId), cap - Math.abs(seat - a.physicalId));
          if (zp) {
            if (d < 2) continue;      // الفصل نفسه أوّلاً: لا وجهة ملاصقة للأوّل
            const zr = zoneRank(seat, (b as any).noPhoto === true, occ, { anchor: Number(zp.anchor) || 1, pending: Number(zp.pending) || 0 }, cap);
            if (zr < bestZone || (zr === bestZone && d > bestDist)) { bestZone = zr; bestDist = d; best = seat; }
            continue;
          }
          if (d > bestDist) { bestDist = d; best = seat; }
        }
        if (best > 0) {
          const res = await applySeatChanges(
            data.roomId,
            [{ oldPhysicalId: b.physicalId, newPhysicalId: best }],
            { action: 'socket:separate-pair', reason: `separate ${a.name}/${b.name}`, confirmHazard: data.confirmHazard },
          );
          if (!res.ok) return callback({ success: false, code: (res as any).code, error: (res as any).error, ruleSaved: saved });
          moved = { from: b.physicalId, to: best };
        }
      }

      return callback({ success: true, ruleSaved: saved, scope, moved, hardBlocked, hardSkip });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── 👁️ إدارة المتفرّجين عند الليدر ──
  socket.on('room:remove-spectator', async (data: { roomId: string; physicalId: number }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });
      const before = getSpectators(state).length;
      (state as any).spectators = getSpectators(state).filter(sp => sp.physicalId !== data.physicalId);
      if (getSpectators(state).length === before) return callback({ success: false, error: 'المتفرّج غير موجود' });
      await setGameState(data.roomId, state);
      await emitTrustedOnly(io, data.roomId, 'room:spectator-removed', { physicalId: data.physicalId, waitingCount: getSpectators(state).length });
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
      const sockets = await io.in(spectatorRoom(data.roomId)).fetchSockets();
      for (const sk of sockets) if (sk.data.physicalId === data.physicalId) { sk.emit('spectator:removed', {}); sk.leave(spectatorRoom(data.roomId)); }
      callback({ success: true, waitingCount: getSpectators(state).length });
    } catch (err: any) { callback({ success: false, error: err.message }); }
  });

  // ── ✅ «أدخله الآن» أثناء ربط الأدوار قبل اعتمادها (القرار المقفل ٧) ──
  // لا إدخال تلقائيّ: الزرّ للّيدر وحده، وما دام rolesConfirmed=false فلا سرّ عند أحد.
  socket.on('setup:admit-spectator', async (data: { roomId: string; physicalId: number }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });
      if (state.rolesConfirmed) {
        return callback({ success: false, error: 'اعتُمدت الأدوار — ينتظر اللعبة القادمة' });
      }
      if (state.phase !== Phase.ROLE_BINDING && state.phase !== Phase.ROLE_GENERATION) {
        return callback({ success: false, error: 'الإدخال الفوريّ متاح قبل اعتماد الأدوار فقط' });
      }
      const spec = getSpectators(state).find(sp => sp.physicalId === data.physicalId);
      if (!spec) return callback({ success: false, error: 'المتفرّج غير موجود' });
      if (state.players.some((p: any) => p.physicalId === spec.physicalId)) {
        return callback({ success: false, error: 'المقعد صار مشغولاً' });
      }

      // نفسُ التعويض في «أدخله الآن» — المسارُ الثاني للترقية
      const look = spec.avatarUrl ? null : await fetchAppearance(spec.playerId);
      state.players.push({
        physicalId: spec.physicalId, name: spec.name, phone: spec.phone ?? null,
        dob: spec.dob ?? null, gender: spec.gender ?? null, playerId: spec.playerId ?? null,
        role: null, isAlive: true, isSilenced: false, justificationCount: 0,
        addedBy: spec.addedBy || 'self',
        avatarUrl: spec.avatarUrl ?? look?.avatarUrl ?? null,
        rankTier: spec.rankTier ?? look?.rankTier ?? null,
        cosmetics: spec.cosmetics ?? look?.cosmetics ?? null,
        isConnected: true, penalties: 0,
        ...((spec as any).noPhoto !== undefined ? { noPhoto: (spec as any).noPhoto === true } : {}),
      } as any);
      state.players.sort((a: any, b: any) => a.physicalId - b.physicalId);
      (state as any).spectators = getSpectators(state).filter(sp => sp.physicalId !== data.physicalId);
      // مجمّع الأدوار يكبر بمواطن، وتسقط المصادقة كي يعيد الليدر الاعتماد
      if (Array.isArray(state.rolesPool) && state.rolesPool.length > 0) {
        state.rolesPool.push('CITIZEN' as any);
      }
      state.rolesConfirmed = false;
      await setGameState(data.roomId, state);

      if (state.sessionId) {
        try { await addPlayerToSession(state.sessionId, spec.physicalId, spec.name, spec.phone || undefined, spec.gender || undefined, spec.dob || undefined, spec.playerId || null); } catch {}
      }
      const sockets = await io.in(spectatorRoom(data.roomId)).fetchSockets();
      for (const sk of sockets) {
        if (sk.data.physicalId === spec.physicalId) {
          sk.leave(spectatorRoom(data.roomId)); sk.join(data.roomId);
          sk.data.role = 'player';
          sk.emit('spectator:promoted', { physicalId: spec.physicalId, roomId: data.roomId });
        }
      }
      io.to(data.roomId).emit('room:player-joined', {
        physicalId: spec.physicalId, name: spec.name, playerId: spec.playerId,
        promotedFromSpectator: true, totalPlayers: state.players.length, maxPlayers: state.config.maxPlayers,
      });
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
      callback({ success: true, physicalId: spec.physicalId, rolesPoolSize: state.rolesPool?.length || 0 });
    } catch (err: any) { callback({ success: false, error: err.message }); }
  });

  socket.on('room:override-player', async (data: {
    roomId: string;
    physicalId: number;
    name: string;
    newPhysicalId?: number;
    isNew?: boolean;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader can override' });
      }
      // 🔒 تعديل اسم/رقم لاعب موجود مقفل حتى يُدخَل الرقم السرّي (الإضافة isNew تبقى مفتوحة)
      if (!data.isNew && !toolsUnlocked(socket)) {
        return callback({ success: false, error: 'تعذّر حفظ التعديل — مشكلة مؤقتة، حاول لاحقاً' });
      }

      let state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // ✅ السماح بتعديل الاسم/الرقم في حالات إدارة الروستر (لوبي/توليد أدوار/بعد انتهاء اللعبة)
      if (!data.isNew && state.phase !== Phase.LOBBY && state.phase !== Phase.ROLE_GENERATION && state.phase !== Phase.GAME_OVER) {
        return callback({ success: false, error: 'لا يمكن تعديل البيانات أثناء اللعب' });
      }

      // 🔒 الإضافة الجديدة قبل البدء فقط: addPlayer بلا حارس، فلو مرّت أثناء اللعب
      //    دخل «حيٌّ بلا دور» قوائم الأهداف والتصويت وعُدّ في الفوز.
      if (data.isNew && state.phase !== Phase.LOBBY && state.phase !== Phase.ROLE_GENERATION) {
        return callback({ success: false, error: 'اللعبة بدأت — أضفه متفرّجاً، أو استعمل «الدخول المتأخّر»' });
      }

      if (data.isNew) {
        state = await addPlayer(data.roomId, data.physicalId, data.name);
      } else {
        // بناء كائن التحديثات
        const updates: any = { name: data.name };

        // ═══ تغيير رقم اللاعب (إن وُجد) ═══
        if (data.newPhysicalId !== undefined && data.newPhysicalId !== data.physicalId) {
          // التحقق من أن الرقم الجديد غير مأخوذ
          const existing = state.players.find(p => p.physicalId === data.newPhysicalId);
          if (existing) {
            return callback({ success: false, error: `الرقم ${data.newPhysicalId} مستخدم من لاعب آخر (${existing.name})` });
          }
          if (data.newPhysicalId < 1 || data.newPhysicalId > 99) {
            return callback({ success: false, error: 'الرقم يجب أن يكون بين 1 و 99' });
          }
          updates.physicalId = data.newPhysicalId;
        }

        state = await updatePlayer(data.roomId, data.physicalId, updates);
      }

      io.to(data.roomId).emit('room:player-updated', {
        physicalId: data.newPhysicalId || data.physicalId,
        oldPhysicalId: data.newPhysicalId ? data.physicalId : undefined,
        name: data.name,
        totalPlayers: state.players.length,
      });

      // ── إرسال تحديث الرقم للاعب المتأثر عبر WebSocket ──
      if (data.newPhysicalId && data.newPhysicalId !== data.physicalId) {
        const allSockets = await io.in(data.roomId).fetchSockets();
        for (const s of allSockets) {
          if (s.data.role === 'player' && s.data.physicalId === data.physicalId) {
            s.data.physicalId = data.newPhysicalId;
            s.emit('player:seat-changed', {
              oldPhysicalId: data.physicalId,
              newPhysicalId: data.newPhysicalId,
            });
            console.log(`📤 Seat change notification sent: #${data.physicalId} → #${data.newPhysicalId}`);
          }
        }
      }

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── صلاحية الليدر: إضافة لاعب أوفلاين مع كامل البيانات ──
  socket.on('room:force-add-player', async (data: {
    roomId: string;
    physicalId: number;
    name: string;
    phone: string;
    dob: string;
    gender: string;
    noPhoto?: boolean;        // 📸 سأله الليدر — غيابه = جواب حسابه إن عُرف، وإلّا بلا تصوير (القرار ٢)
  }, callback) => {
    try {
      console.log(`[Backend-Socket] room:force-add-player 📥 Received request from leader for room ${data.roomId}`, data);
      
      if (socket.data.role !== 'leader') {
        console.warn(`[Backend-Socket] ❌ Failure: role is ${socket.data.role}, expected 'leader'`);
        return callback({ success: false, error: 'Only leader can override' });
      }

      // 🛡️ فحص مبكر واضح: المقعد مشغول؟ (بدل خطأ عام من addPlayer)
      const preState = await getRoom(data.roomId);
      const occupant = preState?.players.find(p => p.physicalId === data.physicalId);
      if (occupant) {
        return callback({
          success: false,
          error: `المقعد ${data.physicalId} مشغول بـ«${occupant.name}» — اختر مقعداً آخر أو استخدم «نقل مقعد» للتبديل`,
        });
      }
      const specHere = preState ? getSpectators(preState).find(sp => sp.physicalId === data.physicalId) : undefined;
      if (specHere) {
        return callback({
          success: false,
          error: `المقعد ${data.physicalId} محجوز للمتفرّج «${specHere.name}»`,
        });
      }

      // 🎟️ الليدر بيضيف لاعب حاجز بس (بيتخطّى الموقع، مش الحجز) — قرار المالك 2026-12-02
      if (preState && !(preState.config as any)?.isRemote && (preState as any).privateEvent !== true) {   // 🔐 الخاصّة: إضافة ليدرها تكفي
        const { canEnterByPhone } = await import('../services/entry-gate.service.js');
        const gate = await canEnterByPhone(Number((preState as any).activityId) || null, data.phone);
        if (!gate.ok) return callback({ success: false, code: gate.code, error: `«${data.name || 'اللاعب'}»: ${gate.message}` });
      }

      // 📸 جواب التصوير لمن يضيفه الليدر يدويّاً
      const pz = await import('../services/photo-zone.service.js');
      const forceZone = preState ? await pz.zoneCtxFor(preState).catch(() => null) : null;
      let forceNoPhoto: boolean | undefined;
      if (forceZone) {
        const acc = await pz.readPhotoConsentByPhone(data.phone);
        if (typeof data.noPhoto === 'boolean') {
          // القاصر بلا تصوير ما لم يقرّر الليدر غير ذلك صراحةً — والحساب لا يُكتب لقاصر
          forceNoPhoto = data.noPhoto;
          if (acc.playerId && !acc.isMinor) {
            try { await pz.recordPhotoConsent(acc.playerId, !data.noPhoto, 'leader', { roomId: data.roomId, staffId: socket.data.authStaff?.id ?? null }); } catch {}
          }
        } else {
          forceNoPhoto = pz.effectiveNoPhoto(acc);
        }
      }

      // ══ 🔒 حارس المرحلة ══
      // addPlayer بلا حارسٍ أصلاً، والواجهة تُخفي الزرّ فقط — فإن نُفّذ أثناء لعبةٍ
      // جارية دخل «حيٌّ بلا دور» إلى players: يظهر على الشاشة، ويدخل قوائم الأهداف
      // والتصويت، ويُحسب في totalAlive للفائز المنفرد. الآن: يُسجّل متفرّجاً.
      if (preState && preState.phase !== 'LOBBY' && preState.phase !== 'ROLE_GENERATION') {
        if (!Array.isArray((preState as any).spectators)) (preState as any).spectators = [];
        (preState as any).spectators.push({
          physicalId: data.physicalId,
          name: data.name,
          phone: data.phone || null,
          playerId: null,
          gender: data.gender || null,
          dob: data.dob || null,
          avatarUrl: null, rankTier: null, cosmetics: null,
          joinedAt: Date.now(),
          addedBy: 'leader',
          ...(forceNoPhoto !== undefined ? { noPhoto: forceNoPhoto } : {}),
        });
        await setGameState(data.roomId, preState);
        if (forceZone) { try { await afterZoneSeat(data.roomId, forceZone, forceNoPhoto ? data.physicalId : null, data.name); } catch {} }
        await emitTrustedOnly(io, data.roomId, 'room:spectator-joined', {
          physicalId: data.physicalId, name: data.name,
          firstName: String(data.name || '').trim().split(/\s+/)[0] || data.name,
          phone: data.phone || null, playerId: null, gender: data.gender || null,
          joinedAt: Date.now(), waitingCount: getSpectators(preState).length,
          phase: preState.phase, round: preState.round,
        });
        console.log(`👁️ force-add during ${preState.phase} → registered as spectator #${data.physicalId}`);
        return callback({
          success: true,
          spectator: true,
          physicalId: data.physicalId,
          message: 'أُضيف متفرّجاً — يدخل اللعبة القادمة تلقائيّاً',
        });
      }

      console.log(`[Backend-Socket] ➡️ Calling addPlayer(${data.roomId}, ${data.physicalId}, ${data.name}, ${data.phone})`);
      const state = await addPlayer(data.roomId, data.physicalId, data.name, data.phone);
      
      console.log(`[Backend-Socket] ➡️ Calling updatePlayer for dob/gender: ${data.dob}, ${data.gender}`);
      // 🖐️ leaderSeat: الليدر اختار له هذا المقعد بيده — يُحفظ له إن غادر (اختيار المقعد اليدويّ)
      await updatePlayer(data.roomId, data.physicalId, { dob: data.dob, gender: data.gender, leaderSeat: true, ...(forceNoPhoto !== undefined ? { noPhoto: forceNoPhoto } : {}) });
      if (forceZone) { try { await afterZoneSeat(data.roomId, forceZone, forceNoPhoto ? data.physicalId : null, data.name); } catch {} }

      const room = activeRooms.get(data.roomId);
      if (room) {
        room.playerCount = presentPlayers(state).length;
      }

      console.log(`[Backend-Socket] 📢 Emitting room:player-joined to room ${data.roomId}`);
      io.to(data.roomId).emit('room:player-joined', {
        physicalId: data.physicalId,
        name: data.name,
        totalPlayers: state.players.length,
        maxPlayers: state.config.maxPlayers,
        gender: data.gender || 'MALE',
      });

      console.log(`[Backend-Socket] ✅ Done adding player #${data.physicalId}`);
      callback({ success: true });
    } catch (err: any) {
      console.error(`[Backend-Socket] ❌ Exception in room:force-add-player:`, err.message);
      callback({ success: false, error: err.message });
    }
  });

  // ── صلاحية الليدر: إزالة لاعب ──
  socket.on('room:kick-player', async (data: {
    roomId: string;
    physicalId: number;
  }, callback) => {
    try {
      // Auto-join as leader — يُسمح لليدر الموظّف أو لمُضيف الغرفة البعيدة (اللاعب-الليدر) لغرفته فقط
      const isStaffLeader = !!socket.data.authStaff;
      const isPlayerHostOfRoom = socket.data.isPlayerHost === true && socket.data.hostRoomId === data.roomId;
      if (!isStaffLeader && !isPlayerHostOfRoom) {
        if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح — صلاحية الليدر مطلوبة' });
        return;
      }
      socket.join(data.roomId);  // 🔒 بعد فحص الصلاحية لا قبله — المرفوضُ كان يبقى في الغرفة ويستقبل بثّها
      socket.data.role = 'leader';
      socket.data.roomId = data.roomId;

      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // 🏁 أثناء اللعب: لا حذف — الحذف يُسقط دوره من الإحصاء ومن عدّاد الفرق.
      //    يصير خارج اللعبة (ميّتاً، موسوماً بالطرد) ثمّ يُفحص الفوز.
      const { isGameRunning, winAfterRemoval } = await import('../game/removal-win.js');
      const kickedLive = state.players.find(p => p.physicalId === data.physicalId);
      if (isGameRunning(state) && kickedLive && kickedLive.role) {
        kickedLive.isAlive = false;
        (kickedLive as any).leaderKicked = true;
        if (state.discussionState?.speakingQueue) {
          state.discussionState.speakingQueue = state.discussionState.speakingQueue.filter((id: number) => id !== data.physicalId);
        }
        const w = await winAfterRemoval(state);
        await setGameState(data.roomId, state);
        await emitStateSanitized(io, data.roomId, 'game:state-updated', state);
        const ks = await io.in(data.roomId).fetchSockets();
        for (const s of ks) {
          if (s.data.role === 'player' && s.data.physicalId === data.physicalId) {
            s.emit('player:penalty-ejected', { reason: 'أخرجك الموجّه من هذه اللعبة.' });
          }
        }
        callback({ success: true, eliminated: true, winner: w });
        console.log(`👑 Leader removed player #${data.physicalId} mid-game (win=${w || '-'})`);
        return;
      }

      // Remove player from Redis
      state.players = state.players.filter(p => p.physicalId !== data.physicalId);
      await updateRoom(data.roomId, { players: state.players });

      // Remove from PostgreSQL (session_players)
      if (state.sessionId) {
        await removePlayerFromSession(state.sessionId, data.physicalId);
      }

      const room = activeRooms.get(data.roomId);
      if (room) {
        room.playerCount = presentPlayers(state).length;
      }

      io.to(data.roomId).emit('room:player-kicked', {
        physicalId: data.physicalId,
        totalPlayers: state.players.length,
      });
      pokeSeatWaiters(io, data.roomId);   // 🔒 فرغ كرسيّ — من ينتظر يعيد طلبه

      // ── إرسال إشعار للاعب المطرود بشكل مباشر ──
      const allSockets = await io.in(data.roomId).fetchSockets();
      for (const s of allSockets) {
        if (s.data.role === 'player' && s.data.physicalId === data.physicalId) {
          s.emit('player:kicked-self');
          s.leave(data.roomId);
        }
      }

      callback({ success: true });
      console.log(`👑 Leader kicked player: #${data.physicalId}`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── 🕵️ مراقبة: لاعب فتح قائمة «التعرف على المافيا» → تنبيه لحظي لليدر فقط ──
  // الهوية تُشتق من socket.data حصراً (لا نثق بالعميل)؛ fire-and-forget بلا DB في المسار.
  socket.on('player:mafia-gallery-open', async (data: { roomId?: string }) => {
    try {
      if (socket.data.role !== 'player') return;
      const roomId: string | undefined = socket.data.roomId;
      const physicalId: number | undefined = socket.data.physicalId;
      if (!roomId || !physicalId) return;
      if (data?.roomId && data.roomId !== roomId) return;

      // 🕵️ ختمُ رؤية السرّ: يستعمله فحص «الغياب بعد رؤية السرّ» في cheat:app-departure
      socket.data.lastSecretViewAt = Date.now();
      // 🔓 شاشة سرٍّ مفتوحة الآن — لو انقطع الاتصال بعدها مباشرةً فالغياب أخطر بكثير،
      //    ومسارُ الانقطاع (openAbsence) يقرأ هذا العلَم لرفع الوزن. يُطفأ بعد دقيقتين
      //    تلقائياً لأن العميل لا يبلّغ إغلاق المعرض.
      socket.data.secretScreenOpen = true;
      if (socket.data.secretScreenTimer) clearTimeout(socket.data.secretScreenTimer);
      socket.data.secretScreenTimer = setTimeout(() => { socket.data.secretScreenOpen = false; }, 120000);

      // Throttle: تجاهل التكرار خلال 5 ثوانٍ لكل لاعب (حماية من الإغراق)
      const now = Date.now();
      if (socket.data.lastGalleryPingAt && now - socket.data.lastGalleryPingAt < 5000) return;
      socket.data.lastGalleryPingAt = now;

      const state = await getGameState(roomId);
      if (!state || state.phase === 'GAME_OVER') return;
      const player = state.players.find((p: any) => p.physicalId === physicalId);
      if (!player?.role) return;                 // لم يُوزّع الدور بعد → تجاهل
      const wasDead = player.isAlive === false;  // لاعب مُقصى يحاول الفتح (ممنوع) — نُنبّه الليدر بالمحاولة

      const mafia = isMafiaRole(player.role as Role);
      const team = mafia ? 'MAFIA' : (player.role === 'JESTER' || player.role === 'ASSASSIN') ? 'NEUTRAL' : 'CITIZEN';
      const teamAr = mafia ? 'المافيا' : team === 'NEUTRAL' ? 'محايد' : 'المواطنون';

      // بثّ موجّه لسوكتات الليدر حصراً — الحمولة تحمل الدور فلا تُبثّ للغرفة (المسار الساخن أولاً)
      // 🕵️ الليدر أطفأ هذا التنبيه من إعدادات الغرفة ⇒ لا نافذة ولا صوت. الختمُ أعلاه والسجلُّ أدناه باقيان.
      const alertOn = state.config?.alertMafiaGallery !== false;
      const allSockets = alertOn ? await io.in(roomId).fetchSockets() : [];
      for (const s of allSockets) {
        if ((s as any).data?.role === 'leader') {
          s.emit('leader:mafia-gallery-alert', {
            roomId,
            physicalId,
            name: player.name,
            role: player.role,
            team,
            teamAr,
            wasDead,
            avatarUrl: (player as any).avatarUrl || null,
            at: now,
          });
        }
      }

      // 📋 تسجيل الحدث في سجل عمليات الموظفين (نوع مستقل MONITORING) — fire-and-forget بعد البثّ (لا يؤخّر التنبيه)
      try {
        const roleAr = ROLE_NAMES_AR[player.role as Role] || player.role;
        const { logStaffAction } = await import('../services/staff-action-log.service.js');
        logStaffAction({
          source: 'socket',
          action: 'player:mafia-gallery-open',
          category: 'MONITORING',
          labelAr: wasDead ? 'محاولة فتح قائمة التعرف (لاعب مُقصى)' : 'فتح قائمة التعرف على المافيا',
          outcome: wasDead ? 'blocked' : 'success',
          roomId,
          roomCode: (state as any).roomCode,
          matchId: (state as any).matchId,
          activityId: (state as any).activityId,
          targetPhysicalId: physicalId,
          targetName: `${player.name} — ${roleAr}`,
          details: { physicalId, role: player.role, roleAr, team, teamAr, wasDead },
        });
      } catch { /* غير حاجب */ }
    } catch { /* صامت — لا يؤثر على مجرى اللعبة */ }
  });

  // ══════════════════════════════════════════════════════
  // 🎭 أدوارُ هذه الطاولة — للدليل داخل اللعبة
  //
  // 🔴 عبر السوكِت لا REST: الغرفةُ والمقعدُ والطورُ كلُّها في socket.data
  //    أصلاً، فلا بوّابةَ مصادقةٍ جديدة تُفتح لمعلومةٍ حسّاسة.
  //
  // 🔴 وقبل بدء اللعبة لا تُسلَّم تركيبة: يعود `started:false` فتعرض الواجهةُ
  //    الكتالوج العامّ. تركيبةُ الطاولة معلومةٌ ثمينة ولا تُسبق بها اللعبة.
  //
  // 🔴 والتركيبة **لا تتغيّر بالموت**: دورُ من مات يبقى في القائمة، وإلّا صارت
  //    القائمةُ ساعةً تفضح من بقي حيّاً — وهي مبنيّةٌ لتُقرأ لا لتُحسَب.
  // ══════════════════════════════════════════════════════
  socket.on('game:roles-in-play', async (_data: any, callback?: Function) => {
    const reply = (v: any) => { if (typeof callback === 'function') callback(v); };
    try {
      const roomId: string | undefined = socket.data.roomId;
      if (!roomId) return reply({ success: true, started: false, roleIds: [] });

      const state = await getGameState(roomId);
      const phase = (state as any)?.phase;
      const notStarted = !state || phase === 'LOBBY' || phase === 'ROLE_GENERATION';
      if (notStarted) return reply({ success: true, started: false, roleIds: [] });

      const ids = new Set<string>();
      for (const p of (state.players || [])) if (p?.role) ids.add(String(p.role));
      reply({ success: true, started: true, roleIds: [...ids] });
    } catch {
      // الفشلُ يعرض الكتالوج العامّ ولا يُقفل الشاشة
      reply({ success: true, started: false, roleIds: [] });
    }
  });

  // ══════════════════════════════════════════════════════
  // 📋 «مهامّي» — فتحُ شاشة مهامّ الدور
  //
  // 🔴 الحارسُ هنا لا في العميل: إخفاءُ زرٍّ ليس أماناً. المُقصى يُردّ من الخادم
  //    ولا يصل إليه محتوى.
  //
  // 🔴 وكلُّ فتحةٍ تُنبّه الموجّه بالنمط نفسِه الذي لقائمة المافيا — الخنقُ
  //    والعلَمُ wasDead وختمُ الشاشة السرّيّة وسجلُّ العمليّات. شاشةُ سرٍّ ثانيةٌ
  //    تعني باباً ثانياً للتسريب، فتُحرَس بالحرس نفسه.
  // ══════════════════════════════════════════════════════
  socket.on('player:my-tasks-open', async (data: { roomId?: string }, callback?: Function) => {
    const reply = (v: any) => { if (typeof callback === 'function') callback(v); };
    try {
      if (socket.data.role !== 'player') return reply({ success: false, error: 'غير مسموح' });
      const roomId: string | undefined = socket.data.roomId;
      const physicalId: number | undefined = socket.data.physicalId;
      if (!roomId || !physicalId) return reply({ success: false, error: 'لست في غرفة' });
      if (data?.roomId && data.roomId !== roomId) return reply({ success: false, error: 'غرفةٌ غير مطابقة' });

      const state = await getGameState(roomId);
      if (!state || state.phase === 'GAME_OVER') return reply({ success: false, error: 'لا لعبةَ جارية' });
      const player = state.players.find((p: any) => p.physicalId === physicalId);
      if (!player?.role) return reply({ success: false, error: 'لم تُوزَّع الأدوار بعد' });

      // 📱 موتٌ لم يُعلن على الشاشة ليس موتاً على الهاتف — رفضُ المهامّ كان يُخبر صاحبَها أنّه خرج
      const wasDead = !phoneAlive(state, player);
      const now = Date.now();

      // ختمُ رؤية السرّ — يقرأه فحصُ «الغياب بعد رؤية السرّ». لا يُختم لمن مُنع.
      if (!wasDead) {
        socket.data.lastSecretViewAt = now;
        socket.data.secretScreenOpen = true;
        if (socket.data.secretScreenTimer) clearTimeout(socket.data.secretScreenTimer);
        socket.data.secretScreenTimer = setTimeout(() => { socket.data.secretScreenOpen = false; }, 120000);
      }

      // خنقٌ ٥ ثوانٍ لكلّ لاعب — يمنع إغراق الموجّه بضغطٍ متكرّر.
      // 🔴 يخنق **التنبيه** لا الردّ: اللاعبُ يرى شاشتَه، والموجّهُ لا يرى نافذتين.
      const throttled = socket.data.lastMyTasksPingAt && now - socket.data.lastMyTasksPingAt < 5000;
      if (!throttled) {
        socket.data.lastMyTasksPingAt = now;

        const mafia = isMafiaRole(player.role as Role);
        const team = mafia ? 'MAFIA' : (player.role === 'JESTER' || player.role === 'ASSASSIN') ? 'NEUTRAL' : 'CITIZEN';
        const teamAr = mafia ? 'المافيا' : team === 'NEUTRAL' ? 'محايد' : 'المواطنون';

        // 🕵️ التنبيه مطفأ من إعدادات الغرفة ⇒ لا نافذة عند الليدر؛ السجلُّ أدناه باقٍ
        const allSockets = state.config?.alertMyTasks !== false ? await io.in(roomId).fetchSockets() : [];
        for (const s of allSockets) {
          if ((s as any).data?.role === 'leader') {
            s.emit('leader:my-tasks-alert', {
              roomId, physicalId, name: player.name, role: player.role,
              team, teamAr, wasDead, avatarUrl: (player as any).avatarUrl || null, at: now,
            });
          }
        }

        try {
          const roleAr = ROLE_NAMES_AR[player.role as Role] || player.role;
          const { logStaffAction } = await import('../services/staff-action-log.service.js');
          logStaffAction({
            source: 'socket',
            action: 'player:my-tasks-open',
            category: 'MONITORING',
            labelAr: wasDead ? 'محاولة فتح مهامّ الدور (لاعب مُقصى)' : 'فتح مهامّ الدور',
            outcome: wasDead ? 'blocked' : 'success',
            roomId,
            roomCode: (state as any).roomCode,
            matchId: (state as any).matchId,
            activityId: (state as any).activityId,
            targetPhysicalId: physicalId,
            targetName: `${player.name} — ${roleAr}`,
            details: { physicalId, role: player.role, roleAr, team, teamAr, wasDead },
          });
        } catch { /* غير حاجب */ }
      }

      if (wasDead) {
        return reply({ success: false, blocked: true, error: 'انتهت جولتُك — لا تُفتح المهامّ بعد الإقصاء' });
      }
      return reply({ success: true, role: player.role });
    } catch {
      reply({ success: false, error: 'تعذّر الفتح' });
    }
  });

  // ══ 🕵️ إشارات مكافحة الغش من جهاز اللاعب ══════════════════════
  // الهويّة من socket.data حصراً. تُخزَّن في cheat_signals، وتُبثّ للّيدر
  // فوراً (leader:cheat-signal)، وتُسجَّل MONITORING. لا تُدين وحدها.
  async function recordCheatSignal(
    kind: CheatKind,
    weight: number, details: Record<string, any>, labelAr: string,
  ) {
    const roomId: string | undefined = socket.data.roomId;
    const physicalId: number | undefined = socket.data.physicalId;
    if (!roomId || !physicalId) return;
    await recordCheatSignalFor(io, roomId, physicalId, kind, weight, details, labelAr);
  }

  // ── مغادرة التطبيق أثناء المباراة (نمط تهريب محتمل) ──
  // يرسله العميل عند عودته من الخلفيّة بمدّة الغياب، أو عند الخروج فوراً.
  // الوزن يرتفع كلّما اقترب الغياب من رؤية سرٍّ، وطال، وكانت شاشةٌ سريّة مفتوحة.
  socket.on('cheat:app-departure', async (data: { durationMs?: number; secretOpen?: boolean; platform?: string }) => {
    try {
      if (socket.data.role !== 'player') return;
      const now = Date.now();
      // Throttle: غيابٌ واحد كلّ ٣ ثوانٍ لكلّ لاعب
      if (socket.data.lastDepartureAt && now - socket.data.lastDepartureAt < 3000) return;
      socket.data.lastDepartureAt = now;

      // 🚫 منع الازدواج: إن كان الخادم قد أغلق غياب هذا اللاعب للتوّ (انقطاعٌ ثمّ عودة)
      //    فبلاغ الجهاز يصف الغياب نفسه — والخادم قياسه أدقّ (لا يعتمد ساعة الجهاز).
      if (socket.data.serverAbsenceClosedAt && now - socket.data.serverAbsenceClosedAt < 8000) return;

      const durationMs = Math.max(0, Math.min(600000, Number(data?.durationMs) || 0));
      const secretOpen = data?.secretOpen === true;
      const sinceSecret = socket.data.lastSecretViewAt ? now - socket.data.lastSecretViewAt : null;
      // ⏱️ القياس يجب أن يكون **لحظة المغادرة** لا لحظة العودة: sinceSecret يشمل
      //    الغياب كلّه، فغيابٌ طويلٌ بعد رؤية سرٍّ كان يسقط من النافذة — وهو أسوأ
      //    نمطٍ تُفترض النافذة لالتقاطه (شاهِد ثمّ اخرج وسرّب).
      const sinceSecretAtDeparture = sinceSecret != null ? Math.max(0, sinceSecret - durationMs) : null;
      const withinWindow = sinceSecretAtDeparture != null && sinceSecretAtDeparture < 120000;   // دقيقتان

      // 🧮 نموذج الوزن: أساسٌ ١، +٣ إن كانت شاشةٌ سريّة مفتوحة، +٢ إن غادر
      //    خلال دقيقتين من رؤية سرّ (نمط احفظ-ثمّ-سرّب)، + المدّة.
      let weight = 1;
      if (secretOpen) weight += 3;
      else if (withinWindow) weight += 2;
      if (durationMs > 30000) weight += 2; else if (durationMs > 10000) weight += 1;

      const secs = Math.round(durationMs / 1000);
      const labelAr = secretOpen
        ? `غادر التطبيق وشاشة السرّ مفتوحة${secs ? ` (${secs}ث)` : ''}`
        : withinWindow
          ? `غادر خلال ${Math.round((sinceSecretAtDeparture as number) / 1000)}ث من رؤية سرّ${secs ? ` (غاب ${secs}ث)` : ''}`
          : `غادر التطبيق أثناء المباراة${secs ? ` (${secs}ث)` : ''}`;

      await recordCheatSignal('app_departure', weight, {
        durationMs, secretOpen, platform: data?.platform || 'unknown', source: 'client',
        msSinceSecret: sinceSecret,                       // من العودة (للتوافق مع الصفوف القديمة)
        msSinceSecretAtDeparture: sinceSecretAtDeparture,  // القياس الصحيح للنافذة
      }, labelAr);
    } catch { /* صامت */ }
  });

  // ── لقطة شاشة كُشفت (iOS يكشف ولا يمنع) ──
  socket.on('cheat:screenshot', async (data: { platform?: string }) => {
    try {
      if (socket.data.role !== 'player') return;
      const now = Date.now();
      if (socket.data.lastScreenshotAt && now - socket.data.lastScreenshotAt < 2000) return;
      socket.data.lastScreenshotAt = now;
      await recordCheatSignal('screenshot', 5, { platform: data?.platform || 'ios' }, '📸 التقط لقطة شاشة أثناء المباراة');
    } catch { /* صامت */ }
  });

  // ── تسجيل شاشةٍ نشط ──
  socket.on('cheat:screen-recording', async (data: { active?: boolean; platform?: string }) => {
    try {
      if (socket.data.role !== 'player' || data?.active !== true) return;
      const now = Date.now();
      if (socket.data.lastRecordingAt && now - socket.data.lastRecordingAt < 10000) return;
      socket.data.lastRecordingAt = now;
      await recordCheatSignal('screen_recording', 5, { platform: data?.platform || 'unknown' }, '🎥 تسجيل شاشة نشط أثناء المباراة');
    } catch { /* صامت */ }
  });

  // ── 🔊 مرآة الأصوات: شاشة الليدر هي «القائد» الحصري — تبثّ كل صوت إلى شاشات العرض ──
  // مصدر كل الأصوات هو جهاز الليدر؛ شاشة العرض «تابع» تُشغّل ما يصلها بنفس الخريطة المخصّصة.
  socket.on('leader:sound-play', async (data: { fn: string; args?: any[]; vol?: number; to?: string }) => {
    try {
      if (socket.data.role !== 'leader') return;               // يُقبل من الليدر حصراً
      const roomId = socket.data.roomId;
      if (!roomId || !data?.fn || !SOUND_MIRROR_FNS.has(data.fn)) return;  // قائمة بيضاء للدوالّ
      const args = Array.isArray(data.args)
        ? data.args.filter((a) => a === null || typeof a === 'string' || typeof a === 'number').slice(0, 3)
        : [];
      const sockets = await io.in(roomId).fetchSockets();
      // 🏚️ مستوى الموجّه يمرّ مع الصوت: مقابضه تضبط القاعة وجهازه معاً.
      //    مقيّد بـ[0,1] هنا لا في العميل وحده — قيمةٌ شاذّة تصمّ القاعة أو تُسكتها.
      const vol = typeof data.vol === 'number' && Number.isFinite(data.vol)
        ? Math.max(0, Math.min(1, data.vol)) : undefined;
      // 🎯 بثٌّ موجَّه لشاشةٍ بعينها: تُستعمل لإلحاق شاشةٍ انضمّت وسطَ الطور بالفراش
      //    الجاري، بلا أن يُقطع فراشُ الشاشات الأخرى ويُستأنف من أوّله أمام الطاولة.
      const only = typeof data.to === 'string' && data.to ? data.to : null;
      // 🔊 مصدر الصوت: «جهاز الليدر» ⇒ لا شيء للشاشات؛ «شاشة العرض» ⇒ شاشة الصوت وحدها (أو كلّها إن لم تُحدَّد)
      const route = await getSoundRoute(roomId);
      for (const s of sockets) {
        if ((s as any).data?.role !== 'display') continue;
        if (only && s.id !== only) continue;
        if (!displayGetsSound(route, s)) continue;
        s.emit('display:sound-play', { fn: data.fn, args, vol });
      }
    } catch { /* صامت — لا يؤثّر على مجرى اللعبة */ }
  });

  // ── 🔊 مصدر الصوت: الليدر يختار (شاشة العرض / جهازه)، والشاشة تُعلن نفسها شاشةَ الصوت وتبلّغ جهوزيّتها ──
  socket.on('room:sound-route-get', async (data: { roomId?: string }, cb?: any) => {
    try {
      const roomId = socket.data.roomId || data?.roomId;
      if (!roomId || !['leader', 'display'].includes(socket.data.role)) return typeof cb === 'function' && cb({ success: false });
      if (typeof cb === 'function') cb({ success: true, route: await soundRouteState(io, roomId) });
    } catch { if (typeof cb === 'function') cb({ success: false }); }
  });
  socket.on('room:sound-route-set', async (data: { src: 'display' | 'leader' }, cb?: any) => {
    try {
      const roomId = socket.data.roomId;
      if (socket.data.role !== 'leader' || !roomId) return typeof cb === 'function' && cb({ success: false, error: 'للّيدر فقط' });
      const cur = await getSoundRoute(roomId);
      const src = data?.src === 'leader' ? 'leader' : 'display';
      await saveSoundRoute(roomId, { src, dev: cur.dev });
      // الشاشة صارت المصدر: أَلحِقها بفراش الطور الجاري (الليدر يُعيد البثّ لها)
      if (src === 'display' && cur.src !== 'display') {
        for (const s of await io.in(roomId).fetchSockets()) {
          if ((s as any).data?.role === 'display' && displayGetsSound({ src, dev: cur.dev }, s)) socket.emit('leader:display-joined', { roomId, socketId: s.id });
        }
      }
      await broadcastSoundRoute(io, roomId);
      if (typeof cb === 'function') cb({ success: true, route: await soundRouteState(io, roomId) });
    } catch (e: any) { if (typeof cb === 'function') cb({ success: false, error: e?.message }); }
  });
  socket.on('display:sound-claim', async (_d: any, cb?: any) => {
    try {
      const roomId = socket.data.roomId;
      const dev = cleanDev(socket.data.soundDev);
      if (socket.data.role !== 'display' || !roomId || !dev) return typeof cb === 'function' && cb({ success: false });
      const cur = await getSoundRoute(roomId);
      if (cur.src !== 'display') return typeof cb === 'function' && cb({ success: false, error: 'الصوت من جهاز الليدر' });
      await saveSoundRoute(roomId, { src: 'display', dev });
      for (const s of await io.in(roomId).fetchSockets()) {
        if ((s as any).data?.role === 'leader') s.emit('leader:display-joined', { roomId, socketId: socket.id });
      }
      await broadcastSoundRoute(io, roomId);
      if (typeof cb === 'function') cb({ success: true });
    } catch { if (typeof cb === 'function') cb({ success: false }); }
  });
  socket.on('display:sound-status', async (data: { ready?: boolean }) => {
    try {
      if (socket.data.role !== 'display' || !socket.data.roomId) return;
      const ready = data?.ready === true;
      if (socket.data.soundReady === ready) return;
      socket.data.soundReady = ready;
      await broadcastSoundRoute(io, socket.data.roomId);
    } catch { /* */ }
  });

  // ── صلاحية الليدر: تسجيل عقوبة على لاعب ──
  socket.on('leader:record-penalty', async (data: {
    roomId: string;
    targetPhysicalId: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader can record penalties' });
      }

      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // البحث عن اللاعب المعني في مصفوفة اللاعبين داخل الغرفة
      const player = state.players.find(p => p.physicalId === data.targetPhysicalId);
      if (!player) return callback({ success: false, error: 'Player not found' });

      const maxPenalties = state.config.maxPenalties ?? 3;

      // 🛑 حارس خادميّ ضد تجاوز الحد: لاعب بلغ الحد (أو أُقصي به) لا يُعاقَب مجدداً.
      // بدونه كانت العقوبة الرابعة تُعيد خصم الطرد (−٤٠ أخرى) — والواجهات وحدها كانت تمنعها.
      if (player.penaltyKicked || (player.penalties || 0) >= maxPenalties) {
        return callback({
          success: false,
          error: `«${player.name}» بلغ حدّ العقوبات (${maxPenalties}) وأُقصي بالفعل — لا مزيد من الخصم`,
        });
      }

      // زيادة عدد العقوبات بمقدار 1
      player.penalties = (player.penalties || 0) + 1;

      // 🪑 تسجيل جيرانه لحظة العقوبة — يغذّي PENALTY_NEIGHBOR_AVOIDANCE في اللعبة
      //    التالية. المسار REST كان موجوداً ولا يستدعيه أيّ عميل، فبقي الجدول فارغاً
      //    والقيدُ بلا بيانات. الكتابة هنا غير حاجبة.
      void (async () => {
        try {
          if (!player.playerId) return;
          const db = getDB();
          if (!db) return;
          const cap = state.config.maxPlayers;
          const left = player.physicalId === 1 ? cap : player.physicalId - 1;
          const right = player.physicalId === cap ? 1 : player.physicalId + 1;
          for (const seat of [left, right]) {
            const nb = state.players.find((x: any) => x.physicalId === seat);
            if (!nb?.playerId) continue;
            const aId = Math.min(player.playerId, nb.playerId);
            const bId = Math.max(player.playerId, nb.playerId);
            await db.execute(sql`
              INSERT INTO penalty_neighbor_history
                (player_a_id, player_b_id, session_id, match_id, seat_a, seat_b, penalty_player_id)
              VALUES (${aId}, ${bId}, ${state.sessionId ?? null}, ${state.matchId ?? null},
                      ${aId === player.playerId ? player.physicalId : seat},
                      ${bId === player.playerId ? player.physicalId : seat},
                      ${player.playerId})
            `);
          }
        } catch (e: any) { console.warn('⚠️ penalty-neighbor record skipped:', e.message); }
      })();

      // جلب إعدادات التقدم من قاعدة البيانات لمعرفة قيمة الخصومات الفعالة
      const config = await getProgressionConfig();
      const penaltyDeduction = config?.rr?.penaltyDeduction ?? -10;
      const penaltyKickDeduction = config?.rr?.penaltyKickDeduction ?? -30;

      let totalDeduction = penaltyDeduction;
      const isKicked = player.penalties >= maxPenalties;

      if (isKicked) {
        totalDeduction += penaltyKickDeduction;
      }

      // هل طُبّق خصم رانك فعلاً؟ (يضبط نصوص الرسائل — لا خصم في مواقع الاختبار أو بلا موسم نشط)
      let rankApplied = false;
      // فشل حفظ السجلّ الدائم (مسار اللوبي) — يمنع الوعد بخصمٍ لم يُكتب
      let persistFailed = false;

      // إذا كان للاعب معرّف حقيقي في قاعدة البيانات
      if (player.playerId) {
        try {
          // 🛡️ عزل: لا أثر رانك لمواقع الاختبار، ولا مساس بالرانك العادي في البطولات/الأونلاين
          let isTestPenalty = false;
          try {
            const { isTestScope } = await import('../services/match.service.js');
            isTestPenalty = await isTestScope(state);
          } catch { /* عند الشك نعاملها كغير اختبارية */ }
          const { resolveSeasonForGame } = await import('../services/season.service.js');
          const { seasonId, isRegular, cityId } = await resolveSeasonForGame(state.activityId, (state.config as any)?.isRemote, state.locationId ?? null);

          if (!isTestPenalty && seasonId != null) {
            // ── الدفتر أولاً (match_players = مصدر الحقيقة) ──
            // الصفوف تُدرَج فقط عند احتساب المباراة؛ لذا:
            //   • بين المباريات (صف موجود): تحديث مباشر + مصالحة مستهدفة فورية من الدفتر.
            //   • أثناء المباراة (لا صف بعد): تخزين الحدث في الحالة ليُدمج في finalizeMatch —
            //     فينجو الخصم من المصالحات بدل أن تمحوه (الكتابة المباشرة كانت تصيب 0 صفوف وتضيع).
            let ledgerUpdated = false;
            if (state.matchId) {
              try {
                const db = getDB();
                if (db) {
                  const updatedRows = await db.update(matchPlayers)
                    .set({
                      penaltyCount: sql`COALESCE(${matchPlayers.penaltyCount}, 0) + 1`,
                      penaltyRRDeduction: sql`COALESCE(${matchPlayers.penaltyRRDeduction}, 0) + ${totalDeduction}`,
                      rrChange: sql`COALESCE(${matchPlayers.rrChange}, 0) + ${totalDeduction}`,
                    } as any) // نمط المستودع المعتمد مع Drizzle .set (خلل استنتاج أنواع معروف)
                    .where(
                      and(
                        eq(matchPlayers.matchId, state.matchId),
                        eq(matchPlayers.playerId, player.playerId)
                      )
                    )
                    .returning({ id: matchPlayers.id });
                  ledgerUpdated = updatedRows.length > 0;
                }
              } catch (dbErr: any) {
                console.warn(`⚠️ Failed to record penalty in match_players:`, dbErr.message);
              }
            }

            // هل توجد لعبة جارية فعلاً؟ (buffer الحالة يُدمج في finalizeMatch — لا معنى له خارج لعبة)
            const gameRunning = !!state.matchId && !state.winner
              && state.phase !== Phase.LOBBY && state.phase !== Phase.GAME_OVER;

            if (ledgerUpdated) {
              // مباراة محتسبة بالفعل → مصالحة مستهدفة فورية تلتقط الخصم من الدفتر
              // وتحدّث التجميعة الصحيحة حسب نوع الموسم (players.* أو player_season_stats)
              try {
                const { reconcileSeasonProgression } = await import('../services/reconcile.service.js');
                await reconcileSeasonProgression(seasonId, true, () => {}, { onlyPlayerIds: [player.playerId] });
              } catch (recErr: any) {
                console.warn(`⚠️ Targeted reconcile after penalty failed (will self-heal on next reconcile):`, recErr.message);
              }
              console.log(`📝 Penalty (${totalDeduction} RR) ledgered+reconciled for player ${player.playerId}, match ${state.matchId}`);
            } else if (gameRunning) {
              // أثناء المباراة → تخزين للدمج عند الاحتساب + أثر حيّ فوري للموسم العادي فقط
              if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] };
              if (!state.performanceTracking.penaltyEvents) state.performanceTracking.penaltyEvents = [];
              state.performanceTracking.penaltyEvents.push({
                physicalId: player.physicalId,
                playerId: player.playerId,
                rr: totalDeduction,
                round: state.round || 1,
                kicked: isKicked,
              });
              // 🏙️ لا أثر حيّ على players.*: الخصم يصل عبر صفّ الدفتر عند الاحتساب ثمّ المصالحة بالمدينة (مصدرٌ واحد)
              console.log(`📝 Penalty (${totalDeduction} RR) buffered for player ${player.playerId} (season ${seasonId}, regular: ${isRegular}, city: ${cityId ?? '-'}) — folded into ledger at finalize`);
            } else {
              // لوبي بلا مباراة (أو صف غير موجود لمباراة منتهية) → سجل دائم في rank_bonuses
              // يدخل في كل إعادة احتساب فلا يُمحى، ثم مصالحة مستهدفة لتحديث التجميعة فوراً
              let bonusSaved = false;
              try {
                const db2 = getDB();
                if (db2) {
                  await db2.execute(sql`
                    INSERT INTO rank_bonuses (player_id, rr, reason, season_id, city_id)
                    VALUES (${player.playerId}, ${totalDeduction}, ${'عقوبة ليدر (خارج مباراة) — غرفة ' + data.roomId}, ${seasonId}, ${cityId ?? null})
                  `);
                  bonusSaved = true;
                  const { reconcileSeasonProgression } = await import('../services/reconcile.service.js');
                  await reconcileSeasonProgression(seasonId, true, () => {}, { onlyPlayerIds: [player.playerId] });
                }
              } catch (bonusErr: any) {
                console.warn(`⚠️ Failed to record lobby penalty in rank_bonuses:`, bonusErr.message);
              }
              // ⚠️ لا نَعِد اللاعب بخصمٍ لم يُحفظ — الرسالة تتبع الحقيقة لا النيّة
              persistFailed = !bonusSaved;
              console.log(`📝 Penalty (${totalDeduction} RR) ${bonusSaved ? 'recorded as durable rank_bonus' : '⚠️ NOT recorded (insert failed)'} for player ${player.playerId} (no active match)`);
            }
            rankApplied = !persistFailed;
          } else {
            console.log(`📝 Penalty recorded WITHOUT rank effect for player ${player.playerId} (${isTestPenalty ? 'test location' : 'no active season'})`);
          }

          // إرسال إشعار فوري
          const rrSuffix = rankApplied ? `، مع خصم ${Math.abs(totalDeduction)} نقطة RR` : '';
          const bodyMsg = isKicked
            ? `حصلت على عقوبة (${player.penalties}/${maxPenalties}) وتم استبعادك من اللعبة${rrSuffix}!`
            : `حصلت على عقوبة (${player.penalties}/${maxPenalties})${rankApplied ? ` وتم خصم ${Math.abs(totalDeduction)} نقطة RR من رتبتك` : ''}.`;

          await sendPushToPlayer(
            player.playerId,
            '⚖️ عقوبة لاعب',
            bodyMsg,
            'penalty',
            { roomId: data.roomId }
          );
        } catch (e: any) {
          console.error(`❌ Failed to apply RR penalty for player ${player.playerId}:`, e.message);
        }

        // ── تسجيل جيران اللاعب المعاقب (للجلوس الذكي) ──
        try {
          const db = getDB();
          if (db && player.playerId) {
            const playerSeat = player.physicalId;
            const maxP = state.config.maxPlayers;
            const leftSeat = playerSeat === 1 ? maxP : playerSeat - 1;
            const rightSeat = playerSeat === maxP ? 1 : playerSeat + 1;
            const neighbors = state.players.filter(
              (p: any) => p.physicalId === leftSeat || p.physicalId === rightSeat
            );
            for (const neighbor of neighbors) {
              if (!neighbor.playerId) continue;
              const aId = Math.min(player.playerId, neighbor.playerId);
              const bId = Math.max(player.playerId, neighbor.playerId);
              const seatA = aId === player.playerId ? playerSeat : neighbor.physicalId;
              const seatB = bId === player.playerId ? playerSeat : neighbor.physicalId;
              await db.execute(sql`
                INSERT INTO penalty_neighbor_history (player_a_id, player_b_id, session_id, match_id, seat_a, seat_b, penalty_player_id)
                VALUES (${aId}, ${bId}, ${state.sessionId || null}, ${state.matchId || null}, ${seatA}, ${seatB}, ${player.playerId})
              `);
            }
            if (neighbors.length > 0) {
              console.log(`🪑 Recorded ${neighbors.length} penalty neighbors for player #${player.physicalId} (${player.name})`);
            }
          }
        } catch (neighborErr: any) {
          console.warn(`⚠️ Failed to record penalty neighbors:`, neighborErr.message);
        }
      }

      // إعلان العقوبة
      const arabicName = player.name;
      const rrNote = rankApplied ? `، وتم خصم ${Math.abs(totalDeduction)} نقطة RR` : '';
      const msg = isKicked
        ? `🛑 تم استبعاد اللاعب ${arabicName} لتجاوزه حد العقوبات المسموح به (${player.penalties}/${maxPenalties})${rrNote}.`
        : `⚠️ اللاعب ${arabicName} حصل على عقوبة (${player.penalties}/${maxPenalties})${rrNote}.`;

      io.to(data.roomId).emit('game:penalty-recorded', {
        physicalId: data.targetPhysicalId,
        penalties: player.penalties,
        maxPenalties,
        message: msg,
        isKicked,
      });

      // طرد اللاعب المطرود
      if (isKicked) {
        if (state.phase === Phase.LOBBY) {
          // 1. في اللوبي: حذف نهائي
          state.players = state.players.filter(p => p.physicalId !== data.targetPhysicalId);
          if (state.sessionId) {
            await removePlayerFromSession(state.sessionId, data.targetPhysicalId);
          }
          const room = activeRooms.get(data.roomId);
          if (room) {
            room.playerCount = presentPlayers(state).length;
          }
          io.to(data.roomId).emit('room:player-kicked', {
            physicalId: data.targetPhysicalId,
            totalPlayers: state.players.length,
          });
        } else {
          // 2. أثناء اللعب: ميت ومستبعد (لكن يبقى في الغرفة)
          player.isAlive = false;
          player.penaltyKicked = true; // علامة إقصاء بالعقوبات — للتفريق عن الموت العادي
          
          // إزالة من طابور التحدث الفعال
          if (state.discussionState?.speakingQueue) {
            state.discussionState.speakingQueue = state.discussionState.speakingQueue.filter(id => id !== data.targetPhysicalId);
          }
          // 🏁 الإقصاء خروجٌ كأيّ خروج: قد يحسم اللعبة
          const { winAfterRemoval } = await import('../game/removal-win.js');
          await winAfterRemoval(state);
        }

        // إبلاغ اللاعب المُقصى (يبقى في الغرفة — لا نطرده من السوكت)
        const allSockets = await io.in(data.roomId).fetchSockets();
        for (const s of allSockets) {
          if (s.data.role === 'player' && s.data.physicalId === data.targetPhysicalId) {
            if (state.phase === Phase.LOBBY) {
              // في اللوبي فقط: طرد فعلي من السوكت
              s.emit('player:kicked-self', {
                reason: `تم استبعادك لتجاوز حد العقوبات (${maxPenalties})${rrNote}.`,
              });
              s.leave(data.roomId);
            } else {
              // أثناء اللعب: إقصاء من اللعبة فقط (يبقى في الغرفة)
              s.emit('player:penalty-ejected', {
                reason: `تم إقصاؤك من هذه اللعبة لتجاوز حد العقوبات (${maxPenalties})${rrNote}.`,
                penalties: player.penalties,
                maxPenalties,
              });
            }
          }
        }
      }

      // حفظ في Redis
      await setGameState(data.roomId, state);

      // بث الحالة المحدثة للجميع
      await emitStateSanitized(io, data.roomId, 'game:state-updated', state);

      callback({ success: true, penalties: player.penalties, isKicked });
      console.log(`⚖️ Leader recorded penalty for player #${data.targetPhysicalId} in room ${data.roomId} (${player.penalties}/${maxPenalties})`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ══════════════════════════════════════════════════════
  // ↩️ إعادة لاعبٍ أُقصي بالعقوبات
  // ══════════════════════════════════════════════════════
  // `leader:record-penalty` كان طريقاً باتجاهٍ واحد: خطأٌ في الضغط أو عقوبةٌ
  // أُلغيت بعد نقاشٍ تعني لاعباً خارج اللعبة بلا رجعة.
  //
  // 🔴 الشرط الحاكم: **ما لم يُعرَض كرته على الشاشة**. بمجرّد أن يُكشف دورُه
  //    أمام الطاولة تصير المعلومة عامّة، وإعادته بعدها تفسد اللعبة لا تصلحها
  //    — فالكلّ يعرف دوره. ولهذا صار الكشفُ يُسجَّل في الحالة (`cardRevealed`)
  //    بعد أن كان بثّاً عابراً لا أثر له.
  socket.on('leader:restore-penalized', async (data: {
    roomId: string;
    targetPhysicalId: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }
      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      const player = state.players.find(p => p.physicalId === data.targetPhysicalId);
      if (!player) return callback({ success: false, error: 'اللاعب غير موجود' });
      if (!player.penaltyKicked) {
        return callback({ success: false, error: 'هذا اللاعب لم يُقصَ بالعقوبات' });
      }
      if (player.cardRevealed) {
        return callback({ success: false, error: 'عُرض كرته على الشاشة — لا يمكن إعادته بعد كشف دوره' });
      }

      player.isAlive = true;
      player.penaltyKicked = false;
      // تصفير العقوبات ضرورةٌ لا لطف: حارسُ `record-penalty` يرفض تسجيل عقوبةٍ
      // لمن بلغ الحدّ، فلو أُبقيت العقوبات عند الحدّ لعاد اللاعبُ بلا إمكان
      // معاقبته ولا إقصائه ثانيةً.
      player.penalties = 0;

      await setGameState(data.roomId, state);

      const room = activeRooms.get(data.roomId);
      if (room) room.playerCount = presentPlayers(state).length;

      // إبلاغ اللاعب نفسه — شاشته تقول «أُقصيت» حتّى يصلها نقيضُها
      for (const s of await io.in(data.roomId).fetchSockets()) {
        if (s.data.role === 'player' && s.data.physicalId === data.targetPhysicalId) {
          s.emit('player:penalty-restored', { message: 'رجعت للعبة — أُلغي إقصاؤك.' });
        }
      }
      // شاشة القاعة تتابع `isAlive` بأحداثٍ بعينها لا بالحالة الكاملة
      io.to(data.roomId).emit('admin:player-restored', {
        physicalId: data.targetPhysicalId,
        teamCounts: publicTeamCounts(state),
      });
      await emitStateSanitized(io, data.roomId, 'game:state-updated', state);

      callback({ success: true });
      console.log(`↩️ Leader restored penalized player #${data.targetPhysicalId} in room ${data.roomId}`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تحديث عدد اللاعبين الأقصى ──────────────────
  socket.on('room:update-max-players', async (data: {
    roomId: string;
    maxPlayers: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      if (state.phase !== Phase.LOBBY && state.phase !== Phase.GAME_OVER) {
        return callback({ success: false, error: 'يمكن التعديل في اللوبي أو بعد انتهاء اللعبة فقط' });
      }

      const newMax = Math.min(Math.max(data.maxPlayers, 6), 50);
      const oldMax = state.config.maxPlayers;

      // 👑 الليدر عدّل السعة يدوياً → لا يَفرض قالب المقاعد سعته بعد الآن (يسمح بتجاوز عدد التمبلت)
      state.config.maxPlayersManual = true;

      if (newMax === oldMax) {
        await updateRoom(data.roomId, { config: state.config });
        return callback({ success: true });
      }

      state.config.maxPlayers = newMax;

      if (newMax > oldMax) {
        // فقط تحديث الإعدادات — لا يتم إنشاء لاعبين افتراضيين
        await updateRoom(data.roomId, { config: state.config });
      } else {
        // حذف اللاعبين الزائدين من النهاية
        for (let i = oldMax; i > newMax; i--) {
          const player = state.players.find((p: any) => p.physicalId === i);
          if (player) {
            state.players = state.players.filter((p: any) => p.physicalId !== i);
            io.to(data.roomId).emit('room:player-kicked', {
              physicalId: i,
              totalPlayers: state.players.length,
            });
          }
        }
      }

      // 🔒 ما فوق السعة الجديدة يسقط من خريطة الإغلاق (وإلّا عاد مغلقاً لو كُبّرت لاحقاً)
      const locksTrimmed = SeatLocks.trimToCap(state);
      await updateRoom(data.roomId, { players: state.players, config: state.config, ...(locksTrimmed ? { seatLocks: (state as any).seatLocks } : {}) } as any);
      if (locksTrimmed) await emitSeatLocks(io, data.roomId, (state as any).seatLocks);
      if (newMax > oldMax) pokeSeatWaiters(io, data.roomId);   // كراسٍ جديدة مفتوحة — من ينتظر يعيد طلبه

      const room = activeRooms.get(data.roomId);
      if (room) {
        room.playerCount = presentPlayers(state).length;
        room.maxPlayers = newMax;
      }

      // بث تحديث الـ config
      io.to(data.roomId).emit('room:config-updated', {
        maxPlayers: newMax,
      });

      // 🗄️ write-through: اتساق سعة الغرفة في DB مع Redis
      if (state.sessionId) { await updateSessionMaxPlayers(state.sessionId, newMax); }

      callback({ success: true, maxPlayers: newMax });
      console.log(`👑 Leader updated maxPlayers: ${oldMax} → ${newMax}`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── 🔓 العودة لسعة القالب: مسح التجاوز اليدوي وإعادة المزامنة من القالب ──
  // (كان maxPlayersManual يقفل مزامنة القالب للأبد بلا أي طريقة للفك)
  socket.on('room:clear-max-manual', async (data: { roomId: string }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });
      if (state.phase !== Phase.LOBBY && state.phase !== Phase.GAME_OVER) {
        return callback({ success: false, error: 'يمكن التعديل في اللوبي أو بعد انتهاء اللعبة فقط' });
      }

      state.config.maxPlayersManual = false;
      // إعادة المزامنة من القالب فوراً (تُحدّث maxPlayers إن وُجد قالب)
      try { await loadSeatTemplateIntoState(state); } catch {}
      await setGameState(data.roomId, state);

      const room = activeRooms.get(data.roomId);
      if (room) room.maxPlayers = state.config.maxPlayers;
      if (state.sessionId) { await updateSessionMaxPlayers(state.sessionId, state.config.maxPlayers); }

      io.to(data.roomId).emit('room:config-updated', { maxPlayers: state.config.maxPlayers });
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
      callback({ success: true, maxPlayers: state.config.maxPlayers });
      console.log(`🔓 maxPlayersManual cleared — capacity re-synced to ${state.config.maxPlayers}`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تحديث إعدادات العقوبات ──────────────────
  socket.on('room:update-penalty-settings', async (data: {
    roomId: string;
    maxPenalties?: number;
    penaltyScope?: 'game' | 'room';
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      if (state.phase !== Phase.LOBBY && state.phase !== Phase.GAME_OVER) {
        return callback({ success: false, error: 'يمكن التعديل في اللوبي أو بعد انتهاء اللعبة فقط' });
      }

      if (data.maxPenalties !== undefined) {
        state.config.maxPenalties = Math.min(Math.max(data.maxPenalties, 1), 10);
      }
      if (data.penaltyScope !== undefined) {
        state.config.penaltyScope = data.penaltyScope;
      }

      await updateRoom(data.roomId, { config: state.config });

      io.to(data.roomId).emit('room:config-updated', {
        maxPenalties: state.config.maxPenalties,
        penaltyScope: state.config.penaltyScope,
      });

      await emitStateSanitized(io, data.roomId, 'game:state-updated', state);

      callback({ success: true, maxPenalties: state.config.maxPenalties, penaltyScope: state.config.penaltyScope });
      console.log(`⚖️ Leader updated penalty settings: maxPenalties=${state.config.maxPenalties}, scope=${state.config.penaltyScope}`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── 💣 تحديث إعداد القنبلة ──────────────────────────
  socket.on('room:update-bomb-setting', async (data: {
    roomId: string;
    bombEnabled: boolean;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      state.config.bombEnabled = data.bombEnabled;
      await updateRoom(data.roomId, { config: state.config });

      await emitStateSanitized(io, data.roomId, 'game:state-updated', state);
      callback({ success: true, bombEnabled: state.config.bombEnabled });
      console.log(`💣 Leader ${data.bombEnabled ? 'enabled' : 'disabled'} bomb ability`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تحديث خيار تعارف المافيا ────────────────────────
  socket.on('room:update-mafia-reveal', async (data: {
    roomId: string;
    allowMafiaReveal: boolean;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      state.config.allowMafiaReveal = data.allowMafiaReveal;
      await updateRoom(data.roomId, { config: state.config });

      callback({ success: true });
      console.log(`👑 Leader toggled mafia reveal: ${data.allowMafiaReveal}`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تحديث الحد الأقصى لتكرار المافيا ─────────────────
  socket.on('room:update-max-consecutive-mafia', async (data: {
    roomId: string;
    maxConsecutiveMafiaGames: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      state.config.maxConsecutiveMafiaGames = Math.max(0, data.maxConsecutiveMafiaGames);
      await updateRoom(data.roomId, { config: state.config });

      callback({ success: true });
      console.log(`👑 Leader updated max consecutive mafia games limit: ${data.maxConsecutiveMafiaGames}`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── ⚙️ تحديث موحّد لإعدادات اللعبة (يقبل الحقول المُرسَلة فقط) ──
  // يعمل في **كلّ المراحل** — قرار المالك 2026-09-11: مكانٌ واحد في واجهة الليدر يغيّر
  // الإعدادات أثناء اللعب (نمط الليل، غرفة التشاور، المواجهة…) بدل إغلاق اللعبة وفتح أخرى.
  // ما لا يجوز تغييره أثناء اللعب يُرفض بسببٍ صريح:
  //   - gameTimerMinutes: المؤقّت يعمل بمحرّكه (game:adjust-game-timer للتعديل الحيّ)
  //   - allowMafiaReveal: يُطبَّق عند ربط الأدوار فقط
  //   - nightMode: لا يتبدّل والليلُ جارٍ (تدفّق الليل يقرأه عند كلّ خطوة)
  // 🎛️ قيمُ تجهيز اللعبة الافتراضيّة — لحساب الليدر لا للغرفة (قرار المالك 2026-11-09)
  socket.on('leader:get-game-defaults', async (_data: unknown, callback) => {
    const done = (r: any) => { if (typeof callback === 'function') callback(r); };
    try {
      const staffId = Number(socket.data.authStaff?.id);
      if (socket.data.role !== 'leader' || !staffId) return done({ success: false, error: 'Only leader' });
      const db = getDB();
      const [row] = await db.select({ d: staffTable.gameDefaults }).from(staffTable).where(eq(staffTable.id, staffId)).limit(1);
      // 🔒 «أنماطي» (إغلاق المقاعد) تسكن العمود نفسه تحت مفتاحٍ محجوز — لا تُحسب «قيماً محفوظة»
      const raw: any = (row?.d && typeof row.d === 'object') ? { ...(row.d as any) } : null;
      if (raw) delete raw[SEAT_PATTERNS_KEY];
      done({ success: true, defaults: raw && Object.keys(raw).length ? raw : null });
    } catch (err: any) { done({ success: false, error: err.message }); }
  });

  // ── 🔒 «أنماطي»: أنماط إغلاق المقاعد على حساب الليدر (تُستدعى بلمسة في أيّ غرفة) ──
  socket.on('leader:seat-patterns', async (data: { save?: unknown }, callback) => {
    const done = (r: any) => { if (typeof callback === 'function') callback(r); };
    try {
      const staffId = Number(socket.data.authStaff?.id);
      if (socket.data.role !== 'leader' || !staffId) return done({ success: false, error: 'Only leader' });
      const db = getDB();
      const [row] = await db.select({ d: staffTable.gameDefaults }).from(staffTable).where(eq(staffTable.id, staffId)).limit(1);
      const cur: any = (row?.d && typeof row.d === 'object') ? row.d : {};
      if (data?.save === undefined) {
        return done({ success: true, patterns: Array.isArray(cur[SEAT_PATTERNS_KEY]) ? cur[SEAT_PATTERNS_KEY] : [] });
      }
      if (!Array.isArray(data.save)) return done({ success: false, error: 'أنماطٌ غير صالحة' });
      const clean = (data.save as any[]).slice(0, 8).map((p) => ({
        name: String(p?.name || '').trim().slice(0, 30) || 'نمط',
        cap: Math.min(50, Math.max(1, Math.floor(Number(p?.cap)) || 27)),
        map: SeatLocks.normalizeMap(p?.map, 50),
        rule: SeatLocks.normalizeRule(p?.rule),
      }));
      await db.update(staffTable).set({ gameDefaults: { ...cur, [SEAT_PATTERNS_KEY]: clean } } as any).where(eq(staffTable.id, staffId));
      done({ success: true, patterns: clean });
    } catch (err: any) { done({ success: false, error: err.message }); }
  });
  socket.on('leader:save-game-defaults', async (data: { defaults?: Record<string, unknown> }, callback) => {
    const done = (r: any) => { if (typeof callback === 'function') callback(r); };
    try {
      const staffId = Number(socket.data.authStaff?.id);
      if (socket.data.role !== 'leader' || !staffId) return done({ success: false, error: 'Only leader' });
      const d = data?.defaults;
      if (!d || typeof d !== 'object' || Array.isArray(d) || JSON.stringify(d).length > 4000) return done({ success: false, error: 'قيمٌ غير صالحة' });
      const db = getDB();
      // 🔒 «أنماطي» تسكن العمود نفسه — حفظ القيم لا يمحوها
      const [prev] = await db.select({ d: staffTable.gameDefaults }).from(staffTable).where(eq(staffTable.id, staffId)).limit(1);
      const keep = (prev?.d && typeof prev.d === 'object' && Array.isArray((prev.d as any)[SEAT_PATTERNS_KEY])) ? { [SEAT_PATTERNS_KEY]: (prev.d as any)[SEAT_PATTERNS_KEY] } : {};
      const { [SEAT_PATTERNS_KEY]: _drop, ...plain } = d as any;
      void _drop;
      await db.update(staffTable).set({ gameDefaults: { ...plain, ...keep } } as any).where(eq(staffTable.id, staffId));
      console.log(`🎛️ staff ${staffId} saved game defaults`);
      done({ success: true });
    } catch (err: any) { done({ success: false, error: err.message }); }
  });

  socket.on('room:update-settings', async (data: {
    roomId: string;
    gameName?: string;
    autoNightTime?: number;
    gameTimerMinutes?: number;
    maxPenalties?: number;
    penaltyScope?: 'game' | 'room';
    bombEnabled?: boolean;
    maxJustifications?: number;
    mafiaChatEnabled?: boolean;
    allowPlayerInvites?: boolean;
    confrontationEnabled?: boolean;
    confrontationsPerPlayer?: number;
    confrontationStageSeconds?: number;
    pulseEnabled?: boolean;
    pulseBreaksTies?: boolean;
    nightMode?: 'manual' | 'auto';
    mayorVoteWeight?: number;
    witchDisableRounds?: number;
    jesterSurviveRounds?: number;
    allowMafiaReveal?: boolean;
    alertMafiaGallery?: boolean;   // 🕵️ تنبيه فتح «التعرّف على المافيا»
    alertMyTasks?: boolean;        // 🕵️ تنبيه فتح «مهامّي»
    nightKind?: 'one' | 'queue';   // 🌙 طريقة الليل للّعبة كلّها
    nightSeconds?: number;
    nurseAuto?: boolean;           // 💉 الممرّضة تتولّى بلا سؤال
    setupPlan?: Record<string, unknown>; // 🎛️ خطّة التجهيز
    lateEntry?: { enabled?: boolean; waves?: Array<{ at?: number; count?: number; mafia?: number }>; recompute?: boolean }; // 🚪 الدخول المتأخّر
  }, callback) => {
    const done = (r: any) => { if (typeof callback === 'function') callback(r); };
    try {
      if (socket.data.role !== 'leader') return done({ success: false, error: 'Only leader' });

      const state = await getRoom(data.roomId);
      if (!state) return done({ success: false, error: 'Room not found' });
      const betweenGames = state.phase === Phase.LOBBY || state.phase === Phase.GAME_OVER;

      // ⏱️ المؤقّت يبدأ عند «ابدأ اللعبة» (binding-complete) — فيُقبل حتّى تلك اللحظة (الرجوع من التوزيع يعدّله)
      const beforeStart = betweenGames || state.phase === Phase.ROLE_GENERATION || state.phase === Phase.ROLE_BINDING;
      if (!beforeStart && typeof data.gameTimerMinutes === 'number')
        return done({ success: false, error: 'مؤقّت اللعبة يُضبط قبل البدء — أثناء اللعب عدّله من شريط المؤقّت (±)' });
      // 🔴 يُطبَّق عند تأكيد الربط — فيجوز حتى تلك اللحظة (كما يسمح زرّ صفحة الربط نفسه)
      const beforeReveal = betweenGames || ((state.phase === Phase.ROLE_GENERATION || state.phase === Phase.ROLE_BINDING) && !(state as any).rolesConfirmed);
      if (!beforeReveal && typeof data.allowMafiaReveal === 'boolean')
        return done({ success: false, error: 'تعارف المافيا يُطبَّق عند ربط الأدوار — يُضبط بين الألعاب' });
      if (state.phase === Phase.NIGHT && data.nightMode)
        return done({ success: false, error: 'لا يتبدّل نمط الليل والليلُ جارٍ — غيّره في النهار ليسري على الليلة التالية' });
      // 🃏 كرتٌ مكرَّر في هذه اللعبة ⇒ الوضعُ الآليّ مقفل حتّى نهايتها
      if (!betweenGames && data.nightMode === 'auto' && state.config.duplicateRoles)
        return done({ success: false, code: 'DUPLICATE_ROLES_LOCK', error: 'في اللعبة كرتٌ مكرَّر — الوضع الآليّ مقفل حتّى نهايتها. استعمل «الليلة الواحدة» أو الطابور اليدويّ' });
      // 🔮 كروت النبوءة لا تعمل في الوضع الآليّ القديم (قرار البناء ب١)
      if (!betweenGames && data.nightMode === 'auto' && (state.config as any).prophecyCards)
        return done({ success: false, code: 'PROPHECY_LOCK', error: 'في اللعبة كرتٌ من موسم النبوءة — الوضع الآليّ مقفل حتّى نهايتها. استعمل «الليلة الواحدة» أو الطابور اليدويّ' });

      const c = state.config;
      if (typeof data.gameName === 'string' && data.gameName.trim()) c.gameName = data.gameName.trim().slice(0, 60);
      if (typeof data.autoNightTime === 'number') c.autoNightTime = Math.min(Math.max(Math.floor(data.autoNightTime), 5), 60);
      if (typeof data.gameTimerMinutes === 'number') {
        // ⏱️ 45 · 60 · 75 · 90 (قرار المالك 2026-11-20) — الافتراضيّ 60، ولا «بلا مؤقّت» من الواجهة الجديدة
        const m = Math.max(0, Math.floor(data.gameTimerMinutes));
        c.gameTimerEnabled = m > 0;
        c.gameTimerMinutes = m > 0 ? Math.min(180, m) : 60;
      }
      if (typeof data.maxPenalties === 'number') c.maxPenalties = Math.min(Math.max(Math.floor(data.maxPenalties), 1), 10);
      if (data.penaltyScope === 'game' || data.penaltyScope === 'room') c.penaltyScope = data.penaltyScope;
      if (typeof data.bombEnabled === 'boolean') c.bombEnabled = data.bombEnabled;
      if (typeof data.maxJustifications === 'number') c.maxJustifications = Math.min(Math.max(Math.floor(data.maxJustifications), 1), 5);
      if (typeof data.mafiaChatEnabled === 'boolean') c.mafiaChatEnabled = data.mafiaChatEnabled;
      if (typeof data.allowPlayerInvites === 'boolean') c.allowPlayerInvites = data.allowPlayerInvites;
      // ⚔️ مواجهة النهار الوجاهيّة: تفعيل + حدّ الطلبات لكلّ لاعب في اللعبة (1-5)
      if (typeof data.confrontationEnabled === 'boolean') c.confrontationEnabled = data.confrontationEnabled;
      if (typeof data.confrontationsPerPlayer === 'number') c.confrontationsPerPlayer = Math.min(Math.max(Math.floor(data.confrontationsPerPlayer), 1), 5);
      if (typeof data.confrontationStageSeconds === 'number') c.confrontationStageSeconds = Math.min(300, Math.max(20, Math.floor(data.confrontationStageSeconds)));
      if (typeof data.pulseEnabled === 'boolean') c.pulseEnabled = data.pulseEnabled;
      if (typeof data.pulseBreaksTies === 'boolean') c.pulseBreaksTies = data.pulseBreaksTies;
      // 🌙 نمط الليل — يسري على الليلة التالية (الغرف البعيدة تفرض auto)
      if (data.nightMode === 'manual' || data.nightMode === 'auto') c.nightMode = c.isRemote ? 'auto' : data.nightMode;
      // 🎩🧙🤡 معاملات الأدوار — تُقرأ لحظة الاستعمال فتسري على ما بعد التغيير
      if (typeof data.mayorVoteWeight === 'number') c.mayorVoteWeight = Math.min(4, Math.max(1, Math.floor(data.mayorVoteWeight)));
      // 🧙‍♀️ ثابتٌ جولتين (roles.ts) — قيمة العميل تُتجاهَل
      if (typeof data.witchDisableRounds === 'number') c.witchDisableRounds = WITCH_DISABLE_ROUNDS;
      if (typeof data.jesterSurviveRounds === 'number') c.jesterSurviveRounds = Math.min(5, Math.max(1, Math.floor(data.jesterSurviveRounds)));
      if (typeof data.allowMafiaReveal === 'boolean') c.allowMafiaReveal = data.allowMafiaReveal;
      // 🕵️ تنبيهاتُ المراقبة — تسري فوراً في أيّ طور (الحرسُ وسجلُّ العمليّات يبقيان يعملان)
      if (typeof data.alertMafiaGallery === 'boolean') c.alertMafiaGallery = data.alertMafiaGallery;
      if (typeof data.alertMyTasks === 'boolean') c.alertMyTasks = data.alertMyTasks;
      if (data.nightKind === 'one' || data.nightKind === 'queue') c.nightKind = data.nightKind;
      if (typeof data.nightSeconds === 'number') c.nightSeconds = Math.min(180, Math.max(30, Math.floor(data.nightSeconds)));
      if (typeof data.nurseAuto === 'boolean') c.nurseAuto = data.nurseAuto;
      if (data.setupPlan && typeof data.setupPlan === 'object' && !Array.isArray(data.setupPlan) && JSON.stringify(data.setupPlan).length <= 4000) c.setupPlan = data.setupPlan;
      // 🚪 خطّة الدخول المتأخّر تُضبط قبل البدء فقط — بعده يديرها الموجّه من «الدخول» (المرحلة 4)
      if (data.lateEntry && typeof data.lateEntry === 'object' && (betweenGames || state.phase === Phase.ROLE_GENERATION || state.phase === Phase.ROLE_BINDING)) {
        const { normalizeLatePlan } = await import('../game/late-entry.js');
        const { liveCardsOn } = await import('../services/feature-flags.js');
        c.lateEntry = normalizeLatePlan(data.lateEntry, !!c.isRemote);
        // 🎚️ مطفأ حتّى يُفعَّل المفتاح (ويعمل في غرف موقع الاختبار) — الخطّة تُحفظ لكن لا تعمل
        if (c.lateEntry.enabled && !(await liveCardsOn(state))) c.lateEntry.enabled = false;
      }

      await updateRoom(data.roomId, { config: c });
      // بثّ الحالة الكاملة المُعقّمة → واجهة المضيف تحدّث فوراً عبر مستمع game:state-updated
      await emitStateSanitized(io, data.roomId, 'game:state-updated', state);
      // الأعلام العامّة (لا تكشف هويّة) — تطبيق اللاعب يقرأ mafiaChatEnabled/confrontationEnabled منها
      io.to(data.roomId).emit('room:config-updated', {
        updated: true,
        mafiaChatEnabled: c.mafiaChatEnabled === true,
        confrontationEnabled: c.confrontationEnabled === true,
        confrontationsPerPlayer: c.confrontationsPerPlayer ?? 1,
        nightMode: c.nightMode,
      });
      // ⚔️ أثناء النقاش: لوحة الليدر وهواتف اللاعبين تحمل الحمولة الكاملة
      if (state.phase === Phase.DAY_DISCUSSION && (typeof data.confrontationEnabled === 'boolean' || typeof data.confrontationsPerPlayer === 'number' || typeof data.confrontationStageSeconds === 'number' || typeof data.pulseEnabled === 'boolean' || typeof data.pulseBreaksTies === 'boolean')) {
        io.to(data.roomId).emit('day:confrontation-updated', { event: 'settings', id: null, ...publicConfrontations(state as any) });
      }

      console.log(`⚙️ Leader updated room settings for ${data.roomId} (${state.phase}): ${Object.keys(data).filter(k => k !== 'roomId').join(', ')}`);
      done({ success: true, config: c });
    } catch (err: any) {
      done({ success: false, error: err.message });
    }
  });

  // ── تفعيل/تعطيل المحرك الديناميكي ──────────────────
  socket.on('room:toggle-dynamic-engine', async (data: {
    roomId: string;
    useDynamicEngine: boolean;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // 🃏 المحرّكُ القديم مفهرسٌ بالدور — نسختان من كرتٍ فيه تمحو إحداهما الأخرى
      const midGame = state.phase !== Phase.LOBBY && state.phase !== Phase.GAME_OVER;
      if (!data.useDynamicEngine && midGame && state.config.duplicateRoles) {
        return callback({ success: false, code: 'DUPLICATE_ROLES_LOCK', error: 'في اللعبة كرتٌ مكرَّر — المحرّك القديم لا يدعمه' });
      }
      if (!data.useDynamicEngine && midGame && (state.config as any).prophecyCards) {
        return callback({ success: false, code: 'PROPHECY_LOCK', error: 'في اللعبة كرتٌ من موسم النبوءة — المحرّك القديم لا يدعمه' });
      }

      state.config.useDynamicEngine = data.useDynamicEngine;
      await updateRoom(data.roomId, { config: state.config });

      callback({ success: true });
      console.log(`🧩 Leader toggled dynamic engine: ${data.useDynamicEngine}`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── بدء توليد الأدوار ──────────────────────────
  socket.on('room:start-generation', async (data: { roomId: string; releaseAbsent?: boolean; supportsAbsentPrompt?: boolean }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader can start generation' });
      }

      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // ══ 👥 قياس الأدوار على الحاضرين فعلاً ══
      // كان يُقاس بـ players.length الخام، فيأخذ من غادر القاعة (مقعده محجوز ١٠ دقائق
      // أو مجمّد) دوراً ويبدأ اللعبة «حيّاً»: يدخل طابور النقاش وقوائم الأهداف
      // ومعادلة الفوز ويُسجّل له رانك — بينما شاشة العرض تُخفيه فيحتار الليدر.
      const absent = state.players.filter((p: any) => p.seatHeld || p.frozen);

      // 🤝 تفاوضٌ على القدرة — لا يُحبَس عميلٌ قديم.
      // بعد النشر يبقى متصفّح الليدر على الحزمة السابقة حتى يُحدَّث، وهي لا تعرف
      // رمز ABSENT_PLAYERS. لو رددنا به لوقف عند «بدء لعبة جديدة» بلا مخرج —
      // عطبٌ في منتصف ليلةٍ عاملة. فالسؤال يُطرح على من يعرف الجواب فقط،
      // ومن لا يعرفه تُحرَّر مقاعده تلقائيّاً (وهو أفضل من السلوك القديم الذي
      // كان يمنح الغائبَ دوراً ويُدخله معادلة الفوز والرانك) مع تنبيهٍ صريح.
      if (absent.length > 0 && !data.releaseAbsent && data.supportsAbsentPrompt) {
        return callback({
          success: false,
          code: 'ABSENT_PLAYERS',
          error: `${absent.length} مقعدً لمغادرين — حرّرها أو انتظر عودتهم`,
          absent: absent.map((p: any) => ({
            physicalId: p.physicalId,
            name: p.name,
            reason: p.frozen ? 'frozen' : 'seatHeld',
          })),
        });
      }
      if (absent.length > 0 && !data.releaseAbsent && !data.supportsAbsentPrompt) {
        console.log(`ℹ️ Legacy client: auto-releasing ${absent.length} absent seat(s) in ${data.roomId}`);
        try {
          await emitTrustedOnly(io, data.roomId, 'leader:absent-auto-released', {
            seats: absent.map((p: any) => ({ physicalId: p.physicalId, name: p.name })),
            note: 'حُرّرت مقاعد مغادرين تلقائيّاً قبل توزيع الأدوار',
          });
        } catch {}
      }
      if (absent.length > 0) {
        const freed = absent.map((p: any) => p.physicalId);
        state.players = state.players.filter((p: any) => !p.seatHeld && !p.frozen);
        await setGameState(data.roomId, state);
        const rm = activeRooms.get(data.roomId);
        if (rm) rm.playerCount = presentPlayers(state).length;
        io.to(data.roomId).emit('room:absent-released', { seats: freed });
        console.log(`🧹 Released ${freed.length} absent seat(s) before role generation: ${freed.join(', ')}`);
      }

      const playerCount = presentPlayers(state).length;
      if (playerCount < 6) {
        return callback({ success: false, error: 'يجب أن يكون هناك 6 لاعبين على الأقل' });
      }

      // 🌙 بدايةُ اللعبة عند اللاعب هي هذه اللحظة — دخولُ شاشة اختيار الأدوار —
      //    لا لحظةَ اعتماد التوزيع. تُختم مرّةً واحدة فلا تُزحزحها إعادةُ توليد.
      //    (مؤقّتُ اللعبة يبقى يبدأ بعد الاعتماد — سلوكٌ مقصود لا يُمسّ.)
      if (!state.setupStartedAt) {
        state.setupStartedAt = Date.now();
        await updateRoom(data.roomId, { setupStartedAt: state.setupStartedAt });
        if (state.activityId) void notifyScheduleDrift(Number(state.activityId), Number(state.sessionId));
      }

      // 🧩 Feature Flag: المحرك الديناميكي أو القديم
      if (state.config.useDynamicEngine) {
        try {
          const dynamicResult = await generateRolesDynamic(playerCount);
          await setPhase(data.roomId, Phase.ROLE_GENERATION);
          io.to(data.roomId).emit('game:phase-changed', { phase: Phase.ROLE_GENERATION });

          socket.emit('setup:roles-generated', {
            mafiaRoles: dynamicResult.mafiaRoles,
            citizenRoles: dynamicResult.citizenRoles,
            neutralRoles: dynamicResult.neutralRoles,
            totalMafia: dynamicResult.totalMafia,
            totalCitizens: dynamicResult.totalCitizens,
            totalNeutral: dynamicResult.totalNeutral,
            isDynamic: true,
          });

          callback({ success: true });
          console.log(`🧩 Dynamic roles generated for ${playerCount} players`);
        } catch (dynErr: any) {
          console.warn(`⚠️ Dynamic engine failed, falling back:`, dynErr.message);
          // Fallback إلى المحرك القديم
          const generated = generateRoles(playerCount);
          await setPhase(data.roomId, Phase.ROLE_GENERATION);
          io.to(data.roomId).emit('game:phase-changed', { phase: Phase.ROLE_GENERATION });
          socket.emit('setup:roles-generated', {
            mafiaRoles: generated.mafiaRoles,
            citizenRoles: generated.citizenRoles,
            totalMafia: generated.totalMafia,
            totalCitizens: generated.totalCitizens,
          });
          callback({ success: true });
        }
      } else {
        const generated = generateRoles(playerCount);
        await setPhase(data.roomId, Phase.ROLE_GENERATION);
        io.to(data.roomId).emit('game:phase-changed', { phase: Phase.ROLE_GENERATION });

        socket.emit('setup:roles-generated', {
          mafiaRoles: generated.mafiaRoles,
          citizenRoles: generated.citizenRoles,
          totalMafia: generated.totalMafia,
          totalCitizens: generated.totalCitizens,
        });

        callback({ success: true });
        console.log(`🎲 Roles generated for ${playerCount} players`);
      }
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── اعتماد الأدوار النهائية ──────────────────────
  socket.on('setup:roles-confirmed', async (data: {
    roomId: string;
    roles: Role[];
    assassinContractCount?: number;    // 🔪 عدد عقود السفّاح
    jesterSurviveRounds?: number;      // 🤡 جولات نجاة المهرج
    witchDisableRounds?: number;       // 🧙‍♀️ راوندات تعطيل الساحرة
    mayorVoteWeight?: number;          // 🎩 وزن صوت العمدة بعد الكشف
    phoenixRebirths?: number;          // 🔥 رصيد نهوض العنقاء
    confirmDuplicates?: boolean;       // 🃏 الليدر أكّد الكروت المكرّرة
    supportsDuplicatePrompt?: boolean; // 🃏 العميل يعرض سؤال التأكيد (تفاوضٌ — العميل القديم يُبلَّغ بالتحديث)
    assassinMode?: 'RIVALS' | 'PARTNERS'; // 🔪🔪 نمط السفّاحين حين يتعدّدون
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader can confirm roles' });
      }

      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });
      // 🔒 الحوضُ يُعتمد قبل اللعب وحده — شاشةٌ قديمة ترسله أثناء اللعب كانت تعيد الطور إلى الربط
      if (state.phase !== Phase.LOBBY && state.phase !== Phase.ROLE_GENERATION && state.phase !== Phase.ROLE_BINDING) {
        return callback({ success: false, code: 'GAME_IN_PROGRESS', error: 'اللعبة جارية — لا يُعتمد حوضٌ جديد قبل انتهائها' });
      }

      const aliveCount = state.players.filter((p: any) => p.isAlive !== false).length;
      const validation = validateRoleDistribution(data.roles, aliveCount);
      if (!validation.valid) {
        return callback({ success: false, error: validation.error });
      }

      // 🔮 صفحة الأدوار القديمة لا تعرف كروت النبوءة — تُوزَّع من صفحة الإعداد الجديدة وحدها
      if ((data.roles || []).some((r: any) => isProphecyRole(r))) {
        return callback({ success: false, code: 'PROPHECY_LEGACY', error: 'كروت موسم النبوءة تُوزَّع من صفحة الإعداد الجديدة («اللعبة والكروت») وحدها' });
      }
      (state.config as any).prophecyCards = false;

      // 🃏 الكروت المكرّرة (قرار المالك 2026-11-06): الممنوعُ يُرفض، والمسموحُ لا يُعتمد إلّا بتأكيد الليدر
      const dup = analyzeDuplicates(data.roles);
      const nameOf = (r: string) => (ROLE_NAMES_AR as Record<string, string>)[r] || r;
      if (dup.blocked.length) {
        return callback({
          success: false, code: 'DUPLICATE_ROLES_BLOCKED', duplicates: dup,
          error: `كرتٌ لا يتكرّر: ${dup.blocked.map(d => `${nameOf(d.role)} (${d.reason})`).join(' · ')}`,
        });
      }
      if (dup.allowed.length && state.config.isRemote) {
        return callback({ success: false, code: 'DUPLICATE_ROLES_REMOTE', duplicates: dup, error: 'الغرف عن بُعد لا تدعم الكروت المكرّرة' });
      }
      if (dup.allowed.length && !data.confirmDuplicates) {
        return callback({
          success: false, code: 'DUPLICATE_ROLES', duplicates: dup,
          error: data.supportsDuplicatePrompt
            ? `في التوزيع كروتٌ مكرّرة: ${dup.allowed.map(d => `${nameOf(d.role)} ×${d.count}`).join(' · ')} — أكّدها`
            : 'في التوزيع كرتٌ مكرّر — حدّث صفحة الليدر (Ctrl+F5) ليظهر سؤال التأكيد',
        });
      }
      state.config.duplicateRoles = dup.allowed.length > 0;
      let nightModeSwitched = false;
      if (state.config.duplicateRoles) {
        // المحرّكُ القديم والوضعُ الآليّ مفهرسان بالدور — النسخةُ الثانية تصير بلا أثر فيهما
        state.config.useDynamicEngine = true;
        if (state.config.nightMode === 'auto') { state.config.nightMode = 'manual'; nightModeSwitched = true; }
      }
      // 🔪🔪 نمطُ السفّاحين — يُحفظ حين يتعدّدون، ويُمحى بغيرهم كي لا يرثه توزيعٌ لاحق
      const assassinCount = data.roles.filter(r => (r as string) === 'ASSASSIN').length;
      if (assassinCount >= 2) state.config.assassinMode = isAssassinMode(data.assassinMode) ? data.assassinMode : 'RIVALS';
      else delete state.config.assassinMode;

      // 🔪 حفظ إعدادات الأدوار المحايدة في config
      if (data.assassinContractCount !== undefined) {
        state.config.assassinContractCount = Math.min(6, Math.max(2, data.assassinContractCount));
      }
      if (data.jesterSurviveRounds !== undefined) {
        state.config.jesterSurviveRounds = data.jesterSurviveRounds;
      }
      // 🧙‍♀️ حفظ إعدادات الساحرة
      if (data.witchDisableRounds !== undefined) {
        state.config.witchDisableRounds = WITCH_DISABLE_ROUNDS; // 🧙‍♀️ ثابتٌ جولتين — قيمة العميل تُتجاهَل
      }
      // 🎩 وزن صوت العمدة بعد كشفه (نمط عقود السفّاح)
      if (data.mayorVoteWeight !== undefined) {
        state.config.mayorVoteWeight = Math.min(4, Math.max(1, data.mayorVoteWeight));
      }
      // 🔥 رصيد نهوض العنقاء — يُقرأ عند ربط الأدوار ثمّ يثبت طوال اللعبة
      if (data.phoenixRebirths !== undefined) {
        state.config.phoenixRebirths = Math.min(3, Math.max(1, data.phoenixRebirths));
      }

      // 🔒 تحت القفل، والطورُ يُعاد فحصه: طلبان متزامنان أو بدءٌ سبقه لا يُكتب فوقهما
      const applied = await withRoomLock(data.roomId, async () => {
        const fresh = await getRoom(data.roomId);
        if (!fresh) return 'Room not found';
        if (fresh.phase !== Phase.LOBBY && fresh.phase !== Phase.ROLE_GENERATION && fresh.phase !== Phase.ROLE_BINDING) {
          return 'اللعبة جارية — لا يُعتمد حوضٌ جديد قبل انتهائها';
        }
        fresh.phase = Phase.ROLE_BINDING;
        fresh.rolesPool = data.roles;
        fresh.config = state.config;
        fresh.rolesConfirmed = false;   // حوضٌ جديد ⇒ ما وصل الهواتف قبله لم يعد صالحاً
        bumpBindingRev(fresh);
        await setGameState(data.roomId, fresh);
        return null;
      });
      if (applied) return callback({ success: false, code: 'GAME_IN_PROGRESS', error: applied });
      io.to(data.roomId).emit('game:phase-changed', { phase: Phase.ROLE_BINDING });

      socket.emit('setup:binding-start', {
        players: state.players.map(p => ({ physicalId: p.physicalId, name: p.name })),
        roles: data.roles,
      });

      if (state.config.duplicateRoles) {
        console.log(`🃏 Duplicate roles confirmed in ${data.roomId}: ${dup.allowed.map(d => `${d.role}×${d.count}`).join(', ')}${assassinCount >= 2 ? ` · assassins ${state.config.assassinMode}` : ''}${nightModeSwitched ? ' · night auto→manual' : ''}`);
      }
      callback({ success: true, nightModeSwitched, duplicateRoles: state.config.duplicateRoles });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ══ 🔗 ربط الأدوار — كلُّ تعديلٍ تحت قفل الغرفة ويُكتب مرّةً واحدة (game/role-binding.ts) ══
  // حادثة 2026-11-19: توزيعان متزامنان من جهازَي موجّهَين كتبا لاعباً لاعباً فاختلطا ⇒ شيخان وساحرتان.

  /** للموجّهين وحدهم (فيه الأدوار): كلُّ شاشة ربطٍ مفتوحة تعيد رسم نفسها من الخادم */
  async function emitBindingToLeaders(roomId: string, state: any) {
    try {
      const snap = bindingSnapshot(state);
      const sockets = await io.in(roomId).fetchSockets();
      for (const sk of sockets) if (sk.data?.role === 'leader') sk.emit('setup:binding-updated', snap);
    } catch {}
  }

  const BINDING_PHASE_ERROR = 'ليس في مرحلة توزيع الأدوار — اللعبة بدأت أو لم يُعتمد الحوض بعد';

  // ── ربط دور بلاعب (Drag & Drop) ──────────────────
  socket.on('setup:bind-role', async (data: {
    roomId: string;
    physicalId: number;
    role: Role;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader can bind roles' });
      }
      const out: any = await withRoomLock(data.roomId, async () => {
        const state: any = await getRoom(data.roomId);
        if (!state) return { success: false, error: 'Room not found' };
        if (state.phase !== Phase.ROLE_BINDING) return { success: false, code: 'NOT_BINDING', error: BINDING_PHASE_ERROR };
        const player = state.players.find((p: any) => p.physicalId === data.physicalId);
        if (!player) return { success: false, error: `Player #${data.physicalId} not found` };
        const allowed = canBindRole(state, data.physicalId, data.role);
        if (allowed.ok === false) return { success: false, code: allowed.code, error: allowed.error, bindingRev: state.bindingRev || 0 };
        player.role = data.role;
        state.rolesConfirmed = false;   // ما وصل الهواتف لم يعد هو التوزيع
        bumpBindingRev(state);
        await setGameState(data.roomId, state);
        return { success: true, bindingRev: state.bindingRev, state };
      });
      const { state, ...res } = out;
      callback(res);
      if (out.success) {
        console.log(`🔗 Role bound: #${data.physicalId} → ${data.role}`);
        void emitBindingToLeaders(data.roomId, state);
      }
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── إلغاء ربط دور من لاعب (Unbind) ──────────────
  socket.on('setup:unbind-role', async (data: {
    roomId: string;
    physicalId: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader can unbind roles' });
      }
      const out: any = await withRoomLock(data.roomId, async () => {
        const state: any = await getRoom(data.roomId);
        if (!state) return { success: false, error: 'Room not found' };
        if (state.phase !== Phase.ROLE_BINDING) return { success: false, code: 'NOT_BINDING', error: BINDING_PHASE_ERROR };
        const player = state.players.find((p: any) => p.physicalId === data.physicalId);
        if (!player) return { success: false, error: `Player #${data.physicalId} not found` };
        player.role = null;
        state.rolesConfirmed = false;
        bumpBindingRev(state);
        await setGameState(data.roomId, state);
        return { success: true, bindingRev: state.bindingRev, state };
      });
      const { state, ...res } = out;
      callback(res);
      if (out.success) {
        console.log(`🔓 Role unbound: #${data.physicalId}`);
        void emitBindingToLeaders(data.roomId, state);
      }
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── توزيع عشوائي انتقائي للأدوار (Mixed Manual/Random Distribution) ──
  // 🔒 يُحسب كاملاً في الذاكرة تحت القفل ثمّ يُكتب مرّةً واحدة — طلبان متزامنان يتتابعان ولا يختلطان.
  // `auto`: التوزيع التلقائيّ عند فتح شاشة الربط — لا يكتب فوق توزيعٍ قائم (شاشةُ موجّهٍ ثانٍ
  //         تُفتح بعد الأوّل تعرض توزيعه بدل أن تخلط عليه).
  socket.on('setup:random-assign', async (data: { roomId: string; lockedPhysicalIds?: number[]; auto?: boolean }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      const out: any = await withRoomLock(data.roomId, async () => {
        const state: any = await getRoom(data.roomId);
        if (!state) return { success: false, error: 'Room not found' };
        if (state.phase !== Phase.ROLE_BINDING) {
          return { success: false, error: 'ليس في مرحلة توزيع الأدوار' };
        }

        const pool = [...(state.rolesPool || [])];
        const alivePlayers = state.players.filter((p: any) => p.isAlive !== false);

        if (pool.length !== alivePlayers.length) {
          return { success: false, error: `عدد الأدوار (${pool.length}) لا يطابق عدد اللاعبين (${alivePlayers.length})` };
        }

        if (data.auto && alivePlayers.some((p: any) => !!p.role)) {
          return { success: true, skipped: true, state, bindingRev: Number(state.bindingRev) || 0 };
        }

        const lockedIds = data.lockedPhysicalIds || [];

        // 1. تحديد اللاعبين المثبتين وأدوارهم
        const lockedPlayers = alivePlayers.filter((p: any) => lockedIds.includes(p.physicalId) && p.role !== null);

        // 2. تحديد اللاعبين غير المثبتين
        const remainingPlayers = alivePlayers.filter((p: any) => !lockedPlayers.some((lp: any) => lp.physicalId === p.physicalId));

        // 3. بناء قائمة الأدوار المتبقية بعد استبعاد الأدوار المثبتة
        //    🔒 مثبَّتٌ لا مكان لدوره في الحوض (تكرارٌ زائد) لا يُحفظ — يدخل القرعة كغيره
        const remainingRoles = [...pool];
        for (const lp of [...lockedPlayers]) {
          const index = remainingRoles.indexOf(lp.role);
          if (index !== -1) remainingRoles.splice(index, 1);
          else { lockedPlayers.splice(lockedPlayers.indexOf(lp), 1); remainingPlayers.push(lp); }
        }

        // 4. استرجاع تاريخ الأدوار للاعبين غير المثبتين وتحديد الممنوعين من المافيا
        const maxConsecutive = state.config.maxConsecutiveMafiaGames ?? 3;
        const restrictedPhysicalIds: number[] = [];

        if (maxConsecutive > 0) {
          const { getPlayerLastRoles } = await import('../services/player.service.js');
          for (const p of remainingPlayers) {
            if (p.playerId) {
              const lastRoles = await getPlayerLastRoles(p.playerId, maxConsecutive);
              if (lastRoles.length >= maxConsecutive && lastRoles.every(r => isMafiaRole(r as Role))) {
                restrictedPhysicalIds.push(p.physicalId);
              }
            }
          }
        }

        // 5. موازنة الاستبعاد لتجنب التعارض (Deadlocks)
        const remainingMafiaRoles = remainingRoles.filter(r => isMafiaRole(r));
        const maxRestrictedAllowed = remainingPlayers.length - remainingMafiaRoles.length;

        let finalRestrictedIds = [...restrictedPhysicalIds];
        if (finalRestrictedIds.length > maxRestrictedAllowed) {
          finalRestrictedIds = finalRestrictedIds.slice(0, maxRestrictedAllowed);
        }

        // 6. توزيع الأدوار غير المافيا للاعبين المستبعدين أولاً
        const restrictedPlayers = remainingPlayers.filter((p: any) => finalRestrictedIds.includes(p.physicalId));
        const nonRestrictedPlayers = remainingPlayers.filter((p: any) => !finalRestrictedIds.includes(p.physicalId));

        const assignableRemainingRoles = [...remainingRoles];

        // إلغاء ربط جميع اللاعبين غير المثبتين (في الذاكرة — الكتابة مرّة واحدة في النهاية)
        for (const p of remainingPlayers) p.role = null;

        for (const player of restrictedPlayers) {
          const nonMafiaRoleIndex = assignableRemainingRoles.findIndex(r => !isMafiaRole(r));
          if (nonMafiaRoleIndex !== -1) {
            player.role = assignableRemainingRoles[nonMafiaRoleIndex];
            assignableRemainingRoles.splice(nonMafiaRoleIndex, 1);
          }
        }

        // 7. خلط الأدوار المتبقية عشوائياً (Fisher-Yates)
        for (let i = assignableRemainingRoles.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [assignableRemainingRoles[i], assignableRemainingRoles[j]] = [assignableRemainingRoles[j], assignableRemainingRoles[i]];
        }

        // 8. ربط الأدوار المخلوطة باللاعبين غير المستبعدين
        for (let i = 0; i < nonRestrictedPlayers.length; i++) {
          nonRestrictedPlayers[i].role = assignableRemainingRoles[i] ?? null;
        }

        // 9. بوّابةٌ قبل الكتابة: الناتج يطابق الحوض تماماً — وإلّا لا يُكتب شيء
        const issue = exactIssues(bindingDiff(state));
        if (issue) {
          console.error(`❌ random-assign produced a mismatch in ${data.roomId}: ${issue}`);
          return { success: false, code: 'ROLE_MISMATCH', error: issue };
        }

        // 10. الاعتمادُ يسقط — التوزيع الجديد لم يصل الهواتف
        state.rolesConfirmed = false;
        bumpBindingRev(state);
        await setGameState(data.roomId, state);
        return {
          success: true, state, bindingRev: state.bindingRev,
          _log: `🎲 Mixed role assignment complete in room ${data.roomId} — ${lockedPlayers.length} locked, ${restrictedPlayers.length} restricted, ${nonRestrictedPlayers.length} randomized (rev ${state.bindingRev})`,
        };
      });

      const { _log, ...res } = out;
      callback(res);
      if (_log) {
        console.log(_log);
        void emitBindingToLeaders(data.roomId, out.state);
      } else if (out.skipped) {
        console.log(`🎲 Auto-deal skipped in room ${data.roomId} — roles already bound (rev ${out.bindingRev})`);
      }
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تأكيد الأدوار وبثها للاعبين ──────────────────
  // 🔒 تحت القفل. يُرفض إن لم يطابق التوزيعُ الحوضَ، أو إن أرسل الجهازُ نسخةً تغيّرت بعده
  //    (`expectedRev` — اختياريّ للعملاء القدامى، والبوّابة العدديّة تحميهم على كلّ حال).
  socket.on('setup:confirm-roles', async (data: { roomId: string; expectedRev?: number }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader can confirm roles' });
      }

      const out: any = await withRoomLock(data.roomId, async () => {
        const state: any = await getRoom(data.roomId);
        if (!state) return { success: false, error: 'Room not found' };
        if (state.phase !== Phase.ROLE_BINDING) {
          return { success: false, error: 'ليس في مرحلة توزيع الأدوار' };
        }
        const rev = Number(state.bindingRev) || 0;
        if (typeof data.expectedRev === 'number' && data.expectedRev !== rev) {
          return {
            success: false, code: 'BINDING_CHANGED', bindingRev: rev, state,
            error: 'غيّر جهازٌ آخر توزيع الأدوار — راجِع التوزيع الظاهر الآن ثمّ أرسل',
          };
        }
        const issue = sendableIssues(bindingDiff(state));
        if (issue) {
          console.warn(`⛔ confirm-roles refused in ${data.roomId}: ${issue}`);
          return { success: false, code: 'ROLE_MISMATCH', error: issue, bindingRev: rev, state };
        }

        // جمع قائمة لاعبي المافيا (أرقام المقاعد) لإرسالها لأعضاء الفريق
        const mafiaPlayers = state.players
          .filter((p: any) => p.role && isMafiaRole(p.role as Role) && p.isAlive !== false)
          .map((p: any) => ({ physicalId: p.physicalId, name: p.name, role: p.role, avatarUrl: p.avatarUrl || null }));

        // بث الدور لكل لاعب متصل على جهازه فقط
        const allSockets = await io.in(data.roomId).fetchSockets();
        for (const s of allSockets) {
          if (s.data.role === 'player' && s.data.physicalId) {
            const player = state.players.find(
              (p: any) => p.physicalId === s.data.physicalId
            );
            if (player?.role) {
              const roleData: any = {
                physicalId: player.physicalId,
                role: player.role,
              };
              // إذا اللاعب من فريق المافيا → أرسل أرقام زملائه
              if (isMafiaRole(player.role as Role) && state.config.allowMafiaReveal !== false) {
                roleData.mafiaTeam = mafiaPlayers
                  .filter((m: any) => m.physicalId !== player.physicalId)
                  .map((m: any) => ({ physicalId: m.physicalId, name: m.name, role: m.role, avatarUrl: m.avatarUrl || null }));
              }
              // 👥 تعارف الأخوين — قناة خاصة منفصلة عن فريق المافيا
              // (الأخ الأصغر مواطن يبقى مخفياً عن باقي المافيا؛ كلٌّ يرى أخاه فقط)
              const sibling = getSiblingInfoFor(state, player.physicalId);
              if (sibling) roleData.sibling = sibling;
              // 📱 إرسالٌ ثانٍ بعد تغييرٍ في التوزيع: كلُّ الهواتف تعرض «راجع بطاقتك» — لا تُعرف البطاقة التي تغيّرت
              if (state.dealResendPending === true) roleData.reviewCard = true;
              s.emit('player:role-assigned', roleData);
            }
          }
        }

        // تحديث حالة التأكيد
        state.rolesConfirmed = true;
        if (state.dealResendPending === true) state.reviewCardAt = Date.now();
        state.dealResendPending = false;
        await setGameState(data.roomId, state);
        return { success: true, bindingRev: rev, state };
      });

      const { state, ...res } = out;
      if (!out.success) {
        // الحالةُ ترجع مع الرفض كي يعيد الجهازُ رسمَ ما هو قائمٌ فعلاً (للموجّه وحده)
        return callback({ ...res, ...(state ? { state: { players: state.players, rolesPool: state.rolesPool, bindingRev: state.bindingRev || 0 } } : {}) });
      }

      // 🗣️ بداية لعبة جديدة → مسح محادثة المافيا للعبة السابقة
      try { const { deleteAux } = await import('../config/redis.js'); await deleteAux(`mafia-chat:${data.roomId}`); } catch {}

      callback(res);
      void emitBindingToLeaders(data.roomId, state);
      console.log(`✅ Roles confirmed and sent to players in room ${data.roomId} (rev ${out.bindingRev})`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── جلب دور اللاعب (Polling fallback) ──────────────
  socket.on('room:get-my-role', async (data: { roomId: string; physicalId: number }, callback) => {
    try {
      // 🔒 المقعدُ من المقبس لا من الحمولة: كان أيُّ مقبسٍ يرسل رقمَ مقعدٍ فيأخذ دورَه وفريقَ مافياه
      if (socket.data.role !== 'player' || socket.data.roomId !== data.roomId || socket.data.physicalId == null) {
        return callback({ role: null, confirmed: false });
      }
      const state = await getRoom(data.roomId);
      if (!state) return callback({ role: null, confirmed: false });

      const mySeat = Number(socket.data.physicalId);
      const player = state.players.find((p: any) => p.physicalId === mySeat);
      const response: any = {
        role: player?.role || null,
        confirmed: state.rolesConfirmed || false,
        reviewCardAt: (state as any).reviewCardAt || null,   // 📱 «راجع بطاقتك» بعد إرسالٍ ثانٍ
      };
      // إذا اللاعب مافيا → أرسل أرقام زملائه
      if (player?.role && isMafiaRole(player.role as Role) && state.config.allowMafiaReveal !== false) {
        response.mafiaTeam = phoneMafiaTeam(state, player.physicalId);   // 📱 بلا موتٍ أو تحوّلٍ لم يُعلن
      }
      // 👥 تعارف الأخوين (إعادة التسليم عند الاستعلام) — null لغير الأخوين (نفس بقية المسارات)
      if (player?.role && (state.rolesConfirmed || false)) {
        response.sibling = getSiblingInfoFor(state, mySeat);
      }
      callback(response);
    } catch {
      callback({ role: null, confirmed: false });
    }
  });

  // ── جلب حالة اللاعب الكاملة بناءً على playerId أو phone (مش physicalId!) ──
  // هذا هو الـ endpoint الموثوق — يبحث بمعرف ثابت ويرجع الرقم الحالي
  socket.on('room:get-my-state', async (data: {
    roomId: string;
    playerId?: number;
    phone?: string;
  }, callback) => {
    try {
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // البحث بـ playerId أولاً (الأوثق) ثم بالهاتف
      // 🪪 الهويّةُ من التوكن (resolveSeatClaim) — كانت من الحمولة، فمَن يرسل معرّفَ غيره يقرأ دورَه
      const claim = resolveSeatClaim(state, socket, { playerId: data.playerId, phone: data.phone, playerToken: (data as any).playerToken });
      if (claim.error) return callback({ success: false, code: claim.error, error: SEAT_CLAIM_ERRORS[claim.error] });
      let player = claim.player || null;

      if (!player) {
        // 👁️ متفرّجٌ وصل متأخّراً: ليس في players ولكنّه ليس غريباً.
        // كان يُردّ بـ«Player not found» فيبتلعه العميلان صامتين ويبقى على شاشةٍ ميّتة.
        // الحمولة معقّمة: روستر بلا أدوار حيّة، ولا نيّات ليل، ولا تصويت.
        const spec = findSpectator(state, { playerId: data.playerId, phone: data.phone });
        if (spec) {
          return callback({
            success: true,
            spectator: true,
            reservedSeat: spec.physicalId,
            phase: state.phase,
            round: state.round,
            gameName: state.config.gameName,
            teamCounts: state.rolesConfirmed ? publicTeamCounts(state, { forPhones: true }) : null,
            maxPlayers: state.config.maxPlayers,
            discussionState: state.discussionState || null,
            // 👁️ ميّتٌ لم يُكشف كرتُه (المُقصى قبل «كشف الأدوار»، ضحايا القنبلة، موتى الليل قبل عرضهم)
            //    حيٌّ بلا دور — كان يصل المتفرّجَ دورُه قبل أن تراه القاعة
            rosterInfo: (() => { const hidden = unrevealedDeadSeats(state, { forPhones: true }); return state.players.map((p: any) => {
              const dead = p.isAlive === false && !hidden.has(Number(p.physicalId));
              return {
                physicalId: p.physicalId,
                name: p.name,
                isAlive: !dead,
                avatarUrl: p.avatarUrl || null,
                gender: p.gender || 'MALE',
                rankTier: p.rankTier || null,
                // ⚰️ دور المُقصى بعد كشفه — وحده يُمرّر
                role: dead ? (p.role || null) : null,
              };
            }); })(),
            waitingCount: getSpectators(state).length,
            waitingPosition: getSpectators(state)
              .slice().sort((a, b) => a.joinedAt - b.joinedAt)
              .findIndex(x => x.physicalId === spec.physicalId) + 1,
          });
        }
        return callback({ success: false, error: 'Player not found' });
      }

      const shouldShowRole = state.rolesConfirmed ||
        (state.phase !== 'LOBBY' && state.phase !== 'ROLE_BINDING' && state.phase !== 'ROLE_GENERATION');

      // بيانات التصويت إذا كنا في مرحلة التصويت
      const votingData = state.phase === 'DAY_VOTING' && state.votingState?.candidates?.length > 0 ? {
        candidates: state.votingState.candidates,
        totalVotesCast: state.votingState.totalVotesCast,
        playerVotes: state.votingState.playerVotes || {},
        hiddenPlayers: state.votingState.hiddenPlayersFromVoting,
        durationSeconds: state.votingState.durationSeconds,
        votingStartTime: state.votingState.votingStartTime,
        playersInfo: state.players.filter((p: any) => phoneAlive(state, p)).map((p: any) => ({
          physicalId: p.physicalId,
          name: p.name,
          avatarUrl: p.avatarUrl || null,
        })),
      } : null;

      callback({
        success: true,
        player: {
          physicalId: player.physicalId,
          name: player.name,
          // 👥 الأصغرُ المتحوّل يرى دورَه القديم حتّى يُعلن موتُ أخيه
          role: shouldShowRole ? announcedRoleOf(state, player) : null,
          // 👁️ موتُه يصل هاتفَه مع قلب كرته على الشاشة لا قبله — هاتفُ ضحيّة القنبلة كان يُعلن موتَها قبل «كشف الأدوار»
          isAlive: player.isAlive === false && unrevealedDeadSeats(state, { forPhones: true }).has(Number(player.physicalId)) ? true : player.isAlive,
          gender: player.gender || 'MALE',
          playerId: player.playerId || null,
          penalties: player.penalties || 0,
        },
        phase: state.phase,
        // 🎭 أعداد الفرق — معلومةٌ عامّة (على شاشة القاعة أمام الجميع).
        //    تُرسَل هنا لا في حدث المرحلة وحده: من أعاد التحميل أو دخل متأخّراً
        //    كان يبقى بلا أرقام حتّى تتغيّر المرحلة — نفس درس شاشة الليل.
        teamCounts: state.rolesConfirmed ? publicTeamCounts(state, { forPhones: true }) : null,
        isRemote: !!state.config?.isRemote, // 🌐 ليعرف اللاعب أنه في غرفة بعيدة → يعرض طاولة الطور
        allowPlayerInvites: !!state.config?.allowPlayerInvites, // 📨 يسمح للاعب برؤية زرّ إرسال الدعوة
        rolesConfirmed: state.rolesConfirmed || false,
        votingState: votingData,
        maxPenalties: state.config?.maxPenalties || 3,
        // سعة الغرفة — بدونها يعرض العميل الافتراضي (١٠) لغرفةٍ تتسع ٣٢
        maxPlayers: state.config?.maxPlayers || 10,
        mafiaChatEnabled: state.config?.mafiaChatEnabled === true,   // 🗣️ علم إعداد عام — لا يكشف هوية
        // ⚔️ مواجهة النهار: الإعداد + مواجهات الجولة الحاليّة (لاستعادة الطلب/الردّ بعد إعادة الاتصال)
        confrontationEnabled: state.config?.confrontationEnabled === true,
        confrontationsPerPlayer: state.config?.confrontationsPerPlayer ?? 1,
        confrontationState: state.phase === 'DAY_DISCUSSION' ? publicConfrontations(state as any) : null,
        // بيانات التبرير (لاستعادة الـ UI عند reconnect)
        // 🔒 بلا أدوار المتّهمين — كانت تصل هنا حتّى بعد حجبها من البثّ
        justificationData: state.phase === 'DAY_JUSTIFICATION' ? publicJustification(state.justificationData) || null : null,
        // حالة سحب الأصوات
        withdrawalState: state.phase === 'DAY_JUSTIFICATION' ? (state.withdrawalState || null) : null,
        // 🎩 العمدة المكشوف (علنيّ بعد الكشف) — بلاه تختفي شارة ×N بعد إعادة التحميل.
        //    الوزنُ الفعليّ الآن (تجميدُ الساحرة يجعله 1) لا المضبوطُ في الإعدادات.
        //    📱 موتُه أو تعطيلُه ليلاً لا يُسقط الوزن قبل أن يُعرض حدثُه على الشاشة.
        mayorPublic: state.mayorState?.revealed
          ? { physicalId: state.mayorState.mayorPhysicalId, voteWeight: publicMayorWeight(state) }
          : null,
        // حالة النقاش
        discussionState: state.phase === 'DAY_DISCUSSION' ? { ...(state.discussionState || {}), deals: state.votingState?.deals || [], dealLockedPlayers: dealLockedList(state) } : null,
        // ── بيانات مرحلة الليل (لاستعادة شاشة الإجراء عند refresh) ──
        // 🔴 الميّت لا يرى الليل أبداً. كان هذا الحقل بلا فحص حياة، والعميلان
        //    (الويب والتطبيق) يشتقّان شاشة الليل منه بالاستطلاع المتكرّر — فكان
        //    جهاز المُقصى يواصل عرض قائمة الاختيار كلّ خطوة.
        //    والأخطر من القائمة ما كان يرافقها: `autoNightStepRole` يكشف أيّ
        //    دورٍ يتحرّك الآن، و`autoNightPerformerId` يكشف **رقم مقعد الفاعل الحقيقيّ**
        //    (التمويه بـsafeStep مشروط بالغرف البعيدة وحدها). ففي قاعةٍ يجلس فيها
        //    المُقصَون بين الأحياء، كان الميّت يقرأ الشريف والطبيب وشيخ المافيا ليلةً بليلة.
        nightState: player.isAlive && state.phase === 'NIGHT' && state.nightStep && state.autoNightStepDispatched ? (() => {
          const isReqPerformer = state.autoNightPerformerId === player.physicalId;
          // 🔴 التمويهُ في الخادم لكلّ الغرف، لا للبعيدة وحدها.
          //    كان غيرُ الفاعل يتلقّى محلّيّاً: أيَّ دورٍ يتحرّك الآن، و**رقمَ مقعد
          //    صاحبه**، وقائمةَ أهدافه الحقيقيّة — والتمويهُ يجري في العميل
          //    (`isPerformer ? type : 'DECOY'`). ومَن يفتح أدوات المتصفّح كان يقرأ
          //    الليلَ كلَّه خطوةً خطوة. الحجّةُ القديمة أنّ القاعة تسمع الموجّه —
          //    لكنّ الموجّه ينادي الدورَ ولا يذكر المقعد.
          const safeStep = isReqPerformer
            ? state.nightStep
            : { ...state.nightStep,
                performerPhysicalId: null,
                performerName: '',
                availableTargets: state.players.filter((p: any) => p.isAlive).map((p: any) => ({ physicalId: p.physicalId, name: p.name, avatarUrl: p.avatarUrl || null })) };
          return {
            nightStep: safeStep,
            autoNightStepRole: isReqPerformer ? state.autoNightStepRole : null,
            autoNightPerformerId: isReqPerformer ? player.physicalId : null,
            config: { autoNightTime: state.config?.autoNightTime || 15 },
            playerSubmitted: state.playerNightActions?.submitted?.[player.physicalId] || false,
            // 🔴 حقلان يسمحان للعميل باشتقاق الشاشة من الحالة بدل انتظار
            //    حدث `night:action-required` الذي يُبثّ مرّة واحدة: من لم
            //    يكن سوكِته في الغرفة لحظة البثّ (إعادة اتصال، شاشة مطفأة،
            //    تبويب في الخلفية) كان يبقى عالقاً على الشاشة السلبية حتى
            //    يحدّث الصفحة يدوياً. بهما يعرف العميل أنّ الخطوة ما زالت
            //    حيّة وكم بقي لها بالضبط.
            autoNightStepApproval: !!state.autoNightStepApproval,
            autoNightStepDeadline: (state as any).autoNightStepDeadline || null,
          };
        })() : null,
        // ── 🌙 الليلةُ الواحدة (استعادةُ شاشة الاختيار عند فقد البثّ) ──
        // الحارسُ في البانية: الميّت لا يُستعاد له شيء، والمراجعةُ المفتوحة
        // تُعيد قائمةً فارغةً بعلامة «أُرسل» فلا تُفتح شاشةٌ ميتة.
        oneNightState: state.phase === 'NIGHT'
          ? await oneNightResumeFor(state as any, player.physicalId)
          : null,
        // بيانات الإقصاء المعلّقة (لاستعادة شاشة الإقصاء عند reconnect)
        // 🔒 قبل «كشف الأدوار»: مَن خرج (الأرقام) وحدها — لا أدوار ولا أسباب ولا صفقة
        pendingResolution: state.phase === 'DAY_ELIMINATION' ? publicPendingResolution(state) || null : null,
        // 🎭 ظرفُ المُضلّل (موسم النبوءة): أقنعتُه ومصيرُها — معلومتُه هو وحده.
        //    حالةٌ لا حدث: بلاها يضيع خبرُ «احترق قناعك» على هاتفٍ أُعيد تحميله (درس شاشة الليل).
        deceiverNotice: (() => {
          const d: any = (state as any).deceiverState;
          if (!(shouldShowRole && player.role === 'DECEIVER' && d && d.deceiverPhysicalId === player.physicalId)) return null;
          return {
            masksLeft: d.masksLeft,
            masks: (d.masks || []).map((m: any) => ({ targetPhysicalId: m.targetPhysicalId, burned: !!m.burned, burnedRound: m.burnedRound ?? null })),
            maskBurnedRound: d.burnNoticeRound ?? null,
          };
        })(),
        // ☕ ظرفُ القارئة: قراءاتُها وصدقُها وعتبتُها، والختمُ بعد رحيلها — يصلها ولو رحلت (لتختم)
        cupNotice: (() => {
          const c: any = (state as any).cupState;
          if (!(player.role === 'CUP_READER' && c && c.readerPhysicalId === player.physicalId)) return null;
          return {
            threshold: c.threshold, hits: (c.hits || []).length, hitSeats: (c.hits || []).map((h: any) => h.targetPhysicalId),
            lastRead: (c.reads || []).slice(-1)[0] || null, publicUsed: !!c.publicUsed, pendingPublic: !!c.pendingPublic,
            departed: !!c.departed, departedRound: c.departedRound ?? null,
            canSealTonight: !!c.departed && !!c.sealAvailable && state.phase === 'NIGHT' && (state.round || 1) > (c.departedRound || 0),
            sealPhysicalId: c.sealPhysicalId ?? null, sealOutcome: c.sealOutcome ?? null, sealVotePending: !!c.sealVotePending,
          };
        })(),
        // 🔮 ظرفُ العرّاف: هل استُعملت النبوءة، وماذا رأى، وما طلبُه الليلة — معلومتُه هو وحده
        // ⚖️ ظرفُ المنقسم: هل يختار الليلة، وماذا اختار — يُطابق بالمقعد (دورُه يتغيّر إن عبر)
        dividedNotice: shouldShowRole ? dividedNoticeFor(state as any, player.physicalId) : null,
        // 🤝 ظرفُ الكفيل: هل استُعملت كفالته — معلومتُه هو
        guarantorNotice: (() => {
          const g: any = (state as any).guarantorState;
          if (!(shouldShowRole && g && g.guarantorPhysicalId === player.physicalId)) return null;
          return { used: !!g.used, outcome: g.result?.outcome ?? null };
        })(),
        oracleNotice: (() => {
          const o: any = (state as any).oracleState;
          if (!(shouldShowRole && player.role === 'ORACLE' && o && o.oraclePhysicalId === player.physicalId)) return null;
          const can = canOpenProphecy(state as any, player.physicalId);
          return {
            used: !!o.used,
            pendingBox: o.pendingBox ?? null,
            chosenBox: o.chosenBox ?? null,
            seenPhysicalId: o.seenPhysicalId ?? null,
            seenName: o.seenPhysicalId != null ? (state.players.find((x: any) => x.physicalId === o.seenPhysicalId)?.name || '') : '',
            openedRound: o.openedRound ?? null,
            outcome: o.outcome ?? null,
            firstRound: 3,
            // 📜 حقّ الشكّ: صفقتُه في النهار ولم يُفتح التصويت بعد
            canWithdraw: !o.outcome && state.phase === 'DAY_DISCUSSION'
              && (state.votingState?.deals || []).some((d: any) => d?.kind === 'PROPHECY' || String(d?.id || '').startsWith('prophecy-')),
            // 🔮 الفتح بالنهار وقت النقاش (2026-12-03). الاسم القديم يبقى: تطبيق 0.4.34 يعرض الأزرار به
            canOpenTonight: can.ok === true,
            canOpenNow: can.ok === true,
            // ليش ما بيقدر يفتح هلّق (مثلاً «قدرتك معطّلة اليوم» من الساحرة)
            openBlock: can.ok === true ? null : (can as any).error,
            dayOpen: true,
          };
        })(),
        // عقود السفّاح
        //    🔪 من بدء الليل حتّى نهاية ملخّص الصباح: العقودُ كما كانت عند البدء (night:start)
        //    🔪🔪 بالمقعد: اللقطةُ `{ [seat]: … }` (والشكلُ القديم — لقطةٌ واحدة — للعبةٍ بدأت قبله)
        assassinContracts: (() => {
          const mine = assassinStateFor(state, player.physicalId);
          if (!(shouldShowRole && player.role === 'ASSASSIN' && mine)) return null;
          const shown: any = (state as any).assassinShownContracts;
          const snap = shown ? (shown.contracts ? shown : shown[player.physicalId]) : null;
          return snap
            ? { ...snap, currentIndex: mine.currentContractIndex || 0 }
            : assassinContractsPayload(mine);
        })(),
        // 👥 تعارف الأخوين (إعادة التسليم عند جلب الحالة الكاملة)
        sibling: shouldShowRole ? getSiblingInfoFor(state, player.physicalId) : null,
        // نتيجة اللعبة
        winner: state.phase === 'GAME_OVER' ? state.winner || null : null,
        // معلومات قائمة اللاعبين للمفكرة وغيرها
        // 👁️ ميّتٌ لم يُكشف كرتُه حيٌّ هنا كما في كلّ إسقاط (public-counts)
        rosterInfo: (() => { const hidden = unrevealedDeadSeats(state, { forPhones: true }); return state.players.map((p: any) => ({
          physicalId: p.physicalId,
          name: p.name,
          avatarUrl: p.avatarUrl || null,
          isAlive: p.isAlive === false && hidden.has(Number(p.physicalId)) ? true : p.isAlive,
          gender: p.gender || 'MALE',
          rankTier: p.rankTier || null,
        })); })(),
        // كشف أدوار الجميع عند انتهاء اللعبة
        allPlayers: state.phase === 'GAME_OVER' ? state.players.map((p: any) => ({
          physicalId: p.physicalId,
          name: p.name,
          role: p.role,
          isAlive: p.isAlive,
        })) : null,
        // معلومات اللاعبين الأحياء (لأسماء المتهمين)
        //    📱 موتٌ لم يُعلن ليس موتاً هنا — كانت تُرشَّح بالحياة الخام فيعرف كلُّ هاتفٍ مَن مات خلال ٣ ثوانٍ
        playersInfo: state.players.filter((p: any) => phoneAlive(state, p)).map((p: any) => ({
          physicalId: p.physicalId,
          name: p.name,
        })),
        round: state.round || 1,
      });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── إنهاء الربط وبدء اللعبة ──────────────────────
  socket.on('setup:binding-complete', async (data: { roomId: string }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader can complete binding' });
      }

      // 🔒 بدءُ اللعبة تحت القفل: ضغطتان (أو موجّهان) لا تُنشئان مباراتين، وبوّابةُ المطابقة
      //    التامّة للحوض هي آخرُ حارسٍ قبل أن يُسجَّل شيء.
      const started: any = await withRoomLock(data.roomId, async () => {
      const state: any = await getRoom(data.roomId);
      if (!state) return { error: 'Room not found' };
      if (state.phase !== Phase.ROLE_BINDING) {
        return { error: state.matchId ? 'اللعبة بدأت بالفعل' : 'ليس في مرحلة توزيع الأدوار', code: 'NOT_BINDING' };
      }

      // ── شرط: يجب تأكيد الأدوار أولاً ──
      if (!state.rolesConfirmed) {
        return { error: 'يجب تأكيد الأدوار أولاً قبل بدء اللعبة' };
      }

      const unboundPlayers = state.players.filter((p: any) => !p.role && p.isAlive !== false);
      if (unboundPlayers.length > 0) {
        // Calculate remaining roles in the pool
        const pool = [...(state.rolesPool || [])];
        for (const p of state.players) {
           if (p.role) {
             const idx = pool.indexOf(p.role);
             if (idx !== -1) pool.splice(idx, 1);
           }
        }

        // Are ALL remaining roles 'CITIZEN'? (Only Citizens can be auto-assigned)
        const nonCitizenRoles = pool.filter(r => r !== Role.CITIZEN);
        if (nonCitizenRoles.length > 0) {
           return { error: `يجب توزيع الأدوار المميزة والمافيا كلياً. المتبقي: ${nonCitizenRoles.join(', ')}` };
        }

        if (pool.length !== unboundPlayers.length) {
            return { error: 'عدد الأدوار المتبقية لا يطابق عدد اللاعبين غير المربوطين.' };
        }

        // Auto-assign remaining CITIZEN roles (في الذاكرة — الحالة تُكتب مرّةً واحدة أدناه)
        for (const p of unboundPlayers) p.role = Role.CITIZEN;
        console.log(`🤖 Auto-bound ${unboundPlayers.length} citizens in room ${data.roomId}`);
      }

      // 🔒 البوّابة الأخيرة: الكروتُ المربوطة تطابق الحوض المعتمد تماماً
      const mismatch = exactIssues(bindingDiff(state));
      if (mismatch) {
        console.error(`⛔ binding-complete refused in ${data.roomId}: ${mismatch}`);
        return { error: mismatch, code: 'ROLE_MISMATCH' };
      }

      // ── 👥 تهيئة رابطة التوأمين فور اعتماد الأدوار (قبل أول نهار) ──
      // مهم: التهيئة هنا (لا عند بدء الليل) لتعمل الرابطة حتى لو أُقصي توأم في تصويت اليوم الأول.
      // 🔧 نُعيد الحساب دائماً (لا نعتمد على !state.twinState): إعادة استخدام نفس الغرفة للعبة جديدة
      // قد تترك twinState من لعبة سابقة (مقاعد/أعلام قديمة، suicideTriggered=true) فلا يتحوّل التوأم
      // ولا تظهر بطاقة التعارف. اعتماد الأدوار هنا يحدّد أخوي هذه اللعبة → نحسبها من جديد دائماً
      // (initTwinState يُرجع null إن لا يوجد أخوان، فتُصفَّر الحالة القديمة تلقائياً).
      state.twinState = initTwinState(state);
      if (state.twinState) {
        console.log(`👥 Twin Bond initialized at binding for room ${data.roomId}: Older #${state.twinState.olderBrotherPhysicalId} ↔ Younger #${state.twinState.youngerBrotherPhysicalId}`);
      }

      // ── 🎩 تهيئة حالة العمدة (نفس منطق التوأمين: تُعاد دائماً — null إن لا عمدة) ──
      state.mayorState = initMayorState(state);
      if (state.mayorState) {
        console.log(`🎩 Mayor initialized at binding for room ${data.roomId}: #${state.mayorState.mayorPhysicalId}`);
      }

      // ── 🔥 تهيئة العنقاء (كالتوأمين والعمدة: تُعاد دائماً — null إن لا عنقاء) ──
      // رصيدُ البعث يُقرأ هنا من إعدادات الطاولة، فيثبت طوال اللعبة ولا يتأثّر
      // بتغييرٍ لاحقٍ في الإعدادات.
      state.phoenixState = initPhoenixState(state);

      // ── 🎭 قناعُ المُضلّل (موسم النبوءة) — يُعاد دائماً، null إن لا مُضلّل ──
      state.deceiverState = initDeceiverState(state);
      // ── 🔮 صندوقا العرّاف — كذلك ──
      state.oracleState = initOracleState(state);
      // ── ☕ فناجين القارئة — وعتبتُها تُقرأ هنا من إعدادات الطاولة فتثبت طوال اللعبة ──
      state.cupState = initCupState(state);
      // ── ⚖️ المنقسم — هويّتُه الأولى تُحفظ هنا قبل أن يتغيّر دورُه إن عبر ──
      state.dividedState = initDividedState(state);
      // ── 🤝 الكفيل (اختياريّ) — null إن لم يضفه الموجّه، وحينها لا أثر له في أيّ مسار ──
      state.guarantorState = initGuarantorState(state);
      // ── 🔪 عقودُ السفّاح من بدء اللعبة: تظهر له من النهار الأول ويقتل من أوّل ليلة (قرار المالك
      //    2026-12-08). كانت تُهيَّأ عند أوّل ليل فلا يرى مهامّه نهاراً. تُعاد دائماً كالتوأمين —
      //    وتُمسح لقطةُ العرض الليليّة من لعبةٍ سابقة كي لا تُعرض عقودٌ قديمة.
      initAssassinStates(state);
      delete (state as any).assassinShownContracts;

      // ── حفظ وقت البداية + إنشاء سجل المباراة في PostgreSQL ──
      state.startedAt = new Date().toISOString();
      state.round = 1;
      // 🚪🃏 لكلّ لعبةٍ صفحةٌ جديدة: دفعات الخطّة تُفتح من جديد، وطابور الكروت وسجلّ الشريف يُمسحان
      if (state.config.lateEntry?.waves) {
        state.config.lateEntry.waves = state.config.lateEntry.waves.map((w: any) => ({ at: w.at, count: w.count, mafia: w.mafia }));
        state.config.lateEntry.closed = false;
        state.config.lateEntry.startPlayers = state.players.filter((p: any) => p.isAlive !== false && p.role).length;
        state.config.lateEntry.startMafia = state.players.filter((p: any) => p.isAlive !== false && p.role && isMafiaRole(p.role as Role)).length;
      }
      (state as any).cardQueue = []; (state as any).sheriffChecked = []; (state as any).cardLog = []; (state as any).lateEntryLog = [];
      for (const p of state.players as any[]) { delete p.lateJoinRound; delete p.lateImmuneRound; delete p.recruitedRound; delete p.mafiaSince; delete p.leaderKicked; delete p.handedFrom; }
      const matchId = await createMatch(state);
      if (matchId) state.matchId = matchId;
      else console.warn(`⚠️ createMatch returned null — penalty-neighbor tracking unavailable for room ${state.roomId} (match_id will be NULL)`);

      // ── تشغيل مؤقت اللعبة (إن كان مفعّلاً) ──
      if (state.config.gameTimerEnabled && state.config.gameTimerMinutes > 0) {
        const totalSeconds = state.config.gameTimerMinutes * 60;
        state.gameTimer = {
          totalSeconds,
          startedAt: Date.now(),
          expired: false,
        };
        startGameTimer(io, data.roomId, totalSeconds);
      }

      // ── تغيير المرحلة قبل الحفظ والبث ──
      state.phase = Phase.DAY_DISCUSSION;
      await setGameState(data.roomId, state);
      return { state };
      });
      if (started.error) return callback({ success: false, code: started.code, error: started.error });
      const state: any = started.state;

      await emitPhaseChangedSanitized(io, data.roomId, {
        phase: Phase.DAY_DISCUSSION,
        state,
        teamCounts: publicTeamCounts(state),
      });

      // 🌙 بدءُ مباراةٍ وانتهاؤها لحظتان يُنتظران — تُرسلان فوراً بلا كبح.
      void notifyPulseForRoom(io, data.roomId, state, true);
      // 🔔 ومَن حجز ولم يدخل غرفةً لا يصله النبض — يُنبَّه بإشعارٍ إن انزاحت ليلتُه.
      if (state.activityId && state.sessionId) {
        void notifyScheduleDrift(Number(state.activityId), Number(state.sessionId));
      }
      io.to(data.roomId).emit('game:started', {
        round: 1,
        phase: Phase.DAY_DISCUSSION,
        playerCount: state.players.length,
        teamCounts: publicTeamCounts(state),
        gameTimer: state.gameTimer,
      });
      // 🔪 العقودُ إلى هاتف كلّ سفّاح فور البدء (بعد game:started الذي يصفّرها عند الهاتف)
      if (state.assassinState) {
        const seatsOf = new Map(assassinRecipients(state).map(r => [r.seat, r.state]));
        for (const sk of await io.in(data.roomId).fetchSockets()) {
          const a = sk.data?.role === 'player' ? seatsOf.get(Number(sk.data.physicalId)) : undefined;
          if (a) { const { currentIndex: _ci, ...payload } = assassinContractsPayload(a); sk.emit('assassin:contracts-update', payload); }
        }
      }

      callback({ success: true });
      console.log(`🎮 Game started in room ${data.roomId}!`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── شاشة العرض تنضم للغرفة (بعد التحقق من PIN عبر REST) ──
  socket.on('display:join-room', async (data: { roomId: string; displayToken?: string; dev?: string }, callback?: any) => {
    if (data.roomId) {
      // 🔒 الحارس الذي كان غائباً تماماً.
      //
      //    كان أي ساكت ينضم للغرفة، **ويمنح نفسه دور `display`**، فيُعيد له
      //    المعالج حالة اللعبة كاملةً بأدوار كل اللاعبين — وذلك الدور نفسه
      //    هو ما يقرؤه `isTrusted` ليرسل الحالة بلا تنقية في الغرف البعيدة.
      //    والقائمة العامة للأنشطة تسلّم معرّفات الغرف بلا رمز، فرمز الشاشة
      //    كان حارساً بلا أثر: أي لاعب بأدوات المطوّر يقرأ التوزيع كاملاً.
      //
      //    المقبول: توكن شاشة موقَّع لهذه الغرفة (يُمنح بعد التحقق من الرمز)
      //    أو توكن موظف موثّق. والفرض قابل للإطفاء بمتغيّر بيئة كي يكون
      //    التراجع إعادةَ تشغيل لا نشرةَ كود تحت الضغط.
      const okToken = verifyDisplayToken(data.displayToken, data.roomId);
      const okStaff = !!socket.data.authStaff;
      if (!okToken && !okStaff && displayAuthEnforced()) {
        console.warn(`🚫 display:join-room مرفوض (بلا توكن) — غرفة ${data.roomId}`);
        if (typeof callback === 'function') {
          callback({ success: false, error: 'UNAUTHORIZED_DISPLAY', message: 'انتهت صلاحية الشاشة — أعد إدخال الرقم السري' });
        }
        return;
      }

      socket.join(data.roomId);
      socket.data.role = 'display';
      socket.data.roomId = data.roomId;
      // 🔊 هويّة جهاز الشاشة (ثابتة عبر إعادة الاتصال) — بها تُعرف «شاشة الصوت»
      socket.data.soundDev = cleanDev(data.dev);
      console.log(`📺 Display joined room: ${data.roomId}`);
      void broadcastSoundRoute(io, data.roomId);

      // 🔊 أَلحِقِ الشاشةَ الجديدةَ بفراش الطور الجاري.
      //
      // 🔴 الفراشُ يُبَثّ **لحظةَ الانتقال** فقط — فشاشةٌ تُفتح أو تُحدَّث أو يعود
      //    اتصالُها وسطَ طورٍ تبقى صامتةً حتى الانتقال التالي. وهو بالضبط
      //    «مرّاتٍ يشتغل الصوتُ على شاشة العرض ومرّاتٍ لا»: يعتمد على أن تكون
      //    الشاشةُ متّصلةً في اللحظة التي انتقل فيها الطور، لا على شيءٍ آخر.
      //    الموجّهُ هو مالكُ الحقيقة، فنسأله أن يُعيد البثَّ لهذه الشاشة وحدَها.
      try {
        const peers = await io.in(data.roomId).fetchSockets();
        for (const s of peers) {
          if ((s as any).data?.role === 'leader') s.emit('leader:display-joined', { roomId: data.roomId, socketId: socket.id });
        }
      } catch { /* الإلحاقُ تحسينٌ — لا يُفشل الانضمام */ }

      // إرجاع الحالة الحالية للعرض الفوري
      if (typeof callback === 'function') {
        try {
          const state = await getRoom(data.roomId);
          callback({ success: true, state });
        } catch {
          callback({ success: true });
        }
      }
    }
  });

  // ── الليدر يستعيد الغرفة بعد إعادة الاتصال ──
  socket.on('room:rejoin-leader', (data: { roomId: string }) => {
    // 🔒 صلاحية الليدر مطلوبة (الدور يُضبط من io.use عبر توكن الموظف الموثّق)
    if (!socket.data.authStaff) return;
    if (data.roomId) {
      socket.join(data.roomId);
      socket.data.role = 'leader';
      socket.data.roomId = data.roomId;
      console.log(`👑 Leader rejoined room: ${data.roomId}`);
    }
  });

  // ── 🌐 إنشاء غرفة لعبٍ عن بُعد بواسطة لاعب-مُضيف ──────────────────
  // منفصلٌ تماماً عن room:create الخاص بالموظّفين (لا يمسّه). المُضيف مُوجِّهٌ لا لاعب،
  // ويُمنح صلاحيات ليدر مسوّرة بغرفته فقط (isPlayerHost + hostRoomId؛ الحصر مضمونٌ بحارس socket.use).
  socket.on('room:create-remote', async (data: {
    gameName?: string;
    maxPlayers?: number;
    maxJustifications?: number;
    maxPenalties?: number;
    penaltyScope?: 'game' | 'room';
    displayPin?: string;
    autoNightTime?: number;      // ⏱️ مهلة إجراء اللاعب في الليل الأوتوماتيكي (ثوانٍ)
    gameTimerMinutes?: number;   // ⏳ مؤقّت اللعبة بالدقائق (0 = مطفأ)
    bombEnabled?: boolean;       // 💣 قنبلة الأب الروحيّ
    mafiaChatEnabled?: boolean;  // 🗣️ غرفة تشاور المافيا السرّية
    allowPlayerInvites?: boolean; // 📨 السماح للاعبين بدعوة أصدقائهم
  }, callback) => {
    try {
      // 1) هويّة المُضيف من التوكن الموثّق فقط (لا نثق بأي معرّف من العميل)
      const hostPlayerId = socket.data.authPlayer?.playerId;
      if (!hostPlayerId) {
        if (typeof callback === 'function') callback({ success: false, error: 'يجب تسجيل الدخول كلاعب' });
        return;
      }
      // 2) بوّابة الاستضافة — قائمة سماحٍ يديرها الأدمن (players.can_host_remote)
      const { getPlayerRemoteAccess, canHostRemote } = await import('../services/remote-access.service.js');
      const access = await getPlayerRemoteAccess(hostPlayerId);
      if (!canHostRemote(access)) {
        if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح لك بإنشاء غرف عن بُعد' });
        return;
      }
      // 3) إنشاء الغرفة: isRemote=true يفرض nightMode='auto'، والمُضيف = هذا اللاعب
      const gameName = data.gameName || 'غرفة عن بُعد';
      const maxPlayers = clampCapacity(data.maxPlayers || 10);
      const state = await createRoom(
        gameName,
        maxPlayers,
        data.maxJustifications || 2,
        data.displayPin,
        undefined,
        data.maxPenalties ?? 3,
        data.penaltyScope || 'room',
        true,          // 🌐 isRemote
        hostPlayerId,  // 🔗 hostPlayerId
      );

      // 3.1) تطبيق إعدادات الغرفة المختارة عند الإنشاء (تحلّ محلّ ضبطها في اللوبي)
      if (typeof data.autoNightTime === 'number') {
        state.config.autoNightTime = Math.max(5, Math.min(60, Math.floor(data.autoNightTime)));
      }
      if (typeof data.bombEnabled === 'boolean') {
        state.config.bombEnabled = data.bombEnabled;
      }
      const gtMin = typeof data.gameTimerMinutes === 'number' ? data.gameTimerMinutes : 0;
      state.config.gameTimerEnabled = gtMin > 0;
      state.config.gameTimerMinutes = gtMin > 0 ? gtMin : 60;
      if (typeof data.mafiaChatEnabled === 'boolean') {
        state.config.mafiaChatEnabled = data.mafiaChatEnabled;
      }
      if (typeof data.allowPlayerInvites === 'boolean') {
        state.config.allowPlayerInvites = data.allowPlayerInvites;
      }

      // 4) جلسة DB (بلا نشاط، بلا موظّف — المُضيف لاعب)
      const sessionId = await createSession(gameName, state.roomCode, state.config.displayPin, maxPlayers, undefined, null, true, hostPlayerId);
      if (sessionId) {
        state.sessionId = sessionId;
        state.sessionCode = state.roomCode;
      }
      await setGameState(state.roomId, state);

      // 5) منح المُضيف صلاحيات الليدر — مسوّرة بهذه الغرفة فقط (يفرضها حارس socket.use)
      socket.join(state.roomId);
      socket.data.role = 'leader';
      socket.data.roomId = state.roomId;
      socket.data.isPlayerHost = true;
      socket.data.hostRoomId = state.roomId;

      // 6) تتبّع الغرفة النشطة
      activeRooms.set(state.roomId, {
        roomId: state.roomId, roomCode: state.roomCode, gameName,
        playerCount: 0, maxPlayers, displayPin: state.config.displayPin,
      });

      console.log(`🌐 Remote room ${state.roomId} created by player-host #${hostPlayerId}`);
      if (typeof callback === 'function') callback({
        success: true,
        roomId: state.roomId,
        roomCode: state.roomCode,
        displayPin: state.config.displayPin,
        gameName,
        sessionId: sessionId || undefined,
        maxPlayers,
        isRemote: true,
      });
    } catch (err: any) {
      console.error('❌ room:create-remote failed:', err?.message);
      if (typeof callback === 'function') callback({ success: false, error: 'تعذّر إنشاء الغرفة' });
    }
  });

  // ── 📨 دعوة لاعبٍ لغرفةٍ بعيدة عبر إشعار بوش (المضيف دائماً؛ الأعضاء الجالسون عند تفعيل allowPlayerInvites) ──
  socket.on('room:invite-player', async (data: { roomId: string; inviteePlayerId: number }, callback) => {
    const done = (r: any) => { if (typeof callback === 'function') callback(r); };
    try {
      // 1) هويّة المُرسِل من التوكن الموثّق فقط
      const senderId = socket.data.authPlayer?.playerId;
      if (!senderId) return done({ success: false, error: 'يجب تسجيل الدخول كلاعب' });
      const inviteeId = Number(data?.inviteePlayerId);
      if (!inviteeId || !Number.isFinite(inviteeId)) return done({ success: false, error: 'لاعب غير صالح' });

      // 2) الغرفة يجب أن تكون بعيدة وقائمة
      const state = await getGameState(data.roomId);
      if (!state || !state.config?.isRemote) return done({ success: false, error: 'الغرفة غير متاحة' });

      // 3) التفويض: المُضيف دائماً، أو عضوٌ جالس عند تفعيل allowPlayerInvites
      const isHost = state.config.hostPlayerId === senderId;
      const isSeated = Array.isArray(state.players) && state.players.some((p: any) => p.playerId === senderId);
      if (!isHost && !(state.config.allowPlayerInvites && isSeated)) {
        return done({ success: false, error: 'غير مصرّح لك بإرسال دعوات في هذه الغرفة' });
      }

      // 4) لا دعوةَ للنفس، ولا للمُضيف (لا يلعب)، ولا لمن هو جالسٌ أصلاً
      if (inviteeId === senderId) return done({ success: false, error: 'لا يمكنك دعوة نفسك' });
      if (state.config.hostPlayerId && inviteeId === state.config.hostPlayerId) return done({ success: false, error: 'لا يمكن دعوة المُضيف' });
      if (Array.isArray(state.players) && state.players.some((p: any) => p.playerId === inviteeId)) {
        return done({ success: false, error: 'اللاعب في الغرفة بالفعل' });
      }

      // 5) المدعوّ يجب أن يكون لاعباً حقيقيّاً (يمنع إغراق player_notifications بمعرّفات وهميّة)
      const db = getDB();
      if (!db) return done({ success: false, error: 'الخدمة غير متاحة' });
      const { players: playersTable } = await import('../schemas/player.schema.js');
      const [invitee] = await db.select({ id: playersTable.id }).from(playersTable).where(eq(playersTable.id, inviteeId)).limit(1);
      if (!invitee) return done({ success: false, error: 'اللاعب غير موجود' });

      // 6) كبح المعدّل (على مستوى العمليّة): ≤10 دعوات/دقيقة لكل مُرسِل + منع تكرار نفس الدعوة خلال دقيقة
      const now = Date.now();
      const win = (inviteRateWindow.get(senderId) || []).filter((t) => now - t < 60_000);
      if (win.length >= 10) return done({ success: false, error: 'أرسلت الكثير من الدعوات، انتظر قليلاً' });
      const dedupeKey = `${senderId}:${inviteeId}`;
      const lastSent = inviteDedupe.get(dedupeKey);
      if (lastSent && now - lastSent < 60_000) return done({ success: false, error: 'أرسلت دعوة لهذا اللاعب للتوّ' });
      win.push(now); inviteRateWindow.set(senderId, win);
      inviteDedupe.set(dedupeKey, now);
      if (inviteDedupe.size > 5000) { for (const [k, t] of inviteDedupe) if (now - t > 60_000) inviteDedupe.delete(k); } // تنظيف دوريّ

      // 7) الإرسال عبر خطّ البوش الموجود (يحفظ الإشعار في player_notifications أيضاً كنسخة داخل التطبيق)
      const inviterName = socket.data.authPlayer?.name || 'لاعب';
      const roomName = state.config.gameName || 'غرفة عن بُعد';
      const roomCode = state.roomCode;
      await sendPushToPlayer(
        inviteeId,
        '📨 دعوة للانضمام',
        `${inviterName} يدعوك للانضمام إلى ${roomName}`,
        'room_invite',
        {
          roomCode: String(roomCode),
          roomName: String(roomName),
          inviterName: String(inviterName),
          url: `/player/join?code=${roomCode}&invite=1&by=${encodeURIComponent(inviterName)}`,
        },
      );

      console.log(`📨 Invite: #${senderId} (${inviterName}) → #${inviteeId} · room ${roomCode}`);
      done({ success: true });
    } catch (err: any) {
      console.error('❌ room:invite-player failed:', err?.message);
      done({ success: false, error: 'تعذّر إرسال الدعوة' });
    }
  });

  // ── 🌐 إعادة انضمام المُضيف لغرفته البعيدة بعد انقطاع — يُعيد منح صلاحية الليدر المسوّرة ──
  socket.on('room:rejoin-host', async (data: { roomId: string }, callback) => {
    try {
      const hostPlayerId = socket.data.authPlayer?.playerId;
      if (!hostPlayerId || !data.roomId) { if (typeof callback === 'function') callback({ success: false }); return; }
      const state = await getGameState(data.roomId);
      // يجب أن تكون غرفةً بعيدة وأن يكون هذا اللاعب مُضيفها فعلاً (تحقّق من الحالة الموثّقة)
      if (!state || !state.config?.isRemote || state.config?.hostPlayerId !== hostPlayerId) {
        if (typeof callback === 'function') callback({ success: false, error: 'لست مُضيف هذه الغرفة' });
        return;
      }
      socket.join(data.roomId);
      socket.data.role = 'leader';
      socket.data.roomId = data.roomId;
      socket.data.isPlayerHost = true;
      socket.data.hostRoomId = data.roomId;
      console.log(`🌐 Player-host #${hostPlayerId} rejoined remote room ${data.roomId}`);
      if (typeof callback === 'function') callback({ success: true });
    } catch { if (typeof callback === 'function') callback({ success: false }); }
  });

  // ── 🔎 غرفتي المستضافة النشطة — يستعيد المُضيف غرفته من أيّ جهاز (لا اعتماد على تخزين المتصفّح) ──
  socket.on('room:my-hosted-room', async (_data: any, callback) => {
    try {
      const pid = socket.data.authPlayer?.playerId;
      if (!pid) { if (typeof callback === 'function') callback({ success: false }); return; }
      for (const [roomId] of activeRooms) {
        const st = await getGameState(roomId);
        if (st?.config?.isRemote && (st.config as any)?.hostPlayerId === pid && st.phase !== 'GAME_OVER') {
          if (typeof callback === 'function') callback({ success: true, roomId, roomCode: st.roomCode });
          return;
        }
      }
      if (typeof callback === 'function') callback({ success: false });
    } catch { if (typeof callback === 'function') callback({ success: false }); }
  });
  // ── خروج اللاعب من الغرفة (EXIT button) ─────────────
  socket.on('room:player-exit', async (data: {
    roomId: string;
    phone?: string;
    playerId?: number;
  }, callback) => {
    try {
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // البحث عن اللاعب
      const normalizedPhone = data.phone?.startsWith('0') ? data.phone : (data.phone ? '0' + data.phone : '');
      const playerIndex = state.players.findIndex((p: any) =>
        (data.playerId && p.playerId === data.playerId) ||
        (normalizedPhone && p.phone === normalizedPhone)
      );

      if (playerIndex === -1) return callback({ success: false, error: 'Player not found' });

      const player = state.players[playerIndex];
      const playerName = player.name;
      const playerPhysId = player.physicalId;

      // ═══ Seat Hold: حجز المقعد لمدة 10 دقائق بدل الحذف الفوري ═══
      const HOLD_DURATION_MS = 10 * 60 * 1000; // 10 دقائق

      // 🖐️ اختيار المقعد اليدويّ: من غادر من جهازه يُفرَّغ مقعده فوراً بلا حجز —
      //    إلّا من نقله الليدر: قراره يبقى، فيُحفظ له مقعده بلا مهلة حتى يعود
      //    (أو يفكّه الليدر من زرّ المقعد المحجوز / تنبيه الغائبين عند بدء اللعبة).
      const manualSeats = await isManualSeatActivity((state as any).activityId);
      // 🔐 فكّ ربط كلّ سوكِتٍ بمقعد المغادر: «السوكِت المربوط بالمقعد يحتفظ به» (seat-claim)
      //    — فلو بقي الربط ثمّ جلس غيره على الرقم لقرأ هاتفُ المغادر دورَه. عودتُه بهويّته لا بسوكِته.
      const unbindExitedSeat = async () => {
        const bound = await io.in(data.roomId).fetchSockets();
        for (const sk of bound) {
          if ((sk as any).data?.role === 'player' && (sk as any).data?.physicalId === playerPhysId) {
            (sk as any).data.physicalId = undefined;
            (sk as any).data.roomId = undefined;
            sk.leave(data.roomId);
          }
        }
        if (socket.data.roomId === data.roomId) {
          socket.data.physicalId = undefined;
          socket.data.roomId = undefined;
        }
      };

      if (state.phase === 'LOBBY' && manualSeats) {
        const { withRoomLock } = await import('../game/state.js');
        const disposition = exitDisposition(player);
        const after = await withRoomLock(data.roomId, async () => {
          const fresh = await getRoom(data.roomId);
          if (!fresh) return null;
          const idx = fresh.players.findIndex((p: any) => p.physicalId === playerPhysId);
          if (idx === -1) return fresh;
          if (disposition === 'hold') {
            fresh.players[idx].seatHeld = true;
            fresh.players[idx].heldUntil = undefined;   // بلا مهلة — قرار الليدر لا ينتهي بالوقت
            fresh.players[idx].isConnected = false;
          } else {
            fresh.players.splice(idx, 1);
          }
          await setGameState(data.roomId, fresh);
          return fresh;
        });
        if (!after) return callback({ success: false, error: 'Room not found' });

        if (disposition === 'free') {
          await unbindExitedSeat();
          pokeSeatWaiters(io, data.roomId);   // 🔒 فرغ كرسيّ — من ينتظر يعيد طلبه
          console.log(`🖐️ Manual seats: #${playerPhysId} (${playerName}) left — seat freed in room ${data.roomId}`);
        } else {
          console.log(`🖐️ Manual seats: #${playerPhysId} (${playerName}) left — seat kept (leader-assigned) in room ${data.roomId}`);
        }

        await emitStateSanitized(io, data.roomId, 'game:state-sync', after);
        socket.leave(data.roomId);
        const mRoom = activeRooms.get(data.roomId);
        if (mRoom) mRoom.playerCount = presentPlayers(after).length;
        return callback({ success: true, seatFreed: disposition === 'free' });
      }

      // إذا اللعبة في مرحلة LOBBY فقط → نحجز المقعد
      // في مراحل أخرى (أثناء اللعبة) → نحذف فوراً
      if (state.phase === 'LOBBY') {
        player.seatHeld = true;
        player.heldUntil = Date.now() + HOLD_DURATION_MS;
        player.isConnected = false;
        await setGameState(data.roomId, state);

        // تايمر لتحرير المقعد بعد 10 دقائق
        setTimeout(async () => {
          try {
            const freshState = await getRoom(data.roomId);
            if (!freshState) return;
            const heldPlayer = freshState.players.find((p: any) =>
              p.physicalId === playerPhysId && p.seatHeld === true
            );
            if (heldPlayer) {
              // فحص: هل اللعبة لا زالت في اللوبي؟
              const gameActive = freshState.phase !== 'LOBBY' && freshState.phase !== 'ROLE_GENERATION';
              const idx = freshState.players.findIndex((p: any) => p.physicalId === playerPhysId);
              if (idx !== -1) {
                if (gameActive) {
                  // اللعبة بدأت → تجميد بدل حذف (حفظ الدور)
                  freshState.players[idx].seatHeld = false;
                  freshState.players[idx].frozen = true;
                  freshState.players[idx].isConnected = false;
                  console.log(`⏰ Seat hold expired during game: #${playerPhysId} (${playerName}) frozen (role preserved: ${freshState.players[idx].role})`);
                } else {
                  // لا زال في اللوبي → حذف فعلي
                  freshState.players.splice(idx, 1);
                  console.log(`⏰ Seat hold expired: #${playerPhysId} (${playerName}) removed from room ${data.roomId}`);
                }
                await setGameState(data.roomId, freshState);
                await emitStateSanitized(io, data.roomId, 'game:state-sync', freshState);
                const room = activeRooms.get(data.roomId);
                if (room) room.playerCount = presentPlayers(freshState).length;
              }
            }
          } catch (e: any) {
            console.warn(`⚠️ Seat hold cleanup error:`, e.message);
          }
        }, HOLD_DURATION_MS);

        console.log(`🔒 Seat #${playerPhysId} held for ${playerName} (10 min) in room ${data.roomId}`);
      } else {
        // أثناء اللعبة → تجميد اللاعب (بدلاً من الحذف الفوري)
        // اللاعب يبقى في المصفوفة حتى يتمكن من العودة بنفس الدور
        const exitingPlayer = state.players[playerIndex];
        exitingPlayer.frozen = true;
        exitingPlayer.isConnected = false;
        // 🖐️ الدور مربوطٌ بالمقعد فلا يُفرَّغ وسط اللعبة؛ يُعلَّم ليُفرَّغ عند العودة للّوبي (resetRoomState)
        if (manualSeats) (exitingPlayer as any).leftRoom = true;
        await setGameState(data.roomId, state);
        if (manualSeats) await unbindExitedSeat();
        console.log(`🚪 Player #${playerPhysId} (${playerName}) froze & exited room ${data.roomId} (in-game, role preserved: ${exitingPlayer.role})`);
      }

      // إبلاغ الليدر والشاشات
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
      socket.leave(data.roomId);

      // تحديث العداد (اللاعبين الفعليين بدون المحجوزين)
      const room = activeRooms.get(data.roomId);
      if (room) {
        room.playerCount = presentPlayers(state).length;
      }

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });
  // ── فك حجز مقعد (بواسطة الليدر) ─────────────────────
  socket.on('room:release-held-seat', async (data: {
    roomId: string;
    physicalId: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader can release held seats' });
      }

      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      const playerIndex = state.players.findIndex((p: any) =>
        p.physicalId === data.physicalId && p.seatHeld === true
      );

      if (playerIndex === -1) {
        return callback({ success: false, error: 'لا يوجد حجز على هذا المقعد' });
      }

      const player = state.players[playerIndex];
      const playerName = player.name;

      // حذف اللاعب فعلياً وتحرير المقعد
      state.players.splice(playerIndex, 1);
      await setGameState(data.roomId, state);
      pokeSeatWaiters(io, data.roomId);   // 🔒 فرغ كرسيّ — من ينتظر يعيد طلبه

      // تحديث العداد
      const room = activeRooms.get(data.roomId);
      if (room) {
        room.playerCount = presentPlayers(state).length;
      }

      // إبلاغ الجميع
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);

      console.log(`🔓 Leader released held seat #${data.physicalId} (${playerName}) in room ${data.roomId}`);
      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── إغلاق الغرفة (Soft Close — للوبي فقط) ────────────────
  socket.on('room:close', async (data: { roomId: string }, callback) => {
    try {
      // Auto-join as leader
      if (!socket.data.authStaff) { if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح — صلاحية الليدر مطلوبة' }); return; } socket.data.role = 'leader';
      socket.join(data.roomId);  // 🔒 بعد فحص الصلاحية لا قبله — المرفوضُ كان يبقى في الغرفة ويستقبل بثّها
      socket.data.roomId = data.roomId;

      const state = await getGameState(data.roomId);

      // 🧮 احتساب نتيجة اللعبة المنتهية (إن لم تُحتسب) قبل إغلاق الغرفة
      if (state) await finalizeIfDecided(state);

      await setPhase(data.roomId, Phase.GAME_OVER);
      activeRooms.delete(data.roomId);

      // حفظ حالة الإغلاق في PostgreSQL
      if (state?.sessionId) {
        await closeSession(state.sessionId);
      }
      
      io.to(data.roomId).emit('game:closed');

      callback({ success: true });
      console.log(`🔒 Room closed manually: ${data.roomId} (session #${state?.sessionId || 'none'})`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── حذف الغرفة نهائياً ─────────────────────────
  socket.on('room:delete-room', async (data: { roomId: string }, callback) => {
    try {
      // Auto-join as leader for this operation
      if (!socket.data.authStaff) { if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح — صلاحية الليدر مطلوبة' }); return; } socket.data.role = 'leader';
      socket.join(data.roomId);  // 🔒 بعد فحص الصلاحية لا قبله — المرفوضُ كان يبقى في الغرفة ويستقبل بثّها
      socket.data.roomId = data.roomId;

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      const sessionId = state.sessionId;
      const activityId = state.activityId;

      // 🧮 احتساب نتيجة اللعبة المنتهية (إن لم تُحتسب) قبل حذف الغرفة نهائياً
      await finalizeIfDecided(state);

      // 1. حذف من Redis
      await deleteGameState(data.roomId);
      // حذف code mapping
      if (state.roomCode) {
        await deleteGameState(`code:${state.roomCode}`);
      }

      // 2. حذف من activeRooms
      activeRooms.delete(data.roomId);

      // 3. معالجة PostgreSQL
      if (sessionId) {
        if (activityId) {
          // غرفة مرتبطة بنشاط → soft delete + فك ربط
          await closeSession(sessionId);
          await unlinkSessionFromActivity(sessionId);
          console.log(`🔒 Room ${data.roomId} soft-deleted (linked to activity #${activityId})`);
        } else {
          // غرفة مستقلة → حذف حقيقي
          await deleteSession(sessionId);
          console.log(`🗑️ Room ${data.roomId} permanently deleted (session #${sessionId})`);
        }
      }

      // 4. إعلام الجميع
      io.to(data.roomId).emit('game:room-deleted');

      callback({ success: true });
      console.log(`🗑️ Room ${data.roomId} deleted by leader`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── دالة مشتركة: إعادة تعيين حالة الغرفة للوبي ──
  /**
   * 👁️ ما بعد ترقية المتفرّجين: صفّ الجلسة، إعلام الليدر والشاشة،
   * نقل سوكِت المتفرّج من الغرفة المعقّمة إلى الغرفة الأصليّة، ودفعة «مقعدك N».
   */
  /**
   * ⏱️ يشتقّ موعد الجولة القادمة من جدول الفعاليّة (نفس محرّك «نبض الليلة»).
   * الشاشة والحاضرون كانوا بلا أيّ إشارة زمنيّة بين الألعاب فيسأل الجميع الليدر.
   */
  async function deriveNextGameAt(state: any): Promise<void> {
    try {
      if (!state.activityId) { (state as any).nextGameAt = null; return; }
      const { buildStaffActivityPulse } = await import('../services/activity-pulse.query.js');
      const pulse = await buildStaffActivityPulse(Number(state.activityId));
      const room = pulse?.rooms.find(r => r.joinCode === state.sessionCode) || pulse?.rooms[0];
      const ts = room?.nextStartAt ?? null;
      (state as any).nextGameAt = ts && ts > Date.now() ? ts : null;
    } catch (e: any) {
      (state as any).nextGameAt = null;
      console.warn('⚠️ deriveNextGameAt skipped:', e.message);
    }
  }

  async function finishPromotions(state: any): Promise<void> {
    const promoted: Array<{ physicalId: number; name: string; playerId: number | null; phone: string | null }> =
      (state as any).__promotedSpectators || [];
    delete (state as any).__promotedSpectators;
    if (promoted.length === 0) return;

    // 🔧 تعويضُ المظهر: متفرّجون سجّلوا قبل أن يُجلب مظهرُهم عند الإنشاء
    //    يحملون `null`، وresetRoomState متزامنة فلا تستطيع القراءة. تُقرأ هنا.
    //    ويُصلح هذا أيضاً من كان جالساً في الغرف وقتَ نشر الإصلاح.
    for (const pr of promoted) {
      const row = state.players.find((p: any) => p.physicalId === pr.physicalId);
      if (row && pr.playerId && !row.avatarUrl) {
        const look = await fetchAppearance(pr.playerId);
        if (look.avatarUrl) row.avatarUrl = look.avatarUrl;
        if (look.rankTier) row.rankTier = look.rankTier;
        if (look.cosmetics) row.cosmetics = look.cosmetics;
      }
    }

    for (const pr of promoted) {
      if (state.sessionId) {
        try {
          await addPlayerToSession(state.sessionId, pr.physicalId, pr.name, pr.phone || undefined,
            undefined, undefined, pr.playerId || null);
        } catch (e: any) { console.warn('⚠️ promote session row failed:', e.message); }
      }
      io.to(state.roomId).emit('room:player-joined', {
        physicalId: pr.physicalId,
        name: pr.name,
        playerId: pr.playerId,
        promotedFromSpectator: true,
        totalPlayers: state.players.length,
        maxPlayers: state.config.maxPlayers,
      });
      if (pr.playerId) {
        try {
          await sendPushToPlayer(pr.playerId, '🎮 بدأت اللعبة',
            `مقعدك رقم ${pr.physicalId} — تفضّل إلى الطاولة`, 'promoted', { roomId: state.roomId, seat: pr.physicalId });
        } catch {}
      }
    }

    // نقل سوكِتات المتفرّجين المُرقّين إلى الغرفة الأصليّة
    try {
      const specSockets = await io.in(spectatorRoom(state.roomId)).fetchSockets();
      for (const sk of specSockets) {
        const match = promoted.find(pr =>
          (pr.playerId && sk.data.authPlayer?.playerId === pr.playerId) ||
          sk.data.physicalId === pr.physicalId);
        if (!match) continue;
        sk.leave(spectatorRoom(state.roomId));
        sk.join(state.roomId);
        sk.data.role = 'player';
        sk.data.physicalId = match.physicalId;
        sk.emit('spectator:promoted', { physicalId: match.physicalId, roomId: state.roomId });
      }
    } catch (e: any) { console.warn('⚠️ spectator socket promotion failed:', e.message); }

    console.log(`👁️ Promoted ${promoted.length} spectator(s) to players in ${state.roomId}`);
  }

  function resetRoomState(state: any, excludeIds: number[] = [], resetPenalties?: boolean): any {
    // تحديد سلوك العقوبات: إذا لم يُحدد صراحة → يعتمد على penaltyScope
    const shouldResetPenalties = resetPenalties !== undefined 
      ? resetPenalties 
      : (state.config?.penaltyScope === 'game'); // game = تصفير تلقائي / room = إبقاء

    // فلترة المستبعدين يدوياً
    let activePlayers = excludeIds.length > 0
      ? state.players.filter((p: any) => !excludeIds.includes(p.physicalId))
      : [...state.players];

    // إذا لم نصفّر العقوبات → المقصيين بالعقوبات يُستبعدون أيضاً
    if (!shouldResetPenalties) {
      activePlayers = activePlayers.filter((p: any) => !p.penaltyKicked);
    }

    // 🖐️ اختيار المقعد اليدويّ: من غادر من جهازه وسط اللعبة ولم يعد يُفرَّغ مقعده الآن
    //    (لم يكن يُفرَّغ وسطها لأنّ الدور مربوطٌ بالمقعد) — ومن نقله الليدر يُحفظ له.
    //    `manualSeats` يختمه المُستدعي من الفعاليّة قبل النداء (stampManualSeats).
    const manualKept = new Set<number>();
    if (state.manualSeats === true) {
      activePlayers = activePlayers.filter((p: any) => {
        if (!(p.frozen && p.leftRoom)) return true;
        if (exitDisposition(p) === 'hold') { manualKept.add(p.physicalId); return true; }
        return false;
      });
    }

    state.players = activePlayers.map((p: any) => ({
      ...p,
      isAlive: true,
      isSilenced: false,
      role: null,
      justificationCount: 0,
      disabledUntilRound: undefined,  // 🧙‍♀️ منع تسرّب تعطيل الساحرة بين المباريات
      disabledRoleName: undefined,
      penalties: shouldResetPenalties ? 0 : (p.penalties || 0),
      penaltyKicked: shouldResetPenalties ? false : (p.penaltyKicked || false),
      cardRevealed: false,   // 🃏 كشفُ لعبةٍ سابقة لا يُورَّث للعبة جديدة
      // ❄️ أعلام الغياب لا تُورَّث: من جُمّد في لعبةٍ سابقة كان يبقى مجمّداً
      //    في اللوبي الجديد: الشاشة تُخفيه وقياسُ الأدوار يعدّه — شبحٌ بلا سبب ظاهر.
      frozen: false,
      seatHeld: manualKept.has(p.physicalId),
      heldUntil: undefined,
      leftRoom: undefined,
    }));

    // ══ 👁️ ترقية المتفرّجين إلى لاعبين — نقطة الاختناق الوحيدة ══
    // هذه الدالّة يستدعيها room:new-game وroom:reset-to-lobby معاً، وهي تسبق أيّ
    // توليدٍ للأدوار — فالمترقّي يدخل اللوبي لاعباً كاملاً قبل قياس المجمّع.
    const promoted: Array<{ physicalId: number; name: string; playerId: number | null; phone: string | null }> = [];
    const specs: any[] = Array.isArray(state.spectators) ? state.spectators : [];
    if (specs.length > 0) {
      const taken = new Set<number>(state.players.map((pp: any) => pp.physicalId));
      const cap = state.config?.maxPlayers || 27;
      const leftover: any[] = [];
      // 📸 بديل «أوّل فارغ» يحترم الزاوية: الرافض إلى طرف الكتلة، والقابل خارجها
      const zoneOn = !!(state as any).photoZone?.on;
      const permClosed = new Set<number>(SeatLocks.permanentChairs(state));   // 🔒 الدائم لا يجلس عليه أحد
      const pickFree = (noPhoto: boolean): number => {
        const free: number[] = [];
        for (let i = 1; i <= cap; i++) if (!taken.has(i) && !permClosed.has(i)) free.push(i);
        if (!free.length) return 0;
        if (!zoneOn) return free[0];
        const occ = new Map<number, { noPhoto?: boolean }>();
        for (const pp of state.players as any[]) occ.set(pp.physicalId, { noPhoto: pp.noPhoto === true });
        const ctx = { anchor: Number((state as any).photoZone.anchor) || 1, pending: Number((state as any).photoZone.pending) || 0 };
        return free.slice().sort((a, b) => zoneRank(a, noPhoto, occ, ctx, cap) - zoneRank(b, noPhoto, occ, ctx, cap) || a - b)[0];
      };
      for (const sp of specs.slice().sort((a: any, b: any) => (a.joinedAt || 0) - (b.joinedAt || 0))) {
        // مقعده المحجوز إن بقي حرّاً، وإلّا أوّل مقعدٍ فارغ (أو طرف الزاوية للرافض)
        let seat = sp.physicalId;
        if (!seat || seat > cap || taken.has(seat)) seat = pickFree(sp.noPhoto === true);
        if (!seat) { leftover.push(sp); continue; }   // الغرفة ممتلئة — يبقى منتظراً
        taken.add(seat);
        state.players.push({
          physicalId: seat,
          name: sp.name,
          phone: sp.phone ?? null,
          dob: sp.dob ?? null,
          gender: sp.gender ?? null,
          playerId: sp.playerId ?? null,
          role: null,
          isAlive: true,
          isSilenced: false,
          justificationCount: 0,
          addedBy: sp.addedBy || 'self',
          avatarUrl: sp.avatarUrl ?? null,
          rankTier: sp.rankTier ?? null,
          cosmetics: sp.cosmetics ?? null,
          isConnected: true,
          penalties: 0,
          ...(sp.noPhoto !== undefined ? { noPhoto: sp.noPhoto === true } : {}),
        });
        promoted.push({ physicalId: seat, name: sp.name, playerId: sp.playerId ?? null, phone: sp.phone ?? null });
      }
      state.spectators = leftover;
      state.players.sort((a: any, b: any) => a.physicalId - b.physicalId);
    }
    (state as any).__promotedSpectators = promoted;   // يقرأه المُستدعي ثمّ يُزيله

    state.phase = Phase.LOBBY;
    state.round = 0;
    state.winner = null;
    state.pendingWinner = null;
    state.rolesPool = [];
    state.morningEvents = [];
    state.discussionState = null;
    state.rolesConfirmed = false;
    state.matchId = undefined;
    state.startedAt = undefined;
    state.setupStartedAt = undefined;   // 🌙 وإلّا ورثت اللعبةُ التالية بدايةَ سابقتها
    // 🔮 حالاتُ كروت النبوءة للعبة السابقة (تُعاد عند الربط التالي)
    (state as any).deceiverState = null;
    (state as any).oracleState = null;
    (state as any).cupState = null;
    (state as any).dividedState = null;
    (state as any).guarantorState = null;
    state.votingState = {
      totalVotesCast: 0,
      deals: [],
      candidates: [],
      hiddenPlayersFromVoting: [],
      tieBreakerLevel: 0,
      playerVotes: {},
    };
    state.nightActions = {
      godfatherTarget: null,
      silencerTarget: null,
      sheriffTarget: null,
      sheriffResult: null,
      doctorTarget: null,
      sniperTarget: null,
      nurseTarget: null,
      witchTarget: null,        // 🧙‍♀️ هدف الساحرة
      assassinTarget: null,     // 🔪 هدف السفّاح
      lastProtectedTarget: null,
    };
    // 🧙‍♀️ تصفير أهداف الساحرة السابقة (منع التسرّب بين المباريات)
    state.witchPreviousTargets = [];

    // ── تصفير حالة الليل الأوتو (إصلاح مشكلة القنص عند بدء لعبة ثانية) ──
    state.nightStep = null;
    state.autoNightStepRole = null;
    state.autoNightPerformerId = null;
    state.autoNightStepDispatched = false;
    state.playerNightActions = { submitted: {} };
    state.nurseActivated = false;
    state.policewomanState = null;
    state.pendingResolution = null;
    state.justificationData = null;
    state.withdrawalState = null;
    state.performanceTracking = null;
    delete state.assassinState;
    delete state.assassinRivals;
    delete state.dynamicNightState;
    // 👥 تصفير رابطة التوأمين — مهم عند إعادة استخدام نفس الغرفة للعبة جديدة، وإلا بقيت حالة
    // اللعبة السابقة (مقاعد/أعلام قديمة) فلا يُعاد التهيئة ولا يتحوّل التوأم ولا تظهر بطاقة التعارف.
    state.twinState = null;
    state.mayorShield = null; // 🛡️ درعُ عمدة اللعبة السابقة — الجولة تبدأ من 1 فيطابق رقمَها
    state.luckyDraw = null;   // 🎁 تصفير سحب الهدايا عند لعبة جديدة
    state.dealRegisteredRound = {};  // 🤝 تصفير قفل الاتفاقيات عند لعبة جديدة
    state.confrontations = [];       // ⚔️ مواجهات النهار — تُصفَّر مع رصيد كلّ لاعب (قرار المالك: الحدّ لكلّ لعبة)
    state.confrontationsUsed = {};
    state.voteHistory = null;        // 🗳️ سجلّ التصويت لكلّ لعبة — حُفظ مع المباراة عند الاحتساب قبل التصفير
    dropPhoneHolds(state, state.roomId);   // 📱 لا حبسَ عن الهواتف يعبر إلى اللعبة التالية
    delete (state as any).assassinShownContracts;

    // ── تصفير مؤقت اللعبة ──
    clearGameTimer(state.roomId);
    state.gameTimer = null;

    return state;
  }

  // ── إعادة الغرفة لحالة اللوبي (بعد GAME_OVER) ────────────
  socket.on('room:reset-to-lobby', async (data: { roomId: string; resetPenalties?: boolean }, callback) => {
    try {
      // Auto-join as leader (staff أو مُضيف-لاعب مُخوّل — الحارس يقصره على غرفته)
      if (socket.data.authStaff && socket.data.role !== 'player') socket.data.role = 'leader'; // 🔒 لا ترقيةَ لمقبسٍ جالسٍ لاعباً
      if (socket.data.role !== 'leader' && socket.data.isPlayerHost !== true) {
        if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح — صلاحية الليدر مطلوبة' });
        return;
      }
      socket.join(data.roomId);  // 🔒 بعد فحص الصلاحية لا قبله — المرفوضُ كان يبقى في الغرفة ويستقبل بثّها
      socket.data.roomId = data.roomId;

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // 🧮 احتساب نتيجة اللعبة المنتهية (إن لم تُحتسب) قبل إعادة الغرفة للوبي
      // (زر "العودة للغرفة" — كي تنعكس النقاط في الرانك حتى لو لم يضغط الليدر "عرض النتيجة")
      await finalizeIfDecided(state);

      // ⚖️ تمرير الاختيار كما ورد (قد يكون undefined) — عندئذٍ يحكم إعداد الغرفة penaltyScope.
      // كان `?? true` يصفّر العقوبات دائماً لأي عميل لا يرسل العلم، فيُبطل إعداد «room».
      await stampManualSeats(state);   // 🖐️ يقرأه resetRoomState
      resetRoomState(state, [], data.resetPenalties);
      await finishPromotions(state);
      await deriveNextGameAt(state);
      await setGameState(data.roomId, state);

      await emitPhaseChangedSanitized(io, data.roomId, { phase: 'LOBBY', state });

      callback({ success: true, players: state.players });
      console.log(`🔄 Room ${data.roomId} reset to LOBBY with ${state.players.length} players`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // 🔒 الإعادة تُلقي طبقة ملء الشاشة على بروجكتور القاعة وتكشف أدوار مباراة
  //    سابقة — وكانت بلا أي حارس، فأي ساكت يستطيع مقاطعة السهرة أو قراءة
  //    نتائج أي مباراة بمعرّفها. نقصرها على ليدر موثّق أو شاشة مُصادَقة.
  const replayAllowed = () => socket.data.role === 'leader' || socket.data.role === 'display';

  // ── عرض إعادة نتيجة لعبة سابقة على شاشة Display ────────────
  socket.on('display:show-replay', async (data: { roomId: string; matchId: number }, callback?) => {
    try {
      if (!replayAllowed()) return callback?.({ success: false, error: 'غير مصرّح' });
      const { getMatchDetails } = await import('../services/match.service.js');
      const match = await getMatchDetails(data.matchId);
      if (!match) {
        return callback?.({ success: false, error: 'Match not found' });
      }
      // بث النتيجة لشاشة العرض
      io.to(data.roomId).emit('display:replay-result', {
        matchId: match.id,
        winner: match.winner,
        players: match.players,
        durationFormatted: match.durationFormatted,
        gameName: match.gameName,
      });
      callback?.({ success: true });
    } catch (err: any) {
      callback?.({ success: false, error: err.message });
    }
  });

  // ── إخفاء إعادة النتيجة من شاشة Display ────────────
  socket.on('display:hide-replay', (data: { roomId: string }, callback?) => {
    if (!replayAllowed()) return callback?.({ success: false, error: 'غير مصرّح' });
    io.to(data.roomId).emit('display:replay-hidden');
    callback?.({ success: true });
  });

  // ══════════════════════════════════════════════════════
  // 🎁 سحب «اختيار رابح» (هدايا الفعالية) — منفصل تماماً عن منطق اللعبة/الرانك
  // الخادم مصدر العشوائية (عدالة + مصدر حقيقة واحد). النتيجة تُحدَّد مسبقاً ثم تُكشف بأنيميشن
  // تجميلي على شاشة العرض. مسموح فقط في اللوبي (حيث شاشة العرض تعرض شبكة كل اللاعبين).
  // ══════════════════════════════════════════════════════
  socket.on('room:lucky-draw:draw', async (data: { roomId: string; count: number; poolMode?: 'all' | 'alive'; excludeWinners?: boolean }, callback) => {
    try {
      if (!socket.data.authStaff) { if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح — صلاحية الليدر مطلوبة' }); return; }
      socket.join(data.roomId);  // 🔒 بعد فحص الصلاحية لا قبله — المرفوضُ كان يبقى في الغرفة ويستقبل بثّها
      socket.data.role = 'leader';

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });
      // 🎁 متاح في كل المراحل (اللوبي وأثناء اللعبة). الكشف يظهر كـoverlay فوق شاشة العرض.

      // نطاق المرشّحين: كل الحاضرين، أو الأحياء فقط أثناء اللعبة (لا يُطبَّق في اللوبي حيث الجميع أحياء)
      const aliveOnly = data.poolMode === 'alive' && state.phase !== Phase.LOBBY;
      const excludeWinners = !!data.excludeWinners;
      const won = new Set<number>(Array.isArray(state.luckyDrawHistory) ? state.luckyDrawHistory : []);
      const pool = state.players
        .filter((p: any) => !p.seatHeld && !p.frozen
          && (!aliveOnly || p.isAlive)
          && (!excludeWinners || !won.has(p.physicalId)))
        .map((p: any) => p.physicalId);

      const count = Math.floor(Number(data.count) || 0);
      if (pool.length === 0) return callback({ success: false, error: 'لا يوجد لاعبون مؤهّلون للسحب (تحقّق من الاستبعاد/النطاق)' });
      if (count < 1 || count > pool.length) {
        return callback({ success: false, error: `العدد يجب أن يكون بين 1 و ${pool.length}` });
      }

      // خلط Fisher–Yates ثم أخذ أول count (فائزون بلا تكرار)
      const shuffled = [...pool];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const winners = shuffled.slice(0, count);

      state.luckyDraw = { status: 'drawn', count, winners, pool, poolMode: aliveOnly ? 'alive' : 'all', excludeWinners };
      await setGameState(data.roomId, state);

      // لا نبثّ الفائزين الآن — فقط للّيدر — حفاظاً على المفاجأة حتى الكشف
      callback({ success: true, winners, pool, history: Array.from(won) });
      console.log(`🎁 Lucky draw drawn in room ${data.roomId}: ${count} from ${pool.length} (mode=${aliveOnly ? 'alive' : 'all'}, exclude=${excludeWinners}) → [${winners.join(', ')}]`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  socket.on('room:lucky-draw:reveal', async (data: { roomId: string }, callback) => {
    try {
      if (!socket.data.authStaff) { if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح — صلاحية الليدر مطلوبة' }); return; }
      socket.join(data.roomId);  // 🔒 بعد فحص الصلاحية لا قبله — المرفوضُ كان يبقى في الغرفة ويستقبل بثّها
      socket.data.role = 'leader';

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });
      if (!state.luckyDraw) return callback({ success: false, error: 'لا يوجد سحب لكشفه — اسحب أولاً' });

      // أبقِ الفائزين الحاضرين فقط (قد يكون أحدهم غادر بعد السحب)
      const present = new Set(state.players.filter((p: any) => !p.seatHeld && !p.frozen).map((p: any) => p.physicalId));
      const winners = state.luckyDraw.winners.filter((id) => present.has(id));
      if (winners.length === 0) return callback({ success: false, error: 'لم يعد الفائزون موجودين — أعد السحب' });

      state.luckyDraw.winners = winners;
      state.luckyDraw.status = 'revealed';
      state.luckyDraw.revealedAt = Date.now();
      // 🎁 سجّل الفائزين المكشوفين لاستبعادهم اختيارياً لاحقاً (يستمرّ عبر ألعاب الغرفة)
      const history = Array.from(new Set([...(Array.isArray(state.luckyDrawHistory) ? state.luckyDrawHistory : []), ...winners]));
      state.luckyDrawHistory = history;
      await setGameState(data.roomId, state);

      io.to(data.roomId).emit('display:lucky-draw', { winners, pool: state.luckyDraw.pool, spinMs: 4500 });

      callback({ success: true, winners, history });
      console.log(`🎁 Lucky draw revealed in room ${data.roomId} → [${winners.join(', ')}]`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  socket.on('room:lucky-draw:clear', async (data: { roomId: string }, callback) => {
    try {
      if (!socket.data.authStaff) { if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح — صلاحية الليدر مطلوبة' }); return; }
      socket.join(data.roomId);  // 🔒 بعد فحص الصلاحية لا قبله — المرفوضُ كان يبقى في الغرفة ويستقبل بثّها
      socket.data.role = 'leader';

      const state = await getGameState(data.roomId);
      if (state) { state.luckyDraw = null; await setGameState(data.roomId, state); }
      io.to(data.roomId).emit('display:lucky-draw:clear');
      callback?.({ success: true });
    } catch (err: any) {
      callback?.({ success: false, error: err.message });
    }
  });

  // ── لعبة جديدة في نفس الغرفة — reset بدل create ────────────
  socket.on('room:new-game', async (data: { 
    roomId: string; 
    excludePlayerIds?: number[];
    resetPenalties?: boolean;
  }, callback) => {
    try {
      // Auto-join as leader
      if (!socket.data.authStaff) { if (typeof callback === 'function') callback({ success: false, error: 'غير مصرّح — صلاحية الليدر مطلوبة' }); return; } socket.data.role = 'leader';
      socket.join(data.roomId);  // 🔒 بعد فحص الصلاحية لا قبله — المرفوضُ كان يبقى في الغرفة ويستقبل بثّها
      socket.data.roomId = data.roomId;

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      const excludeIds = data.excludePlayerIds || [];

      // حذف المستبعدين من PostgreSQL
      if (state.sessionId && excludeIds.length > 0) {
        for (const pid of excludeIds) {
          await removePlayerFromSession(state.sessionId, pid);
        }
      }

      // 🧮 احتساب نتيجة اللعبة المنتهية (إن لم تُحتسب) قبل بدء لعبة جديدة
      // (state.players لا يزال كاملاً هنا — الاحتساب يشمل كل اللاعبين قبل أي استبعاد)
      await finalizeIfDecided(state);

      // إعادة تعيين الحالة باستخدام الدالة المشتركة
      // ⚖️ بلا `?? true`: العميل الذي لا يرسل العلم يترك القرار لإعداد الغرفة penaltyScope
      await stampManualSeats(state);   // 🖐️ يقرأه resetRoomState
      resetRoomState(state, excludeIds, data.resetPenalties);
      await finishPromotions(state);
      await deriveNextGameAt(state);
      await setGameState(data.roomId, state);

      // ── إبلاغ المستبعدين قبل بث الحالة الجديدة ──
      if (excludeIds.length > 0) {
        const allSockets = await io.in(data.roomId).fetchSockets();
        for (const s of allSockets) {
          if (s.data.role === 'player' && excludeIds.includes(s.data.physicalId)) {
            s.emit('player:kicked-self');
            s.leave(data.roomId);
          }
        }
      }

      // تحديث عدد اللاعبين في activeRooms
      const room = activeRooms.get(data.roomId);
      if (room) {
        room.playerCount = presentPlayers(state).length;
      }

      // إعلام الجميع بالتحول للوبي
      await emitPhaseChangedSanitized(io, data.roomId, { phase: 'LOBBY', state });

      callback({
        success: true,
        roomId: state.roomId,
        roomCode: state.roomCode,
        displayPin: state.config.displayPin,
        players: state.players,
      });

      console.log(`🔄 Room ${data.roomId} reset for new game (session #${state.sessionId}) with ${state.players.length} players (excluded: ${excludeIds.length})`);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تغيير نمط الليل (Manual / Auto) ──────────
  socket.on('game:set-night-mode', async (data: {
    roomId: string;
    mode: 'manual' | 'auto';
    autoTimeSeconds?: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        if (callback) callback({ success: false, error: 'Only leader' });
        return;
      }
      const state = await getGameState(data.roomId);
      if (!state) {
        if (callback) callback({ success: false, error: 'Room not found' });
        return;
      }

      // يُسمح بالتغيير في اللوبي أو بعد نهاية اللعبة
      if (state.phase !== 'LOBBY' && state.phase !== 'GAME_OVER') {
        if (callback) callback({ success: false, error: 'يمكن تغيير النمط فقط بين الألعاب' });
        return;
      }

      state.config.nightMode = data.mode;
      if (data.mode === 'auto' && data.autoTimeSeconds) {
        state.config.autoNightTime = data.autoTimeSeconds;
      }
      await setGameState(data.roomId, state);

      // إعلام الجميع (أو الليدر) بالحالة الجديدة لتحديث الواجهة
      await emitStateSanitized(io, data.roomId, 'game:state-updated', state);
      
      console.log(`🌙 Night mode set to '${data.mode}' for room ${data.roomId}`);
      if (callback) callback({ success: true, mode: data.mode });
    } catch (err: any) {
      if (callback) callback({ success: false, error: err.message });
    }
  });

  // ══════════════════════════════════════════════════════
  // ⏱️ إعداد مؤقت اللعبة (قبل بدء اللعبة)
  // ══════════════════════════════════════════════════════
  socket.on('game:set-timer', async (data: {
    roomId: string;
    enabled: boolean;
    minutes?: number; // 30 | 60 | 90
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        if (callback) callback({ success: false, error: 'Only leader' });
        return;
      }
      const state = await getGameState(data.roomId);
      if (!state) {
        if (callback) callback({ success: false, error: 'Room not found' });
        return;
      }

      // يُسمح بالتغيير في اللوبي أو بعد نهاية اللعبة فقط
      if (state.phase !== 'LOBBY' && state.phase !== 'GAME_OVER') {
        if (callback) callback({ success: false, error: 'يمكن تغيير المؤقت فقط بين الألعاب' });
        return;
      }

      state.config.gameTimerEnabled = data.enabled;
      if (data.minutes && [30, 60, 90].includes(data.minutes)) {
        state.config.gameTimerMinutes = data.minutes;
      }
      await setGameState(data.roomId, state);

      console.log(`⏱️ Game timer set: ${data.enabled ? `ON (${state.config.gameTimerMinutes} min)` : 'OFF'} for room ${data.roomId}`);
      if (callback) callback({ success: true, enabled: state.config.gameTimerEnabled, minutes: state.config.gameTimerMinutes });
    } catch (err: any) {
      if (callback) callback({ success: false, error: err.message });
    }
  });

  // ── تنظيف عند قطع الاتصال ─────────────────────

  socket.on('disconnect', (reason: string) => {
    if (socket.data.role === 'leader' && socket.data.roomId) {
      console.log(`⚠️ Leader disconnected from room ${socket.data.roomId} — ${reason}`);
    }
    if (socket.data.role === 'display' && socket.data.roomId) {
      console.log(`⚠️ Display disconnected from room ${socket.data.roomId} — ${reason}`);
      void broadcastSoundRoute(io, socket.data.roomId);   // الليدر يرى إن انقطعت شاشة الصوت
    }
    // 🕵️ انقطاع لاعبٍ أثناء لعبةٍ حيّة = مغادرةٌ تُسجَّل فوراً.
    // بدونه كان «غادر ولم يعد» (قتل التطبيق، نفاد البطارية، خروجٌ من القاعة)
    // لا يُنتج أثراً إطلاقاً — وهي أخطر حالةٍ وأكثرها دلالة.
    if (socket.data.role === 'player' && socket.data.roomId && socket.data.physicalId) {
      const secretOpen = !!socket.data.secretScreenOpen;
      void openAbsence(io, socket.data.roomId, socket.data.physicalId, secretOpen);
    }
  });
}

/** 🎩 وزنُ العمدة كما يجوز أن يعرفه الهاتف: موتُه أو تعطيلُه ليلاً لا يُسقطه قبل أن يُعرض حدثُه على الشاشة */
function publicMayorWeight(state: any): number {
  const seat = Number(state?.mayorState?.mayorPhysicalId);
  const pending = (state?.morningEvents || []).some((ev: any) => !ev?.revealed && Number(ev?.targetPhysicalId) === seat);
  const me = state?.players?.find((p: any) => Number(p.physicalId) === seat);
  if (pending || (me && me.isAlive === false && phoneAlive(state, me))) return configuredMayorWeight(state);
  return mayorVoteWeight(state, seat);
}
