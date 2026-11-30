/**
 * D3 — seating task completion across complementary setups.
 *
 * Complementary setups are independent requirements. Alternatives within a
 * setup are choices, not additional requirements.
 *
 * Per-floor-plan submissions remain authoritative. The event-level
 * `seating_submitted` planning task completes only when every *required*
 * seating layout has at least one submission.
 *
 * Required = setup working layout (operational → couple-selected → first member)
 * with seating enabled — OR, with no setups, every seating-enabled plan (legacy).
 * Unselected alternatives may still be seatable for planning; they must not block
 * completion.
 */

export type SeatingLayoutRequirement = {
  floorPlanId: string;
  /** True when seating chart is applicable (client_access = view). */
  seatingEnabled: boolean;
  /**
   * True when this layout is the setup's working choice (or a legacy singular
   * seating-enabled plan). Alternatives stay seatable with seatingEnabled but
   * requiredForCompletion=false.
   */
  requiredForCompletion: boolean;
  /** True when at least one seating_submissions row exists for this plan. */
  hasSubmission: boolean;
};

export type SeatingTaskCompletionDecision = {
  /** Complete the event-level seating_submitted task. */
  completeEventTask: boolean;
  requiredLayoutIds: string[];
  submittedRequiredIds: string[];
  pendingRequiredIds: string[];
};

export function decideSeatingTaskCompletion(
  layouts: readonly SeatingLayoutRequirement[],
): SeatingTaskCompletionDecision {
  const required = layouts.filter((l) => l.seatingEnabled && l.requiredForCompletion);
  const requiredLayoutIds = required.map((l) => l.floorPlanId);
  const submittedRequiredIds = required
    .filter((l) => l.hasSubmission)
    .map((l) => l.floorPlanId);
  const pendingRequiredIds = required
    .filter((l) => !l.hasSubmission)
    .map((l) => l.floorPlanId);

  return {
    completeEventTask: required.length > 0 && pendingRequiredIds.length === 0,
    requiredLayoutIds,
    submittedRequiredIds,
    pendingRequiredIds,
  };
}

/** Working layout id for one setup — mirrors comparisonPlanForSetup / SQL helper. */
export function workingLayoutIdForSetup(input: {
  operationalPlanId?: string | null;
  coupleSelectedPlanId?: string | null;
  memberPlanIds: string[];
}): string | null {
  return input.operationalPlanId
    ?? input.coupleSelectedPlanId
    ?? input.memberPlanIds[0]
    ?? null;
}
