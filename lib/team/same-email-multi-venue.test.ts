/**
 * Supported-workflow matrix: same email may be client on venue A and staff
 * (or client) on venue B without cross-tenant operational bleed.
 *
 * Isolation is enforced by venue_id scoping on staff/assignment/notification
 * paths — not by global uniqueness of email.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

import {
  selectMessageReceivedRecipients,
} from "@/lib/notifications/message-received-recipients";
import { staffEligibleForAssignment } from "@/lib/team/staff-eligibility";

describe("same-email multi-venue isolation matrix", () => {
  it("pending staff on venue A does not receive confidential New Message even when email matches customer on venue B", () => {
    const recipients = selectMessageReceivedRecipients({
      prefMessageReceived: true,
      ownerAuthEmail: "owner-a@venue.test",
      assigneeStaffEmail: "shared@example.com",
      assigneeStaffId: "pending-staff-a",
      assigneeEligible: false,
      customerEmails: ["shared@example.com"],
    });
    assert.deepEqual(
      recipients.map((r) => r.email),
      ["owner-a@venue.test"],
    );
  });

  it("accepted staff on venue A can receive New Message for that venue only", () => {
    assert.equal(
      staffEligibleForAssignment({ isActive: true, acceptedAt: "2026-01-01" }),
      true,
    );
    const recipients = selectMessageReceivedRecipients({
      prefMessageReceived: true,
      ownerAuthEmail: "owner-a@venue.test",
      assigneeStaffEmail: "shared@example.com",
      assigneeEligible: true,
    });
    assert.ok(recipients.some((r) => r.email === "shared@example.com"));
  });

  it("invite warning is same-venue only (does not scan other venues)", () => {
    const src = readFileSync(resolve("lib/team/service.ts"), "utf8");
    const fnStart = src.indexOf("async function findSameVenueCustomerEmailMatch");
    const fn = src.slice(fnStart, fnStart + 1200);
    assert.match(fn, /\.eq\("venue_id", venueId\)/);
    assert.doesNotMatch(fn, /from\("venues"\)/);
    // Four venue-scoped lookups: lead email, partner_email, client email, client partner
    assert.equal((fn.match(/\.eq\("venue_id", venueId\)/g) ?? []).length >= 4, true);
  });

  it("assignment writes always scope staff row to venue_id", () => {
    const assignment = readFileSync(resolve("lib/team/staff-assignment.ts"), "utf8");
    assert.match(assignment, /\.eq\("venue_id", venueId\)/);
    assert.match(assignment, /staffAssignableOnVenue/);
  });
});
