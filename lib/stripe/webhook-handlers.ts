/**
 * Stripe Connect webhook event handlers — Sprint 4, Venue Payment
 * Processing. Called from app/api/webhooks/stripe-connect/route.ts after
 * signature verification and the top-level stripe_webhook_events
 * idempotency gate.
 *
 * Runs under createAdminClient() (service_role, no user session — Stripe
 * calls this route, there is no coordinator or couple session to resolve
 * venue/client from). This is why it calls lib/payments/repository.ts
 * functions directly with the admin client rather than lib/payments/
 * service.ts's markLineItemPaid()/refundLineItem_(), which are hard-wired
 * to session-based venue resolution (getCurrentVenue()) and can't run in
 * a webhook context. It replicates the same side-effect list those
 * functions have for a manual "Mark Paid" click — payment_activities,
 * QuickBooks sync enqueue, invoice balance reconciliation, the Planning
 * auto-complete hook, and the final-payment Luv celebration — plus one
 * new side effect neither manual path has yet: a Conversation receipt
 * message (docs/venue-payment-processing-architecture.md §6 decision 4).
 *
 * Deliberately NOT called here: recordEngagementEvent() — it resolves its
 * Supabase client from request cookies (lib/activation/service.ts), which
 * don't exist in a webhook request. Calling it would silently do nothing
 * useful; skipped rather than built as a parallel, unverified variant.
 * Documented gap, not an oversight — see the Sprint 4 final report.
 */
import type Stripe from "stripe";

import { createAdminClient } from "@/integrations/supabase/admin";
import { installmentRefundFromStripe } from "@/lib/payments/collectible";
import { isRefundableStatus, refundActivityTitle } from "@/lib/payments/constants";
import * as paymentsRepo from "@/lib/payments/repository";
import {
  celebrateFinalPaymentObligationIfNeeded,
  completeFinalPaymentTasksBoundToLine,
} from "@/lib/payments/final-payment-obligation";
import { triggerAutoComplete } from "@/lib/playbooks/service";
import { cancelRemindersForPaymentLineItem } from "@/lib/notifications/obligations";
import { computePaymentsReadiness } from "@/lib/readiness/compute";
import { enqueueQuickBooksSync } from "@/lib/quickbooks/queue";
import { getStripeClient } from "@/lib/stripe/config";
import { postPaymentFailedMessage, postPaymentReceivedReceipt } from "@/lib/stripe/notify";
import { paidOnlineMethod, type OnlinePaymentMethod } from "@/lib/stripe/online-payment-methods";
import type { Invoice } from "@/lib/invoices/types";
import type { PaymentObligationKind } from "@/lib/payments/types";
import {
  abandonTourProtectionFromWebhook,
  completeProtectedTourFromWebhook,
  failTourProtectionFromWebhook,
  markTourProtectionRefundedFromStripe,
  tourProtectionRequestExists,
} from "@/lib/tours/protection";
import { isTourProtectionMetadata } from "@/lib/tours/protection-rules";
import {
  capabilitySnapshotFromAccount,
  persistConnectedAccountCapabilitiesByAccountId,
} from "@/lib/stripe/account-capabilities";

type PiMetadata = {
  htc_payment_line_item_id?: string;
  htc_venue_id?: string;
  htc_client_id?: string;
  htc_schedule_id?: string;
  htc_kind?: string;
  htc_tour_protection_request_id?: string;
  // Legacy keys — still accepted for PaymentIntents created before brand cleanup.
  wevenu_payment_line_item_id?: string;
  wevenu_venue_id?: string;
  wevenu_client_id?: string;
  wevenu_schedule_id?: string;
};

function paymentMeta(meta: PiMetadata) {
  return {
    itemId: meta.htc_payment_line_item_id ?? meta.wevenu_payment_line_item_id,
    venueId: meta.htc_venue_id ?? meta.wevenu_venue_id,
    clientId: meta.htc_client_id ?? meta.wevenu_client_id,
    scheduleId: meta.htc_schedule_id ?? meta.wevenu_schedule_id,
  };
}

async function paymentMethodTypeFrom(pi: Stripe.PaymentIntent, venueId: string): Promise<OnlinePaymentMethod> {
  return paidOnlineMethod(pi.payment_method_types, async () => {
    if (pi.payment_method && typeof pi.payment_method !== "string") return pi.payment_method.type;
    if (!pi.payment_method) return null;
    const { data: venue } = await createAdminClient()
      .from("venues").select("stripe_account_id").eq("id", venueId)
      .maybeSingle<{ stripe_account_id: string | null }>();
    if (!venue?.stripe_account_id) return null;
    const method = await getStripeClient().paymentMethods.retrieve(
      pi.payment_method, {}, { stripeAccount: venue.stripe_account_id },
    );
    return method.type;
  });
}

