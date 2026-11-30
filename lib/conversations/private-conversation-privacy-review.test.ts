/**
 * Privacy/compatibility contracts from founder PR #233 final review.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

const MIG = resolve(
  "supabase/migrations/20270409120000_conversation_audience_participants.sql",
);
const NOTIFY = resolve("lib/conversations/notify.ts");
const SERVICE = resolve("lib/conversations/service.ts");
const PARTICIPANT_EMAILS = resolve("lib/conversations/participant-emails.ts");

describe("start_fresh secondary surfaces", () => {
  const sql = readFileSync(MIG, "utf8");

  it("list_portal_conversations latest_body respects start_fresh", () => {
    const listFn = sql.slice(sql.indexOf("create or replace function public.list_portal_conversations"));
    const end = listFn.indexOf("grant execute on function public.list_portal_conversations");
    const body = listFn.slice(0, end);
    assert.match(body, /history_access = 'start_fresh'/);
    assert.match(body, /cm\.sent_at < cp\.created_at/);
    assert.match(body, /as latest_body/);
  });

  it("selected list unread is computed per participant last_read_at + start_fresh", () => {
    const listFn = sql.slice(sql.indexOf("create or replace function public.list_portal_conversations"));
    const body = listFn.slice(0, listFn.indexOf("grant execute on function public.list_portal_conversations"));
    assert.match(body, /last_read_at/);
    assert.match(body, /audience_mode = 'selected_participants'/);
  });
});

describe("multi-participant unread isolation", () => {
  const sql = readFileSync(MIG, "utf8");

  it("adds conversation_participants.last_read_at", () => {
    assert.match(sql, /add column if not exists last_read_at timestamptz/);
  });

  it("selected mark_read updates only the actor participant last_read_at", () => {
    const getFn = sql.slice(sql.indexOf("create or replace function public.get_portal_conversation(\n  p_token text"));
    const markBlock = getFn.slice(
      getFn.indexOf("if coalesce(p_mark_read, true) then"),
      getFn.indexOf("'conversation_id', v_conversation_id"),
    );
    assert.match(markBlock, /v_audience = 'selected_participants'/);
    assert.match(markBlock, /set last_read_at = now\(\)/);
    assert.match(markBlock, /participant_id = v_client_id/);
    assert.match(markBlock, /participant_id = v_contact_id/);
    // Must not clear shared counters on the selected path
    const selectedOnly = markBlock.slice(
      0,
      markBlock.indexOf("else"),
    );
    assert.doesNotMatch(selectedOnly, /contact_unread = 0/);
    assert.doesNotMatch(selectedOnly, /contact_read_at = now\(\)/);
  });
});

describe("outbound / notify no silent expansion", () => {
  it("email send uses resolveActiveParticipantEmails for selected_participants", () => {
    const service = readFileSync(SERVICE, "utf8");
    assert.match(service, /audience_mode === "selected_participants"/);
    assert.match(service, /resolveActiveParticipantEmails/);
    const emails = readFileSync(PARTICIPANT_EMAILS, "utf8");
    assert.match(emails, /removed_at/);
    assert.match(emails, /\.is\("removed_at", null\)/);
  });

  it("portal notify scopes selected threads to active participants only", () => {
    const notify = readFileSync(NOTIFY, "utf8");
    assert.match(notify, /audienceMode === "selected_participants"/);
    assert.match(notify, /selectedRecipientEmails/);
    assert.match(notify, /selectedClientIds/);
    assert.match(notify, /never fall back to the relationship primary couple/);
  });
});

describe("RPC overload compatibility", () => {
  const sql = readFileSync(MIG, "utf8");

  it("drops legacy 2-arg send and recreates ACL-aware wrappers", () => {
    assert.match(sql, /drop function if exists public\.send_portal_conversation_message\(text, text\)/);
    assert.match(
      sql,
      /create or replace function public\.send_portal_conversation_message\(\s*p_token text,\s*p_body text\s*\)/,
    );
    assert.match(
      sql,
      /select public\.send_portal_conversation_message\(p_token, p_body, false, null::uuid\)/,
    );
  });

  it("keeps get_portal_conversation 2-arg wrapper", () => {
    assert.match(
      sql,
      /create or replace function public\.get_portal_conversation\(p_token text, p_mark_read boolean default true\)/,
    );
    assert.match(
      sql,
      /select public\.get_portal_conversation\(p_token, p_mark_read, null::uuid\)/,
    );
  });
});
