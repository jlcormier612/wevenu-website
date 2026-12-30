/**
 * GET /api/portal/payments?token=...
 *
 * Returns the couple's payment schedule(s) with line items. Read-only —
 * a couple can start a real payment (POST /api/portal/checkout, Sprint 4),
 * but this route itself never mutates anything; the payment_line_item's
 * status only ever changes via the Stripe webhook confirming what
 * actually happened.
 *
 * Schedules are canonicalized to one plan per invoice (newest wins) so Home,
 * Tasks, Payments, and Documents receipts share the same obligation set.
 */

import { NextResponse } from "next/server";
import { onlinePaymentMethods } from "@/lib/stripe/online-payment-methods";
import { createClient } from "@/integrations/supabase/server";
import {
  normalizeCommercialBookingPrefs,
  VENUE_ACCEPTED_PAYMENT_METHODS,
  type VenueAcceptedPaymentMethod,
} from "@/lib/booking-journey/venue-prefs";
import { closeSettledPlanLines, selectCanonicalPaymentSchedules, type PortalPaymentScheduleLike } from "@/lib/portal/payment-schedules";
import { refundAwareInstallmentStatus } from "@/lib/payments/constants";
import { venueToday } from "@/lib/venue/timezone";
import { paymentInstructionsForCheckoutState } from "@/lib/invoices/online-payment-instructions";
import { loadInvoicePercentTaxRate } from "@/lib/payments/fee-tax";

