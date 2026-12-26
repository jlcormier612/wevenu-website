import type { QuickBooksSyncStatus } from "@/lib/quickbooks/types";

/**
 * "Syncing to QuickBooks…" is only true while the venue is connected. Records
 * queued before a disconnect, or before connecting was required to queue, keep
 * their stored status but must not claim a sync is running.
 */
export function visibleQuickBooksSyncStatus(
  status: QuickBooksSyncStatus,
  connected: boolean,
): QuickBooksSyncStatus {
  return status === "pending" && !connected ? "not_synced" : status;
}

export async function isQuickBooksConnected(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  venueId: string,
): Promise<boolean> {
  const { data } = await client
    .from("quickbooks_connections")
    .select("status")
    .eq("venue_id", venueId)
    .maybeSingle();
  return (data as { status?: string } | null)?.status === "connected";
}
