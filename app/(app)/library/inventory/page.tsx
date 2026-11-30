import type { Metadata } from "next";
import Link from "next/link";

import { CollectionBackLink } from "@/components/library/collection-back-link";
import { SetupHubReturnLink } from "@/components/setup-hub/phase-b1/setup-hub-return-link";
import { LibraryDependencyNote } from "@/components/library/library-guidance";
import { PageHeader } from "@/components/shell/module-placeholder";
import { Button } from "@/components/ui/button";
import { InventoryLibrarySection } from "@/components/inventory/inventory-library-section";
import { StockSharingSetting } from "@/components/inventory/stock-sharing-setting";
import { ensureInventoryStartersForCurrentVenue } from "@/lib/inventory/provision";
import { getStockSharingForCurrentVenue } from "@/lib/inventory/reservations-service";
import { getItemsForLibrary } from "@/lib/inventory/service";

export const metadata: Metadata = { title: "Inventory" };

export default async function InventoryLibraryPage() {
  await ensureInventoryStartersForCurrentVenue();
  const [items, stockSharing] = await Promise.all([getItemsForLibrary(), getStockSharingForCurrentVenue()]);
  return (
    <div className="htc-hospitality-page space-y-4 sm:space-y-6">
      <SetupHubReturnLink href="/setup-hub/make-htc-yours/operational-resources" label="Back to your planning tools" />
      <CollectionBackLink href="/library" label="Library" />
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Available Inventory"
          description="Physical items your venue owns or can provide. Editing here does not share with clients or create an Event Order."
          actions={
            <div className="flex flex-wrap gap-2">
              <Button render={<Link href="/library/inventory/new" />}>
                + Add item
              </Button>
              <Button variant="outline" render={<Link href="/setup-hub/bring-your-business?stage=planning&kind=inventory" />}>
                Import Inventory
              </Button>
            </div>
          }
        />
      </div>
      <LibraryDependencyNote
        tone="calm"
        detail="This is the physical stock your venue owns or provides. Mark items available for floor plans so couples can place them. Saved starting lists and Items for this event pull from here. Event Orders and invoices stay separate — editing inventory never sends anything to a client. Choose when two events may share the same stock in the card below."
        action={{ href: "/library/inventory-templates", label: "Saved starting lists" }}
        secondaryActions={[
          { href: "/library/floor-plan-templates", label: "Open Floor Plan Templates" },
        ]}
      >
        How Available Inventory works
      </LibraryDependencyNote>
      <div id="stock-sharing">
        <StockSharingSetting initial={stockSharing} />
      </div>
      <InventoryLibrarySection initialItems={items} />
    </div>
  );
}
