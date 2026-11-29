/**
 * Regression: internal lifecycle guardrail copy must never appear as
 * venue-facing Luv guidance (Grace contract_signed duplicate exposure).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { followUpDraftBlockReason } from "@/lib/luv/draft-recommendation-surface";
import {
  isInternalLifecycleGuardrailCopy,
  LUV_FOLLOW_UP_DRAFT_UNAVAILABLE,
  luvPanelDescription,
} from "@/lib/luv/luv-panel-copy";
import { resolveRelationshipLifecycle } from "@/lib/luv/relationship-lifecycle-eligibility";

const CONTRACT_GUARD =
  "A contract is already signed — treating them as an unconverted sales prospect isn’t appropriate.";

describe("Luv guardrail presentation boundary", () => {
  it("detects contract_signed internal guardrail language", () => {
    const lifecycle = resolveRelationshipLifecycle({ contractSigned: true });
    assert.equal(lifecycle.salesFollowUpBlockReasonCode, "contract_signed");
    assert.equal(lifecycle.salesFollowUpBlockReason, CONTRACT_GUARD);
    assert.equal(isInternalLifecycleGuardrailCopy(CONTRACT_GUARD), true);
  });

  it("luvPanelDescription never surfaces the internal contract_signed sentence", () => {
    const copy = luvPanelDescription({
      draftCapable: false,
      proactiveRecommended: false,
      capabilityBlockReason: CONTRACT_GUARD,
    });
    assert.equal(copy, LUV_FOLLOW_UP_DRAFT_UNAVAILABLE);
    assert.doesNotMatch(copy, /unconverted sales prospect/);
    assert.doesNotMatch(copy, /isn['’]t appropriate/);
  });

  it("followUpDraftBlockReason sanitizes lifecycle guardrails for venue UI", () => {
    const reason = followUpDraftBlockReason({
      draftCapable: false,
      capabilityBlockReason: CONTRACT_GUARD,
      tour: {
        kind: "completed",
        scheduledAt: "2026-11-01T18:00:00.000Z",
        completedAt: "2026-11-01T19:00:00.000Z",
      },
      workflowIntent: "gentle_check_in",
    });
    assert.equal(reason, LUV_FOLLOW_UP_DRAFT_UNAVAILABLE);
    assert.doesNotMatch(reason ?? "", /unconverted sales prospect/);
  });

  it("keeps non-guardrail capability reasons when drafting is blocked for other causes", () => {
    const reason = "Communication consent is no longer in place for this channel.";
    assert.equal(isInternalLifecycleGuardrailCopy(reason), false);
    assert.equal(
      luvPanelDescription({
        draftCapable: false,
        proactiveRecommended: false,
        capabilityBlockReason: reason,
      }),
      reason,
    );
  });
});
