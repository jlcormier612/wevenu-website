import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { guidanceAfterAddLineAttempt } from "@/lib/event-orders/add-line-mutation-outcome";

describe("add-line mutation client guidance", () => {
  it("never allows retry after server persistence", () => {
    const ok = guidanceAfterAddLineAttempt({ serverOk: true });
    assert.equal(ok.allowRetry, false);
    assert.equal(ok.tone, "success");
    assert.match(ok.message, /Item added/);
  });

  it("treats refresh failure after persist as reconcile, not retry", () => {
    const g = guidanceAfterAddLineAttempt({ serverOk: true, refreshFailed: true });
    assert.equal(g.allowRetry, false);
    assert.equal(g.tone, "reconcile");
    assert.match(g.message, /do not add it again/i);
  });

  it("allows retry only after confirmed server failure", () => {
    const g = guidanceAfterAddLineAttempt({
      serverOk: false,
      serverMessage: "Stock unavailable",
    });
    assert.equal(g.allowRetry, true);
    assert.equal(g.tone, "error");
    assert.match(g.message, /Stock unavailable/);
  });

  it("uncertain outcomes require checking the Event Order before retry", () => {
    const g = guidanceAfterAddLineAttempt({ serverOk: null });
    assert.equal(g.allowRetry, true);
    assert.equal(g.tone, "reconcile");
    assert.match(g.message, /Check the Event Order before trying again/);
  });
});
