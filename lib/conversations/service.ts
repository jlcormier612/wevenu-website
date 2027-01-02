/**
 * Conversation application service — Program 2, Phase 2A.
 * Components and server actions call here — never the repository directly.
 * Server-only.
 *
 * Venue resolution happens inside the underlying RPCs
 * (current_user_venue_id()), so unlike lib/leads/service.ts there's no
 * venueId to thread through here.
 */
import { createClient, createVendorClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import * as repo from "@/lib/conversations/repository";
import {
  notifyCoupleOfVendorPortalMessage,
  notifyCoupleOfVenuePortalMessage,
  notifyVendorOfCouplePortalMessage,
  notifyVendorOfVenuePortalMessage,
  notifyVenueOfVendorPortalMessage,
} from "@/lib/conversations/notify";
import { dismissOrphanMessageNotificationsForConversation } from "@/lib/vendor-notifications/reconcile-message-notifications";
import { getVendorEvents } from "@/lib/vendor-events/service";
import type {
  ConversationComposeContext,
  ConversationDetail,
  ConversationSendPreview,
  ConversationSummary,
  PortalConversationResult,
  PortalCoupleVendorConversationResult,
  PortalCoupleVendorConversationSummary,
  SendMessageResult,
  VendorConversationResult,
  VendorConversationSummary,
  VendorRollupConversation,
} from "@/lib/conversations/types";
import { isOutboundChannel, isSendableChannel } from "@/lib/conversations/channels";
import { resolveSelectedFirstMessageRetry } from "@/lib/conversations/new-conversation-first-message";
import { acceptOutboundEmail, acceptOutboundSms } from "@/lib/conversations/delivery-result";
import { getCommunicationMode } from "@/lib/communication/mode";
import { isTextingConversationKind, TEXTING_KIND_BLOCKED_MESSAGE } from "@/lib/conversations/texting";
import { sendSms, isSmsConfigured } from "@/lib/sms/send";
import { formatPhoneDisplay, toE164 } from "@/lib/sms/phone";
import { isEmailConfigured, sendEmail } from "@/lib/email/send";
import { wrapConversationMessageHtml } from "@/lib/email/conversation-brand";
import { appendEmailSignatureText, emailBrandFromVenue } from "@/lib/email/venue-brand";
import { extractTokens, mergeContent, resolveForCustomerSend, assertCustomerSafeMergedContent, buildMergeData } from "@/lib/message-templates/merge";
import { getMergeContextForRelationship } from "@/lib/scheduled-messages/repository";
import { getCurrentStaffMember } from "@/lib/team/service";
import { formatCoordinatorDisplayName } from "@/lib/scheduled-messages/coordinator-display";
import { getCurrentVenue } from "@/lib/venue/service";
import { TEXTING_SETUP_PATH } from "@/lib/texting-registration/types";

export async function getConversationInbox(): Promise<{ conversations: ConversationSummary[]; totalUnread: number }> {
  if (!isSupabaseConfigured) return { conversations: [], totalUnread: 0 };
  const supabase = await createClient();
  return repo.getConversationInbox(supabase);
}

export async function getConversationInboxPage(
  query: repo.InboxPageQuery = {},
): Promise<repo.InboxPageResult> {
  if (!isSupabaseConfigured) {
    return { conversations: [], totalUnread: 0, totalNeedsResponse: 0, hasMore: false, nextCursor: null };
  }
  const supabase = await createClient();
  return repo.getConversationInboxPage(supabase, query);
}

/** Searchable specific-event lookup for Inbox (secondary to type/date filters). */
export async function searchInboxFilterEvents(query: string): Promise<Array<{
  id: string;
  name: string;
  eventDate: string | null;
  status: string;
}>> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const q = query.trim();
  if (q.length < 2) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("events")
    .select("id, name, event_date, status")
    .eq("venue_id", venue.id)
    .ilike("name", `%${q}%`)
    .order("event_date", { ascending: true })
    .limit(20);
  if (error) return [];
  return ((data ?? []) as Array<{ id: string; name: string; event_date: string | null; status: string }>).map((e) => ({
    id: e.id,
    name: e.name,
    eventDate: e.event_date,
    status: e.status,
  }));
}

/** Prefer searchInboxFilterEvents for the specific-event lookup. */
export async function listInboxFilterEvents(): Promise<Array<{
  id: string;
  name: string;
  eventDate: string | null;
  status: string;
}>> {
  return [];
}

/**
 * Venue-scoped lead/client people search for Inbox (partial name/email/phone).
 * Does not create conversations. Returns existing shared thread ids when present.
 */
export async function searchInboxPeople(query: string): Promise<
  import("@/lib/conversations/inbox-people-search").InboxPersonResult[]
