# Venue alerts — stage 2: min-charge reminder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Venue staff send an in-app «حدّ الطلب» reminder, from the console, to one player, a chosen group, or everyone in a live room who still owes the min-charge top-up. The player sees a quiet popup when the game allows it. The cashier sees whether the player saw it. The invoice says when the player saw it.

**Architecture:** A new table `venue_alerts` holds one row per reminder sent. A service computes the targets from `nightLedger` (owing = open row with `minTopup > 0`, not full comp), sends them (insert + socket `venue:alert` to `player:<id>`), and serves the pending reminder to the player. Copy is built server-side by pure functions, so the Flutter app (stage 4) reuses it. The web player shows the popup from one layer in `app/player/layout.tsx`. The layer reads the game phase that `PlayerFlow` writes to `document.body.dataset.gamePhase`.

**Tech Stack:** Node/TS (Express, drizzle `sql`, socket.io), Next.js player PWA + venue console, Postgres.

**Spec:** Claude Doc https://claude.ai/artifact/EMonYzQ8HpfdCBhJa9jxTp (sections «متى يظهر التنبيه», «شاشة الكونسول», «سطر التذكير», calls 1–6). Simulator https://claude.ai/artifact/ENp1zycms5MwQeXrxb6DGD (`sim-logic.js` copy and statuses).

## Global Constraints

- Ships behind the switch `venue_min_reminder` (row in `wa_runtime_flags`, `{enabled}`), **off**. When off, nothing reaches players and the console shows no reminder block. A test location (`locations.is_test_location`) is always on.
- Player copy is Jordanian dialect, as approved. The tone lives in the words, never labelled.
- Maximum **2** reminders per player per night. A third is refused by the server.
- Only players seated in a **live room** right now (same rule as `/room-attendance`) are targets.
- Players who are waived, covered by a personal minimum, full comp, or not owing are not targets.
- Permission to send: `orders.receive`.
- The popup waits in these phases: `ROLE_GENERATION`, `ROLE_BINDING`, `NIGHT`, `DAY_VOTING`, `DAY_JUSTIFICATION`, `DAY_TIEBREAKER`, `ELIMINATION_PENDING`. It also waits while the menu (`body.fnb-open`) or a modal (`body.modal-open`) is open. No sound, no vibration.
- The invoice line «وصلك تذكير بحدّ الطلب الساعة HH:MM» appears only when the player still owes a top-up and the reminder was **shown** on their screen. The time is the time it was shown (Asia/Amman).
- If the player orders enough before seeing it, the reminder cancels itself.

## Review Focus

- Player with the app closed at send time: the popup appears on next open, with «وصلتك الساعة … وإنت برّا التطبيق».
- Player who orders while the reminder waits: the reminder is cancelled and never shows.
- Partial order: the popup names only what remains («كمّل بـ1.00 أو أكثر»).
- A third send to the same player: refused, the console shows «أُرسل مرّتين».
- Switch off on a real venue: the player endpoint returns nothing; the console endpoint says `enabled:false`.

---

### Task 1: copy and status texts (pure, DB-free)

**Files:**
- Create: `backend/src/services/venue-alerts-copy.ts`
- Test: `backend/src/scripts/test-reminder-copy.ts`

**Interfaces — Produces:**
- `reminderCopy(p: { venue: string; minimum: number; ordered: number; remaining: number; sentAt: Date; liveAtSend: boolean }): { title: string; body: string; rule: string; back: string | null; help: string; go: string; ok: string }`
- `consoleStatus(r: { sentAt: Date; shownAt: Date | null; ackAt: Date | null; liveAtSend: boolean } | null, ordered: number): string`
- `cashierProof(r: { sentAt: Date; shownAt: Date | null; ackAt: Date | null } | null): string`
- `reminderLine(shownAt: Date): string` → `وصلك تذكير بحدّ الطلب الساعة HH:MM`
- `stripText(minimum: number, ordered: number, remaining: number): string`

