import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

const migration = readFileSync(
  resolve("supabase/migrations/20270418010000_guest_count_lock_and_change_request.sql"),
  "utf8",
);
const card = readFileSync(resolve("components/portal/finalize-guest-count-card.tsx"), "utf8");
const api = readFileSync(resolve("app/api/portal/guest-count/route.ts"), "utf8");
const venueCard = readFileSync(resolve("components/events/guest-count-change-request-card.tsx"), "utf8");
const actions = readFileSync(resolve("app/(app)/events/[id]/actions.ts"), "utf8");

describe("Guest count lock + change request", () => {
  it("locks submit_guest_count after the first submission", () => {
    assert.match(migration, /error', 'locked'/);
    assert.match(migration, /request_guest_count_change/);
    assert.match(migration, /resolve_guest_count_change_request/);
    assert.match(migration, /guest_count_change_requests_one_pending_per_event/);
  });

  it("portal card offers request-a-change instead of free resubmit when locked", () => {
    assert.match(card, /Request a change/);
    assert.match(card, /action: "request_change"/);
    assert.doesNotMatch(card, /Update Submission|Resubmit/);
    assert.match(card, /Final count is locked/);
    assert.match(card, /Submitting locks this number/);
    assert.match(card, /Only one change request can be open at a time/);
    assert.match(card, /message your venue/i);
  });

  it("API routes request_change to the change-request RPC", () => {
    assert.match(api, /request_guest_count_change/);
    assert.match(api, /action === "request_change"/);
  });

  it("venue event surface can approve or deny", () => {
    assert.match(venueCard, /Approve/);
    assert.match(venueCard, /Deny/);
    assert.match(actions, /resolveGuestCountChangeRequestAction/);
    assert.match(actions, /resolve_guest_count_change_request/);
  });
});
