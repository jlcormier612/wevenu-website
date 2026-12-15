import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { OnboardingWorkspaceHeader } from "@/components/hq/onboarding-workspace-header";
import { SupportSection } from "@/components/hq/venue-detail/support-section";
import { OnboardingSendUpdate } from "@/components/hq/onboarding-send-update";
import { WhiteGloveOperatorPanel } from "@/components/hq/white-glove-operator-panel";
import { requireAdminUser } from "@/lib/hq/crm-service";
import { getVenueHqDetail } from "@/lib/hq/venue-detail-service";
import { getOnboardingEngagementWithName, ensureOnboardingEngagement } from "@/lib/hq/onboarding-service";
import { getWhiteGloveOperatorView } from "@/lib/onboarding/white-glove-operator";

export const metadata: Metadata = { title: "Onboarding — Hello to Cheers HQ" };

type Props = { params: Promise<{ venueId: string }> };

/**
 * White Glove operator dossier — intake, materials, Setup Hub readout,
 * jump into the real venue workspace, support/comms, and handoff.
 * Import / Migration Center live in the venue workspace (same path the
 * customer would use), not as a second copy on this screen.
 */
export default async function OnboardingWorkspacePage({ params }: Props) {
  const { venueId } = await params;

  const actor = await requireAdminUser();
  if (!actor) redirect("/login");

  const [detail, { engagement, assignedName }, operatorView] = await Promise.all([
    getVenueHqDetail(venueId),
    getOnboardingEngagementWithName(venueId),
    getWhiteGloveOperatorView(venueId),
  ]);
  if (!detail) notFound();

  const resolvedEngagement = engagement ?? (await ensureOnboardingEngagement(venueId));

  return (
    <div className="space-y-6">
      <OnboardingWorkspaceHeader
        venueId={venueId}
        venueName={detail.venue.name}
        engagement={resolvedEngagement}
        assignedName={assignedName}
        currentAdminId={actor.userId}
        currentAdminName={actor.name}
      />

      <WhiteGloveOperatorPanel
        venueId={venueId}
        venueName={detail.venue.name}
        whiteGloveStatus={operatorView.whiteGloveStatus}
        accessEmailSentAt={operatorView.accessEmailSentAt}
        enrollmentStatus={operatorView.enrollmentStatus}
        stages={operatorView.stages}
        materials={operatorView.materials}
        intakeSummary={operatorView.intakeSummary}
        validationIssues={operatorView.validationIssues}
      />

      <SupportSection
        venueId={venueId}
        notes={detail.notes}
        tasks={detail.tasks}
        crmState={detail.crmState}
        engagementId={resolvedEngagement?.id ?? null}
      />

      <OnboardingSendUpdate venueId={venueId} venueEmail={detail.venue.email} />
    </div>
  );
}
