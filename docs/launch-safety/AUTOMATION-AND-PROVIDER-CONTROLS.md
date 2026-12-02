# Automation and external-action safeguards

## Automated testing bounds

Existing: `scripts/qa/_automation-guard.mts`

| Limit | Default |
|---|---|
| Max requests | 40 |
| Max runtime | 90s (Stage 3 acceptance used 240s with explicit override) |

**Gap:** import is voluntary. **Minimal extension (local):** Stage 3 acceptance script imports the guard; add CI grep later to fail scripts under `scripts/qa/*.mts` that hit Sandbox URLs without importing the guard (not enforced in CI yet — document only until authorized).

## Production database mutations

| Path | Control |
|---|---|
| Authorized | Supabase MCP `apply_migration` on `eovxuojwmqqufactxtqq` with explicit founder grant |
| Forbidden | GH Apply Production Migration (no `PRODUCTION_DB_URL`), `db push`, ad-hoc SQL writes without grant |

Confirm string pattern for future scripts: `PRODUCTION_DB_MUTATION_APPROVED`.

## Real external provider actions

| Provider | Existing controls | Gap |
|---|---|---|
| Stripe | Flag gates; Phase 3 refuses non-test key on some paths | Live charge smokes need explicit grant |
| QuickBooks | Queue claim + uncertain-write hold | Live company sync needs grant |
| Twilio | Per-venue provisioning leases | Live customer SMS = onboarding |
| Resend | COMMUNICATION_MODE + secrets | Bulk sends need grant |

Confirm string pattern: `LIVE_PROVIDER_SMOKE_APPROVED`.

## Scheduler job protections (no processor redesign)

See Stage 3 report §A. Summary: supercronic → HTTP → route processors with claim/lease/idempotency. `invoke.sh` does not retry. Deploy/restart may cut in-flight HTTP; reclaim paths exist for scheduled messages / QB / texting.
