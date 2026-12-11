# Venue alerts — Stage 1: paid top-up credit + WhatsApp invoice updates — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A min-charge top-up already paid tonight is deducted from the player's later orders the same night, and every money change re-sends the WhatsApp invoice showing what was paid and what is due now.

**Architecture:** One pure function `minCreditOf` decides the credit; `buildInvoiceData` (live invoice) and `nightLedger` (console ledger) both call it, the payment path freezes it in a new `order_invoices.min_credit` column, and revenue totals net it out of top-up. WhatsApp keeps its existing job queue; captions gain paid-before lines, and a helper re-queues an `open` job after any money change for a player who already received an invoice tonight.

**Tech Stack:** Node/TS (tsx), drizzle + Postgres, Next.js venue console, existing e2e scripts run inside the prod backend container on test location #3.

**Spec:** https://claude.ai/artifact/EMonYzQ8HpfdCBhJa9jxTp (sections «المال والفاتورة», «فواتير واتساب», «مراحل البناء» stage 1). Simulator: https://claude.ai/artifact/ENp1zycms5MwQeXrxb6DGD

## Global Constraints

- Credit applies only to top-up that was actually collected (`pay_method` not in `debt`, `loss`), only within the same activity, and never exceeds this invoice's venue value (orders + water − loyalty − venue discount). It never produces cash back.
- Service charge is unchanged by the credit (computed on consumption as today). Example that must hold: entry 3.00 + top-up 2.00 paid; then latte 3.25, service 0.26 (8%) → due now 1.51; night total 6.51.
- Paid invoices keep their frozen numbers: credit is written to `order_invoices.min_credit` at payment and read back from the snapshot.
- Full-comp players get credit 0.
- Goes live at every venue with min charge on, with no switch.
- Customer-facing copy is Jordanian Arabic; never label the tone.
- Testing: static checks + DB-free tsx tests locally; e2e only on the server (`ssh mafia-prod`, `docker compose exec -T -w /app backend npx tsx src/scripts/<file>`).

## Review Focus

- Top-up paid as «لم يدفع» (debt/loss) must not become credit → test in Task 1 (`collected` excludes it) and Task 5 e2e.
- A second payment after the credit was used must not credit again (prior `min_credit` subtracted) → Task 1 test + Task 5 e2e.
- Min charge waived or disabled after the top-up was collected → whole collected top-up becomes credit, capped by new orders → Task 1 test.
- Paid-invoice snapshot reprint must show the same credit line as when paid → Task 5 e2e (snapshot `minCredit`).
- WA re-send only for players who already got an invoice tonight (no surprise first messages on a cancel) → Task 4 e2e.

---

### Task 1: `minCreditOf` pure rule

**Files:**
- Modify: `backend/src/services/fnb-invoice.service.ts` (next to `venueDiscountOf`)
- Test: `backend/src/scripts/test-min-credit.ts` (DB-free, `npx tsx`)

**Interfaces:**
- Produces: `export function minCreditOf(collectedTopup: number, nightRequired: number, priorCredit: number, cap: number): number` — `round2(min(max(0, max(0, collectedTopup − nightRequired) − priorCredit), max(0, cap)))`.

- [ ] Step 1: test cases (asserts exact numbers): `(2, 0, 0, 3.25) → 2`; `(2, 0, 0, 1) → 1`; `(2, 0, 2, 5) → 0`; `(2, 0.5, 0, 5) → 1.5`; `(0, 0, 0, 5) → 0`; `(2, 3, 0, 5) → 0`; `(2, 0, 0, 0) → 0`; `(2, 0, 0, -1) → 0`.
- [ ] Step 2: run `cd backend && npx tsx src/scripts/test-min-credit.ts` → fails (not exported).
- [ ] Step 3: implement.
- [ ] Step 4: run → all pass.

### Task 2: credit in the invoice, payment snapshot and ledger

**Files:**
- Modify: `backend/src/schemas/fnb.schema.ts` (`orderInvoices`: `minCredit: decimal('min_credit', {precision:10, scale:2}).default('0')`)
- Modify: `backend/src/index.ts` (next to the `min_topup` ALTER: `ALTER TABLE order_invoices ADD COLUMN IF NOT EXISTS min_credit NUMERIC(10,2) DEFAULT 0`)
- Modify: `backend/src/services/fnb-invoice.service.ts` (`InvoiceData.minCredit: number`; snapshot branch reads it; open branch computes it; `grandTotal` subtracts it; `issueInvoiceNumber` writes it in both update and insert)
- Modify: `backend/src/services/fnb-pay.service.ts:113-121` (freeze `minCredit`)
- Modify: `backend/src/routes/fnb.routes.ts` (the three open-invoice refresh writes at ~1705/1751/1809 also write `minCredit`)
- Modify: `backend/src/services/fnb-ledger.service.ts` (`LedgerRow.minCredit`; paid rows from snapshot; open rows via `minCreditOf` with the same inputs; `openGrand` subtracts it; `paidByActivity` top-up becomes `SUM(i.min_topup - COALESCE(i.min_credit,0))`)

