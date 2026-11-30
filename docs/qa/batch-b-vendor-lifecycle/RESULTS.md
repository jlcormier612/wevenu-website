# Batch B — Vendor lifecycle acceptance results (Sandbox)

**Date:** 2026-11-30  
**App:** `https://app.sandbox.hellotocheers.com`  
**Fixture:** `[DISPOSABLE] JF Maple Grove Hall` (`c8e64c28…`)  
**Harness:** `accept-sandbox.mts` → `results.json`  
**Prod mutate:** **NONE** — STOP before vendor Prod migration/deploy

## Summary

| PASS | LIMITED | FAIL |
|---:|---:|---:|
| 7 | 7 | 0 |

## Matrix

| # | Capability | Result | Evidence |
|---|---|---|---|
| 1 | Library schema + RPC parity | **PASS** | vendors + relationships tables populated; prior parity retained |
| 2 | Global vendor identity + relationships | **PASS** | Maple Grove has active relationship |
| — | Natural Vendors nav | **PASS** | Dashboard → Vendors |
| 5 | Venue library / preferred UI | **PASS** | `shots/01-venue-vendors.png` |
| 3 | Invite UI discoverable | **LIMITED** | No Invite control on first paint — may be nested |
| 3b | Claim + registration full path | **LIMITED** | Needs disposable claim token + vendor session (no shared password rotation) |
| 4 | Vendor auth entry | **PASS** | `/vendor/login` email/password + forgot (`shots/02-vendor-login.png`) |
| 6 | Client vendor discovery | **PASS** | Maya portal Vendors section (`shots/03-client-vendors.png`) |
| 7 | Event assignment / participation | **LIMITED** | Needs claimed vendor session |
| 8 | Event info / schedules / responsibilities | **LIMITED** | Depends on #7 |
| 9 | Documents + communications | **LIMITED** | Needs claimed vendor Docs/message path |
| 10 | Cross-venue isolation fixture | **PASS** | Second disposable venue present for negative tests |
| 11 | Vendor data export | **LIMITED** | Not on venue Vendors first paint; client portal shows “Export my data” |
| 12 | Full venue→client→vendor journey | **LIMITED** | Entry points proven; claim→assign→participate not closed |

## Next authorized work (still local/Sandbox)

1. Disposable invite → claim → vendor password session (no shared-account rotation).  
2. Assign to disposable event; accept vendor home depth.  
3. Docs share + bounded messaging.  
4. Explicit cross-venue negative browser proof.  
5. Locate or document export surface.

**Do not** Production-migrate or Production-deploy vendor work until founder reviews this partial matrix and the consolidated correction PR.