type PortalInvoicePayload = {
  id: string;
  invoiceNumber?: string;
  displayName?: string | null;
  dueDate?: string | null;
  total?: number;
  balanceDue?: number;
  status?: string;
  amendsInvoiceId?: string | null;
  taxRatePercent?: number | null;
};

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!token) return NextResponse.json({ error: "missing_token" }, { status: 400 });
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_portal_payments", { p_token: token });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const payload = (data ?? { schedules: [] }) as {
    schedules?: PortalPaymentScheduleLike[];
    invoices?: PortalInvoicePayload[];
    error?: string;
  };
  if (payload.error) return NextResponse.json(payload);

  let invoices: PortalInvoicePayload[] = Array.isArray(payload.invoices)
    ? [...payload.invoices]
    : [];

  // Same readiness rule as get_portal_checkout_context — surface before Pay is clickable.
  let onlinePaymentsReady = false;
  let businessToday: string | null = null;
  let offlinePaymentMethods: { value: string; label: string }[] = [];
  let offlinePaymentInstructions: string | null = null;
  let cardFee: { enabled: boolean; percent: number | null } = { enabled: false, percent: null };
  let feeTaxable = false;
  let acceptsBankTransfer = false;
  let autopayOffered = false;
  let autopay: Array<{ scheduleId: string; status: string; methodType: string }> = [];
  let coupleWorkspaceReady = false;
  let coupleInvitationSent = false;
  let sessionVenueId: string | null = null;
  const bankVerifications = new Map<string, { verifyUrl: string | null; arrivalDate: string | null }>();
  try {
    const { createAdminClient } = await import("@/integrations/supabase/admin");
    const admin = createAdminClient();
    const { data: session } = await admin
      .from("client_portal_sessions")
      .select("venue_id, client_id")
      .eq("access_token", token)
      .maybeSingle<{ venue_id: string; client_id: string }>();
    if (session?.venue_id) {
      sessionVenueId = session.venue_id;
      if (session.client_id) {
        const { loadVoidedPortalPayments } = await import("@/lib/portal/voided-invoice-payments");
        const voided = await loadVoidedPortalPayments(admin as never, session.venue_id, session.client_id);
        const seenInvoices = new Set(invoices.map((row) => row.id));
        invoices = [...invoices, ...voided.invoices.filter((row) => !seenInvoices.has(row.id))];
        const seenSchedules = new Set((payload.schedules ?? []).map((row) => row.id));
        payload.schedules = [
          ...(payload.schedules ?? []),
          ...(voided.schedules.filter((row) => !seenSchedules.has(row.id)) as PortalPaymentScheduleLike[]),
        ];
      }
      const { data: venue } = await admin
        .from("venues")
        .select(
          "stripe_account_id, stripe_onboarding_status, stripe_charges_enabled, stripe_accepted_payment_methods, timezone, commercial_booking_prefs",
        )
        .eq("id", session.venue_id)
        .maybeSingle<{
          stripe_account_id: string | null;
          stripe_onboarding_status: string | null;
          stripe_charges_enabled: boolean | null;
          stripe_accepted_payment_methods: string[] | null;
          timezone: string | null;
          commercial_booking_prefs: unknown;
        }>();
      onlinePaymentsReady = Boolean(
        venue?.stripe_account_id &&
          venue.stripe_onboarding_status === "connected" &&
          venue.stripe_charges_enabled === true,
      );
      if (onlinePaymentsReady && venue?.stripe_account_id) {
        const stripeAccountId = venue.stripe_account_id;
        const openIds = (payload.schedules ?? [])
          .flatMap((row) => row.lineItems ?? [])
          .filter((line) => line.status === "pending" || line.status === "overdue" || line.status === "partially_paid")
          .map((line) => line.id);
        const { data: started } = openIds.length > 0
          ? await admin
              .from("payment_line_items")
              .select("id, stripe_checkout_session_id")
              .eq("venue_id", session.venue_id)
              .in("id", openIds)
              .like("stripe_checkout_session_id", "cs_%")
          : { data: [] };
        const { readPreviousCheckout } = await import("@/lib/stripe/pending-checkout");
        await Promise.all(
          ((started ?? []) as Array<{ id: string; stripe_checkout_session_id: string }>).map(async (line) => {
            try {
              const previous = await readPreviousCheckout(stripeAccountId, line.stripe_checkout_session_id);
              if (previous.state === "verifying") {
                const { verifyUrl, arrivalDate } = previous.verification;
                bankVerifications.set(line.id, { verifyUrl, arrivalDate });
              }
            } catch {
              // Pay stays visible; checkout repeats this check and refuses if it can't be made.
            }
          }),
        );
      }
      if (venue?.timezone) {
        businessToday = venueToday(venue.timezone);
      }
      const prefs = normalizeCommercialBookingPrefs(venue?.commercial_booking_prefs);
      feeTaxable = prefs.paymentFees.feeTaxable === true;
      offlinePaymentInstructions = paymentInstructionsForCheckoutState(
        prefs.clientPaymentInstructions,
        onlinePaymentsReady,
      );
      const offline: VenueAcceptedPaymentMethod[] = prefs.acceptedPaymentMethods.filter(
        (m) => m !== "online",
      );
      offlinePaymentMethods = offline.map((value) => ({
        value,
        label: VENUE_ACCEPTED_PAYMENT_METHODS.find((m) => m.value === value)?.label ?? value,
      }));
      const onlineMethods = onlinePaymentMethods(venue?.stripe_accepted_payment_methods);
      acceptsBankTransfer = onlineMethods.includes("us_bank_account");
      cardFee = onlineMethods.includes("card")
        && prefs.paymentFees.cardFeeEnabled
        && prefs.paymentFees.cardFeePercent != null
        && prefs.paymentFees.cardFeePercent > 0
        && Boolean(prefs.paymentFees.cardFeeAcknowledgedAt)
        ? {
            enabled: true as const,
            percent: prefs.paymentFees.cardFeePercent,
          }
        : { enabled: false as const, percent: null };
      autopayOffered = prefs.autopay.enabled === true;
      if (session.client_id) {
        const { listPortalAutopay } = await import("@/lib/payments/autopay-service");
        autopay = await listPortalAutopay(session.venue_id, session.client_id);
        const { data: coupleSession } = await admin
          .from("client_portal_sessions")
          .select("id")
          .eq("venue_id", session.venue_id)
          .eq("client_id", session.client_id)
          .eq("access_level", "couple")
          .limit(1)
          .maybeSingle<{ id: string }>();
        coupleWorkspaceReady = Boolean(coupleSession?.id);
        if (!coupleWorkspaceReady) {
          const { data: invitation } = await admin
            .from("client_invitations")
            .select("id")
            .eq("venue_id", session.venue_id)
            .eq("client_id", session.client_id)
            .in("status", ["pending", "sent", "delivered"])
            .limit(1)
            .maybeSingle<{ id: string }>();
          coupleInvitationSent = Boolean(invitation?.id);
        }
      }
    }

    // Enrich invoices with amendsInvoiceId so couple UI can distinguish incremental invoices.
    if (invoices.length > 0) {
      const ids = invoices.map((row) => row.id);
      const { data: amendRows } = await admin
        .from("invoices")
        .select("id, amends_invoice_id")
        .in("id", ids);
      const byId = new Map(
        (amendRows ?? []).map((row: { id: string; amends_invoice_id: string | null }) => [
          row.id,
          row.amends_invoice_id,
        ]),
      );
      invoices = invoices.map((row) => ({
        ...row,
        amendsInvoiceId: byId.get(row.id) ?? row.amendsInvoiceId ?? null,
      }));
    }
    if (sessionVenueId) {
      const lineIds = (payload.schedules ?? []).flatMap((row) => (row.lineItems ?? []).map((line) => line.id));
      if (lineIds.length > 0) {
        const { data: feeRows } = await admin
          .from("payment_line_items")
          .select("id, method_fee_amount, method_fee_tax_amount, method_fee_kind")
          .eq("venue_id", sessionVenueId)
          .in("id", lineIds);
        const fees = new Map(
          ((feeRows ?? []) as Array<{
            id: string;
            method_fee_amount: number | null;
            method_fee_tax_amount: number | null;
            method_fee_kind: string | null;
          }>).map((row) => [row.id, row]),
        );
        payload.schedules = (payload.schedules ?? []).map((row) => ({
          ...row,
          lineItems: (row.lineItems ?? []).map((line) => {
            const fee = fees.get(line.id);
            return {
              ...line,
              methodFeeAmount: Number(fee?.method_fee_amount ?? 0),
              methodFeeTaxAmount: Number(fee?.method_fee_tax_amount ?? 0),
              methodFeeKind: fee?.method_fee_kind ?? null,
            };
          }),
        }));
      }
    }
    if (feeTaxable && invoices.length > 0 && sessionVenueId) {
      const venueIdForTax = sessionVenueId;
      invoices = await Promise.all(invoices.map(async (row) => ({
        ...row,
        taxRatePercent: await loadInvoicePercentTaxRate(admin, venueIdForTax, row.id),
      })));
    }
  } catch {
    onlinePaymentsReady = false;
  }

  return NextResponse.json({
    ...payload,
    invoices,
    schedules: closeSettledPlanLines(selectCanonicalPaymentSchedules(payload.schedules ?? []), invoices).map((row) => ({
      ...row,
      lineItems: (row.lineItems ?? []).map((line) => ({
        ...line,
        status: refundAwareInstallmentStatus({
          status: line.status,
          amount: line.amount,
          paidAmount: line.paidAmount ?? null,
          refundedAmount: line.refundedAmount ?? null,
        }),
        bankVerification: bankVerifications.get(line.id) ?? null,
      })),
    })),
    onlinePaymentsReady,
    businessToday,
    offlinePaymentMethods,
    offlinePaymentInstructions,
    cardFee,
    acceptsBankTransfer,
    feeTaxable,
    autopayOffered,
    autopay,
    coupleWorkspaceReady,
    coupleInvitationSent,
  });
}
