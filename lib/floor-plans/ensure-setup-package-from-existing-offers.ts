/**
 * Repair path: events that already have complementary offers but no Phase 3
 * setups (e.g. Grace-style inherit). Venue-triggered only — idempotent.
 */
import type { createClient } from "@/integrations/supabase/server";
import {
  ensureSetupPackageFromOfferedTemplates,
  type EnsureSetupPackageResult,
  type OfferedTemplateRef,
} from "@/lib/floor-plans/ensure-setup-package-from-offers";

type DbClient = Awaited<ReturnType<typeof createClient>>;

export async function ensureSetupPackageFromExistingOffers(
  supabase: DbClient,
  venueId: string,
  eventId: string,
): Promise<EnsureSetupPackageResult> {
  const { data: offerRows, error } = await supabase
    .from("event_floor_plan_offers")
    .select("floor_plan_template_id, sort_order, couple_label, is_offered")
    .eq("event_id", eventId)
    .eq("venue_id", venueId)
    .eq("is_offered", true)
    .order("sort_order", { ascending: true });
  if (error) throw error;

  type OfferRow = {
    floor_plan_template_id: string;
    sort_order: number;
    couple_label: string | null;
    is_offered: boolean;
  };
  const offers = (offerRows ?? []) as OfferRow[];
  if (offers.length === 0) {
    return { ok: true, createdSetups: [], attachedLayouts: 0, reason: "single_or_empty" };
  }

  const { getTemplate } = await import("@/lib/floor-plan-templates/repository");
  const refs: OfferedTemplateRef[] = [];
  for (const o of offers) {
    const template = await getTemplate(supabase, venueId, o.floor_plan_template_id);
    if (!template || template.isArchived) continue;
    refs.push({
      templateId: template.id,
      name: template.name,
      sourceMasterKey: template.sourceMasterKey ?? null,
      spaceId: template.spaceId ?? null,
      sortOrder: o.sort_order,
      coupleLabel: o.couple_label,
    });
  }

  const result = await ensureSetupPackageFromOfferedTemplates(supabase, venueId, eventId, refs);
  // Whether setups were just seeded or already present: fill null layout rooms from
  // activity assignments (hybrid inherit). Never overwrites intentional room selections.
  try {
    const { fillNullLayoutSpacesFromAssignments } = await import(
      "@/lib/floor-plans/inherit-space-service"
    );
    await fillNullLayoutSpacesFromAssignments(supabase, venueId, eventId);
  } catch (err) {
    console.error("[ensureSetupPackageFromExistingOffers] fillNullLayoutSpaces", err);
  }
  return result;
}
