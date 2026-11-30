# Sandbox acceptance journeys A–E (prepared — not yet executed)

**Prerequisite:** Founder authorizes merge of PR #230 → Apply Sandbox Migration `20270407120000` → Deploy Sandbox.  
**Protect:** Willow Grove, Jen's Fancy Venue, Meadowbrook / Grace — use disposable venues only.  
**Reuse:** Prior #225–#229 + CORRECTION-222 evidence retained; do not rerun full platform suite.

## Disposable fixture baseline (Sandbox RO, pre-deploy)

Venue `CLOSEOUT-CLEAN-1795904388148` / event `FinalAcc a1b2c3` (`29359594-…`):

| Activity | Assigned space | Layout room today |
|---|---|---|
| ceremony | FinalAcc Lawn | Ceremony plan **null** (“No room assigned”) — Grace-shaped |
| reception | Main Hall | (confirm on deploy via setups) |

After migrate+deploy: open Event Setup / Floor Plans on this disposable (or a fresh book) and confirm Ceremony fills to Lawn without rewriting any non-null explicit room.

## A — Floor planning without Event Orders

1. Disposable venue: spaces (Lawn, Hall), inventory with qty>0 floor-plan tables + one qty=0 eligible item, FP templates (Ceremony/Reception, no template space), Setup Profile defaults.
2. Book event → assign Ceremony→Lawn, Reception→Hall → prepare/release floor plans.
3. Assert layout cards show Lawn / Hall (not “No room assigned”).
4. Client portal: Add furniture — Available lists stock items; untracked safety for qty0; no “Not on your order”; matching capped; seating on Ceremony/Reception independent.
5. Reload persistence.

## B — Floor planning with Event Orders

1. Same or second disposable: apply EO template with included furniture + additional choice; Preview; Send (share snapshot).
2. Client selects/approves shared revision.
3. Portal furniture caps = **snapshot** qty; venue draft edit of live lines without re-share must **not** raise portal entitlement.
4. Additional selections → existing invoice/payment-plan path without live charges (CORRECTION-222 retained pattern).
5. Venue review of submitted layout.

## C — Multi-day + multiple setups

1. Rehearsal dinner + wedding spanning two days; Ceremony + Reception complementary; one Reception alternative.
2. Independent layout/seating state; space associations; inventory reuse/conflict warnings via sharing mode; alternatives not required for seating gate (#229 retained).
3. No double-count in operational inventory usage for alternatives (working layouts only — #229).

## D — Defaults vs customization

1. Customize one event’s layout room / furniture / EO.
2. Second event still inherits venue defaults (Setup Profile / templates unchanged).

## E — Permissions / isolation

1. Portal token cannot mutate other events’ plans.
2. Server rejects add beyond shared/snapshot or stock caps.
3. Draft EO not exposed as client entitlement; unshared layouts hidden.

## Retained evidence (do not repeat)

- #227/#228/#229 seating gate, RVP wording, usage polish  
- CORRECTION-222 inventory/EO mutate + included/billable  
- FINAL-VENUE-CLIENT-ACCEPTANCE before-state screenshots  
