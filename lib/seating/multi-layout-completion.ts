/**
 * D3 — seating task completion across multiple seating-enabled layouts.
 *
 * Per-floor-plan submissions remain authoritative. The event-level
 * `seating_submitted` planning task completes only when every seating-enabled
 * layout for the event has at least one submission. Layouts without seating
 * (client_access hidden / not shared for seating) are ignored.
 */

export type SeatingLayoutRequirement = {
  floorPlanId: string;
  /** True when seating chart is applicable (client_access = view). */
  seatingEnabled: boolean;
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
  const required = layouts.filter((l) => l.seatingEnabled);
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
