/**
 * Manual Booked confirmation writes occupancy through book_relationship.
 * Contract and payment automation stay non-booking.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

import {
  assignmentRowIssues,
  bookingConfirmationError,
  bookingConfirmationIncompleteWarning,
} from "@/lib/booking-journey/confirmed-occupancy";
import { prefillBookingConfirmation } from "@/lib/booking-journey/confirmation-draft";

const root = resolve(process.cwd());
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const sql = read("supabase/migrations/20261413300000_book_relationship_confirmed_occupancy.sql");
const fnStart = sql.indexOf("create or replace function public.book_relationship");
const fn = sql.slice(fnStart, sql.indexOf("$$;", fnStart));
const book = read("lib/booking-journey/book-client.ts");
const service = read("lib/leads/service.ts");
const dialog = read("components/leads/pipeline-booked-confirm-dialog.tsx");

describe("confirmed booking occupancy", () => {
  it("requires only the event date; spaces/times are a soft warning with override", () => {
    assert.equal(
      bookingConfirmationError({
        eventDate: "",
        eventEndDate: null,
        startTime: null,
        endTime: null,
        spaceId: null,
        assignments: [],
      }, 1),
      "A date is required before booking this relationship.",
    );
    assert.equal(
      bookingConfirmationError({
        eventDate: "2099-04-01",
        eventEndDate: null,
        startTime: null,
        endTime: null,
        spaceId: null,
        assignments: [],
      }, 3),
      null,
    );
    assert.equal(
      bookingConfirmationError({
        eventDate: "2099-04-01",
        eventEndDate: null,
        startTime: null,
        endTime: null,
        spaceId: null,
        assignments: [],
      }, 1),
      null,
    );
    assert.match(
      bookingConfirmationIncompleteWarning({
        eventDate: "2099-04-01",
        eventEndDate: null,
        startTime: null,
        endTime: null,
        spaceId: null,
        assignments: [],
      }) ?? "",
      /not selected spaces and\/or times/,
    );
    assert.equal(
      bookingConfirmationIncompleteWarning({
        eventDate: "2099-04-01",
        eventEndDate: null,
        startTime: "16:00",
        endTime: "22:00",
        spaceId: "barn",
        assignments: [],
      }),
      null,
    );
    // Prefill may carry event-wide times while spaces stay unassigned — still warn.
    assert.match(
      bookingConfirmationIncompleteWarning({
        eventDate: "2099-04-01",
        eventEndDate: null,
        startTime: "16:00",
        endTime: "22:00",
        spaceId: null,
        assignments: [],
      }) ?? "",
      /not selected spaces and\/or times/,
    );
  });

  it("prefills from the lead and does not treat a hold as already confirmed", () => {
    const prefill = prefillBookingConfirmation({
      eventType: "wedding",
      eventDate: "2099-04-01",
      endDate: null,
      plannedSpaceId: "barn",
      holds: [{
        status: "active",
        holdDate: "2099-04-01",
        endDate: "2099-04-01",
        startTime: "10:00:00",
        endTime: "12:00:00",
        spaceId: "garden",
        spaceIds: ["garden"],
      }],
      preferences: [],
      assignments: [],
    });
    assert.equal(prefill.eventDate, "2099-04-01");
    assert.equal(prefill.spaceId, "barn");
    assert.equal(prefill.startTime, "10:00");
    assert.doesNotMatch(dialog, /onConfirm\(\)/);
    assert.match(dialog, /data-testid="booking-confirm-date"/);
    assert.match(dialog, /data-testid="booking-confirm-end-date"/);
    assert.match(dialog, /data-testid="booking-confirm-start"/);
    assert.match(dialog, /data-testid="booking-confirm-end"/);
    assert.doesNotMatch(dialog, /missingRequiredSpace/);
    assert.match(dialog, /acknowledgeIncomplete/);
    assert.match(dialog, /Save without spaces\/times/);
    assert.match(dialog, /bookingConfirmationIncompleteWarning/);
    assert.match(dialog, /excludeLeadId=\{draft\.leadId/);
    assert.match(dialog, /sourceHoldDates/);
  });

  it("passes the submitted occupancy into the one booking transaction", () => {
    assert.match(book, /p_confirmed_occupancy/);
    assert.match(book, /confirmedOccupancy/);
    const confirm = service.slice(service.indexOf("export async function confirmPipelineBookedMove"));
    assert.match(confirm, /confirmedOccupancy: occupancy/);
    assert.match(confirm, /bookingConfirmationError/);
    const ret = service.slice(service.indexOf("export async function returnLeadToBooked"));
    assert.match(ret, /confirmedOccupancy: occupancy/);
    const back = service.slice(service.indexOf("export async function returnClientToBooked"));
    assert.match(back, /confirmedOccupancy: occupancy/);
  });

  it("writes assignments before booked_at and converts overlapping holds in the same function", () => {
    const hold = fn.indexOf("update public.date_holds");
    const assign = fn.indexOf("delete from public.event_space_assignments");
    const stamp = fn.indexOf("booked_at = coalesce(booked_at, v_booked_on)");
    assert.ok(hold > 0 && assign > hold && stamp > assign);
    assert.match(fn, /p_confirmed_occupancy/);
    assert.match(fn, /v_max_sim >= 2/);
    assert.match(fn, /if v_newly and v_lead_id is not null and not v_confirmed/);
    assert.match(fn, /hold_date >= v_event_date/);
  });

  it("contract and payment automation do not book", () => {
    const stamp = read("lib/booking-journey/stamp-commercial-booked-at.ts");
    const contracts = read("lib/contracts/service.ts");
    const payments = read("lib/payments/service.ts");
    for (const source of [stamp, contracts, payments]) {
      assert.doesNotMatch(source, /bookClient\(/);
      assert.doesNotMatch(source, /book_relationship/);
      assert.doesNotMatch(source, /updateLeadSalesStage\([^)]*booked/);
    }
    assert.match(stamp, /return null/);
  });

  it("does not source required vendors from Setup Profile requiredVendorIds", () => {
    const requiredSql = read(
      "supabase/migrations/20261413500000_book_relationship_assign_required_vendors.sql",
    );
    const start = requiredSql.indexOf("create or replace function public.book_relationship");
    const requiredFn = requiredSql.slice(start, requiredSql.indexOf("$$;", start));
    assert.match(requiredFn, /is_required = true/);
    assert.match(requiredFn, /venue_vendor_relationships/);
    assert.doesNotMatch(requiredFn, /template_refs/);
    assert.doesNotMatch(requiredFn, /from public\.venue_setup_profiles/);
  });

  it("persists component scheduledDate and validates within the overall range", () => {
    const mig = read("supabase/migrations/20261417100000_assignment_component_scheduled_dates.sql");
    assert.match(mig, /add column if not exists scheduled_date date/);
    assert.match(mig, /x\.value->>'scheduledDate'/);
    assert.match(mig, /occ_date date/);
    assert.match(dialog, /booking-schedule-preview/);
    assert.match(dialog, /Proposed final schedule/);
    assert.equal(
      bookingConfirmationError({
        eventDate: "2027-09-03",
        eventEndDate: "2027-09-04",
        startTime: "18:00",
        endTime: "22:00",
        spaceId: "barn",
        assignments: [{
          useKey: "rehearsal_dinner",
          useLabel: "Rehearsal Dinner",
          spaceId: "barn",
          startTime: "18:00",
          endTime: "21:00",
          scheduledDate: "2027-09-05",
        }],
      }, 2),
      "Each component date must fall within the overall event dates.",
    );
    assert.equal(
      bookingConfirmationError({
        eventDate: "2027-09-03",
        eventEndDate: "2027-09-04",
        startTime: "18:00",
        endTime: "22:00",
        spaceId: "barn",
        assignments: [
          {
            useKey: "rehearsal_dinner",
            useLabel: "Rehearsal Dinner",
            spaceId: "barn",
            startTime: "18:00",
            endTime: "21:00",
            scheduledDate: "2027-09-03",
          },
          {
            useKey: "reception",
            useLabel: "Reception",
            spaceId: "barn",
            startTime: "16:00",
            endTime: "22:00",
            scheduledDate: "2027-09-04",
          },
        ],
      }, 2),
      null,
    );
    assert.equal(
      bookingConfirmationError({
        eventDate: "2027-05-08",
        eventEndDate: "2027-05-09",
        startTime: "14:00",
        endTime: "22:00",
        spaceId: "barn",
        assignments: [{
          useKey: "reception",
          useLabel: "Reception",
          spaceId: "barn",
          startTime: "18:00",
          endTime: "22:00",
          scheduledDate: null,
        }],
      }, 2),
      null,
    );
    assert.match(
      bookingConfirmationIncompleteWarning({
        eventDate: "2027-05-08",
        eventEndDate: "2027-05-09",
        startTime: "14:00",
        endTime: "22:00",
        spaceId: "barn",
        assignments: [{
          useKey: "reception",
          useLabel: "Reception",
          spaceId: "barn",
          startTime: "18:00",
          endTime: "22:00",
          scheduledDate: null,
        }],
      }) ?? "",
      /not selected spaces and\/or times/,
    );
    const prefill = prefillBookingConfirmation({
      eventType: "wedding",
      eventDate: "2027-09-04",
      endDate: "2027-09-04",
      plannedSpaceId: null,
      preferences: [{
        id: "p1",
        useKey: "rehearsal_dinner",
        preferenceKind: "venue_space",
        spaceId: "barn",
        externalLocation: null,
        scheduledDate: "2027-09-03",
      }],
    });
    assert.equal(prefill.assignments[0]?.scheduledDate, "2027-09-03");
  });

  it("marks exactly which fields an assigned space is missing", () => {
    const row = { useKey: "getting_ready", useLabel: "Getting Ready", spaceId: "villa", scheduledDate: "2027-07-07", startTime: null, endTime: null };
    assert.deepEqual(assignmentRowIssues(row), { start: "Required", end: "Required" });
    assert.deepEqual(assignmentRowIssues({ ...row, startTime: "14:00", endTime: "13:00" }), { end: "Must be after start" });
    assert.deepEqual(assignmentRowIssues({ ...row, scheduledDate: null, startTime: "14:00", endTime: "17:00" }), { date: "Required" });
    assert.deepEqual(assignmentRowIssues({ ...row, startTime: "14:00", endTime: "17:00" }), {});
    assert.deepEqual(assignmentRowIssues({ ...row, spaceId: "" }), {});
    const timed = { ...row, startTime: "14:00", endTime: "17:00" };
    assert.deepEqual(assignmentRowIssues(timed, { eventDate: "2027-07-08" }), { date: "Outside the event dates" });
    assert.deepEqual(assignmentRowIssues(timed, { eventDate: "2027-07-06", eventEndDate: "2027-07-06" }), { date: "Outside the event dates" });
    assert.deepEqual(assignmentRowIssues(timed, { eventDate: "2027-07-06", eventEndDate: "2027-07-08" }), {});
  });

  it("hard-rejects a component date outside the event range when a date is entered", () => {
    assert.equal(
      bookingConfirmationError({
        eventDate: "2061-05-11",
        eventEndDate: null,
        startTime: null,
        endTime: null,
        spaceId: null,
        assignments: [{ useKey: "ceremony", useLabel: "Ceremony", spaceId: "barn", scheduledDate: "2071-11-13", startTime: "14:00", endTime: "15:00" }],
      }, 1),
      "Each component date must fall within the overall event dates.",
    );
  });

  it("incomplete component times warn instead of blocking; hard errors still highlight fields", () => {
    const editor = read("components/events/event-space-assignments-editor.tsx");
    assert.match(dialog, /showMissing=\{showMissing\}/);
    assert.match(dialog, /setShowMissing\(true\)/);
    assert.match(dialog, /data-testid="booking-confirm-missing"/);
    assert.match(dialog, /data-testid="booking-confirm-incomplete-warning"/);
    assert.match(dialog, /querySelector<HTMLElement>\('\[aria-invalid="true"\]'\)/);
    assert.match(editor, /aria-invalid=\{issues\.start \? true : undefined\}/);
    assert.match(editor, /aria-invalid=\{issues\.end \? true : undefined\}/);
    assert.match(
      bookingConfirmationIncompleteWarning({
        eventDate: "2061-05-11",
        eventEndDate: null,
        startTime: null,
        endTime: null,
        spaceId: null,
        assignments: [{ useKey: "ceremony", useLabel: "Ceremony", spaceId: "barn", scheduledDate: "2061-05-11", startTime: null, endTime: null }],
      }) ?? "",
      /not selected spaces and\/or times/,
    );
    assert.equal(
      bookingConfirmationError({
        eventDate: "2061-05-11",
        eventEndDate: null,
        startTime: null,
        endTime: null,
        spaceId: null,
        assignments: [{ useKey: "ceremony", useLabel: "Ceremony", spaceId: "barn", scheduledDate: "2061-05-11", startTime: null, endTime: null }],
      }, 1),
      null,
    );
  });

  it("DB booking path allows confirmation without a space even when max simultaneous is above one", () => {
    const mig = read("supabase/migrations/20270413010000_book_relationship_date_only_confirmation.sql");
    assert.match(mig, /create or replace function public\.book_relationship/);
    assert.doesNotMatch(
      mig,
      /Assign an Event Space before booking\. This venue can host more than one event at the same time\./,
    );
    assert.match(mig, /Spaces\/times are optional at booking confirmation/);
  });

  it("occupancy assert allows date-only Booked on multi-sim venues", () => {
    const mig = read("supabase/migrations/20270413020000_evaluate_event_availability_date_only.sql");
    assert.match(mig, /create or replace function public\.evaluate_event_availability/);
    assert.doesNotMatch(mig, /code', 'missing_space'/);
    assert.match(mig, /Spaces are optional at booking confirmation/);
    assert.match(mig, /code', 'no_spaces'/);
  });
});
