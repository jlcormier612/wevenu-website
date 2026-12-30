/**
 * Conversation data access layer — Program 2, Phase 2A.
 * The ONLY place that calls the conversation RPCs directly. Server-only.
 *
 * Unlike lib/leads/repository.ts, these RPCs are SECURITY DEFINER and
 * resolve the caller's venue internally via current_user_venue_id() (venue
 * side) or the portal token (couple side) — callers here never pass a
 * venueId. Real repository/service layering on purpose: TR-C2's couple-chat
 * side called RPCs directly from API routes with no layer in between;
 * Conversation doesn't repeat that.
 */
import { createClient } from "@/integrations/supabase/server";
import {
  latestMeaningfulFromInboxTip,
  NON_MEANINGFUL_CHANNELS,
  pickLatestMeaningfulPerConversation,
} from "@/lib/conversations/inbox-attention";
import {
  expandInboxEventTypeFilterValues,
  INBOX_EVENT_TYPE_LEGACY,
} from "@/lib/conversations/inbox-event-type-options";
import { parseAcceptedEventTypes } from "@/lib/event-types/canonical";
import { findVenueCoupleConversationId } from "@/lib/conversations/venue-couple-conversation";
import type {
  ConversationDetail,
  ConversationKind,
  ConversationMessage,
  ConversationMessagePreview,
  ConversationSummary,
  PortalConversationDetail,
  PortalConversationMessage,
  PortalCoupleVendorConversationDetail,
  PortalCoupleVendorConversationSummary,
  VendorConversationDetail,
  VendorConversationMessage,
  VendorConversationSummary,
  VendorRollupConversation,
} from "@/lib/conversations/types";

type DbClient = Awaited<ReturnType<typeof createClient>>;

type InboxConversationRow = {
  id: string;
  relationship_id: string;
  display_name: string | null;
  last_message_at: string | null;
  venue_unread: number;
  contact_unread: number;
  needs_response?: boolean;
  assigned_staff_id: string | null;
  assigned_staff_name: string | null;
  lead_id: string | null;
  client_id: string | null;
  latest_message: {
    body: string; sender_type: ConversationMessagePreview["senderType"]; sent_at: string;
    channel: ConversationMessagePreview["channel"];
  } | null;
};

function mapInboxRow(r: InboxConversationRow): ConversationSummary {
  return {
    id: r.id,
    relationshipId: r.relationship_id,
    displayName: r.display_name,
    lastMessageAt: r.last_message_at,
    venueUnread: r.venue_unread,
    contactUnread: r.contact_unread,
    needsResponse: Boolean(r.needs_response),
    assignedStaffId: r.assigned_staff_id,
    assignedStaffName: r.assigned_staff_name,
    leadId: r.lead_id,
    clientId: r.client_id,
    latestMessage: r.latest_message
      ? { body: r.latest_message.body, senderType: r.latest_message.sender_type, sentAt: r.latest_message.sent_at, channel: r.latest_message.channel }
      : null,
    latestMeaningfulMessage: null,
  };
}

/**
 * Attach latestMeaningfulMessage for Needs Response without loading every
 * conversation's full history into the browser:
 * - tip already meaningful → that tip is the answer (no query)
 * - tip missing → null
 * - tip is system/note → one batched lookup of meaningful rows only, take newest per id
 */
async function enrichInboxLatestMeaningful(
  client: DbClient,
  conversations: ConversationSummary[],
): Promise<ConversationSummary[]> {
  if (conversations.length === 0) return conversations;

  const resolved = new Map<string, ConversationMessagePreview | null>();
  const lookupIds: string[] = [];

  for (const c of conversations) {
    const tip = latestMeaningfulFromInboxTip(c.latestMessage);
    if (tip.status === "known") {
      resolved.set(c.id, tip.value);
    } else {
      lookupIds.push(c.id);
    }
  }

  if (lookupIds.length > 0) {
    const CHUNK = 150;
    for (let i = 0; i < lookupIds.length; i += CHUNK) {
      const chunk = lookupIds.slice(i, i + CHUNK);
      const { data, error } = await client
        .from("conversation_messages")
        .select("conversation_id, sender_type, channel, body, sent_at")
        .in("conversation_id", chunk)
        .not("channel", "in", `(${NON_MEANINGFUL_CHANNELS.join(",")})`)
        .order("sent_at", { ascending: false });
      if (error) throw error;

      type Row = {
        conversation_id: string;
        sender_type: ConversationMessagePreview["senderType"];
        channel: ConversationMessagePreview["channel"];
        body: string;
        sent_at: string;
      };
      const picked = pickLatestMeaningfulPerConversation(
        ((data ?? []) as Row[]).map((row) => ({
          conversationId: row.conversation_id,
          senderType: row.sender_type,
          channel: row.channel,
          body: row.body,
          sentAt: row.sent_at,
        })),
      );
      for (const id of chunk) {
        resolved.set(id, picked.get(id) ?? null);
      }
    }
  }

  return conversations.map((c) => ({
    ...c,
    latestMeaningfulMessage: resolved.has(c.id) ? (resolved.get(c.id) ?? null) : null,
  }));
}

/**
 * Batch-enrich Inbox rows for search + unambiguous event cues — few queries
 * total, not per-row. Never invents an “earliest event” as the associated event.
 */
async function enrichInboxForSearch(
  client: DbClient,
  conversations: ConversationSummary[],
): Promise<ConversationSummary[]> {
  if (conversations.length === 0) return conversations;
  const relationshipIds = conversations.map((c) => c.relationshipId);

  const [leadsRes, clientsRes] = await Promise.all([
    client.from("leads")
      .select("relationship_id, email, phone, event_date, event_type")
      .in("relationship_id", relationshipIds),
    client.from("clients")
      .select("id, relationship_id, email, phone")
      .in("relationship_id", relationshipIds),
  ]);

  type LeadRow = {
    relationship_id: string; email: string | null; phone: string | null;
    event_date: string | null; event_type: string | null;
  };
  type ClientRow = { id: string; relationship_id: string; email: string | null; phone: string | null };
  const byRel = new Map<string, {
    email: string | null; phone: string | null; clientId: string | null;
    preferredDate: string | null; leadEventType: string | null;
  }>();

  for (const row of (leadsRes.data ?? []) as LeadRow[]) {
    const cur = byRel.get(row.relationship_id) ?? {
      email: null, phone: null, clientId: null, preferredDate: null, leadEventType: null,
    };
    byRel.set(row.relationship_id, {
      email: cur.email || row.email,
      phone: cur.phone || row.phone,
      clientId: cur.clientId,
      preferredDate: cur.preferredDate || row.event_date,
      leadEventType: cur.leadEventType || row.event_type,
    });
  }
  for (const row of (clientsRes.data ?? []) as ClientRow[]) {
    const cur = byRel.get(row.relationship_id) ?? {
      email: null, phone: null, clientId: null, preferredDate: null, leadEventType: null,
    };
    byRel.set(row.relationship_id, {
      email: row.email || cur.email,
      phone: row.phone || cur.phone,
      clientId: row.id ?? cur.clientId,
      preferredDate: cur.preferredDate,
      leadEventType: cur.leadEventType,
    });
  }

  const clientIds = [...new Set(
    conversations.map((c) => c.clientId ?? byRel.get(c.relationshipId)?.clientId).filter(Boolean) as string[],
  )];

  type EventRow = { id: string; client_id: string; name: string; event_date: string | null; event_type: string | null };
  const eventsByClient = new Map<string, EventRow[]>();
  if (clientIds.length > 0) {
    const { data: events } = await client.from("events")
      .select("id, client_id, name, event_date, event_type")
      .in("client_id", clientIds);
    for (const e of (events ?? []) as EventRow[]) {
      const list = eventsByClient.get(e.client_id) ?? [];
      list.push(e);
      eventsByClient.set(e.client_id, list);
    }
  }

  return conversations.map((c) => {
    const contact = byRel.get(c.relationshipId);
    const clientId = c.clientId ?? contact?.clientId ?? null;
    const events = clientId ? (eventsByClient.get(clientId) ?? []) : [];
    const unambiguous = events.length === 1 ? events[0]! : null;
    return {
      ...c,
      searchEmail: contact?.email ?? null,
      searchPhone: contact?.phone ?? null,
      preferredDate: contact?.preferredDate ?? null,
      leadEventType: contact?.leadEventType ?? null,
      eventCount: events.length,
      eventId: unambiguous?.id ?? null,
      eventName: unambiguous?.name ?? null,
      eventDate: unambiguous?.event_date ?? null,
      eventType: unambiguous?.event_type ?? null,
    };
  });
}

