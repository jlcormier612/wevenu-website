# FP / Inventory / Event Order — Functional Closeout

**Date:** 2026-11-30  
**PR:** [#230](https://github.com/jlcormier612/wevenu-website/pull/230)  
**Approved head:** `cced886c9bea36e142d1c6505bb37e4eca416d66`  
**Merge SHA (squash):** `0cda8ae28eedc2d777f98ddab8a900cd12f6506e`  
**Migration tip:** `20270407120000_portal_furniture_independent_of_eo.sql` (+ Sandbox MCP clock `20261130034255`)  
**Sandbox Deploy:** [46348810482](https://github.com/jlcormier612/wevenu-website/actions/runs/46348810482)  
**Sandbox serving:** `htc-sandbox-venue-app:0cda8ae28eedc2d777f98ddab8a900cd12f6506e` · TD `:1309` · digest `sha256:ffe7ba5b…` · ALB healthy · `/api/health` 200  
**Production:** **untouched** (migration absent; venue-app remains `6badef93…`)  
**Verdict:** **SANDBOX A–E ACCEPTED** — complementary inventory follow-on **INV-COMPLEMENT-01** implemented on `fix/inv-complement-01-reuse` (not merged). **STOP before Production**  
**Follow-on:** `INV-COMPLEMENT-01-CORRECTION.md` + `COMPLEMENTARY-INVENTORY-VERDICT.md`  
**Commercial launch:** **NOT GREEN**

---

## 1. Authorization boundary executed

1. Confirmed PR #230 head `cced886c…`, CI green, mergeable, baseline unchanged → squash-merged to `0cda8ae2…`.
2. Sandbox Supabase MCP applied **only** `20270407120000_portal_furniture_independent_of_eo` (tip ledger `20261130034255`). No GitHub migration workflow, no `db push`, no broad repair.
3. Deploy Sandbox (service stack) at exact merge SHA; venue-app serving SHA verified; ECS PRIMARY COMPLETED; ALB target healthy.
4. A–E browser acceptance on disposable `CLOSEOUT-CLEAN-1795904388148` / event `FinalAcc a1b2c3` only.
5. **STOP** — no Production migration, deploy, or promotion.

---

## 2. Confirmed root causes and corrections (retained)

### F-SPACE-01 — hybrid inherit

Null-only fill from activity assignments; non-null plan rooms never rewritten on assignment change. `layoutSpaceWarning` when follow fails (unit/wire covered).

### F-FURN-01/02 — EO-independent furniture

No/unshared EO → stock or untracked safety cap (not “Not on your order”). Shared EO → **share snapshot** quantities via `_shared_event_order_item_quantity`. Draft live-line edits without re-share do not raise portal entitlement.

---

## 3. Migration ledger (Sandbox)

| Version | Name | Present |
|---|---|---|
| `20270407120000` | `portal_furniture_independent_of_eo` | **yes** (canonical tip) |
| `20261130034255` | `portal_furniture_independent_of_eo` | **yes** (MCP clock tip) |

**Functions verified:** `get_portal_floor_plan_furniture_catalog(text,uuid)`, `add_portal_floor_plan_table(…)`, `_event_has_shared_event_order`, `_shared_event_order_item_quantity` (snapshot-based).  
**Production ledger:** neither version present.

---

## 4. Functional acceptance A–E

Fixture: disposable CLOSEOUT venue only. Harness: `docs/qa/fp-inventory-eo-closeout/accept-ae.mts` · results `browser-results.json` · shots under `shots/` and `~/Desktop/HTC-LAUNCH-FINAL/FP-INVENTORY-EO-CLOSEOUT/evidence/`.

| Scenario | Result | Evidence |
|---|---|---|
| **A** Floor planning without EO | **PASS** | Ceremony→Lawn, Reception→Hall; explicit Lawn preserved when ceremony assignment flipped to Hall; catalog stock addable (`limitSource=stock`); qty0 untracked (not order language); portal picker “Available to add” / no “Not on your order”; server add without EO `ok:true`. Desktop + mobile screenshots. |
| **B** Shared EO snapshot entitlement | **PASS** | `hasSharedEventOrder`; `orderQuantity=3` from snapshot; live draft qty→50 does **not** raise entitlement; place 3 within cap; 4th rejected `order_limit_reached`. |
| **C** Multi-day + complementary layouts | **LIMITED** | Multi-day dates 2039-08-11…12; same inventory item places independently on Ceremony (3) + Reception (1). **Documented tip parity:** per-layout caps — **no event-wide reservation engine** invented. |
| **D** Defaults vs customization | **PASS** | Event plan notes customize; venue FP templates unchanged; second CLOSEOUT event plans not marked; EO Templates + Available Inventory customer guidance screenshots. |
| **E** Permissions / isolation | **PASS** | Cross-plan add rejected (`not_shared`); unshared layout catalog denied; over-snapshot rejected in B. |

**Deploy/perf:** serving SHA match · ALB health 200 · clients nav ~1.7–2.5s · consoleErrors `[]`.

### Fixture note (not a product defect)

Initial harness fail: disposable `Closeout Table` had `shape=null` → RPC correctly `type_not_permitted` / excluded from catalog. Repaired on disposable only (`shape=round`, 72×72). Protected venues unchanged.

### Remaining product decision

Complementary Ceremony+Reception may each place up to the shared EO snapshot qty (per-layout). Event-wide double-placement caps are **out of scope** unless founder authorizes a later tip.

---

## 5. Preservation

| Asset | Status |
|---|---|
| Production DB / app | Untouched |
| Jen's Fancy Venue | No Closeout items; not mutated |
| Willow Grove | Not mutated |
| Meadowbrook / Grace & Benjamin | Not mutated |
| Genuine founder data | Protected |
| Live financial / outbound / commercial flags / secrets | Untouched |
| Prior #225–#229 + CORRECTION-222 evidence | Retained (not re-run) |

---

## 6. Performance / regression

- No new serial fetches or per-item reconciliation loops.
- Space follow only after successful assignment replace.
- Nav-perf disposition unchanged.

---

## 7. INV-COMPLEMENT-01 (post A–E)

Verification proved EO=100 could place 100 on Ceremony **and** 100 on Reception (per-layout caps), while Usage summed to 200. Founder rejected warning-only entitlement and rejected a blanket aggregate cap.

**Correction (local tip, unmerged):** peak concurrent demand using venue sharing mode + activity assignment times; incomplete times → conservative (no silent reuse) + venue review copy. Portal EO/stock remaining matches. See `INV-COMPLEMENT-01-CORRECTION.md`.

## 8. Ready for Production promotion?

**NO.** A–E Sandbox accepted for #230; INV-COMPLEMENT-01 must clear founder review → merge → Sandbox migrate/deploy → matrix re-run before any Production grant. Commercial launch remains **NOT GREEN**.
