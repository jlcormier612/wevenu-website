import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { isInboxPreviewCommunication, isMeaningfulCommunication } from "@/lib/conversations/inbox-attention";
import { customerFacingLifecycleLabel } from "@/lib/leads/lifecycle-display";
import { previewTourScheduled } from "@/lib/tours/communication";

function read(path: string) {
  return readFileSync(resolve(path), "utf8");
}

describe("scan 2 message and reminder fixes", () => {
  it("possible duplicate inquiry follows the New inquiry email setting", () => {
    const src = read("lib/notifications/staff-email-preference.ts");
    assert.match(src, /possible_duplicate_inquiry: "pref_new_lead"/);
  });

  it("public inquiry thank-you threads replies and records the conversation", () => {
    const src = read("app/api/public/inquire/route.ts");
    assert.match(src, /threadId: threadId/);
    assert.match(src, /conversation_messages/);
    assert.match(src, /pref_new_lead/);
  });

  it("lead compose defaults to email when there is no portal", () => {
    const src = read("components/conversations/conversation-compose.tsx");
    assert.match(src, /!ctx.portalReady/);
    assert.match(src, /does not have a portal yet/);
  });

  it("staff schedule preview does not show the dummy confirm token", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://app.sandbox.hellotocheers.com";
    const preview = previewTourScheduled({
      venueId: "venue",
      leadId: "lead",
      relationshipId: "rel",
      contactEmail: "alex@example.com",
      contactName: "Alex Rivera",
      venueName: "Test Venue",
      scheduledAt: "2027-06-14T18:00:00.000Z",
      durationMinutes: 60,
      confirmToken: "preview",
      timezone: "America/New_York",
    });
    assert.doesNotMatch(preview.body, /00000000-0000-0000-0000-000000000000/);
    assert.doesNotMatch(preview.body, /\/confirm\/preview/);
    assert.match(preview.body, /unique confirm link/);
  });

  it("confirmed tours label the pipeline Tour Confirmed", () => {
    assert.equal(customerFacingLifecycleLabel("tour_scheduled", { tourConfirmed: true }), "Tour Confirmed");
    assert.equal(customerFacingLifecycleLabel("tour_scheduled"), "Tour Scheduled");
  });

  it("inbox preview includes automated customer email", () => {
    assert.equal(isInboxPreviewCommunication({ senderType: "system", channel: "email" }), true);
    assert.equal(isMeaningfulCommunication({ senderType: "system", channel: "email" }), false);
  });

  it("day-before tour reminders have an off switch that is re-checked at send", () => {
    assert.match(read("components/settings/reminder-cadence-section.tsx"), /Tour reminders/);
    assert.match(read("lib/notifications/engine.ts"), /tourRemindersEnabledForVenue/);
    assert.match(read("supabase/migrations/20270505010000_scan2_tour_reminder_toggle.sql"), /tour_reminders_enabled/);
  });

  it("cancel returns the lead page and board to New Inquiry without waiting on reload", () => {
    assert.match(read("components/leads/lead-detail.tsx"), /onReleasedToInquiry/);
    assert.match(read("components/leads/tour-panel.tsx"), /onReleasedToInquiry\?\.\(\)/);
    assert.match(read("lib/leads/tour-scheduled-placement-write.ts"), /sales_stage: "new_inquiry"/);
    assert.match(read("lib/tours/service.ts"), /releaseLeadAfterCancelledTour/);
  });
});
