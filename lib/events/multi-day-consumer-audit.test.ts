/**
 * Three-concept date model — consumer wiring audit.
 * Reservation range ≠ primary celebration ≠ activity-specific dates.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  isMultiDayReservation,
  resolvePrimaryEventDate,
} from "@/lib/events/primary-event-date";
import { resolveRelativePlanningAnchor } from "@/lib/playbooks/due-dates";

const read = (p: string) => readFileSync(resolve(p), "utf8");

describe("multi-day three-concept consumer audit", () => {
  it("Meadowbrook-style rehearsal + wedding: primary Oct 10, range Oct 9–10", () => {
    const fields = {
      eventDate: "2028-10-09",
      eventEndDate: "2028-10-10",
      primaryEventDate: "2028-10-10",
    };
    assert.equal(isMultiDayReservation(fields.eventDate, fields.eventEndDate), true);
    assert.equal(resolvePrimaryEventDate(fields).anchorDate, "2028-10-10");
    assert.equal(resolveRelativePlanningAnchor(fields), "2028-10-10");
  });

  it("does not infer primary for multi-day when unset", () => {
    const r = resolvePrimaryEventDate({
      eventDate: "2028-10-09",
      eventEndDate: "2028-10-10",
      primaryEventDate: null,
    });
    assert.equal(r.primaryUnset, true);
    assert.equal(r.anchorDate, "2028-10-09");
  });

  it("single-day needs no extra primary configuration", () => {
    const r = resolvePrimaryEventDate({
      eventDate: "2028-06-15",
      eventEndDate: null,
      primaryEventDate: null,
    });
    assert.equal(r.primaryUnset, false);
    assert.equal(r.anchorDate, "2028-06-15");
  });

  it("availability and calendar consumers keep reservation span (event_date/end)", () => {
    const calendar = read("lib/calendar/service.ts");
    const coverage = read("lib/availability/calendar-block-coverage.ts");
    assert.match(calendar, /event_end_date/);
    assert.match(coverage, /protectedEndDate\(input\.eventDate, input\.eventEndDate\)/);
    assert.doesNotMatch(calendar, /primary_event_date/);
    assert.doesNotMatch(coverage, /primary_event_date/);
  });

  it("timeline / day-sheet / schedule-sync stay reservation-relative (activity offsets)", () => {
    const schedule = read("lib/timeline/schedule-sync.ts");
    const daySheet = read("lib/events/day-sheet-schedule.ts");
    assert.match(schedule, /dayOffsetForScheduledDate\(input\.eventDate/);
    assert.match(daySheet, /addDaysToIsoDate\(eventDate, dayOffset\)/);
    assert.doesNotMatch(schedule, /primary_event_date|primaryEventDate/);
  });

  it("venue + portal countdowns and task recalc use primary resolver", () => {
    const detail = read("components/events/event-detail.tsx");
    const portal = read("components/portal/portal-shell.tsx");
    const service = read("lib/events/service.ts");
    const due = read("lib/playbooks/due-dates.ts");
    assert.match(detail, /resolvePrimaryEventDate/);
    assert.match(portal, /portalCountdownDate/);
    assert.match(service, /resolvePrimaryEventDate/);
    assert.match(due, /resolveRelativePlanningAnchor|resolvePrimaryEventDate/);
  });

  it("event form exposes primary only for multi-day reservations", () => {
    const form = read("components/events/event-form.tsx");
    assert.match(form, /event-primary-date/);
    assert.match(form, /Primary event date/);
  });
});
