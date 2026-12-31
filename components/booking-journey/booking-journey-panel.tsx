"use client";

import * as React from "react";

import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import {
  markOfferAcceptedAction,
  prepareCreateContractAction,
  resendProposalEmailAction,
  sendOfferAction,
  withdrawProposalAction,
} from "@/app/(app)/booking-journey/actions";
import { ArtifactReviewOverlay } from "@/components/artifacts/artifact-review-overlay";
import { CommercialFacts } from "@/components/booking-journey/commercial-facts";
import { ProposalArtifact } from "@/components/booking-journey/proposal-artifact";
import { CreateProposalSheet } from "@/components/booking-journey/create-proposal-sheet";
import { SelectPackageSheet } from "@/components/booking-journey/select-package-sheet";
import { SelectionFinancialTermsSheet } from "@/components/booking-journey/selection-financial-terms-sheet";
import { SetupPaymentsSheet } from "@/components/booking-journey/setup-payments-sheet";
import { RecordOfflinePaymentDialog } from "@/components/invoices/record-offline-payment-dialog";
import { getBookingConfirmationDraftForClientAction } from "@/app/(app)/leads/[id]/actions";
import { returnClientToBookedAction } from "@/app/(app)/events/[id]/actions";
import { PipelineBookedConfirmDialog } from "@/components/leads/pipeline-booked-confirm-dialog";
import type { BookingConfirmationDraft } from "@/lib/booking-journey/confirmation-draft";
import type { ConfirmedBookingOccupancy } from "@/lib/booking-journey/confirmed-occupancy";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { BookingJourneyModel } from "@/lib/booking-journey/model";
import { contractEditorHref } from "@/lib/booking-journey/model";
import { proposalViewFromSelection } from "@/lib/booking-journey/proposal-view";
import { publicAppOrigin } from "@/lib/env";
import { remainingAmount } from "@/lib/commercial-selections/constants";
import { formatCurrency } from "@/lib/invoices/constants";
import type { PackageWithItems } from "@/lib/packages/types";
import { venueToday } from "@/lib/venue/timezone";

