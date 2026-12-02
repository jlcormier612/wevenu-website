/**
 * Inventory Foundation data access layer. Server-only.
 */
import { createClient } from "@/integrations/supabase/server";
import { operationalPlanIdsForInventoryUsage } from "@/lib/inventory/operational-usage-plans";
import type {
  InventoryCategory,
  InventoryItem,
  InventoryItemInput,
  InventoryItemWithCategory,
  InventoryShape,
  InventoryUsage,
} from "@/lib/inventory/types";

type DbClient = Awaited<ReturnType<typeof createClient>>;

type CategoryRow = { id: string; venue_id: string; name: string; sort_order: number; created_at: string; updated_at: string };

type ItemRow = {
  id: string; venue_id: string; category_id: string | null; name: string;
  quantity_available: number; width: number | null; length: number | null; height: number | null;
  shape: InventoryShape | null; color: string | null; image_url: string | null; printable_name: string | null;
  is_archived: boolean; available_for_floor_plans: boolean;
  counts_as_seats?: boolean | null;
  created_at: string; updated_at: string;
};

const mapCategory = (r: CategoryRow): InventoryCategory => ({
  id: r.id, venueId: r.venue_id, name: r.name, sortOrder: r.sort_order, createdAt: r.created_at, updatedAt: r.updated_at,
});

const mapItem = (r: ItemRow): InventoryItem => ({
  id: r.id, venueId: r.venue_id, categoryId: r.category_id, name: r.name,
  quantityAvailable: r.quantity_available,
  width: r.width !== null ? Number(r.width) : null,
  length: r.length !== null ? Number(r.length) : null,
  height: r.height !== null ? Number(r.height) : null,
  shape: r.shape, color: r.color, imageUrl: r.image_url, printableName: r.printable_name,
  isArchived: r.is_archived, availableForFloorPlans: r.available_for_floor_plans,
  countsAsSeats: r.counts_as_seats ?? false,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

// ---- Categories ---------------------------------------------------------------

export async function getCategories(client: DbClient, venueId: string): Promise<InventoryCategory[]> {
  const { data, error } = await client.from("inventory_categories").select("*").eq("venue_id", venueId).order("sort_order").order("name");
  if (error) throw error;
  return (data as CategoryRow[]).map(mapCategory);
}

export async function insertCategory(client: DbClient, venueId: string, name: string): Promise<string> {
  const { data, error } = await client.from("inventory_categories")
    .insert({ venue_id: venueId, name: name.trim() })
    .select("id").single<{ id: string }>();
  if (error) throw error;
  return data.id;
}

// ---- Items ----------------------------------------------------------------------

export async function getItems(client: DbClient, venueId: string, opts?: { includeArchived?: boolean }): Promise<InventoryItem[]> {
  let query = client.from("inventory_items").select("*").eq("venue_id", venueId);
  if (!opts?.includeArchived) query = query.eq("is_archived", false);
  const { data, error } = await query.order("name");
  if (error) throw error;
  return (data as ItemRow[]).map(mapItem);
}

/** Active items marked available for the Floor Plan editor's toolbar (Requirement 5). */
export async function getFloorPlanEligibleItems(client: DbClient, venueId: string): Promise<InventoryItem[]> {
  const { data, error } = await client.from("inventory_items").select("*")
    .eq("venue_id", venueId).eq("is_archived", false).eq("available_for_floor_plans", true).order("name");
  if (error) throw error;
  return (data as ItemRow[]).map(mapItem);
}

export async function getItem(client: DbClient, venueId: string, id: string): Promise<InventoryItem | null> {
  const { data } = await client.from("inventory_items").select("*").eq("id", id).eq("venue_id", venueId).maybeSingle<ItemRow>();
  return data ? mapItem(data) : null;
}

/** The library card grid needs each item's category name alongside it — flat fetches + JS join, not an embedded-relationship select. */
export async function getItemsWithCategory(client: DbClient, venueId: string): Promise<InventoryItemWithCategory[]> {
  const [items, categories] = await Promise.all([getItems(client, venueId, { includeArchived: true }), getCategories(client, venueId)]);
  const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
  return items.map((item) => ({ ...item, categoryName: item.categoryId ? categoryNames.get(item.categoryId) ?? null : null }));
}

/** Name/qty matching for Quick Inventory Setup — dimensions come from starter masters, not venue rows. */
export async function getItemsForQuickSetupMatch(
  client: DbClient,
  venueId: string,
): Promise<Array<Pick<InventoryItemWithCategory, "id" | "name" | "quantityAvailable" | "isArchived" | "categoryId" | "categoryName">>> {
  const [{ data: itemRows, error: itemError }, { data: catRows, error: catError }] = await Promise.all([
    client
      .from("inventory_items")
      .select("id, name, quantity_available, is_archived, category_id")
      .eq("venue_id", venueId),
    client.from("inventory_categories").select("id, name").eq("venue_id", venueId),
  ]);
  if (itemError) throw itemError;
  if (catError) throw catError;
  const categoryNames = new Map((catRows as { id: string; name: string }[] | null ?? []).map((c) => [c.id, c.name]));
  return ((itemRows as {
    id: string; name: string; quantity_available: number; is_archived: boolean; category_id: string | null;
  }[] | null) ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    quantityAvailable: Number(r.quantity_available),
    isArchived: r.is_archived,
    categoryId: r.category_id,
    categoryName: r.category_id ? categoryNames.get(r.category_id) ?? null : null,
  }));
}

