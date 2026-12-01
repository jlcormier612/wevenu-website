"use client";

/**
 * Offerings catalog page shell — PageHeader owns green + New Offering;
 * Available Inventory stays a guidance/dependency link, not a header CTA.
 */

import * as React from "react";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { CollectionBackLink } from "@/components/library/collection-back-link";
import { LibraryDependencyNote } from "@/components/library/library-guidance";
import { OfferingsLibrarySection } from "@/components/offerings/offerings-library-section";
import { GuidedDestinationPanel } from "@/components/setup-hub/guided-destination-panel";
import { SetupHubReturnLink } from "@/components/setup-hub/phase-b1/setup-hub-return-link";
import { PageHeader } from "@/components/shell/module-placeholder";
import { Button } from "@/components/ui/button";
import { GUIDED_SETUP_RETURN_LABEL } from "@/lib/setup-hub/guided-resource-setup";
import type { OfferingChoiceGroup } from "@/lib/offerings/choice-groups";
import type { InventoryItem } from "@/lib/inventory/types";
import type { OfferingCategory, OfferingWithCategory } from "@/lib/offerings/types";

function GuidedAwareLibraryBack() {
  return (
    <Suspense fallback={<CollectionBackLink href="/library" label="Library" />}>
      <GuidedAwareLibraryBackInner />
    </Suspense>
  );
}

function GuidedAwareLibraryBackInner() {
  const params = useSearchParams();
  if (params.get("from") === "setup-hub") return null;
  return <CollectionBackLink href="/library" label="Library" />;
}

export function OfferingsPageClient({
  venueId,
  initialOfferings,
  categories,
  inventoryItems,
  initialChoiceGroups = [],
  seedFromInventoryId = null,
  /** When true, page chrome (return link / heading) is owned by the streaming server shell. */
  embedInStreamingShell = false,
}: {
  venueId: string;
  initialOfferings: OfferingWithCategory[];
  categories: OfferingCategory[];
  inventoryItems: InventoryItem[];
  initialChoiceGroups?: OfferingChoiceGroup[];
  seedFromInventoryId?: string | null;
  embedInStreamingShell?: boolean;
}) {
  const sectionRef = React.useRef<{ openCreate: (opts?: { inventoryItemId?: string }) => void } | null>(null);

  const body = (
    <>
      <GuidedDestinationPanel />
      <LibraryDependencyNote
        tone="calm"
        detail="Add individual options or group related choices together, such as dinner selections or linen colors. Use these offerings when preparing Event Orders for your clients. Link physical items to your inventory so HTC uses the same stock count. Editing the catalog does not send anything to clients."
        action={{ href: "/library/event-order-templates", label: "Event Order Templates" }}
        secondaryActions={[
          { href: "/library/inventory", label: "Available Inventory" },
        ]}
      >
        How offerings work
      </LibraryDependencyNote>
      <OfferingsLibrarySection
        ref={sectionRef}
        venueId={venueId}
        initialOfferings={initialOfferings}
        categories={categories}
        inventoryItems={inventoryItems}
        initialChoiceGroups={initialChoiceGroups}
        headerCreate={embedInStreamingShell}
        seedFromInventoryId={seedFromInventoryId}
      />
    </>
  );

  if (embedInStreamingShell) {
    return <div className="space-y-4 sm:space-y-6">{body}</div>;
  }

  return (
    <div className="htc-hospitality-page space-y-4 sm:space-y-6">
      <SetupHubReturnLink
        href="/setup-hub/make-htc-yours/guided-resources?view=plan"
        label={GUIDED_SETUP_RETURN_LABEL}
      />
      <GuidedAwareLibraryBack />
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Offerings Catalog"
          description="Prepare the options, services and extras your clients can choose as they plan their event."
          actions={
            <Button
              type="button"
              data-testid="offerings-new"
              onClick={() => {
                const open = () => sectionRef.current?.openCreate();
                open();
                // Sheet mounts via client ref — retry once if first paint raced the click.
                if (!sectionRef.current) requestAnimationFrame(open);
              }}
            >
              + Add offering
            </Button>
          }
        />
      </div>
      {body}
    </div>
  );
}
