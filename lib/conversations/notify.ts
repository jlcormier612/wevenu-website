/**
 * Portal-message email notify for Conversations.
 * Mirrors lib/messages/notify.ts (couple Messages) — best-effort, never
 * blocks the send path. Only fires for the in-app `portal` channel;
 * email/SMS already leave the system via their own providers.
 *
 * venue_vendor  → vendor ↔ venue
 * couple_vendor → vendor ↔ couple
 * venue_couple  → venue ↔ couple
 */
import { createClient } from "@/integrations/supabase/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import { createCoupleNotification } from "@/lib/couple-notifications/create";
import { sendMessageEmail } from "@/lib/messages/notify";
import { createVendorNotification } from "@/lib/vendor-notifications/create";
import { publicAppOrigin } from "@/lib/env";

type VendorConvoNotifyContext = {
  conversationId: string;
  conversationKind: "venue_vendor" | "couple_vendor" | "couple_vendor_inquiry";
  eventId: string | null;
  eventName: string;
  venueId: string;
  venueName: string;
  venueEmail: string | null;
  assignedStaffEmail: string | null;
  vendorId: string;
  vendorName: string;
  vendorEmail: string | null;
  assignmentId: string | null;
  coupleName: string;
  coupleEmail: string | null;
  clientId: string | null;
};

function appBaseUrl(): string {
  return publicAppOrigin();
}

function tryAdminClient() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return null;
  }
  try {
    return createAdminClient();
  } catch {
    return null;
  }
}

