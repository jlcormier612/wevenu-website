/**
 * Shared invoice outbound context for payment-request and document-copy emails.
 * Publication (draft → sent) is the existing invoice lifecycle that makes
 * get_portal_payments / get_couple_documents return the schedule.
 */
import { createClient } from "@/integrations/supabase/server";
import { resolveAmountDueNow, pickNextOpenPaymentLine } from "@/lib/invoices/amount-due-now";
import { invoiceHumanLabel } from "@/lib/invoices/display-name";
import { getInvoice, updateInvoiceStatus } from "@/lib/invoices/service";
import type { InvoiceWithLineItems } from "@/lib/invoices/types";
import { getPaymentSchedule, getPaymentSchedules } from "@/lib/payments/service";
import { getCurrentVenue } from "@/lib/venue/service";

export type InvoiceOutboundScheduleLine = {
  id: string;
  label: string;
  amount: number;
  paidAmount?: number | null;
  refundedAmount?: number | null;
  dueDate: string | null;
  status: string;
  obligationKind?: string | null;
  sortOrder?: number;
};

export type InvoiceOutboundContext = {
  invoice: InvoiceWithLineItems;
  venueId: string;
  venueName: string;
  venueEmail: string | null;
  clientId: string;
  clientFirstName: string;
  clientLastName: string;
  clientEmail: string;
  invoiceLabel: string;
  scheduleLines: InvoiceOutboundScheduleLine[];
  dueNow: ReturnType<typeof resolveAmountDueNow>;
  dueNowLine: InvoiceOutboundScheduleLine | null;
  paidToDate: number;
  remainingAfter: number;
  /**
   * Pre-portal Invoice & Payment Plan page (financial access token).
   * Optional ?item= binds a currently payable installment for checkout.
   * Never a normal couple-portal Documents URL.
   */
  invoicePlanUrl: string | null;
};

const sendingPaymentRequest = new Set<string>();
const sendingDocumentCopy = new Set<string>();

/** Persisted after a successful Resend payment-request send (not document copy). */
export const PAYMENT_REQUEST_SOURCE_TYPE = "invoice_email";
export const DOCUMENT_COPY_SOURCE_TYPE = "invoice_document_copy";
/** Explicit revised plan send after Adjust invoice / payment plan — distinct from first payment request. */
export const INVOICE_PLAN_REVISION_SOURCE_TYPE = "invoice_plan_revision";

const sendingPlanRevision = new Set<string>();

export function beginOutboundSend(
  kind: "payment_request" | "document_copy" | "plan_revision",
  invoiceId: string,
): boolean {
  const lock =
    kind === "payment_request"
      ? sendingPaymentRequest
      : kind === "document_copy"
        ? sendingDocumentCopy
        : sendingPlanRevision;
  if (lock.has(invoiceId)) return false;
  lock.add(invoiceId);
  return true;
}

export function endOutboundSend(
  kind: "payment_request" | "document_copy" | "plan_revision",
  invoiceId: string,
): void {
  const lock =
    kind === "payment_request"
      ? sendingPaymentRequest
      : kind === "document_copy"
        ? sendingDocumentCopy
        : sendingPlanRevision;
  lock.delete(invoiceId);
}

