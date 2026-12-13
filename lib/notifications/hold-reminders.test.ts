import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { utcToVenueLocalParts } from "@/lib/venue/timezone";
import {
  buildHoldReleaseReminderRows,
  HOLD_RELEASE_BEFORE_OFFSET_DAYS,
  normalizeHoldReleaseReminderFlags,
} from "@/lib/notifications/hold-reminders";
import { scheduledReminderAt } from "@/lib/notifications/schedule-times";

describe("normalizeHoldReleaseReminderFlags", () => {
  it("forces both off when auto-release is empty", () => {
    assert.deepEqual(
      normalizeHoldReleaseReminderFlags({
        expiresAt: "",
        remindProspectBeforeRelease: true,
        remindVenueBeforeRelease: true,
      }),
      { remindProspectBeforeRelease: false, remindVenueBeforeRelease: false },
    );
  });

  it("forces prospect off when lead has no email", () => {
    assert.deepEqual(
      normalizeHoldReleaseReminderFlags({
        expiresAt: "2027-06-01",
        remindProspectBeforeRelease: true,
        remindVenueBeforeRelease: true,
        leadHasEmail: false,
      }),
      { remindProspectBeforeRelease: false, remindVenueBeforeRelease: true },
    );
  });

  it("keeps explicit opts when expires and email are present", () => {
    assert.deepEqual(
      normalizeHoldReleaseReminderFlags({
        expiresAt: "2027-06-01T23:59:59.000Z",
        remindProspectBeforeRelease: true,
        remindVenueBeforeRelease: false,
        leadHasEmail: true,
      }),
      { remindProspectBeforeRelease: true, remindVenueBeforeRelease: false },
    );
  });
});

describe("buildHoldReleaseReminderRows", () => {
  const now = new Date("2026-12-01T15:00:00.000Z");

  it("builds T-1 lead + coordinator rows when both channels on", () => {
    const rows = buildHoldReleaseReminderRows({
      venueId: "v1",
      holdId: "h1",
      releaseDate: "2026-12-20",
      timezone: "America/New_York",
      remindProspect: true,
      remindVenue: true,
      now,
    });
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((r) => r.notify_role).sort(),
      ["coordinator", "lead"],
    );
    const expected = scheduledReminderAt(
      "2026-12-20",
      HOLD_RELEASE_BEFORE_OFFSET_DAYS,
      "America/New_York",
    );
    assert.equal(rows[0]?.scheduled_for, expected);
    assert.equal(
      utcToVenueLocalParts(expected, "America/New_York").date,
      "2026-12-19",
    );
  });

  it("returns no rows when T-1 is already in the past", () => {
    const rows = buildHoldReleaseReminderRows({
      venueId: "v1",
      holdId: "h1",
      releaseDate: "2026-12-01",
      timezone: "America/New_York",
      remindProspect: true,
      remindVenue: true,
      now,
    });
    assert.deepEqual(rows, []);
  });

  it("returns empty when both channels off", () => {
    assert.deepEqual(
      buildHoldReleaseReminderRows({
        venueId: "v1",
        holdId: "h1",
        releaseDate: "2026-12-20",
        timezone: "America/New_York",
        remindProspect: false,
        remindVenue: false,
        now,
      }),
      [],
    );
  });
});
