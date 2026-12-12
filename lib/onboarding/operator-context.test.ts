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

  it("treats a stale operator cookie as inactive so ordinary membership applies", () => {
    const decision = decideOperatorContext({
      cookieVenueId: OEHM,
      contextActive: false,
      contextVenueId: null,
      resolvedVenueId: MEAD,
    });
    assert.deepEqual(decision, { status: "inactive" });
  });

  it("treats an expired operator context as inactive (not sticky override)", () => {
    const decision = decideOperatorContext({
      cookieVenueId: OEHM,
      contextActive: false,
      contextVenueId: null,
    });
    assert.deepEqual(decision, { status: "inactive" });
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

  it("does not add operator-only blocks to owner functionality", () => {
    assert.equal(isOperatorBlockedCapability("ownership.transfer"), false);
    assert.equal(isOperatorBlockedCapability("ownership.add_owner"), false);
    assert.equal(isOperatorBlockedCapability("account.billing"), false);
    assert.equal(isOperatorBlockedCapability("settings.integrations"), false);
    assert.equal(isOperatorBlockedCapability("settings.venue_profile"), false);
    assert.equal(isOperatorBlockedCapability("settings.availability"), false);
    assert.equal(isOperatorBlockedPath("/settings/billing"), false);
    assert.equal(isOperatorBlockedPath("/settings/integrations"), false);
    assert.equal(isOperatorBlockedPath("/settings/business"), false);
    assert.equal(isOperatorBlockedPath("/setup-hub"), false);
    assert.equal(isOperatorBlockedPath("/onboarding/ownership"), false);
  });

  it("grants the owner-only capabilities a venue owner has", () => {
    assert.equal(hasCapability(membership, "ownership.add_owner"), true);
    assert.equal(hasCapability(membership, "ownership.transfer"), true);
    assert.equal(hasCapability(membership, "account.billing"), true);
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
    const operatorStart = sql.slice(
      sql.indexOf("create or replace function public.hq_start_operator_venue_context"),
      sql.indexOf("create or replace function public.hq_end_operator_venue_context"),
    );
    assert.doesNotMatch(operatorStart, /insert into public\.venue_staff/i);
    assert.match(sql, /and is_owner = true\n      and user_id is distinct from uid;/);
    assert.match(sql, /hq_operator_owner_identity_locked/);
    assert.match(sql, /hq_operator_protect_staff_identity/);
    assert.match(sql, /new\.owner_user_id is distinct from old\.owner_user_id/);
    assert.match(sql, /current_user_is_owner/);
    assert.match(sql, /hq_operator_membership_not_created/);
    assert.match(sql, /HQ operator configuration must not create a membership for the operator/);
    assert.match(sql, /venue_export_allowed/);
    assert.match(sql, /hq_operator_active_venue_id\(\) is distinct from p_venue_id/);
    assert.doesNotMatch(sql, /coalesce\(is_owner, false\) = false/);
  });

  it("ends the operator session only via explicit return, not every /admin GET", () => {
    const proxy = readFileSync("integrations/supabase/proxy.ts", "utf8");
    // Regression: auto-redirecting GET /admin → /api/hq-operator/exit killed live
    // WG sessions (RSC revalidation / parallel HQ tabs) and left Setup Hub on the
    // operator's ordinary venue.
    assert.doesNotMatch(
      proxy,
      /pathname\.startsWith\("\/admin"\)[\s\S]{0,200}\/api\/hq-operator\/exit/,
    );
    const exit = readFileSync("app/api/hq-operator/exit/route.ts", "utf8");
    assert.match(exit, /endOperatorVenueSession/);
    assert.match(exit, /\/admin\/onboarding\//);
    assert.match(exit, /safeInternalNextPath/);
    const banner = readFileSync("components/hq/operator-configure-banner.tsx", "utf8");
    assert.match(banner, /endOperatorConfigureAction/);
    const hqShell = readFileSync("components/hq/hq-shell.tsx", "utf8");
    assert.match(hqShell, /\/api\/hq-operator\/exit\?next=\/dashboard/);
  });

  it("renders the target-venue banner inside the workspace shell so it stays visible", () => {
    const layout = readFileSync("app/(app)/layout.tsx", "utf8");
    const shell = readFileSync("components/shell/workspace-shell.tsx", "utf8");
    assert.match(layout, /banner=\{/);
    assert.match(layout, /OperatorConfigureBanner/);
    assert.match(shell, /\{banner\}/);
    assert.match(shell, /flex-col/);
  });

  it("keeps owner management available to the operator session and ordinary owners", () => {
    const page = readFileSync("app/(app)/settings/business/page.tsx", "utf8");
    assert.doesNotMatch(page, /operatorConfiguring/);
    assert.match(page, /canSetupPurchaserEstablishOwners/);
    const membership = readFileSync("lib/authorization/membership.ts", "utf8");
    assert.doesNotMatch(membership, /Customer ownership cannot be changed during White Glove configuration/);
    const team = readFileSync("lib/team/service.ts", "utf8");
    assert.doesNotMatch(team, /Customer ownership cannot be changed during White Glove configuration/);
  });

  it("keeps venue workspace access available after White Glove handoff", () => {
    const panel = readFileSync("components/hq/white-glove-operator-panel.tsx", "utf8");
    assert.match(panel, /Open Venue Workspace/);
    assert.match(panel, /Configure in Setup Hub/);
    assert.match(panel, /startOperatorConfigureAction/);
    assert.match(panel, /handedOff \? "Open Venue Workspace" : "Configure in Setup Hub"/);
    assert.match(panel, /\{!handedOff && !confirmOpen \? \(/);
    assert.match(panel, /Finish White Glove Setup/);
    assert.doesNotMatch(panel, /\{!handedOff \? \(/);
    assert.match(panel, /\{!handedOff && validationIssues\.length > 0 \? \(/);
    assert.match(panel, /Customer access is active/);
    assert.match(panel, /enrollmentStatus === "activated"/);
  });

  it("does not replace a designated customer owner when another owner accepts", () => {
    const sql = readFileSync(
      "supabase/migrations/20270412130000_hq_operator_owner_identity_preservation.sql",
      "utf8",
    );
    assert.match(sql, /owner_user_id is null/);
    assert.match(sql, /owner_user_id = v_staff\.user_id/);
    assert.match(sql, /transfer_venue_ownership/);
    assert.match(sql, /user_id is null/);
    assert.match(sql, /v_enrollment\.owner_email/);
  });

  it("ends operator context without rewriting ordinary venue membership", () => {
    const session = readFileSync("lib/onboarding/operator-session.ts", "utf8");
    assert.match(session, /hq_end_operator_venue_context/);
    assert.doesNotMatch(session, /set_active_venue/);
    assert.doesNotMatch(session, /venue_staff_active_context/);
    assert.doesNotMatch(session, /from\("venue_staff"\)/);
  });

  it("clears leftover operator context on venue login so Meadowbrook is not sticky-switched", () => {
    const auth = readFileSync("app/auth/actions.ts", "utf8");
    assert.match(auth, /clearOperatorVenueCookie/);
    assert.match(auth, /hq_end_operator_venue_context/);
  });
});
