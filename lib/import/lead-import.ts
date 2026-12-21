/**
 * Lead import helpers. Preferred dates never occupy the calendar.
 * Booked status on a Lead row is a hold — that person belongs in Clients.
 * Tour Scheduled and Tour Completed import into those pipeline stages.
 * A tour stage does not create a tour appointment or a tour date.
 */
import { isSalesStage, type SalesStage } from "@/lib/leads/sales-stages";

export type ImportedLeadStage =
  | { kind: "stage"; stage: Exclude<SalesStage, "booked" | "tour_scheduled" | "tour_completed"> }
  | { kind: "booked" }
  | { kind: "tour"; phase: "scheduled" | "completed" }
  | { kind: "unknown"; raw: string }
  | { kind: "none" };

const STAGE_ALIASES: Record<string, ImportedLeadStage> = {
  new: { kind: "stage", stage: "new_inquiry" },
  newinquiry: { kind: "stage", stage: "new_inquiry" },
  inquiry: { kind: "stage", stage: "new_inquiry" },
  outreach: { kind: "stage", stage: "outreach_sent" },
  outreachsent: { kind: "stage", stage: "outreach_sent" },
  contacted: { kind: "stage", stage: "outreach_sent" },
  followup: { kind: "stage", stage: "enrolled_in_sequence" },
  infollowup: { kind: "stage", stage: "enrolled_in_sequence" },
  enrolled: { kind: "stage", stage: "enrolled_in_sequence" },
  enrolledinsequence: { kind: "stage", stage: "enrolled_in_sequence" },
  proposal: { kind: "stage", stage: "proposal_sent" },
  proposalsent: { kind: "stage", stage: "proposal_sent" },
  lost: { kind: "stage", stage: "lost" },
  booked: { kind: "booked" },
  won: { kind: "booked" },
  tour: { kind: "tour", phase: "scheduled" },
  tourscheduled: { kind: "tour", phase: "scheduled" },
  tourcompleted: { kind: "tour", phase: "completed" },
  tourcomplete: { kind: "tour", phase: "completed" },
  completedtour: { kind: "tour", phase: "completed" },
};

function token(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function parseImportedLeadSalesStage(raw: string | null | undefined): ImportedLeadStage {
  const value = (raw ?? "").trim();
  if (!value) return { kind: "none" };
  const aliased = STAGE_ALIASES[token(value)];
  if (aliased) return aliased;
  if (isSalesStage(value) && value !== "booked" && value !== "tour_scheduled" && value !== "tour_completed") {
    return { kind: "stage", stage: value };
  }
  if (value === "booked") return { kind: "booked" };
  if (value === "tour_scheduled") return { kind: "tour", phase: "scheduled" };
  if (value === "tour_completed") return { kind: "tour", phase: "completed" };
  return { kind: "unknown", raw: value };
}

export const LEAD_BOOKED_STATUS_HOLD =
  "This person is booked. Import them in Clients with the event date. This Lead row was not saved.";

export const LEAD_UNKNOWN_STATUS_HOLD =
  "This status is not a lead stage. Use a stage such as New Inquiry, Tour Scheduled, or Tour Completed, then import this row again.";

export const IMPORTED_TOUR_STAGE_NOTICE =
  "These leads were imported into their tour stages. No tour date was included, so Tours and the calendar were not updated. Add the tour date if you want the appointment recorded.";

export function importedLeadStatusHold(raw: string | null | undefined): string | null {
  const parsed = parseImportedLeadSalesStage(raw);
  if (parsed.kind === "booked") return LEAD_BOOKED_STATUS_HOLD;
  if (parsed.kind === "unknown") {
    return `“${parsed.raw}” is not a lead stage. Use a stage such as New Inquiry, Tour Scheduled, or Tour Completed, then import this row again.`;
  }
  return null;
}

export type ImportedPipelineStage = {
  id: string;
  name: string;
  canonicalStage: string;
  sortOrder: number;
};

/** Place an imported tour status on the matching venue column when one exists. */
export function resolveImportedTourStageId(
  raw: string | null | undefined,
  phase: "scheduled" | "completed",
  stages: readonly ImportedPipelineStage[],
): string | null {
  const tours = [...stages]
    .filter((stage) => stage.canonicalStage === "tour")
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (tours.length === 0) return null;

  const rawToken = token(raw ?? "");
  const exact = tours.find((stage) => token(stage.name) === rawToken);
  if (exact) return exact.id;

  if (phase === "completed") {
    const completed = tours.find((stage) => token(stage.name).includes("complete"));
    if (completed) return completed.id;
    return tours[0]?.id ?? null;
  }

  const scheduled = tours.find((stage) => {
    const name = token(stage.name);
    return name.includes("scheduled") || name === "tour";
  });
  if (scheduled) return scheduled.id;
  const openTour = tours.find((stage) => !token(stage.name).includes("complete"));
  return openTour?.id ?? tours[0]?.id ?? null;
}
