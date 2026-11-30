/**
 * Create / manage selected-participant venue_couple conversations.
 * Everyday shared path remains findOrCreateVenueCoupleConversation.
 */

import {
  AUDIENCE_RELATIONSHIP_SHARED,
  AUDIENCE_SELECTED_PARTICIPANTS,
  DEFAULT_HISTORY_ACCESS_ON_ADD,
  type ConversationParticipantRef,
  type HistoryAccessPolicy,
} from "@/lib/conversations/audience";
import { VENUE_COUPLE_CONVERSATION_KIND } from "@/lib/conversations/venue-couple-conversation";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

type IdRow = { id: string };

export type CreateSelectedConversationInput = {
  venueId: string;
  relationshipId: string;
  createdByStaffId: string | null;
  title?: string | null;
  participants: ConversationParticipantRef[];
};

/**
 * Ensures the shared venue_couple conversation exists and has primary
 * couple participant rows for known clients/leads on the relationship.
 */
export async function ensureSharedConversationParticipants(
  client: AnyDb,
  venueId: string,
  conversationId: string,
  relationshipId: string,
): Promise<void> {
  const { data: clients } = await client
    .from("clients")
    .select("id")
    .eq("relationship_id", relationshipId);
  for (const row of (clients ?? []) as IdRow[]) {
    await upsertParticipant(client, {
      conversationId,
      venueId,
      participantType: "lead_or_client",
      participantId: row.id,
      historyAccess: "from_add",
      addedByStaffId: null,
    });
  }

  const { data: leads } = await client
    .from("leads")
    .select("id, email")
    .eq("relationship_id", relationshipId);
  const clientEmails = new Set(
    ((clients ?? []) as Array<{ id: string; email?: string }>)
      .map((c) => (c as { email?: string }).email?.toLowerCase?.() ?? "")
      .filter(Boolean),
  );
  // Re-query clients with email for dedupe
  const { data: clientsWithEmail } = await client
    .from("clients")
    .select("id, email")
    .eq("relationship_id", relationshipId);
  for (const c of (clientsWithEmail ?? []) as Array<{ id: string; email: string | null }>) {
    if (c.email) clientEmails.add(c.email.toLowerCase());
  }

  for (const lead of (leads ?? []) as Array<{ id: string; email: string | null }>) {
    const email = lead.email?.toLowerCase() ?? "";
    if (email && clientEmails.has(email)) continue;
    await upsertParticipant(client, {
      conversationId,
      venueId,
      participantType: "lead_or_client",
      participantId: lead.id,
      historyAccess: "from_add",
      addedByStaffId: null,
    });
  }
}

async function upsertParticipant(
  client: AnyDb,
  args: {
    conversationId: string;
    venueId: string;
    participantType: string;
    participantId: string;
    historyAccess: HistoryAccessPolicy;
    addedByStaffId: string | null;
    clearRemoved?: boolean;
  },
): Promise<void> {
  const payload: Record<string, unknown> = {
    conversation_id: args.conversationId,
    venue_id: args.venueId,
    participant_type: args.participantType,
    participant_id: args.participantId,
    history_access: args.historyAccess,
    added_by_staff_id: args.addedByStaffId,
  };
  if (args.clearRemoved) payload.removed_at = null;

  const { error } = await client
    .from("conversation_participants")
    .upsert(payload, {
      onConflict: "conversation_id,participant_type,participant_id",
    });
  if (error) throw error;

  if (args.clearRemoved) {
    await client
      .from("conversation_participants")
      .update({ removed_at: null, history_access: args.historyAccess })
      .eq("conversation_id", args.conversationId)
      .eq("participant_type", args.participantType)
      .eq("participant_id", args.participantId);
  }
}

export async function createSelectedConversation(
  client: AnyDb,
  input: CreateSelectedConversationInput,
): Promise<string | null> {
  if (!input.participants.length) return null;

  const { data: created, error } = await client
    .from("conversations")
    .insert({
      venue_id: input.venueId,
      relationship_id: input.relationshipId,
      conversation_kind: VENUE_COUPLE_CONVERSATION_KIND,
      audience_mode: AUDIENCE_SELECTED_PARTICIPANTS,
      title: input.title?.trim() || null,
      created_by_staff_id: input.createdByStaffId,
      inbox_owner_kind: "lead",
    })
    .select("id")
    .single();

  if (error || !(created as IdRow | null)?.id) return null;
  const conversationId = (created as IdRow).id;

  for (const p of input.participants) {
    await upsertParticipant(client, {
      conversationId,
      venueId: input.venueId,
      participantType: p.participantType,
      participantId: p.participantId,
      historyAccess: "from_add",
      addedByStaffId: input.createdByStaffId,
    });
  }

  return conversationId;
}

