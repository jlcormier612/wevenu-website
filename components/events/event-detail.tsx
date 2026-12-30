"use client";

import * as React from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  FileDown,
  MoreHorizontal,
  Pencil,
  Printer,
} from "lucide-react";
import { toast } from "sonner";

import { setEventAssignedStaffAction, updateEventStatusAction, returnClientToBookedAction } from "@/app/(app)/events/[id]/actions";
import { GuestCountChangeRequestCard } from "@/components/events/guest-count-change-request-card";
import { StaffAssignmentField } from "@/components/team/staff-assignment-field";
import { getBookingConfirmationDraftForClientAction } from "@/app/(app)/leads/[id]/actions";
import { PipelineBookedConfirmDialog } from "@/components/leads/pipeline-booked-confirm-dialog";
import { EditBookingScheduleDialog } from "@/components/events/edit-booking-schedule-dialog";
import type { BookingConfirmationDraft } from "@/lib/booking-journey/confirmation-draft";
import type { ConfirmedBookingOccupancy } from "@/lib/booking-journey/confirmed-occupancy";
import type { EventSpaceAssignmentInput } from "@/lib/venue-spaces/assignments";
import { sendAnniversaryMessageAction } from "@/app/(app)/events/[id]/anniversary-actions";
import { QuestionnaireFamilyPanel } from "@/components/events/questionnaire-family-panel";
import type { EventReadinessSummary } from "@/lib/readiness/types";
import { EventSetupPanel } from "@/components/events/event-setup-panel";
import { NeedsAttentionList } from "@/components/events/needs-attention";
import { selectOverviewExceptions, type EventSetupState, type SetupStepKey } from "@/lib/event-setup/state";
import { EventFeedbackSection } from "@/components/events/event-feedback-section";
import { EventNotesSection } from "@/components/events/event-notes-section";
import type { InternalNoteRollupItem } from "@/lib/notes/internal-notes-rollup";
import { EventStatusBadge } from "@/components/events/event-status-badge";
import { EventVendorRecommendationsSection } from "@/components/events/vendors/event-vendor-recommendations-section";
import { EventVendorsSection } from "@/components/events/vendors/event-vendors-section";
import { BookingContactSummary } from "@/components/events/booking-contact-summary";
import { RelationshipPhotoAvatar } from "@/components/relationship-photos/relationship-photo-avatar";
import { bookingClientHeadingName } from "@/lib/clients/booking-identity";
import { updateDraftStatusAction } from "@/app/(app)/leads/[id]/luv-actions";
import { LuvHeart } from "@/components/dashboard/luv-widget";
import { ContextualLuvObservationsPanel } from "@/components/luv/contextual-observations-panel";
import { LuvDraftPanel } from "@/components/luv/luv-draft-panel";
import type { LuvDraft } from "@/lib/luv/drafts";
import { draftStatusAfterSuccessfulSend } from "@/lib/luv/draft-status";
import { luvPanelDescription } from "@/lib/luv/luv-panel-copy";
import type { LuvObservation } from "@/lib/luv/types";
import type { LeadWithDetails } from "@/lib/leads/types";
import { VenueVendorDirectorySummary } from "@/components/events/vendors/venue-vendor-directory-summary";
import type { EventVendorRecommendation } from "@/lib/vendor-recommendations/types";
import { TimelineView } from "@/components/events/timeline/timeline-view";
import { FloorPlanWorkspace } from "@/components/events/floor-plan-workspace";
import type { FloorPlanTemplate } from "@/lib/floor-plan-templates/types";
import type { EventFloorPlanOfferWithTemplate } from "@/lib/floor-plan-offers/types";
import type { VenueSpace } from "@/lib/availability/types";
import { BookingDocumentsTab } from "@/components/events/booking-documents-tab";
import { EventTaskList } from "@/components/playbooks/event-task-list";
import type { LinkableConversationMessage } from "@/components/playbooks/event-task-list";
import type { StaffImportedClientTimelineEntry } from "@/lib/timeline/imported-client-visibility";
import type { TimelineEntry, TimelineEntryAttachment, TimelineEntryLink, TimelineRelatedLink, TimelineSection } from "@/lib/timeline/types";
import { InvoiceStatusBadge } from "@/components/invoices/invoice-status-badge";
import { SetupPaymentsSheet } from "@/components/booking-journey/setup-payments-sheet";
import type { BookingJourneyModel } from "@/lib/booking-journey/model";
import { venueToday } from "@/lib/venue/timezone";
import { resolveAmountDueNow } from "@/lib/invoices/amount-due-now";
import { eventTypeLabel } from "@/lib/event-types/canonical";
import type { CommercialSelection } from "@/lib/commercial-selections/types";
import type { PackageWithItems } from "@/lib/packages/types";
import { CreateRetainerSheet } from "@/components/payments/create-retainer-sheet";
import { EventCommercialWorkflow } from "@/components/event-orders/event-commercial-workflow";
import { eventOrderOverviewSummary } from "@/lib/event-orders/event-order-journey";
import type { CommercialNavTarget } from "@/lib/event-orders/commercial-status";
import type { EventOrderWithDetails } from "@/lib/event-orders/types";
import type { InventoryItem } from "@/lib/inventory/types";
import type { Package } from "@/lib/packages/types";
import { EventInventoryPanel } from "@/components/event-inventory/event-inventory-panel";
import { RelationshipConversationTab } from "@/components/conversations/relationship-conversation-tab";
import { ActivityTimelineView } from "@/components/conversations/activity-timeline";
import { RelationshipTabShell } from "@/components/relationship/relationship-tab-shell";
import type { ConversationMessage } from "@/lib/conversations/types";
import type { ClientStatus } from "@/lib/clients/types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { scrollWorkspaceMainToId } from "@/lib/conversations/page-flow-scroll";
import { formatCurrency } from "@/lib/invoices/constants";
import { invoiceHumanLabel } from "@/lib/invoices/display-name";
import type { Invoice } from "@/lib/invoices/types";
import type { SelectionsFinancialImpact } from "@/lib/client-choices/selections-billing";
import type { Document } from "@/lib/documents/types";
import type { WorkspaceDocument } from "@/lib/document-workspace/types";
import {
  INTERNAL_NOTES_LABEL,
  INTERNAL_NOTES_PRIVACY_HINT,
} from "@/lib/notes/internal-notes-copy";
import type { Questionnaire, QuestionnaireActivity } from "@/lib/events/questionnaire";
import type { QuestionnaireTemplate } from "@/lib/questionnaire-templates/service";
// QuestionnaireFamilyPanel replaces the single FinalDetailsForm surface.
import type { EventPlaybookApplication, EventReadiness, EventTask, EventTaskContextLink, PlaybookTemplateWithStats, TaskContact } from "@/lib/playbooks/types";
import type { TimelineTemplateWithStats } from "@/lib/timeline-templates/types";
import {
  daysUntil,
  formatEventDateRange,
} from "@/lib/events/constants";
import { resolvePrimaryEventDate } from "@/lib/events/primary-event-date";
import {
  formatDayOfBookingWindow,
  type BookingSummaryComponent,
} from "@/lib/events/booking-summary";
import type { EventWithDetails } from "@/lib/events/types";

// ---- Anniversary Banner (shown on anniversary milestones) ------------------

function bookedInvoiceDueLabel(
  invoice: { id: string; balanceDue: number },
  lines: { invoiceId?: string | null; amount: number; dueDate?: string | null; status: string; paidAmount?: number | null; label?: string | null }[],
  today: string,
): string {
  const scheduleLines = lines
    .filter((line) => line.invoiceId === invoice.id)
    .map((line) => ({
      amount: line.amount,
      dueDate: line.dueDate ?? null,
      status: line.status,
      paidAmount: line.paidAmount ?? null,
      label: line.label ?? undefined,
    }));
  const due = resolveAmountDueNow({
    balanceDue: invoice.balanceDue,
    scheduleLines: scheduleLines.length > 0 ? scheduleLines : null,
    today,
  });
  if (due.kind === "next_installment") return `${formatCurrency(due.amount)} due now`;
  if (due.kind === "scheduled_future") {
    return `${formatCurrency(invoice.balanceDue)} remaining · next ${formatCurrency(due.amount)}`;
  }
  return `${formatCurrency(invoice.balanceDue)} remaining`;
}

