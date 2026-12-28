/**
 * In the evening, UTC is already on tomorrow. The record payment forms used the
 * UTC date, so "Date received" started on tomorrow. The plan's Next Payment box
 * also skipped an installment once part of it was paid.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

import { venueToday } from "@/lib/venue/timezone";

const plan = readFileSync("components/payments/payment-schedule-detail.tsx", "utf8");
const dialog = readFileSync("components/invoices/record-offline-payment-dialog.tsx", "utf8");

it("8:15 PM in New York is still that day", () => {
  assert.equal(venueToday("America/New_York", new Date("2026-12-28T01:15:00Z")), "2026-12-27");
});

it("both record payment forms start on today at the venue", () => {
  for (const source of [plan, dialog]) {
    assert.match(source, /React\.useState\(\(\) => venueToday\(venueTimezone\)\)/);
    assert.doesNotMatch(source, /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/);
  }
  assert.match(dialog, /setPaidDate\(venueToday\(venueTimezone\)\)/);
});

it("Next Payment includes a partly paid installment and shows what is left on it", () => {
  const box = plan.slice(plan.indexOf("const next = items"), plan.indexOf("Next Payment</p>") + 200);
  assert.match(box, /i\.status === "partially_paid"/);
  assert.match(box, /next\.amount - \(next\.paidAmount \?\? 0\)/);
  assert.match(box, /formatMoney\(nextAmount\)/);
});
