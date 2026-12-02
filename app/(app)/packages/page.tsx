import type { Metadata } from "next";

import Link from "next/link";

import { CollectionBackLink } from "@/components/library/collection-back-link";
import { SetupHubReturnLink } from "@/components/setup-hub/phase-b1/setup-hub-return-link";
import { LibraryHowItWorks } from "@/components/library/library-guidance";
import { PackageList } from "@/components/packages/package-list";
import { PageHeader } from "@/components/shell/module-placeholder";
import { Button } from "@/components/ui/button";
import { ensurePackageStartersForCurrentVenue } from "@/lib/packages/provision";
import { getPackagesWithItems } from "@/lib/packages/service";
import { PACKAGE_STARTER_MASTERS, type PackageStarterMasterKey } from "@/lib/packages/starters";
import { isSetupHubReturn, withSetupHubReturn } from "@/lib/setup-hub/phase-b1-routes";

export const metadata: Metadata = { title: "Packages & Pricing" };

export default async function PackagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  await ensurePackageStartersForCurrentVenue();
  const packages = await getPackagesWithItems();
  const presentKeys = new Set(
    packages.map((p) => p.sourceMasterKey).filter((k): k is string => Boolean(k)),
  );
  const missingStarterKeys = PACKAGE_STARTER_MASTERS
    .map((m) => m.key)
    .filter((k) => !presentKeys.has(k)) as PackageStarterMasterKey[];
  const newPackageHref = isSetupHubReturn(params.from)
    ? withSetupHubReturn("/packages/new", "booking-process")
    : "/packages/new";

  return (
    <div className="htc-hospitality-page space-y-4 sm:space-y-6">
      <SetupHubReturnLink href="/setup-hub/make-htc-yours/booking-process" label="Back to your booking process" />
      <CollectionBackLink href="/library" label="Library" />
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Packages & Pricing"
          description="Create the packages you sell to clients, set your prices and describe what's included."
          actions={
            <Button type="button" render={<Link href={newPackageHref} />}>
              + New package
            </Button>
          }
        />
      </div>
      <LibraryHowItWorks tone="calm">
        <p className="font-medium text-heading">Packages and Event Orders work together</p>
        <p className="mt-1">
          Your package describes what clients purchase when they book. Use Event Orders to organize
          their included choices and any optional extras as they plan their event.
        </p>
        <p className="mt-2">
          <Link href="/library/event-order-templates" className="font-medium text-primary underline-offset-2 hover:underline">
            View Event Order Templates
          </Link>
        </p>
      </LibraryHowItWorks>
      <PackageList initialPackages={packages} missingStarterKeys={missingStarterKeys} />
    </div>
  );
}
