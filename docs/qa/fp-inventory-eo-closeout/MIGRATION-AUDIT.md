# Migration audit — `20270407120000_portal_furniture_independent_of_eo.sql`

**Status:** Applied to **Sandbox only** via Supabase MCP (`apply_migration` + tip ledger `20261130034255`). **Not applied** to Production (verified absent).

## Signatures (compatible with tip `6badef93` / prior `202614268`)

| Function | Signature | Change |
|---|---|---|
| `get_portal_floor_plan_furniture_catalog` | `(text, uuid) → jsonb` | Body replace only; grant execute to anon, authenticated retained |
| `add_portal_floor_plan_table` | `(text, uuid, text, numeric, numeric, uuid) → jsonb` | Body replace only; same 6-arg signature; grant retained |
| `_event_has_shared_event_order` | `(uuid, uuid) → boolean` | **New** internal; revoked from public/anon/authenticated |
| `_shared_event_order_item_quantity` | `(uuid, uuid, uuid) → integer` | **New** internal; revoked from public/anon/authenticated |

No drops of prior overloads. `notify pgrst, 'reload schema'` retained.

## Callers

| Caller | Expectation |
|---|---|
| `app/api/portal/floor-plans/furniture-catalog/route.ts` | RPC name + `(token, floorPlanId)` unchanged |
| `app/api/portal/floor-plans/add-table/route.ts` | RPC name + `p_inventory_item_id` unchanged |
| Venue RVP / `_event_order_item_quantity` | **Unchanged** — venue still uses live lines |

## Quantity authority reconciliation

| Rule | Source | Migration behavior |
|---|---|---|
| Shared EO portal entitlement | Latest `event_order_share_snapshots` qty by line id | `_shared_event_order_item_quantity` |
| Draft EO after share | Live lines may diverge | **Ignored** for portal caps |
| No / unshared EO | Venue stock − `_inventory_reserved_elsewhere` | Unchanged reservation helper (client-agreed + sharing mode + windows) |
| qty 0 + floor-plan eligible | Safety cap | `untracked` — intentional, same cap as matching tables |
| Used count | Per `floor_plan_id` | Matches `202614268`; alternatives do not share counter |
| Matching unlinked adds | Safety cap; blocked if shared EO | Enforced in catalog + add RPC |

## Rollback implications

- `CREATE OR REPLACE` of catalog/add RPCs — rollback = re-apply prior body from `20261426800000_inventory_stock_reservations.sql` (or tip that last defined them).
- New helpers are additive; revoke-only; safe to leave or drop on rollback.
- No table/column DDL; no data rewrite.

## Residual product note (not a migration defect)

Complementary setups still place independently per layout (pre-existing). Event-level EO double-placement across Ceremony+Reception is unchanged from tip behavior; flag for founder if event-wide caps are desired later.
