/**
 * Reminder cadence Settings UX — checkbox clicks must not wait on venue-wide
 * reminder reconcile (that work belongs after the save response).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

function read(path: string) {
  return readFileSync(resolve(path), "utf8");
}

describe("reminder cadence settings responsiveness", () => {
  it("saves cadence then reconciles via after() so the UI is not blocked", () => {
    const src = read("app/(app)/settings/reminder-cadence-actions.ts");
    assert.match(src, /from "next\/server"/);
    assert.match(src, /\bafter\s*\(/);
    // Call site (not the import) must live inside after(), before return.
    const afterIdx = src.indexOf("after(");
    const callIdx = src.indexOf("await reconcileVenueBeforeDueReminders");
    const returnOkIdx = src.lastIndexOf("return { ok: true }");
    assert.ok(afterIdx > 0 && callIdx > afterIdx, "reconcile call must run inside after()");
    assert.ok(returnOkIdx > afterIdx, "action returns after scheduling background work");
  });

  it("clears leftover upcoming reminders when Payments — overdue is saved", () => {
    const src = read("app/(app)/settings/reminder-cadence-actions.ts");
    assert.match(src, /patch\.paymentAfterDueCadence !== undefined/);
    assert.match(src, /cancelLeftoverUpcomingRemindersOnClosedPaymentLines/);
    const afterIdx = src.indexOf("after(");
    const cleanupIdx = src.indexOf("await cancelLeftoverUpcomingRemindersOnClosedPaymentLines");
    assert.ok(cleanupIdx > afterIdx, "closed-line cleanup must run inside after()");
  });

  it("keeps before-due checkboxes interactive (no save-lock) and debounces bursts", () => {
    const src = read("components/settings/reminder-cadence-section.tsx");
    assert.match(src, /BEFORE_DUE_SAVE_DEBOUNCE_MS/);
    assert.match(src, /handleBeforeDueChange/);
    // Before-due multi-selects must not pass disabled={saving === ...}.
    const paymentBlock = src.slice(
      src.indexOf('label="Payments — before due"'),
      src.indexOf('label="Payments — overdue"'),
    );
    const contractBlock = src.slice(
      src.indexOf('label="Contracts — awaiting signature"'),
      src.indexOf('label="Tasks — overdue"'),
    );
    assert.doesNotMatch(paymentBlock, /disabled=\{saving/);
    assert.doesNotMatch(contractBlock, /disabled=\{saving/);
  });

  it("reconcile fetches venue timezone once for the batch", () => {
    const src = read("lib/notifications/obligations.ts");
    const fn = src.slice(src.indexOf("export async function reconcileVenueBeforeDueReminders"));
    const body = fn.slice(0, fn.indexOf("\nexport "));
    assert.match(body, /const timezone = await getVenueTimezone/);
    assert.match(body, /createRemindersForPaymentLineItem\([\s\S]*timezone/);
    assert.match(body, /createRemindersForContract\([\s\S]*timezone/);
  });
});
