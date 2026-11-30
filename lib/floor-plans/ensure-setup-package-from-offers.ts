/**
 * Bridge Event Setup inheritance → Phase 3 required setups.
 *
 * Root cause (Oct–Nov 2026): Phase 3 shipped Ceremony + Reception as complementary
 * setups with package portal view, but inherit/prepare-release only upserted flat
 * `event_floor_plan_offers`. Multi-offer without setups falls into the whole-event
 * chooser and treats Ceremony vs Reception as mutually exclusive.
 *
 * This module groups offered templates by layout purpose (source_master_key —
 * not free-text name inference), creates explicit setups when none exist, clones
 * and shares working layouts per setup, and attaches members. Alternatives within
 * one purpose stay under one setup.
 */
import type { createClient } from "@/integrations/supabase/server";
import {
  layoutPurposeFromSourceMasterKey,
  layoutPurposeLabel,
  type FloorPlanLayoutPurpose,
} from "@/lib/floor-plan-templates/layout-purpose";
import { resolveExistingCloneId } from "@/lib/floor-plans/ensure-working-layout";

type DbClient = Awaited<ReturnType<typeof createClient>>;

export type OfferedTemplateRef = {
  templateId: string;
  name: string;
  sourceMasterKey?: string | null;
  spaceId?: string | null;
  sortOrder?: number;
  coupleLabel?: string | null;
};

export type PurposeGroup = {
  purpose: FloorPlanLayoutPurpose;
  setupName: string;
  templates: OfferedTemplateRef[];
};

/** Setup display names aligned with ensureDefaultWeddingSetups for ceremony/reception. */
export function setupNameForPurpose(purpose: FloorPlanLayoutPurpose): string {
  if (purpose === "ceremony") return "Ceremony";
  if (purpose === "reception") return "Reception";
  if (purpose === "cocktail") return "Cocktail Hour";
  if (purpose === "same_room_flip") return "Same-Room Flip";
  return layoutPurposeLabel(purpose);
}

/**
 * Group offered templates by layout purpose. Distinct purposes ⇒ complementary
 * setups. Multiple templates with the same purpose ⇒ alternatives in one setup.
 */
export function groupOfferedTemplatesByPurpose(
  templates: OfferedTemplateRef[],
): PurposeGroup[] {
  const map = new Map<FloorPlanLayoutPurpose, OfferedTemplateRef[]>();
  const ordered = [...templates].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name),
  );
  for (const t of ordered) {
    const purpose = layoutPurposeFromSourceMasterKey(t.sourceMasterKey);
    const list = map.get(purpose) ?? [];
    list.push(t);
    map.set(purpose, list);
  }
  const purposeOrder: FloorPlanLayoutPurpose[] = [
    "ceremony",
    "cocktail",
    "reception",
    "same_room_flip",
    "combined",
    "blank",
    "custom",
  ];
  const groups: PurposeGroup[] = [];
  for (const purpose of purposeOrder) {
    const list = map.get(purpose);
    if (!list?.length) continue;
    groups.push({
      purpose,
      setupName: setupNameForPurpose(purpose),
      templates: list,
    });
  }
  return groups;
}

/** True when more than one purpose group exists (complementary package path). */
export function shouldUseSetupPackageForOffers(templates: OfferedTemplateRef[]): boolean {
  return groupOfferedTemplatesByPurpose(templates).length > 1;
}

async function cloneTemplateAsSharedWorkingLayout(
  supabase: DbClient,
  venueId: string,
  eventId: string,
  templateId: string,
  displayName: string,
): Promise<string> {
  const templatesRepo = await import("@/lib/floor-plan-templates/repository");
  const floorRepo = await import("@/lib/floor-plans/repository");

  const { data: planRows, error: planError } = await supabase
    .from("floor_plans")
    .select("id, source_template_id, created_at")
    .eq("event_id", eventId)
    .eq("venue_id", venueId)
    .order("created_at", { ascending: true });
  if (planError) throw planError;

  const existingId = resolveExistingCloneId(
    (planRows ?? []).map((p: { id: string; source_template_id: string | null; created_at: string }) => ({
      id: p.id,
      sourceTemplateId: p.source_template_id,
      createdAt: p.created_at,
    })),
    templateId,
  );

  let floorPlanId = existingId;
  const { resolveSpaceIdForTemplate } = await import("@/lib/floor-plans/inherit-space-service");
  if (!floorPlanId) {
    const template = await templatesRepo.getTemplate(supabase, venueId, templateId);
    if (!template || template.isArchived) {
      throw new Error("Template unavailable for setup package seed.");
    }
    const objects = await templatesRepo.getObjects(supabase, venueId, templateId);
    const inheritedSpaceId = await resolveSpaceIdForTemplate(supabase, venueId, eventId, {
      spaceId: template.spaceId,
      sourceMasterKey: template.sourceMasterKey,
    });
    floorPlanId = await floorRepo.createFloorPlan(
      supabase,
      venueId,
      eventId,
      displayName,
      inheritedSpaceId,
      templateId,
    );
    if (template.backgroundImageUrl || template.backgroundDocumentId) {
      await floorRepo.updateFloorPlanBackground(
        supabase,
        venueId,
        floorPlanId,
        template.backgroundImageUrl,
        template.backgroundImageOpacity,
        template.backgroundDocumentId,
      );
    }
    await floorRepo.updateFloorPlanRoomSettings(supabase, venueId, floorPlanId, {
      roomWidthFt: template.roomWidthFt,
      roomDepthFt: template.roomDepthFt,
      measurementUnit: template.measurementUnit,
    });
    if (objects.length > 0) {
      await floorRepo.insertObjects(supabase, venueId, floorPlanId, objects);
    }
  } else {
    // Existing clone: fill null room from template/activity inherit without overwriting a set room.
    const template = await templatesRepo.getTemplate(supabase, venueId, templateId);
    if (template && !template.isArchived) {
      const inheritedSpaceId = await resolveSpaceIdForTemplate(supabase, venueId, eventId, {
        spaceId: template.spaceId,
        sourceMasterKey: template.sourceMasterKey,
      });
      if (inheritedSpaceId) {
        await supabase
          .from("floor_plans")
          .update({ space_id: inheritedSpaceId })
          .eq("id", floorPlanId)
          .eq("venue_id", venueId)
          .eq("event_id", eventId)
          .is("space_id", null);
      }
    }
  }

  const { data: sharedRow, error: shareError } = await supabase
    .from("floor_plans")
    .update({ shared_with_couple: true })
    .eq("id", floorPlanId)
    .eq("venue_id", venueId)
    .eq("event_id", eventId)
    .select("id, shared_with_couple")
    .maybeSingle<{ id: string; shared_with_couple: boolean }>();
  if (shareError) throw shareError;
  if (!sharedRow?.shared_with_couple) {
    throw new Error("Could not share setup working layout with the couple.");
  }
  return floorPlanId;
}

