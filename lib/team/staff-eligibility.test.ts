import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

import {
  staffEligibleForAssignment,
  staffEligibleForConfidentialOps,
  staffEligibleForNotificationDelivery,
} from "@/lib/team/staff-eligibility";

describe("staff eligibility", () => {
  it("rejects inactive, unaccepted, and missing acceptance", () => {
    assert.equal(
      staffEligibleForConfidentialOps({ isActive: true, acceptedAt: null }),
      false,
    );
    assert.equal(
      staffEligibleForConfidentialOps({ isActive: false, acceptedAt: "2026-01-01" }),
      false,
    );
    assert.equal(
      staffEligibleForConfidentialOps({ isActive: true, acceptedAt: "2026-01-01" }),
      true,
    );
  });

  it("assignment uses the same active+accepted gate", () => {
    assert.equal(
      staffEligibleForAssignment({ isActive: true, acceptedAt: null, userId: null }),
      false,
    );
    assert.equal(
      staffEligibleForAssignment({
        isActive: true,
        acceptedAt: "2026-01-01T00:00:00Z",
        userId: "u1",
      }),
      true,
    );
  });

  it("message_received resolver requires accepted_at", () => {
    const src = readFileSync(resolve("lib/notifications/message-received-recipients.ts"), "utf8");
    assert.match(src, /accepted_at/);
    assert.match(src, /assigneeEligible/);
  });

  it("team invite warns on same-venue customer email match", () => {
    const src = readFileSync(resolve("lib/team/service.ts"), "utf8");
    assert.match(src, /findSameVenueCustomerEmailMatch/);
    assert.match(src, /warning: customerWarning/);
    assert.match(src, /partner_email/);
  });

  it("remove staff invalidates invite_token", () => {
    const src = readFileSync(resolve("lib/team/service.ts"), "utf8");
    assert.match(src, /invite_token: null/);
  });

  it("lead Sales owner uses assignable (accepted) staff only", () => {
    const page = readFileSync(resolve("app/(app)/leads/[id]/page.tsx"), "utf8");
    assert.match(page, /getAssignableTeamMembers/);
  });

  it("delivery-time helper aliases confidential ops gate", () => {
    assert.equal(
      staffEligibleForNotificationDelivery({ isActive: true, acceptedAt: null }),
      false,
    );
  });
});
