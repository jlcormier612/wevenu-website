/**
 * Pure portal conversation ACL — mirrors SQL portal_session_may_access_conversation.
 * Used by app-layer filters (Luv, unread) and unit tests.
 */

import {
  AUDIENCE_RELATIONSHIP_SHARED,
  AUDIENCE_SELECTED_PARTICIPANTS,
  type ConversationAudienceMode,
} from "@/lib/conversations/audience";

export type PortalConversationActor = {
  clientId: string | null;
  contactId: string | null;
  relationshipId: string;
};

export type PortalConversationAccessRow = {
  id: string;
  relationshipId: string;
  conversationKind: string;
  audienceMode: ConversationAudienceMode | string | null;
  /** Active participants (removed_at is null). */
  participants: Array<{ participantType: string; participantId: string }>;
};

export function portalActorMayAccessConversation(
  actor: PortalConversationActor,
  convo: PortalConversationAccessRow,
): boolean {
  if (convo.conversationKind !== "venue_couple") return false;
  if (convo.relationshipId !== actor.relationshipId) return false;

  const mode = convo.audienceMode ?? AUDIENCE_RELATIONSHIP_SHARED;
  // contact_id, when present, is authoritative even if a host client_id is also set
  // (portal sessions historically keep client_id NOT NULL).
  const asContact = Boolean(actor.contactId);

  if (asContact) {
    if (mode === AUDIENCE_RELATIONSHIP_SHARED) return false;
    if (mode === AUDIENCE_SELECTED_PARTICIPANTS) {
      return convo.participants.some(
        (p) => p.participantType === "contact" && p.participantId === actor.contactId,
      );
    }
    return false;
  }

  if (mode === AUDIENCE_RELATIONSHIP_SHARED) {
    if (!actor.clientId) return false;
    const hasClientRow = convo.participants.some(
      (p) => p.participantType === "lead_or_client" && p.participantId === actor.clientId,
    );
    if (hasClientRow) return true;
    const hasAnyClientOrContact = convo.participants.some(
      (p) => p.participantType === "lead_or_client" || p.participantType === "contact",
    );
    // Legacy shared with no participant rows yet — couple client only.
    return !hasAnyClientOrContact;
  }

  if (mode === AUDIENCE_SELECTED_PARTICIPANTS) {
    if (actor.clientId) {
      return convo.participants.some(
        (p) => p.participantType === "lead_or_client" && p.participantId === actor.clientId,
      );
    }
  }

  return false;
}

/** Filter conversation ids/excerpts for portal Luv and secondary surfaces. */
export function filterAuthorizedConversationIds(
  actor: PortalConversationActor,
  rows: PortalConversationAccessRow[],
): string[] {
  return rows.filter((r) => portalActorMayAccessConversation(actor, r)).map((r) => r.id);
}