Copy (minimum 2, venue «The Hub»):
- title: 2 → «الدينارين محسوبين… خلّيهم بإشي بتحبّه»; 1 → «الدينار محسوب… خلّيه بإشي بتحبّه»; whole 3–10 → «الـ{n} دنانير محسوبين… خلّيهم بإشي بتحبّه»; else «الـ{2dp} دينار محسوبين… خلّيهم بإشي بتحبّه».
- body, nothing ordered: «بـ {venue} في حدّ أدنى للطلب {min} دينار للشخص، وإنت لسّا ما طلبت إشي.»; some: «… وطلباتك لحدّ هسّا {x}.»
- rule, nothing ordered: «اطلب بـ{y} أو أكثر وما بينضاف عليك ولا قرش. وإذا ما طلبت بتنضاف {y} على فاتورتك.»; some: «كمّل بـ{y} أو أكثر وما بينضاف عليك ولا قرش. وإذا لا، بتنضاف {y} على فاتورتك.»
- back (only when `!liveAtSend`): «وصلتك الساعة {t} وإنت برّا التطبيق»
- help «مش عارف كيف تطلب؟ الموجّه بساعدك.», go «شوف المنيو», ok «تمام».
- console: none → «ما طلب شي» / «طلب بـ{x} فقط»; ack → «قرأه {t} · …»; shown → «ظاهر على شاشته منذ {t}»; sent & !live → «أُرسل {t} · التطبيق مغلق»; sent & live → «أُرسل {t} · لم يظهر بعد».
- cashier: null → «لم يُرسل له تذكير بعد»; ack → «ذُكّر {t} · قرأه {t}»; shown → «ذُكّر {t} · ظهر {t}، لم يضغط بعد»; else «ذُكّر {t} · لم يره بعد، اشرح له بنفسك».
- strip: remaining > 0 → «حدّ الطلب الليلة {min} · طلبت {x}»; else «غطّيت حدّ الطلب الليلة».
- `{min}`: whole numbers without decimals, else 2dp; `{x}` `{y}` 2dp; `{t}` HH:MM Asia/Amman.

- [ ] Step 1: write `test-reminder-copy.ts` with one assertion per text above; run it — expect failure (module missing).
- [ ] Step 2: implement; run → all pass. Commit.

### Task 2: table, service, endpoints, auto-cancel

**Files:**
- Modify: `backend/src/index.ts` (migration next to `invoice_wa_jobs`):
  `venue_alerts(id serial pk, location_id int not null, activity_id int not null, player_id int not null, kind varchar(16) not null default 'min_reminder', remaining numeric(10,2), sent_at timestamptz not null default now(), sent_by int, live_at_send boolean not null default false, shown_at timestamptz, ack_at timestamptz, ack_action varchar(8), cancelled_at timestamptz, cancel_reason text)` + index `(activity_id, player_id)`.
- Create: `backend/src/services/venue-alerts.service.ts`
- Create: `backend/src/routes/venue-alerts.routes.ts` (switch: `GET /admin`, `PUT /` admin), mount at `/api/venue-alerts` in `index.ts`.
- Modify: `backend/src/routes/fnb.routes.ts`:
  - venue: `GET /min-reminders`, `POST /min-reminders` `{activityId, playerIds}` (`orders.receive`);
  - player: `GET /alerts/pending`, `POST /alerts/:id/shown`, `POST /alerts/:id/ack` `{action:'menu'|'ok'}`, `GET /min-status`;
  - after a player order succeeds: `cancelSatisfied(...)`, fire-and-forget.
