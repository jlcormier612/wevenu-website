import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

function source(path: string) {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

describe("team / owner invite UX", () => {
  it("drops the one-pending-owner unique index and unlocks HQ invite lifecycle", () => {
    const migration = source(
      "supabase/migrations/20270422010000_team_invite_multi_owner_hq_resend.sql",
    );
    assert.match(migration, /drop index if exists public\.venue_staff_one_pending_owner_invite/);
    assert.match(migration, /hq_operator_protect_staff_identity/);
    assert.match(migration, /new\.is_owner is distinct from old\.is_owner/);
    assert.doesNotMatch(
      migration,
      /owner_invite_pending is distinct from old\.owner_invite_pending/,
    );
  });

  it("keeps Resend for pending owners and staff invitations", () => {
    const owners = source("components/settings/venue-owners-section.tsx");
    const roster = source("components/settings/team-roster.tsx");
    const actions = source("app/(app)/settings/team/actions.ts");
    const service = source("lib/team/service.ts");

    assert.match(owners, /canResendInvite/);
    assert.match(owners, /owner-resend-invite/);
    assert.match(roster, /canResendOwner/);
    assert.match(roster, /staff-resend-invite/);
    assert.match(actions, /resendTeamInviteAction/);
    assert.match(service, /export async function resendStaffInvitation/);
    assert.match(service, /Resend rotates the invite token/);
  });

  it("join creates auth user + set-password instead of login-only dead end", () => {
    const joinPage = source("app/join/page.tsx");
    const joinActions = source("app/join/actions.ts");
    const service = source("lib/team/service.ts");
    const panel = source("components/team/team-join-unauth-panel.tsx");
    const form = source("components/team/team-join-signup-form.tsx");

    assert.match(joinPage, /TeamJoinUnauthPanel/);
    assert.doesNotMatch(joinPage, /redirect\(`\/login\?\$\{login/);
    assert.match(panel, /Create account &amp; join|Create account & join/);
    assert.match(form, /SignupLegalConsent/);
    assert.match(form, /audience="venue"/);
    assert.match(joinActions, /createTeamAccountAndAcceptAction/);
    assert.match(joinActions, /requireSignupLegalAccepted\(\s*"venue"/);
    assert.match(joinActions, /recordVenueSubscriptionLegalAcceptances/);
    assert.match(service, /admin\.auth\.admin\.createUser/);
    assert.match(service, /createTeamAccountAndAccept/);
    assert.match(service, /signInWithPassword/);
  });
});
