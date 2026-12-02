import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

const original = readFileSync(
  resolve("supabase/migrations/20270410120000_vendor_data_export.sql"),
  "utf8",
);
const correction = readFileSync(
  resolve("supabase/migrations/20270411120000_vendor_export_message_visibility.sql"),
  "utf8",
);
const portalVendor = readFileSync(
  resolve("supabase/migrations/20261365000000_vendor_network_inquiry_and_process.sql"),
  "utf8",
);
const route = readFileSync(resolve("app/api/vendor/export/route.ts"), "utf8");
const ui = readFileSync(resolve("components/vendor-app/vendor-data-export-section.tsx"), "utf8");
const profile = readFileSync(resolve("components/vendor-app/vendor-profile-workspace.tsx"), "utf8");
const service = readFileSync(resolve("lib/vendor-export/service.ts"), "utf8");
const venueExport = readFileSync(resolve("app/api/venue/export/route.ts"), "utf8");
const portalExport = readFileSync(resolve("app/api/portal/export/route.ts"), "utf8");

describe("vendor data export", () => {
  it("original migration establishes authorized RPC surface", () => {
    assert.match(original, /create or replace function public\.get_vendor_export\(\)/);
    assert.match(original, /current_user_vendor_id\(\)/);
    assert.match(original, /not_authorized/);
    assert.match(original, /grant execute on function public\.get_vendor_export\(\) to authenticated/);
  });

  it("corrective migration aligns message visibility with get_vendor_conversation", () => {
    assert.match(
      correction,
      /m\.channel not in \('internal_note', 'phone_log', 'voicemail', 'push'\)/,
    );
    assert.match(
      portalVendor,
      /cm\.channel not in \('internal_note', 'phone_log', 'voicemail', 'push'\)/,
    );
    // Must not rely on invalid Production channel aliases alone.
    assert.doesNotMatch(
      correction,
      /not in \('internal', 'staff_only', 'staff-only'\)/,
    );
  });

  it("excludes secrets and venue-internal fields", () => {
    assert.doesNotMatch(correction, /claim_token/);
    assert.doesNotMatch(correction, /internal_notes/);
    assert.doesNotMatch(correction, /special_pricing_note/);
    assert.doesNotMatch(correction, /vvr\.notes/);
  });

  it("includes multi-venue relationships and vendor-owned collections", () => {
    assert.match(correction, /venueRelationships/);
    assert.match(correction, /eventAssignments/);
    assert.match(correction, /documents/);
    assert.match(correction, /conversations/);
    assert.match(correction, /couple_vendor_inquiry/);
    assert.match(correction, /vendor_relationship_id/);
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

  it("Profile Export my data is discoverable and does not imply file binaries", () => {
    assert.match(ui, /Export my data/);
    assert.match(ui, /data-htc-vendor-export-control/);
    assert.match(ui, /\/api\/vendor\/export/);
    assert.match(ui, /not the\s+files themselves/i);
    assert.match(profile, /VendorDataExportSection/);
  });

  it("does not replace venue or portal export routes", () => {
    assert.match(venueExport, /buildVenueExportArchive/);
    assert.match(portalExport, /get_portal_export/);
  });
});
