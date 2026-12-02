# Sandbox ECR pin copy/restore proof (2026-12-01)

## Verdict

**`batch-get-image` + `put-image` alone is insufficient** for a separate pin repository when the image is an OCI index (multi-platform) **and** when layer blobs are not already present in the destination repository.

Observed failure modes against `htc-sandbox-release-pins`:

1. Index-only `put-image` → `ReferencedImagesNotFoundException` (child manifests missing).
2. Child-manifest `put-image` without layers → `LayersNotFoundException`.

**Validated mechanism:** `crane copy` (pull layers + manifests + push) source → pin → restore tag.

## Executed (Sandbox only — no delete, no lifecycle, no Production)

| Step | Result |
|---|---|
| Created repo `htc-sandbox-release-pins` (no lifecycle) | OK |
| Source digest | `sha256:0c89eb4db1630a0b5dc0904f2a37b3f78006e2f8ba8c276303938fa47e6e390e` (`96d77dfd…`) |
| `crane copy` → `htc-sandbox-release-pins:pin-validation-96d77dfd` | Same digest; size ≈249MB |
| Platforms | `linux/amd64` (+ attestation `unknown/unknown`) |
| Restore → `htc-sandbox-venue-app:restore-proof-96d77dfd-20261201` | Same digest; non-destructive new tag |
| Source SHA tag retained | `96d77dfd…` still present |

## Implication for Production pin apply

Use **layer-copy** tooling (`crane copy` / equivalent pull-tag-push), not manifest-only `batch-get-image`→`put-image`, when creating recovery copies in a separate repository. Pin repo must have **no lifecycle**. Do not rely on working-repo keep-N alone.

Simulation proof (`ecr-pin-protection-proof.mjs`) remains valid for lifecycle math; it does **not** prove AWS cross-repo layer availability.