/**
 * payment_intent.succeeded — the one canonical "funds are guaranteed"
 * signal, used for both card (fires almost immediately) and ACH (fires
 * once the debit actually settles, days later). An invoice is never
 * marked paid before this fires.
 */
export async function handlePaymentIntentSucceeded(
  pi: Stripe.PaymentIntent,
  connectedAccountVenueId: string | null,
): Promise<void> {
  const meta = pi.metadata as PiMetadata;
  const { itemId, venueId, clientId, scheduleId } = paymentMeta(meta);

  if (itemId || isTourProtectionMetadata(meta)) {
    const handled = await completeProtectedTourFromWebhook({
      requestId: meta.htc_tour_protection_request_id ?? itemId ?? null,
      connectedAccountVenueId,
      metadataVenueId: venueId ?? null,
      stripePaymentIntentId: pi.id,
      stripePaymentMethodId: typeof pi.payment_method === "string" ? pi.payment_method : pi.payment_method?.id ?? null,
      stripeCustomerId: typeof pi.customer === "string" ? pi.customer : pi.customer?.id ?? null,
    });
    if (handled === "handled") return;
  }

  if (!itemId || !venueId || !scheduleId) return; // not one of ours (or malformed) — nothing to do

  const admin = createAdminClient();
  const method = await paymentMethodTypeFrom(pi, venueId);
  const paidAmount = pi.amount_received / 100;
  const feeAmount = Math.max(0, Number(pi.metadata?.htc_method_fee_amount ?? 0));
  const feeTaxAmount = Math.max(0, Number(pi.metadata?.htc_method_fee_tax_amount ?? 0));
  const installmentCollected = Math.max(0, Math.round((paidAmount - feeAmount - feeTaxAmount) * 100) / 100);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: scheduleRow } = await (admin as any).from("payment_schedules")
    .select("invoice_id")
    .eq("id", scheduleId)
    .eq("venue_id", venueId)
    .maybeSingle();
  const linkedInvoiceId = (scheduleRow?.invoice_id as string | null | undefined) ?? null;
  if (linkedInvoiceId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: invoiceRow } = await (admin as any).from("invoices")
      .select("status, is_couple_visible, balance_due, invoice_number")
      .eq("id", linkedInvoiceId)
      .eq("venue_id", venueId)
      .maybeSingle();
    const { invoiceOpenToCouplePayment, capturedInstallmentExceedsBalance } = await import("@/lib/payments/collectible");
    const open = invoiceOpenToCouplePayment({
      status: invoiceRow?.status ?? null,
      isCoupleVisible: invoiceRow?.is_couple_visible ?? null,
    });
    const balanceDue = Number(invoiceRow?.balance_due ?? 0);
    if (!open || capturedInstallmentExceedsBalance({ installmentCollected, invoiceBalanceDue: balanceDue })) {
      const { postCapturedPaymentNeedsReview } = await import("@/lib/stripe/notify");
      await postCapturedPaymentNeedsReview(admin, venueId, clientId ?? null, {
        amount: paidAmount,
        invoiceNumber: invoiceRow?.invoice_number ?? null,
        paymentIntentId: pi.id,
        reason: !open
          ? "This invoice is not open for client payment."
          : "The captured amount is more than the balance still owed.",
      });
      return;
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const marked = await paymentsRepo.markItemPaidFromStripe(admin as any, venueId, itemId, {
    paidAmount,
    stripePaymentIntentId: pi.id,
    stripePaymentMethodType: method,
    installmentCollected,
  });
  if (!marked.ok) { console.error(`[stripe webhook] markItemPaidFromStripe failed for ${itemId}`, marked.message); return; }
  try {
    const { enrollAutopayFromSucceededPayment, markAutopayAttemptSucceeded } = await import("@/lib/payments/autopay-service");
    await enrollAutopayFromSucceededPayment({
      venueId,
      clientId: clientId ?? null,
      scheduleId,
      paymentIntent: pi,
    });
    if ((pi.metadata as PiMetadata & { htc_autopay?: string }).htc_autopay === "1") {
      await markAutopayAttemptSucceeded(venueId, itemId, pi.id);
    }
  } catch (err) {
    console.error("[stripe webhook] autopay enrollment failed", err);
  }
  if (marked.alreadyPaid) return; // idempotent redelivery — everything below already ran once

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await cancelRemindersForPaymentLineItem(admin as any, venueId, itemId);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await paymentsRepo.insertPaymentActivity(admin as any, venueId, scheduleId, "payment_received",
    `Payment received: $${paidAmount.toLocaleString()}`, `Via Stripe (${method === "us_bank_account" ? "ACH" : "card"})`);

  void enqueueQuickBooksSync(venueId, "payment", marked.splitItemId ?? itemId, { paidAmount });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: sch } = await (admin as any).from("payment_schedules")
    .select("invoice_id, event_id").eq("id", scheduleId).maybeSingle();
  const invoiceId = sch?.invoice_id as string | null | undefined;
  const eventId = sch?.event_id as string | null | undefined;

  if (invoiceId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await paymentsRepo.reconcileInvoiceBalance(admin as any, venueId, invoiceId);
    try {
      const { closePlanOnceInvoiceIsPaid } = await import("@/lib/payments/service");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await closePlanOnceInvoiceIsPaid(admin as any, venueId, scheduleId, invoiceId);
    } catch (err) {
      // The payment is recorded. Reminders and screens still follow the invoice balance.
      console.error("[stripe webhook] closing the paid plan failed", itemId, err instanceof Error ? err.message : err);
    }
  }
  if (eventId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await triggerAutoComplete(admin as any, venueId, eventId, "payment_received", "payment", itemId);
    // Option B: complete only Final Payment tasks bound to THIS line.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await completeFinalPaymentTasksBoundToLine(admin as any, venueId, itemId);
  }

  {
    const { emitPlatformEventWithClient } = await import("@/lib/platform-events/service");
    await emitPlatformEventWithClient(admin, {
      eventType: "Payment.Received",
      sourceFeature: "payments",
      entityType: "payment_line_item",
      entityId: itemId,
      venueId,
      clientId: clientId ?? null,
      actor: { type: "client", id: clientId ?? null, name: null },
      payload: { scheduleId, eventId: eventId ?? null, source: "stripe" },
    });
  }

  // Final Payment obligation Luv (Impl 7) — distinct from paid-in-full below.
  if (eventId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: paidLine } = await (admin as any).from("payment_line_items")
      .select("obligation_kind").eq("id", itemId).eq("venue_id", venueId).maybeSingle();
    await celebrateFinalPaymentObligationIfNeeded(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      admin as any,
      venueId,
      eventId,
      itemId,
      (paidLine?.obligation_kind as PaymentObligationKind | null) ?? null,
    );
  }

  // Final Payment Received — same guard shape as markLineItemPaid: reads
  // computePaymentsReadiness's own "complete" status, insert-only (the
  // luv_celebrations unique constraint is the real "first time" check).
  if (eventId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: eventInvoices } = await (admin as any).from("invoices").select("*").eq("venue_id", venueId).eq("event_id", eventId);
    const invoices = (eventInvoices ?? []) as unknown as Invoice[];
    if (invoices.length > 0 && computePaymentsReadiness(invoices).status === "complete") {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: ev } = await (admin as any).from("events").select("client_id").eq("id", eventId).maybeSingle();
      if (ev?.client_id) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (admin as any).from("luv_celebrations")
          .insert({ venue_id: venueId, client_id: ev.client_id, event_id: eventId, celebration_type: "final_payment_received", entity_id: invoiceId });
      }
    }
  }

  if (clientId) {
    const feeKind = pi.metadata?.htc_method_fee_kind === "venmo_zelle" ? "Venmo / Zelle fee" : feeAmount > 0 ? "Card fee" : null;
    await postPaymentReceivedReceipt(admin, venueId, clientId, scheduleId, paidAmount, method, {
      amount: feeAmount,
      taxAmount: feeTaxAmount,
      label: feeKind,
    });
  }
}

