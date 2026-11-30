/**
 * Load complementary working-layout placement windows for Inventory Usage /
 * portal entitlement. Server-only data assembly; peak math stays pure.
 */

import { createClient } from "@/integrations/supabase/server";
import {
  activityUseKeyForSetup,
  anyWindowIncomplete,
  peakConcurrentDemand,
  remainingForSetup,
  resolveActivityWindow,
  type ActivityWindowInput,
  type ResolvedActivityWindow,
} from "@/lib/inventory/complementary-demand";
import { operationalPlanIdsForInventoryUsage } from "@/lib/inventory/operational-usage-plans";
import {
  DEFAULT_STOCK_SHARING,
  type StockSharingSettings,
} from "@/lib/inventory/reservations";

type DbClient = Awaited<ReturnType<typeof createClient>>;

export type ComplementaryUsageContext = {
  settings: StockSharingSettings;
  eventDate: string;
  /** setupKey = setup id */
  windowsByItem: Map<string, ResolvedActivityWindow[]>;
  planToSetupKey: Map<string, string>;
};

export async function loadStockSharingSettings(
  client: DbClient,
  venueId: string,
): Promise<StockSharingSettings> {
  const { data } = await client
    .from("venues")
    .select("inventory_sharing_mode, inventory_turnaround_minutes")
    .eq("id", venueId)
    .maybeSingle<{ inventory_sharing_mode: string | null; inventory_turnaround_minutes: number | null }>();
  if (!data) return DEFAULT_STOCK_SHARING;
  return {
    mode: data.inventory_sharing_mode === "by_time" ? "by_time" : "same_day",
    turnaroundMinutes: data.inventory_turnaround_minutes ?? DEFAULT_STOCK_SHARING.turnaroundMinutes,
  };
}

/**
 * Build per-item resolved windows for an event's working layouts.
 */
