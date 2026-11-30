# Sandbox acceptance journeys A–E — EXECUTED

**Executed:** 2026-11-30  
**Merge SHA / serving:** `0cda8ae28eedc2d777f98ddab8a900cd12f6506e`  
**Migration:** `20270407120000` (+ MCP clock `20261130034255`)  
**Fixture:** `CLOSEOUT-CLEAN-1795904388148` / event `FinalAcc a1b2c3` (`29359594-…`)  
**Harness:** `accept-ae.mts` → `browser-results.json` (failed=0)  
**Protect:** Willow / Fancy / Meadowbrook / Grace — not mutated  
**Reuse:** Prior #225–#229 + CORRECTION-222 evidence retained

## Results

| Journey | Result | Proof |
|---|---|---|
| **A** Floor planning without EO | **PASS** | Lawn/Hall inherit; explicit room preserved; stock + untracked catalog; portal picker Available (no “Not on your order”); server place without EO. Shots: `A-venue-floorplan-overview-1280`, `A-client-floorplan-no-eo-1280/390`, `A-client-furniture-picker-1280`. |
| **B** Floor planning with EO | **PASS** | Snapshot qty 3 caps portal; draft live-line 50 ignored; place 3; reject 4th `order_limit_reached`. Shot: `B-client-floorplan-with-eo-1280`. |
| **C** Multi-day + complementary | **LIMITED** | Multi-day dates; same item on Ceremony+Reception independently. **No event-wide cap** (tip parity; founder decision if desired later). |
| **D** Defaults vs customization | **PASS** | Templates stable; second event not customized; EO Templates + Inventory guidance shots `D-eo-templates-guidance-1280`, `D-inventory-guidance-1280`. |
| **E** Permissions / isolation | **PASS** | Cross-plan / unshared denied server-side; quantity over-cap denied in B. |

## Disposable space baseline (after accept)

| Activity | Assigned space | Layout room |
|---|---|---|
| ceremony | FinalAcc Lawn | Ceremony plan → Lawn (null-only fill) |
| reception | Main Hall | Reception plan → Hall |

## STOP

Sandbox acceptance complete. **No Production** migration/deploy until separately authorized.
