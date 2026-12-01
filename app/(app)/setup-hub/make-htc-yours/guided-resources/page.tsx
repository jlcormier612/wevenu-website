import type { Metadata } from "next";
import { Suspense } from "react";

import { GuidedResourceSetupWizard } from "@/components/setup-hub/guided-resource-setup-wizard";
import { NavListBodyFallback } from "@/components/shell/nav-list-body-fallback";
import { MilestoneDetailShell } from "@/components/setup-hub/phase-a/milestone-detail-shell";
import { getTemplates as getEventOrderTemplates } from "@/lib/event-order-templates/service";
import { getTemplatesForLibrary } from "@/lib/floor-plan-templates/service";
import { getItemsForLibrary } from "@/lib/inventory/service";
import { listOfferings } from "@/lib/offerings/service";
import { getPackages } from "@/lib/packages/service";
import { EMPTY_GUIDED_RESOURCE_SETUP } from "@/lib/setup-hub/guided-resource-setup";
import { loadMilestone02Context } from "@/lib/setup-hub/phase-b1-load";
import { PHASE_B1_M02_ROUTES } from "@/lib/setup-hub/phase-b1-routes";

export const metadata: Metadata = { title: "Resource setup help — Setup" };
export const dynamic = "force-dynamic";

async function GuidedResourcesBody({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await loadMilestone02Context();
  if (!ctx) return null;

  const params = await searchParams;
  const viewRaw = typeof params.view === "string" ? params.view : null;
  const hasActivity = typeof params.activity === "string" && params.activity.length > 0;
  const shellPresentation =
    viewRaw === "done"
      ? {
          title: "You've finished your guided setup!",
          intro:
            "You can return to these resources anytime as your venue grows or your offerings change.",
        }
      : viewRaw === "deferred"
        ? {
            title: "Your progress is saved",
            intro: "You can come back anytime to finish the activities you've saved for later.",
          }
        : viewRaw === "plan" || (hasActivity && viewRaw !== "questions")
          ? {
              title: "Your setup plan",
              intro:
                "Here's what we'll help you prepare based on your answers. Work through these activities at your own pace.",
            }
          : {
              title: "Let's set up what you provide",
              intro:
                "We'll help you prepare what you offer your clients. Skip anything that doesn't apply to your venue.",
            };

  const [items, offerings, packages, floorPlans, eventOrderTemplates] = await Promise.all([
    getItemsForLibrary().catch(() => []),
    listOfferings(true).catch(() => []),
    getPackages().catch(() => []),
    getTemplatesForLibrary().catch(() => []),
    getEventOrderTemplates().catch(() => []),
  ]);

  const activeItems = items.filter((i) => !i.isArchived);
  const hasConfiguredInventoryQty = activeItems.some((i) => (i.quantityAvailable ?? 0) > 0);
  const hasConfiguredLinensQty = activeItems.some(
    (i) =>
      (i.quantityAvailable ?? 0) > 0 &&
      /linen|napkin|décor|decor|tabletop|table setting/i.test(
        `${i.name} ${i.categoryName ?? ""}`,
      ),
  );
  const activeFloorPlans = floorPlans.filter((t) => !t.isArchived);
  const activeEoTemplates = eventOrderTemplates.filter((t) => !t.isArchived);

  return (
    <div className="htc-hospitality-page">
      <MilestoneDetailShell
        number="02"
        eyebrow="OPTIONAL SETUP ASSISTANCE"
        title={shellPresentation.title}
        intro={shellPresentation.intro}
        backHref={PHASE_B1_M02_ROUTES.overview}
        backLabel="Back to Make HTC yours"
      >
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
          <GuidedResourceSetupWizard
            initial={ctx.hubState?.guidedResourceSetup ?? EMPTY_GUIDED_RESOURCE_SETUP}
            nextStepHints={{
              hasInventoryItems: activeItems.length > 0,
              hasConfiguredInventoryQty,
              hasConfiguredLinensQty,
              hasOfferings: offerings.some((o) => !o.isArchived),
              hasPackages: packages.length > 0,
              hasFloorPlanTemplates: activeFloorPlans.length > 0,
              hasEventOrderTemplates: activeEoTemplates.length > 0,
            }}
          />
        </Suspense>
      </MilestoneDetailShell>
    </div>
  );
}

export default function GuidedResourcesSetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <div className="htc-hospitality-page" data-testid="guided-resources-streaming-root">
      <Suspense
        fallback={
          <MilestoneDetailShell
            number="02"
            eyebrow="OPTIONAL SETUP ASSISTANCE"
            title="Let's set up what you provide"
            intro="We'll help you prepare what you offer your clients. Skip anything that doesn't apply to your venue."
            backHref={PHASE_B1_M02_ROUTES.overview}
            backLabel="Back to Make HTC yours"
          >
            <NavListBodyFallback label="Loading resource setup" />
          </MilestoneDetailShell>
        }
      >
        <GuidedResourcesBody searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
