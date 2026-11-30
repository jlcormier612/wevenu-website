# PR #230 pre-Sandbox review (focused)

**Date:** 2026-11-30  
**PR tip:** (see GitHub after push)  
**Merge / migrate / deploy:** **NOT AUTHORIZED** — STOP

## Findings corrected

### 1. Space association preservation
- **Defect:** `plan.space_id === previousAssignment` was treated as “inherited” and would follow activity changes — incorrectly rewriting explicitly chosen rooms that happened to equal the assignment (Grace Lawn case).
- **Fix:** Activity changes **only fill still-null** plan rooms. Any non-null `plan.space_id` is preserved.
- **Visible failure:** Follow-up errors set `layoutSpaceWarning` (toast on edit event + schedule dialog); no silent complete success.
- **Sandbox RO:** CLOSEOUT-CLEAN `FinalAcc` — ceremony→Lawn, reception→Hall, Ceremony plan null (Grace-shaped). Evidence `docs/qa/fp-inventory-eo-closeout/SANDBOX-SPACE-EVIDENCE.md`.

### 2. Furniture quantity authority
- **Defect:** Portal used live `_event_order_item_quantity` under shared EO — draft revisions after share could change client entitlements.
- **Fix:** `_shared_event_order_item_quantity` reads **latest share snapshot** quantities (line ids); draft-added lines ignored; legacy no-snapshot falls back to live helper.
- **Reconciled with existing rules:** `_inventory_reserved_elsewhere` unchanged; per-layout used counts unchanged (alternatives don’t share counter); matching blocked when shared EO; untracked safety cap intentional for qty 0 + floor-plan-eligible.
- **Residual (not changed):** Complementary setups still place independently per layout (pre-existing tip behavior). Event-wide EO double-placement across Ceremony+Reception remains a possible founder decision later.

### 3. Migration correctness
- Audit: `docs/qa/fp-inventory-eo-closeout/MIGRATION-AUDIT.md`
- Signatures/grants/callers compatible; no DDL; **not applied**.

### 4. Acceptance readiness
- Journeys A–E prepared: `docs/qa/fp-inventory-eo-closeout/ACCEPTANCE-JOURNEYS.md`
- Disposable CLOSEOUT-CLEAN preferred; Fancy/Willow/Grace protected.

## Unresolved product decisions
1. Whether complementary setups should share a single event-level EO furniture cap (today: independent per layout — tip parity).
2. Whether future share payloads should embed `inventoryItemId` (today: resolve via line id join — works for current snapshots).

## Sandbox execution plan (awaiting your auth)
1. Merge PR #230  
2. Apply Sandbox Migration `20270407120000`  
3. Deploy Sandbox  
4. Run A–E on disposable per ACCEPTANCE-JOURNEYS.md  
5. STOP again before Production  

**Production:** untouched.
