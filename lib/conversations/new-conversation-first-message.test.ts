/**
 * New Conversation sends the first message with the selected recipients.
 * Empty threads are not the customer path. Retries must not duplicate that
 * first message, and an unselected partner is not part of the recipient set.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  canSendFirstMessage,
  resolveSelectedFirstMessageRetry,
} from "./new-conversation-first-message";

function extractFn(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`);
  assert.ok(start >= 0, name);
  const next = source.indexOf("\nexport async function ", start + 10);
  return source.slice(start, next === -1 ? undefined : next);
}

describe("first message send rules", () => {
  it("requires at least one recipient and nonblank text", () => {
    assert.equal(canSendFirstMessage(1, "Hello"), true);
    assert.equal(canSendFirstMessage(2, "Hello both"), true);
    assert.equal(canSendFirstMessage(0, "Hello"), false);
    assert.equal(canSendFirstMessage(1, ""), false);
    assert.equal(canSendFirstMessage(1, "   \n\t"), false);
  });

  it("reuses the same first message on retry and sends into an empty match", () => {
    const participants = ["lead_or_client:a", "contact:b"];
    const already = resolveSelectedFirstMessageRetry({
      title: "Planner",
      participantKeys: participants,
      body: "  Welcome  ",
      candidates: [{
        id: "c1",
        title: "Planner",
        participantKeys: ["contact:b", "lead_or_client:a"],
        messages: [{ id: "m1", body: "Welcome" }],
      }],
    });
    assert.deepEqual(already, { kind: "already_sent", conversationId: "c1", messageId: "m1" });

    const empty = resolveSelectedFirstMessageRetry({
      title: "",
      participantKeys: ["lead_or_client:a"],
      body: "Hello",
      candidates: [{
        id: "c2",
        title: "",
        participantKeys: ["lead_or_client:a"],
        messages: [],
      }],
    });
    assert.deepEqual(empty, { kind: "send_into", conversationId: "c2" });
  });

  it("does not reuse a thread when the unselected partner is included", () => {
    const decision = resolveSelectedFirstMessageRetry({
      title: "",
      participantKeys: ["lead_or_client:alex"],
      body: "Hello",
      candidates: [{
        id: "shared-looking",
        title: "",
        participantKeys: ["lead_or_client:alex", "lead_or_client:partner"],
        messages: [{ id: "m", body: "Hello" }],
      }],
    });
    assert.equal(decision.kind, "create");
  });

  it("creates a new thread when the same people receive a different message", () => {
    const decision = resolveSelectedFirstMessageRetry({
      title: "Alex",
      participantKeys: ["lead_or_client:alex"],
      body: "Second note",
      candidates: [{
        id: "c1",
        title: "Alex",
        participantKeys: ["lead_or_client:alex"],
        messages: [{ id: "m1", body: "First note" }],
      }],
    });
    assert.equal(decision.kind, "create");
  });
});

describe("first message uses the existing selected-conversation path", () => {
  const service = readFileSync(resolve("lib/conversations/service.ts"), "utf8");
  const route = readFileSync(resolve("app/api/conversations/selected/route.ts"), "utf8");
  const panel = readFileSync(
    resolve("components/conversations/relationship-conversations-panel.tsx"),
    "utf8",
  );
  const reply = readFileSync(
    resolve("components/conversations/conversation-compose.tsx"),
    "utf8",
  );
  const start = extractFn(service, "startSelectedConversationWithFirstMessage");

  it("authorizes, sends through the existing portal path, and removes an empty failure", () => {
    assert.match(start, /hasMessagingSend/);
    assert.match(start, /createSelectedRelationshipConversation/);
    assert.match(start, /participants: input\.participants/);
    assert.match(start, /sendConversationMessage\(conversationId, trimmed, "portal"\)/);
    assert.match(start, /from\("conversations"\)\.delete\(\)/);
    assert.doesNotMatch(start, /ensureSharedConversationParticipants/);
    assert.doesNotMatch(start, /findOrCreateVenueCoupleConversation/);
    assert.match(route, /startSelectedConversationWithFirstMessage/);
    assert.match(route, /Write a message before sending/);
  });

  it("shows the composer and keeps the draft when sending does not succeed", () => {
    assert.match(panel, /data-htc-first-message/);
    assert.match(panel, /Send Message/);
    assert.match(panel, /canSendFirstMessage/);
    assert.match(panel, /body: message/);
    const sendFn = panel.slice(panel.indexOf("async function sendFirstMessage"), panel.indexOf("if (loading)"));
    const failure = sendFn.indexOf('setError(json.message ?? "Could not send message.")');
    const clear = sendFn.indexOf('setDraft("")');
    assert.ok(failure > 0);
    assert.ok(clear > failure);
    assert.match(sendFn, /return;/);
  });

  it("leaves existing replies on the conversation composer", () => {
    assert.match(reply, /sendConversationMessageAction/);
  });
});
