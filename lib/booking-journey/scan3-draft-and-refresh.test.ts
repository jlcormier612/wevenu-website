/**
 * Scan 3 leftovers: draft plans must appear on staff workspaces, draft unpaid
 * plans must not look collectible, and booking/tour actions must refresh the
 * open page without a manual reload.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

const read = (path: string) => readFileSync(resolve(path), "utf8");

describe("Scan 3 draft plan and stale workspace fixes", () => {
  it("staff booking journey includes draft invoice payment lines", () => {
    const load = read("lib/booking-journey/load.ts");
    const fn = load.slice(load.indexOf("async function paymentLinesForClient"));
    assert.match(fn, /if \(d\.invoiceId && !invoice\) return \[\]/);
    assert.doesNotMatch(fn, /invoice\.status === "draft"/);
  });

  it("client Mark as Booked opens the booked route instead of reassigning the same preparing URL", () => {
    const panel = read("components/booking-journey/booking-journey-panel.tsx");
    assert.match(panel, /window\.location\.assign\(`\/clients\/\$\{clientId\}\/booked`\)/);
    assert.doesNotMatch(panel, /window\.location\.assign\(`\/clients\/\$\{clientId\}`\)/);
  });

  it("Start booking file reloads the lead workspace after the booking file is created", () => {
    const detail = read("components/leads/lead-detail.tsx");
    const start = detail.slice(detail.indexOf("async function runStartBookingFile"));
    assert.match(start.slice(0, 700), /window\.location\.reload\(\)/);
  });

  it("tour schedule, reschedule, and status changes reload the lead workspace", () => {
    const panel = read("components/leads/tour-panel.tsx");
    assert.match(panel, /onDone=\{\(\) => window\.location\.reload\(\)\}/);
    assert.match(panel, /onChanged=\{\(\) => window\.location\.reload\(\)\}/);
  });
});
