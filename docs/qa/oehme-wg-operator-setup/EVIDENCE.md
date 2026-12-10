# HQ operator Setup Hub context — authenticated local evidence

Branch: `fix/hq-operator-setup-hub-context`
PR: https://github.com/jlcormier612/wevenu-website/pull/279
Base commit before the owner-equivalent revisions: `3931b15bef6d88debb77a13625f2ebd8aea61db4`

## Production membership removal

Accidental manager membership `17aedd73-68c1-448a-8946-2e24c3631884` is absent.

Read-only recheck:

- Jennifer staff remains Meadowbrook owner `db37c309-79e9-4963-842f-e6e7f9f9aa81`
- Active venue context remains Meadowbrook `d75f9b72-8ee2-4d99-9cef-a1158e9c96e7`
- Oehme owner remains Ronelle `75dd57a3-936c-41ef-8b4f-488975813577`
- Oehme staff is empty
- Ronelle staff is empty
- Enrollment `5824fedc-f450-47fd-a3d3-ce4d0eec95ed` remains `provisioned` / `waiting`
- `access_email_sent_at` remains null
- Activation token remains absent
- Oehme `updated_at` remains `2026-12-10T02:24:33.269165+00:00`
- Meadowbrook `updated_at` remains `2026-11-28T20:14:16.926427+00:00`

## Sandbox

Oehme Oasis is not present in Sandbox. The revised operator flow was exercised against a disposable local venue fixture because this revision is not deployed.

## Authenticated local demonstration

Local Supabase plus the venue app, signed in as a disposable HQ owner operator whose ordinary venue is Meadowbrook Valley Venue.

Configure opened Setup Hub on Oehme Oasis Wedding & Events. The banner read `Configuring venue: Oehme Oasis Wedding & Events` and stayed visible on venue-scoped pages.

Pages that stayed on Oehme:

- `/setup-hub`
- `/setup-hub/make-htc-yours`
- `/settings/business`
- `/settings/billing`
- `/settings/integrations`
- `/settings/team`
- `/settings/availability`
- `/dashboard`
- `/setup-hub/take-a-look`

Billing, integrations, team, settings, and availability loaded the owner workspace for Oehme. No operator-only denial was shown.

Saving venue phone `(555) 0142` persisted on Oehme. Reload showed `(555) 0142`. Meadowbrook phone remained `555-0101`, and Meadowbrook `updated_at` stayed `2026-12-10T17:02:11.705967+00:00`.

Finish readiness declared `ready_to_invite_couples` on the Oehme Setup Hub state, recorded the operator as declarer, and enabled Finish setup. Finish setup opened the Oehme dashboard while the operator banner remained. Customer access email was not sent. Enrollment stayed `provisioned` / `waiting`, with `access_email_sent_at` null and no activation token.

No operator membership and no owner membership existed on Oehme during configuration. The operator's only staff row remained the Meadowbrook owner membership. Ordinary active venue context stayed Meadowbrook throughout configuration.

Return to White Glove workspace ended the operator context. Dashboard and Business & Brand then showed Meadowbrook Valley Venue, with no operator banner. Meadowbrook phone remained `555-0101`.

PR #279 still shows `Owner relationship/membership is missing.` on the HQ workspace because the handoff readiness correction lives on PR #280. The corrected evaluator, run against this same provisioned fixture before activation, returned no readiness issues while owner membership was absent.

## Screenshots

- `03-after-login.png`
- `04-hq-oehme-workspace.png`
- `05-setup-hub-oehme.png`
- `06-setup-hub-make-htc-yours.png`
- `06-settings-business.png`
- `06-settings-billing.png`
- `06-settings-integrations.png`
- `06-settings-team.png`
- `06-settings-availability.png`
- `06-dashboard.png`
- `06-setup-hub-take-a-look.png`
- `07-saved-oehme-phone.png`
- `07b-reloaded-oehme-phone.png`
- `07c-finish-readiness.png`
- `07d-finish-setup-dashboard.png`
- `08-returned-to-hq.png`
- `09-meadowbrook-after-return.png`
- `10-meadowbrook-settings-after-return.png`
- `local-demo-evidence.json`
- `local-readiness-evidence.json`
