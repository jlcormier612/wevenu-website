#!/usr/bin/env bash
# Pin images into a no-lifecycle pin repository via crane copy.
# Proven in Sandbox 2026-12-01: batch-get/put alone is insufficient; crane copies layers.
#
# Modes:
#   active-rollback (default): writes {env}-{service}-active and -rollback-1
#   candidate: writes ONLY {env}-{service}-candidate-{label} — never touches active/rollback tags
#
# Usage (active-rollback):
#   ./scripts/ci/ecr-pin-release-images.sh \
#     --registry ... --pin-repo ... --source-repo ... \
#     --active-digest sha256:... --rollback-digest sha256:... \
#     --service venue --env production
#
# Usage (candidate):
#   ./scripts/ci/ecr-pin-release-images.sh \
#     --mode candidate --registry ... --pin-repo ... --source-repo ... \
#     --candidate-digest sha256:... --candidate-label d35df0d4 \
#     --service venue --env production
#
# Does not delete images. Does not modify source lifecycle policies.
set -euo pipefail

REGISTRY=""
PIN_REPO=""
SOURCE_REPO=""
ACTIVE_DIGEST=""
ROLLBACK_DIGEST=""
CANDIDATE_DIGEST=""
CANDIDATE_LABEL=""
SERVICE=""
ENV_NAME=""
MODE="active-rollback"
CRANE="${CRANE:-crane}"

while [ $# -gt 0 ]; do
  case "$1" in
    --registry) REGISTRY="$2"; shift 2 ;;
    --pin-repo) PIN_REPO="$2"; shift 2 ;;
    --source-repo) SOURCE_REPO="$2"; shift 2 ;;
    --active-digest) ACTIVE_DIGEST="$2"; shift 2 ;;
    --rollback-digest) ROLLBACK_DIGEST="$2"; shift 2 ;;
    --candidate-digest) CANDIDATE_DIGEST="$2"; shift 2 ;;
    --candidate-label) CANDIDATE_LABEL="$2"; shift 2 ;;
    --service) SERVICE="$2"; shift 2 ;;
    --env) ENV_NAME="$2"; shift 2 ;;
    --mode) MODE="$2"; shift 2 ;;
    --crane) CRANE="$2"; shift 2 ;;
    *) echo "Unknown arg: $1" >&2; exit 2 ;;
  esac
done

for v in REGISTRY PIN_REPO SOURCE_REPO SERVICE ENV_NAME MODE; do
  if [ -z "${!v}" ]; then
    echo "::error::missing $v" >&2
    exit 2
  fi
done

case "$MODE" in
  active-rollback)
    for v in ACTIVE_DIGEST ROLLBACK_DIGEST; do
      if [ -z "${!v}" ]; then
        echo "::error::missing $v for mode=active-rollback" >&2
        exit 2
      fi
    done
    ;;
  candidate)
    for v in CANDIDATE_DIGEST CANDIDATE_LABEL; do
      if [ -z "${!v}" ]; then
        echo "::error::missing $v for mode=candidate" >&2
        exit 2
      fi
    done
    if ! echo "$CANDIDATE_LABEL" | grep -Eq '^[0-9a-f]{7,40}$'; then
      echo "::error::candidate-label must be 7-40 hex chars (release identity)" >&2
      exit 2
    fi
    ;;
  *)
    echo "::error::mode must be active-rollback or candidate" >&2
    exit 2
    ;;
esac

if ! command -v "$CRANE" >/dev/null 2>&1; then
  echo "::error::crane not found (set CRANE= or install go-containerregistry crane)" >&2
  exit 2
fi

# Refuse any tag that would overwrite protected active/rollback names in candidate mode.
assert_not_protected_tag() {
  local tag="$1"
  case "$tag" in
    *-active|*-rollback-1)
      echo "::error::refusing to write protected pin tag $tag in this invocation" >&2
      exit 1
      ;;
  esac
}

pin_one() {
  local role="$1" digest="$2"
  local tag="${ENV_NAME}-${SERVICE}-${role}"
  local src="${REGISTRY}/${SOURCE_REPO}@${digest}"
  local dst="${REGISTRY}/${PIN_REPO}:${tag}"
  if [ "$MODE" = "candidate" ]; then
    assert_not_protected_tag "$tag"
  fi
  echo "Pinning $role $src -> $dst"
  "$CRANE" copy "$src" "$dst"
  local got
  got=$("$CRANE" digest "$dst")
  if [ "$got" != "$digest" ]; then
    echo "::error::pin digest mismatch for $tag: got $got want $digest" >&2
    exit 1
  fi
  if "$CRANE" manifest "$dst" | python3 -c '
import json,sys
m=json.load(sys.stdin)
kids=m.get("manifests") or []
if kids:
  assert any((c.get("platform") or {}).get("architecture")=="amd64" for c in kids), "linux/amd64 required"
print("platform_ok")
'; then
    echo "OK $tag @ $got"
  fi
}

if [ "$MODE" = "candidate" ]; then
  pin_one "candidate-${CANDIDATE_LABEL}" "$CANDIDATE_DIGEST"
  echo "PIN_COMPLETE mode=candidate env=$ENV_NAME service=$SERVICE pin_repo=$PIN_REPO label=$CANDIDATE_LABEL"
else
  pin_one active "$ACTIVE_DIGEST"
  pin_one rollback-1 "$ROLLBACK_DIGEST"
  echo "PIN_COMPLETE mode=active-rollback env=$ENV_NAME service=$SERVICE pin_repo=$PIN_REPO"
fi