> {
  if (!isSupabaseConfigured) return [];
  const {
    mergeInboxPeopleResults,
    normalizeInboxPeopleQuery,
    personDisplayName,
    shouldRunInboxPeopleSearch,
  } = await import("@/lib/conversations/inbox-people-search");
  if (!shouldRunInboxPeopleSearch(query)) return [];

  const venue = await getCurrentVenue();
  if (!venue) return [];
  const gate = await (await import("@/lib/authorization/membership")).requireCapability(
    "messaging.view",
  );
  if (!gate.ok) return [];

  const q = normalizeInboxPeopleQuery(query);
  const term = `%${q.replace(/[%_,]/g, "")}%`;
  if (term === "%%") return [];
  const digits = q.replace(/\D/g, "");
  const supabase = await createClient();

  const leadOr = [
    `first_name.ilike.${term}`,
    `last_name.ilike.${term}`,
    `email.ilike.${term}`,
    `partner_first_name.ilike.${term}`,
    `partner_last_name.ilike.${term}`,
    `partner_email.ilike.${term}`,
  ];
  if (digits.length >= 3) leadOr.push(`phone.ilike.%${digits}%`);

  const clientOr = [
    `first_name.ilike.${term}`,
    `last_name.ilike.${term}`,
    `email.ilike.${term}`,
    `partner_first_name.ilike.${term}`,
    `partner_last_name.ilike.${term}`,
    `partner_email.ilike.${term}`,
  ];
  if (digits.length >= 3) clientOr.push(`phone.ilike.%${digits}%`);

  type PersonRow = {
    id: string;
    relationship_id: string | null;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    phone: string | null;
    partner_first_name: string | null;
    partner_last_name: string | null;
    partner_email: string | null;
  };

  // Quieter Inbox discovery: skip archived relationships and inactive leads
  // (Lost / Cancelled). Matches CRM list defaults — not a hard permission gate.
  const { data: archivedRels } = await supabase
    .from("venue_customer_relationships")
    .select("id")
    .eq("venue_id", venue.id)
    .not("archived_at", "is", null);
  const archivedIds = ((archivedRels ?? []) as Array<{ id: string }>).map((r) => r.id);
  const archivedIn = archivedIds.length > 0 ? `(${archivedIds.join(",")})` : null;

  const leadBase = supabase
    .from("leads")
    .select(
      "id, relationship_id, first_name, last_name, email, phone, partner_first_name, partner_last_name, partner_email",
    )
    .eq("venue_id", venue.id)
    .is("merged_into_lead_id", null)
    .not("relationship_id", "is", null)
    .not("sales_stage", "in", "(lost,cancelled)")
    .or(leadOr.join(","));
  const clientBase = supabase
    .from("clients")
    .select(
      "id, relationship_id, first_name, last_name, email, phone, partner_first_name, partner_last_name, partner_email",
    )
    .eq("venue_id", venue.id)
    .not("relationship_id", "is", null)
    .or(clientOr.join(","));

  const [{ data: leadRows }, { data: clientRows }] = await Promise.all([
    archivedIn
      ? leadBase.not("relationship_id", "in", archivedIn).order("updated_at", { ascending: false }).limit(20).returns<PersonRow[]>()
      : leadBase.order("updated_at", { ascending: false }).limit(20).returns<PersonRow[]>(),
    archivedIn
      ? clientBase.not("relationship_id", "in", archivedIn).order("updated_at", { ascending: false }).limit(20).returns<PersonRow[]>()
      : clientBase.order("updated_at", { ascending: false }).limit(20).returns<PersonRow[]>(),
  ]);

  const leads = ((leadRows ?? []) as PersonRow[])
    .filter((r) => r.relationship_id)
    .map((r) => ({
      kind: "lead" as const,
      id: r.id,
      relationshipId: r.relationship_id!,
      displayName: personDisplayName({
        firstName: r.first_name,
        lastName: r.last_name,
        partnerFirstName: r.partner_first_name,
        partnerLastName: r.partner_last_name,
        email: r.email,
        fallback: "Lead",
      }),
      email: r.email,
      phone: r.phone,
      conversationId: null as string | null,
    }));

  const clients = ((clientRows ?? []) as PersonRow[])
    .filter((r) => r.relationship_id)
    .map((r) => ({
      kind: "client" as const,
      id: r.id,
      relationshipId: r.relationship_id!,
      displayName: personDisplayName({
        firstName: r.first_name,
        lastName: r.last_name,
        partnerFirstName: r.partner_first_name,
        partnerLastName: r.partner_last_name,
        email: r.email,
        fallback: "Client",
      }),
      email: r.email,
      phone: r.phone,
      conversationId: null as string | null,
    }));

  const merged = mergeInboxPeopleResults(leads, clients).slice(0, 25);
  if (merged.length === 0) return [];

  const relationshipIds = [...new Set(merged.map((p) => p.relationshipId))];
  const { AUDIENCE_RELATIONSHIP_SHARED } = await import("@/lib/conversations/audience");
  const { VENUE_COUPLE_CONVERSATION_KIND } = await import(
    "@/lib/conversations/venue-couple-conversation"
  );
  const { data: convRows } = await supabase
    .from("conversations")
    .select("id, relationship_id")
    .eq("venue_id", venue.id)
    .eq("conversation_kind", VENUE_COUPLE_CONVERSATION_KIND)
    .eq("audience_mode", AUDIENCE_RELATIONSHIP_SHARED)
    .in("relationship_id", relationshipIds);

  const conversationByRelationship = new Map<string, string>();
  for (const row of (convRows ?? []) as Array<{ id: string; relationship_id: string }>) {
    if (!conversationByRelationship.has(row.relationship_id)) {
      conversationByRelationship.set(row.relationship_id, row.id);
    }
  }

  return merged.map((p) => ({
    ...p,
    conversationId: conversationByRelationship.get(p.relationshipId) ?? null,
  }));
}

export async function getInboxFilterEventLabel(eventId: string): Promise<string | null> {
  if (!isSupabaseConfigured || !eventId) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("events")
    .select("name, event_date")
    .eq("venue_id", venue.id)
    .eq("id", eventId)
    .maybeSingle<{ name: string; event_date: string | null }>();
  if (!data) return null;
  const date = data.event_date
    ? new Date(`${data.event_date}T12:00:00`).toLocaleDateString("en-US", {
        month: "short", day: "numeric", year: "numeric",
      })
    : null;
  return date ? `${data.name} · ${date}` : data.name;
}

export async function getConversation(conversationId: string): Promise<ConversationDetail | null> {
  if (!isSupabaseConfigured) return null;
  const { assertStaffMayViewConversation } = await import(
    "@/lib/conversations/staff-conversation-access-load"
  );
  const gate = await assertStaffMayViewConversation(conversationId);
  if (!gate.ok) return null;
  const supabase = await createClient();
  return repo.getConversation(supabase, conversationId);
}

/** Explicit "No response needed" — clears Needs Response without a reply. */
export async function clearConversationNeedsResponse(
  conversationId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured) return { ok: false, error: "Not configured." };
  const supabase = await createClient();
  return repo.clearConversationNeedsResponse(supabase, conversationId);
}

