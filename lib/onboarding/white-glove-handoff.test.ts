/**
 * Finish White Glove Setup — access-email idempotency + retry helpers.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readFileSync } from "node:fs";

import {
  evaluateWhiteGloveHandoffReadiness,
  resolveActivationTokenForHandoff,
  shouldSendWhiteGloveAccessEmail,
} from "./white-glove-handoff.ts";

const OWNER_ID = "75dd57a3-936c-41ef-8b4f-488975813577";
const VENUE_ID = "dbb1943f-6c39-41de-9614-bfe6cb8727c5";

function provisioned(overrides: Partial<Parameters<typeof evaluateWhiteGloveHandoffReadiness>[0]> = {}) {
  return evaluateWhiteGloveHandoffReadiness({
    venueId: VENUE_ID,
    venue: { id: VENUE_ID, owner_user_id: OWNER_ID },
    enrollment: {
      owner_email: "oehmeoasis@gmail.com",
      onboarding_type: "white_glove",
      status: "provisioned",
      white_glove_status: "waiting",
      venue_id: VENUE_ID,
    },
    setupHubExists: true,
    ownerAuthUser: { id: OWNER_ID, email: "oehmeoasis@gmail.com" },
    ownerMemberships: [],
    ...overrides,
  });
}

describe("Finish White Glove access email gate", () => {
  it("sends when access_email_sent_at is null", () => {
    assert.equal(
      shouldSendWhiteGloveAccessEmail({ access_email_sent_at: null }),
      true,
    );
  });

  it("skips when access_email_sent_at is already set (duplicate Finish)", () => {
    assert.equal(
      shouldSendWhiteGloveAccessEmail({
        access_email_sent_at: "2026-09-12T12:00:00.000Z",
      }),
      false,
    );
  });
});

describe("Finish White Glove activation token reuse", () => {
  it("reuses an existing token on email-failure retry", () => {
    const existing = "act_existing_token_abc";
    const resolved = resolveActivationTokenForHandoff(existing, () => "act_new");
    assert.equal(resolved.token, existing);
    assert.equal(resolved.mintedNew, false);
  });

  it("mints once when no token exists yet", () => {
    const resolved = resolveActivationTokenForHandoff(null, () => "act_fresh");
    assert.equal(resolved.token, "act_fresh");
    assert.equal(resolved.mintedNew, true);
  });
});

describe("White Glove pre-handoff readiness", () => {
  it("passes for a correctly provisioned venue before owner membership exists", () => {
    assert.deepEqual(provisioned(), []);
  });

  it("allows Finish readiness when all other requirements are satisfied", () => {
    const issues = provisioned();
    assert.equal(issues.some((issue) => issue.code === "owner_membership_missing"), false);
    assert.equal(issues.length, 0);
  });

  it("blocks a missing owner account", () => {
    const issues = provisioned({
      venue: { id: VENUE_ID, owner_user_id: null },
      ownerAuthUser: null,
    });
    assert.equal(issues.some((issue) => issue.code === "owner_provisioning_missing"), true);
    assert.equal(
      issues.some((issue) => issue.message === "Owner relationship/membership is missing."),
      false,
    );
  });

  it("blocks a mismatched owner identity", () => {
    const issues = provisioned({
      ownerAuthUser: { id: OWNER_ID, email: "someone-else@example.com" },
    });
    assert.equal(issues.some((issue) => issue.code === "owner_identity_mismatch"), true);
  });

  it("blocks an owner membership that uses the customer email for a different user", () => {
    const issues = provisioned({
      ownerMemberships: [{
        user_id: "dac1ff14-a0d2-427a-b688-cf0eb17eb3c5",
        email: "oehmeoasis@gmail.com",
      }],
    });
    assert.equal(issues.some((issue) => issue.code === "owner_identity_mismatch"), true);
  });

  it("blocks a designated owner membership whose email does not match the enrollment", () => {
    const issues = provisioned({
      ownerMemberships: [{
        user_id: OWNER_ID,
        email: "someone-else@example.com",
      }],
    });
    assert.equal(issues.some((issue) => issue.code === "owner_identity_mismatch"), true);
  });

  it("allows additional owners and a recorded owner that is not yet bound to an Auth user", () => {
    const issues = provisioned({
      ownerMemberships: [
        { user_id: null, email: "oehmeoasis@gmail.com", is_active: true },
        { user_id: null, email: "additional.owner@example.com", is_active: true },
        {
          user_id: "dac1ff14-a0d2-427a-b688-cf0eb17eb3c5",
          email: "jennifer@hellotocheers.com",
          is_active: true,
        },
        {
          user_id: OWNER_ID,
          email: "oehmeoasis@gmail.com",
          is_active: true,
        },
      ],
    });
    assert.deepEqual(issues, []);
  });

  it("does not treat a null user id recorded owner as an identity mismatch", () => {
    const issues = provisioned({
      ownerMemberships: [{ user_id: null, email: "additional.owner@example.com" }],
    });
    assert.deepEqual(issues, []);
  });

  it("does not treat the expected pre-activation membership absence as a blocker", () => {
    const source = readFileSync("lib/onboarding/white-glove-handoff.ts", "utf8");
    assert.doesNotMatch(source, /Owner relationship\/membership is missing/);
    assert.match(source, /ownerMemberships: ownerMemberships \?\? \[\]/);
    assert.match(source, /owner_membership_unreadable/);
    assert.doesNotMatch(source, /\.maybeSingle<\{ user_id: string \| null; email: string \| null \}>\(\)/);
  });
});

describe("Customer activation membership lifecycle", () => {
  it("creates the owner membership during activation and skips an existing row", () => {
    const sql = readFileSync(
      "supabase/migrations/20261412500000_k2_multi_venue_purchase.sql",
      "utf8",
    );
    const provision = sql.slice(
      sql.indexOf("create or replace function public.provision_enrollment_venue"),
      sql.indexOf("revoke all on function public.provision_enrollment_venue"),
    );
    assert.match(provision, /if p_is_owner is null or p_owner_user_id is null then/);
    assert.match(provision, /where venue_id = v_venue_id/);
    assert.match(provision, /and user_id = p_owner_user_id/);
    assert.match(provision, /insert into public\.venue_staff/);
    assert.match(provision, /exception when unique_violation then/);
  });

  it("repairs missing staff on activation replay without rewriting ownership", () => {
    const sql = readFileSync(
      "supabase/migrations/20261412600000_activation_replay_ownership_immutable.sql",
      "utf8",
    );
    assert.match(sql, /if v_enrollment.status = 'activated' then/);
    assert.match(sql, /v_enrollment.purchaser_is_owner/);
    assert.match(sql, /provision_enrollment_venue/);
  });

  it("keeps ordinary non-White-Glove enrollment activation unchanged", () => {
    const route = readFileSync("app/api/internal/enrollment/activate/route.ts", "utf8");
    assert.match(route, /p_purchaser_is_owner:\s*purchaserIsOwner/);
    assert.match(route, /owner venue_staff row is upserted\/repaired/);
    const handoff = readFileSync("lib/onboarding/white-glove-handoff.ts", "utf8");
    assert.match(handoff, /white_glove_status: "setup_complete_access_pending"/);
    assert.match(handoff, /\.eq\("onboarding_type", "white_glove"\)/);
    const activate = readFileSync(
      "supabase/migrations/20261412600000_activation_replay_ownership_immutable.sql",
      "utf8",
    );
    assert.doesNotMatch(activate, /white_glove/);
  });
});
