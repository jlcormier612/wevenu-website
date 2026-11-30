/**
 * Authorize conversation attachment download/preview after membership checks.
 */

import { createAdminClient } from "@/integrations/supabase/admin";
import {
  clientFileUrlForPortalAttachment,
  clientFileUrlForVenueAttachment,
  createPrivateConversationAttachmentSignedUrl,
  isPrivateAttachmentRef,
  storagePathFromPrivateAttachmentRef,
} from "@/lib/conversations/private-attachment-storage";
import { portalActorMayAccessConversation } from "@/lib/conversations/portal-conversation-access";

export type ConversationAttachmentAccessRow = {
  attachmentId: string;
  fileUrl: string;
  fileName: string;
  conversationId: string;
  venueId: string;
  audienceMode: string | null;
  relationshipId: string | null;
  conversationKind: string | null;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

export async function loadConversationAttachmentAccessRow(
  client: AnyDb,
  attachmentId: string,
): Promise<ConversationAttachmentAccessRow | null> {
  const { data: attRaw, error } = await client
    .from("conversation_message_attachments")
    .select("id, file_url, file_name, message_id")
    .eq("id", attachmentId)
    .maybeSingle();

  const att = attRaw as {
    id: string;
    file_url: string;
    file_name: string | null;
    message_id: string;
  } | null;

  if (error || !att) return null;

  const { data: msgRaw } = await client
    .from("conversation_messages")
    .select("id, conversation_id, venue_id")
    .eq("id", att.message_id)
    .maybeSingle();

  const msg = msgRaw as { id: string; conversation_id: string; venue_id: string } | null;
  if (!msg) return null;

  const { data: convoRaw } = await client
    .from("conversations")
    .select("id, venue_id, audience_mode, relationship_id, conversation_kind")
    .eq("id", msg.conversation_id)
    .maybeSingle();

  const convo = convoRaw as {
    id: string;
    venue_id: string;
    audience_mode: string | null;
    relationship_id: string | null;
    conversation_kind: string | null;
  } | null;

  if (!convo) return null;

  return {
    attachmentId: att.id,
    fileUrl: att.file_url,
    fileName: att.file_name ?? "attachment",
    conversationId: msg.conversation_id,
    venueId: convo.venue_id,
    audienceMode: convo.audience_mode ?? null,
    relationshipId: convo.relationship_id ?? null,
    conversationKind: convo.conversation_kind ?? null,
  };
}

export async function resolveAuthorizedAttachmentRedirectUrl(
  row: ConversationAttachmentAccessRow,
): Promise<string | null> {
  if (isPrivateAttachmentRef(row.fileUrl)) {
    const path = storagePathFromPrivateAttachmentRef(row.fileUrl);
    if (!path) return null;
    return createPrivateConversationAttachmentSignedUrl(path);
  }
  // Legacy/public couple-messages URL — only returned after ACL passed.
  return row.fileUrl || null;
}

export async function assertPortalTokenMayAccessAttachment(
  portalToken: string,
  attachmentId: string,
): Promise<ConversationAttachmentAccessRow | null> {
  const admin = createAdminClient();
  const row = await loadConversationAttachmentAccessRow(admin, attachmentId);
  if (!row) return null;

  const { data: session } = await admin
    .from("client_portal_sessions")
    .select("client_id, contact_id, venue_id")
    .eq("access_token", portalToken)
    .maybeSingle<{
      client_id: string | null;
      contact_id: string | null;
      venue_id: string;
    }>();

  if (!session) return null;
  if (session.venue_id !== row.venueId) return null;

  const { data: rpcAllowed, error: rpcErr } = await admin.rpc(
    "portal_session_may_access_conversation",
    { p_token: portalToken, p_conversation_id: row.conversationId },
  );
  if (!rpcErr && typeof rpcAllowed === "boolean") {
    return rpcAllowed ? row : null;
  }

  let relationshipId = row.relationshipId;
  if (!relationshipId) return null;

  if (session.client_id) {
    const { data: clientRow } = await admin
      .from("clients")
      .select("relationship_id")
      .eq("id", session.client_id)
      .maybeSingle<{ relationship_id: string | null }>();
    relationshipId = clientRow?.relationship_id ?? relationshipId;
  } else if (session.contact_id) {
    const { data: contact } = await admin
      .from("client_contacts")
      .select("client_id, clients(relationship_id)")
      .eq("id", session.contact_id)
      .maybeSingle<{
        client_id: string;
        clients: { relationship_id: string | null } | { relationship_id: string | null }[] | null;
      }>();
    const clients = contact?.clients
      ? (Array.isArray(contact.clients) ? contact.clients[0] : contact.clients)
      : null;
    relationshipId = clients?.relationship_id ?? relationshipId;
  }

  const { data: parts } = await admin
    .from("conversation_participants")
    .select("participant_type, participant_id")
    .eq("conversation_id", row.conversationId)
    .is("removed_at", null);

  const allowed = portalActorMayAccessConversation(
    {
      clientId: session.client_id,
      contactId: session.contact_id,
      relationshipId: relationshipId ?? "",
    },
    {
      id: row.conversationId,
      relationshipId: relationshipId ?? "",
      conversationKind: row.conversationKind ?? "venue_couple",
      audienceMode: row.audienceMode,
      participants: ((parts ?? []) as Array<{ participant_type: string; participant_id: string }>).map(
        (p) => ({ participantType: p.participant_type, participantId: p.participant_id }),
      ),
    },
  );
  return allowed ? row : null;
}

export function mapVenueAttachmentUrls<T extends { id: string; fileUrl: string }>(
  attachments: T[],
): T[] {
  return attachments.map((a) => ({
    ...a,
    fileUrl: clientFileUrlForVenueAttachment({
      attachmentId: a.id,
      fileUrl: a.fileUrl,
    }),
  }));
}

export function mapPortalAttachmentUrls<T extends { id: string; fileUrl: string }>(
  attachments: T[],
  portalToken: string,
): T[] {
  return attachments.map((a) => ({
    ...a,
    fileUrl: clientFileUrlForPortalAttachment({
      attachmentId: a.id,
      fileUrl: a.fileUrl,
      portalToken,
    }),
  }));
}
