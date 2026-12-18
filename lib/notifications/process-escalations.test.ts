import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { processEscalations } from "@/lib/notifications/engine";

type Row = Record<string, unknown>;

function createEscalationStub(
  tasks: Row[],
  timezones: Record<string, string | null> = {},
) {
  const notifications: Row[] = [];
  const taskUpdates: Array<{ id: unknown; payload: Row }> = [];
  let venueLookupCount = 0;

  function from(table: string) {
    let eqId: unknown = null;
    let op: "select" | "update" = "select";
    let payload: Row | null = null;
    const run = () => {
      if (table === "venues" && op === "select") {
        venueLookupCount++;
        const key = String(eqId ?? "");
        if (key in timezones) return { data: { timezone: timezones[key] }, error: null };
        return { data: null, error: null };
      }
      if (table === "event_tasks" && op === "select") {
        return { data: tasks.filter((t) => t.escalated_at == null && t.due_date != null), error: null };
      }
      if (table === "event_tasks" && op === "update") {
        taskUpdates.push({ id: eqId, payload: payload ?? {} });
        const target = tasks.find((t) => t.id === eqId);
        if (target && payload) Object.assign(target, payload);
        return { data: null, error: null };
      }
      return { data: [], error: null };
    };
    const builder: Record<string, unknown> = {
      select() { return builder; },
      update(row: Row) { op = "update"; payload = row; return builder; },
      eq(col: string, val: unknown) { if (col === "id") eqId = val; return builder; },
      not() { return builder; },
      is() { return builder; },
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
    notifications,
    taskUpdates,
    getVenueLookupCount: () => venueLookupCount,
  };
}

describe("processEscalations venue timezone", () => {
  it("waits until local venue midnight instead of escalating at midnight UTC", async () => {
    const task = {
      id: "task-1",
      venue_id: "venue-central",
      event_id: "event-1",
      title: "Send final layout",
      due_date: "2026-12-16",
      escalation_after_days: 2, // escalates 2026-12-18
      escalated_at: null,
    };
    const db = createEscalationStub([task], { "venue-central": "America/Chicago" });

    // 2026-12-18 00:05Z = 2026-12-17 6:05 PM CST — still Dec 17 locally.
    const before = await processEscalations(db.client, new Date("2026-12-18T00:05:00Z"));
    assert.equal(before.skipped, 1);
    assert.equal(before.sent, 0);
    assert.equal(db.notifications.length, 0);
    assert.equal(db.taskUpdates.length, 0);

    // 2026-12-18 06:05Z = 2026-12-18 12:05 AM CST — now Dec 18 locally.
    const after = await processEscalations(db.client, new Date("2026-12-18T06:05:00Z"));
    assert.equal(after.sent, 1);
    assert.equal(db.notifications.length, 1);
    assert.equal(db.notifications[0]?.p_type, "task_escalated");
    assert.equal(db.taskUpdates.length, 1);
  });

  it("caches timezone lookups per venue and uses DST-safe calendar arithmetic", async () => {
    const tasks = [
      { id: "t-a", venue_id: "v1", event_id: "e1", title: "A", due_date: "2026-03-07", escalation_after_days: 2, escalated_at: null },
      { id: "t-b", venue_id: "v1", event_id: "e1", title: "B", due_date: "2026-03-08", escalation_after_days: 2, escalated_at: null },
    ];
    const db = createEscalationStub(tasks, { v1: "America/Chicago" });

    // Across US spring-forward (2026-03-08): 2026-03-09 05:05Z = 2026-03-09 12:05 AM CDT.
    // t-a (Mar 7 + 2 = Mar 9) escalates; t-b (Mar 8 + 2 = Mar 10) is skipped.
    const res = await processEscalations(db.client, new Date("2026-03-09T05:05:00Z"));
    assert.equal(res.sent, 1);
    assert.equal(res.skipped, 1);
    assert.equal(db.getVenueLookupCount(), 1);
  });
});