export async function addConversationParticipant(
  client: AnyDb,
  args: {
    conversationId: string;
    venueId: string;
    participant: ConversationParticipantRef;
    addedByStaffId: string | null;
    /** Founder default: start_fresh. Explicit share_history only when authorized. */
    historyAccess?: HistoryAccessPolicy;
  },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const historyAccess = args.historyAccess ?? DEFAULT_HISTORY_ACCESS_ON_ADD;
  if (historyAccess !== "start_fresh" && historyAccess !== "shared_history") {
    return { ok: false, message: "Invalid history access policy." };
  }

  const { data: convo } = await client
    .from("conversations")
    .select("id, audience_mode, venue_id")
    .eq("id", args.conversationId)
    .maybeSingle();

  if (!convo || convo.venue_id !== args.venueId) {
    return { ok: false, message: "Conversation not found." };
  }
  if (convo.audience_mode === AUDIENCE_RELATIONSHIP_SHARED) {
    return { ok: false, message: "Cannot add selective participants to the shared couple conversation this way." };
  }

  await upsertParticipant(client, {
    conversationId: args.conversationId,
    venueId: args.venueId,
    participantType: args.participant.participantType,
    participantId: args.participant.participantId,
    historyAccess,
    addedByStaffId: args.addedByStaffId,
    clearRemoved: true,
  });

  if (historyAccess === "shared_history") {
    await client
      .from("conversations")
      .update({ history_shared_at: new Date().toISOString() })
      .eq("id", args.conversationId);
  }

  return { ok: true };
}

export async function removeConversationParticipant(
  client: AnyDb,
  args: {
    conversationId: string;
    venueId: string;
    participant: ConversationParticipantRef;
  },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { error } = await client
    .from("conversation_participants")
    .update({ removed_at: new Date().toISOString() })
    .eq("conversation_id", args.conversationId)
    .eq("venue_id", args.venueId)
    .eq("participant_type", args.participant.participantType)
    .eq("participant_id", args.participant.participantId)
    .is("removed_at", null);

  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function listRelationshipVenueCoupleConversations(
  client: AnyDb,
  relationshipId: string,
): Promise<Array<{
  id: string;
  audienceMode: string;
  title: string | null;
  lastMessageAt: string | null;
  venueUnread: number;
}>> {
  const { data, error } = await client
    .from("conversations")
    .select("id, audience_mode, title, last_message_at, venue_unread")
    .eq("relationship_id", relationshipId)
    .eq("conversation_kind", VENUE_COUPLE_CONVERSATION_KIND)
    .order("last_message_at", { ascending: false, nullsFirst: false });

  if (error) throw error;
  return ((data ?? []) as Array<{
    id: string;
    audience_mode: string;
    title: string | null;
    last_message_at: string | null;
    venue_unread: number;
  }>).map((r) => ({
    id: r.id,
    audienceMode: r.audience_mode ?? AUDIENCE_RELATIONSHIP_SHARED,
    title: r.title,
    lastMessageAt: r.last_message_at,
    venueUnread: r.venue_unread ?? 0,
  }));
}

export async function listActiveParticipants(
  client: AnyDb,
  conversationId: string,
): Promise<Array<{
  participantType: string;
  participantId: string;
  historyAccess: string | null;
  createdAt: string;
}>> {
  const { data, error } = await client
    .from("conversation_participants")
    .select("participant_type, participant_id, history_access, created_at")
    .eq("conversation_id", conversationId)
    .is("removed_at", null);

  if (error) throw error;
  return ((data ?? []) as Array<{
    participant_type: string;
    participant_id: string;
    history_access: string | null;
    created_at: string;
  }>).map((r) => ({
    participantType: r.participant_type,
    participantId: r.participant_id,
    historyAccess: r.history_access,
    createdAt: r.created_at,
  }));
}
