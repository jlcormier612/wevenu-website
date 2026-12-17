/**
 * Main Inbox must expose Private Conversations initiation — not only the
 * Lead/Client Conversation tab. Source-contract lock against the founder
 * failure mode where Inbox rendered a bare ConversationThread.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("Inbox private conversation entry (customer-facing)", () => {
  const inbox = readFileSync(
    resolve("app/(app)/messaging/conversation-inbox.tsx"),
    "utf8",
  );
  const panel = readFileSync(
    resolve("components/conversations/relationship-conversations-panel.tsx"),
    "utf8",
  );
  const tab = readFileSync(
    resolve("components/conversations/relationship-conversation-tab.tsx"),
    "utf8",
  );

  it("mounts RelationshipConversationsPanel for couple Inbox detail", () => {
    assert.match(inbox, /RelationshipConversationsPanel/);
    assert.match(inbox, /inboxCoupleContext/);
    assert.match(inbox, /onActiveConversationIdChange/);
    assert.match(inbox, /New conversation|data-htc-new-conversation|RelationshipConversationsPanel/);
  });

  it("panel exposes visible New conversation + participant selection", () => {
    assert.match(panel, /New conversation/);
    assert.match(panel, /data-htc-new-conversation/);
    assert.match(panel, /\/api\/conversations\/selected/);
    assert.match(panel, /Sending to:/);
    assert.match(panel, /participantOptions/);
  });

  it("empty Conversation state exposes Start conversation for first contact", () => {
    assert.match(panel, /data-htc-start-conversation/);
    assert.match(panel, /Start conversation/);
    assert.match(panel, /ensureShared|startSharedConversation|\/api\/conversations\/relationship\//);
  });

  it("Lead/Client tab still uses the same panel", () => {
    assert.match(tab, /RelationshipConversationsPanel/);
  });

  it("Inbox list distinguishes selected-participant threads", () => {
    assert.match(inbox, /audienceMode === "selected_participants"/);
    assert.match(inbox, /Selected/);
  });

  it("does not overwrite shared Inbox tip with private-thread send previews", () => {
    const panel = readFileSync(
      resolve("components/conversations/relationship-conversations-panel.tsx"),
      "utf8",
    );
    assert.match(panel, /activeId === initialActiveId/);
    assert.match(panel, /private\/selected thread/i);
  });
});