type AdminLike = { from: (table: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Authoritative persisted signal that this invoice's payment request was
 * successfully sent via Resend. Distinct from invoice.status (shared with
 * document-copy publication) and from in-flight process locks.
 */
export async function hasSuccessfulPaymentRequestSend(
  supabase: AdminLike,
  opts: { venueId: string; invoiceId: string },
): Promise<boolean> {
  const { data, error } = await supabase
    .from("conversation_messages")
    .select("id")
    .eq("venue_id", opts.venueId)
    .contains("channel_metadata", {
      sourceType: PAYMENT_REQUEST_SOURCE_TYPE,
      sourceId: opts.invoiceId,
    })
    .in("status", ["accepted", "delivered", "opened", "clicked", "replied"])
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[hasSuccessfulPaymentRequestSend]", error);
    return false;
  }
  return Boolean(data?.id);
}

export async function publishInvoiceForCustomerAccess(invoiceId: string): Promise<
  { ok: true; invoice: InvoiceWithLineItems } | { ok: false; message: string }
> {
  const invoice = await getInvoice(invoiceId);
  if (!invoice) return { ok: false, message: "Invoice not found." };
  if (invoice.status !== "draft") return { ok: true, invoice };
  const published = await updateInvoiceStatus(invoiceId, "sent");
  if (!published.ok) return { ok: false, message: published.message ?? "Could not publish this invoice." };
  const refreshed = await getInvoice(invoiceId);
  if (!refreshed) return { ok: false, message: "Invoice not found." };
  return { ok: true, invoice: refreshed };
}

export async function loadInvoiceOutboundContext(
  invoiceId: string,
  opts: {
    publish: boolean;
  },
): Promise<{ ok: true; ctx: InvoiceOutboundContext } | { ok: false; message: string }> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Invoice or venue not found." };

  let invoice = await getInvoice(invoiceId);
  if (!invoice) return { ok: false, message: "Invoice or venue not found." };
  if (!invoice.clientId) return { ok: false, message: "Invoice has no linked client." };
  const clientId = invoice.clientId;

  if (opts.publish) {
    const published = await publishInvoiceForCustomerAccess(invoiceId);
    if (!published.ok) return published;
    invoice = published.invoice;
  }

  const supabase = await createClient();
  const { data: client } = await supabase.from("clients")
    .select("email, first_name, last_name")
    .eq("id", clientId)
    .maybeSingle<{ email: string | null; first_name: string; last_name: string }>();
  if (!client?.email) return { ok: false, message: "Client has no email address on file." };

  const schedules = (await getPaymentSchedules()).filter((s) => s.invoiceId === invoiceId);
  let scheduleLines: InvoiceOutboundScheduleLine[] = [];
  if (schedules.length > 0) {
    const detail = await getPaymentSchedule(schedules[0]!.id);
    scheduleLines = (detail?.lineItems ?? []).map((li) => ({
      id: li.id,
      amount: li.amount,
      paidAmount: li.paidAmount,
      refundedAmount: li.refundedAmount,
      dueDate: li.dueDate,
      status: li.status,
      label: li.label,
      obligationKind: li.obligationKind,
      sortOrder: li.sortOrder,
    }));
  }

  if (scheduleLines.length > 0) {
    const { assertRequestablePaymentPlan } = await import("@/lib/payments/reconcile-commitment");
    const gate = assertRequestablePaymentPlan({
      commitmentTotal: invoice.total,
      lines: scheduleLines,
    });
    if (!gate.ok && opts.publish) {
      return { ok: false, message: `${gate.title} ${gate.body}` };
    }
  }

  const { venueToday } = await import("@/lib/venue/timezone");
  const today = venueToday(venue.timezone);
  const dueNow = resolveAmountDueNow({
    balanceDue: invoice.balanceDue,
    scheduleLines,
    today,
    invoiceTotal: invoice.total,
  });
  const dueNowLine =
    dueNow.kind === "next_installment" && scheduleLines.length > 0
      ? pickNextOpenPaymentLine(scheduleLines)
      : null;
  const paidToDate = Math.max(0, invoice.total - invoice.balanceDue);
  const remainingAfter =
    dueNow.kind === "next_installment"
      ? Math.max(0, invoice.balanceDue - dueNow.amount)
      : invoice.balanceDue;

  const { publicAppOrigin } = await import("@/lib/env");
  let invoicePlanUrl: string | null = null;
  try {
    const { createPortalSession } = await import("@/lib/portal/service");
    // Each invoice email gets its own financial link. Invoice & Payment Plan
    // uses the financial-token experience only — never a couple Documents session.
    const financialSession = await createPortalSession(clientId, "Payment", "financial");
    if (financialSession?.accessToken) {
      const params = new URLSearchParams();
      params.set("invoice", invoiceId);
      if (dueNow.kind === "next_installment" && dueNowLine?.id) {
        params.set("item", dueNowLine.id);
      }
      invoicePlanUrl = `${publicAppOrigin()}/p/${financialSession.accessToken}?${params.toString()}`;
    }
  } catch {
    /* email still sends without link */
  }

  const invoiceLabel = invoiceHumanLabel({
    displayName: invoice.displayName,
    invoiceNumber: invoice.invoiceNumber,
  });

  return {
    ok: true,
    ctx: {
      invoice,
      venueId: venue.id,
      venueName: venue.name,
      venueEmail: venue.email ?? null,
      clientId,
      clientFirstName: client.first_name,
      clientLastName: client.last_name,
      clientEmail: client.email,
      invoiceLabel,
      scheduleLines,
      dueNow,
      dueNowLine,
      paidToDate,
      remainingAfter,
      invoicePlanUrl,
    },
  };
}

export function dueDateLabelFromContext(ctx: InvoiceOutboundContext): string | null {
  if (ctx.dueNow.kind === "next_installment" && ctx.dueNow.dueDate) {
    return new Date(ctx.dueNow.dueDate + "T12:00:00").toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  }
  if (ctx.invoice.dueDate) {
    return new Date(ctx.invoice.dueDate + "T12:00:00").toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  }
  return null;
}
