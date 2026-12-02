import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  assertSelectableContactParticipant,
  filterSelectableParticipantContacts,
  isSelectableParticipantContactStatus,
  SELECTABLE_PARTICIPANT_CONTACT_STATUSES,
} from "@/lib/conversations/participant-contact-eligibility";

function mockDb(contact: Record<string, unknown> | null, clientRow: Record<string, unknown> | null) {
  return {
    from(table: string) {
      return {
        select() {
          return {
            eq() {
              return {
                maybeSingle: async () => ({
                  data: table === "client_contacts" ? contact : clientRow,
                }),
              };
            },
          };
        },
      };
    },
  };
}

describe("participant contact eligibility", () => {
  it("treats active contacts as selectable", () => {
    assert.equal(isSelectableParticipantContactStatus("active"), true);
  });

  it("treats invited contacts as selectable", () => {
    assert.equal(isSelectableParticipantContactStatus("invited"), true);
  });

  it("excludes inactive contacts", () => {
    assert.equal(isSelectableParticipantContactStatus("inactive"), false);
  });

  it("excludes removed contacts", () => {
    assert.equal(isSelectableParticipantContactStatus("removed"), false);
  });

  it("filters a mixed contact list to active + invited only", () => {
    const rows = [
      { id: "a", status: "active" },
      { id: "i", status: "invited" },
      { id: "x", status: "inactive" },
      { id: "r", status: "removed" },
    ];
    assert.deepEqual(
      filterSelectableParticipantContacts(rows).map((row) => row.id),
      ["a", "i"],
    );
  });

  it("GET relationship route lists active and invited, not inactive/removed", () => {
    const route = readFileSync(
      resolve("app/api/conversations/relationship/[relationshipId]/route.ts"),
      "utf8",
    );
    assert.match(route, /SELECTABLE_PARTICIPANT_CONTACT_STATUSES/);
    assert.match(route, /\.in\("status"/);
    assert.ok(!route.includes('.eq("status", "active")'));
    assert.deepEqual([...SELECTABLE_PARTICIPANT_CONTACT_STATUSES], ["active", "invited"]);
  });

  it("selected conversation POST paths assert contact eligibility", () => {
    const service = readFileSync(resolve("lib/conversations/service.ts"), "utf8");
    assert.match(service, /assertSelectableContactParticipant/);
    assert.match(service, /createSelectedRelationshipConversation/);
    assert.match(service, /addSelectedConversationParticipant/);
  });

  it("POST accepts an invited contact on the relationship", async () => {
    const gate = await assertSelectableContactParticipant(
      mockDb(
        { id: "c1", status: "invited", venue_id: "v1", client_id: "cl1" },
        { id: "cl1", relationship_id: "rel1", venue_id: "v1" },
      ),
      { venueId: "v1", relationshipId: "rel1", contactId: "c1" },
    );
    assert.equal(gate.ok, true);
  });

  it("POST accepts an active contact on the relationship", async () => {
    const gate = await assertSelectableContactParticipant(
      mockDb(
        { id: "c1", status: "active", venue_id: "v1", client_id: "cl1" },
        { id: "cl1", relationship_id: "rel1", venue_id: "v1" },
      ),
      { venueId: "v1", relationshipId: "rel1", contactId: "c1" },
    );
    assert.equal(gate.ok, true);
  });

  it("POST rejects inactive and removed contacts", async () => {
    for (const status of ["inactive", "removed"] as const) {
      const gate = await assertSelectableContactParticipant(
        mockDb(
          { id: "c1", status, venue_id: "v1", client_id: "cl1" },
          { id: "cl1", relationship_id: "rel1", venue_id: "v1" },
        ),
        { venueId: "v1", relationshipId: "rel1", contactId: "c1" },
      );
      assert.equal(gate.ok, false);
    }
  });
});
