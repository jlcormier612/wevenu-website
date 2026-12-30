import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  isPaymentLineEligibleForReminder,
  pastDueOverdueStart,
  paymentLineOutstanding,
  paymentLineStillOwes,
} from "@/lib/notifications/payment-reminder-eligibility";

describe("payment reminder eligibility", () => {
  it("does not remind on draft, void, or couple-hidden invoices", async () => {
    const { invoiceAllowsPaymentReminder } = await import("@/lib/notifications/payment-reminder-eligibility");
    assert.equal(invoiceAllowsPaymentReminder("sent", true), true);
    assert.equal(invoiceAllowsPaymentReminder("draft", true), false);
    assert.equal(invoiceAllowsPaymentReminder("void", true), false);
    assert.equal(invoiceAllowsPaymentReminder("sent", false), false);
    const engine = readFileSync(resolve("lib/notifications/obligation-engine.ts"), "utf8");
    assert.match(engine, /invoiceAllowsPaymentReminder/);
    assert.match(engine, /Pay this payment:/);
    assert.match(engine, /paymentReminderPayUrl/);
  });

  it("allows pending unpaid lines for upcoming reminders", () => {
    const item = { status: "pending", amount: 1000, paid_amount: 0 };
    assert.equal(isPaymentLineEligibleForReminder(item, "upcoming").eligible, true);
    assert.equal(paymentLineOutstanding(item), 1000);
  });

  it("allows overdue unpaid lines for overdue reminders", () => {
    const item = { status: "overdue", amount: 2500, paid_amount: 0 };
    assert.equal(isPaymentLineEligibleForReminder(item, "overdue").eligible, true);
    assert.equal(paymentLineStillOwes(item), true);
  });

  it("allows pending unpaid lines for overdue reminders if the flip has not landed", () => {
    assert.equal(
      isPaymentLineEligibleForReminder({ status: "pending", amount: 100, paid_amount: 0 }, "overdue").eligible,
      true,
    );
  });

  it("skips upcoming reminders after the line has flipped overdue", () => {
    const result = isPaymentLineEligibleForReminder(
      { status: "overdue", amount: 100, paid_amount: 0 },
      "upcoming",
    );
    assert.equal(result.eligible, false);
    if (!result.eligible) {
      assert.equal(result.reason, "wrong_phase");
      assert.equal(result.terminalSkip, true);
    }
  });

  it("rejects paid lines", () => {
    const result = isPaymentLineEligibleForReminder(
      { status: "paid", amount: 100, paid_amount: 100 },
      "overdue",
    );
    assert.equal(result.eligible, false);
    if (!result.eligible) assert.equal(result.reason, "terminal");
  });

  it("rejects cancelled and refunded lines", () => {
    for (const status of ["cancelled", "refunded", "partially_refunded"]) {
      const result = isPaymentLineEligibleForReminder(
        { status, amount: 100, paid_amount: 0 },
        "overdue",
      );
      assert.equal(result.eligible, false, status);
      if (!result.eligible) assert.equal(result.reason, "terminal", status);
    }
  });

  it("rejects zero outstanding balance even if status is still pending", () => {
    const result = isPaymentLineEligibleForReminder(
      { status: "pending", amount: 500, paid_amount: 500 },
      "upcoming",
    );
    assert.equal(result.eligible, false);
    if (!result.eligible) assert.equal(result.reason, "zero_balance");
  });

  it("allows partially paid lines that still owe money", () => {
    const item = { status: "partially_paid", amount: 1000, paid_amount: 250 };
    assert.equal(isPaymentLineEligibleForReminder(item, "overdue").eligible, true);
    assert.equal(paymentLineOutstanding(item), 750);
    assert.equal(paymentLineStillOwes(item), true);
  });

  it("defers processing in-flight payments without a terminal skip", () => {
    const result = isPaymentLineEligibleForReminder(
      { status: "processing", amount: 100, paid_amount: 0 },
      "overdue",
    );
    assert.equal(result.eligible, false);
    if (!result.eligible) {
      assert.equal(result.reason, "processing");
      assert.equal(result.terminalSkip, false);
    }
  });

  it("starts overdue reminders for a partially paid line without changing its status", () => {
    const line = { status: "partially_paid", amount: 1000, paid_amount: 400 };
    assert.equal(pastDueOverdueStart(line, false), "partial_keep_status");
    assert.equal(pastDueOverdueStart(line, true), "none");
  });

  it("does not start overdue reminders when a partial line no longer owes money", () => {
    assert.equal(
      pastDueOverdueStart({ status: "partially_paid", amount: 1000, paid_amount: 1000 }, false),
      "none",
    );
  });

  it("does not call a $0 installment overdue", () => {
    assert.equal(pastDueOverdueStart({ status: "pending", amount: 0, paid_amount: null }, false), "none");
    const src = readFileSync("lib/notifications/obligation-engine.ts", "utf8");
    assert.match(src, /\.in\("status", \["pending", "partially_paid"\]\)[\s\S]{0,200}\.gt\("amount", 0\)/);
  });

  it("still flips an unpaid pending line and ignores terminal lines", () => {
    assert.equal(pastDueOverdueStart({ status: "pending", amount: 100, paid_amount: 0 }, false), "pending_flip");
    assert.equal(pastDueOverdueStart({ status: "paid", amount: 100, paid_amount: 100 }, false), "none");
    assert.equal(pastDueOverdueStart({ status: "overdue", amount: 100, paid_amount: 0 }, false), "none");
    assert.equal(pastDueOverdueStart({ status: "cancelled", amount: 100, paid_amount: 0 }, false), "none");
  });

  it("transitions partially paid lines without rewriting their status", () => {
    const src = readFileSync("lib/notifications/obligation-engine.ts", "utf8");
    const fn = src.slice(
      src.indexOf("export async function processObligationTransitions"),
      src.indexOf("Contracts: sent + unsigned"),
    );
    assert.match(fn, /\.in\("status", \["pending", "partially_paid"\]\)/);
    assert.match(fn, /pastDueOverdueStart/);
    assert.match(fn, /if \(start === "pending_flip"\)/);
    const pendingBranch = fn.slice(fn.indexOf('if (start === "pending_flip")'), fn.indexOf("} else {"));
    assert.match(pendingBranch, /status: "overdue"/);
    const partialBranch = fn.slice(fn.indexOf("} else {"), fn.indexOf("const scheduleEventId"));
    assert.doesNotMatch(partialBranch, /status: "overdue"/);
    assert.match(partialBranch, /"reminder_type", "upcoming"/);
  });

  it("treats a missing line as a terminal skip", () => {
    const result = isPaymentLineEligibleForReminder(null, "overdue");
    assert.equal(result.eligible, false);
    if (!result.eligible) {
      assert.equal(result.reason, "missing");
      assert.equal(result.terminalSkip, true);
    }
  });
});