export async function getConversationComposeContext(
  conversationId: string,
): Promise<ConversationComposeContext | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  const facts = await repo.getConversationComposeFacts(supabase, conversationId);
  if (!facts) return null;
  const mode = getCommunicationMode();
  const sendingDisabled = mode === "disabled";
  const venue = await getCurrentVenue();

  let smsPermissionMessage: string | null = null;
  let emailPermissionMessage: string | null = null;
  let smsPermissionHint: string | null = null;
  let smsConsentCollectionHint: string | null = null;
  if (venue) {
    const {
      assertChannelAllowed,
      smsPermissionStatusLabel,
    } = await import("@/lib/communication/permissions");
    if (!facts.recipientPhone) {
      smsPermissionMessage = "There's no phone number on file for this contact.";
    } else {
      const sms = await assertChannelAllowed(supabase, {
        venueId: venue.id,
        channel: "sms",
        rawAddress: facts.recipientPhone,
      });
      if (!sms.ok) {
        smsPermissionMessage = sms.message;
        if (sms.status === "not_opted_in") {
          smsConsentCollectionHint =
            "Texting permission is collected on the inquiry and tour forms. It is not assumed from a reply.";
        }
      } else if (sms.status === "not_opted_in") {
        smsPermissionHint = smsPermissionStatusLabel(sms.status);
        smsConsentCollectionHint =
          "Texting permission is collected on the inquiry and tour forms. It is not assumed from a reply.";
      } else if (sms.status === "opted_in") {
        smsPermissionHint = smsPermissionStatusLabel(sms.status);
      }
    }
    if (!facts.recipientEmail) {
      emailPermissionMessage = "There's no email address on file for this contact.";
    } else {
      const email = await assertChannelAllowed(supabase, {
        venueId: venue.id,
        channel: "email",
        rawAddress: facts.recipientEmail,
      });
      if (!email.ok) emailPermissionMessage = email.message;
    }
  }

  const smsConfigured = !!venue && (await isSmsConfigured(venue.id));
  const smsProvisioned = !sendingDisabled && smsConfigured;
  const smsReady = smsProvisioned && !smsPermissionMessage && isTextingConversationKind(facts.conversationKind);

  return {
    displayName: facts.displayName,
    conversationKind: facts.conversationKind,
    audienceMode: facts.audienceMode,
    audienceRecipients: facts.audienceRecipients,
    recipientEmail: facts.recipientEmail,
    recipientPhone: facts.recipientPhone,
    recipientPhoneDisplay: facts.recipientPhone ? formatPhoneDisplay(facts.recipientPhone) : null,
    emailReady: !sendingDisabled && isEmailConfigured() && !emailPermissionMessage,
    portalReady: facts.portalReady,
    smsProvisioned,
    smsReady,
    sendingDisabled,
    smsPermissionMessage,
    emailPermissionMessage,
    smsPermissionHint,
    smsConsentCollectionHint,
    textingSetupHref:
      !sendingDisabled && !smsConfigured && !smsPermissionMessage
        ? TEXTING_SETUP_PATH
        : null,
  };
}

export async function previewConversationSend(
  conversationId: string,
  body: string,
  emailSubject?: string,
): Promise<ConversationSendPreview> {
  const trimmed = body;
  const subject = emailSubject ?? "";
  const empty: ConversationSendPreview = {
    body: trimmed,
    subject,
    html: wrapConversationMessageHtml(emailBrandFromVenue(null), trimmed),
    unresolvedMessage: null,
  };
  if (!isSupabaseConfigured) return empty;
  const supabase = await createClient();
  const [venue, relationshipId] = await Promise.all([
    getCurrentVenue(),
    repo.getRelationshipIdForConversation(supabase, conversationId),
  ]);
  const brand = emailBrandFromVenue(venue);
  if (!venue || !relationshipId || (extractTokens(trimmed).length === 0 && extractTokens(subject).length === 0)) {
    return {
      body: trimmed,
      subject,
      html: wrapConversationMessageHtml(brand, trimmed),
      unresolvedMessage: null,
    };
  }
  const staff = await getCurrentStaffMember(venue.id);
  const ctx = await getMergeContextForRelationship(supabase, venue.id, relationshipId, {
    coordinatorName: staff
      ? formatCoordinatorDisplayName(staff.name, staff.jobTitle)
      : null,
  });
  if (!ctx) {
    return {
      body: trimmed,
      subject,
      html: wrapConversationMessageHtml(brand, trimmed),
      unresolvedMessage: "This message still has fill-in details that need a client conversation context before sending.",
    };
  }
  const mergeData = buildMergeData(ctx);
  const resolvedBody = mergeContent(trimmed, mergeData);
  const resolvedSubject = subject ? mergeContent(subject, mergeData) : "";
  const safe = assertCustomerSafeMergedContent(resolvedBody, resolvedSubject || null);
  return {
    body: resolvedBody,
    subject: resolvedSubject,
    html: wrapConversationMessageHtml(brand, resolvedBody),
    unresolvedMessage: safe.ok ? null : safe.message,
  };
}

