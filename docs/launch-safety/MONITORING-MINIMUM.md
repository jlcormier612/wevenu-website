# Minimum Production monitoring (≤ ~$2/mo)

## 1. Deployment failure

EventBridge rule on ECS deployment failure for `htc-production-*` services → existing or new SNS topic email.

## 2. Unexpected commercial flag / config drift

Metric filter on venue-app logs is insufficient alone (flags live in ECS env).  
Minimum: scheduled read-only check script (GitHub Action daily, no Lambda) comparing live ECS env flags to expected `true`/`real`; workflow failure notifies via GitHub + optional SNS. Cost ≈ $0.

## 3. Slow interactive requests

Application emits `slow_request ms=… path=… status=… class=interactive|scheduler` (pathname only).  
CloudWatch Logs metric filter:

- Pattern: `slow_request class=interactive` (space-delimited tokens)
- Metric: `HTC/Production` / `SlowInteractiveRequest`
- Alarm: `htc-production-slow-interactive-requests` ≥ 5 in 15 minutes → `htc-production-ops-alerts`

Also enabled: EventBridge rule `htc-production-ecs-deployment-failed` → same SNS.

Hourly GitHub workflow `Monitor Production Commercial Flags` fails on flag regression.

Scheduler class spikes are informational (already attributed) — no page-urgency alarm.
