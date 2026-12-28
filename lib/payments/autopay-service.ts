/**
 * Phase 3 autopay — enrollment, due-date charges, turn-off, replace, revise hold.
 * Uses only payment_autopay_enrollments. Tour-protection cards are never read.
 */
import type Stripe from "stripe";

import { onlinePaymentMethods } from "@/lib/stripe/online-payment-methods";
import { createAdminClient } from "@/integrations/supabase/admin";
import { normalizeCommercialBookingPrefs } from "@/lib/booking-journey/venue-prefs";
import {
  autopayChargePlan,
  autopayOffered,
  dueOnOrBefore,
  installmentRemaining,
  invoiceVisibleToCouple,
  lineAmountAccepted,
  snapshotLineAmounts,
  type AutopayCardFunding,
} from "@/lib/payments/autopay";
import { cardFeeApplies } from "@/lib/payments/method-fees";
import * as paymentsRepo from "@/lib/payments/repository";
import { getStripeClient, isStripeConfigured } from "@/lib/stripe/config";
import { ensureStripeCustomer } from "@/lib/stripe/customer";
import { postPaymentFailedMessage } from "@/lib/stripe/notify";
import { venueToday } from "@/lib/venue/timezone";

type Admin = ReturnType<typeof createAdminClient>;

type EnrollmentRow = {
  id: string;
  venue_id: string;
  client_id: string;
  schedule_id: string;
  stripe_customer_id: string;
  stripe_payment_method_id: string;
  payment_method_type: "card" | "us_bank_account";
  card_funding: AutopayCardFunding | null;
  accepted_card_fee_percent: number | null;
  accepted_line_amounts: Record<string, number> | null;
  status: "active" | "needs_acceptance" | "disabled" | "failed";
  pending_replace_setup_intent_id?: string | null;
};

const ENROLLMENT_COLUMNS =
  "id, venue_id, client_id, schedule_id, stripe_customer_id, stripe_payment_method_id, payment_method_type, card_funding, accepted_card_fee_percent, accepted_line_amounts, status, pending_replace_setup_intent_id";

type LineRow = {
  id: string;
  label: string;
  amount: number;
  paid_amount: number | null;
  due_date: string | null;
  status: string;
};

const PAYABLE = new Set(["pending", "overdue", "partially_paid"]);

function asAmounts(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(value);
    if (Number.isFinite(n)) out[key] = n;
  }
  return out;
}

function fundingFrom(method: Stripe.PaymentMethod): AutopayCardFunding | null {
  if (method.type !== "card") return null;
  const funding = method.card?.funding;
  if (funding === "credit" || funding === "debit" || funding === "prepaid") return funding;
  return "unknown";
}

async function loadVenueStripe(admin: Admin, venueId: string) {
  const { data } = await admin
    .from("venues")
    .select("stripe_account_id, stripe_onboarding_status, stripe_charges_enabled, stripe_accepted_payment_methods, timezone, commercial_booking_prefs")
    .eq("id", venueId)
    .maybeSingle<{
      stripe_account_id: string | null;
      stripe_onboarding_status: string | null;
      stripe_charges_enabled: boolean | null;
      stripe_accepted_payment_methods: string[] | null;
      timezone: string | null;
      commercial_booking_prefs: unknown;
    }>();
  return data;
}

async function scheduleLines(admin: Admin, venueId: string, scheduleId: string): Promise<LineRow[]> {
  const { data } = await admin
    .from("payment_line_items")
    .select("id, label, amount, paid_amount, due_date, status")
    .eq("venue_id", venueId)
    .eq("schedule_id", scheduleId);
  return ((data ?? []) as LineRow[]).map((row) => ({
    ...row,
    amount: Number(row.amount),
    paid_amount: row.paid_amount == null ? null : Number(row.paid_amount),
  }));
}

export async function resolvePortalPaymentSession(token: string): Promise<{
  venueId: string;
  clientId: string;
} | null> {
  if (!token) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("client_portal_sessions")
    .select("venue_id, client_id, access_level, expires_at")
    .eq("access_token", token)
    .maybeSingle<{
      venue_id: string;
      client_id: string;
      access_level: string;
      expires_at: string | null;
    }>();
  if (!data) return null;
  if (data.expires_at && new Date(data.expires_at).getTime() <= Date.now()) return null;
  if (data.access_level !== "couple" && data.access_level !== "financial") return null;
  return { venueId: data.venue_id, clientId: data.client_id };
}