export async function sendConversationMessage(
  conversationId: string,
  body: string,
  channel = "portal",
  emailSubject?: string,
  hasAttachment = false,
  attachments: Array<{
    url: string;
    name: string;
    size?: number | null;
    mimeType?: string | null;
    /**
     * Set when the file came from Library → Documents. That row is already the
     * system of record for this file, so the attachment must not trigger a
     * second, entity-scoped Documents row.
     */
    libraryDocumentId?: string | null;
  }> = [],
): Promise<SendMessageResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  if (!isSendableChannel(channel)) {
    return { ok: false, message: "That isn't a sendable message type." };
  }
  const pending = attachments.filter((a) => !!a.url);
  const attachmentOnlyAllowed = hasAttachment || pending.length > 0;
  if (!body.trim() && !attachmentOnlyAllowed) return { ok: false, message: "Message can't be empty." };

  if (pending.length > 0 && (channel === "email" || channel === "sms" || channel === "portal" || channel === "internal_note")) {
    const { validateAttachmentsForChannel } = await import("@/lib/conversations/attachment-constraints");
    const check = validateAttachmentsForChannel(
      channel,
      pending.map((a) => ({ name: a.name, size: a.size ?? 0, mimeType: a.mimeType })),
    );
    if (!check.ok) return { ok: false, message: check.message };
  }

  const { assertStaffMaySendInConversation } = await import(
    "@/lib/conversations/staff-conversation-access-load"
  );
  const sendGate = await assertStaffMaySendInConversation(conversationId);
  if (!sendGate.ok) return { ok: false, message: sendGate.message };

  const supabase = await createClient();
  let trimmed = body.trim();
  let subject = emailSubject?.trim();

  // Work Package D8 — the same principle D6 already applied to Contracts:
  // never let a literal {{merge_field}} reach a real client. Picking a
  // Message Template into this compose box previously loaded raw,
  // unresolved tokens straight into the textarea — Send Now shipped them
  // verbatim, since only the separate Scheduled Sends path
  // (lib/scheduled-messages/processor.ts) ever called mergeContent. Every
  // send-capable channel goes through this one function, so resolving here
  // covers all of them at once, regardless of what UI composed the message.
  //
  // Starter Message Library: tour/payment tokens resolve from live authoritative
  // rows; unresolved tokens after merge fail the send (customer-safe).
  if (extractTokens(trimmed).length > 0 || (subject && extractTokens(subject).length > 0)) {
    const [venue, relationshipId] = await Promise.all([
      getCurrentVenue(),
      repo.getRelationshipIdForConversation(supabase, conversationId),
    ]);
    const staff = venue ? await getCurrentStaffMember(venue.id) : null;
    const ctx = venue && relationshipId
      ? await getMergeContextForRelationship(supabase, venue.id, relationshipId, {
          coordinatorName: staff
            ? formatCoordinatorDisplayName(staff.name, staff.jobTitle)
            : null,
        })
      : null;
    if (!ctx) {
      return {
        ok: false,
        message: "This message still has fill-in details that need a client conversation context before sending.",
      };
    }
    const resolved = resolveForCustomerSend(trimmed, subject, ctx);
    if (!resolved.ok) return { ok: false, message: resolved.message };
    trimmed = resolved.body;
    subject = resolved.subject ?? undefined;
  }

  // Email and SMS are the two channels with a real external send behind
  // them — attempt the actual send *before* recording it, so the
  // conversation transcript never shows a message as sent when it never
  // left Hello to Cheers. Every other channel here (portal, internal_note,
  // phone_log, ...) is record-only by nature.
  //
  // Communication Trust Experience — capture what the provider actually
  // said (its id, whether it was accepted at all) instead of throwing that
  // answer away the moment the send succeeds. Without a provider_id here,
  // no delivery/open/click/bounce webhook could ever find this row again —
  // see docs/communication-trust-experience.md, Phase 1.
  let providerId: string | undefined;
  let providerAccountSid: string | undefined;
  let status: string | undefined;
  if (channel === "sms") {
    const facts = await repo.getConversationComposeFacts(supabase, conversationId);
    if (!isTextingConversationKind(facts?.conversationKind)) {
      return { ok: false, message: TEXTING_KIND_BLOCKED_MESSAGE };
    }
    const phone = await repo.getConversationRecipientPhone(supabase, conversationId);
    const e164 = phone ? toE164(phone) : null;
    if (!e164) {
      return { ok: false, message: "This client has no phone number on file — add one to their record to send a text." };
    }
    const venue = await getCurrentVenue();
    if (!venue) return { ok: false, message: "Venue not found." };
    const { assertChannelAllowed } = await import("@/lib/communication/permissions");
    const allowed = await assertChannelAllowed(supabase, {
      venueId: venue.id,
      channel: "sms",
      rawAddress: e164,
    });
    if (!allowed.ok) return { ok: false, message: allowed.message };
    const smsResult = await sendSms({
      to: e164,
      body: trimmed,
      mediaUrls: pending.map((a) => a.url),
      venueId: venue.id,
    });
    const accepted = acceptOutboundSms(smsResult);
    if (!accepted.ok) {
      // Persist provider opt-out when Twilio rejects immediately (21610).
      if (/21610|opted out|unsubscribed/i.test(accepted.message)) {
        const { upsertCommunicationPermission } = await import("@/lib/communication/permissions");
        await upsertCommunicationPermission(supabase, {
          venueId: venue.id,
          channel: "sms",
          rawAddress: e164,
          status: "opted_out",
          source: "twilio_send_reject",
          evidence: { message: accepted.message },
        });
      }
      return { ok: false, message: accepted.message };
    }
    providerId = accepted.providerId;
    providerAccountSid = smsResult.ok ? smsResult.providerAccountSid : undefined;
    status = "accepted";
  } else if (channel === "portal") {
    const facts = await repo.getConversationComposeFacts(supabase, conversationId);
    if (facts && !facts.portalReady) {
      return {
        ok: false,
        message: "This contact does not have a portal yet. Send by email so they actually receive the reply.",
      };
    }
  } else if (channel === "email") {
    if (!subject) {
      return { ok: false, message: "An email needs a subject line." };
    }
    const { data: audienceRow } = await supabase
      .from("conversations")
      .select("audience_mode")
      .eq("id", conversationId)
      .maybeSingle<{ audience_mode: string | null }>();
    const { resolveActiveParticipantEmails } = await import(
      "@/lib/conversations/participant-emails"
    );
    let recipientEmails: string[] = [];
    if (audienceRow?.audience_mode === "selected_participants") {
      recipientEmails = await resolveActiveParticipantEmails(supabase, conversationId);
    }
    if (recipientEmails.length === 0) {
      const email = await repo.getConversationRecipientEmail(supabase, conversationId);
      if (email) recipientEmails = [email];
    }
    if (recipientEmails.length === 0) {
      return { ok: false, message: "This client has no email address on file — add one to their record to send an email." };
    }
    const venue = await getCurrentVenue();
    if (!venue) return { ok: false, message: "Venue not found." };
    const { assertChannelAllowed } = await import("@/lib/communication/permissions");
    for (const address of recipientEmails) {
      const allowed = await assertChannelAllowed(supabase, {
        venueId: venue.id,
        channel: "email",
        rawAddress: address,
      });
      if (!allowed.ok) return { ok: false, message: allowed.message };
    }
    const brand = emailBrandFromVenue(venue);
    const html = wrapConversationMessageHtml(brand, trimmed || "(see attached)");
    // Selected participants each receive the same thread-routed message (no Cc
    // infrastructure change). Reply-To remains conversation-specific.
    const { resolveAttachmentUrlForOutboundFetch } = await import(
      "@/lib/conversations/private-attachment-storage"
    );
    const outboundAttachments = (
      await Promise.all(
        pending.map(async (a) => {
          const path = await resolveAttachmentUrlForOutboundFetch(a.url);
          return path ? { path, filename: a.name } : null;
        }),
      )
    ).filter((a): a is { path: string; filename: string } => a != null);
    let lastAccepted: ReturnType<typeof acceptOutboundEmail> | null = null;
    for (const address of recipientEmails) {
      const emailResult = await sendEmail({
        to: address,
        subject,
        text: appendEmailSignatureText(trimmed || "(see attached)", brand),
        html,
        threadId: conversationId,
        replyTo: venue?.email ?? undefined,
        venueName: venue.name,
        venueId: venue.id,
        category: "conversation_message",
        priority: "critical",
        attachments: outboundAttachments,
      });
      const accepted = acceptOutboundEmail(emailResult);
      if (!accepted.ok) return { ok: false, message: accepted.message };
      lastAccepted = accepted;
    }
    providerId = lastAccepted && lastAccepted.ok ? lastAccepted.providerId : undefined;
    status = "accepted";
  }

  const result = await repo.sendConversationMessage(supabase, conversationId, trimmed, channel, providerId, status);
  if (!result.ok) return { ok: false, message: result.error ?? "Could not send message." };

  if (result.messageId && providerAccountSid) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("conversation_messages") as any)
      .update({ provider_account_sid: providerAccountSid })
      .eq("id", result.messageId);
  }

  // Attach files + register Documents (same physical object; independent lifecycles).
  for (const file of pending) {
    const attached = await repo.addConversationMessageAttachment(supabase, result.messageId!, {
      url: file.url,
      name: file.name,
      size: file.size,
      mimeType: file.mimeType,
    });
    // A Library pick keeps the Library Document as its single Documents record.
    // Registering it again would scope a duplicate row to this lead or client,
    // so attaching one reusable file to nine relationships would leave nine
    // copies of it in the workspace.
    if (attached.ok && !file.libraryDocumentId) {
      const { registerMessageAttachmentAsDocument } = await import("@/lib/conversations/attachment-document");
      await registerMessageAttachmentAsDocument(supabase, {
        messageId: result.messageId!,
        attachmentId: attached.attachmentId,
        file: {
          url: file.url,
          name: file.name,
          size: file.size,
          mimeType: file.mimeType,
        },
        // Portal messages are already couple-visible in the thread — roll the
        // same file into portal Documents automatically.
        shareWithCouple: channel === "portal",
      });
    }
  }

  // Portal-only: email/SMS already notified the counterparty via the
  // provider send above. Route by thread kind — each helper no-ops when
  // the conversation is the wrong kind.
  if (channel === "portal") {
    notifyVendorOfVenuePortalMessage(conversationId, trimmed);
    notifyCoupleOfVenuePortalMessage(conversationId, trimmed);
  }

  return {
    ok: true,
    messageId: result.messageId!,
    channel,
    status: status ?? null,
  };
}

