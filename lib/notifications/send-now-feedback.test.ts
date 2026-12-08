import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { sendNowFeedback } from "@/lib/notifications/send-now-feedback";
import { emptyProcessResult } from "@/lib/notifications/types";

describe("Send Now feedback", () => {
  it("reports successful sends separately from skips", () => {
    const result = sendNowFeedback({
      ...emptyProcessResult(),
      processed: 2,
      sent: 2,
    });
    assert.equal(result.kind, "sent");
    assert.equal(result.message, "2 reminders sent.");
  });

  it("does not display Nothing was due when reminders were skipped", () => {
    const result = sendNowFeedback({
      ...emptyProcessResult(),
      processed: 2,
      skipped: 2,
    });
    assert.equal(result.kind, "skipped");
    assert.doesNotMatch(result.message, /Nothing was due/);
  });

  it("reports deferred reminders accurately", () => {
    const result = sendNowFeedback({
      ...emptyProcessResult(),
      processed: 2,
      deferred: 2,
    });
    assert.equal(result.kind, "deferred");
    assert.match(result.message, /waiting to retry/);
    assert.doesNotMatch(result.message, /Nothing was due to send/);
  });

  it("uses the empty-state message only when nothing was eligible", () => {
    const result = sendNowFeedback(emptyProcessResult());
    assert.equal(result.kind, "empty");
    assert.equal(result.message, "Nothing was due to send.");
  });

  it("does not treat a selected skip as a successful send", () => {
    const result = sendNowFeedback({
      ...emptyProcessResult(),
      processed: 5,
      sent: 0,
      skipped: 4,
      failed: 1,
    });
    assert.equal(result.kind, "skipped");
    assert.doesNotMatch(result.message, /reminders sent/);
  });
});

describe("Send Now UI uses sendNowFeedback", () => {
  it("does not toast Nothing was due solely because sent is 0", () => {
    const ui = readFileSync("components/settings/notifications-section.tsx", "utf8");
    assert.match(ui, /sendNowFeedback/);
    assert.doesNotMatch(ui, /if \(data\.sent > 0\) toast\.success/);
    assert.doesNotMatch(ui, /else toast\.success\("Nothing was due to send\."\)/);
  });
});
