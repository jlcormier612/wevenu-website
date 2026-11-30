# PR #227 — Evidence reconciliation (founder gate)

**Date:** 2026-11-30  
**Serving SHA:** `cfacbe6561e2e5f1acefc1f16d7ef0f42a045a54`  
**Fixture:** Emma & Noah Thompson Wedding · Fancy disposable (`docs/qa/floor-plan-cx-completion/persisted-state.json`)  
**Scope:** Verification only — no implementation, migration, commit, or deploy.

Prior acceptance (41/41 functional/CX harness) retained. This note answers two founder reconciliation items.

---

## 1. Event Order vs Floor Plan — “Reception: 5 items short”

### Actual behavior

| Question | Answer |
|---|---|
| What does “5” count? | **Five furniture categories (rows)**, not five individual units. `shortCount` = number of RVP rows with `status === "short"`. |
| What does “short” mean? | **Placed on this layout &lt; Event Order quantity** for that inventory item. Informational only — does **not** mean venue stock shortage, incomplete order, or billing. |
| Do placed / inherited objects count? | **Yes, only when linked to inventory** (`inventory_item_id`). Template-cloned objects without inventory links do **not** reduce short counts. |
| Overview vs editor consistency? | **Yes.** Overview uses `comparisonPlanForSetup` → Reception **operational** layout (Garden). Editor for that same plan runs the same `computeRequiredVsPlaced`. |

### Supporting evidence

- Code: `lib/floor-plans/required-vs-placed.ts` (`shortCount`, `summarySentence` → `N items short`; `rowSentence` → `required · placed · N short`); overview `getRequiredVsPlacedSummaryForEvent` + `comparisonPlanForSetup`; panel copy “Event Order vs this layout” / “informational only”.
- Fixture SQL: Event Order has 5 Reception lines (12 Round, 4 Banquet, 1 Sweetheart, 2 Cake, 2 Gift). Garden Reception working layout has **0** inventory-linked placements → all 5 rows short. Ceremony has Cake+Banquet placed, but EO section is scoped to Reception setup → correctly does not satisfy Reception comparison.
- Fixture note: cloned template furniture lacks `inventory_item_id` — so “already looking furnished” does not clear short counts until inventory-linked placement (or linked inheritance). That is counting rules, not a math bug.

### Verdict

**Calculation: PASS** (consistent and correct for inventory-linked placement).  
**Wording: presentation concern** — “items short” can be read as inventory shortage.

### Recommended copy (do not implement yet)

- Overview: `Reception: 5 Event Order furniture types still need placing on the working layout`
- Or shorter: `Reception: 5 furniture types not fully placed yet`
- Row detail already clearer (`12 required · 0 placed · 12 short`) — prefer replacing trailing “short” with **“still to place”** (e.g. `12 required · 0 placed · 12 still to place`).
- Keep panel framing: comparison is placement vs Event Order on this layout, not stock.

### Before Production?

Copy clarification recommended for CX honesty. **Not a calculation defect.** No schema change.

---

## 2. Event Day Seating — three working layouts vs four client options

### Actual behavior

| Question | Answer |
|---|---|
| Client shows 4 layouts? | **Yes.** `get_seating_floor_plans` returns every plan with `client_access != 'hidden'`, including **Ballroom Reception** (unselected alternative). |
| Venue “3 shared for seating”? | **Yes — intentional.** `seatingRelevantSharedCount` counts **setup working** layouts with seating access only; copy states unselected alternatives are not additional seating requirements. |
| Assignments independent? | **Yes.** `guest_seat_assignments` / submissions are per `floor_plan_id`. Ceremony vs Reception vs Ballroom do not share assignment rows. |
| Unselected alternative excluded from required completion? | **No — confirmed gap.** `_event_seating_required_layouts_complete` / `decideSeatingTaskCompletion` treat **every** `client_access = 'view'` plan as required. Ballroom therefore counts as a **fourth** seating requirement for `seating_submitted` task completion. |
| Switch Reception working layout? | Assignments stay on the prior plan id; they do **not** auto-move. New working layout starts without those seats unless re-seated / re-submitted. Operational/day-of pointers are separate fields (`operational_floor_plan_id`, `seating_in_use_floor_plan_id`). |
| Venue vs client distinguish working vs alternative? | **Inconsistent.** Venue overview distinguishes; client seating picker lists four peer chips with **no** “Current layout” / “Alternative” labeling. |

### Supporting evidence

- Venue: `components/events/floor-plan-workspace.tsx` (`seatingRelevantSharedCount`); fixture setups: Ceremony, Garden (operational + seating_in_use), Ballroom alt, Rehearsal.
- Client list: `get_seating_floor_plans` (Sandbox) filters only `client_access != 'hidden'`.
- Task gate: `supabase/migrations/20270404120000_seating_task_all_required_layouts.sql`; `lib/seating/multi-layout-completion.ts`.
- Prior CX finding #6 already fixed **venue messaging**; client picker / task gate not aligned to “working layouts only.”

### Verdict

| Aspect | Status |
|---|---|
| Allowing seating on an alternative (optional planning) | **Intentional capability** — keep ability to seat an alternative; do not delete the plan from existence solely to match the count. |
| Treating unselected alternative as a **required** event seating obligation / task completion gate | **Confirmed defect** vs approved architecture (“unselected alternatives are not additional seating requirements”). |
| Independent assignment storage | **PASS** |
| Client presentation of working vs alternative | **Presentation gap** (labeling / grouping) |

### Recommended correction (do not implement yet)

1. **Task / readiness:** Required seating layouts = setup **working** (operational, else couple-selected, else first member) with seating enabled — **not** every shared alternative. Preserve per-plan draft seating on alternatives without blocking `seating_submitted` on them.
2. **Client picker:** Keep all seatable plans available, but label working vs alternative (e.g. “Garden Reception · current for Reception”, “Ballroom Reception · alternative”). Optional: group by setup.
3. **Do not** silently hide alternatives if product wants pre-seat-before-switch; fix requirements + labeling instead.

### Before Production?

**Yes — task/required-layout alignment** should be resolved before Production (otherwise two Reception alternatives can block or inflate seating completion). Picker labeling is CX and should ship with that fix. No Production promotion authorized from this package.

---

## Bottom line

| Item | Calculation / architecture | Copy / presentation | Implement before Production? |
|---|---|---|---|
| 1. RVP “5 items short” | **PASS** | Misleading “short” wording | Copy only (recommended) |
| 2. Seating 3 vs 4 | Assignments independent **PASS**; required-completion includes unselected alt = **defect** | Client picker lacks working/alt distinction | **Yes** (requirements + labels) |

Prior #227 acceptance evidence remains valid for complementary setups, editors, furniture capacity, and connected-order catalog. Commercial launch remains **NOT GREEN**. Production untouched.

**STOP for founder review.**