/** RC2 — every attachment across a Conversation, for the Relationship Context Panel. */
export async function getConversationAttachments(conversationId: string) {
  if (!isSupabaseConfigured) return [];
  const supabase = await createClient();
  return repo.getConversationAttachments(supabase, conversationId);
}

/** RC2 — attaches an already-uploaded file to a message the caller just sent. */
export async function addConversationMessageAttachment(
  messageId: string,
  file: { url: string; name: string; size?: number | null; mimeType?: string | null },
): Promise<{ ok: boolean; message?: string }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const supabase = await createClient();
  const result = await repo.addConversationMessageAttachment(supabase, messageId, file);
  if (!result.ok) return { ok: false, message: result.error ?? "Could not attach file." };
  // Authoritative Documents registration — same file URL, separate lifecycle.
  // Failure must not undo the message attachment.
  const { registerMessageAttachmentAsDocument } = await import("@/lib/conversations/attachment-document");
  const registered = await registerMessageAttachmentAsDocument(supabase, {
    messageId,
    attachmentId: result.attachmentId,
    file,
  });
  if (!registered.ok) {
    console.error("[addConversationMessageAttachment] documents register failed:", registered.reason);
  }
  return { ok: true };
}

export async function getConversationIdForRelationship(relationshipId: string): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  return repo.getConversationIdForRelationship(supabase, relationshipId);
}

export async function setConversationAssignedStaff(conversationId: string, staffId: string | null): Promise<void> {
  if (!isSupabaseConfigured) return;
  const supabase = await createClient();
  if (staffId) {
    const venue = await getCurrentVenue();
    if (!venue) return;
    const { staffEligibleForAssignment } = await import("@/lib/team/staff-eligibility");
    const { data: staff } = await supabase
      .from("venue_staff")
      .select("is_active, accepted_at")
      .eq("id", staffId)
      .eq("venue_id", venue.id)
      .maybeSingle<{ is_active: boolean | null; accepted_at: string | null }>();
    if (
      !staff
      || !staffEligibleForAssignment({ isActive: staff.is_active, acceptedAt: staff.accepted_at })
    ) {
      throw new Error("That team member is not available for assignment yet.");
    }
  }
  await repo.setConversationAssignedStaff(supabase, conversationId, staffId);
}

export async function getConversationUnreadCount(): Promise<number> {
  if (!isSupabaseConfigured) return 0;
  const supabase = await createClient();
  return repo.getConversationUnreadCount(supabase);
}

export async function getPortalConversation(
  token: string,
  options?: { markRead?: boolean; conversationId?: string | null },
): Promise<PortalConversationResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const supabase = await createClient();
  const result = await repo.getPortalConversation(supabase, token, options);
  if ("error" in result) return { ok: false, message: result.error };
  return { ok: true, conversation: result };
}

export async function listPortalConversations(token: string) {
  if (!isSupabaseConfigured) return { ok: false as const, message: "Backend not configured." };
  const supabase = await createClient();
  const result = await repo.listPortalConversations(supabase, token);
  if ("error" in result) return { ok: false as const, message: result.error };
  return { ok: true as const, conversations: result.conversations };
}

async function startSharedConversationForPortal(token: string): Promise<boolean> {
  const { createAdminClient } = await import("@/integrations/supabase/admin");
  const admin = createAdminClient();
  const { data: session } = await admin
    .from("client_portal_sessions")
    .select("venue_id, client_id")
    .eq("access_token", token)
    .maybeSingle<{ venue_id: string; client_id: string | null }>();
  if (!session?.client_id) return false;
  const { data: client } = await admin
    .from("clients")
    .select("relationship_id")
    .eq("id", session.client_id)
    .eq("venue_id", session.venue_id)
    .maybeSingle<{ relationship_id: string | null }>();
  if (!client?.relationship_id) return false;
  const { findOrCreateVenueCoupleConversation } = await import(
    "@/lib/conversations/venue-couple-conversation"
  );
  return Boolean(
    await findOrCreateVenueCoupleConversation(admin, session.venue_id, client.relationship_id),
  );
}

