"use client";

/**
 * ConversationThread — the message-list-and-compose view shared by every
 * surface that shows a Conversation: the main-nav inbox
 * (app/(app)/messaging/conversation-inbox.tsx) and the Lead/Client detail
 * page's Conversation tab. One implementation, not two — a coordinator
 * should see byte-identical behavior whether they got here from the inbox
 * or from Emma & James' own record, per the "one workspace" guiding
 * principle in docs/conversation-experience-cutover.md.
 */

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft, Bot, Clock, FileText, ListTodo, Mail, MessageSquare, Phone, RotateCcw, Send, Smartphone, StickyNote, User, Voicemail, Workflow, X,
} from "lucide-react";
import { toast } from "sonner";

import {
  cancelScheduledMessageAction, clearConversationNeedsResponseAction,
  getActiveEnrollmentsForConversationAction, getConversationAction,
  getRelationshipContextAction, getScheduledForConversationAction, setConversationAssignedStaffAction,
} from "@/app/(app)/messaging/actions";
import {
  addTaskAction,
} from "@/app/(app)/leads/[id]/actions";
import { ConversationCompose } from "@/components/conversations/conversation-compose";
import { MessageTimelinePopover } from "@/components/messaging/message-timeline-popover";
import { documentsWorkspaceHref } from "@/lib/conversations/attachment-document";
import { splitEmailQuoteForDisplay } from "@/lib/conversations/email-quote";
import { deliveryRecoveryActions } from "@/lib/conversations/delivery-recovery";
import { resolveDeliveryDisplay } from "@/lib/conversations/delivery-display";
import {
  conversationNeedsResponse,
  latestMeaningfulFromMessages,
} from "@/lib/conversations/inbox-attention";
import { conversationHeaderOrientation } from "@/lib/conversations/inbox-header";
import { scrollWorkspaceMainToElement } from "@/lib/conversations/page-flow-scroll";
import { linkifyMessageBody } from "@/lib/conversations/message-body-links";
import {
  conversationMessageChannelLabel,
  conversationMessagePreview,
  conversationMessageSenderLabel,
  isConversationMessageExpanded,
  latestConversationMessageId,
} from "@/lib/conversations/message-disclosure";
import { SENDABLE_CHANNEL_LABEL } from "@/lib/conversations/channels";
import {
  mergeSentAckIntoMessages,
  type SentMessageAck,
} from "@/lib/conversations/send-ui-state";
import type {
  ConversationChannel,
  ConversationMessage,
  ConversationMessagePreview,
  ConversationSummary,
} from "@/lib/conversations/types";
import type { SequenceEnrollment } from "@/lib/message-sequences/types";
import type { ScheduledMessage } from "@/lib/scheduled-messages/types";
import type { StaffMember } from "@/lib/team/types";

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function formatDateLabel(iso: string): string {
  const d = new Date(iso);
  const today     = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString())     return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

// Channel is a transport, never a destination — this tag is the only place
// it shows up, never a separate folder or filter the coordinator has to
// remember to check.
export const CHANNEL_META: Record<ConversationChannel, { icon: React.ComponentType<{ className?: string }>; label: string }> = {
  email:         { icon: Mail,          label: "Email" },
  sms:           { icon: Smartphone,    label: "Text" },
  portal:        { icon: MessageSquare, label: "Portal" },
  internal_note: { icon: StickyNote,    label: "Internal note" },
  phone_log:     { icon: Phone,         label: "Phone call" },
  voicemail:     { icon: Voicemail,     label: "Voicemail" },
  push:          { icon: Send,          label: "Push" },
};

// A bare aria-label on an SVG produces no visible hover affordance — a
// coordinator glancing at an unfamiliar icon (phone log? voicemail?) needs
// an actual tooltip, not just a screen-reader-only label, to "immediately
// understand what's happening" per the evaluation questions this tab was
// built against.
function ChannelIcon({ channel }: { channel: ConversationChannel }) {
  const meta = CHANNEL_META[channel] ?? CHANNEL_META.portal;
  const Icon = meta.icon;
  return (
    <span title={meta.label} className="inline-flex">
      <Icon className="h-3 w-3" aria-label={meta.label} />
    </span>
  );
}

