# Grace-shaped space association — Sandbox disposable evidence

**Queried:** 2026-11-30 · Sandbox `wvpsldwwjqdannqasrdf` · **read-only** (no writes)

## CLOSEOUT-CLEAN disposable (Grace-shaped)

| Field | Value |
|---|---|
| Venue | `CLOSEOUT-CLEAN-1795904388148` |
| Event | `FinalAcc a1b2c3` (`29359594-4d58-4061-a413-9e964c5fe969`) |
| ceremony → | FinalAcc Lawn (`6072c2dd-…`) |
| reception → | Main Hall (`a9d29026-…`) |
| Ceremony layout `space_id` | **null** (displays “No room assigned”) |

This reproduces the founder Grace pattern: activity spaces assigned; prepared Ceremony layout unlabeled.

## Correction proof (logic — deploy not required)

| Case | Expected after tip |
|---|---|
| Null Ceremony plan + ceremony→Lawn | Fill-null / ensure inherit sets Lawn |
| Explicit Ceremony plan already Lawn; ceremony assignment Lawn→Patio | Plan stays Lawn (`shouldFollowActivitySpaceChange` false when non-null) |
| Follow RPC/update failure after spaces save | `layoutSpaceWarning` toast — not silent `ok: true` only |

Unit coverage: `lib/floor-plans/inherit-space.test.ts`.

## Protected venues

Jen's Fancy Venue / Willow / Meadowbrook / Grace rows were **not** mutated. Fancy appears in the same RO query only as ambient multi-space events — ignored for acceptance fixtures.
