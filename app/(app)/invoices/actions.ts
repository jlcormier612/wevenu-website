"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/integrations/supabase/server";
import {
  addLineItem,
  applyPostPaymentCredit,
  createAmendedInvoice,
  createInvoice,
  creditIssuedInvoiceOverpayment,
  dismissEventOrderDrift,
  removeLineItem,
  revertInvoiceToDraft,
  reviseIssuedInvoiceAddLine,
  reviseIssuedInvoiceRemoveLine,
  reviseIssuedInvoiceUpdateLine,
  updateInvoiceDisplayName,
  updateInvoiceStatus,
} from "@/lib/invoices/service";
import {
  listInvoiceOfflineInstallments,
  recordOfflineInstallmentPayment,
} from "@/lib/payments/service";
import type { OfflinePaymentRecordResult } from "@/lib/payments/types";
import type {
  AddLineItemResult,
  CreateInvoiceResult,
  InvoiceActionResult,
  InvoiceInput,
  InvoiceLineItemInput,
  InvoiceStatus,
} from "@/lib/invoices/types";
import { sendEmail } from "@/lib/email/send";
import { emailBrandFromVenue } from "@/lib/email/venue-brand";
import { buildInvoiceAndPaymentPlanEmail } from "@/lib/invoices/invoice-and-payment-plan-email";
import {
  beginOutboundSend,
  dueDateLabelFromContext,
  endOutboundSend,
  hasSuccessfulPaymentRequestSend,
  INVOICE_PLAN_REVISION_SOURCE_TYPE,
  loadInvoiceOutboundContext,
  PAYMENT_REQUEST_SOURCE_TYPE,
  type InvoiceOutboundContext,
} from "@/lib/invoices/outbound";
import { getCurrentVenue } from "@/lib/venue/service";
import type { EmailVenueBrand } from "@/lib/email/venue-brand";
import { venueOnlinePaymentsReady } from "@/lib/invoices/online-payment-instructions";
import type { Venue } from "@/lib/venue/types";

const INVOICE_ALREADY_SENT =
  "This invoice and payment plan was already sent."

export async function createInvoiceAction(input: InvoiceInput): Promise<CreateInvoiceResult> {
  const result = await createInvoice(input);
  if (result.ok) { revalidatePath("/invoices"); revalidatePath(`/clients/${input.clientId}`); }
  return result;
}

export async function addLineItemAction(invoiceId: string, input: InvoiceLineItemInput): Promise<AddLineItemResult> {
  const result = await addLineItem(invoiceId, input);
  if (result.ok) {
    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath("/payments");
  }
  return result;
}

export async function reviseIssuedInvoiceAddLineAction(
  invoiceId: string,
  input: InvoiceLineItemInput,
): Promise<AddLineItemResult> {
  const result = await reviseIssuedInvoiceAddLine(invoiceId, input);
  if (result.ok) {
    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath("/payments");
  }
  return result;
}

export async function reviseIssuedInvoiceRemoveLineAction(
  invoiceId: string,
  itemId: string,
): Promise<InvoiceActionResult> {
  const result = await reviseIssuedInvoiceRemoveLine(invoiceId, itemId);
  if (result.ok) {
    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath("/payments");
  }
  return result;
}

export async function reviseIssuedInvoiceUpdateLineAction(
  invoiceId: string,
  itemId: string,
  input: { description: string; quantity: string; unitPrice: string },
): Promise<InvoiceActionResult> {
  const result = await reviseIssuedInvoiceUpdateLine(invoiceId, itemId, input);
  if (result.ok) {
    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath("/payments");
  }
  return result;
}

export async function creditIssuedInvoiceOverpaymentAction(
  invoiceId: string,
  input: { amount: number; description: string },
): Promise<InvoiceActionResult> {
  const result = await creditIssuedInvoiceOverpayment(invoiceId, input);
  if (result.ok) revalidatePath(`/invoices/${invoiceId}`);
  return result;
}

export async function removeLineItemAction(invoiceId: string, itemId: string): Promise<InvoiceActionResult> {
  const result = await removeLineItem(invoiceId, itemId);
  if (result.ok) {
    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath("/payments");
  }
  return result;
}

