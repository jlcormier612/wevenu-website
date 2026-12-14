/**
 * Client packet — copy flagged Library documents onto an event as
 * couple-visible portal Documents at portal release.
 *
 * Same storage object (no second upload). Idempotent per event + storage_path.
 */
import type { createClient } from "@/integrations/supabase/server";
import * as repo from "@/lib/documents/repository";

type DbClient = Awaited<ReturnType<typeof createClient>>;

export type ApplyClientPacketResult = {
  added: number;
  alreadyPresent: number;
  madeVisible: number;
};

export async function applyClientPacketToEvent(
  client: DbClient,
  venueId: string,
  input: { eventId: string; clientId: string },
): Promise<ApplyClientPacketResult> {
  const result: ApplyClientPacketResult = { added: 0, alreadyPresent: 0, madeVisible: 0 };
  const packet = await repo.listClientPacketLibraryDocuments(client, venueId);
  if (packet.length === 0) return result;

  for (const lib of packet) {
    if (!lib.storagePath) continue;
    const existing = await repo.findEventDocumentByStoragePath(
      client,
      venueId,
      input.eventId,
      lib.storagePath,
    );
    if (existing) {
      result.alreadyPresent += 1;
      if (!existing.isCoupleVisible) {
        await repo.updateDocumentMeta(client, venueId, existing.id, {
          isCoupleVisible: true,
        });
        result.madeVisible += 1;
      }
      continue;
    }

    await repo.insertDocument(client, venueId, {
      entityType: "event",
      entityId: input.eventId,
      clientId: input.clientId,
      name: lib.name,
      category: lib.category,
      notes: "From client packet (Library)",
      tags: "client_packet",
      expiresAt: lib.expiresAt ?? "",
      fileName: lib.fileName,
      fileSize: lib.fileSize ?? 0,
      mimeType: lib.mimeType ?? "",
      storagePath: lib.storagePath,
      storageUrl: lib.storageUrl,
      isCoupleVisible: true,
    });
    result.added += 1;
  }

  return result;
}
