import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { processObligationTransitions } from "@/lib/notifications/obligation-engine";

type Row = Record<string, unknown>;
type Filter =
  | { op: "eq"; col: string; val: unknown }
  | { op: "in"; col: string; val: unknown[] }
  | { op: "gt"; col: string; val: number }
  | { op: "lt"; col: string; val: string }
  | { op: "lte"; col: string; val: string };

/**
 * Records the writes processObligationTransitions issues and answers its
 * reads from those rows. This is not a live database.
 */
function createTransitionStub(
  lines: Row[],
  options: { timezones?: Record<string, string | null>; contracts?: Row[] } = {},
) {
  const reminders: Row[] = [];
  const paymentUpdates: Array<{ payload: Row; filters: Filter[] }> = [];
  const reminderUpdates: Array<{ payload: Row; filters: Filter[] }> = [];
  const reminderInserts: Row[] = [];
  const contractUpdates: Array<{ payload: Row; filters: Filter[] }> = [];
  const notifications: Row[] = [];
  let venueLookupCount = 0;

  function matches(row: Row, filters: Filter[]) {
    return filters.every((filter) => {
      if (filter.op === "eq") return row[filter.col] === filter.val;
      if (filter.op === "in") return filter.val.includes(row[filter.col]);
      if (filter.op === "gt") return Number(row[filter.col]) > filter.val;
      if (filter.op === "lte") return String(row[filter.col]) <= filter.val;
      return String(row[filter.col]) < filter.val;
    });
  }

  function from(table: string) {
    const filters: Filter[] = [];
    let op: "select" | "insert" | "update" = "select";
    let payload: Row | null = null;
    const run = () => {
      if (table === "venues" && op === "select") {
        venueLookupCount++;
        const idFilter = filters.find((f) => f.op === "eq" && f.col === "id");
        const venueId = idFilter ? String(idFilter.val) : "";
        if (options.timezones && venueId in options.timezones) {
          return { data: { timezone: options.timezones[venueId] }, error: null };
        }
        return { data: null, error: null };
      }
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
      if (table === "contracts" && op === "select") {
        return { data: (options.contracts ?? []).filter((row) => matches(row, filters)), error: null };
      }
      if (table === "contracts" && op === "update") {
        contractUpdates.push({ payload: payload ?? {}, filters: [...filters] });
        return { data: null, error: null };
      }
      return { data: [], error: null };
    };
    const builder: Record<string, unknown> = {
      select() { return builder; },
      insert(row: Row) { op = "insert"; payload = row; return builder; },
      update(row: Row) { op = "update"; payload = row; return builder; },
      eq(col: string, val: unknown) { filters.push({ op: "eq", col, val }); return builder; },
      in(col: string, val: unknown[]) { filters.push({ op: "in", col, val }); return builder; },
      gt(col: string, val: number) { filters.push({ op: "gt", col, val }); return builder; },
      lt(col: string, val: string) { filters.push({ op: "lt", col, val }); return builder; },
      lte(col: string, val: string) { filters.push({ op: "lte", col, val }); return builder; },
      is() { return builder; },
      not() { return builder; },
      order() { return builder; },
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
    contractUpdates,
    notifications,
    getVenueLookupCount: () => venueLookupCount,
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

  it("leaves a paid invoice alone and names only what is still owed", async () => {
    const base = {
      venue_id: "venue-fancy", schedule_id: "schedule-1", label: "Deposit",
      amount: 10, paid_amount: 6, refunded_amount: 0, due_date: "2020-01-01", status: "partially_paid",
    };
    const db = createTransitionStub([
      { ...base, id: "settled", payment_schedules: { event_id: "event-1", invoices: { status: "paid", balance_due: 0 } } },
      { ...base, id: "settled-pending", status: "pending", paid_amount: 0, payment_schedules: { event_id: "event-1", invoices: { status: "paid", balance_due: 0 } } },
      { ...base, id: "owing", payment_schedules: { event_id: "event-1", invoices: { status: "partially_paid", balance_due: 4 } } },
    ]);
    await processObligationTransitions(db.client);
    assert.equal(db.paymentUpdates.length, 0);
    assert.deepEqual(db.reminderInserts.map((row) => row.payment_line_item_id), ["owing"]);
    assert.equal(db.notifications.length, 1);
    assert.match(String(db.notifications[0]?.p_body), /Deposit \(\$4\.00\)/);
  });

  it("does not raise a staff overdue alert for a void invoice", async () => {
    const db = createTransitionStub([{
      id: "void-line",
      venue_id: "venue-fancy",
      schedule_id: "schedule-void",
      label: "Remaining balance",
      amount: 300,
      paid_amount: 0,
      refunded_amount: 0,
      due_date: "2020-01-01",
      status: "pending",
      payment_schedules: { event_id: "event-1", invoices: { status: "void", balance_due: 6300 } },
    }]);
    await processObligationTransitions(db.client);
    assert.equal(db.notifications.length, 0);
    assert.equal(db.reminderInserts.length, 0);
  });

  it("evaluates payment overdue against the venue timezone, not midnight UTC", async () => {
    const line = {
      id: "line-dec17",
      venue_id: "venue-central",
      schedule_id: "schedule-1",
      label: "50% installment",
      amount: 2874.88,
      paid_amount: 0,
      refunded_amount: 0,
      due_date: "2026-12-17",
      status: "pending",
      payment_schedules: { event_id: "event-1" },
    };
    const db = createTransitionStub([line], {
      timezones: { "venue-central": "America/Chicago" },
    });

    // 2026-12-18 00:05Z = 2026-12-17 6:05 PM CST — still Dec 17 at the venue.
    const beforeLocalMidnight = await processObligationTransitions(
      db.client,
      new Date("2026-12-18T00:05:00Z"),
    );
    assert.equal(beforeLocalMidnight.processed, 0);
    assert.equal(db.paymentUpdates.length, 0);
    assert.equal(db.notifications.length, 0);

    // 2026-12-18 06:05Z = 2026-12-18 12:05 AM CST — now Dec 18 at the venue.
    const afterLocalMidnight = await processObligationTransitions(
      db.client,
      new Date("2026-12-18T06:05:00Z"),
    );
    assert.equal(afterLocalMidnight.sent, 1);
    assert.equal(db.paymentUpdates.length, 1);
    assert.equal(db.paymentUpdates[0]?.payload.status, "overdue");
    assert.equal(db.notifications.length, 1);
    assert.equal(db.notifications[0]?.p_type, "payment_overdue");
  });

  it("evaluates contract expiration and 3-day attention window in the venue timezone and caches lookups", async () => {
    const db = createTransitionStub([], {
      timezones: { "venue-central": "America/Chicago" },
      contracts: [
        { id: "c-today", venue_id: "venue-central", event_id: "e1", title: "Due Today", status: "sent", expires_at: "2026-12-17" },
        { id: "c-4days", venue_id: "venue-central", event_id: "e2", title: "Four Days Out", status: "sent", expires_at: "2026-12-21" },
      ],
    });

    // 2026-12-18 00:05Z = 2026-12-17 6:05 PM CST.
    // c-today is NOT expired yet; c-4days is 4 local days away (only 3 in UTC) so skipped.
    const res = await processObligationTransitions(db.client, new Date("2026-12-18T00:05:00Z"));
    assert.equal(res.sent, 1);
    assert.equal(db.notifications.length, 1);
    assert.equal(db.notifications[0]?.p_title, "Contract needs a signature soon");
    assert.equal(db.getVenueLookupCount(), 1);
  });
});