- Test: `backend/src/scripts/e2e-min-reminder.ts` (server, location #3).

**Interfaces — Produces (service):**
- `reminderActiveFor(locId: number): Promise<boolean>` (test location → true; else switch, cached 15 s); `setReminderFlag(enabled, by)`; `reminderFlag()`.
- `reminderBoard(db, locId): Promise<{ enabled: boolean; rooms: { activityId: number; activityName: string; minimum: number; targets: Target[]; excluded: { seat: number; name: string; why: string }[] }[] }>`
  - `Target = { playerId; seat; name; ordered; remaining; sends: number; canSend: boolean; status: string; last: AlertRow | null }`
- `sendReminders(db, io, { locId, activityId, staffId, playerIds }): Promise<{ sent: number[]; skipped: { playerId: number; reason: string }[] }>` — re-checks each id against the board; `sends >= 2` → skipped «أُرسل مرّتين»; not a target → skipped «ما عليه تكملة». Each insert records `live_at_send` = the player has a connected socket in `player:<id>`. Emits `venue:alert {id}` to the player and `fnb:min-reminder` to `location:<locId>`.
- `pendingForPlayer(db, playerId): Promise<null | { id; sentAt; copy: ReturnType<typeof reminderCopy> }>` — the latest row with `ack_at`/`cancelled_at` null, sent in the last 8 h, with the switch active for its location. It recomputes `buildInvoiceData`: `minTopup <= 0` → cancels the row (`cancel_reason 'طلب'`) and returns null.
- `markShown(db, playerId, id)` (first time only), `markAck(db, playerId, id, action)`. Both emit `fnb:min-reminder` to the location.
- `cancelSatisfied(db, io, activityId, playerId)`.
- `shownReminderOf(db, activityId, playerId): Promise<Date | null>`; `remindersOfNight(db, activityId): Promise<Map<playerId, AlertRow>>` (latest row per player).

e2e scenario (min 2.00, live session, three seated players who played, one ordered 2.00):
1. Board lists the two owing players; the third is in `excluded` with «طلب».
2. Send to both → `sent` has 2; player pending returns copy with «ما طلبت إشي».
3. Send again → 2; third send → skipped «أُرسل مرّتين».
4. Player B orders 1.00 → pending for B becomes null, and its row is cancelled.
5. Player A: shown → board status «ظاهر على شاشته منذ …»; ack → «قرأه …».
6. Switch: on a non-test location with the switch off, `reminderActiveFor` is false (checked against location 21 without sending).

- [ ] Step 1: write `e2e-min-reminder.ts`; run in the container — expect 404/failures.
- [ ] Step 2: implement; type-check; commit; run on server after deploy (Task 6).

### Task 3: invoice line and cashier proof

**Files:**
- Modify: `fnb-invoice.service.ts` (`InvoiceData.reminderShownAt?: Date | null`, set in the open branch only when `minTopupFinal > 0`).
- Modify: `invoice-wa.service.ts` `openCaption` (adds `reminderLine` when `reminderShownAt && minTopup > 0`).
- Modify: `fnb-invoice-template.ts` (same line under the sums, as a muted note).
- Modify: `fnb-ledger.service.ts` (`LedgerRow.reminderProof?: string | null` for open rows with `minTopup > 0` while the feature is active at that location).
- Tests: `test-wa-captions.ts` (+2 cases); e2e-min-reminder steps 7–8 (candidates row proof; WA/printed line present after shown).

- [ ] Steps: test first, implement, commit.

### Task 4: console

**Files:**
- Modify: `frontend/src/app/venue/orders/page.tsx` — inside «في الغرفة», a «حدّ الطلب» block when `enabled`:
  - owing players as selectable tiles (seat, name, «طلب بـX · باقي Y», status, «أُرسل n من 2»);
  - seat search, «الكلّ (N)», «أرسل التذكير لـN» and «لا يصلهم: …»;
  - refresh on `fnb:min-reminder`.
- Modify: `frontend/src/app/venue/invoices/page.tsx` — the proof line under an owing row.
- Modify: `frontend/src/app/admin/system-switches/page.tsx` — the «تذكير حدّ الطلب» switch.
- [ ] `npx tsc --noEmit` clean; commit.

### Task 5: player web

**Files:**
- Create: `frontend/src/components/VenueAlertLayer.tsx`. It polls every 20 s, on `visibilitychange` and on socket `venue:alert`. Each second it checks the hold rule. It shows the popup, posts `shown` once, and posts `ack` on either button. «شوف المنيو» dispatches `mafia:open-menu`; if nothing handles it, it goes to `/player/order`.
- Modify: `frontend/src/app/player/layout.tsx` (mount the layer for signed-in players).
- Modify: `frontend/src/components/PlayerFlow.tsx`:
  - write `document.body.dataset.gamePhase`;
  - handle `mafia:open-menu` by opening the in-game order sheet when `fnbReady`.
- Modify: `frontend/src/components/OrderPanel.tsx` (strip from `GET /api/fnb/min-status` when active).
- [ ] `npx tsc --noEmit` clean; commit.

### Task 6: deploy and verify

- [ ] Push master, `./deploy.sh`, then run in the container:
  - `test-reminder-copy`;
  - `e2e-min-reminder`;
  - `e2e-fnb` (206);
  - `e2e-invoice-wa` (81);
  - `test-wa-captions`.
- [ ] Confirm the switch is off: `SELECT value FROM wa_runtime_flags WHERE key='venue_min_reminder'` → none or `enabled:false`.
