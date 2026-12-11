# Seat companions apart — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In automatic seating, companions (regulars, close pairs, new accounts created together) never sit adjacent and sit as far apart as possible. Each arrival is placed using a plan of the whole room: seated people, pins, and booked-but-not-arrived companions. The owner's exception pairs sit together.

**Architecture:** A pure module `game/seating/companions.ts` decides who is a companion of whom and scores a seat: adjacency cost, distance, and a look-ahead cost for expected bookers. `allocateSeatWithConstraints` and `reshuffleSeating` use it only when `context.companions` is set. With it unset, the old ordering is kept byte for byte. A DB service builds the index (cached per activity), the expected list, the previous seat, the audit log and the leader issue list. `room:auto-join` wires everything behind the per-venue switch `seat_companions`.

**Tech Stack:** Node/TS, drizzle `sql`, socket.io, Next.js leader + admin pages, Postgres.

**Spec:** `docs/superpowers/specs/2026-12-11-seat-companions-design.md` and artifact https://claude.ai/artifact/96qKrTRFoaq85deyTMNC9c (simulator = reference behaviour).

## Global Constraints

- Thresholds (`COMPANION_DEFAULTS`): regular = ≥9 appearances in the last 20 finished, in-person, non-test matches of the activity's city. Close pair = ≥4 together and ≥80% of the fewer-appearances player's matches. New together = both `lifetime_matches = 0` and accounts created ≤10 min apart.
- Hard: companions are never at circular distance 1. Two pinned people may touch. A together pair must be at distance 1.
- Order of seat choice when companions are on:
  1. other hard rules (gender, penalty neighbour)
  2. companion cost
  3. blocked pairs (hardFail/hardScore)
  4. look-ahead cost
  5. photo zone
  6. nearest companion distance, larger first
  7. soft total
  8. spread
- Expected bookers count only before the session's first match row exists. They are virtual and never reserved.
- Returning player: their last `session_players` seat tonight if it is free and has zero companion cost and no hard fail.
- Manual seat mode is untouched. Template pins stay first in every path.
- Switch: `wa_runtime_flags` key `seat_companions`, shaped `{enabled, locations[]}` via `venue-flags.ts`. Test locations are always on.
- No player names in code, tests, or committed docs (public repo). Tests use anonymous ids.
- Join must stay fast. Look-ahead uses 3 restarts and is skipped when there are no expected people.

## Review Focus

- Room nearly full and every free seat touches a companion: the player is still seated (least harm), `constraintViolation` is true, and the leader gets the warning.
- A player without an account (leader-added by phone) is never a regular and never throws.
- Index query fails (DB hiccup): join proceeds with the old behaviour (`companions` unset), never blocks entry.
- Spectator collision: re-allocated with the rules, not "highest free seat".
- Switch off: the old comparator is unchanged. Existing seating tests still pass.

---

### Task 1: Pure companion logic in the engine

**Files:**
- Create: `backend/src/game/seating/companions.ts`
- Modify: `backend/src/game/seating/types.ts` (EvaluationContext.companions), `backend/src/game/seating/engine.ts` (allocate + reshuffle ordering), `backend/src/game/seat-allocator.ts` (AllocateParams.companions passthrough)
- Test: `backend/src/scripts/test-seat-companions.ts`

**Interfaces (produces):**
- `COMPANION_DEFAULTS = { windowMatches: 20, regularMinApps: 9, closeMinTogether: 4, closeMinShare: 0.8, newWindowMin: 10 }`
- `type CompanionKind = 'REGULAR' | 'CLOSE' | 'NEW_TOGETHER'`
- `interface CompanionIndex { regulars: Set<string>; close: Set<string>; together: Set<string>; newAccounts: Map<string, number>; newWindowMin: number }`. Keys use `personKey`; pair sets use `pairKey`. `newAccounts` maps key → account createdAt ms.
- `companionKind(idx, a, b): CompanionKind | null` (null for together pairs)
- `isTogether(idx, a, b): boolean`
- `seatCompanionScore(idx, seat, player, occupied: Map<number, PlayerSeatData>, maxPlayers, pins: PinnedSeat[]): { cost: number; near: number; touching: Array<{ seat: number; kind: CompanionKind }> }`. Cost is +100 per touching companion (unless both are pinned at their seats) and +50 if a seated together-partner is not at distance 1.
- `lookAheadCost(idx, seat, player, occupied, expected: PlayerSeatData[], free: number[], maxPlayers, pins): number`. Places `expected` greedily (regulars first, 3 restarts) and returns the minimum summed cost.
- `companionTouches(idx, bySeat: Map<number, PlayerSeatData>, maxPlayers, pins): Array<{ a: number; b: number; kind: CompanionKind }>`
- `EvaluationContext.companions?: { index: CompanionIndex; expected?: PlayerSeatData[]; previousSeat?: number }`
- `AllocateParams.companions?` (same shape)