function dedupeEmails(emails: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const email = raw?.trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

async function loadVendorConversationNotifyContext(
  conversationId: string,
): Promise<VendorConvoNotifyContext | null> {
  const admin = tryAdminClient();
  const client = admin ?? await createClient();

  const { data: convo } = await client
    .from("conversations")
    .select(
      "id, venue_id, assigned_staff_id, event_vendor_assignment_id, vendor_relationship_id, conversation_kind, inquiry_context",
    )
    .eq("id", conversationId)
    .maybeSingle<{
      id: string;
      venue_id: string;
      assigned_staff_id: string | null;
      event_vendor_assignment_id: string | null;
      vendor_relationship_id: string | null;
      conversation_kind: string | null;
      inquiry_context: Record<string, unknown> | null;
    }>();

  if (!convo) return null;

  if (convo.conversation_kind === "couple_vendor_inquiry") {
    if (!convo.vendor_relationship_id) return null;
    const { data: vvr } = await client
      .from("venue_vendor_relationships")
      .select("vendor_id, vendors(id, business_name, email)")
      .eq("id", convo.vendor_relationship_id)
      .maybeSingle<{
        vendor_id: string;
        vendors:
          | { id: string; business_name: string | null; email: string | null }
          | { id: string; business_name: string | null; email: string | null }[]
          | null;
      }>();
    if (!vvr) return null;
    const vendor = Array.isArray(vvr.vendors) ? vvr.vendors[0] : vvr.vendors;
    const { data: venue } = await client
      .from("venues")
      .select("name, email")
      .eq("id", convo.venue_id)
      .maybeSingle<{ name: string; email: string | null }>();
    const ctx = convo.inquiry_context ?? {};
    return {
      conversationId: convo.id,
      conversationKind: "couple_vendor_inquiry",
      eventId: typeof ctx.eventId === "string" ? ctx.eventId : null,
      eventName:
        typeof ctx.eventType === "string" && ctx.eventType
          ? ctx.eventType
          : "an upcoming event",
      venueId: convo.venue_id,
      venueName:
        (typeof ctx.venueName === "string" && ctx.venueName)
        || venue?.name
        || "Your venue",
      venueEmail: venue?.email ?? null,
      assignedStaffEmail: null,
      vendorId: vendor?.id ?? vvr.vendor_id,
      vendorName: vendor?.business_name || "Vendor",
      vendorEmail: vendor?.email ?? null,
      assignmentId: null,
      coupleName:
        (typeof ctx.coupleName === "string" && ctx.coupleName)
        || "A couple",
      coupleEmail: null,
      clientId: null,
    };
  }

  if (!convo.event_vendor_assignment_id) return null;
  if (convo.conversation_kind !== "venue_vendor" && convo.conversation_kind !== "couple_vendor") {
    return null;
  }

  const { data: assignment } = await client
    .from("event_vendor_assignments")
    .select("event_id, vendor_id, events(id, name, client_id), vendors(id, business_name, email)")
    .eq("id", convo.event_vendor_assignment_id)
    .maybeSingle<{
      event_id: string;
      vendor_id: string;
      events:
        | { id: string; name: string; client_id: string | null }
        | { id: string; name: string; client_id: string | null }[]
        | null;
      vendors:
        | { id: string; business_name: string | null; email: string | null }
        | { id: string; business_name: string | null; email: string | null }[]
        | null;
    }>();

  if (!assignment) return null;

  const event = Array.isArray(assignment.events) ? assignment.events[0] : assignment.events;
  const vendor = Array.isArray(assignment.vendors) ? assignment.vendors[0] : assignment.vendors;

  const [{ data: venue }, { data: staff }, { data: coupleClient }] = await Promise.all([
    client
      .from("venues")
      .select("name, email")
      .eq("id", convo.venue_id)
      .maybeSingle<{ name: string; email: string | null }>(),
    convo.assigned_staff_id
      ? client
          .from("venue_staff")
          .select("email, is_active, accepted_at")
          .eq("id", convo.assigned_staff_id)
          .maybeSingle<{ email: string | null; is_active: boolean | null; accepted_at: string | null }>()
      : Promise.resolve({
          data: null as {
            email: string | null;
            is_active: boolean | null;
            accepted_at: string | null;
          } | null,
        }),
    event?.client_id
      ? client
          .from("clients")
          .select("first_name, partner_first_name, email")
          .eq("id", event.client_id)
          .maybeSingle<{ first_name: string; partner_first_name: string | null; email: string | null }>()
      : Promise.resolve({
          data: null as { first_name: string; partner_first_name: string | null; email: string | null } | null,
        }),
  ]);

  const coupleName = [coupleClient?.first_name, coupleClient?.partner_first_name]
    .filter(Boolean)
    .join(" & ") || "Your couple";

  return {
    conversationId: convo.id,
    conversationKind: convo.conversation_kind,
    eventId: event?.id ?? assignment.event_id,
    eventName: event?.name ?? "your event",
    venueId: convo.venue_id,
    venueName: venue?.name ?? "Your venue",
    venueEmail: venue?.email ?? null,
    assignedStaffEmail:
      staff
      && staff.is_active !== false
      && staff.accepted_at
        ? staff.email ?? null
        : null,
    vendorId: vendor?.id ?? assignment.vendor_id,
    vendorName: vendor?.business_name || "Vendor",
    vendorEmail: vendor?.email ?? null,
    assignmentId: convo.event_vendor_assignment_id,
    coupleName,
    coupleEmail: coupleClient?.email ?? null,
    clientId: event?.client_id ?? null,
  };
}

async function activeSenderEmail(): Promise<string | null> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    return user?.email?.trim().toLowerCase() ?? null;
  } catch {
    return null;
  }
}

type CoupleVenueConvoNotifyContext = {
  conversationId: string;
  venueId: string;
  venueName: string;
  clientId: string;
  coupleEmail: string | null;
  eventName: string | null;
  audienceMode: string | null;
  /** Active selected-participant emails only (empty for shared). */
  selectedRecipientEmails: string[];
  /** Active lead_or_client participant ids that are clients (for in-app notify). */
  selectedClientIds: string[];
};

