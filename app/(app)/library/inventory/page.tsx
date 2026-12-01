import type { Metadata } from "next";
import Link from "next/link";

import { CollectionBackLink } from "@/components/library/collection-back-link";
import { SetupHubReturnLink } from "@/components/setup-hub/phase-b1/setup-hub-return-link";
import { GuidedDestinationPanel } from "@/components/setup-hub/guided-destination-panel";
import { LibraryDependencyNote } from "@/components/library/library-guidance";
import { PageHeader } from "@/components/shell/module-placeholder";
import { Button } from "@/components/ui/button";
import { InventoryLibrarySection } from "@/components/inventory/inventory-library-section";
import { StockSharingSetting } from "@/components/inventory/stock-sharing-setting";
import { ensureInventoryStartersForCurrentVenue } from "@/lib/inventory/provision";
import { getStockSharingForCurrentVenue } from "@/lib/inventory/reservations-service";
import { getItemsForLibrary } from "@/lib/inventory/service";
import { GUIDED_SETUP_RETURN_LABEL } from "@/lib/setup-hub/guided-resource-setup";

export const metadata: Metadata = { title: "Inventory" };

export default async function InventoryLibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await ensureInventoryStartersForCurrentVenue();
  const params = await searchParams;
  const fromGuided = params.from === "setup-hub";
  const [items, stockSharing] = await Promise.all([getItemsForLibrary(), getStockSharingForCurrentVenue()]);
  return (
    <div className="htc-hospitality-page space-y-4 sm:space-y-6">
      <SetupHubReturnLink
        href="/setup-hub/make-htc-yours/guided-resources?view=plan"
        label={GUIDED_SETUP_RETURN_LABEL}
      />
      {!fromGuided ? <CollectionBackLink href="/library" label="Library" /> : null}
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Available Inventory"
          description="Manage the furniture, equipment and other physical items you have available for events."
          actions={
            <div className="flex flex-wrap gap-2">
              <Button render={<Link href="/library/inventory/new" />}>
                + Add item
              </Button>
              <Button variant="outline" render={<Link href="/library/inventory/quick-setup" />}>
                Quick setup
              </Button>
              <Button variant="outline" render={<Link href="/setup-hub/bring-your-business?stage=planning&kind=inventory" />}>
                Import Inventory
              </Button>
            </div>
          }
        />
      </div>
      <GuidedDestinationPanel />
      <LibraryDependencyNote
        tone="calm"
        detail="Enter the total quantity you have available for events. HTC uses these quantities to help you plan and identify possible shortages. To let clients choose an item, create a linked offering. Items with no quantity set are not tracked for stock availability."
        action={{ href: "/library/inventory-templates", label: "Saved starting lists" }}
        secondaryActions={[
          { href: "/library/floor-plan-templates", label: "Floor Plan Templates" },
          { href: "/library/offerings", label: "Offerings Catalog" },
        ]}
      >
        How inventory works
      </LibraryDependencyNote>
      <div id="stock-sharing">
        <StockSharingSetting initial={stockSharing} />
      </div>
      <InventoryLibrarySection initialItems={items} />
    </div>
  );
}
