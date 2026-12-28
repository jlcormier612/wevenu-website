import {
  createBillingJobVenueGuard,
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
