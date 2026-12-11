/**
 * Regression test: every venue_staff write must supply access_title.
 *
 * 20261405200000_team_permissions_access_model.sql added access_title and
 * title_basis as NOT NULL and backfilled existing rows, but two write paths
 * were never updated — lib/provisioning/workspace.ts (both the owner upsert
 * and the owner insert) and lib/onboarding/operator-session.ts. Both failed
 * outright with:
 *
 *   null value in column "access_title" of relation "venue_staff"
 *   violates not-null constraint
 *
 * which meant no new venue could be provisioned at all, and HQ operators
 * could not open a venue session. Found 2026-09-28 by running real venue
 * provisioning against Sandbox, not by any existing test.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { accessTitleForLegacyRole } from "./membership.ts";

describe("accessTitleForLegacyRole", () => {
  it("maps legacy roles exactly as the migration backfill does", () => {
    // Mirrors the CASE in 20261405200000; owner -> administrator because
    // ownership is is_owner and is independent of the access title.
    assert.equal(accessTitleForLegacyRole("owner"), "administrator");
    assert.equal(accessTitleForLegacyRole("manager"), "manager");
    assert.equal(accessTitleForLegacyRole("coordinator"), "coordinator");
    assert.equal(accessTitleForLegacyRole("staff"), "staff");
  });

  it("never downgrades an owner to staff", () => {
    // coerceAccessTitle("owner") returns "staff", since "owner" is not an
    // access title. Routing owner creation through it would silently strip a
    // venue owner's administrator access.
    assert.notEqual(accessTitleForLegacyRole("owner"), "staff");
  });

  it("falls back to staff for unknown or missing roles", () => {
    assert.equal(accessTitleForLegacyRole("something-else"), "staff");
    assert.equal(accessTitleForLegacyRole(null), "staff");
    assert.equal(accessTitleForLegacyRole(undefined), "staff");
  });

  it("only ever returns a title the check constraint accepts", () => {
    const allowed = ["administrator", "manager", "coordinator", "staff", "view_only", "custom"];
    for (const role of ["owner", "manager", "coordinator", "staff", "nonsense", null]) {
      assert.ok(allowed.includes(accessTitleForLegacyRole(role)));
    }
  });
});

describe("venue_staff write paths supply the NOT NULL access columns", () => {
  it("provisioning creates membership in SQL with access_title and title_basis", () => {
    const workspace = readFileSync("lib/provisioning/workspace.ts", "utf8");
    assert.match(workspace, /provision_enrollment_venue/);
    assert.doesNotMatch(
      workspace,
      /from\("venue_staff"\)\s*\.\s*(insert|upsert)/,
      "workspace provisioning no longer writes venue_staff directly",
    );

    const provisionSql = readFileSync(
      "supabase/migrations/20270412130000_hq_operator_owner_identity_preservation.sql",
      "utf8",
    );
    const fn = provisionSql.slice(
      provisionSql.indexOf("create or replace function public.provision_enrollment_venue"),
      provisionSql.indexOf("revoke all on function public.provision_enrollment_venue"),
    );
    assert.match(fn, /insert into public\.venue_staff/);
    assert.match(fn, /access_title, title_basis/);
    assert.match(fn, /'administrator'/);
    assert.match(fn, /legacy_role_for_access\('administrator', p_is_owner\)/);
    assert.match(fn, /if p_is_owner is null or p_owner_user_id is null then/);
  });
});
