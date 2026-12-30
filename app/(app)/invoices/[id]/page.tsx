import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { InvoiceDetail } from "@/components/invoices/invoice-detail";
import { isEmailConfigured } from "@/lib/email/send";
import { createAdminClient } from "@/integrations/supabase/admin";
import { createClient } from "@/integrations/supabase/server";
import { resolveAmountDueNow } from "@/lib/invoices/amount-due-now";
import { hasSuccessfulPaymentRequestSend } from "@/lib/invoices/outbound";
import { getEventOrderDrift, getInvoice } from "@/lib/invoices/service";
import { getPackages } from "@/lib/packages/service";
import {
  computeCancelledPlanAmount,
  computeInvoiceBalanceDue,
  computeNetPaid,
} from "@/lib/payments/invoice-balance";
import { collectedFromActivity, invoiceDisplayBalance } from "@/lib/invoices/activity-history";
import { listInvoiceActivity } from "@/lib/invoices/activity-history-load";
import { getPaymentSchedule, getPaymentSchedules } from "@/lib/payments/service";
import { isQuickBooksConnected, visibleQuickBooksSyncStatus } from "@/lib/quickbooks/display-status";
import { getLastSyncError } from "@/lib/quickbooks/repository";
import { safeInvoiceReturnPath } from "@/lib/invoices/return-path";
import { safePaymentScheduleReturnPath } from "@/lib/payments/starters";
import { getClient } from "@/lib/clients/service";
import { getCurrentVenue } from "@/lib/venue/service";
import { venueToday } from "@/lib/venue/timezone";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ returnTo?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const inv = await getInvoice(id);
  if (!inv) return { title: "Invoice not found" };
  return { title: `${inv.invoiceNumber} · ${inv.clientName ?? "Invoice"}` };
}

export default async function InvoiceDetailPage({ params, searchParams }: Props) {
  const { id } = await params;
  const { returnTo: returnToRaw } = await searchParams;
  const [invoice, packages, scheduleSummaries, venue] = await Promise.all([
    getInvoice(id),
    getPackages(true),
    getPaymentSchedules(),
    getCurrentVenue(),
  ]);
  if (!invoice || !venue) notFound();
  const activity = await listInvoiceActivity(invoice.id);
  const hasImportActivity = activity.length > 0;
  const returnTo = safeInvoiceReturnPath(returnToRaw);
  const returnToPaymentSchedule = safePaymentScheduleReturnPath(returnToRaw);
  const linkedSummary = scheduleSummaries.find((s) => s.invoiceId === invoice.id) ?? null;
  const linked = linkedSummary ? await getPaymentSchedule(linkedSummary.id) : null;
  // Authoritative balance = total − cancelled − net retained (same as DB trigger + reconcile).
  const scheduleBalance = linked
    ? computeInvoiceBalanceDue(invoice.total, linked.lineItems)
    : null;
  const balanceDue = invoiceDisplayBalance({
    storedBalance: invoice.balanceDue,
    scheduleBalance,
    hasImportActivity,
  });
  const quickBooksConnected = await isQuickBooksConnected(await createClient(), venue.id);
  const invoiceView = {
    ...invoice,
    balanceDue,
    quickbooksSyncStatus: visibleQuickBooksSyncStatus(invoice.quickbooksSyncStatus, quickBooksConnected),
  };
  const quickBooksError = invoiceView.quickbooksSyncStatus === "failed"
    ? await getLastSyncError(await createClient(), "invoice", invoice.id)
    : null;
  const amountDueNow = resolveAmountDueNow({
    balanceDue,
    scheduleLines: linked
      ? linked.lineItems.map((i) => ({
          amount: i.amount,
          paidAmount: i.paidAmount,
          dueDate: i.dueDate,
          status: i.status,
          label: i.label,
          obligationKind: i.obligationKind,
          sortOrder: i.sortOrder,
        }))
      : null,
    today: venueToday(venue.timezone),
    invoiceTotal: invoiceView.total,
    amountPaid: linked ? undefined : Math.max(0, invoiceView.total - balanceDue),
  });
  const paidToDate = hasImportActivity
    ? collectedFromActivity(activity)
    : linked
      ? computeNetPaid(linked.lineItems)
      : null;
  const cancelledPlanAmount = linked ? computeCancelledPlanAmount(linked.lineItems) : 0;
  // Booking Financial Architecture Phase 3b — null for any invoice that
  // isn't sent+Event-Order-linked, or that has no undismissed drift.
  const eventOrderDrift = await getEventOrderDrift(id);
  const paymentRequestAlreadySent = await hasSuccessfulPaymentRequestSend(
    createAdminClient(),
    { venueId: venue.id, invoiceId: invoice.id },
  );
  const linkedClient = invoice.clientId ? await getClient(invoice.clientId) : null;
  const leadId = linkedClient?.leadId ?? null;
  const relationshipBooked = Boolean(invoice.bookedAt);
  return (
    <InvoiceDetail
      invoice={invoiceView}
      quickBooksError={quickBooksError}
      packages={packages}
      eventOrderDrift={eventOrderDrift}
      emailConfigured={isEmailConfigured()}
      returnTo={returnTo}
      leadId={leadId}
      relationshipBooked={relationshipBooked}
      returnToPaymentSchedule={returnToPaymentSchedule}
      amountDueNow={amountDueNow}
      paidToDate={paidToDate}
      cancelledPlanAmount={cancelledPlanAmount}
      venue={venue}
      paymentRequestAlreadySent={paymentRequestAlreadySent}
      linkedScheduleId={linked?.id ?? null}
      scheduleLines={
        linked
          ? linked.lineItems.map((i) => ({
              id: i.id,
              label: i.label,
              amount: i.amount,
              dueDate: i.dueDate,
              status: i.status,
              obligationKind: i.obligationKind,
              paidAmount: i.paidAmount,
              refundedAmount: i.refundedAmount,
              stripeCheckoutSessionId: i.stripeCheckoutSessionId,
              stripePaymentIntentId: i.stripePaymentIntentId,
            }))
          : null
      }
      scheduleNotes={linked?.notes ?? null}
      activity={activity}
      scheduleTiming={
        linked
          ? {
              eventDate: invoiceView.eventDate,
              bookingDate: invoiceView.bookedAt,
              executedAt: null,
              today: venueToday(venue.timezone),
            }
          : null
      }
    />
  );
}