export type EnsureSetupPackageResult = {
  ok: true;
  createdSetups: string[];
  attachedLayouts: number;
  reason: "package_seeded" | "already_has_setups" | "single_or_empty" | "skipped";
};

/**
 * When complementary purposes are offered and the event has no setups yet,
 * create Phase 3 setups and seed shared working layouts per group.
 * Idempotent: never destroys existing setups or layouts.
 */
export async function ensureSetupPackageFromOfferedTemplates(
  supabase: DbClient,
  venueId: string,
  eventId: string,
  templates: OfferedTemplateRef[],
): Promise<EnsureSetupPackageResult> {
  const groups = groupOfferedTemplatesByPurpose(templates);
  if (groups.length === 0) {
    return { ok: true, createdSetups: [], attachedLayouts: 0, reason: "single_or_empty" };
  }
  if (groups.length === 1 && groups[0]!.templates.length === 1) {
    // Simple one-layout path — leave to ensureWorkingLayoutForEvent.
    return { ok: true, createdSetups: [], attachedLayouts: 0, reason: "single_or_empty" };
  }
  if (!shouldUseSetupPackageForOffers(templates) && groups.length === 1) {
    // One purpose with alternatives — still use a setup so chooser is scoped.
    // Fall through.
  }

  const floorRepo = await import("@/lib/floor-plans/repository");
  const existing = await floorRepo.listEventFloorPlanSetups(supabase, venueId, eventId);
  if (existing.length > 0) {
    return { ok: true, createdSetups: [], attachedLayouts: 0, reason: "already_has_setups" };
  }

  // Need package path for complementary purposes OR multi-alternative same purpose.
  if (groups.length === 1 && groups[0]!.templates.length <= 1) {
    return { ok: true, createdSetups: [], attachedLayouts: 0, reason: "single_or_empty" };
  }

  const createdSetups: string[] = [];
  let attachedLayouts = 0;

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i]!;
    const setup = await floorRepo.insertEventFloorPlanSetup(supabase, {
      venueId,
      eventId,
      name: group.setupName,
      sortOrder: i,
    });
    createdSetups.push(group.setupName);

    const memberPlanIds: string[] = [];
    for (let j = 0; j < group.templates.length; j += 1) {
      const t = group.templates[j]!;
      const label = (t.coupleLabel ?? "").trim() || t.name || group.setupName;
      const planId = await cloneTemplateAsSharedWorkingLayout(
        supabase,
        venueId,
        eventId,
        t.templateId,
        label,
      );
      await floorRepo.insertSetupMember(supabase, {
        venueId,
        setupId: setup.id,
        floorPlanId: planId,
        sortOrder: j,
      });
      memberPlanIds.push(planId);
      attachedLayouts += 1;
    }

    // Sole layout in setup → operational working pointer on the setup.
    // Alternatives → leave operational null until couple selects (setup-scoped chooser).
    if (memberPlanIds.length === 1) {
      await floorRepo.updateEventFloorPlanSetup(supabase, venueId, setup.id, {
        operational_floor_plan_id: memberPlanIds[0]!,
        couple_selected_floor_plan_id: memberPlanIds[0]!,
        couple_preference_status: "applied",
      });
    }
  }

  // Compatibility: point legacy event.operational_floor_plan_id at first setup's
  // working layout when singular consumers still read it — do not clear others.
  const setupsAfter = await floorRepo.listEventFloorPlanSetups(supabase, venueId, eventId);
  const firstWorking = setupsAfter.find((s) => s.operational_floor_plan_id)?.operational_floor_plan_id
    ?? null;
  if (firstWorking) {
    const { data: eventRow } = await supabase
      .from("events")
      .select("operational_floor_plan_id")
      .eq("id", eventId)
      .eq("venue_id", venueId)
      .maybeSingle<{ operational_floor_plan_id: string | null }>();
    if (eventRow && !eventRow.operational_floor_plan_id) {
      await supabase
        .from("events")
        .update({ operational_floor_plan_id: firstWorking })
        .eq("id", eventId)
        .eq("venue_id", venueId);
    }
  }

  return { ok: true, createdSetups, attachedLayouts, reason: "package_seeded" };
}
