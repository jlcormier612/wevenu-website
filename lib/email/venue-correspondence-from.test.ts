import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";

import {
  DEFAULT_VENUE_CORRESPONDENCE_ADDRESS,
  formatVenueCorrespondenceFrom,
  isVenueCorrespondenceCategory,
  resolveOutboundFrom,
  venueCorrespondenceFromAddress,
} from "@/lib/email/venue-correspondence-from";

const ENV_KEYS = [
  "FROM_EMAIL",
  "VENUE_CORRESPONDENCE_FROM_ADDRESS",
] as const;

describe("venue correspondence From identity", () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("formats venue display name with messages@ address", () => {
    assert.equal(
      formatVenueCorrespondenceFrom("Meadowbrook Valley Venue"),
      `Meadowbrook Valley Venue <${DEFAULT_VENUE_CORRESPONDENCE_ADDRESS}>`,
    );
  });

  it("strips angle brackets from venue names", () => {
    assert.equal(
      formatVenueCorrespondenceFrom('Test <Venue> "Co"'),
      `Test Venue Co <${DEFAULT_VENUE_CORRESPONDENCE_ADDRESS}>`,
    );
  });

  it("uses venue From for conversation_message when venueName provided", () => {
    process.env.FROM_EMAIL = "Hello to Cheers <noreply@hellotocheers.com>";
    assert.equal(
      resolveOutboundFrom({
        venueName: "Jen's Fancy Venue",
        category: "conversation_message",
      }),
      "Jen's Fancy Venue <messages@hellotocheers.com>",
    );
  });

  it("never falls back to HTC From for client-facing categories even without venueName", () => {
    process.env.FROM_EMAIL = "Hello to Cheers <noreply@hellotocheers.com>";
    for (const category of [
      "payment_notice",
      "inquiry_ack",
      "guest_rsvp_invite",
      "participant_invite",
      "proposal",
      "contract_signature",
    ] as const) {
      assert.equal(
        resolveOutboundFrom({ category }),
        "Your venue <messages@hellotocheers.com>",
        category,
      );
      assert.equal(isVenueCorrespondenceCategory(category), true, category);
    }
  });

  it("keeps platform From for team_invite / password_recovery / venue_notification / form_submission", () => {
    process.env.FROM_EMAIL = "Hello to Cheers <noreply@hellotocheers.com>";
    for (const category of [
      "team_invite",
      "password_recovery",
      "venue_notification",
      "message_alert",
      "form_submission",
    ] as const) {
      assert.equal(
        resolveOutboundFrom({ venueName: "Should Not Appear", category }),
        "Hello to Cheers <noreply@hellotocheers.com>",
        category,
      );
      assert.equal(isVenueCorrespondenceCategory(category), false, category);
    }
  });

  it("explicit from wins", () => {
    assert.equal(
      resolveOutboundFrom({
        from: "Custom <custom@hellotocheers.com>",
        venueName: "Venue",
        category: "conversation_message",
      }),
      "Custom <custom@hellotocheers.com>",
    );
  });

  it("honors VENUE_CORRESPONDENCE_FROM_ADDRESS override", () => {
    process.env.VENUE_CORRESPONDENCE_FROM_ADDRESS = "messages@sandbox.example";
    assert.equal(venueCorrespondenceFromAddress(), "messages@sandbox.example");
    assert.match(formatVenueCorrespondenceFrom("A"), /messages@sandbox\.example/);
  });
});
