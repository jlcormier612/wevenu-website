/**
 * Every production sendEmail call with a client-facing (venue correspondence)
 * category must pass venueName so clients never see Hello to Cheers as From.
 *
 * Venue-as-our-customer alerts use platform categories (venue_notification,
 * form_submission, team_invite, …) and must NOT be in this list.
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { describe, it } from "node:test";

import {
  isVenueCorrespondenceCategory,
  resolveOutboundFrom,
} from "@/lib/email/venue-correspondence-from";
import type { EmailSendCategory } from "@shared/email/pacing/priority";

const IGNORE = [
  "node_modules",
  ".worktrees",
  ".next/",
  "scripts/",
  "docs/",
  ".test.",
  "send-venue-from-coverage",
  "send-classification-coverage",
  "invite-send-intercept",
  "send-trust.test",
  "communication-preview.test",
  "payment-request-send-once.test",
  "lib/email/send.ts",
  "shared/email/client.ts",
];

describe("client-facing sendEmail venues From coverage", () => {
  it("no production venue-correspondence call site omits venueName", () => {
    const out = execSync(
      `rg -n "sendEmail\\(\\{" -g '*.ts' -g '*.tsx' --glob '!**/*.test.*' --glob '!scripts/**' --glob '!docs/**' --glob '!.next/**' -A 20 || true`,
      { encoding: "utf8", cwd: process.cwd() },
    );

    const missing: string[] = [];
    const blocks = out.split(/(?=^[^\s-]+:\d+:)/m).filter(Boolean);
    for (const block of blocks) {
      const header = block.split("\n")[0] ?? "";
      if (IGNORE.some((x) => header.includes(x) || block.includes(x))) continue;
      if (!header.includes("sendEmail({")) continue;

      const catMatch = block.match(/category:\s*["']([^"']+)["']/);
      if (!catMatch) continue;
      const category = catMatch[1] as EmailSendCategory;
      if (!isVenueCorrespondenceCategory(category)) continue;
      if (!/\bvenueName\b/.test(block)) {
        missing.push(`${header.slice(0, 120)} category=${category}`);
      }
    }

    assert.deepEqual(missing, [], `Client-facing sends missing venueName:\n${missing.join("\n")}`);
  });

  it("payment_notice / inquiry_ack resolve to venue From without relying on platform FROM_EMAIL", () => {
    process.env.FROM_EMAIL = "Hello to Cheers <noreply@hellotocheers.com>";
    assert.match(
      resolveOutboundFrom({ venueName: "Oehme Oasis", category: "payment_notice" }),
      /^Oehme Oasis </,
    );
    assert.match(
      resolveOutboundFrom({ venueName: "Oehme Oasis", category: "inquiry_ack" }),
      /^Oehme Oasis </,
    );
    assert.doesNotMatch(
      resolveOutboundFrom({ venueName: "Oehme Oasis", category: "payment_notice" }),
      /Hello to Cheers/,
    );
  });

  it("venue_notification and form_submission stay platform From", () => {
    process.env.FROM_EMAIL = "Hello to Cheers <noreply@hellotocheers.com>";
    assert.equal(
      resolveOutboundFrom({ venueName: "Oehme Oasis", category: "venue_notification" }),
      "Hello to Cheers <noreply@hellotocheers.com>",
    );
    assert.equal(
      resolveOutboundFrom({ venueName: "Oehme Oasis", category: "form_submission" }),
      "Hello to Cheers <noreply@hellotocheers.com>",
    );
  });
});