// Communication Trust Experience — a failed/undelivered message is never a
// dead end. "Retry" and "Use email/text" prefill the compose box rather
// than silently re-sending — the coordinator confirms before anything goes
// out a second time.
function RecoveryActions({
  msg, leadId, clientId, onPrefill, onCreateTask,
}: {
  msg: ConversationMessage;
  leadId: string | null;
  clientId: string | null;
  onPrefill: (body: string, channel: ConversationChannel) => void;
  onCreateTask: () => void;
}) {
  const actions = deliveryRecoveryActions({
    channel: msg.channel,
    status: msg.status,
    leadId,
    clientId,
    failureReason: msg.failureReason,
  });
  if (actions.length === 0) return null;

  const detailsHref = clientId ? `/clients/${clientId}` : leadId ? `/leads/${leadId}` : null;

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
      {actions.map((action) => {
        if (action.id === "retry") {
          return (
            <button
              key={action.id}
              type="button"
              onClick={() => onPrefill(msg.body, msg.channel)}
              className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
            >
              <RotateCcw className="h-2.5 w-2.5" /> {action.label}
            </button>
          );
        }
        if (action.id === "use_email") {
          return (
            <button
              key={action.id}
              type="button"
              onClick={() => onPrefill(msg.body, "email")}
              className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
            >
              {action.label}
            </button>
          );
        }
        if (action.id === "use_sms") {
          return (
            <button
              key={action.id}
              type="button"
              onClick={() => onPrefill(msg.body, "sms")}
              className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
            >
              {action.label}
            </button>
          );
        }
        if (action.id === "open_client" && detailsHref) {
          return (
            <Link
              key={action.id}
              href={detailsHref}
              className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
            >
              <User className="h-2.5 w-2.5" /> {action.label}
            </Link>
          );
        }
        if (action.id === "follow_up" && leadId) {
          return (
            <button
              key={action.id}
              type="button"
              onClick={onCreateTask}
              className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
            >
              <ListTodo className="h-2.5 w-2.5" /> {action.label}
            </button>
          );
        }
        return null;
      })}
    </div>
  );
}

function isImageAttachment(mimeType: string | null): boolean {
  return !!mimeType && mimeType.startsWith("image/");
}

function AttachmentList({
  attachments, isVenue, documentsHref,
}: {
  attachments: ConversationMessage["attachments"];
  isVenue: boolean;
  documentsHref: string | null;
}) {
  if (!attachments.length) return null;
  return (
    <div className="mt-1.5 space-y-1.5">
      {attachments.map((a) => (
        <div key={a.id} className="space-y-0.5">
          <a
            href={a.fileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`block text-xs underline-offset-2 hover:underline ${
              isImageAttachment(a.mimeType)
                ? "group"
                : `flex items-center gap-1.5 rounded-lg px-2 py-1.5 ${isVenue ? "bg-primary-foreground/10" : "bg-background/60"}`
            }`}
          >
            {isImageAttachment(a.mimeType) ? (
              <span className="flex items-start gap-2 rounded-lg bg-background/60 px-2 py-1.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={a.fileUrl}
                  alt=""
                  className="h-14 w-14 shrink-0 rounded-md object-cover"
                />
                <span className="min-w-0 truncate text-xs underline-offset-2 group-hover:underline">{a.fileName}</span>
              </span>
            ) : (
              <><FileText className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{a.fileName}</span></>
            )}
          </a>
          {documentsHref && (
            <Link
              href={documentsHref}
              className={`block px-2 text-[10px] underline-offset-2 hover:underline ${
                isVenue ? "text-primary-foreground/70" : "text-muted-foreground"
              }`}
            >
              View in Documents
            </Link>
          )}
        </div>
      ))}
    </div>
  );
}