export async function updateInvoiceStatusAction(invoiceId: string, status: InvoiceStatus): Promise<InvoiceActionResult> {
  const result = await updateInvoiceStatus(invoiceId, status);
  if (result.ok) revalidatePath(`/invoices/${invoiceId}`);
  return result;
}

/** Presentation-only — never changes invoice_number or payment references. */
export async function updateInvoiceDisplayNameAction(
  invoiceId: string,
  displayName: string,
): Promise<InvoiceActionResult> {
  const result = await updateInvoiceDisplayName(invoiceId, displayName);
  if (result.ok) {
    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath("/invoices");
  }
  return result;
}

/** Booking Financial Architecture Phase 3b — "Dismiss for now" on the drift banner. */
export async function dismissEventOrderDriftAction(invoiceId: string): Promise<InvoiceActionResult> {
  const result = await dismissEventOrderDrift(invoiceId);
  if (result.ok) revalidatePath(`/invoices/${invoiceId}`);
  return result;
}

/** Booking Financial Architecture Phase 3c — "Update Draft Invoice" on the drift banner. */
export async function revertInvoiceToDraftAction(invoiceId: string): Promise<InvoiceActionResult> {
  const result = await revertInvoiceToDraft(invoiceId);
  if (result.ok) revalidatePath(`/invoices/${invoiceId}`);
  return result;
}

/** Booking Financial Architecture Phase 3c — "Create Amended Invoice" on the drift banner. */
export async function createAmendedInvoiceAction(originalInvoiceId: string): Promise<CreateInvoiceResult> {
  const result = await createAmendedInvoice(originalInvoiceId);
  if (result.ok) { revalidatePath(`/invoices/${originalInvoiceId}`); revalidatePath(`/invoices/${result.invoiceId}`); revalidatePath("/invoices"); }
  return result;
}

/** Post-payment credit on an issued invoice — does not rewrite paid installments. */
export async function applyPostPaymentCreditAction(
  invoiceId: string,
  input: { amount: number; description: string },
): Promise<InvoiceActionResult> {
  const result = await applyPostPaymentCredit(invoiceId, input);
  if (result.ok) {
    revalidatePath(`/invoices/${invoiceId}`);
    revalidatePath("/payments");
  }
  return result;
}

export type InvoiceAndPaymentPlanPreview = {
  recipient: string;
  clientName: string;
  venueName: string;
  subject: string;
  amountDueNow: string | null;
  dueDate: string | null;
  totalContracted: string;
  paidToDate: string;
  remainingBalance: string;
  invoicePlanUrl: string | null;
  payableNow: boolean;
  /** True only when the client page can start online checkout. */
  onlinePaymentsReady: boolean;
  /** Remaining / open schedule lines as the client-facing email will show them. */
  scheduleLines: Array<{
    label: string;
    amount: number;
    dueDate: string | null;
    status: string;
  }>;
};

export async function paymentRequestAlreadySentAction(
  invoiceId: string,
): Promise<{ ok: true; alreadySent: boolean } | InvoiceActionResult> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Invoice or venue not found." };
  const { createAdminClient } = await import("@/integrations/supabase/admin");
  const alreadySent = await hasSuccessfulPaymentRequestSend(createAdminClient(), {
    venueId: venue.id,
    invoiceId,
  });
  return { ok: true, alreadySent };
}

function emailFromContext(ctx: InvoiceOutboundContext, brand: EmailVenueBrand) {
  return buildInvoiceAndPaymentPlanEmail({
    clientFirstName: ctx.clientFirstName,
    clientEmail: ctx.clientEmail,
    clientName: `${ctx.clientFirstName} ${ctx.clientLastName}`.trim(),
    venueName: ctx.venueName,
    venueEmail: ctx.venueEmail,
    invoiceLabel: ctx.invoiceLabel,
    invoiceNumber: ctx.invoice.invoiceNumber,
    eventDate: ctx.invoice.eventDate,
    eventName: ctx.invoice.eventName,
    totalContracted: ctx.invoice.total,
    paidToDate: ctx.paidToDate,
    balanceDue: ctx.invoice.balanceDue,
    dueNow: ctx.dueNow,
    dueDateLabel: dueDateLabelFromContext(ctx),
    remainingAfter: ctx.remainingAfter,
    scheduleLines: ctx.scheduleLines,
    invoicePlanUrl: ctx.invoicePlanUrl,
    brand,
  });
}

