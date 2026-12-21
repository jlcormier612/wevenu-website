import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

import {
  isTourCompletedDropTarget,
  occupyingToursForDrag,
  tourCompletedDragCopy,
  tourCompletedDragPrompt,
} from "@/lib/leads/tour-completed-drag";

const root = resolve(process.cwd());
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const scheduled = {
  id: "tour-1",
  status: "scheduled",
  scheduledAt: "2026-12-23T16:00:00.000Z",
  dateLabel: "Wednesday, December 23, 2026",
  timeLabel: "11:00 AM",
  stillAhead: true,
};

describe("Tour Completed board drop", () => {
  it("recognizes the standard Tour Completed column and a custom completed tour column", () => {
    assert.equal(isTourCompletedDropTarget({ targetKey: "tour_completed" }), true);
    assert.equal(isTourCompletedDropTarget({ targetKey: "tour_scheduled" }), false);
    assert.equal(
      isTourCompletedDropTarget({
        targetKey: "done",
        venueStages: [
          { id: "sched", name: "Tour Scheduled", canonicalStage: "tour" },
          { id: "done", name: "Tour Completed", canonicalStage: "tour" },
        ],
      }),
      true,
    );
    assert.equal(
      isTourCompletedDropTarget({
        targetKey: "sched",
        venueStages: [
          { id: "sched", name: "Tour Scheduled", canonicalStage: "tour" },
          { id: "done", name: "Tour Completed", canonicalStage: "tour" },
        ],
      }),
      false,
    );
  });

  it("prompts only for occupying scheduled or confirmed tours", () => {
    const occupying = occupyingToursForDrag([
      scheduled,
      { ...scheduled, id: "confirmed", status: "confirmed", stillAhead: false },
      { ...scheduled, id: "done", status: "completed" },
      { ...scheduled, id: "missed", status: "no_show" },
      { ...scheduled, id: "gone", status: "cancelled" },
      { ...scheduled, id: "walkin", status: "scheduled", scheduledAt: null },
    ]);
    assert.deepEqual(occupying.map((tour) => tour.id), ["tour-1", "confirmed"]);
    assert.equal(tourCompletedDragPrompt([]).kind, "none");
    assert.equal(tourCompletedDragPrompt(occupying.slice(0, 1)).kind, "one");
    assert.equal(tourCompletedDragPrompt(occupying).kind, "many");
  });

  it("asks before finishing one tour, and never offers to complete several at once", () => {
    const one = tourCompletedDragPrompt(occupyingToursForDrag([scheduled]));
    assert.equal(one.kind, "one");
    if (one.kind !== "one") return;
    const copy = tourCompletedDragCopy({ leadName: "Drag TourMove", prompt: one });
    assert.match(copy.body, /Wednesday, December 23, 2026 at 11:00 AM/);
    assert.match(copy.body, /still coming up/);
    assert.match(copy.body, /does not finish that tour by itself/);
    assert.equal(copy.leaveLabel, "Leave scheduled");
    assert.equal(copy.completeLabel, "Mark completed");

    const many = tourCompletedDragPrompt(occupyingToursForDrag([
      scheduled,
      { ...scheduled, id: "tour-2", scheduledAt: "2026-12-24T16:00:00.000Z" },
    ]));
    assert.equal(many.kind, "many");
    if (many.kind !== "many") return;
    const manyCopy = tourCompletedDragCopy({ leadName: "Drag TourMove", prompt: many });
    assert.equal(manyCopy.completeLabel, null);
    assert.match(manyCopy.body, /complete each one from the lead or Tours page/);
  });

  it("board asks before a Tour Completed drop changes the appointment, and Cancel leaves the lead in place", () => {
    const board = read("components/leads/pipeline-board.tsx");
    const actions = read("app/(app)/leads/[id]/actions.ts");
    const dialog = read("components/leads/pipeline-tour-completed-dialog.tsx");
    assert.match(board, /isTourCompletedDropTarget/);
    assert.match(board, /getOccupyingToursForLeadAction/);
    assert.match(board, /PipelineTourCompletedDialog/);
    assert.match(board, /confirmTourCompletedLeaveScheduled/);
    assert.match(board, /completeTourFromPipelineAction/);
    assert.match(board, /onCancel=\{\(\) => \{ if \(!lifecyclePending\) setTourCompletedMove\(null\); \}\}/);
    assert.match(dialog, /Cancel/);
    assert.match(actions, /updateTourStatus\(appointmentId, "completed"\)/);
    assert.match(actions, /Complete each tour from the lead or Tours page/);
    const completeFn = actions.slice(actions.indexOf("export async function completeTourFromPipelineAction"));
    assert.doesNotMatch(completeFn.slice(0, completeFn.indexOf("export async function updateTourStatusAction")), /customerMessages/);
  });
});
