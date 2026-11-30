/**
 * Relationship SMS / customer-channel conversation resolution.
 *
 * After Vendor Network, multiple conversation kinds can share relationship_id
 * (venue_couple + couple_vendor_inquiry). SMS and other relationship-channel
 * paths must always use venue_couple — never an inquiry thread.
 *
 * After audience modes: everyday channels use the single relationship_shared
 * venue_couple thread (not selected_participants private threads).
 */

import { AUDIENCE_RELATIONSHIP_SHARED } from "@/lib/conversations/audience";
import { ensureSharedConversationParticipants } from "@/lib/conversations/selected-conversation";

export const VENUE_COUPLE_CONVERSATION_KIND = "venue_couple" as const;

type IdRow = { id: string };

/** Minimal client surface used by find/create (Supabase or admin). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

/**
 * Locate the shared venue↔couple conversation for a relationship.
 * Never returns couple_vendor_inquiry or selected_participants threads.
 */
export async function findVenueCoupleConversationId(
  client: AnyDb,
  relationshipId: string,
): Promise<string | null> {
  // Prefer explicit shared audience when column exists.
  const shared = await client
    .from("conversations")
    .select("id")
    .eq("relationship_id", relationshipId)
    .eq("conversation_kind", VENUE_COUPLE_CONVERSATION_KIND)
    .eq("audience_mode", AUDIENCE_RELATIONSHIP_SHARED)
    .maybeSingle();

  if (!shared.error && (shared.data as IdRow | null)?.id) {
    return (shared.data as IdRow).id;
  }

  // Pre-migration / missing audience_mode: fall back to single venue_couple row.
  // If multiple rows exist without audience filter, prefer the oldest (provisioned shared).
  const { data, error } = await client
    .from("conversations")
    .select("id, audience_mode, created_at")
    .eq("relationship_id", relationshipId)
    .eq("conversation_kind", VENUE_COUPLE_CONVERSATION_KIND)
    .order("created_at", { ascending: true });

  if (error) throw error;
  const rows = (data ?? []) as Array<{ id: string; audience_mode: string | null }>;
  const sharedRow = rows.find((r) => r.audience_mode === AUDIENCE_RELATIONSHIP_SHARED || r.audience_mode == null);
  return sharedRow?.id ?? null;
}

/**
 * Find or create the shared venue_couple conversation for SMS / scheduled /
 * external relationship messaging. Inserts always set conversation_kind and
 * audience_mode = relationship_shared explicitly.
 */
export async function findOrCreateVenueCoupleConversation(
  client: AnyDb,
  venueId: string,
  relationshipId: string,
): Promise<string | null> {
  const existing = await findVenueCoupleConversationId(client, relationshipId);
  if (existing) {
    try {
      await ensureSharedConversationParticipants(client, venueId, existing, relationshipId);
    } catch {
      // Participant backfill is best-effort on hot paths; migration is source of truth.
    }
    return existing;
  }

  const { data: created, error } = await client
    .from("conversations")
    .insert({
      venue_id: venueId,
      relationship_id: relationshipId,
      conversation_kind: VENUE_COUPLE_CONVERSATION_KIND,
      audience_mode: AUDIENCE_RELATIONSHIP_SHARED,
      inbox_owner_kind: "lead",
    })
    .select("id")
    .single();

  if (error || !(created as IdRow | null)?.id) return null;
  const id = (created as IdRow).id;
  try {
    await ensureSharedConversationParticipants(client, venueId, id, relationshipId);
  } catch {
    // ignore
  }
  return id;
}
