import { NextResponse } from "next/server";
import { createClient } from "@/integrations/supabase/server";
import { sendMessageEmail } from "@/lib/messages/notify";
import {
  getPortalConversation,
  listPortalConversations,
  sendPortalConversationMessage,
} from "@/lib/conversations/service";
import type { PortalConversationMessage } from "@/lib/conversations/types";
import type { CoupleMessage, PortalThread } from "@/lib/messages/types";
import { publicAppOrigin } from "@/lib/env";

/**
 * RC2, Milestone 2 — this route now reads/writes through Conversations
 * instead of couple_threads/couple_messages. The response shape below is
 * unchanged so components/portal/message-section.tsx needs no edits: this
 * is a backend swap, not a UI migration. See
 * docs/rc2-messaging-conversations-implementation-plan.md.
 */
function toLegacyMessage(m: PortalConversationMessage): CoupleMessage {
  return {
    id: m.id,
    sender_type: m.senderType === "venue_staff" || m.senderType === "system" ? "venue" : "couple",
    channel: m.channel,
    body: m.body,
    created_at: m.sentAt,
    venue_read_at: m.venueReadAt,
    couple_read_at: m.contactReadAt,
    attachments: m.attachments.map((a) => ({
      id: a.id,
      file_url: a.fileUrl,
      file_name: a.fileName,
      file_size: a.fileSize,
      mime_type: a.mimeType,
      // Conversation attachments don't carry their own timestamp (they're
      // always attached in the same request as the message they belong to)
      // — the parent message's sent_at is accurate enough for display.
      created_at: m.sentAt,
    })),
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  if (!token) return NextResponse.json({ error: "Missing token" }, { status: 400 });

  // list=1 → authorized conversation summaries only (portal ACL).
  if (url.searchParams.get("list") === "1") {
    const listed = await listPortalConversations(token);
    if (!listed.ok) return NextResponse.json({ conversations: [] });
    return NextResponse.json({ conversations: listed.conversations });
  }

  // Badge/nav fetches pass markRead=0 so merely rendering the shell does not
  // clear unread. Opening Messages (default) marks venue/system messages read.
  const markReadParam = url.searchParams.get("markRead");
  const markRead = markReadParam !== "0" && markReadParam !== "false";
  const conversationId = url.searchParams.get("conversationId");

  const result = await getPortalConversation(token, {
    markRead,
    conversationId: conversationId || null,
  });
  if (!result.ok) return NextResponse.json({ thread_id: null, messages: [] });

  const thread: PortalThread = {
    thread_id: result.conversation.conversationId,
    messages: result.conversation.messages.map(toLegacyMessage),
  };
  return NextResponse.json({
    ...thread,
    audience_mode: result.conversation.audienceMode ?? null,
    title: result.conversation.title ?? null,
  });
}

export async function POST(request: Request) {
  const payload = await request.json() as {
    token?: string;
    body?: string;
    conversationId?: string | null;
    action?: string;
    title?: string | null;
  };

  // Client-initiated private correspondence with the venue.
  if (payload.action === "create_private" && payload.token) {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("create_portal_private_conversation", {
      p_token: payload.token,
      p_title: payload.title ?? null,
    });
    if (error || !data?.ok) {
      return NextResponse.json(
        { ok: false, error: data?.error ?? error?.message ?? "create_failed" },
        { status: 403 },
      );
    }
    return NextResponse.json({ ok: true, conversation_id: data.conversation_id });
  }

  const { token, body, conversationId } = payload;
  // Not `!body?.trim()` — the couple UI sends a literal " " for an
  // attachment-only message (see message-section.tsx's `text || " "`),
  // which trims to empty and would be rejected here before ever reaching
  // the attachment-aware empty-body allowance in the service layer below.
  // That was a real, pre-existing bug: attachment-only sends from the
  // couple portal have never actually worked, on either backend.
  if (!token || typeof body !== "string" || body.length === 0) {
    return NextResponse.json({ ok: false, error: "Missing fields" }, { status: 400 });
  }

  const result = await sendPortalConversationMessage(token, body, true, conversationId ?? null);

  if (result.ok) {
    void notifyVenue(token, body.trim());
  }

  return NextResponse.json(result.ok ? { ok: true, message_id: result.messageId } : { ok: false, error: result.message });
}

async function notifyVenue(token: string, preview: string) {
  try {
    const supabase = await createClient();
    const { data: session } = await supabase
      .from("client_portal_sessions")
      .select("venue_id, client_id")
      .eq("access_token", token)
      .maybeSingle<{ venue_id: string; client_id: string }>();

    if (!session) return;

    const [{ data: venue }, { data: client }] = await Promise.all([
      supabase
        .from("venues")
        .select("name, email")
        .eq("id", session.venue_id)
        .maybeSingle<{ name: string; email: string | null }>(),
      supabase
        .from("clients")
        .select("first_name, partner_first_name, practice_run_id")
        .eq("id", session.client_id)
        .maybeSingle<{ first_name: string; partner_first_name: string | null; practice_run_id: string | null }>(),
    ]);

    // Practice Run: keep the in-app thread, never email the venue about sample messages.
    if (client?.practice_run_id) return;

    if (!venue?.email) return;

    const { data: pref } = await supabase
      .from("venue_notification_preferences")
      .select("pref_message_received")
      .eq("venue_id", session.venue_id)
      .maybeSingle<{ pref_message_received: boolean }>();
    if (pref && pref.pref_message_received === false) return;

    const coupleName = [client?.first_name, client?.partner_first_name]
      .filter(Boolean).join(" & ") || "Your Couple";

    const baseUrl = publicAppOrigin();
    await sendMessageEmail({
      to: venue.email,
      senderName: coupleName,
      bodyPreview: preview.slice(0, 200),
      ctaUrl: `${baseUrl}/messaging`,
      ctaLabel: "Reply in Hello to Cheers",
      venueId: session.venue_id,
    });
  } catch (err) {
    console.error("[messages] notifyVenue failed:", err);
  }
}
