"use client";

/**
 * Multi-conversation list under a Relationship — Shared + Selected threads.
 * Everyday path stays one click on Shared; New conversation picks participants.
 * Used by Lead/Client Conversation tabs and the main Inbox detail pane.
 */
import * as React from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { ConversationThread } from "@/components/conversations/conversation-thread";
import {
  OUTBOUND_CHANNEL_LABEL,
  OUTBOUND_CHANNELS,
  type OutboundChannel,
} from "@/lib/conversations/channels";
import {
  newConversationChannelDisabled,
  newConversationEmailReady,
  type NewConversationChannelReadiness,
} from "@/lib/conversations/new-conversation-channel-readiness";
import {
  canSendFirstMessage,
  canSendFirstMessageOnChannel,
} from "@/lib/conversations/new-conversation-first-message";
import type { ConversationMessagePreview, ConversationSummary } from "@/lib/conversations/types";
import type { StaffMember } from "@/lib/team/types";

export type RelationshipConversationRow = {
  id: string;
  audienceMode: string;
  title: string | null;
  lastMessageAt: string | null;
  venueUnread: number;
};

export type ParticipantOption = {
  participantType: "lead_or_client" | "contact";
  participantId: string;
  label: string;
  hasEmail?: boolean;
};

function badge(mode: string): string {
  if (mode === "relationship_shared") return "Shared";
  return "Selected";
}

function threadLabel(c: RelationshipConversationRow): string {
  if (c.title?.trim()) return c.title.trim();
  if (c.audienceMode === "relationship_shared") return "Couple (shared)";
  return "Selected participants";
}

