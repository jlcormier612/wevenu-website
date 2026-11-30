# INV-COMPLEMENT-01 correction batch

**Branch:** `fix/inv-complement-01-reuse`  
**PR:** [#231](https://github.com/jlcormier612/wevenu-website/pull/231)  
**Tip SHA:** `0393ce23`  
**Base:** `origin/main` @ `0cda8ae2` (PR #230 tip)  
**Migration tip:** `20270408120000_complementary_inventory_reuse.sql`  
**Status:** Review fixes applied on tip (catalog contract, live peak, lock order, Settings card order) — **STOP before merge / Sandbox migrate / deploy / Production**

## Data-model finding (not a blocker)

| Source | Furniture window |
|---|---|
| `event_space_assignments.scheduled_date` + `start_time`/`end_time` | Per-activity (Ceremony/Reception) when set |
| `venues.inventory_sharing_mode` + `inventory_turnaround_minutes` | Reuse policy (same as inter-event) |
| Per-activity setup/teardown | **Does not exist** |

**Decision used (within authorization):** Treat activity start→end as the occupancy window; turnaround minutes is the required clear time before reuse (established inter-event proxy). Missing start or end → **conservative full-day** on the activity date — reuse is **not** assumed; venue sees review messaging.

No new scheduling screens, fields, or allocation engines.

## What changed

1. **Inventory Usage (`getUsageForEvent`)** — `quantityUsed` = peak concurrent demand after sharing mode + activity windows (not raw sum). Alternatives still excluded. Venue placement still unrestricted; shortage remains informational. `reuseUncertain` surfaces when times are incomplete.
2. **Portal catalog + add RPC** — for EO and stock limits, remaining/enforcement use the same peak/remaining helpers across working layouts. Untracked matching stays per-layout. Concurrent adds lock sibling working plans.
3. **Legend copy** — peak/reuse/uncertain messaging only (no UI redesign).

## Preserved

Inter-event reservations · working-layout-only usage membership · alternative exclusion · shared EO snapshots · floor planning without EO · included/additional finance · venue over-stock planning with warnings.

## Review fixes (post `b6b940f0`)

1. **Catalog contract** — restored `planTableTypes`, `measurementUnit`, `coordinateModel`; explicit contract test vs `20270407120000`.
2. **Live Inventory Usage** — editor uses `peakWithPlanUsed` with server occupancy windows + canvas counts (no `Math.max` approximation; no extra fetch). Three-setup partial-overlap unit coverage.
3. **Concurrency** — validate unlocked → lock all working layouts + target `ORDER BY fp.id FOR UPDATE` → re-validate → remaining check. Removes target-then-sibling deadlock pattern.
4. **Settings presentation** — final five directory cards: Communications & Automation → Financials & Integrations → Team & Data → Refer a Venue → Subscription & Billing (tabs: Team before Billing; referral before Billing). Desktop + mobile share the same ordered catalog.

## Focused tests

`complementary-demand` · `complementary-reuse-migration` · `portal-catalog-response-contract` · `settings-category-order` · operational-usage contracts — **25 pass**.

## Remaining risks (pre-Sandbox)

- Runtime concurrent add race against live Sandbox DB not re-proven until migrate+deploy authorized.
- Activity start/end remain the furniture-window proxy (no per-activity setup/teardown columns).

## Next (separately authorized)

Merge → Sandbox MCP migrate `20270408120000` only → Deploy Sandbox venue-app → re-run eight-scenario matrix + concurrent portal adds on disposable CLOSEOUT → founder review → Production only if authorized.
