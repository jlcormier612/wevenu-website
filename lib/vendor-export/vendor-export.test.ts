import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

const migration = readFileSync(
  resolve("supabase/migrations/20270410120000_vendor_data_export.sql"),
  "utf8",
);
const route = readFileSync(resolve("app/api/vendor/export/route.ts"), "utf8");
const ui = readFileSync(resolve("components/vendor-app/vendor-data-export-section.tsx"), "utf8");
const profile = readFileSync(resolve("components/vendor-app/vendor-profile-workspace.tsx"), "utf8");
const service = readFileSync(resolve("lib/vendor-export/service.ts"), "utf8");
const venueExport = readFileSync(resolve("app/api/venue/export/route.ts"), "utf8");
const portalExport = readFileSync(resolve("app/api/portal/export/route.ts"), "utf8");

describe("vendor data export", () => {
  it("RPC authorizes via current_user_vendor_id and returns not_authorized when missing", () => {
    assert.match(migration, /create or replace function public\.get_vendor_export\(\)/);
    assert.match(migration, /current_user_vendor_id\(\)/);
    assert.match(migration, /not_authorized/);
    assert.match(migration, /grant execute on function public\.get_vendor_export\(\) to authenticated/);
    assert.match(migration, /revoke all on function public\.get_vendor_export\(\) from public, anon/);
  });

  it("excludes secrets and venue-internal fields", () => {
    assert.doesNotMatch(migration, /claim_token/);
    assert.doesNotMatch(migration, /internal_notes/);
    assert.doesNotMatch(migration, /special_pricing_note/);
    // Relationship venue-staff notes must not ship in vendor export.
    assert.doesNotMatch(migration, /vvr\.notes/);
  });

  it("includes multi-venue relationships and vendor-owned collections", () => {
    assert.match(migration, /venueRelationships/);
    assert.match(migration, /eventAssignments/);
    assert.match(migration, /documents/);
    assert.match(migration, /conversations/);
    assert.match(migration, /packages/);
    assert.match(migration, /faqs/);
    assert.match(migration, /availability/);
    assert.match(migration, /inquiries/);
    assert.match(migration, /tasks/);
  });

  it("filters conversations to this vendor's assignments only", () => {
    assert.match(migration, /eva\.vendor_id = v_vendor_id/);
    assert.match(migration, /venue_vendor|couple_vendor/);
    assert.match(migration, /staff_only/);
  });

  it("API route uses buildVendorExport and forces download headers", () => {
    assert.match(route, /buildVendorExport/);
    assert.match(route, /Content-Disposition/);
    assert.match(route, /application\/json/);
  });

  it("service double-checks vendor session before returning payload", () => {
    assert.match(service, /getVendorUser/);
    assert.match(service, /get_vendor_export/);
    assert.match(service, /vendorId/);
  });

  it("Profile surfaces discoverable Export my data control", () => {
    assert.match(ui, /Export my data/);
    assert.match(ui, /data-htc-vendor-export-control/);
    assert.match(ui, /\/api\/vendor\/export/);
    assert.match(profile, /VendorDataExportSection/);
  });

  it("does not replace venue or portal export routes", () => {
    assert.match(venueExport, /buildVenueExportArchive/);
    assert.match(portalExport, /get_portal_export/);
  });
});
