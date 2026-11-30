/**
 * Hybrid space inheritance for event floor plans.
 *
 * Template.spaceId wins when set (venue intentionally linked the reusable layout).
 * When the template has no space, inherit the event activity assignment for the
 * layout's purpose / setup — so venues do not re-enter what HTC already knows.
 *
 * Never invent associations from free-text name matching alone for custom purposes.
 * Callers must not overwrite an intentional non-null plan.spaceId (override).
 *
 * Activity space *changes* only fill still-null plan spaces. A non-null plan room
 * is treated as an explicit layout choice even when it equals a prior assignment —
 * coincidence must not trigger silent follow.
 */

import type { FloorPlanLayoutPurpose } from "@/lib/floor-plan-templates/layout-purpose";

/** event_space_assignments.use_key values that map to floor-plan purposes. */
export type FloorPlanUseKey =
  | "ceremony"
  | "reception"
  | "cocktail_hour"
  | "rehearsal_dinner"
  | "getting_ready";

export function useKeyForLayoutPurpose(
  purpose: FloorPlanLayoutPurpose,
): FloorPlanUseKey | null {
  if (purpose === "ceremony") return "ceremony";
  if (purpose === "reception") return "reception";
  if (purpose === "cocktail") return "cocktail_hour";
  // same_room_flip / blank / combined / custom — no single activity inherit
  return null;
}

/** Setup display names from ensureDefaultWeddingSetups / setupNameForPurpose. */
export function useKeyForSetupName(setupName: string | null | undefined): FloorPlanUseKey | null {
  const n = (setupName ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (n === "ceremony") return "ceremony";
  if (n === "reception") return "reception";
  if (n === "cocktail hour" || n === "cocktail") return "cocktail_hour";
  if (n === "rehearsal dinner") return "rehearsal_dinner";
  if (n === "getting ready") return "getting_ready";
  return null;
}

/**
 * Resolve space for a newly created (or still-null) event layout.
 * Template association wins; else activity assignment for the use key.
 */
export function resolveInheritedFloorPlanSpaceId(input: {
  templateSpaceId?: string | null;
  assignmentSpaceId?: string | null;
}): string | null {
  const fromTemplate = input.templateSpaceId?.trim() || null;
  if (fromTemplate) return fromTemplate;
  const fromAssignment = input.assignmentSpaceId?.trim() || null;
  return fromAssignment;
}

/**
 * Whether an existing plan's space should adopt an activity space change.
 * Only still-null plans adopt. Any non-null plan.space_id is an explicit layout
 * room choice and must not be rewritten — including when it equals the previous
 * activity assignment (inheritance coincidence ≠ follow entitlement).
 */
export function shouldFollowActivitySpaceChange(input: {
  planSpaceId: string | null | undefined;
  /** @deprecated Ignored — kept for call-site compatibility. */
  previousAssignmentSpaceId?: string | null | undefined;
}): boolean {
  void input.previousAssignmentSpaceId;
  const plan = input.planSpaceId?.trim() || null;
  return !plan;
}

export function spaceIdFromAssignments(
  assignments: ReadonlyArray<{ useKey: string; spaceId: string | null | undefined }>,
  useKey: FloorPlanUseKey | null,
): string | null {
  if (!useKey) return null;
  const row = assignments.find((a) => a.useKey === useKey);
  return row?.spaceId?.trim() || null;
}

/** Customer-facing warning when layout room follow-up fails after spaces save. */
export const LAYOUT_SPACE_FOLLOW_WARNING =
  "Rooms were saved, but floor plan room labels could not be updated. Open Floor Plans to confirm each layout’s room, then try again if needed.";
