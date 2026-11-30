# INV-COMPLEMENT-01 correction batch

**Branch:** `fix/inv-complement-01-reuse`  
**Base:** `origin/main` @ `0cda8ae2` (PR #230 tip)  
**Migration tip:** `20270408120000_complementary_inventory_reuse.sql`  
**Status:** Implemented locally — **STOP before merge / Sandbox migrate / deploy / Production**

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

## Focused tests

`lib/inventory/complementary-demand.test.ts` · `complementary-reuse-migration.test.ts` · updated operational-usage copy contracts — **17 pass**.

## Next (separately authorized)

Merge → Sandbox MCP migrate `20270408120000` only → Deploy Sandbox venue-app → re-run eight-scenario matrix on disposable CLOSEOUT → founder review → Production only if authorized.
