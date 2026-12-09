import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  newConversationChannelDisabled,
  newConversationEmailReady,
} from "./new-conversation-channel-readiness";

describe("new conversation channel readiness", () => {
  it("requires venue email and a selected recipient address", () => {
    assert.equal(
      newConversationEmailReady({
        readiness: {
          emailConfigured: true,
          smsProvisioned: true,
          sendingDisabled: false,
          hasPhone: true,
        },
        selectedHasEmail: true,
      }),
      true,
    );
    assert.equal(
      newConversationEmailReady({
        readiness: {
          emailConfigured: true,
          smsProvisioned: true,
          sendingDisabled: false,
          hasPhone: true,
        },
        selectedHasEmail: false,
      }),
      false,
    );
    assert.equal(
      newConversationEmailReady({
        readiness: {
          emailConfigured: false,
          smsProvisioned: true,
          sendingDisabled: false,
          hasPhone: true,
        },
        selectedHasEmail: true,
      }),
      false,
    );
    assert.equal(
      newConversationEmailReady({
        readiness: {
          emailConfigured: true,
          smsProvisioned: true,
          sendingDisabled: true,
          hasPhone: true,
        },
        selectedHasEmail: true,
      }),
      false,
    );
  });

  it("disables Email and Text the same way as the reply composer", () => {
    assert.equal(
      newConversationChannelDisabled({
        channel: "portal",
        emailReady: false,
        smsProvisioned: false,
      }),
      false,
    );
    assert.equal(
      newConversationChannelDisabled({
        channel: "email",
        emailReady: false,
        smsProvisioned: true,
      }),
      true,
    );
    assert.equal(
      newConversationChannelDisabled({
        channel: "email",
        emailReady: true,
        smsProvisioned: false,
      }),
      false,
    );
    assert.equal(
      newConversationChannelDisabled({
        channel: "sms",
        emailReady: true,
        smsProvisioned: false,
      }),
      true,
    );
    assert.equal(
      newConversationChannelDisabled({
        channel: "sms",
        emailReady: false,
        smsProvisioned: true,
      }),
      false,
    );
  });
});
