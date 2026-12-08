import Link from "next/link";
import { redirect } from "next/navigation";

import { LuvMark } from "@/components/luv/luv-mark";
import { LuvRelationshipAdvisor } from "@/components/luv/luv-relationship-advisor";
import { LegalComplianceCard } from "@/components/relationships/legal-compliance-card";
import { LifecycleActions } from "@/components/relationships/lifecycle-actions";
import { PortalAccessControls } from "@/components/relationships/portal-access-controls";
import { ProductSyncPanel } from "@/components/relationships/product-sync-panel";
import { SalesOffersSummary } from "@/components/relationships/sales-offers-summary";
import { StandardDiscountEligibilityPanel } from "@/components/relationships/standard-discount-eligibility-panel";
import { resolveRelationshipStandardDiscount } from "@shared/relationships";
import {
  RelationshipDetails,
  RelationshipSnapshot,
  RelationshipTimeline,
  SecondaryLists,
  CustomerSuccessPanels,
  resolveSnapshotMode,
  type SnapshotPreferredView,
} from "@/components/relationships/relationship-workspace";
import {
  fetchLegalComplianceViaProduct,
  legalHistoryHrefForRelationship,
} from "@/lib/legal/product-legal";
import { RelationshipRetentionActions } from "@/components/relationships/relationship-retention-actions";
import { StatusMoveControl } from "@/components/relationships/status-move-control";
import { SupportResolveControl } from "@/components/relationships/support-resolve-control";
import { ResolvedSupportHistory } from "@/components/relationships/resolved-support-history";
import { Panel, StatusPill } from "@/components/shared/ui";
import { LogWalkthroughForm } from "@/components/walkthroughs/log-walkthrough-form";
import {
  EnrollSequenceButton,
  SequenceEnrollmentControls,
} from "@/components/sequences/sequence-controls";
import {
  EnrollWorkflowButton,
  WorkflowRunControls,
} from "@/components/workflows/workflow-controls";
import {
  getCommunications,
  getDocuments,
  getInvoices,
  getOnboardingMilestones,
  getRelationship,
  getSubscriptions,
  getTasks,
  getTeamMembers,
  getTimelineForRelationship,
} from "@/lib/data/store";
import { loadLuvRelationshipAdvisor } from "@/lib/luv/load";
import { isInCustomerSuccessView } from "@/lib/sales-cs";
import { tickWorkflows } from "@/lib/program3/engine";
import { tickSequences } from "@/lib/program3/sequence-engine";
import {
  appendRelationshipPatch,
  ensureProgram3Data,
  getSequenceEnrollmentsSync,
  getSequencesSync,
  getWorkflowRunsSync,
  getWorkflowsSync,
} from "@/lib/program3/store";
import { actorCan, getActingMember } from "@/lib/program4/session";
import { ensureProgram4Data } from "@/lib/program4/store";
import { ensureWhiteGloveChecklistsInWorkspace } from "@/lib/white-glove/ensure-checklist";
import { formatDateTime } from "@/lib/utils";
import {
  clearRelationshipAutoArrival,
  hasLiveRelationshipsSync,
  isArchivedRelationship,
  productConfigureWorkspaceUrl,
  refreshRelationshipHealth,
  tickRenewalStageForRelationship,
} from "@shared/relationships";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const relationship = getRelationship(id);
  return {
    title: relationship ? relationship.venue.name : "Relationship",
  };
}

