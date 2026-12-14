import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildBusyEventPayload,
  exclusiveAllDayEnd,
  hashBusyPayload,
} from "@/lib/google-calendar/payload";

describe("Google Calendar Wave A payloads", () => {
  it("exclusive all-day end is the day after inclusive HTC end", () => {
    assert.equal(exclusiveAllDayEnd("2027-06-15"), "2027-06-16");
  });

  it("builds opaque all-day busy events with short titles", () => {
    const payload = buildBusyEventPayload({
      sourceType: "date_hold",
      sourceId: "00000000-0000-0000-0000-000000000001",
      startDate: "2027-06-15",
      endDate: "2027-06-15",
      timeZone: "America/New_York",
      spaceLabel: "Ballroom",
      shouldSync: true,
    });
    assert.equal(payload.summary, "Hold — Ballroom");
    assert.equal(payload.start.date, "2027-06-15");
    assert.equal(payload.end.date, "2027-06-16");
    assert.equal(payload.transparency, "opaque");
    assert.equal(
      payload.extendedProperties?.private?.htc_source_id,
      "00000000-0000-0000-0000-000000000001",
    );
  });

  it("hashes payloads stably for idempotent upserts", () => {
    const payload = buildBusyEventPayload({
      sourceType: "event",
      sourceId: "00000000-0000-0000-0000-000000000002",
      startDate: "2027-07-01",
      timeZone: "America/Chicago",
      shouldSync: true,
    });
    assert.equal(hashBusyPayload(payload), hashBusyPayload(payload));
  });
});
