/**
 * POST /api/conversations/upload
 *
 * File upload for Conversation attachments — venue side.
 * Shared threads → public couple-messages (legacy delivery).
 * Selected/private threads → private conversation-private-attachments bucket.
 */
import { NextResponse } from "next/server";
import { createClient as createAuthClient } from "@/integrations/supabase/server";
import { createClient } from "@supabase/supabase-js";
import {
  CONVERSATION_ATTACH_MIME_TYPES,
  CONVERSATION_STORAGE_MAX_BYTES,
} from "@/lib/conversations/attachment-constraints";
import {
  PUBLIC_CONVERSATION_ATTACHMENT_BUCKET,
  PRIVATE_CONVERSATION_ATTACHMENT_BUCKET,
  buildConversationAttachmentStoragePath,
  conversationUsesPrivateAttachments,
  toPrivateAttachmentRef,
} from "@/lib/conversations/private-attachment-storage";
import { assertStaffMaySendInConversation } from "@/lib/conversations/staff-conversation-access-load";

const MAX_SIZE = CONVERSATION_STORAGE_MAX_BYTES;

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get("file") as File | null;
    const conversationId = form.get("conversationId")?.toString();

    if (!file) return NextResponse.json({ ok: false, error: "No file." }, { status: 400 });
    if (file.size > MAX_SIZE) {
      return NextResponse.json({ ok: false, error: "File exceeds 20 MB limit." }, { status: 400 });
    }
    const mime = (file.type || "").toLowerCase();
    if (!(CONVERSATION_ATTACH_MIME_TYPES as readonly string[]).includes(mime)) {
      return NextResponse.json({
        ok: false,
        error: "That file type isn’t allowed for conversation attachments.",
      }, { status: 400 });
    }

    if (!conversationId) {
      return NextResponse.json({ ok: false, error: "Invalid conversation." }, { status: 400 });
    }

    const sendGate = await assertStaffMaySendInConversation(conversationId);
    if (!sendGate.ok) {
      return NextResponse.json({ ok: false, error: sendGate.message }, { status: 403 });
    }

    const auth = await createAuthClient();
    const { data: conversation } = await auth
      .from("conversations")
      .select("id, venue_id, audience_mode")
      .eq("id", conversationId)
      .maybeSingle<{ id: string; venue_id: string; audience_mode: string | null }>();

    if (!conversation) return NextResponse.json({ ok: false, error: "Invalid conversation." }, { status: 400 });

    const path = buildConversationAttachmentStoragePath({
      venueId: conversation.venue_id,
      conversationId: conversation.id,
      fileName: file.name,
    });
    const usePrivate = conversationUsesPrivateAttachments(conversation.audience_mode);
    const bucket = usePrivate
      ? PRIVATE_CONVERSATION_ATTACHMENT_BUCKET
      : PUBLIC_CONVERSATION_ATTACHMENT_BUCKET;

    const supabase = serviceClient();
    const { error: uploadErr } = await supabase.storage
      .from(bucket)
      .upload(path, file, { upsert: false, contentType: mime || file.type });

    if (uploadErr) {
      console.error("[conversations/upload]", uploadErr.message);
      return NextResponse.json({ ok: false, error: "Upload failed." }, { status: 500 });
    }

    const url = usePrivate
      ? toPrivateAttachmentRef(path)
      : supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;

    return NextResponse.json({
      ok: true,
      url,
      file_name: file.name,
      file_size: file.size,
      mime_type: mime || file.type,
      private: usePrivate,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
