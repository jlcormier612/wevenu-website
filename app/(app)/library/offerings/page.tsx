import type { Metadata } from "next";

import { OfferingsPageClient } from "@/components/offerings/offerings-page-client";
import { getItems } from "@/lib/inventory/service";
import { listOfferingChoiceGroups } from "@/lib/offerings/choice-groups-service";
import { ensureOfferingStartersForCurrentVenue } from "@/lib/offerings/provision";
import { listOfferingCategories, listOfferings } from "@/lib/offerings/service";
import { getCurrentVenue } from "@/lib/venue/service";

export const metadata: Metadata = { title: "Offerings Catalog" };

export default async function OfferingsLibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await ensureOfferingStartersForCurrentVenue();
  const venue = await getCurrentVenue();
  const params = await searchParams;
  const fromInventoryRaw = params.fromInventory;
  const seedFromInventoryId =
    typeof fromInventoryRaw === "string" && fromInventoryRaw.trim()
      ? fromInventoryRaw.trim()
      : null;
  const [offerings, categories, inventoryItems, choiceGroups] = await Promise.all([
    listOfferings(true),
    listOfferingCategories(),
    getItems(),
    listOfferingChoiceGroups(),
  ]);

  return (
    <OfferingsPageClient
      venueId={venue?.id ?? ""}
      initialOfferings={offerings}
      categories={categories}
      inventoryItems={inventoryItems}
      initialChoiceGroups={choiceGroups}
      seedFromInventoryId={seedFromInventoryId}
    />
  );
}
