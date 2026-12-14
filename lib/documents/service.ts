import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import * as repo from "@/lib/documents/repository";
import type {
  CreateDocumentResult,
  Document,
  DocumentActionResult,
  DocumentEntityType,
  DocumentUploadPayload,
} from "@/lib/documents/types";
import { getCurrentVenue } from "@/lib/venue/service";
import { triggerAutoComplete } from "@/lib/playbooks/service";

async function withVenue<T>(
  fn: (c: Awaited<ReturnType<typeof createClient>>, venueId: string) => Promise<T>,
): Promise<T | DocumentActionResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Session expired." };
  return fn(supabase, venue.id);
}

export async function getDocuments(
  entityType: DocumentEntityType,
  entityId: string,
): Promise<Document[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getDocuments(await createClient(), venue.id, entityType, entityId);
}

/** Event files vendors shared from their portal (COIs, W-9s, etc.). */
export async function getEventDocumentsFromVendors(
  eventId: string,
): Promise<(Document & { vendorName: string | null })[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getEventDocumentsFromVendors(await createClient(), venue.id, eventId);
}

export async function saveDocument(payload: DocumentUploadPayload): Promise<CreateDocumentResult> {
  if (!payload.entityType || !payload.entityId || !payload.storageUrl) return { ok: false, message: "Missing required fields." };
  const result = await withVenue(async (c, venueId) => {
    const documentId = await repo.insertDocument(c, venueId, payload as DocumentUploadPayload & { entityType: DocumentEntityType; entityId: string });
    // "Upload seating chart" / "Vendor COIs in file" etc. complete themselves
    // once the file actually lands (Vendor Management — Next Iteration,
    // 2026-07-10) — only meaningful for documents attached to an event.
    if (payload.entityType === "event") {
      await triggerAutoComplete(c, venueId, payload.entityId as string, "document_uploaded", "document", documentId);
      if (payload.category === "insurance") {
        await triggerAutoComplete(c, venueId, payload.entityId as string, "document_uploaded_insurance", "document", documentId);
      }
    }
    return { ok: true, documentId } as CreateDocumentResult;
  });
  return result as CreateDocumentResult;
}

// A document that belongs to the venue itself rather than one specific
// lead/client/event/vendor — the attachment a Planning Template task can
// point to, since a template outlives (and predates) any single event.
export async function getVenueDocuments(): Promise<Document[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getVenueDocuments(await createClient(), venue.id);
}

export async function saveVenueDocument(payload: DocumentUploadPayload): Promise<CreateDocumentResult> {
  if (!payload.storageUrl) return { ok: false, message: "Missing required fields." };
  const result = await withVenue(async (c, venueId) => {
    const documentId = await repo.insertVenueDocument(c, venueId, payload);
    return { ok: true, documentId } as CreateDocumentResult;
  });
  return result as CreateDocumentResult;
}

export async function updateDocument(
  documentId: string,
  patch: {
    name?: string; notes?: string; tags?: string[]; expiresAt?: string | null;
    category?: Document["category"]; isCoupleVisible?: boolean; sharedWithVendors?: boolean;
    includeInClientPacket?: boolean;
  },
): Promise<DocumentActionResult> {
  const result = await withVenue(async (c, venueId) => {
    await repo.updateDocumentMeta(c, venueId, documentId, patch);
    return { ok: true } as DocumentActionResult;
  });
  return result as DocumentActionResult;
}

export async function replaceDocumentFile(payload: {
  documentId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  storagePath: string;
  storageUrl: string;
}): Promise<CreateDocumentResult & { version?: number; idempotent?: boolean }> {
  if (!payload.documentId || !payload.storagePath) {
    return { ok: false, message: "Missing required fields." };
  }
  const result = await withVenue(async (c) => {
    const { data, error } = await c.rpc("replace_document_file", {
      p_document_id: payload.documentId,
      p_file_name: payload.fileName,
      p_file_size: payload.fileSize,
      p_mime_type: payload.mimeType,
      p_storage_path: payload.storagePath,
      p_storage_url: payload.storageUrl,
    });
    const { parseReplaceDocumentResult } = await import("@/lib/documents/replace");
    if (error) return { ok: false, message: error.message } as CreateDocumentResult;
    const parsed = parseReplaceDocumentResult(data);
    if (!parsed.ok) return { ok: false, message: parsed.message ?? parsed.reason } as CreateDocumentResult;
    return { ok: true, documentId: parsed.documentId, version: parsed.version, idempotent: parsed.idempotent };
  });
  return result as CreateDocumentResult & { version?: number; idempotent?: boolean };
}

export async function getDocumentFileVersions(documentId: string) {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.listDocumentFileVersions(await createClient(), venue.id, documentId);
}

export async function deleteDocument(documentId: string): Promise<DocumentActionResult> {
  const result = await withVenue(async (c, venueId) => {
    const versionPaths = await repo.listDocumentFileVersionPaths(c, venueId, documentId);
    const { getVenueDocumentReferences, planDocumentDeletion } = await import(
      "@/lib/documents/references"
    );
    // Read references while the row still exists — after the delete there is
    // nothing left to resolve the storage path from.
    const currentPath = await repo.findDocumentStoragePath(c, venueId, documentId);
    const plan = planDocumentDeletion(
      await getVenueDocumentReferences(c, { documentId, storagePath: currentPath }),
    );

    const storagePath = await repo.deleteDocument(c, venueId, documentId);
    // Only remove objects that live in the documents bucket. Conversation
    // attachments may share a Documents row that references couple-messages
    // storage — deleting the workspace document must not destroy that file
    // while a message attachment still points at it (and vice versa).
    //
    // The bucket check alone is not enough in the other direction: a Library
    // document lives at documents/venue/… and passes it, yet an already-sent
    // message may still be serving that exact object. retainStorage covers
    // that case by keeping the file and dropping only the row.
    const { isDocumentsBucketPath } = await import("@/lib/conversations/attachment-document");
    const paths = plan.retainStorage
      ? []
      : [storagePath, ...versionPaths].filter((p): p is string => !!p && isDocumentsBucketPath(p));
    if (paths.length > 0) {
      // The request-scoped server client, not the browser client. This runs
      // server-side, where the browser client carries no session, so Storage
      // answered every remove() with 403 AccessDenied — and the error was
      // discarded, so the row went away while the object stayed in the bucket
      // forever, leaving a "deleted" file still retrievable by anyone holding
      // its path. documents_storage_delete grants delete to `authenticated`,
      // which is exactly what this client is; no service-role escalation needed.
      const { error } = await c.storage.from("documents").remove(paths);
      if (error) throw error;
    }
    return { ok: true } as DocumentActionResult;
  });
  return result as DocumentActionResult;
}
