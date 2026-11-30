import { NextResponse } from "next/server";
import { createClient } from "@/integrations/supabase/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import {
  guestSeatingCapacityForWrite,
  isNonGuestSeatingFurnitureName,
} from "@/lib/floor-plans/specialty-furniture";

/**
 * Portal: add a permitted table on the shared working plan when
 * couple_may_add_tables is true and the plan is not Ready.
 * Prefer inventoryItemId (catalog); objectType is the plan-type fallback.
 * Quantity limits are enforced server-side.
 *
 * Specialty inventory (cake/gift/dessert/…) is mapped by the RPC to table_* with
 * shape-meta default_capacity. After a successful insert, clear that invented
 * guest seating capacity so persisted layout data matches seating calculations —
 * without a schema migration or rewriting historical rows.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as {
    token?: string;
    floorPlanId?: string;
    objectType?: string;
    inventoryItemId?: string;
    x?: number;
    y?: number;
  } | null;
  const token = body?.token?.trim() ?? "";
  const floorPlanId = body?.floorPlanId?.trim() ?? "";
  if (!token) return NextResponse.json({ error: "missing_token" }, { status: 400 });
  if (!floorPlanId) return NextResponse.json({ error: "missing_floor_plan_id" }, { status: 400 });

  const inventoryItemId = body?.inventoryItemId?.trim() || null;
  const objectType = body?.objectType?.trim() || null;
  if (!inventoryItemId && !objectType) {
    return NextResponse.json({ error: "missing_catalog_selection" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_portal_floor_plan_table", {
    p_token: token,
    p_floor_plan_id: floorPlanId,
    p_object_type: objectType,
    p_x: typeof body?.x === "number" ? body.x : 200,
    p_y: typeof body?.y === "number" ? body.y : 200,
    p_inventory_item_id: inventoryItemId,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const result = data as {
    ok?: boolean;
    error?: string;
    objectId?: string;
    objectType?: string;
    label?: string;
    capacity?: number | null;
  } | null;
  if (!result?.ok) {
    const code = result?.error ?? "add_failed";
    const status =
      code === "add_not_permitted" || code === "plan_ready" || code === "type_not_permitted"
        || code === "quantity_exceeded" || code === "quantity_not_configured" || code === "order_limit_reached" ? 403
        : code === "not_shared" || code === "inventory_not_found" ? 404
          : code === "insufficient_access" || code === "invalid_token" ? 403
            : code === "outside_room" ? 400
              : 400;
    return NextResponse.json({ error: code }, { status });
  }

  const label = result.label ?? null;
  const clearedCapacity = guestSeatingCapacityForWrite({
    objectType: result.objectType,
    label,
    capacity: result.capacity,
  });
  if (
    result.objectId
    && clearedCapacity == null
    && result.capacity != null
    && isNonGuestSeatingFurnitureName(label)
  ) {
    try {
      const admin = createAdminClient();
      const { error: clearError } = await admin
        .from("floor_plan_objects")
        .update({ capacity: null })
        .eq("id", result.objectId);
      if (!clearError) {
        return NextResponse.json({ ...result, capacity: null });
      }
    } catch {
      // Fall through — response still reports null capacity for clients; next
      // placement of the same specialty item may re-inherit shape default until
      // clear succeeds (read-path heuristics still exclude invented seats).
    }
    return NextResponse.json({ ...result, capacity: null });
  }

  return NextResponse.json({ ...result, capacity: clearedCapacity ?? result.capacity ?? null });
}
