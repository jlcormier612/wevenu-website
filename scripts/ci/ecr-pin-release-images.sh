#!/usr/bin/env bash
# Pin active + rollback images into a no-lifecycle pin repository via crane copy.
# Proven in Sandbox 2026-12-01: batch-get/put alone is insufficient; crane copies layers.
#
# Usage:
#   ./scripts/ci/ecr-pin-release-images.sh \
#     --registry 405254329873.dkr.ecr.us-east-1.amazonaws.com \
#     --pin-repo htc-sandbox-release-pins \
#     --source-repo htc-sandbox-venue-app \
#     --active-digest sha256:... \
#     --rollback-digest sha256:... \
#     --service venue \
#     --env sandbox
#
# Does not delete images. Does not modify source lifecycle policies.
set -euo pipefail

REGISTRY=""
PIN_REPO=""
SOURCE_REPO=""
ACTIVE_DIGEST=""
ROLLBACK_DIGEST=""
SERVICE=""
ENV_NAME=""
CRANE="${CRANE:-crane}"

while [ $# -gt 0 ]; do
  case "$1" in
    --registry) REGISTRY="$2"; shift 2 ;;
    --pin-repo) PIN_REPO="$2"; shift 2 ;;
    --source-repo) SOURCE_REPO="$2"; shift 2 ;;
    --active-digest) ACTIVE_DIGEST="$2"; shift 2 ;;
    --rollback-digest) ROLLBACK_DIGEST="$2"; shift 2 ;;
    --service) SERVICE="$2"; shift 2 ;;
    --env) ENV_NAME="$2"; shift 2 ;;
    --crane) CRANE="$2"; shift 2 ;;
    *) echo "Unknown arg: $1" >&2; exit 2 ;;
  esac
done

for v in REGISTRY PIN_REPO SOURCE_REPO ACTIVE_DIGEST ROLLBACK_DIGEST SERVICE ENV_NAME; do
  if [ -z "${!v}" ]; then
    echo "::error::missing $v" >&2
    exit 2
  fi
done

if ! command -v "$CRANE" >/dev/null 2>&1; then
  echo "::error::crane not found (set CRANE= or install go-containerregistry crane)" >&2
  exit 2
fi

pin_one() {
  local role="$1" digest="$2"
  local tag="${ENV_NAME}-${SERVICE}-${role}"
  local src="${REGISTRY}/${SOURCE_REPO}@${digest}"
  local dst="${REGISTRY}/${PIN_REPO}:${tag}"
  echo "Pinning $role $src -> $dst"
  "$CRANE" copy "$src" "$dst"
  local got
  got=$("$CRANE" digest "$dst")
  if [ "$got" != "$digest" ]; then
    echo "::error::pin digest mismatch for $tag: got $got want $digest" >&2
    exit 1
  fi
  # Require linux/amd64 when index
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

pin_one active "$ACTIVE_DIGEST"
pin_one rollback-1 "$ROLLBACK_DIGEST"
echo "PIN_COMPLETE env=$ENV_NAME service=$SERVICE pin_repo=$PIN_REPO"
