import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  buildTourReminderRows,
  tourReminderAt,
  tourReminderMatchesSchedule,
} from "@/lib/tours/tour-reminders";

const SERVICE = readFileSync(resolve("lib/tours/service.ts"), "utf8");
const ENGINE = readFileSync(resolve("lib/notifications/engine.ts"), "utf8");

describe("tour reminder schedule", () => {
  it("schedules the reminder one day before the tour", () => {
    assert.equal(tourReminderAt("2027-06-02T18:00:00.000Z"), "2027-06-01T18:00:00.000Z");
    assert.equal(tourReminderMatchesSchedule("2027-06-01T18:00:00.000Z", "2027-06-02T18:00:00.000Z"), true);
    assert.equal(tourReminderMatchesSchedule("2027-06-01T18:00:00.000Z", "2027-06-04T18:00:00.000Z"), false);
  });

  it("reminds the venue and the client when the client has an email", () => {
    const rows = buildTourReminderRows({
      venueId: "venue-1",
      appointmentId: "tour-1",
      scheduledAt: "2027-06-02T18:00:00.000Z",
      contactEmail: "client@example.test",
    });
    assert.deepEqual(rows.map((row) => row.notify_role), ["coordinator", "couple"]);
    assert.equal(rows[0]?.scheduled_for, "2027-06-01T18:00:00.000Z");
  });

  it("reschedule replaces the old reminder, and a finished tour cancels a waiting one", () => {
    const staffBook = SERVICE.slice(
      SERVICE.indexOf("export async function scheduleTourForLead"),
      SERVICE.indexOf("export async function rescheduleTour"),
    );
    assert.match(staffBook, /scheduleTourRemindersForAppointment/);

    const reschedule = SERVICE.slice(SERVICE.indexOf("export async function rescheduleTour"));
    const rescheduleBody = reschedule.slice(0, reschedule.indexOf("const STATUS_TO_SIGNAL"));
    assert.match(rescheduleBody, /replaceTourReminders/);

    const update = SERVICE.slice(SERVICE.indexOf("export async function updateTourStatus"));
    assert.match(update, /status === "completed"/);
    assert.match(update, /cancelPendingTourReminders/);
    assert.match(update, /restoreTourRemindersIfNeeded/);
  });

  it("the sender skips a completed tour and a reminder left on the old time", () => {
    assert.match(ENGINE, /tourAppt\.status === "completed"/);
    assert.match(ENGINE, /tourReminderMatchesSchedule/);
  });
});
