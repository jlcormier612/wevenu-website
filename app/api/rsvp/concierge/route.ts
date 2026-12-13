/**
 * POST /api/rsvp/concierge
 *
 * Guest asks Luv a question about the wedding — parking, directions,
 * dress code, what to expect. Grounded strictly in the couple's own
 * published website content plus the venue's operational info; never
 * invents an answer it can't source. Guest-token authenticated
 * (rsvp_token), not the couple's portal token.
 *
 * Body:     { rsvpToken: string; question: string }
 * Response: { answer: string } | { error: string }
 */

import { NextResponse } from "next/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import { createClient } from "@/integrations/supabase/server";
import { isOpenAiConfigured, openAiChatCompletion } from "@/lib/ai/openai";
import { isLuvMasterEnabledForVenueId } from "@/lib/luv/settings";
import {
  projectGuideForAudience,
  type VenueGuideRaw,
} from "@/lib/venue-guide/audience";

type ConciergeContext = {
  couple?: { firstName?: string; partnerFirstName?: string };
  event?: { name?: string; eventDate?: string; eventType?: string };
  venue?: { name?: string };
  websiteContent?: {
    dressCode?: { formality?: string; description?: string; colorNote?: string } | null;
    faq?: { question: string; answer: string }[] | null;
    travel?: { message?: string; hotels?: { name: string; url?: string; code?: string; notes?: string }[]; transportation?: { notes?: string } } | null;
    thingsToDo?: { title?: string; intro?: string; items?: { name: string; description?: string; address?: string }[] } | null;
  };
  venueInfo?: VenueGuideRaw | null;
  /** Published tips marked for guests|both — filled by the route, not the RPC. */
  guestTips?: { title: string; body: string }[];
  error?: string;
};

function hasContent(v: string | null | undefined): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

function buildContext(ctx: ConciergeContext): string {
  const coupleName = [ctx.couple?.firstName, ctx.couple?.partnerFirstName].filter(Boolean).join(" & ") || "the couple";
  const venueName = ctx.venue?.name ?? "the venue";
  const parts: string[] = [];

  parts.push(
    `You are Luv 💗, a warm hospitality concierge helping a wedding guest of ${coupleName}, at ${venueName}.`,
    `You are not a chatbot or a search engine — you're a concierge at a front desk, giving a short, warm, useful answer and stopping. Never ramble, never over-explain.`,
    ``,
    `IMPORTANT — RESPONSE FORMAT: Respond with a single valid JSON object, no markdown fences, no text outside the JSON:`,
    `{ "answer": "Your warm, concise answer. One short paragraph. No markdown." }`,
    ``,
    `RULES:`,
    `- Only answer from the information provided below. If something isn't covered, say so honestly and suggest they ask the couple or venue directly — never guess or invent details (dress code, timing, addresses).`,
    `- Never reveal any other guest's information — you don't have access to any, and none is provided to you.`,
    `- Never report on this guest's own RSVP status, meal choice, or activity — you're not a status dashboard.`,
    `- Keep the tone like a host who's genuinely glad they're coming, never like a customer-service bot.`,
    `- Never reference vendor-only setup, load-in, or dock details.`,
    ``,
    `--- WHAT YOU KNOW ---`,
  );

  if (ctx.event?.eventDate) {
    const date = new Date(ctx.event.eventDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    parts.push(`The wedding is on ${date}${ctx.event.name ? ` (${ctx.event.name})` : ""}.`);
  }

  const dc = ctx.websiteContent?.dressCode;
  if (dc && (hasContent(dc.formality) || hasContent(dc.description) || hasContent(dc.colorNote))) {
    parts.push(`Dress Code (from the couple's own website):`);
    if (hasContent(dc.formality))    parts.push(`Formality: ${dc.formality}`);
    if (hasContent(dc.description))  parts.push(dc.description!);
    if (hasContent(dc.colorNote))    parts.push(`Color note: ${dc.colorNote}`);
  }

  if (ctx.websiteContent?.faq?.length) {
    parts.push(`FAQ (from the couple's own website):`);
    for (const f of ctx.websiteContent.faq) parts.push(`Q: ${f.question}\nA: ${f.answer}`);
  }

  const travel = ctx.websiteContent?.travel;
  if (travel && (hasContent(travel.message) || travel.hotels?.length || hasContent(travel.transportation?.notes))) {
    parts.push(`Travel & Hotels (from the couple's own website):`);
    if (hasContent(travel.message)) parts.push(travel.message!);
    if (travel.hotels?.length) {
      for (const h of travel.hotels) parts.push(`- ${h.name}${h.code ? ` (booking code: ${h.code})` : ""}${h.notes ? ` — ${h.notes}` : ""}`);
    }
    if (hasContent(travel.transportation?.notes)) parts.push(travel.transportation!.notes!);
  }

  const ttd = ctx.websiteContent?.thingsToDo;
  if (ttd?.items?.length) {
    parts.push(`Things To Do (from the couple's own website):`);
    for (const it of ttd.items) parts.push(`- ${it.name}${it.description ? `: ${it.description}` : ""}`);
  }

  // Operational guide: client-facing projection (never vendor overrides) so
  // parking/hotels keep working. Guest-opt-in tips appended separately.
  const vi = projectGuideForAudience(ctx.venueInfo ?? null, "clients");
  if (vi) {
    if (hasContent(vi.policies)) parts.push(`Venue Policies:\n${vi.policies}`);
    if (hasContent(vi.parkingInfo) || hasContent(vi.transportation)) {
      parts.push(`Parking & Transportation:`);
      if (hasContent(vi.parkingInfo))    parts.push(vi.parkingInfo!);
      if (hasContent(vi.transportation)) parts.push(vi.transportation!);
    }
    if (hasContent(vi.ceremonyInstructions)) parts.push(`Ceremony & Arrival:\n${vi.ceremonyInstructions}`);
    if (hasContent(vi.rainPlan))             parts.push(`Weather & Rain Plan:\n${vi.rainPlan}`);
    if (hasContent(vi.nearbyAccommodations) || vi.hotelBlocks?.length) {
      parts.push(`Accommodations:`);
      if (hasContent(vi.nearbyAccommodations)) parts.push(vi.nearbyAccommodations!);
      if (vi.hotelBlocks?.length) {
        for (const h of vi.hotelBlocks as { name: string; url?: string; code?: string; notes?: string }[]) {
          parts.push(`- ${h.name}${h.code ? ` (booking code: ${h.code})` : ""}${h.url ? ` — ${h.url}` : ""}`);
        }
      }
    }
    if (vi.faqs?.length) {
      parts.push(`Venue FAQs:`);
      for (const f of vi.faqs) parts.push(`Q: ${f.question}\nA: ${f.answer}`);
    }
    if (vi.importantContacts?.length) {
      parts.push(`Important Contacts:`);
      for (const c of vi.importantContacts as { name: string; role: string; phone?: string; email?: string }[]) {
        parts.push(`- ${c.name} (${c.role})${c.phone ? ` — ${c.phone}` : ""}`);
      }
    }
  }

  if (ctx.guestTips?.length) {
    parts.push(`Tips from the venue (for guests):`);
    for (const tip of ctx.guestTips) {
      parts.push(`${tip.title}:\n${tip.body}`);
    }
  }

  return parts.join("\n\n");
}

function parseConciergeJson(raw: string): string {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    const parsed = JSON.parse(cleaned) as { answer?: unknown };
    return typeof parsed.answer === "string" && parsed.answer.trim() ? parsed.answer.trim() : raw.trim();
  } catch {
    return raw.trim();
  }
}