function previewFromEmail(
  ctx: InvoiceOutboundContext,
  email: ReturnType<typeof buildInvoiceAndPaymentPlanEmail>,
  venue: Venue,
): InvoiceAndPaymentPlanPreview {
  return {
    recipient: email.recipient,
    clientName: email.clientName,
    venueName: email.venueName,
    subject: email.subject,
    amountDueNow: email.amountDueNow,
    dueDate: email.dueDate,
    totalContracted: email.totalContracted,
    paidToDate: email.paidToDate,
    remainingBalance: email.remainingBalance,
    invoicePlanUrl: email.invoicePlanUrl,
    payableNow: ctx.dueNow.kind === "next_installment",
    onlinePaymentsReady: venueOnlinePaymentsReady(venue),
    scheduleLines: ctx.scheduleLines.map((l) => ({
      label: l.label,
      amount: l.amount,
      dueDate: l.dueDate,
      status: l.status,
    })),
  };
}

export async function previewInvoiceAndPaymentPlanAction(
  invoiceId: string,
): Promise<
  | { ok: true; preview: InvoiceAndPaymentPlanPreview; alreadySent: boolean }
  | InvoiceActionResult
> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Invoice or venue not found." };
  const { createAdminClient } = await import("@/integrations/supabase/admin");
  const alreadySent = await hasSuccessfulPaymentRequestSend(createAdminClient(), {
    venueId: venue.id,
    invoiceId,
  });
  if (alreadySent) {
    return { ok: false, message: INVOICE_ALREADY_SENT };
  }
  const loaded = await loadInvoiceOutboundContext(invoiceId, {
    publish: false,
  });
  if (!loaded.ok) return loaded;
  const email = emailFromContext(loaded.ctx, emailBrandFromVenue(venue));
  return { ok: true, preview: previewFromEmail(loaded.ctx, email, venue), alreadySent: false };
}

export async function sendInvoiceAndPaymentPlanAction(
  invoiceId: string,
): Promise<{ ok: true; method: "resend" | "mailto"; mailtoUrl?: string } | InvoiceActionResult> {
  if (!beginOutboundSend("payment_request", invoiceId)) {
    return { ok: false, message: "This invoice and payment plan is already sending." };
  }
  try {
    const venue = await getCurrentVenue();
    if (!venue) return { ok: false, message: "Invoice or venue not found." };
    const { createAdminClient } = await import("@/integrations/supabase/admin");
    const admin = createAdminClient();
    if (await hasSuccessfulPaymentRequestSend(admin, { venueId: venue.id, invoiceId })) {
      return { ok: false, message: INVOICE_ALREADY_SENT };
    }
    const loaded = await loadInvoiceOutboundContext(invoiceId, {
      publish: true,
    });
    if (!loaded.ok) return loaded;
    const email = emailFromContext(loaded.ctx, emailBrandFromVenue(venue));
    const { resolveVenueCoupleThreadId } = await import("@/lib/conversations/resolve-couple-thread");
    const threadId = await resolveVenueCoupleThreadId(admin, loaded.ctx.venueId, {
      clientId: loaded.ctx.clientId,
    });
    const result = await sendEmail({
      to: email.to,
      subject: email.subject,
      text: email.text,
      html: email.html,
      replyTo: email.replyTo,
      threadId: threadId ?? undefined,
      venueName: venue.name,
      venueId: venue.id,
      category: "payment_notice",
      priority: "critical",
    });
    if (result.ok && result.method === "resend") {
      const { recordExternalClientOutbound } = await import("@/lib/conversations/record-external-outbound");
      const recorded = await recordExternalClientOutbound(admin, {
        venueId: loaded.ctx.venueId,
        clientId: loaded.ctx.clientId,
        channel: "email",
        body: email.text,
        providerId: result.providerId ?? null,
        status: "accepted",
        sourceType: PAYMENT_REQUEST_SOURCE_TYPE,
        sourceId: invoiceId,
      });
      if (!recorded.ok) {
        console.error("[sendInvoiceAndPaymentPlanAction] conversation record failed", recorded);
      }
      revalidatePath(`/invoices/${invoiceId}`);
      revalidatePath(`/clients/${loaded.ctx.clientId}`);
      revalidatePath("/payments");
      revalidatePath("/documents");
    }
    return result;
  } finally {
    endOutboundSend("payment_request", invoiceId);
  }
}

