# Product analysis — flat initial payment, booking retainers, floating holidays

**Workstream:** Product gaps (separate from Oehme CRM calendar repair & email From)  
**Date:** 2026-12-11  
**Status:** Implementation in progress (2026-12-11) — Slice A/B/C code + migrations local; Sandbox/Prod migration apply not yet authorized

---

## A. Flat $ vs % for default initial payment

### Today
- Booking prefs store **`defaultDepositPercent` only** (0–100).
- UI: “Default initial payment” + `%`.
- Runtime: `depositFromVenuePercent(packageTotal, prefs)` → dollars at booking time.
- No `defaultDepositAmount` / mode switch.

### Gap
Venues like Oehme want a **fixed $1,000** default regardless of package total.

### What to build (scoped)
1. **Prefs model**  
   - `initialPaymentMode: "percent" | "fixed"`  
   - Keep `defaultDepositPercent`  
   - Add `defaultDepositAmount: number | null` (dollars, ≥ 0)  
2. **Settings UI** — mode toggle; show `%` or `$` field.  
3. **Call sites** that today call `depositFromVenuePercent` (package select, proposal, schedule defaults) — resolve via one helper, e.g. `defaultInitialPaymentDollars(total, prefs)`.  
4. **Migration / normalize** — existing venues → `mode: "percent"`; amount null.  
5. **Tests** — normalize, clamp, suggestion math, UI copy.

### Not in this slice
Whether that payment **applies to rental balance** (see B). Flat vs % is only *how the default amount is computed*.

### Effort (order of magnitude)
Small–medium: prefs + UI + 4–8 call sites + tests. No DB table change if prefs stay JSON on `venues.commercial_booking_prefs`.

---

## B. Booking retainer that does **not** reduce the rental balance

### Today
- “Create Retainer” creates an invoice line + schedule obligation labeled/kind **`deposit`**.
- Paid deposits **credit the invoice / reduce balance due** (normal deposit semantics).
- Obligation kinds: `deposit | installment | final | other` — no `retainer` / `booking_fee` that is explicitly non-applying.
- Commercial prefs do not distinguish “deposit toward package” vs “separate booking retainer.”

### Oehme policy (stated)
- Collect **$1,000** to book.  
- That money **does not** go toward the venue rental / package balance.  
- Rental payment plan should still be based on contracted total (or contracted − true deposits only).

### Founder decisions (locked 2026-12-11)
1. **Taxable:** optional on retainer, same as other invoices (venue chooses per line / prefs).  
2. **Reports / “deposit paid”:** retainer **does** count as the booking deposit → paid retainer satisfies the paid-deposit gate for Reports Bookings / related unlocks that today key off deposit paid.  
3. **Lifecycle:** retainer / payment **never** auto-promotes to Booked. Booked is **always** a manual venue action (“move to booked”). Money ≠ occupancy.  
4. **Copy:** venue has a place to write custom language (refundable / damage deposit / forfeit rules, etc.) — free-text field on prefs / invoice presentation (Oehme already has retainer copy in `clientPaymentInstructions`).

### Target customer experience
| Line | On invoice? | Reduces rental balance? | Role |
|---|---|---|---|
| Package / rental | Yes | — | Contracted total |
| True deposit / installment | Yes | Yes | Pays down rental |
| **Booking retainer $1,000** | Yes (visible); tax optional | **No** | Commitment / booking deposit (reports “deposit paid”); does **not** auto-Book |

Client should see retainer as paid/owed **without** thinking “I’ve paid $1,000 of my $8,000 rental.”

### Design options

**Option B1 — Separate obligation kind + invoice semantics (recommended)**  
- Add kind e.g. `booking_retainer` (or reuse `fee` with a flag `appliesToBalance: false`).  
- Invoice totals:  
  - `contractedTotal` / package subtotal  
  - `balanceApplicablePaid` (excludes retainer)  
  - `retainerOwed/Paid` shown separately  
- Setup: default initial payment can be tagged “Booking retainer (does not apply to balance)” vs “Deposit (applies to balance).”  
- `canonical_bookings` / “deposit paid” gate: product decision — does retainer count as the booking deposit for Reports Bookings, or only balance-applying deposits?

