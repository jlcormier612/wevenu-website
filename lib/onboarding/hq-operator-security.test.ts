import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("HQ operator security corrections", () => {
  const sql = readFileSync(
    "supabase/migrations/20270412140000_hq_operator_security_audit.sql",
    "utf8",
  );

  it("revokes enrollment execution from anon, authenticated, and public", () => {
    for (const signature of [
      "public.provision_enrollment_venue(uuid, uuid, boolean)",
      "public.activate_venue_enrollment(text, uuid)",
      "public.activate_venue_enrollment(text, uuid, boolean, text, text)",
    ]) {
      assert.match(sql, new RegExp(`revoke all on function ${signature.replace(/[()]/g, "\\$&")} from public;`));
      assert.match(sql, new RegExp(`revoke all on function ${signature.replace(/[()]/g, "\\$&")} from anon;`));
      assert.match(sql, new RegExp(`revoke all on function ${signature.replace(/[()]/g, "\\$&")} from authenticated;`));
      assert.match(sql, new RegExp(`grant execute on function ${signature.replace(/[()]/g, "\\$&")} to service_role;`));
    }
  });

  it("raises valid permission errors for operator identity denials", () => {
    assert.match(sql, /message = 'hq_operator_owner_identity_locked'/);
    assert.match(sql, /message = 'hq_operator_membership_not_created'/);
    assert.match(sql, /message = 'hq_operator_venue_scope_locked'/);
    assert.match(sql, /message = 'hq_operator_staff_identity_locked'/);
    assert.match(sql, /message = 'hq_operator_ownership_transfer_forbidden'/);
    assert.doesNotMatch(sql, /using errcode = 'P0001',\s*message =/);
    assert.match(sql, /errcode = '42501'/);
  });

  it("keeps operator session audit append-only and free of secrets", () => {
    assert.match(sql, /create table if not exists public\.hq_operator_session_audit/);
    assert.match(sql, /session_id uuid not null/);
    assert.match(sql, /actor_user_id uuid not null/);
    assert.match(sql, /venue_id uuid not null/);
    assert.match(sql, /purpose text not null/);
    assert.match(sql, /started_at timestamptz not null/);
    assert.match(sql, /ended_at timestamptz/);
    assert.match(sql, /explicit_return/);
    assert.match(sql, /expiration/);
    assert.match(sql, /administrative_revocation/);
    assert.match(sql, /hq_operator_session_audit_append_only/);
    assert.match(sql, /using \(public\.is_hq_admin\(\)\)/);
    assert.doesNotMatch(sql, /session_token|cookie|secret/i);
  });

  it("submits the operator venue id as an explicit form field", () => {
    const panel = readFileSync("components/hq/white-glove-operator-panel.tsx", "utf8");
    const banner = readFileSync("components/hq/operator-configure-banner.tsx", "utf8");
    const actions = readFileSync("app/admin/onboarding/actions.ts", "utf8");
    assert.match(panel, /action=\{startOperatorConfigureAction\}/);
    assert.match(panel, /name="venueId"/);
    assert.doesNotMatch(panel, /startOperatorConfigureAction\.bind/);
    assert.match(banner, /action=\{endOperatorConfigureAction\}/);
    assert.match(banner, /name="venueId"/);
    assert.match(actions, /formData\.get\("venueId"\)/);
  });
});
