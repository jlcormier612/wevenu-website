import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  sanitizeAccessibilityTags,
  sanitizeDietaryTags,
  validateGuestListEntry,
} from "@/lib/migration/operational-guest";
import { validateEventVendorAssignment } from "@/lib/migration/event-vendor-assignment";
import {
  shouldImportOperationalTimeline,
  TIMELINE_PROXIMITY_DAYS,
  validateTimelineEntry,
} from "@/lib/migration/operational-timeline";
import { genericCsvAdapter } from "@/lib/migration/sources/generic-csv";

describe("operational guest list", () => {
  it("refuses guest rows from a venue import, because the client owns the guest list", () => {
    const result = genericCsvAdapter.normalizeRow({
      clientEmail: "smith@example.com",
      eventDate: "2026-10-17",
      firstName: "Jordan",
      lastName: "Lee",
      sourceId: "g-1",
    }, "guest_list");
    assert.equal(result.ok, false);
  });

  it("rejects missing first name", () => {
    assert.match(validateGuestListEntry({
      firstName: "",
      clientEmail: "a@b.com",
      eventDate: "2026-10-17",
    }) ?? "", /first name/i);
  });
});

describe("guest dietary / accessibility tag sanitization", () => {
  it("keeps only values the couple_guests CHECK constraint allows, case/whitespace normalized", () => {
    assert.deepEqual(
      sanitizeDietaryTags([" Vegan ", "GLUTEN_FREE", "made_up_tag"]),
      ["vegan", "gluten_free"],
    );
    assert.deepEqual(
      sanitizeAccessibilityTags(["Wheelchair", "not_a_real_tag"]),
      ["wheelchair"],
    );
  });

  it("de-duplicates and handles empty/missing input safely", () => {
    assert.deepEqual(sanitizeDietaryTags(["vegan", "vegan"]), ["vegan"]);
    assert.deepEqual(sanitizeDietaryTags(null), []);
    assert.deepEqual(sanitizeDietaryTags(undefined), []);
    assert.deepEqual(sanitizeAccessibilityTags([]), []);
  });
});

describe("event vendor assignment normalize + validate", () => {
  it("normalizes photographer assignment", () => {
    const result = genericCsvAdapter.normalizeRow({
      clientEmail: "smith@example.com",
      eventDate: "2026-10-17",
      vendorBusinessName: "Lens & Light",
      category: "photographer",
      arrivalTime: "14:00",
      sourceId: "va-photo",
    }, "event_vendor_assignment");
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.normalized.vendorBusinessName, "Lens & Light");
  });

  it("requires vendor identity", () => {
    assert.match(validateEventVendorAssignment({
      clientEmail: "a@b.com",
      eventDate: "2026-10-17",
    }) ?? "", /vendor/i);
  });
});

describe("timeline proximity rule", () => {
  it(`imports within ${TIMELINE_PROXIMITY_DAYS} days`, () => {
    const d = shouldImportOperationalTimeline({
      eventDate: "2026-09-20",
      today: "2026-09-03",
    });
    assert.equal(d.import, true);
    assert.equal(d.reason, "within_proximity");
  });

  it("skips far-future non-finalized timelines", () => {
    const d = shouldImportOperationalTimeline({
      eventDate: "2026-12-01",
      today: "2026-09-03",
    });
    assert.equal(d.import, false);
  });

  it("imports when finalized even if far", () => {
    const d = shouldImportOperationalTimeline({
      eventDate: "2026-12-01",
      today: "2026-09-03",
      timelineFinalized: true,
    });
    assert.equal(d.import, true);
    assert.equal(d.reason, "finalized");
  });

  it("imports when forceImport is set", () => {
    const d = shouldImportOperationalTimeline({
      eventDate: "2026-12-01",
      today: "2026-09-03",
      forceImport: true,
    });
    assert.equal(d.import, true);
    assert.equal(d.reason, "forced");
  });

  it("normalizes a timeline CSV row", () => {
    const result = genericCsvAdapter.normalizeRow({
      clientEmail: "smith@example.com",
      eventDate: "2026-10-17",
      title: "Ceremony",
      entryTime: "16:00",
      timelineFinalized: "yes",
    }, "timeline_entry");
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.normalized.timelineFinalized, true);
    assert.equal(validateTimelineEntry(result.normalized as never), null);
  });
});
