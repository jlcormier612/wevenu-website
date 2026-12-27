/**
 * The database has two versions of each client Messages function. Leaving out
 * p_conversation_id makes it refuse to pick one (PGRST203), which broke the
 * unread count and a client's first message.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { getPortalConversation, sendPortalConversationMessage } from "@/lib/conversations/repository";

function recorder() {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return { data: { ok: true }, error: null };
    },
  };
  return { calls, client: client as never };
}

describe("client Messages calls", () => {
  it("always name the conversation, even when there isn't one yet", async () => {
    const { calls, client } = recorder();
    await getPortalConversation(client, "t");
    await sendPortalConversationMessage(client, "t", "Hello", false);
    assert.equal(calls.length, 2);
    for (const { fn, args } of calls) {
      assert.ok("p_conversation_id" in args, fn);
      assert.equal(args.p_conversation_id, null, fn);
    }
  });

  it("pass the chosen conversation through", async () => {
    const { calls, client } = recorder();
    await getPortalConversation(client, "t", { conversationId: "c1" });
    await sendPortalConversationMessage(client, "t", "Hello", false, "c1");
    assert.deepEqual(calls.map((call) => call.args.p_conversation_id), ["c1", "c1"]);
  });

  it("a failed send keeps the client's words and says so", () => {
    const form = readFileSync("components/portal/message-section.tsx", "utf8");
    const failure = form.slice(form.indexOf("if (!result.ok) {"));
    assert.match(failure.slice(0, 300), /setBody\(text\)[\s\S]*setSendFailed\(true\)/);
    assert.match(form, /Your message wasn&apos;t sent/);
  });
});
