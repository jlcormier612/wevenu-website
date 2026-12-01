import type { Metadata } from "next";
import { Suspense } from "react";

import {
  EventOrderTemplateList,
  NewEventOrderTemplateButton,
} from "@/components/event-order-templates/event-order-template-list";
import { CollectionBackLink } from "@/components/library/collection-back-link";
import { GuidedDestinationPanel } from "@/components/setup-hub/guided-destination-panel";
import { SetupHubReturnLink } from "@/components/setup-hub/phase-b1/setup-hub-return-link";
import { LibraryDependencyNote } from "@/components/library/library-guidance";
import { PageHeader } from "@/components/shell/module-placeholder";
import { NavListBodyFallback } from "@/components/shell/nav-list-body-fallback";
import { ensureEventOrderStartersForCurrentVenue } from "@/lib/event-order-templates/provision";
import { getTemplates } from "@/lib/event-order-templates/service";
import { EVENT_ORDER_STARTER_MASTERS } from "@/lib/event-order-templates/starters";
import { getTemplateApplyClientGroups } from "@/lib/library/template-apply-targets-service";
import { GUIDED_SETUP_RETURN_LABEL } from "@/lib/setup-hub/guided-resource-setup";

export const metadata: Metadata = { title: "Event Order Templates" };

async function EventOrderTemplatesBodyIsland() {
  await ensureEventOrderStartersForCurrentVenue();
  const [templates, clientGroups] = await Promise.all([
    getTemplates(true),
    getTemplateApplyClientGroups(),
  ]);
  const presentKeys = new Set(templates.map((t) => t.sourceMasterKey).filter(Boolean));
  const missingStarterKeys = EVENT_ORDER_STARTER_MASTERS
    .filter((m) => !presentKeys.has(m.key))
    .map((m) => m.key);

  return (
    <>
      <GuidedDestinationPanel activityId="event_order_templates" />
      <div data-testid="eo-templates-landing-example">
        <LibraryDependencyNote
          tone="calm"
          detail={
            <>
              Build a starting point for the events you host. Add included items and optional extras
              from your Offerings Catalog, then customize the Event Order for each booking before
              sharing it with clients. Included items should not be charged again. Additional items
              can carry their own prices.
            </>
          }
          action={{ href: "/library/offerings", label: "Open Offerings Catalog" }}
        >
          How Event Order Templates work
        </LibraryDependencyNote>
      </div>
      <EventOrderTemplateList
        templates={templates}
        missingStarterKeys={missingStarterKeys}
        clientGroups={clientGroups}
        headerCreate={false}
      />
    </>
  );
}

export default function EventOrderTemplatesPage() {
  return (
    <div
      className="htc-hospitality-page space-y-4 sm:space-y-6"
      data-testid="eo-templates-streaming-root"
    >
      <SetupHubReturnLink
        href="/setup-hub/make-htc-yours/guided-resources?view=plan"
        label={GUIDED_SETUP_RETURN_LABEL}
      />
      <CollectionBackLink href="/library" label="Library" />
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Event Order Templates"
          description="Prepare reusable lists of what's included in an event and the additional choices clients can make."
          actions={<NewEventOrderTemplateButton />}
        />
      </div>
      <Suspense fallback={<NavListBodyFallback label="Loading event order templates" />}>
        <EventOrderTemplatesBodyIsland />
      </Suspense>
    </div>
  );
}
