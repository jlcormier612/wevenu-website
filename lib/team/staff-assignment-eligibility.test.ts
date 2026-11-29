import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

describe("systemic staff assignment eligibility", () => {
  it("server assignment paths require accepted+active staff", () => {
    const assignment = readFileSync(resolve("lib/team/staff-assignment.ts"), "utf8");
    assert.match(assignment, /staffEligibleForAssignment/);
    assert.match(assignment, /accepted_at/);
    assert.match(assignment, /STAFF_NOT_ASSIGNABLE_MESSAGE/);

    const requests = readFileSync(resolve("lib/requests/service.ts"), "utf8");
    assert.match(requests, /staffAssignableOnVenue/);

    const playbooks = readFileSync(resolve("lib/playbooks/service.ts"), "utf8");
    assert.match(playbooks, /staffAssignableOnVenue/);

    const leads = readFileSync(resolve("lib/leads/service.ts"), "utf8");
    assert.match(leads, /staffAssignableOnVenue/);

    const conversations = readFileSync(resolve("lib/conversations/service.ts"), "utf8");
    assert.match(conversations, /staffEligibleForAssignment/);
  });

  it("operational pickers use getAssignableTeamMembers", () => {
    for (const path of [
      "app/(app)/leads/[id]/page.tsx",
      "app/(app)/requests/page.tsx",
      "app/(app)/requests/[id]/page.tsx",
      "app/(app)/messaging/page.tsx",
      "app/(app)/clients/[id]/booked-workspace-detail.tsx",
    ]) {
      const src = readFileSync(resolve(path), "utf8");
      assert.match(src, /getAssignableTeamMembers/, path);
    }
  });

  it("Team settings still loads full active roster including pending", () => {
    const team = readFileSync(resolve("app/(app)/settings/team/page.tsx"), "utf8");
    assert.match(team, /getTeamMembers/);
    assert.doesNotMatch(team, /getAssignableTeamMembers/);
  });

  it("vendor conversation notify excludes unaccepted assignee email", () => {
    const notify = readFileSync(resolve("lib/conversations/notify.ts"), "utf8");
    assert.match(notify, /accepted_at/);
    assert.match(notify, /is_active !== false/);
  });
});
