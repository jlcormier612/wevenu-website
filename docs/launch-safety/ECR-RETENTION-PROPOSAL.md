# ECR retention — validated mechanism (awaiting apply approval)

## Verdict

**Native keep-last-N alone cannot guarantee protection** under future build accumulation (proof: `scripts/ci/ecr-pin-protection-proof.mjs`).

**Role-prefix lifecycle rules protect digests only while `active-*` / `rollback-*` tags remain on those digests.** Losing the role tag returns the digest to keep-N risk. Multi-tag digests are fine **if** a role tag is present.

### Exact recommended mechanism (smallest reliable)

1. **Pin repository** `htc-release-pins` / Sandbox twin `htc-sandbox-release-pins` with **no lifecycle policy**.  
2. After every successful deploy, **copy the full image** (index + platform manifests + **layers**) of active + rollback digests into the pin repo.  
3. Optionally still apply role tags + keep-40 on working repos for cost control — **pins are source of truth for recovery**.

**Do not use `batch-get-image` → `put-image` alone across repositories.** Sandbox proof (2026-12-01) showed index-only and child-manifest-only puts fail with `ReferencedImagesNotFoundException` / `LayersNotFoundException`. Use `crane copy` (or equivalent pull/tag/push) so layers exist independently in the pin repo. Evidence: `scripts/ci/ecr-pin-sandbox-restore-proof.md`.

This survives unlimited subsequent builds and multi-tag churn on working repos — **because the pin repo holds its own layer blobs**, not merely a manifest pointer into the working repo.

## Inventory (current)

| Env | Role | Working tag | Digest |
|---|---|---|---|
| Sandbox venue | Active | `989ae8e2…` | `sha256:d709a30bcd649e5f6782eae443213b8b3954fa4a7d158bd1264b52a82f1ac666` |
| Sandbox venue | Rollback | `396e0b10…` | `sha256:d67fd42a6d24a7345aa448b7d635c968a0aff50f8cd7dac6a05506a56191cc7e` |
| Prod venue | Active (live) | `b2d77a02…` | `sha256:531463de0fdd0b60d57b7e0dea3ac04a5232b8e7fc263f367b842283b40f4394` |
| Prod venue | Rollback target for RC | `b2d77a02…` / `:46` | same as active until RC rolls |

## Tag management

| Tag | Management |
|---|---|
| Immutable SHA | Push once per build |
| `active-<env>-<service>` | Move to new digest after healthy deploy |
| `rollback-1-<env>-<service>` | Previous active digest |
| Pin repo tags | `sandbox-venue-active`, `sandbox-venue-rollback-1`, `prod-venue-active`, `prod-venue-rollback-1` |

## Storage cost

Pinning 4–8 venue/marketing/workspace/scheduler digests ≈ few hundred MB to ~2 GB worst case if layers do not dedupe across repos. At ECR rates this is typically **≪ $1/mo** incremental vs current uncontrolled Sandbox growth. Working-repo keep-40 still reduces the large untagged/SHA sprawl.

## Recovery

1. Confirm pin repo still has required digest (`crane digest` / `describe-images`).  
2. `crane copy` pin → working repo with release SHA tag (layers already in pin).  
3. ECS service-only roll to that image via **Deploy Production Venue Only** with `expected_digest` + `allow_rollback=true` if older.

## Proof executed

1. **Lifecycle math (simulation):** `node scripts/ci/ecr-pin-protection-proof.mjs` — keep-30 fails under 200 newer tags; role-prefix keeps active/rollback while tagged; pin set survives after role tags removed.  
2. **AWS Sandbox restoration (non-destructive):** created `htc-sandbox-release-pins`; `crane copy` of `sha256:0c89eb4…` → `pin-validation-96d77dfd`; restored to `htc-sandbox-venue-app:restore-proof-96d77dfd-20261201`; digest + `linux/amd64` verified; source tag retained; no deletes / no lifecycle / no Production. See `scripts/ci/ecr-pin-sandbox-restore-proof.md`.

## Do not apply yet (Production)

No Production pin-repo populate, `put-lifecycle-policy`, or working-repo lifecycle change until founder approves. Sandbox pin repo already exists for validated recovery copies.
