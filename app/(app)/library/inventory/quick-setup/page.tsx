import type { Metadata } from "next";

import { CollectionBackLink } from "@/components/library/collection-back-link";
import { QuickInventorySetup } from "@/components/inventory/quick-inventory-setup";
import { buildQuickSetupRows } from "@/lib/inventory/quick-setup";
import { ensureInventoryStartersForCurrentVenue } from "@/lib/inventory/provision";
import { getItemsForLibrary } from "@/lib/inventory/service";

export const metadata: Metadata = { title: "Quick inventory setup" };
export const dynamic = "force-dynamic";

export default async function QuickInventorySetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await ensureInventoryStartersForCurrentVenue();
  const params = await searchParams;
  const focus = typeof params.focus === "string" ? params.focus : null;
  const fromGuided = params.from === "setup-hub";
  const starterKeys =
    focus === "furniture"
      ? (["INV-CAT-tables", "INV-CAT-chairs", "INV-CAT-ceremony", "INV-CAT-reception"] as const)
      : focus === "linens"
        ? (["INV-CAT-linens", "INV-CAT-tabletop"] as const)
        : undefined;

  const items = await getItemsForLibrary();
  const rows = buildQuickSetupRows(items, starterKeys);

  return (
    <div className="htc-hospitality-page space-y-4 sm:space-y-6">
      {!fromGuided ? (
        <CollectionBackLink href="/library/inventory" label="Available Inventory" />
      ) : null}
      <QuickInventorySetup rows={rows} />
    </div>
  );
}
