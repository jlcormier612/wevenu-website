/**
 * Runtime helpers: resolve and apply hybrid space inheritance for event layouts.
 */
import type { createClient } from "@/integrations/supabase/server";
import { layoutPurposeFromSourceMasterKey } from "@/lib/floor-plan-templates/layout-purpose";
import {
  resolveInheritedFloorPlanSpaceId,
  shouldFollowActivitySpaceChange,
  spaceIdFromAssignments,
  useKeyForLayoutPurpose,
  useKeyForSetupName,
  type FloorPlanUseKey,
} from "@/lib/floor-plans/inherit-space";

type DbClient = Awaited<ReturnType<typeof createClient>>;

export async function loadEventSpaceAssignmentMap(
  supabase: DbClient,
  venueId: string,
  eventId: string,
): Promise<Array<{ useKey: string; spaceId: string | null }>> {
  const { data, error } = await supabase
    .from("event_space_assignments")
    .select("use_key, space_id")
    .eq("venue_id", venueId)
    .eq("event_id", eventId);
  if (error) throw error;
  return ((data ?? []) as { use_key: string; space_id: string | null }[]).map((r) => ({
    useKey: r.use_key,
    spaceId: r.space_id,
  }));
}

export async function resolveSpaceIdForTemplate(
  supabase: DbClient,
  venueId: string,
  eventId: string,
  template: { spaceId?: string | null; sourceMasterKey?: string | null },
  assignments?: Array<{ useKey: string; spaceId: string | null }>,
): Promise<string | null> {
  const map = assignments ?? await loadEventSpaceAssignmentMap(supabase, venueId, eventId);
  const purpose = layoutPurposeFromSourceMasterKey(template.sourceMasterKey);
  const useKey = useKeyForLayoutPurpose(purpose);
  return resolveInheritedFloorPlanSpaceId({
    templateSpaceId: template.spaceId,
    assignmentSpaceId: spaceIdFromAssignments(map, useKey),
  });
}

/**
 * Fill null space_id on setup member layouts from activity assignments.
 * Does not overwrite non-null plan spaces (intentional overrides / prior links).
 */
export async function fillNullLayoutSpacesFromAssignments(
  supabase: DbClient,
  venueId: string,
  eventId: string,
): Promise<{ updated: number }> {
  const assignments = await loadEventSpaceAssignmentMap(supabase, venueId, eventId);
  if (assignments.length === 0) return { updated: 0 };

  const { data: setupRows, error: sErr } = await supabase
    .from("event_floor_plan_setups")
    .select("id, name")
    .eq("venue_id", venueId)
    .eq("event_id", eventId);
  if (sErr) throw sErr;
  if (!setupRows?.length) return { updated: 0 };

  const setupIds = setupRows.map((s: { id: string }) => s.id);
  const { data: members, error: mErr } = await supabase
    .from("event_floor_plan_setup_members")
    .select("setup_id, floor_plan_id")
    .eq("venue_id", venueId)
    .in("setup_id", setupIds);
  if (mErr) throw mErr;

  const planIds = [...new Set((members ?? []).map((m: { floor_plan_id: string }) => m.floor_plan_id))];
  if (planIds.length === 0) return { updated: 0 };

  const { data: plans, error: pErr } = await supabase
    .from("floor_plans")
    .select("id, space_id")
    .eq("venue_id", venueId)
    .eq("event_id", eventId)
    .in("id", planIds);
  if (pErr) throw pErr;

  const planSpace = new Map(
    ((plans ?? []) as { id: string; space_id: string | null }[]).map((p) => [p.id, p.space_id]),
  );
  const setupName = new Map(
    ((setupRows ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]),
  );

  let updated = 0;
  for (const m of (members ?? []) as { setup_id: string; floor_plan_id: string }[]) {
    if (planSpace.get(m.floor_plan_id)) continue;
    const useKey = useKeyForSetupName(setupName.get(m.setup_id));
    const assignmentSpaceId = spaceIdFromAssignments(assignments, useKey);
    if (!assignmentSpaceId) continue;
    const { error } = await supabase
      .from("floor_plans")
      .update({ space_id: assignmentSpaceId })
      .eq("id", m.floor_plan_id)
      .eq("venue_id", venueId)
      .eq("event_id", eventId)
      .is("space_id", null);
    if (!error) {
      planSpace.set(m.floor_plan_id, assignmentSpaceId);
      updated += 1;
    }
  }

  return { updated };
}

/**
 * When an activity's assigned space changes, fill still-null layout rooms only.
 * Non-null plan.space_id values are never rewritten (explicit room choice).
 * Update errors throw so callers can surface a visible warning.
 */
export async function followActivitySpaceChangeForLayouts(
  supabase: DbClient,
  venueId: string,
  eventId: string,
  changes: Array<{
    useKey: FloorPlanUseKey | string;
    previousSpaceId: string | null;
    nextSpaceId: string | null;
  }>,
): Promise<{ updated: number }> {
  if (changes.length === 0) return { updated: 0 };

  const { data: setupRows, error: sErr } = await supabase
    .from("event_floor_plan_setups")
    .select("id, name")
    .eq("venue_id", venueId)
    .eq("event_id", eventId);
  if (sErr) throw sErr;
  if (!setupRows?.length) return { updated: 0 };

  const setupIds = setupRows.map((s: { id: string }) => s.id);
  const { data: members, error: mErr } = await supabase
    .from("event_floor_plan_setup_members")
    .select("setup_id, floor_plan_id")
    .eq("venue_id", venueId)
    .in("setup_id", setupIds);
  if (mErr) throw mErr;

  const planIds = [...new Set((members ?? []).map((m: { floor_plan_id: string }) => m.floor_plan_id))];
  if (planIds.length === 0) return { updated: 0 };

  const { data: plans, error: pErr } = await supabase
    .from("floor_plans")
    .select("id, space_id")
    .eq("venue_id", venueId)
    .eq("event_id", eventId)
    .in("id", planIds);
  if (pErr) throw pErr;

  const planSpace = new Map(
    ((plans ?? []) as { id: string; space_id: string | null }[]).map((p) => [p.id, p.space_id]),
  );
  const setupName = new Map(
    ((setupRows ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]),
  );

  let updated = 0;
  for (const change of changes) {
    for (const m of (members ?? []) as { setup_id: string; floor_plan_id: string }[]) {
      if (useKeyForSetupName(setupName.get(m.setup_id)) !== change.useKey) continue;
      const current = planSpace.get(m.floor_plan_id) ?? null;
      if (!shouldFollowActivitySpaceChange({
        planSpaceId: current,
        previousAssignmentSpaceId: change.previousSpaceId,
      })) {
        continue;
      }
      const { error } = await supabase
        .from("floor_plans")
        .update({ space_id: change.nextSpaceId })
        .eq("id", m.floor_plan_id)
        .eq("venue_id", venueId)
        .eq("event_id", eventId)
        .is("space_id", null);
      if (error) throw error;
      planSpace.set(m.floor_plan_id, change.nextSpaceId);
      updated += 1;
    }
  }

  return { updated };
}
