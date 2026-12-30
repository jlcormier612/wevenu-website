/**
 * Invoice print document — no sidebar, branded with venue logo and colors.
 * Follows the print-via-browser pattern used for day-of sheets and floor plans.
 * Presentation polish only — totals come from the canonical invoice / payment system.
 */

import { formatCurrency, invoiceStatusLabel, lineItemTypeLabel, taxableAmountBeforeTax } from "@/lib/invoices/constants";
import { formatPhoneDisplay } from "@/lib/sms/phone";
import type { AmountDueNowResult } from "@/lib/invoices/amount-due-now";
import {
  customerFacingPaymentInstructions,
  customerFacingVenueDisplayName,
  customerFacingVenueNote,
  isSystemBookingCommitmentNote,
} from "@/lib/invoices/customer-facing-notes";
import type { InvoiceWithLineItems } from "@/lib/invoices/types";
import { paymentMilestoneDescription } from "@/lib/payments/starters";
import type { PaymentObligationKind } from "@/lib/payments/types";
import { resolvePrintBrandInk } from "@/lib/collateral/print-brand";
import type { Venue } from "@/lib/venue/types";
import {
  paymentInstructionsForCheckoutState,
  venueOnlinePaymentsReady,
} from "@/lib/invoices/online-payment-instructions";
import { portalLineKept } from "@/lib/portal/payment-line-display";

export type InvoicePrintMilestone = {
  label: string;
  obligationKind: PaymentObligationKind | null;
};

export type InvoicePrintScheduleLine = {
  label: string;
  amount: number;
  dueDate: string | null;
  status: string;
  obligationKind?: PaymentObligationKind | null;
  paidAmount?: number | null;
  refundedAmount?: number | null;
};

