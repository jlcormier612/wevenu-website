/**
 * Per-venue outbound message block (public.venue_message_blocks).
 *
 * A venue is blocked only while it has an active row; every other venue sends
 * normally. Email is checked inside the send-slot request (pacing/acquire.ts).
 * Texts are checked here.
 *
 * A failed check never stops a send: the block backs up a closed venue's own
 * settings, and must not hold up venues that are still active.
 */

export const VENUE_MESSAGES_BLOCKED = "Messages are turned off for this venue.";

const CHECK_TIMEOUT_MS = 1500;

type BlockLookup = (venueId: string) => Promise<string | null>;

let injectedLookup: BlockLookup | null = null;

/** Test-only: replace the lookup (null restores the Postgres RPC). */
export function setVenueMessageBlockLookupForTests(lookup: BlockLookup | null): void {
  injectedLookup = lookup;
}

async function postgresLookup(venueId: string): Promise<string | null> {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(
    /\/$/,
    "",
  );
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;

  const res = await fetch(`${url}/rest/v1/rpc/blocked_venue_for_message`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      apikey: key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_venue_id: venueId }),
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`venue_block_rpc_http_${res.status}`);
  const data = (await res.json()) as unknown;
  return typeof data === "string" && data ? data : null;
}

/** True only when the venue is confirmed blocked. */
export async function isVenueMessagingBlocked(venueId: string): Promise<boolean> {
  try {
    return Boolean(await (injectedLookup ?? postgresLookup)(venueId.trim()));
  } catch (error) {
    console.error(
      "[messages] venue block check failed, sending normally",
      error instanceof Error ? error.message : "unknown error",
    );
    return false;
  }
}
