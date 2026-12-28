/**
 * Which venues the unattended Hello to Cheers billing jobs must leave alone.
 *
 * Checked before any Stripe lookup, notice, or price change. A venue is skipped
 * when its subscription is canceled, its access is turned off, or its messages
 * are blocked. If its state cannot be read, it is skipped too: a missed run is
 * retried on the next tick, a wrong charge or email is not.
 */

export type BillingJobSkipReason =
  | "venue_not_found"
  | "subscription_canceled"
  | "venue_disabled"
  | "venue_message_blocked"
  | "venue_state_unknown";

export type BillingJobVenueState = {
  subscriptionStatus: string | null;
  accessDisabled: boolean;
  accountStatus: string | null;
  messagesBlocked: boolean;
};

export type BillingJobVenueGuard = (
  venueId: string,
) => Promise<BillingJobSkipReason | null>;

export function billingJobSkipReason(
  state: BillingJobVenueState | null,
): BillingJobSkipReason | null {
  if (!state) return "venue_not_found";
  const subscription = (state.subscriptionStatus ?? "").trim().toLowerCase();
  if (subscription === "canceled" || subscription === "cancelled") {
    return "subscription_canceled";
  }
  if (state.accessDisabled || state.accountStatus === "suspended") {
    return "venue_disabled";
  }
  if (state.messagesBlocked) return "venue_message_blocked";
  return null;
}

/** One guard per job run. Each venue is read once. */
export function createBillingJobVenueGuard(
  loadState: (venueId: string) => Promise<BillingJobVenueState | null>,
): BillingJobVenueGuard {
  const seen = new Map<string, Promise<BillingJobSkipReason | null>>();
  return (venueId) => {
    const known = seen.get(venueId);
    if (known) return known;
    const result = (async () => {
      try {
        return billingJobSkipReason(await loadState(venueId));
      } catch (error) {
        console.error(
          "[billing-jobs] venue state check failed, skipping venue",
          venueId,
          error instanceof Error ? error.message : "unknown error",
        );
        return "venue_state_unknown" as const;
      }
    })();
    seen.set(venueId, result);
    return result;
  };
}
