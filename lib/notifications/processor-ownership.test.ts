/**
 * Task/tour processing must never claim payment or contract reminders.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { EMAIL_DELIVERY_LEASE_MS } from "@/lib/notifications/email-delivery-retry";
import {
  isContractOwnedReminder,
  isPaymentOwnedReminder,
  isTaskTourOwnedReminder,
} from "@/lib/notifications/reminder-ownership";

type Row = {
  id: string;
  payment_line_item_id: string | null;
  contract_id: string | null;
  status: "pending" | "sent" | "skipped";
  next_attempt_at: number;
};

function claim(
  rows: Map<string, Row>,
  id: string,
  nowMs: number,
): Row | null {
  const row = rows.get(id);
  if (!row || row.status !== "pending") return null;
  if (row.next_attempt_at > nowMs) return null;
  row.next_attempt_at = nowMs + EMAIL_DELIVERY_LEASE_MS;
  return { ...row };
}

describe("reminder processor ownership", () => {
  const payment: Row = {
    id: "pay-1",
    payment_line_item_id: "pli-1",
    contract_id: null,
    status: "pending",
    next_attempt_at: 0,
  };
  const contract: Row = {
    id: "con-1",
    payment_line_item_id: null,
    contract_id: "ctr-1",
    status: "pending",
    next_attempt_at: 0,
  };
  const task: Row = {
    id: "task-1",
    payment_line_item_id: null,
    contract_id: null,
    status: "pending",
    next_attempt_at: 0,
  };

  it("classifies payment, contract, and task/tour rows", () => {
    assert.equal(isTaskTourOwnedReminder(payment), false);
    assert.equal(isTaskTourOwnedReminder(contract), false);
    assert.equal(isTaskTourOwnedReminder(task), true);
    assert.equal(isPaymentOwnedReminder(payment), true);
    assert.equal(isPaymentOwnedReminder(task), false);
    assert.equal(isContractOwnedReminder(contract), true);
    assert.equal(isContractOwnedReminder(task), false);
  });

  it("task/tour selection never claims payment or contract reminders", () => {
    const now = Date.parse("2026-12-08T12:00:00.000Z");
    const rows = new Map<string, Row>([
      [payment.id, { ...payment, next_attempt_at: now }],
      [contract.id, { ...contract, next_attempt_at: now }],
      [task.id, { ...task, next_attempt_at: now }],
    ]);
    const selected = [...rows.values()].filter(isTaskTourOwnedReminder);
    assert.deepEqual(selected.map((r) => r.id), ["task-1"]);
    for (const row of selected) claim(rows, row.id, now);
    assert.equal(rows.get("pay-1")!.next_attempt_at, now);
    assert.equal(rows.get("con-1")!.next_attempt_at, now);
    assert.ok(rows.get("task-1")!.next_attempt_at > now);
  });

  it("payment reminders stay claimable by the obligation processor in the same cycle", () => {
    const now = Date.parse("2026-12-08T12:00:00.000Z");
    const rows = new Map<string, Row>([
      [payment.id, { ...payment, next_attempt_at: now }],
    ]);
    const taskOwned = [...rows.values()].filter(isTaskTourOwnedReminder);
    assert.equal(taskOwned.length, 0);
    const obligationOwned = [...rows.values()].filter(isPaymentOwnedReminder);
    const claimed = claim(rows, obligationOwned[0]!.id, now);
    assert.ok(claimed);
    assert.equal(claimed.id, "pay-1");
  });

  it("contract reminders stay claimable by the contract processor", () => {
    const now = Date.parse("2026-12-08T12:00:00.000Z");
    const rows = new Map<string, Row>([
      [contract.id, { ...contract, next_attempt_at: now }],
    ]);
    assert.equal([...rows.values()].filter(isTaskTourOwnedReminder).length, 0);
    const claimed = claim(rows, [...rows.values()].filter(isContractOwnedReminder)[0]!.id, now);
    assert.ok(claimed);
    assert.equal(claimed.id, "con-1");
  });

  it("skipped reminders do not retain a send lease when left pending", () => {
    const now = Date.parse("2026-12-08T12:00:00.000Z");
    const row: Row = { ...task, next_attempt_at: now };
    const rows = new Map<string, Row>([[row.id, row]]);
    const claimed = claim(rows, row.id, now);
    assert.ok(claimed);
    // Eligibility skip of a still-pending row must release the lease.
    rows.get(row.id)!.next_attempt_at = now;
    const again = claim(rows, row.id, now);
    assert.ok(again, "released lease is claimable by the owning processor");
  });

  it("duplicate processing cannot claim a sent reminder", () => {
    const now = Date.parse("2026-12-08T12:00:00.000Z");
    const rows = new Map<string, Row>([[task.id, { ...task, next_attempt_at: now }]]);
    assert.ok(claim(rows, task.id, now));
    rows.get(task.id)!.status = "sent";
    assert.equal(claim(rows, task.id, now), null);
  });

  it("a skip after a wrong-owner claim would starve the owner — selection must prevent that", () => {
    const now = Date.parse("2026-12-08T12:00:00.000Z");
    const stolen = { ...payment, next_attempt_at: now };
    const rows = new Map<string, Row>([[stolen.id, stolen]]);
    // Simulate the old bug: task engine claims anything pending.
    claim(rows, "pay-1", now);
    const obligationClaim = claim(rows, "pay-1", now);
    assert.equal(obligationClaim, null, "leased row cannot be claimed again this tick");
    assert.ok(rows.get("pay-1")!.next_attempt_at > now);
  });
});

describe("processReminders query excludes obligation rows", () => {
  const engine = readFileSync("lib/notifications/engine.ts", "utf8");
  const obligation = readFileSync("lib/notifications/obligation-engine.ts", "utf8");

  it("filters payment_line_item_id, contract_id, and date_hold_id null on the task/tour query", () => {
    assert.match(engine, /\.is\("payment_line_item_id", null\)/);
    assert.match(engine, /\.is\("contract_id", null\)/);
    assert.match(engine, /\.is\("date_hold_id", null\)/);
  });

  it("payment processor still selects by payment_line_item_id", () => {
    assert.match(obligation, /\.not\("payment_line_item_id", "is", null\)/);
  });

  it("each processor counts already-leased due rows as deferred without claiming them", () => {
    assert.match(engine, /countLeasedDueReminders\(supabase, now, "task_tour"/);
    assert.match(obligation, /countLeasedDueReminders\(supabase, now, "payment"/);
    assert.match(obligation, /countLeasedDueReminders\(supabase, now, "contract"/);
  });

  it("contract processor still selects by contract_id", () => {
    assert.match(obligation, /\.not\("contract_id", "is", null\)/);
  });
});
