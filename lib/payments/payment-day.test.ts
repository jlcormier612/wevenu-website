import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { paymentDay } from "@/lib/payments/payment-day";

const NY = "America/New_York";

describe("paymentDay", () => {
  it("uses the venue's day for a refund issued in the evening", () => {
    assert.equal(paymentDay("2026-12-28T01:40:09.123+00:00", NY), "2026-12-27");
    assert.equal(paymentDay("2026-12-28T01:40:09.123Z", NY), "2026-12-27");
  });

  it("keeps a day the venue typed, however the database writes midnight", () => {
    for (const value of ["2026-12-27", "2026-12-27T00:00:00Z", "2026-12-27T00:00:00.000Z", "2026-12-27T00:00:00+00:00", "2026-12-27T00:00:00+00"]) {
      assert.equal(paymentDay(value, NY), "2026-12-27", value);
    }
  });

  it("is empty when there is no payment", () => {
    assert.equal(paymentDay(null, NY), "");
    assert.equal(paymentDay("", NY), "");
  });

  it("is used for paid and refunded dates on the plan page", () => {
    const page = readFileSync("components/payments/payment-schedule-detail.tsx", "utf8");
    assert.match(page, /paymentDay\(item\.paidAt, venueTimezone\)/);
    assert.match(page, /paymentDay\(item\.refundedAt, venueTimezone\)/);
  });
});
