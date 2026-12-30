import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

import {
  resolveInquiryColumnId,
  resolveTourScheduledColumnId,
  tourCancelReleaseDecision,
  tourScheduledPlacementDecision,
} from "@/lib/leads/tour-scheduled-placement";

const root = resolve(process.cwd());
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const stages = [
  { id: "inquiry", name: "New Inquiry", canonicalStage: "inquiry", sortOrder: 1 },
  { id: "scheduled", name: "Tour Scheduled", canonicalStage: "tour", sortOrder: 2 },
  { id: "tours", name: "Tours", canonicalStage: "tour", sortOrder: 3 },
  { id: "completed", name: "Tour Completed", canonicalStage: "tour", sortOrder: 4 },
];

describe("Tour Scheduled board placement", () => {
  it("picks the Tour Scheduled column on the active pipeline", () => {
    assert.equal(resolveTourScheduledColumnId(stages), "scheduled");
  });

  it("advances an earlier lead and writes the Tour Scheduled column", () => {
    assert.deepEqual(
      tourScheduledPlacementDecision({
        salesStage: "new_inquiry",
        pipelineStageId: "inquiry",
        stages,
      }),
      { action: "advance", pipelineStageId: "scheduled" },
    );
  });

  it("repairs a leftover New Inquiry column after the trigger already set Tour Scheduled", () => {
    assert.deepEqual(
      tourScheduledPlacementDecision({
        salesStage: "tour_scheduled",
        pipelineStageId: "inquiry",
        stages,
      }),
      { action: "repair_column", pipelineStageId: "scheduled" },
    );
  });

  it("leaves a lead already sitting on an open tour column", () => {
    assert.deepEqual(
      tourScheduledPlacementDecision({
        salesStage: "tour_scheduled",
        pipelineStageId: "tours",
        stages,
      }),
      { action: "leave" },
    );
  });

  it("does not pull Tour Completed, Proposal Sent, Booked, or Lost backward", () => {
    for (const salesStage of ["tour_completed", "proposal_sent", "booked", "lost"] as const) {
      assert.deepEqual(
        tourScheduledPlacementDecision({
          salesStage,
          pipelineStageId: salesStage === "booked" ? "completed" : "inquiry",
          stages,
        }),
        { action: "leave" },
      );
    }
  });

  it("returns a cancelled last tour to New Inquiry and the inquiry column", () => {
    assert.equal(resolveInquiryColumnId(stages), "inquiry");
    assert.deepEqual(
      tourCancelReleaseDecision({
        salesStage: "tour_scheduled",
        pipelineStageId: "scheduled",
        stages,
        hasLiveTour: false,
      }),
      { action: "release", pipelineStageId: "inquiry" },
    );
  });

  it("leaves the lead on Tour Scheduled when another live tour remains", () => {
    assert.deepEqual(
      tourCancelReleaseDecision({
        salesStage: "tour_scheduled",
        pipelineStageId: "scheduled",
        stages,
        hasLiveTour: true,
      }),
      { action: "leave" },
    );
  });

  it("does not rewrite a later venue column when the last tour is cancelled", () => {
    const withFollowUp = [
      ...stages,
      { id: "follow", name: "In Follow-Up", canonicalStage: "decision", sortOrder: 5 },
    ];
    assert.deepEqual(
      tourCancelReleaseDecision({
        salesStage: "tour_scheduled",
        pipelineStageId: "follow",
        stages: withFollowUp,
        hasLiveTour: false,
      }),
      { action: "release", pipelineStageId: "follow" },
    );
  });

  it("covers staff, public, relationship-card, protected booking, and the insert trigger", () => {
    const tours = read("lib/tours/service.ts");
    const leads = read("lib/leads/service.ts");
    const protection = read("lib/tours/protection.ts");
    const migration = read("supabase/migrations/20270424020000_tour_scheduled_pipeline_column.sql");
    const staff = tours.slice(tours.indexOf("export async function scheduleTourForLead"));
    assert.match(staff, /advanceLeadSalesStageIfForward\(leadId, "tour_scheduled"\)/);
    assert.match(staff, /repairLeadTourScheduledColumnForCurrentVenue\(leadId\)/);
    const publicBook = tours.slice(tours.indexOf("export async function bookTour"), tours.indexOf("export async function scheduleTourForLead"));
    assert.match(publicBook, /advanceAttachedLeadToTourScheduled\(admin, venueId, leadId\)/);
    assert.match(tours, /repairLeadTourScheduledColumn\(admin, venueId, leadId\)/);
    assert.match(leads, /placeLeadOnTourScheduled\(supabase, venueId, leadId\)/);
    assert.match(protection, /placeLeadOnTourScheduled\(admin, request\.venue_id, booking\.leadId\)/);
    assert.match(migration, /pipeline_stage_id = v_stage_id/);
    assert.match(migration, /sales_stage in \('new_inquiry', 'outreach_sent', 'enrolled_in_sequence'\)/);
    assert.doesNotMatch(migration, /update public\.pipeline_stages/);
    const repair = read("lib/leads/tour-scheduled-placement-write.ts");
    const repairFn = repair.slice(repair.indexOf("export async function repairLeadTourScheduledColumn"));
    assert.doesNotMatch(repairFn, /lead_stage_changed|triggerSequencesForRelationship/);
    assert.match(read("lib/tours/service.ts"), /releaseLeadAfterCancelledTour/);
    assert.match(repair, /pipeline_stage_id: decision.pipelineStageId/);
  });
});
