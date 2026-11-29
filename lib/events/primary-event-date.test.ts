import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isMultiDayReservation,
  isPrimaryWithinReservation,
  resolvePrimaryEventDate,
} from "@/lib/events/primary-event-date";

describe("primary event date resolution", () => {
  it("single-day defaults primary to event_date", () => {
    const r = resolvePrimaryEventDate({ eventDate: "2028-10-10", eventEndDate: "2028-10-10" });
    assert.equal(r.isMultiDay, false);
    assert.equal(r.primaryUnset, false);
    assert.equal(r.anchorDate, "2028-10-10");
  });

  it("multi-day without primary does not infer end_date (Grace-safe)", () => {
    const r = resolvePrimaryEventDate({
      eventDate: "2028-10-09",
      eventEndDate: "2028-10-10",
    });
    assert.equal(r.isMultiDay, true);
    assert.equal(r.primaryUnset, true);
    assert.equal(r.anchorDate, "2028-10-09");
    assert.equal(r.reservationEnd, "2028-10-10");
  });

  it("multi-day with venue-designated primary uses Oct 10", () => {
    const r = resolvePrimaryEventDate({
      eventDate: "2028-10-09",
      eventEndDate: "2028-10-10",
      primaryEventDate: "2028-10-10",
    });
    assert.equal(r.primaryUnset, false);
    assert.equal(r.anchorDate, "2028-10-10");
  });

  it("rejects primary outside reservation window", () => {
    assert.equal(
      isPrimaryWithinReservation("2028-10-11", "2028-10-09", "2028-10-10"),
      false,
    );
    assert.equal(
      isPrimaryWithinReservation("2028-10-10", "2028-10-09", "2028-10-10"),
      true,
    );
  });

  it("detects multi-day reservation span", () => {
    assert.equal(isMultiDayReservation("2028-10-09", "2028-10-10"), true);
    assert.equal(isMultiDayReservation("2028-10-10", null), false);
  });
});