export async function sendPortalConversationMessage(
  token: string,
  body: string,
  hasAttachment = false,
  conversationId?: string | null,
): Promise<SendMessageResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  if (!body.trim() && !hasAttachment) return { ok: false, message: "Message can't be empty." };
  const supabase = await createClient();
  const send = () => repo.sendPortalConversationMessage(
    supabase,
    token,
    body.trim(),
    hasAttachment,
    conversationId,
  );
  let result = await send();
  // The database has already accepted this client's link and permission to
  // write; there is just no shared conversation yet for the message to go in.
  if (!result.ok && result.error === "no_conversation" && await startSharedConversationForPortal(token)) {
    result = await send();
  }
  if (!result.ok) return { ok: false, message: result.error ?? "Could not send message." };
  return { ok: true, messageId: result.messageId! };
}

export async function listRelationshipConversations(relationshipId: string) {
  if (!isSupabaseConfigured) return [];
  const gate = await (await import("@/lib/authorization/membership")).requireCapability(
    "messaging.view",
  );
  if (!gate.ok) return [];
  const supabase = await createClient();
  const { listRelationshipVenueCoupleConversations } = await import(
    "@/lib/conversations/selected-conversation"
  );
  const rows = await listRelationshipVenueCoupleConversations(supabase, relationshipId);
  const actor = await (await import("@/lib/conversations/staff-conversation-access-load")).loadStaffConversationActor();
  if (!actor) return [];
  const { loadConversationStaffAccessFacts } = await import(
    "@/lib/conversations/staff-conversation-access-load"
  );
  const { staffMayViewConversation } = await import("@/lib/conversations/staff-conversation-access");
  const out = [];
  for (const row of rows) {
    const facts = await loadConversationStaffAccessFacts(row.id);
    if (!facts) continue;
    if (!staffMayViewConversation(actor, facts)) continue;
    out.push(row);
  }
  return out;
}

/**
 * Ensure the everyday Couple (shared) thread exists for a relationship so staff
 * can open the normal Email / Text / Portal composer from an empty Conversation
 * tab. Does not send a message — Inbox still requires a real message before the
 * thread appears in the main Inbox list.
 */
export async function ensureSharedRelationshipConversation(relationshipId: string): Promise<
  | {
      ok: true;
      conversation: {
        id: string;
        audienceMode: string;
        title: string | null;
        lastMessageAt: string | null;
        venueUnread: number;
      };
    }
  | { ok: false; message: string }
> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  if (!relationshipId.trim()) return { ok: false, message: "Missing relationship." };

  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Venue not found." };

  const actor = await (await import("@/lib/conversations/staff-conversation-access-load")).loadStaffConversationActor();
  if (!actor?.hasMessagingSend) return { ok: false, message: "Not authorized." };

  const supabase = await createClient();
  // Tenant check via lead/client rows (venue-scoped) rather than relationships table shape.
  const [{ data: leadHit }, { data: clientHit }] = await Promise.all([
    supabase
      .from("leads")
      .select("id")
      .eq("venue_id", venue.id)
      .eq("relationship_id", relationshipId)
      .limit(1)
      .maybeSingle(),
    supabase
      .from("clients")
      .select("id")
      .eq("venue_id", venue.id)
      .eq("relationship_id", relationshipId)
      .limit(1)
      .maybeSingle(),
  ]);
  if (!leadHit && !clientHit) return { ok: false, message: "Relationship not found." };

  const { findOrCreateVenueCoupleConversation } = await import(
    "@/lib/conversations/venue-couple-conversation"
  );
  const conversationId = await findOrCreateVenueCoupleConversation(
    supabase,
    venue.id,
    relationshipId,
  );
  if (!conversationId) return { ok: false, message: "Could not start conversation." };

  const { AUDIENCE_RELATIONSHIP_SHARED } = await import("@/lib/conversations/audience");
  return {
    ok: true,
    conversation: {
      id: conversationId,
      audienceMode: AUDIENCE_RELATIONSHIP_SHARED,
      title: null,
      lastMessageAt: null,
      venueUnread: 0,
    },
  };
}

export async function createSelectedRelationshipConversation(input: {
  relationshipId: string;
  title?: string | null;
  participants: Array<{ participantType: "lead_or_client" | "contact"; participantId: string }>;
}): Promise<{ ok: true; conversationId: string } | { ok: false; message: string }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  if (!input.participants.length) {
    return { ok: false, message: "Select at least one participant." };
  }
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Venue not found." };
  const actor = await (await import("@/lib/conversations/staff-conversation-access-load")).loadStaffConversationActor();
  if (!actor?.hasMessagingSend) return { ok: false, message: "Not authorized." };

  const supabase = await createClient();
  const { assertSelectableContactParticipant } = await import(
    "@/lib/conversations/participant-contact-eligibility"
  );
  for (const participant of input.participants) {
    if (participant.participantType !== "contact") continue;
    const gate = await assertSelectableContactParticipant(supabase, {
      venueId: venue.id,
      relationshipId: input.relationshipId,
      contactId: participant.participantId,
    });
    if (!gate.ok) return gate;
  }

  const { createSelectedConversation } = await import("@/lib/conversations/selected-conversation");
  const id = await createSelectedConversation(supabase, {
    venueId: venue.id,
    relationshipId: input.relationshipId,
    createdByStaffId: actor.staffId,
    title: input.title,
    participants: input.participants,
  });
  if (!id) return { ok: false, message: "Could not create conversation." };
  return { ok: true, conversationId: id };
}

const FIRST_MESSAGE_RETRY_WINDOW_MS = 15 * 60 * 1000;

/**
 * Creates a selected-participant conversation and its first message through
 * the existing send path for the chosen outbound channel (Portal, Email, or
 * Text). Only the submitted participants are added. A failed send removes the
 * new empty conversation. A retry of the same recipients, label, channel, and
 * text does not create a second thread or duplicate the first message.
 */
