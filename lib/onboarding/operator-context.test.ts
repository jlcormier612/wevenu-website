import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { hasCapability } from "../authorization/resolve.ts";
import {
  decideOperatorContext,
  isOperatorBlockedCapability,
  isOperatorBlockedPath,
  operatorMutationBlocked,
  operatorOwnerEquivalentMembership,
  operatorVenueScopeAllows,
} from "./operator-context.ts";

const OEHM = "dbb1943f-6c39-41de-9614-bfe6cb8727c5";
const MEAD = "d75f9b72-8ee2-4d99-9cef-a1158e9c96e7";

describe("HQ operator venue context decisions", () => {
  it("opens the authorized target venue when context, cookie, and request agree", () => {
    const decision = decideOperatorContext({
      cookieVenueId: OEHM,
      contextActive: true,
      contextVenueId: OEHM,
      requestedVenueId: OEHM,
      resolvedVenueId: OEHM,
    });
    assert.deepEqual(decision, { status: "ready", venueId: OEHM });
  });

  it("does not fall back to the ordinary venue when context is absent", () => {
    const decision = decideOperatorContext({
      cookieVenueId: OEHM,
      contextActive: false,
      contextVenueId: null,
      resolvedVenueId: MEAD,
    });
    assert.equal(decision.status, "invalid");
  });

  it("fails closed when the operator context expires", () => {
    const decision = decideOperatorContext({
      cookieVenueId: OEHM,
      contextActive: false,
      contextVenueId: null,
    });
    assert.equal(decision.status, "invalid");
    if (decision.status === "invalid") {
      assert.equal(decision.reason, "operator_context_absent_or_expired");
    }
  });

  it("fails closed when the requested venue differs from the authorized venue", () => {
    const decision = decideOperatorContext({
      cookieVenueId: OEHM,
      contextActive: true,
      contextVenueId: OEHM,
      requestedVenueId: MEAD,
      resolvedVenueId: OEHM,
    });
    assert.equal(decision.status, "invalid");
    if (decision.status === "invalid") {
      assert.equal(decision.reason, "requested_venue_mismatch");
    }
  });

  it("fails closed when the resolved venue is Meadowbrook instead of the target", () => {
    const decision = decideOperatorContext({
      cookieVenueId: OEHM,
      contextActive: true,
      contextVenueId: OEHM,
      requestedVenueId: OEHM,
      resolvedVenueId: MEAD,
    });
    assert.equal(decision.status, "invalid");
    if (decision.status === "invalid") {
      assert.equal(decision.reason, "resolved_venue_mismatch");
    }
  });

  it("leaves ordinary customer context inactive when no operator session exists", () => {
    const decision = decideOperatorContext({
      cookieVenueId: null,
      contextActive: false,
      contextVenueId: null,
      resolvedVenueId: MEAD,
    });
    assert.deepEqual(decision, { status: "inactive" });
  });

  it("rejects cross-venue scope and allows the authorized venue", () => {
    assert.equal(operatorVenueScopeAllows(OEHM, OEHM), true);
    assert.equal(operatorVenueScopeAllows(MEAD, OEHM), false);
    assert.equal(operatorVenueScopeAllows(OEHM, null), false);
  });
});