/** payment_intent.processing — ACH only. Debit initiated, not yet settled. */
export async function handlePaymentIntentProcessing(
  pi: Stripe.PaymentIntent,
): Promise<void> {
  const meta = pi.metadata as PiMetadata;
  const { itemId, venueId } = paymentMeta(meta);
  const requestId = meta.htc_tour_protection_request_id ?? itemId ?? null;
  if (requestId && await tourProtectionRequestExists(requestId)) return;
  if (!itemId || !venueId) return;

  const admin = createAdminClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await paymentsRepo.markItemProcessing(admin as any, venueId, itemId, {
    stripePaymentIntentId: pi.id, stripePaymentMethodType: await paymentMethodTypeFrom(pi, venueId),
  });
}

/** payment_intent.payment_failed — an immediate card decline, or an ACH debit that failed after initiating (e.g. insufficient funds). Reverts to pending — nothing was actually collected. */
export async function handlePaymentIntentFailed(
  pi: Stripe.PaymentIntent,
  connectedAccountVenueId: string | null,
): Promise<void> {
  const meta = pi.metadata as PiMetadata;
  const { itemId, venueId, clientId } = paymentMeta(meta);
  if (itemId || isTourProtectionMetadata(meta)) {
    const handled = await failTourProtectionFromWebhook({
      requestId: meta.htc_tour_protection_request_id ?? itemId ?? null,
      connectedAccountVenueId,
    });
    if (handled === "handled") return;
  }
  if (!itemId || !venueId) return;

  const { failAutopayFromWebhook } = await import("@/lib/payments/autopay-service");
  if (await failAutopayFromWebhook(pi)) return;

  const admin = createAdminClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: item } = await (admin as any).from("payment_line_items").select("label, status").eq("id", itemId).eq("venue_id", venueId).maybeSingle();
  if (!item || item.status !== "processing") return; // a failed card auth that never left 'pending' — nothing to revert

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await paymentsRepo.revertItemToPending(admin as any, venueId, itemId);

  if (clientId) {
    const reason = pi.last_payment_error?.message ?? null;
    await postPaymentFailedMessage(admin, venueId, clientId, item.label as string, reason, itemId);
  }
}

