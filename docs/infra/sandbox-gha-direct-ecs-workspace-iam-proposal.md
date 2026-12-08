# Sandbox GHA direct-ECS Workspace IAM proposal

**Scope:** Extend `htc-sandbox-github-actions-deploy` / `HtcSandboxDeploy` only.
**No Production IAM changes.**

## Delta

1. `EcrDescribeImagesForVerification` — add `repository/htc-sandbox-workspace` (keep venue-app).
2. `EcsWorkspaceOnlyUpdateService` — `ecs:UpdateService` on `service/htc-sandbox/htc-sandbox-workspace` only.
3. `EcsRegisterTaskDefinitionForWorkspaceRolls` — `ecs:RegisterTaskDefinition` on `task-definition/htc-sandbox-workspace:*` only.

Existing `PassSandboxEcsTaskRolesForVenueRolls` already covers the shared Sandbox ECS task/execution roles used by Workspace; no PassRole expansion.

## Non-goals

- No Marketing/Scheduler `UpdateService`
- No Production role/resource changes
- No OIDC trust changes