export async function loadComplementaryUsageContext(
  client: DbClient,
  venueId: string,
  eventId: string,
): Promise<ComplementaryUsageContext> {
  const settings = await loadStockSharingSettings(client, venueId);

  const { data: ev } = await client
    .from("events")
    .select("event_date")
    .eq("id", eventId)
    .single<{ event_date: string }>();
  const eventDate = ev?.event_date ?? "1970-01-01";

  const { data: plans } = await client
    .from("floor_plans")
    .select("id")
    .eq("venue_id", venueId)
    .eq("event_id", eventId);
  const allPlanIds = ((plans ?? []) as { id: string }[]).map((p) => p.id);

  const { data: setups } = await client
    .from("event_floor_plan_setups")
    .select("id, name, operational_floor_plan_id, couple_selected_floor_plan_id")
    .eq("event_id", eventId);
  const setupRows = (setups ?? []) as {
    id: string;
    name: string;
    operational_floor_plan_id: string | null;
    couple_selected_floor_plan_id: string | null;
  }[];

  const { data: members } = setupRows.length
    ? await client
        .from("event_floor_plan_setup_members")
        .select("setup_id, floor_plan_id, sort_order")
        .in(
          "setup_id",
          setupRows.map((s) => s.id),
        )
    : { data: [] as { setup_id: string; floor_plan_id: string; sort_order: number }[] };
  const memberRows = (members ?? []) as {
    setup_id: string;
    floor_plan_id: string;
    sort_order: number;
  }[];

  const workingIds = operationalPlanIdsForInventoryUsage({
    setups: setupRows.map((s) => ({
      operationalPlanId: s.operational_floor_plan_id,
      coupleSelectedPlanId: s.couple_selected_floor_plan_id,
      memberPlanIds: memberRows
        .filter((m) => m.setup_id === s.id)
        .sort((a, b) => a.sort_order - b.sort_order || a.floor_plan_id.localeCompare(b.floor_plan_id))
        .map((m) => m.floor_plan_id),
    })),
    allPlanIds,
  });

  const planToSetupKey = new Map<string, string>();
  const setupByWorkingPlan = new Map<string, { id: string; name: string }>();
  if (setupRows.length === 0) {
    for (const pid of workingIds) {
      planToSetupKey.set(pid, pid);
      setupByWorkingPlan.set(pid, { id: pid, name: "Layout" });
    }
  } else {
    for (const s of setupRows) {
      const membersSorted = memberRows
        .filter((m) => m.setup_id === s.id)
        .sort((a, b) => a.sort_order - b.sort_order || a.floor_plan_id.localeCompare(b.floor_plan_id))
        .map((m) => m.floor_plan_id);
      const working =
        (s.operational_floor_plan_id && workingIds.includes(s.operational_floor_plan_id)
          ? s.operational_floor_plan_id
          : null)
        ?? (s.couple_selected_floor_plan_id && workingIds.includes(s.couple_selected_floor_plan_id)
          ? s.couple_selected_floor_plan_id
          : null)
        ?? membersSorted.find((id) => workingIds.includes(id))
        ?? null;
      if (!working) continue;
      planToSetupKey.set(working, s.id);
      setupByWorkingPlan.set(working, { id: s.id, name: s.name });
    }
  }

  const { data: assignments } = await client
    .from("event_space_assignments")
    .select("use_key, start_time, end_time, scheduled_date")
    .eq("event_id", eventId);
  const assignmentByUse = new Map(
    ((assignments ?? []) as {
      use_key: string;
      start_time: string | null;
      end_time: string | null;
      scheduled_date: string | null;
    }[]).map((a) => [a.use_key, a]),
  );

  const { data: objs } = workingIds.length
    ? await client
        .from("floor_plan_objects")
        .select("floor_plan_id, inventory_item_id")
        .eq("venue_id", venueId)
        .in("floor_plan_id", workingIds)
        .not("inventory_item_id", "is", null)
    : { data: [] as { floor_plan_id: string; inventory_item_id: string }[] };

  const counts = new Map<string, Map<string, number>>(); // itemId -> planId -> n
  for (const row of (objs ?? []) as { floor_plan_id: string; inventory_item_id: string }[]) {
    const byPlan = counts.get(row.inventory_item_id) ?? new Map<string, number>();
    byPlan.set(row.floor_plan_id, (byPlan.get(row.floor_plan_id) ?? 0) + 1);
    counts.set(row.inventory_item_id, byPlan);
  }

  const windowsByItem = new Map<string, ResolvedActivityWindow[]>();
  for (const [itemId, byPlan] of counts) {
    const inputs: ActivityWindowInput[] = [];
    for (const planId of workingIds) {
      const setup = setupByWorkingPlan.get(planId);
      if (!setup) continue;
      const useKey = activityUseKeyForSetup(setup.name);
      const asg = useKey ? assignmentByUse.get(useKey) : undefined;
      inputs.push({
        setupKey: setup.id,
        setupName: setup.name,
        date: asg?.scheduled_date ?? eventDate,
        startTime: asg?.start_time ?? null,
        endTime: asg?.end_time ?? null,
        used: byPlan.get(planId) ?? 0,
      });
    }
    // Include zero-used working setups so remainingForSetup can evaluate empty layouts
    for (const planId of workingIds) {
      const setup = setupByWorkingPlan.get(planId);
      if (!setup) continue;
      if (inputs.some((i) => i.setupKey === setup.id)) continue;
      const useKey = activityUseKeyForSetup(setup.name);
      const asg = useKey ? assignmentByUse.get(useKey) : undefined;
      inputs.push({
        setupKey: setup.id,
        setupName: setup.name,
        date: asg?.scheduled_date ?? eventDate,
        startTime: asg?.start_time ?? null,
        endTime: asg?.end_time ?? null,
        used: 0,
      });
    }
    windowsByItem.set(
      itemId,
      inputs.map((i) => resolveActivityWindow(i, settings.mode)),
    );
  }

  return { settings, eventDate, windowsByItem, planToSetupKey };
}

export function peakForItem(
  ctx: ComplementaryUsageContext,
  itemId: string,
): { peak: number; placedTotal: number; reuseUncertain: boolean } {
  const windows = ctx.windowsByItem.get(itemId) ?? [];
  const placedTotal = windows.reduce((s, w) => s + w.used, 0);
  const peak = peakConcurrentDemand(windows, ctx.settings);
  return {
    peak,
    placedTotal,
    reuseUncertain: anyWindowIncomplete(windows.filter((w) => w.used > 0)),
  };
}

export function remainingOnPlan(
  ctx: ComplementaryUsageContext,
  itemId: string,
  floorPlanId: string,
  limit: number,
): number {
  const setupKey = ctx.planToSetupKey.get(floorPlanId);
  const windows = ctx.windowsByItem.get(itemId) ?? [];
  if (!setupKey) {
    // Plan not in working set (e.g. alternative): fall back to per-layout used
    const w = windows.find((x) => x.setupKey === floorPlanId);
    const used = w?.used ?? 0;
    return Math.max(0, limit - used);
  }
  // Ensure this setup exists in windows even at 0 used
  let list = windows;
  if (!list.some((w) => w.setupKey === setupKey)) {
    list = [
      ...list,
      resolveActivityWindow(
        {
          setupKey,
          date: ctx.eventDate,
          startTime: null,
          endTime: null,
          used: 0,
        },
        ctx.settings.mode,
      ),
    ];
  }
  return remainingForSetup({
    setupKey,
    windows: list,
    settings: ctx.settings,
    limit,
  });
}