export async function startSelectedConversationWithFirstMessage(input: {
  relationshipId: string;
  title?: string | null;
  participants: Array<{ participantType: "lead_or_client" | "contact"; participantId: string }>;
  body: string;
  channel?: string;
  emailSubject?: string;
}): Promise<{ ok: true; conversationId: string; messageId: string } | { ok: false; message: string }> {
  const trimmed = input.body.trim();
  if (!trimmed) return { ok: false, message: "Write a message before sending." };
  if (!input.participants.length) return { ok: false, message: "Select at least one recipient." };

  const channelRaw = (input.channel ?? "portal").trim();
  if (!isOutboundChannel(channelRaw)) {
    return { ok: false, message: "Choose Portal, Email, or Text." };
  }
  const channel = channelRaw;
  const emailSubject = input.emailSubject?.trim() || undefined;
  if (channel === "email" && !emailSubject) {
    return { ok: false, message: "An email needs a subject line." };
  }

  const actor = await (await import("@/lib/conversations/staff-conversation-access-load")).loadStaffConversationActor();
  if (!actor?.hasMessagingSend) return { ok: false, message: "Not authorized." };

  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Venue not found." };
  const supabase = await createClient();
  const since = new Date(Date.now() - FIRST_MESSAGE_RETRY_WINDOW_MS).toISOString();
  const { data: recent } = await supabase
    .from("conversations")
    .select("id, title")
    .eq("venue_id", venue.id)
    .eq("relationship_id", input.relationshipId)
    .eq("audience_mode", "selected_participants")
    .eq("conversation_kind", "venue_couple")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(15);

  const rows = (recent ?? []) as Array<{ id: string; title: string | null }>;
  const candidates = [];
  for (const row of rows) {
    const { data: participantRows } = await supabase
      .from("conversation_participants")
      .select("participant_type, participant_id")
      .eq("conversation_id", row.id);
    const { data: messageRows } = await supabase
      .from("conversation_messages")
      .select("id, body, channel")
      .eq("conversation_id", row.id);
    candidates.push({
      id: row.id,
      title: row.title ?? "",
      participantKeys: ((participantRows ?? []) as Array<{ participant_type: string; participant_id: string }>)
        .filter((participant) => participant.participant_type === "lead_or_client" || participant.participant_type === "contact")
        .map((participant) => `${participant.participant_type}:${participant.participant_id}`),
      messages: ((messageRows ?? []) as Array<{ id: string; body: string; channel: string | null }>).map((message) => ({
        id: message.id,
        body: message.body,
        channel: message.channel || "portal",
      })),
    });
  }

  const decision = resolveSelectedFirstMessageRetry({
    candidates,
    title: input.title ?? "",
    participantKeys: input.participants.map((participant) => `${participant.participantType}:${participant.participantId}`),
    body: trimmed,
    channel,
  });

  if (decision.kind === "already_sent") {
    return { ok: true, conversationId: decision.conversationId, messageId: decision.messageId };
  }

  let conversationId: string;
  if (decision.kind === "send_into") {
    conversationId = decision.conversationId;
  } else {
    const created = await createSelectedRelationshipConversation({
      relationshipId: input.relationshipId,
      title: input.title,
      participants: input.participants,
    });
    if (!created.ok) return created;
    conversationId = created.conversationId;
  }

  let sent: SendMessageResult;
  try {
    sent = await sendConversationMessage(conversationId, trimmed, channel, emailSubject);
  } catch {
    sent = { ok: false, message: "Could not send message." };
  }
  if (!sent.ok) {
    const { count } = await supabase
      .from("conversation_messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", conversationId);
    if (!count) {
      await supabase.from("conversations").delete().eq("id", conversationId).eq("venue_id", venue.id);
    }
    return { ok: false, message: sent.message };
  }
  return { ok: true, conversationId, messageId: sent.messageId! };
}

export async function addSelectedConversationParticipant(input: {
  conversationId: string;
  participantType: "lead_or_client" | "contact" | "venue_staff";
  participantId: string;
  historyAccess?: "start_fresh" | "shared_history";
}): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const sendGate = await (await import("@/lib/conversations/staff-conversation-access-load")).assertStaffMaySendInConversation(
    input.conversationId,
  );
  if (!sendGate.ok) return sendGate;
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Venue not found." };
  const actor = await (await import("@/lib/conversations/staff-conversation-access-load")).loadStaffConversationActor();
  const supabase = await createClient();

  if (input.participantType === "contact") {
    const { data: convo } = await supabase
      .from("conversations")
      .select("id, relationship_id, venue_id")
      .eq("id", input.conversationId)
      .maybeSingle();
    if (!convo || convo.venue_id !== venue.id || !convo.relationship_id) {
      return { ok: false, message: "Conversation not found." };
    }
    const { assertSelectableContactParticipant } = await import(
      "@/lib/conversations/participant-contact-eligibility"
    );
    const gate = await assertSelectableContactParticipant(supabase, {
      venueId: venue.id,
      relationshipId: convo.relationship_id,
      contactId: input.participantId,
    });
    if (!gate.ok) return gate;
  }

  const { addConversationParticipant } = await import("@/lib/conversations/selected-conversation");
  return addConversationParticipant(supabase, {
    conversationId: input.conversationId,
    venueId: venue.id,
    participant: {
      participantType: input.participantType,
      participantId: input.participantId,
    },
    addedByStaffId: actor?.staffId ?? null,
    historyAccess: input.historyAccess ?? "start_fresh",
  });
}

/** RC2 — attaches an already-uploaded file to a message the couple just sent. */
export async function addPortalConversationMessageAttachment(
  token: string,
  messageId: string,
  file: { url: string; name: string; size?: number | null; mimeType?: string | null },
): Promise<{ ok: boolean; message?: string }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const supabase = await createClient();
  const result = await repo.addPortalConversationMessageAttachment(supabase, token, messageId, file);
  if (!result.ok) return { ok: false, message: result.error ?? "Could not attach file." };
  return { ok: true };
}

// ── RC2, Milestone 3 — vendor conversations (event-anchored) ────────────────

/** Venue side — resolves an assignment's Conversation id for the "Message [Vendor]" panel. */
export async function getConversationIdForEventVendorAssignment(assignmentId: string): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  return repo.getConversationIdForEventVendorAssignment(supabase, assignmentId);
}

/** Venue side — the Vendor detail page's conversation history rollup. */
export async function getVendorRelationshipRollup(vendorRelationshipId: string): Promise<VendorRollupConversation[]> {
  if (!isSupabaseConfigured) return [];
  const supabase = await createClient();
  return repo.getVendorRelationshipRollup(supabase, vendorRelationshipId);
}

