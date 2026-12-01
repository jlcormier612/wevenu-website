import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CollectionBackLink } from "@/components/library/collection-back-link";
import { QuickInventorySetup } from "@/components/inventory/quick-inventory-setup";
import { SetupHubReturnLink } from "@/components/setup-hub/phase-b1/setup-hub-return-link";
import { NavListBodyFallback } from "@/components/shell/nav-list-body-fallback";
import { PageHeader } from "@/components/shell/module-placeholder";
import { Button } from "@/components/ui/button";
import { buildQuickSetupRows } from "@/lib/inventory/quick-setup";
import { ensureInventoryStartersForCurrentVenue } from "@/lib/inventory/provision";
import { getItemsForQuickSetupMatch } from "@/lib/inventory/service";
import { GUIDED_SETUP_RETURN_LABEL } from "@/lib/setup-hub/guided-resource-setup";

export const metadata: Metadata = { title: "Quick inventory setup" };
export const dynamic = "force-dynamic";

async function QuickInventoryBodyIsland({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await ensureInventoryStartersForCurrentVenue();
  const params = await searchParams;
  const focus = typeof params.focus === "string" ? params.focus : null;
  const starterKeys =
    focus === "furniture"
      ? (["INV-CAT-tables", "INV-CAT-chairs", "INV-CAT-ceremony", "INV-CAT-reception"] as const)
      : focus === "linens"
        ? (["INV-CAT-linens", "INV-CAT-tabletop"] as const)
        : undefined;

  const items = await getItemsForQuickSetupMatch();
  const rows = buildQuickSetupRows(items, starterKeys);
  return <QuickInventorySetup rows={rows} embedInStreamingShell />;
}

export default function QuickInventorySetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <div
      className="htc-hospitality-page space-y-4 sm:space-y-6"
      data-testid="quick-inventory-streaming-root"
    >
      <SetupHubReturnLink
        href="/setup-hub/make-htc-yours/guided-resources?view=plan"
        label={GUIDED_SETUP_RETURN_LABEL}
      />
      <CollectionBackLink href="/library/inventory" label="Available Inventory" />
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Quick inventory setup"
          description="Enter the items you have available for events without adding them one at a time."
          actions={
            <Button variant="outline" render={<Link href="/library/inventory" />}>
              Open full inventory
            </Button>
          }
        />
      </div>
      <Suspense fallback={<NavListBodyFallback label="Loading quick inventory setup" />}>
        <QuickInventoryBodyIsland searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
