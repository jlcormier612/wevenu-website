import { NextResponse } from "next/server";
import type Stripe from "stripe";

import { sendReactivationEmail } from "@shared/email";
import {
  loadLiveStore,
  reactivateRelationshipAccount,
  recordPaymentFailed,
  resolveRelationshipForSubscription,
  type DunningDay,
} from "@shared/relationships";
import { createVenueEnrollment } from "@/lib/crm/service";
import {
  isAutomaticFoundingMember,
  parseOnboardingType,
  parseWelcomeBackRequested,
} from "@/lib/marketing/enrollment";
import { syncSubscriptionLifecycleToRelationship } from "@/lib/relationships/bridge";
import { getMarketingSiteUrl, getStripe, shouldProvisionFromCheckoutSession } from "@/lib/stripe/config";
import {
  couponIdsFromSubscription,
  estimateMrrCentsFromPlan,
  mrrCentsFromStripeSubscription,
  summarizeRecurringDiscount,
  type RecurringCouponLike,
} from "@/lib/stripe/mrr";
import {
  FOUNDING_PERCENT_OFF,
  WEVEN_PERCENT_OFF,
  WEVEN_WHITE_GLOVE_AMOUNT_CENTS,
  WHITE_GLOVE_AMOUNT_CENTS,
  getPricingOfferStore,
  isPricingLaunchV1Ready,
  planKeyFromLaunchPriceId,
  requireDurablePricingOfferStore,
  shouldHonorIssuedFoundingOffer,
  tryParseSaasPlanKey,
} from "@shared/pricing";
import { shouldEndFoundingEligibilityOnSubscriptionEvent } from "@shared/pricing/founding-lifecycle";

export const runtime = "nodejs";

/**
 * Stripe webhook for Hello to Cheers SaaS subscription lifecycle.
 *
 * checkout.session.completed → enrollment + Relationship + emails + product sync
 *   (WG defers product sync)
 * customer.subscription.* → lifecycle status / MRR
 * invoice.payment_failed → dunning schedule (0/3/7/14/21)
 * invoice.paid → clear dunning / reactivate when recovering from past_due
 */
export async function POST(request: Request) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!secret) {
    return NextResponse.json(
      { error: "STRIPE_WEBHOOK_SECRET is not configured." },
      { status: 500 },
    );
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing signature." }, { status: 400 });
  }

  const payload = await request.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(payload, signature, secret);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid signature.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      await handleCheckoutCompleted(stripe, session);
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const subscription = event.data.object as Stripe.Subscription;
      await handleSubscriptionLifecycle(
        stripe,
        subscription,
        event.type === "customer.subscription.deleted",
        event.type === "customer.subscription.created",
        event.created,
      );
      break;
    }
    case "invoice.paid": {
      const invoice = event.data.object as Stripe.Invoice;
      await handleInvoicePaid(stripe, invoice, event.id);
      break;
    }
    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      await handleInvoicePaymentFailed(stripe, invoice);
      break;
    }
    default:
      console.info(`[stripe] unhandled event ${event.type}`);
  }

  return NextResponse.json({ received: true });
}

function readWelcomeBackFromMeta(meta: Stripe.Metadata): boolean {
  return parseWelcomeBackRequested(
    meta.welcome_back ?? meta.welcome_back_requested,
  );
}

function readFoundingFromMeta(meta: Stripe.Metadata): boolean {
  const foundingFromMeta = meta.founding_member;
  if (foundingFromMeta != null) {
    return parseWelcomeBackRequested(foundingFromMeta);
  }
  // Launch V1: never recheck soft-milestone capacity after Session creation.
  // Missing metadata ⇒ non-founding (fail closed for discount).
  if (isPricingLaunchV1Ready()) {
    return false;
  }
  return isAutomaticFoundingMember();
}

async function resolveCustomerEmailAndVenue(
  stripe: Stripe,
  customerId: string | null,
  fallbackEmail: string | null,
  fallbackVenue: string,
): Promise<{ email: string | null; venueName: string }> {
  let customerEmail = fallbackEmail;
  let venueName = fallbackVenue;

  if (customerId && (!venueName || !customerEmail)) {
    try {
      const customer = await stripe.customers.retrieve(customerId);
      if (!customer.deleted) {
        if (!customerEmail && customer.email) {
          customerEmail = customer.email;
        }
        if (!venueName) {
          // Never fall back to Stripe's billing name here — that's the
          // subscriber's own name, not the venue's. Only an explicit
          // venue_name in Customer metadata is a legitimate source.
          venueName = customer.metadata?.venue_name?.trim() || "";
        }
      }
    } catch (error) {
      console.warn("[stripe] unable to load customer", error);
    }
  }

  if (!venueName) {
    venueName = customerEmail
      ? customerEmail.split("@")[0] || "Unknown venue"
      : "Unknown venue";
  }

  return { email: customerEmail, venueName };
}