export type InboxPageQuery = {
  limit?: number;
  cursorLastMessageAt?: string | null;
  cursorId?: string | null;
  /** Sort key for event-date / client-name pagination (not used for activity sorts). */
  cursorSortKey?: string | null;
  search?: string | null;
  unreadOnly?: boolean;
  needsResponseOnly?: boolean;
  relationship?: "all" | "leads" | "bookings" | "clients" | "vendors";
  channel?: string | null;
  bookingStage?: string | null;
  assignedStaffId?: string | null;
  /** When true, only conversations with no assignee (ignores assignedStaffId). */
  unassignedOnly?: boolean;
  eventId?: string | null;
  eventTypes?: string[] | null;
  eventDateFrom?: string | null;
  eventDateTo?: string | null;
  eventStatus?: string | null;
  hasAttachments?: boolean;
  sort?:
    | "recent"
    | "oldest"
    | "event_date_asc"
    | "event_date_desc"
    | "client_name_asc"
    | "client_name_desc";
};

export type InboxPageResult = {
  conversations: ConversationSummary[];
  totalUnread: number;
  /** Venue-wide count of conversations with needs_response = true. */
  totalNeedsResponse: number;
  hasMore: boolean;
  nextCursor: { lastMessageAt: string | null; id: string; sortKey?: string | null } | null;
};

function inboxPageRpcArgs(query: InboxPageQuery) {
  const relationship =
    query.relationship === "clients" ? "bookings"
    : query.relationship === "vendors" ? "all" // vendors use a separate path
    : (query.relationship ?? "all");
  return {
    p_limit: query.limit ?? 40,
    p_cursor_last_message_at: query.cursorLastMessageAt ?? null,
    p_cursor_id: query.cursorId ?? null,
    p_search: query.search ?? null,
    p_unread_only: query.unreadOnly ?? false,
    p_needs_response_only: query.needsResponseOnly ?? false,
    p_relationship: relationship,
    p_channel: query.channel ?? null,
    p_booking_stage: null, // applied in app via Booking Journey after enrich
    p_assigned_staff_id: query.unassignedOnly ? null : (query.assignedStaffId ?? null),
    p_event_id: query.eventId ?? null,
    p_event_date_from: query.eventDateFrom ?? null,
    p_event_date_to: query.eventDateTo ?? null,
    p_event_status: query.eventStatus ?? null,
    p_has_attachments: query.hasAttachments ?? false,
    p_unassigned_only: query.unassignedOnly ?? false,
    p_sort: query.sort ?? "recent",
    p_event_types: query.eventTypes && query.eventTypes.length > 0 ? query.eventTypes : null,
    p_cursor_sort_key: query.cursorSortKey ?? null,
  };
}

/**
 * When the UI selects the legacy bucket, expand to concrete stored event_type
 * values that sit outside venues.accepted_inquiry_event_types. Does not change
 * stored types — only the RPC filter args.
 */
async function resolveInboxEventTypesForRpc(
  client: DbClient,
  eventTypes: string[] | null | undefined,
): Promise<string[] | null> {
  if (!eventTypes || eventTypes.length === 0) return null;
  if (!eventTypes.includes(INBOX_EVENT_TYPE_LEGACY)) {
    return eventTypes.filter((t) => t !== INBOX_EVENT_TYPE_LEGACY);
  }

  // Scope via current_user_venue_id() — bare venues select can PGRST116 or
  // return the wrong row when the caller is also an HQ admin (venues_hq_select).
  const { data: venueId, error: venueIdError } = await client.rpc("current_user_venue_id");
  if (venueIdError) throw venueIdError;
  if (!venueId || typeof venueId !== "string") {
    return expandInboxEventTypeFilterValues(eventTypes, parseAcceptedEventTypes(null), []);
  }

  const { data: venueRow, error: venueError } = await client
    .from("venues")
    .select("id, accepted_inquiry_event_types")
    .eq("id", venueId)
    .maybeSingle<{ id: string; accepted_inquiry_event_types: unknown }>();
  if (venueError) throw venueError;

  const accepted = parseAcceptedEventTypes(venueRow?.accepted_inquiry_event_types);
  const legacyStored: string[] = [];

  const [{ data: leadTypes }, { data: eventTypesRows }] = await Promise.all([
    client.from("leads").select("event_type").eq("venue_id", venueId).not("event_type", "is", null),
    client.from("events").select("event_type").eq("venue_id", venueId).not("event_type", "is", null),
  ]);
  for (const row of [...(leadTypes ?? []), ...(eventTypesRows ?? [])] as { event_type: string | null }[]) {
    const value = row.event_type?.trim();
    if (value) legacyStored.push(value);
  }

  return expandInboxEventTypeFilterValues(eventTypes, accepted, legacyStored);
}

/**
 * Venue↔vendor conversations for the Inbox Vendors category.
 * Distinct from venue_couple — never mixed into Leads/Clients.
 */
