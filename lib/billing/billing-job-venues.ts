import { NextResponse } from "next/server";

import {
  createBillingJobVenueGuard,
  type BillingJobSkipReason,
  type BillingJobVenueGuard,
  type BillingJobVenueState,
} from "@shared/pricing/billing-job-venue-guard";
import { createAdminClient } from "@/integrations/supabase/admin";

async function loadBillingJobVenueState(
  venueId: string,
): Promise<BillingJobVenueState | null> {
  const admin = createAdminClient();
  const [venue, block] = await Promise.all([
    admin
      .from("venues")
      .select("saas_subscription_status, access_disabled, account_status")
      .eq("id", venueId)
      .maybeSingle(),
    admin
      .from("venue_message_blocks")
      .select("venue_id")
      .eq("venue_id", venueId)
      .eq("active", true)
      .maybeSingle(),
  ]);
  if (venue.error) throw new Error(venue.error.message);
  if (block.error) throw new Error(block.error.message);
  if (!venue.data) return null;
  return {
    subscriptionStatus:
      (venue.data.saas_subscription_status as string | null) ?? null,
    accessDisabled: venue.data.access_disabled === true,
    accountStatus: (venue.data.account_status as string | null) ?? null,
    messagesBlocked: Boolean(block.data),
  };
}

/** Guard for one run of a Hello to Cheers billing job. */
export function billingJobVenueGuard(): BillingJobVenueGuard {
  return createBillingJobVenueGuard(loadBillingJobVenueState);
}

const REFUSAL: Record<BillingJobSkipReason, string> = {
  venue_not_found: "Venue not found.",
  subscription_canceled:
    "This venue's subscription is canceled. No billing change or notice was made.",
  venue_disabled:
    "This venue's access is turned off. No billing change or notice was made.",
  venue_message_blocked:
    "This venue's messages are blocked. No billing change or notice was made.",
  venue_state_unknown:
    "This venue's status could not be checked. No billing change or notice was made. Try again.",
};

/**
 * For the manual billing tools: the answer to send back when a venue must be
 * left alone, or null when it is open. Call it before any Stripe request.
 */
export async function closedVenueRefusal(
  venueId: string,
): Promise<NextResponse | null> {
  const reason = await billingJobVenueGuard()(venueId);
  if (!reason) return null;
  return NextResponse.json(
    { ok: false, error: REFUSAL[reason], skipReason: reason },
    { status: reason === "venue_not_found" ? 404 : 409 },
  );
}
