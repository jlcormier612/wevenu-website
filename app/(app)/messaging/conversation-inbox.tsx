"use client";

/**
 * ConversationInbox — communication workspace (list | conversation).
 * Server-side pagination, search, and progressive filters. No dossier panel.
 */

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Filter, Paperclip, Plus, Search, X } from "lucide-react";
import { toast } from "sonner";

import {
  clearConversationNeedsResponseAction,
  ensureSharedRelationshipConversationAction,
  getConversationInboxPageAction,
  getInboxFilterEventLabelAction,
  resolveInboxCategoryAction,
  searchInboxFilterEventsAction,
  searchInboxPeopleAction,
} from "@/app/(app)/messaging/actions";
import { CHANNEL_META, ConversationThread } from "@/components/conversations/conversation-thread";
import { RelationshipConversationsPanel } from "@/components/conversations/relationship-conversations-panel";
import {
  conversationNeedsResponseFromSummary,
  isInboxPreviewCommunication,
  isMeaningfulCommunication,
} from "@/lib/conversations/inbox-attention";
import { inboxListKindLabel } from "@/lib/conversations/inbox-working-population";
import {
  clearInboxChip,
  defaultInboxFilters,
  INBOX_EVENT_DATE_PRESET_OPTIONS,
  INBOX_FILTER_ALL,
  INBOX_SORT_OPTIONS,
  buildInboxEventTypeFilterOptions,
  inboxActiveChips,
  inboxFiltersAreDefault,
  inboxFiltersToQuery,
  toggleInboxEventType,
  type InboxEventDatePreset,
  type InboxFilterState,
  type InboxSort,
} from "@/lib/conversations/inbox-filters";
import { formatInboxListEventCue } from "@/lib/conversations/inbox-header";
import {
  shouldRunInboxPeopleSearch,
  type InboxPersonResult,
} from "@/lib/conversations/inbox-people-search";
import {
  selectionAfterInboxCategoryChange,
  selectionAfterInboxListReplace,
} from "@/lib/conversations/inbox-selection";
import type { ConversationMessagePreview, ConversationSummary } from "@/lib/conversations/types";
import { totalUnreadAfterConversationCleared } from "@/lib/conversations/inbox-unread-totals";
import {
  INBOX_CATEGORY_OPTIONS,
  inboxRelationshipParam,
  requestNavAttentionRefresh,
  type InboxCategory,
} from "@/lib/navigation/attention";
import type { StaffMember } from "@/lib/team/types";
import {
  IDLE_SEGMENTED,
  SELECTED_SEGMENTED,
} from "@/lib/ui/selected-state";
import { cn } from "@/lib/utils";

type InboxEventOption = {
  id: string;
  name: string;
  eventDate: string | null;
  status: string;
};

function initials(name: string | null): string {
  if (!name) return "?";
  const parts = name.split(/[\s&]+/).filter(Boolean);
  return parts.slice(0, 2).map((p) => p[0]).join("").toUpperCase();
}

