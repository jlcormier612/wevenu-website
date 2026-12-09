import { NextResponse } from "next/server";
import {
  addSelectedConversationParticipant,
  startSelectedConversationWithFirstMessage,
} from "@/lib/conversations/service";
import { isOutboundChannel } from "@/lib/conversations/channels";

export async function POST(request: Request) {
  const body = (await request.json()) as {
    relationshipId?: string;
    title?: string | null;
    participants?: Array<{ participantType: "lead_or_client" | "contact"; participantId: string }>;
    body?: string;
    channel?: string;
    emailSubject?: string;
    // Add-participant mode
    conversationId?: string;
    participantType?: "lead_or_client" | "contact" | "venue_staff";
    participantId?: string;
    historyAccess?: "start_fresh" | "shared_history";
  };

  if (body.conversationId && body.participantType && body.participantId) {
    const result = await addSelectedConversationParticipant({
      conversationId: body.conversationId,
      participantType: body.participantType,
      participantId: body.participantId,
      historyAccess: body.historyAccess ?? "start_fresh",
    });
    if (!result.ok) {
      return NextResponse.json({ ok: false, message: result.message }, { status: 403 });
    }
    return NextResponse.json({ ok: true });
  }

  if (!body.relationshipId || !body.participants?.length) {
    return NextResponse.json(
      { ok: false, message: "Select at least one recipient." },
      { status: 400 },
    );
  }
  if (!body.body?.trim()) {
    return NextResponse.json(
      { ok: false, message: "Write a message before sending." },
      { status: 400 },
    );
  }
  const channel = (body.channel ?? "portal").trim();
  if (!isOutboundChannel(channel)) {
    return NextResponse.json(
      { ok: false, message: "Choose Portal, Email, or Text." },
      { status: 400 },
    );
  }
  if (channel === "email" && !body.emailSubject?.trim()) {
    return NextResponse.json(
      { ok: false, message: "An email needs a subject line." },
      { status: 400 },
    );
  }

  const result = await startSelectedConversationWithFirstMessage({
    relationshipId: body.relationshipId,
    title: body.title,
    participants: body.participants,
    body: body.body,
    channel,
    emailSubject: body.emailSubject,
  });
  if (!result.ok) {
    const status = result.message === "Not authorized." ? 403 : 400;
    return NextResponse.json({ ok: false, message: result.message }, { status });
  }
  return NextResponse.json({ ok: true, conversationId: result.conversationId });
}
