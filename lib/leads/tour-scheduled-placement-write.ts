import type { SupabaseClient } from "@supabase/supabase-js";

import {
  tourCancelReleaseDecision,
  tourScheduledPlacementDecision,
  type TourPlacementStage,
} from "@/lib/leads/tour-scheduled-placement";
import { isCanonicalStage } from "@/lib/pipeline-templates/types";

async function loadActiveTourPlacementStages(
  client: SupabaseClient,
  venueId: string,
): Promise<TourPlacementStage[]> {
  const { data: template } = await client
    .from("pipeline_templates")
    .select("id")
    .eq("venue_id", venueId)
    .eq("is_active", true)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string }>();
  if (!template) return [];
  const { data: stages } = await client
    .from("pipeline_stages")
    .select("id, name, canonical_stage, sort_order")
    .eq("venue_id", venueId)
    .eq("pipeline_template_id", template.id);
  return ((stages ?? []) as { id: string; name: string; canonical_stage: string; sort_order: number }[])
    .filter((row) => isCanonicalStage(row.canonical_stage))
    .map((row) => ({
      id: row.id,
      name: row.name,
      canonicalStage: row.canonical_stage,
      sortOrder: row.sort_order,
    }));
}

/**
 * Place a lead on Tour Scheduled after a real tour is booked.
 * A forward sales-stage move may fire the existing stage-change automations
 * through `onAdvanced`. A column-only repair never does.
 */
export async function placeLeadOnTourScheduled(
  client: SupabaseClient,
  venueId: string,
  leadId: string,
  opts?: {
    onAdvanced?: (relationshipId: string | null) => Promise<void> | void;
  },
): Promise<void> {
  const { data: lead } = await client
    .from("leads")
    .select("sales_stage, pipeline_stage_id, relationship_id")
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .maybeSingle<{
      sales_stage: string | null;
      pipeline_stage_id: string | null;
      relationship_id: string | null;
    }>();
  if (!lead) return;

  const stages = await loadActiveTourPlacementStages(client, venueId);
  const decision = tourScheduledPlacementDecision({
    salesStage: lead.sales_stage,
    pipelineStageId: lead.pipeline_stage_id,
    stages,
  });
  if (decision.action === "leave") return;

  if (decision.action === "advance") {
    const patch: Record<string, unknown> = { sales_stage: "tour_scheduled" };
    if (decision.pipelineStageId) patch.pipeline_stage_id = decision.pipelineStageId;
    const { error } = await client
      .from("leads")
      .update(patch)
      .eq("id", leadId)
      .eq("venue_id", venueId);
    if (error) throw new Error(error.message);
    await opts?.onAdvanced?.(lead.relationship_id);
    return;
  }

  const { error } = await client
    .from("leads")
    .update({ pipeline_stage_id: decision.pipelineStageId })
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .eq("sales_stage", "tour_scheduled");
  if (error) throw new Error(error.message);
}

/**
 * After cancel, if no live tour remains, put the lead back on New Inquiry
 * in both sales_stage and the venue board column.
 */
export async function releaseLeadAfterCancelledTour(
  client: SupabaseClient,
  venueId: string,
  leadId: string,
): Promise<void> {
  const { data: live } = await client
    .from("tour_appointments")
    .select("id")
    .eq("venue_id", venueId)
    .eq("lead_id", leadId)
    .in("status", ["scheduled", "confirmed"])
    .limit(1);
  const { data: lead } = await client
    .from("leads")
    .select("sales_stage, pipeline_stage_id")
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .maybeSingle<{ sales_stage: string | null; pipeline_stage_id: string | null }>();
  if (!lead) return;

  const stages = await loadActiveTourPlacementStages(client, venueId);
  const decision = tourCancelReleaseDecision({
    salesStage: lead.sales_stage,
    pipelineStageId: lead.pipeline_stage_id,
    stages,
    hasLiveTour: (live ?? []).length > 0,
  });
  if (decision.action !== "release") return;

  const patch: Record<string, unknown> = { sales_stage: "new_inquiry" };
  if (decision.pipelineStageId) patch.pipeline_stage_id = decision.pipelineStageId;
  const { error } = await client
    .from("leads")
    .update(patch)
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .eq("sales_stage", "tour_scheduled");
  if (error) throw new Error(error.message);
}

/** Column-only repair after the sales stage is already Tour Scheduled. */
export async function repairLeadTourScheduledColumn(
  client: SupabaseClient,
  venueId: string,
  leadId: string,
): Promise<void> {
  const { data: lead } = await client
    .from("leads")
    .select("sales_stage, pipeline_stage_id")
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .maybeSingle<{ sales_stage: string | null; pipeline_stage_id: string | null }>();
  if (!lead || lead.sales_stage !== "tour_scheduled") return;

  const stages = await loadActiveTourPlacementStages(client, venueId);
  const decision = tourScheduledPlacementDecision({
    salesStage: lead.sales_stage,
    pipelineStageId: lead.pipeline_stage_id,
    stages,
  });
  if (decision.action !== "repair_column") return;

  const { error } = await client
    .from("leads")
    .update({ pipeline_stage_id: decision.pipelineStageId })
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .eq("sales_stage", "tour_scheduled");
  if (error) throw new Error(error.message);
}