- [ ] **Step 1: Write the tests** in `test-seat-companions.ts`, using the check/section pattern of `test-pair-min-distance.ts` and seeded `Math.random`:
  1. `companionKind`: regulars → REGULAR; new accounts 8 min apart → NEW_TOGETHER; 12 min apart → null; together pair → null; `isTogether` true.
  2. Replay of the 12-10 night: 31 anonymous players, 36 seats, the real arrival order and appearance counts, pins at 9/13/33/34, group-of-7 blocked pairs with minDistance 3, expected = later arrivals before minute 20:47. `companionTouches` of the result is 0 and no `constraintViolation`.
  3. Pinned regulars at 33 and 34 touch: not counted. A non-pinned regular arriving is never placed at 32 or 35 while 33 is a virtual pinned occupant.
  4. Together pair: the second arrival sits at distance 1 from the first.
  5. Infeasible: 8 regulars, 10 seats → every one seated, `constraintViolation` true for the late ones, and touches are fewer than for random placement.
  6. `previousSeat` honoured when legal, ignored when it touches a companion.
  7. No `companions` in context: 200 random allocations give the same seats as a copy run with the old comparator (same seed).
  8. `reshuffleSeating` with companions, 16 regulars + 16 others in 36 seats → 0 touches.
  9. Timing: 36 seats, 18 seated, 15 expected → one allocation < 150 ms.
