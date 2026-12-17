import { NextResponse } from "next/server";
import {
  ensureSharedRelationshipConversation,
  listRelationshipConversations,
} from "@/lib/conversations/service";
import { ensurePartnerContactOption } from "@/lib/conversations/partner-participant-options";
import { SELECTABLE_PARTICIPANT_CONTACT_STATUSES } from "@/lib/conversations/participant-contact-eligibility";
import { getCommunicationMode } from "@/lib/communication/mode";
import { isEmailConfigured } from "@/lib/email/send";
import { isSmsConfigured } from "@/lib/sms/send";
import { createClient } from "@/integrations/supabase/server";
import { getCurrentVenue } from "@/lib/venue/service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ relationshipId: string }> },
) {
  const { relationshipId } = await context.params;
  if (!relationshipId) {
    return NextResponse.json({ ok: false, message: "Missing relationship." }, { status: 400 });
  }

  const conversations = await listRelationshipConversations(relationshipId);
  const venue = await getCurrentVenue();
  const participantOptions: Array<{
    participantType: "lead_or_client" | "contact";
    participantId: string;
    label: string;
    hasEmail: boolean;
  }> = [];
  let hasPhone = false;

  if (venue) {
    const supabase = await createClient();
    const [{ data: clients }, { data: leads }] = await Promise.all([
      supabase
        .from("clients")
        .select("id, first_name, last_name, email, phone, partner_first_name, partner_last_name, partner_email")
        .eq("relationship_id", relationshipId)
        .eq("venue_id", venue.id),
      supabase
        .from("leads")
        .select("id, first_name, last_name, email, phone, partner_first_name, partner_last_name, partner_email")
        .eq("relationship_id", relationshipId)
        .eq("venue_id", venue.id),
    ]);

    for (const c of (clients ?? []) as Array<{
      id: string;
      first_name: string | null;
      last_name: string | null;
      email: string | null;
      phone: string | null;
      partner_first_name: string | null;
      partner_last_name: string | null;
      partner_email: string | null;
    }>) {
      if (c.phone?.trim()) hasPhone = true;
      const name = [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || "Client";
      participantOptions.push({
        participantType: "lead_or_client",
        participantId: c.id,
        label: name,
        hasEmail: Boolean(c.email?.includes("@")),
      });
      const { data: contacts } = await supabase
        .from("client_contacts")
        .select("id, first_name, last_name, email, relationship, status")
        .eq("client_id", c.id)
        .in("status", [...SELECTABLE_PARTICIPANT_CONTACT_STATUSES]);
      for (const ct of (contacts ?? []) as Array<{
        id: string;
        first_name: string | null;
        last_name: string | null;
        email: string | null;
        relationship: string | null;
      }>) {
        const label =
          [ct.first_name, ct.last_name].filter(Boolean).join(" ")
          || ct.email
          || ct.relationship
          || "Contact";
        participantOptions.push({
          participantType: "contact",
          participantId: ct.id,
          label,
          hasEmail: Boolean(ct.email?.includes("@")),
        });
      }

      const partner = await ensurePartnerContactOption(supabase, {
        id: c.id,
        venueId: venue.id,
        partnerFirstName: c.partner_first_name,
        partnerLastName: c.partner_last_name,
        partnerEmail: c.partner_email,
      });
      if (partner && !participantOptions.some((p) => p.participantId === partner.participantId)) {
        participantOptions.push({
          ...partner,
          hasEmail: Boolean(c.partner_email?.includes("@")),
        });
      }
    }

    const clientEmails = new Set(
      ((clients ?? []) as Array<{ email: string | null }>)
        .map((c) => c.email?.toLowerCase())
        .filter(Boolean),
    );
    for (const l of (leads ?? []) as Array<{
      id: string;
      first_name: string | null;
      last_name: string | null;
      email: string | null;
      phone: string | null;
      partner_first_name: string | null;
      partner_last_name: string | null;
      partner_email: string | null;
    }>) {
      if (l.phone?.trim()) hasPhone = true;
      if (l.email && clientEmails.has(l.email.toLowerCase())) continue;
      if (participantOptions.some((p) => p.participantId === l.id)) continue;
      const name = [l.first_name, l.last_name].filter(Boolean).join(" ") || l.email || "Lead";
      participantOptions.push({
        participantType: "lead_or_client",
        participantId: l.id,
        label: name,
        hasEmail: Boolean(l.email?.includes("@")),
      });
    }

    // Lead-stage couples still need partner selection when a client row exists
    // on the same relationship (partner_* often lives on the lead before booking).
    if ((clients ?? []).length > 0) {
      for (const l of (leads ?? []) as Array<{
        partner_first_name: string | null;
        partner_last_name: string | null;
        partner_email: string | null;
      }>) {
        const anchor = (clients as Array<{ id: string }>)[0]!;
        const partner = await ensurePartnerContactOption(supabase, {
          id: anchor.id,
          venueId: venue.id,
          partnerFirstName: l.partner_first_name,
          partnerLastName: l.partner_last_name,
          partnerEmail: l.partner_email,
        });
        if (partner && !participantOptions.some((p) => p.participantId === partner.participantId)) {
          participantOptions.push({
            ...partner,
            hasEmail: Boolean(l.partner_email?.includes("@")),
          });
        }
      }
    }
  }

  const sendingDisabled = getCommunicationMode() === "disabled";
  const smsConfigured = venue ? await isSmsConfigured(venue.id) : false;
  const channelReadiness = {
    emailConfigured: isEmailConfigured(),
    smsProvisioned: !sendingDisabled && smsConfigured,
    sendingDisabled,
    hasPhone,
  };

  return NextResponse.json({ ok: true, conversations, participantOptions, channelReadiness });
}

/** Start the everyday Couple (shared) thread without sending a message yet. */
export async function POST(
  _request: Request,
  context: { params: Promise<{ relationshipId: string }> },
) {
  const { relationshipId } = await context.params;
  if (!relationshipId) {
    return NextResponse.json({ ok: false, message: "Missing relationship." }, { status: 400 });
  }

  const result = await ensureSharedRelationshipConversation(relationshipId);
  if (!result.ok) {
    const status = result.message === "Not authorized." ? 403 : 400;
    return NextResponse.json({ ok: false, message: result.message }, { status });
  }
  return NextResponse.json({ ok: true, conversation: result.conversation });
}
