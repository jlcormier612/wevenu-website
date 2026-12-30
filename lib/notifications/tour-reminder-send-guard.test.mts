/**
 * A day-before tour reminder must not send after the tour is completed, or
 * after the tour was moved and this reminder still belongs to the old time.
 */
import assert from "node:assert/strict";
import { before, beforeEach, describe, it, mock } from "node:test";

type Row = Record<string, unknown>;

const emails: string[] = [];
let reminders: Row[] = [];

mock.module("@/lib/email/send", {
  namedExports: {
    sendEmail: async ({ to }: { to: string }) => {
      emails.push(to);
      return { ok: true, method: "resend", providerId: "email-1" };
    },
  },
});
mock.module("@/lib/conversations/record-external-outbound", {
  namedExports: { recordExternalClientOutbound: async () => undefined },
});
mock.module("@/lib/conversations/resolve-couple-thread", {
  namedExports: { resolveVenueCoupleThreadId: async () => null },
});

const db = {
  rpc: async () => ({ data: null, error: null }),
  from(table: string) {
    if (table === "venue_reminder_cadence") {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: { tour_reminders_enabled: true }, error: null }),
      };
      return chain;
    }
    const equals: [string, unknown][] = [];
    const isNull: string[] = [];
    let op: "select" | "insert" | "update" = "select";
    let payload: Row = {};
    let head = false;
    const rows = () => reminders.filter((row) =>
      equals.every(([col, value]) => row[col] === value)
      && isNull.every((col) => row[col] == null));
    const run = () => {
      if (table === "venues") {
        return { data: { email: "venue@example.test", name: "The Venue", timezone: "America/New_York" }, error: null };
      }
      if (table === "notification_log") return { data: null, error: null };
      if (table !== "task_reminders") return { data: null, error: null };
      if (head) return { data: null, count: 0, error: null };
      const found = rows();
      if (op === "update") for (const row of found) Object.assign(row, payload);
      return { data: found.map((row) => ({ ...row })), error: null };
    };
    const chain: Record<string, unknown> = {
      select(_cols: string, options?: { head?: boolean }) { head = Boolean(options?.head); return chain; },
      insert(row: Row) { op = "insert"; payload = row; return chain; },
      update(row: Row) { op = "update"; payload = row; return chain; },
      eq(col: string, value: unknown) { equals.push([col, value]); return chain; },
      is(col: string) { isNull.push(col); return chain; },
      not() { return chain; },
      maybeSingle() {
        const { data, error } = run() as { data: unknown; error: unknown };
        return Promise.resolve({ data: Array.isArray(data) ? data[0] ?? null : data, error });
      },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve(run()).then(resolve, reject);
      },
    };
    for (const name of ["lte", "gt", "in", "order", "limit"]) chain[name] = () => chain;
    return chain;
  },
};

let processReminders: (scope: undefined, supabase: typeof db) => Promise<{
  sent: number; skipped: number; failed: number; errors: string[];
}>;

before(async () => {
  const engine = await import("@/lib/notifications/engine");
  processReminders = (scope, supabase) => engine.processReminders(scope, supabase as never);
});

function queue(tour: Row, scheduledFor: string) {
  reminders = [{
    id: "reminder-1",
    venue_id: "venue-1",
    status: "pending",
    attempt_count: 0,
    reminder_type: "upcoming",
    notify_role: "coordinator",
    scheduled_for: scheduledFor,
    next_attempt_at: scheduledFor,
    tour_appointment_id: "tour-1",
    tour_appointment: tour,
    after_due_recur_interval_days: null,
  }];
}

beforeEach(() => { emails.length = 0; });

describe("tour reminders at send time", () => {
  it("does not email staff after the tour is already completed", async () => {
    queue({
      id: "tour-1",
      scheduled_at: "2027-06-02T18:00:00.000Z",
      duration_minutes: 60,
      contact_name: "Ada",
      contact_email: "client@example.test",
      status: "completed",
      lead_id: null,
    }, "2027-06-01T18:00:00.000Z");
    const result = await processReminders(undefined, db);
    assert.deepEqual(emails, []);
    assert.equal(result.skipped, 1);
    assert.equal(reminders[0]?.status, "skipped");
  });

  it("does not email a reminder that still belongs to the old tour time", async () => {
    queue({
      id: "tour-1",
      scheduled_at: "2027-06-04T18:00:00.000Z",
      duration_minutes: 60,
      contact_name: "Ada",
      contact_email: "client@example.test",
      status: "scheduled",
      lead_id: null,
    }, "2027-06-01T18:00:00.000Z");
    const result = await processReminders(undefined, db);
    assert.deepEqual(emails, []);
    assert.equal(result.skipped, 1);
    assert.equal(reminders[0]?.status, "skipped");
  });

  it("still emails staff the day before an upcoming tour", async () => {
    queue({
      id: "tour-1",
      scheduled_at: "2027-06-02T18:00:00.000Z",
      duration_minutes: 60,
      contact_name: "Ada",
      contact_email: "client@example.test",
      status: "scheduled",
      lead_id: "lead-1",
    }, "2027-06-01T18:00:00.000Z");
    const result = await processReminders(undefined, db);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(emails, ["venue@example.test"]);
    assert.equal(result.sent, 1);
    assert.equal(reminders[0]?.status, "sent");
  });
});
