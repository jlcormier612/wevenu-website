import { createAdminClient } from "@/integrations/supabase/admin";

/** Ordinary customer entry is available only for non-White-Glove venues with an owner identity. */
export async function ordinaryCustomerOperatorEntryAvailable(venueId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: venue } = await admin
    .from("venues")
    .select("id, owner_user_id")
    .eq("id", venueId)
    .maybeSingle<{ id: string; owner_user_id: string | null }>();
  if (!venue?.owner_user_id) return false;

  const { data: whiteGlove } = await admin
    .from("venue_enrollments")
    .select("id")
    .eq("venue_id", venueId)
    .eq("onboarding_type", "white_glove")
    .limit(1)
    .maybeSingle<{ id: string }>();
  return !whiteGlove;
}
