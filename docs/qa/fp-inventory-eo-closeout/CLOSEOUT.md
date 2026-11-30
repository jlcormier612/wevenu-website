# FP / Inventory / Event Order — Functional Closeout

**Date:** 2026-11-30  
**Branch:** `fix/fp-inventory-eo-closeout`  
**Commit:** `a72142907b2f914f8ad55a48dd6aa1b8999c551d`  
**PR:** https://github.com/jlcormier612/wevenu-website/pull/230  
**Base:** `origin/main` @ `6badef93` (FP-CX Production tip)  
**Migration tip:** `20270407120000_portal_furniture_independent_of_eo.sql`  
**Production:** untouched (read-only investigation only)  
**Verdict:** **IMPLEMENTED + PRE-SANDBOX REVIEW CORRECTIONS — AWAITING MERGE / MIGRATE / DEPLOY AUTHORIZATION**  
**Production promotion:** **NOT READY** — STOP for founder review  
**Pre-Sandbox review:** `PRE-SANDBOX-REVIEW.md` (space preservation, shared EO snapshot qty, migration audit, A–E journeys)

---

## 1. Confirmed root causes and corrections

### F-SPACE-01 — “No room assigned” with activity spaces set

**Root cause:** Working layouts inherited `template.spaceId` only. Ceremony/Reception templates often have null `space_id` even when `event_space_assignments` already map ceremony → Lawn, reception → Hall. Cards correctly showed “No room assigned” for null `plan.space_id`.

**Correction (hybrid inherit):**
- New layouts: `template.spaceId` wins; else inherit activity assignment for the layout’s purpose/setup use key.
- Existing null spaces filled from assignments on setup-package ensure (no overwrite of non-null rooms).
- Activity space changes update layouts that were null or still on the previous assignment; intentional overrides left alone.
- No free-text name matching; complementary vs alternative distinction unchanged.

**Files:** `lib/floor-plans/inherit-space.ts`, `inherit-space-service.ts`; wired in `ensure-working-layout.ts`, `ensure-setup-package-from-offers.ts`, `ensure-setup-package-from-existing-offers.ts`, `lib/events/space-assignments.ts`.

### F-FURN-01/02 — Empty “Available to add” / “Not on your order” with no EO

**Root cause:** Catalog treated unconfigured stock (qty 0 / untracked) as EO-absent entitlement failure (`Not on your order`) while matching on-layout types remained addable — empty Available heading with matching still working.

**Correction (product directive — floor plans independent of Event Orders):**
- No / unshared EO → venue stock when qty > 0; else untracked safety cap (not “Not on your order”).
- Shared EO → EO quantities authoritative; items not on order not addable via inventory catalog.
- Matching unlinked `table_*` adds blocked when a shared EO exists (no unrestricted bypass).
- UI: hide empty “Available to add”; collapse unavailable; Ceremony row label; adaptive intro copy.

**Migration:** `supabase/migrations/20270407120000_portal_furniture_independent_of_eo.sql`  
**UI:** `components/portal/floor-plan-section.tsx`, `lib/portal/floor-plan-catalog-limit.ts`, types.

### Client UX

| Issue | Correction |
|---|---|
| Empty Available heading | Shown only when inventory items are addable |
| Ceremony rows as “Rectangular table” | Catalog title maps Ceremony row; matching SQL uses Ceremony row |
| Unavailable furniture dominates | Collapsed “More furniture (N) — not available to add” |
| Narrow desktop canvas | Portal floor plans shell `max-w-[1440px]` (same family as seating) |
| Seating submit vs guest state | No guests → guidance; submitted + no unpublished changes → status only; Resubmit when changes exist |

### EO Templates / Available Inventory copy + hierarchy

- Starter row: Preview / Customize / Edit / Use primary; Send to client in overflow; one shared Customize/Edit note (not per-button explanations).
- Customer-facing guidance on EO Templates + Available Inventory (no technical implementation jargon; preserves template≠event, prepare≠send, approve≠invoice, inventory sharing configurable).

---

## 2. Findings that were not defects

| Finding | Evidence |
|---|---|
| F-SEAT-01 seating working-layout gate | CLOSED #228/#229; Prod PASS — not reopened |
| F-RVP-01 “still to place” | CLOSED #228 — not reopened |
| Intentional unassigned / override rooms | Hybrid follow rules preserve overrides |
| Inventory warnings as soft warnings | No change to booking blockers |
| Alternative layouts not requiring seating | Prior #229 gate retained |
| Matching furniture with no shared EO | Legitimate limited path (safety cap); not unlimited stock |

---

## 3. Functional acceptance A–E

| Scenario | Status | Notes |
|---|---|---|
| A. Floor planning without EO | **NOT RUN on Sandbox tip** | Blocked: merge/migrate/deploy not authorized |
| B. Floor planning with EO | **NOT RUN** | Same |
| C. Multi-day + multiple setups | **NOT RUN** | Same; prior CORRECTION-222 / #229 retained where applicable |
| D. Defaults vs customization | **NOT RUN** | Same; inherit isolation unit/wire tests pass |
| E. Permissions / isolation | **NOT RUN** | Same; RPC still token/event scoped |

**Local / unit:** inherit-space, catalogLimitLabel, portal catalog migration contracts, library guidance/copy, seating canvas — **PASS**.

Do **not** call this area GREEN for Production or Sandbox customer journeys until A–E run on a serving tip that includes this tip + migration.

---

## 4. Browser / persisted-state evidence

- Prior founder Prod RO + Sandbox CLOSEOUT screenshots remain authoritative for **before** behavior (`FINAL-VENUE-CLIENT-ACCEPTANCE/`).
- **After** browser evidence: pending Sandbox deploy of this tip.
- No founder Grace / Meadowbrook / Willow / Fancy mutation this pass.

---

## 5. Performance / regression

- No new serial fetches, read-time writes, or per-item reconciliation loops added.
- Space follow runs only after successful space-assignment replace (event mutation path).
- Fill-null spaces runs on existing setup-package ensure path (already venue-triggered).
- Nav-perf disposition unchanged — do not reopen Wave 7A.

---

## 6. Files / migration / PR / SHA

**Migration:** `20270407120000_portal_furniture_independent_of_eo.sql`  
**PR:** [#230](https://github.com/jlcormier612/wevenu-website/pull/230) · tip `a7214290`  
**Serving SHA:** still `6badef93` until authorized Sandbox deploy  
**Production SHA:** `6badef93` — **untouched**

---

## 7. Remaining blockers / founder decisions

1. **Authorize** merge → Apply Sandbox Migration (`20270407120000`) → Deploy Sandbox → focused A–E acceptance.
2. Optional Grace Prod RO re-check of room labels **after** Prod promotion (not now) — do not advance founder journey.
3. No open product decision blocking the implemented D-SPACE hybrid / D-FURN no-EO stock path (execution brief closed those).

---

## 8. Ready for Production promotion?

**NO.** Local implementation + focused unit tests complete. Sandbox lifecycle acceptance A–E incomplete. Production unauthorized.