// RC2 — a message a Sequence/Scheduled Send produced on the venue's behalf
// looks identical to one a coordinator personally typed unless flagged —
// sender_type: "system" is the signal; this is its only rendering.
function AutomatedBadge({ isVenue }: { isVenue: boolean }) {
  return (
    <span
      title="Sent automatically by an Automation"
      className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9px] font-medium ${
        isVenue ? "bg-primary-foreground/15 text-primary-foreground/80" : "bg-muted-foreground/10 text-muted-foreground"
      }`}
    >
      <Bot className="h-2.5 w-2.5" /> Automated
    </span>
  );
}

function CollapsedMessageRow({
  msg, onExpand,
}: {
  msg: ConversationMessage;
  onExpand: () => void;
}) {
  const isVenue = msg.senderType === "venue_staff" || msg.senderType === "system";
  const preview = msg.body
    ? conversationMessagePreview(msg.body)
    : msg.attachments.length > 0
      ? (msg.channel === "sms" ? "Photo or file" : "Attachment")
      : "(no text)";
  return (
    <button
      type="button"
      onClick={onExpand}
      aria-expanded={false}
      className={`flex w-full max-w-[min(42rem,88%)] flex-col gap-0.5 rounded-lg border border-border/70 bg-card px-3 py-2 text-left transition-colors hover:bg-muted/40 ${
        isVenue ? "ml-auto" : "mr-auto"
      }`}
    >
      <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-heading">
        <ChannelIcon channel={msg.channel} />
        <span className="truncate">{conversationMessageSenderLabel(msg)}</span>
        <span className="text-muted-foreground font-normal">·</span>
        <span className="shrink-0 text-muted-foreground font-normal">
          {conversationMessageChannelLabel(msg.channel)}
        </span>
        <span className="ml-auto shrink-0 text-muted-foreground font-normal">
          {formatTime(msg.sentAt)}
        </span>
      </span>
      <span className="truncate text-xs text-muted-foreground">{preview}</span>
    </button>
  );
}

function Bubble({
  msg, leadId, clientId, eventId, expanded, isLatest, onToggleExpand, onPrefill, onCreateTask,
}: {
  msg: ConversationMessage;
  leadId: string | null;
  clientId: string | null;
  eventId: string | null;
  expanded: boolean;
  isLatest: boolean;
  onToggleExpand: () => void;
  onPrefill: (body: string, channel: ConversationChannel) => void;
  onCreateTask: (msg: ConversationMessage) => void;
}) {
  // Delivery badges only for provider-backed outbound (email/SMS). Portal /
  // notes / system-without-status must never imply delivery success.
  const isVenue = msg.senderType === "venue_staff" || msg.senderType === "system";
  if (!expanded) {
    return <CollapsedMessageRow msg={msg} onExpand={onToggleExpand} />;
  }
  const delivery = resolveDeliveryDisplay({
    status: msg.status,
    channel: msg.channel,
    failureReason: msg.failureReason,
    isOutbound: isVenue && (msg.channel === "email" || msg.channel === "sms"),
  });
  const showDelivery = !!delivery;
  const failed = !!delivery?.isFailure;
  const documentsHref = documentsWorkspaceHref({ leadId, clientId, eventId });
  return (
    <div className={`flex flex-col ${isVenue ? "items-end" : "items-start"}`}>
      <div
        className={`max-w-[min(42rem,88%)] rounded-lg px-3.5 py-2.5 text-sm leading-relaxed ${
          isVenue ? "bg-primary text-primary-foreground rounded-br-sm" : "bg-muted text-foreground rounded-bl-sm"
        } ${failed ? "ring-1 ring-destructive/50" : ""}`}
      >
        <div className={`mb-1 flex items-center gap-2 ${isVenue ? "justify-end" : "justify-start"}`}>
          {msg.senderType === "system" && <AutomatedBadge isVenue={isVenue} />}
          {isLatest && (
            <span
              className={`text-[9px] font-medium uppercase tracking-wide ${
                isVenue ? "text-primary-foreground/70" : "text-muted-foreground"
              }`}
            >
              Latest
            </span>
          )}
          {!isLatest && (
            <button
              type="button"
              onClick={onToggleExpand}
              aria-expanded
              className={`text-[10px] underline-offset-2 hover:underline ${
                isVenue ? "text-primary-foreground/70" : "text-muted-foreground"
              }`}
            >
              Collapse
            </button>
          )}
        </div>
        {msg.body && (() => {
          const quoteSplit =
            !isVenue && msg.channel === "email"
              ? splitEmailQuoteForDisplay(msg.body)
              : { visible: msg.body, quoted: null as string | null };
          const linkClass = isVenue
            ? "underline underline-offset-2 break-all text-primary-foreground"
            : "underline underline-offset-2 break-all text-primary";
          return (
            <div className="space-y-2">
              <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                {linkifyMessageBody(quoteSplit.visible, linkClass)}
              </p>
              {quoteSplit.quoted ? (
                <details className="rounded-md border border-border/60 bg-background/40 px-2 py-1.5">
                  <summary className="cursor-pointer text-[11px] text-muted-foreground">
                    Show quoted email
                  </summary>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {quoteSplit.quoted}
                  </p>
                </details>
              ) : null}
            </div>
          );
        })()}
        {!msg.body && msg.attachments.length > 0 && (
          <p className="italic opacity-80">{msg.channel === "sms" ? "Photo or file" : "Attachment"}</p>
        )}
        <AttachmentList attachments={msg.attachments} isVenue={isVenue} documentsHref={documentsHref} />
        <span className={`mt-1 flex items-center gap-1 text-[10px] ${isVenue ? "text-primary-foreground/60 justify-end" : "text-muted-foreground"}`}>
          <ChannelIcon channel={msg.channel} />
          {formatTime(msg.sentAt)}
          {showDelivery && (
            <MessageTimelinePopover
              messageId={msg.id}
              source="conversation"
              status={msg.status}
              failureReason={msg.failureReason}
              channel={msg.channel}
              isOutbound
            />
          )}
        </span>
      </div>
      {failed && (
        <RecoveryActions
          msg={msg}
          leadId={leadId}
          clientId={clientId}
          onPrefill={onPrefill}
          onCreateTask={() => onCreateTask(msg)}
        />
      )}
    </div>
  );
}

function DateSep({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 my-3">
      <div className="flex-1 h-px bg-border/60" />
      <span className="text-[10px] font-medium text-muted-foreground shrink-0">{label}</span>
      <div className="flex-1 h-px bg-border/60" />
    </div>
  );
}

function formatScheduledFor(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// Not sent yet — never mixed into the real message history above. A
// scheduled-but-pending message is a different kind of fact than a message
// that actually went out (2026-07-14).
function ScheduledRow({ msg, onCancel }: { msg: ScheduledMessage; onCancel: (id: string) => void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2">
      <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-heading">
          Scheduled for {formatScheduledFor(msg.scheduledFor)} · {msg.channel === "email" ? "Email" : "Text"}
        </p>
        <p className="truncate text-xs text-muted-foreground">{msg.body}</p>
      </div>
      <button type="button" onClick={() => onCancel(msg.id)} aria-label="Cancel scheduled message"
        className="shrink-0 rounded p-1 text-muted-foreground hover:text-destructive">
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

const NO_ASSIGNEE = "__none__";

export function ConversationThread({
  conversationId, onBack, showHeader = true, summary, teamMembers = [], initialBody, initialSubject,
  onInboxOpened, onInboxSent, onNeedsResponseCleared, onAuthoritativeSendSuccess, flow = "contained",
}: {
  conversationId: string;
  onBack?: () => void;
  showHeader?: boolean;
  /**
   * `contained` — the thread owns a bounded scroll area and fills its parent
   * box (Booking Workspace tab, event vendor thread: both give it a fixed-ish
   * frame). `page` — the thread has natural document height and scrolls with
   * whatever surface it sits in, so a long conversation is never cut off at
   * the bottom of a box (Inbox).
   */
  flow?: "contained" | "page";
  /**
   * Enriched header content — name, Lead/Booking identity, compact event
   * orientation, assignee, and workspace link. Only the Inbox passes this;
   * the Booking Workspace's embedded Conversation tab omits it.
   */
  summary?: ConversationSummary;
  teamMembers?: StaffMember[];
  /**
   * Seeds the compose box (e.g. Luv→Messages "Use this draft"). A subject
   * implies email intent, so the channel defaults to email when present.
   */
  initialBody?: string;
  initialSubject?: string;
  /** Inbox list sync — after open: unread cleared; Needs Response unchanged (persisted). */
  onInboxOpened?: (needsResponse: boolean) => void;
  /** Inbox list sync — after a successful venue send. */
  onInboxSent?: (latestMessage: ConversationMessagePreview, needsResponse: boolean) => void;
  /** Called after explicit "No response needed" succeeds. */
  onNeedsResponseCleared?: () => void;
  /**
   * After ConversationCompose confirms an authoritative send (not failure /
   * indeterminate). Lead Luv drafts use this to leave PENDING REVIEW.
   */
  onAuthoritativeSendSuccess?: () => Promise<void> | void;
}) {
  const [messages, setMessages] = React.useState<ConversationMessage[] | null>(null);
  /** Older messages the venue explicitly expanded; latest is always expanded. */
  const [manuallyExpandedIds, setManuallyExpandedIds] = React.useState<Set<string>>(() => new Set());
  const [needsResponse, setNeedsResponse] = React.useState<boolean>(
    () => Boolean(summary?.needsResponse),
  );
  const [clearingNeedsResponse, setClearingNeedsResponse] = React.useState(false);
  const bottomRef = React.useRef<HTMLDivElement>(null);
  const topRef = React.useRef<HTMLDivElement>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  /** Stick to newest (top) unless the user scrolls down into history. */
  const stickToNewestRef = React.useRef(true);
  const initialScrollDoneRef = React.useRef(false);
  const [scheduled, setScheduled] = React.useState<ScheduledMessage[]>([]);
  const [prefill, setPrefill] = React.useState<{ body: string; channel: ConversationChannel; nonce: number } | null>(null);
  const openedNotifiedRef = React.useRef(false);
  const onInboxOpenedRef = React.useRef(onInboxOpened);
  const onInboxSentRef = React.useRef(onInboxSent);
  onInboxOpenedRef.current = onInboxOpened;
  onInboxSentRef.current = onInboxSent;

  // Initializer-only — the Inbox remounts this component (key={conversationId})
  // whenever the selected conversation changes, so this never needs to
  // re-sync from the summary prop via an effect.
  const [assignedStaffId, setAssignedStaffId] = React.useState(summary?.assignedStaffId ?? NO_ASSIGNEE);
  const [automations, setAutomations] = React.useState<SequenceEnrollment[]>([]);
  /** Unambiguous event for Documents links — only when eventCount === 1 / eventUnambiguous. */
  const [docsEventId, setDocsEventId] = React.useState<string | null>(
    summary?.eventCount === 1 ? (summary.eventId ?? null) : null,
  );
  const relationshipId = summary?.relationshipId ?? null;
  React.useEffect(() => {
    if (!relationshipId) return;
    void getActiveEnrollmentsForConversationAction(relationshipId).then(setAutomations);
  }, [relationshipId]);

  React.useEffect(() => {
    if (!summary?.leadId && !summary?.clientId) {
      setDocsEventId(summary?.eventCount === 1 ? (summary.eventId ?? null) : null);
      return;
    }
    let cancelled = false;
    void getRelationshipContextAction(summary.leadId ?? null, summary.clientId ?? null)
      .then((ctx) => {
        if (cancelled) return;
        // Prefer authoritative relationship context when unambiguous; else summary enrichment.
        if (ctx.orientation?.eventUnambiguous && ctx.orientation.eventId) {
          setDocsEventId(ctx.orientation.eventId);
        } else if (summary.eventCount === 1 && summary.eventId) {
          setDocsEventId(summary.eventId);
        } else {
          setDocsEventId(null);
        }
      })
      .catch(() => {
        /* keep summary-derived docsEventId — do not hang */
      });
    return () => { cancelled = true; };
  }, [summary?.leadId, summary?.clientId, summary?.eventCount, summary?.eventId]);

  function handleAssignedStaffChange(value: string) {
    setAssignedStaffId(value);
    void setConversationAssignedStaffAction(conversationId, value === NO_ASSIGNEE ? null : value);
  }

  const loadScheduled = React.useCallback(async () => {
    setScheduled(await getScheduledForConversationAction(conversationId));
  }, [conversationId]);

  React.useEffect(() => {
    let cancelled = false;
    openedNotifiedRef.current = false;
    stickToNewestRef.current = true;
    initialScrollDoneRef.current = false;
    setMessages(null);
    setManuallyExpandedIds(new Set());
    void getConversationAction(conversationId)
      .then((detail) => {
        if (cancelled) return;
        const next = detail?.messages ?? [];
        setMessages(next);
        const persistedNeeds =
          typeof detail?.needsResponse === "boolean"
            ? detail.needsResponse
            : conversationNeedsResponse(latestMeaningfulFromMessages(next));
        setNeedsResponse(persistedNeeds);
        if (!openedNotifiedRef.current) {
          openedNotifiedRef.current = true;
          // Open clears unread only — pass persisted Needs Response unchanged.
          onInboxOpenedRef.current?.(persistedNeeds);
        }
      })
      .catch(() => {
        // Aborted/failed load must not leave the thread on permanent "Loading…"
        if (!cancelled) setMessages((prev) => prev ?? []);
      });
    void getScheduledForConversationAction(conversationId)
      .then((next) => {
        if (!cancelled) setScheduled(next);
      })
      .catch(() => {
        /* keep prior scheduled list */
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  const scrollMessagesToNewest = React.useCallback((behavior: ScrollBehavior) => {
    if (flow === "contained") {
      const el = scrollRef.current;
      if (!el) return;
      if (behavior === "smooth") {
        el.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        el.scrollTop = 0;
      }
      return;
    }
    // Page flow (Inbox): scroll only `[data-workspace-main]`. Never
    // `scrollIntoView` — that pulls main under the sticky workspace header
    // and leaves a header-sized white gap at the bottom of the viewport.
    scrollWorkspaceMainToElement(topRef.current, behavior);
  }, [flow]);

  function handleMessagesScroll() {
    const el = scrollRef.current;
    if (!el) return;
    stickToNewestRef.current = el.scrollTop < 96;
  }

  // In `page` flow the thread has no scrollport of its own, so "am I still at
  // the newest message?" is answered by whichever surface scrolls it.
  React.useEffect(() => {
    if (flow !== "page") return;
    let host: HTMLElement | null = scrollRef.current?.parentElement ?? null;
    while (host && !/(auto|scroll|overlay)/.test(getComputedStyle(host).overflowY)) {
      host = host.parentElement;
    }
    if (!host) return;
    const onScroll = () => {
      stickToNewestRef.current = host!.scrollTop < 96;
    };
    host.addEventListener("scroll", onScroll, { passive: true });
    return () => host?.removeEventListener("scroll", onScroll);
  }, [flow]);

  // Open at newest (top); keep sticking only while the user is near the top.
  React.useLayoutEffect(() => {
    if (messages === null) return;
    if (!initialScrollDoneRef.current) {
      scrollMessagesToNewest("auto");
      initialScrollDoneRef.current = true;
      stickToNewestRef.current = true;
      return;
    }
    if (stickToNewestRef.current) {
      scrollMessagesToNewest("smooth");
    }
  }, [messages, scrollMessagesToNewest]);

  async function handleSent(ack?: SentMessageAck) {
    try {
      await onAuthoritativeSendSuccess?.();
    } catch {
      // Draft completion must not block conversation refresh after a real send.
    }
    try {
      const detail = await getConversationAction(conversationId);
      const next = detail?.messages ?? [];
      setMessages(next);
      const persistedNeeds =
        typeof detail?.needsResponse === "boolean"
          ? detail.needsResponse
          : conversationNeedsResponse(latestMeaningfulFromMessages(next));
      setNeedsResponse(persistedNeeds);
      // Newest-first: the latest message is at index 0.
      const last = next[0];
      if (last && onInboxSentRef.current) {
        const preview: ConversationMessagePreview = {
          body: last.body,
          senderType: last.senderType,
          sentAt: last.sentAt,
          channel: last.channel,
        };
        onInboxSentRef.current(preview, persistedNeeds);
      }
    } catch {
      // Post-send refresh failed — reconcile from authoritative ack when present.
      if (ack) {
        setMessages((prev) => mergeSentAckIntoMessages(prev, ack));
        setNeedsResponse(false);
        if (onInboxSentRef.current) {
          const channel = (ack.channel as ConversationChannel) || "email";
          const preview: ConversationMessagePreview = {
            body: ack.body,
            senderType: "venue_staff",
            sentAt: new Date().toISOString(),
            channel,
          };
          onInboxSentRef.current(preview, false);
        }
      } else {
        setMessages((prev) => prev ?? []);
      }
    }
  }

  async function handleNoResponseNeeded() {
    if (clearingNeedsResponse) return;
    setClearingNeedsResponse(true);
    try {
      const result = await clearConversationNeedsResponseAction(conversationId);
      if (!result.ok) return;
      setNeedsResponse(false);
      onNeedsResponseCleared?.();
    } finally {
      setClearingNeedsResponse(false);
    }
  }

  // Communication Trust Experience, Phase 5 — loads a failed message back
  // into the compose box (same or an alternate channel) rather than
  // silently re-sending; the coordinator reviews and hits Send themselves.
  function prefillFromFailed(text: string, targetChannel: ConversationChannel) {
    setPrefill({ body: text, channel: targetChannel, nonce: Date.now() });
    const label = SENDABLE_CHANNEL_LABEL[targetChannel as keyof typeof SENDABLE_CHANNEL_LABEL] ?? CHANNEL_META[targetChannel].label;
    toast.info(`Loaded into the compose box as ${label} — review and send.`);
  }

  async function createFollowUpTask(msg: ConversationMessage) {
    if (!summary?.leadId) return;
    const dueDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const result = await addTaskAction(summary.leadId, {
      title: `Follow up — ${CHANNEL_META[msg.channel]?.label ?? msg.channel} didn't reach ${summary.displayName ?? "this lead"}`,
      dueDate,
    });
    if (result.ok) toast.success("Follow-up task created.");
    else toast.error(result.message ?? "Could not create the task.");
  }

  async function cancelScheduled(id: string) {
    if (!confirm("Cancel this scheduled message?")) return;
    const result = await cancelScheduledMessageAction(id);
    if (result.ok) await loadScheduled();
    else toast.error(result.message ?? "Could not cancel.");
  }

  const grouped: { label: string; msgs: ConversationMessage[] }[] = [];
  for (const m of messages ?? []) {
    const label = formatDateLabel(m.sentAt);
    const last = grouped[grouped.length - 1];
    if (last && last.label === label) last.msgs.push(m);
    else grouped.push({ label, msgs: [m] });
  }

  const headerOrientation = summary ? conversationHeaderOrientation(summary) : null;

  return (
    <div
      className={
        flow === "contained"
          ? "flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          : "flex min-w-0 w-full flex-col"
      }
    >
      {showHeader && (
        <div className="sticky top-0 z-10 shrink-0 border-b border-border/60 bg-card">
          {/* Inbox list card holds identity + event context — header is workspace + controls only. */}
          <div className="flex min-w-0 items-center gap-2 px-4 py-2 sm:px-6">
            {onBack && (
              <button type="button" onClick={onBack} className="md:hidden -ml-1 shrink-0 p-1 text-muted-foreground">
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            {summary ? (
              <>
                {headerOrientation?.workspaceHref && headerOrientation.workspaceLabel ? (
                  <Link
                    href={headerOrientation.workspaceHref}
                    className="shrink-0 text-xs font-medium text-primary hover:underline"
                  >
                    {headerOrientation.workspaceLabel}
                  </Link>
                ) : (
                  <span className="text-xs text-muted-foreground">Conversation</span>
                )}
                <div className="min-w-0 flex-1" />
                {needsResponse && (
                  <button
                    type="button"
                    disabled={clearingNeedsResponse}
                    onClick={() => void handleNoResponseNeeded()}
                    className="shrink-0 rounded-lg border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted/40 hover:text-foreground disabled:opacity-50"
                  >
                    {clearingNeedsResponse ? "Updating…" : "No response needed"}
                  </button>
                )}
                <select
                  aria-label="Assigned coordinator" value={assignedStaffId}
                  onChange={(e) => handleAssignedStaffChange(e.target.value)}
                  className="h-7 shrink-0 rounded-lg border border-border bg-background px-1.5 text-[11px]"
                >
                  <option value={NO_ASSIGNEE}>Unassigned</option>
                  {teamMembers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </>
            ) : (
              <p className="text-sm font-medium">Conversation</p>
            )}
          </div>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={flow === "contained" ? handleMessagesScroll : undefined}
        className={
          flow === "contained"
            ? "min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-3 sm:px-6"
            : "min-w-0 px-4 py-3 sm:px-6"
        }
      >
        {messages === null ? (
          <p className="text-xs text-muted-foreground">Loading…</p>
        ) : messages.length === 0 ? (
          <p className="text-xs text-muted-foreground">No messages yet — say hello.</p>
        ) : (
          <>
            <div ref={topRef} />
            {grouped.map((g) => (
              <div key={g.label}>
                <DateSep label={g.label} />
                <div className="space-y-2">
                  {g.msgs.map((m) => {
                    const latestId = latestConversationMessageId(messages);
                    const expanded = isConversationMessageExpanded(
                      m.id,
                      latestId,
                      manuallyExpandedIds,
                    );
                    return (
                      <Bubble
                        key={m.id}
                        msg={m}
                        leadId={summary?.leadId ?? null}
                        clientId={summary?.clientId ?? null}
                        eventId={docsEventId}
                        expanded={expanded}
                        isLatest={m.id === latestId}
                        onToggleExpand={() => {
                          setManuallyExpandedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(m.id)) next.delete(m.id);
                            else next.add(m.id);
                            return next;
                          });
                        }}
                        onPrefill={prefillFromFailed}
                        onCreateTask={createFollowUpTask}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      {(scheduled.length > 0 || automations.length > 0) && (
        <details className="shrink-0 border-t border-border/60 bg-muted/20 open:bg-muted/30">
          <summary className="cursor-pointer list-none px-3 py-2 text-xs font-medium text-heading marker:content-none [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-2">
              <Workflow className="h-3.5 w-3.5 text-muted-foreground" />
              {scheduled.length > 0 && (
                <span>{scheduled.length} scheduled</span>
              )}
              {scheduled.length > 0 && automations.length > 0 && <span className="text-muted-foreground">·</span>}
              {automations.length > 0 && (
                <span>{automations.length} automation{automations.length === 1 ? "" : "s"}</span>
              )}
              <span className="text-muted-foreground font-normal">— tap to expand</span>
            </span>
          </summary>
          <div className="max-h-40 space-y-1.5 overflow-y-auto border-t border-border/40 px-3 py-2">
            {scheduled.map((s) => <ScheduledRow key={s.id} msg={s} onCancel={cancelScheduled} />)}
            {automations.map((a) => {
              const total = a.stepsTotal ?? 0;
              const sent = a.stepsSent ?? 0;
              const stepNum = total > 0 ? Math.min(sent + 1, total) : null;
              const next = a.nextScheduledFor
                ? new Date(a.nextScheduledFor).toLocaleString("en-US", {
                    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
                  })
                : null;
              return (
                <div key={a.id} className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-background px-3 py-2">
                  <Workflow className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-heading">In &ldquo;{a.sequenceName}&rdquo; automation</p>
                    {stepNum != null && (
                      <p className="text-[10px] text-muted-foreground">
                        Step {stepNum} of {total}{next ? ` · Next ${next}` : ""}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      )}

      <div className="mt-auto shrink-0 border-t border-border/60 bg-card">
        <ConversationCompose
          conversationId={conversationId}
          initialBody={initialBody}
          initialSubject={initialSubject}
          relationshipLabel={summary ? (summary.clientId ? "Booking" : "Lead") : null}
          prefill={prefill}
          onSent={handleSent}
          onScheduled={loadScheduled}
        />
      </div>
    </div>
  );
}
