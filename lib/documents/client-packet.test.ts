/**
 * Client packet — Library flag → couple-visible event Documents on portal release.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { applyClientPacketToEvent } from "@/lib/documents/client-packet";

function read(path: string) {
  return readFileSync(resolve(path), "utf8");
}

describe("client packet seams", () => {
  it("migration adds include_in_client_packet with library-scoped index", () => {
    const sql = read("supabase/migrations/20270417010000_document_client_packet.sql");
    assert.match(sql, /include_in_client_packet boolean not null default false/);
    assert.match(sql, /documents_client_packet_library/);
    assert.match(sql, /lead_id is null/);
    assert.match(sql, /event_id is null/);
  });

  it("prepareAndReleasePortal applies the client packet", () => {
    const prepare = read("lib/event-setup/prepare-release.ts");
    assert.match(prepare, /applyClientPacketToEvent/);
    assert.match(prepare, /client packet failed/);
  });

  it("Library surface exposes the client packet toggle", () => {
    const manager = read("components/library/library-documents-manager.tsx");
    const actions = read("app/(app)/library/documents/actions.ts");
    assert.match(manager, /Include in client packet/);
    assert.match(manager, /setLibraryDocumentClientPacketAction/);
    assert.match(actions, /setLibraryDocumentClientPacketAction/);
    assert.match(actions, /includeInClientPacket/);
  });

  it("repository lists only venue-level packet docs and finds by event+path", () => {
    const repo = read("lib/documents/repository.ts");
    assert.match(repo, /listClientPacketLibraryDocuments/);
    assert.match(repo, /include_in_client_packet", true/);
    assert.match(repo, /findEventDocumentByStoragePath/);
    assert.match(repo, /includeInClientPacket/);
  });
});

type PacketLibRow = {
  id: string;
  venue_id: string;
  lead_id: null;
  client_id: null;
  event_id: null;
  vendor_id: null;
  name: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  storage_path: string;
  storage_url: string;
  category: "other";
  notes: string | null;
  tags: string[];
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  is_couple_visible: boolean;
  include_in_client_packet: boolean;
  shared_with_vendors: boolean;
  uploaded_by_type: "venue";
  uploaded_by_id: null;
};

function mockPacketClient(opts: {
  library: PacketLibRow[];
  /** Existing event-scoped rows keyed by storage_path */
  eventByPath?: Map<string, { id: string; is_couple_visible: boolean }>;
}) {
  const eventByPath = opts.eventByPath ?? new Map();
  const inserts: Record<string, unknown>[] = [];
  const updates: { id: string; patch: Record<string, unknown> }[] = [];
  let nextId = 1;

  const client = {
    from(table: string) {
      if (table !== "documents") throw new Error(`unexpected ${table}`);
      return {
        select(cols: string) {
          // listClientPacketLibraryDocuments: select("*") …
          if (cols === "*") {
            return {
              eq: () => ({
                eq: () => ({
                  is: () => ({
                    is: () => ({
                      is: () => ({
                        is: () => ({
                          order: async () => ({
                            data: opts.library,
                            error: null,
                          }),
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            };
          }
          // findEventDocumentByStoragePath: select("id, is_couple_visible") …
          return {
            eq: () => ({
              eq: () => ({
                eq: (_c: string, storagePath: string) => ({
                  order: () => ({
                    limit: () => ({
                      maybeSingle: async () => {
                        const row = eventByPath.get(storagePath);
                        return {
                          data: row
                            ? { id: row.id, is_couple_visible: row.is_couple_visible }
                            : null,
                          error: null,
                        };
                      },
                    }),
                  }),
                }),
              }),
            }),
          };
        },
        insert(row: Record<string, unknown>) {
          inserts.push(row);
          const id = `doc-${nextId++}`;
          eventByPath.set(String(row.storage_path), {
            id,
            is_couple_visible: Boolean(row.is_couple_visible),
          });
          return {
            select: () => ({
              single: async () => ({ data: { id }, error: null }),
            }),
          };
        },
        update(patch: Record<string, unknown>) {
          return {
            eq: (_c: string, id: string) => ({
              eq: async () => {
                updates.push({ id, patch });
                for (const [path, row] of eventByPath) {
                  if (row.id === id && patch.is_couple_visible === true) {
                    eventByPath.set(path, { id, is_couple_visible: true });
                  }
                }
                return { error: null };
              },
            }),
          };
        },
      };
    },
  };

  return { client, inserts, updates, eventByPath };
}

function libRow(path: string, name: string): PacketLibRow {
  return {
    id: `lib-${path}`,
    venue_id: "venue-1",
    lead_id: null,
    client_id: null,
    event_id: null,
    vendor_id: null,
    name,
    file_name: `${name}.pdf`,
    file_size: 10,
    mime_type: "application/pdf",
    storage_path: path,
    storage_url: `https://example/${path}`,
    category: "other",
    notes: null,
    tags: [],
    expires_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    is_couple_visible: false,
    include_in_client_packet: true,
    shared_with_vendors: false,
    uploaded_by_type: "venue",
    uploaded_by_id: null,
  };
}

describe("applyClientPacketToEvent", () => {
  it("copies flagged library docs onto the event as couple-visible (idempotent)", async () => {
    const { client, inserts } = mockPacketClient({
      library: [libRow("venue/library/parking.pdf", "Parking map")],
    });

    const first = await applyClientPacketToEvent(client as never, "venue-1", {
      eventId: "event-1",
      clientId: "client-1",
    });
    assert.equal(first.added, 1);
    assert.equal(first.alreadyPresent, 0);
    assert.equal(inserts.length, 1);
    assert.equal(inserts[0]!.is_couple_visible, true);
    assert.equal(inserts[0]!.event_id, "event-1");
    assert.equal(inserts[0]!.client_id, "client-1");

    const second = await applyClientPacketToEvent(client as never, "venue-1", {
      eventId: "event-1",
      clientId: "client-1",
    });
    assert.equal(second.added, 0);
    assert.equal(second.alreadyPresent, 1);
    assert.equal(inserts.length, 1, "second apply must not insert again");
  });

  it("makes an existing private event copy couple-visible", async () => {
    const { client, inserts, updates } = mockPacketClient({
      library: [libRow("venue/library/rain.pdf", "Rain plan")],
      eventByPath: new Map([
        ["venue/library/rain.pdf", { id: "evt-existing", is_couple_visible: false }],
      ]),
    });

    const result = await applyClientPacketToEvent(client as never, "venue-1", {
      eventId: "event-1",
      clientId: "client-1",
    });
    assert.equal(result.added, 0);
    assert.equal(result.alreadyPresent, 1);
    assert.equal(result.madeVisible, 1);
    assert.equal(inserts.length, 0);
    assert.equal(updates.length, 1);
    assert.equal(updates[0]!.id, "evt-existing");
    assert.equal(updates[0]!.patch.is_couple_visible, true);
  });
});
