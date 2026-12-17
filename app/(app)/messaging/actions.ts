"use server";

import { revalidatePath } from "next/cache";

import * as conversations from "@/lib/conversations/service";
import type { ConversationComposeContext, ConversationDetail, ConversationSendPreview, ConversationSummary, SendMessageResult } from "@/lib/conversations/types";
import { getActiveEnrollmentsForRelationship } from "@/lib/message-sequences/service";
import type { SequenceEnrollment } from "@/lib/message-sequences/types";
import { getTemplates } from "@/lib/message-templates/service";
import type { MessageTemplate } from "@/lib/message-templates/types";
import * as scheduledMessages from "@/lib/scheduled-messages/service";
import type {
  ScheduleMessageResult, ScheduledMessage, ScheduledMessageActionResult, ScheduledMessageChannel,
} from "@/lib/scheduled-messages/types";
import { getCommunicationReadiness, sendTestEmail, sendTestSms } from "@/lib/communication/readiness";
import type { CommunicationReadiness, TestSendResult } from "@/lib/communication/readiness";
import { getMessageTimeline } from "@/lib/communication/timeline";
import type { TimelineStep } from "@/lib/communication/timeline";
import { getRelationshipContext } from "@/lib/conversations/context";
import type { RelationshipContext } from "@/lib/conversations/context";
import { getActivityTimelineForLeadOrClient } from "@/lib/activity-timeline/service";
import type { ActivityTimelineEvent } from "@/lib/activity-timeline/types";
import { inboxWorkingCategory } from "@/lib/conversations/inbox-working-population";

// ---- Conversation actions ----------------------------------------------------

export async function getConversationInboxAction(): Promise<{ conversations: ConversationSummary[]; totalUnread: number }> {
  return conversations.getConversationInbox();
}

export async function getConversationInboxPageAction(
  query: import("@/lib/conversations/repository").InboxPageQuery = {},
): Promise<import("@/lib/conversations/repository").InboxPageResult> {
  return conversations.getConversationInboxPage(query);
}

/** Searchable specific-event lookup for Inbox (secondary to type/date). */
export async function searchInboxFilterEventsAction(query: string): Promise<Array<{
  id: string;
  name: string;
  eventDate: string | null;
  status: string;
}>> {
  return conversations.searchInboxFilterEvents(query);
}

/** Venue-scoped lead/client people search for Inbox partial queries. */
export async function searchInboxPeopleAction(
  query: string,
): Promise<import("@/lib/conversations/inbox-people-search").InboxPersonResult[]> {
  return conversations.searchInboxPeople(query);
}

/** Ensure Couple (shared) thread exists so Inbox can open compose without sending. */
export async function ensureSharedRelationshipConversationAction(
  relationshipId: string,
): Promise<Awaited<ReturnType<typeof conversations.ensureSharedRelationshipConversation>>> {
  return conversations.ensureSharedRelationshipConversation(relationshipId);
}

export async function getInboxFilterEventLabelAction(eventId: string): Promise<string | null> {
  return conversations.getInboxFilterEventLabel(eventId);
}

export async function getConversationAction(conversationId: string): Promise<ConversationDetail | null> {
  return conversations.getConversation(conversationId);
}

/** Explicit dismissal: Needs Response → cleared. Does not change unread/read. */
export async function clearConversationNeedsResponseAction(
  conversationId: string,
): Promise<{ ok: boolean; error?: string }> {
  const result = await conversations.clearConversationNeedsResponse(conversationId);
  if (result.ok) revalidatePath("/messaging");
  return result;
}

export async function getConversationComposeContextAction(
  conversationId: string,
): Promise<ConversationComposeContext | null> {
  return conversations.getConversationComposeContext(conversationId);
}

/** Resolve Inbox category for deep links (?conversation=). */
export async function resolveInboxCategoryAction(
  conversationId: string,
): Promise<"leads" | "clients" | "vendors"> {
  const { createClient } = await import("@/integrations/supabase/server");
  const supabase = await createClient();
  const { data } = await supabase
    .from("conversations")
    .select("conversation_kind, relationship_id")
    .eq("id", conversationId)
    .maybeSingle<{
      conversation_kind: string | null;
      relationship_id: string | null;
    }>();
  if (!data) return "leads";
  if (!data.relationship_id) {
    const category = inboxWorkingCategory({
      conversationKind: data.conversation_kind,
      hasLead: false,
    });
    return category === "vendors" ? "vendors" : "leads";
  }
  const { data: lead } = await supabase
    .from("leads")
    .select("sales_stage")
    .eq("relationship_id", data.relationship_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ sales_stage: string | null }>();
  const { data: client } = await supabase
    .from("clients")
    .select("id, status, lifecycle_booked_at")
    .eq("relationship_id", data.relationship_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string; status: string | null; lifecycle_booked_at: string | null }>();
  let hasBookedEvent = false;
  if (client && client.status !== "cancelled" && !client.lifecycle_booked_at) {
    const { data: event } = await supabase
      .from("events")
      .select("id")
      .eq("client_id", client.id)
      .not("booked_at", "is", null)
      .neq("status", "cancelled")
      .limit(1)
      .maybeSingle<{ id: string }>();
    hasBookedEvent = Boolean(event);
  }
  const category = inboxWorkingCategory({
    conversationKind: data.conversation_kind,
    salesStage: lead?.sales_stage,
    hasLead: Boolean(lead),
    clientStatus: client?.status,
    lifecycleBookedAt: client?.lifecycle_booked_at,
    hasBookedEvent,
  });
  if (category === "vendors" || category === "leads" || category === "clients") return category;
  // Lost, cancelled, and incomplete threads stay on the relationship record.
  // They are not an active Inbox tab.
  return "leads";
}

