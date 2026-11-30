/**
 * GET /api/conversations/attachments/[id]/file
 *
 * Venue-authorized download/preview for conversation attachments.
 * Private selected-thread objects redirect to a short-lived signed URL.
 * Public couple-messages URLs redirect only after staff conversation ACL.
 */
import { NextResponse } from "next/server";

import { createAdminClient } from "@/integrations/supabase/admin";
import {
  loadConversationAttachmentAccessRow,
  resolveAuthorizedAttachmentRedirectUrl,
} from "@/lib/conversations/attachment-access";
import { assertStaffMayViewConversation } from "@/lib/conversations/staff-conversation-access-load";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!id) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const admin = createAdminClient();
  const row = await loadConversationAttachmentAccessRow(admin, id);
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const gate = await assertStaffMayViewConversation(row.conversationId);
  if (!gate.ok) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const url = await resolveAuthorizedAttachmentRedirectUrl(row);
  if (!url) return NextResponse.json({ error: "unavailable" }, { status: 404 });

  return NextResponse.redirect(url, { status: 302 });
}