function AnniversaryBanner({ eventId, ordinal }: { eventId: string; ordinal: string }) {
  const [message, setMessage] = React.useState("");
  const [sent, setSent]       = React.useState(false);
  const [sending, setSending] = React.useState(false);

  async function handleSend() {
    if (!message.trim()) return;
    setSending(true);
    const result = await sendAnniversaryMessageAction(eventId, message.trim(), parseInt(ordinal) || 1);
    setSending(false);
    if (result.ok) { setSent(true); toast.success("Anniversary note sent to the client's portal."); }
    else toast.error("Could not send anniversary note.");
  }

  return (
    <div className="rounded-sm p-5 space-y-3"
      style={{ background: "linear-gradient(135deg, #FDF5F5 0%, #F9F5F0 100%)", border: "1px solid #E8C8CA" }}>
      <div className="flex items-center gap-2">
        <span className="text-xl">💗</span>
        <p className="text-sm font-semibold text-heading">{ordinal} Anniversary</p>
      </div>
      {sent ? (
        <p className="text-sm text-muted-foreground">Anniversary note sent. It will appear in the client&apos;s portal.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Send a personal anniversary note — it will appear in the client&apos;s keepsake portal.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={message}
              onChange={e => setMessage(e.target.value)}
              placeholder={`Happy ${ordinal} anniversary! It was such a joy to be part of your day.`}
              className="flex-1 text-sm rounded-sm border border-border px-3 py-2 bg-card focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <Button size="sm" disabled={!message.trim() || sending} onClick={handleSend}
              style={{ background: "#C17F84", color: "white" }}>
              {sending ? "Sending…" : "Send"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

// ---- Event Date Hero (client-side for live countdown) ----------------------

function EventHeroCard({
  event,
  spaceLine,
  editableAssignments = null,
  spaces = [],
  clientId = null,
  relationshipContact = null,
}: {
  event: EventWithDetails;
  spaceLine: string | null;
  editableAssignments?: EventSpaceAssignmentInput[] | null;
  spaces?: VenueSpace[];
  clientId?: string | null;
  relationshipContact?: {
    clientId: string;
    firstName: string | null;
    lastName: string | null;
    partnerFirstName: string | null;
    partnerLastName: string | null;
    phone: string | null;
    email: string | null;
    partnerEmail: string | null;
    originalInquirySource?: string | null;
  } | null;
}) {
  const countdownAnchor = resolvePrimaryEventDate({
    eventDate: event.eventDate,
    eventEndDate: event.eventEndDate,
    primaryEventDate: event.primaryEventDate,
  }).anchorDate ?? event.eventDate;
  const [countdown, setCountdown] = React.useState<string>(() => {
    const days = daysUntil(countdownAnchor);
    if (days === 0) return "Today";
    if (days === 1) return "Tomorrow";
    if (days > 0) return `In ${days} days`;
    return `${Math.abs(days)} days ago`;
  });
  const [editOpen, setEditOpen] = React.useState(false);
  React.useEffect(() => {
    const days = daysUntil(countdownAnchor);
    if (days === 0) setCountdown("Today");
    else if (days === 1) setCountdown("Tomorrow");
    else if (days > 0) setCountdown(`In ${days} days`);
    else setCountdown(`${Math.abs(days)} days ago`);
  }, [countdownAnchor]);

  const dayName = new Date(event.eventDate + "T12:00:00").toLocaleDateString("en-US", {
    weekday: "long",
  });
  const multiDay = Boolean(event.eventEndDate && event.eventEndDate !== event.eventDate);
  const endDayName = multiDay
    ? new Date(event.eventEndDate! + "T12:00:00").toLocaleDateString("en-US", { weekday: "long" })
    : null;

  const days = daysUntil(countdownAnchor);
  const urgent = days >= 0 && days <= 14;

  const canEditSchedule = Boolean(
    editableAssignments
    && editableAssignments.length > 0
    && spaces.length > 0
    && event.bookedAt,
  );

  const dayOfWindow = formatDayOfBookingWindow({
    startTime: event.startTime,
    endTime: event.endTime,
    setupTime: event.setupTime,
    teardownTime: event.teardownTime,
    multiDay,
  });
  const timeLabel = dayOfWindow ?? "All day";
  const spaceLines = (spaceLine?.trim() || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  return (
    <Card
      size="sm"
      className="htc-surface-summary htc-surface-summary-pale gap-3 ring-0 shadow-none self-start"
      data-testid="event-booking-summary"
    >
      <CardContent className="flex flex-col gap-0 text-left">
        {/* Section A — Event details */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0">
            {eventTypeLabel(event.eventType) ? (
              <p
                className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                data-testid="event-booking-summary-type"
              >
                {eventTypeLabel(event.eventType)}
              </p>
            ) : null}
            <p className="font-heading text-2xl font-medium tracking-tight text-heading leading-tight">
              {formatEventDateRange(event.eventDate, event.eventEndDate)}
            </p>
            <p className="text-sm leading-snug text-muted-foreground">
              {multiDay ? `${dayName} – ${endDayName}` : dayName}
              {countdown ? (
                <span className={urgent ? " font-semibold text-destructive" : ""}>
                  {" "}· {countdown}
                </span>
              ) : null}
            </p>
          </div>
          {canEditSchedule ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="shrink-0"
              data-testid="edit-booking-schedule"
              onClick={() => setEditOpen(true)}
            >
              <Pencil className="mr-1 h-3.5 w-3.5" />
              Edit schedule
            </Button>
          ) : null}
        </div>

        {canEditSchedule && editableAssignments ? (
          <EditBookingScheduleDialog
            open={editOpen}
            onOpenChange={setEditOpen}
            eventId={event.id}
            clientId={clientId}
            eventType={event.eventType}
            eventDate={event.eventDate}
            eventEndDate={event.eventEndDate}
            spaces={spaces}
            assignments={editableAssignments}
          />
        ) : null}

        <dl className="mt-2.5 grid grid-cols-1 content-start gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
          <div className="min-w-0" data-testid="event-day-of-booking-window">
            <dt className="text-xs text-muted-foreground">
              {multiDay ? "Overall booking window" : "Time"}
            </dt>
            <dd className="mt-0.5 leading-snug text-foreground">{timeLabel}</dd>
          </div>
          <div className="min-w-0" data-testid="event-estimated-guests">
            <dt className="text-xs text-muted-foreground">Estimated guests</dt>
            <dd className="mt-0.5 leading-snug text-foreground">
              {event.guestCount != null ? `${event.guestCount.toLocaleString()} guests` : "Not recorded"}
            </dd>
          </div>
          <div className="min-w-0" data-testid="event-final-guest-count">
            <dt className="text-xs text-muted-foreground">Final guest count</dt>
            <dd className="mt-0.5 leading-snug text-foreground">
              {event.guaranteedGuestCount != null
                ? `${event.guaranteedGuestCount.toLocaleString()} guests`
                : "Not yet provided"}
            </dd>
          </div>
        </dl>
        {event.guestCountSubmission ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Couple submitted {event.guestCountSubmission.count.toLocaleString()} guests
            {event.guestCountSubmission.submittedAt
              ? ` on ${new Date(event.guestCountSubmission.submittedAt).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                })}`
              : ""}
            . Further couple changes require your approval.
          </p>
        ) : null}
        {event.pendingGuestCountChange ? (
          <GuestCountChangeRequestCard
            eventId={event.id}
            request={event.pendingGuestCountChange}
          />
        ) : null}

        {/* Section B — Contact information */}
        {relationshipContact ? (
          <>
            <div className="my-4 border-t border-border" aria-hidden />
            <BookingContactSummary contact={relationshipContact} />
          </>
        ) : null}

        {/* Section C — Spaces (expands for multiple assignments) */}
        <div className="my-4 border-t border-border" aria-hidden />
        <div data-testid="event-booking-spaces">
          <h3 className="text-sm font-medium text-heading">Spaces</h3>
          {spaceLines.length > 0 ? (
            <ul className="mt-2 space-y-1.5">
              {spaceLines.map((line) => (
                <li key={line} className="text-sm leading-snug text-foreground">
                  {line}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm leading-snug text-foreground">No space assigned</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ---- Coming Soon placeholder for future modules ----------------------------

function ComingSoonTab({
  icon: Icon,
  title,
  description,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-sm border border-dashed border-border bg-card/40 py-16 text-center">
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="h-5 w-5" />
      </span>
      <p className="font-heading text-base font-medium text-heading">{title}</p>
      <p className="mt-1 max-w-xs text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

// ---- Main component ---------------------------------------------------------

export function EventDetail({
  event,
  importedClientTimeline = [],
  availableVendors = [],
  invoices = [],
  documents = [],
  vendorDocuments = [],
  workspaceDocuments = [],
  pinnedDocumentKeys = [],
  questionnaire = null,
  questionnaires = [],
  questionnaireTemplates = [],
  questionnaireActivities = [],
  questionnaireActivitiesById = {},
  coupleEmail = null,
  eventTasks = [],
  playbookTemplates = [],
  playbookApplications = [],
  timelineTemplates = [],
  timelineSections = [],
  timelineLinksByEntry = {},
  timelineAttachmentsByEntry = {},
  timelineRelatedLinksByEntry = {},
  readinessByKind = { client: null, venue: null },
  contextLinksByTask = {},
  taskContacts = {},
  linkableDocuments = [],
  linkableTimelineEntries = [],
  linkableConversationMessages = [],
  vendorRecommendations = [],
  portalToken = null,
  conversationId = null,
  conversationMessages = [],
  spaceName = null,
  spaceAssignmentsDisplay = null,
  scheduleComponents = null,
  editableSpaceAssignments = null,
  venueName = "Your venue",
  clientStatus: _clientStatus = null,
  contractTemplates = [],
  contracts = [],
  floorPlanTemplates = [],
  floorPlanOffers = [],
  spaces = [],
  inventoryUsage = [],
  floorPlanSeatCounts = {},
  floorPlanCanEdit = true,
  floorPlanCanDelete = true,
  teamMembers = [],
  eventOwnerPersistedName = null,
  eventOrder = null,
  packages = [],
  offerings = [],
  inventoryItems = [],
  eventInventory = null,
  inventoryTemplates = [],
  eventOrderTemplates = [],
  clientChoices = [],
  financialImpact = null,
  bookingCommitmentInvoiceIds = [],
  linkedScheduleId = null,
  requestsByTaskId = {},
  requests: _requests = [],
  readinessSummary,
  originatingLeadId = null,
  relationshipId = null,
  relationshipContact = null,
  leadNotes: _leadNotes = [],
  internalNoteItems = [],
  bookingJourney = null,
  packagesWithItems = [],
  selectedPackage = null,
  openSetupPayments = false,
  photoUrl = null,
  venueTimezone = null,
  contextualObservations = [],
  luvLead = null,
  luvDrafts = [],
  followUpDraftCapable = true,
  followUpDraftIneligibleReason = null,
  followUpProactiveRecommended = true,
  luvEnabled = true,
  eventSetup = { decisions: {}, collapsedAt: null },
  applicableSetupSteps = [],
}: {
  event: EventWithDetails;
  importedClientTimeline?: StaffImportedClientTimelineEntry[];
  availableVendors?: import("@/lib/vendors/types").Vendor[];
  invoices?: Invoice[];
  documents?: Document[];
  vendorDocuments?: (Document & { vendorName: string | null })[];
  workspaceDocuments?: WorkspaceDocument[];
  pinnedDocumentKeys?: string[];
  questionnaire?: Questionnaire | null;
  questionnaires?: Questionnaire[];
  questionnaireTemplates?: QuestionnaireTemplate[];
  questionnaireActivities?: QuestionnaireActivity[];
  questionnaireActivitiesById?: Record<string, QuestionnaireActivity[]>;
  coupleEmail?: string | null;
  eventTasks?: EventTask[];
  playbookTemplates?: PlaybookTemplateWithStats[];
  playbookApplications?: EventPlaybookApplication[];
  timelineTemplates?: TimelineTemplateWithStats[];
  timelineSections?: TimelineSection[];
  timelineLinksByEntry?: Record<string, TimelineEntryLink[]>;
  timelineAttachmentsByEntry?: Record<string, TimelineEntryAttachment[]>;
  timelineRelatedLinksByEntry?: Record<string, TimelineRelatedLink[]>;
  readinessByKind?: { client: EventReadiness | null; venue: EventReadiness | null };
  contextLinksByTask?: Record<string, EventTaskContextLink[]>;
  taskContacts?: Record<string, TaskContact>;
  linkableDocuments?: Document[];
  linkableTimelineEntries?: TimelineEntry[];
  linkableConversationMessages?: LinkableConversationMessage[];
  portalToken?: string | null;
  vendorRecommendations?: EventVendorRecommendation[];
  conversationId?: string | null;
  conversationMessages?: ConversationMessage[];
  spaceName?: string | null;
  spaceAssignmentsDisplay?: string | null;
  scheduleComponents?: BookingSummaryComponent[] | null;
  /** Full assignment inputs for post-booking Edit schedule. */
  editableSpaceAssignments?: EventSpaceAssignmentInput[] | null;
  venueName?: string;
  clientStatus?: ClientStatus | null;
  contractTemplates?: import("@/lib/contracts/types").ContractTemplate[];
  contracts?: import("@/lib/contracts/types").Contract[];
  floorPlanTemplates?: FloorPlanTemplate[];
  floorPlanOffers?: EventFloorPlanOfferWithTemplate[];
  spaces?: VenueSpace[];
  inventoryUsage?: import("@/lib/inventory/types").InventoryUsage[];
  /** Phase 2 — guest_seat_assignments counts by floor_plan_id for Case B/C. */
  floorPlanSeatCounts?: Record<string, number>;
  /** Floor plan permissions — Staff view-only; Coordinator cannot delete plans. */
  floorPlanCanEdit?: boolean;
  floorPlanCanDelete?: boolean;
  teamMembers?: import("@/lib/team/types").StaffMember[];
  /** Name for a persisted Event owner who is no longer assignment-eligible. */
  eventOwnerPersistedName?: string | null;
  eventOrder?: EventOrderWithDetails | null;
  packages?: Package[];
  offerings?: import("@/lib/offerings/types").Offering[];
  inventoryItems?: InventoryItem[];
  // Event Inventory — physical allocation workspace (distinct from Event Order).
  eventInventory?: import("@/lib/event-inventory/types").EventInventoryWithDetails | null;
  inventoryTemplates?: import("@/lib/event-inventory/types").InventoryTemplate[];
  // D7A — Event Order Templates. Same additive, non-feature-flagged shape as inventoryTemplates above.
  eventOrderTemplates?: import("@/lib/event-order-templates/types").EventOrderTemplate[];
  clientChoices?: import("@/lib/client-choices/types").ClientChoicesWithHistory[];
  financialImpact?: SelectionsFinancialImpact | null;
  bookingCommitmentInvoiceIds?: string[];
  /** Payment schedule already attached to the EO-linked invoice, if any. */
  linkedScheduleId?: string | null;
  requestsByTaskId?: Record<string, import("@/lib/requests/types").Request>;
  requests?: import("@/lib/requests/types").Request[];
  readinessSummary: EventReadinessSummary;
  // Canonical clients.lead_id → /leads/{id}. "View original lead" keeps the
  // inquiry record reachable after Booked; the lead row is never deleted.
  originatingLeadId?: string | null;
  /** Relationship id for multi-conversation Messages panel (shared + selected). */
  relationshipId?: string | null;
  relationshipContact?: {
    clientId: string;
    firstName: string | null;
    lastName: string | null;
    partnerFirstName: string | null;
    partnerLastName: string | null;
    phone: string | null;
    email: string | null;
    partnerEmail: string | null;
    source: string | null;
    originalInquirySource?: string | null;
    inquiryMessage: string | null;
    inquiryMessageOrigin?: string | null;
  } | null;
  leadNotes?: { id: string; body: string; createdAt: string }[];
  internalNoteItems?: InternalNoteRollupItem[];
  bookingJourney?: BookingJourneyModel | null;
  packagesWithItems?: PackageWithItems[];
  selectedPackage?: CommercialSelection | null;
  openSetupPayments?: boolean;
  photoUrl?: string | null;
  venueTimezone?: string | null;
  contextualObservations?: LuvObservation[];
  /** Originating lead — booked Luv drafting reuses the Lead Luv lifecycle. */
  luvLead?: LeadWithDetails | null;
  luvDrafts?: LuvDraft[];
  followUpDraftCapable?: boolean;
  followUpDraftIneligibleReason?: string | null;
  followUpProactiveRecommended?: boolean;
  /** Master Enable Luv — when false, hide Luv tab/panels/CTAs. */
  luvEnabled?: boolean;
  eventSetup?: EventSetupState;
  applicableSetupSteps?: SetupStepKey[];
}) {
  const router = useRouter();
  const [statusPending, startStatus] = React.useTransition();
  const [returnBookedOpen, setReturnBookedOpen] = React.useState(false);
  const [returnDraft, setReturnDraft] = React.useState<BookingConfirmationDraft | null>(null);
  const [returnDraftError, setReturnDraftError] = React.useState<string | null>(null);
  const [activeTab, setActiveTab] = React.useState(openSetupPayments ? "invoice" : "overview");
  function openWorkspaceSection(tab: "questionnaires" | "event-order" | "inventory") {
    setActiveTab(tab);
    if (typeof window !== "undefined" && window.location.hash.replace("#", "") !== tab) {
      window.location.hash = tab;
    }
    window.setTimeout(() => {
      void scrollWorkspaceMainToId(tab);
    }, 80);
  }
  const [setupPaymentsOpen, setSetupPaymentsOpen] = React.useState(openSetupPayments);
  const [messagePrefill, setMessagePrefill] = React.useState<{ subject: string; body: string } | null>(null);
  const [activeLuvDraftId, setActiveLuvDraftId] = React.useState<string | null>(null);
  const [completedLuvDraftId, setCompletedLuvDraftId] = React.useState<string | null>(null);
  const [luvDraftRequest, setLuvDraftRequest] = React.useState(0);
  const draftCapable = followUpDraftCapable;
  // Soft-nav / searchParam arrival: openSetupPayments is a prop, not only mount state.
  // Contract "Set up payments" and ?setupPayments=1 must open Payments even when
  // EventDetail was already mounted on another tab (e.g. Documents → contract → back).
  React.useEffect(() => {
    if (!openSetupPayments) return;
    setActiveTab("invoice");
    if (typeof window !== "undefined") {
      const hash = window.location.hash.replace("#", "");
      if (hash !== "invoice") {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#invoice`);
      }
    }
    // Sheet only applies when there is no invoice yet; otherwise Payments tab is enough.
    if (invoices.length > 0) {
      setSetupPaymentsOpen(false);
      return;
    }
    if (selectedPackage) {
      setSetupPaymentsOpen(true);
    } else {
      setSetupPaymentsOpen(false);
      toast.error("Select a package under Commercial before setting up payments.");
    }
  }, [openSetupPayments, selectedPackage, invoices.length]);

  // When Floor Plans is selected, bring the workspace heading into view so staff
  // are not left below unrelated celebration summary content (sticky-header aware).
  React.useEffect(() => {
    if (activeTab !== "floorplan") return;
    const el = document.getElementById("event-floorplan-workspace")
      ?? document.querySelector('[data-testid="event-floorplan-tab"]');
    if (!el || !(el instanceof HTMLElement)) return;
    const id = window.requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(id);
  }, [activeTab]);

    // useLayoutEffect so /clients/{id}#documents selects Documents before paint
  // (avoids Overview flash after /events/{id}#documents → booking replace).
  React.useLayoutEffect(() => {
    const syncFromHash = () => {
      const params = new URLSearchParams(window.location.search);
      // Contract / deep-link payment setup wins over stale tab hashes.
      if (params.get("setupPayments") === "1") {
        setActiveTab("invoice");
        return;
      }
      const hash = window.location.hash.replace("#", "");
      const tabParam = params.get("tab");
      const raw = hash || (tabParam ? (tabParam === "final-details" ? "documents" : tabParam === "conversation" ? "messages" : tabParam) : "");
      // Planning Overview deep links land on the Planning workspace + scroll target.
      if (raw === "planning-task-list" || raw === "planning-edit") {
        setActiveTab("playbook");
        requestAnimationFrame(() => {
          window.setTimeout(() => {
            document.getElementById(raw)?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 80);
        });
        return;
      }
      // C3 commercial workspace anchors stay on the event-order tab (do not treat as tab ids).
      if (
        raw === "event-order-choices"
        || raw === "event-order-order"
        || raw === "event-order-invoice"
      ) {
        setActiveTab("event-order");
        requestAnimationFrame(() => {
          window.setTimeout(() => {
            document.getElementById(raw)?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 80);
        });
        return;
      }
      const tab = raw === "team" ? "overview" : raw;
      if (tab) setActiveTab(tab);
      // Vendor-thread deep links: /events/{id}?conversation=… → /clients/…?conversation=…
      // Open Vendors when a thread id is present and no Conversation/hash was supplied.
      else if (params.get("conversation")) {
        setActiveTab("vendors");
      }
    };
    syncFromHash();
    // An Interactive Planning Task's "Open X" button sets the hash while
    // already on this page (no remount) — listen so the tab actually switches.
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, []);

  function handleStatusChange(status: string) {
    // Commitment Alignment Sprint (docs/commitment-lifecycle-architecture.md
    // §9, Booking Financial item B) — a completion-time checkpoint reusing
    // the existing finalized/finalized_at Committed markers, not a new
    // lifecycle state. UI-level only: never blocks the transition, just
    // warns, since a real event can legitimately complete without ever
    // using either feature.
    if (status === "complete") {
      const orderUnfinalized = eventOrder != null && eventOrder.status !== "finalized";
      const floorPlanNotReady = event.floorPlans.length > 0 && !event.floorPlans.some((fp) => fp.finalizedAt);
      if (orderUnfinalized || floorPlanNotReady) {
        const parts = [
          orderUnfinalized && "the Event Order isn't finalized",
          floorPlanNotReady && "no Floor Plan is marked Ready",
        ].filter(Boolean).join(" and ");
        if (!confirm(`Heads up — ${parts} yet. Mark this event complete anyway?`)) return;
      }
    }
    startStatus(async () => {
      const result = await updateEventStatusAction(event.id, status);
      if (result.ok) { toast.success("Status updated."); router.refresh(); }
      else toast.error(result.message ?? "Could not update status.");
    });
  }

  function handleUseLuvDraft(draftId: string, subject: string | null, body: string) {
    setActiveLuvDraftId(draftId);
    setMessagePrefill({ subject: subject ?? "", body });
    setActiveTab("messages");
    window.location.hash = "messages";
  }

  async function handleLuvDraftSendSuccess() {
    if (!activeLuvDraftId || !luvLead) return;
    const id = activeLuvDraftId;
    const result = await updateDraftStatusAction(
      id,
      luvLead.id,
      draftStatusAfterSuccessfulSend(),
      luvLead.linkedClientId ?? event.clientId,
    );
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    setActiveLuvDraftId(null);
    setCompletedLuvDraftId(id);
  }

  async function handleAuthoritativeConversationSendSuccess() {
    await handleLuvDraftSendSuccess();
    router.refresh();
  }

  const bookedTabTriggerClass =
    "h-9 w-full justify-center whitespace-nowrap px-1 py-1.5 text-center text-[11px] sm:px-1.5 sm:text-sm";

  const clientHeadingName = bookingClientHeadingName({
    contact: relationshipContact,
    clientName: event.clientName,
    eventName: event.name,
  });

  return (
    <div className="space-y-5">
      <PipelineBookedConfirmDialog
        open={returnBookedOpen}
        confirming={statusPending}
        draft={returnDraft}
        loadError={returnDraftError}
        onCancel={() => {
          setReturnBookedOpen(false);
          setReturnDraft(null);
          setReturnDraftError(null);
        }}
        onConfirm={(occupancy: ConfirmedBookingOccupancy) => {
          const clientId = event.clientId;
          if (!clientId) return;
          startStatus(async () => {
            const result = await returnClientToBookedAction(clientId, occupancy);
            if (result.ok) {
              setReturnBookedOpen(false);
              toast.success("Returned to Booked.");
              router.refresh();
            } else {
              toast.error(result.message ?? "Could not return to Booked.");
            }
          });
        }}
      />
      {/* Header — Lead workspace structure: nav/actions → identity → meta → contact → original lead */}
      <div className="space-y-3" data-testid="booking-detail-header">
        {/* Row 1 — navigation + actions */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" render={<Link href="/clients" />}>
            <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Bookings
          </Button>
          <div
            className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center sm:gap-2"
            data-testid="event-header-actions"
          >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <EventStatusBadge status={event.status} bookedAt={event.bookedAt} />
            <Button
              variant="outline"
              size="sm"
              className="h-11 min-h-11 sm:h-8 sm:min-h-0"
              render={<Link href={`/events/${event.id}/edit`} />}
              data-testid="event-action-edit"
            >
              <Pencil className="mr-1 h-3.5 w-3.5" /> Edit event
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-11 min-h-11 sm:h-8 sm:min-h-0"
              render={<Link href={`/events/${event.id}/day-sheet`} />}
              data-testid="event-action-day-sheet"
            >
              <Printer className="mr-1 h-3.5 w-3.5" /> Day-of Sheet
            </Button>
            {/* Desktop: keep Cancel / Return / Today inline */}
            {event.status !== "cancelled" && (
              <Button
                variant="outline"
                size="sm"
                className="hidden h-8 sm:inline-flex"
                disabled={statusPending}
                data-testid="event-action-cancel"
                onClick={() => {
                  if (!confirm("Cancel this event? It leaves the active client list. History, contracts, and payments stay.")) return;
                  handleStatusChange("cancelled");
                }}
              >
                Cancel event
              </Button>
            )}
            {event.status === "cancelled" && event.bookedAt && event.clientId && (
              <Button
                size="sm"
                className="hidden h-8 sm:inline-flex"
                disabled={statusPending}
                data-testid="event-action-return-booked"
                onClick={() => {
                  const clientId = event.clientId;
                  if (!clientId) return;
                  setReturnDraft(null);
                  setReturnDraftError(null);
                  setReturnBookedOpen(true);
                  void getBookingConfirmationDraftForClientAction(clientId).then((loaded) => {
                    if (!loaded.ok) {
                      setReturnDraftError(loaded.message);
                      return;
                    }
                    setReturnDraft(loaded.draft);
                  });
                }}
              >
                Return to Booked
              </Button>
            )}
            {daysUntil(event.eventDate) === 0 && (
              <Button
                size="sm"
                className="hidden h-8 sm:inline-flex"
                render={<Link href={`/events/${event.id}/today`} />}
                style={{ background: "#5D6F5D", color: "white" }}
                data-testid="event-action-today-dashboard"
              >
                ✦ Today&apos;s Dashboard
              </Button>
            )}
          </div>
          {/* Mobile: less-frequent actions in an accessible overflow menu */}
          {(event.status !== "cancelled" ||
            (event.status === "cancelled" && !!event.bookedAt && !!event.clientId) ||
            daysUntil(event.eventDate) === 0) && (
            <div className="sm:hidden">
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-11 min-h-11 w-full justify-center"
                      data-testid="event-action-more"
                    />
                  }
                >
                  <MoreHorizontal className="mr-1 h-4 w-4" aria-hidden />
                  More actions
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-48">
                  {event.status !== "cancelled" ? (
                    <DropdownMenuItem
                      disabled={statusPending}
                      data-testid="event-action-cancel-menu"
                      onClick={() => {
                        if (!confirm("Cancel this event? It leaves the active client list. History, contracts, and payments stay.")) return;
                        handleStatusChange("cancelled");
                      }}
                    >
                      Cancel event
                    </DropdownMenuItem>
                  ) : null}
                  {event.status === "cancelled" && event.bookedAt && event.clientId ? (
                    <DropdownMenuItem
                      disabled={statusPending}
                      data-testid="event-action-return-booked-menu"
                      onClick={() => {
                        const clientId = event.clientId;
                        if (!clientId) return;
                        setReturnDraft(null);
                        setReturnDraftError(null);
                        setReturnBookedOpen(true);
                        void getBookingConfirmationDraftForClientAction(clientId).then((loaded) => {
                          if (!loaded.ok) {
                            setReturnDraftError(loaded.message);
                            return;
                          }
                          setReturnDraft(loaded.draft);
                        });
                      }}
                    >
                      Return to Booked
                    </DropdownMenuItem>
                  ) : null}
                  {daysUntil(event.eventDate) === 0 ? (
                    <DropdownMenuItem
                      data-testid="event-action-today-dashboard-menu"
                      onClick={() => {
                        router.push(`/events/${event.id}/today`);
                      }}
                    >
                      Today&apos;s Dashboard
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
          </div>
        </div>

        {/* Client identity + original lead only */}
        <div className="flex min-w-0 items-start gap-3">
          <RelationshipPhotoAvatar
            photoUrl={photoUrl}
            name={clientHeadingName}
            editHref={
              relationshipContact?.clientId
                ? `/clients/${relationshipContact.clientId}/edit`
                : undefined
            }
          />
          <div className="min-w-0 space-y-0.5">
            <h1
              className="font-heading text-2xl font-medium leading-tight text-heading sm:text-3xl"
              data-testid="booking-client-heading"
            >
              {clientHeadingName}
            </h1>
            <div className="space-y-0.5 text-sm text-muted-foreground">
              <p data-testid="original-inquiry-source">
                Original inquiry source · {relationshipContact?.originalInquirySource ?? "Not recorded"}
              </p>
              {originatingLeadId ? (
                <Link
                  href={`/leads/${originatingLeadId}`}
                  className="htc-record-link"
                  data-testid="view-original-lead"
                >
                  View original lead
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {/* ── Wedding Day banner — shows only on event date ─────────────── */}
      {daysUntil(event.eventDate) === 0 && (
        <Link href={`/events/${event.id}/today`}
          className="flex items-center justify-between rounded-sm px-5 py-4 text-white transition-opacity hover:opacity-90"
          style={{ background: "linear-gradient(135deg, #3D4F3D 0%, #5D6F5D 100%)" }}>
          <div className="flex items-center gap-3">
            <span className="text-xl">✦</span>
            <div>
              <p className="text-sm font-semibold leading-snug">Today&apos;s Wedding Day Dashboard</p>
              <p className="text-xs opacity-60 mt-0.5">Live timeline · Vendor check-in · Emergency contacts</p>
            </div>
          </div>
          <span className="text-sm font-semibold opacity-80">Open →</span>
        </Link>
      )}

      {/* ── Anniversary banner — shows on anniversary milestones ──────── */}
      {daysUntil(event.eventDate) < 0 && (() => {
        const daysSince = -daysUntil(event.eventDate);
        const yearsNum  = Math.round(daysSince / 365);
        const isAnniv   = yearsNum >= 1 && Math.abs(daysSince - yearsNum * 365) <= 3;
        const ordinal   = yearsNum === 1 ? "1st" : yearsNum === 2 ? "2nd" : yearsNum === 3 ? "3rd" : `${yearsNum}th`;
        return isAnniv ? (
          <AnniversaryBanner eventId={event.id} ordinal={ordinal} />
        ) : null;
      })()}

      {/* ── Booking + staffing (compact upper region) ─────────────────── */}
      <div
        data-testid="client-booking-staff-region"
        className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]"
      >
        <EventHeroCard
          event={event}
          spaceLine={spaceAssignmentsDisplay ?? spaceName}
          editableAssignments={editableSpaceAssignments}
          spaces={spaces}
          clientId={event.clientId}
          relationshipContact={relationshipContact ?? null}
        />
        <div
          data-testid="client-staffing-column"
          className="flex min-w-0 flex-col gap-3"
        >
          <div
            className="htc-surface-working px-3 py-2.5 sm:px-3.5 sm:py-3"
            data-testid="event-staff-assignment"
            id="event-team-roster"
          >
            <p className="mb-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              Team assignment
            </p>
            <div
              data-testid="event-team-assignment-row"
              className="min-w-0"
            >
              <StaffAssignmentField
                compact
                label="Event owner"
                staff={(teamMembers ?? []).map((member) => ({ id: member.id, name: member.name }))}
                value={event.assignedStaffId ?? null}
                persistedName={eventOwnerPersistedName ?? null}
                testId="event-owner-assignment"
                onSave={(staffId) => setEventAssignedStaffAction(event.id, staffId)}
              />
            </div>
          </div>
          <Card size="sm" className="htc-surface-working gap-2" id="questionnaires-card" data-testid="event-questionnaires-card">
            <CardHeader className="gap-0.5">
              <CardTitle className="text-base">Questionnaires</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p
                className="htc-surface-guidance-compact text-xs leading-snug text-muted-foreground"
                data-testid="event-questionnaires-guidance"
              >
                Choose and send your prepared information/feedback-gathering questionnaires when ready — separate from the client portal release process. Schedule them or send now — your choice!
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="open-questionnaires-card"
                onClick={() => openWorkspaceSection("questionnaires")}
              >
                Open Questionnaires
              </Button>
            </CardContent>
          </Card>
          <Card size="sm" className="htc-surface-working gap-2" id="inventory-event-order-card" data-testid="event-inventory-event-order-card">
            <CardHeader className="gap-0.5">
              <CardTitle className="text-base">Celebration summary</CardTitle>
              <CardDescription className="text-xs leading-snug" data-testid="event-order-overview-summary">
                {eventOrder?.sharedAt &&
                eventOrder.revision != null &&
                eventOrder.clientAgreedRevision != null &&
                eventOrder.revision > eventOrder.clientAgreedRevision
                  ? "Your clients have the previous version. Review your changes and send the updated copy when you're ready. "
                  : eventOrder?.sharedAt
                    ? "This Event Order has been shared with your clients. "
                    : "Review what's included in this booking and the choices you want your clients to make. Share the Event Order when you're ready. "}
                {selectedPackage
                  ? `Package: ${selectedPackage.name}. `
                  : "No package selected. "}
                {(() => {
                  const eoInvoices = eventOrder
                    ? invoices.filter(
                        (inv) =>
                          inv.eventOrderId === eventOrder.id
                          && inv.status !== "void"
                          && !(bookingCommitmentInvoiceIds ?? []).includes(inv.id),
                      )
                    : [];
                  // Prefer draft — same authority as journey Open draft invoice.
                  const eoLinkedInvoice =
                    eoInvoices.find((inv) => inv.status === "draft") ?? eoInvoices[0] ?? null;
                  return eventOrderOverviewSummary({
                    choices: clientChoices ?? [],
                    eventOrder: eventOrder
                      ? {
                          status: eventOrder.status,
                          sharedAt: eventOrder.sharedAt,
                          clientAgreedAt: eventOrder.clientAgreedAt ?? null,
                          clientAgreedRevision: eventOrder.clientAgreedRevision ?? null,
                          revision: eventOrder.revision,
                        }
                      : null,
                    hasEoInvoice: Boolean(eoLinkedInvoice),
                    eoInvoiceStatus: eoLinkedInvoice?.status ?? null,
                    unbilledAmount: financialImpact?.unbilledAmount ?? 0,
                    hasPaymentPlan: Boolean(linkedScheduleId),
                  });
                })()}
                {eventInventory
                  ? ` Items for this event: ${eventInventory.status.replace(/_/g, " ")}.`
                  : " Items for this event: not started."}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                data-testid="open-event-order-card"
                onClick={() => openWorkspaceSection("event-order")}
              >
                Open Event Order
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="open-inventory-card"
                onClick={() => openWorkspaceSection("inventory")}
              >
                Open event items
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* ── Tabs ──────────────────────────────────────────────────────── */}
      {/* URL-hash addressable so an Interactive Planning Task can navigate
          straight to the right tab (e.g. #vendors) — "tasks become
          navigation into the platform," Vendor Management Next Iteration,
          2026-07-10 — rather than just landing on the event and leaving the
          coordinator to find the right tab themselves.
          Questionnaires / Inventory / Event Order remain hash-addressable
          TabsContent destinations opened from workspace cards (not tab rows). */}
      <Tabs value={activeTab} onValueChange={(v) => { setActiveTab(v as string); window.location.hash = v as string; }}>
        {/* Row 1 planning setup (5) · Row 2 day-to-day (6). Fixed semantic grouping. */}
        <div className="space-y-1.5" data-testid="booked-workspace-tab-nav">
          <div className="w-full overflow-x-auto">
            <TabsList
              data-testid="booked-tab-row-1"
              className="grid h-auto w-full min-w-[36rem] grid-cols-5 gap-0.5"
            >
              <TabsTrigger value="overview" className={bookedTabTriggerClass}>Planning Overview</TabsTrigger>
              <TabsTrigger value="playbook" className={bookedTabTriggerClass}>Planning Tasks</TabsTrigger>
              <TabsTrigger value="timeline" className={bookedTabTriggerClass}>Timeline</TabsTrigger>
              <TabsTrigger value="floorplan" className={bookedTabTriggerClass}>Floor Plans</TabsTrigger>
              <TabsTrigger value="vendors" className={bookedTabTriggerClass}>Vendors</TabsTrigger>
            </TabsList>
          </div>
          <div className="w-full overflow-x-auto">
            <TabsList
              data-testid="booked-tab-row-2"
              className="grid h-auto w-full min-w-[36rem] grid-cols-6 gap-0.5"
            >
              <TabsTrigger value="documents" className={bookedTabTriggerClass}>
                Documents
                {documents.length > 0 && <span className="ml-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{documents.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="invoice" className={bookedTabTriggerClass}>
                Payments
                {invoices.length > 0 && <span className="ml-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{invoices.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="messages" className={bookedTabTriggerClass}>Conversation</TabsTrigger>
              <TabsTrigger value="activity" className={bookedTabTriggerClass}>Activity</TabsTrigger>
              <TabsTrigger value="notes" className={bookedTabTriggerClass}>
                {INTERNAL_NOTES_LABEL}
                {internalNoteItems.length > 0 && (
                  <span className="ml-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{internalNoteItems.length}</span>
                )}
              </TabsTrigger>
              {luvEnabled ? (
              <TabsTrigger value="luv" className={`${bookedTabTriggerClass} gap-1`}>
                <LuvHeart size={12} /> Luv
              </TabsTrigger>
              ) : null}
            </TabsList>
          </div>
          {daysUntil(event.eventDate) < 0 && (
            <div className="w-full overflow-x-auto">
              <TabsList className="inline-flex h-auto w-auto min-w-0">
                <TabsTrigger value="feedback" className={bookedTabTriggerClass}>Feedback</TabsTrigger>
              </TabsList>
            </div>
          )}
        </div>

        {/* ── Overview ──────────────────────────────────────────────── */}
        <TabsContent value="overview" className="space-y-4">
          <div id="requests-summary-card" />
          {luvEnabled ? (
          <ContextualLuvObservationsPanel
            observations={contextualObservations}
            currentPath={event.clientId ? `/clients/${event.clientId}` : undefined}
            onSameRecordDraft={
              luvLead
                ? () => {
                    setActiveTab("luv");
                    window.location.hash = "luv";
                    setLuvDraftRequest((n) => n + 1);
                  }
                : undefined
            }
            sameRecordDraftEligible={draftCapable}
            sameRecordDraftIneligibleReason={followUpDraftIneligibleReason ?? undefined}
          />
          ) : null}
          <EventSetupPanel
            eventId={event.id}
            clientId={event.clientId}
            eventDate={event.eventDate}
            eventEndDate={event.eventEndDate}
            eventName={event.name}
            clientName={event.clientName}
            clientEmail={coupleEmail}
            eventType={event.eventType}
            spaceId={event.spaceId}
            eventStartTime={event.startTime}
            hasTimeline={(event.timeline ?? []).length > 0}
            timelineItemCount={(event.timeline ?? []).length}
            state={eventSetup}
            applicableSteps={applicableSetupSteps}
            playbookTemplates={playbookTemplates}
            playbookApplications={playbookApplications}
            readinessByKind={readinessByKind}
            timelineTemplates={timelineTemplates}
            timelineEntries={event.timeline ?? []}
            questionnaires={(questionnaires.length > 0 ? questionnaires : (questionnaire ? [questionnaire] : [])).map((q) => ({
              kind: q.kind,
              status: q.status,
              templateId: q.templateId ?? null,
            }))}
            vendorRecommendationCount={vendorRecommendations.length}
            floorPlanOfferCount={floorPlanOffers.filter((o) => o.isOffered).length}
            operationalFloorPlanCount={(event.floorPlans ?? []).length}
            preferredFloorPlanName={
              (() => {
                const preferredId = eventSetup.inheritedTemplateRefs?.defaultFloorPlanTemplateId;
                if (!preferredId) return floorPlanOffers.find((o) => o.isOffered)?.templateName ?? null;
                return floorPlanOffers.find((o) => o.floorPlanTemplateId === preferredId)?.templateName
                  ?? floorPlanTemplates.find((t) => t.id === preferredId)?.name
                  ?? null;
              })()
            }
            floorPlanTemplates={floorPlanTemplates}
            floorPlanOffers={floorPlanOffers}
            operationalFloorPlans={(event.floorPlans ?? []).map((fp) => ({ id: fp.id, name: fp.name }))}
            coupleSelectedFloorPlanId={event.coupleSelectedFloorPlanId ?? null}
            vendorRecommendations={vendorRecommendations}
            availableVendors={availableVendors}
            vendorAssignments={(event.vendorAssignments ?? []).map((a) => ({
              id: a.id,
              vendorId: a.vendorId,
              vendorName: a.vendorName ?? "Vendor",
              vendorCategory: a.vendorCategory ?? null,
              vendorPhone: a.vendorPhone ?? null,
            }))}
            hasEventInventory={Boolean(eventInventory)}
            eventOrder={eventOrder ? { status: eventOrder.status, sharedAt: eventOrder.sharedAt, templateId: eventOrder.templateId ?? null } : null}
            eventInventory={eventInventory}
            inventoryTemplates={inventoryTemplates}
            eventOrderDetails={eventOrder}
            eventOrderTemplates={eventOrderTemplates}
            eventTasks={eventTasks}
            templateNames={{
              planning: playbookTemplates.find((t) => t.id === eventSetup.inheritedTemplateRefs?.planningPlaybookTemplateId)?.name
                ?? playbookApplications.find((a) => a.kind === "client")?.templateName
                ?? null,
              timeline: timelineTemplates.find((t) => t.id === eventSetup.inheritedTemplateRefs?.timelineTemplateId)?.name ?? null,
              inventory: inventoryTemplates.find((t) => t.id === eventSetup.inheritedTemplateRefs?.inventoryTemplateId)?.name ?? null,
              eventOrder: eventOrderTemplates.find((t) => t.id === eventSetup.inheritedTemplateRefs?.eventOrderTemplateId)?.name ?? null,
            }}
            onNavigateTab={(tab) => {
              const [baseTab, anchor] = tab.includes("#") ? tab.split("#") as [string, string] : [tab, ""];
              setActiveTab(baseTab);
              window.location.hash = anchor || baseTab;
              if (anchor) {
                requestAnimationFrame(() => {
                  window.setTimeout(() => {
                    document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }, 80);
                });
              }
            }}
          />
          <NeedsAttentionList
            items={selectOverviewExceptions(readinessSummary.sections, questionnaires)}
            onOpen={(item) => {
              const { nav } = item;
              if (nav.kind === "tab") {
                setActiveTab(nav.tab);
                window.location.hash = nav.tab;
              } else if (nav.kind === "link") {
                router.push(nav.href);
              } else if (nav.kind === "portal") {
                if (!portalToken) return;
                window.open(`/p/${portalToken}#${nav.section}`, "_blank", "noopener,noreferrer");
              } else if (nav.kind === "scroll") {
                document.getElementById(nav.elementId)?.scrollIntoView({ behavior: "smooth", block: "start" });
              }
            }}
          />
          {/* Contact editing stays in Contact information (BookingContactSummary).
              Do not reintroduce a redundant bottom Edit contact link here. */}
        </TabsContent>

        {/* ── Playbook ─────────────────────────────────────────────── */}
        <TabsContent value="playbook">
          <RelationshipTabShell
            title="Planning Tasks"
            description="Manage the client checklist and your venue's internal task list. Client tasks are shared through portal release; venue tasks remain internal."
            testId="event-planning-tab"
          >
            <EventTaskList
              eventId={event.id}
              clientId={event.clientId}
              eventDate={event.eventDate}
              eventName={event.name}
              clientName={event.clientName}
              clientEmail={coupleEmail}
              venueName={venueName}
              eventType={event.eventType}
              initialTasks={eventTasks}
              readinessByKind={readinessByKind}
              templates={playbookTemplates}
              applications={playbookApplications}
              contextLinksByTask={contextLinksByTask}
              taskContacts={taskContacts}
              linkableDocuments={linkableDocuments}
              linkableTimelineEntries={linkableTimelineEntries}
              linkableConversationMessages={linkableConversationMessages}
              requestsByTaskId={requestsByTaskId}
              staffOptions={teamMembers.map((m) => ({ id: m.id, name: m.name }))}
              preferOverviewRelease={Boolean(eventSetup.usesProfile)}
              preferredClientTemplateId={eventSetup.inheritedTemplateRefs?.planningPlaybookTemplateId ?? null}
              preferredVenueTemplateId={eventSetup.inheritedTemplateRefs?.venuePlanningPlaybookTemplateId ?? null}
            />
          </RelationshipTabShell>
        </TabsContent>

        <TabsContent value="questionnaires">
          <RelationshipTabShell
            title="Questionnaires"
            description="Collect the information you need from clients when the timing is right by sending your prepared questionnaires here."
            testId="event-questionnaires-tab"
          >
            <div id="questionnaires" tabIndex={-1}>
              <QuestionnaireFamilyPanel
                eventId={event.id}
                questionnaires={questionnaires.length > 0 ? questionnaires : (questionnaire ? [questionnaire] : [])}
                templates={questionnaireTemplates}
                activitiesById={
                  Object.keys(questionnaireActivitiesById).length > 0
                    ? questionnaireActivitiesById
                    : (questionnaire ? { [questionnaire.id]: questionnaireActivities } : {})
                }
                coupleEmail={coupleEmail}
                coupleName={event.clientName}
                eventName={event.name}
                venueName={venueName}
              />
            </div>
          </RelationshipTabShell>
        </TabsContent>

        {/* ── Timeline ──────────────────────────────────────────────── */}
        <TabsContent value="timeline">
          <RelationshipTabShell
            title="Timeline"
            description="Manage the event schedule, then share it with the client through portal release or the existing explicit sharing workflow."
            testId="event-timeline-tab"
            actions={
              <>
                <Button
                  variant="outline" size="sm"
                  render={<Link href={`/events/${event.id}/timeline-print`} target="_blank" rel="noopener noreferrer" />}
                >
                  <Printer className="mr-1.5 h-3.5 w-3.5" />Print Timeline
                </Button>
                <Button
                  variant="outline" size="sm"
                  render={<Link href={`/events/${event.id}/timeline-print`} target="_blank" rel="noopener noreferrer" />}
                >
                  <FileDown className="mr-1.5 h-3.5 w-3.5" />Export Timeline (PDF)
                </Button>
              </>
            }
          >
            <TimelineView
              eventId={event.id}
              venueId={event.venueId}
              eventStartTime={event.startTime}
              dayOfEndTime={event.endTime}
              dayOfSetupTime={event.setupTime}
              dayOfTeardownTime={event.teardownTime}
              eventDate={event.eventDate}
              eventEndDate={event.eventEndDate}
              initialEntries={event.timeline ?? []}
              initialSections={timelineSections}
              initialLinksByEntry={timelineLinksByEntry}
              initialAttachmentsByEntry={timelineAttachmentsByEntry}
              availableDocuments={documents}
              initialRelatedLinksByEntry={timelineRelatedLinksByEntry}
              eventTasks={eventTasks}
              vendorAssignments={event.vendorAssignments}
              floorPlans={event.floorPlans}
              conversationId={conversationId}
              invoices={invoices}
              teamMembers={teamMembers}
              timelineTemplates={timelineTemplates}
            />
            {importedClientTimeline.length > 0 ? (
              <section className="mt-4 rounded-lg border border-border bg-card p-4" data-testid="imported-client-timeline">
                <h3 className="text-sm font-semibold text-heading">Imported client timeline</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Brought over with this event. These items stay client-owned. They are not a client submission and are not shared with the client.
                </p>
                <ul className="mt-3 space-y-2">
                  {importedClientTimeline.map((entry) => (
                    <li key={entry.id} className="flex flex-wrap items-center gap-2 text-sm">
                      {entry.entryTime ? <span className="font-semibold text-heading">{entry.entryTime}</span> : null}
                      <span>{entry.title}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-xs">Client</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </RelationshipTabShell>
        </TabsContent>

        {/* ── Floor Plans ───────────────────────────────────────────── */}
        <TabsContent value="floorplan" className="scroll-mt-24">
          <div id="event-floorplan-workspace" className="scroll-mt-24">
          <RelationshipTabShell
            title="Floor Plans"
            testId="event-floorplan-tab"
          >
            <p className="mb-3 text-sm text-muted-foreground" data-testid="event-floorplan-guidance">
              Review layouts prepared for this booking, personalize placement as needed, then Mark Ready when the arrangement should be locked for the event. Informational furniture notes on other spaces do not block readiness.
            </p>
            <FloorPlanWorkspace
              eventId={event.id}
              floorPlans={event.floorPlans}
              templates={floorPlanTemplates}
              offers={floorPlanOffers}
              spaces={spaces}
              eventSpaceId={event.spaceId}
              operationalFloorPlanId={event.operationalFloorPlanId}
              coupleSelectedFloorPlanId={event.coupleSelectedFloorPlanId}
              couplePreferenceStatus={event.couplePreferenceStatus ?? null}
              coupleApprovedFloorPlanId={event.coupleApprovedFloorPlanId ?? null}
              seatingInUseFloorPlanId={event.seatingInUseFloorPlanId ?? null}
              seatCounts={floorPlanSeatCounts}
              inventoryUsage={inventoryUsage}
              canEdit={floorPlanCanEdit}
              canDelete={floorPlanCanDelete}
            />
          </RelationshipTabShell>
          </div>
        </TabsContent>

        {/* ── Documents ────────────────────────────────────────────── */}
        <TabsContent value="documents">
          <BookingDocumentsTab
            entityType="event" entityId={event.id} venueId={event.venueId} documents={documents}
            vendorDocuments={vendorDocuments}
            workspaceDocuments={workspaceDocuments}
            pinnedDocumentKeys={pinnedDocumentKeys}
            contractTemplates={contractTemplates} contracts={contracts} questionnaire={questionnaire}
            eventId={event.id} eventName={event.name} coupleEmail={coupleEmail} coupleName={event.clientName}
            returnTo={event.clientId ? `/clients/${event.clientId}` : undefined}
          />
        </TabsContent>

        {/* ── Vendors ────────────────────────────────────────────────── */}
        <TabsContent value="vendors" className="space-y-4">
          <RelationshipTabShell
            title="Vendors"
            description="Preferred, recommended, and required classifications come from your Vendor Network. Assign who works this booking below."
            testId="event-vendors-tab"
          >
          <Card className="htc-working-card htc-working-card-guidance gap-0 py-0">
            <CardHeader className="py-4">
              <CardTitle>Vendor Network</CardTitle>
              <CardDescription>
                Preferred, recommended, and required classifications come from your Vendor Network.
                Eligible vendors are available for client discovery by default.
              </CardDescription>
            </CardHeader>
            <CardContent className="py-5">
              <VenueVendorDirectorySummary vendors={availableVendors} />
            </CardContent>
          </Card>

          <Card className="htc-working-card htc-working-card-guidance gap-0 py-0">
            <CardHeader className="py-4">
              <CardTitle>Optional highlights for this event</CardTitle>
              <CardDescription>
                Suggest Vendor Network options for the client to consider. Separate from who is
                assigned to work this booking.
              </CardDescription>
            </CardHeader>
            <CardContent className="py-5">
              <EventVendorRecommendationsSection
                eventId={event.id}
                clientName={event.clientName}
                initialRecommendations={vendorRecommendations}
                vendorLibrary={availableVendors}
              />
            </CardContent>
          </Card>

          <Card className="htc-working-card htc-working-card-guidance gap-0 py-0">
            <CardHeader className="py-4">
              <CardTitle>Assigned to This Event</CardTitle>
              <CardDescription>
                Who is operationally confirmed and working this event, and when they arrive.
                Required vendors keep their existing Vendor Network assignment behavior.
              </CardDescription>
            </CardHeader>
            <CardContent className="py-5">
              <EventVendorsSection
                eventId={event.id}
                initialAssignments={event.vendorAssignments}
                availableVendors={availableVendors}
                vendorDocuments={vendorDocuments}
              />
            </CardContent>
          </Card>
          </RelationshipTabShell>
        </TabsContent>

        {/* ── Event Order (canonical commercial workspace; P2-B composed) ─ */}
        <TabsContent value="event-order">
          <div id="event-order" tabIndex={-1}>
          <EventCommercialWorkflow
            stripInput={{
              eventInventory: eventInventory
                ? { status: eventInventory.status }
                : null,
              clientChoices: clientChoices ?? [],
              eventOrder: eventOrder
                ? { status: eventOrder.status, sharedAt: eventOrder.sharedAt }
                : null,
              invoices: invoices ?? [],
              eventOrderId: eventOrder?.id ?? null,
              linkedScheduleId,
              bookingCommitmentInvoiceIds,
            }}
            onNavigate={(target: CommercialNavTarget) => {
              if (target.kind === "href") {
                router.push(target.href);
                return;
              }
              setActiveTab(target.tab);
              window.location.hash = target.anchor || target.tab;
              if (target.anchor) {
                requestAnimationFrame(() => {
                  window.setTimeout(() => {
                    document.getElementById(target.anchor!)?.scrollIntoView({
                      behavior: "smooth",
                      block: "start",
                    });
                  }, 80);
                });
              }
            }}
            eventId={event.id}
            eventOrderTemplates={eventOrderTemplates}
            choices={clientChoices}
            financialImpact={financialImpact}
            eventOrder={eventOrder}
            clientId={event.clientId}
            clientName={event.clientName}
            clientEmail={coupleEmail}
            venueName={venueName}
            packages={packages}
            packagesWithItems={packagesWithItems}
            selectedPackageName={selectedPackage?.name ?? null}
            offerings={offerings}
            inventoryItems={inventoryItems}
            invoices={invoices}
            bookingCommitmentInvoiceIds={bookingCommitmentInvoiceIds}
            linkedScheduleId={linkedScheduleId}
            floorPlans={event.floorPlans}
            templates={eventOrderTemplates}
            preferredTemplateId={eventSetup.inheritedTemplateRefs?.eventOrderTemplateId ?? null}
            overview={{
              eventName: event.name,
              eventDate: event.eventDate,
              eventType: event.eventType,
              guestCount: event.guestCount,
              guaranteedGuestCount: event.guaranteedGuestCount,
              spaceName,
              ceremonyStartTime: questionnaire?.ceremonyStartTime ?? null,
              receptionStartTime: questionnaire?.receptionStartTime ?? null,
            }}
          />
          </div>
        </TabsContent>

        {/* ── Event Inventory ──────────────────────────────────────── */}
        <TabsContent value="inventory">
          <div id="inventory" tabIndex={-1}>
          <EventInventoryPanel
            eventId={event.id}
            eventInventory={eventInventory}
            templates={inventoryTemplates}
            catalogItems={inventoryItems}
            preferredTemplateId={eventSetup.inheritedTemplateRefs?.inventoryTemplateId ?? null}
            eventOrderLines={(eventOrder?.lines ?? []).map((line) => ({
              id: line.id,
              description: line.description,
              isIncluded: line.isIncluded,
              unitPrice: line.unitPrice,
            }))}
          />
          </div>
        </TabsContent>

        {/* ── Invoice / Payments ────────────────────────────────────── */}
        <TabsContent value="invoice">
          <RelationshipTabShell
            title="Payments"
            description="Financial summary for this event."
            testId="event-payments-tab"
            actions={
              invoices.length > 0 ? (
                <Button type="button" size="sm"
                  render={<Link href={`/invoices/new?eventId=${event.id}${event.clientId ? `&clientId=${event.clientId}` : ""}`} />}>
                  + New Invoice
                </Button>
              ) : null
            }
            empty={
              invoices.length === 0 ? (
                <>
                  <p className="text-sm font-medium text-heading">No invoice yet</p>
                  {selectedPackage ? (
                    <>
                      <Button type="button" size="sm" onClick={() => setSetupPaymentsOpen(true)}>
                        Set up payments
                      </Button>
                      <details className="w-full max-w-sm text-left">
                        <summary className="cursor-pointer text-center text-xs text-muted-foreground">More options</summary>
                        <div className="mt-3 flex flex-col items-center gap-2">
                          {event.clientId && <CreateRetainerSheet eventId={event.id} clientId={event.clientId} />}
                          <Button type="button" variant="outline" size="sm"
                            render={<Link href={`/invoices/new?eventId=${event.id}${event.clientId ? `&clientId=${event.clientId}` : ""}`} />}>
                            Blank invoice
                          </Button>
                        </div>
                      </details>
                      <SetupPaymentsSheet
                        open={setupPaymentsOpen}
                        onOpenChange={setSetupPaymentsOpen}
                        selection={selectedPackage}
                        clientId={event.clientId ?? undefined}
                        eventId={event.id}
                        eventDate={event.eventDate}
                        leadId={originatingLeadId ?? undefined}
                        remainingBalanceMode={bookingJourney?.prefs.remainingBalanceMode ?? null}
                        defaultScheduleStructure={
                          bookingJourney?.prefs.defaultSchedulePresetId ?? "deposit_remaining"
                        }
                        customSchedule={bookingJourney?.prefs.defaultCustomSchedule ?? null}
                        today={venueToday(venueTimezone)}
                      />
                    </>
                  ) : (
                    <>
                      <p className="max-w-sm text-xs text-muted-foreground">
                        Select a package under Commercial first for the guided payment setup, or use an advanced option below.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {event.clientId && <CreateRetainerSheet eventId={event.id} clientId={event.clientId} />}
                        <Button type="button" variant="outline" size="sm"
                          render={<Link href={`/invoices/new?eventId=${event.id}${event.clientId ? `&clientId=${event.clientId}` : ""}`} />}>
                          Blank invoice
                        </Button>
                      </div>
                    </>
                  )}
                </>
              ) : undefined
            }
          >
            {invoices.length > 0 ? (
              <div className="space-y-2">
                {invoices.map((inv) => (
                  <Link
                    key={inv.id}
                    href={`/invoices/${inv.id}`}
                    className="htc-working-row flex items-center justify-between gap-4 rounded-lg border border-border bg-card px-4 py-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-heading">
                          {invoiceHumanLabel({ displayName: inv.displayName, invoiceNumber: inv.invoiceNumber })}
                        </p>
                        <p className="text-xs text-muted-foreground">{inv.invoiceNumber}</p>
                        <InvoiceStatusBadge status={inv.status} />
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-semibold text-heading">{formatCurrency(inv.total)}</p>
                      {inv.status === "void" ? (
                        <p className="text-xs text-muted-foreground">Nothing due</p>
                      ) : inv.balanceDue > 0 && inv.status !== "paid" && (
                        <p className="text-xs text-destructive">
                          {bookedInvoiceDueLabel(inv, bookingJourney?.paymentLines ?? [], venueToday(venueTimezone))}
                        </p>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            ) : null}
          </RelationshipTabShell>
        </TabsContent>

        {/* ── Messages ─────────────────────────────────────────────── */}
        <TabsContent value="messages">
          <RelationshipConversationTab
            conversationId={conversationId}
            relationshipId={relationshipId}
            leadId={originatingLeadId}
            clientId={event.clientId}
            eventId={event.id}
            initialBody={messagePrefill?.body}
            initialSubject={messagePrefill?.subject}
            onAuthoritativeSendSuccess={handleAuthoritativeConversationSendSuccess}
          />
        </TabsContent>

        {/* ── Activity — RC2, Milestone 4: the relationship's audit trail ── */}
        <TabsContent value="activity">
          <RelationshipTabShell
            title="Activity"
            description="What happened, in order — the Conversation tab has what was said."
            testId="event-activity-tab"
          >
            <ActivityTimelineView leadId={originatingLeadId} clientId={event.clientId} />
          </RelationshipTabShell>
        </TabsContent>

        {/* ── Internal notes ─────────────────────────────────────────── */}
        <TabsContent value="notes">
          <RelationshipTabShell
            title={INTERNAL_NOTES_LABEL}
            description={INTERNAL_NOTES_PRIVACY_HINT}
            testId="event-notes-tab"
          >
            <EventNotesSection eventId={event.id} items={internalNoteItems} venueTimezone={venueTimezone} />
          </RelationshipTabShell>
        </TabsContent>

        {/* ── Luv — same drafting surface as Lead, booked client/event context ── */}
        {luvEnabled ? (
        <TabsContent value="luv">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-1.5">
                <LuvHeart size={14} /> Luv
              </CardTitle>
              <CardDescription>
                {luvLead
                  ? luvPanelDescription({
                      draftCapable,
                      proactiveRecommended: followUpProactiveRecommended,
                      capabilityBlockReason: followUpDraftIneligibleReason,
                    })
                  : "Luv drafting needs the originating lead link for this booking."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <ContextualLuvObservationsPanel
                observations={contextualObservations}
                emptyHint="There's nothing Luv needs to flag for this booking right now."
              />
              {luvLead ? (
                <LuvDraftPanel
                  lead={luvLead}
                  initialDrafts={luvDrafts}
                  onUseDraft={handleUseLuvDraft}
                  completedDraftId={completedLuvDraftId}
                  followUpDraftEligible={draftCapable}
                  followUpDraftIneligibleReason={followUpDraftIneligibleReason}
                  externalDraftRequest={luvDraftRequest}
                  showContextualObservations={false}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Ask Luv to draft is unavailable until this booking is linked to its original lead.
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        ) : null}

        {/* ── Feedback — post-wedding only ──────────────────────────── */}
        {daysUntil(event.eventDate) < 0 && (
          <TabsContent value="feedback">
            <div className="space-y-1 mb-4">
              <p className="text-sm font-semibold text-heading">Feedback & Memories</p>
              <p className="text-xs text-muted-foreground">
                Private feedback from the client, referrals they&apos;ve sent, and photos shared from their day.
                Nothing is public until you explicitly approve it.
              </p>
            </div>
            <EventFeedbackSection eventId={event.id} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