/** charge.refunded — confirms a refund Hello to Cheers already initiated (lib/payments/service.ts's refundLineItem_ calls Stripe synchronously; this is a defensive, idempotent confirmation, not the primary trigger). */
export async function handleChargeRefunded(
  charge: Stripe.Charge,
  connectedAccountVenueId: string | null,
): Promise<void> {
  const paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!paymentIntentId) return;

  const tourHandled = await markTourProtectionRefundedFromStripe(paymentIntentId, connectedAccountVenueId);
  if (tourHandled === "handled") return;

  const admin = createAdminClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: item } = await (admin as any).from("payment_line_items")
    .select("id, venue_id, schedule_id, status, amount, paid_amount, refunded_amount, due_date, method_fee_kind, method_fee_amount, method_fee_refunded_amount, method_fee_tax_amount, method_fee_tax_refunded_amount")
    .eq("stripe_payment_intent_id", paymentIntentId).maybeSingle();
  if (!item) return; // not one of ours
  if (item.status === "refunded") return; // already finalized locally — idempotent no-op

  // The synchronous refund path (lib/payments/service.ts's refundLineItem_)
  // already updates the ledger on a successful stripe.refunds.create()
  // call. If this event arrives and the item is still 'paid' (meaning the
  // synchronous path hasn't run — e.g. a refund issued directly in the
  // Stripe Dashboard rather than through Hello to Cheers), reconcile it here so the
  // ledger doesn't silently drift from what Stripe actually did.
  if (!isRefundableStatus(item.status)) return;

  const refund = installmentRefundFromStripe({
    stripeRefundedTotal: charge.amount_refunded / 100,
    collected: item.paid_amount != null ? Number(item.paid_amount) : Number(item.amount),
    refunded: Number(item.refunded_amount ?? 0),
    fee: Number(item.method_fee_amount ?? 0),
    feeRefunded: Number(item.method_fee_refunded_amount ?? 0),
    feeTax: Number(item.method_fee_tax_amount ?? 0),
    feeTaxRefunded: Number(item.method_fee_tax_refunded_amount ?? 0),
  });
  if (!(refund.amount > 0)) return; // already recorded
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const outcome = await paymentsRepo.refundLineItem(admin as any, item.venue_id, item.id, refund.amount, undefined, refund);
  if (!outcome.ok) {
    console.error(`[stripe webhook] refund not recorded for ${item.id}`, outcome.message);
    return;
  }
  void enqueueQuickBooksSync(item.venue_id, "refund", item.id, {
    refundedAmount: outcome.newRefundedTotal,
    paidAmount: outcome.paidAmount,
    reason: null,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: schedule } = await (admin as any).from("payment_schedules").select("invoice_id").eq("id", item.schedule_id).maybeSingle();
  if (schedule?.invoice_id) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await paymentsRepo.reconcileInvoiceBalance(admin as any, item.venue_id, schedule.invoice_id);
    const { alignIssuedInvoicePaymentPlan } = await import("@/lib/payments/service");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { refundReopenedDueDate } = await import("@/lib/invoices/issued-revision");
    const { venueToday } = await import("@/lib/venue/timezone");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: venue } = await (admin as any).from("venues").select("timezone").eq("id", item.venue_id).maybeSingle();
    const today = venueToday(venue?.timezone ?? null);
    await alignIssuedInvoicePaymentPlan(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      admin as any,
      item.venue_id,
      schedule.invoice_id,
      refundReopenedDueDate(item.due_date ?? null, today),
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await paymentsRepo.insertPaymentActivity(admin as any, item.venue_id, item.schedule_id,
    outcome.newStatus === "refunded" ? "refunded" : "partially_refunded",
    refundActivityTitle(outcome), "Issued in Stripe");
}