/** Vendor side — the vendor portal's event-grouped Messages inbox. */
export async function getVendorConversationInbox(): Promise<{ conversations: VendorConversationSummary[]; totalUnread: number }> {
  if (!isSupabaseConfigured) return { conversations: [], totalUnread: 0 };
  const supabase = await createVendorClient();
  return repo.getVendorConversationInbox(supabase);
}

export async function getVendorConversation(conversationId: string): Promise<VendorConversationResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const supabase = await createVendorClient();
  const conversation = await repo.getVendorConversation(supabase, conversationId);
  if (!conversation) return { ok: false, message: "Conversation not found." };

  // Thread header needs event / venue / couple labels. Inbox + vendor events
  // are the same sources Home and the Messages list already use (RLS-safe).
  const [inbox, events] = await Promise.all([
    repo.getVendorConversationInbox(supabase),
    getVendorEvents(),
  ]);
  const summary = inbox.conversations.find((c) => c.conversationId === conversationId);
  const event = events.find((e) => e.eventId === summary?.eventId);

  return {
    ok: true,
    conversation: {
      ...conversation,
      conversationKind: summary?.conversationKind ?? conversation.conversationKind,
      eventName: summary?.eventName ?? null,
      venueName: summary?.venueName ?? event?.venueName ?? null,
      coupleName: summary?.coupleName ?? null,
      counterpartyLabel: summary?.counterpartyLabel ?? conversation.counterpartyLabel,
    },
  };
}

/**
 * When a stored deep link points at a conversation that was CASCADE-deleted
 * (e.g. assignment recreated), recover the live twin for the same event +
 * kind from the vendor's notification metadata + inbox.
 *
 * Clears orphan new_message notifications for the dead id: rewrite onto a
 * twin that still has messages (keep unread only if twin.contactUnread > 0),
 * otherwise mark read so the bell can't advertise a vanished thread.
 */
export async function recoverVendorConversationId(
  deadConversationId: string,
): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = await createVendorClient();

  const { data: note } = await supabase
    .from("vendor_notifications")
    .select("event_id, title, link")
    .eq("type", "new_message")
    .like("link", `%${deadConversationId}%`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ event_id: string | null; title: string; link: string | null }>();

  const { conversations } = await repo.getVendorConversationInbox(supabase);
  const wantCouple = note ? /couple/i.test(note.title) : false;
  const match = note?.event_id
    ? conversations.find(
        (c) =>
          c.eventId === note.event_id &&
          (wantCouple
            ? c.conversationKind === "couple_vendor"
            : c.conversationKind === "venue_vendor"),
      )
    : undefined;

  const twinHasMessages = Boolean(match?.lastMessageAt || match?.latestMessage);
  const fallbackLink = match
    ? `/vendor/messages/${match.conversationId}`
    : "/vendor/messages";

  const keepUnread = Boolean(twinHasMessages && match && match.contactUnread > 0);
  await dismissOrphanMessageNotificationsForConversation(
    supabase,
    deadConversationId,
    fallbackLink,
    { markRead: !keepUnread },
  );

  return match?.conversationId ?? null;
}

export async function sendVendorConversationMessage(
  conversationId: string,
  body: string,
  hasAttachment = false,
): Promise<SendMessageResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  if (!body.trim() && !hasAttachment) return { ok: false, message: "Message can't be empty." };
  const supabase = await createVendorClient();
  const trimmed = body.trim();
  const result = await repo.sendVendorConversationMessage(supabase, conversationId, trimmed, hasAttachment);
  if (!result.ok) return { ok: false, message: result.error ?? "Could not send message." };

  // Route notify by thread kind — venue ops vs couple client thread.
  // Use inbox (no read-side effects) rather than getVendorConversation.
  const inbox = await repo.getVendorConversationInbox(supabase);
  const summary = inbox.conversations.find((c) => c.conversationId === conversationId);
  if (summary?.conversationKind === "couple_vendor") {
    notifyCoupleOfVendorPortalMessage(conversationId, trimmed);
  } else {
    notifyVenueOfVendorPortalMessage(conversationId, trimmed);
  }
  return { ok: true, messageId: result.messageId! };
}

/** Sprint 1 — attaches an already-uploaded file to a message the vendor just sent. */
export async function addVendorConversationMessageAttachment(
  messageId: string,
  file: { url: string; name: string; size?: number | null; mimeType?: string | null },
): Promise<{ ok: boolean; message?: string }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const supabase = await createVendorClient();
  const result = await repo.addVendorConversationMessageAttachment(supabase, messageId, file);
  if (!result.ok) return { ok: false, message: result.error ?? "Could not attach file." };
  return { ok: true };
}

// ── Couple ↔ vendor (portal) ──────────────────────────────────────────────────

export async function getPortalCoupleVendorConversations(
  token: string,
  clientId: string,
): Promise<{ conversations: PortalCoupleVendorConversationSummary[]; totalUnread: number }> {
  if (!isSupabaseConfigured) return { conversations: [], totalUnread: 0 };
  const supabase = await createClient();
  return repo.getPortalCoupleVendorConversations(supabase, token, clientId);
}

export async function getPortalCoupleVendorConversation(
  token: string,
  clientId: string,
  conversationId: string,
): Promise<PortalCoupleVendorConversationResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const supabase = await createClient();
  const result = await repo.getPortalCoupleVendorConversation(supabase, token, clientId, conversationId);
  if ("error" in result) return { ok: false, message: result.error };
  return { ok: true, conversation: result };
}

export async function sendPortalCoupleVendorMessage(
  token: string,
  clientId: string,
  conversationId: string,
  body: string,
  hasAttachment = false,
): Promise<SendMessageResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  if (!body.trim() && !hasAttachment) return { ok: false, message: "Message can't be empty." };
  const supabase = await createClient();
  const trimmed = body.trim();
  const result = await repo.sendPortalCoupleVendorMessage(
    supabase, token, clientId, conversationId, trimmed, hasAttachment,
  );
  if (!result.ok) return { ok: false, message: result.error ?? "Could not send message." };
  notifyVendorOfCouplePortalMessage(conversationId, trimmed);
  return { ok: true, messageId: result.messageId! };
}
