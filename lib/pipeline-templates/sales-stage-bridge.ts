/**
 * Bridge between venue pipeline stages (canonical_stage) and leads.sales_stage.
 *
 * Venue-facing stage names/order live on pipeline_stages.
 * sales_stage remains the normalized lifecycle key for reporting, scoring,
 * and automations. Multiple venue stages may map to the same sales_stage.
 */
import type { CanonicalStage } from "@/lib/pipeline-templates/types";
import type { SalesStage } from "@/lib/leads/sales-stages";

/**
 * Map a reporting/canonical category onto the authoritative sales_stage key.
 * `unmapped` preserves the lead's current sales_stage when provided so
 * custom venue stages do not force an inaccurate lifecycle key.
 */
export function salesStageForCanonical(
  canonical: CanonicalStage,
  fallback: SalesStage = "new_inquiry",
): SalesStage {
  switch (canonical) {
    case "inquiry":
      return "new_inquiry";
    case "tour":
      return "tour_scheduled";
    case "proposal":
      return "proposal_sent";
    case "decision":
      return "enrolled_in_sequence";
    case "booked":
      return "booked";
    case "lost":
    case "cancelled":
      return "lost";
    case "unmapped":
      return fallback;
  }
}

/**
 * Best-effort reverse map used when a lead has sales_stage but no
 * pipeline_stage_id yet — pick the first venue stage whose canonical
 * matches this sales stage family.
 */
function stageNameToken(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Tour Completed is its own sales stage. Other tour columns stay Tour Scheduled. */
export function salesStageForPipelineStage(
  stage: { name: string; canonicalStage: CanonicalStage },
  fallback: SalesStage = "new_inquiry",
): SalesStage {
  if (stage.canonicalStage === "tour") {
    return stageNameToken(stage.name).includes("complete") ? "tour_completed" : "tour_scheduled";
  }
  return salesStageForCanonical(stage.canonicalStage, fallback);
}

export function canonicalForSalesStage(stage: SalesStage): CanonicalStage {
  switch (stage) {
    case "new_inquiry":
    case "outreach_sent":
      return "inquiry";
    case "tour_scheduled":
    case "tour_completed":
      return "tour";
    case "proposal_sent":
      return "proposal";
    case "enrolled_in_sequence":
      return "decision";
    case "booked":
      return "booked";
    case "lost":
      return "lost";
  }
}