export async function listPortalAutopay(
  venueId: string,
  clientId: string,
): Promise<Array<{ scheduleId: string; status: EnrollmentRow["status"]; methodType: EnrollmentRow["payment_method_type"] }>> {
  await completePendingAutopayReplace(venueId, clientId);
  const admin = createAdminClient();
  const { data } = await admin
    .from("payment_autopay_enrollments")
    .select("schedule_id, status, payment_method_type")
    .eq("venue_id", venueId)
    .eq("client_id", clientId);
  return ((data ?? []) as Array<{
    schedule_id: string;
    status: EnrollmentRow["status"];
    payment_method_type: EnrollmentRow["payment_method_type"];
  }>).map((row) => ({
    scheduleId: row.schedule_id,
    status: row.status,
    methodType: row.payment_method_type,
  }));
}

export async function getScheduleAutopay(venueId: string, scheduleId: string): Promise<{
  status: EnrollmentRow["status"];
  methodType: EnrollmentRow["payment_method_type"];
} | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("payment_autopay_enrollments")
    .select("status, payment_method_type")
    .eq("venue_id", venueId)
    .eq("schedule_id", scheduleId)
    .maybeSingle<{ status: EnrollmentRow["status"]; payment_method_type: EnrollmentRow["payment_method_type"] }>();
  if (!data) return null;
  return { status: data.status, methodType: data.payment_method_type };
}