/** Relationship-anchored venue_couple threads (not assignment-anchored). */
async function loadVenueCoupleNotifyContext(
  conversationId: string,
): Promise<CoupleVenueConvoNotifyContext | null> {
  const admin = tryAdminClient();
  const client = admin ?? await createClient();

  const { data: convo } = await client
    .from("conversations")
    .select("id, venue_id, relationship_id, conversation_kind, audience_mode")
    .eq("id", conversationId)
    .maybeSingle<{
      id: string;
      venue_id: string;
      relationship_id: string | null;
      conversation_kind: string | null;
      audience_mode: string | null;
    }>();

  if (!convo?.relationship_id || convo.conversation_kind !== "venue_couple") {
    return null;
  }

  const audienceMode = convo.audience_mode ?? "relationship_shared";

  const [{ data: venue }, { data: coupleClient }] = await Promise.all([
    client
      .from("venues")
      .select("name")
      .eq("id", convo.venue_id)
      .maybeSingle<{ name: string }>(),
    client
      .from("clients")
      .select("id, email, first_name, partner_first_name")
      .eq("relationship_id", convo.relationship_id)
      .limit(1)
      .maybeSingle<{
        id: string;
        email: string | null;
        first_name: string;
        partner_first_name: string | null;
      }>(),
  ]);

  let selectedRecipientEmails: string[] = [];
  let selectedClientIds: string[] = [];
  if (audienceMode === "selected_participants") {
    const { resolveActiveParticipantEmails } = await import(
      "@/lib/conversations/participant-emails"
    );
    selectedRecipientEmails = await resolveActiveParticipantEmails(client, conversationId);
    const { data: parts } = await client
      .from("conversation_participants")
      .select("participant_type, participant_id")
      .eq("conversation_id", conversationId)
      .is("removed_at", null);
    const clientPartIds = ((parts ?? []) as Array<{ participant_type: string; participant_id: string }>)
      .filter((p) => p.participant_type === "lead_or_client")
      .map((p) => p.participant_id);
    if (clientPartIds.length > 0) {
      const { data: clients } = await client
        .from("clients")
        .select("id")
        .in("id", clientPartIds);
      selectedClientIds = ((clients ?? []) as Array<{ id: string }>).map((c) => c.id);
    }
    // Private/selected: never fall back to the relationship primary couple
    // unless they are an active participant.
    if (selectedRecipientEmails.length === 0 && selectedClientIds.length === 0) {
      return null;
    }
    return {
      conversationId: convo.id,
      venueId: convo.venue_id,
      venueName: venue?.name ?? "Your venue",
      clientId: selectedClientIds[0] ?? coupleClient?.id ?? "",
      coupleEmail: null,
      eventName: null,
      audienceMode,
      selectedRecipientEmails,
      selectedClientIds,
    };
  }

  if (!coupleClient) return null;

  const { data: event } = await client
    .from("events")
    .select("name")
    .eq("client_id", coupleClient.id)
    .eq("venue_id", convo.venue_id)
    .order("event_date", { ascending: true, nullsFirst: false })
    .limit(1)
    .maybeSingle<{ name: string }>();

  return {
    conversationId: convo.id,
    venueId: convo.venue_id,
    venueName: venue?.name ?? "Your venue",
    clientId: coupleClient.id,
    coupleEmail: coupleClient.email ?? null,
    eventName: event?.name ?? null,
    audienceMode,
    selectedRecipientEmails: [],
    selectedClientIds: [],
  };
}

async function resolvePortalAccessToken(
  clientId: string,
  venueId: string,
): Promise<string | null> {
  const admin = tryAdminClient();
  const client = admin ?? await createClient();
  const { data: sessions } = await client
    .from("client_portal_sessions")
    .select("access_token, access_level")
    .eq("client_id", clientId)
    .eq("venue_id", venueId)
    .order("created_at", { ascending: false });
  const rows = (sessions ?? []) as { access_token: string; access_level: string | null }[];
  const couple = rows.find((row) => row.access_level === "couple" && row.access_token);
  return couple?.access_token ?? null;
}

/** Vendor portal → venue staff (venue_vendor threads only). */
export function notifyVenueOfVendorPortalMessage(conversationId: string, bodyPreview: string): void {
  void (async () => {
    try {
      const ctx = await loadVendorConversationNotifyContext(conversationId);
      if (!ctx || ctx.conversationKind !== "venue_vendor") return;

      const senderEmail = await activeSenderEmail();
      const preview = bodyPreview.trim() || "(attachment)";
      const recipients = dedupeEmails([ctx.assignedStaffEmail, ctx.venueEmail])
        .filter((email) => !senderEmail || email !== senderEmail);
      if (recipients.length === 0) return;

      const base = appBaseUrl();
      // Venue↔vendor ops thread lives on the event Vendors tab (not /messaging).
      const ctaUrl = `${base}/events/${ctx.eventId}?conversation=${ctx.conversationId}#vendors`;
      const subject = `You have a new message — ${ctx.eventName}`;
      await Promise.all(
        recipients.map((to) =>
          sendMessageEmail({
            to,
            senderName: ctx.vendorName,
            bodyPreview: preview.slice(0, 200),
            ctaUrl,
            ctaLabel: "Open Messages",
            subject,
            eventName: ctx.eventName,
            venueId: ctx.venueId,
          }),
        ),
      );
    } catch (err) {
      console.error("[conversations] vendor→venue portal notify failed:", err);
    }
  })();
}

