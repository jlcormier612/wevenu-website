/**
 * Runs the real reminder processors with email sending recorded instead of
 * sent. A venue's current "overdue" setting must apply to reminders that were
 * already repeating when the venue changed it.
 */
import assert from "node:assert/strict";
import { before, beforeEach, describe, it, mock } from "node:test";

type Row = Record<string, unknown>;

const VENUE = "venue-1";
const emails: string[] = [];
let cadence: Row | null = null;
let cadenceFails = false;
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

const line = {
  id: "line-1", label: "Final balance", amount: 1000, due_date: "2026-12-01",
  status: "overdue", schedule_id: "schedule-1", paid_amount: 0, refunded_amount: 0,
};
const task = {
  id: "task-1", title: "Choose linens", event_id: "event-1", visibility: "couple",
  owner_type: "couple", status: "pending", due_date: "2026-12-01",
  event_tasks_event: {
    id: "event-1", name: "Wedding", event_date: "2027-06-01", client_id: "client-1",
    clients: { id: "client-1", first_name: "Ada", partner_first_name: "Ben", email: "couple@example.test" },
  },
};

const single: Record<string, Row> = {
  venues: { id: VENUE, name: "The Venue", email: "venue@example.test", timezone: "America/New_York" },
  clients: { first_name: "Ada", partner_first_name: "Ben", email: "couple@example.test" },
  payment_schedules: { client_id: "client-1", event_id: "event-1", invoice_id: "invoice-1" },
  invoices: { status: "sent", is_couple_visible: true, balance_due: 1000 },
};

/** Answers the processors' reads and applies their task_reminders writes. */
const db = {
  rpc: async () => ({ data: null, error: null }),
  from(table: string) {
    const equals: [string, unknown][] = [];
    const isNull: string[] = [];
    const notNull: string[] = [];
    let op: "select" | "insert" | "update" = "select";
    let payload: Row = {};
    let head = false;
    const rows = () => reminders.filter((row) =>
      equals.every(([col, value]) => row[col] === value)
      && isNull.every((col) => row[col] == null)
      && notNull.every((col) => row[col] != null));
    const run = () => {
      if (table === "venue_reminder_cadence") {
        return cadenceFails
          ? { data: null, error: { message: "lookup failed" } }
          : { data: cadence, error: null };
      }
      if (table !== "task_reminders") return { data: single[table] ?? null, error: null };
      if (op === "insert") {
        reminders.push({ id: `reminder-${reminders.length + 1}`, status: "pending", attempt_count: 0, ...payload });
        return { data: null, error: null };
      }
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
      not(col: string) { notNull.push(col); return chain; },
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

let run: Record<"payment" | "task", () => Promise<{ sent: number; skipped: number; failed: number; errors: string[] }>>;

before(async () => {
  const { processObligationReminders } = await import("@/lib/notifications/obligation-engine");
  const { processReminders } = await import("@/lib/notifications/engine");
  run = {
    payment: () => processObligationReminders(undefined, db as never),
    task: () => processReminders(undefined, db as never),
  };
});

function queue(kind: "payment" | "task", overrides: Row = {}) {
  reminders = [{
    id: "reminder-1", venue_id: VENUE, status: "pending", attempt_count: 0,
    reminder_type: "overdue", notify_role: "couple",
    scheduled_for: "2026-12-28T15:00:00.000Z", next_attempt_at: "2026-12-28T15:00:00.000Z",
    after_due_recur_interval_days: 1,
    ...(kind === "payment"
      ? { payment_line_item_id: "line-1", payment_line_items: line }
      : { event_task_id: "task-1", event_tasks: task }),
    ...overrides,
  }];
}

beforeEach(() => {
  emails.length = 0;
  cadence = null;
  cadenceFails = false;
});

for (const kind of ["payment", "task"] as const) {
  const setting = `${kind}_after_due_cadence`;
  const other = kind === "payment" ? "task_after_due_cadence" : "payment_after_due_cadence";

  describe(`${kind} overdue reminders that are already repeating`, () => {
    it("stop without another email once the venue chooses Don't send", async () => {
      queue(kind);
      cadence = { [setting]: "none", [other]: "daily" };
      const result = await run[kind]();
      assert.deepEqual(emails, []);
      assert.equal(result.skipped, 1);
      assert.deepEqual(reminders.map((row) => row.status), ["cancelled"]);
    });

    it("send and repeat on the venue's current schedule", async () => {
      queue(kind);
      cadence = { [setting]: "weekly", [other]: "none" };
      const result = await run[kind]();
      assert.deepEqual(result.errors, []);
      assert.deepEqual(emails, ["couple@example.test"]);
      assert.equal(reminders.length, 2);
      assert.equal(reminders[0].status, "sent");
      assert.equal(reminders[1].after_due_recur_interval_days, 7);
      assert.equal(String(reminders[1].scheduled_for).slice(0, 10), "2027-01-04");
    });

    it("keep the default schedule when the venue never changed the setting", async () => {
      queue(kind);
      await run[kind]();
      assert.equal(emails.length, 1);
      assert.equal(reminders[1].after_due_recur_interval_days, kind === "payment" ? 1 : 3);
    });

    it("wait and try again when the setting cannot be read", async () => {
      queue(kind);
      cadenceFails = true;
      const result = await run[kind]();
      assert.deepEqual(emails, []);
      assert.equal(result.failed, 1);
      assert.deepEqual(reminders.map((row) => row.status), ["pending"]);
    });

    it("leave one-time reminders alone", async () => {
      queue(kind, { reminder_type: kind === "payment" ? "overdue" : "due_today", after_due_recur_interval_days: null });
      cadence = { [setting]: "none", [other]: "none" };
      await run[kind]();
      assert.equal(emails.length, 1);
      assert.deepEqual(reminders.map((row) => row.status), ["sent"]);
    });
  });
}