async function getVendorInboxPage(
  client: DbClient,
  query: InboxPageQuery,
): Promise<InboxPageResult> {
  const limit = query.limit ?? 40;
  let q = client
    .from("conversations")
    .select(`
      id,
      venue_unread,
      contact_unread,
      needs_response,
      last_message_at,
      assigned_staff_id,
      conversation_kind,
      event_vendor_assignment_id,
      vendor_relationship_id
    `)
    .eq("conversation_kind", "venue_vendor")
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(Math.min(100, (limit + 1) * 3));

  if (query.unreadOnly) q = q.gt("venue_unread", 0);
  if (query.needsResponseOnly) q = q.eq("needs_response", true);
  if (query.assignedStaffId) q = q.eq("assigned_staff_id", query.assignedStaffId);
  if (query.unassignedOnly) q = q.is("assigned_staff_id", null);

  const { data, error } = await q;
  if (error) throw error;

  type VendorRow = {
    id: string;
    venue_unread: number;
    contact_unread: number;
    needs_response?: boolean;
    last_message_at: string | null;
    assigned_staff_id: string | null;
    conversation_kind: string;
    event_vendor_assignment_id: string | null;
    vendor_relationship_id: string | null;
  };

  let rows = (data ?? []) as VendorRow[];

  if (query.cursorLastMessageAt && query.cursorId) {
    const cursorAt = query.cursorLastMessageAt;
    const cursorId = query.cursorId;
    rows = rows.filter((r) => {
      const at = r.last_message_at ?? "";
      if (at < cursorAt) return true;
      if (at === cursorAt && r.id < cursorId) return true;
      return false;
    });
  }

  const assignmentIds = [...new Set(rows.map((r) => r.event_vendor_assignment_id).filter(Boolean))] as string[];
  const relationshipIds = [...new Set(rows.map((r) => r.vendor_relationship_id).filter(Boolean))] as string[];
  const staffIds = [...new Set(rows.map((r) => r.assigned_staff_id).filter(Boolean))] as string[];

  const nameByAssignment = new Map<string, string>();
  const nameByRelationship = new Map<string, string>();
  const staffNameById = new Map<string, string>();

  await Promise.all([
    assignmentIds.length
      ? client
          .from("event_vendor_assignments")
          .select("id, vendors(business_name)")
          .in("id", assignmentIds)
          .then(({ data: aRows }) => {
            for (const row of (aRows ?? []) as {
              id: string;
              vendors: { business_name: string | null } | { business_name: string | null }[] | null;
            }[]) {
              const v = Array.isArray(row.vendors) ? row.vendors[0] : row.vendors;
              if (v?.business_name) nameByAssignment.set(row.id, v.business_name);
            }
          })
      : Promise.resolve(),
    relationshipIds.length
      ? client
          .from("venue_vendor_relationships")
          .select("id, vendors(business_name)")
          .in("id", relationshipIds)
          .then(({ data: rRows }) => {
            for (const row of (rRows ?? []) as {
              id: string;
              vendors: { business_name: string | null } | { business_name: string | null }[] | null;
            }[]) {
              const v = Array.isArray(row.vendors) ? row.vendors[0] : row.vendors;
              if (v?.business_name) nameByRelationship.set(row.id, v.business_name);
            }
          })
      : Promise.resolve(),
    staffIds.length
      ? client
          .from("venue_staff")
          .select("id, full_name")
          .in("id", staffIds)
          .then(({ data: sRows }) => {
            for (const row of (sRows ?? []) as { id: string; full_name: string }[]) {
              staffNameById.set(row.id, row.full_name);
            }
          })
      : Promise.resolve(),
  ]);

  const search = (query.search ?? "").trim().toLowerCase();
  if (search) {
    rows = rows.filter((r) => {
      const name =
        (r.event_vendor_assignment_id && nameByAssignment.get(r.event_vendor_assignment_id))
        || (r.vendor_relationship_id && nameByRelationship.get(r.vendor_relationship_id))
        || "";
      return name.toLowerCase().includes(search);
    });
  }

  let conversations: ConversationSummary[] = rows.map((r) => {
    const name =
      (r.event_vendor_assignment_id && nameByAssignment.get(r.event_vendor_assignment_id))
      || (r.vendor_relationship_id && nameByRelationship.get(r.vendor_relationship_id))
      || "Vendor";
    return {
      id: r.id,
      relationshipId: "",
      displayName: name,
      lastMessageAt: r.last_message_at,
      venueUnread: r.venue_unread ?? 0,
      contactUnread: r.contact_unread ?? 0,
      needsResponse: Boolean(r.needs_response),
      assignedStaffId: r.assigned_staff_id,
      assignedStaffName: r.assigned_staff_id
        ? (staffNameById.get(r.assigned_staff_id) ?? null)
        : null,
      leadId: null,
      clientId: null,
      latestMessage: null,
      latestMeaningfulMessage: null,
      conversationKind: "venue_vendor",
    };
  });

  if (conversations.length > 0) {
    const ids = conversations.map((c) => c.id);
    const { data: msgRows } = await client
      .from("conversation_messages")
      .select("conversation_id, body, sender_type, sent_at, channel")
      .in("conversation_id", ids)
      .order("sent_at", { ascending: false });
    const latestById = new Map<string, ConversationMessagePreview>();
    for (const m of (msgRows ?? []) as {
      conversation_id: string;
      body: string;
      sender_type: ConversationMessagePreview["senderType"];
      sent_at: string;
      channel: ConversationMessagePreview["channel"];
    }[]) {
      if (latestById.has(m.conversation_id)) continue;
      latestById.set(m.conversation_id, {
        body: m.body,
        senderType: m.sender_type,
        sentAt: m.sent_at,
        channel: m.channel,
      });
    }
    conversations = conversations
      .map((c) => {
        const tip = latestById.get(c.id) ?? null;
        return { ...c, latestMessage: tip, latestMeaningfulMessage: tip };
      })
      .filter((c) => c.latestMessage != null);
  }

  conversations = await enrichInboxLatestMeaningful(client, conversations);

  const hasMore = conversations.length > limit;
  const page = conversations.slice(0, limit);
  const last = page[page.length - 1];
  const totalUnread = page.reduce((sum, c) => sum + (c.venueUnread || 0), 0);
  const totalNeedsResponse = page.reduce((sum, c) => sum + (c.needsResponse ? 1 : 0), 0);

  return {
    conversations: page,
    totalUnread,
    totalNeedsResponse,
    hasMore,
    nextCursor: hasMore && last
      ? { lastMessageAt: last.lastMessageAt, id: last.id, sortKey: null }
      : null,
  };
}

