/**
 * After a relationship is Booked, pre-booking invoices, contracts, payment
 * plans, and documents belong to the event. Documents keep one owner, so a
 * booked file moves from the client or lead onto the event.
 */
import type { createClient } from "@/integrations/supabase/server";

type DbClient = Awaited<ReturnType<typeof createClient>>;

export async function attachBookedCommercialRecords(
  supabase: DbClient,
  input: {
    venueId: string;
    clientId: string;
    eventId: string;
    leadId?: string | null;
  },
): Promise<void> {
  const { venueId, clientId, eventId } = input;
  const leadId = input.leadId?.trim() || null;

  const invoiceUpdate = await supabase
    .from("invoices")
    .update({ event_id: eventId })
    .eq("venue_id", venueId)
    .eq("client_id", clientId)
    .is("event_id", null);
  if (invoiceUpdate.error) throw invoiceUpdate.error;

  const contractUpdate = await supabase
    .from("contracts")
    .update({ event_id: eventId })
    .eq("venue_id", venueId)
    .eq("client_id", clientId)
    .is("event_id", null);
  if (contractUpdate.error) throw contractUpdate.error;

  const scheduleUpdate = await supabase
    .from("payment_schedules")
    .update({ event_id: eventId })
    .eq("venue_id", venueId)
    .eq("client_id", clientId)
    .is("event_id", null);
  if (scheduleUpdate.error) throw scheduleUpdate.error;

  const clientDocs = await supabase
    .from("documents")
    .update({ lead_id: null, client_id: null, event_id: eventId })
    .eq("venue_id", venueId)
    .eq("client_id", clientId)
    .is("event_id", null)
    .is("vendor_id", null);
  if (clientDocs.error) throw clientDocs.error;

  if (leadId) {
    const leadDocs = await supabase
      .from("documents")
      .update({ lead_id: null, client_id: null, event_id: eventId })
      .eq("venue_id", venueId)
      .eq("lead_id", leadId)
      .is("client_id", null)
      .is("event_id", null)
      .is("vendor_id", null);
    if (leadDocs.error) throw leadDocs.error;
  }
}

export async function placeBookedLeadOnBookedColumn(
  supabase: DbClient,
  input: {
    venueId: string;
    leadId: string;
    pipelineStageId?: string | null;
  },
): Promise<void> {
  let stageId = input.pipelineStageId?.trim() || null;
  if (!stageId) {
    const { data: template } = await supabase
      .from("pipeline_templates")
      .select("id")
      .eq("venue_id", input.venueId)
      .eq("is_active", true)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (!template) return;
    const { data: stages } = await supabase
      .from("pipeline_stages")
      .select("id")
      .eq("venue_id", input.venueId)
      .eq("pipeline_template_id", template.id)
      .eq("canonical_stage", "booked")
      .order("sort_order", { ascending: true })
      .limit(1);
    stageId = ((stages ?? []) as { id: string }[])[0]?.id ?? null;
  }
  if (!stageId) return;

  const { data: lead } = await supabase
    .from("leads")
    .select("sales_stage, pipeline_stage_id")
    .eq("id", input.leadId)
    .eq("venue_id", input.venueId)
    .maybeSingle<{ sales_stage: string | null; pipeline_stage_id: string | null }>();
  if (!lead || lead.sales_stage !== "booked") return;
  if (lead.pipeline_stage_id === stageId) return;

  if (lead.pipeline_stage_id) {
    const { data: current } = await supabase
      .from("pipeline_stages")
      .select("canonical_stage")
      .eq("id", lead.pipeline_stage_id)
      .eq("venue_id", input.venueId)
      .maybeSingle<{ canonical_stage: string | null }>();
    if (current?.canonical_stage === "booked") return;
  }

  const updated = await supabase
    .from("leads")
    .update({ pipeline_stage_id: stageId })
    .eq("id", input.leadId)
    .eq("venue_id", input.venueId)
    .eq("sales_stage", "booked");
  if (updated.error) throw updated.error;
}
