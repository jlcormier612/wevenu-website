import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { classifyPendingReminder, REMINDER_LOG_SOURCE_TYPE } from "@/lib/notifications/stats";

describe("reminder statistics classification", () => {
  const now = Date.parse("2026-12-08T12:00:00.000Z");

  it("marks future scheduled_for as waiting_future", () => {
    assert.equal(
      classifyPendingReminder("2026-12-10T08:00:00.000Z", now),
      "waiting_future",
    );
  });

  it("marks due scheduled_for with a past next_attempt_at as due_now", () => {
    assert.equal(
      classifyPendingReminder("2026-12-01T08:00:00.000Z", now, "2026-12-08T11:00:00.000Z"),
      "due_now",
    );
  });

  it("marks due scheduled_for with a future next_attempt_at as deferred", () => {
    assert.equal(
      classifyPendingReminder("2026-12-01T08:00:00.000Z", now, "2026-12-08T12:02:00.000Z"),
      "deferred",
    );
  });
});

describe("reminder stats query contracts", () => {
  const stats = readFileSync("lib/notifications/stats.ts", "utf8");

  it("counts only task_reminder log rows, not system digests", () => {
    assert.equal(REMINDER_LOG_SOURCE_TYPE, "task_reminder");
    assert.match(stats, /source_type", REMINDER_LOG_SOURCE_TYPE/);
    assert.equal((stats.match(/eq\("source_type", REMINDER_LOG_SOURCE_TYPE\)/g) ?? []).length, 3);
  });

  it("waiting counts require next_attempt_at for due vs deferred", () => {
    assert.match(stats, /\.lte\("scheduled_for", nowIso\)\.lte\("next_attempt_at", nowIso\)/);
    assert.match(stats, /\.lte\("scheduled_for", nowIso\)\.gt\("next_attempt_at", nowIso\)/);
  });
});
