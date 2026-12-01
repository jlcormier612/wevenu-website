import type { Metadata } from "next";
import { Suspense } from "react";

import { CollectionBackLink } from "@/components/library/collection-back-link";
import { OfferingsPageClient } from "@/components/offerings/offerings-page-client";
import { SetupHubReturnLink } from "@/components/setup-hub/phase-b1/setup-hub-return-link";
import { NavListBodyFallback } from "@/components/shell/nav-list-body-fallback";
import { PageHeader } from "@/components/shell/module-placeholder";
import { getItems } from "@/lib/inventory/service";
import { listOfferingChoiceGroups } from "@/lib/offerings/choice-groups-service";
import { ensureOfferingStartersForCurrentVenue } from "@/lib/offerings/provision";
import { listOfferingCategories, listOfferings } from "@/lib/offerings/service";
import { GUIDED_SETUP_RETURN_LABEL } from "@/lib/setup-hub/guided-resource-setup";
import { getCurrentVenue } from "@/lib/venue/service";

export const metadata: Metadata = { title: "Offerings Catalog" };

async function OfferingsBodyIsland({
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
      embedInStreamingShell
    />
  );
}

export default function OfferingsLibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <div
      className="htc-hospitality-page space-y-4 sm:space-y-6"
      data-testid="offerings-streaming-root"
    >
      <SetupHubReturnLink
        href="/setup-hub/make-htc-yours/guided-resources?view=plan"
        label={GUIDED_SETUP_RETURN_LABEL}
      />
      <CollectionBackLink href="/library" label="Library" />
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Offerings Catalog"
          description="Prepare the options, services and extras your clients can choose as they plan their event."
        />
      </div>
      <Suspense fallback={<NavListBodyFallback label="Loading offerings" />}>
        <OfferingsBodyIsland searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
