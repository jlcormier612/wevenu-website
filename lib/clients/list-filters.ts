/**
 * Canonical Client list buckets.
 *
 * All Bookings is the active working population (booked, not cancelled, not past).
 * Contacts are clients without an active booking (including imported people with no event yet).
 * Coming up is a date subset of that population (today through the next 30 days).
 * Needs Attention is an action subset of that population and can overlap Coming up.
 * Cancelled and Past are historical views, opened only by those buckets.
 * They are not five mutually exclusive lifecycle states.
 */
export type ClientListFilterKey =
  | "all"
  | "contacts"
  | "coming_up"
  | "needs_attention"
  | "cancelled"
  | "past"
  /** Luv portal-activation handoff — deep-link only, not a sticky list pill. */
  | "portal_activation";

/** Filters shown as Clients list pills. portal_activation is deep-link only. */
export const CLIENT_LIST_FILTERS: { key: Exclude<ClientListFilterKey, "portal_activation">; label: string }[] = [
  { key: "all", label: "All Bookings" },
  { key: "contacts", label: "Contacts" },
  { key: "coming_up", label: "Coming up" },
  { key: "needs_attention", label: "Needs Attention" },
  { key: "cancelled", label: "Cancelled" },
  { key: "past", label: "Past" },
];

/** Coming up is today through the next 30 calendar days, inclusive. */
export const COMING_UP_HORIZON_DAYS = 30;

const FILTER_KEYS = new Set<string>([
  ...CLIENT_LIST_FILTERS.map((f) => f.key),
  "portal_activation",
]);

/** Old Client-list URLs and saved chips. They are not buckets anymore. */
const LEGACY_FILTERS: Record<string, ClientListFilterKey> = {
  upcoming: "all",
  wedding_week: "coming_up",
  booked_business: "all",
};

export function isPortalActivationFilter(key: ClientListFilterKey): boolean {
  return key === "portal_activation";
}

export function clientListPortalActivationHref(): string {
  return "/clients?filter=portal_activation";
}

/** Minimum client shape the operational views need — Clients rows or dashboard client rows. */
export type ClientListFilterRecord = {
  id: string;
  status: string;
  eventDate: string | null;
  excludeFromBusinessReporting?: boolean;
};

export type ClientListFilterContext = {
  /** Venue-local calendar day, YYYY-MM-DD. */
  today: string;
  /** Inclusive end of Coming up (today + COMING_UP_HORIZON_DAYS), YYYY-MM-DD. */
  comingUpOut: string;
  attentionClientIds: ReadonlySet<string>;
  /**
   * Authoritative Booked client IDs (current ∪ past). Not events.booked_at.
   * When present, All Bookings / Coming up / Needs Attention / Past are
   * drawn from this set. Cancelled is status, because cancellation removes
   * the id from this set while keeping the relationship.
   */
  bookedClientIds?: ReadonlySet<string>;
};

/** Inclusive end of Coming up (today + 30 calendar days). */
export function comingUpHorizonEnd(today: string): string {
  return addDaysIso(today, COMING_UP_HORIZON_DAYS);
}

