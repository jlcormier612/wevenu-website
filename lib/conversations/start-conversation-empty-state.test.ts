/**
 * Wave 1 — empty Lead/Client Conversation must offer Start conversation
 * (everyday Couple shared thread) instead of a dead-end "No conversation yet."
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("empty Conversation tab Start conversation (Wave 1)", () => {
  const panel = readFileSync(
    resolve("components/conversations/relationship-conversations-panel.tsx"),
    "utf8",
  );
  const route = readFileSync(
    resolve("app/api/conversations/relationship/[relationshipId]/route.ts"),
    "utf8",
  );
  const service = readFileSync(resolve("lib/conversations/service.ts"), "utf8");

  it("empty state shows Start conversation CTA (not a dead-end copy-only empty)", () => {
    assert.match(panel, /data-htc-start-conversation-empty/);
    assert.match(panel, /data-htc-start-conversation=/);
    assert.match(panel, /Start conversation/);
    assert.match(panel, /startSharedConversation/);
    // Must not early-return with only muted "No conversation yet." and no CTA.
    assert.doesNotMatch(
      panel,
      /if \(!conversations\.length\) \{\s*return \(\s*<div className="flex h-40 items-center justify-center text-sm text-muted-foreground">\s*No conversation yet\./,
    );
  });

  it("Start conversation ensures Couple (shared) via POST relationship route", () => {
    assert.match(panel, /fetch\(`\/api\/conversations\/relationship\/\$\{relationshipId\}`/);
    assert.match(panel, /method:\s*"POST"/);
    assert.match(route, /export async function POST/);
    assert.match(route, /ensureSharedRelationshipConversation/);
  });

  it("ensureSharedRelationshipConversation creates shared thread without sending", () => {
    const fn = service.slice(
      service.indexOf("export async function ensureSharedRelationshipConversation"),
    );
    assert.match(fn, /findOrCreateVenueCoupleConversation/);
    assert.match(fn, /hasMessagingSend/);
    assert.match(fn, /AUDIENCE_RELATIONSHIP_SHARED/);
    assert.doesNotMatch(fn.slice(0, 2500), /sendMessage|sendEmail|sendSms/);
  });

  it("empty state still offers private New conversation path", () => {
    assert.match(panel, /data-htc-new-conversation-empty/);
    assert.match(panel, /New private conversation/);
    assert.match(panel, /data-htc-new-conversation=/);
  });
});
