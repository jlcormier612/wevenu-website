import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { formatPortalPaymentDate } from "@/lib/portal/payment-display-date";

describe("formatPortalPaymentDate", () => {
  it("formats a date-only YYYY-MM-DD value", () => {
    assert.equal(formatPortalPaymentDate("2026-09-15"), "Sep 15, 2026");
  });

  it("formats a full ISO timestamp as the day it happened, not the day in UTC", () => {
    // 11:56 PM on September 14 in New York.
    assert.equal(formatPortalPaymentDate("2026-09-15T03:56:48.264444+00:00", "America/New_York"), "Sep 14, 2026");
    assert.equal(formatPortalPaymentDate("2026-09-13T19:40:00Z", "America/New_York"), "Sep 13, 2026");
  });

  it("keeps the day the venue typed for a check or cash payment", () => {
    assert.equal(formatPortalPaymentDate("2026-12-27T00:00:00+00:00", "America/New_York"), "Dec 27, 2026");
  });

  it("returns an em dash for null, undefined, or empty", () => {
    assert.equal(formatPortalPaymentDate(null), "—");
    assert.equal(formatPortalPaymentDate(undefined), "—");
    assert.equal(formatPortalPaymentDate(""), "—");
  });

  it("Payments uses the shared helper for paid and due labels", () => {
    const src = readFileSync(resolve("components/portal/payment-section.tsx"), "utf8");
    assert.match(src, /formatPortalPaymentDate/);
    assert.doesNotMatch(src, /const \[y, m, d\] = iso\.split\("-"\)/);
  });
});