function setupIntentIdFrom(session: Stripe.Checkout.Session): string | null {
  if (typeof session.setup_intent === "string") return session.setup_intent;
  return session.setup_intent?.id ?? null;
}

function paymentIntentIdFrom(session: Stripe.Checkout.Session): string | null {
  if (typeof session.payment_intent === "string") return session.payment_intent;
  return session.payment_intent?.id ?? null;
}

function paymentMethodIdFrom(session: Stripe.Checkout.Session): string | null {
  const setup = typeof session.setup_intent === "object" ? session.setup_intent : null;
  if (setup && typeof setup.payment_method === "string") return setup.payment_method;
  if (setup && setup.payment_method && typeof setup.payment_method === "object") {
    return setup.payment_method.id;
  }
  return null;
}

/**
 * checkout.session.completed — authoritative for Setup mode (no payment_intent)
 * and a second success signal for fee mode. book_protected_tour is idempotent.
 */
export async function handleCheckoutSessionCompleted(
  session: Stripe.Checkout.Session,
  connectedAccountVenueId: string | null,
): Promise<void> {
  const meta = (session.metadata ?? {}) as PiMetadata;
  if (session.mode === "payment" && session.payment_status !== "paid") return;
  if (session.mode === "setup" && session.status !== "complete") return;

  const { replaceAutopayMethodFromSetup } = await import("@/lib/payments/autopay-service");
  const replaced = await replaceAutopayMethodFromSetup(session);
  if (replaced.handled && replaced.pendingVerification) return;
  if (replaced.handled && !replaced.ok) {
    throw new Error(replaced.message ?? "Autopay method replacement failed.");
  }
  if (replaced.handled) return;

  await completeProtectedTourFromWebhook({
    requestId: meta.htc_tour_protection_request_id ?? meta.htc_payment_line_item_id ?? null,
    checkoutSessionId: session.id,
    connectedAccountVenueId,
    metadataVenueId: meta.htc_venue_id ?? meta.wevenu_venue_id ?? null,
    stripePaymentIntentId: paymentIntentIdFrom(session),
    stripeSetupIntentId: setupIntentIdFrom(session),
    stripePaymentMethodId: paymentMethodIdFrom(session),
    stripeCustomerId: typeof session.customer === "string" ? session.customer : session.customer?.id ?? null,
  });
}

export async function handleCheckoutSessionExpired(
  session: Stripe.Checkout.Session,
  connectedAccountVenueId: string | null,
): Promise<void> {
  await abandonTourProtectionFromWebhook({
    checkoutSessionId: session.id,
    connectedAccountVenueId,
  });
}

/**
 * account.updated — Stripe Connect capability / KYC drift.
 *
 * Persists the account's current charges_enabled onto the venue that owns
 * stripe_account_id. Unknown accounts are ignored (no cross-venue write).
 * Duplicate deliveries are gated by stripe_webhook_events in the route;
 * this handler is itself a pure upsert of the capability columns.
 */
export async function handleAccountUpdated(
  account: Stripe.Account,
  connectedAccountVenueId: string | null,
): Promise<void> {
  if (!account?.id) return;

  // Prefer the Connect event's account → venue resolution; still require
  // the Account object id to match that venue's stored stripe_account_id
  // via the persist helper so a mismatched payload cannot retarget another row.
  const snapshot = capabilitySnapshotFromAccount(account);
  const admin = createAdminClient();
  const result = await persistConnectedAccountCapabilitiesByAccountId(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    admin as any,
    account.id,
    snapshot,
  );

  if (!result.ok) {
    if (result.reason === "not_found") {
      // Not an HTC-connected account (or already disconnected) — ignore.
      return;
    }
    console.error("[stripe webhook] account.updated persist failed", result.message);
    throw new Error(result.message ?? "account.updated persist failed");
  }

  // If the route resolved a venue from event.account, it must be the same
  // row we updated — otherwise something is inconsistent and we must not
  // silently accept a cross-wire (should be unreachable given the lookup).
  if (connectedAccountVenueId && connectedAccountVenueId !== result.venueId) {
    console.error("[stripe webhook] account.updated venue mismatch", {
      connectedAccountVenueId,
      updatedVenueId: result.venueId,
    });
    throw new Error("account.updated venue mismatch");
  }
}