async function upsertEnrollment(admin: Admin, row: {
  venueId: string;
  clientId: string;
  scheduleId: string;
  customerId: string;
  paymentMethodId: string;
  methodType: "card" | "us_bank_account";
  cardFunding: AutopayCardFunding | null;
  acceptedCardFeePercent: number | null;
  acceptedLineAmounts: Record<string, number>;
  status?: "active" | "needs_acceptance";
}): Promise<void> {
  const { error } = await admin.from("payment_autopay_enrollments").upsert({
    venue_id: row.venueId,
    client_id: row.clientId,
    schedule_id: row.scheduleId,
    stripe_customer_id: row.customerId,
    stripe_payment_method_id: row.paymentMethodId,
    payment_method_type: row.methodType,
    card_funding: row.cardFunding,
    accepted_card_fee_percent: row.acceptedCardFeePercent,
    accepted_line_amounts: row.acceptedLineAmounts,
    status: row.status ?? "active",
    disabled_at: null,
    disabled_by: null,
    enrolled_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, { onConflict: "schedule_id" });
  if (error) throw error;
}

export async function enrollAutopayFromSucceededPayment(input: {
  venueId: string;
  clientId: string | null;
  scheduleId: string;
  paymentIntent: Stripe.PaymentIntent;
}): Promise<void> {
  const meta = input.paymentIntent.metadata ?? {};
  if (meta.htc_autopay_enroll !== "1") return;
  if (!input.clientId) return;
  if (!isStripeConfigured()) return;

  const admin = createAdminClient();
  const venue = await loadVenueStripe(admin, input.venueId);
  const prefs = normalizeCommercialBookingPrefs(venue?.commercial_booking_prefs ?? null);
  if (!autopayOffered(prefs.autopay)) return;
  if (!venue?.stripe_account_id) return;

  const stripe = getStripeClient();
  const pmId = typeof input.paymentIntent.payment_method === "string"
    ? input.paymentIntent.payment_method
    : input.paymentIntent.payment_method?.id ?? null;
  const customerId = typeof input.paymentIntent.customer === "string"
    ? input.paymentIntent.customer
    : input.paymentIntent.customer?.id ?? null;
  if (!pmId || !customerId) return;

  const method = await stripe.paymentMethods.retrieve(pmId, {}, { stripeAccount: venue.stripe_account_id });
  const methodType = method.type === "us_bank_account" ? "us_bank_account" : "card";
  if (method.type !== "card" && method.type !== "us_bank_account") return;
  const cardFunding = fundingFrom(method);
  const paidWithCardFee = Number(input.paymentIntent.metadata?.htc_method_fee_amount ?? 0) > 0;
  const acceptedCardFeePercent =
    methodType === "card"
    && cardFunding === "credit"
    && paidWithCardFee
    && cardFeeApplies(prefs.paymentFees)
      ? prefs.paymentFees.cardFeePercent
      : null;

  const lines = await scheduleLines(admin, input.venueId, input.scheduleId);
  await upsertEnrollment(admin, {
    venueId: input.venueId,
    clientId: input.clientId,
    scheduleId: input.scheduleId,
    customerId,
    paymentMethodId: pmId,
    methodType,
    cardFunding,
    acceptedCardFeePercent,
    acceptedLineAmounts: snapshotLineAmounts(lines.map((line) => ({
      id: line.id,
      amount: line.amount,
      status: line.status,
    }))),
  });
}

export async function replaceAutopayMethodFromSetup(
  session: Stripe.Checkout.Session,
): Promise<{ handled: boolean; ok: boolean; pendingVerification?: boolean; message?: string }> {
  const meta = session.metadata ?? {};
  if (meta.htc_kind !== "autopay_replace") return { handled: false, ok: false };
  const venueId = meta.htc_venue_id;
  const scheduleId = meta.htc_schedule_id;
  const clientId = meta.htc_client_id;
  if (!venueId || !scheduleId || !clientId) {
    return { handled: true, ok: false, message: "The saved method could not be updated." };
  }
  if (!isStripeConfigured()) {
    return { handled: true, ok: false, message: "Online payments aren't configured." };
  }

  const admin = createAdminClient();
  const venue = await loadVenueStripe(admin, venueId);
  if (!venue?.stripe_account_id) {
    return { handled: true, ok: false, message: "Your venue's payment account isn't ready." };
  }
  const stripe = getStripeClient();
  const setupId = typeof session.setup_intent === "string" ? session.setup_intent : session.setup_intent?.id;
  if (!setupId) return { handled: true, ok: false, message: "The saved method could not be updated." };
  const setup = await stripe.setupIntents.retrieve(setupId, {}, { stripeAccount: venue.stripe_account_id });
  if (setup.status !== "succeeded") {
    await admin
      .from("payment_autopay_enrollments")
      .update({
        pending_replace_setup_intent_id: setup.id,
        updated_at: new Date().toISOString(),
      })
      .eq("venue_id", venueId)
      .eq("schedule_id", scheduleId)
      .eq("client_id", clientId);
    return {
      handled: true,
      ok: false,
      pendingVerification: true,
      message: "This bank account still needs verification. Your previous payment method is unchanged.",
    };
  }
  const pmId = typeof setup.payment_method === "string" ? setup.payment_method : setup.payment_method?.id;
  const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
  if (!pmId || !customerId) {
    return { handled: true, ok: false, message: "The saved method could not be updated." };
  }

  const method = await stripe.paymentMethods.retrieve(pmId, {}, { stripeAccount: venue.stripe_account_id });
  if (method.type !== "card" && method.type !== "us_bank_account") {
    return { handled: true, ok: false, message: "That payment method cannot be used for autopay." };
  }
  const prefs = normalizeCommercialBookingPrefs(venue.commercial_booking_prefs ?? null);
  const cardFunding = fundingFrom(method);
  const { data: prior } = await admin
    .from("payment_autopay_enrollments")
    .select("status, accepted_card_fee_percent, accepted_line_amounts")
    .eq("venue_id", venueId)
    .eq("schedule_id", scheduleId)
    .maybeSingle<{
      status: EnrollmentRow["status"];
      accepted_card_fee_percent: number | null;
      accepted_line_amounts: Record<string, number> | null;
    }>();
  // Bank verification can take days. Autopay turned off in the meantime stays off.
  if (!prior || prior.status === "disabled") {
    await admin
      .from("payment_autopay_enrollments")
      .update({ pending_replace_setup_intent_id: null, updated_at: new Date().toISOString() })
      .eq("venue_id", venueId)
      .eq("schedule_id", scheduleId);
    return { handled: true, ok: false, message: "Autopay is off for this payment plan, so the new method was not saved." };
  }
  const acceptedCardFeePercent =
    method.type === "card"
    && cardFunding === "credit"
    && prior?.accepted_card_fee_percent != null
    && cardFeeApplies(prefs.paymentFees)
      ? Number(prior.accepted_card_fee_percent)
      : null;
  const lines = await scheduleLines(admin, venueId, scheduleId);
  await upsertEnrollment(admin, {
    venueId,
    clientId,
    scheduleId,
    customerId,
    paymentMethodId: pmId,
    methodType: method.type,
    cardFunding,
    acceptedCardFeePercent,
    // Changing the method does not accept amounts that changed since the client agreed.
    acceptedLineAmounts: prior.status === "failed"
      ? snapshotLineAmounts(lines.map((line) => ({
          id: line.id,
          amount: line.amount,
          status: line.status,
        })))
      : asAmounts(prior.accepted_line_amounts),
    status: prior.status === "needs_acceptance" ? "needs_acceptance" : "active",
  });
  await admin
    .from("payment_autopay_enrollments")
    .update({ pending_replace_setup_intent_id: null, updated_at: new Date().toISOString() })
    .eq("venue_id", venueId)
    .eq("schedule_id", scheduleId);
  return { handled: true, ok: true };
}

/** Finish a bank replace after Stripe verification succeeds. Leaves the saved method unchanged until then. */
export async function completePendingAutopayReplace(venueId: string, clientId: string): Promise<void> {
  if (!isStripeConfigured()) return;
  const admin = createAdminClient();
  const venue = await loadVenueStripe(admin, venueId);
  if (!venue?.stripe_account_id) return;
  const { data } = await admin
    .from("payment_autopay_enrollments")
    .select("schedule_id, client_id, pending_replace_setup_intent_id, stripe_customer_id")
    .eq("venue_id", venueId)
    .eq("client_id", clientId)
    .not("pending_replace_setup_intent_id", "is", null);
  const stripe = getStripeClient();
  for (const row of (data ?? []) as Array<{
    schedule_id: string;
    client_id: string;
    pending_replace_setup_intent_id: string | null;
    stripe_customer_id: string;
  }>) {
    if (!row.pending_replace_setup_intent_id) continue;
    const setup = await stripe.setupIntents.retrieve(
      row.pending_replace_setup_intent_id,
      {},
      { stripeAccount: venue.stripe_account_id },
    );
    if (setup.status !== "succeeded") continue;
    await replaceAutopayMethodFromSetup({
      metadata: {
        htc_kind: "autopay_replace",
        htc_venue_id: venueId,
        htc_client_id: row.client_id,
        htc_schedule_id: row.schedule_id,
      },
      setup_intent: setup.id,
      customer: row.stripe_customer_id,
    } as unknown as Stripe.Checkout.Session);
  }
}

export async function completeAutopayReplaceFromReturn(input: {
  token: string;
  sessionId: string;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const session = await resolvePortalPaymentSession(input.token);
  if (!session) return { ok: false, message: "This link has expired." };
  if (!isStripeConfigured()) return { ok: false, message: "Online payments aren't configured." };

  const admin = createAdminClient();
  const venue = await loadVenueStripe(admin, session.venueId);
  if (!venue?.stripe_account_id) return { ok: false, message: "Your venue's payment account isn't ready." };

  const stripe = getStripeClient();
  const checkout = await stripe.checkout.sessions.retrieve(
    input.sessionId,
    {},
    { stripeAccount: venue.stripe_account_id },
  );
  const meta = checkout.metadata ?? {};
  if (
    meta.htc_kind !== "autopay_replace"
    || meta.htc_venue_id !== session.venueId
    || meta.htc_client_id !== session.clientId
  ) {
    return { ok: false, message: "The saved method could not be updated." };
  }
  if (checkout.status !== "complete") {
    return { ok: false, message: "The new payment method was not saved. Your previous method is unchanged." };
  }
  const result = await replaceAutopayMethodFromSetup(checkout);
  if (!result.ok) {
    return { ok: false, message: result.message ?? "The saved method could not be updated. Your previous method is unchanged." };
  }
  return { ok: true };
}

export async function disableAutopay(input: {
  venueId: string;
  scheduleId: string;
  clientId?: string;
  by: "venue" | "client";
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const admin = createAdminClient();
  let query = admin
    .from("payment_autopay_enrollments")
    .update({
      status: "disabled",
      disabled_at: new Date().toISOString(),
      disabled_by: input.by,
      pending_replace_setup_intent_id: null,
      updated_at: new Date().toISOString(),
    })
    .eq("venue_id", input.venueId)
    .eq("schedule_id", input.scheduleId);
  if (input.clientId) query = query.eq("client_id", input.clientId);
  const { data, error } = await query.select("id").maybeSingle();
  if (error) return { ok: false, message: error.message };
  if (!data) return { ok: false, message: "Autopay is not on for this payment plan." };
  return { ok: true };
}

export async function acceptRevisedAutopayAmounts(input: {
  venueId: string;
  clientId: string;
  scheduleId: string;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const admin = createAdminClient();
  const { data: enrollment } = await admin
    .from("payment_autopay_enrollments")
    .select("id, status")
    .eq("venue_id", input.venueId)
    .eq("client_id", input.clientId)
    .eq("schedule_id", input.scheduleId)
    .maybeSingle<{ id: string; status: string }>();
  if (!enrollment) return { ok: false, message: "Autopay is not on for this payment plan." };
  if (enrollment.status === "disabled" || enrollment.status === "failed") {
    return { ok: false, message: "Autopay is off. Pay this installment, or save a method again while paying." };
  }
  const lines = await scheduleLines(admin, input.venueId, input.scheduleId);
  const { error } = await admin
    .from("payment_autopay_enrollments")
    .update({
      accepted_line_amounts: snapshotLineAmounts(lines.map((line) => ({
        id: line.id,
        amount: line.amount,
        status: line.status,
      }))),
      status: "active",
      updated_at: new Date().toISOString(),
    })
    .eq("id", enrollment.id)
    .eq("venue_id", input.venueId);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function holdAutopayAfterInvoiceRevision(venueId: string, invoiceId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: schedules } = await admin
    .from("payment_schedules")
    .select("id")
    .eq("venue_id", venueId)
    .eq("invoice_id", invoiceId);
  const scheduleIds = ((schedules ?? []) as Array<{ id: string }>).map((row) => row.id);
  if (scheduleIds.length === 0) return;

  const { data: enrollments } = await admin
    .from("payment_autopay_enrollments")
    .select("id, schedule_id, status, accepted_line_amounts")
    .eq("venue_id", venueId)
    .in("schedule_id", scheduleIds)
    .in("status", ["active", "needs_acceptance"]);

  for (const enrollment of (enrollments ?? []) as Array<{
    id: string;
    schedule_id: string;
    status: string;
    accepted_line_amounts: unknown;
  }>) {
    const accepted = asAmounts(enrollment.accepted_line_amounts);
    const lines = await scheduleLines(admin, venueId, enrollment.schedule_id);
    const { data: invoice } = await admin
      .from("invoices")
      .select("balance_due")
      .eq("id", invoiceId)
      .eq("venue_id", venueId)
      .maybeSingle<{ balance_due: number | null }>();
    const balanceDue = invoice?.balance_due == null ? null : Number(invoice.balance_due);
    const changed = lines.some((line) => {
      if (!PAYABLE.has(line.status)) return false;
      if (!lineAmountAccepted(accepted, line.id, line.amount)) return true;
      if (balanceDue == null) return false;
      const remaining = installmentRemaining(line.amount, line.paid_amount);
      return remaining > balanceDue + 0.009;
    });
    if (!changed) continue;
    await admin
      .from("payment_autopay_enrollments")
      .update({ status: "needs_acceptance", updated_at: new Date().toISOString() })
      .eq("id", enrollment.id)
      .eq("venue_id", venueId);
  }
}

export async function createAutopayReplaceCheckout(input: {
  token: string;
  scheduleId: string;
}): Promise<{ ok: true; checkoutUrl: string } | { ok: false; message: string }> {
  if (!isStripeConfigured()) return { ok: false, message: "Online payments aren't configured." };
  const session = await resolvePortalPaymentSession(input.token);
  if (!session) return { ok: false, message: "This link has expired." };

  const admin = createAdminClient();
  const { data: schedule } = await admin
    .from("payment_schedules")
    .select("id, client_id")
    .eq("id", input.scheduleId)
    .eq("venue_id", session.venueId)
    .maybeSingle<{ id: string; client_id: string | null }>();
  if (!schedule || schedule.client_id !== session.clientId) {
    return { ok: false, message: "Payment plan not found." };
  }

  const venue = await loadVenueStripe(admin, session.venueId);
  const prefs = normalizeCommercialBookingPrefs(venue?.commercial_booking_prefs ?? null);
  if (!autopayOffered(prefs.autopay)) return { ok: false, message: "This venue is not offering autopay." };
  if (!venue?.stripe_account_id || venue.stripe_charges_enabled !== true) {
    return { ok: false, message: "Your venue's payment account isn't ready to accept charges yet." };
  }

  const { data: enrollment } = await admin
    .from("payment_autopay_enrollments")
    .select("id")
    .eq("venue_id", session.venueId)
    .eq("schedule_id", input.scheduleId)
    .eq("client_id", session.clientId)
    .maybeSingle();
  if (!enrollment) return { ok: false, message: "Autopay is not on for this payment plan." };

  const customerId = await ensureStripeCustomer(session.venueId, session.clientId, venue.stripe_account_id);
  if (!customerId) return { ok: false, message: "Could not prepare checkout." };

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const stripe = getStripeClient();
  const checkout = await stripe.checkout.sessions.create(
    {
      mode: "setup",
      customer: customerId,
      payment_method_types: onlinePaymentMethods(venue.stripe_accepted_payment_methods),
      metadata: {
        htc_kind: "autopay_replace",
        htc_venue_id: session.venueId,
        htc_client_id: session.clientId,
        htc_schedule_id: input.scheduleId,
      },
      setup_intent_data: {
        metadata: {
          htc_kind: "autopay_replace",
          htc_venue_id: session.venueId,
          htc_client_id: session.clientId,
          htc_schedule_id: input.scheduleId,
        },
      },
      success_url: `${appUrl}/p/${input.token}?autopay_replace=1&session_id={CHECKOUT_SESSION_ID}#payments`,
      cancel_url: `${appUrl}/p/${input.token}?payment=cancelled#payments`,
    },
    { stripeAccount: venue.stripe_account_id },
  );
  if (!checkout.url) return { ok: false, message: "Stripe did not return a checkout URL." };
  return { ok: true, checkoutUrl: checkout.url };
}

async function failAutopayAttempt(input: {
  admin: Admin;
  venueId: string;
  clientId: string;
  enrollmentId: string;
  lineId: string;
  label: string;
  reason: string | null;
}): Promise<void> {
  const { data: attempt } = await input.admin
    .from("payment_autopay_attempts")
    .select("id, status")
    .eq("venue_id", input.venueId)
    .eq("line_item_id", input.lineId)
    .maybeSingle<{ id: string; status: string }>();
  if (attempt?.status === "failed" || attempt?.status === "succeeded") return;

  await input.admin
    .from("payment_autopay_attempts")
    .update({
      status: "failed",
      failure_reason: input.reason,
      updated_at: new Date().toISOString(),
    })
    .eq("venue_id", input.venueId)
    .eq("line_item_id", input.lineId);

  await input.admin
    .from("payment_autopay_enrollments")
    .update({
      status: "failed",
      disabled_at: new Date().toISOString(),
      disabled_by: "failure",
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.enrollmentId)
    .eq("venue_id", input.venueId);

  await paymentsRepo.revertItemToPending(input.admin as never, input.venueId, input.lineId);
  await postPaymentFailedMessage(input.admin, input.venueId, input.clientId, input.label, input.reason, input.lineId);
}

export async function failAutopayFromWebhook(pi: Stripe.PaymentIntent): Promise<boolean> {
  const meta = pi.metadata ?? {};
  if (meta.htc_autopay !== "1") return false;
  const venueId = meta.htc_venue_id;
  const clientId = meta.htc_client_id;
  const lineId = meta.htc_payment_line_item_id;
  const scheduleId = meta.htc_schedule_id;
  if (!venueId || !clientId || !lineId || !scheduleId) return true;

  const admin = createAdminClient();
  const { data: enrollment } = await admin
    .from("payment_autopay_enrollments")
    .select("id")
    .eq("venue_id", venueId)
    .eq("schedule_id", scheduleId)
    .maybeSingle<{ id: string }>();
  const { data: line } = await admin
    .from("payment_line_items")
    .select("label")
    .eq("id", lineId)
    .eq("venue_id", venueId)
    .maybeSingle<{ label: string }>();
  if (!enrollment) return true;
  await failAutopayAttempt({
    admin,
    venueId,
    clientId,
    enrollmentId: enrollment.id,
    lineId,
    label: line?.label ?? "Payment",
    reason: pi.last_payment_error?.message ?? null,
  });
  return true;
}

export async function markAutopayAttemptSucceeded(venueId: string, lineId: string, paymentIntentId: string): Promise<void> {
  const admin = createAdminClient();
  await admin
    .from("payment_autopay_attempts")
    .update({
      status: "succeeded",
      stripe_payment_intent_id: paymentIntentId,
      updated_at: new Date().toISOString(),
    })
    .eq("venue_id", venueId)
    .eq("line_item_id", lineId)
    .in("status", ["submitted", "processing"]);
}

async function chargeOneLine(input: {
  admin: Admin;
  enrollment: EnrollmentRow;
  line: LineRow;
  stripeAccountId: string;
  venueCardFeeOn: boolean;
  invoiceBalanceDue: number | null;
}): Promise<"charged" | "held" | "skipped" | "failed"> {
  const remaining = installmentRemaining(input.line.amount, input.line.paid_amount);
  if (!(remaining > 0)) return "skipped";
  const accepted = asAmounts(input.enrollment.accepted_line_amounts);
  if (!lineAmountAccepted(accepted, input.line.id, input.line.amount)) {
    await input.admin
      .from("payment_autopay_enrollments")
      .update({ status: "needs_acceptance", updated_at: new Date().toISOString() })
      .eq("id", input.enrollment.id)
      .eq("venue_id", input.enrollment.venue_id);
    return "held";
  }

  const plan = autopayChargePlan({
    installmentRemaining: remaining,
    invoiceBalanceDue: input.invoiceBalanceDue,
    paymentMethodType: input.enrollment.payment_method_type,
    cardFunding: input.enrollment.card_funding,
    venueCardFeeOn: input.venueCardFeeOn,
    acceptedCardFeePercent: input.enrollment.accepted_card_fee_percent == null
      ? null
      : Number(input.enrollment.accepted_card_fee_percent),
  });
  if (!(plan.installmentAmount > 0)) return "skipped";
  const { data: scheduleInvoice } = await input.admin
    .from("payment_schedules")
    .select("invoice_id")
    .eq("id", input.enrollment.schedule_id)
    .eq("venue_id", input.enrollment.venue_id)
    .maybeSingle<{ invoice_id: string | null }>();
  const { data: venuePrefsRow } = await input.admin
    .from("venues")
    .select("commercial_booking_prefs")
    .eq("id", input.enrollment.venue_id)
    .maybeSingle<{ commercial_booking_prefs: unknown }>();
  const feePrefs = normalizeCommercialBookingPrefs(venuePrefsRow?.commercial_booking_prefs ?? null).paymentFees;
  const { loadInvoicePercentTaxRate } = await import("@/lib/payments/fee-tax");
  const { methodFeeTaxAmount } = await import("@/lib/payments/method-fees");
  const feeTax = methodFeeTaxAmount(
    plan.feeAmount,
    feePrefs.feeTaxable ? await loadInvoicePercentTaxRate(input.admin, input.enrollment.venue_id, scheduleInvoice?.invoice_id) : null,
    feePrefs.feeTaxable,
  );
  const chargeTotal = Math.round((plan.chargeTotal + feeTax) * 100) / 100;
  if (plan.installmentAmount + 0.001 < remaining) {
    await input.admin
      .from("payment_autopay_enrollments")
      .update({ status: "needs_acceptance", updated_at: new Date().toISOString() })
      .eq("id", input.enrollment.id)
      .eq("venue_id", input.enrollment.venue_id);
    return "held";
  }

  // The client may already be paying this installment by hand. If a bank payment
  // is waiting for verification, or Stripe can't tell us, don't charge it too.
  try {
    const { data: current, error } = await input.admin
      .from("payment_line_items")
      .select("stripe_checkout_session_id")
      .eq("id", input.line.id)
      .eq("venue_id", input.enrollment.venue_id)
      .maybeSingle<{ stripe_checkout_session_id: string | null }>();
    if (error) return "skipped";
    const { closePreviousCheckout } = await import("@/lib/stripe/pending-checkout");
    const previous = await closePreviousCheckout(input.stripeAccountId, current?.stripe_checkout_session_id);
    if (previous.state !== "clear") return "skipped";
  } catch (err) {
    console.error("[autopay] previous checkout check failed", input.line.id, err instanceof Error ? err.message : err);
    return "skipped";
  }

  const { data: existing } = await input.admin
    .from("payment_autopay_attempts")
    .select("id, status, stripe_payment_intent_id")
    .eq("line_item_id", input.line.id)
    .maybeSingle<{ id: string; status: string; stripe_payment_intent_id: string | null }>();
  if (existing && existing.status !== "submitted") return "skipped";
  if (!existing) {
    const { error } = await input.admin.from("payment_autopay_attempts").insert({
      venue_id: input.enrollment.venue_id,
      enrollment_id: input.enrollment.id,
      line_item_id: input.line.id,
      installment_amount: plan.installmentAmount,
      fee_amount: plan.feeAmount,
      status: "submitted",
    });
    if (error) return "skipped";
  }

  await paymentsRepo.setCheckoutSession(
    input.admin as never,
    input.enrollment.venue_id,
    input.line.id,
    existing?.stripe_payment_intent_id ?? `autopay:${input.line.id}`,
    { amount: plan.feeAmount, kind: plan.feeKind, taxAmount: feeTax },
  );

  const stripe = getStripeClient();
  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount: Math.round(chargeTotal * 100),
        currency: "usd",
        customer: input.enrollment.stripe_customer_id,
        payment_method: input.enrollment.stripe_payment_method_id,
        payment_method_types: [input.enrollment.payment_method_type],
        off_session: true,
        confirm: true,
        metadata: {
          htc_autopay: "1",
          htc_payment_line_item_id: input.line.id,
          htc_venue_id: input.enrollment.venue_id,
          htc_client_id: input.enrollment.client_id,
          htc_schedule_id: input.enrollment.schedule_id,
          htc_method_fee_amount: String(plan.feeAmount),
          htc_method_fee_kind: plan.feeKind ?? "",
          htc_method_fee_tax_amount: String(feeTax),
        },
      },
      {
        stripeAccount: input.stripeAccountId,
        idempotencyKey: `autopay:${input.line.id}`,
      },
    );

    await input.admin
      .from("payment_autopay_attempts")
      .update({
        stripe_payment_intent_id: intent.id,
        status: intent.status === "succeeded" ? "succeeded" : intent.status === "processing" ? "processing" : "submitted",
        updated_at: new Date().toISOString(),
      })
      .eq("line_item_id", input.line.id)
      .eq("venue_id", input.enrollment.venue_id);

    if (intent.status === "processing") {
      await paymentsRepo.markItemProcessing(input.admin as never, input.enrollment.venue_id, input.line.id, {
        stripePaymentIntentId: intent.id,
        stripePaymentMethodType: input.enrollment.payment_method_type,
      });
      return "charged";
    }
    if (intent.status === "succeeded") return "charged";
    if (intent.status === "requires_action" || intent.status === "requires_payment_method") {
      await failAutopayAttempt({
        admin: input.admin,
        venueId: input.enrollment.venue_id,
        clientId: input.enrollment.client_id,
        enrollmentId: input.enrollment.id,
        lineId: input.line.id,
        label: input.line.label,
        reason: "The saved payment method could not be charged.",
      });
      return "failed";
    }
    return "charged";
  } catch (err) {
    const reason = err instanceof Error ? err.message : "The saved payment method could not be charged.";
    await failAutopayAttempt({
      admin: input.admin,
      venueId: input.enrollment.venue_id,
      clientId: input.enrollment.client_id,
      enrollmentId: input.enrollment.id,
      lineId: input.line.id,
      label: input.line.label,
      reason,
    });
    return "failed";
  }
}

export async function processDueAutopay(): Promise<{
  charged: number;
  held: number;
  skipped: number;
  failed: number;
}> {
  const result = { charged: 0, held: 0, skipped: 0, failed: 0 };
  if (!isStripeConfigured()) return result;
  const admin = createAdminClient();
  const { data: enrollments } = await admin
    .from("payment_autopay_enrollments")
    .select(ENROLLMENT_COLUMNS)
    .eq("status", "active");

  for (let enrollment of (enrollments ?? []) as EnrollmentRow[]) {
    const venue = await loadVenueStripe(admin, enrollment.venue_id);
    const prefs = normalizeCommercialBookingPrefs(venue?.commercial_booking_prefs ?? null);
    if (!autopayOffered(prefs.autopay)) {
      result.skipped += 1;
      continue;
    }
    if (
      !venue?.stripe_account_id
      || venue.stripe_onboarding_status !== "connected"
      || venue.stripe_charges_enabled !== true
    ) {
      result.skipped += 1;
      continue;
    }

    const { data: schedule } = await admin
      .from("payment_schedules")
      .select("id, invoice_id, client_id")
      .eq("id", enrollment.schedule_id)
      .eq("venue_id", enrollment.venue_id)
      .maybeSingle<{ id: string; invoice_id: string | null; client_id: string | null }>();
    if (!schedule || schedule.client_id !== enrollment.client_id) {
      result.skipped += 1;
      continue;
    }

    let invoiceBalanceDue: number | null = null;
    if (schedule.invoice_id) {
      const { data: invoice } = await admin
        .from("invoices")
        .select("status, balance_due, is_couple_visible")
        .eq("id", schedule.invoice_id)
        .eq("venue_id", enrollment.venue_id)
        .maybeSingle<{ status: string; balance_due: number | null; is_couple_visible: boolean | null }>();
      if (!invoiceVisibleToCouple(invoice?.status, invoice?.is_couple_visible)) {
        result.skipped += 1;
        continue;
      }
      invoiceBalanceDue = invoice?.balance_due == null ? null : Number(invoice.balance_due);
    }

    const today = venueToday(venue.timezone);
    const lines = await scheduleLines(admin, enrollment.venue_id, enrollment.schedule_id);
    const due = lines
      .filter((line) => PAYABLE.has(line.status) && dueOnOrBefore(line.due_date, today))
      .sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? ""));

    // A replacement bank account may have been verified since the client's last visit.
    if (due.length > 0 && enrollment.pending_replace_setup_intent_id) {
      try {
        await completePendingAutopayReplace(enrollment.venue_id, enrollment.client_id);
        const { data: fresh, error } = await admin
          .from("payment_autopay_enrollments")
          .select(ENROLLMENT_COLUMNS)
          .eq("id", enrollment.id)
          .eq("status", "active")
          .maybeSingle<EnrollmentRow>();
        if (error || !fresh) {
          result.skipped += 1;
          continue;
        }
        enrollment = fresh;
      } catch (err) {
        console.error("[autopay] replacement check failed", enrollment.id, err instanceof Error ? err.message : err);
        result.skipped += 1;
        continue;
      }
    }

    for (const line of due) {
      const outcome = await chargeOneLine({
        admin,
        enrollment,
        line,
        stripeAccountId: venue.stripe_account_id,
        venueCardFeeOn: cardFeeApplies(prefs.paymentFees),
        invoiceBalanceDue,
      });
      result[outcome] += 1;
      if (outcome === "held" || outcome === "failed") break;
    }
  }

  return result;
}
