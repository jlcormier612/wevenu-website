/**
 * Pure helpers for SaaS subscription → venue synchronization.
 * Keeps plan identity separate from negotiated pricing.
 */

import { isSaasPlanKey, tryParseSaasPlanKey, type SaasPlanKey } from "@shared/pricing";

export function resolveCanonicalSaasPlanKey(input: {
  explicitPlanKey?: string | null;
  enrollmentOrMetaPlan?: string | null;
  priceIdPlanKey?: string | null;
}): SaasPlanKey | null {
  if (input.explicitPlanKey && isSaasPlanKey(input.explicitPlanKey)) {
    return input.explicitPlanKey;
  }
  if (input.priceIdPlanKey && isSaasPlanKey(input.priceIdPlanKey)) {
    return input.priceIdPlanKey;
  }
  return tryParseSaasPlanKey(input.enrollmentOrMetaPlan);
}

/**
 * Ignore Stripe lifecycle events that are strictly older than the last
 * **applied Stripe event.created**.
 *
 * Important: do NOT compare against entitlement_synced_at (wall-clock). A
 * legitimate Stripe event created before a prior sync finished must still
 * apply when it is the newest event.created seen so far.
 *
 * Same subscription, same timestamp: do not ignore here — the webhook path
 * re-retrieves the live Stripe subscription before apply so concurrent
 * same-ts deliveries converge on Stripe's authoritative current state
 * (not whichever event payload wrote last).
 *
 * Different subscription ids (resubscribe vs delayed previous sub):
 * - Newer (or equal) event.created → apply (resubscribe / concurrent new sub).
 * - Strictly older event.created → ignore so a delayed previous-subscription
 *   event cannot overwrite the current subscription after resubscription.
 */
export function shouldIgnoreStaleSubscriptionSync(input: {
  existingSubscriptionId: string | null | undefined;
  incomingSubscriptionId: string | null | undefined;
  /** Last successfully applied Stripe event.created (ISO). */
  existingLastStripeEventCreatedAt: string | null | undefined;
  incomingEventCreatedAt: string | null | undefined;
}): boolean {
  if (!input.incomingEventCreatedAt || !input.existingLastStripeEventCreatedAt) {
    return false;
  }
  const incoming = Date.parse(input.incomingEventCreatedAt);
  const existing = Date.parse(input.existingLastStripeEventCreatedAt);
  if (!Number.isFinite(incoming) || !Number.isFinite(existing)) {
    return false;
  }
  // Strictly older only — for both same-sub and cross-sub (delayed prior sub).
  // Equal timestamps must apply; webhook retrieve keeps authority consistent.
  return incoming < existing;
}
