import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isForwardSalesStageMove,
  isManuallyAssignableSalesStage,
  leadDateCurrentlyBooked,
  migrateLegacyStatusToSalesStage,
  salesStageToLegacyScoreKey,
  SALES_STAGE_META,
  STANDARD_SALES_PIPELINE_NAME,
} from "@/lib/leads/sales-stages";

describe("sales stages", () => {
  it("defines the locked sales stages, including Tour Completed after Tour Scheduled", () => {
    assert.equal(SALES_STAGE_META.length, 8);
    assert.deepEqual(SALES_STAGE_META.map((s) => s.label), [
      "New Inquiry",
      "Outreach Sent",
      "In Follow-Up",
      "Tour Scheduled",
      "Tour Completed",
      "Proposal Sent",
      "Booked",
      "Lost",
    ]);
    assert.equal(STANDARD_SALES_PIPELINE_NAME, "Standard");
  });

  it("migrates legacy status using locked rules", () => {
    assert.equal(migrateLegacyStatusToSalesStage("new", false), "new_inquiry");
    assert.equal(migrateLegacyStatusToSalesStage("contacted", false), "outreach_sent");
    assert.equal(migrateLegacyStatusToSalesStage("qualified", true), "tour_scheduled");
    assert.equal(migrateLegacyStatusToSalesStage("qualified", false), "outreach_sent");
    assert.equal(migrateLegacyStatusToSalesStage("proposal_sent", false), "proposal_sent");
    assert.equal(migrateLegacyStatusToSalesStage("won", false), "booked");
    assert.equal(migrateLegacyStatusToSalesStage("lost", false), "lost");
    assert.equal(migrateLegacyStatusToSalesStage("cancelled", false), "lost");
  });

  it("maps scoring intent to legacy keys", () => {
    assert.equal(salesStageToLegacyScoreKey("new_inquiry"), "new");
    assert.equal(salesStageToLegacyScoreKey("outreach_sent"), "contacted");
    assert.equal(salesStageToLegacyScoreKey("enrolled_in_sequence"), "contacted");
    assert.equal(salesStageToLegacyScoreKey("tour_scheduled"), "qualified");
    assert.equal(salesStageToLegacyScoreKey("tour_completed"), "qualified");
    assert.equal(salesStageToLegacyScoreKey("proposal_sent"), "proposal_sent");
    assert.equal(salesStageToLegacyScoreKey("booked"), "won");
    assert.equal(salesStageToLegacyScoreKey("lost"), "lost");
  });

  it("enforces forward-only auto moves and blocks manual Booked", () => {
    assert.equal(isForwardSalesStageMove("new_inquiry", "tour_scheduled"), true);
    assert.equal(isForwardSalesStageMove("tour_scheduled", "outreach_sent"), false);
    assert.equal(isForwardSalesStageMove("tour_scheduled", "tour_completed"), true);
    assert.equal(isForwardSalesStageMove("tour_completed", "tour_scheduled"), false);
    assert.equal(isForwardSalesStageMove("proposal_sent", "tour_completed"), false);
    assert.equal(isForwardSalesStageMove("booked", "lost"), false);
    assert.equal(isForwardSalesStageMove("proposal_sent", "lost"), true);
    assert.equal(isManuallyAssignableSalesStage("booked"), false);
    assert.equal(isManuallyAssignableSalesStage("lost"), true);
  });

  it("treats a cancelled historical event link as not currently booked", () => {
    assert.equal(leadDateCurrentlyBooked({ salesStage: "booked", linkedEventId: "event-1" }), true);
    assert.equal(leadDateCurrentlyBooked({ salesStage: "cancelled", linkedEventId: "event-1" }), false);
    assert.equal(leadDateCurrentlyBooked({ salesStage: "new_inquiry", linkedEventId: null }), false);
    assert.equal(leadDateCurrentlyBooked({ salesStage: "booked", linkedEventId: null }), false);
  });
});
