import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("Ordinary customer HQ operator access", () => {
  const sql = readFileSync(
    "supabase/migrations/20270412150000_hq_operator_ordinary_customer_access.sql",
    "utf8",
  );

  it("keeps ordinary entry on the same HQ-admin session model", () => {
    assert.match(sql, /hq_start_ordinary_customer_operator_context/);
    assert.match(sql, /is_hq_admin\(\)/);
    assert.match(sql, /customer_configure/);
    assert.match(sql, /white_glove_venue_uses_existing_entry/);
    assert.match(sql, /owner_identity_missing/);
    assert.match(sql, /hq_operator_session_audit/);
    assert.doesNotMatch(sql, /insert into public\.venue_staff/);
    assert.doesNotMatch(sql, /owner_user_id\s*=/);
  });

  it("places the ordinary entry on the HQ venue detail page", () => {
    const page = readFileSync("app/admin/venues/[venueId]/page.tsx", "utf8");
    const button = readFileSync(
      "components/hq/venue-detail/ordinary-customer-operator-button.tsx",
      "utf8",
    );
    const actions = readFileSync("app/admin/onboarding/actions.ts", "utf8");
    assert.match(page, /OrdinaryCustomerOperatorButton/);
    assert.match(button, /startOrdinaryCustomerConfigureAction/);
    assert.match(button, /name="venueId"/);
    assert.match(actions, /\/dashboard\?hqVenue=/);
    assert.match(actions, /\/admin\/venues\/\$\{venueId\}/);
  });

  it("documents the authorization path before the entry point", () => {
    const doc = readFileSync("docs/hq/ordinary-customer-operator-access.md", "utf8");
    assert.match(doc, /requireAdminUser/);
    assert.match(doc, /is_hq_admin/);
    assert.match(doc, /customer_configure/);
    assert.match(doc, /self_setup/);
  });
});