export async function previewConversationSendAction(
  conversationId: string,
  body: string,
  emailSubject?: string,
): Promise<ConversationSendPreview> {
  return conversations.previewConversationSend(conversationId, body, emailSubject);
}

export async function sendConversationMessageAction(
  conversationId: string,
  body: string,
  channel: string,
  emailSubject?: string,
  hasAttachment = false,
  attachments: Array<{
    url: string;
    name: string;
    size?: number | null;
    mimeType?: string | null;
    /** Present when the file came from Library → Documents (no duplicate Documents row). */
    libraryDocumentId?: string | null;
  }> = [],
): Promise<SendMessageResult> {
  // P0: do NOT revalidate the /messaging route on the hot send path.
  // Full-route revalidation aborts in-flight Server Actions / RSC fetches and
  // can leave the composer stuck on "Sending…" after the email already went out.
  // The client reconciles the thread from the returned messageId (and a
  // separate getConversation refresh that must not gate send success).
  return conversations.sendConversationMessage(
    conversationId, body, channel, emailSubject, hasAttachment, attachments,
  );
}

/** RC2 — attaches an already-uploaded file to a message. */
export async function addConversationMessageAttachmentAction(
  messageId: string,
  file: { url: string; name: string; size?: number | null; mimeType?: string | null },
): Promise<{ ok: boolean; message?: string }> {
  const result = await conversations.addConversationMessageAttachment(messageId, file);
  if (result.ok) revalidatePath("/messaging");
  return result;
}

export async function setConversationAssignedStaffAction(conversationId: string, staffId: string | null): Promise<void> {
  await conversations.setConversationAssignedStaff(conversationId, staffId);
  revalidatePath("/messaging");
}

/** Active Automations for the Conversation Workspace (Communication Workspace Completion) — read-only, never mutates Automations. */
export async function getActiveEnrollmentsForConversationAction(relationshipId: string): Promise<SequenceEnrollment[]> {
  return getActiveEnrollmentsForRelationship(relationshipId);
}

/** RC2 — Relationship Context Panel: linked Requests + recent activity. */
export async function getRelationshipContextAction(leadId: string | null, clientId: string | null): Promise<RelationshipContext> {
  return getRelationshipContext(leadId, clientId);
}

/** RC2 — Relationship Context Panel's "Files" tab. */
export async function getConversationAttachmentsAction(conversationId: string) {
  return conversations.getConversationAttachments(conversationId);
}

/** RC2, Milestone 4 — the full, uncapped Activity Timeline (Lead/Client "Activity" tab). */
export async function getActivityTimelineAction(leadId: string | null, clientId: string | null): Promise<ActivityTimelineEvent[]> {
  return getActivityTimelineForLeadOrClient(leadId, clientId);
}

// ---- Communication Platform Phase 2 — Scheduled Sends -----------------------

export async function getComposeTemplatesAction(): Promise<MessageTemplate[]> {
  return getTemplates();
}

export async function scheduleMessageAction(
  conversationId: string,
  templateId: string | null,
  channel: ScheduledMessageChannel,
  emailSubject: string,
  body: string,
  scheduledFor: string,
): Promise<ScheduleMessageResult> {
  const result = await scheduledMessages.scheduleMessageForConversation(
    conversationId, templateId, channel, emailSubject, body, scheduledFor,
  );
  if (result.ok) revalidatePath("/messaging");
  return result;
}

export async function getScheduledForConversationAction(conversationId: string): Promise<ScheduledMessage[]> {
  return scheduledMessages.getScheduledForConversation(conversationId);
}

export async function cancelScheduledMessageAction(id: string): Promise<ScheduledMessageActionResult> {
  const result = await scheduledMessages.cancelScheduledMessage(id);
  if (result.ok) revalidatePath("/messaging");
  return result;
}

/** "Scheduled Today" tile on the Communication Dashboard. */
export async function getScheduledCountForTodayAction(): Promise<number> {
  return scheduledMessages.getScheduledCountForToday();
}

// ── Communication Trust Experience, Phase 6 — Communication Readiness ────────

export async function getCommunicationReadinessAction(): Promise<CommunicationReadiness> {
  return getCommunicationReadiness();
}

export async function sendTestEmailAction(): Promise<TestSendResult> {
  return sendTestEmail();
}

export async function sendTestSmsAction(): Promise<TestSendResult> {
  return sendTestSms();
}

// ── Communication Trust Experience — Message Timeline ────────────────────────

export async function getMessageTimelineAction(messageId: string, source: "legacy" | "conversation"): Promise<TimelineStep[]> {
  return getMessageTimeline(messageId, source);
}
