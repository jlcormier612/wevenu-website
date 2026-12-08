# Sandbox GHA direct-ECS Venue IAM proposal

**Status:** Proposal only — do not apply until founder approval.  
**Source of truth:** `infra/htc-github-oidc.json` → CloudFormation stack `htc-github-oidc` → role `htc-sandbox-github-actions-deploy` / policy `HtcSandboxDeploy`.  
**Apply mechanism (established):** Manual `aws cloudformation deploy` of `infra/htc-github-oidc.json` to stack `htc-github-oidc` with `CAPABILITY_NAMED_IAM`. GitHub Actions cannot self-expand this role.

## Why

Production Venue-only deploys use direct ECS (`RegisterTaskDefinition` + `UpdateService`). Sandbox GHA today is ECS **read-only** for verification and mutates compute only via CloudFormation. That blocks the established Sandbox-first, digest-pinned, Venue-only release sequence without touching sibling services through the shared stack.

## Actions evaluated

| Action | Needed? | Scope | Justification |
|---|---|---|---|
| `ecs:UpdateService` | **Yes** | `service/htc-sandbox/htc-sandbox-venue-app` only | Activate a new Venue task definition revision. Must not cover Marketing/Workspace/Scheduler. |
| `ecs:RegisterTaskDefinition` | **Yes** | `arn:…:task-definition/htc-sandbox-venue-app:*` | SAR lists `task-definition` as a required resource type for `RegisterTaskDefinition`. Scope to the Sandbox Venue family only (all revisions via `:*`). |
| `ecs:DescribeTaskDefinition` | Already present | `*` | Read live TD before register; verify after deploy. |
| `ecs:DescribeServices` / `DescribeTasks` / `ListTasks` | Already present; **ListTasks also needs container-instance** | Sandbox cluster/service/task **and** `container-instance/htc-sandbox/*` | Stability, serving-digest agreement, and sibling-unchanged checks. Live deploy failed without `container-instance` because IAM evaluates `ListTasks` against that resource type. |
| `iam:PassRole` (ECS task roles) | **Yes** | `htc-sandbox-ecs-task-execution`, `htc-sandbox-ecs-task` only; condition `iam:PassedToService=ecs-tasks.amazonaws.com` | Required when registering a task definition that references those roles. Does **not** broaden PassRole to the CFN execution role path. |
| `ecs:DeregisterTaskDefinition` | **No** | — | Production Venue-only deploy workflow registers a new revision and updates the service; it does **not** deregister. Rollback re-deploys the prior digest via the same register+update path. Omit. |
| `ecs:TagResource` | **No** | — | Current Sandbox Venue TD has no tags; Production Venue-only workflow does not tag. Omit. |
| Extra ECR push actions | **No for this IAM change** | — | Build already uses existing `EcrAuth` + `EcrPushScoped` (includes `htc-sandbox-venue-app`) + `EcrCiBasesMirror` + live `EcrDescribeImagesForVerification` on the Venue repo. |

## Explicit non-goals

- No Production role or Production resource ARNs.
- No `ecs:UpdateService` on Marketing, Workspace, or Scheduler.
- No new IAM roles, users, or OIDC trust changes.
- No CloudFormation permission expansion (existing CFN statements remain for legacy full-stack / marketing / workspace-only paths until separately retired).

## Apply command (after approval — not part of this task)

```bash
aws cloudformation deploy \
  --template-file infra/htc-github-oidc.json \
  --stack-name htc-github-oidc \
  --capabilities CAPABILITY_NAMED_IAM
```

If the account uses an existing OIDC provider parameter, preserve the same `--parameter-overrides ExistingOidcProviderArn=...` used at last bootstrap.

## Verification after apply (read-only)

Confirm live `HtcSandboxDeploy` includes the three new Sids and that `UpdateService` resource is only the Venue service ARN. Do not dispatch a deploy from the IAM change alone.