/**
 * Venue app → vendor contact, for venue_vendor Conversations on the
 * portal channel only. Fire-and-forget after a successful send.
 */
export function notifyVendorOfVenuePortalMessage(conversationId: string, bodyPreview: string): void {
  void (async () => {
    try {
      const ctx = await loadVendorConversationNotifyContext(conversationId);
      if (!ctx || ctx.conversationKind !== "venue_vendor") return;

      const senderEmail = await activeSenderEmail();
      const preview = bodyPreview.trim() || "(attachment)";
      const deepLinkPath = `/vendor/messages/${ctx.conversationId}`;

      // In-app inbox (message insert trigger also writes; 2m dedupe).
      await createVendorNotification({
        vendorId: ctx.vendorId,
        eventId: ctx.eventId,
        assignmentId: ctx.assignmentId,
        type: "new_message",
        title: `New message from ${ctx.venueName}`,
        body: preview.slice(0, 100),
        link: deepLinkPath,
        emoji: "💬",
      });

      const recipients = dedupeEmails([ctx.vendorEmail])
        .filter((email) => !senderEmail || email !== senderEmail);
      if (recipients.length === 0) return;

      const base = appBaseUrl();
      const ctaUrl = `${base}${deepLinkPath}`;
      const subject = `You have a new message — ${ctx.eventName}`;
      await Promise.all(
        recipients.map((to) =>
          sendMessageEmail({
            to,
            senderName: ctx.venueName,
            bodyPreview: preview.slice(0, 200),
            ctaUrl,
            ctaLabel: "Open Messages",
            subject,
            eventName: ctx.eventName,
            venueId: ctx.venueId,
          }),
        ),
      );
    } catch (err) {
      console.error("[conversations] venue→vendor portal notify failed:", err);
    }
  })();
}

/** Vendor portal → couple (couple_vendor threads). */
export function notifyCoupleOfVendorPortalMessage(conversationId: string, bodyPreview: string): void {
  void (async () => {
    try {
      const ctx = await loadVendorConversationNotifyContext(conversationId);
      if (!ctx || ctx.conversationKind !== "couple_vendor") return;

      const preview = bodyPreview.trim() || "(attachment)";

      // In-app household inbox (message insert trigger also writes; 2m dedupe).
      if (ctx.clientId) {
        await createCoupleNotification({
          clientId: ctx.clientId,
          type: "new_message",
          title: `New message from ${ctx.vendorName}`,
          body: preview.slice(0, 100),
          link: "#vendors",
          conversationId: ctx.conversationId,
        });
      }

      if (!ctx.coupleEmail) return;

      const portalToken = ctx.clientId
        ? await resolvePortalAccessToken(ctx.clientId, ctx.venueId)
        : null;
      const base = appBaseUrl();
      const ctaUrl = portalToken ? `${base}/p/${portalToken}#vendors` : base;

      await sendMessageEmail({
        to: ctx.coupleEmail,
        senderName: ctx.vendorName,
        bodyPreview: preview.slice(0, 200),
        ctaUrl,
        ctaLabel: "Open Messages",
        subject: `You have a new message from ${ctx.vendorName}`,
        eventName: ctx.eventName,
        venueId: ctx.venueId,
      });
    } catch (err) {
      console.error("[conversations] vendor→couple portal notify failed:", err);
    }
  })();
}

/**
 * Venue app → couple, for venue_couple Conversations on the portal channel.
 * Fire-and-forget after a successful send (live Messaging path).
 */