async function loadSubscriptionForMrr(
  stripe: Stripe,
  subscriptionId: string | null,
): Promise<Stripe.Subscription | null> {
  if (!subscriptionId) return null;
  try {
    return await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ["items.data.price", "discounts"],
    });
  } catch (error) {
    console.warn("[stripe] unable to load subscription for MRR", error);
    return null;
  }
}

async function loadCouponsForSubscription(
  stripe: Stripe,
  subscription: Stripe.Subscription,
): Promise<Record<string, RecurringCouponLike>> {
  const couponsById: Record<string, RecurringCouponLike> = {};
  for (const couponId of couponIdsFromSubscription(subscription)) {
    try {
      const coupon = await stripe.coupons.retrieve(couponId, {
        expand: ["applies_to"],
      });
      couponsById[couponId] = {
        id: coupon.id,
        name: coupon.name,
        percent_off: coupon.percent_off,
        amount_off: coupon.amount_off,
        applies_to: coupon.applies_to ?? null,
        valid: coupon.valid,
      };
    } catch (error) {
      console.warn("[stripe] unable to load coupon for MRR", {
        couponId,
        error,
      });
    }
  }
  return couponsById;
}

async function resolveMrrFromSubscription(
  stripe: Stripe,
  subscription: Stripe.Subscription | null,
  plan: string,
): Promise<{
  mrrCents: number;
  discountName: string | null;
  couponsById: Record<string, RecurringCouponLike>;
}> {
  if (!subscription) {
    return {
      mrrCents: estimateMrrCentsFromPlan(plan),
      discountName: null,
      couponsById: {},
    };
  }
  const couponsById = await loadCouponsForSubscription(stripe, subscription);
  const fromStripe = mrrCentsFromStripeSubscription(subscription, couponsById);
  const discount = summarizeRecurringDiscount(subscription, couponsById);
  return {
    mrrCents: fromStripe > 0 ? fromStripe : estimateMrrCentsFromPlan(plan),
    discountName: discount?.name ?? null,
    couponsById,
  };
}

