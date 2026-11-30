import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  findOrCreateVenueCoupleConversation,
  findVenueCoupleConversationId,
  VENUE_COUPLE_CONVERSATION_KIND,
} from "@/lib/conversations/venue-couple-conversation";
import { AUDIENCE_RELATIONSHIP_SHARED } from "@/lib/conversations/audience";

const REL = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const VENUE = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const COUPLE_ID = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const INQUIRY_ID = "dddddddd-dddd-dddd-dddd-dddddddddddd";

type Row = {
  id: string;
  venue_id: string;
  relationship_id: string;
  conversation_kind: string;
  audience_mode?: string | null;
  created_at?: string;
};

function mockClient(seed: Row[]) {
  const rows = [...seed];
  let lastInsert: Record<string, unknown> | null = null;
  const participants: unknown[] = [];

  function tableApi(table: string) {
    const filters: Record<string, string | null> = {};
    let ascending = true;

    const runFilter = () =>
      rows.filter((r) =>
        Object.entries(filters).every(([k, v]) => {
          if (v === null) return (r as Record<string, unknown>)[k] == null;
          return (r as Record<string, unknown>)[k] === v;
        }),
      );

    const finish = {
      eq(col: string, val: string) {
        filters[col] = val;
        return finish;
      },
      order(_col: string, opts?: { ascending?: boolean }) {
        ascending = opts?.ascending !== false;
        return {
          async then(resolve: (v: unknown) => void) {
            const matches = runFilter().sort((a, b) => {
              const aa = a.created_at ?? "";
              const bb = b.created_at ?? "";
              return ascending ? aa.localeCompare(bb) : bb.localeCompare(aa);
            });
            resolve({ data: matches, error: null });
          },
          eq: finish.eq,
          async maybeSingle() {
            const matches = runFilter();
            return { data: matches[0] ?? null, error: null };
          },
        };
      },
      async maybeSingle() {
        const matches = runFilter();
        if (matches.length > 1) {
          return { data: null, error: { message: "multiple rows", code: "PGRST116" } };
        }
        return { data: matches[0] ?? null, error: null };
      },
      async single() {
        const matches = runFilter();
        return { data: matches[0] ?? null, error: matches[0] ? null : { message: "not found" } };
      },
    };

    if (table === "conversation_participants") {
      return {
        upsert(row: unknown) {
          participants.push(row);
          return Promise.resolve({ error: null });
        },
        select() {
          return {
            eq() {
              return this;
            },
            async maybeSingle() {
              return { data: null, error: null };
            },
          };
        },
      };
    }

    if (table === "clients" || table === "leads") {
      const empty = {
        eq() {
          return empty;
        },
        then(resolve: (v: { data: unknown[]; error: null }) => void) {
          resolve({ data: [], error: null });
          return Promise.resolve({ data: [], error: null });
        },
      };
      return {
        select() {
          return empty;
        },
      };
    }

    return {
      select(_cols: string) {
        return finish;
      },
      insert(row: Record<string, unknown>) {
        lastInsert = row;
        return {
          select(_cols: string) {
            return {
              async single() {
                const created: Row = {
                  id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
                  venue_id: String(row.venue_id),
                  relationship_id: String(row.relationship_id),
                  conversation_kind: String(row.conversation_kind),
                  audience_mode: row.audience_mode != null ? String(row.audience_mode) : null,
                  created_at: "2026-01-01T00:00:00Z",
                };
                rows.push(created);
                return { data: created, error: null };
              },
            };
          },
        };
      },
    };
  }

  return {
    rows,
    getLastInsert: () => lastInsert,
    from(table: string) {
      return tableApi(table);
    },
  };
}

