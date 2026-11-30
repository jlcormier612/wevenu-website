#!/usr/bin/env bash
# Fail a deploy if approved commercial runtime flags are not true/real.
# Durable SoR for service-only rolls = current ECS task definition env
# (cloned image-only). Full-stack deploys must pass GH production vars=true.
set -euo pipefail

CLUSTER="${1:?cluster}"
SERVICE="${2:?service}"
REQUIRED_TRUE=(
  PRICING_LAUNCH_V1
  PRICING_FOUNDER_V1
  PRICING_WEVEN_V1
  PRICING_GROUP_V1
  REFERRAL_PROGRAM_V1
  REFERRAL_REWARD_ISSUE
  TIER_UPGRADE_APPLY_STRIPE
  TIER_UPGRADE_SEND_NOTICE
)

TD=$(aws ecs describe-services --cluster "$CLUSTER" --services "$SERVICE" \
  --query 'services[0].taskDefinition' --output text)
echo "verify_flags service=$SERVICE td=$TD"

python3 - "$TD" <<'PY'
import json, subprocess, sys
td_arn = sys.argv[1]
raw = subprocess.check_output([
    "aws", "ecs", "describe-task-definition",
    "--task-definition", td_arn, "--output", "json",
], text=True)
td = json.loads(raw)["taskDefinition"]
env = {
    e["name"]: e["value"]
    for e in td["containerDefinitions"][0].get("environment", [])
}
required = [
    "PRICING_LAUNCH_V1",
    "PRICING_FOUNDER_V1",
    "PRICING_WEVEN_V1",
    "PRICING_GROUP_V1",
    "REFERRAL_PROGRAM_V1",
    "REFERRAL_REWARD_ISSUE",
    "TIER_UPGRADE_APPLY_STRIPE",
    "TIER_UPGRADE_SEND_NOTICE",
]
failed = False
for key in required:
    val = env.get(key)
    print(f"  {key}={val}")
    if val != "true":
        print(f"::error::{key} must be true (got {val!r}) — refusing deploy that would regress Batch A")
        failed = True
cm = env.get("COMMUNICATION_MODE")
print(f"  COMMUNICATION_MODE={cm}")
if cm != "real":
    print(f"::error::COMMUNICATION_MODE must be real (got {cm!r})")
    failed = True
sys.exit(1 if failed else 0)
PY

echo "commercial_flags_ok service=$SERVICE"
