import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  PUBLIC_CONVERSATION_ATTACHMENT_BUCKET,
  PRIVATE_CONVERSATION_ATTACHMENT_BUCKET,
  buildConversationAttachmentStoragePath,
  conversationUsesPrivateAttachments,
  toPrivateAttachmentRef,
} from "@/lib/conversations/private-attachment-storage";

const MAX_SIZE = 20 * 1024 * 1024;

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function POST(request: Request) {
  try {
    const form  = await request.formData();
    const token = form.get("token")?.toString();
    const conversationId = form.get("conversationId")?.toString() || null;
    const file  = form.get("file") as File | null;

    if (!token || !file) return NextResponse.json({ ok: false, error: "Missing token or file." }, { status: 400 });
    if (file.size > MAX_SIZE) return NextResponse.json({ ok: false, error: "File exceeds 20 MB limit." }, { status: 400 });

    const supabase = serviceClient();

    const { data: session } = await supabase
      .from("client_portal_sessions")
      .select("venue_id, client_id, contact_id")
      .eq("access_token", token)
      .maybeSingle<{ venue_id: string; client_id: string | null; contact_id: string | null }>();

    if (!session) return NextResponse.json({ ok: false, error: "Invalid token." }, { status: 401 });

    let resolvedConversationId = conversationId;
    let audienceMode: string | null = null;

    if (resolvedConversationId) {
      const { data: allowed, error: aclErr } = await supabase.rpc(
        "portal_session_may_access_conversation",
        { p_token: token, p_conversation_id: resolvedConversationId },
      );
      if (aclErr || allowed !== true) {
        return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
      }
      const { data: convo } = await supabase
        .from("conversations")
        .select("id, audience_mode, venue_id")
        .eq("id", resolvedConversationId)
        .maybeSingle<{ id: string; audience_mode: string | null; venue_id: string }>();
      if (!convo || convo.venue_id !== session.venue_id) {
        return NextResponse.json({ ok: false, error: "Invalid conversation." }, { status: 400 });
      }
      audienceMode = convo.audience_mode;
    } else {
      // Legacy: resolve shared venue_couple thread only (never selected).
      let relationshipId: string | null = null;
      if (session.client_id) {
        const { data: client } = await supabase
          .from("clients")
          .select("relationship_id")
          .eq("id", session.client_id)
          .maybeSingle<{ relationship_id: string | null }>();
        relationshipId = client?.relationship_id ?? null;
      }
      if (relationshipId) {
        const { data: conversation } = await supabase
          .from("conversations")
          .select("id, audience_mode")
          .eq("relationship_id", relationshipId)
          .eq("conversation_kind", "venue_couple")
          .eq("audience_mode", "relationship_shared")
          .maybeSingle<{ id: string; audience_mode: string | null }>();
        resolvedConversationId = conversation?.id ?? session.client_id ?? session.contact_id;
        audienceMode = conversation?.audience_mode ?? "relationship_shared";
      } else {
        resolvedConversationId = session.client_id ?? session.contact_id;
        audienceMode = "relationship_shared";
      }
    }

    const conversationSegment = resolvedConversationId ?? session.client_id ?? "portal";
    const path = buildConversationAttachmentStoragePath({
      venueId: session.venue_id,
      conversationId: conversationSegment,
      fileName: file.name,
    });

    const usePrivate = conversationUsesPrivateAttachments(audienceMode);
    const bucket = usePrivate
      ? PRIVATE_CONVERSATION_ATTACHMENT_BUCKET
      : PUBLIC_CONVERSATION_ATTACHMENT_BUCKET;

    const { error: uploadErr } = await supabase.storage
      .from(bucket)
      .upload(path, file, { upsert: false, contentType: file.type });

    if (uploadErr) {
      console.error("[portal/messages/upload]", uploadErr.message);
      return NextResponse.json({ ok: false, error: "Upload failed." }, { status: 500 });
    }

    const url = usePrivate
      ? toPrivateAttachmentRef(path)
      : supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;

    return NextResponse.json({
      ok:        true,
      url,
      path,
      file_name: file.name,
      file_size: file.size,
      mime_type: file.type,
      private: usePrivate,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