describe("venue_couple conversation resolution (Track B)", () => {
  it("selects venue_couple when inquiry shares relationship_id", async () => {
    const client = mockClient([
      {
        id: INQUIRY_ID,
        venue_id: VENUE,
        relationship_id: REL,
        conversation_kind: "couple_vendor_inquiry",
      },
      {
        id: COUPLE_ID,
        venue_id: VENUE,
        relationship_id: REL,
        conversation_kind: VENUE_COUPLE_CONVERSATION_KIND,
        audience_mode: AUDIENCE_RELATIONSHIP_SHARED,
      },
    ]);

    const id = await findVenueCoupleConversationId(client, REL);
    assert.equal(id, COUPLE_ID);
  });

  it("never returns couple_vendor_inquiry", async () => {
    const client = mockClient([
      {
        id: INQUIRY_ID,
        venue_id: VENUE,
        relationship_id: REL,
        conversation_kind: "couple_vendor_inquiry",
      },
    ]);

    const id = await findVenueCoupleConversationId(client, REL);
    assert.equal(id, null);
  });

  it("creates venue_couple shared when only inquiry exists", async () => {
    const client = mockClient([
      {
        id: INQUIRY_ID,
        venue_id: VENUE,
        relationship_id: REL,
        conversation_kind: "couple_vendor_inquiry",
      },
    ]);

    const id = await findOrCreateVenueCoupleConversation(client, VENUE, REL);
    assert.ok(id);
    assert.notEqual(id, INQUIRY_ID);
    assert.equal(client.getLastInsert()?.conversation_kind, VENUE_COUPLE_CONVERSATION_KIND);
    assert.equal(client.getLastInsert()?.audience_mode, AUDIENCE_RELATIONSHIP_SHARED);
    assert.equal(client.getLastInsert()?.relationship_id, REL);
  });

  it("reuses existing venue_couple when it is the only conversation", async () => {
    const client = mockClient([
      {
        id: COUPLE_ID,
        venue_id: VENUE,
        relationship_id: REL,
        conversation_kind: VENUE_COUPLE_CONVERSATION_KIND,
        audience_mode: AUDIENCE_RELATIONSHIP_SHARED,
      },
    ]);

    const id = await findOrCreateVenueCoupleConversation(client, VENUE, REL);
    assert.equal(id, COUPLE_ID);
    assert.equal(client.getLastInsert(), null);
  });

  it("ignores selected_participants when resolving shared couple thread", async () => {
    const privateId = "ffffffff-ffff-ffff-ffff-ffffffffffff";
    const client = mockClient([
      {
        id: privateId,
        venue_id: VENUE,
        relationship_id: REL,
        conversation_kind: VENUE_COUPLE_CONVERSATION_KIND,
        audience_mode: "selected_participants",
        created_at: "2026-01-01T00:00:00Z",
      },
      {
        id: COUPLE_ID,
        venue_id: VENUE,
        relationship_id: REL,
        conversation_kind: VENUE_COUPLE_CONVERSATION_KIND,
        audience_mode: AUDIENCE_RELATIONSHIP_SHARED,
        created_at: "2026-01-02T00:00:00Z",
      },
    ]);

    const id = await findVenueCoupleConversationId(client, REL);
    assert.equal(id, COUPLE_ID);
  });
});

describe("SMS path source locks (Track B)", () => {
  it("inbound, scheduled, and external outbound use venue_couple helper", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const inbound = readFileSync(resolve("app/api/messaging/sms-inbound/route.ts"), "utf8");
    const scheduled = readFileSync(resolve("lib/scheduled-messages/processor.ts"), "utf8");
    const external = readFileSync(resolve("lib/conversations/record-external-outbound.ts"), "utf8");
    const repo = readFileSync(resolve("lib/conversations/repository.ts"), "utf8");

    for (const src of [inbound, scheduled, external]) {
      assert.match(src, /findOrCreateVenueCoupleConversation/);
    }
    assert.match(repo, /findVenueCoupleConversationId/);
    assert.match(inbound, /persist inbound_sms_unmatched/);
    assert.match(inbound, /venue_couple/);
  });
});
