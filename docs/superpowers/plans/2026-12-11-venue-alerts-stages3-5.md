# Venue alerts stages 3–5 (flash sale · mobile app · launch) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use `- [ ]`.

**Goal:** finish the approved build plan (Claude Doc EMonYzQ8HpfdCBhJa9jxTp): the flash sale on server/console/web, the reminder + flash in the Flutter app with a new Android build, and per-venue switches so the launch at The Hub is one tap.

**Architecture:** a `flash_offers` table and `flash-offers.service.ts` beside `venue-alerts.service.ts`. The offer price is applied in `POST /api/fnb/orders` only. The player's pending alert (`/api/fnb/alerts/pending`) returns either the min reminder (first) or the active flash offer, both through `venue_alerts` rows (`kind='flash'`, `offer_id`). Web and Flutter render the same server copy.

**Spec:** the Claude Doc above + simulator copy (artifact ENp1zycms5MwQeXrxb6DGD) + memory venue-alerts-design.

## Global Constraints
- Player copy in Jordanian dialect, from the simulator: label «عرض هسّا بـ {venue}», line «الليلة بس، لحدّ الساعة {HH:MM} · وحدة لكل لاعب», covers «وبتغطّي حدّ الطلب كامل», buttons «اطلبها بـ{p}» / «مش هسّا»; reminder tie «{n} هسّا بـ{p}، وبتغطّي حدّك كامل».
- Same hold rules as the reminder. An offer that ended before the player saw it never shows.
- One active offer per venue. Item from tonight's available menu (effective menu location), not a bundle. Price < menu price and ≥ the item's club share. Durations 15 / 30 / 60 minutes or «لنهاية الليلة» (next 05:00 Asia/Amman).
- One unit per player at the offer price; a second unit is normal price; a cancelled order gives the right back; the price is fixed at order time. Order item name gets « (عرض)»; club share unchanged (the difference is on the venue).
- «اطلبها» puts the item in the cart and opens it (options sheet first if it has options); sending is a second tap.
- Launch from the console needs `orders.manage`; the reminder needs `orders.receive`.
- Switch `venue_flash_sale` off; test location always on. Both switches gain a per-venue list (`{enabled, locations:[ids]}`) for the launch at The Hub.
- No review agents; all functional tests on the server; locally tsc + DB-free tsx + flutter analyze/test + Android build.

## Review Focus
1. Two quick orders racing for the same offer — at most a rare double use; accepted (ledger ruling).
2. Offer item ordered with options — offer price + option deltas.
3. Offer stopped while the popup is open — the order is priced normally; the menu stops showing the offer on next load.
4. Player owes the min and the offer covers it — the reminder shows the tie line, the flash popup shows «وبتغطّي…».
5. Old app versions — server pricing still applies (they see the normal price in the cart, the invoice shows the offer).

---

### Task 1: copy
- Modify `backend/src/services/venue-alerts-copy.ts`: `flashCopy({venue, itemName, basePrice, offerPrice, endsAt, covers})` → `{label, name, was, now, line, covers|null, go, no}`; `ReminderCopy.tie?: string|null` via `reminderCopy({..., tie})`; `nightEnd(now): Date` (next 05:00 Amman).
- Test: extend `scripts/test-reminder-copy.ts` (RED first).

### Task 2: server
- `index.ts` migration: `flash_offers`, `order_items.flash_offer_id`, `venue_alerts.offer_id` + unique `(offer_id, player_id) WHERE kind='flash'`.
- `services/venue-flags.ts`: `readVenueFlag(key)`, `setVenueFlag(key, {enabled?, locations?}, by)`, `venueFlagActiveFor(key, locId)` (test location → true); reminder switch moves onto it.
- `services/flash-offers.service.ts`: `flashActiveFor`, `activeOffer`, `offerBoard`, `launchOffer`, `stopOffer`, `offerUsedBy`, `applyOfferToLines`, `menuOffer`, `pendingFlash`.
- Routes: venue `GET/POST /flash`, `POST /flash/stop`; player `/menu` adds `offer`; `/orders` applies `applyOfferToLines`; `/alerts/pending` falls back to `pendingFlash`; `/api/venue-alerts` admin GET/PUT carry both switches + locations.
- Test: `scripts/e2e-flash-offer.ts` (launch rules, pricing 1 unit, cancel restores, stop, popup pending/ack, covers, tie line, per-venue switch).

### Task 3: console
- `venue/orders/page.tsx`: «عرض سريع» card (manage only): item search, price chips (نصّ السعر, 1.00, 1.50 when valid) + custom, duration chips, «أطلق العرض لكلّ من في الغرفة»; active card with both prices, «لحدّ HH:MM», «طُلب بالعرض: N», «أوقف العرض الآن». Refresh on `fnb:flash`.
- `admin/system-switches/page.tsx`: «العرض السريع» row; both rows get venue chips (per-venue on/off).

### Task 4: web player
- `VenueAlertLayer.tsx`: render `kind:'flash'`; «اطلبها» acks with `order` and dispatches `mafia:open-menu` `{detail:{offerItemId}}`; fallback `/player/order?offer=<itemId>`.
- `PlayerFlow.tsx`: pass the item id into the order sheet. `OrderPanel.tsx`: `offer` from `/menu` → badge + both prices on the item, «عرض −X» line in the cart; open the item from the intent.

### Task 5: deploy + verify on server.

### Task 6: Flutter
- `lib/features/venue_alerts/venue_alert_host.dart` (+ service): poll 20 s / resume / socket `venue:alert`; hold on `GameSessionController.instance.gamePhase` and an open order sheet; reminder + flash cards; «شوف المنيو»/«اطلبها» → `VenueAlertBridge` (GameScreen opens the sheet) else `Routes.order`.
- `order_screen.dart`: min strip from `/api/fnb/min-status`; offer price on the item + cart line; initial offer item.
- Mount in `app/app.dart` beside GuideHost, blocked by gates.
- Tests: `test/venue_alert_hold_test.dart` (hold rule pure function); `flutter analyze`; build APK 0.4.35, upload, `app_release.latest_android=0.4.35` (not forced).

### Task 7: launch readiness — switches stay off; report; the owner flips The Hub.
