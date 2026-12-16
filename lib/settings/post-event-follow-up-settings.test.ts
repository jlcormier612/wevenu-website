/**
 * Post-Event Follow-Up on Communications Settings — pointer only, no duplicate switch.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("Post-Event Follow-Up Settings (no duplicate toggle)", () => {
  it("does not render an on/off Switch for SEQ-04", () => {
    const src = readFileSync(resolve("components/settings/review-referral-nudge-section.tsx"), "utf8");
    assert.doesNotMatch(src, /from "@\/components\/ui\/switch"/);
    assert.doesNotMatch(src, /<Switch/);
    assert.doesNotMatch(src, /setEventCompletedNudgeEnabledAction/);
    assert.match(src, /\/communication\/series/);
  });

  it("Communications page still surfaces the section with Automations as the control surface", () => {
    const page = readFileSync(resolve("app/(app)/settings/communications/page.tsx"), "utf8");
    assert.match(page, /Post-Event Follow-Up/);
    assert.match(page, /ReviewReferralNudgeSection/);
  });
});
