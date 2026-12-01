"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import * as repo from "@/lib/inventory/repository";
import {
  buildQuickSetupRows,
  parseQuickSetupQuantity,
} from "@/lib/inventory/quick-setup";
import { getCurrentVenue } from "@/lib/venue/service";

export type QuickSetupSaveResult =
  | { ok: true; updated: number; created: number; skipped: number }
  | { ok: false; message: string };

/**
 * Apply quantity entries for starter catalog rows.
 * Blank fields are skipped. Existing name matches are updated in place.
 * Does not archive unused examples.
 */
export async function saveQuickInventorySetupAction(input: {
  quantities: Record<string, string>;
  starterCategoryKeys?: string[];
}): Promise<QuickSetupSaveResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Session expired." };

  const existing = await repo.getItemsWithCategory(supabase, venue.id);
  const rows = buildQuickSetupRows(existing, input.starterCategoryKeys);
  const categories = await repo.getCategories(supabase, venue.id);
  const categoryIdByName = new Map(
    categories.map((c) => [c.name.trim().toLowerCase(), c.id]),
  );

  let updated = 0;
  let created = 0;
  let skipped = 0;

  for (const row of rows) {
    const qty = parseQuickSetupQuantity(input.quantities[row.key]);
    if (qty == null) {
      skipped += 1;
      continue;
    }

    if (row.existingItemId) {
      const current = existing.find((i) => i.id === row.existingItemId);
      if (!current) {
        skipped += 1;
        continue;
      }
      const previousQty =
        current.quantityAvailable != null && current.quantityAvailable > 0
          ? current.quantityAvailable
          : null;
      if (previousQty === qty) {
        skipped += 1;
        continue;
      }
      await repo.updateItem(supabase, venue.id, row.existingItemId, {
        name: current.name,
        categoryId: current.categoryId,
        quantityAvailable: qty,
        width: current.width,
        length: current.length,
        height: current.height,
        shape: current.shape,
        color: current.color,
        printableName: current.printableName,
        availableForFloorPlans: current.availableForFloorPlans,
        countsAsSeats: current.countsAsSeats,
      });
      updated += 1;
      continue;
    }

    let categoryId = categoryIdByName.get(row.categoryName.trim().toLowerCase()) ?? null;
    if (!categoryId) {
      categoryId = await repo.insertCategory(supabase, venue.id, row.categoryName);
      categoryIdByName.set(row.categoryName.trim().toLowerCase(), categoryId);
    }

    await repo.insertItem(supabase, venue.id, {
      name: row.name,
      categoryId,
      quantityAvailable: qty,
      width: row.width,
      length: row.length,
      height: row.height,
      shape: row.shape,
      color: null,
      printableName: null,
      availableForFloorPlans: row.availableForFloorPlans,
      countsAsSeats: false,
    });
    created += 1;
  }

  revalidatePath("/library/inventory");
  revalidatePath("/library/inventory/quick-setup");
  return { ok: true, updated, created, skipped };
}
