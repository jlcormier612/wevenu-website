/**
 * Quick inventory builder — convenience UI over existing inventory starters.
 * Matches by normalized item name so already-provisioned examples are updated
 * rather than duplicated. Quantity 0 remains "untracked / not configured."
 */

import {
  INVENTORY_CATALOG_STARTER_CATEGORIES,
  type CatalogStarterItem,
} from "@/lib/inventory/starters";
import type { InventoryItemWithCategory } from "@/lib/inventory/types";

/** Minimal venue fields required to match starter rows. */
export type QuickSetupMatchItem = Pick<
  InventoryItemWithCategory,
  "id" | "name" | "quantityAvailable" | "isArchived"
>;

export type QuickSetupRow = {
  key: string;
  starterCategoryKey: string;
  categoryName: string;
  name: string;
  width: number | null;
  length: number | null;
  height: number | null;
  shape: CatalogStarterItem["shape"];
  availableForFloorPlans: boolean;
  /** Existing venue item id when a name match is found. */
  existingItemId: string | null;
  existingQuantity: number | null;
  existingIsArchived: boolean;
};

export function normalizeInventoryName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function buildQuickSetupRows(
  existingItems: QuickSetupMatchItem[],
  starterCategoryKeys?: readonly string[],
): QuickSetupRow[] {
  const byName = new Map<string, QuickSetupMatchItem>();
  for (const item of existingItems) {
    if (item.isArchived) continue;
    const key = normalizeInventoryName(item.name);
    if (!byName.has(key)) byName.set(key, item);
  }

  const allowed = starterCategoryKeys ? new Set(starterCategoryKeys) : null;
  const rows: QuickSetupRow[] = [];

  for (const cat of INVENTORY_CATALOG_STARTER_CATEGORIES) {
    if (allowed && !allowed.has(cat.key)) continue;
    for (const item of cat.items) {
      const match = byName.get(normalizeInventoryName(item.name));
      rows.push({
        key: `${cat.key}::${normalizeInventoryName(item.name)}`,
        starterCategoryKey: cat.key,
        categoryName: cat.name,
        name: item.name,
        width: item.width,
        length: item.length,
        height: item.height,
        shape: item.shape,
        availableForFloorPlans: item.availableForFloorPlans,
        existingItemId: match?.id ?? null,
        existingQuantity: match ? match.quantityAvailable : null,
        existingIsArchived: match?.isArchived ?? false,
      });
    }
  }

  return rows;
}

export type QuickSetupQuantityChange = {
  name: string;
  quantity: number | null;
};

/**
 * Parse submitted qty fields. Empty / blank = skip (do not write).
 * Explicit 0 is allowed and means untracked / zero stock — never silently rewrite meaning.
 */
export function parseQuickSetupQuantity(raw: string | undefined): number | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return null;
  return n;
}