export async function getConversationInboxPage(
  client: DbClient,
  query: InboxPageQuery = {},
): Promise<InboxPageResult> {
  if (query.relationship === "vendors") {
    return getVendorInboxPage(client, query);
  }

  const resolvedEventTypes = await resolveInboxEventTypesForRpc(client, query.eventTypes);
  const rpcArgs = inboxPageRpcArgs({ ...query, eventTypes: resolvedEventTypes });
  const { data, error } = await client.rpc("get_conversation_inbox_page", rpcArgs);
  if (error) throw error;
  if (!data || "error" in data) {
    return { conversations: [], totalUnread: 0, totalNeedsResponse: 0, hasMore: false, nextCursor: null };
  }

  type PageRow = InboxConversationRow & {
    latest_meaningful_message?: {
      body: string; sender_type: ConversationMessagePreview["senderType"]; sent_at: string;
      channel: ConversationMessagePreview["channel"];
    } | null;
    search_email?: string | null;
    search_phone?: string | null;
    event_count?: number;
    event_name?: string | null;
    event_date?: string | null;
    event_type?: string | null;
    preferred_date?: string | null;
    lead_event_type?: string | null;
  };

  const rows = (data.conversations ?? []) as PageRow[];
  let conversations: ConversationSummary[] = rows.map((r) => {
    const base = mapInboxRow(r);
    const meaningful = r.latest_meaningful_message
      ? {
          body: r.latest_meaningful_message.body,
          senderType: r.latest_meaningful_message.sender_type,
          sentAt: r.latest_meaningful_message.sent_at,
          channel: r.latest_meaningful_message.channel,
        }
      : null;
    return {
      ...base,
      latestMeaningfulMessage: meaningful,
      searchEmail: r.search_email ?? null,
      searchPhone: r.search_phone ?? null,
      eventCount: r.event_count ?? 0,
      eventName: r.event_name ?? null,
      eventDate: r.event_date ?? null,
      eventType: r.event_type ?? null,
      preferredDate: r.preferred_date ?? null,
      leadEventType: r.lead_event_type ?? null,
      conversationKind: "venue_couple",
    };
  });

  // Audience labels for private/selected threads (RPC predates audience_mode).
  if (conversations.length > 0) {
    const ids = conversations.map((c) => c.id);
    const { data: audienceRows } = await client
      .from("conversations")
      .select("id, audience_mode, title")
      .in("id", ids);
    const byId = new Map(
      ((audienceRows ?? []) as Array<{
        id: string;
        audience_mode: string | null;
        title: string | null;
      }>).map((r) => [r.id, r]),
    );
    conversations = conversations.map((c) => {
      const meta = byId.get(c.id);
      if (!meta) return c;
      return {
        ...c,
        audienceMode: meta.audience_mode ?? "relationship_shared",
        conversationTitle: meta.title ?? null,
      };
    });
  }

  let hasMore = !!data.has_more;
  let next = data.next_cursor as {
    last_message_at: string | null; id: string; sort_key?: string | null;
  } | null;

  // Booking stage uses authoritative Booking Journey. When filtering, keep
  // walking pages until we fill the requested limit or exhaust results —
  // never invent a second stage source in SQL.
  if (query.bookingStage) {
    const { enrichInboxBookingStages } = await import("@/lib/conversations/inbox-booking-stage");
    const want = query.limit ?? 40;
    const matched: ConversationSummary[] = [];
    let guard = 0;
    let cursorAt = query.cursorLastMessageAt ?? null;
    let cursorId = query.cursorId ?? null;
    let cursorSortKey = query.cursorSortKey ?? null;
    let batch = conversations;

    while (guard < 8) {
      guard += 1;
      const enriched = await enrichInboxBookingStages(batch);
      for (const c of enriched) {
        if (c.bookingStage === query.bookingStage) matched.push(c);
        if (matched.length >= want) break;
      }
      if (matched.length >= want) {
        hasMore = true;
        const last = matched[matched.length - 1]!;
        next = {
          last_message_at: last.lastMessageAt,
          id: last.id,
          sort_key: next?.sort_key ?? null,
        };
        break;
      }
      if (!hasMore || !next) {
        hasMore = false;
        next = null;
        break;
      }
      cursorAt = next.last_message_at;
      cursorId = next.id;
      cursorSortKey = next.sort_key ?? null;
      const more = await client.rpc("get_conversation_inbox_page", inboxPageRpcArgs({
        ...query,
        limit: want,
        cursorLastMessageAt: cursorAt,
        cursorId,
        cursorSortKey,
        bookingStage: null, // still applied in app via Booking Journey
      }));
      if (!more.data || "error" in more.data) break;
      hasMore = !!more.data.has_more;
      next = more.data.next_cursor as {
        last_message_at: string | null; id: string; sort_key?: string | null;
      } | null;
      batch = ((more.data.conversations ?? []) as PageRow[]).map((r) => {
        const base = mapInboxRow(r);
        const meaningful = r.latest_meaningful_message
          ? {
              body: r.latest_meaningful_message.body,
              senderType: r.latest_meaningful_message.sender_type,
              sentAt: r.latest_meaningful_message.sent_at,
              channel: r.latest_meaningful_message.channel,
            }
          : null;
        return {
          ...base,
          latestMeaningfulMessage: meaningful,
          searchEmail: r.search_email ?? null,
          searchPhone: r.search_phone ?? null,
          eventCount: r.event_count ?? 0,
          eventName: r.event_name ?? null,
          eventDate: r.event_date ?? null,
          eventType: r.event_type ?? null,
          preferredDate: r.preferred_date ?? null,
          leadEventType: r.lead_event_type ?? null,
        };
      });
      if (batch.length === 0) break;
    }
    conversations = matched.slice(0, want);
  }

  conversations = await enrichUnambiguousEventIds(client, conversations);
  conversations = await enrichInboxAttachmentCues(client, conversations);

  return {
    conversations,
    totalUnread: data.total_unread ?? 0,
    totalNeedsResponse: data.total_needs_response ?? 0,
    hasMore,
    nextCursor: next
      ? {
          lastMessageAt: next.last_message_at,
          id: next.id,
          sortKey: next.sort_key ?? null,
        }
      : null,
  };
}

/**
 * RPC page rows include event_count / name / date / type but not event id.
 * Fill eventId only when eventCount === 1 (same rule as enrichInboxForSearch).
 */
async function enrichUnambiguousEventIds(
  client: DbClient,
  conversations: ConversationSummary[],
): Promise<ConversationSummary[]> {
  const need = conversations.filter(
    (c) => c.eventCount === 1 && !!c.clientId && !c.eventId,
  );
  if (need.length === 0) return conversations;

  const clientIds = [...new Set(need.map((c) => c.clientId!))];
  const { data, error } = await client
    .from("events")
    .select("id, client_id")
    .in("client_id", clientIds);
  if (error) return conversations;

  const byClient = new Map<string, string[]>();
  for (const e of (data ?? []) as { id: string; client_id: string }[]) {
    const list = byClient.get(e.client_id) ?? [];
    list.push(e.id);
    byClient.set(e.client_id, list);
  }

  return conversations.map((c) => {
    if (c.eventCount !== 1 || !c.clientId || c.eventId) return c;
    const ids = byClient.get(c.clientId) ?? [];
    if (ids.length !== 1) return c;
    return { ...c, eventId: ids[0]! };
  });
}

async function enrichInboxAttachmentCues(
  client: DbClient,
  conversations: ConversationSummary[],
): Promise<ConversationSummary[]> {
  if (conversations.length === 0) return conversations;
  const ids = conversations.map((c) => c.id);
  const { data, error } = await client
    .from("conversation_messages")
    .select("conversation_id, conversation_message_attachments!inner(id)")
    .in("conversation_id", ids)
    .limit(5000);
  if (error) return conversations;
  const withFiles = new Set<string>();
  for (const row of (data ?? []) as { conversation_id: string }[]) {
    withFiles.add(row.conversation_id);
  }
  return conversations.map((c) => ({ ...c, hasAttachments: withFiles.has(c.id) }));
}

export async function getConversationInbox(
  client: DbClient,
): Promise<{ conversations: ConversationSummary[]; totalUnread: number }> {
  // Prefer paginated foundation; fall back to legacy full RPC if migration not applied yet.
  try {
    const page = await getConversationInboxPage(client, { limit: 40 });
    return { conversations: page.conversations, totalUnread: page.totalUnread };
  } catch {
    const { data, error } = await client.rpc("get_conversation_inbox");
    if (error) throw error;
    if (!data || "error" in data) return { conversations: [], totalUnread: 0 };
    const rows = (data.conversations ?? []) as InboxConversationRow[];
    const mapped = rows.map(mapInboxRow);
    const withMeaningful = await enrichInboxLatestMeaningful(client, mapped);
    const conversations = await enrichInboxForSearch(client, withMeaningful);
    return { conversations, totalUnread: data.total_unread ?? 0 };
  }
}