/**
 * Preview a revised invoice / payment plan after Adjust — allowed even when
 * the original payment request was already sent. Uses the same materialization
 * as the client email.
 */
export async function previewRevisedInvoiceAndPaymentPlanAction(
  invoiceId: string,
): Promise<
  | { ok: true; preview: InvoiceAndPaymentPlanPreview; alreadySent: boolean }
  | InvoiceActionResult
> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Invoice or venue not found." };
  const loaded = await loadInvoiceOutboundContext(invoiceId, { publish: false });
  if (!loaded.ok) return loaded;
  if (loaded.ctx.invoice.status !== "sent" && loaded.ctx.invoice.status !== "partially_paid" && loaded.ctx.invoice.status !== "paid") {
    return { ok: false, message: "Only a sent, partially paid, or paid invoice can send a revised plan." };
  }
  const email = emailFromContext(loaded.ctx, emailBrandFromVenue(venue));
  const { createAdminClient } = await import("@/integrations/supabase/admin");
  const alreadySent = await hasSuccessfulPaymentRequestSend(createAdminClient(), {
    venueId: venue.id,
    invoiceId,
  });
  return { ok: true, preview: previewFromEmail(loaded.ctx, email, venue), alreadySent };
}

/**
 * Explicit send of a revised collection arrangement. Distinct sourceType from
 * the first payment-request send so send-once on invoice_email remains intact.
 */
export async function sendRevisedInvoiceAndPaymentPlanAction(
  invoiceId: string,
): Promise<{ ok: true; method: "resend" | "mailto"; mailtoUrl?: string } | InvoiceActionResult> {
  if (!beginOutboundSend("plan_revision", invoiceId)) {
    return { ok: false, message: "This revised invoice and payment plan is already sending." };
  }
  try {
    const venue = await getCurrentVenue();
    if (!venue) return { ok: false, message: "Invoice or venue not found." };
    const loaded = await loadInvoiceOutboundContext(invoiceId, { publish: true });
    if (!loaded.ok) return loaded;
    if (loaded.ctx.invoice.status !== "sent" && loaded.ctx.invoice.status !== "partially_paid" && loaded.ctx.invoice.status !== "paid") {
      return { ok: false, message: "Only a sent, partially paid, or paid invoice can send a revised plan." };
    }
    const email = emailFromContext(loaded.ctx, emailBrandFromVenue(venue));
    const revisedSubject = email.subject.startsWith("Updated:")
      ? email.subject
      : `Updated: ${email.subject}`;
    const { createAdminClient } = await import("@/integrations/supabase/admin");
    const admin = createAdminClient();
    const { resolveVenueCoupleThreadId } = await import("@/lib/conversations/resolve-couple-thread");
    const threadId = await resolveVenueCoupleThreadId(admin, loaded.ctx.venueId, {
      clientId: loaded.ctx.clientId,
    });
    const result = await sendEmail({
      to: email.to,
      subject: revisedSubject,
      text: email.text,
      html: email.html,
      replyTo: email.replyTo,
      threadId: threadId ?? undefined,
      venueName: venue.name,
      venueId: venue.id,
      category: "payment_notice",
      priority: "critical",
    });
    if (result.ok && result.method === "resend") {
      const { recordExternalClientOutbound } = await import("@/lib/conversations/record-external-outbound");
      const recorded = await recordExternalClientOutbound(admin, {
        venueId: loaded.ctx.venueId,
        clientId: loaded.ctx.clientId,
        channel: "email",
        body: email.text,
        providerId: result.providerId ?? null,
        status: "accepted",
        sourceType: INVOICE_PLAN_REVISION_SOURCE_TYPE,
        sourceId: invoiceId,
      });
      if (!recorded.ok) {
        console.error("[sendRevisedInvoiceAndPaymentPlanAction] conversation record failed", recorded);
      }
      revalidatePath(`/invoices/${invoiceId}`);
      revalidatePath(`/clients/${loaded.ctx.clientId}`);
      revalidatePath("/payments");
      revalidatePath("/documents");
    }
    return result;
  } finally {
    endOutboundSend("plan_revision", invoiceId);
  }
}

