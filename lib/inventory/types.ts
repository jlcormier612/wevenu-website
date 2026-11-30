/**
 * Inventory Foundation — a venue's reusable physical inventory, fully
 * decoupled from any booking (Requirement 7). See lib/inventory/repository.ts.
 */

// The venue's reusable display-shape vocabulary (Floor Plan Completion —
// Phase 2). An item's shape is copied onto a placed object at insert time
// (lib/floor-plans/types.ts's FloorPlanObject.displayShape) — the canvas
// renderer (components/floor-plan/floor-plan-shapes.tsx) looks the shape up
// in one small reusable library rather than hardcoding per object type.
export type InventoryShape =
  | "round" | "square" | "rectangular" | "oval" | "cocktail"
  | "dance_floor" | "stage" | "dj_booth" | "bar" | "buffet"
  | "arbor" | "arch" | "aisle"
  | "sofa" | "lounge"
  | "custom";

export type InventoryCategory = {
  id: string;
  venueId: string;
  name: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type InventoryItem = {
  id: string;
  venueId: string;
  categoryId: string | null;
  name: string;
  quantityAvailable: number;
  width: number | null;
  length: number | null;
  height: number | null;
  shape: InventoryShape | null;
  color: string | null;
  imageUrl: string | null;
  printableName: string | null;
  isArchived: boolean;
  availableForFloorPlans: boolean;
  /** Chairs: compared on floor plans with seats at tables plus chairs placed individually. */
  countsAsSeats?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type InventoryItemWithCategory = InventoryItem & {
  categoryName: string | null;
};

export type InventoryItemInput = {
  name: string;
  categoryId: string | null;
  quantityAvailable: number;
  width: number | null;
  length: number | null;
  height: number | null;
  shape: InventoryShape | null;
  color: string | null;
  printableName: string | null;
  availableForFloorPlans: boolean;
  countsAsSeats?: boolean;
};

/** Serializable occupancy window for live Inventory Usage peak recompute. */
export type InventoryUsageWindow = {
  setupKey: string;
  floorPlanId: string | null;
  date: string;
  startMin: number;
  endMin: number;
  windowComplete: boolean;
  used: number;
};

/** One inventory item's usage on an event's working layouts — reporting only, see Requirement 6. */
export type InventoryUsage = {
  itemId: string;
  name: string;
  quantityAvailable: number;
  /**
   * Peak concurrent demand across complementary working layouts after reuse
   * rules (venue sharing mode + activity windows). Not a raw sum when reuse
   * is proven. Alternatives excluded.
   */
  quantityUsed: number;
  /** Sum of placements on working layouts (before reuse). Omitted when equal to quantityUsed. */
  quantityPlacedTotal?: number;
  /** True when some setups lacked activity times so reuse was not assumed. */
  reuseUncertain?: boolean;
  /** Working-layout windows for client-side peak preview (no extra fetch). */
  complementaryWindows?: InventoryUsageWindow[];
  sharingMode?: "same_day" | "by_time";
  turnaroundMinutes?: number;
};

export type InventoryActionResult = { ok: true } | { ok: false; message?: string };
export type CreateInventoryItemResult = { ok: true; itemId: string } | { ok: false; message?: string };
export type CreateInventoryCategoryResult = { ok: true; categoryId: string } | { ok: false; message?: string };