export async function getConversation(
  client: DbClient,
  conversationId: string,
): Promise<ConversationDetail | null> {
  const { data, error } = await client.rpc("get_conversation", { p_conversation_id: conversationId });
  if (error) throw error;
  if (!data || "error" in data) return null;
  type Row = {
    id: string; sender_type: ConversationMessage["senderType"]; channel: ConversationMessage["channel"];
    body: string; sent_at: string; venue_read_at: string | null; contact_read_at: string | null;
    status: string | null; failure_reason: string | null;
    channel_metadata: Record<string, unknown> | null;
    attachments: { id: string; fileUrl: string; fileName: string; fileSize: number | null; mimeType: string | null }[];
  };
  const { mapVenueAttachmentUrls } = await import("@/lib/conversations/attachment-access");
  const messages = ((data.messages ?? []) as Row[]).map((m): ConversationMessage => ({
    id: m.id, senderType: m.sender_type, channel: m.channel, body: m.body,
    sentAt: m.sent_at, venueReadAt: m.venue_read_at, contactReadAt: m.contact_read_at,
    status: m.status, failureReason: m.failure_reason,
    channelMetadata: m.channel_metadata ?? null,
    attachments: mapVenueAttachmentUrls(m.attachments ?? []),
  }));
  return {
    conversationId: data.conversation_id,
    messages,
    needsResponse: Boolean(data.needs_response),
  };
}

export async function clearConversationNeedsResponse(
  client: DbClient,
  conversationId: string,
): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await client.rpc("clear_conversation_needs_response", {
    p_conversation_id: conversationId,
  });
  if (error) throw error;
  if (!data || data.ok === false) {
    return { ok: false, error: data?.error ?? "Could not update Needs Response." };
  }
  return { ok: true };
}

/**
 * RC2 — every attachment across a Conversation, for the Relationship
 * Context Panel's "Files" list. A plain RLS-scoped read (the attachments
 * table's own policy already resolves back to conversation_messages.venue_id
 * = current_user_venue_id()) — no RPC needed, same reasoning as every other
 * narrow read in this file.
 */
export async function getConversationAttachments(
  client: DbClient,
  conversationId: string,
): Promise<{ id: string; fileUrl: string; fileName: string; fileSize: number | null; mimeType: string | null; sentAt: string }[]> {
  const { data, error } = await client
    .from("conversation_message_attachments")
    .select("id, file_url, file_name, file_size, mime_type, conversation_messages!inner(conversation_id, sent_at)")
    .eq("conversation_messages.conversation_id", conversationId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  type Row = { id: string; file_url: string; file_name: string; file_size: number | null; mime_type: string | null; conversation_messages: { sent_at: string } | { sent_at: string }[] };
  const { mapVenueAttachmentUrls } = await import("@/lib/conversations/attachment-access");
  return mapVenueAttachmentUrls(((data ?? []) as unknown as Row[]).map((r) => {
    const msg = Array.isArray(r.conversation_messages) ? r.conversation_messages[0] : r.conversation_messages;
    return { id: r.id, fileUrl: r.file_url, fileName: r.file_name, fileSize: r.file_size, mimeType: r.mime_type, sentAt: msg?.sent_at ?? "" };
  }));
}

/** RC2 — attaches an already-uploaded file to a message (venue side). */
export async function addConversationMessageAttachment(
  client: DbClient,
  messageId: string,
  file: { url: string; name: string; size?: number | null; mimeType?: string | null },
): Promise<{ ok: boolean; attachmentId?: string; error?: string }> {
  const { data, error } = await client.rpc("add_conversation_message_attachment", {
    p_message_id: messageId,
    p_file_url: file.url,
    p_file_name: file.name,
    p_file_size: file.size ?? null,
    p_mime_type: file.mimeType ?? null,
  });
  if (error) throw error;
  return { ok: data?.ok ?? false, attachmentId: data?.attachment_id, error: data?.error };
}

export async function sendConversationMessage(
  client: DbClient,
  conversationId: string,
  body: string,
  channel: string = "portal",
  providerId?: string | null,
  status?: string | null,
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const { data, error } = await client.rpc("send_conversation_message", {
    p_conversation_id: conversationId,
    p_body: body,
    p_channel: channel,
    p_provider_id: providerId ?? null,
    p_status: status ?? null,
  });
  if (error) throw error;
  return { ok: data?.ok ?? false, messageId: data?.message_id, error: data?.error };
}

/**
 * Resolves which Relationship a Conversation anchors to (Scheduled Sends,
 * 2026-07-14) — the inverse of getConversationIdForRelationship, needed
 * because scheduled_messages is stored per-relationship (matching
 * conversations itself) while the compose UI only knows its conversationId.
 */
export async function getRelationshipIdForConversation(
  client: DbClient,
  conversationId: string,
): Promise<string | null> {
  const { data } = await client.from("conversations")
    .select("relationship_id").eq("id", conversationId).maybeSingle<{ relationship_id: string | null }>();
  return data?.relationship_id ?? null;
}

/**
 * Assigned Coordinator (Communication Workspace Completion) — a plain
 * RLS-scoped update, same reasoning as every other narrow conversations
 * read/write in this file: the caller already has an authenticated venue
 * session, so no SECURITY DEFINER RPC is needed.
 */
export async function setConversationAssignedStaff(
  client: DbClient,
  conversationId: string,
  staffId: string | null,
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("conversations") as any)
    .update({ assigned_staff_id: staffId }).eq("id", conversationId);
  if (error) throw error;
}

/**
 * Resolves the phone number to text for a conversation's counterparty (SMS,
 * 2026-07-11). A Conversation always anchors to exactly one
 * venue_customer_relationship (never a vendor relationship, for this path) —
 * the relationship itself carries no phone, so this looks it up from
 * whichever of leads/clients is linked to that relationship. A plain
 * RLS-scoped read, not an RPC — matches getConversationIdForRelationship's
 * reasoning: the caller already has an authenticated venue session.
 */
export async function getConversationRecipientPhone(
  client: DbClient,
  conversationId: string,
): Promise<string | null> {
  const { data: convo } = await client.from("conversations")
    .select("relationship_id, event_vendor_assignment_id")
    .eq("id", conversationId)
    .maybeSingle<{ relationship_id: string | null; event_vendor_assignment_id: string | null }>();

  // RC2, Milestone 3 — a vendor-anchored Conversation has no relationship_id;
  // its counterparty's phone lives on the vendor itself, reached through the
  // event assignment this Conversation is anchored to.
  if (convo?.event_vendor_assignment_id) {
    const { data } = await client.from("event_vendor_assignments")
      .select("vendors(phone)").eq("id", convo.event_vendor_assignment_id)
      .maybeSingle<{ vendors: { phone: string | null } | { phone: string | null }[] | null }>();
    const vendor = Array.isArray(data?.vendors) ? data.vendors[0] : data?.vendors;
    return vendor?.phone ?? null;
  }

  if (!convo?.relationship_id) return null;

  const { data: lead } = await client.from("leads")
    .select("phone").eq("relationship_id", convo.relationship_id).maybeSingle<{ phone: string | null }>();
  if (lead?.phone) return lead.phone;

  const { data: client_ } = await client.from("clients")
    .select("phone").eq("relationship_id", convo.relationship_id).maybeSingle<{ phone: string | null }>();
  return client_?.phone ?? null;
}

