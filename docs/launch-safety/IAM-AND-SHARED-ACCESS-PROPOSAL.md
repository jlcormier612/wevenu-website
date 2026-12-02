# IAM and shared founder access — proposal only

**Do not apply until founders complete the personal steps below and verify break-glass.**

## Confirmed current practice

Jennifer has repeatedly authenticated with her personal credentials so Cursor can operate on her Mac. Shared founder authentication is an **operational fact**, not a hypothetical.

## How Cursor obtains AWS AdministratorAccess today

1. Local AWS CLI default profile (`~/.aws/credentials`) holds a long-lived access key for IAM user **`jlcormier`**.
2. That user is in IAM group **`Admin`** with managed policy **`AdministratorAccess`**.
3. Cursor agent shell inherits this profile automatically (`aws sts get-caller-identity` → `arn:aws:iam::405254329873:user/jlcormier`).
4. Policy simulation: **allowed** to `iam:CreateAccessKey`, `iam:AttachUserPolicy`, `ecs:UpdateService`, `cloudformation:ExecuteChangeSet`, `secretsmanager:GetSecretValue` (Production secrets path included in simulation).
5. No SSO/`credential_process`/MFA device requirement is configured on this profile.

**Plain English:** Cursor is not “hacking” AWS. It is using Jennifer’s/admin-capable AWS key that is already configured on this Mac. With that key it can change Production, create new keys for itself, and read secrets — **outside** GitHub deploy workflows.

## Other services where Cursor rides Jennifer’s identity

| Service | Mechanism (no secret values) | Needed for Cursor engineering? | Risk | Separate identity available? |
|---|---|---|---|---|
| **AWS** | Local `jlcormier` access key + Admin group | Read-only diagnostics + Sandbox deploy via GH preferred | **Critical** — full Prod bypass | Create `htc-cursor-eng` user/role |
| **GitHub** | `gh` auth as `jlcormier612` (keyring token, `repo` scope) | Yes for PRs/workflow dispatch | Can dispatch workflows; cannot alone pass Environment reviewers if configured | Fine; keep Environment required reviewers as Jennifer/Ron |
| **Supabase Sandbox** | `.env.local` has URL, anon, **service role** | Local/Sandbox QA | Service role = full Sandbox DB | Prefer anon+user session for browser; service role only in guarded scripts |
| **Supabase Production** | MCP plugin can act as authenticated Supabase user (browser/GitHub OAuth sessions observed) | Prod migration MCP when authorized | If session is founder-owned, Cursor may apply migrations when tools are available | Use separate Supabase member with restricted roles; keep founder owners |
| **Browser sessions** | Cursor IDE browser tabs (app login, GitHub/Supabase OAuth) | Sometimes for acceptance | Session cookies usable while open | Close founder dashboards when done; use eng logins |
| **Stripe/Twilio/etc.** | Not in `.env.local` key list for this worktree (only Supabase keys named) | Rare | Live provider secrets mainly in AWS SM — reachable via Admin AWS today | Keep secrets SM-only; deny eng GetSecretValue |

## Permission separation (target)

| Identity | Purpose | AWS | Notes |
|---|---|---|---|
| `htc-cursor-eng` | Routine Cursor on Jennifer’s Mac | Attach `htc-engineering-readonly-proposal.json` (+ optional Sandbox ECR push if needed) | **Deny** ECS update, CFN execute, IAM, secret read |
| GitHub OIDC `htc-production-github-actions-deploy` | Approved Prod deploys | Existing scoped role | Unchanged |
| GitHub OIDC Sandbox deploy role | Sandbox deploys | Existing | Unchanged |
| ECS task roles | Runtime | Existing | Unchanged |
| Jennifer founder | Emergency + Environment approval | MFA break-glass Admin role **or** retained Admin on a **non-default** profile | Not the Cursor default |
| Ron founder | Independent recovery | Separate MFA break-glass | Must not share Cursor default key |

## Policy simulation (current Admin user)

Observed on `jlcormier`: CreateAccessKey **allowed**, AttachUserPolicy **allowed**, UpdateService **allowed**, ExecuteChangeSet **allowed**, GetSecretValue **allowed**.

Expected after cutover for `htc-cursor-eng` readonly policy: those mutation/secret actions **denied**; Describe/Get metrics/logs **allowed**.

## Migration sequence (founders personally)

1. **Ron** creates his own AWS user with MFA and Admin/break-glass (or confirms he already has independent console access).  
2. **Jennifer** creates IAM user `htc-cursor-eng`, attaches readonly proposal policy, creates one access key.  
3. Jennifer adds `~/.aws/credentials` profile `[htc-cursor-eng]` and sets `[default]` to that profile **or** `AWS_PROFILE=htc-cursor-eng` in Cursor terminal settings.  
4. Verify: `aws sts get-caller-identity` → eng user; `aws ecs update-service ...` → **AccessDenied**.  
5. Verify break-glass: Jennifer can still assume/admin via MFA console profile that Cursor does **not** use by default.  
6. Only then deactivate the long-lived Admin access key currently in default profile (do not delete until both founders confirm login).  
7. Revoke/close unnecessary Supabase dashboard sessions; ensure Production MCP uses least privilege.  
8. Rotate Sandbox service role key only if it may have leaked beyond this Mac — **not** staff login passwords.

## Rollback

Re-enable previous Admin access key (if only deactivated) or re-attach Admin group to eng user temporarily. Keep second founder online during cutover.

## Cost

$0 — IAM users/policies are free. No new paid accounts required.

## Bypass resistance

After cutover, Cursor default credentials cannot Edit Prod ECS/CFN/IAM/secrets. Remaining bypasses to close: founder browser sessions left logged in, GH Environment without reviewers, Supabase owner session in MCP. Address those in the same cutover window.