export function BookingJourneyPanel({
  journey,
  packages,
  leadId,
  clientId,
  eventId,
  eventDate,
  spaceId,
  eventType,
  guestCount,
  today,
  venueTimezone = null,
  openSetupPayments = false,
  workspaceReturnTo = null,
  allowMarkBooked = false,
}: {
  journey: BookingJourneyModel;
  packages: PackageWithItems[];
  leadId?: string;
  clientId?: string;
  eventId?: string;
  eventDate?: string | null;
  /** Event Space selected on the Lead — used when quietly creating a dated Event. */
  spaceId?: string;
  eventType?: string | null;
  guestCount?: number | null;
  today?: string;
  venueTimezone?: string | null;
  /** Open Set up payments sheet (e.g. from Fully Executed contract → Lead Overview). */
  openSetupPayments?: boolean;
  /** Originating workspace for invoice-detail back nav (Lead or Client). */
  workspaceReturnTo?: string | null;
  /** Unbooked client workspace. Lead workspace keeps Mark as Booked in its header. */
  allowMarkBooked?: boolean;
}) {
  const router = useRouter();
  const [contractBusy, setContractBusy] = React.useState(false);
  const [selectOpen, setSelectOpen] = React.useState(false);
  const [termsOpen, setTermsOpen] = React.useState(false);
  const [proposalOpen, setProposalOpen] = React.useState(false);
  const [offerOpen, setOfferOpen] = React.useState(false);
  const [offerReviewOpen, setOfferReviewOpen] = React.useState(false);
  const [paymentsOpen, setPaymentsOpen] = React.useState(false);
  const [recordDepositOpen, setRecordDepositOpen] = React.useState(false);
  const [markBookedOpen, setMarkBookedOpen] = React.useState(false);
  const [bookingDraft, setBookingDraft] = React.useState<BookingConfirmationDraft | null>(null);
  const [bookingDraftError, setBookingDraftError] = React.useState<string | null>(null);
  const [bookingPending, startBooking] = React.useTransition();
  const [offerMessage, setOfferMessage] = React.useState("");
  const [acceptUrl, setAcceptUrl] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const selection = journey.selection;
  const businessToday = today ?? venueToday(venueTimezone);
  const depositInvoiceId = selection?.invoiceId ?? null;

  React.useEffect(() => {
    if (!openSetupPayments || !selection) return;
    setPaymentsOpen(true);
    // Position at the Booking Journey payment section after navigation from contract.
    const el = document.getElementById("booking-journey-payments");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [openSetupPayments, selection]);

  function handleCreateContract() {
    if (!selection || contractBusy) return;
    setContractBusy(true);
    void (async () => {
      try {
        const result = await prepareCreateContractAction({
          selectionId: selection.id,
          leadId,
          spaceId,
        });
        if (!result.ok) {
          toast.error(result.message);
          setContractBusy(false);
          return;
        }
        // Hard navigate. Do not refresh this Lead first — that refresh can
        // replace the page before assign runs, so the click appears to do nothing.
        window.location.assign(result.href);
      } catch (err) {
        setContractBusy(false);
        const message = err instanceof Error ? err.message : "";
        if (/Failed to find Server Action|Server Action .* was not found|older or newer deployment/i.test(message)) {
          toast.error("The app was updated. Stay on this page, reload once, then try Create contract again.");
        } else if (message.trim()) {
          toast.error(message);
        } else {
          toast.error("Could not open Create contract. Stay on this Lead and try again.");
        }
      }
    })();
  }

  function copyShareLink() {
    const token = selection?.acceptToken;
    if (!token) {
      toast.error("Create a share link first. Nothing has been emailed.");
      return;
    }
    const url = `${publicAppOrigin()}/offer/${token}`;
    void navigator.clipboard.writeText(url).then(
      () => toast.success("Link copied. This was not emailed."),
      () => toast.error("Could not copy the link."),
    );
  }

  function handleRecordDeposit() {
    if (!clientId) {
      toast.error("Create the client before recording a deposit.");
      return;
    }
    if (!depositInvoiceId) {
      toast.error("Set up payments before recording a deposit.");
      return;
    }
    // Open the shared offline payment-entry dialog — never one-click record.
    setRecordDepositOpen(true);
  }

  function handleMarkAccepted() {
    if (!selection) return;
    startTransition(async () => {
      try {
        const result = await markOfferAcceptedAction({
          selectionId: selection.id,
          leadId,
          clientId,
        });
        if (!result.ok) {
          toast.error(result.message ?? "Could not mark accepted.");
          return;
        }
        toast.success("Marked accepted.");
        router.refresh();
      } catch {
        toast.error("Could not mark accepted. Reload and try again.");
      }
    });
  }

  function handleWithdrawProposal() {
    const proposalId = journey.proposal?.id;
    if (!proposalId) return;
    startTransition(async () => {
      const result = await withdrawProposalAction({ proposalId, leadId, clientId });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success("Proposal withdrawn. Select the package to continue.");
      // Immediate next step for manual takeover when no venue package exists yet.
      if (!selection) setSelectOpen(true);
      router.refresh();
    });
  }

  function handleResendProposalEmail() {
    const proposalId = journey.proposal?.id;
    if (!proposalId) return;
    startTransition(async () => {
      const result = await resendProposalEmailAction({ proposalId, leadId, clientId });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      if (result.emailSubmitted) toast.success(result.emailMessage ?? "Proposal email submitted.");
      else toast.error(result.emailMessage ?? "The proposal email was not submitted.");
    });
  }

  function handleSendOffer() {
    if (!selection) return;
    startTransition(async () => {
      try {
        const result = await sendOfferAction({
          selectionId: selection.id,
          message: offerMessage,
          leadId,
          clientId,
        });
        if (!result.ok || !("acceptUrl" in result)) {
          toast.error(("message" in result && result.message) || "Could not create the share link.");
          return;
        }
        setAcceptUrl(result.acceptUrl);
        toast.success("Share link created. This was not emailed.");
        setOfferReviewOpen(false);
        setOfferOpen(true);
        router.refresh();
      } catch (err) {
        const message = err instanceof Error ? err.message : "";
        if (/Failed to find Server Action|Server Action .* was not found|older or newer deployment/i.test(message)) {
          toast.error("The app was updated — reload this page and try Create share link again.");
        } else {
          toast.error("Could not create the share link. Reload and try again.");
        }
      }
    });
  }

  return (
    <div className="space-y-4" id="booking-journey-payments">
      <CommercialFacts
        journey={journey}
        today={businessToday}
        contractPending={contractBusy}
        contractHref={selection ? contractEditorHref({
          selectionId: selection.id,
          clientId: selection.clientId ?? clientId,
          eventId: selection.eventId ?? eventId,
          leadId,
        }) : null}
        onSelectPackage={() => setSelectOpen(true)}
        onEditFinancialTerms={() => setTermsOpen(true)}
        onCreateProposal={() => setProposalOpen(true)}
        onPreviewProposal={() => setOfferReviewOpen(true)}
        onCreateShareLink={() => setOfferOpen(true)}
        onCopyShareLink={copyShareLink}
        onResendProposalEmail={journey.proposal?.id ? handleResendProposalEmail : undefined}
        onWithdrawProposal={
          journey.proposal && (journey.proposal.status === "sent" || journey.proposal.status === "selected")
            ? handleWithdrawProposal
            : undefined
        }
        withdrawPending={pending}
        onCreateContract={handleCreateContract}
        onSetupPayments={() => {
          if (selection) setPaymentsOpen(true);
        }}
        onRecordDeposit={handleRecordDeposit}
        onMarkBooked={allowMarkBooked && clientId ? () => {
          setBookingDraft(null);
          setBookingDraftError(null);
          setMarkBookedOpen(true);
          void getBookingConfirmationDraftForClientAction(clientId).then((loaded) => {
            if (!loaded.ok) {
              setBookingDraftError(loaded.message);
              return;
            }
            setBookingDraft(loaded.draft);
          });
        } : undefined}
        invoiceReturnTo={workspaceReturnTo}
      />

      {allowMarkBooked && clientId ? (
        <PipelineBookedConfirmDialog
          open={markBookedOpen}
          confirming={bookingPending}
          draft={bookingDraft}
          loadError={bookingDraftError}
          onCancel={() => {
            setMarkBookedOpen(false);
            setBookingDraft(null);
            setBookingDraftError(null);
          }}
          onConfirm={(occupancy: ConfirmedBookingOccupancy) => {
            startBooking(async () => {
              const result = await returnClientToBookedAction(clientId, occupancy);
              if (!result.ok) {
                toast.error(result.message ?? "Could not mark this client Booked.");
                return;
              }
              setMarkBookedOpen(false);
              // Same-path assign can leave the preparing workspace on screen.
              // The booked route is a new page and reads the saved booking.
              window.location.assign(`/clients/${clientId}/booked`);
            });
          }}
        />
      ) : null}

      {depositInvoiceId ? (
        <RecordOfflinePaymentDialog
          invoiceId={depositInvoiceId}
          open={recordDepositOpen}
          onOpenChange={setRecordDepositOpen}
          onRecorded={() => router.refresh()}
          acceptedMethods={journey.prefs.acceptedPaymentMethods}
          paymentFees={journey.prefs.paymentFees}
          venueTimezone={venueTimezone ?? null}
        />
      ) : null}

      <CreateProposalSheet
        open={proposalOpen}
        onOpenChange={setProposalOpen}
        packages={packages}
        leadId={leadId}
        clientId={clientId}
        eventId={eventId}
        eventType={eventType}
        guestCount={guestCount}
        spaceId={spaceId}
        venueName={journey.venueName}
        brand={journey.brand}
        defaultDepositPercent={journey.prefs.defaultDepositPercent}
        defaultDepositAmount={journey.prefs.defaultDepositAmount}
        initialPaymentMode={journey.prefs.initialPaymentMode}
        initialPaymentAppliesToBalance={journey.prefs.initialPaymentAppliesToBalance}
      />

      {selection && (
        <SelectionFinancialTermsSheet
          open={termsOpen}
          onOpenChange={setTermsOpen}
          selection={selection}
          useTaxes={journey.prefs.useTaxes}
          useDiscounts={journey.prefs.useDiscounts}
          defaultTaxPercent={journey.prefs.defaultTaxPercent}
          initialPaymentAppliesToBalance={journey.prefs.initialPaymentAppliesToBalance}
        />
      )}
      <SelectPackageSheet
        open={selectOpen}
        onOpenChange={setSelectOpen}
        packages={packages}
        leadId={leadId}
        clientId={clientId}
        eventId={eventId}
        defaultDepositPercent={journey.prefs.defaultDepositPercent}
        defaultDepositAmount={journey.prefs.defaultDepositAmount}
        initialPaymentMode={journey.prefs.initialPaymentMode}
        initialPaymentAppliesToBalance={journey.prefs.initialPaymentAppliesToBalance}
        initialPaymentRequired={journey.prefs.collectInitialPayment}
      />

      {selection && (
        <SetupPaymentsSheet
          open={paymentsOpen}
          onOpenChange={setPaymentsOpen}
          selection={selection}
          clientId={clientId}
          eventId={eventId}
          eventDate={eventDate}
          leadId={leadId}
          spaceId={spaceId}
          defaultScheduleStructure={journey.prefs.defaultSchedulePresetId ?? "deposit_remaining"}
          remainingBalanceMode={journey.prefs.remainingBalanceMode}
          customSchedule={journey.prefs.defaultCustomSchedule}
          paymentCollection={journey.prefs.paymentCollection}
          today={businessToday}
          returnTo={workspaceReturnTo}
        />
      )}

      <Sheet
        open={offerOpen}
        onOpenChange={(v) => {
          setOfferOpen(v);
          if (!v && !offerReviewOpen) {
            setAcceptUrl(null);
            setOfferMessage("");
          }
        }}
      >
        <SheetContent side="right" className="w-full sm:max-w-md">
          <SheetHeader className="mb-6">
            <SheetTitle>Share message</SheetTitle>
            <p className="text-sm text-muted-foreground">
              Optional note on {selection?.name}. Preview before creating a share link.
              Creating the link does not email it.
            </p>
          </SheetHeader>
          {selection && (
            <div className="mb-4 rounded-lg border border-border bg-muted/20 p-4 text-sm">
              <p className="font-medium text-heading">{selection.name}</p>
              <p>Package subtotal {formatCurrency(selection.packageAmount)}</p>
              {selection.discountAmount > 0 && (
                <p className="text-muted-foreground">
                  Discount −{formatCurrency(selection.discountAmount)}
                </p>
              )}
              {selection.taxApplied && selection.taxAmount > 0 ? (
                <p className="text-muted-foreground">
                  Tax {selection.taxRatePercent != null ? `${selection.taxRatePercent}% ` : ""}
                  {formatCurrency(selection.taxAmount)}
                </p>
              ) : (
                <p className="text-muted-foreground">Tax not applied</p>
              )}
              <p className="font-medium text-heading">
                Total amount due {formatCurrency(selection.totalAmount)}
              </p>
              {journey.prefs.collectInitialPayment && selection.depositAmount > 0 && (
              <p className="mt-1 text-muted-foreground">
                {journey.prefs.initialPaymentAppliesToBalance === false ? (
                  <>
                    Booking retainer {formatCurrency(selection.depositAmount)} (does not apply toward venue rental)
                  </>
                ) : (
                  <>
                    Deposit allocation {formatCurrency(selection.depositAmount)} (scheduled) · Remaining after deposit{" "}
                    {formatCurrency(remainingAmount(selection.totalAmount, selection.depositAmount))}
                  </>
                )}
              </p>
              )}
              {selection.includedItems.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                  {selection.includedItems.map((item, i) => (
                    <li key={`${item.description}-${i}`}>• {item.description}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="offer-message">Short message (optional)</Label>
            <Textarea
              id="offer-message"
              value={offerMessage}
              onChange={(e) => setOfferMessage(e.target.value)}
              rows={3}
              placeholder="We're so glad you chose the Garden Package…"
            />
          </div>
          {acceptUrl && (
            <div className="mt-4 rounded-lg border border-border bg-muted/20 p-3">
              <p className="text-xs text-muted-foreground mb-1">Share this link with the couple:</p>
              <p className="break-all text-sm text-heading">{acceptUrl}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={async () => {
                  await navigator.clipboard.writeText(acceptUrl);
                  toast.success("Link copied.");
                }}
              >
                Copy link
              </Button>
            </div>
          )}
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOfferOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => {
                setOfferReviewOpen(true);
                setOfferOpen(false);
              }}
              disabled={!selection}
            >
              Review
            </Button>
          </div>
          {selection && selection.status !== "accepted" && (
            <div className="mt-8 border-t border-border pt-4">
              <p className="text-xs text-muted-foreground">
                Internal exception — does not send anything to the couple.
              </p>
              <button
                type="button"
                className="mt-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
                disabled={pending}
                onClick={handleMarkAccepted}
              >
                Mark accepted (offline)
              </button>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {selection ? (
        <ArtifactReviewOverlay
          open={offerReviewOpen}
          eyebrow="Customer-facing preview"
          title={selection.name}
          onBack={() => {
            setOfferReviewOpen(false);
          }}
          primary={
            selection.status === "accepted" ? undefined : (
            <Button type="button" size="sm" onClick={handleSendOffer} disabled={pending}>
              {pending ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  Creating link…
                </>
              ) : (
                "Create share link"
              )}
            </Button>
            )
          }
        >
          <ProposalArtifact
            proposal={proposalViewFromSelection(selection, offerMessage, journey.brand)}
            context="venue-preview"
            eyebrow={selection.proposalId ? "Your proposal" : "Review and accept"}
            previewAcceptLabel={selection.proposalId ? "Accept proposal" : "Accept"}
          />
        </ArtifactReviewOverlay>
      ) : null}
    </div>
  );
}
