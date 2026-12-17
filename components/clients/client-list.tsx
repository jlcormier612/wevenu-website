"use client";

import * as React from "react";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";

import { ClientListStatusBadge } from "@/components/clients/client-status-badge";
import { PortalActivationRowActions } from "@/components/clients/portal-activation-row-actions";
import {
  navigationPendingOnClick,
  useNavigationPending,
} from "@/components/shell/navigation-pending";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PortalActivationState } from "@/lib/activation/portal-open-milestone";
import { portalActivationStateLabel, portalPendingDeliveryLabel } from "@/lib/activation/portal-open-milestone";
import {
  clientDisplayName,
  eventTypeLabel,
  formatDate,
} from "@/lib/clients/constants";
import {
  CLIENT_LIST_FILTERS,
  clientListRowKind,
  clientMatchesEventYear,
  clientMatchesListFilter,
  countClientListFilters,
  deriveClientListYears,
  isPortalActivationFilter,
  parseClientListFilter,
  parseClientListYear,
  comingUpHorizonEnd,
  type ClientListFilterKey,
} from "@/lib/clients/list-filters";
import {
  clientsListHref,
  filterFromPopState,
  resolveClientListFilter,
  resolveClientListYear,
  shouldPersistStickyFilter,
  softClientsHistoryState,
  yearFromPopState,
} from "@/lib/clients/soft-url";
import {
  formatClientAttentionPrimary,
  type ClientAttentionSummary,
} from "@/lib/clients/attention";
import type { Client } from "@/lib/clients/types";
import {
  ATTENTION_CHIP,
  ATTENTION_CHIP_COUNT,
  SELECTED_CHIP,
  SELECTED_CHIP_COUNT,
} from "@/lib/ui/selected-state";
import { cn } from "@/lib/utils";

// Operational buckets: All Bookings is the working list. Coming up and
// Needs Attention are subsets of it. Cancelled and Past are historical.
type SortKey = "event_asc" | "event_desc" | "az" | "za" | "newest";

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "event_asc",  label: "Event Date (Soonest)" },
  { value: "event_desc", label: "Event Date (Latest)" },
  { value: "az",         label: "A → Z" },
  { value: "za",         label: "Z → A" },
  { value: "newest",     label: "Most Recent" },
];

// Sticky filter — a browser preference, not a synced one. First visit
// opens All Bookings, the active working list.
const FILTER_STORAGE_KEY = "wevenu-clients-filter";

function loadSavedFilter(): ClientListFilterKey | null {
  if (typeof window === "undefined") return null;
  try {
    return parseClientListFilter(window.localStorage.getItem(FILTER_STORAGE_KEY));
  } catch {
    return null;
  }
}

function persistFilter(next: ClientListFilterKey) {
  try { window.localStorage.setItem(FILTER_STORAGE_KEY, next); } catch { /* ignore */ }
}

