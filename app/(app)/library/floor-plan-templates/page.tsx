import type { Metadata } from "next";

import { CollectionBackLink } from "@/components/library/collection-back-link";
import { GuidedDestinationPanel } from "@/components/setup-hub/guided-destination-panel";
import { SetupHubReturnLink } from "@/components/setup-hub/phase-b1/setup-hub-return-link";
import { LibraryDependencyNote } from "@/components/library/library-guidance";
import { GUIDED_SETUP_RETURN_LABEL } from "@/lib/setup-hub/guided-resource-setup";
import { PageHeader } from "@/components/shell/module-placeholder";
import { FloorPlanTemplateStarterPicker } from "@/components/floor-plan-templates/floor-plan-template-starter-picker";
import { FloorPlanTemplatesSection } from "@/components/floor-plan-templates/floor-plan-templates-section";
import { getSpaces } from "@/lib/availability/service";
import { getEvents } from "@/lib/events/service";
import {
  canDeleteFloorPlanRows,
  canEditFloorPlans,
} from "@/lib/floor-plans/authorize";
import { ensureFloorPlanStartersForCurrentVenue } from "@/lib/floor-plan-templates/provision";
import { getTemplatesForLibrary } from "@/lib/floor-plan-templates/service";
import { getInquiryFormSettings } from "@/lib/inquiry-form/service";
import { getCurrentUserRole, getCurrentVenue } from "@/lib/venue/service";

export const metadata: Metadata = { title: "Floor Plan Templates" };

export default async function FloorPlanTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await ensureFloorPlanStartersForCurrentVenue();
  const params = await searchParams;
  const fromGuided = params.from === "setup-hub";
  const [templates, spaces, venue, events, role, inquirySettings] = await Promise.all([
    getTemplatesForLibrary(),
    getSpaces(),
    getCurrentVenue(),
    getEvents(),
    getCurrentUserRole(),
    getInquiryFormSettings(),
  ]);
  const acceptedEventTypes = inquirySettings?.acceptedEventTypes ?? [];
  const canEdit = canEditFloorPlans(role);
  const activeTemplates = templates.filter((t) => !t.isArchived);

  return (
    <div className="htc-hospitality-page space-y-4 sm:space-y-6">
      <SetupHubReturnLink
        href="/setup-hub/make-htc-yours/guided-resources?view=plan"
        label={GUIDED_SETUP_RETURN_LABEL}
      />
      {!fromGuided ? <CollectionBackLink href="/library" label="Templates" /> : null}
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Floor Plan Templates"
          description="Create reusable room layouts using the spaces and furniture you've already set up. Customize the layout for each event when needed."
          actions={
            canEdit ? (
              <FloorPlanTemplateStarterPicker
                existingTemplates={activeTemplates}
                spaces={spaces}
                venueId={venue?.id ?? ""}
                acceptedEventTypes={acceptedEventTypes}
              />
            ) : undefined
          }
        />
      </div>
      <GuidedDestinationPanel activityId="floor_plans" />
      <LibraryDependencyNote
        tone="calm"
        detail={
          <>
            Create reusable room layouts using the spaces and furniture you&apos;ve already set up.
            Customize the layout for each event when needed. Applying a template on an event does not
            send anything to clients.
          </>
        }
        action={{ href: "/library/inventory", label: "Available Inventory" }}
        secondaryActions={[
          { href: "/settings/availability", label: "Manage Spaces" },
        ]}
      >
        How Floor Plan Templates work
      </LibraryDependencyNote>
      <FloorPlanTemplatesSection
        initialTemplates={templates}
        spaces={spaces}
        venueId={venue?.id ?? ""}
        events={events.map((e) => ({ id: e.id, name: e.name, eventDate: e.eventDate }))}
        acceptedEventTypes={acceptedEventTypes}
        canEdit={canEdit}
        canDelete={canDeleteFloorPlanRows(role)}
        headerCreate={false}
      />
    </div>
  );
}