describe("HQ operator owner-equivalent configuration permissions", () => {
  const membership = operatorOwnerEquivalentMembership(OEHM, "jennifer@hellotocheers.com");

  it("grants owner configuration capabilities used by Setup Hub", () => {
    assert.equal(membership.venueId, OEHM);
    assert.equal(membership.isOwner, true);
    assert.equal(membership.accessTitle, "administrator");
    for (const capability of [
      "settings.venue_profile",
      "settings.availability",
      "settings.integrations",
      "events.floor_plans",
      "documents.create_edit",
      "contracts.venue_sign",
      "team.invite",
      "account.billing",
      "payments.create_edit",
    ] as const) {
      assert.equal(hasCapability(membership, capability), true, capability);
    }
  });

  it("does not treat ownership changes as configuration", () => {
    assert.equal(isOperatorBlockedCapability("ownership.transfer"), true);
    assert.equal(isOperatorBlockedCapability("ownership.add_owner"), true);
    assert.equal(isOperatorBlockedCapability("ownership.remove_owner"), true);
    assert.equal(isOperatorBlockedCapability("ownership.close_venue"), true);
    assert.equal(isOperatorBlockedCapability("settings.venue_profile"), false);
    assert.equal(isOperatorBlockedCapability("settings.availability"), false);
    assert.equal(isOperatorBlockedPath("/settings/billing"), false);
    assert.equal(isOperatorBlockedPath("/settings/business"), false);
    assert.equal(isOperatorBlockedPath("/setup-hub"), false);
    assert.equal(isOperatorBlockedPath("/onboarding/ownership"), true);
  });

  it("does not block configuration mutations while the operator session is active", () => {
    assert.equal(
      operatorMutationBlocked({
        method: "POST",
        pathname: "/settings/business",
        operatorCookie: OEHM,
      }).blocked,
      false,
    );
    assert.equal(
      operatorMutationBlocked({
        method: "POST",
        pathname: "/api/billing/portal",
        operatorCookie: OEHM,
      }).blocked,
      false,
    );
  });
});

describe("HQ operator session source", () => {
  it("does not create or update venue_staff membership", () => {
    const source = readFileSync("lib/onboarding/operator-session.ts", "utf8");
    assert.doesNotMatch(source, /from\("venue_staff"\)/);
    assert.doesNotMatch(source, /\.from\('venue_staff'\)/);
    assert.match(source, /hq_start_operator_venue_context/);
    assert.match(source, /hq_end_operator_venue_context/);
  });

  it("starts Setup Hub against the explicit target venue", () => {
    const actions = readFileSync("app/admin/onboarding/actions.ts", "utf8");
    assert.match(actions, /\/setup-hub\?hqVenue=/);
    assert.match(actions, /\/admin\/onboarding\/\$\{venueId\}/);
  });

  it("keeps ordinary active venue context unchanged when starting operator context", () => {
    const source = readFileSync("lib/venue/active-context.ts", "utf8");
    const operatorBlock = source.slice(
      source.indexOf("HQ White Glove operator context"),
      source.indexOf("Stage 1F"),
    );
    assert.match(operatorBlock, /operator_venue_context/);
    assert.doesNotMatch(operatorBlock, /setActiveVenue/);
    assert.doesNotMatch(operatorBlock, /venue_staff_active_context/);
  });

  it("gives the operator owner-equivalent role gates without changing owner identity", () => {
    const sql = readFileSync(
      "supabase/migrations/20270412120000_hq_operator_venue_context.sql",
      "utf8",
    );
    assert.match(sql, /return 'owner'/);
    assert.match(sql, /id = public\.hq_operator_active_venue_id\(\)/);
    assert.match(sql, /is_hq_admin\(\)/);
    assert.doesNotMatch(sql, /insert into public\.venue_staff/i);
    assert.match(sql, /hq_operator_owner_identity_locked/);
    assert.match(sql, /hq_operator_protect_staff_identity/);
    assert.match(sql, /new\.owner_user_id is distinct from old\.owner_user_id/);
  });

  it("ends the operator session when returning to HQ", () => {
    const proxy = readFileSync("integrations/supabase/proxy.ts", "utf8");
    assert.match(proxy, /\/api\/hq-operator\/exit/);
    const exit = readFileSync("app/api/hq-operator/exit/route.ts", "utf8");
    assert.match(exit, /endOperatorVenueSession/);
    assert.match(exit, /\/admin\/onboarding\//);
  });

  it("preserves customer ownership management for ordinary venue owners", () => {
    const page = readFileSync("app/(app)/settings/business/page.tsx", "utf8");
    assert.match(page, /operatorConfiguring/);
    assert.match(page, /canSetupPurchaserEstablishOwners/);
  });
});
