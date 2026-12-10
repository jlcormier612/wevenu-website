# HQ operator Setup Hub context — local evidence

Base: `16156529afe3b9ad5a890a77e8b6f66f5a1fe9f5` (`origin/main`)
Branch: `fix/hq-operator-setup-hub-context`

## Production read-only check (2026-12-10)

Temporary membership `17aedd73-68c1-448a-8946-2e24c3631884` remains active:

- venue: Oehme Oasis `dbb1943f-6c39-41de-9614-bfe6cb8727c5`
- user: Jennifer `dac1ff14-a0d2-427a-b688-cf0eb17eb3c5`
- email: `jennifer@hellotocheers.com`
- role: `manager`
- `is_owner`: false
- `is_active`: true
- `access_title`: manager

Jennifer's Meadowbrook membership `db37c309-79e9-4963-842f-e6e7f9f9aa81` remains active owner.
Active venue context remains Meadowbrook `d75f9b72-8ee2-4d99-9cef-a1158e9c96e7`.

Oehme owner remains Ronelle `75dd57a3-936c-41ef-8b4f-488975813577`.
Oehme staff currently contains only the temporary manager row. No owner membership exists yet.

The replacement session end path deletes `hq_operator_venue_context` and clears `htc_operator_venue`. It does not change `venue_staff`. The previous Configure path created the temporary membership; the previous end path deactivated matching non-owner staff rows and was not exposed in the operator panel.

This membership was not modified. Removal is prepared for the Production correction review and still needs founder approval before any Production write.

## Sandbox

Oehme Oasis is not present in Sandbox. Live Setup Hub verification against the provisioned Oehme account therefore cannot run in Sandbox without copying the Production customer account. No Sandbox writes were made.

## Screenshots

- `01-operator-configure-banner.png`
- `02-operator-configure-banner-mobile.png`

These are local renders of the operator banner copy and return action. They are not a live authenticated Setup Hub session.
