"use client";

/**
 * RelationshipConversationTab — Lead/Client Detail "Conversation" tab.
 * When relationshipId is known, uses multi-conversation panel (shared + selected).
 * Falls back to a single ConversationThread for legacy callers.
 */
import { ConversationThread } from "@/components/conversations/conversation-thread";
import {
  RelationshipConversationsPanel,
  type ParticipantOption,
  type RelationshipConversationRow,
} from "@/components/conversations/relationship-conversations-panel";
import type { ConversationSummary } from "@/lib/conversations/types";

export function RelationshipConversationTab({
  conversationId,
  relationshipId = null,
  conversations,
  participantOptions,
  leadId = null,
  clientId = null,
  eventId = null,
  eventCount,
  initialBody,
  initialSubject,
  onAuthoritativeSendSuccess,
}: {
  conversationId: string | null;
  relationshipId?: string | null;
  conversations?: RelationshipConversationRow[];
  participantOptions?: ParticipantOption[];
  leadId?: string | null;
  clientId?: string | null;
  eventId?: string | null;
  eventCount?: number;
  initialBody?: string;
  initialSubject?: string;
  onAuthoritativeSendSuccess?: () => Promise<void> | void;
}) {
  if (relationshipId) {
    return (
      <RelationshipConversationsPanel
        relationshipId={relationshipId}
        initialConversations={conversations}
        participantOptions={participantOptions}
        leadId={leadId}
        clientId={clientId}
        eventId={eventId}
        eventCount={eventCount}
        initialBody={initialBody}
        initialSubject={initialSubject}
        onAuthoritativeSendSuccess={onAuthoritativeSendSuccess}
      />
    );
  }

  if (!conversationId) {
    return (
      <div
        className="flex h-40 flex-col items-center justify-center gap-1 px-4 text-center text-sm text-muted-foreground"
        data-htc-start-conversation-empty="true"
      >
        <p className="font-medium text-foreground">No conversation yet</p>
        <p>Open this record from a lead or client with a relationship to start messaging.</p>
      </div>
    );
  }

  const resolvedEventCount =
    eventCount ?? (eventId ? 1 : undefined);
  const unambiguousEventId =
    resolvedEventCount === 1 ? (eventId ?? null) : null;

  const summary: ConversationSummary | undefined =
    leadId || clientId || unambiguousEventId
      ? {
          id: conversationId,
          relationshipId: "",
          displayName: null,
          lastMessageAt: null,
          venueUnread: 0,
          contactUnread: 0,
          latestMessage: null,
          assignedStaffId: null,
          assignedStaffName: null,
          leadId: leadId ?? null,
          clientId: clientId ?? null,
          eventCount: resolvedEventCount,
          eventId: unambiguousEventId,
        }
      : undefined;

  return (
    <div className="flex min-h-[min(70svh,44rem)] flex-col overflow-hidden rounded-sm border border-border bg-card">
      <ConversationThread
        conversationId={conversationId}
        showHeader={false}
        summary={summary}
        initialBody={initialBody}
        initialSubject={initialSubject}
        onAuthoritativeSendSuccess={onAuthoritativeSendSuccess}
      />
    </div>
  );
}