export function notifyCoupleOfVenuePortalMessage(conversationId: string, bodyPreview: string): void {
  void (async () => {
    try {
      const ctx = await loadVenueCoupleNotifyContext(conversationId);
      if (!ctx) return;

      const preview = bodyPreview.trim() || "(attachment)";

      // Selected/private threads: notify only active participants — never the
      // whole relationship couple by default (no silent recipient expansion).
      if (ctx.audienceMode === "selected_participants") {
        for (const clientId of ctx.selectedClientIds) {
          await createCoupleNotification({
            clientId,
            type: "new_message",
            title: `New message from ${ctx.venueName}`,
            body: preview.slice(0, 100),
            link: "#messages",
            conversationId: ctx.conversationId,
          });
        }
        const senderEmail = await activeSenderEmail();
        const base = appBaseUrl();
        for (const to of ctx.selectedRecipientEmails) {
          if (senderEmail && to.trim().toLowerCase() === senderEmail) continue;
          await sendMessageEmail({
            to,
            senderName: ctx.venueName,
            bodyPreview: preview.slice(0, 200),
            ctaUrl: base,
            ctaLabel: "Open Messages",
            subject: `You have a new message from ${ctx.venueName}`,
            venueId: ctx.venueId,
          });
        }
        return;
      }

      // Practice Run clients: in-app conversation only — no email/SMS fan-out.
      {
        const { createAdminClient } = await import("@/integrations/supabase/admin");
        const admin = createAdminClient();
        const { data: practiceRow } = await admin
          .from("clients")
          .select("practice_run_id")
          .eq("id", ctx.clientId)
          .eq("venue_id", ctx.venueId)
          .maybeSingle();
        if ((practiceRow as { practice_run_id?: string | null } | null)?.practice_run_id) {
          await createCoupleNotification({
            clientId: ctx.clientId,
            type: "new_message",
            title: `New message from ${ctx.venueName}`,
            body: preview.slice(0, 100),
            link: "#messages",
            conversationId: ctx.conversationId,
          });
          return;
        }
      }

      await createCoupleNotification({
        clientId: ctx.clientId,
        type: "new_message",
        title: `New message from ${ctx.venueName}`,
        body: preview.slice(0, 100),
        link: "#messages",
        conversationId: ctx.conversationId,
      });

      if (!ctx.coupleEmail) return;

      const senderEmail = await activeSenderEmail();
      if (senderEmail && ctx.coupleEmail.trim().toLowerCase() === senderEmail) return;

      const portalToken = await resolvePortalAccessToken(ctx.clientId, ctx.venueId);
      const base = appBaseUrl();
      const ctaUrl = portalToken ? `${base}/p/${portalToken}#messages` : base;

      await sendMessageEmail({
        to: ctx.coupleEmail,
        senderName: ctx.venueName,
        bodyPreview: preview.slice(0, 200),
        ctaUrl,
        ctaLabel: "Open Messages",
        subject: `You have a new message from ${ctx.venueName}`,
        eventName: ctx.eventName ?? undefined,
        venueId: ctx.venueId,
      });
    } catch (err) {
      console.error("[conversations] venue→couple portal notify failed:", err);
    }
  })();
}

/** Couple portal → vendor (couple_vendor + pre-selection inquiry threads). */
export function notifyVendorOfCouplePortalMessage(conversationId: string, bodyPreview: string): void {
  void (async () => {
    try {
      const ctx = await loadVendorConversationNotifyContext(conversationId);
      if (
        !ctx
        || (ctx.conversationKind !== "couple_vendor"
          && ctx.conversationKind !== "couple_vendor_inquiry")
      ) {
        return;
      }

      const preview = bodyPreview.trim() || "(attachment)";
      const deepLinkPath = `/vendor/messages/${ctx.conversationId}`;
      const isInquiry = ctx.conversationKind === "couple_vendor_inquiry";

      await createVendorNotification({
        vendorId: ctx.vendorId,
        eventId: ctx.eventId || undefined,
        assignmentId: ctx.assignmentId || undefined,
        type: "new_message",
        title: isInquiry
          ? `New message from ${ctx.coupleName}`
          : `New message from ${ctx.coupleName}`,
        body: preview.slice(0, 100),
        link: deepLinkPath,
        emoji: "💬",
      });

      const recipients = dedupeEmails([ctx.vendorEmail]);
      if (recipients.length === 0) return;

      const base = appBaseUrl();
      const ctaUrl = `${base}${deepLinkPath}`;
      const subject = isInquiry
        ? `You have a new message from ${ctx.coupleName} at ${ctx.venueName}`
        : `You have a new message — ${ctx.eventName}`;
      await Promise.all(
        recipients.map((to) =>
          sendMessageEmail({
            to,
            senderName: ctx.coupleName,
            bodyPreview: preview.slice(0, 200),
            ctaUrl,
            ctaLabel: "Open Messages",
            subject,
            eventName: ctx.eventName,
            venueId: ctx.venueId,
          }),
        ),
      );
    } catch (err) {
      console.error("[conversations] couple→vendor portal notify failed:", err);
    }
  })();
}