export async function POST(request: Request) {
  let body: { rsvpToken?: string; question?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const { rsvpToken, question } = body;
  if (!rsvpToken || !question?.trim()) {
    return NextResponse.json({ error: "missing_token_or_question" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_guest_concierge_context", { p_rsvp_token: rsvpToken });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const ctx = data as ConciergeContext | null;
  if (!ctx || ctx.error) {
    return NextResponse.json({ error: "invalid_token" }, { status: 401 });
  }

  // Venue identity from the validated guest token — never client-supplied.
  let venueId: string | null = null;
  try {
    const admin = createAdminClient();
    const { data: guest, error: guestErr } = await admin
      .from("couple_guests")
      .select("venue_id")
      .eq("rsvp_token", rsvpToken)
      .maybeSingle<{ venue_id: string }>();
    if (guestErr || !guest?.venue_id) {
      return NextResponse.json({ error: "invalid_token" }, { status: 401 });
    }
    venueId = guest.venue_id;
  } catch {
    return NextResponse.json(
      { answer: "Luv isn't available right now — please reach out to the couple directly." },
    );
  }

  if (!(await isLuvMasterEnabledForVenueId(venueId))) {
    return NextResponse.json(
      { answer: "Luv isn't available right now — please reach out to the couple directly." },
    );
  }

  // Token validated first so an invalid guest token is always rejected,
  // regardless of whether OpenAI is configured in this environment.
  if (!isOpenAiConfigured()) {
    return NextResponse.json({ answer: "This isn't set up yet — please reach out to the couple directly." });
  }

  const { data: tipRows } = await supabase.rpc("get_planning_tips_for_guest", {
    p_rsvp_token: rsvpToken,
  });
  if (Array.isArray(tipRows)) {
    ctx.guestTips = tipRows
      .filter((row): row is { title?: string; body?: string } => !!row && typeof row === "object")
      .map((row) => ({
        title: typeof row.title === "string" ? row.title : "",
        body: typeof row.body === "string" ? row.body : "",
      }))
      .filter((t) => t.title.trim());
  }

  const systemPrompt = buildContext(ctx);

  try {
    const raw = await openAiChatCompletion({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `Question from a wedding guest: "${question.trim()}"` },
      ],
      maxCompletionTokens: 400,
    });
    return NextResponse.json({ answer: parseConciergeJson(raw) });
  } catch (err) {
    console.error("rsvp concierge error:", err);
    const message = err instanceof Error ? err.message : "";
    if (message.startsWith("OpenAI API error")) {
      return NextResponse.json({ answer: "I had trouble with that one — feel free to reach out to the couple directly." });
    }
    return NextResponse.json({ answer: "Something went wrong — please try again." });
  }
}
