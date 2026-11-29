/**
 * Regression: viewport prefetch of Booking workspaces from the Clients list
 * contended Fancy event_workspace navigations (attention + document TTFB).
 * Mirror Leads Wave 1 — detail links must not auto-prefetch.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("NAV-PERF — Clients / Events list booking links", () => {
  it("disables prefetch on Clients list booking open links", () => {
    const list = readFileSync(resolve("components/clients/client-list.tsx"), "utf8");
    assert.match(list, /href=\{openHref\}[\s\S]{0,80}prefetch=\{false\}/);
    assert.match(list, /View →/);
    assert.doesNotMatch(list, /prefetch=\{true\}/);
    const openLinks = list.match(/href=\{openHref\}[\s\S]{0,120}/g) ?? [];
    assert.ok(openLinks.length >= 2, "name + View links must both target booking");
    for (const chunk of openLinks) {
      assert.match(chunk, /prefetch=\{false\}/);
    }
  });

  it("disables prefetch on Events list row links", () => {
    const list = readFileSync(resolve("components/events/event-list.tsx"), "utf8");
    const detailHrefs = list.match(/href=\{`\/events\/\$\{ev\.id\}`\}[\s\S]{0,120}/g) ?? [];
    assert.ok(detailHrefs.length >= 2, "name + View links must both target event");
    for (const chunk of detailHrefs) {
      assert.match(chunk, /prefetch=\{false\}/);
    }
    assert.doesNotMatch(list, /prefetch=\{true\}/);
  });

  it("keeps Event Setup / imported timeline / practice run inside booked detail Promise.all", () => {
    const detail = readFileSync(
      resolve("app/(app)/clients/[id]/booked-workspace-detail.tsx"),
      "utf8",
    );
    assert.match(detail, /loadEventSetup\(event\.id\)/);
    assert.match(detail, /getImportedClientTimelineEntries\(eventId\)/);
    assert.match(detail, /findPracticeRunForSample\(/);
    // Must not re-await these after the batch (regression: serial tail).
    assert.doesNotMatch(
      detail,
      /bookingFbDeferredBoundary\("booked_detail_promise_all"[\s\S]*await bookingFbDeferredTime\("load_event_setup"/,
    );
    assert.doesNotMatch(
      detail,
      /importedClientTimeline=\{await getImportedClientTimelineEntries/,
    );
  });
});
