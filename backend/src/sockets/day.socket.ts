// ══════════════════════════════════════════════════════
// ☀️ أحداث النهار (Day Socket Events)
// المرجع: docs/03_DAY_PHASE_ENGINE.md
// ══════════════════════════════════════════════════════

import { Server, Socket } from 'socket.io';
import { notifyPulseForRoom } from './activity-pulse.socket.js';
import { getRoom, setPhase, Phase, SpeakerStatus } from '../game/state.js';
import { createDeal, removeDeal, dealLockedList } from '../game/deal-engine.js';
import { blockingConfrontation, activeConfrontation, endConfrontation, pulseBadges, pulseTieSuggestion, confrontationNotes, stampConfrontationOutcome, publicConfrontations } from '../game/confrontation-engine.js';
import {
  initVoting,
  castVote,
  isVotingComplete,
  getVoteResult,
  resolveVoting,
  handleTieBreaker,
  TieBreakerAction,
  unNarrowVoting,
  trackTieElimination,
  trackTieBackfire,
} from '../game/vote-engine.js';
import { checkWinCondition, WinResult } from '../game/win-checker.js';
import { checkWinConditionDynamic, checkNeutralVoteWin } from '../game/dynamic-win-checker.js';
import { isMafiaRole, teamOfRole, getTeamCounts } from '../game/roles.js';
import { isProphecyDeal, prophecyOwnerSeat, recordProphecyPassed, closeProphecy } from '../game/oracle-engine.js';
import { kafalaEligible, openKafalaWindow, closeKafalaWindow, applyKafala } from '../game/guarantor-engine.js';
import { flipLineFor } from '../game/prophecy-content.js';
import { cupOnCityExecution, sealVoteSeat } from '../game/cup-engine.js';
import { getGameState, setGameState } from '../config/redis.js';
import { checkPolicewomanTrigger } from '../game/night-resolver.js';
import { armAshCurse, applyAshCurse } from '../game/phoenix-engine.js';
import { finalizeMatch } from '../services/match.service.js';
import { scheduleRevealGrace, clearRevealGrace } from '../game/reveal-grace.js';
import { processTwinBond, applySuicide, applyTransform } from '../game/twin-engine.js';
import { notifyTwinTransform } from './twin-notify.js';
import { clearGameTimer, adjustGameTimer } from '../game/game-timer.js';
import { emitStateSanitized, emitStateToPhones, emitPhaseChangedSanitized, emitEliminationPending, spectatorRoom, emitTrustedOnly, emitTrustedVariant, publicJustification, emitGameOver } from './broadcast.util.js';
import { recordVoteRound, stampWithdrawals, stampVoteOutcome, voteHistoryOf } from '../game/vote-history.js';
import { addPhoneHold, armPhoneHolds, HOLD_MS, type PhoneHoldEmit } from './phone-hold.js';

// 🗳️ سجلّ التصويت للغرفة والمتفرّجين — علنيّ وبلا أدوار (game/vote-history.ts). الشاشة لا تعرضه.
function emitVoteHistory(io: Server, roomId: string, state: any) {
  const payload = { history: voteHistoryOf(state), round: state?.round ?? null };
  io.to(roomId).emit('day:vote-history', payload);
  io.to(spectatorRoom(roomId)).emit('day:vote-history', payload);
}
import {
  isMayorEligible,
  mayorVoteWeight,
  openMayorWindow,
  applyMayorVeto,
  closeMayorWindow,
  rebuildVotingForMayorRevote,
  mayorRevealPayload,
} from '../game/mayor-engine.js';
import { publicTeamCounts } from '../game/public-counts.js';

