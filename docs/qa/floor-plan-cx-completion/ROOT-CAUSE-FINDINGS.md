# Floor Plan CX completion — root-cause findings

Serving baseline reviewed: `6b3259ec` (#225/#226). Correction tip: PR #227.

| # | Finding | Classification | Root cause | Correction |
|---|---|---|---|---|
| 2A | Two “+ Additional layout” buttons | **Defect** | Toolbar CTA + `FloorPlanSetupWorkspaceView` `onAddLayout` | Single toolbar CTA (`floor-plan-add-layout`); removed setup-header duplicate |
| 2B | Event-level Approved arrangement card | **Defect** | Global map of all approved plans above setups | When setups exist, approve/reopen/review live on each setup layout card; event-level panels only for singular-layout path |
| 2C | Repetitive independent-setup copy | **Defect** | Setup workspace paragraph + status + seating note | Removed long setup blurb; seating note tightened |
| 3 | Overview stacked above editor | **Defect** | `showPackageView` always rendered overview with editor | Overview hidden while `selectedId && activeSetupName`; back clears both |
| 4A | Cake/Dessert show 8 seats | **Defect** | Catalog/add RPC `_portal_inventory_to_table_meta(shape)` → rectangular → `default_capacity` 8 written to `floor_plan_objects.capacity`. Persisted value is a **legacy shape-meta default**, not intentional guest seating or venue override. `counts_as_seats` is for **chairs** only. Consumers: portal/venue canvas, `summarizeFloorPlanCapacity`, seating RPC `totalCapacity`, required-vs-placed seats-at-tables, print/vendor guides | App-only: after portal add, clear specialty capacity; venue placement uses `guestSeatingCapacityForWrite`; seating API normalizes stats; read-path heuristics. No schema/data migration; historical rows unchanged; banquet/round/sweetheart keep seats |
| 4B | “39 more can be added” | **Defect** | `planTableTypes` remaining = safety cap 40 − placed; UI treated as stock | Matching-layout copy: “You can add another like this” — no invented stock count |
| 4C | Unavailable dominating | **Defect** (ordering) | Unavailable section before matching plan types | Order: Available inventory → Matching on layout → collapsed Unavailable |
| 5 | No-order fixture only | **Acceptance gap** | Prior FPCX fixture had empty Event Order | Sandbox re-accept with allocated furniture (post-deploy) |
| 6 | “4 floor plans shared for Seating” | **Defect** (messaging) | Counted every shared plan including Reception alternative | Count setup **working** layouts with seating access only; explicit “unselected alternatives are not additional seating requirements” |
| 7 | FPCX- prefixes | **Fixture artifact** | Test naming | Final package uses realistic names (Wedding Ceremony, Garden Reception, …) |

## Preserved
Complementary setup architecture, singular-layout path, matching-layout add with server safety cap, approved revisions, nav performance (no ensure-working when setups exist).

## Capacity write path (resolved app-only — no migration)
- **Write:** `add_portal_floor_plan_table` still coalesces shape-meta `default_capacity` into the insert. Portal `add-table` route clears capacity for specialty labels immediately after insert (service role). Venue editor passes null capacity for specialty inventory names at place time.
- **Read:** seating `normalizeSeatingCapacityPayload` reconciles RPC totals for existing layouts without rewriting rows.
- **Migration not required** for this gate: no table/column change; no historical backfill; valid guest-table capacities and venue property overrides preserved.
- Optional future Sandbox RPC change (founder-authorized) could stop inventing capacity at SQL insert time; not blocking this PR.