/** @deprecated Canonical send is sendInvoiceAndPaymentPlanAction. */
export async function sendInvoiceEmailAction(
  invoiceId: string,
): Promise<{ ok: true; method: "resend" | "mailto"; mailtoUrl?: string } | InvoiceActionResult> {
  return sendInvoiceAndPaymentPlanAction(invoiceId);
}

/** @deprecated Canonical send is sendInvoiceAndPaymentPlanAction. */
export async function sendInvoiceDocumentCopyAction(
  invoiceId: string,
): Promise<{ ok: true; method: "resend" | "mailto"; mailtoUrl?: string } | InvoiceActionResult> {
  return sendInvoiceAndPaymentPlanAction(invoiceId);
}

/** @deprecated Canonical preview is previewInvoiceAndPaymentPlanAction. */
export async function previewPaymentRequestAction(
  invoiceId: string,
): Promise<
  | { ok: true; preview: InvoiceAndPaymentPlanPreview; alreadySent: boolean }
  | InvoiceActionResult
> {
  return previewInvoiceAndPaymentPlanAction(invoiceId);
}

/** @deprecated Canonical preview is previewInvoiceAndPaymentPlanAction. */
export async function previewInvoiceDocumentCopyAction(
  invoiceId: string,
): Promise<{ ok: true; preview: InvoiceAndPaymentPlanPreview } | InvoiceActionResult> {
  const result = await previewInvoiceAndPaymentPlanAction(invoiceId);
  if (!result.ok) return result;
  if (!("preview" in result)) {
    return { ok: false, message: "Could not prepare this invoice and payment plan." };
  }
  return { ok: true, preview: result.preview };
}

/** Open installments for the deliberate offline recording dialog. */
export async function listInvoiceOfflineInstallmentsAction(invoiceId: string) {
  return listInvoiceOfflineInstallments(invoiceId);
}

/**
 * Record offline payment against an explicit installment.
 * Replaces the former one-click recordInvoiceInstallmentReceivedAction.
 */
export async function recordOfflineInstallmentPaymentAction(input: {
  invoiceId: string;
  scheduleId: string;
  itemId: string;
  paidAmount: string;
  paymentMethod: string;
  referenceNumber?: string;
  paidDate: string;
  notes?: string;
  idempotencyKey?: string;
  methodFeeAmount?: number;
  methodFeeKind?: "card" | "venmo_zelle" | null;
}): Promise<
  | { ok: true; offlineRecord?: OfflinePaymentRecordResult }
  | { ok: false; message: string }
> {
  const result = await recordOfflineInstallmentPayment({
    invoiceId: input.invoiceId,
    scheduleId: input.scheduleId,
    itemId: input.itemId,
    paidAmount: input.paidAmount,
    paymentMethod: input.paymentMethod,
    referenceNumber: input.referenceNumber,
    paidDate: input.paidDate,
    notes: input.notes,
    idempotencyKey: input.idempotencyKey,
    methodFeeAmount: input.methodFeeAmount,
    methodFeeKind: input.methodFeeKind,
  });
  if (!result.ok) {
    const message = "message" in result && result.message
      ? result.message
      : result.errors
        ? Object.values(result.errors)[0] ?? "Could not record this payment."
        : "Could not record this payment.";
    return { ok: false, message };
  }
  revalidatePath(`/invoices/${input.invoiceId}`);
  revalidatePath("/invoices");
  revalidatePath(`/payments/${input.scheduleId}`);
  revalidatePath("/payments");
  revalidatePath("/clients");
  return { ok: true, offlineRecord: result.offlineRecord };
}