function addDaysIso(today: string, days: number): string {
  return new Date(new Date(today + "T00:00:00Z").getTime() + days * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

export function parseClientListFilter(value: string | null | undefined): ClientListFilterKey | null {
  if (!value) return null;
  if (LEGACY_FILTERS[value]) return LEGACY_FILTERS[value];
  if (!FILTER_KEYS.has(value)) return null;
  return value as ClientListFilterKey;
}

export function clientListFilterHref(key: ClientListFilterKey): string {
  return `/clients?filter=${key}`;
}

function isBookedClient(client: ClientListFilterRecord, ctx: ClientListFilterContext): boolean {
  if (client.status === "cancelled") return false;
  if (ctx.bookedClientIds) return ctx.bookedClientIds.has(client.id);
  return true;
}

/**
 * Clients without an active booking — including imported contacts that have
 * not been attached to an event yet. Not a booked event.
 */
function isUnbookedContact(client: ClientListFilterRecord, ctx: ClientListFilterContext): boolean {
  if (client.status === "cancelled") return false;
  if (ctx.bookedClientIds) return !ctx.bookedClientIds.has(client.id);
  return !client.eventDate;
}

function isPastBooking(client: ClientListFilterRecord, ctx: ClientListFilterContext): boolean {
  return isBookedClient(client, ctx) && !!client.eventDate && client.eventDate < ctx.today;
}

/** Active working population: booked, not cancelled, and not a past event date. */
function isAllBooking(client: ClientListFilterRecord, ctx: ClientListFilterContext): boolean {
  return isBookedClient(client, ctx) && !isPastBooking(client, ctx);
}

export function clientMatchesListFilter(
  client: ClientListFilterRecord,
  key: ClientListFilterKey,
  ctx: ClientListFilterContext,
): boolean {
  switch (key) {
    case "all":
      return isAllBooking(client, ctx);
    case "contacts":
      return isUnbookedContact(client, ctx);
    case "coming_up":
      return (
        isAllBooking(client, ctx)
        && !!client.eventDate
        && client.eventDate >= ctx.today
        && client.eventDate <= ctx.comingUpOut
      );
    case "needs_attention":
      return isAllBooking(client, ctx) && ctx.attentionClientIds.has(client.id);
    case "past":
      return isPastBooking(client, ctx);
    case "cancelled":
      return client.status === "cancelled";
    case "portal_activation":
      // Current Booked couples only — same population as the portal-open milestone.
      return isAllBooking(client, ctx);
  }
}

export type ClientListRowKind = "contact" | "booked" | "past" | "cancelled";

/** Clients list chip — membership and event date, not clients.status. */
export function clientListRowKind(
  client: ClientListFilterRecord,
  ctx: ClientListFilterContext,
): ClientListRowKind {
  if (client.status === "cancelled") return "cancelled";
  if (isPastBooking(client, ctx)) return "past";
  if (isBookedClient(client, ctx) && !isUnbookedContact(client, ctx)) return "booked";
  return "contact";
}

export function countClientListFilters(
  clients: ClientListFilterRecord[],
  ctx: ClientListFilterContext,
  year: number | null = null,
): Record<Exclude<ClientListFilterKey, "portal_activation">, number> {
  const counts = {} as Record<Exclude<ClientListFilterKey, "portal_activation">, number>;
  for (const { key } of CLIENT_LIST_FILTERS) {
    counts[key] = clients.filter(
      (c) => clientMatchesListFilter(c, key, ctx) && clientMatchesEventYear(c, year),
    ).length;
  }
  return counts;
}

/** Calendar year from an ISO event date (YYYY-MM-DD). Invalid / missing → null. */
export function eventDateYear(eventDate: string | null | undefined): number | null {
  if (!eventDate || eventDate.length < 4) return null;
  const y = Number(eventDate.slice(0, 4));
  if (!Number.isInteger(y) || y < 1000 || y > 9999) return null;
  return y;
}

/**
 * Secondary Clients list year filter. `null` = all years.
 * Rows without a usable event date never match a selected year.
 */
export function clientMatchesEventYear(
  client: Pick<ClientListFilterRecord, "eventDate">,
  year: number | null,
): boolean {
  if (year == null) return true;
  return eventDateYear(client.eventDate) === year;
}

/** Distinct event-date years present in the list, ascending. Auto-updates as data changes. */
export function deriveClientListYears(
  clients: Pick<ClientListFilterRecord, "eventDate">[],
): number[] {
  const years = new Set<number>();
  for (const c of clients) {
    const y = eventDateYear(c.eventDate);
    if (y != null) years.add(y);
  }
  return [...years].sort((a, b) => a - b);
}

/** Parse `?year=` — accepts a 4-digit calendar year only. */
export function parseClientListYear(value: string | null | undefined): number | null {
  if (!value) return null;
  if (!/^\d{4}$/.test(value)) return null;
  const y = Number(value);
  if (!Number.isInteger(y) || y < 1000 || y > 9999) return null;
  return y;
}