export function InvoicePrintDocument({
  invoice,
  venue,
  milestone = null,
  amountDueNow = null,
  paidToDateOverride = null,
  cancelledPlanAmount = 0,
  scheduleLines = null,
  paymentInstructions = null,
  venuePaymentInstructions = null,
}: {
  invoice: InvoiceWithLineItems;
  venue: Venue;
  /** Next unpaid schedule item, when a linked Payment Plan exists. */
  milestone?: InvoicePrintMilestone | null;
  amountDueNow?: AmountDueNowResult | null;
  /** Net retained collections when a linked schedule exists (refund-aware). */
  paidToDateOverride?: number | null;
  cancelledPlanAmount?: number;
  /** Complete payment plan — every installment, amount, due date, status. */
  scheduleLines?: InvoicePrintScheduleLine[] | null;
  /** Per-schedule / invoice override instructions. */
  paymentInstructions?: string | null;
  /** Venue Payment Collection Preferences — client-facing instructions. */
  venuePaymentInstructions?: string | null;
}) {
  // Prefer branding frozen at send time; pre-existing sent invoices without a
  // snapshot fall back to live venue branding (documented — no silent backfill).
  const snap = invoice.brandingSnapshot;
  const brandSource = snap
    ? {
        primaryColor: snap.primaryColor,
        secondaryColor: snap.secondaryColor,
        accentColor: snap.accentColor,
        neutralColor: snap.neutralColor,
      }
    : venue;
  const brand = resolvePrintBrandInk(brandSource);
  const primaryColor = brand.primary;
  const secondaryColor = brand.secondaryOnWhite;
  const accentOnNeutral = brand.accentOnNeutral;
  const accentOnWhite = brand.accentOnWhite;
  const neutralColor = brand.neutral;
  const onPrimary = brand.onPrimary;
  const mutedOnNeutral = brand.mutedOnNeutral;
  const hasDiscount = invoice.discountAmount > 0;
  const hasTax = invoice.taxAmount > 0;
  const paidToDate = paidToDateOverride != null
    ? paidToDateOverride
    : Math.max(0, invoice.total - invoice.balanceDue);
  const invoiceVoided = invoice.status === "void";
  const dueNowAmount =
    !invoiceVoided && amountDueNow?.kind === "next_installment" ? amountDueNow.amount : null;
  const showDueNowHero = dueNowAmount != null && dueNowAmount > 0;
  const venueDisplayName = snap?.businessName ?? snap?.name ?? venue.businessName ?? venue.name;
  const logoUrl = snap?.logoUrl ?? venue.logoUrl;
  const displayName = snap?.name ?? venue.name;
  const email = snap?.email ?? venue.email;
  const phoneRaw = snap?.phone ?? venue.phone;
  const phone = phoneRaw ? formatPhoneDisplay(phoneRaw) : phoneRaw;
  const website = snap?.website ?? venue.website;

  const addressParts = snap
    ? [
        snap.addressLine1,
        snap.addressLine2,
        snap.city && snap.stateRegion ? `${snap.city}, ${snap.stateRegion} ${snap.postalCode ?? ""}`.trim() : null,
        snap.country && snap.country !== "United States" ? snap.country : null,
      ].filter(Boolean)
    : [
        venue.addressLine1,
        venue.addressLine2,
        venue.city && venue.stateRegion ? `${venue.city}, ${venue.stateRegion} ${venue.postalCode ?? ""}`.trim() : null,
        venue.country !== "United States" ? venue.country : null,
      ].filter(Boolean);

  // Guided setup writes `${package} — booking commitment` into invoice.notes for
  // internal recovery — that is system metadata, not payment instructions or a
  // venue-authored customer note. Never present it twice (or at all) as either.
  const resolvedPaymentInstructions = paymentInstructionsForCheckoutState(
    customerFacingPaymentInstructions({
      scheduleNotes: isSystemBookingCommitmentNote(paymentInstructions)
        ? null
        : paymentInstructions,
      invoiceNotes: invoice.notes,
      venuePaymentInstructions,
    }),
    venueOnlinePaymentsReady(venue),
  );
  const venueAuthoredNote = customerFacingVenueNote({
    invoiceNotes: invoice.notes,
    paymentInstructions: resolvedPaymentInstructions,
  });
  const notesFromVenueName = customerFacingVenueDisplayName({
    name: snap?.name ?? venue.name,
    businessName: snap?.businessName ?? venue.businessName,
  });

  return (
    <div className="min-h-screen bg-white font-sans text-black print:text-black">
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div style={{ backgroundColor: primaryColor, color: onPrimary }} className="px-12 py-8">
        <div className="flex items-start justify-between gap-6">
          <div className="flex items-center gap-4">
            {logoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt={displayName}
                className="h-12 w-12 rounded-lg object-contain"
                style={{ background: "rgba(255,255,255,0.15)" }} />
            )}
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest opacity-70">Invoice & Payment Plan</p>
              <p className="mt-0.5 text-2xl font-bold">{displayName}</p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-2xl font-bold tracking-wide">{invoice.invoiceNumber}</p>
            <p className="text-sm opacity-70 mt-1">{invoiceStatusLabel(invoice.status)}</p>
          </div>
        </div>
      </div>

      {/* ── Amount Due Now ─────────────────────────────────────────────── */}
      {showDueNowHero && (
        <div className="border-b border-gray-200 px-12 py-6" style={{ background: neutralColor }}>
          <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: mutedOnNeutral }}>Amount Due Now</p>
          <p className="text-3xl font-bold" style={{ color: accentOnNeutral }} data-testid="invoice-print-financial-hero-amount">{formatCurrency(dueNowAmount)}</p>
          {amountDueNow?.kind === "next_installment" && amountDueNow.dueDate && (
            <p className="text-sm mt-1" style={{ color: mutedOnNeutral }}>
              Due {new Date(amountDueNow.dueDate + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
            </p>
          )}
          {milestone && (
            <p className="text-sm mt-2 max-w-xl" style={{ color: mutedOnNeutral }}>
              <span className="font-medium" style={{ color: accentOnNeutral }}>{milestone.label}. </span>
              {paymentMilestoneDescription(milestone.obligationKind, milestone.label)}
            </p>
          )}
        </div>
      )}
      {invoiceVoided && (
        <div className="border-b border-gray-200 px-12 py-6" style={{ background: neutralColor }}>
          <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: mutedOnNeutral }}>Amount Due Now</p>
          <p className="text-3xl font-bold" style={{ color: accentOnNeutral }} data-testid="invoice-print-financial-hero-amount">Nothing due</p>
          <p className="text-sm mt-1" style={{ color: mutedOnNeutral }}>This invoice was voided. Nothing is due.</p>
        </div>
      )}
      {!invoiceVoided && !showDueNowHero && amountDueNow?.kind === "scheduled_future" && (
        <div className="border-b border-gray-200 px-12 py-6" style={{ background: neutralColor }}>
          <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: mutedOnNeutral }}>Next payment</p>
          <p className="text-3xl font-bold" style={{ color: accentOnNeutral }} data-testid="invoice-print-financial-hero-amount">{formatCurrency(amountDueNow.amount)}</p>
          <p className="text-sm mt-1" style={{ color: mutedOnNeutral }}>
            Not due yet
            {amountDueNow.dueDate
              ? ` · ${new Date(amountDueNow.dueDate + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`
              : ""}
          </p>
        </div>
      )}
      {!invoiceVoided && !showDueNowHero && amountDueNow?.kind !== "scheduled_future" && invoice.balanceDue > 0 && (
        <div className="border-b border-gray-200 px-12 py-6" style={{ background: neutralColor }}>
          <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: mutedOnNeutral }}>Balance Remaining</p>
          <p className="text-3xl font-bold" style={{ color: accentOnNeutral }} data-testid="invoice-print-financial-hero-amount">{formatCurrency(invoice.balanceDue)}</p>
          <p className="text-sm mt-1" style={{ color: mutedOnNeutral }}>
            {amountDueNow?.kind === "balance_only" && amountDueNow.reason === "no_schedule"
              ? "No payment schedule yet — the next installment due is not determined."
              : "No open installment on the payment schedule."}
          </p>
        </div>
      )}

      {/* ── Meta row ───────────────────────────────────────────────────── */}
      <div className="border-b border-gray-200 bg-gray-50 px-12 py-4">
        <div className="grid grid-cols-2 gap-8 text-sm md:grid-cols-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Bill To</p>
            <p className="font-medium">{invoice.clientName ?? "—"}</p>
          </div>
          {(invoice.eventName || invoice.eventDate) && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Event</p>
              {invoice.eventName && <p className="font-medium">{invoice.eventName}</p>}
              {invoice.eventDate && (
                <p className="text-gray-600">
                  {new Date(invoice.eventDate + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
                </p>
              )}
            </div>
          )}
          {invoice.issuedAt && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Issued</p>
              <p>{new Date(invoice.issuedAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}</p>
            </div>
          )}
          {invoice.dueDate && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Due</p>
              <p className="font-medium">{new Date(invoice.dueDate + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}</p>
            </div>
          )}
        </div>
      </div>

      {/* ── Line items ─────────────────────────────────────────────────── */}
      <div className="px-12 py-8">
        <p className="text-xs font-semibold uppercase tracking-wide mb-3" style={{ color: secondaryColor }}>Charges</p>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b-2 border-gray-300">
              <th className="pb-2 text-left font-semibold text-gray-700 w-1/2">Description</th>
              <th className="pb-2 text-center font-semibold text-gray-700 w-20">Type</th>
              <th className="pb-2 text-right font-semibold text-gray-700 w-16">Qty</th>
              <th className="pb-2 text-right font-semibold text-gray-700 w-24">Rate</th>
              <th className="pb-2 text-right font-semibold text-gray-700 w-24">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lineItems.map((item) => (
              <tr key={item.id} className="border-b border-gray-100">
                <td className="py-2.5 text-gray-900">{item.description}</td>
                <td className="py-2.5 text-center text-xs text-gray-500">{lineItemTypeLabel(item.type)}</td>
                <td className="py-2.5 text-right text-gray-700">{item.quantity}</td>
                <td className="py-2.5 text-right text-gray-700">{item.type === "discount" || item.type === "deposit" ? `−${formatCurrency(item.unitPrice)}` : formatCurrency(item.unitPrice)}</td>
                <td className={`py-2.5 text-right font-medium ${item.type === "discount" || item.type === "deposit" ? "text-green-700" : "text-gray-900"}`}>
                  {item.type === "discount" || item.type === "deposit" ? `−${formatCurrency(item.amount)}` : formatCurrency(item.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Totals — contracted vs paid vs remaining vs due now */}
        <div className="mt-6 flex justify-end">
          <div className="w-72 space-y-2 text-sm">
            <div className="flex justify-between text-gray-700">
              <span>Subtotal</span>
              <span>{formatCurrency(invoice.subtotal)}</span>
            </div>
            {hasDiscount && (
              <div className="flex justify-between text-green-700">
                <span>Adjustments</span>
                <span>−{formatCurrency(invoice.discountAmount)}</span>
              </div>
            )}
            {hasTax && (
              <div className="flex justify-between text-gray-700">
                <span>Taxable amount</span>
                <span>{formatCurrency(taxableAmountBeforeTax(invoice.subtotal, invoice.discountAmount))}</span>
              </div>
            )}
            {hasTax && (
              <div className="flex justify-between text-gray-700">
                <span>Tax</span>
                <span>{formatCurrency(invoice.taxAmount)}</span>
              </div>
            )}
            <div className="flex justify-between border-t-2 border-gray-300 pt-2 text-base font-bold text-gray-900">
              <span>Total Contracted</span>
              <span>{formatCurrency(invoice.total)}</span>
            </div>
            <div className="flex justify-between text-gray-700">
              <span>Paid to Date</span>
              <span>{formatCurrency(paidToDate)}</span>
            </div>
            {cancelledPlanAmount > 0 && (
              <div className="flex justify-between text-gray-700">
                <span>Cancelled on payment plan</span>
                <span>−{formatCurrency(cancelledPlanAmount)}</span>
              </div>
            )}
            <div className="flex justify-between text-gray-700">
              <span>Balance Remaining</span>
              <span>{invoiceVoided ? "Voided" : formatCurrency(invoice.balanceDue)}</span>
            </div>
            {paidToDate - invoice.total > 0.009 && (
              <div className="flex justify-between text-gray-700" data-testid="invoice-print-overpaid">
                <span>Overpaid</span>
                <span>{formatCurrency(paidToDate - invoice.total)}</span>
              </div>
            )}
            <div
              className={`flex justify-between font-semibold pt-1 ${dueNowAmount != null && dueNowAmount > 0 ? "" : invoice.balanceDue <= 0 ? "text-green-700" : ""}`}
              style={dueNowAmount != null && dueNowAmount > 0 ? { color: accentOnWhite } : undefined}
              data-testid="invoice-print-totals-amount-due-now"
            >
              <span>{dueNowAmount != null ? "Amount Due Now" : amountDueNow?.kind === "scheduled_future" ? "Amount Due Now" : invoice.balanceDue > 0 ? "Outstanding" : "Amount Due Now"}</span>
              <span>
                {invoiceVoided
                  ? "Nothing due"
                  : dueNowAmount != null && dueNowAmount > 0
                  ? formatCurrency(dueNowAmount)
                  : amountDueNow?.kind === "scheduled_future"
                    ? "None due now"
                    : amountDueNow?.kind === "no_amount" || (invoice.total <= 0 && (paidToDateOverride ?? 0) <= 0 && invoice.balanceDue <= 0)
                    ? "No amount yet"
                    : invoice.balanceDue <= 0
                    ? "Paid in Full"
                    : formatCurrency(invoice.balanceDue)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Complete payment plan ───────────────────────────────────────── */}
      {scheduleLines && scheduleLines.length > 0 && (
        <div className="border-t border-gray-200 px-12 py-8">
          <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: secondaryColor }}>
            Payment Plan
          </p>
          <p className="text-sm text-gray-600 mb-4">
            Total commitment {formatCurrency(invoice.total)}
            {paidToDate > 0 ? ` · Paid to date ${formatCurrency(paidToDate)}` : ""}
            {invoiceVoided ? " · Nothing is due" : invoice.balanceDue > 0 ? ` · Balance remaining ${formatCurrency(invoice.balanceDue)}` : ""}
          </p>
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b-2 border-gray-300">
                <th className="pb-2 text-left font-semibold text-gray-700">Installment</th>
                <th className="pb-2 text-left font-semibold text-gray-700">Due</th>
                <th className="pb-2 text-left font-semibold text-gray-700">Status</th>
                <th className="pb-2 text-right font-semibold text-gray-700">Amount</th>
              </tr>
            </thead>
            <tbody>
              {scheduleLines.map((line, i) => {
                const refunded = line.status === "refunded" || line.status === "partially_refunded";
                const kept = portalLineKept(line);
                const unpaidVoid = invoiceVoided && line.status !== "paid" && !refunded;
                return (
                <tr key={`${line.label}-${i}-${line.dueDate ?? ""}`} className="border-b border-gray-100">
                  <td className="py-2.5 text-gray-900">{line.label}</td>
                  <td className="py-2.5 text-gray-700">
                    {line.dueDate
                      ? new Date(line.dueDate + "T12:00:00").toLocaleDateString("en-US", {
                          month: "long",
                          day: "numeric",
                          year: "numeric",
                        })
                      : "—"}
                  </td>
                  <td className="py-2.5 text-gray-600 capitalize">
                    {unpaidVoid
                      ? "Nothing due"
                      : line.status === "partially_refunded"
                        ? "Partially refunded"
                        : line.status.replace(/_/g, " ")}
                    {line.status === "partially_paid" && Number(line.paidAmount ?? 0) > 0 ? (
                      <span className="block text-xs normal-case text-gray-500">
                        {formatCurrency(Number(line.paidAmount))} already received
                      </span>
                    ) : null}
                    {line.status === "partially_refunded" ? (
                      <span className="block text-xs normal-case text-gray-500">
                        {formatCurrency(Number(line.refundedAmount ?? 0))} refunded
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2.5 text-right font-medium text-gray-900">{
                    unpaidVoid
                      ? "—"
                      : kept != null
                        ? `${formatCurrency(kept)} kept`
                        : formatCurrency(
                          line.status === "partially_paid"
                            ? Math.max(0, Math.round((Number(line.amount) - Number(line.paidAmount ?? 0)) * 100) / 100)
                            : line.amount,
                        )
                  }</td>
                </tr>
                );
              })}
            </tbody>
          </table>
          {resolvedPaymentInstructions && (
            <div className="mt-4 rounded-md border border-gray-200 bg-gray-50 px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">
                Payment instructions
              </p>
              <p className="text-sm text-gray-700 whitespace-pre-line">
                {resolvedPaymentInstructions}
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── Notes — only genuine venue-authored content ─────────────── */}
      {venueAuthoredNote && (
        <div className="border-t border-gray-200 px-12 py-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
            Notes from {notesFromVenueName}
          </p>
          <p className="text-sm text-gray-700 whitespace-pre-line">{venueAuthoredNote}</p>
        </div>
      )}

      {/* ── Venue contact footer ────────────────────────────────────────── */}
      <div className="border-t border-gray-200 px-12 py-6 mt-4">
        <div className="text-xs text-gray-500 space-y-0.5">
          <p className="font-medium text-gray-700">{venueDisplayName}</p>
          {addressParts.map((line, i) => <p key={i}>{line}</p>)}
          {email && <p>{email}</p>}
          {phone && <p>{phone}</p>}
          {website && <p>{website}</p>}
        </div>
      </div>

      <style>{`
        @media print {
          @page { margin: 0; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>
    </div>
  );
}
