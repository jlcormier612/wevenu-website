/**
 * Luv must not surface private/selected conversation content to unauthorized
 * portal actors. Staff Luv may use venue-scoped threads subject to staff ACL.
 */

import {
  filterAuthorizedConversationIds,
  type PortalConversationAccessRow,
  type PortalConversationActor,
} from "@/lib/conversations/portal-conversation-access";

export function filterConversationExcerptsForPortalLuv(input: {
  actor: PortalConversationActor;
  conversations: PortalConversationAccessRow[];
  excerptsByConversationId: Record<string, string>;
}): Record<string, string> {
  const allowed = new Set(
    filterAuthorizedConversationIds(input.actor, input.conversations),
  );
  const out: Record<string, string> = {};
  for (const [id, text] of Object.entries(input.excerptsByConversationId)) {
    if (allowed.has(id)) out[id] = text;
  }
  return out;
}
