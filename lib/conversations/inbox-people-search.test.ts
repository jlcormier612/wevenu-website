import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  mergeInboxPeopleResults,
  personDisplayName,
  shouldRunInboxPeopleSearch,
  type InboxPersonResult,
} from "@/lib/conversations/inbox-people-search";

describe("inbox people search helpers", () => {
  it("requires at least 2 characters", () => {
    assert.equal(shouldRunInboxPeopleSearch("k"), false);
    assert.equal(shouldRunInboxPeopleSearch("ki"), true);
    assert.equal(shouldRunInboxPeopleSearch("  kie  "), true);
  });

  it("formats couple display names", () => {
    assert.equal(
      personDisplayName({
        firstName: "Kiefer",
        lastName: "Ascheman",
        partnerFirstName: null,
        partnerLastName: null,
        email: "kieferascheman@gmail.com",
        fallback: "Lead",
      }),
      "Kiefer Ascheman",
    );
    assert.equal(
      personDisplayName({
        firstName: "Ada",
        lastName: "Lovelace",
        partnerFirstName: "Charles",
        partnerLastName: "Babbage",
        fallback: "Lead",
      }),
      "Ada Lovelace & Charles Babbage",
    );
  });

  it("prefers client over lead for the same relationship", () => {
    const leads: InboxPersonResult[] = [{
      kind: "lead",
      id: "l1",
      relationshipId: "r1",
      displayName: "Kiefer Ascheman",
      email: "k@example.com",
      phone: null,
      conversationId: null,
    }];
    const clients: InboxPersonResult[] = [{
      kind: "client",
      id: "c1",
      relationshipId: "r1",
      displayName: "Kiefer Ascheman",
      email: "k@example.com",
      phone: null,
      conversationId: "conv-1",
    }];
    const merged = mergeInboxPeopleResults(leads, clients);
    assert.equal(merged.length, 1);
    assert.equal(merged[0]?.kind, "client");
    assert.equal(merged[0]?.conversationId, "conv-1");
  });
});

describe("Inbox Wave B wiring (people search + New message)", () => {
  const inbox = readFileSync(
    resolve("app/(app)/messaging/conversation-inbox.tsx"),
    "utf8",
  );
  const actions = readFileSync(resolve("app/(app)/messaging/actions.ts"), "utf8");
  const service = readFileSync(resolve("lib/conversations/service.ts"), "utf8");

  it("Inbox exposes New message and people results", () => {
    assert.match(inbox, /data-htc-inbox-new-message/);
    assert.match(inbox, /data-htc-inbox-people-results/);
    assert.match(inbox, /searchInboxPeopleAction/);
    assert.match(inbox, /ensureSharedRelationshipConversationAction/);
    assert.match(inbox, /openInboxPerson/);
    assert.match(inbox, /Search conversations or people/);
  });

  it("server action and service expose searchInboxPeople", () => {
    assert.match(actions, /searchInboxPeopleAction/);
    assert.match(actions, /ensureSharedRelationshipConversationAction/);
    assert.match(service, /export async function searchInboxPeople/);
  });

  it("people search excludes Lost/Cancelled leads and archived relationships", () => {
    assert.match(service, /export async function searchInboxPeople[\s\S]*?not\("sales_stage", "in", "\(lost,cancelled\)"\)/);
    assert.match(service, /export async function searchInboxPeople[\s\S]*?venue_customer_relationships[\s\S]*?archived_at/);
    assert.match(service, /export async function searchInboxPeople[\s\S]*?not\("relationship_id", "in"/);
  });
});
