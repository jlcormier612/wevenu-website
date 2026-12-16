/**
 * Reports period control must drive a full navigation so Overview / Sales /
 * etc. Server Components re-read `?range=` and recompute for that window.
 * Soft optimistic labels previously showed "This Year" while bodies stayed
 * on This Month (Oehme: 6 Dec leads under a Jan–Dec header).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join } from "node:path";

import { reportingPeriodHref } from "@/lib/reporting/date-range";

const root = join(import.meta.dirname, "../..");
const src = readFileSync(join(root, "components/reporting/date-range-control.tsx"), "utf8");

describe("reportingPeriodHref", () => {
  it("sets range and drops custom bounds for named presets", () => {
    const qs = new URLSearchParams("range=this_month&from=2026-12-01&to=2026-12-31&grain=month");
    assert.equal(
      reportingPeriodHref("/reporting", qs, "this_year"),
      "/reporting?range=this_year&grain=month",
    );
  });

  it("keeps custom from/to when applying a custom range", () => {
    const qs = new URLSearchParams("range=this_month");
    assert.equal(
      reportingPeriodHref("/reporting/sales", qs, "custom", {
        from: "2026-01-01",
        to: "2026-06-30",
      }),
      "/reporting/sales?range=custom&from=2026-01-01&to=2026-06-30",
    );
  });
});

describe("DateRangeControl navigation contract", () => {
  it("uses full document navigation for preset and custom apply", () => {
    assert.match(src, /window\.location\.assign\(reportingPeriodHref/);
    assert.match(src, /function applyPreset/);
    assert.match(src, /function applyCustom/);
    // No soft-nav apply path and no optimistic preset state that can diverge
    // from the report body.
    assert.doesNotMatch(src, /useRouter/);
    assert.doesNotMatch(src, /pendingPreset/);
  });

  it("does not invent a Showing label ahead of the URL", () => {
    assert.match(src, /Showing \{activeLabel\}/);
    assert.doesNotMatch(src, /resolveDateRangeFromParams\(\{\s*range:\s*pendingPreset/);
  });
});
