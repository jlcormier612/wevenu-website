import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  pipelineStageChanged,
  shouldExitOptInOnPipelineMove,
} from "@/lib/message-sequences/exit-on-stage-change";

describe("exit on stage change", () => {
  it("detects pipeline stage id changes including null edges", () => {
    assert.equal(pipelineStageChanged("a", "b"), true);
    assert.equal(pipelineStageChanged("a", "a"), false);
    assert.equal(pipelineStageChanged(null, "a"), true);
    assert.equal(pipelineStageChanged("a", null), true);
    assert.equal(pipelineStageChanged(null, null), false);
  });

  it("opt-in false never exits even when stage changes", () => {
    assert.equal(
      shouldExitOptInOnPipelineMove({
        exitOnStageChange: false,
        previousPipelineStageId: "tour-requested",
        nextPipelineStageId: "tour-confirmed",
      }),
      false,
    );
  });

  it("opt-in true exits when Tour Requested → Tour Confirmed", () => {
    assert.equal(
      shouldExitOptInOnPipelineMove({
        exitOnStageChange: true,
        previousPipelineStageId: "tour-requested",
        nextPipelineStageId: "tour-confirmed",
      }),
      true,
    );
  });

  it("opt-in true does not exit when pipeline stage id is unchanged", () => {
    assert.equal(
      shouldExitOptInOnPipelineMove({
        exitOnStageChange: true,
        previousPipelineStageId: "tour-requested",
        nextPipelineStageId: "tour-requested",
      }),
      false,
    );
  });

  it("lead stage updates and tour booking call opt-in exit helper", () => {
    const leads = readFileSync(resolve("lib/leads/service.ts"), "utf8");
    const tours = readFileSync(resolve("lib/tours/service.ts"), "utf8");
    assert.match(leads, /exitOptInEnrollmentsOnStageChange/);
    assert.match(leads, /pipelineStageChanged/);
    assert.match(tours, /exitOptInEnrollmentsOnStageChange/);
    assert.match(tours, /advanceAttachedLeadToTourScheduled/);
  });
});
