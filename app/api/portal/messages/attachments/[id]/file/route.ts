/**
 * GET /api/portal/messages/attachments/[id]/file?token=…
 *
 * Portal-authorized download/preview. Membership is checked before minting a
 * short-lived signed URL for private selected-thread attachments.
 */
import { NextResponse } from "next/server";

import {
  assertPortalTokenMayAccessAttachment,
  resolveAuthorizedAttachmentRedirectUrl,
} from "@/lib/conversations/attachment-access";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!id || !token) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const row = await assertPortalTokenMayAccessAttachment(token, id);
  if (!row) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const url = await resolveAuthorizedAttachmentRedirectUrl(row);
  if (!url) return NextResponse.json({ error: "unavailable" }, { status: 404 });

  return NextResponse.redirect(url, { status: 302 });
}
