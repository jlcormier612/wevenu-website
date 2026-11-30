import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  filterAuthorizedConversationIds,
  portalActorMayAccessConversation,
  type PortalConversationAccessRow,
  type PortalConversationActor,
} from "@/lib/conversations/portal-conversation-access";
import { DEFAULT_HISTORY_ACCESS_ON_ADD } from "@/lib/conversations/audience";

const REL = "rel-1";
const CLIENT = "client-1";
const CONTACT = "contact-mom";

function couple(): PortalConversationActor {
  return { clientId: CLIENT, contactId: null, relationshipId: REL };
}

function parent(): PortalConversationActor {
  return { clientId: null, contactId: CONTACT, relationshipId: REL };
}

function shared(participants: PortalConversationAccessRow["participants"] = []): PortalConversationAccessRow {
  return {
    id: "shared-1",
    relationshipId: REL,
    conversationKind: "venue_couple",
    audienceMode: "relationship_shared",
    participants,
  };
}

function selected(
  id: string,
  participants: PortalConversationAccessRow["participants"],
): PortalConversationAccessRow {
  return {
    id,
    relationshipId: REL,
    conversationKind: "venue_couple",
    audienceMode: "selected_participants",
    participants,
  };
}

describe("portal conversation ACL", () => {
  it("defaults history add policy to start_fresh", () => {
    assert.equal(DEFAULT_HISTORY_ACCESS_ON_ADD, "start_fresh");
  });

  it("couple sees shared; parent contact does not", () => {
    const row = shared([{ participantType: "lead_or_client", participantId: CLIENT }]);
    assert.equal(portalActorMayAccessConversation(couple(), row), true);
    assert.equal(portalActorMayAccessConversation(parent(), row), false);
  });

  it("legacy shared with no participants still allows couple client only", () => {
    assert.equal(portalActorMayAccessConversation(couple(), shared([])), true);
    assert.equal(portalActorMayAccessConversation(parent(), shared([])), false);
  });

  it("selected private groom thread is invisible to bride and parents", () => {
    const groom = selected("priv-groom", [
      { participantType: "lead_or_client", participantId: "groom-id" },
    ]);
    assert.equal(
      portalActorMayAccessConversation({ clientId: "groom-id", contactId: null, relationshipId: REL }, groom),
      true,
    );
    assert.equal(portalActorMayAccessConversation(couple(), groom), false);
    assert.equal(portalActorMayAccessConversation(parent(), groom), false);
  });

  it("parents see only threads they participate in", () => {
    const finance = selected("parents", [
      { participantType: "contact", participantId: CONTACT },
    ]);
    assert.equal(portalActorMayAccessConversation(parent(), finance), true);
    assert.equal(portalActorMayAccessConversation(couple(), finance), false);
  });

  it("contact_id wins over host client_id on the same portal session", () => {
    const finance = selected("parents", [
      { participantType: "contact", participantId: CONTACT },
    ]);
    const groomPrivate = selected("priv-groom", [
      { participantType: "lead_or_client", participantId: CLIENT },
    ]);
    const hostPlusContact: PortalConversationActor = {
      clientId: CLIENT,
      contactId: CONTACT,
      relationshipId: REL,
    };
    assert.equal(portalActorMayAccessConversation(hostPlusContact, finance), true);
    assert.equal(portalActorMayAccessConversation(hostPlusContact, groomPrivate), false);
    assert.equal(portalActorMayAccessConversation(hostPlusContact, shared([
      { participantType: "lead_or_client", participantId: CLIENT },
    ])), false);
  });

  it("portal membership alone does not list unauthorized threads", () => {
    const rows = [
      shared([{ participantType: "lead_or_client", participantId: CLIENT }]),
      selected("parents", [{ participantType: "contact", participantId: CONTACT }]),
      selected("groom", [{ participantType: "lead_or_client", participantId: "groom-id" }]),
    ];
    assert.deepEqual(filterAuthorizedConversationIds(couple(), rows), ["shared-1"]);
    assert.deepEqual(filterAuthorizedConversationIds(parent(), rows), ["parents"]);
  });

  it("rejects wrong relationship and non venue_couple kinds", () => {
    const row = shared([{ participantType: "lead_or_client", participantId: CLIENT }]);
    assert.equal(
      portalActorMayAccessConversation(couple(), { ...row, relationshipId: "other" }),
      false,
    );
    assert.equal(
      portalActorMayAccessConversation(couple(), { ...row, conversationKind: "couple_vendor_inquiry" }),
      false,
    );
  });
});
