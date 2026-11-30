/**
 * Private attachment storage for selected-participant conversations.
 *
 * Shared / relationship_shared threads keep using the public `couple-messages`
 * delivery bucket (email clients, portal, MMS). Selected/private threads store
 * objects in `conversation-private-attachments` (bucket public=false) and serve
 * them only after conversation membership checks via short-lived signed URLs.
 *
 * Stored file_url for private objects uses the durable ref:
 *   private://conversation-private-attachments/{storagePath}
 * Client-facing hrefs are rewritten to auth routes that mint signed URLs.
 *
 * Signed URL TTL is intentionally short. A previously issued signed URL remains
 * usable until it expires; membership revocation cannot revoke that token early.
 */

import { createAdminClient } from "@/integrations/supabase/admin";
import { AUDIENCE_SELECTED_PARTICIPANTS } from "@/lib/conversations/audience";

export const PUBLIC_CONVERSATION_ATTACHMENT_BUCKET = "couple-messages";
export const PRIVATE_CONVERSATION_ATTACHMENT_BUCKET = "conversation-private-attachments";

/** Short-lived download/preview links after ACL. Documented founder behavior. */
export const PRIVATE_ATTACHMENT_SIGNED_TTL_SECONDS = 120;

export const PRIVATE_ATTACHMENT_REF_PREFIX =
  `private://${PRIVATE_CONVERSATION_ATTACHMENT_BUCKET}/` as const;

export function conversationUsesPrivateAttachments(
  audienceMode: string | null | undefined,
): boolean {
  return audienceMode === AUDIENCE_SELECTED_PARTICIPANTS;
}

export function buildConversationAttachmentStoragePath(input: {
  venueId: string;
  conversationId: string;
  fileName: string;
  nowMs?: number;
}): string {
  const safe = input.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const stamp = input.nowMs ?? Date.now();
  return `conversations/${input.venueId}/${input.conversationId}/${stamp}-${safe}`;
}

export function toPrivateAttachmentRef(storagePath: string): string {
  const path = storagePath.replace(/^\/+/, "");
  return `${PRIVATE_ATTACHMENT_REF_PREFIX}${path}`;
}

export function isPrivateAttachmentRef(url: string | null | undefined): boolean {
  return Boolean(url?.startsWith(PRIVATE_ATTACHMENT_REF_PREFIX));
}

export function storagePathFromPrivateAttachmentRef(
  url: string | null | undefined,
): string | null {
  if (!url || !isPrivateAttachmentRef(url)) return null;
  const path = url.slice(PRIVATE_ATTACHMENT_REF_PREFIX.length).replace(/^\/+/, "");
  return path || null;
}

export function venueAttachmentFileApiPath(attachmentId: string): string {
  return `/api/conversations/attachments/${attachmentId}/file`;
}

export function portalAttachmentFileApiPath(
  attachmentId: string,
  portalToken: string,
): string {
  const q = new URLSearchParams({ token: portalToken });
  return `/api/portal/messages/attachments/${attachmentId}/file?${q.toString()}`;
}

/** Rewrite stored refs for venue UI (thumbnails + download links). */
export function clientFileUrlForVenueAttachment(input: {
  attachmentId: string;
  fileUrl: string;
}): string {
  if (!isPrivateAttachmentRef(input.fileUrl)) return input.fileUrl;
  return venueAttachmentFileApiPath(input.attachmentId);
}

/** Rewrite stored refs for portal UI; token required for ACL on the file route. */
export function clientFileUrlForPortalAttachment(input: {
  attachmentId: string;
  fileUrl: string;
  portalToken: string;
}): string {
  if (!isPrivateAttachmentRef(input.fileUrl)) return input.fileUrl;
  return portalAttachmentFileApiPath(input.attachmentId, input.portalToken);
}

export async function createPrivateConversationAttachmentSignedUrl(
  storagePath: string,
  ttlSeconds: number = PRIVATE_ATTACHMENT_SIGNED_TTL_SECONDS,
): Promise<string | null> {
  if (!storagePath) return null;
  const admin = createAdminClient();
  const { data, error } = await admin.storage
    .from(PRIVATE_CONVERSATION_ATTACHMENT_BUCKET)
    .createSignedUrl(storagePath, ttlSeconds);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

/**
 * Outbound providers (Resend) need a fetchable HTTPS URL. Mint a short-lived
 * signed URL for private refs; pass public URLs through unchanged.
 */
export async function resolveAttachmentUrlForOutboundFetch(
  fileUrl: string,
): Promise<string | null> {
  const path = storagePathFromPrivateAttachmentRef(fileUrl);
  if (path) return createPrivateConversationAttachmentSignedUrl(path);
  return fileUrl || null;
}
