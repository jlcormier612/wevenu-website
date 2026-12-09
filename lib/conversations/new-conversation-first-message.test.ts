/**
 * New Conversation sends the first message with the selected recipients
 * through the chosen outbound channel (Portal, Email, or Text).
 * Empty threads are not the customer path. Retries must not duplicate that
 * first message, and an unselected partner is not part of the recipient set.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  canSendFirstMessage,
  canSendFirstMessageOnChannel,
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

  it("requires channel readiness and an email subject for Email", () => {
    assert.equal(
      canSendFirstMessageOnChannel({
        recipientCount: 1,
        body: "Hello",
        channel: "portal",
        emailReady: false,
        smsProvisioned: false,
      }),
      true,
    );
    assert.equal(
      canSendFirstMessageOnChannel({
        recipientCount: 1,
        body: "Hello",
        channel: "email",
        emailSubject: "Welcome",
        emailReady: true,
        smsProvisioned: true,
      }),
      true,
    );
    assert.equal(
      canSendFirstMessageOnChannel({
        recipientCount: 1,
        body: "Hello",
        channel: "email",
        emailSubject: "Welcome",
        emailReady: false,
        smsProvisioned: true,
      }),
      false,
    );
    assert.equal(
      canSendFirstMessageOnChannel({
        recipientCount: 1,
        body: "Hello",
        channel: "email",
        emailSubject: "   ",
        emailReady: true,
        smsProvisioned: true,
      }),
      false,
    );
    assert.equal(
      canSendFirstMessageOnChannel({
        recipientCount: 1,
        body: "Hello",
        channel: "sms",
        emailReady: true,
        smsProvisioned: true,
      }),
      true,
    );
    assert.equal(
      canSendFirstMessageOnChannel({
        recipientCount: 1,
        body: "Hello",
        channel: "sms",
        emailReady: true,
        smsProvisioned: false,
      }),
      false,
    );
    assert.equal(
      canSendFirstMessageOnChannel({
        recipientCount: 1,
        body: "Hello",
        channel: "internal_note",
        emailReady: true,
        smsProvisioned: true,
      }),
      false,
    );
  });

  it("reuses the same first message on retry and sends into an empty match", () => {
    const participants = ["lead_or_client:a", "contact:b"];
    const already = resolveSelectedFirstMessageRetry({
      title: "Planner",
      participantKeys: participants,
      body: "  Welcome  ",
      channel: "portal",
      candidates: [{
        id: "c1",
        title: "Planner",
        participantKeys: ["contact:b", "lead_or_client:a"],
        messages: [{ id: "m1", body: "Welcome", channel: "portal" }],
      }],
    });
    assert.deepEqual(already, { kind: "already_sent", conversationId: "c1", messageId: "m1" });

    const empty = resolveSelectedFirstMessageRetry({
      title: "",
      participantKeys: ["lead_or_client:a"],
      body: "Hello",
      channel: "email",
      candidates: [{
        id: "c2",
        title: "",
        participantKeys: ["lead_or_client:a"],
        messages: [],
      }],
    });
    assert.deepEqual(empty, { kind: "send_into", conversationId: "c2" });
  });

  it("does not treat the same body on a different channel as already sent", () => {
    const decision = resolveSelectedFirstMessageRetry({
      title: "Alex",
      participantKeys: ["lead_or_client:alex"],
      body: "Hello",
      channel: "email",
      candidates: [{
        id: "c1",
        title: "Alex",
        participantKeys: ["lead_or_client:alex"],
        messages: [{ id: "m1", body: "Hello", channel: "portal" }],
      }],
    });
    assert.equal(decision.kind, "create");
  });

  it("does not reuse a thread when the unselected partner is included", () => {
    const decision = resolveSelectedFirstMessageRetry({
      title: "",
      participantKeys: ["lead_or_client:alex"],
      body: "Hello",
      channel: "portal",
      candidates: [{
        id: "shared-looking",
        title: "",
        participantKeys: ["lead_or_client:alex", "lead_or_client:partner"],
        messages: [{ id: "m", body: "Hello", channel: "portal" }],
      }],
    });
    assert.equal(decision.kind, "create");
  });

  it("creates a new thread when the same people receive a different message", () => {
    const decision = resolveSelectedFirstMessageRetry({
      title: "Alex",
      participantKeys: ["lead_or_client:alex"],
      body: "Second note",
      channel: "sms",
      candidates: [{
        id: "c1",
        title: "Alex",
        participantKeys: ["lead_or_client:alex"],
        messages: [{ id: "m1", body: "First note", channel: "sms" }],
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
  const relationshipRoute = readFileSync(
    resolve("app/api/conversations/relationship/[relationshipId]/route.ts"),
    "utf8",
  );
  const start = extractFn(service, "startSelectedConversationWithFirstMessage");
  const send = extractFn(service, "sendConversationMessage");

  it("authorizes and sends Portal, Email, and Text through sendConversationMessage", () => {
    assert.match(start, /hasMessagingSend/);
    assert.match(start, /createSelectedRelationshipConversation/);
    assert.match(start, /participants: input\.participants/);
    assert.match(start, /isOutboundChannel/);
    assert.match(start, /An email needs a subject line/);
    assert.match(start, /sendConversationMessage\(conversationId, trimmed, channel, emailSubject\)/);
    assert.doesNotMatch(start, /sendConversationMessage\(conversationId, trimmed, "portal"\)/);
    assert.match(start, /from\("conversations"\)\.delete\(\)/);
    assert.doesNotMatch(start, /ensureSharedConversationParticipants/);
    assert.doesNotMatch(start, /findOrCreateVenueCoupleConversation/);
    assert.match(route, /startSelectedConversationWithFirstMessage/);
    assert.match(route, /channel/);
    assert.match(route, /emailSubject/);
    assert.match(route, /Write a message before sending/);
  });

  it("keeps the real channel-specific delivery paths for email and text", () => {
    assert.match(send, /channel === "sms"/);
    assert.match(send, /sendSms\(/);
    assert.match(send, /channel === "email"/);
    assert.match(send, /sendEmail\(/);
    assert.match(send, /channel === "portal"/);
    assert.match(send, /notifyCoupleOfVenuePortalMessage/);
    assert.match(send, /resolveActiveParticipantEmails/);
    assert.match(send, /provider_id|providerId/);
  });

  it("shows Portal, Email, and Text with existing availability rules", () => {
    assert.match(panel, /data-htc-first-message/);
    assert.match(panel, /data-htc-first-message-channel/);
    assert.match(panel, /OUTBOUND_CHANNELS/);
    assert.match(panel, /OUTBOUND_CHANNEL_LABEL/);
    assert.match(panel, /newConversationChannelDisabled/);
    assert.match(panel, /newConversationEmailReady/);
    assert.match(panel, /canSendFirstMessageOnChannel/);
    assert.match(panel, /channel: outboundChannel/);
    assert.match(panel, /emailSubject: outboundChannel === "email" \? emailSubject/);
    assert.match(panel, /Send portal message/);
    assert.match(panel, /Send email now/);
    assert.match(panel, /Send text now/);
    assert.match(relationshipRoute, /channelReadiness/);
    assert.match(relationshipRoute, /hasEmail/);
    assert.match(relationshipRoute, /isSmsConfigured/);
    assert.match(relationshipRoute, /isEmailConfigured/);
  });

  it("shows the composer and keeps the draft when sending does not succeed", () => {
    const sendFn = panel.slice(panel.indexOf("async function sendFirstMessage"), panel.indexOf("if (loading)"));
    const failure = sendFn.indexOf('setError(json.message ?? "Could not send message.")');
    const clear = sendFn.indexOf('setDraft("")');
    assert.ok(failure > 0);
    assert.ok(clear > failure);
    assert.match(sendFn, /return;/);
    assert.match(sendFn, /Your recipients and message are still here/);
  });

  it("leaves existing replies on the conversation composer unchanged", () => {
    assert.match(reply, /sendConversationMessageAction/);
    assert.match(reply, /OUTBOUND_CHANNELS/);
    assert.match(reply, /Send email now/);
    assert.match(reply, /Send text now/);
    assert.match(reply, /Send portal message/);
  });
});
