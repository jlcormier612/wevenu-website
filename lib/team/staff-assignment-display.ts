/**
 * Customer-facing labels for staff assignment pickers.
 * Never expose raw venue_staff / auth UUIDs as Select labels.
 */

export type StaffAssignmentOption = {
  id: string;
  name: string;
};

export type ResolvedAssignmentSelection = {
  /** Value for the Select control ("" = Unassigned). */
  selectedId: string;
  /** Options shown in the picker (eligible first; may include a historical row). */
  options: StaffAssignmentOption[];
  /** True when the persisted assignee is not among eligible staff. */
  historicalUnavailable: boolean;
  /** Safe label for the current selection (never a bare UUID). */
  currentLabel: string;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function looksLikeStaffId(value: string | null | undefined): boolean {
  return Boolean(value && UUID_RE.test(value.trim()));
}

/**
 * Build picker options + display label when the persisted assignee may be
 * inactive, unaccepted, or otherwise missing from the eligible list.
 */
export function resolveStaffAssignmentSelection(input: {
  value: string | null | undefined;
  eligible: readonly StaffAssignmentOption[];
  /** Name lookup for the persisted id when it is not eligible (may be null). */
  persistedName?: string | null;
}): ResolvedAssignmentSelection {
  const selectedId = (input.value ?? "").trim();
  if (!selectedId) {
    return {
      selectedId: "",
      options: [...input.eligible],
      historicalUnavailable: false,
      currentLabel: "Unassigned",
    };
  }

  const eligibleMatch = input.eligible.find((m) => m.id === selectedId);
  if (eligibleMatch) {
    return {
      selectedId,
      options: [...input.eligible],
      historicalUnavailable: false,
      currentLabel: eligibleMatch.name.trim() || "Team member",
    };
  }

  const resolvedName = (input.persistedName ?? "").trim();
  const safeName = resolvedName || "Previously assigned team member";
  const label = `${safeName} (unavailable)`;
  const historical: StaffAssignmentOption = { id: selectedId, name: label };

  return {
    selectedId,
    options: [historical, ...input.eligible.filter((m) => m.id !== selectedId)],
    historicalUnavailable: true,
    currentLabel: label,
  };
}
