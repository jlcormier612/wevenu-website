/**
 * Explicit-save owner assignment button label.
 *
 * The Select is always directly editable; persistence still requires an
 * explicit click. Prefer "Save Assignment" / compact "Save" — not an
 * ambiguous combined Edit/Save label.
 */
export type AssignmentActionLabel = "Save Assignment" | "Save";

/** Full label when width allows; short fallback for narrow controls. */
export function assignmentActionLabel(
  _persistedStaffId?: string | null | undefined,
  opts?: { compact?: boolean },
): AssignmentActionLabel {
  if (opts?.compact) return "Save";
  return "Save Assignment";
}

/** Minimum control width (px) that can hold the full label on one line. */
export const ASSIGNMENT_FULL_LABEL_MIN_WIDTH_PX = 148;