function formatListTime(iso: string | null, nowMs: number | null): string {
  if (!iso || nowMs == null) return "";
  const t = new Date(iso).getTime();
  const diff = nowMs - t;
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function needsResponseForRow(
  conversation: ConversationSummary,
  overrides: Record<string, boolean>,
): boolean {
  if (Object.prototype.hasOwnProperty.call(overrides, conversation.id)) {
    return overrides[conversation.id]!;
  }
  return conversationNeedsResponseFromSummary(conversation);
}

function ConversationRow({
  conversation, isActive, needsResponse, timeLabel, kindLabel, onClick, onNoResponseNeeded,
}: {
  conversation: ConversationSummary;
  isActive: boolean;
  needsResponse: boolean;
  timeLabel: string;
  kindLabel: string;
  onClick: () => void;
  onNoResponseNeeded?: () => void;
}) {
  const latest = conversation.latestMessage;
  const meaningful = conversation.latestMeaningfulMessage ?? conversation.latestMessage;
  const preview = latest && isInboxPreviewCommunication(latest)
    ? latest
    : meaningful && isMeaningfulCommunication(meaningful)
      ? meaningful
      : conversation.latestMessage;
  const previewText = preview
    ? `${preview.senderType === "venue_staff" ? "You: " : ""}${preview.body || (preview.channel === "sms" ? "Photo or file" : "Attachment")}`
    : "No messages yet";
  const ChannelIcon = preview ? CHANNEL_META[preview.channel]?.icon : null;
  const eventCue = formatInboxListEventCue(conversation);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-start gap-3 border-b border-border/40 px-4 py-3.5 text-left transition-colors hover:bg-[var(--htc-hover-lift)] ${isActive ? "border-l-2 border-l-primary bg-selected" : ""}`}
    >
      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10">
        <span className="text-xs font-semibold text-primary">{initials(conversation.displayName)}</span>
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <p
            className={cn(
              "htc-record-link truncate text-sm font-medium",
              conversation.venueUnread > 0 ? "text-heading" : "text-foreground",
            )}
          >
            {conversation.audienceMode === "selected_participants" && conversation.conversationTitle
              ? conversation.conversationTitle
              : (conversation.displayName ?? "Unnamed relationship")}
          </p>
          <span className="shrink-0 text-[10px] text-muted-foreground">{timeLabel}</span>
        </div>
        {conversation.audienceMode === "selected_participants" && conversation.displayName ? (
          <p className="truncate text-[11px] text-muted-foreground">
            {conversation.displayName}
            {conversation.conversationTitle ? "" : " · Private"}
          </p>
        ) : null}
        {eventCue && (
          <p className="truncate text-[11px] text-muted-foreground">{eventCue}</p>
        )}
        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <span className="rounded-full bg-muted px-1.5 py-0.5 font-medium">
            {kindLabel}
          </span>
          {conversation.audienceMode === "selected_participants" ? (
            <span className="rounded-full bg-primary/10 px-1.5 py-0.5 font-medium text-primary">
              Selected
            </span>
          ) : null}
          {ChannelIcon && <ChannelIcon className="h-3 w-3" aria-hidden />}
          {conversation.hasAttachments && (
            <Paperclip className="h-3 w-3" aria-label="Has attachments" />
          )}
          {needsResponse && (
            <span className="rounded-full bg-destructive px-1.5 py-0.5 font-medium text-destructive-foreground">
              Needs response
            </span>
          )}
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className={`truncate text-xs ${conversation.venueUnread > 0 ? "font-medium text-foreground" : "text-muted-foreground"}`}>
            {previewText}
          </p>
          {conversation.venueUnread > 0 && (
            <span
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground"
              title={`${conversation.venueUnread} unread message${conversation.venueUnread === 1 ? "" : "s"}`}
              aria-label={`${conversation.venueUnread} unread`}
            >
              {conversation.venueUnread > 9 ? "9+" : conversation.venueUnread}
            </span>
          )}
        </div>
        {needsResponse && onNoResponseNeeded && (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              onNoResponseNeeded();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onNoResponseNeeded();
              }
            }}
            className="inline-block text-[11px] font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            No response needed
          </span>
        )}
      </div>
    </button>
  );
}

export function ConversationInbox({
  teamMembers = [],
  currentStaffId = null,
  acceptedInquiryEventTypes = null,
}: {
  teamMembers?: StaffMember[];
  currentStaffId?: string | null;
  /** venues.accepted_inquiry_event_types — Setup source of truth for Event type filter. */
  acceptedInquiryEventTypes?: unknown;
}) {
  const eventTypeFilterOptions = React.useMemo(
    () => buildInboxEventTypeFilterOptions(acceptedInquiryEventTypes),
    [acceptedInquiryEventTypes],
  );
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [items, setItems] = React.useState<ConversationSummary[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [hasMore, setHasMore] = React.useState(false);
  const [nextCursor, setNextCursor] = React.useState<{
    lastMessageAt: string | null;
    id: string;
    sortKey?: string | null;
  } | null>(null);
  const [totalUnread, setTotalUnread] = React.useState(0);
  const [totalNeedsResponse, setTotalNeedsResponse] = React.useState(0);
  const [needsResponseOverrides, setNeedsResponseOverrides] = React.useState<Record<string, boolean>>({});
  const [activeId, setActiveId] = React.useState<string | null>(() => searchParams.get("conversation"));
  const [nowMs, setNowMs] = React.useState<number | null>(null);
  const [filtersOpen, setFiltersOpen] = React.useState(false);

  React.useEffect(() => {
    const fromUrl = searchParams.get("conversation");
    if (fromUrl) setActiveId(fromUrl);
  }, [searchParams]);

  const [search, setSearch] = React.useState("");
  const [searchDebounced, setSearchDebounced] = React.useState("");
  const [filters, setFilters] = React.useState<InboxFilterState>(defaultInboxFilters);
  const [category, setCategory] = React.useState<InboxCategory>("leads");
  const [eventSearch, setEventSearch] = React.useState("");
  const [eventSearchResults, setEventSearchResults] = React.useState<InboxEventOption[]>([]);
  const [eventSearchPending, setEventSearchPending] = React.useState(false);
  const [selectedEventLabel, setSelectedEventLabel] = React.useState<string | null>(null);
  const [peopleResults, setPeopleResults] = React.useState<InboxPersonResult[]>([]);
  const [peoplePending, setPeoplePending] = React.useState(false);
  const [newMessageOpen, setNewMessageOpen] = React.useState(false);
  const [newMessageQuery, setNewMessageQuery] = React.useState("");
  const [newMessageDebounced, setNewMessageDebounced] = React.useState("");
  const [newMessagePeople, setNewMessagePeople] = React.useState<InboxPersonResult[]>([]);
  const [newMessagePeoplePending, setNewMessagePeoplePending] = React.useState(false);
  const [startingPersonId, setStartingPersonId] = React.useState<string | null>(null);
  const deepLinkResolved = React.useRef<string | null>(null);
  const listLoadGeneration = React.useRef(0);
  const newMessageInputRef = React.useRef<HTMLInputElement | null>(null);

  // Deep link: select the matching category for ?conversation=
  React.useEffect(() => {
    const fromUrl = searchParams.get("conversation");
    if (!fromUrl || deepLinkResolved.current === fromUrl) return;
    deepLinkResolved.current = fromUrl;
    void resolveInboxCategoryAction(fromUrl).then((cat) => {
      setCategory(cat);
      setFilters((f) => ({ ...f, relationship: inboxRelationshipParam(cat) }));
    });
  }, [searchParams]);

  function clearConversationDeepLink() {
    if (!searchParams.get("conversation")) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("conversation");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function selectCategory(next: InboxCategory) {
    setActiveId((current) => selectionAfterInboxCategoryChange(category, next, current));
    setCategory(next);
    setFilters((f) => ({ ...f, relationship: inboxRelationshipParam(next) }));
    // Drop ?conversation= so a prior deep link cannot restore the old thread
    // or bounce the category back via resolveInboxCategoryAction.
    clearConversationDeepLink();
  }

  React.useEffect(() => {
    setNowMs(Date.now());
  }, []);

  React.useEffect(() => {
    const t = setTimeout(() => setSearchDebounced(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  React.useEffect(() => {
    const t = setTimeout(() => setNewMessageDebounced(newMessageQuery), 250);
    return () => clearTimeout(t);
  }, [newMessageQuery]);

  React.useEffect(() => {
    if (!shouldRunInboxPeopleSearch(searchDebounced) || category === "vendors") {
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      setPeoplePending(true);
      void searchInboxPeopleAction(searchDebounced)
        .then((rows) => {
          if (cancelled) return;
          setPeopleResults(rows);
          setPeoplePending(false);
        })
        .catch(() => {
          if (cancelled) return;
          setPeopleResults([]);
          setPeoplePending(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [searchDebounced, category]);

  React.useEffect(() => {
    if (!newMessageOpen || !shouldRunInboxPeopleSearch(newMessageDebounced)) {
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      setNewMessagePeoplePending(true);
      void searchInboxPeopleAction(newMessageDebounced)
        .then((rows) => {
          if (cancelled) return;
          setNewMessagePeople(rows);
          setNewMessagePeoplePending(false);
        })
        .catch(() => {
          if (cancelled) return;
          setNewMessagePeople([]);
          setNewMessagePeoplePending(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [newMessageOpen, newMessageDebounced]);

  React.useEffect(() => {
    if (!newMessageOpen) return;
    newMessageInputRef.current?.focus();
  }, [newMessageOpen]);

  React.useEffect(() => {
    const q = eventSearch.trim();
    if (q.length < 2) {
      setEventSearchResults([]);
      setEventSearchPending(false);
      return;
    }
    setEventSearchPending(true);
    const t = setTimeout(() => {
      void searchInboxFilterEventsAction(q)
        .then(setEventSearchResults)
        .catch(() => setEventSearchResults([]))
        .finally(() => setEventSearchPending(false));
    }, 250);
    return () => clearTimeout(t);
  }, [eventSearch]);

  React.useEffect(() => {
    if (filters.eventId === INBOX_FILTER_ALL) {
      setSelectedEventLabel(null);
      return;
    }
    void getInboxFilterEventLabelAction(filters.eventId)
      .then((label) => setSelectedEventLabel(label))
      .catch(() => setSelectedEventLabel("Selected event"));
  }, [filters.eventId]);

  const queryFields = React.useMemo(
    () => inboxFiltersToQuery(filters, currentStaffId),
    [filters, currentStaffId],
  );

  const queryKey = React.useMemo(
    () => JSON.stringify({ searchDebounced, queryFields }),
    [searchDebounced, queryFields],
  );

  const hasActiveFilters = !inboxFiltersAreDefault(filters) || !!searchDebounced.trim();

  const staffLabel = React.useMemo(() => {
    if (filters.assignment.mode !== "staff") return null;
    const staffId = filters.assignment.staffId;
    return teamMembers.find((m) => m.id === staffId)?.name ?? null;
  }, [filters.assignment, teamMembers]);

  const chips = inboxActiveChips(filters, {
    eventLabel: selectedEventLabel,
    staffLabel,
  });

  const loadPage = React.useCallback(async (mode: "replace" | "append") => {
    if (mode === "replace") setLoading(true);
    else setLoadingMore(true);
    setLoadError(null);
    try {
      const page = await getConversationInboxPageAction({
        limit: 40,
        cursorLastMessageAt: mode === "append" ? nextCursor?.lastMessageAt : null,
        cursorId: mode === "append" ? nextCursor?.id : null,
        cursorSortKey: mode === "append" ? nextCursor?.sortKey : null,
        search: searchDebounced || null,
        ...queryFields,
      });
      setItems((prev) => (mode === "append" ? [...prev, ...page.conversations] : page.conversations));
      setHasMore(page.hasMore);
      setNextCursor(page.nextCursor);
      setTotalUnread(page.totalUnread);
      if (mode === "replace") setNeedsResponseOverrides({});
    } catch {
      setLoadError("Couldn’t load conversations. Try again.");
      if (mode === "replace") setItems([]);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- nextCursor only for append
  }, [searchDebounced, queryFields, nextCursor]);

  React.useEffect(() => {
    const generation = ++listLoadGeneration.current;
    setNextCursor(null);
    void (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const page = await getConversationInboxPageAction({
          limit: 40,
          search: searchDebounced || null,
          ...queryFields,
        });
        if (generation !== listLoadGeneration.current) return;
        setItems(page.conversations);
        setHasMore(page.hasMore);
        setNextCursor(page.nextCursor);
        setTotalUnread(page.totalUnread);
        setTotalNeedsResponse(page.totalNeedsResponse ?? 0);
        setNeedsResponseOverrides({});
        // Drop a thread that is not in this bucket after the list replaces.
        // While loading we keep activeId so deep links are not cleared early.
        setActiveId((current) => selectionAfterInboxListReplace({
          loading: false,
          conversationIds: page.conversations.map((c) => c.id),
          activeConversationId: current,
          deepLinkConversationId: searchParams.get("conversation"),
        }));
      } catch {
        if (generation !== listLoadGeneration.current) return;
        setLoadError("Couldn’t load conversations. Try again.");
        setItems([]);
        setHasMore(false);
        setNextCursor(null);
        setActiveId(null);
      } finally {
        if (generation === listLoadGeneration.current) setLoading(false);
      }
    })();
  }, [queryKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeSummary = items.find((c) => c.id === activeId) ?? null;

  /** Keep relationship context when a newly created private thread is not yet in the Inbox list. */
  const coupleContextRef = React.useRef<{
    relationshipId: string;
    leadId: string | null;
    clientId: string | null;
    eventId?: string | null;
    eventCount?: number;
  } | null>(null);
  React.useEffect(() => {
    if (
      activeSummary?.relationshipId
      && activeSummary.conversationKind !== "venue_vendor"
      && activeSummary.conversationKind !== "couple_vendor"
      && activeSummary.conversationKind !== "couple_vendor_inquiry"
    ) {
      coupleContextRef.current = {
        relationshipId: activeSummary.relationshipId,
        leadId: activeSummary.leadId,
        clientId: activeSummary.clientId,
        eventId: activeSummary.eventId,
        eventCount: activeSummary.eventCount,
      };
      return;
    }
    if (activeSummary && (
      activeSummary.conversationKind === "venue_vendor"
      || activeSummary.conversationKind === "couple_vendor"
      || activeSummary.conversationKind === "couple_vendor_inquiry"
    )) {
      coupleContextRef.current = null;
    }
  }, [activeSummary]);

  const inboxCoupleContext =
    activeSummary?.relationshipId
    && activeSummary.conversationKind !== "venue_vendor"
    && activeSummary.conversationKind !== "couple_vendor"
    && activeSummary.conversationKind !== "couple_vendor_inquiry"
      ? {
          relationshipId: activeSummary.relationshipId,
          leadId: activeSummary.leadId,
          clientId: activeSummary.clientId,
          eventId: activeSummary.eventId,
          eventCount: activeSummary.eventCount,
        }
      : (activeId ? coupleContextRef.current : null);
  const needsResponseCount = typeof totalNeedsResponse === "number"
    ? totalNeedsResponse
    : items.filter((c) => needsResponseForRow(c, needsResponseOverrides)).length;

  const peopleVisible = category !== "vendors" && (
    shouldRunInboxPeopleSearch(searchDebounced) || newMessageOpen
  );

  async function openInboxPerson(person: InboxPersonResult) {
    const personKey = `${person.kind}:${person.id}`;
    setStartingPersonId(personKey);
    try {
      let conversationId = person.conversationId;
      if (!conversationId) {
        const ensured = await ensureSharedRelationshipConversationAction(person.relationshipId);
        if (!ensured.ok) {
          toast.error(ensured.message || "Could not start conversation.");
          return;
        }
        conversationId = ensured.conversation.id;
      }

      const nextCategory: InboxCategory = person.kind === "client" ? "clients" : "leads";
      setCategory(nextCategory);
      setFilters((f) => ({ ...f, relationship: inboxRelationshipParam(nextCategory) }));

      const summary: ConversationSummary = {
        id: conversationId,
        relationshipId: person.relationshipId,
        displayName: person.displayName,
        lastMessageAt: null,
        venueUnread: 0,
        contactUnread: 0,
        latestMessage: null,
        assignedStaffId: null,
        assignedStaffName: null,
        leadId: person.kind === "lead" ? person.id : null,
        clientId: person.kind === "client" ? person.id : null,
        searchEmail: person.email,
        searchPhone: person.phone,
        conversationKind: "venue_couple",
        audienceMode: "relationship_shared",
      };
      coupleContextRef.current = {
        relationshipId: person.relationshipId,
        leadId: summary.leadId,
        clientId: summary.clientId,
      };
      setItems((prev) => (prev.some((c) => c.id === conversationId) ? prev : [summary, ...prev]));
      setActiveId(conversationId);
      setNewMessageOpen(false);
      setNewMessageQuery("");
      setNewMessagePeople([]);
      // Keep ?conversation= so list reloads (category switch) do not drop the new thread.
      const params = new URLSearchParams(searchParams.toString());
      params.set("conversation", conversationId);
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      deepLinkResolved.current = conversationId;
    } catch {
      toast.error("Could not start conversation. Please try again.");
    } finally {
      setStartingPersonId(null);
    }
  }

  function markConversationOpened(conversationId: string, needsResponse: boolean) {
    const priorUnread = items.find((c) => c.id === conversationId)?.venueUnread ?? 0;
    setItems((prev) => prev.map((c) => (
      c.id === conversationId
        ? { ...c, venueUnread: 0, needsResponse }
        : c
    )));
    setNeedsResponseOverrides((prev) => ({ ...prev, [conversationId]: needsResponse }));
    // Only after successful get_conversation (caller). Subtract once; repeat open with 0 is a no-op.
    if (priorUnread > 0) {
      setTotalUnread((n) => totalUnreadAfterConversationCleared(n, priorUnread));
      requestNavAttentionRefresh();
    }
  }

  function markConversationSent(
    conversationId: string,
    latestMessage: ConversationMessagePreview,
    needsResponse: boolean,
  ) {
    const priorUnread = items.find((c) => c.id === conversationId)?.venueUnread ?? 0;
    const wasNeeded = needsResponseForRow(
      items.find((c) => c.id === conversationId) ?? { id: conversationId, needsResponse: true } as ConversationSummary,
      needsResponseOverrides,
    );
    setItems((prev) => prev.map((c) => (
      c.id === conversationId
        ? {
            ...c,
            latestMessage,
            latestMeaningfulMessage: isInboxPreviewCommunication(latestMessage) ? latestMessage : c.latestMeaningfulMessage,
            lastMessageAt: latestMessage.sentAt,
            venueUnread: 0,
            needsResponse,
          }
        : c
    )));
    setNeedsResponseOverrides((prev) => ({ ...prev, [conversationId]: needsResponse }));
    // Same unread-total defect as open when send syncs venueUnread→0 with a non-zero prior.
    if (priorUnread > 0) {
      setTotalUnread((n) => totalUnreadAfterConversationCleared(n, priorUnread));
      requestNavAttentionRefresh();
    }
    if (wasNeeded && !needsResponse) {
      setTotalNeedsResponse((n) => Math.max(0, n - 1));
    }
  }

  async function markNoResponseNeeded(conversationId: string) {
    const result = await clearConversationNeedsResponseAction(conversationId);
    if (!result.ok) return;
    const wasNeeded = needsResponseForRow(
      items.find((c) => c.id === conversationId) ?? { id: conversationId, needsResponse: true } as ConversationSummary,
      needsResponseOverrides,
    );
    setItems((prev) => prev.map((c) => (
      c.id === conversationId ? { ...c, needsResponse: false } : c
    )));
    setNeedsResponseOverrides((prev) => ({ ...prev, [conversationId]: false }));
    if (wasNeeded) setTotalNeedsResponse((n) => Math.max(0, n - 1));
  }

  function clearAllFilters() {
    setActiveId((current) => selectionAfterInboxCategoryChange(category, "leads", current));
    setCategory("leads");
    setFilters(defaultInboxFilters());
    setSearch("");
    setSearchDebounced("");
    setEventSearch("");
    setEventSearchResults([]);
    setSelectedEventLabel(null);
    clearConversationDeepLink();
  }

  return (
    <div className="htc-hospitality-page flex min-w-0 w-full flex-col gap-3">
      <div className="htc-hospitality-heading htc-hospitality-intro-accent flex shrink-0 items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl font-medium text-heading">Inbox</h1>
          <p className="text-[0.95rem] text-muted-foreground">
            Email, text, and portal conversations in one place.
          </p>
          <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
            {totalUnread > 0 ? `${totalUnread} unread messages` : "No unread messages"}
            {" · "}
            {needsResponseCount > 0
              ? `${needsResponseCount} need response`
              : "None need response"}
          </p>
        </div>
        <Link href="/messaging/health" className="shrink-0 text-xs text-muted-foreground hover:text-foreground hover:underline">
          Communication Health →
        </Link>
      </div>

      <div className="htc-hospitality-toolbar flex shrink-0 flex-col gap-2">
        <div
          role="tablist"
          aria-label="Inbox category"
          className="flex min-w-0 gap-1 rounded-lg border border-[color:var(--htc-border-warm)] bg-card p-1"
        >
          {INBOX_CATEGORY_OPTIONS.map((opt) => {
            const selected = category === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => selectCategory(opt.value)}
                className={cn(
                  "min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-xs font-medium transition-colors",
                  selected ? SELECTED_SEGMENTED : IDLE_SEGMENTED,
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search conversations or people…"
              aria-label="Search inbox conversations and people"
              data-htc-inbox-search="true"
              className="h-9 w-full rounded-lg border border-[color:var(--htc-border-warm)] bg-card pl-8 pr-3 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setNewMessageOpen((open) => !open);
              setNewMessageQuery("");
              setNewMessagePeople([]);
            }}
            aria-expanded={newMessageOpen}
            data-htc-inbox-new-message="true"
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs ${
              newMessageOpen
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground"
            }`}
          >
            <Plus className="h-3.5 w-3.5" /> New message
          </button>
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            aria-expanded={filtersOpen}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs ${
              filtersOpen || !inboxFiltersAreDefault(filters)
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground"
            }`}
          >
            <Filter className="h-3.5 w-3.5" /> Filters
            {!inboxFiltersAreDefault(filters) && (
              <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">
                {chips.length}
              </span>
            )}
          </button>
        </div>
        {newMessageOpen ? (
          <div
            className="space-y-2 rounded-lg border border-border bg-muted/20 p-3"
            data-htc-inbox-new-message-panel="true"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                New message
              </p>
              <button
                type="button"
                className="text-xs font-medium text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setNewMessageOpen(false);
                  setNewMessageQuery("");
                  setNewMessagePeople([]);
                }}
              >
                Cancel
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              Find a lead or client, then open their conversation to email, text, or send a portal message.
            </p>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={newMessageInputRef}
                value={newMessageQuery}
                onChange={(e) => setNewMessageQuery(e.target.value)}
                placeholder="Search by name, email, or phone…"
                aria-label="Search people for a new message"
                data-htc-inbox-new-message-search="true"
                className="h-9 w-full rounded-lg border border-border bg-background pl-8 pr-3 text-sm"
              />
            </div>
            {newMessagePeoplePending ? (
              <p className="text-xs text-muted-foreground">Searching…</p>
            ) : shouldRunInboxPeopleSearch(newMessageDebounced) && newMessagePeople.length === 0 ? (
              <p className="text-xs text-muted-foreground">No matching leads or clients.</p>
            ) : (
              <ul className="max-h-48 space-y-1 overflow-y-auto">
                {newMessagePeople.map((person) => {
                  const key = `${person.kind}:${person.id}`;
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        disabled={startingPersonId === key}
                        onClick={() => void openInboxPerson(person)}
                        className="flex w-full flex-col rounded-md px-2 py-1.5 text-left hover:bg-muted disabled:opacity-50"
                      >
                        <span className="truncate text-sm font-medium text-foreground">{person.displayName}</span>
                        <span className="truncate text-[11px] text-muted-foreground">
                          {person.kind === "client" ? "Client" : "Lead"}
                          {person.email ? ` · ${person.email}` : ""}
                          {person.conversationId ? " · Existing conversation" : " · Start conversation"}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}
      </div>

      {chips.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilters((prev) => clearInboxChip(prev, chip.id))}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-[11px] text-foreground"
            >
              {chip.label}
              <X className="h-3 w-3 text-muted-foreground" aria-hidden />
              <span className="sr-only">Remove {chip.label}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={clearAllFilters}
            className="text-[11px] font-medium text-primary hover:underline"
          >
            Clear all
          </button>
        </div>
      )}

      {filtersOpen && (
        <div className="max-h-[min(40vh,22rem)] shrink-0 space-y-4 overflow-y-auto rounded-lg border border-border/60 bg-muted/20 p-4">
          {/* Top row: compact peer filters — equal weight, no empty cells */}
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="space-y-2">
              <legend className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Attention</legend>
              <div className="flex flex-col gap-1.5 text-xs">
                {([
                  ["all", "All"],
                  ["unread", "Unread"],
                  ["needs_response", "Needs response"],
                ] as const).map(([value, label]) => (
                  <label key={value} className="flex items-center gap-2 text-muted-foreground">
                    <input
                      type="radio"
                      name="inbox-attention"
                      checked={filters.attention === value}
                      onChange={() => setFilters((f) => ({ ...f, attention: value }))}
                      className="h-3.5 w-3.5"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Channel</legend>
              <select
                aria-label="Filter by channel"
                value={filters.channel}
                onChange={(e) => setFilters((f) => ({ ...f, channel: e.target.value }))}
                className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
              >
                <option value={INBOX_FILTER_ALL}>Any channel</option>
                <option value="email">Email</option>
                <option value="sms">Text</option>
                <option value="portal">Portal</option>
                <option value="internal_note">Internal note</option>
              </select>
            </fieldset>
          </div>

          {/* Event: full width — type list ~half, date/status/lookup stacked on the other half */}
          <fieldset className="space-y-2">
            <legend className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Event</legend>
            <div className="grid gap-4 md:grid-cols-2 md:items-start">
              <div className="space-y-1 min-w-0">
                <p className="text-[10px] text-muted-foreground">Event type</p>
                <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-border bg-background px-2 py-1.5 sm:max-h-52">
                  {eventTypeFilterOptions.map((t) => {
                    const checked = filters.eventTypes.includes(t.value);
                    return (
                      <label key={t.value} className="flex items-center gap-2 text-xs text-foreground">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => setFilters((f) => toggleInboxEventType(f, t.value))}
                          className="h-3.5 w-3.5"
                          aria-label={`Event type ${t.label}`}
                        />
                        {t.label}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="min-w-0 space-y-2">
                <label className="block space-y-0.5">
                  <span className="text-[10px] text-muted-foreground">Event date</span>
                  <select
                    aria-label="Filter by event date"
                    value={filters.eventDatePreset}
                    onChange={(e) => {
                      const preset = e.target.value as InboxEventDatePreset;
                      setFilters((f) => ({
                        ...f,
                        eventDatePreset: preset,
                        ...(preset !== "custom" ? { eventDateFrom: "", eventDateTo: "" } : {}),
                      }));
                    }}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
                  >
                    {INBOX_EVENT_DATE_PRESET_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </label>

                {filters.eventDatePreset === "custom" && (
                  <div className="flex gap-2">
                    <label className="min-w-0 flex-1 space-y-0.5">
                      <span className="text-[10px] text-muted-foreground">From</span>
                      <input
                        type="date"
                        aria-label="Custom event date from"
                        value={filters.eventDateFrom}
                        onChange={(e) => setFilters((f) => ({ ...f, eventDateFrom: e.target.value }))}
                        className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
                      />
                    </label>
                    <label className="min-w-0 flex-1 space-y-0.5">
                      <span className="text-[10px] text-muted-foreground">To</span>
                      <input
                        type="date"
                        aria-label="Custom event date to"
                        value={filters.eventDateTo}
                        onChange={(e) => setFilters((f) => ({ ...f, eventDateTo: e.target.value }))}
                        className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
                      />
                    </label>
                  </div>
                )}

                <label className="block space-y-0.5">
                  <span className="text-[10px] text-muted-foreground">Event status</span>
                  <select
                    aria-label="Filter by event status"
                    value={filters.eventStatus}
                    onChange={(e) => setFilters((f) => ({ ...f, eventStatus: e.target.value }))}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
                  >
                    <option value={INBOX_FILTER_ALL}>Any status</option>
                    <option value="draft">Draft</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="in_progress">In progress</option>
                    <option value="complete">Complete</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </label>

                <div className="space-y-1 border-t border-border/60 pt-2">
                  <p className="text-[10px] text-muted-foreground">Specific event</p>
                  {filters.eventId !== INBOX_FILTER_ALL && selectedEventLabel ? (
                    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-2 py-1.5">
                      <span className="min-w-0 flex-1 truncate text-xs text-foreground">{selectedEventLabel}</span>
                      <button
                        type="button"
                        className="shrink-0 text-[10px] font-medium text-primary hover:underline"
                        onClick={() => {
                          setFilters((f) => ({ ...f, eventId: INBOX_FILTER_ALL }));
                          setEventSearch("");
                          setEventSearchResults([]);
                        }}
                      >
                        Clear
                      </button>
                    </div>
                  ) : (
                    <>
                      <input
                        type="search"
                        aria-label="Search for a specific event"
                        placeholder="Search by event name…"
                        value={eventSearch}
                        onChange={(e) => setEventSearch(e.target.value)}
                        className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
                      />
                      {eventSearch.trim().length >= 2 && (
                        <div className="max-h-28 overflow-y-auto rounded-lg border border-border bg-background">
                          {eventSearchPending ? (
                            <p className="px-2 py-1.5 text-[10px] text-muted-foreground">Searching…</p>
                          ) : eventSearchResults.length === 0 ? (
                            <p className="px-2 py-1.5 text-[10px] text-muted-foreground">No matching events</p>
                          ) : (
                            eventSearchResults.map((ev) => (
                              <button
                                key={ev.id}
                                type="button"
                                className="block w-full truncate px-2 py-1.5 text-left text-xs hover:bg-muted/50"
                                onClick={() => {
                                  setFilters((f) => ({ ...f, eventId: ev.id }));
                                  setEventSearch("");
                                  setEventSearchResults([]);
                                  const date = ev.eventDate
                                    ? new Date(`${ev.eventDate}T12:00:00`).toLocaleDateString("en-US", {
                                        month: "short", day: "numeric", year: "numeric",
                                      })
                                    : null;
                                  setSelectedEventLabel(date ? `${ev.name} · ${date}` : ev.name);
                                }}
                              >
                                {ev.name}{ev.eventDate ? ` · ${ev.eventDate}` : ""}
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </fieldset>

          {/* Bottom row: remaining filters share the width evenly */}
          <div className="grid gap-4 sm:grid-cols-3">
            <fieldset className="space-y-2">
              <legend className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Assignment</legend>
              <select
                aria-label="Filter by assignment"
                value={
                  filters.assignment.mode === "staff"
                    ? filters.assignment.staffId
                    : filters.assignment.mode
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "any" || v === "unassigned" || v === "me") {
                    setFilters((f) => ({ ...f, assignment: { mode: v } }));
                  } else {
                    setFilters((f) => ({ ...f, assignment: { mode: "staff", staffId: v } }));
                  }
                }}
                className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
              >
                <option value="any">Anyone</option>
                <option value="me">Assigned to me</option>
                <option value="unassigned">Unassigned</option>
                {teamMembers.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Attachments</legend>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={filters.hasAttachments}
                  onChange={(e) => setFilters((f) => ({ ...f, hasAttachments: e.target.checked }))}
                  className="h-3.5 w-3.5"
                />
                Has attachments
              </label>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Sort</legend>
              <select
                aria-label="Sort conversations"
                value={filters.sort}
                onChange={(e) => setFilters((f) => ({ ...f, sort: e.target.value as InboxSort }))}
                className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
              >
                {INBOX_SORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </fieldset>
          </div>
        </div>
      )}

      {/*
       * Two-column workspace with no bounded correspondence box: the pane grows
       * to the conversation's natural height and the module scroller carries it,
       * so a long thread keeps scrolling instead of ending at a box edge. The
       * list is the only anchored column — sticky inside the pane, capped to the
       * visible workspace so "who am I talking to" stays on screen.
       * min-w-0 on the row and thread column prevents min-content expansion
       * from sliding the workspace horizontally.
       */}
      <div className="flex min-h-[calc(100svh-13rem)] min-w-0 items-start rounded-sm border border-border bg-card">
        <div
          className={`w-full shrink-0 self-start overflow-y-auto border-r border-border/60 md:sticky md:top-0 md:max-h-[calc(100svh-4rem)] md:w-80 lg:w-96 ${activeId ? "hidden md:block" : ""}`}
        >
          {loading ? (
            <p className="p-4 text-xs text-muted-foreground">Loading…</p>
          ) : loadError ? (
            <div className="space-y-2 p-4">
              <p className="text-sm font-medium text-heading">{loadError}</p>
              <button type="button" onClick={() => void loadPage("replace")} className="text-xs font-medium text-primary hover:underline">
                Try again
              </button>
            </div>
          ) : (
            <>
              {peopleVisible && shouldRunInboxPeopleSearch(searchDebounced) ? (
                <div className="border-b border-border/60" data-htc-inbox-people-results="true">
                  <p className="px-4 pt-3 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    People
                  </p>
                  {peoplePending ? (
                    <p className="px-4 py-2 text-xs text-muted-foreground">Searching people…</p>
                  ) : peopleResults.length === 0 ? (
                    <p className="px-4 py-2 text-xs text-muted-foreground">No matching leads or clients.</p>
                  ) : (
                    <ul>
                      {peopleResults.map((person) => {
                        const key = `${person.kind}:${person.id}`;
                        return (
                          <li key={key}>
                            <button
                              type="button"
                              disabled={startingPersonId === key}
                              onClick={() => void openInboxPerson(person)}
                              className="flex w-full flex-col gap-0.5 px-4 py-2.5 text-left hover:bg-muted/60 disabled:opacity-50"
                            >
                              <span className="truncate text-sm font-medium text-foreground">
                                {person.displayName}
                              </span>
                              <span className="truncate text-[11px] text-muted-foreground">
                                {person.kind === "client" ? "Client" : "Lead"}
                                {person.email ? ` · ${person.email}` : ""}
                                {person.conversationId ? " · Open conversation" : " · Start conversation"}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}

              {items.length === 0 ? (
                <div className="space-y-2 p-4">
                  {hasActiveFilters ? (
                    <>
                      <p className="text-sm font-medium text-heading">No matching conversations</p>
                      <p className="text-xs text-muted-foreground">
                        {peopleResults.length > 0
                          ? "No conversation threads match — pick someone under People to start messaging."
                          : "Nothing matches this search or filter. Clear them to see more."}
                      </p>
                      {peopleResults.length === 0 ? (
                        <button type="button" onClick={clearAllFilters} className="text-xs font-medium text-primary hover:underline">
                          Clear search and filters
                        </button>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-medium text-heading">No conversations yet</p>
                      <p className="text-xs text-muted-foreground">
                        Use New message to email, text, or send a portal message — or wait for someone to write in.
                      </p>
                      <button
                        type="button"
                        onClick={() => setNewMessageOpen(true)}
                        className="text-xs font-medium text-primary hover:underline"
                      >
                        New message
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <>
                  {shouldRunInboxPeopleSearch(searchDebounced) && category !== "vendors" ? (
                    <p className="px-4 pt-3 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Conversations
                    </p>
                  ) : null}
                  {items.map((c) => (
                    <ConversationRow
                      key={c.id}
                      conversation={c}
                      isActive={c.id === activeId}
                      needsResponse={needsResponseForRow(c, needsResponseOverrides)}
                      timeLabel={formatListTime(c.lastMessageAt, nowMs)}
                      kindLabel={inboxListKindLabel(category)}
                      onClick={() => setActiveId(c.id)}
                      onNoResponseNeeded={() => void markNoResponseNeeded(c.id)}
                    />
                  ))}
                  {hasMore && (
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => void loadPage("append")}
                      className="w-full px-4 py-3 text-center text-xs font-medium text-primary hover:underline disabled:opacity-50"
                    >
                      {loadingMore ? "Loading…" : "Load more"}
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </div>

        <div className={`flex min-w-0 flex-1 flex-col self-stretch ${activeId ? "" : "hidden min-h-[24rem] md:flex md:items-center md:justify-center"}`}>
          {activeId && inboxCoupleContext ? (
            <RelationshipConversationsPanel
              key={inboxCoupleContext.relationshipId}
              relationshipId={inboxCoupleContext.relationshipId}
              initialActiveId={activeId}
              leadId={inboxCoupleContext.leadId}
              clientId={inboxCoupleContext.clientId}
              eventId={inboxCoupleContext.eventId}
              eventCount={inboxCoupleContext.eventCount}
              teamMembers={teamMembers}
              flow="page"
              showThreadHeader
              onBack={() => setActiveId(null)}
              onActiveConversationIdChange={(id) => {
                // Inbox list rows are relationship-level. Private/selected threads live
                // inside the panel — do not replace the list selection with a thread id
                // that is not in the Inbox list (that cleared couple context and fought
                // the panel's active thread).
                if (items.some((c) => c.id === id)) setActiveId(id);
              }}
              onInboxOpened={(needsResponse) => markConversationOpened(activeId, needsResponse)}
              onInboxSent={(latestMessage, needsResponse) => {
                markConversationSent(activeId, latestMessage, needsResponse);
              }}
              onNeedsResponseCleared={() => void markNoResponseNeeded(activeId)}
            />
          ) : activeId ? (
            <ConversationThread
              key={activeId}
              flow="page"
              conversationId={activeId}
              onBack={() => setActiveId(null)}
              summary={activeSummary ?? undefined}
              teamMembers={teamMembers}
              onInboxOpened={(needsResponse) => markConversationOpened(activeId, needsResponse)}
              onInboxSent={(latestMessage, needsResponse) => {
                markConversationSent(activeId, latestMessage, needsResponse);
              }}
              onNeedsResponseCleared={() => void markNoResponseNeeded(activeId)}
            />
          ) : (
            /*
             * Color Distribution Phase 2 — no-selection workspace.
             * Calm-blue informational surface centered in the white pane.
             * Hidden below md (list-first mobile). List empty states are separate.
             */
            <div className="flex w-full flex-1 items-center justify-center px-6 py-10 md:px-10 md:py-14">
              <div className="htc-inbox-no-selection w-full max-w-md rounded-xl border px-6 py-8 text-center sm:px-8 sm:py-10">
                <p className="text-base font-semibold leading-snug text-heading sm:text-lg">
                  Select a conversation
                </p>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  Choose someone from the list to read and reply by email or text.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
