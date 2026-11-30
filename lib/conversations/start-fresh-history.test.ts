/**
 * Contract: start_fresh late joiners must not receive prior messages via portal RPC.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const MIG = "supabase/migrations/20270409120000_conversation_audience_participants.sql";

describe("start_fresh history SQL hardening", () => {
  const sql = readFileSync(MIG, "utf8");

  it("get_portal_conversation filters messages before participant created_at for start_fresh", () => {
    assert.match(sql, /history_access = 'start_fresh'/);
    assert.match(sql, /cm\.sent_at < cp\.created_at/);
    assert.match(sql, /participant_type = 'lead_or_client'/);
    assert.match(sql, /participant_type = 'contact'/);
  });

  it("does not leave an unconditional true message filter stub", () => {
    const getFn = sql.slice(sql.indexOf("create or replace function public.get_portal_conversation("));
    const messagesBlock = getFn.slice(
      getFn.indexOf("from public.conversation_messages cm"),
      getFn.indexOf("from public.conversations c"),
    );
    assert.doesNotMatch(messagesBlock, /^\s*true\s*$/m);
    assert.match(messagesBlock, /not exists \(/);
  });

  it("default add-participant history access remains start_fresh in app service", () => {
    const service = readFileSync("lib/conversations/service.ts", "utf8");
    assert.match(service, /historyAccess: input\.historyAccess \?\? "start_fresh"/);
  });

  it("list_portal_conversations also applies start_fresh to latest_body", () => {
    assert.match(sql, /create or replace function public\.list_portal_conversations/);
    const listFn = sql.slice(sql.indexOf("create or replace function public.list_portal_conversations"));
    assert.match(listFn, /history_access = 'start_fresh'/);
    assert.match(listFn, /as latest_body/);
  });
});
