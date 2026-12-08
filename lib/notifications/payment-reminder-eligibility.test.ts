import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isPaymentLineEligibleForReminder,
  paymentLineOutstanding,
  paymentLineStillOwes,
} from "@/lib/notifications/payment-reminder-eligibility";

describe("payment reminder eligibility", () => {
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

  it("treats a missing line as a terminal skip", () => {
    const result = isPaymentLineEligibleForReminder(null, "overdue");
    assert.equal(result.eligible, false);
    if (!result.eligible) {
      assert.equal(result.reason, "missing");
      assert.equal(result.terminalSkip, true);
    }
  });
});