export function registerDayEvents(io: Server, socket: Socket) {

  // ── بدء مرحلة التصويت ──────────────────────────
  socket.on('day:start-voting', async (data: { roomId: string; durationSeconds?: number }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      // ⚔️ لا تصويت ومواجهةٌ لم تُحسم (طلبٌ معلّق/مقبولةٌ لم تُنفَّذ/جارية) — اعتمدها أو ألغِها أوّلاً
      const pre = await getGameState(data.roomId);
      // 🗳️ مواجهةٌ جارية (انقضى وقتها أو لا): «ابدأ التصويت» يغلقها ويختم نبضها — قرار المالك 2026-09-12
      const liveConf = pre ? activeConfrontation(pre) : null;
      if (pre && liveConf) {
        endConfrontation(pre, liveConf.id);
        await setGameState(data.roomId, pre);
        io.to(data.roomId).emit('day:confrontation-updated', { event: 'ended', id: liveConf.id, ...publicConfrontations(pre) });
      }
      const blocking = pre ? blockingConfrontation(pre) : null;
      if (blocking) {
        const what = blocking.status === 'PENDING' ? 'طلب مواجهة بانتظار القرار'
          : blocking.status === 'ACCEPTED' ? 'مواجهة مقبولة لم تُنفَّذ بعد' : 'مواجهة جارية';
        return callback({ success: false, error: `لا يمكن بدء التصويت: ${what} (#${blocking.requesterPhysicalId} ← #${blocking.targetPhysicalId})` });
      }

      const state = await initVoting(data.roomId);
      state.phase = Phase.DAY_VOTING;

      if (data.durationSeconds) {
        state.votingState.durationSeconds = data.durationSeconds;
        state.votingState.votingStartTime = Date.now();
      }
      await setGameState(data.roomId, state);

      // بناء بيانات اللاعبين مع الأسماء والصور للـ PlayerFlow
      const playersInfo = state.players
        .filter((p: any) => p.isAlive)
        .map((p: any) => ({
          physicalId: p.physicalId,
          name: p.name,
          avatarUrl: p.avatarUrl || null,
        }));

      // بث تغيير المرحلة مع الحالة الكاملة (يمنع race condition مع REST fallback)
      await emitPhaseChangedSanitized(io, data.roomId, { phase: Phase.DAY_VOTING, state });

      io.to(data.roomId).emit('day:voting-started', {
        candidates: state.votingState.candidates,
        hiddenPlayers: state.votingState.hiddenPlayersFromVoting,
        teamCounts: publicTeamCounts(state),
        playersInfo,
        playerVotes: state.votingState.playerVotes,
        durationSeconds: state.votingState.durationSeconds || null,
        pulseBadges: pulseBadges(state),   // 🗳️ المستوى ٢: «القاعة اقتنعت به ٦٤٪» على بطاقة الطرف
      });

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تسجيل صوت اللاعب من جهازه ──────────────────────
  socket.on('player:cast-vote', async (data: {
    roomId: string;
    physicalId: number;
    candidateIndex: number;
    autoVote?: boolean;
  }, callback) => {
    try {
      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // 🔒 لا تصويت نيابةً عن غيرك: الليدر يسجّل لأي مقعد، واللاعب لمقعده فقط (المقعد الذي انضم به)
      if (socket.data.role !== 'leader' && data.physicalId !== socket.data.physicalId) {
        return callback({ success: false, error: 'لا يمكنك التصويت نيابةً عن لاعب آخر' });
      }

      // التحقق من المرحلة
      if (state.phase !== Phase.DAY_VOTING) {
        return callback({ success: false, error: 'ليست مرحلة تصويت' });
      }

      // التحقق من أن اللاعب حي
      const player = state.players.find((p: any) => p.physicalId === data.physicalId);
      if (!player || !player.isAlive) {
        return callback({ success: false, error: 'اللاعب غير موجود أو ميت' });
      }

      // التحقق من صلاحية المرشح
      const candidate = state.votingState.candidates[data.candidateIndex];
      if (!candidate) {
        return callback({ success: false, error: 'مرشح غير صالح' });
      }

      // منع التصويت لنفسه (مسموح فقط كعقوبة تلقائية)
      if (!data.autoVote && candidate.targetPhysicalId === data.physicalId) {
        return callback({ success: false, error: 'لا يمكنك التصويت لنفسك' });
      }

      // ── منع التصويت الجديد بعد اكتمال الأصوات ──
      if (isVotingComplete(state) && state.votingState.playerVotes[data.physicalId] === undefined) {
        return callback({ success: false, error: 'اكتمل التصويت — لا يمكن إضافة صوت جديد' });
      }

      // 🎩 وزن الصوت: العمدة المكشوف = 2 (عدّاد المرشّح فقط — عدّاد المصوّتين يبقى 1)
      const voteWeight = mayorVoteWeight(state, data.physicalId);

      // ── سحب الصوت القديم إذا كان موجوداً (تغيير الصوت) ──
      const previousVote = state.votingState.playerVotes[data.physicalId];
      if (previousVote !== undefined) {
        // نفس المرشح → لا تغيير
        if (previousVote === data.candidateIndex) {
          return callback({ success: true, message: 'نفس الصوت — لا تغيير' });
        }
        // سحب الصوت القديم
        const oldCandidate = state.votingState.candidates[previousVote];
        if (oldCandidate && oldCandidate.votes > 0) {
          oldCandidate.votes = Math.max(0, oldCandidate.votes - voteWeight);
          oldCandidate.voters = Math.max(0, (oldCandidate.voters || 0) - 1);
          state.votingState.totalVotesCast -= 1;
        }
        console.log(`🔄 Player #${data.physicalId} changing vote: candidate[${previousVote}] → candidate[${data.candidateIndex}]`);
      }

      // تسجيل الصوت الجديد — الأصوات بالوزن، والأشخاص بواحد
      candidate.votes += voteWeight;
      candidate.voters = (candidate.voters || 0) + 1;
      state.votingState.totalVotesCast += 1;
      state.votingState.playerVotes[data.physicalId] = data.candidateIndex;

      await setGameState(data.roomId, state);

      // بث تحديث الأصوات لحظياً لكل الشاشات
      io.to(data.roomId).emit('day:vote-update', {
        candidates: state.votingState.candidates,
        totalVotesCast: state.votingState.totalVotesCast,
        tieBreakerLevel: state.votingState.tieBreakerLevel,
        playerVotes: state.votingState.playerVotes,
        leaderProxyVotes: state.votingState.leaderProxyVotes || {},
      });

      // فحص اكتمال التصويت
      if (isVotingComplete(state)) {
        io.to(data.roomId).emit('day:voting-complete', {
          candidates: state.votingState.candidates,
          totalVotesCast: state.votingState.totalVotesCast,
        });
      }

      console.log(`🗳️ Player #${data.physicalId} voted for candidate[${data.candidateIndex}]`);
      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── انتهاء مؤقت التصويت — تصويت تلقائي للجميع ──────
  socket.on('day:voting-timeout', async (data: {
    roomId: string;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      if (state.phase !== Phase.DAY_VOTING) {
        return callback({ success: false, error: 'ليست مرحلة تصويت' });
      }

      // جمع كل اللاعبين الأحياء الذين لم يصوتوا
      const alivePlayers = state.players.filter((p: any) => p.isAlive);
      let autoVotedCount = 0;

      for (const player of alivePlayers) {
        // هل صوّت بالفعل؟
        if (state.votingState.playerVotes[player.physicalId] !== undefined) continue;

        // إيجاد المرشح الذي يمثل هذا اللاعب (التصويت على النفس كعقوبة)
        const selfCandidateIndex = state.votingState.candidates.findIndex(
          (c: any) => c.type === 'PLAYER' && c.targetPhysicalId === player.physicalId
        );

        if (selfCandidateIndex !== -1) {
          const candidate = state.votingState.candidates[selfCandidateIndex];
          // 🎩 وزن العمدة المكشوف يسري حتى على التصويت التلقائيّ (اتساق العدّ)
          candidate.votes += mayorVoteWeight(state, player.physicalId);
          candidate.voters = (candidate.voters || 0) + 1;
          state.votingState.totalVotesCast += 1;
          state.votingState.playerVotes[player.physicalId] = selfCandidateIndex;
          autoVotedCount++;
          console.log(`⏰ Auto self-vote: #${player.physicalId} (${player.name}) → voted for self`);
        }
      }

      if (autoVotedCount > 0) {
        await setGameState(data.roomId, state);

        // بث تحديث الأصوات
        io.to(data.roomId).emit('day:vote-update', {
          candidates: state.votingState.candidates,
          totalVotesCast: state.votingState.totalVotesCast,
          tieBreakerLevel: state.votingState.tieBreakerLevel,
          playerVotes: state.votingState.playerVotes,
          leaderProxyVotes: state.votingState.leaderProxyVotes || {},
        });

        console.log(`⏰ Voting timeout: ${autoVotedCount} player(s) auto-voted for self in room ${data.roomId}`);
      }

      // فحص اكتمال التصويت
      if (isVotingComplete(state)) {
        io.to(data.roomId).emit('day:voting-complete', {
          candidates: state.votingState.candidates,
          totalVotesCast: state.votingState.totalVotesCast,
        });
      }

      callback({ success: true, autoVotedCount });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── إنشاء اتفاقية ──────────────────────────────
  socket.on('day:create-deal', async (data: {
    roomId: string;
    initiatorPhysicalId: number;
    targetPhysicalId: number;
  }, callback) => {
    try {
      const isLeader = socket.data.role === 'leader';
      const isPlayer = socket.data.role === 'player';

      if (!isLeader && !isPlayer) {
        return callback({ success: false, error: 'غير مصرح لك بإجراء هذه العملية' });
      }

      // إذا كان لاعباً، يجب التحقق من شروط مرحلة النقاش وصلاحية الهوية
      if (isPlayer) {
        const state = await getRoom(data.roomId);
        if (!state) {
          return callback({ success: false, error: 'لم يتم العثور على الغرفة' });
        }

        if (state.phase !== Phase.DAY_DISCUSSION) {
          return callback({ success: false, error: 'يمكن إبرام الاتفاقيات أثناء مرحلة النقاش فقط' });
        }

        if (socket.data.physicalId !== data.initiatorPhysicalId) {
          return callback({ success: false, error: 'لا يمكنك إبرام اتفاقية بالنيابة عن لاعب آخر' });
        }
      }

      const state = await createDeal(data.roomId, data.initiatorPhysicalId, data.targetPhysicalId);

      io.to(data.roomId).emit('day:deal-created', {
        deals: state.votingState.deals,
        dealLockedPlayers: dealLockedList(state),
      });

      callback({ success: true, deals: state.votingState.deals, dealLockedPlayers: dealLockedList(state) });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── إلغاء اتفاقية ──────────────────────────────
  socket.on('day:remove-deal', async (data: {
    roomId: string;
    dealId: string;
  }, callback) => {
    try {
      const isLeader = socket.data.role === 'leader';
      const isPlayer = socket.data.role === 'player';

      if (!isLeader && !isPlayer) {
        return callback({ success: false, error: 'غير مصرح لك بإجراء هذه العملية' });
      }

      if (isPlayer) {
        const state = await getRoom(data.roomId);
        if (!state) return callback({ success: false, error: 'لم يتم العثور على الغرفة' });
        
        if (state.phase !== Phase.DAY_DISCUSSION) {
          return callback({ success: false, error: 'يمكن إلغاء الاتفاقيات أثناء مرحلة النقاش فقط' });
        }
        
        const deal = state.votingState?.deals?.find((d: any) => d.id === data.dealId);
        if (!deal) {
          return callback({ success: false, error: 'الاتفاقية غير موجودة' });
        }
        
        if (deal.initiatorPhysicalId !== socket.data.physicalId) {
          return callback({ success: false, error: 'لا يمكنك إلغاء اتفاقية ليست لك' });
        }

        // 🤝 إلغاء اللاعب ديلَه يحتاج تأكيد الليدر (قرار المالك 2026-11-17): ضغطةٌ خاطئة على الهاتف
        //    كانت تحذف الديل فوراً، وقفلُ الجولات (dealRegisteredRound) يمنع صاحبه من تسجيله ثانية
        //    — فلا رجعة إلّا بتعديل الحالة يدويّاً. الآن يصل الليدرَ طلبٌ، وهو من ينفّذ الحذف
        //    (مساره أدناه). الردّ success:false عمداً: العملاء الأقدم يعرضون نصّه ولا يظنّون أنّه حُذف.
        //    الغرف البعيدة على سلوكها السابق (لا ليدر حاضراً فيها).
        if (!state.config?.isRemote) {
          const nameOf = (seat: number) => state.players.find((p: any) => p.physicalId === seat)?.name || '';
          let asked = 0;
          for (const s of await io.in(data.roomId).fetchSockets()) {
            if (s.data?.role !== 'leader') continue;
            s.emit('day:deal-remove-request', {
              roomId: data.roomId, dealId: deal.id,
              initiatorPhysicalId: deal.initiatorPhysicalId, initiatorName: nameOf(deal.initiatorPhysicalId),
              targetPhysicalId: deal.targetPhysicalId, targetName: nameOf(deal.targetPhysicalId),
            });
            asked++;
          }
          console.log(`🤝 [deal] طلب إلغاء من صاحبه #${deal.initiatorPhysicalId} على #${deal.targetPhysicalId} — غرفة ${data.roomId} · وصل ${asked} ليدر`);
          return callback({
            success: false, pending: asked > 0, code: 'LEADER_CONFIRM',
            error: asked > 0 ? 'وصل طلبك للّيدر — يُلغى الديل بعد تأكيده' : 'الليدر غير متّصل الآن — اطلب منه إلغاء الديل',
          });
        }
      }

      const stateAfter = await removeDeal(data.roomId, data.dealId);
      // 🔮 الموجّه أزال صفقة النبوءة ⇒ تُغلق النبوءة (لا تعود)
      if (isProphecyDeal({ id: data.dealId }) && closeProphecy(stateAfter as any, 'REMOVED')) await setGameState(data.roomId, stateAfter);
      console.log(`🤝 [deal] حُذف الديل ${data.dealId} — بيد ${isLeader ? 'الليدر' : 'صاحبه (غرفة بعيدة)'} · غرفة ${data.roomId}`);

      io.to(data.roomId).emit('day:deal-removed', {
        deals: stateAfter.votingState.deals,
        dealLockedPlayers: dealLockedList(stateAfter),
      });

      callback({ success: true, deals: stateAfter.votingState.deals, dealLockedPlayers: dealLockedList(stateAfter) });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تسجيل صوت ──────────────────────────────────
  socket.on('day:cast-vote', async (data: {
    roomId: string;
    candidateIndex: number;
    delta: 1 | -1;
    voterPhysicalId?: number; // تصويت بالوكالة — الليدر يصوّت نيابة عن لاعب
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      // 🎩 وزن الوكالة: تصويت الليدر باسم العمدة المكشوف يُحسب ×2 (بلا وكالة = تعداد يدويّ ×1)
      const preState = await getGameState(data.roomId);
      const proxyWeight = (preState && data.voterPhysicalId !== undefined)
        ? mayorVoteWeight(preState, data.voterPhysicalId) : 1;

      const state = await castVote(data.roomId, data.candidateIndex, data.delta, proxyWeight);

      // تسجيل التصويت بالوكالة
      if (data.voterPhysicalId !== undefined && data.delta === 1) {
        // تحقق أن اللاعب حي ولم يصوّت
        const player = state.players.find((p: any) => p.physicalId === data.voterPhysicalId && p.isAlive);
        if (!player) {
          // إلغاء الصوت الذي أضفناه للتو
          await castVote(data.roomId, data.candidateIndex, -1, proxyWeight);
          return callback({ success: false, error: 'Player not found or not alive' });
        }
        if (state.votingState.playerVotes[data.voterPhysicalId] !== undefined) {
          await castVote(data.roomId, data.candidateIndex, -1, proxyWeight);
          return callback({ success: false, error: 'Player already voted' });
        }
        // تسجيل في playerVotes
        state.votingState.playerVotes[data.voterPhysicalId] = data.candidateIndex;
        // تسجيل في leaderProxyVotes
        if (!state.votingState.leaderProxyVotes) state.votingState.leaderProxyVotes = {};
        state.votingState.leaderProxyVotes[data.voterPhysicalId] = data.candidateIndex;
        await setGameState(data.roomId, state);
      } else if (data.voterPhysicalId !== undefined && data.delta === -1) {
        // إلغاء تصويت بالوكالة
        delete state.votingState.playerVotes[data.voterPhysicalId];
        if (state.votingState.leaderProxyVotes) {
          delete state.votingState.leaderProxyVotes[data.voterPhysicalId];
        }
        await setGameState(data.roomId, state);
      }

      // بث تحديث الأصوات لحظياً
      io.to(data.roomId).emit('day:vote-update', {
        candidates: state.votingState.candidates,
        totalVotesCast: state.votingState.totalVotesCast,
        tieBreakerLevel: state.votingState.tieBreakerLevel,
        playerVotes: state.votingState.playerVotes,
        leaderProxyVotes: state.votingState.leaderProxyVotes || {},
      });

      // إشعار باكتمال التصويت — الليدر يقرر الانتقال يدوياً بضغط Resolve
      if (isVotingComplete(state)) {
        io.to(data.roomId).emit('day:voting-complete', {
          candidates: state.votingState.candidates,
          totalVotesCast: state.votingState.totalVotesCast,
        });
      }

      callback({ success: true, leaderProxyVotes: state.votingState.leaderProxyVotes || {} });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── إلغاء حصر التصويت (العودة لجميع المرشحين) ──
  socket.on('day:un-narrow', async (data: { roomId: string }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      const state = await unNarrowVoting(data.roomId);

      // بث التحديث — كل المرشحين + tieBreakerLevel = 0
      io.to(data.roomId).emit('day:voting-started', {
        candidates: state.votingState.candidates,
        hiddenPlayers: state.votingState.hiddenPlayersFromVoting,
        tieBreakerLevel: state.votingState.tieBreakerLevel,
        playerVotes: {},
        leaderProxyVotes: {},
        durationSeconds: state.votingState.durationSeconds || null,
      });

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── حسم النتيجة (ليدر يضغط resolve يدوياً) ──
  socket.on('day:resolve', async (data: { roomId: string }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }
      const sortResult = await getVoteResult(data.roomId);
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      const maxJust = state.config.maxJustifications || 2;

      // ══ احتساب نقطة تبرير لكل متهم عند الانتقال لواجهة التبرير ══
      // هذا يُحتسب فوراً عند الـ resolve — سواء فائز واحد أو تعادل
      for (const c of sortResult.topCandidates) {
        const p = state.players.find(pl => pl.physicalId === c.targetPhysicalId);
        if (p) {
          p.justificationCount = (p.justificationCount || 0) + 1;
        }
      }
      // حفظ العداد المحدّث في Redis
      await setGameState(data.roomId, state);

      // بناء قائمة المتهمين مع حالة التبرير (بعد الزيادة)
      const accusedPlayers = sortResult.topCandidates.map(c => {
        const p = state.players.find(pl => pl.physicalId === c.targetPhysicalId);
        return {
          ...c,
          name: p?.name,
          role: p?.role,
          gender: p?.gender,
          justificationCount: p?.justificationCount || 0,
          canJustify: !p?.isSilenced && (p?.justificationCount || 0) < maxJust,
        };
      });

      // فلترة: من يقدر يبرر (بعد احتساب الزيادة)
      const canJustifyList = accusedPlayers.filter(a => a.canJustify);

      await setPhase(data.roomId, Phase.DAY_JUSTIFICATION);
      state.phase = Phase.DAY_JUSTIFICATION; // ← مهم! تحديث المتغير المحلي
      state.withdrawalState = null; // ← مسح أي بيانات سحب قديمة من جولة سابقة

      // حساب من صوّت على المتهمين (لعرض خيار سحب الصوت في واجهة اللاعب)
      const accusedIds = accusedPlayers.map((a: any) => a.targetPhysicalId);
      const playerVotes = state.votingState?.playerVotes || {};
      const votersForAccused: number[] = [];
      for (const [voterId, targetIdx] of Object.entries(playerVotes)) {
        const candidate = state.votingState?.candidates?.[targetIdx as unknown as number];
        if (candidate && accusedIds.includes(candidate.targetPhysicalId)) {
          votersForAccused.push(parseInt(voterId));
        }
      }

      // ☕ يومُ قدر الغد: لا سحبَ أصوات — المختوم يخرج حتماً
      if (sealVoteSeat(state) != null) votersForAccused.length = 0;

      // 🎩 السحبُ يُقاس **بالأصوات** لا بالرؤوس: صوتُ العمدة المكشوف دخل عدّادَ المتّهم بوزنه،
      //    فالمجموعُ والنصفُ المطلوب يُحسبان هنا مرّةً ويصلان كلَّ الشاشات. كانت كلُّ شاشةٍ
      //    تحسبهما من عدد المصوّتين (votersForAccused.length) قبل أوّل سحب، فتعرض «المطلوب
      //    ٢» والخادمُ يطلب ٣ — والسحبُ لا يبدأ رسميّاً لأنّ الموجّه يمرّر skipWithdrawal.
      const voterWeights: Record<number, number> = {};
      let withdrawalTotal = 0;
      for (const vid of votersForAccused) {
        const w = mayorVoteWeight(state, vid);
        withdrawalTotal += w;
        if (w > 1) voterWeights[vid] = w;
      }
      const withdrawalNeeded = Math.ceil(withdrawalTotal / 2); // نصف الأصوات أو أكثر

      const justificationData = {
        resultType: sortResult.type,
        accused: accusedPlayers,
        canJustifyList,
        allExhausted: canJustifyList.length === 0,
        topVotes: sortResult.topVotes,
        maxJustifications: maxJust,
        candidates: state.votingState?.candidates || [],
        votersForAccused, // قائمة physicalIds للمصوتين على المتهمين
        voterWeights,     // 🎩 {مقعد: وزن} لمن يزيد وزنُه على 1 — شارة ×N على شريحته
        withdrawalTotal,  // مجموعُ الأصوات (الموزونة) على المتّهمين
        withdrawalNeeded, // الأصواتُ المطلوب سحبُها لإعادة التصويت
        playerVotes: state.votingState?.playerVotes || {}, // الأصوات
        leaderProxyVotes: state.votingState?.leaderProxyVotes || {}, // أصوات الليدر بالوكالة
      };

      // حفظ بيانات التبرير في الـ state لاستعادتها عند إعادة الاتصال
      state.justificationData = justificationData;
      // 📸 سجلّ التصويت: الجولة كما فُرزت، قبل أن يمحوها أيّ شيء
      try { recordVoteRound(state); } catch (e: any) { console.warn('⚠️ vote-history record:', e?.message); }
      await setGameState(data.roomId, state);
      emitVoteHistory(io, data.roomId, state);

      io.to(data.roomId).emit('game:phase-changed', { phase: Phase.DAY_JUSTIFICATION });
      // 🔒 أدوارُ المتّهمين للموجّه والعرض وحدهما — كانت تصل كلَّ هاتفٍ وهم أحياء
      await emitTrustedVariant(io, data.roomId, 'day:justification-started', justificationData, publicJustification(justificationData));
      callback({ success: true, result: sortResult });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── بدء تايمر التبرير ──────────────────────────
  // العداد يُحتسب في day:resolve — هنا فقط نبدأ التايمر مع حماية من الضغط المتكرر
  socket.on('day:start-justification-timer', async (data: {
    roomId: string;
    physicalId: number;
    timeLimitSeconds: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });

      const timerData = {
        physicalId: data.physicalId,
        timeLimitSeconds: data.timeLimitSeconds,
        startTime: Date.now(),
      };

      const state = await getGameState(data.roomId);
      if (state && state.justificationData) {
        state.justificationData.timer = timerData;
        state.justificationData.timerFinished = false;
        await setGameState(data.roomId, state);
      }

      io.to(data.roomId).emit('day:justification-timer-started', timerData);

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── إيقاف تايمر التبرير ──────────────────────────
  socket.on('day:stop-justification-timer', async (data: { roomId: string }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });
      const state = await getGameState(data.roomId);
      if (state && state.justificationData) {
        state.justificationData.timer = null;
        state.justificationData.timerFinished = true;
        await setGameState(data.roomId, state);
      }

      io.to(data.roomId).emit('day:justification-timer-stopped');
      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── إعادة تايمر التبرير (بدون زيادة العداد) ──────
  socket.on('day:reset-justification-timer', async (data: {
    roomId: string;
    physicalId: number;
    timeLimitSeconds: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });

      const timerData = {
        physicalId: data.physicalId,
        timeLimitSeconds: data.timeLimitSeconds,
        startTime: Date.now(),
      };

      const state = await getGameState(data.roomId);
      if (state && state.justificationData) {
        state.justificationData.timer = timerData;
        state.justificationData.timerFinished = false;
        await setGameState(data.roomId, state);
      }

      // إعادة بث التايمر بدون زيادة justificationCount
      io.to(data.roomId).emit('day:justification-timer-started', timerData);

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تعديل مؤقت اللعبة الكلي أثناء اللعب (Game Timer) ──────
  socket.on('game:adjust-game-timer', async (data: {
    roomId: string;
    deltaMinutes: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });
      
      const result = await adjustGameTimer(io, data.roomId, data.deltaMinutes);
      callback(result);
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تعديل المؤقت أثناء اللعب ──────────────────────────
  socket.on('day:adjust-timer', async (data: {
    roomId: string;
    phase: 'DISCUSSION' | 'JUSTIFICATION';
    delta: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      if (data.phase === 'DISCUSSION') {
        const { getRoom, updateRoom, SpeakerStatus } = await import('../game/state.js');
        const rState = await getRoom(data.roomId);
        if (!rState || !rState.discussionState) {
          return callback({ success: false, error: 'No active discussion' });
        }

        const ds = rState.discussionState;
        if (ds.isFinished) return callback({ success: false, error: 'Discussion is finished' });

        if (ds.status === SpeakerStatus.SPEAKING && ds.startTime) {
          const elapsed = Math.floor((Date.now() - ds.startTime) / 1000);
          const currentRemaining = Math.max(0, ds.timeRemaining - elapsed);
          ds.timeRemaining = Math.max(0, currentRemaining + data.delta);
          ds.startTime = Date.now();
        } else {
          ds.timeRemaining = Math.max(0, ds.timeRemaining + data.delta);
        }

        await updateRoom(data.roomId, { discussionState: ds });
        io.to(data.roomId).emit('day:discussion-updated', { discussionState: ds, adjustment: data.delta });
      } else if (data.phase === 'JUSTIFICATION') {
        const timer = state.justificationData?.timer;
        if (!timer) {
          return callback({ success: false, error: 'No active justification timer' });
        }

        // حساب الوقت المتبقي الفعلي
        const elapsed = Math.floor((Date.now() - timer.startTime) / 1000);
        const currentRemaining = Math.max(0, timer.timeLimitSeconds - elapsed);
        const newRemaining = Math.max(0, currentRemaining + data.delta);

        // تحديث التايمر بالقيم الجديدة
        timer.timeLimitSeconds = newRemaining;
        timer.startTime = Date.now();

        await setGameState(data.roomId, state);

        // بث تحديث التايمر النشط مع قيمة التعديل
        io.to(data.roomId).emit('day:justification-timer-started', {
          physicalId: timer.physicalId,
          timeLimitSeconds: newRemaining,
          startTime: timer.startTime,
          adjustment: data.delta,
        });
      }

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── بدء فترة سحب الأصوات (بعد التبرير) ──────────────
  socket.on('day:start-withdrawal', async (data: { roomId: string }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // عدد المصوتين على المتهمين
      const justData = state.justificationData;
      if (!justData?.accused?.length) return callback({ success: false, error: 'No accused' });

      const accusedIds = justData.accused.map((a: any) => a.targetPhysicalId);
      const playerVotes = state.votingState?.playerVotes || {};

      // 🎩 حساب **أصواتٍ** لا رؤوس: صوت العمدة المكشوف دخل عدّاد المتّهم بوزنه،
      //    فسحبُه يُحسب بالوزن نفسه — وإلّا احتاج المتّهم سحبَ غيره ليُنقذ ممّا
      //    رجّحه صوتُ العمدة وحده.
      let votersForAccused = 0;
      for (const [voterId, targetIdx] of Object.entries(playerVotes)) {
        const candidate = state.votingState?.candidates?.[targetIdx as number];
        if (candidate && accusedIds.includes(candidate.targetPhysicalId)) {
          votersForAccused += mayorVoteWeight(state, parseInt(voterId));
        }
      }

      const needed = Math.ceil(votersForAccused / 2);
      state.withdrawalState = { count: 0, needed, withdrawn: [], accusedIds, total: votersForAccused };
      await setGameState(data.roomId, state);

      io.to(data.roomId).emit('day:withdrawal-period', { needed, total: votersForAccused });
      callback({ success: true, needed });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── سحب صوت اللاعب (يعمل أثناء مرحلة التبرير مباشرة) ──
  socket.on('player:withdraw-vote', async (data: { physicalId: number }, callback) => {
    try {
      const roomId = socket.data.roomId;
      const state = await getGameState(roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });
      // 🔒 الليدر أو صاحب المقعد فقط
      if (socket.data.role !== 'leader' && data.physicalId !== socket.data.physicalId) {
        return callback({ success: false, error: 'لا يمكنك سحب صوت لاعب آخر' });
      }
      if (state.phase !== 'DAY_JUSTIFICATION') return callback({ success: false, error: 'Not in justification phase' });

      const justData = state.justificationData;
      if (!justData?.votersForAccused) return callback({ success: false, error: 'No voters data' });

      // تحقق أن هذا اللاعب صوّت على المتهم
      if (!justData.votersForAccused.includes(data.physicalId)) {
        return callback({ success: false, error: 'Did not vote for accused' });
      }

      // إنشاء withdrawalState تلقائياً إن لم يكن موجوداً — بمجموع **الأوزان** لا الرؤوس
      if (!state.withdrawalState) {
        const total = justData.votersForAccused
          .reduce((s: number, id: number) => s + mayorVoteWeight(state, id), 0);
        const needed = Math.ceil(total / 2); // نصف أو أكثر
        state.withdrawalState = { count: 0, needed, withdrawn: [], accusedIds: justData.accused.map((a: any) => a.targetPhysicalId), total };
      }

      const ws = state.withdrawalState;
      if (ws.withdrawn.includes(data.physicalId)) return callback({ success: false, error: 'Already withdrawn' });

      ws.withdrawn.push(data.physicalId);
      // 🎩 السحب بوزن صاحبه: العمدة المكشوف يسحب أصواته الثلاثة (أو ما حدّده
      //    الليدر) كما أدخلها — يُعاد الجمع من القائمة فيبقى العدّ صحيحاً دائماً
      ws.count = ws.withdrawn.reduce((s: number, id: number) => s + mayorVoteWeight(state, id), 0);
      await setGameState(roomId, state);

      io.to(roomId).emit('day:withdrawal-update', { count: ws.count, needed: ws.needed, total: ws.total, withdrawn: ws.withdrawn });

      callback({ success: true, count: ws.count, needed: ws.needed });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── تنفيذ الإقصاء (بعد التبرير) ──────────────────
  // أول نقرة: تبدأ فترة سحب الأصوات
  // ثاني نقرة: تتحقق من النتيجة وتنفذ أو تعيد التصويت
  socket.on('day:execute-elimination', async (data: { roomId: string; skipWithdrawal?: boolean }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // ☕ يومُ قدر الغد: المختوم يخرج حتماً — لا سحبَ أصوات ولا كفالة ولا نقضَ عمدة
      if (sealVoteSeat(state) != null) {
        if (state.withdrawalState) { state.withdrawalState = null; await setGameState(data.roomId, state); }
        return callback(await mayorThenEliminate(io, data.roomId, true));
      }

      // ── الخطوة 1: بدء فترة سحب الأصوات (إن لم تبدأ بعد) ──
      if (!state.withdrawalState && !data.skipWithdrawal) {
        const justData = state.justificationData;
        if (justData?.accused?.length) {
          const accusedIds = justData.accused.map((a: any) => a.targetPhysicalId);
          const playerVotes = state.votingState?.playerVotes || {};

          // حساب: من صوّت على أحد المتهمين — بمجموع **الأوزان** (🎩 العمدة بوزنه)
          let votersForAccused = 0;
          const votersList: number[] = [];
          for (const [voterId, targetIdx] of Object.entries(playerVotes)) {
            const candidate = state.votingState?.candidates?.[targetIdx as unknown as number];
            if (candidate && accusedIds.includes(candidate.targetPhysicalId)) {
              votersForAccused += mayorVoteWeight(state, parseInt(voterId));
              votersList.push(parseInt(voterId));
            }
          }

          if (votersForAccused > 0) {
            const needed = Math.ceil(votersForAccused / 2); // نصف أو أكثر
            state.withdrawalState = { count: 0, needed, withdrawn: [], accusedIds, total: votersForAccused };
            await setGameState(data.roomId, state);

            io.to(data.roomId).emit('day:withdrawal-period', {
              needed,
              total: votersForAccused,
              accusedIds,
            });

            return callback({ success: true, withdrawalStarted: true, needed, total: votersForAccused });
          }
        }
      }

      // ── الخطوة 2: تحقق من نتيجة السحب ──
      if (state.withdrawalState) {
        const ws = state.withdrawalState;
        if (ws.count >= ws.needed) {
          // أكثر من النصف سحبوا → إعادة تصويت
          // 🗳️ الجولة في السجلّ: مَن سحب ونتيجتها
          stampWithdrawals(state, ws.withdrawn);
          stampVoteOutcome(state, { type: 'WITHDRAWN', withdrawnVotes: ws.count, neededVotes: ws.needed });
          state.withdrawalState = null;
          state.justificationData = null;
          await setGameState(data.roomId, state);
          emitVoteHistory(io, data.roomId, state);

          io.to(data.roomId).emit('day:withdrawal-result', { revote: true });

          // إعادة التصويت تلقائياً
          const newState = await initVoting(data.roomId);
          await setPhase(data.roomId, Phase.DAY_VOTING);
          newState.phase = Phase.DAY_VOTING;

          io.to(data.roomId).emit('game:phase-changed', { phase: Phase.DAY_VOTING });
          io.to(data.roomId).emit('day:voting-started', {
            candidates: newState.votingState.candidates,
            hiddenPlayers: newState.votingState.hiddenPlayersFromVoting,
            teamCounts: publicTeamCounts(newState),
            playerVotes: {},
            leaderProxyVotes: {},
            durationSeconds: newState.votingState.durationSeconds || null,
          });

          return callback({ success: true, revote: true });
        }

        // لم يسحب النصف → مسح السحب ومتابعة الإقصاء
        if (stampWithdrawals(state, ws.withdrawn)) emitVoteHistory(io, data.roomId, state);   // 🗳️ مَن سحب يبقى في السجلّ
        state.withdrawalState = null;
        await setGameState(data.roomId, state);
        io.to(data.roomId).emit('day:withdrawal-result', { revote: false });
      }

      // ── 🤝 نافذة الكفالة — بعد الفرز وقبل العمدة (ب٥: يسجّلها الموجّه). بلا كفيلٍ في الطاولة لا شيء هنا ──
      if (!(data as any).skipKafala) {
        const stK: any = await getGameState(data.roomId);
        const gk = stK?.guarantorState;
        if (stK && gk && !gk.used) {
          if (gk.window) {
            await emitKafalaWindow(io, data.roomId, gk.window);
            return callback({ success: true, kafalaWindow: true, resent: true, window: gk.window });
          }
          const sortK = await getVoteResult(data.roomId);
          if (sortK.type === 'SINGLE_WINNER' && sortK.topVotes > 0) {
            const w: any = sortK.topCandidates[0];
            const winner = { type: w.type, targetPhysicalId: w.targetPhysicalId, id: w.id, kind: w.kind, initiatorPhysicalId: w.initiatorPhysicalId ?? null };
            if (kafalaEligible(stK, winner)) {
              const win = openKafalaWindow(stK, winner, sortK.topVotes);
              await setGameState(data.roomId, stK);
              await emitKafalaWindow(io, data.roomId, win);
              return callback({ success: true, kafalaWindow: true, window: win });
            }
          }
        }
      }

      return callback(await mayorThenEliminate(io, data.roomId, !!(data as any).skipMayor));
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── 🤝 قرار الكفالة (الموجّه وحده — ب٥): تمرير ⇒ نافذة العمدة/الإعدام كالمعتاد · «أكفله» ⇒ الحكم بالحقيقة ──
  socket.on('day:kafala-decision', async (data: { roomId: string; decision: 'PASS' | 'GUARANTEE' }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });
      const state: any = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });
      const g = state.guarantorState;
      if (!g?.window) return callback({ success: false, error: 'لا نافذة كفالةٍ مفتوحة' });
      // 🔴 النافذةُ لهذه الجولة وحدها: إن تغيّر الطور أو الفائز يُرفض القرار المتأخّر
      const sortNow = await getVoteResult(data.roomId);
      const top: any = sortNow.type === 'SINGLE_WINNER' ? sortNow.topCandidates[0] : null;
      if (state.phase !== Phase.DAY_JUSTIFICATION || !top || top.type !== g.window.winner.type || top.targetPhysicalId !== g.window.winner.targetPhysicalId) {
        closeKafalaWindow(state, false);
        await setGameState(data.roomId, state);
        await emitKafalaWindowClosed(io, data.roomId);
        return callback({ success: false, error: 'انتهت نافذة الكفالة — تغيّرت الجولة' });
      }
      if (data.decision === 'PASS') {
        closeKafalaWindow(state, true);
        await setGameState(data.roomId, state);
        await emitKafalaWindowClosed(io, data.roomId);
        return callback({ passed: true, ...(await mayorThenEliminate(io, data.roomId, false)) });
      }
      if (data.decision !== 'GUARANTEE') return callback({ success: false, error: 'قرارٌ غير معروف' });

      const r = applyKafala(state);
      if (r.ok === false) return callback({ success: false, error: r.error });
      clearRevealGrace(data.roomId);
      const announce = { guarantorPhysicalId: g.guarantorPhysicalId, targetPhysicalId: r.winner.targetPhysicalId, viaDeal: r.winner.type === 'DEAL' };

      if (r.outcome === 'FAILED') {
        // مافيا أو مستقلّ: يمضي الإعدام كما لو لا كفالة، والكفيلُ يموت معه (resolveVoting) — بلا عمدة
        await setGameState(data.roomId, state);
        await emitKafalaWindowClosed(io, data.roomId);
        io.to(data.roomId).emit('day:kafala', announce);   // «كفله رقم …» — النتيجة مع قلب الكرت
        const result = await performElimination(io, data.roomId);
        console.log(`🤝 Kafala FAILED in room ${data.roomId} — #${announce.targetPhysicalId} executed, guarantor #${announce.guarantorPhysicalId} dies`);
        return callback({ success: true, outcome: 'FAILED', result });
      }

      // مواطن: ينجو، ولا يُعدم أحدٌ اليوم. هدفُ صفقةٍ ⇒ الصفقة كلّها تُلغى (قرار ٤٠)
      if (r.winner.type === 'DEAL') {
        if (isProphecyDeal(r.winner as any)) closeProphecy(state, 'GUARANTEED');
        else {
          const vs = state.votingState;
          vs.deals = (vs.deals || []).filter((d: any) => d.id !== r.winner.id);
          vs.candidates = (vs.candidates || []).filter((c: any) => !(c.type === 'DEAL' && c.id === r.winner.id));
        }
      }
      const savedName = String(state.players.find((p: any) => p.physicalId === r.winner.targetPhysicalId)?.name || '');
      stampVoteOutcome(state, { type: 'KAFALA_SAVED', savedPhysicalId: r.winner.targetPhysicalId, savedName });
      const kafala = { ...announce, outcome: 'SAVED' as const };
      state.pendingResolution = {
        eliminated: [], revealedRoles: [], causes: [], deal: null,
        winResult: WinResult.GAME_CONTINUES, type: 'KAFALA_SAVED', neutralWin: null, kafala,
      };
      state.eliminationRevealed = false;
      state.heldBombResult = null;
      state.withdrawalState = null;
      state.justificationData = null;
      state.phase = Phase.DAY_ELIMINATION;
      await setGameState(data.roomId, state);
      await setPhase(data.roomId, Phase.DAY_ELIMINATION);
      emitVoteHistory(io, data.roomId, state);
      await emitKafalaWindowClosed(io, data.roomId);
      io.to(data.roomId).emit('day:kafala', announce);
      await emitPhaseChangedSanitized(io, data.roomId, { phase: Phase.DAY_ELIMINATION, state });
      await emitEliminationPending(io, data.roomId, {
        eliminated: [], revealedRoles: [], causes: [], deal: null, winResult: WinResult.GAME_CONTINUES,
        type: 'KAFALA_SAVED', pendingBomb: null, neutralWin: null, kafala,
      });
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
      console.log(`🤝 Kafala SAVED in room ${data.roomId} — #${announce.targetPhysicalId} spared by #${announce.guarantorPhysicalId}`);
      return callback({ success: true, outcome: 'SAVED' });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── 🎩 قرار العمدة: تمرير / إعادة تصويت كاملة على الجميع / تأجيل ──
  // المصدر: الليدر (وجاهيّاً — ينقل إعلان اللاعب)، أو هاتف العمدة نفسه (عن بُعد).
  socket.on('day:mayor-decision', async (data: {
    roomId: string;
    decision: 'PASS' | 'REVOTE' | 'REVOTE_TOP2' | 'POSTPONE'; // REVOTE_TOP2 اسم قديم مقبول
  }, callback) => {
    try {
      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      const ms = state.mayorState;
      if (!ms || !ms.window) return callback({ success: false, error: 'لا نافذة عمدةٍ مفتوحة' });

      // 🔴 النافذةُ تخصّ تبريرَ هذه الجولة وحده. إن انتقلت الطاولة (إعادة تصويت، تعادل، طورٌ آخر)
      //    فقرارٌ متأخّر من هاتف العمدة كان يُنفّذ إعداماً على تصويتٍ لم يعد قائماً. تُغلق ويُرفض.
      if (state.phase !== Phase.DAY_JUSTIFICATION) {
        closeMayorWindow(state);
        await setGameState(data.roomId, state);
        await emitMayorWindowClosed(io, data.roomId, ms.mayorPhysicalId);
        return callback({ success: false, error: 'انتهت نافذة العمدة — تغيّرت الجولة' });
      }

      const isLeader = socket.data.role === 'leader';
      const isMayorSelf = socket.data.role === 'player' && socket.data.physicalId === ms.mayorPhysicalId;
      if (!isLeader && !isMayorSelf) {
        return callback({ success: false, error: 'غير مصرّح — الليدر أو العمدة فقط' });
      }

      // ── تمرير: لا تدخّل → التنفيذ يمضي كما لو لا عمدة (القدرة تبقى متاحة) ──
      if (data.decision === 'PASS') {
        closeMayorWindow(state);
        await setGameState(data.roomId, state);
        // 🔒 للموجّه والعرض وهاتف العمدة وحدهم: بثُّه للغرفة كان يُخبر كلَّ هاتفٍ أنّ عمدةً مخفيّاً
        //    موجودٌ وحيٌّ وقد مرّر — معلومةٌ تكشف تركيبة الطاولة.
        await emitMayorWindowClosed(io, data.roomId, ms.mayorPhysicalId);
        const result = await performElimination(io, data.roomId);
        console.log(`🎩 Mayor passed in room ${data.roomId} — elimination proceeded`);
        return callback({ success: true, passed: true, result });
      }

      // ── فيتو: كشفٌ دائم + حرق القدرة (×2 يسري فوراً — قرار ②) ──
      const window = ms.window;
      const decision = data.decision === 'REVOTE_TOP2' ? 'REVOTE' : data.decision;
      applyMayorVeto(state, decision as any);
      // 🔮 نقضُ صفقة النبوءة يحرقها فلا تعود (قرار المالك ٣٠) — تُزال من الصفقات والمرشّحين قبل إعادة البناء
      if (isProphecyDeal(window.winner as any)) closeProphecy(state as any, 'VETOED');
      const revealPayload = mayorRevealPayload(state);
      clearRevealGrace(data.roomId);

      if (decision === 'REVOTE') {
        // إعادة تصويت كاملة على كلّ الأحياء عدا مَن أنقذه العمدة (درعٌ لبقيّة تصويت هذا النهار)
        const savedPhysicalId = (window.winner as any).targetPhysicalId ?? null;
        // 🗳️ نتيجةُ الجولة في السجلّ: أنقذ العمدةُ مَن كان سيُقصى
        stampVoteOutcome(state, { type: 'MAYOR_SAVED', ...(savedPhysicalId != null ? { savedPhysicalId: Number(savedPhysicalId), savedName: String(state.players.find((p: any) => p.physicalId === savedPhysicalId)?.name || '') } : {}) });
        rebuildVotingForMayorRevote(state, savedPhysicalId);
        state.phase = Phase.DAY_VOTING;
        await setGameState(data.roomId, state);
        emitVoteHistory(io, data.roomId, state);
        await setPhase(data.roomId, Phase.DAY_VOTING);

        io.to(data.roomId).emit('day:mayor-revealed', { ...revealPayload, savedPhysicalId: (window.winner as any).targetPhysicalId ?? null });
        io.to(data.roomId).emit('day:mayor-window-closed', {});
        io.to(data.roomId).emit('game:phase-changed', { phase: Phase.DAY_VOTING });
        io.to(data.roomId).emit('day:voting-started', {
          candidates: state.votingState.candidates,
          hiddenPlayers: state.votingState.hiddenPlayersFromVoting,
          teamCounts: publicTeamCounts(state),
          playersInfo: state.players.filter((p: any) => p.isAlive).map((p: any) => ({
            physicalId: p.physicalId, name: p.name, avatarUrl: p.avatarUrl || null,
          })),
          playerVotes: {},
          leaderProxyVotes: {},
          durationSeconds: state.votingState.durationSeconds || null,
          mayorRevote: true,                    // 🎩 شارة «بأمر العمدة» في الواجهات
          mayorPhysicalId: ms.mayorPhysicalId,  // للشارة ⚖️×2
          mayorSavedPhysicalId: savedPhysicalId, // 🛡️ مَن أنقذه — غائبٌ عن المرشّحين في هذه الجولة
        });
        // مزامنة كاملة — واجهة الليدر تعتمدها لإغلاق النافذة وعرض جولة العمدة (قرار الهاتف خاصّة)
        await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
        console.log(`🎩 Mayor REVOTE in room ${data.roomId} — fresh vote on all alive players except #${savedPhysicalId}`);
        return callback({ success: true, decision });
      }

      // POSTPONE — لا موت اليوم (قرار ③): نمرّ بمسار DAY_ELIMINATION الفارغ المعتاد
      // (pendingResolution بلا مُقصَين) فتعمل إعادةُ الاتصال وزرّا الكشف/بدء الليل كما هما.
      state.pendingResolution = {
        eliminated: [],
        revealedRoles: [],
        causes: [],
        deal: null,
        winResult: WinResult.GAME_CONTINUES,
        type: 'MAYOR_POSTPONED',
        neutralWin: null,
      } as any;
      state.eliminationRevealed = false;
      state.heldBombResult = null;
      state.withdrawalState = null;
      state.justificationData = null;
      state.phase = Phase.DAY_ELIMINATION;
      await setGameState(data.roomId, state);
      await setPhase(data.roomId, Phase.DAY_ELIMINATION);

      io.to(data.roomId).emit('day:mayor-revealed', { ...revealPayload, savedPhysicalId: (window.winner as any).targetPhysicalId ?? null });
      io.to(data.roomId).emit('day:mayor-window-closed', {});
      await emitPhaseChangedSanitized(io, data.roomId, { phase: Phase.DAY_ELIMINATION, state });
      await emitEliminationPending(io, data.roomId, {
        eliminated: [],
        revealedRoles: [],
        causes: [],
        deal: null,
        winResult: WinResult.GAME_CONTINUES,
        type: 'MAYOR_POSTPONED',
        pendingBomb: null,
        neutralWin: null,
        mayorPostponed: true,
      });
      // مزامنة كاملة لواجهة الليدر (إغلاق النافذة + حالة العمدة المكشوفة)
      await emitStateSanitized(io, data.roomId, 'game:state-sync', state);
      console.log(`🎩 Mayor POSTPONE in room ${data.roomId} — day ends with no death`);
      callback({ success: true, decision });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── (تم حذف العفو — غير مطلوب حسب قواعد اللعبة) ──

  // ── كشف النتيجة ──────────────────────────────
  socket.on('day:trigger-reveal', async (data: { roomId: string, result: any }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      const result = data.result;
      
      // 🤡 فحص فوز المهرج أولاً
      let pendingWinner: string | null = null;
      const state = await getGameState(data.roomId);
      if (state) {
        if (result.neutralWin?.won) {
          // فوز المهرج — اللعبة تنتهي فوراً
          state.pendingWinner = 'JESTER';
          state.winner = 'JESTER';
          pendingWinner = 'JESTER';
          await setGameState(data.roomId, state);
        } else if (result.winResult !== WinResult.GAME_CONTINUES) {
          const winnerValue: 'MAFIA' | 'CITIZEN' = result.winResult === WinResult.MAFIA_WIN ? 'MAFIA' : 'CITIZEN';
          state.pendingWinner = winnerValue;
          state.winner = winnerValue;
          pendingWinner = winnerValue;
          await setGameState(data.roomId, state);
        }
      }

      const currentState = await getGameState(data.roomId);
      const assassinHoldEmits: PhoneHoldEmit[] = [];

      // 🔪 تجديد عقود السفّاح إذا خرج لاعب مستهدف
      if (currentState?.assassinState) {
        const { regenerateDeadContracts, assassinSeatsOf, assassinContractsPayload } = await import('../game/assassin-engine.js');
        const regen = regenerateDeadContracts(currentState);
        if (regen.changed) {
          await setGameState(data.roomId, currentState);
          console.log(`🔄 Assassin contracts updated after elimination: ${regen.changeLog.join(', ')}`);
          // 📱 عقدٌ تجدّد = هدفٌ خرج: يصل هاتفَ السفّاح مع قلب البطاقة لا قبله (يُضاف لحبس الكشف أدناه)
          //    🔪🔪 لكلّ سفّاحٍ تغيّرت عقودُه — ولكلّ شريكٍ في العقود المشتركة
          for (const a of regen.changedStates) {
            for (const seat of assassinSeatsOf(a)) {
              assassinHoldEmits.push({
                event: 'assassin:contracts-update', toSeat: seat,
                payload: assassinContractsPayload(a, { currentIndex: 0, changeLog: regen.changeLog }),
              });
            }
          }
          // إشعار الليدر
          await emitTrustedOnly(io, data.roomId, 'game:state-sync', currentState);
        }
      }

      // 🎬 مصدرُ الحقيقة هو الخادم (pendingResolution) لا ما أرسله الموجّه؛ الأسبابُ والديل يُستخرجان منه
      const pr: any = currentState?.pendingResolution || {};
      const eliminatedIds: number[] = Array.isArray(pr.eliminated) && pr.eliminated.length ? pr.eliminated : (result.eliminated || []);
      const revealedRolesOut = Array.isArray(pr.revealedRoles) && pr.revealedRoles.length ? pr.revealedRoles : (result.revealedRoles || []);
      const causesOut = Array.isArray(pr.causes) ? pr.causes : eliminatedIds.map((id: number) => ({ physicalId: id, by: result.type === 'DEAL_ELIMINATION' ? 'DEAL' : 'DAY_VOTE' }));
      const pendingSecondary: string[] = [];
      // 💣 «قنبلةٌ قادمة» تُبقي الساحة قائمة — قنبلةٌ أُوقفت بلا ضحايا ليست قادمة (كانت تُعلّق المشهد حتّى الليل)
      if (currentState?.pendingBomb || currentState?.heldBombResult?.bombEliminated?.length) pendingSecondary.push('BOMB');
      if (currentState?.pendingAshCurse) pendingSecondary.push('ASH');
      const revealPayload = {
        eliminated: eliminatedIds,
        revealedRoles: revealedRolesOut,
        causes: causesOut,
        deal: pr.deal || null,
        pendingSecondary,
        type: pr.type || result.type,
        pendingWinner,
        // 👁️ العدّادُ كما يصير بعد هذا الكشف (العلمُ يُحفظ بعد البثّ)، والمقاعدُ التي تُقلب بطاقاتُها
        teamCounts: currentState ? publicTeamCounts(currentState, { revealElimination: true }) : undefined,
        revealSeats: eliminatedIds,
        confrontationNotes: currentState ? confrontationNotes(currentState, eliminatedIds) : {},   // 🗳️ «وُوجه وخسر النبض»
        // 🔮 موسم النبوءة — علنيّةٌ بعد القلب: رحيلُ القارئة وفناجينها، وحكمُ الكفالة
        cup: pr.cup || null,
        kafala: pr.kafala || null,
        // 📜 سطرُ كلّ دورٍ حين يُقلب (قرار ٣٣) — في غرفة الموسم وحدها، وإلّا فارغ
        flipLines: Object.fromEntries((revealedRolesOut as any[]).map((r: any) => [r.physicalId, flipLineFor(currentState, r.role)]).filter(([, l]) => !!l)),
      };
      // 📺 الموجّه والشاشة الآن — يبدأ مشهدُ الكشف
      await emitTrustedOnly(io, data.roomId, 'day:elimination-revealed', revealPayload);
      // 💣 نتيجةُ القنبلة المحبوسة (قرار المالك 2026-09-13): تُبثّ الآن، بعد الكشف لا قبله — للشاشة (الموجّه وصلته لحظة القرار)
      if (currentState) {
        currentState.eliminationRevealed = true;
        // 📱 الهواتف والمتفرّجون ينتظرون قلبَ البطاقة على الشاشة (phone-hold) — ومعه سجلُّ التصويت
        //    ودورُ الأصغر المتحوّل وعقودُ السفّاح (قرار المالك 2026-10-09)
        addPhoneHold(currentState, {
          id: `day:${currentState.round}:${Date.now()}`, seats: eliminatedIds, voteReveal: true,
          // ☕ الهواتف: الفنجان بس لمّا ترحل القارئة فائزة (هاد اللي بيُعلن بالقاعة) — مش كلّ قراءة صحّت
          emits: [{ event: 'day:elimination-revealed', payload: { ...revealPayload, cup: (revealPayload as any).cup?.departed ? (revealPayload as any).cup : null } }, ...assassinHoldEmits],
          fallbackMs: HOLD_MS.day(eliminatedIds.length),
        });
        if (currentState.heldBombResult) {
          const held: any = currentState.heldBombResult; currentState.heldBombResult = null;
          const twinSuicideEvent = held.twinSuicideEvent; delete held.twinSuicideEvent;
          // 🔴 عدّادُ النتيجة المحبوسة حُسب لحظةَ قرار القنبلة والشيخُ ما زال محجوباً — يُعاد الآن
          held.teamCounts = publicTeamCounts(currentState);
          held.revealSeats = held.bombEliminated || [];
          for (const s of await io.in(data.roomId).fetchSockets()) if (s.data.role === 'display') s.emit('day:bomb-result', held);
          // 👥 انتحارُ الأكبر بالقنبلة: بعد نتيجتها على الشاشة لا لحظةَ القرار
          if (twinSuicideEvent) await emitTrustedOnly(io, data.roomId, 'display:morning-event', twinSuicideEvent);
          addPhoneHold(currentState, {
            id: `bomb:${currentState.round}:${Date.now()}`, seats: [...(held.bombEliminated || []), ...(held.twinSuicideSeats || [])],
            emits: [{ event: 'day:bomb-result', payload: held, spectators: true }],
            fallbackMs: HOLD_MS.bomb((held.bombEliminated || []).length),
          });
        }
        await setGameState(data.roomId, currentState);
      }

      // 🜂 لعنةُ الرماد **بعد** الكشف (قرارُ المالك 2026-08-29).
      //
      // 🔴 كانت تُفتح مع `day:elimination-pending`، أي **قبل** أن تُكشف الأدوار:
      //    فيرى الموجّهُ «هذا عنقاء، من يأخذ معه؟» والطاولةُ لا تعرف بعدُ من خرج
      //    ولا أنّه عنقاء — فيهمس ويقرّر في فراغ، ثمّ يُعلن الكشفَ متأخّراً بلا
      //    أثر. الترتيبُ الصحيح: تُكشف هويّتُه أمام الجميع أوّلاً، ثمّ يُسأل.
      await emitAshCurseWindow(io, data.roomId, currentState);

      // 📱 مؤقّتاتُ الحبس — أو إطلاقٌ فوريّ إن لم تكن في الغرفة شاشة. تحوّلُ الأخ الأصغر (إن حدث
      //    بالتصويت) يُخطَر عند الإطلاق: موتُ أخيه يصل الهواتف حينها لا قبله.
      //    🔴 بعدها لا يُحفظ currentState: الإطلاقُ كتب نسخةً أحدث.
      await armPhoneHolds(io, data.roomId);

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── 💣 قرار الليدر بشأن قدرة القنبلة ──────────────
  socket.on('day:bomb-decision', async (data: {
    roomId: string;
    eliminateAbove: boolean;
    eliminateBelow: boolean;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });
      if (!state.pendingBomb) return callback({ success: false, error: 'No pending bomb' });

      const bomb = state.pendingBomb;
      const bombEliminated: number[] = [];
      const bombRevealedRoles: { physicalId: number; role: string }[] = [];
      let totalBombRR = 0;

      // جلب إعدادات التقدم
      const { getProgressionConfig } = await import('../routes/progression-settings.routes.js');
      const config = await getProgressionConfig();
      const bombHitCitizen = config?.rr?.bombHitCitizen ?? 10;
      const bombHitMafia = config?.rr?.bombHitMafia ?? -10;

      const processTarget = (target: { physicalId: number; name: string; role: string }) => {
        const player = state.players.find(p => p.physicalId === target.physicalId);
        if (!player || !player.isAlive) return;

        player.isAlive = false;
        bombEliminated.push(player.physicalId);
        bombRevealedRoles.push({ physicalId: player.physicalId, role: player.role || 'UNKNOWN' });

        // تسجيل سبب الإقصاء (المحايد NEUTRAL — لا مكافأة إقصاء لأحد)
        if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] };
        const victimTeam = teamOfRole(player.role);
        state.performanceTracking.eliminationLog.push({
          physicalId: player.physicalId,
          eliminatedBy: 'GODFATHER_BOMB',
          round: state.round || 1,
          team: victimTeam,
        });

        // 👮‍♀️ تحفيز/احتساب الشرطية لضحايا القنبلة (كانت مفقودة — X8)
        checkPolicewomanTrigger(state, player.physicalId);

        // حساب RR — قرار صريح: إصابة محايد (مهرج/سفّاح) = 0 (ليست «إصابة مواطن»)
        if (victimTeam === 'MAFIA') totalBombRR += bombHitMafia;
        else if (victimTeam === 'CITIZEN') totalBombRR += bombHitCitizen;
      };

      // ترتيب الكشف: الأقل (below) أولاً ثم الأعلى (above)
      if (data.eliminateBelow && bomb.below) processTarget(bomb.below);
      if (data.eliminateAbove && bomb.above) processTarget(bomb.above);

      // تطبيق RR لشيخ المافيا — عبر الدفتر (مصدر الحقيقة) مع احترام عزل المواسم/الاختبار
      // ⚠️ القنبلة تقع دائماً أثناء المباراة وصفوف match_players لا تُدرج إلا عند finalizeMatch،
      // لذا نخزّن الحدث في حالة اللعبة ليُدمج في صفّ الدفتر عند الاحتساب (rr_change + bomb_rr_change)
      // فينجو من المصالحات بدل أن تمحوه (كانت الكتابة المباشرة تصيب 0 صفوف وتضيع).
      if (totalBombRR !== 0 && bomb.godfatherPlayerId) {
        try {
          // 🛡️ عزل مواقع الاختبار: لا أثر رانك إطلاقاً
          let isTestBomb = false;
          if (state.activityId) {
            const { getDB } = await import('../config/db.js');
            const { activities, locations } = await import('../schemas/admin.schema.js');
            const { eq } = await import('drizzle-orm');
            const db = getDB();
            if (db) {
              const [info] = await db.select({ isTest: locations.isTestLocation })
                .from(activities)
                .leftJoin(locations, eq(activities.locationId, locations.id))
                .where(eq(activities.id, state.activityId))
                .limit(1);
              isTestBomb = !!info?.isTest;
            }
          }

          const { resolveSeasonForGame } = await import('../services/season.service.js');
          const { seasonId, isRegular, cityId } = await resolveSeasonForGame(state.activityId, (state.config as any)?.isRemote, state.locationId ?? null);

          if (!isTestBomb && seasonId != null) {
            if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] };
            if (!state.performanceTracking.bombEvents) state.performanceTracking.bombEvents = [];
            state.performanceTracking.bombEvents.push({
              physicalId: bomb.godfatherPhysicalId,
              playerId: bomb.godfatherPlayerId,
              rr: totalBombRR,
              round: state.round || 1,
            });

            // 🏙️ لا أثر حيّ على players.* بعد الآن: الأثر يصل عبر صفّ الدفتر عند الاحتساب (rr_change + bomb_rr_change)
            //    ثمّ المصالحة المستهدفة تكتب صفّ (الموسم، المدينة) وتزامن المرآة — مصدرٌ واحد بلا تضاعف.
            console.log(`💣 Bomb RR (${totalBombRR}) buffered for Godfather player ${bomb.godfatherPlayerId} (season ${seasonId}, regular: ${isRegular}, city: ${cityId ?? '-'}) — folded into ledger at finalize`);
          } else {
            console.log(`💣 Bomb RR skipped (test location or no active season) — no rank effect`);
          }
        } catch (e: any) {
          console.warn(`⚠️ Failed to apply bomb RR:`, e.message);
        }
      }

      // مسح القنبلة المعلقة
      state.pendingBomb = null;

      // 👥 معالجة ارتباط التوأمين بعد القنبلة
      //    🔒 حدثُ الانتحار يُبثّ مع نتيجة القنبلة (بعد كشف الشيخ إن كانت محبوسة) لا لحظةَ القرار،
      //    وتحوّلُ الأصغر يُخطَر عند إطلاق الهواتف (phone-hold) — كلاهما يكشف أنّ المُقصى شيخ المافيا.
      let twinSuicide: { seat: number; event: any } | null = null;
      if (state.twinState) {
        for (const elId of bombEliminated) {
          const twinResult = processTwinBond(state, elId, 'BOMB');
          if (twinResult.triggered) {
            if (twinResult.type === 'SUICIDE') {
              const suicideEvent = applySuicide(state, twinResult);
              if (suicideEvent) {
                checkPolicewomanTrigger(state, twinResult.suicidePhysicalId!);
                twinSuicide = {
                  seat: Number(twinResult.suicidePhysicalId),
                  event: {
                    type: 'TWIN_SUICIDE',
                    targetPhysicalId: twinResult.suicidePhysicalId,
                    targetName: twinResult.suicideName,
                    // 🃏 بلا دورِ الخارج لا كرتَ له في الكشف — والمسار الثالث لهذا
                    //    الحدث نفسِه كان يحمله وحده، فظهر الكرتُ من طريقٍ وغاب من طريقين.
                    extra: { targetRole: state.players.find((p: any) => p.physicalId === twinResult.suicidePhysicalId)?.role },
                  },
                };
              }
            } else if (twinResult.type === 'TRANSFORM') {
              applyTransform(state, twinResult);
            }
            break;
          }
        }
      }

      // فحص شرط الفوز بعد الإقصاء الإضافي
      let winResult;
      if (state.config.useDynamicEngine) {
        const { checkWinConditionDynamic } = await import('../game/dynamic-win-checker.js');
        const dynResult = await checkWinConditionDynamic(state);
        winResult = dynResult.mainWinner === 'MAFIA' ? 'MAFIA_WIN'
                  : dynResult.mainWinner === 'CITIZEN' ? 'CITIZEN_WIN'
                  : dynResult.mainWinner === 'ASSASSIN' ? 'ASSASSIN_WIN'
                  : 'GAME_CONTINUES';
      } else {
        const winCheck = checkWinCondition(state);
        winResult = winCheck === WinResult.MAFIA_WIN ? 'MAFIA_WIN'
                  : winCheck === WinResult.CITIZEN_WIN ? 'CITIZEN_WIN'
                  : 'GAME_CONTINUES';
      }

      if (winResult !== 'GAME_CONTINUES') {
        const winnerValue = winResult === 'MAFIA_WIN' ? 'MAFIA' : winResult === 'ASSASSIN_WIN' ? 'ASSASSIN' : 'CITIZEN';
        state.winner = winnerValue;
        state.pendingWinner = winnerValue;
      }

      await setGameState(data.roomId, state);

      // بث النتيجة — 🎬 إن لم يُكشف الإقصاءُ بعد تُحبس للغرفة حتى «كشف الأدوار» (الموجّه يستلمها الآن لتُغلق شاشتُه)
      const bombPayload = {
        godfatherPhysicalId: bomb.godfatherPhysicalId,
        bombEliminated,
        bombRevealedRoles,
        bombRR: totalBombRR,
        winResult,
        teamCounts: publicTeamCounts(state),
        revealSeats: bombEliminated,
      } as any;
      if (twinSuicide) bombPayload.twinSuicideSeats = [twinSuicide.seat];
      if (state.eliminationRevealed === false) {
        state.heldBombResult = { ...bombPayload, ...(twinSuicide ? { twinSuicideEvent: twinSuicide.event } : {}) };
        await setGameState(data.roomId, state);
        for (const s of await io.in(data.roomId).fetchSockets()) if (s.data.role === 'leader') s.emit('day:bomb-result', bombPayload);
        console.log(`💣 Bomb result held until reveal — room ${data.roomId}`);
      } else {
        // 📺 الشاشة والموجّه الآن؛ 📱 الهواتف والمتفرّجون مع قلب بطاقات الضحايا (phone-hold)
        await emitTrustedOnly(io, data.roomId, 'day:bomb-result', bombPayload);
        if (twinSuicide) await emitTrustedOnly(io, data.roomId, 'display:morning-event', twinSuicide.event);
        addPhoneHold(state, {
          id: `bomb:${state.round}:${Date.now()}`, seats: [...bombEliminated, ...(twinSuicide ? [twinSuicide.seat] : [])],
          emits: [{ event: 'day:bomb-result', payload: bombPayload, spectators: true }],
          fallbackMs: HOLD_MS.bomb(bombEliminated.length),
        });
        await setGameState(data.roomId, state);
        await armPhoneHolds(io, data.roomId);
      }

      console.log(`💣 Bomb decision executed: eliminated ${bombEliminated.join(', ') || 'none'}, RR: ${totalBombRR}`);
      callback({ success: true, bombEliminated, bombRR: totalBombRR, winResult });
    } catch (err: any) {
      console.error('❌ bomb-decision error:', err.message);
      callback({ success: false, error: err.message });
    }
  });

  // ── 🜂 قرارُ لعنة الرماد ─────────────────────────
  // الموجّه يُدخل المقعدَ الذي همس به العنقاء، أو يُسقط اللعنة (skip).
  socket.on('day:ash-curse', async (data: {
    roomId: string;
    targetPhysicalId?: number | null;
    skip?: boolean;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });
      const pending = state.pendingAshCurse;
      if (!pending) return callback({ success: false, error: 'No pending ash curse' });

      // إسقاطُ اللعنة: خيارٌ صريحٌ للموجّه حين يرفض العنقاءُ أن يأخذ أحداً معه
      if (data.skip || data.targetPhysicalId == null) {
        state.pendingAshCurse = null;
        await setGameState(data.roomId, state);
        for (const s of await io.in(data.roomId).fetchSockets()) {
          if (s.data.role === 'leader') s.emit('day:ash-curse-closed', {});
        }
        // 🎬 الشاشة تنتظر ضحيّةً ثانية بعد الكشف — تُبلَّغ أن لا أحد (أنواعٌ فقط)
        await emitTrustedOnly(io, data.roomId, 'display:execution-secondary-cancelled', { kind: 'ASH' });
        console.log(`🜂 Ash curse skipped by leader — room ${data.roomId}`);
        return callback({ success: true, skipped: true });
      }

      // 🔴 الأهليّةُ تُعاد من الحالة لا من حمولة العميل: عميلٌ معدَّلٌ كان سيُخرج أيّ مقعد.
      const eligible = pending.eligible.map(e => e.physicalId);
      const event = applyAshCurse(state, data.targetPhysicalId, eligible);
      if (!event) return callback({ success: false, error: 'مقعدٌ غير مؤهَّل' });

      const target = state.players.find(p => p.physicalId === data.targetPhysicalId);
      if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] };
      state.performanceTracking.eliminationLog.push({
        physicalId: data.targetPhysicalId,
        eliminatedBy: 'DAY_VOTE',
        round: state.round || 1,
        team: teamOfRole(target?.role),
      });
      checkPolicewomanTrigger(state, data.targetPhysicalId);

      // 👥 رابطُ الأخوين يسري على لعنة الرماد كما يسري على القنبلة
      //    (والإخطارُ بالتحوّل عند إطلاق الهواتف — phone-hold)
      let ashTwinSuicideSeat: number | null = null;
      if (state.twinState) {
        const twinResult = processTwinBond(state, data.targetPhysicalId, 'BOMB');
        if (twinResult.triggered) {
          if (twinResult.type === 'SUICIDE') {
            const suicideEvent = applySuicide(state, twinResult);
            if (suicideEvent) { checkPolicewomanTrigger(state, twinResult.suicidePhysicalId!); ashTwinSuicideSeat = Number(twinResult.suicidePhysicalId); }
          } else if (twinResult.type === 'TRANSFORM') {
            applyTransform(state, twinResult);
          }
        }
      }

      let winResult: string;
      if (state.config.useDynamicEngine) {
        const dyn = await checkWinConditionDynamic(state);
        winResult = dyn.mainWinner === 'MAFIA' ? 'MAFIA_WIN'
                  : dyn.mainWinner === 'CITIZEN' ? 'CITIZEN_WIN'
                  : dyn.mainWinner === 'ASSASSIN' ? 'ASSASSIN_WIN' : 'GAME_CONTINUES';
      } else {
        const wc = checkWinCondition(state);
        winResult = wc === WinResult.MAFIA_WIN ? 'MAFIA_WIN'
                  : wc === WinResult.CITIZEN_WIN ? 'CITIZEN_WIN' : 'GAME_CONTINUES';
      }
      if (winResult !== 'GAME_CONTINUES') {
        const w = winResult === 'MAFIA_WIN' ? 'MAFIA' : winResult === 'ASSASSIN_WIN' ? 'ASSASSIN' : 'CITIZEN';
        state.winner = w as any;
        state.pendingWinner = w as any;
      }

      state.pendingAshCurse = null;

      // 🔴 الإعلانُ للغرفة كلّها لكن **بلا تمييز أيّهما العنقاء**: «خرج فلانٌ وفلان،
      //    احترق أحدُهما بالآخر». كشفُ الأدوار يبقى بيد الموجّه كأيّ إقصاء.
      //    📺 الشاشة والموجّه الآن؛ 📱 الهواتف مع قلب البطاقة (phone-hold — قرار المالك 2026-10-09)
      const ashPayload = {
        phoenixPhysicalId: pending.phoenixPhysicalId,
        phoenixName: pending.phoenixName,
        targetPhysicalId: data.targetPhysicalId,
        targetName: target?.name || '',
        // دورُ المسحوب يُكشف كما يُكشف دورُ ضحيّة القنبلة — الخروجُ خروج
        revealedRole: target?.role || 'UNKNOWN',
        pairNames: (event.extra as any)?.pairNames || [],
        winResult,
        teamCounts: publicTeamCounts(state),
        revealSeats: [data.targetPhysicalId],
      };
      addPhoneHold(state, {
        id: `ash:${state.round}:${Date.now()}`, seats: [data.targetPhysicalId, ...(ashTwinSuicideSeat != null ? [ashTwinSuicideSeat] : [])],
        emits: [{ event: 'day:ash-curse-result', payload: ashPayload }],
        fallbackMs: HOLD_MS.ash,
      });
      await setGameState(data.roomId, state);
      await emitTrustedOnly(io, data.roomId, 'day:ash-curse-result', ashPayload);
      await armPhoneHolds(io, data.roomId);
      console.log(`🜂 Ash curse executed: #${data.targetPhysicalId} taken by Phoenix #${pending.phoenixPhysicalId}`);
      callback({ success: true, winResult });
    } catch (err: any) {
      console.error('❌ ash-curse error:', err.message);
      callback({ success: false, error: err.message });
    }
  });

  // ── إجراء كسر التعادل ──────────────────────────
  // 🗳️ سجلّ التصويت عند الطلب (فتح التبويب، إعادة الاتصال) — لمن في الغرفة أو متفرّجيها
  socket.on('room:get-vote-history', async (data: { roomId: string }, callback) => {
    if (typeof callback !== 'function') return;
    try {
      const roomId = String(data?.roomId || '');
      if (!roomId || !(socket.rooms.has(roomId) || socket.rooms.has(spectatorRoom(roomId)))) {
        return callback({ success: false, error: 'لست في هذه الغرفة' });
      }
      const st = await getGameState(roomId);
      callback({ success: true, history: voteHistoryOf(st), round: st?.round ?? null });
    } catch (err: any) { callback({ success: false, error: err.message }); }
  });

  socket.on('day:tie-action', async (data: {
    roomId: string;
    action: TieBreakerAction;
    tiedCandidates?: any[];
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') {
        return callback({ success: false, error: 'Only leader' });
      }

      // 🗳️ PULSE: خاسر النبض وحده يُقصى — يُحوَّل إلى ELIMINATE_ALL بمرشّحٍ واحد فيمرّ بكلّ مسار الإقصاء (ديل/قنبلة/توأم)
      let pulseEliminated: number | null = null;
      if ((data.action as string) === 'PULSE') {
        const st0 = await getGameState(data.roomId);
        const sug = st0 ? pulseTieSuggestion(st0, data.tiedCandidates || []) : null;
        if (!sug) return callback({ success: false, error: 'لا خاسر نبضٍ واحد بين المتعادلين' });
        data.tiedCandidates = (data.tiedCandidates || []).filter((c: any) => Number(c.targetPhysicalId) === sug.physicalId);
        data.action = TieBreakerAction.ELIMINATE_ALL;
        pulseEliminated = sug.physicalId;
      }

      const state = await handleTieBreaker(data.roomId, data.action, data.tiedCandidates);
      // 🗳️ قرارُ التعادل في سجلّ الجولة التي تعادلت — الحصر وإقصاء الكلّ بلا متعادلين لا يفعلان شيئاً فلا يُختمان
      //    🔒 إقصاءُ الكلّ (والنبض) قرارٌ بموت: يُختم في السجلّ عند إطلاق الكشف للهواتف لا الآن
      if (data.action === TieBreakerAction.CANCEL || data.action === TieBreakerAction.REVOTE || (data.action === TieBreakerAction.NARROW && data.tiedCandidates?.length)) {
        const t = data.action === TieBreakerAction.CANCEL ? 'TIE_CANCEL' : data.action === TieBreakerAction.REVOTE ? 'TIE_REVOTE'
          : data.action === TieBreakerAction.NARROW ? 'TIE_NARROW' : 'TIE_ELIMINATE_ALL';
        if (stampVoteOutcome(state, { type: t })) { await setGameState(data.roomId, state); emitVoteHistory(io, data.roomId, state); }
      }
      if (pulseEliminated != null) {
        // إقصاءٌ بتصويت النهار (فُضّ تعادله بالنبض) — يُسجَّل ويُختم كأيّ إقصاءٍ بالتصويت
        const pl = state.players.find((p: any) => p.physicalId === pulseEliminated);
        if (!state.performanceTracking) state.performanceTracking = { dealOutcomes: [], abilityResults: [], eliminationLog: [] };
        state.performanceTracking.eliminationLog.push({ physicalId: pulseEliminated, eliminatedBy: 'DAY_VOTE', round: state.round || 1, team: teamOfRole(pl?.role) });
        stampConfrontationOutcome(state, pulseEliminated);
        await setGameState(data.roomId, state);
      }

      if (data.action === TieBreakerAction.CANCEL) {
        // إلغاء التصويت → العودة لمرحلة النقاش
        await setPhase(data.roomId, Phase.DAY_DISCUSSION);
        await emitPhaseChangedSanitized(io, data.roomId, { phase: Phase.DAY_DISCUSSION, teamCounts: publicTeamCounts(state), state });
        io.to(data.roomId).emit('day:cancelled');
      } else if (data.action === TieBreakerAction.ELIMINATE_ALL) {
        // handleTieBreaker أقصى اللاعبين بالفعل (isAlive = false)
        // نبني قائمة المُقصيين من بيانات المتعادلين
        const eliminated: number[] = [];
        const revealedRoles: { physicalId: number; role: string }[] = [];
        // 🃏 من سقط لأنّ اتفاقيته خابت — ليس هدف تصويتٍ فلا يفوز به مهرج
        const dealBackfireIds = new Set<number>();
        const twinSuicideIds = new Set<number>();

        let tieCup: any = null;
        if (data.tiedCandidates) {
          for (const candidate of data.tiedCandidates) {
            const target = state.players.find((p: any) => p.physicalId === candidate.targetPhysicalId);
            if (target) {
              eliminated.push(target.physicalId);
              revealedRoles.push({ physicalId: target.physicalId, role: target.role || 'UNKNOWN' });
              // ☕ إقصاءُ المتعادلين إعدامٌ بيد المدينة — يُحسب لفنجان القارئة
              const cupHit = cupOnCityExecution(state as any, target.physicalId);
              if (cupHit) {
                tieCup = cupHit;
                const rs = (state as any).cupState?.readerPhysicalId;
                if (cupHit.departed && rs != null && !eliminated.includes(rs)) {
                  eliminated.push(rs);
                  revealedRoles.push({ physicalId: rs, role: 'CUP_READER' });
                }
              }

              // قاعدة الاتفاقية: إذا المستهدف **مواطن صالح** → المُبادر يُقصى أيضاً.
              // 🔴 نفس تصحيح vote-engine: المحايد (مهرّج/سفّاح) ليس مواطناً فلا يُردّ الصفقة.
              //    هذا مسار إقصاء المتعادلين جميعاً — لو صُحّح أحدهما دون الآخر لاختلفت القاعدة باختلاف المسار.
              // 🔮 صفقة النبوءة: صاحبُها العرّاف من حالته السرّيّة (علناً صفر) — ونتيجتُها تُسجَّل
              const isProphecy = candidate.type === 'DEAL' && isProphecyDeal(candidate);
              if (isProphecy) recordProphecyPassed(state as any, isMafiaRole(target.role as any));
              const ownerSeat = isProphecy ? prophecyOwnerSeat(state as any) : candidate.initiatorPhysicalId;

              // 📒 دفترُ النقاط — هذا المسار كان يُقصي ولا يسجّل شيئاً: صفقةُ مواطنٍ ناجحة على الساحرة
              //    (مباراة 1075، 2026-12-11) لم تُحسب لصاحبها، ولم يدخل سقوطُ المتعادلين سجلَّ الإقصاء
              //    (فاتت مكافأةُ إقصاء الخصم وجولاتُ البقاء، ولا يرى فاحصُ الفوز المهرّجَ مُقصىً بيد المدينة).
              //    القواعد نفسُها في vote-engine (المسار العاديّ) — لو اختلفا لاختلفت النقاط باختلاف المسار.
              trackTieElimination(state as any, {
                targetPhysicalId: target.physicalId,
                viaDeal: candidate.type === 'DEAL',
                ownerSeat: candidate.type === 'DEAL' ? ownerSeat ?? null : null,
                prophecy: isProphecy,
              });

              if (candidate.type === 'DEAL' && ownerSeat) {
                if (teamOfRole(target.role) === 'CITIZEN') {
                  const initiator = state.players.find((p: any) => p.physicalId === ownerSeat);
                  if (initiator) {
                    initiator.isAlive = false;
                    eliminated.push(initiator.physicalId);
                    revealedRoles.push({ physicalId: initiator.physicalId, role: initiator.role || 'UNKNOWN' });
                    dealBackfireIds.add(initiator.physicalId);
                    // 🃏 كما في vote-engine: سقوطُ صاحب صفقةٍ خابت ليس إقصاءً بالتصويت (لا يفوز به مهرّج)
                    trackTieBackfire(state as any, initiator.physicalId);
                  }
                }
              }
            }
          }

          // 🜂 لعنةُ الرماد — إن كان العنقاءُ بين المُقصيين في «إقصاء المتعادلين»
          for (const elId of eliminated) {
            const elPlayer = state.players.find((p: any) => p.physicalId === elId);
            if (elPlayer?.role === 'PHOENIX') { armAshCurse(state, elId); break; }
          }

          // 💣 فحص القنبلة — إذا كان GODFATHER بين المُقصيين
          for (const elId of eliminated) {
            const elPlayer = state.players.find((p: any) => p.physicalId === elId);
            if (elPlayer?.role === 'GODFATHER' && state.config.bombEnabled !== false) {
              const gfId = elPlayer.physicalId;
              const alive = state.players
                .filter((p: any) => p.isAlive && p.physicalId !== gfId)
                .sort((a: any, b: any) => a.physicalId - b.physicalId);

              if (alive.length > 0) {
                let abovePlayer = alive.find((p: any) => p.physicalId > gfId);
                if (!abovePlayer) abovePlayer = alive[0];

                let belowPlayer = [...alive].reverse().find((p: any) => p.physicalId < gfId);
                if (!belowPlayer) belowPlayer = alive[alive.length - 1];

                const above = abovePlayer ? { physicalId: abovePlayer.physicalId, name: abovePlayer.name, role: abovePlayer.role || 'UNKNOWN' } : null;
                const below = belowPlayer && belowPlayer.physicalId !== abovePlayer?.physicalId
                  ? { physicalId: belowPlayer.physicalId, name: belowPlayer.name, role: belowPlayer.role || 'UNKNOWN' }
                  : null;

                state.pendingBomb = {
                  godfatherPhysicalId: gfId,
                  godfatherPlayerId: elPlayer.playerId || null,
                  above,
                  below,
                };
                console.log(`💣 Bomb ability triggered (ELIMINATE_ALL) for Godfather #${gfId} — above: ${above?.physicalId || 'none'}, below: ${below?.physicalId || 'none'}`);
                break; // قنبلة واحدة فقط
              }
            }
          }

          await setGameState(data.roomId, state);
        }

        // 👥 معالجة ارتباط التوأمين بعد الإقصاء بالتصويت
        if (state.twinState && eliminated.length > 0) {
          for (const elId of eliminated) {
            const twinResult = processTwinBond(state, elId, 'DAY_VOTE');
            if (twinResult.triggered) {
              if (twinResult.type === 'SUICIDE') {
                const suicideEvent = applySuicide(state, twinResult);
                if (suicideEvent) {
                  checkPolicewomanTrigger(state, twinResult.suicidePhysicalId!);
                  // إضافة الأخ الأكبر المنتحر لقائمة المُقصين كي يظهر في ملخص الإقصاء
                  // (مطابق لمسار التصويت العادي في vote-engine.ts)
                  eliminated.push(twinResult.suicidePhysicalId!);
                  revealedRoles.push({ physicalId: twinResult.suicidePhysicalId!, role: 'OLDER_BROTHER' });
                  twinSuicideIds.add(twinResult.suicidePhysicalId!);
                  await emitTrustedOnly(io, data.roomId, 'display:morning-event', {
                    type: 'TWIN_SUICIDE',
                    targetPhysicalId: twinResult.suicidePhysicalId,
                    targetName: twinResult.suicideName,
                    extra: { targetRole: state.players.find((p: any) => p.physicalId === twinResult.suicidePhysicalId)?.role },
                  });
                }
              } else if (twinResult.type === 'TRANSFORM') {
                applyTransform(state, twinResult);
              }
              break;
            }
          }
          // 👥 الإخطارُ بالتحوّل بعد «كشف الأدوار» وقلب البطاقة (phone-hold) — لا لحظةَ القرار
          await setGameState(data.roomId, state);
        }

        // 🤡 فحص فوز محايد (المهرج) — الإقصاء بكسر التعادل هو إقصاء مدينة أيضاً
        // (كان هذا المسار يتجاوز الفحص فلا يُعلَن فوز المهرج المُقصى بالتعادل — نفس منطق resolveElimination)
        // 🔴 ساقطُ الاتفاقية الخائبة يُمرَّر DEAL_BACKFIRE — هدفُ التصويت وحده إقصاءُ مدينة
        let neutralWin: any = null;
        for (const elId of eliminated) {
          try {
            const nw = await checkNeutralVoteWin(state, elId, dealBackfireIds.has(elId) ? 'DEAL_BACKFIRE' : 'DAY_VOTE');
            if (nw?.won) { neutralWin = nw; break; }
          } catch { /* المحرك الديناميكي غير متاح — نتجاهل */ }
        }

        // فحص شرط الفوز — حفظ معلق بدل بث فوري (فوز المحايد يتقدّم وينهي اللعبة فوراً)
        let winResult: WinResult;
        if (neutralWin?.won) {
          winResult = WinResult.GAME_CONTINUES; // لن يُستخدم — winner المحايد يُنهي اللعبة
          state.winner = neutralWin.roleId === 'ASSASSIN' ? 'ASSASSIN' : 'JESTER';
          state.pendingWinner = state.winner;
          await setGameState(data.roomId, state);
          console.log(`🤡 Neutral win via ELIMINATE_ALL tie-breaker: ${neutralWin.roleId} #${neutralWin.physicalId}`);
        } else if (state.config.useDynamicEngine) {
          const dynResult = await checkWinConditionDynamic(state);
          winResult = dynResult.mainWinner === 'MAFIA' ? WinResult.MAFIA_WIN
                    : dynResult.mainWinner === 'CITIZEN' ? WinResult.CITIZEN_WIN
                    : dynResult.mainWinner === 'ASSASSIN' ? WinResult.ASSASSIN_WIN
                    : WinResult.GAME_CONTINUES;
        } else {
          winResult = checkWinCondition(state);
        }
        if (!neutralWin?.won && winResult !== WinResult.GAME_CONTINUES) {
          state.winner = winResult === WinResult.MAFIA_WIN ? 'MAFIA' : winResult === WinResult.ASSASSIN_WIN ? 'ASSASSIN' : 'CITIZEN';
          state.pendingWinner = state.winner;
          await setGameState(data.roomId, state);
        }

        // تغيير المرحلة لـ DAY_ELIMINATION
        const allCauses = eliminated.map(id => ({ physicalId: id, by: dealBackfireIds.has(id) ? 'DEAL_BACKFIRE' : twinSuicideIds.has(id) ? 'TWIN_SUICIDE' : 'ELIMINATE_ALL' }));
        state.phase = Phase.DAY_ELIMINATION;
        state.pendingResolution = {
          eliminated,
          revealedRoles,
          causes: allCauses,
          deal: null,
          winResult,
          type: 'ELIMINATE_ALL',
          neutralWin: neutralWin || null,
          cup: tieCup,
        } as any;
        state.eliminationRevealed = false;
        state.heldBombResult = null;
        await setGameState(data.roomId, state);
        await setPhase(data.roomId, Phase.DAY_ELIMINATION);

        // بث تغيير المرحلة مع الحالة (لمنع فقدان pendingBomb)
        await emitPhaseChangedSanitized(io, data.roomId, { phase: Phase.DAY_ELIMINATION, state });

        // بث الإقصاء مع نتيجة الفوز والقنبلة (الأدوار والقنبلة للموثوقين فقط)
        await emitEliminationPending(io, data.roomId, {
          eliminated,
          revealedRoles,
          causes: allCauses,
          deal: null,
          type: 'ELIMINATE_ALL',
          winResult,
          pendingBomb: state.pendingBomb || null,
          neutralWin: neutralWin || null,
        });
        await emitExecutionManifest(io, data.roomId, state, eliminated.length, allCauses);

        // 🜂 لا نافذةَ رمادٍ هنا: تُفتح بعد الكشف (day:trigger-reveal)

        // ⏳ إن حُسم فائز (ولا قنبلة معلّقة) نبدأ مهلة الكشف التلقائي — كما في مسار التصويت العادي
        if ((neutralWin?.won || winResult !== WinResult.GAME_CONTINUES) && !state.pendingBomb) {
          scheduleRevealGrace(io, data.roomId);
        }
      } else {
        if (state.votingState.durationSeconds) {
          state.votingState.votingStartTime = Date.now();
          await setGameState(data.roomId, state);
        }
        await setPhase(data.roomId, Phase.DAY_VOTING);
        // بث تغيير المرحلة أيضاً ليتم تحديث جميع العملاء
        io.to(data.roomId).emit('game:phase-changed', { phase: Phase.DAY_VOTING, teamCounts: publicTeamCounts(state) });
        io.to(data.roomId).emit('day:voting-started', {
          candidates: state.votingState.candidates,
          hiddenPlayers: state.votingState.hiddenPlayersFromVoting,
          tieBreakerLevel: state.votingState.tieBreakerLevel,
          playerVotes: {},
          leaderProxyVotes: {},
          durationSeconds: state.votingState.durationSeconds || null,
        });
      }

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── 🗣️ بدء دورة النقاش ──────────────────────────
  socket.on('day:start-discussion', async (data: {
    roomId: string;
    startPhysicalId: number;
    timeLimitSeconds: number;
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });

      // @ts-ignore
      const { getRoom, updateRoom, SpeakerStatus } = await import('../game/state.js');
      const state = await getRoom(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      // تحديد اللاعبين المؤهلين للتحدث (أحياء، وغير مسكتين، وغيرهم من الموتى)
      // Wait, speaking queue should have ALL alive players. We will handle 'silenced' on the fly or just keep them in queue to trigger the SILENCED animation!
      // So queue should be all players where isAlive = true.
      const alivePlayers = state.players.filter(p => p.isAlive).sort((a, b) => a.physicalId - b.physicalId);
      if (alivePlayers.length === 0) return callback({ success: false, error: 'No alive players' });

      // Re-arrange the queue starting from startPhysicalId
      const startIndex = alivePlayers.findIndex(p => p.physicalId === data.startPhysicalId);
      if (startIndex === -1) return callback({ success: false, error: 'Invalid start id' });

      const speakingQueue: number[] = [];
      for (let i = startIndex; i < alivePlayers.length; i++) speakingQueue.push(alivePlayers[i].physicalId);
      for (let i = 0; i < startIndex; i++) speakingQueue.push(alivePlayers[i].physicalId);

      const currentSpeakerId = speakingQueue.shift() || null;

      const discussionState = {
        currentSpeakerId,
        timeLimitSeconds: data.timeLimitSeconds,
        timeRemaining: data.timeLimitSeconds,
        startTime: null,
        status: SpeakerStatus.WAITING,
        speakingQueue,
        hasSpoken: [],
        isFinished: false,
      };

      await updateRoom(data.roomId, { discussionState });
      io.to(data.roomId).emit('day:discussion-updated', { discussionState });

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── ⏳ أفعال التوقيت (Start, Pause, Resume) ────────
  socket.on('day:timer-action', async (data: {
    roomId: string;
    action: 'START' | 'PAUSE' | 'RESUME' | 'RESET';
  }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });

      // @ts-ignore
      const { getRoom, updateRoom, SpeakerStatus } = await import('../game/state.js');
      const state = await getRoom(data.roomId);
      if (!state || !state.discussionState) return callback({ success: false, error: 'No active discussion' });

      const ds = state.discussionState;
      if (ds.isFinished) return callback({ success: false, error: 'Discussion is finished' });

      if (data.action === 'START' || data.action === 'RESUME') {
        // ═══ فحص الإسكات: إذا المتحدث مسكت → أنيميشن + تخطي ═══
        const currentPlayer = state.players.find((p: any) => p.physicalId === ds.currentSpeakerId);
        if (currentPlayer?.isSilenced) {
          // بث أنيميشن الإسكات فقط — الليدر يضغط NEXT يدوياً للانتقال
          io.to(data.roomId).emit('day:show-silenced', {
            physicalId: ds.currentSpeakerId,
            playerName: currentPlayer.name,
          });

          return callback({ success: true, silenced: true });
        }

        ds.status = SpeakerStatus.SPEAKING;
        ds.startTime = Date.now();
      } else if (data.action === 'PAUSE') {
        // Calculate elapsed
        if (ds.startTime) {
          const elapsed = Math.floor((Date.now() - ds.startTime) / 1000);
          ds.timeRemaining = Math.max(0, ds.timeRemaining - elapsed);
        }
        ds.status = SpeakerStatus.PAUSED;
        ds.startTime = null;
      } else if (data.action === 'RESET') {
        // إعادة التايمر من البداية
        ds.timeRemaining = ds.timeLimitSeconds;
        ds.startTime = null;
        ds.status = SpeakerStatus.WAITING;
      }

      await updateRoom(data.roomId, { discussionState: ds });
      io.to(data.roomId).emit('day:discussion-updated', { discussionState: ds });

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── ⏭️ المتحدث التالي ───────────────────────────
  socket.on('day:next-speaker', async (data: { roomId: string }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });

      // @ts-ignore
      const { getRoom, updateRoom, SpeakerStatus } = await import('../game/state.js');
      const state = await getRoom(data.roomId);
      if (!state || !state.discussionState) return callback({ success: false, error: 'No active discussion' });

      const ds = state.discussionState;
      if (ds.currentSpeakerId) ds.hasSpoken.push(ds.currentSpeakerId);

      // تخطَّ الموتى في الطابور (قد يموت لاعب أثناء النقاش — إقصاء إداريّ مثلاً) فلا يأخذ الميت دوراً
      let nextSpeakerId: number | null = null;
      while (ds.speakingQueue.length > 0) {
        const cand = ds.speakingQueue.shift()!;
        const candPlayer = state.players.find((p: any) => p.physicalId === cand);
        if (candPlayer?.isAlive) { nextSpeakerId = cand; break; }
      }

      if (nextSpeakerId !== null) {
        ds.currentSpeakerId = nextSpeakerId;
        ds.timeRemaining = ds.timeLimitSeconds;
        // التايمر يبدأ تلقائياً عند الانتقال للتالي
        const nextPlayer = state.players.find((p: any) => p.physicalId === nextSpeakerId);
        const isSilenced = nextPlayer?.isSilenced === true;
        if (isSilenced) {
          // المسكت → نتخطاه تلقائياً بتعيين WAITING + نُبلغ الجميع (لتظهر إشارة الإسكات على شاشات اللاعبين البعيدين
          // حتى لو تخطّاه الليدر بـ NEXT دون الضغط على START)
          ds.startTime = null;
          ds.status = SpeakerStatus.WAITING;
          io.to(data.roomId).emit('day:show-silenced', { physicalId: nextSpeakerId, playerName: nextPlayer?.name });
        } else {
          ds.startTime = Date.now();
          ds.status = SpeakerStatus.SPEAKING;
        }
      } else {
        ds.currentSpeakerId = null;
        ds.isFinished = true;
        ds.startTime = null;
        ds.status = SpeakerStatus.WAITING;
      }

      await updateRoom(data.roomId, { discussionState: ds });
      io.to(data.roomId).emit('day:discussion-updated', { discussionState: ds });

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── ⏮️ المتحدث السابق ───────────────────────────
  socket.on('day:prev-speaker', async (data: { roomId: string }, callback) => {
    try {
      if (socket.data.role !== 'leader') return callback({ success: false, error: 'Only leader' });

      // @ts-ignore
      const { getRoom, updateRoom, SpeakerStatus } = await import('../game/state.js');
      const state = await getRoom(data.roomId);
      if (!state || !state.discussionState) return callback({ success: false, error: 'No active discussion' });

      const ds = state.discussionState;

      // لا يوجد متحدث سابق
      if (ds.hasSpoken.length === 0) {
        return callback({ success: false, error: 'لا يوجد متحدث سابق' });
      }

      // إرجاع المتحدث الحالي لبداية الطابور
      if (ds.currentSpeakerId !== null) {
        ds.speakingQueue.unshift(ds.currentSpeakerId);
      } else if (ds.isFinished) {
        // إذا انتهى النقاش → نرجع
        ds.isFinished = false;
      }

      // استعادة المتحدث السابق
      const prevSpeakerId = ds.hasSpoken.pop()!;
      ds.currentSpeakerId = prevSpeakerId;
      ds.timeRemaining = ds.timeLimitSeconds;
      ds.startTime = null;
      ds.status = SpeakerStatus.WAITING;

      await updateRoom(data.roomId, { discussionState: ds });
      io.to(data.roomId).emit('day:discussion-updated', { discussionState: ds });

      callback({ success: true });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── إقصاء إداري (متاح في أي وقت) ──────────────
  socket.on('admin:eliminate', async (data: {
    roomId: string;
    physicalId: number;
  }, callback) => {
    try {
      // 🔒 الصلاحيةُ قبل أيّ شيء: كان أيُّ مقبسٍ — بلا توكن — ينضمّ للغرفة ويصير «leader»
      //    هنا ثمّ يُرفض بعد الترقية، فيبقى موثوقاً: يستقبل الحالة كاملةً ويُصدر أوامر الموجّه.
      const isStaff = !!socket.data.authStaff;
      const isRoomHost = !!socket.data.isPlayerHost && socket.data.hostRoomId === data.roomId;
      const isRoomLeader = socket.data.role === 'leader' && socket.data.roomId === data.roomId;
      if (!isStaff && !isRoomHost && !isRoomLeader) {
        return callback({ success: false, error: 'غير مصرّح' });
      }
      if (isStaff) {
        socket.join(data.roomId);
        socket.data.role = 'leader';
        socket.data.roomId = data.roomId;
      }

      const state = await getGameState(data.roomId);
      if (!state) return callback({ success: false, error: 'Room not found' });

      const player = state.players.find((p: any) => p.physicalId === data.physicalId);
      if (!player) return callback({ success: false, error: 'Player not found' });
      if (!player.isAlive) return callback({ success: false, error: 'Player already dead' });

      // ═══ إقصاء اللاعب ═══
      player.isAlive = false;
      // 🃏 خرج أمام الجميع، ودورُه وفريقُه سرٌّ حتّى يُقلب كرتُه على الشاشة (admin:reveal-eliminated)
      (player as any).adminEliminated = true;
      (player as any).cardRevealed = false;
      checkPolicewomanTrigger(state, data.physicalId);

      // 👥 معالجة ارتباط التوأمين بعد الإقصاء الإداري
      if (state.twinState) {
        const twinResult = processTwinBond(state, data.physicalId, 'ADMIN');
        if (twinResult.triggered) {
          if (twinResult.type === 'SUICIDE') {
            const suicideEvent = applySuicide(state, twinResult);
            if (suicideEvent) {
              checkPolicewomanTrigger(state, twinResult.suicidePhysicalId!);
              // 🔒 دورُ المنتحر في الحمولة — للموجّه والشاشة وحدهما (كان يُبثّ لكلّ هاتف)
              const sp: any = state.players.find((p: any) => p.physicalId === twinResult.suicidePhysicalId);
              if (sp) { sp.adminEliminated = true; sp.cardRevealed = false; }
              await emitTrustedOnly(io, data.roomId, 'display:morning-event', {
                type: 'TWIN_SUICIDE',
                targetPhysicalId: twinResult.suicidePhysicalId,
                targetName: twinResult.suicideName,
                extra: { targetRole: sp?.role },
              });
            }
          } else if (twinResult.type === 'TRANSFORM') {
            applyTransform(state, twinResult);
          }
        }
        // 👥 إشعار + إظهار التحوّل (بعد الطرد الإداري)
        notifyTwinTransform(io, data.roomId, state);
      }

      // ═══ تحديث النقاش (Discussion) ═══
      if (state.discussionState && !state.discussionState.isFinished) {
        const ds = state.discussionState;

        // إزالة من طابور الانتظار
        ds.speakingQueue = ds.speakingQueue.filter((id: number) => id !== data.physicalId);

        // إذا كان المتحدث الحالي → ننتقل للتالي
        if (ds.currentSpeakerId === data.physicalId) {
          ds.hasSpoken.push(data.physicalId);

          // البحث عن المتحدث التالي (مع تخطي المسكتين)
          let nextSpeakerId: number | null = null;
          while (ds.speakingQueue.length > 0) {
            const nextId = ds.speakingQueue.shift()!;
            const nextPlayer = state.players.find((p: any) => p.physicalId === nextId);
            if (nextPlayer?.isSilenced) {
              io.to(data.roomId).emit('day:show-silenced', { physicalId: nextId });
              ds.hasSpoken.push(nextId);
              continue;
            }
            if (!nextPlayer?.isAlive) {
              ds.hasSpoken.push(nextId);
              continue;
            }
            nextSpeakerId = nextId;
            break;
          }

          if (nextSpeakerId !== null) {
            ds.currentSpeakerId = nextSpeakerId;
            ds.timeRemaining = ds.timeLimitSeconds;
            ds.startTime = null;
            ds.status = SpeakerStatus.WAITING;
          } else {
            ds.currentSpeakerId = null;
            ds.isFinished = true;
            ds.startTime = null;
            ds.status = SpeakerStatus.WAITING;
          }
        }

        io.to(data.roomId).emit('day:discussion-updated', { discussionState: ds });
      }

      // ═══ تحديث التصويت (Voting) ═══
      if (state.votingState && state.votingState.candidates.length > 0) {
        // إزالة اللاعب من المرشحين
        state.votingState.candidates = state.votingState.candidates.filter((c: any) => {
          if (c.type === 'PLAYER') return c.targetPhysicalId !== data.physicalId;
          if (c.type === 'DEAL') return c.initiatorPhysicalId !== data.physicalId && c.targetPhysicalId !== data.physicalId;
          return true;
        });

        // إعادة حساب المجموع
        state.votingState.totalVotesCast = state.votingState.candidates.reduce(
          (sum: number, c: any) => sum + (c.votes || 0), 0
        );

        // إضافة للقائمة المخفية
        if (!state.votingState.hiddenPlayersFromVoting.includes(data.physicalId)) {
          state.votingState.hiddenPlayersFromVoting.push(data.physicalId);
        }

        io.to(data.roomId).emit('day:vote-update', {
          candidates: state.votingState.candidates,
          totalVotesCast: state.votingState.totalVotesCast,
          playerVotes: state.votingState.playerVotes || {},
          leaderProxyVotes: state.votingState.leaderProxyVotes || {},
        });
      }

      // ═══ تحديث التبرير (Justification) — فقط إذا كنا فعلاً في مرحلة التبرير ═══
      if (state.justificationData && state.phase === Phase.DAY_JUSTIFICATION) {
        state.justificationData.accused = state.justificationData.accused.filter(
          (a: any) => a.targetPhysicalId !== data.physicalId
        );
        state.justificationData.canJustifyList = state.justificationData.canJustifyList.filter(
          (a: any) => a.targetPhysicalId !== data.physicalId
        );

        await emitTrustedVariant(io, data.roomId, 'day:justification-started', state.justificationData, publicJustification(state.justificationData));
      }

      // ═══ حفظ الحالة ═══
      await setGameState(data.roomId, state);

      // بث الإقصاء للجميع — مع المرحلة الحالية + عداد الفريقين
      const teamCounts = publicTeamCounts(state);

      // 🔒 الدورُ في الحمولة: للموجّه والشاشة وحدهما — الهواتفُ تعرف الخروجَ من الروستر، والدورَ مع الكرت
      await emitTrustedOnly(io, data.roomId, 'admin:player-eliminated', {
        physicalId: data.physicalId,
        playerName: player.name,
        role: player.role,
        currentPhase: state.phase,   // ← الفرونت يبقى في نفس المرحلة
        teamCounts,                  // ← تحديث عداد الفريقين
      });

      // ═══ فحص شرط الفوز (فقط بعد اعتماد الأدوار) ═══
      const phase = state.phase;
      const rolesAssigned = phase !== Phase.LOBBY && phase !== Phase.ROLE_GENERATION && phase !== Phase.ROLE_BINDING;
      let winResult: WinResult;
      if (rolesAssigned && state.config.useDynamicEngine) {
        const dynResult = await checkWinConditionDynamic(state);
        winResult = dynResult.mainWinner === 'MAFIA' ? WinResult.MAFIA_WIN
                  : dynResult.mainWinner === 'CITIZEN' ? WinResult.CITIZEN_WIN
                  : dynResult.mainWinner === 'ASSASSIN' ? WinResult.ASSASSIN_WIN
                  : WinResult.GAME_CONTINUES;
      } else {
        winResult = rolesAssigned ? checkWinCondition(state) : WinResult.GAME_CONTINUES;
      }
      if (winResult !== WinResult.GAME_CONTINUES) {
        const winner = winResult === WinResult.MAFIA_WIN ? 'MAFIA' : winResult === WinResult.ASSASSIN_WIN ? 'ASSASSIN' : 'CITIZEN';
        state.winner = winner;
        await setGameState(data.roomId, state);
        await setPhase(data.roomId, Phase.GAME_OVER);
        clearGameTimer(data.roomId);
        clearRevealGrace(data.roomId);
        const gameOverData: any = { winner, matchId: state.matchId, players: state.players };
        // 🧩 نتائج المحايدين (إذا المحرك الديناميكي مفعّل)
        if (state.config.useDynamicEngine) {
          try {
            const dynGameOver = await checkWinConditionDynamic(state);
            gameOverData.neutralResults = dynGameOver.neutralResults || [];
          } catch { /* fallback */ }
        }
        // 🌙 بدءُ مباراةٍ وانتهاؤها لحظتان يُنتظران — تُرسلان فوراً بلا كبح.
        void notifyPulseForRoom(io, data.roomId, state, true);
        await emitGameOver(io, data.roomId, gameOverData);
        // حفظ نتيجة المباراة في PostgreSQL
        await finalizeMatch(state);
        // الغرفة تبقى مفتوحة — الليدر يقرر متى يغلقها أو يبدأ لعبة جديدة
        console.log(`✅ Match finalized via admin-eliminate for room ${data.roomId} — Room stays OPEN`);
      }

      console.log(`⚠️ Admin eliminated player #${data.physicalId} (${player.name})`);
      callback({ success: true, role: player.role });
    } catch (err: any) {
      callback({ success: false, error: err.message });
    }
  });

  // ── كشف دور اللاعب المُقصى على الـ Display ──
  socket.on('admin:reveal-eliminated', async (data: {
    roomId: string;
    physicalId: number;
    playerName: string;
    role: string;
  }, callback?: (res: { success: boolean; error?: string }) => void) => {
    if (socket.data.role !== 'leader') return callback?.({ success: false, error: 'Only leader' });
    // 🔴 الكشفُ كان بثّاً عابراً لا أثر له في الحالة — فلا شيء يعرف لاحقاً أنّ
    //    الدور صار علنيّاً. وهو بالضبط الشرط الذي يمنع إعادة المُقصى بالعقوبات
    //    (`leader:restore-penalized`): بعد أن يراه الجميع، إعادتُه تفسد اللعبة.
    //    والآن هو أيضاً ما يرفع حجبَ الدور والعدّاد عن الهواتف — مع قلب الكرت لا قبله.
    let teamCounts: any;
    try {
      const st = await getGameState(data.roomId);
      const pl = st?.players.find(p => p.physicalId === data.physicalId);
      if (st && pl) {
        if (!pl.cardRevealed) pl.cardRevealed = true;
        teamCounts = publicTeamCounts(st);
        if (pl.isAlive === false) addPhoneHold(st, { id: `card:${data.physicalId}:${Date.now()}`, seats: [data.physicalId], fallbackMs: HOLD_MS.card });
        await setGameState(data.roomId, st);
      }
    } catch { /* الكشفُ يصل الشاشة على أيّ حال — تسجيلُه أثرٌ لا شرطُ نجاح */ }
    // 🔒 الدورُ في الحمولة: للموجّه والشاشة — الهواتف تعرفه من الروستر بعد قلب الكرت
    await emitTrustedOnly(io, data.roomId, 'admin:show-reveal', {
      physicalId: data.physicalId,
      playerName: data.playerName,
      role: data.role,
      teamCounts,
      revealSeats: [data.physicalId],
    });
    await armPhoneHolds(io, data.roomId);
    callback?.({ success: true });
  });

  // ── إخفاء كشف الدور عن الـ Display ──
  socket.on('admin:dismiss-reveal', (data: { roomId: string }, callback?: (res: { success: boolean; error?: string }) => void) => {
    if (socket.data.role !== 'leader') return callback?.({ success: false, error: 'Only leader' });
    io.to(data.roomId).emit('admin:hide-reveal');
    callback?.({ success: true });
  });
}

// ══════════════════════════════════════════════════════
// 🎩 مساعدو العمدة (على مستوى الوحدة)
// ══════════════════════════════════════════════════════

// إثراء لقطة نافذة العمدة بأسماء اللاعبين (للواجهات)
function sanitizeWindowForLeader(state: any, window: { winner: any; top2: any[]; topVotes: number }) {
  const nameOf = (pid: number | undefined) =>
    state.players.find((p: any) => p.physicalId === pid)?.name || '';
  const describe = (c: any) => ({
    type: c.type,
    targetPhysicalId: c.targetPhysicalId ?? null,
    targetName: nameOf(c.targetPhysicalId),
    initiatorPhysicalId: c.initiatorPhysicalId ?? null,
    initiatorName: c.initiatorPhysicalId ? nameOf(c.initiatorPhysicalId) : null,
    votes: c.votes,
  });
  return {
    winner: describe(window.winner),
    top2: window.top2.map(describe),
    topVotes: window.topVotes,
  };
}

// 🜂 نافذةُ لعنة الرماد — **للموجّه وحده**، لا لشاشة العرض ولا للاعبين (قرارُ المالك).
// شاشةُ العرض في وسط الطاولة يراها الجميع، فإرسالُها إليها إفشاءٌ لهويّة المصوّتين
// ولوجود العنقاء معاً. والموجّهُ يقرأ الخيارات على جهازه ويسمعها من العنقاء همساً.
async function emitAshCurseWindow(io: Server, roomId: string, state: any) {
  if (!state?.pendingAshCurse) return;
  const sockets = await io.in(roomId).fetchSockets();
  for (const s of sockets) {
    if (s.data.role === 'leader') s.emit('day:ash-curse-window', state.pendingAshCurse);
  }
  console.log(`🜂 ash-curse window sent to leader(s) — room ${roomId}`);
}

// بثّ نافذة العمدة سرّيّاً: الليدر/العرض لا يكشفان شيئاً، وهاتف العمدة وحده من اللاعبين
// (بثّها للغرفة كلّها كان سيفضح وجود عمدةٍ في اللعبة قبل قراره).
/** 🔒 إغلاقُ نافذة العمدة للموثوقين وهاتف العمدة وحدهم — لا تُكشف لبقيّة الهواتف. */
async function emitMayorWindowClosed(io: Server, roomId: string, mayorPhysicalId: number): Promise<void> {
  const sockets = await io.in(roomId).fetchSockets();
  for (const s of sockets) {
    const trusted = s.data.role === 'leader' || s.data.role === 'display';
    const isMayor = s.data.role === 'player' && s.data.physicalId === mayorPhysicalId;
    if (trusted || isMayor) s.emit('day:mayor-window-closed', {});
  }
}

async function emitMayorWindow(io: Server, roomId: string, state: any, window: any) {
  const payload = {
    ...sanitizeWindowForLeader(state, window),
    mayorPhysicalId: state.mayorState.mayorPhysicalId,
    voteWeight: state.config?.mayorVoteWeight ?? 2, // 🎩 وزن الليدر المعتمَد — لنصوص الواجهات
    timeoutSeconds: 30, // إرشاديّ لواجهة هاتف العمدة — لا مؤقّت خادميّاً (الليدر خطّ الرجعة)
  };
  const sockets = await io.in(roomId).fetchSockets();
  for (const s of sockets) {
    const isTrusted = s.data.role === 'leader' || s.data.role === 'display';
    const isMayorSelf = s.data.role === 'player' && s.data.physicalId === state.mayorState.mayorPhysicalId;
    if (isTrusted) s.emit('day:mayor-window', payload);
    else if (isMayorSelf) s.emit('day:mayor-window', { ...payload, forMayor: true });
  }
}

// 🎬 بيانُ مشهد الإقصاء لشاشة القاعة (2026-09-13): أعدادٌ وأنواعٌ فقط، بلا أرقامٍ ولا أدوار —
//    كي تُحمّي الشاشةُ الحشدَ والحركات قبل أن يضغط الموجّه «كشف الأدوار».
async function emitExecutionManifest(io: Server, roomId: string, state: any, count: number, causes: { by: string }[]) {
  const secondary = state?.pendingBomb ? 'BOMB' : state?.pendingAshCurse ? 'ASH'
    : causes.some(c => c.by === 'DEAL_BACKFIRE' || c.by === 'TWIN_SUICIDE') ? 'INLINE' : 'NONE';
  await emitTrustedOnly(io, roomId, 'display:execution-manifest', { count, secondary });
}

// تنفيذ الإقصاء فعليّاً (المسار الأصليّ حرفيّاً) — يُستدعى من execute-elimination
// ومن day:mayor-decision(PASS) حتى لا يتكرّر المنطق.
// ── 🎩 نافذة العمدة ثمّ الإعدام — ذيلُ «تنفيذ الإقصاء»، ويُستدعى أيضاً بعد تمرير الكفالة ──
// نفرز النتيجة بلا تنفيذ؛ إن تأهّل العمدة تُفتح نافذة سرّية (ليدر + هاتف العمدة)
// ولا يُستدعى resolveVoting إلا بعد قراره — فلا حاجة لأيّ تراجعٍ عن مهرج/قنبلة/توأمين.
async function mayorThenEliminate(io: Server, roomId: string, skipMayor: boolean): Promise<any> {
  if (!skipMayor) {
    const stateNow = await getGameState(roomId);
    // 🎩 نافذةٌ مفتوحةٌ أصلاً (ضغطةٌ ثانية على «تنفيذ الإقصاء»): تُعاد إرسالُها كما هي — لا
    //    لقطةَ جديدة تُبدّل ما يراه العمدةُ على هاتفه أثناء تفكيره.
    if (stateNow?.mayorState?.window && !stateNow.mayorState.vetoUsed) {
      const openWin = stateNow.mayorState.window;
      await emitMayorWindow(io, roomId, stateNow, openWin);
      return { success: true, mayorWindow: true, resent: true, window: sanitizeWindowForLeader(stateNow, openWin) };
    }
    if (stateNow && isMayorEligible(stateNow)) {
      const sort = await getVoteResult(roomId);
      if (sort.type === 'SINGLE_WINNER' && sort.topVotes > 0) {
        const window = openMayorWindow(stateNow, sort.topCandidates[0], sort.topVotes);
        await setGameState(roomId, stateNow);
        await emitMayorWindow(io, roomId, stateNow, window);
        // مزامنة الحالة (الليدر يرى النافذة بعد إعادة الاتصال؛ نسخ اللاعبين تُجرَّد منها)
        await emitStateSanitized(io, roomId, 'game:state-sync', stateNow);
        console.log(`🎩 Mayor window opened in room ${roomId} — would-be: ${JSON.stringify(window.winner)}`);
        return { success: true, mayorWindow: true, window: sanitizeWindowForLeader(stateNow, window) };
      }
    }
  }
  // ── الخطوة 3: تنفيذ الإقصاء فعلياً ──
  const result = await performElimination(io, roomId);
  return { success: true, result };
}

// ── 🤝 نافذة الكفالة للموجّه وحده (ب٥) — لا للشاشة ولا للهواتف: الكفيل يقف في القاعة ──
async function emitKafalaWindow(io: Server, roomId: string, window: any): Promise<void> {
  for (const s of await io.in(roomId).fetchSockets()) if (s.data?.role === 'leader') s.emit('day:kafala-window', window);
}
async function emitKafalaWindowClosed(io: Server, roomId: string): Promise<void> {
  for (const s of await io.in(roomId).fetchSockets()) if (s.data?.role === 'leader') s.emit('day:kafala-window-closed', {});
}

/** 🤝 نتيجةُ كفالة هذه الجولة للحمولة الموثوقة (null بلا كفيل) */
function kafalaOf(state: any): any {
  const r = state?.guarantorState?.result;
  if (!r || r.round !== (state.round || 1) || r.outcome !== 'FAILED') return null;
  return { guarantorPhysicalId: state.guarantorState.guarantorPhysicalId, targetPhysicalId: r.targetPhysicalId, viaDeal: !!r.viaDeal, outcome: 'FAILED' };
}

async function performElimination(io: Server, roomId: string) {
  const result = await resolveVoting(roomId);

  if (result.type === 'TIE') {
    await setPhase(roomId, Phase.DAY_TIEBREAKER);
    io.to(roomId).emit('game:phase-changed', { phase: Phase.DAY_TIEBREAKER });
    const tieState = await getGameState(roomId);
    if (tieState && stampVoteOutcome(tieState, { type: 'TIE' })) { await setGameState(roomId, tieState); emitVoteHistory(io, roomId, tieState); }   // 🗳️
    io.to(roomId).emit('day:tie', {
      tiedCandidates: result.tiedCandidates,
      // 🗳️ المستوى ٣ (بمفتاح): اقتراح إقصاء خاسر النبض — الليدر يقرّر
      pulseSuggestion: tieState ? pulseTieSuggestion(tieState, result.tiedCandidates || []) : null,
    });
  } else {
    // حفظ نتيجة الإقصاء + تغيير المرحلة
    const stateAfter = await getGameState(roomId);
    if (stateAfter) {
      stateAfter.pendingResolution = {
        eliminated: result.eliminated,
        revealedRoles: result.revealedRoles,
        causes: result.causes,
        deal: result.deal || null,
        winResult: result.winResult,
        type: result.type,
        neutralWin: result.neutralWin || null,
        cup: result.cup || null,   // ☕ يُعلن بعد قلب الكرت
        kafala: kafalaOf(stateAfter), // 🤝 كفالةٌ فشلت: الكفيل مات معه — يُعلن بعد قلب الكرت
      } as any;
      stateAfter.eliminationRevealed = false;
      stateAfter.heldBombResult = null;
      stateAfter.phase = Phase.DAY_ELIMINATION;
      await setGameState(roomId, stateAfter);
    }
    await setPhase(roomId, Phase.DAY_ELIMINATION);
    // ⚠️ مهم: إرسال state مع phase-changed لمنع REST fallback من مسح pendingBomb
    await emitPhaseChangedSanitized(io, roomId, { phase: Phase.DAY_ELIMINATION, state: stateAfter });
    await emitEliminationPending(io, roomId, {
      eliminated: result.eliminated,
      revealedRoles: result.revealedRoles,
      causes: result.causes,
      deal: result.deal || null,
      winResult: result.winResult,
      type: result.type,
      pendingBomb: stateAfter?.pendingBomb || null,
      neutralWin: result.neutralWin || null,
      cup: result.cup || null,
      kafala: kafalaOf(stateAfter),
    });
    await emitExecutionManifest(io, roomId, stateAfter, result.eliminated.length, result.causes);
    console.log(`📦 elimination-pending sent — pendingBomb: ${JSON.stringify(stateAfter?.pendingBomb || null)}${result.neutralWin?.won ? ' — 🤡 JESTER WIN!' : ''}`);
    // 🜂 لا نافذةَ رمادٍ هنا: تُفتح بعد الكشف (day:trigger-reveal)
    console.log(`📦 eliminated: ${result.eliminated}, revealedRoles: ${JSON.stringify(result.revealedRoles)}`);
    console.log(`📦 bombEnabled config: ${stateAfter?.config?.bombEnabled}`);

    // ⏳ إن حُسم فائز (ولا قنبلة معلّقة) نبدأ مهلة 3 دقائق: إن لم يكشف الليدر الأدوار
    // ويُنهِ اللعبة خلالها، تُنهى تلقائياً بالفائز المحسوم + إشعار للاعبين (منع بقائها عالقة).
    const decidedWinner = result.neutralWin?.won || result.winResult !== WinResult.GAME_CONTINUES;
    if (decidedWinner && !stateAfter?.pendingBomb) {
      scheduleRevealGrace(io, roomId);
    } else {
      clearRevealGrace(roomId);
    }
  }

  return result;
}
