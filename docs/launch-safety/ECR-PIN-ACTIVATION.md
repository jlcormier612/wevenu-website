# ECR protected-image activation (crane copy)

**Status:** Sandbox mechanism **validated**; Production apply **awaits founder authorization**.  
**Do not** delete images, apply working-repo lifecycle changes, or populate Production pins until approved.

## Proven mechanism

Use **`crane copy`** (script: `scripts/ci/ecr-pin-release-images.sh`; workflow: **ECR Pin Release Images**).

`batch-get-image` → `put-image` alone **fails** across repositories (missing child manifests / layers). Sandbox proof 2026-12-01: `scripts/ci/ecr-pin-sandbox-restore-proof.md`.

## What gets protected

For **each** required service (`venue`, `marketing`, `workspace`, `scheduler`) in each env:

| Role | Pin tag | Source |
|---|---|---|
| Active | `{env}-{service}-active` | Digest currently serving (or just deployed) |
| Rollback | `{env}-{service}-rollback-1` | Prior known-good digest (preflight-verified before replace) |

Pin repositories (no lifecycle policy — enforced by workflow):

| Env | Pin repo |
|---|---|
| Sandbox | `htc-sandbox-release-pins` (**exists**) |
| Production | `htc-release-pins` (**create on activation**) |

Working-repo lifecycle (e.g. Sandbox keep-30) **cannot** remove pin copies because layers live in the pin repo.

## Release-workflow integration

1. **Build Production Venue Image** → capture digest `D` (no ECS).  
2. Founder authorizes `D`.  
3. **Deploy Production Venue Only** verifies rollback digest exists **before** roll; deploys `repo@D`.  
4. Immediately after healthy deploy, run **ECR Pin Release Images** with:
   - `confirm=PIN_ECR_RELEASE_IMAGES`
   - `environment=production` (or sandbox)
   - `service=venue` (repeat for other services when those deploys occur)
   - `active_digest=<new serving digest>`
   - `rollback_digest=<previous serving digest>`
5. Verify pin tags resolve to the same digests + `linux/amd64`.

Deploy workflows must **not** treat mutable tags as the recovery source of truth.

## Retention / unbounded growth control

Pin repo has **no automatic expire**. Growth control is **explicit quarterly founder review**:

| Rule | Action |
|---|---|
| Keep | Current `{env}-{service}-active` and `-rollback-1` for all four services |
| Optional keep | Last commercial launch digest tag `launch-{yyyy-mm-dd}-{service}` (manual) |
| Remove only with grant | Older pin tags after review — **never** delete the live active/rollback pair |

Estimated steady state: ≤ ~8–16 pinned digests/env (active+rollback × ≤4 services, plus rare launch pins). Incremental ECR storage typically **≪ $1–3/mo** after layer dedupe within the pin repo.

## Exact Production activation steps (authorize separately)

1. Create ECR repo `htc-release-pins` (AES256, scan optional, **no lifecycle**).  
2. For each Prod service, resolve current serving digest + chosen rollback digest from ECS/ECR.  
3. Dispatch **ECR Pin Release Images** once per service (`PIN_ECR_RELEASE_IMAGES`).  
4. Confirm `crane digest` / `describe-images` on pin tags; confirm `get-lifecycle-policy` fails (none).  
5. Add post-deploy runbook checklist item to every service-only Production deploy (already summarized in deploy workflow).  
6. Calendar: quarterly pin-tag review.

## Exact Sandbox activation (optional now)

Repo `htc-sandbox-release-pins` already holds venue validation pin. To complete Sandbox for all services, dispatch the workflow four times with current active digests and prior rollback digests — **only when founder authorizes** Sandbox pin population beyond the venue proof.

## Cost estimate

| Item | Estimate |
|---|---|
| Pin storage (Prod+Sandbox, ~2–4 GB worst case) | typically **<$1–3/mo** |
| Workflow minutes | negligible |
| No extra AWS product required | — |