export function RelationshipConversationsPanel({
  relationshipId,
  initialConversations,
  participantOptions: initialParticipantOptions,
  initialActiveId = null,
  leadId = null,
  clientId = null,
  eventId = null,
  eventCount,
  initialBody,
  initialSubject,
  onAuthoritativeSendSuccess,
  onActiveConversationIdChange,
  teamMembers = [],
  onInboxOpened,
  onInboxSent,
  onNeedsResponseCleared,
  onBack,
  flow = "contained",
  showThreadHeader = false,
}: {
  relationshipId: string;
  initialConversations?: RelationshipConversationRow[];
  participantOptions?: ParticipantOption[];
  /** Prefer opening this conversation id (e.g. Inbox selection). */
  initialActiveId?: string | null;
  leadId?: string | null;
  clientId?: string | null;
  eventId?: string | null;
  eventCount?: number;
  initialBody?: string;
  initialSubject?: string;
  onAuthoritativeSendSuccess?: () => Promise<void> | void;
  onActiveConversationIdChange?: (conversationId: string) => void;
  teamMembers?: StaffMember[];
  onInboxOpened?: (needsResponse: boolean) => void;
  onInboxSent?: (
    latestMessage: ConversationMessagePreview,
    needsResponse: boolean,
  ) => void;
  onNeedsResponseCleared?: () => void;
  onBack?: () => void;
  flow?: "contained" | "page";
  showThreadHeader?: boolean;
}) {
  const [conversations, setConversations] = React.useState<RelationshipConversationRow[]>(
    initialConversations ?? [],
  );
  const [participantOptions, setParticipantOptions] = React.useState<ParticipantOption[]>(
    initialParticipantOptions ?? [],
  );
  const [loading, setLoading] = React.useState(!initialConversations?.length);
  const [activeId, setActiveId] = React.useState<string | null>(
    initialActiveId
      ?? initialConversations?.find((c) => c.audienceMode === "relationship_shared")?.id
      ?? initialConversations?.[0]?.id
      ?? null,
  );
  const [composing, setComposing] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [draft, setDraft] = React.useState("");
  const [emailSubject, setEmailSubject] = React.useState("");
  const [outboundChannel, setOutboundChannel] = React.useState<OutboundChannel>("portal");
  const [channelReadiness, setChannelReadiness] = React.useState<NewConversationChannelReadiness>({
    emailConfigured: true,
    smsProvisioned: true,
    sendingDisabled: false,
    hasPhone: true,
  });
  const [selected, setSelected] = React.useState<Record<string, boolean>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const selectConversation = React.useCallback(
    (id: string) => {
      setActiveId(id);
      setComposing(false);
      onActiveConversationIdChange?.(id);
    },
    [onActiveConversationIdChange],
  );

  /** Sync from parent only when the parent selection actually changes (list click). */
  const lastParentActiveId = React.useRef<string | null | undefined>(initialActiveId);
  React.useEffect(() => {
    if (initialActiveId && initialActiveId !== lastParentActiveId.current) {
      lastParentActiveId.current = initialActiveId;
      setActiveId(initialActiveId);
      setComposing(false);
    }
  }, [initialActiveId]);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const needsConversationLoad = !initialConversations?.length;
      if (needsConversationLoad) setLoading(true);
      try {
        const res = await fetch(`/api/conversations/relationship/${relationshipId}`);
        const json = (await res.json()) as {
          ok?: boolean;
          conversations?: RelationshipConversationRow[];
          participantOptions?: ParticipantOption[];
          channelReadiness?: NewConversationChannelReadiness;
        };
        if (cancelled || !json.ok) return;
        if (json.channelReadiness) setChannelReadiness(json.channelReadiness);
        if (json.participantOptions?.length) {
          setParticipantOptions(json.participantOptions);
        }
        if (!needsConversationLoad) return;
        const rows = json.conversations ?? [];
        setConversations(rows);
        // Prefer an already-selected local thread; otherwise parent Inbox id; else shared.
        setActiveId((current) => {
          if (current && rows.some((c) => c.id === current)) return current;
          if (initialActiveId && rows.some((c) => c.id === initialActiveId)) return initialActiveId;
          return rows.find((c) => c.audienceMode === "relationship_shared")?.id
            || rows[0]?.id
            || null;
        });
      } finally {
        if (!cancelled && needsConversationLoad) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Fetch once per relationship — parent list clicks sync via lastParentActiveId effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialActiveId must not refetch
  }, [relationshipId, initialConversations]);

  const active = conversations.find((c) => c.id === activeId) ?? null;

  const summary: ConversationSummary | undefined =
    active && (leadId || clientId || eventId)
      ? {
          id: active.id,
          relationshipId,
          displayName: active.title
            || (active.audienceMode === "relationship_shared" ? null : threadLabel(active)),
          lastMessageAt: active.lastMessageAt,
          venueUnread: active.venueUnread,
          contactUnread: 0,
          latestMessage: null,
          assignedStaffId: null,
          assignedStaffName: null,
          leadId: leadId ?? null,
          clientId: clientId ?? null,
          eventCount: eventCount ?? (eventId ? 1 : undefined),
          eventId: eventId ?? null,
          conversationKind: "venue_couple",
          audienceMode: active.audienceMode,
          conversationTitle: active.title,
        }
      : undefined;

  const selectedParticipants = participantOptions.filter(
    (p) => selected[`${p.participantType}:${p.participantId}`],
  );
  const selectedCount = selectedParticipants.length;
  const selectedHasEmail = selectedParticipants.some((p) => p.hasEmail);
  const emailReady = newConversationEmailReady({
    readiness: channelReadiness,
    selectedHasEmail,
  });
  const channelDisabledReason =
    outboundChannel === "email" && !emailReady
      ? (channelReadiness.sendingDisabled
        ? "Sending is turned off in this environment."
        : !channelReadiness.emailConfigured
          ? "Email isn't ready to send yet. Open Communication Health to see why."
          : "No email address on file for the selected recipients — add one before sending.")
      : outboundChannel === "sms" && !channelReadiness.smsProvisioned
        ? (channelReadiness.sendingDisabled
          ? "Sending is turned off in this environment."
          : "Texting isn’t set up yet for your venue.")
        : outboundChannel === "sms" && !channelReadiness.hasPhone
          ? "There's no phone number on file for this contact."
          : null;
  const canSend = canSendFirstMessageOnChannel({
    recipientCount: selectedCount,
    body: draft,
    channel: outboundChannel,
    emailSubject,
    emailReady,
    smsProvisioned: channelReadiness.smsProvisioned,
  }) && !channelDisabledReason;

  async function startSharedConversation() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/conversations/relationship/${relationshipId}`, {
        method: "POST",
      });
      const json = (await res.json()) as {
        ok?: boolean;
        conversation?: RelationshipConversationRow;
        message?: string;
      };
      if (!res.ok || !json.ok || !json.conversation?.id) {
        setError(json.message ?? "Could not start conversation.");
        return;
      }
      const row = json.conversation;
      setConversations((prev) => (
        prev.some((c) => c.id === row.id) ? prev : [row, ...prev]
      ));
      selectConversation(row.id);
    } catch {
      setError("Could not start conversation. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function sendFirstMessage() {
    const participants = selectedParticipants;
    if (!canSendFirstMessage(participants.length, draft)) {
      setError(
        participants.length
          ? "Write a message before sending."
          : "Select at least one recipient.",
      );
      return;
    }
    if (outboundChannel === "email" && !emailSubject.trim()) {
      setError("An email needs a subject line.");
      return;
    }
    if (channelDisabledReason) {
      setError(channelDisabledReason);
      return;
    }
    setBusy(true);
    setError(null);
    const message = draft;
    try {
      const autoTitle =
        title.trim()
        || (participants.length === 1 ? participants[0]!.label : null);
      const res = await fetch("/api/conversations/selected", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relationshipId,
          title: autoTitle,
          body: message,
          channel: outboundChannel,
          emailSubject: outboundChannel === "email" ? emailSubject : undefined,
          participants: participants.map((p) => ({
            participantType: p.participantType,
            participantId: p.participantId,
          })),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; conversationId?: string; message?: string };
      if (!res.ok || !json.ok || !json.conversationId) {
        setError(json.message ?? "Could not send message.");
        return;
      }
      const row: RelationshipConversationRow = {
        id: json.conversationId,
        audienceMode: "selected_participants",
        title: autoTitle,
        lastMessageAt: new Date().toISOString(),
        venueUnread: 0,
      };
      setConversations((prev) => (
        prev.some((c) => c.id === row.id) ? prev : [row, ...prev]
      ));
      selectConversation(json.conversationId);
      setTitle("");
      setDraft("");
      setEmailSubject("");
      setOutboundChannel("portal");
      setSelected({});
    } catch {
      setError("Could not send message. Your recipients and message are still here.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
        Loading conversations…
      </div>
    );
  }

  const selectedPreview = selectedParticipants.map((p) => p.label);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card md:min-h-[min(70svh,44rem)] md:flex-row md:rounded-sm md:border md:border-border">
      <aside className="flex w-full shrink-0 flex-col border-b border-border md:w-56 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between px-3 py-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Conversations
          </p>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-sm px-1.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
            onClick={() => setComposing((v) => !v)}
            data-htc-new-conversation="true"
          >
            <Plus className="h-3.5 w-3.5" />
            New conversation
          </button>
        </div>
        {conversations.length === 0 ? (
          <p className="px-3 py-3 text-xs text-muted-foreground">
            No threads yet — start one to email, text, or message through the portal.
          </p>
        ) : (
          <ul className="flex-1 overflow-y-auto">
            {conversations.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => selectConversation(c.id)}
                  className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm ${
                    c.id === activeId && !composing ? "bg-muted" : "hover:bg-muted/60"
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{threadLabel(c)}</span>
                    <span className="shrink-0 rounded-sm bg-muted-foreground/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                      {badge(c.audienceMode)}
                    </span>
                  </span>
                  {c.venueUnread > 0 ? (
                    <span className="text-[11px] text-muted-foreground">{c.venueUnread} unread</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {composing ? (
          <div className="flex flex-1 flex-col gap-3 p-4">
            <h3 className="text-sm font-semibold">New conversation</h3>
            <p className="text-xs text-muted-foreground">
              Choose who should see this thread. Only selected people receive messages — the rest of the
              couple or booking stay on Couple (shared).
            </p>
            <label className="block text-xs font-medium text-muted-foreground">
              Label (optional)
              <input
                className="mt-1 w-full rounded-sm border border-border bg-background px-2 py-1.5 text-sm"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Benjamin — logistics"
              />
            </label>
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">Participants</p>
              {participantOptions.length === 0 ? (
                <p className="text-sm text-muted-foreground">No selectable participants on this relationship.</p>
              ) : (
                participantOptions.map((p) => {
                  const key = `${p.participantType}:${p.participantId}`;
                  return (
                    <label key={key} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={Boolean(selected[key])}
                        onChange={(e) =>
                          setSelected((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                      />
                      {p.label}
                    </label>
                  );
                })
              )}
            </div>
            {selectedCount > 0 ? (
              <p className="rounded-sm border border-border bg-muted/40 px-3 py-2 text-xs text-foreground">
                <span className="font-medium">Sending to: </span>
                {selectedPreview.join(", ")}
              </p>
            ) : null}
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Channel</span>
              <select
                aria-label="Channel"
                data-htc-first-message-channel="true"
                value={outboundChannel}
                onChange={(e) => {
                  setOutboundChannel(e.target.value as OutboundChannel);
                  setError(null);
                }}
                disabled={busy}
                className="h-9 rounded-sm border border-border bg-background px-2 text-sm"
              >
                {OUTBOUND_CHANNELS.map((channel) => {
                  const disabled = newConversationChannelDisabled({
                    channel,
                    emailReady,
                    smsProvisioned: channelReadiness.smsProvisioned,
                  });
                  const label = OUTBOUND_CHANNEL_LABEL[channel];
                  return (
                    <option key={channel} value={channel} disabled={disabled}>
                      {disabled ? `${label} (not ready)` : label}
                    </option>
                  );
                })}
              </select>
            </label>
            {channelDisabledReason ? (
              <p className="text-xs text-muted-foreground">
                {channelDisabledReason}
                {outboundChannel === "sms" && !channelReadiness.smsProvisioned && !channelReadiness.sendingDisabled ? (
                  <>
                    {" "}
                    <Link href="/settings/communications#texting" className="underline hover:text-foreground">
                      Enable text messaging
                    </Link>
                  </>
                ) : outboundChannel === "email" && !channelReadiness.emailConfigured && !channelReadiness.sendingDisabled ? (
                  <>
                    {" "}
                    <Link href="/messaging/health" className="underline hover:text-foreground">
                      Communication Health
                    </Link>
                  </>
                ) : null}
              </p>
            ) : null}
            {outboundChannel === "email" ? (
              <label className="grid gap-1 text-sm">
                <span className="font-medium">Email subject</span>
                <input
                  data-htc-first-message-subject="true"
                  value={emailSubject}
                  onChange={(event) => setEmailSubject(event.target.value)}
                  placeholder="Subject"
                  disabled={busy}
                  className="rounded-sm border border-border bg-background px-3 py-2 text-sm"
                />
              </label>
            ) : null}
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Message</span>
              <textarea
                data-htc-first-message="true"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={5}
                placeholder="Write the first message…"
                disabled={busy}
                className="min-h-28 rounded-sm border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <div className="mt-auto flex gap-2">
              <button
                type="button"
                className="rounded-sm border border-border px-3 py-1.5 text-sm"
                onClick={() => setComposing(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-sm bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-50"
                onClick={() => void sendFirstMessage()}
                disabled={busy || !canSend}
              >
                {busy
                  ? "Sending…"
                  : outboundChannel === "email"
                    ? "Send email now"
                    : outboundChannel === "sms"
                      ? "Send text now"
                      : "Send portal message"}
              </button>
            </div>
          </div>
        ) : activeId ? (
          <ConversationThread
            conversationId={activeId}
            showHeader={showThreadHeader}
            flow={flow}
            summary={summary}
            teamMembers={teamMembers}
            initialBody={initialBody}
            initialSubject={initialSubject}
            onBack={onBack}
            onInboxOpened={onInboxOpened}
            onInboxSent={(latestMessage, needsResponse) => {
              // Inbox list selection may remain the shared relationship row while staff
              // sends inside a private/selected thread. Never overwrite that row's tip
              // with private message content — only bubble when the tip belongs to the
              // conversation the Inbox list currently has selected.
              if (activeId && initialActiveId && activeId === initialActiveId) {
                onInboxSent?.(latestMessage, needsResponse);
              }
            }}
            onNeedsResponseCleared={onNeedsResponseCleared}
            onAuthoritativeSendSuccess={onAuthoritativeSendSuccess}
          />
        ) : (
          <div
            className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center"
            data-htc-start-conversation-empty="true"
          >
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">No conversation yet</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                Start a conversation to email, text, or send a portal message from this record.
              </p>
            </div>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                className="rounded-sm bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-50"
                onClick={() => void startSharedConversation()}
                disabled={busy}
                data-htc-start-conversation="true"
              >
                {busy ? "Starting…" : "Start conversation"}
              </button>
              <button
                type="button"
                className="rounded-sm border border-border px-3 py-1.5 text-sm disabled:opacity-50"
                onClick={() => {
                  setError(null);
                  setComposing(true);
                }}
                disabled={busy}
                data-htc-new-conversation-empty="true"
              >
                New private conversation
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
