import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { processObligationTransitions } from "@/lib/notifications/obligation-engine";

type Row = Record<string, unknown>;
type Filter =
  | { op: "eq"; col: string; val: unknown }
  | { op: "in"; col: string; val: unknown[] }
  | { op: "lt"; col: string; val: string };

/**
 * Records the writes processObligationTransitions issues and answers its
 * reads from those rows. This is not a live database.
 */
function createTransitionStub(lines: Row[]) {
  const reminders: Row[] = [];
  const paymentUpdates: Array<{ payload: Row; filters: Filter[] }> = [];
  const reminderUpdates: Array<{ payload: Row; filters: Filter[] }> = [];
  const reminderInserts: Row[] = [];
  const notifications: Row[] = [];

  function matches(row: Row, filters: Filter[]) {
    return filters.every((filter) => {
      if (filter.op === "eq") return row[filter.col] === filter.val;
      if (filter.op === "in") return filter.val.includes(row[filter.col]);
      return String(row[filter.col]) < filter.val;
    });
  }

  function from(table: string) {
    const filters: Filter[] = [];
    let op: "select" | "insert" | "update" = "select";
    let payload: Row | null = null;
    const run = () => {
      if (table === "payment_line_items" && op === "select") {
        return { data: lines.filter((row) => matches(row, filters)), error: null };
      }
      if (table === "payment_line_items" && op === "update") {
        paymentUpdates.push({ payload: payload ?? {}, filters: [...filters] });
        return { data: null, error: null };
      }
      if (table === "task_reminders" && op === "select") {
        return { data: reminders.filter((row) => matches(row, filters)).slice(0, 1), error: null };
      }
      if (table === "task_reminders" && op === "update") {
        reminderUpdates.push({ payload: payload ?? {}, filters: [...filters] });
        for (const row of reminders) {
          if (matches(row, filters)) Object.assign(row, payload);
        }
        return { data: null, error: null };
      }
      if (table === "task_reminders" && op === "insert") {
        const row = { id: `rem-${reminderInserts.length + 1}`, ...payload };
        reminderInserts.push(row);
        reminders.push(row);
        return { data: null, error: null };
      }
      if (table === "venue_reminder_cadence") {
        return { data: null, error: null };
      }
      if (table === "contracts") {
        return { data: [], error: null };
      }
      return { data: [], error: null };
    };
    const builder: Record<string, unknown> = {
      select() { return builder; },
      insert(row: Row) { op = "insert"; payload = row; return builder; },
      update(row: Row) { op = "update"; payload = row; return builder; },
      eq(col: string, val: unknown) { filters.push({ op: "eq", col, val }); return builder; },
      in(col: string, val: unknown[]) { filters.push({ op: "in", col, val }); return builder; },
      lt(col: string, val: string) { filters.push({ op: "lt", col, val }); return builder; },
      lte() { return builder; },
      is() { return builder; },
      not() { return builder; },
      limit() { return builder; },
      maybeSingle() { return Promise.resolve(run()); },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve(run()).then(resolve, reject);
      },
    };
    return builder;
  }

  return {
    client: {
      from,
      rpc(_name: string, args: Row) {
        notifications.push(args);
        return Promise.resolve({ data: "notification", error: null });
      },
    },
    lines,
    paymentUpdates,
    reminderUpdates,
    reminderInserts,
    notifications,
  };
}

describe("processObligationTransitions", () => {
  it("starts one overdue reminder for a past-due partial balance and skips a zero balance", async () => {
    const owing = {
      id: "line-partial",
      venue_id: "venue-fancy",
      schedule_id: "schedule-1",
      label: "Partial balance",
      amount: 1000,
      paid_amount: 400,
      refunded_amount: 0,
      due_date: "2020-01-01",
      status: "partially_paid",
      payment_schedules: { event_id: "event-1" },
    };
    const zero = {
      id: "line-zero",
      venue_id: "venue-fancy",
      schedule_id: "schedule-1",
      label: "Zero balance",
      amount: 500,
      paid_amount: 500,
      refunded_amount: 0,
      due_date: "2020-01-01",
      status: "partially_paid",
      payment_schedules: { event_id: "event-1" },
    };
    const db = createTransitionStub([owing, zero]);

    const first = await processObligationTransitions(db.client);

    assert.equal(first.failed, 0);
    assert.deepEqual(first.errors, []);
    assert.equal(owing.status, "partially_paid");
    assert.equal(zero.status, "partially_paid");
    assert.equal(db.paymentUpdates.length, 0);
    assert.equal(db.reminderInserts.length, 1);
    assert.equal(db.reminderInserts[0]?.payment_line_item_id, "line-partial");
    assert.equal(db.reminderInserts[0]?.reminder_type, "overdue");
    assert.equal(db.reminderInserts[0]?.venue_id, "venue-fancy");
    assert.equal(db.reminderInserts[0]?.notify_role, "couple");
    assert.equal(db.reminderInserts[0]?.after_due_recur_interval_days, 1);
    assert.equal(
      db.reminderInserts.filter((row) => row.payment_line_item_id === "line-zero").length,
      0,
    );
    assert.equal(db.notifications.length, 1);
    assert.equal(db.notifications[0]?.p_venue_id, "venue-fancy");
    assert.equal(db.notifications[0]?.p_type, "payment_overdue");

    const second = await processObligationTransitions(db.client);

    assert.equal(second.sent, 0);
    assert.equal(second.failed, 0);
    assert.equal(db.reminderInserts.length, 1);
    assert.equal(db.paymentUpdates.length, 0);
    assert.equal(db.notifications.length, 1);
    assert.equal(owing.status, "partially_paid");
    assert.equal(zero.status, "partially_paid");
  });
});
