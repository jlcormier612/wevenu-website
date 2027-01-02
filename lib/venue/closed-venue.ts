/**
 * Closed / suspended venue checks.
 *
 * Closing a venue locks staff login. Public intake and outbound venue
 * messages must also stop. A failed closed-state lookup refuses the
 * public action rather than treating the venue as open.
 */
import { createAdminClient } from "@/integrations/supabase/admin";

type ClosedLookup = (venueId: string) => Promise<boolean>;

let injectedLookup: ClosedLookup | null = null;

/** Test-only: replace the lookup (null restores the venues table read). */
export function setVenueClosedLookupForTests(lookup: ClosedLookup | null): void {
  injectedLookup = lookup;
}

export function venueRecordIsClosed(row: {
  access_disabled?: boolean | null;
  account_status?: string | null;
} | null | undefined): boolean {
  if (!row) return false;
  return row.access_disabled === true || row.account_status === "suspended";
}

async function postgresLookup(venueId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("venues")
    .select("access_disabled, account_status")
    .eq("id", venueId)
    .maybeSingle<{ access_disabled: boolean | null; account_status: string | null }>();
  if (error || !data) return true;
  return venueRecordIsClosed(data);
}

export async function venueIsClosed(venueId: string): Promise<boolean> {
  const id = venueId.trim();
  if (!id) return true;
  if (injectedLookup) return injectedLookup(id);
  return postgresLookup(id);
}

export async function venueIsClosedWithClient(
  // Notification engines pass their service-role client.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: { from: (table: string) => any },
  venueId: string,
): Promise<boolean> {
  const id = venueId.trim();
  if (!id) return true;
  const { data, error } = await supabase
    .from("venues")
    .select("access_disabled, account_status")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return true;
  return venueRecordIsClosed(data as { access_disabled: boolean | null; account_status: string | null });
}
