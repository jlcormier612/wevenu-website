# Complementary inventory quantity — Scenario C verification

**Date:** 2026-11-30  
**Serving SHA:** `0cda8ae28eedc2d777f98ddab8a900cd12f6506e`  
**Fixture:** CLOSEOUT disposable · item `C-Verify Chair Stock100` (qty **100**) · FinalAcc Ceremony + Reception  
**Scope:** Verification only — no implementation, migration, deploy, or Production  
**Evidence:** `complementary-inventory/matrix.json` + `shots/` (+ Desktop mirror)

## Layer model (must distinguish)

| Layer | What it measures | Enforces? |
|---|---|---|
| **Layout placement** | `floor_plan_objects` on a plan; portal caps **per `floor_plan_id`** | Client add blocked at per-layout cap |
| **Inventory Usage** | Sum of placements on **working layouts** (one per complementary setup); alternatives excluded | **Warning only** (never blocks) |
| **Reservation** | `client_agreed` EO qty × sharing mode (`same_day` / `by_time`) across **other events** | Portal stock remaining; venue EO “short” sentence — **does not** look at floor plans |
| **Financial entitlement** | EO / share snapshot line quantity | Portal EO cap (per layout today) |

## Scenario matrix (stock = 100)

| # | Scenario | Physical need | Inventory Usage | Reservation / availability | Venue warning | Client placement | Undetected shortage / unauthorized qty? |
|---|---|---|---|---|---|---|---|
| **1** | Ceremony + Reception each 100, overlapping (no EO) | **200** if simultaneous | used **200** / avail 100 / rem **-100** | N/A within event | Usage red warning | Each layout allows 100 from stock (200 total) | **Yes for client** — venue Usage detects; placement not blocked |
| **2** | Same placements; venue `by_time` (reuse OK) | **100** if sequential reuse | still **200 / -100** | Sharing mode does **not** split complementary setups | Usage warns even when reuse is legitimate | Still per-layout | **False shortage in Usage** (disclosed in legend as reporting-only) |
| **3** | Venue “never share same day” | **200** if simultaneous | **200 / -100** | Setting is **inter-event only** | Usage warns | Per-layout unchanged | Same as #1 for within-event |
| **4** | Rehearsal day-before + wedding, EO 100 each | Peak **100** | (per event) | Compete=**false**; short=**0**; stock left=**100** | No EO short | — | **No** — reservation correct |
| **5** | Two Reception alternatives each 100 | Working only **100** | used **100** (alt excluded) | — | No shortage | Alt still has independent per-layout portal cap | Usage OK; alt can still be filled independently if shared |
| **6** | Two events same day, EO 100 each | **200** | — | same_day: compete=**true**, short=**100**, left=**0**; by_time non-overlap: compete=**false**, short=**0** | EO stock sentence | Portal stock reduced by reserved elsewhere | **No** — inter-event engine correct |
| **7** | EO 100 + Ceremony places 40 | Entitlement 100; placed 40 | used **40** / rem **60** | — | None | Portal remaining **60**, `limitSource=event_order` | **No** for single layout |
| **8** | Shared EO **100**; Ceremony 100 + Reception 100 | **200** if simultaneous; EO authorized **100** | used **200** / rem **-100** | EO reserves 100 for event vs others | Usage warns (non-blocking) | Each layout gets remaining **100** from snapshot; 101st on each → `order_limit_reached` | **Yes — DEFECT for entitlement:** client may place **200** against EO **100**; financial EO unchanged |

## Screenshots

- `03-inventory-usage-panel-detail.png` — C-Verify Chair Available 100 · Used 200 · Remaining **-100** + “informational only, placement isn't blocked”
- `04-inventory-sharing-settings.png` — inter-event sharing radios restored to “Never on the same day”

## Verdict

**Do not close as “rules fully enforce client permissions.”**

### Works correctly
- Inter-event reservation + sharing mode (#4, #6)
- Alternatives excluded from Inventory Usage (#5)
- Per-layout hard stop once **that** layout hits stock/EO (#1/#8 add of 101st)
- Venue Usage **detects** complementary over-placement (#1/#8) as a non-blocking warning

### Exact gap — `INV-COMPLEMENT-01`
Portal / `add_portal_floor_plan_table` counts **used only on the current floor plan**. Complementary working layouts each receive the full EO snapshot (or stock) entitlement.  
With EO=100 and two setups, client can place **200** while:
- financial entitlement remains **100**
- physical stock is **100**
- venue sees Usage warning only

This is **not** the same as legitimate multi-day / multi-event reuse (already handled by reservation). It is **event-order entitlement double-application across complementary setups**.

### Smallest appropriate correction (propose only — not implemented)

1. **EO-limited (`limitSource=event_order`) items:** In catalog + add RPC, count `used` across **all working layouts of the event** (same plan-id set as Inventory Usage). Keep alternatives excluded. Cap = snapshot qty for the **event**, not per layout.  
   - Preserves legitimate reuse across **events/days** via existing reservation rules.  
   - Does **not** invent a new stock engine or block sequential physical reuse when there is **no** shared EO (stock path can stay per-layout + Usage warning).
2. Optional product follow-up (not required to fix entitlement): refine Usage copy or schedule-aware peak for stock-only complementary reuse (#2 false shortage).

**Not recommended:** blanket event-wide stock cap that forbids Ceremony→Reception reuse when no EO and times differ.

## STOP

Founder decision required before Production preflight:
- Accept current behavior (Usage warning sufficient; per-layout EO intentional), **or**
- Authorize a tip implementing EO working-layout aggregate cap (`INV-COMPLEMENT-01`).

Prior A–E Sandbox evidence retained. No Production changes.
