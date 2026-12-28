/**
 * Venue instructions are shown as written when online checkout is unavailable.
 * When online checkout is available, drop copy that says Stripe checkout is
 * not configured so the client is not told the opposite of the Pay button.
 */

const STRIPE_NOT_CONFIGURED = /online stripe checkout is not configured/i;

export function paymentInstructionsForCheckoutState(
  instructions: string | null | undefined,
  onlinePaymentsReady: boolean,
): string | null {
  const text = instructions?.trim() || "";
  if (!text) return null;
  if (!onlinePaymentsReady) return text;
  const kept = text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line && !STRIPE_NOT_CONFIGURED.test(line));
  return kept.length > 0 ? kept.join("\n") : null;
}

export function venueOnlinePaymentsReady(venue: {
  stripeAccountId?: string | null;
  stripeOnboardingStatus?: string | null;
  stripeChargesEnabled?: boolean | null;
}): boolean {
  return Boolean(
    venue.stripeAccountId
    && venue.stripeOnboardingStatus === "connected"
    && venue.stripeChargesEnabled === true,
  );
}
