"use client";

/**
 * Multi-conversation list under a Relationship — Shared + Selected threads.
 * Everyday path stays one click on Shared; New conversation picks participants.
 */
import * as React from "react";
import { Plus } from "lucide-react";
import { ConversationThread } from "@/components/conversations/conversation-thread";
import type { ConversationSummary } from "@/lib/conversations/types";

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
};

function badge(mode: string): string {
  if (mode === "relationship_shared") return "Shared";
  return "Selected";
}

export function RelationshipConversationsPanel({
  relationshipId,
  initialConversations,
  participantOptions: initialParticipantOptions,
  leadId = null,
  clientId = null,
  eventId = null,
  eventCount,
  initialBody,
  initialSubject,
  onAuthoritativeSendSuccess,
}: {
  relationshipId: string;
  initialConversations?: RelationshipConversationRow[];
  participantOptions?: ParticipantOption[];
  leadId?: string | null;
  clientId?: string | null;
  eventId?: string | null;
  eventCount?: number;
  initialBody?: string;
  initialSubject?: string;
  onAuthoritativeSendSuccess?: () => Promise<void> | void;
}) {
  const [conversations, setConversations] = React.useState<RelationshipConversationRow[]>(
    initialConversations ?? [],
  );
  const [participantOptions, setParticipantOptions] = React.useState<ParticipantOption[]>(
    initialParticipantOptions ?? [],
  );
  const [loading, setLoading] = React.useState(!initialConversations?.length);
  const [activeId, setActiveId] = React.useState<string | null>(
    initialConversations?.find((c) => c.audienceMode === "relationship_shared")?.id
      ?? initialConversations?.[0]?.id
      ?? null,
  );
  const [composing, setComposing] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [selected, setSelected] = React.useState<Record<string, boolean>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (initialConversations?.length) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/conversations/relationship/${relationshipId}`);
        const json = (await res.json()) as {
          ok?: boolean;
          conversations?: RelationshipConversationRow[];
          participantOptions?: ParticipantOption[];
        };
        if (cancelled || !json.ok) return;
        const rows = json.conversations ?? [];
        setConversations(rows);
        setParticipantOptions(json.participantOptions ?? []);
        setActiveId(
          rows.find((c) => c.audienceMode === "relationship_shared")?.id ?? rows[0]?.id ?? null,
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [relationshipId, initialConversations]);

  const active = conversations.find((c) => c.id === activeId) ?? null;

  const summary: ConversationSummary | undefined =
    active && (leadId || clientId || eventId)
      ? {
          id: active.id,
          relationshipId,
          displayName: null,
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
        }
      : undefined;

  async function createSelected() {
    const participants = participantOptions.filter(
      (p) => selected[`${p.participantType}:${p.participantId}`],
    );
    if (!participants.length) {
      setError("Select at least one participant.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/conversations/selected", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relationshipId,
          title: title.trim() || null,
          participants: participants.map((p) => ({
            participantType: p.participantType,
            participantId: p.participantId,
          })),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; conversationId?: string; message?: string };
      if (!json.ok || !json.conversationId) {
        setError(json.message ?? "Could not create conversation.");
        return;
      }
      const row: RelationshipConversationRow = {
        id: json.conversationId,
        audienceMode: "selected_participants",
        title: title.trim() || null,
        lastMessageAt: null,
        venueUnread: 0,
      };
      setConversations((prev) => [row, ...prev]);
      setActiveId(json.conversationId);
      setComposing(false);
      setTitle("");
      setSelected({});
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

  if (!conversations.length) {
    return (
      <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
        No conversation yet.
      </div>
    );
  }

  return (
    <div className="flex min-h-[min(70svh,44rem)] flex-col overflow-hidden rounded-sm border border-border bg-card md:flex-row">
      <aside className="flex w-full shrink-0 flex-col border-b border-border md:w-56 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between px-3 py-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Conversations
          </p>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-sm px-1.5 py-1 text-xs text-foreground hover:bg-muted"
            onClick={() => setComposing((v) => !v)}
          >
            <Plus className="h-3.5 w-3.5" />
            New
          </button>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {conversations.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => {
                  setActiveId(c.id);
                  setComposing(false);
                }}
                className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm ${
                  c.id === activeId ? "bg-muted" : "hover:bg-muted/60"
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">
                    {c.title
                      || (c.audienceMode === "relationship_shared" ? "Couple (shared)" : "Selected")}
                  </span>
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
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {composing ? (
          <div className="flex flex-1 flex-col gap-3 p-4">
            <h3 className="text-sm font-semibold">New conversation</h3>
            <p className="text-xs text-muted-foreground">
              Choose who should see this thread. Portal members are not included automatically.
            </p>
            <label className="block text-xs font-medium text-muted-foreground">
              Label (optional)
              <input
                className="mt-1 w-full rounded-sm border border-border bg-background px-2 py-1.5 text-sm"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Parents — finances"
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
                onClick={() => void createSelected()}
                disabled={busy}
              >
                {busy ? "Creating…" : "Create conversation"}
              </button>
            </div>
          </div>
        ) : activeId ? (
          <ConversationThread
            conversationId={activeId}
            showHeader={false}
            summary={summary}
            initialBody={initialBody}
            initialSubject={initialSubject}
            onAuthoritativeSendSuccess={onAuthoritativeSendSuccess}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            Select a conversation.
          </div>
        )}
      </div>
    </div>
  );
}