export default async function RelationshipDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string; panel?: string; item?: string }>;
}) {
  const { id } = await params;
  const { from, panel, item } = await searchParams;
  const preferredView: SnapshotPreferredView | undefined =
    from === "sales" || from === "customer-success" ? from : undefined;
  const focusSupport = panel === "support" || Boolean(item?.trim());
  const focusItemId = item?.trim() || null;
  await ensureProgram4Data();
  await ensureProgram3Data();
  await ensureWhiteGloveChecklistsInWorkspace();
  await tickWorkflows(getRelationship);
  await tickSequences(getRelationship);
  await refreshRelationshipHealth(id).catch(() => null);
  if (hasLiveRelationshipsSync()) {
    await tickRenewalStageForRelationship(id).catch(() => null);
  }

  // Opening from Sales / CS acknowledges any auto-arrival highlight on this record.
  if (preferredView) {
    if (hasLiveRelationshipsSync()) {
      await clearRelationshipAutoArrival(id).catch(() => null);
    }
    await appendRelationshipPatch({
      relationshipId: id,
      lastAutoArrival: null,
      updatedAt: new Date().toISOString(),
    }).catch(() => null);
  }

  const relationship = getRelationship(id);
  if (!relationship) {
    const fromSales = from === "sales";
    return (
      <div className="mx-auto max-w-2xl space-y-4 py-10">
        <Panel title="Relationship not available">
          <h2 className="font-heading text-xl text-[var(--htc-forest)]">
            This Sales relationship is no longer available
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--htc-muted)]">
            The record may have been removed after a prior review, or this link
            may be out of date. Custom offers cannot be opened against a missing
            relationship.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              href={fromSales ? "/sales" : "/business"}
              className="ws-btn ws-btn-primary"
            >
              {fromSales ? "Back to Sales" : "Back to Business"}
            </Link>
            {!fromSales ? (
              <Link href="/sales" className="ws-btn">
                Open Sales
              </Link>
            ) : null}
          </div>
        </Panel>
      </div>
    );
  }

  const actor = await getActingMember();
  if (!actor) {
    redirect("/login");
  }
  const { insights, drafts, actorFirstName } = loadLuvRelationshipAdvisor(
    relationship,
    actor,
  );
  const canVerifyWelcomeBack = await actorCan("manage_welcome_back");
  const canProvisionProduct = await actorCan("manage_product_sync");
  const canManageWalkthroughs = await actorCan("manage_walkthroughs");
  const canEditRelationships = await actorCan("edit_relationships");
  const canManageOnboarding = await actorCan("manage_onboarding");
  const canViewFinance = await actorCan("view_finance");
  const canManageCommunications = await actorCan("manage_communications");
  const canResolveSupport = canEditRelationships || canManageCommunications;
  const canOwnerTools = canEditRelationships || canManageCommunications;
  const canViewCustomerPortals = await actorCan("view_customer_portals");
  const canAssistCustomerAccounts = await actorCan("assist_customer_accounts");
  const canConfigureWhiteGlove = await actorCan("configure_white_glove");
  const customerHandoffAt = (
    relationship.meta as { customerHandoffAt?: string } | undefined
  )?.customerHandoffAt;
  const showWelcomeBackActions =
    canVerifyWelcomeBack &&
    relationship.welcomeBackRequested &&
    relationship.welcomeBackVerified === "pending";
  const openFeedbackItems = (relationship.openFeedbackItems ?? []).filter(
    (i) => i.status === "open",
  );
  const feedbackItemsForUi = (relationship.openFeedbackItems ?? []).map((i) => ({
    id: i.id,
    type: i.type,
    subject: i.subject,
    body: i.body,
    createdAt: i.createdAt,
    status: i.status,
    resolvedAt: i.resolvedAt,
  }));
  const showSupportPanel =
    (relationship.supportOpenCount || 0) > 0 || openFeedbackItems.length > 0;
  const hasResolvedFeedback = feedbackItemsForUi.some(
    (i) => i.status === "resolved",
  );

  const timeline = getTimelineForRelationship(id);
  const tasks = getTasks({ relationshipId: id });
  const communications = getCommunications({ relationshipId: id });
  const documents = getDocuments(id);
  const invoices = getInvoices(id);
  const subscriptions = getSubscriptions(id);
  const milestones = getOnboardingMilestones(id);
  // RW records are venue entities today; entityType prepares couple/vendor subjects.
  const legalCompliance = await fetchLegalComplianceViaProduct({
    relationshipId: id,
    email: relationship.owner.email,
  });
  const legalHistoryHref = legalHistoryHrefForRelationship({
    relationshipId: id,
    email: relationship.owner.email,
  });
  const workflows = getWorkflowsSync();
  const runs = getWorkflowRunsSync({ relationshipId: id });
  const sequences = getSequencesSync();
  const sequenceEnrollments = getSequenceEnrollmentsSync({ relationshipId: id });
  const teamOptions = getTeamMembers().map((m) => ({ id: m.id, name: m.name }));
  const pipelineBucket = isInCustomerSuccessView(relationship)
    ? ("customers" as const)
    : ("prospects" as const);
  const archived = isArchivedRelationship(relationship);
  const backHref = archived
    ? "/sales?archived=1"
    : isInCustomerSuccessView(relationship)
      ? "/customer-success"
      : "/sales";
  const backLabel = archived
    ? "← Archived"
    : isInCustomerSuccessView(relationship)
      ? "← Customer Success"
      : "← Sales";
  /** Same hard switch as snapshot: subscribed wins; Sales / !subscribed hides customer-only controls. */
  const showCustomerActions =
    resolveSnapshotMode(relationship, preferredView) === "cs";
  const standardDiscount = resolveRelationshipStandardDiscount(relationship);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={backHref}
          className="inline-block text-sm text-[var(--heritage-sage)] underline-offset-4 hover:underline"
        >
          {backLabel}
        </Link>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-3">
          {canManageWalkthroughs && !showCustomerActions ? (
            <LogWalkthroughForm
              relationships={[]}
              teamMembers={teamOptions}
              defaultRelationshipId={id}
              compact
            />
          ) : null}
          <span className="inline-flex items-center gap-1.5 text-xs tracking-wide text-[var(--dusty-rose)]">
            <LuvMark size={11} />
            Luv advising
          </span>
          <RelationshipRetentionActions
            relationshipId={id}
            relationshipName={relationship.venue.name?.trim() || "this relationship"}
            archived={archived}
            canEdit={canEditRelationships}
          />
        </div>
      </div>

      <RelationshipSnapshot
        relationship={relationship}
        preferredView={preferredView}
        canVerifyWelcomeBack={canVerifyWelcomeBack}
      />
      <LuvRelationshipAdvisor
        venueName={relationship.venue.name}
        insights={insights}
        drafts={drafts}
        actorFirstName={actorFirstName}
        showWelcomeBackVerify={showWelcomeBackActions}
      />
      {showSupportPanel ? (
        <SupportResolveControl
          relationshipId={id}
          venueName={relationship.venue.name}
          ownerEmail={relationship.owner.email}
          ownerFirstName={relationship.owner.firstName}
          openCount={relationship.supportOpenCount || 0}
          items={feedbackItemsForUi}
          autoFocus={focusSupport}
          focusItemId={focusItemId}
          canAct={canResolveSupport}
        />
      ) : null}
      {hasResolvedFeedback ? (
        <ResolvedSupportHistory items={feedbackItemsForUi} />
      ) : null}
      <LifecycleActions
        relationshipId={id}
        planId={relationship.planId}
        onboardingType={relationship.onboardingType}
        status={relationship.status}
        hasStripeCustomer={Boolean(relationship.stripeCustomerId)}
        showCustomerActions={showCustomerActions}
        canSendLink={canEditRelationships}
        canManualSub={canProvisionProduct}
        canLaunch={canManageOnboarding || canProvisionProduct}
        canSuspend={canProvisionProduct}
        canManageBilling={canEditRelationships || canViewFinance}
        canOwnerTools={canOwnerTools}
        canCreateCustomOffer={canProvisionProduct && !relationship.subscribedAt}
        ownerEmail={relationship.owner.email}
        ownerFirstName={relationship.owner.firstName}
        venueName={relationship.venue.name}
        productVenueId={relationship.productSync?.venueId ?? null}
        configureWorkspaceUrl={
          relationship.productSync?.venueId
            ? productConfigureWorkspaceUrl(relationship.productSync.venueId)
            : null
        }
      />
      {showCustomerActions ? (
        <Panel title="Customer portal access" className="mt-6">
          <PortalAccessControls
            relationshipId={id}
            productVenueId={relationship.productSync?.venueId ?? null}
            canView={canViewCustomerPortals}
            canAssist={canAssistCustomerAccounts}
            canConfigureWg={canConfigureWhiteGlove}
            handedOff={Boolean(customerHandoffAt)}
            isWhiteGlove={
              relationship.onboardingType === "white_glove" ||
              relationship.status === "white_glove_implementation"
            }
            canRecordHandoff={
              canConfigureWhiteGlove || canManageOnboarding || canProvisionProduct
            }
          />
          {customerHandoffAt ? (
            <p className="mt-2 text-xs ws-muted">
              Customer handoff recorded {new Date(customerHandoffAt).toLocaleString()}.
            </p>
          ) : null}
        </Panel>
      ) : null}
      {!relationship.subscribedAt ? (
        <>
          <StandardDiscountEligibilityPanel
            relationshipId={id}
            eligibility={standardDiscount.eligibility}
            evidence={standardDiscount.evidence}
            canEdit={canEditRelationships}
            additionalVenueQualified={false}
          />
          <SalesOffersSummary
            relationshipId={id}
            canManage={canProvisionProduct}
          />
        </>
      ) : null}
      <StatusMoveControl relationship={relationship} />
      <CustomerSuccessPanels relationship={relationship} />
      <LegalComplianceCard
        summary={legalCompliance}
        historyHref={legalHistoryHref}
      />
      {showCustomerActions ? (
        <ProductSyncPanel
          relationshipId={id}
          productSync={relationship.productSync}
          canProvision={canProvisionProduct}
        />
      ) : null}
      <EnrollSequenceButton
        relationshipId={id}
        sequences={sequences}
        pipelineBucket={pipelineBucket}
      />
      <EnrollWorkflowButton relationshipId={id} workflows={workflows} />

      {sequenceEnrollments.length > 0 ? (
        <Panel title="Sequence enrollments">
          <ul className="space-y-4">
            {sequenceEnrollments.map((enrollment) => (
              <li
                key={enrollment.id}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-[color-mix(in_srgb,var(--taupe-medium)_30%,transparent)] pb-4 last:border-0 last:pb-0"
              >
                <div>
                  <Link
                    href="/sequences"
                    className="font-medium hover:text-[var(--heritage-sage)]"
                  >
                    {enrollment.sequenceName}
                  </Link>
                  <p className="text-sm ws-muted">
                    {formatDateTime(enrollment.enrolledAt)} · step{" "}
                    {Math.min(
                      enrollment.currentStepIndex + 1,
                      enrollment.steps.length,
                    )}
                    /{enrollment.steps.length}
                  </p>
                </div>
                <SequenceEnrollmentControls enrollment={enrollment} />
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {runs.length > 0 ? (
        <Panel title="Workflow runs">
          <ul className="space-y-4">
            {runs.map((run) => (
              <li
                key={run.id}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-[color-mix(in_srgb,var(--taupe-medium)_30%,transparent)] pb-4 last:border-0 last:pb-0"
              >
                <div>
                  <Link
                    href={`/workflows/${run.workflowId}?run=${run.id}`}
                    className="font-medium hover:text-[var(--heritage-sage)]"
                  >
                    {run.workflowName}
                  </Link>
                  <p className="text-sm ws-muted">
                    {formatDateTime(run.enrolledAt)} · step {run.currentStepIndex + 1}/
                    {run.steps.length}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <StatusPill>{run.status}</StatusPill>
                  <WorkflowRunControls run={run} />
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <RelationshipTimeline events={timeline} />
      <RelationshipDetails relationship={relationship} />
      <SecondaryLists
        relationshipId={id}
        tasks={tasks}
        communications={communications}
        documents={documents}
        invoices={invoices}
        subscriptions={subscriptions}
        milestones={milestones}
      />
    </div>
  );
}