**Interfaces:**
- Consumes: `minCreditOf` (Task 1).
- Produces: `InvoiceData.minCredit` and `LedgerRow.minCredit` (number, ≥ 0), column `order_invoices.min_credit`.

Inputs in `buildInvoiceData`: `collectedTopup` = Σ `minTopup` of `priorPaid` whose `payMethod` ∉ {debt, loss}; `nightRequired` as computed today; `priorCredit` = Σ `minCredit` of `priorPaid`; `cap` = `ordersTotal + waterCharge − loyaltyDiscount − venueDiscount`. Same in the ledger with `paid`, `required`, `openTotal + waterOpen − loyalty − vdisc`.

- [ ] Step 1: implement the column, type, compute and writes.
- [ ] Step 2: `cd backend && npx tsc --noEmit` → clean.

### Task 3: credit line on paper, image and console

**Files:**
- Modify: `backend/src/services/fnb-invoice-template.ts:118-126` — after service: `if ((data.minCredit||0) > 0) sums.push({ label: 'ينخصم: تكملة حدّ الطلب المدفوعة', value: '−' + fmt(data.minCredit) })`
- Modify: `frontend/src/app/venue/invoices/page.tsx` (row type `minCredit?: number`; breakdown at ~103 adds `{ label: 'ينخصم: تكملة دفعها قبل', v: -r.minCredit }`, following how loyalty/discount negatives are shown)
- Modify: `frontend/src/app/venue/revenue/EventAccount.tsx:22,61` (type + part `خصم تكملة ${f2}`)

- [ ] Step 1: implement.
- [ ] Step 2: `npx tsc --noEmit` in backend and frontend → clean.

### Task 4: WhatsApp captions and re-send on every money change

**Files:**
- Modify: `backend/src/services/invoice-wa.service.ts`
- Modify: `backend/src/routes/fnb.routes.ts` (cancel in `PUT /orders/:id/status`, player `POST /orders/:id/cancel`, `waive-fee`, `waive-min`, `venue-discount`)
- Modify: `backend/src/scripts/e2e-invoice-wa.ts` (auto caption assertion at ~293)

**Interfaces:**
- Produces: `export async function scheduleUpdateIfSent(locId: number, activityId: number, playerId: number, staffId: number | null): Promise<number | null>` — queues `scheduleOpen(..., {staffId})` only if `invoice_wa_jobs` has a `sent` job of kind open/auto/bot/manual for that activity+player; else null.

Caption rules in `openCaption` (kind `open`):
- Paid lines (`paidBefore.map(paidLine)`) are shown whenever non-empty, then `المطلوب الآن {total} د.أ — ملفّك {file}`.
- Updated text becomes `حدّثنا ملفّك {file}.` (no «بعد طلبك الجديد»; the change may be a discount or a cancel).
- `d.minCredit > 0` adds `انخصم منه {credit} د.أ من تكملة حدّ الطلب اللي دفعتها قبل.`
- Auto (`kind === 'auto'`) top-up sentence becomes `فيها {topup} د.أ تكملة حدّ الطلب. اطلب من التطبيق بـ{topup} أو أكثر وبتنشال من فاتورتك.`

- [ ] Step 1: implement helper, captions and the five trigger call sites (fire-and-forget like the delivered trigger).
- [ ] Step 2: update e2e-invoice-wa auto assertion to `includes('تكملة حدّ الطلب') && includes('وبتنشال')`.
- [ ] Step 3: `npx tsc --noEmit` → clean.

### Task 5: e2e on the server, then commit and deploy

**Files:**
- Modify: `backend/src/scripts/e2e-fnb.ts` (new section `١٦ · خصم التكملة المدفوعة`, reusing section 9's room/match fixtures)

Scenario (location #3, min 2.00, service 8%, fee 3.00): player plays, no orders → pay 5.00 cash; orders latte 3.25 → open invoice `minCredit 2`, `grandTotal 1.51`; ledger open row same; pay → snapshot `minCredit 2`; orders again 2.00 → `minCredit 0`. Second player: top-up written off as debt → later order gets `minCredit 0`. Third: top-up paid, then waive-min, then order 1.00 → `minCredit 1`. WA: a cancel on a player with no sent invoice queues nothing; after a sent invoice, a venue discount queues one `open` job.

- [ ] Step 1: write section 16.
- [ ] Step 2: commit (`git add` only the touched files), push master, deploy (`ssh mafia-prod 'cd ~/mafia-prod && ./deploy.sh'`), verify the running container has `minCreditOf`.
- [ ] Step 3: run `test-min-credit.ts`, `e2e-fnb.ts`, `e2e-invoice-wa.ts` inside the container → all pass (e2e-fnb was 73 before).
- [ ] Step 4: on any failure, fix and redeploy, or roll back with the printed rollback tag.
