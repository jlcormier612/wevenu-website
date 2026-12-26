/**
 * Per-venue outbound message block (public.venue_message_blocks).
 *
 * Checked at the email and text send boundaries so no reminder, automation,
 * retry, or staff action can bypass it. A venue is blocked only while it has an
 * active row; every other venue sends normally.
 *
 * Fail-closed: when the check cannot be completed the message is not sent and
 * the caller may retry.
 */

export type VenueMessageBlockQuery = {
  /** Intended recipients, before any Sandbox redirect. */
  recipients?: string[];
  venueId?: string | null;
  venueName?: string | null;
};

export type VenueMessageBlockResult =
  | { status: "allowed" }
  | { status: "blocked"; venueId: string }
  | { status: "unavailable" };

export const VENUE_MESSAGES_BLOCKED = "Messages are turned off for this venue.";
export const VENUE_BLOCK_CHECK_UNAVAILABLE =
  "Message was not sent — delivery checks are temporarily unavailable. Please try again in a moment.";

type BlockLookup = (query: VenueMessageBlockQuery) => Promise<string | null>;

let injectedLookup: BlockLookup | null = null;

/** Test-only: replace the lookup (null restores the Postgres RPC). */
export function setVenueMessageBlockLookupForTests(lookup: BlockLookup | null): void {
  injectedLookup = lookup;
}

async function postgresLookup(query: VenueMessageBlockQuery): Promise<string | null> {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(
    /\/$/,
    "",
  );
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  // No database means no venues, so nothing can be blocked. Live email still
  // stops at pacing, which requires the same configuration.
  if (!url || !key) return null;

  const res = await fetch(`${url}/rest/v1/rpc/blocked_venue_for_message`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      apikey: key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_recipients: query.recipients ?? null,
      p_venue_id: query.venueId?.trim() || null,
      p_venue_name: query.venueName?.trim() || null,
    }),
  });
  if (!res.ok) throw new Error(`venue_block_rpc_http_${res.status}`);

  const data = (await res.json()) as unknown;
  if (data === null) return null;
  if (typeof data === "string" && data) return data;
  throw new Error("venue_block_rpc_unexpected_response");
}

export async function checkVenueMessageBlock(
  query: VenueMessageBlockQuery,
): Promise<VenueMessageBlockResult> {
  try {
    const venueId = await (injectedLookup ?? postgresLookup)(query);
    return venueId ? { status: "blocked", venueId } : { status: "allowed" };
  } catch (error) {
    console.error(
      "[messages] venue block check failed",
      error instanceof Error ? error.message : "unknown error",
    );
    return { status: "unavailable" };
  }
}