async function createBillingPortalUrl(
  stripe: Stripe,
  customerId: string | null,
): Promise<string | null> {
  if (!customerId) return null;
  try {
    const siteUrl = getMarketingSiteUrl();
    const portal = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${siteUrl}/pricing`,
    });
    return portal.url;
  } catch (error) {
    console.warn("[stripe] billing portal create failed", error);
    return null;
  }
}

async function handleCheckoutCompleted(
  stripe: Stripe,
  session: Stripe.Checkout.Session,
): Promise<void> {
  const meta = session.metadata ?? {};
  const plan = meta.plan_tier ?? meta.htc_plan ?? meta.wevenu_plan ?? "unknown";
  const welcomeBack = readWelcomeBackFromMeta(meta);
  const onboardingType = parseOnboardingType(meta.onboarding_type);
  const wevenDeclaredMeta = parseWelcomeBackRequested(meta.weven_declared);

  // Prefer durable issued offer when Launch V1 is active — honors founding even
  // if the soft 100 milestone was reached after this Session was created.
  let foundingMember = readFoundingFromMeta(meta);
  const offerStore = isPricingLaunchV1Ready()
    ? requireDurablePricingOfferStore()
    : getPricingOfferStore();
  let checkoutOffer = await offerStore.getOfferBySessionId(session.id);
  if (!checkoutOffer && meta.checkout_offer_id) {
    checkoutOffer = await offerStore.getOfferById(meta.checkout_offer_id);
    if (checkoutOffer && !checkoutOffer.checkoutSessionId) {
      checkoutOffer = await offerStore.attachCheckoutSession(
        checkoutOffer.id,
        session.id,
      );
    }
  }
  if (checkoutOffer) {
    foundingMember = shouldHonorIssuedFoundingOffer(checkoutOffer);
  }
  const wevenDeclared =
    Boolean(checkoutOffer?.wevenDeclared) || wevenDeclaredMeta;

  const customerId =
    typeof session.customer === "string"
      ? session.customer
      : session.customer?.id ?? null;

  const { email: customerEmail, venueName } = await resolveCustomerEmailAndVenue(
    stripe,
    customerId,
    session.customer_details?.email?.trim() ||
      session.customer_email?.trim() ||
      null,
    meta.venue_name?.trim() || "",
  );

  const ownerFirstName = meta.owner_first_name?.trim() || null;
  const ownerLastName = meta.owner_last_name?.trim() || null;

  const subscriptionId =
    typeof session.subscription === "string"
      ? session.subscription
      : session.subscription?.id ?? null;

  const subscription = await loadSubscriptionForMrr(stripe, subscriptionId);
  const { mrrCents, discountName } = await resolveMrrFromSubscription(
    stripe,
    subscription,
    plan,
  );

  let whiteGloveAmountCents: number | null = null;
  if (onboardingType === "white_glove") {
    const wgPriceId =
      checkoutOffer?.whiteGlovePriceId?.trim() ||
      meta.white_glove_price_id?.trim() ||
      null;
    if (wgPriceId) {
      try {
        const wgPrice = await stripe.prices.retrieve(wgPriceId);
        whiteGloveAmountCents =
          typeof wgPrice.unit_amount === "number" ? wgPrice.unit_amount : null;
      } catch (error) {
        console.warn("[stripe] unable to load White Glove price for notify", {
          wgPriceId,
          error,
        });
      }
    }
    if (whiteGloveAmountCents == null) {
      whiteGloveAmountCents = wevenDeclared
        ? WEVEN_WHITE_GLOVE_AMOUNT_CENTS
        : WHITE_GLOVE_AMOUNT_CENTS;
    }
  }

  if (
    !shouldProvisionFromCheckoutSession({
      paymentStatus: session.payment_status,
      subscriptionStatus: subscription?.status ?? null,
    })
  ) {
    console.info(
      "[stripe] checkout.session.completed — skip provisioning (payment not successful)",
      {
        sessionId: session.id,
        paymentStatus: session.payment_status,
        subscriptionStatus: subscription?.status ?? null,
        subscriptionId,
      },
    );
    return;
  }

  try {
    const record = await createVenueEnrollment({
      stripeSubscriptionId: subscriptionId,
      stripeCustomerId: customerId,
      stripeCheckoutSessionId: session.id,
      venueName,
      customerEmail,
      customerFirstName: ownerFirstName,
      customerLastName: ownerLastName,
      plan,
      planName: meta.plan_name?.trim() || null,
      foundingMember,
      welcomeBackRequested: welcomeBack,
      onboardingType,
      paymentStatus: session.payment_status === "paid" ? "successful" : "pending",
      mrrCents,
      discountName,
      whiteGloveAmountCents,
    });

    // Phase 4 — link reservation to this Session (fulfillment waits for venue activation).
    const orgReservationId = meta.org_reservation_id?.trim() || null;
    if (orgReservationId || meta.group_eligible === "true") {
      try {
        const { isPricingGroupV1FlagEnabled } = await import("@shared/pricing");
        const { requireDurableGroupOrgStore } = await import(
          "@shared/pricing/group-org-store-access"
        );
        if (isPricingGroupV1FlagEnabled()) {
          const orgStore = requireDurableGroupOrgStore();
          let reservation = orgReservationId
            ? await orgStore.getReservationById(orgReservationId)
            : null;
          if (!reservation) {
            reservation = await orgStore.getReservationByCheckoutSessionId(
              session.id,
            );
          }
          if (reservation && reservation.status === "reserved") {
            await orgStore.attachCheckoutSession({
              reservationId: reservation.id,
              stripeCheckoutSessionId: session.id,
              checkoutOfferId: checkoutOffer?.id ?? null,
            });
            console.info("[stripe] Phase 4 reservation attached on paid Checkout", {
              reservationId: reservation.id,
              sessionId: session.id,
            });
          }
        }
      } catch (orgAttachErr) {
        console.error(
          "[stripe] Phase 4 reservation attach failed (activation will retry)",
          orgAttachErr,
        );
      }
    }

    if (checkoutOffer) {
      await offerStore.markOfferStatus(checkoutOffer.id, "paid", {
        paidAt: new Date().toISOString(),
      });
      let wevenGrantId: string | null = null;
      if (foundingMember) {
        const percentOff =
          checkoutOffer.foundingPercentOff ?? FOUNDING_PERCENT_OFF;
        const { created, grant } = await offerStore.earnFoundingGrant({
          offerId: checkoutOffer.id,
          checkoutSessionId: session.id,
          relationshipId: meta.relationship_id || checkoutOffer.relationshipId,
          percentOff,
        });
        console.info("[stripe] founding grant earn", {
          sessionId: session.id,
          offerId: checkoutOffer.id,
          created,
          percentOff,
          grantId: grant.id,
        });
      }
      if (wevenDeclared) {
        const percentOff =
          checkoutOffer.wevenPercentOff ?? WEVEN_PERCENT_OFF;
        // Trust-first: self-declaration earns a durable Weven grant immediately
        // (coupon already applied at Checkout). Claim stays queued for admin review.
        const appliedOfferType =
          checkoutOffer.appliedOfferType ??
          (meta.applied_offer_type === "weven_pct" ||
          meta.applied_offer_type === "founding_pct"
            ? meta.applied_offer_type
            : foundingMember
              ? "founding_pct"
              : null);
        const { grant, created } = await offerStore.earnWevenGrant({
          offerId: checkoutOffer.id,
          checkoutSessionId: session.id,
          percentOff,
        });
        wevenGrantId = grant.id;
        console.info("[stripe] weven grant earn (trust-first declare)", {
          sessionId: session.id,
          offerId: checkoutOffer.id,
          created,
          percentOff,
          grantId: grant.id,
        });
        const claim = await offerStore.upsertWevenClaim({
          checkoutSessionId: session.id,
          checkoutOfferId: checkoutOffer.id,
          stripeSubscriptionId: subscriptionId,
          relationshipId: meta.relationship_id || checkoutOffer.relationshipId,
          ownerEmailNormalized:
            customerEmail?.trim().toLowerCase() ||
            checkoutOffer.ownerEmailNormalized,
          venueNameNormalized:
            venueName.trim().toLowerCase() || checkoutOffer.venueNameNormalized,
          grantId: grant.id,
          appliedOfferType,
          appliedPercentOff:
            appliedOfferType === "weven_pct"
              ? percentOff
              : appliedOfferType === "founding_pct"
                ? checkoutOffer.foundingPercentOff ?? FOUNDING_PERCENT_OFF
                : percentOff,
          foundingAlsoEarned: foundingMember,
        });
        console.info("[stripe] weven claim upsert (admin review)", {
          sessionId: session.id,
          claimId: claim.id,
          reviewStatus: claim.reviewStatus,
          foundingAlsoEarned: claim.foundingAlsoEarned,
          appliedOfferType: claim.appliedOfferType,
          grantId: claim.grantId,
        });
      }
    }

    console.info("[stripe] checkout.session.completed → venue enrollment", {
      enrollmentId: record.id,
      plan: record.plan,
      foundingMember: record.foundingMember,
      welcomeBack: record.welcomeBackRequested,
      wevenDeclared,
      welcomeBackVerified: record.welcomeBackVerified,
      onboardingType: record.onboardingType,
      mrrCents: record.mrrCents,
      relationshipId: meta.relationship_id || null,
      legalAccepted: meta.legal_accepted === "true",
      pricingMode: meta.pricing_mode || null,
      checkoutOfferId: checkoutOffer?.id ?? null,
    });

    // Stage 2 — Custom Offer activation (idempotent markPaid).
    const salesOfferId = meta.sales_offer_id?.trim() || null;
    if (salesOfferId && meta.pricing_mode === "custom_sales_offer") {
      try {
        const { getSalesOfferStore } = await import(
          "@shared/pricing/sales-offer-store-access"
        );
        const salesStore = getSalesOfferStore();
        const paid = await salesStore.markPaid({
          offerId: salesOfferId,
          checkoutSessionId: session.id,
        });
        console.info("[stripe] custom sales offer marked paid", {
          salesOfferId,
          status: paid.status,
          sessionId: session.id,
          relationshipId: meta.relationship_id || null,
        });
      } catch (salesOfferErr) {
        console.error(
          "[stripe] custom sales offer markPaid failed (webhook should retry)",
          salesOfferErr,
        );
        throw salesOfferErr;
      }
    }
  } catch (error) {
    console.error("[stripe] failed to create venue enrollment", error);
    throw error;
  }
}

function resolveSaasPlanKeyFromSubscription(
  subscription: Stripe.Subscription,
  metaPlan: string | null,
): string | null {
  const fromMeta = tryParseSaasPlanKey(metaPlan);
  if (fromMeta) return fromMeta;
  const priceId =
    typeof subscription.items?.data?.[0]?.price === "string"
      ? subscription.items.data[0].price
      : subscription.items?.data?.[0]?.price?.id ?? null;
  return planKeyFromLaunchPriceId(priceId);
}

function assertEntitlementSyncRetryable(
  result: { ok: boolean; detail: string },
  context: string,
): void {
  if (result.ok) return;
  const detail = result.detail || "";
  // Venue not provisioned yet — throw so Stripe retries after provisioning.
  if (
    /no matching product venue|venue not found|entitlement API 404/i.test(detail)
  ) {
    throw new Error(`${context}: ${detail}`);
  }
  console.warn(`[stripe] ${context}`, { detail });
}

async function handleSubscriptionLifecycle(
  stripe: Stripe,
  subscription: Stripe.Subscription,
  deleted: boolean,
  _created: boolean,
  eventCreatedUnix?: number,
): Promise<void> {
  const meta = subscription.metadata ?? {};
  const plan = meta.plan_tier ?? meta.htc_plan ?? meta.wevenu_plan ?? null;
  const saasPlanKey = resolveSaasPlanKeyFromSubscription(subscription, plan);
  const stripeEventCreatedAt =
    typeof eventCreatedUnix === "number"
      ? new Date(eventCreatedUnix * 1000).toISOString()
      : null;
  const customerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : subscription.customer?.id ?? null;

  const { email, venueName } = await resolveCustomerEmailAndVenue(
    stripe,
    customerId,
    null,
    meta.venue_name?.trim() || "",
  );

  let mrrSource: Stripe.Subscription = subscription;
  const preliminaryCoupons = await loadCouponsForSubscription(
    stripe,
    subscription,
  );
  if (
    mrrCentsFromStripeSubscription(subscription, preliminaryCoupons) <= 0 &&
    !deleted
  ) {
    const loaded = await loadSubscriptionForMrr(stripe, subscription.id);
    if (loaded) mrrSource = loaded;
  }

  const { mrrCents } = await resolveMrrFromSubscription(
    stripe,
    mrrSource,
    plan ?? "",
  );

  await syncSubscriptionLifecycleToRelationship({
    email,
    venueName: meta.venue_name?.trim() || venueName,
    plan,
    planName: meta.plan_name?.trim() || null,
    foundingMember:
      meta.founding_member != null ? readFoundingFromMeta(meta) : undefined,
    welcomeBackRequested:
      meta.welcome_back != null || meta.welcome_back_requested != null
        ? readWelcomeBackFromMeta(meta)
        : undefined,
    onboardingType: meta.onboarding_type
      ? parseOnboardingType(meta.onboarding_type)
      : null,
    stripeSubscriptionId: subscription.id,
    stripeCustomerId: customerId,
    mrrCents,
    stripeStatus: subscription.status,
    deleted,
    allowCreate: Boolean(email),
  });

  // Sync authoritative Stripe period/cancel facts → product entitlement.
  // Never suspend early solely because cancel_at_period_end flipped true.
  try {
    const { syncStripeEntitlementToProduct } = await import(
      "@shared/product-sync/entitlement-sync"
    );
    const store = await loadLiveStore();
    const relResolution = resolveRelationshipForSubscription(
      store.relationships,
      {
        stripeSubscriptionId: subscription.id,
        stripeCustomerId: customerId,
      },
    );
    if (!relResolution.ok && relResolution.reason === "ambiguous") {
      console.warn(
        "[stripe] entitlement sync skipped CRM venue hint — ambiguous relationship",
        {
          subscriptionId: subscription.id,
          customerId,
          candidateIds: relResolution.candidateIds,
        },
      );
    }
    const rel = relResolution.ok ? relResolution.relationship : null;

    // Re-retrieve live subscription before entitlement apply (unless deleted)
    // so same-timestamp / concurrent webhook deliveries converge on Stripe's
    // current authoritative status and plan — not a stale event payload.
    let entitlementSource: Stripe.Subscription = subscription;
    if (!deleted) {
      try {
        entitlementSource = await stripe.subscriptions.retrieve(subscription.id, {
          expand: ["items.data.price"],
        });
      } catch (retrieveErr) {
        console.warn(
          "[stripe] entitlement retrieve failed; using event subscription object",
          retrieveErr,
        );
      }
    }

    const periodEndUnix = (
      entitlementSource as { current_period_end?: number }
    ).current_period_end;
    const currentPeriodEnd =
      typeof periodEndUnix === "number"
        ? new Date(periodEndUnix * 1000).toISOString()
        : null;
    const stripeStatus = deleted ? "canceled" : entitlementSource.status;
    const entitlementPlanKey = resolveSaasPlanKeyFromSubscription(
      entitlementSource,
      entitlementSource.metadata?.plan_tier ??
        entitlementSource.metadata?.htc_plan ??
        entitlementSource.metadata?.wevenu_plan ??
        plan,
    );
    const entitlementCustomerId =
      typeof entitlementSource.customer === "string"
        ? entitlementSource.customer
        : entitlementSource.customer?.id ?? customerId;
    // Do not pass ownerEmail for venue resolution — product resolves by
    // venueId / subscription id / unambiguous customer id only.
    const entitlementSync = await syncStripeEntitlementToProduct({
      venueId: rel?.productSync?.venueId ?? null,
      relationshipId: rel?.id ?? null,
      stripeCustomerId: entitlementCustomerId,
      stripeSubscriptionId: entitlementSource.id,
      stripeStatus,
      cancelAtPeriodEnd:
        Boolean(entitlementSource.cancel_at_period_end) && !deleted,
      currentPeriodEnd,
      saasPlanKey: entitlementPlanKey ?? saasPlanKey,
      stripeEventCreatedAt,
      dunningStartedAt: rel?.dunning?.startedAt ?? null,
      dunningClearedAt: rel?.dunning?.clearedAt ?? null,
      preferNonpaymentReason:
        stripeStatus === "past_due" ||
        stripeStatus === "unpaid" ||
        Boolean(rel?.dunning && !rel.dunning.clearedAt),
      reason: deleted
        ? "Stripe subscription deleted"
        : `Stripe subscription ${stripeStatus}`,
    });
    assertEntitlementSyncRetryable(
      entitlementSync,
      "subscription entitlement sync deferred",
    );

    // Founding ends when the subscription fully ends — not on scheduled cancel.
    if (
      shouldEndFoundingEligibilityOnSubscriptionEvent({
        stripeStatus,
        deleted,
        cancelAtPeriodEnd: Boolean(entitlementSource.cancel_at_period_end),
      })
    ) {
      const venueId = rel?.productSync?.venueId?.trim() || null;
      if (venueId) {
        try {
          const offerStore = getPricingOfferStore();
          const result = await offerStore.revokeFoundingGrantForVenue({
            venueId,
            reason: deleted
              ? "stripe_subscription_deleted"
              : `stripe_subscription_${stripeStatus}`,
          });
          console.info("[stripe] founding grant revoke on subscription end", {
            venueId,
            subscriptionId: subscription.id,
            revoked: result.revoked,
            grantId: result.grantId,
          });
        } catch (revokeErr) {
          console.warn("[stripe] founding grant revoke failed", revokeErr);
        }
      }
    }
  } catch (error) {
    console.warn("[stripe] entitlement sync failed", error);
  }

  if (
    !deleted &&
    (subscription.status === "past_due" || subscription.status === "unpaid")
  ) {
    await handleDunningForCustomer(stripe, {
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscription.id,
      email,
    });
  }

  if (!deleted && subscription.status === "active") {
    await maybeReactivateFromPayment({
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscription.id,
      email,
    });
  }

  console.info(`[stripe] subscription lifecycle synced`, {
    id: subscription.id,
    status: subscription.status,
    deleted,
    created: _created,
    mrrCents,
    plan,
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
  });
}

function subscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const legacy = invoice as Stripe.Invoice & {
    subscription?: string | { id?: string } | null;
  };
  if (typeof legacy.subscription === "string") return legacy.subscription;
  if (legacy.subscription && typeof legacy.subscription === "object") {
    return legacy.subscription.id ?? null;
  }
  const parent = (
    invoice as Stripe.Invoice & {
      parent?: {
        subscription_details?: { subscription?: string | { id?: string } | null };
      } | null;
    }
  ).parent?.subscription_details?.subscription;
  if (typeof parent === "string") return parent;
  if (parent && typeof parent === "object") return parent.id ?? null;
  return null;
}

async function handleInvoicePaymentFailed(
  stripe: Stripe,
  invoice: Stripe.Invoice,
): Promise<void> {
  const customerId =
    typeof invoice.customer === "string"
      ? invoice.customer
      : invoice.customer?.id ?? null;
  const subscriptionId = subscriptionIdFromInvoice(invoice);

  const { email } = await resolveCustomerEmailAndVenue(
    stripe,
    customerId,
    invoice.customer_email?.trim() || null,
    "",
  );

  console.info("[stripe] invoice.payment_failed", {
    id: invoice.id,
    customer: customerId,
    subscription: subscriptionId,
  });

  await handleDunningForCustomer(stripe, {
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscriptionId,
    email,
    invoiceId: invoice.id,
  });
}

async function handleDunningForCustomer(
  stripe: Stripe,
  input: {
    stripeCustomerId: string | null;
    stripeSubscriptionId?: string | null;
    email?: string | null;
    invoiceId?: string;
  },
): Promise<void> {
  const result = await recordPaymentFailed({
    stripeCustomerId: input.stripeCustomerId,
    stripeSubscriptionId: input.stripeSubscriptionId,
    email: input.email,
    invoiceId: input.invoiceId,
  });

  if (!result.relationship) return;

  // Always attempt notification when a checkpoint is due OR suspension just happened.
  // Suspension itself is already applied inside recordPaymentFailed when shouldSuspend.
  if (result.reminderDay == null && !result.shouldSuspend) return;

  const portalUrl = await createBillingPortalUrl(
    stripe,
    result.relationship.stripeCustomerId || input.stripeCustomerId,
  );
  const day = (result.reminderDay ?? 21) as DunningDay;

  try {
    const { sendDunningCheckpointEmail } = await import(
      "@shared/relationships/dunning-notify"
    );
    const notify = await sendDunningCheckpointEmail({
      relationshipId: result.relationship.id,
      day,
      shouldSuspend: result.shouldSuspend,
      billingPortalUrl: portalUrl,
    });
    if (notify.error) {
      console.error("[stripe] dunning email failed", notify.error);
    }
  } catch (error) {
    console.error("[stripe] dunning email failed", error);
  }
}

async function handleInvoicePaid(
  stripe: Stripe,
  invoice: Stripe.Invoice,
  stripeEventId?: string,
): Promise<void> {
  const customerId =
    typeof invoice.customer === "string"
      ? invoice.customer
      : invoice.customer?.id ?? null;
  const subscriptionId = subscriptionIdFromInvoice(invoice);

  const { email } = await resolveCustomerEmailAndVenue(
    stripe,
    customerId,
    invoice.customer_email?.trim() || null,
    "",
  );

  console.info("[stripe] invoice.paid", {
    id: invoice.id,
    customer: customerId,
    amount_paid: invoice.amount_paid,
  });

  if (subscriptionId) {
    try {
      const sub = await stripe.subscriptions.retrieve(subscriptionId);
      const { syncStripeEntitlementToProduct } = await import(
        "@shared/product-sync/entitlement-sync"
      );
      const store = await loadLiveStore();
      const relResolution = resolveRelationshipForSubscription(
        store.relationships,
        {
          stripeSubscriptionId: subscriptionId,
          stripeCustomerId: customerId,
        },
      );
      if (!relResolution.ok && relResolution.reason === "ambiguous") {
        console.warn(
          "[stripe] invoice.paid entitlement — ambiguous relationship; product resolves by subscription",
          {
            subscriptionId,
            customerId,
            candidateIds: relResolution.candidateIds,
          },
        );
      }
      const rel = relResolution.ok ? relResolution.relationship : null;
      const periodEndUnix = (sub as { current_period_end?: number }).current_period_end;
      const invoiceMeta = sub.metadata ?? {};
      const invoicePlan =
        invoiceMeta.plan_tier ??
        invoiceMeta.htc_plan ??
        invoiceMeta.wevenu_plan ??
        null;
      const invoicePlanKey = resolveSaasPlanKeyFromSubscription(sub, invoicePlan);
      const invoiceEntitlementSync = await syncStripeEntitlementToProduct({
        venueId: rel?.productSync?.venueId ?? null,
        relationshipId: rel?.id ?? null,
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
        stripeStatus: sub.status,
        cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
        currentPeriodEnd:
          typeof periodEndUnix === "number"
            ? new Date(periodEndUnix * 1000).toISOString()
            : null,
        saasPlanKey: invoicePlanKey,
        dunningStartedAt: rel?.dunning?.startedAt ?? null,
        dunningClearedAt: new Date().toISOString(),
        reason: "invoice.paid entitlement sync",
      });
      assertEntitlementSyncRetryable(
        invoiceEntitlementSync,
        "invoice.paid entitlement sync deferred",
      );

      // Phase 3: correlate paid renewal invoices with scheduled tier upgrades.
      try {
        const {
          getTierUpgradeStore,
          reconcileTierUpgradeFromInvoice,
          preferPostgresTierUpgradeStore,
        } = await import("@shared/pricing");
        if (preferPostgresTierUpgradeStore()) {
          const priceId =
            typeof sub.items?.data?.[0]?.price === "string"
              ? sub.items.data[0].price
              : sub.items?.data?.[0]?.price?.id ?? null;
          const amountExcludingTax =
            typeof (invoice as { total_excluding_tax?: number | null })
              .total_excluding_tax === "number"
              ? (invoice as { total_excluding_tax?: number }).total_excluding_tax!
              : typeof (invoice as { amount_excluding_tax?: number | null })
                    .amount_excluding_tax === "number"
                ? (invoice as { amount_excluding_tax?: number }).amount_excluding_tax!
                : null;
          const reconcile = await reconcileTierUpgradeFromInvoice({
            store: getTierUpgradeStore(),
            stripeEventId: stripeEventId || `invoice.paid:${invoice.id}`,
            subscriptionId,
            subscriptionPriceId: priceId,
            invoiceId: invoice.id,
            invoiceAmountExcludingTaxCents: amountExcludingTax,
            invoiceAmountPaidCents:
              typeof invoice.amount_paid === "number" ? invoice.amount_paid : null,
            invoiceStatus: invoice.status ?? null,
          });
          console.info("[stripe] invoice.paid tier-upgrade reconcile", {
            action: reconcile.action,
            upgradeId: reconcile.upgrade?.id ?? null,
            reason: reconcile.reason,
          });
        }
      } catch (tierErr) {
        console.warn("[stripe] invoice.paid tier-upgrade reconcile failed", tierErr);
      }
    } catch (error) {
      console.warn("[stripe] invoice.paid entitlement sync failed", error);
    }
  }

  await maybeReactivateFromPayment({
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscriptionId,
    email,
  });
}

async function maybeReactivateFromPayment(input: {
  stripeCustomerId: string | null;
  stripeSubscriptionId?: string | null;
  email?: string | null;
}): Promise<void> {
  const store = await loadLiveStore();
  // Email is never used for multi-venue identity — only subscription / unique customer.
  const resolution = resolveRelationshipForSubscription(store.relationships, {
    stripeSubscriptionId: input.stripeSubscriptionId,
    stripeCustomerId: input.stripeCustomerId,
  });
  if (!resolution.ok) {
    if (resolution.reason === "ambiguous") {
      console.warn(
        "[stripe] reactivation skipped — ambiguous relationship for subscription/customer",
        {
          subscriptionId: input.stripeSubscriptionId ?? null,
          customerId: input.stripeCustomerId,
          candidateIds: resolution.candidateIds,
        },
      );
    }
    return;
  }
  const relationship = resolution.relationship;
  const needsReactivate =
    relationship.status === "suspended" ||
    relationship.status === "at_risk" ||
    relationship.accessDisabled ||
    (relationship.dunning && !relationship.dunning.clearedAt);

  if (!needsReactivate) return;

  const updated = await reactivateRelationshipAccount({
    relationshipId: relationship.id,
    fromPaymentSuccess: true,
  });
  if (!updated?.owner.email) return;

  try {
    await sendReactivationEmail({
      relationshipId: updated.id,
      customerEmail: updated.owner.email,
      venueName: updated.venue.name,
      firstName: updated.owner.firstName,
    });
  } catch (error) {
    console.error("[stripe] reactivation email failed", error);
  }
}
