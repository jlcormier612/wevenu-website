/**
 * Specialty / service furniture heuristics.
 *
 * Inventory shape→table_meta maps rectangular cake/gift/etc. to table_rect with
 * default_capacity 8. That invents guest seating for non-guest surfaces.
 * Until catalog RPC returns intentional seating flags per item, use names/types
 * to avoid showing, counting, or persisting invented seats — without wiping venue
 * guest-table capacities (banquet, round, head, sweetheart).
 */

const NON_GUEST_SEATING_NAME =
  /\b(cake|gift|card|dessert|signing|registration|welcome|buffet|dj|band|arbor|aisle|podium|linen)\b/i;

const NON_GUEST_OBJECT_TYPES = new Set([
  "cake_table",
  "gift_table",
  "bar",
  "stage",
  "dance_floor",
  "text_label",
  "other",
]);

export function isNonGuestSeatingFurnitureName(name: string | null | undefined): boolean {
  if (!name?.trim()) return false;
  return NON_GUEST_SEATING_NAME.test(name);
}

export function objectProvidesGuestSeating(input: {
  objectType?: string | null;
  label?: string | null;
  capacity?: number | null;
  /** Inventory printable/name when the canvas label is a placement ID (T1). */
  inventoryName?: string | null;
}): boolean {
  const t = (input.objectType ?? "").toLowerCase();
  if (NON_GUEST_OBJECT_TYPES.has(t)) return false;
  if (isNonGuestSeatingFurnitureName(input.label)) return false;
  if (isNonGuestSeatingFurnitureName(input.inventoryName)) return false;
  if (/cocktail/i.test(input.label ?? "") || /cocktail/i.test(input.inventoryName ?? "")) {
    return false;
  }
  return true;
}

/**
 * Capacity that should be written / shown as guest seating.
 * Returns null for specialty surfaces so shape-meta defaults are not persisted
 * or counted — without changing banquet/round/intentionally configured seating.
 */
export function guestSeatingCapacityForWrite(input: {
  objectType?: string | null;
  label?: string | null;
  inventoryName?: string | null;
  capacity?: number | null;
}): number | null {
  if (input.capacity == null || !Number.isFinite(Number(input.capacity)) || Number(input.capacity) <= 0) {
    return null;
  }
  if (!objectProvidesGuestSeating(input)) return null;
  return Math.floor(Number(input.capacity));
}

export function effectiveGuestSeatingCapacity(input: {
  objectType?: string | null;
  label?: string | null;
  inventoryName?: string | null;
  capacity?: number | null;
}): number | null {
  return guestSeatingCapacityForWrite(input);
}

export function catalogItemShowsSeatingCapacity(input: {
  name?: string | null;
  objectType?: string | null;
  capacity?: number | null;
  displayShape?: string | null;
}): boolean {
  if (input.capacity == null || !Number.isFinite(Number(input.capacity)) || Number(input.capacity) <= 0) {
    return false;
  }
  const t = (input.objectType ?? "").toLowerCase();
  if (NON_GUEST_OBJECT_TYPES.has(t)) return false;
  if (isNonGuestSeatingFurnitureName(input.name)) return false;
  if ((input.displayShape ?? "").toLowerCase() === "cocktail") return false;
  if (/cocktail/i.test(input.name ?? "")) return false;
  return true;
}