/**
 * Resolves the email address to send to for a conversation's counterparty.
 * Vendor conversations use the vendor email. Relationship conversations use
 * the current primary identity: the client, lead, or relationship row whose
 * email was written most recently. A stale client created earlier must not
 * override a lead email that was saved later.
 */
export async function getConversationRecipientEmail(
  client: DbClient,
  conversationId: string,
): Promise<string | null> {
  const { data: convo } = await client.from("conversations")
    .select("relationship_id, event_vendor_assignment_id")
    .eq("id", conversationId)
    .maybeSingle<{ relationship_id: string | null; event_vendor_assignment_id: string | null }>();

  // RC2, Milestone 3 — vendor-anchored Conversation: same reasoning as
  // getConversationRecipientPhone above.
  if (convo?.event_vendor_assignment_id) {
    const { data } = await client.from("event_vendor_assignments")
      .select("vendors(email)").eq("id", convo.event_vendor_assignment_id)
      .maybeSingle<{ vendors: { email: string | null } | { email: string | null }[] | null }>();
    const vendor = Array.isArray(data?.vendors) ? data.vendors[0] : data?.vendors;
    return vendor?.email ?? null;
  }

  if (!convo?.relationship_id) return null;

  const { chooseCurrentRecipientEmail } = await import("@/lib/conversations/recipient-email");
  const { data: booked } = await client.from("clients")
    .select("email, updated_at")
    .eq("relationship_id", convo.relationship_id)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ email: string | null; updated_at: string | null }>();

  const { data: lead } = await client.from("leads")
    .select("email, updated_at")
    .eq("relationship_id", convo.relationship_id)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ email: string | null; updated_at: string | null }>();

  const { data: relationship } = await client.from("venue_customer_relationships")
    .select("email, updated_at")
    .eq("id", convo.relationship_id)
    .maybeSingle<{ email: string | null; updated_at: string | null }>();

  return chooseCurrentRecipientEmail({
    client: booked ? { email: booked.email, updatedAt: booked.updated_at } : null,
    lead: lead ? { email: lead.email, updatedAt: lead.updated_at } : null,
    relationship: relationship ? { email: relationship.email, updatedAt: relationship.updated_at } : null,
  });
}

function coupleDisplayName(row: {
  first_name: string | null;
  last_name: string | null;
  partner_first_name: string | null;
} | null): string | null {
  if (!row?.first_name) return null;
  const primary = [row.first_name, row.last_name].filter(Boolean).join(" ");
  return row.partner_first_name ? `${primary} & ${row.partner_first_name}` : primary;
}