export function ClientList({
  clients,
  attentionClientIds = new Set(),
  attentionByClientId = {},
  bookedClientIds = new Set(),
  today,
  portalActivationByClientId = {},
  portalActivationProgress,
}: {
  clients: Client[];
  attentionClientIds?: Set<string>;
  /** Primary Needs Attention reason for flagged rows (serializable Record). */
  attentionByClientId?: Record<string, ClientAttentionSummary>;
  /** Clients with events.booked_at set and the event not cancelled. */
  bookedClientIds?: Set<string>;
  today: string;
  portalActivationByClientId?: Record<string, {
    state: PortalActivationState;
    invitationId: string | null;
    invitationStatus: "pending" | "accepted" | "revoked" | null;
    deliveryStatus?: string | null;
    providerMessageId?: string | null;
  }>;
  portalActivationProgress?: { opened: number; target: number };
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const navPending = useNavigationPending();
  const urlFilter = parseClientListFilter(searchParams.get("filter"));
  const urlYear = parseClientListYear(searchParams.get("year"));
  const [query, setQuery] = React.useState("");
  const [storedFilter, setStoredFilter] = React.useState<ClientListFilterKey>(() => {
    const saved = loadSavedFilter();
    if (saved && isPortalActivationFilter(saved)) return "all";
    return saved ?? "all";
  });
  /** Soft-URL committed filter — wins over stale useSearchParams after history sync. */
  const [softCommitted, setSoftCommitted] = React.useState<ClientListFilterKey | null>(null);
  /** Soft-URL year — `undefined` means “not soft-committed yet” (fall back to URL). */
  const [softYear, setSoftYear] = React.useState<number | null | undefined>(undefined);
  const [sort, setSort] = React.useState<SortKey>("event_asc");
  const filter = resolveClientListFilter({
    softCommitted,
    urlFilter,
    stickyFilter: storedFilter,
  });
  const year = resolveClientListYear({ softCommitted: softYear, urlYear });
  const portalMode = isPortalActivationFilter(filter);
  const searchParamsKey = searchParams.toString();

  // Real App Router navigations (Dashboard / Booked→Clients deep-links) update
  // searchParams — adopt them and clear soft commit so URL wins explicitly.
  React.useEffect(() => {
    if (urlFilter) {
      setSoftCommitted(urlFilter);
      if (shouldPersistStickyFilter(urlFilter)) {
        setStoredFilter(urlFilter);
        persistFilter(urlFilter);
      }
    }
    setSoftYear(urlYear);
  }, [urlFilter, urlYear, searchParamsKey]);

  const pushClientsSoftUrl = React.useCallback((
    nextFilter: ClientListFilterKey,
    nextYear: number | null,
  ) => {
    const href = clientsListHref(pathname, searchParamsKey, {
      filter: nextFilter,
      year: nextYear,
    });
    const state = softClientsHistoryState(nextFilter, nextYear);
    // Soft-URL: History API only — no router.replace / layout remount.
    window.history.pushState(state, "", href);
  }, [pathname, searchParamsKey]);

  const setFilter = React.useCallback((next: ClientListFilterKey) => {
    setSoftCommitted(next);
    if (shouldPersistStickyFilter(next)) {
      setStoredFilter(next);
      persistFilter(next);
    }
    pushClientsSoftUrl(next, year);
  }, [pushClientsSoftUrl, year]);

  const setYear = React.useCallback((next: number | null) => {
    setSoftYear(next);
    pushClientsSoftUrl(filter, next);
  }, [pushClientsSoftUrl, filter]);

  const clearListFilters = React.useCallback(() => {
    setQuery("");
    setSoftCommitted("all");
    setStoredFilter("all");
    persistFilter("all");
    setSoftYear(null);
    pushClientsSoftUrl("all", null);
  }, [pushClientsSoftUrl]);

  React.useEffect(() => {
    function onPopState(event: PopStateEvent) {
      const nextFilter =
        filterFromPopState(event.state, window.location.search) ??
        storedFilter;
      const nextYear = yearFromPopState(event.state, window.location.search);
      setSoftCommitted(nextFilter);
      setSoftYear(nextYear);
      if (shouldPersistStickyFilter(nextFilter)) {
        setStoredFilter(nextFilter);
        persistFilter(nextFilter);
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [storedFilter]);

  // Venue-local today, passed from the server — same string the Dashboard count uses.
  const comingUpOut = React.useMemo(() => comingUpHorizonEnd(today), [today]);
  const filterCtx = React.useMemo(
    () => ({ today, comingUpOut, attentionClientIds, bookedClientIds }),
    [today, comingUpOut, attentionClientIds, bookedClientIds],
  );

  const availableYears = React.useMemo(() => deriveClientListYears(clients), [clients]);

  // If the selected year disappears from data, fall back to all years.
  React.useEffect(() => {
    if (year != null && availableYears.length > 0 && !availableYears.includes(year)) {
      setSoftYear(null);
      pushClientsSoftUrl(filter, null);
    }
  }, [year, availableYears, filter, pushClientsSoftUrl]);

  const yearSelectItems = React.useMemo(
    () => [
      { value: "all", label: "All years" },
      ...availableYears.map((y) => ({ value: String(y), label: String(y) })),
    ],
    [availableYears],
  );

  const filtered = React.useMemo(() => {
    const q = query.toLowerCase().trim();
    const base = clients.filter((c) => {
      if (!clientMatchesListFilter(c, filter, filterCtx)) return false;
      if (!clientMatchesEventYear(c, year)) return false;
      if (!q) return true;
      return [c.firstName, c.lastName, c.partnerFirstName, c.partnerLastName, c.email, c.eventType]
        .some((v) => v?.toLowerCase().includes(q));
    });
    const sorted = [...base].sort((a, b) => {
      if (portalMode) {
        const order: Record<PortalActivationState, number> = {
          not_invited: 0,
          invited_not_opened: 1,
          opened: 2,
        };
        const aState = portalActivationByClientId[a.id]?.state ?? "not_invited";
        const bState = portalActivationByClientId[b.id]?.state ?? "not_invited";
        if (order[aState] !== order[bState]) return order[aState] - order[bState];
      }
      switch (sort) {
        case "event_desc": return (b.eventDate ?? "") < (a.eventDate ?? "") ? -1 : 1;
        case "az":         return (a.firstName ?? "").localeCompare(b.firstName ?? "");
        case "za":         return (b.firstName ?? "").localeCompare(a.firstName ?? "");
        case "newest":     return (b.createdAt ?? "") < (a.createdAt ?? "") ? -1 : 1;
        default:           return (a.eventDate ?? "9999") < (b.eventDate ?? "9999") ? -1 : 1;
      }
    });
    return sorted;
  }, [clients, query, filter, year, sort, filterCtx, portalMode, portalActivationByClientId]);

  const counts = React.useMemo(
    () => countClientListFilters(clients, filterCtx, year),
    [clients, filterCtx, year],
  );

  // A wedding happening today is the one fact the pills don't already say.
  const weddingDayToday = React.useMemo(
    () => clients.filter((c) => c.status !== "cancelled" && c.eventDate === today).length,
    [clients, today],
  );

  return (
    <div
      className="space-y-4"
      data-testid="clients-list-root"
      data-clients-soft-filter={softCommitted != null ? "1" : "0"}
      data-clients-filter={filter}
      data-clients-year={year == null ? "all" : String(year)}
    >
      {portalMode && portalActivationProgress ? (
        <div
          className="rounded-lg border border-border bg-muted/20 px-4 py-3 space-y-1"
          data-testid="portal-activation-banner"
        >
          <p className="text-sm font-medium text-heading">Get 3 couples started in their portals</p>
          <p className="text-xs text-muted-foreground">
            {portalActivationProgress.opened} of {portalActivationProgress.target} booked couples have opened their planning portal.
            Invite the rest, or resend if they haven’t opened yet.
          </p>
        </div>
      ) : null}
      {weddingDayToday > 0 && !portalMode && (
        <p className="text-sm font-medium text-heading">
          🎉 {`${weddingDayToday} wedding${weddingDayToday === 1 ? "" : "s"} today`}
        </p>
      )}
      {filter === "all" && counts.contacts > 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="imported-contacts-hint">
          {counts.contacts} contact{counts.contacts === 1 ? "" : "s"} without a booking{" "}
          {counts.contacts === 1 ? "is" : "are"} listed under{" "}
          <button
            type="button"
            className="font-medium text-primary hover:underline"
            onClick={() => setFilter("contacts")}
          >
            Contacts
          </button>
          . All Bookings only shows clients with an active booking.
        </p>
      ) : null}
      {filter === "contacts" ? (
        <p className="text-sm text-muted-foreground" data-testid="contacts-filter-hint">
          These are clients without an active booking yet. They are not booked events.
        </p>
      ) : null}
      <div className="htc-hospitality-toolbar space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by client or event type…" className="border-[color:var(--htc-border-warm)] bg-card pl-9" />
          </div>
          {availableYears.length > 0 ? (
            <Select
              value={year == null ? "all" : String(year)}
              onValueChange={(v) => setYear(v === "all" ? null : Number(v))}
              items={yearSelectItems}
            >
              <SelectTrigger
                className="h-9 w-full border-[color:var(--htc-border-warm)] bg-card sm:w-36 text-sm text-muted-foreground"
                data-testid="clients-year-filter"
                aria-label="Filter by event year"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {yearSelectItems.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Select value={sort} onValueChange={(v) => setSort(v as SortKey)} items={SORT_OPTIONS}>
            <SelectTrigger className="h-9 w-full border-[color:var(--htc-border-warm)] bg-card sm:w-52 text-sm text-muted-foreground">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>{SORT_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {/* Operational view pills — what to look at, not what stage a record is in */}
        <div className="flex flex-wrap gap-1.5">
          {CLIENT_LIST_FILTERS.map(({ key, label }) => {
            const count = counts[key];
            const active = filter === key;
            const attention = key === "needs_attention";
            return (
              <button key={key} type="button" onClick={() => setFilter(key)}
                aria-pressed={active}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  active
                    ? SELECTED_CHIP
                    : attention
                      ? ATTENTION_CHIP
                      : "border-[color:var(--htc-border-warm)] bg-card text-foreground hover:border-[color-mix(in_oklch,var(--htc-eucalyptus)_45%,var(--htc-border-warm))]",
                )}>
                {label}
                <span
                  className={cn(
                    "rounded-full px-1.5 py-px text-[10px] font-semibold",
                    active
                      ? SELECTED_CHIP_COUNT
                      : attention
                        ? ATTENTION_CHIP_COUNT
                        : "bg-[color:var(--htc-canvas)] text-muted-foreground",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {clients.length === 0 && (
        <div
          className="flex flex-col items-center justify-center rounded-sm border border-dashed border-border bg-card/40 py-16 text-center"
          data-clients-empty="true"
        >
          <p className="font-heading text-lg font-medium text-heading">No clients yet</p>
          <p className="mt-1 mb-4 max-w-md text-sm text-muted-foreground">
            Add your first client or import an existing client list. You can also convert a booked lead inquiry here later.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button render={<Link href="/clients/new" />}>Add your first client</Button>
            <Button render={<Link href="/setup-hub/bring-your-business?stage=clients" />} variant="outline">Import Clients</Button>
          </div>
        </div>
      )}

      {clients.length > 0 && filtered.length === 0 && (
        <div className="rounded-sm border border-dashed border-border py-10 text-center space-y-2">
          <p className="text-sm text-muted-foreground">No clients match your filters.</p>
          {filter === "all" && counts.contacts > 0 ? (
            <p className="mx-auto max-w-md text-xs text-muted-foreground">
              All Bookings only shows clients with an active booking.{" "}
              <button
                type="button"
                className="font-medium text-primary hover:underline"
                onClick={() => setFilter("contacts")}
              >
                View {counts.contacts} contact{counts.contacts === 1 ? "" : "s"}
              </button>
              {" "}without a booking, or{" "}
              <Link href="/setup-hub/bring-your-business" className="font-medium text-primary hover:underline">
                bring over their events
              </Link>
              .
            </p>
          ) : null}
          <Button variant="link" size="sm" className="mt-1" onClick={clearListFilters}>Clear filters</Button>
        </div>
      )}

      {filtered.length > 0 && (
        <div className="htc-hospitality-table">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Client</TableHead>
                <TableHead>Event Type</TableHead>
                <TableHead>Event Date</TableHead>
                {portalMode ? <TableHead>Portal</TableHead> : <TableHead>Status</TableHead>}
                {!portalMode ? <TableHead>Guests</TableHead> : null}
                <TableHead className={portalMode ? "min-w-[10rem]" : "w-16"} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((client) => {
                const portal = portalActivationByClientId[client.id];
                const portalState = portal?.state ?? "not_invited";
                const needsAttention = attentionClientIds.has(client.id);
                const attentionSummary = attentionByClientId[client.id] ?? null;
                const attentionLabel = attentionSummary
                  ? formatClientAttentionPrimary(attentionSummary)
                  : null;
                const openHref = `/clients/${client.id}`;
                const openTitle = clientDisplayName(
                  client.firstName,
                  client.lastName,
                  client.partnerFirstName,
                  client.partnerLastName,
                );
                const onOpenBooking = navigationPendingOnClick(
                  navPending?.begin,
                  openHref,
                  undefined,
                  { optimisticTitle: openTitle },
                );
                return (
                  <TableRow
                    key={client.id}
                    className="group"
                    data-portal-state={portalMode ? portalState : undefined}
                    data-attention={!portalMode && needsAttention ? "true" : undefined}
                  >
                    <TableCell className="font-medium text-foreground">
                      <Link
                        href={openHref}
                        prefetch={false}
                        className="htc-record-link"
                        onClick={onOpenBooking}
                      >
                        {openTitle}
                      </Link>
                      {client.email && <p className="text-xs text-muted-foreground">{client.email}</p>}
                    </TableCell>
                    <TableCell>
                      {client.eventType
                        ? <Badge variant="outline">{eventTypeLabel(client.eventType)}</Badge>
                        : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="text-sm">
                      {client.eventDate ? formatDate(client.eventDate) : <span className="text-muted-foreground">TBD</span>}
                    </TableCell>
                    {portalMode ? (
                      <TableCell className="text-sm" data-testid={`portal-state-${client.id}`}>
                        {portalState === "invited_not_opened" && portal?.invitationStatus === "pending"
                          ? portalPendingDeliveryLabel(portal.deliveryStatus, portal.providerMessageId)
                          : portalActivationStateLabel(portalState)}
                      </TableCell>
                    ) : (
                      <TableCell>
                        <div className="space-y-0.5">
                          <ClientListStatusBadge kind={clientListRowKind(client, filterCtx)} />
                          {needsAttention && attentionLabel ? (
                            <p
                              className="text-xs text-destructive"
                              data-testid={`attention-reason-${client.id}`}
                            >
                              {attentionLabel}
                            </p>
                          ) : null}
                        </div>
                      </TableCell>
                    )}
                    {!portalMode ? (
                      <TableCell className="text-sm">
                        {client.guestCount != null ? client.guestCount.toLocaleString() : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                    ) : null}
                    <TableCell>
                      {portalMode ? (
                        <PortalActivationRowActions
                          row={{
                            clientId: client.id,
                            firstName: client.firstName,
                            lastName: client.lastName,
                            partnerFirstName: client.partnerFirstName,
                            partnerLastName: client.partnerLastName,
                            email: client.email,
                            state: portalState,
                            invitationId: portal?.invitationId ?? null,
                            invitationStatus: portal?.invitationStatus ?? null,
                          }}
                        />
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          render={
                            <Link href={openHref} prefetch={false} onClick={onOpenBooking} />
                          }
                        >
                          View →
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
