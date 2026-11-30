/**
 * Load facts for staffMayViewConversation and enforce on venue reads.
 */
import { createClient } from "@/integrations/supabase/server";
import { hasCapability } from "@/lib/authorization";
import { getActiveVenueMembership } from "@/lib/authorization/membership";
import {
  staffMaySendInConversation,
  staffMayViewConversation,
  type ConversationStaffAccessFacts,
  type StaffConversationActor,
} from "@/lib/conversations/staff-conversation-access";

export async function loadStaffConversationActor(): Promise<StaffConversationActor | null> {
  const membership = await getActiveVenueMembership();
  if (!membership) return null;

  return {
    staffId: membership.staffId,
    isOwner: Boolean(membership.isOwner),
    accessTitle: membership.accessTitle,
    isEligible: Boolean(membership.isActive),
    hasMessagingView: hasCapability(membership, "messaging.view"),
    hasMessagingSend: hasCapability(membership, "messaging.send"),
  };
}

export async function loadConversationStaffAccessFacts(
  conversationId: string,
): Promise<ConversationStaffAccessFacts | null> {
  const supabase = await createClient();
  const { data: convo } = await supabase
    .from("conversations")
    .select("id, audience_mode, assigned_staff_id, relationship_id")
    .eq("id", conversationId)
    .maybeSingle<{
      id: string;
      audience_mode: string | null;
      assigned_staff_id: string | null;
      relationship_id: string | null;
    }>();

  if (!convo) return null;

  const { data: staffParts } = await supabase
    .from("conversation_participants")
    .select("participant_id")
    .eq("conversation_id", conversationId)
    .eq("participant_type", "venue_staff")
    .is("removed_at", null);

  const relationshipAssignedStaffIds: string[] = [];
  if (convo.relationship_id) {
    const [{ data: lead }, { data: client }] = await Promise.all([
      supabase
        .from("leads")
        .select("assigned_staff_id")
        .eq("relationship_id", convo.relationship_id)
        .maybeSingle<{ assigned_staff_id: string | null }>(),
      supabase
        .from("clients")
        .select("id, assigned_staff_id")
        .eq("relationship_id", convo.relationship_id)
        .maybeSingle<{ id: string; assigned_staff_id: string | null }>(),
    ]);
    if (lead?.assigned_staff_id) relationshipAssignedStaffIds.push(lead.assigned_staff_id);
    if (client?.assigned_staff_id) relationshipAssignedStaffIds.push(client.assigned_staff_id);
    if (client?.id) {
      const { data: eventRows } = await supabase
        .from("events")
        .select("assigned_staff_id")
        .eq("client_id", client.id)
        .not("assigned_staff_id", "is", null);
      for (const e of (eventRows ?? []) as Array<{ assigned_staff_id: string | null }>) {
        if (e.assigned_staff_id) relationshipAssignedStaffIds.push(e.assigned_staff_id);
      }
    }
  }

  return {
    audienceMode: convo.audience_mode,
    assignedStaffId: convo.assigned_staff_id,
    staffParticipantIds: ((staffParts ?? []) as Array<{ participant_id: string }>).map(
      (p) => p.participant_id,
    ),
    relationshipAssignedStaffIds: [...new Set(relationshipAssignedStaffIds)],
  };
}

export async function assertStaffMayViewConversation(
  conversationId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const [actor, facts] = await Promise.all([
    loadStaffConversationActor(),
    loadConversationStaffAccessFacts(conversationId),
  ]);
  if (!actor) return { ok: false, message: "Not authorized." };
  if (!facts) return { ok: false, message: "Conversation not found." };
  if (!staffMayViewConversation(actor, facts)) {
    return { ok: false, message: "You do not have access to this conversation." };
  }
  return { ok: true };
}

export async function assertStaffMaySendInConversation(
  conversationId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const [actor, facts] = await Promise.all([
    loadStaffConversationActor(),
    loadConversationStaffAccessFacts(conversationId),
  ]);
  if (!actor) return { ok: false, message: "Not authorized." };
  if (!facts) return { ok: false, message: "Conversation not found." };
  if (!staffMaySendInConversation(actor, facts)) {
    return { ok: false, message: "You do not have access to send in this conversation." };
  }
  return { ok: true };
}