- [ ] **Step 2: Run** `npx tsx src/scripts/test-seat-companions.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `companions.ts`, the types field, and the engine.
  - `evaluateSeat` also returns `otherHardFail` (a priority ≤2 constraint other than NO_ADJACENT_PAIRS failed).
  - With `context.companions` set:
    - Check `previousSeat` right after the pin check.
    - Score each free seat with companion cost, look-ahead and near.
    - Sort by the Global Constraints order. Best = `scored[0]`. `constraintViolation` = its cost > 0 or hardFail.
  - `reshuffleSeating` uses the same per-seat order (without look-ahead). It places regulars first and chooses between attempts by total touches first.
  - Without `context.companions`, every comparator stays exactly as before.
- [ ] **Step 4: Run** the new test, `test-pair-min-distance.ts` and `test-seating-affinity.ts`. Expected: all new checks pass; old suites as before (the one known unrelated failure in affinity stays).
- [ ] **Step 5: Commit.**

### Task 2: DB service, audit table, switch

**Files:**
- Create: `backend/src/services/seat-companions.service.ts`
- Modify: `backend/src/config/db.ts` (create `seat_assignment_log`)

**Interfaces (produces):**
- `COMPANIONS_FLAG = 'seat_companions'`
- `companionsActiveFor(state): Promise<boolean>`: `venueFlagActiveFor(COMPANIONS_FLAG, state.locationId)`. Remote rooms → false.
- `loadCompanionIndex(activityId: number | null, people: Array<{ playerId: number | null }>): Promise<CompanionIndex>`
  - Regulars and close pairs come from one query over `match_players` of the last 20 matches in the activity's city (all in-person if no city), cached 10 min per city.
  - Together pairs come from `seat_pair_rules` where kind = 'together' and the rule is not expired (global, or this activity).
  - `newAccounts` comes from `players` where `id IN people` and `lifetime_matches = 0`.
  - Never throws; returns an empty index on error.
- `loadExpectedBookers(activityId, sessionId, presentKeys: Set<string>): Promise<PlayerSeatData[]>`
  - Returns [] when a `matches` row exists for the session.
  - Otherwise: bookings plus reservations (not deleted, not cancelled or waitlist), resolved to players by `player_id` or the last 9 phone digits, minus those present.
- `previousSeatFor(sessionId, playerId): Promise<number | undefined>`: latest `session_players` row.
- `logSeatAssignment(row: { activityId, sessionId, roomId, playerId, name, seat, path, touching, violations })`: fire-and-forget.
- `companionIssuesFor(state): Promise<Array<{ a: number; b: number; kind: CompanionKind; aName: string; bName: string }>>`

- [ ] Step 1: Add `CREATE TABLE IF NOT EXISTS seat_assignment_log (id serial pk, at timestamptz default now(), activity_id int, session_id int, room_id varchar(50), player_id int, name varchar(255), seat int, path varchar(20), touching int default 0, violations jsonb)` plus an index on `(session_id, at)` in `db.ts`, beside `seat_pair_rules`.
- [ ] Step 2: Implement the service.
- [ ] Step 3: `npx tsc --noEmit` clean. Commit.

### Task 3: Wire `room:auto-join`

**Files:** Modify `backend/src/sockets/lobby.socket.ts`.

- [ ] Step 1: After the constraints load:
  - `compOn = !manualSeatMode && await companionsActiveFor(state)`.
  - If on, force `engineEnabled` (same pattern as blocked pairs).
- [ ] Step 2: In the engine branch, when `compOn`:
  - `index = await loadCompanionIndex(activityId, [...enrichedPlayers, joiner])`
  - `expected = joinAsSpectator ? [] : await loadExpectedBookers(...)`
  - `previousSeat = await previousSeatFor(...)`
  - Pass `companions` to `allocateSeat`. Keep the object for the retry call and add it there too.
- [ ] Step 3: Spectator collision: replace the "highest free seat" loop with an `allocateSeat` call on the fresh occupancy, using the same params.
- [ ] Step 4: After a successful seat (player or spectator):
  - `logSeatAssignment` with path `pin | previous | join | spectator | retry | manual`.
  - When `compOn`, `emitTrustedOnly(io, roomId, 'leader:companion-issues', { issues })`.
- [ ] Step 5: Add `socket.on('room:companion-issues', { roomId })`: leader/staff only, returns `{ issues }`.
- [ ] Step 6: `tsc` clean. Commit.

### Task 4: Leader tools

**Files:** Modify `backend/src/sockets/lobby.socket.ts` (`room:move-seat`, `buildSeatingContextFor`, `room:reshuffle-seats`) and `frontend/src/app/leader/ArrivalsPanel.tsx`.

- [ ] `room:move-seat`: when `compOn`, compute the touches the move would create. If there are any and no `confirmHazard`, return `HAZARD_CONFIRM` with «سيصير «أ» و«ب» متلاصقَين (دائمان)…», joined with any existing hazard message. The existing SeatMove dialog handles the confirmation. After the move, log path `leader-move` and emit the issues.
- [ ] `buildSeatingContextFor`: when `compOn`, add `companions: { index }`. In reshuffle, the before/after counts add the companion touches. On apply, log path `reshuffle` and emit the issues.
- [ ] ArrivalsPanel:
  - Fetch with `room:companion-issues` on open and listen to `leader:companion-issues`.
  - Merge the pairs into `conflicts`.
  - Show a list «صاحبان متلاصقان: أ (٣) وب (٤) — دائمان» with the reshuffle button beside it.
- [ ] `tsc` (backend) and `next build` type check. Commit.

### Task 5: Owner page

**Files:**
- Modify: `backend/src/routes/seating.routes.ts`
- Create: `frontend/src/app/admin/players/components/SeatCompanions.tsx`
- Modify: `frontend/src/app/admin/players/components/SeatingRules.tsx` (render it at the top)

- [ ] Routes (`leaderOrAbove`; writes `managerOrAbove` if present, else `leaderOrAbove`):
  - `GET /api/seating/companions` → `{ flag, regulars: [{ playerId, name, apps }], together: [{ id, aId, bId, aName, bName }] }`
  - `POST /api/seating/together { aPlayerId, bPlayerId }`: upsert into `seat_pair_rules` with kind 'together', scope global, keys p<id>.
  - `DELETE /api/seating/together/:id`
- [ ] Component sections:
  - «دائمو آخر ٢٠ مباراة»: names with counts, read-only.
  - «لا يُفصلان»: pairs with delete, and add via two player pickers from the `players` prop.
  - A status line for the switch.
- [ ] Type checks. Commit.

### Task 6: Measure, deploy, data

**Files:** Create `backend/src/scripts/measure-seat-companions.ts` (read-only). It prints, per match of the last N, the regulars present and the touches.

- [ ] Run the tests locally (tsx, DB-free) and `tsc`.
- [ ] Push master. On the server: `./deploy.sh`, then run `test-seat-companions.ts`, `test-pair-min-distance.ts` and `test-seat-locks.ts` inside the container from `/app` with relative paths.
- [ ] Insert the together rule for 668/669 (`kind='together'`, scope global, keys p668/p669).
- [ ] Run the measurement script against prod (read-only) for the baseline.
- [ ] The switch stays off. The owner decides when The Hub goes on.