**Option B2 — Two invoices**  
- Retainer invoice (fee only) + rental invoice/schedule.  
- Clearer ledger; more coordinator UX overhead; portal “what do I owe?” needs careful merge.

**Option B3 — Workaround (no product change)**  
- Record retainer offline / notes; don’t put on rental invoice.  
- Weak: no client portal truth, bad for reporting, easy to lose.

### Recommended
**B1** with explicit prefs:
- `initialPaymentAppliesToBalance: boolean` (default **true** for backcompat)  
- When false + fixed $1000 → booking retainer path  

### Touch points (non-exhaustive)
- `commercial_booking_prefs` + Settings UI  
- Proposal / package / Setup payments defaults  
- Invoice total / amount-due-now / outstanding RPCs  
- Payment schedule create / retainer create  
- Client portal invoice & payment plan copy  
- Reports: Gross booked, Cash collected, Outstanding, canonical_bookings deposit rule  
- QuickBooks mapping if retainer must sync as fee not deposit  

### Effort
Medium–large: money path + portal + reports + QB; needs founder decisions on Reports Bookings gate and tax treatment of retainer.

### Founder decisions before build
1. ~~Is the $1,000 taxable?~~ → **Optional**, like other invoices.  
2. ~~Does paying retainer alone satisfy “deposit paid”?~~ → **Yes** (booking deposit for Reports). Still does **not** move the relationship to Booked.  
3. ~~Refundable or non-refundable?~~ → **Venue-written copy** (free-text); ledger status not required for v1 beyond paid/unpaid.  

---

## C. Floating holidays (Mother’s Day, etc.)

### Today
- Tour (and calendar) blocked dates support **`none` | `annual`**.  
- **Annual** = same **month/day** every year (rule-based expansion).  
- Label “Mother’s Day” is cosmetic; recurrence does **not** compute “2nd Sunday in May.”

### Gap
US floating holidays move. Annual fixed MDY will be wrong most years.

### What to build
1. **Recurrence kinds** (additive):  
   - `none` — one-time  
   - `annual_fixed` — current “Every year” (rename for clarity)  
   - `annual_floating` — `{ nth: 1|2|3|4|last, weekday: Sun..Sat, month: 1–12 }`  
2. **Preset picker (optional UX)** — Mother’s Day, Father’s Day, Thanksgiving (US), Labor Day, Memorial Day, etc. → expands to floating rule.  
3. **Engine** — share with `lib/calendar/recurrence.ts` + tour blocked-date coverage + any event calendar_blocks that should honor the same rules.  
4. **UI** — “Every year on this date” vs “Every year on the Nth weekday of Month” vs preset.  
5. **Tests** — known Mother’s Day 2026–2030, Thanksgiving, year boundaries.

### Scope note
- Tour blocked dates (availability) and venue **calendar_blocks** (event write constraints) should stay aligned if both can block holidays.  
- Event occupancy still separate; holiday block is “venue closed / no tours / no new bookings” depending on which surface is used.

### Effort
Medium: recurrence engine + UI + dual surface wiring + tests. Preset library is small once floating rule exists.

### Founder decisions
1. Floating holidays apply to: **tours only**, **event calendar too**, or both?  
2. Preset list for v1 (US-only OK for Oehme)?  

---

## D. Suggested delivery order (product)

| Priority | Slice | Depends on |
|---|---|---|
| 1 | Flat $ vs % default initial payment | None |
| 2 | Booking retainer / applies-to-balance flag + invoice semantics | Slice 1 (same prefs UI) |
| 3 | Floating holiday recurrence + Mother’s Day preset | None (parallelizable) |

Oehme CRM **calendar confirm** work can proceed **without** waiting on 1–3; money Phase 4 of the repair plan should wait for slice 2 if she must have non-applying $1,000 retainers on imported books.

---

## E. Out of scope
- Tour slot spacing (resolved — values weren’t saved; Prod was 60+30).  
- Changing max-1 / Travers–Wheeler (repair plan).  
- Email From identity.