export async function getConversationComposeFacts(
  client: DbClient,
  conversationId: string,
): Promise<{
  displayName: string | null;
  conversationKind: ConversationKind | null;
  audienceMode: string | null;
  audienceRecipients: Array<{ label: string; email: string | null }>;
  recipientEmail: string | null;
  recipientPhone: string | null;
  portalReady: boolean;
} | null> {
  const { data: convo } = await client.from("conversations")
    .select("conversation_kind, relationship_id, event_vendor_assignment_id, audience_mode, title")
    .eq("id", conversationId)
    .maybeSingle<{
      conversation_kind: ConversationKind | null;
      relationship_id: string | null;
      event_vendor_assignment_id: string | null;
      audience_mode: string | null;
      title: string | null;
    }>();
  if (!convo) return null;

  const audienceMode = convo.audience_mode ?? "relationship_shared";
  let audienceRecipients: Array<{ label: string; email: string | null }> = [];
  let recipientEmail: string | null = null;
  let recipientPhone: string | null = null;

  if (audienceMode === "selected_participants") {
    const { resolveActiveParticipantAudience } = await import(
      "@/lib/conversations/participant-emails"
    );
    audienceRecipients = await resolveActiveParticipantAudience(client, conversationId);
    recipientEmail = audienceRecipients.map((r) => r.email).filter(Boolean)[0] ?? null;
    recipientPhone = await getConversationRecipientPhone(client, conversationId);
  } else {
    [recipientEmail, recipientPhone] = await Promise.all([
      getConversationRecipientEmail(client, conversationId),
      getConversationRecipientPhone(client, conversationId),
    ]);
  }

  let displayName: string | null = null;
  if (convo.event_vendor_assignment_id) {
    const { data } = await client.from("event_vendor_assignments")
      .select("vendors(business_name)")
      .eq("id", convo.event_vendor_assignment_id)
      .maybeSingle<{ vendors: { business_name: string | null } | { business_name: string | null }[] | null }>();
    const vendor = Array.isArray(data?.vendors) ? data.vendors[0] : data?.vendors;
    displayName = vendor?.business_name ?? null;
  } else if (convo.relationship_id) {
    const { data: booked } = await client.from("clients")
      .select("first_name, last_name, partner_first_name")
      .eq("relationship_id", convo.relationship_id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ first_name: string | null; last_name: string | null; partner_first_name: string | null }>();
    displayName = coupleDisplayName(booked);
    if (!displayName) {
      const { data: lead } = await client.from("leads")
        .select("first_name, last_name, partner_first_name")
        .eq("relationship_id", convo.relationship_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle<{ first_name: string | null; last_name: string | null; partner_first_name: string | null }>();
      displayName = coupleDisplayName(lead);
    }
    if (audienceMode === "selected_participants") {
      const selectedLabel = audienceRecipients.map((r) => r.label).filter(Boolean).join(", ");
      displayName = convo.title?.trim()
        || selectedLabel
        || displayName;
    }
  }

  let portalReady = false;
  if (convo.relationship_id && convo.conversation_kind === "venue_couple") {
    const { data: clients } = await client.from("clients")
      .select("id")
      .eq("relationship_id", convo.relationship_id);
    const clientIds = ((clients ?? []) as { id: string }[]).map((row) => row.id);
    if (clientIds.length > 0) {
      const { data: sessions } = await client.from("client_portal_sessions")
        .select("id")
        .in("client_id", clientIds)
        .eq("access_level", "couple")
        .limit(1);
      portalReady = Boolean((sessions ?? []).length);
    }
  }

  return {
    displayName,
    conversationKind: convo.conversation_kind,
    audienceMode,
    audienceRecipients,
    recipientEmail,
    recipientPhone,
    portalReady,
  };
}

/**
 * Program 2 Phase 2B — resolves the one Conversation for a Relationship,
 * for surfaces (like the Lead/Client detail page) that already know which
 * relationship they're looking at and just need its conversation_id. A
 * plain RLS-scoped table read, not an RPC — the caller already has an
 * authenticated venue session, so there's nothing a SECURITY DEFINER
 * function would add here.
 */
export async function getConversationIdForRelationship(
  client: DbClient,
  relationshipId: string,
): Promise<string | null> {
  // Venue Network: relationship_id alone is ambiguous (venue_couple vs inquiry).
  // Relationship SMS / customer threads always resolve to venue_couple.
  return findVenueCoupleConversationId(client, relationshipId);
}

export async function getConversationUnreadCount(client: DbClient): Promise<number> {
  const { data, error } = await client.rpc("get_conversation_unread_count");
  if (error) throw error;
  return data?.count ?? 0;
}

export async function getPortalConversation(
  client: DbClient,
  token: string,
  options?: { markRead?: boolean; conversationId?: string | null },
): Promise<PortalConversationDetail | { error: string }> {
  const args: Record<string, unknown> = {
    p_token: token,
    p_mark_read: options?.markRead !== false,
    // Always sent: the database also has a version without it, and refuses to
    // choose between the two when it is left out.
    p_conversation_id: options?.conversationId ?? null,
  };
  const { data, error } = await client.rpc("get_portal_conversation", args);
  if (error) throw error;
  if (!data || data.error) return { error: data?.error ?? "unknown_error" };
  type Row = {
    id: string; sender_type: PortalConversationMessage["senderType"]; channel?: string;
    body: string; sent_at: string;
    contact_read_at: string | null; venue_read_at: string | null;
    attachments: { id: string; fileUrl: string; fileName: string; fileSize: number | null; mimeType: string | null }[];
  };
  const { mapPortalAttachmentUrls } = await import("@/lib/conversations/attachment-access");
  const messages = ((data.messages ?? []) as Row[]).map((m): PortalConversationMessage => ({
    id: m.id,
    senderType: m.sender_type,
    channel: (m.channel as PortalConversationMessage["channel"]) || "portal",
    body: m.body,
    sentAt: m.sent_at,
    contactReadAt: m.contact_read_at,
    venueReadAt: m.venue_read_at,
    attachments: mapPortalAttachmentUrls(m.attachments ?? [], token),
  }));
  return {
    conversationId: data.conversation_id,
    messages,
    audienceMode: data.audience_mode ?? null,
    title: data.title ?? null,
  };
}

export async function listPortalConversations(
  client: DbClient,
  token: string,
): Promise<{ conversations: import("@/lib/conversations/types").PortalConversationListItem[] } | { error: string }> {
  const { data, error } = await client.rpc("list_portal_conversations", { p_token: token });
  if (error) throw error;
  if (!data || data.error) return { error: data?.error ?? "unknown_error" };
  const rows = (data.conversations ?? []) as Array<{
    conversation_id: string;
    audience_mode: string;
    title: string | null;
    contact_unread: number;
    latest_body: string | null;
    sort_at: string | null;
  }>;
  return {
    conversations: rows.map((r) => ({
      conversationId: r.conversation_id,
      audienceMode: r.audience_mode ?? "relationship_shared",
      title: r.title,
      contactUnread: r.contact_unread ?? 0,
      latestBody: r.latest_body,
      lastMessageAt: r.sort_at,
    })),
  };
}

export async function sendPortalConversationMessage(
  client: DbClient,
  token: string,
  body: string,
  hasAttachment = false,
  conversationId?: string | null,
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const args: Record<string, unknown> = {
    p_token: token,
    p_body: body,
    p_has_attachment: hasAttachment,
    p_conversation_id: conversationId ?? null,
  };
  const { data, error } = await client.rpc("send_portal_conversation_message", args);
  if (error) throw error;
  return { ok: data?.ok ?? false, messageId: data?.message_id, error: data?.error };
}

/** RC2 — attaches an already-uploaded file to a message (portal/couple side). */
export async function addPortalConversationMessageAttachment(
  client: DbClient,
  token: string,
  messageId: string,
  file: { url: string; name: string; size?: number | null; mimeType?: string | null },
): Promise<{ ok: boolean; attachmentId?: string; error?: string }> {
  const { data, error } = await client.rpc("add_portal_conversation_message_attachment", {
    p_token: token,
    p_message_id: messageId,
    p_file_url: file.url,
    p_file_name: file.name,
    p_file_size: file.size ?? null,
    p_mime_type: file.mimeType ?? null,
  });
  if (error) throw error;
  return { ok: data?.ok ?? false, attachmentId: data?.attachment_id, error: data?.error };
}

// ── RC2, Milestone 3 — vendor conversations (event-anchored) ────────────────

/**
 * Resolves an event-vendor-assignment's Conversation id (venue side) — the
 * vendor-scoped analogue of getConversationIdForRelationship, for the
 * "Message [Vendor]" affordance inside an Event's vendor-assignment view.
 */
export async function getConversationIdForEventVendorAssignment(
  client: DbClient,
  assignmentId: string,
): Promise<string | null> {
  const { data, error } = await client.rpc("get_conversation_id_for_event_vendor_assignment", {
    p_assignment_id: assignmentId,
  });
  if (error) throw error;
  return data ?? null;
}

type RollupRow = {
  conversation_id: string; event_id: string; event_name: string; event_date: string | null;
  last_message_at: string | null; venue_unread: number;
  latest_message: { body: string; sender_type: ConversationMessagePreview["senderType"]; sent_at: string } | null;
};

function mapRollupRow(r: RollupRow): VendorRollupConversation {
  return {
    conversationId: r.conversation_id,
    eventId: r.event_id,
    eventName: r.event_name,
    eventDate: r.event_date,
    lastMessageAt: r.last_message_at,
    venueUnread: r.venue_unread,
    latestMessage: r.latest_message
      ? { body: r.latest_message.body, senderType: r.latest_message.sender_type, sentAt: r.latest_message.sent_at, channel: "portal" }
      : null,
  };
}

/** Venue side — "every conversation we've ever had with this vendor," for the Vendor detail page. */
export async function getVendorRelationshipRollup(
  client: DbClient,
  vendorRelationshipId: string,
): Promise<VendorRollupConversation[]> {
  const { data, error } = await client.rpc("get_vendor_relationship_rollup", {
    p_vendor_relationship_id: vendorRelationshipId,
  });
  if (error) throw error;
  if (!data || "error" in data) return [];
  return ((data.conversations ?? []) as RollupRow[]).map(mapRollupRow);
}

type VendorInboxRow = {
  conversation_id: string; event_id: string | null; event_name: string | null; event_date: string | null;
  last_message_at: string | null; contact_unread: number;
  conversation_kind: "venue_vendor" | "couple_vendor" | "couple_vendor_inquiry";
  counterparty_label: "Venue" | "Couple";
  venue_name: string | null;
  couple_name: string | null;
  latest_message: { body: string; sender_type: ConversationMessagePreview["senderType"]; sent_at: string } | null;
};

/** Vendor side — the vendor portal's Messages inbox (Venue + Couple threads). */
export async function getVendorConversationInbox(
  client: DbClient,
): Promise<{ conversations: VendorConversationSummary[]; totalUnread: number }> {
  const { data, error } = await client.rpc("get_vendor_conversation_inbox");
  // Soft-fail: vendor layout loads this on every navigation / server-action refresh.
  if (error) {
    console.error("[getVendorConversationInbox]", error.message);
    return { conversations: [], totalUnread: 0 };
  }
  if (!data || "error" in data) return { conversations: [], totalUnread: 0 };
  const rows = (data.conversations ?? []) as VendorInboxRow[];
  return {
    conversations: rows.map((r): VendorConversationSummary => ({
      conversationId: r.conversation_id, eventId: r.event_id, eventName: r.event_name, eventDate: r.event_date,
      lastMessageAt: r.last_message_at, contactUnread: r.contact_unread,
      conversationKind: (r.conversation_kind ?? "venue_vendor") as VendorConversationSummary["conversationKind"],
      counterpartyLabel: r.counterparty_label
        ?? (r.conversation_kind === "couple_vendor" || r.conversation_kind === "couple_vendor_inquiry"
          ? "Couple"
          : "Venue"),
      venueName: r.venue_name ?? null,
      coupleName: r.couple_name ?? null,
      latestMessage: r.latest_message
        ? { body: r.latest_message.body, senderType: r.latest_message.sender_type, sentAt: r.latest_message.sent_at, channel: "portal" }
        : null,
    })),
    totalUnread: data.total_unread ?? 0,
  };
}

export async function getVendorConversation(
  client: DbClient,
  conversationId: string,
): Promise<VendorConversationDetail | null> {
  const { data, error } = await client.rpc("get_vendor_conversation", { p_conversation_id: conversationId });
  if (error) throw error;
  if (!data || "error" in data) return null;
  type Row = {
    id: string; sender_type: VendorConversationMessage["senderType"]; body: string; sent_at: string;
    contact_read_at: string | null; venue_read_at: string | null;
    attachments: { id: string; fileUrl: string; fileName: string; fileSize: number | null; mimeType: string | null }[];
  };
  const kind = (data.conversation_kind as VendorConversationDetail["conversationKind"]) ?? null;
  const messages = ((data.messages ?? []) as Row[]).map((m): VendorConversationMessage => ({
    id: m.id, senderType: m.sender_type, body: m.body, sentAt: m.sent_at,
    contactReadAt: m.contact_read_at, venueReadAt: m.venue_read_at,
    attachments: m.attachments ?? [],
  }));
  const inquiryCtx = (data.inquiry_context ?? {}) as Record<string, unknown>;
  return {
    conversationId: data.conversation_id,
    conversationKind: kind,
    eventName: typeof inquiryCtx.eventType === "string" ? inquiryCtx.eventType : null,
    venueName: typeof inquiryCtx.venueName === "string" ? inquiryCtx.venueName : null,
    coupleName: typeof inquiryCtx.coupleName === "string" ? inquiryCtx.coupleName : null,
    counterpartyLabel:
      kind === "couple_vendor" || kind === "couple_vendor_inquiry"
        ? "Couple"
        : kind === "venue_vendor"
          ? "Venue"
          : null,
    messages,
  };
}

export async function sendVendorConversationMessage(
  client: DbClient,
  conversationId: string,
  body: string,
  hasAttachment = false,
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const { data, error } = await client.rpc("send_vendor_conversation_message", {
    p_conversation_id: conversationId, p_body: body, p_has_attachment: hasAttachment,
  });
  if (error) throw error;
  return { ok: data?.ok ?? false, messageId: data?.message_id, error: data?.error };
}

/** Sprint 1 — attaches an already-uploaded file to a vendor message. */
export async function addVendorConversationMessageAttachment(
  client: DbClient,
  messageId: string,
  file: { url: string; name: string; size?: number | null; mimeType?: string | null },
): Promise<{ ok: boolean; attachmentId?: string; error?: string }> {
  const { data, error } = await client.rpc("add_vendor_conversation_message_attachment", {
    p_message_id: messageId,
    p_file_url: file.url,
    p_file_name: file.name,
    p_file_size: file.size ?? null,
    p_mime_type: file.mimeType ?? null,
  });
  if (error) throw error;
  return { ok: data?.ok ?? false, attachmentId: data?.attachment_id, error: data?.error };
}

// ── Couple ↔ vendor (portal token) ────────────────────────────────────────────

export async function getPortalCoupleVendorConversations(
  client: DbClient,
  token: string,
  clientId: string,
): Promise<{ conversations: PortalCoupleVendorConversationSummary[]; totalUnread: number }> {
  const { data, error } = await client.rpc("get_portal_couple_vendor_conversations", {
    p_access_token: token,
    p_client_id: clientId,
  });
  if (error) throw error;
  if (!data || "error" in data) return { conversations: [], totalUnread: 0 };
  type Row = {
    conversation_id: string; assignment_id: string; vendor_id: string;
    vendor_name: string; vendor_category: string | null;
    last_message_at: string | null; couple_unread: number;
    latest_message: { body: string; sender_type: ConversationMessagePreview["senderType"]; sent_at: string } | null;
  };
  const rows = (data.conversations ?? []) as Row[];
  return {
    conversations: rows.map((r): PortalCoupleVendorConversationSummary => ({
      conversationId: r.conversation_id,
      assignmentId: r.assignment_id,
      vendorId: r.vendor_id,
      vendorName: r.vendor_name,
      vendorCategory: r.vendor_category,
      lastMessageAt: r.last_message_at,
      coupleUnread: r.couple_unread ?? 0,
      latestMessage: r.latest_message
        ? { body: r.latest_message.body, senderType: r.latest_message.sender_type, sentAt: r.latest_message.sent_at, channel: "portal" }
        : null,
    })),
    totalUnread: data.total_unread ?? 0,
  };
}

export async function getPortalCoupleVendorConversation(
  client: DbClient,
  token: string,
  clientId: string,
  conversationId: string,
): Promise<PortalCoupleVendorConversationDetail | { error: string }> {
  const { data, error } = await client.rpc("get_portal_couple_vendor_conversation", {
    p_access_token: token,
    p_client_id: clientId,
    p_conversation_id: conversationId,
  });
  if (error) throw error;
  if (!data || "error" in data) return { error: data?.error ?? "not_found" };
  type Row = {
    id: string; sender_type: PortalConversationMessage["senderType"]; channel?: string;
    body: string; sent_at: string;
    contact_read_at: string | null; venue_read_at: string | null;
    attachments: { id: string; fileUrl: string; fileName: string; fileSize: number | null; mimeType: string | null }[];
  };
  return {
    conversationId: data.conversation_id,
    vendorName: data.vendor_name ?? "Vendor",
    messages: ((data.messages ?? []) as Row[]).map((m): PortalConversationMessage => ({
      id: m.id,
      senderType: m.sender_type,
      channel: (m.channel as PortalConversationMessage["channel"]) || "portal",
      body: m.body,
      sentAt: m.sent_at,
      contactReadAt: m.contact_read_at,
      venueReadAt: m.venue_read_at,
      attachments: m.attachments ?? [],
    })),
  };
}

export async function sendPortalCoupleVendorMessage(
  client: DbClient,
  token: string,
  clientId: string,
  conversationId: string,
  body: string,
  hasAttachment = false,
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const { data, error } = await client.rpc("send_portal_couple_vendor_message", {
    p_access_token: token,
    p_client_id: clientId,
    p_conversation_id: conversationId,
    p_body: body,
    p_has_attachment: hasAttachment,
  });
  if (error) throw error;
  return { ok: data?.ok ?? false, messageId: data?.message_id, error: data?.error };
}