function itemRow(input: InventoryItemInput) {
  return {
    name: input.name.trim(),
    category_id: input.categoryId,
    quantity_available: input.quantityAvailable,
    width: input.width,
    length: input.length,
    height: input.height,
    shape: input.shape,
    color: input.color?.trim() || null,
    printable_name: input.printableName?.trim() || null,
    available_for_floor_plans: input.availableForFloorPlans,
    ...(input.countsAsSeats === undefined ? {} : { counts_as_seats: input.countsAsSeats }),
  };
}

/** Migration Center (Hospitality Success Platform §2.1) — ports Leads' dedup shape to Inventory: non-archived items, matched by name (case-insensitive). */
export async function findActiveDuplicateInventoryItem(client: DbClient, venueId: string, name: string): Promise<{ id: string } | null> {
  const { data, error } = await client.from("inventory_items").select("id")
    .eq("venue_id", venueId).eq("is_archived", false).ilike("name", name.trim())
    .limit(1).maybeSingle<{ id: string }>();
  if (error) throw error;
  return data ?? null;
}

export async function insertItem(client: DbClient, venueId: string, input: InventoryItemInput): Promise<string> {
  const { data, error } = await client.from("inventory_items")
    .insert({ venue_id: venueId, ...itemRow(input) })
    .select("id").single<{ id: string }>();
  if (error) throw error;
  return data.id;
}

export async function updateItem(client: DbClient, venueId: string, id: string, input: InventoryItemInput): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("inventory_items") as any).update(itemRow(input)).eq("id", id).eq("venue_id", venueId);
  if (error) throw error;
}

export async function setItemArchived(client: DbClient, venueId: string, id: string, isArchived: boolean): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("inventory_items") as any).update({ is_archived: isArchived }).eq("id", id).eq("venue_id", venueId);
  if (error) throw error;
}

export async function updateItemImage(client: DbClient, venueId: string, id: string, imageUrl: string | null): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("inventory_items") as any).update({ image_url: imageUrl }).eq("id", id).eq("venue_id", venueId);
  if (error) throw error;
}

// Legacy floor-plan-only starter list retired — see lib/inventory/starters.ts +
// lib/inventory/provision.ts for the Hello to Cheers Standard Wedding Inventory.

// ---- Usage reporting (Requirement 6 — reporting only, never enforced) --------

/**
 * How much of each inventory item is needed concurrently on this event's
 * working layouts after reuse rules (venue sharing mode + activity windows).
 * Unselected alternatives are excluded. Informational only — never reserves
 * stock or blocks venue placement.
 */
export async function getUsageForEvent(client: DbClient, venueId: string, eventId: string): Promise<InventoryUsage[]> {
  const { loadComplementaryUsageContext, peakForItem } = await import(
    "@/lib/inventory/complementary-usage"
  );
  const ctx = await loadComplementaryUsageContext(client, venueId, eventId);
  if (ctx.windowsByItem.size === 0) return [];

  const itemIds = [...ctx.windowsByItem.keys()];
  const { data: items, error: itemsError } = await client
    .from("inventory_items")
    .select("id, name, printable_name, quantity_available")
    .in("id", itemIds);
  if (itemsError) throw itemsError;

  return (items as { id: string; name: string; printable_name: string | null; quantity_available: number }[]).map((i) => {
    const { peak, placedTotal, reuseUncertain } = peakForItem(ctx, i.id);
    const windows = ctx.windowsByItem.get(i.id) ?? [];
    const row: InventoryUsage = {
      itemId: i.id,
      name: i.printable_name || i.name,
      quantityAvailable: i.quantity_available,
      quantityUsed: peak,
      complementaryWindows: windows.map((w) => ({
        setupKey: w.setupKey,
        floorPlanId: w.floorPlanId,
        date: w.date,
        startMin: w.startMin,
        endMin: w.endMin,
        windowComplete: w.windowComplete,
        used: w.used,
      })),
      sharingMode: ctx.settings.mode,
      turnaroundMinutes: ctx.settings.turnaroundMinutes,
    };
    if (placedTotal !== peak) row.quantityPlacedTotal = placedTotal;
    if (reuseUncertain) row.reuseUncertain = true;
    return row;
  });
}

/** Working-layout plan ids that feed getUsageForEvent for this event (empty when none). */
export async function getOperationalUsagePlanIds(
  client: DbClient,
  venueId: string,
  eventId: string,
): Promise<string[]> {
  const { data: plans, error: plansError } = await client
    .from("floor_plans")
    .select("id")
    .eq("venue_id", venueId)
    .eq("event_id", eventId);
  if (plansError) throw plansError;
  const allPlanIds = (plans as { id: string }[]).map((p) => p.id);
  if (allPlanIds.length === 0) return [];

  const { data: setups, error: setupsError } = await client
    .from("event_floor_plan_setups")
    .select("id, operational_floor_plan_id, couple_selected_floor_plan_id")
    .eq("event_id", eventId);
  if (setupsError) throw setupsError;
  const setupRows = (setups ?? []) as {
    id: string;
    operational_floor_plan_id: string | null;
    couple_selected_floor_plan_id: string | null;
  }[];
  if (setupRows.length === 0) return allPlanIds;

  const { data: members, error: membersError } = await client
    .from("event_floor_plan_setup_members")
    .select("setup_id, floor_plan_id, sort_order")
    .in("setup_id", setupRows.map((s) => s.id));
  if (membersError) throw membersError;
  const memberRows = (members ?? []) as {
    setup_id: string;
    floor_plan_id: string;
    sort_order: number;
  }[];
  return operationalPlanIdsForInventoryUsage({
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
}
