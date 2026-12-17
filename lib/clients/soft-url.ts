/**
 * Clients Soft-URL — sync `?filter=` / `?year=` via History API without App Router remount.
 * Filtering itself stays in-memory on the SSR-loaded client array.
 */

import {
  isPortalActivationFilter,
  parseClientListFilter,
  parseClientListYear,
  type ClientListFilterKey,
} from "@/lib/clients/list-filters";

export const CLIENTS_SOFT_FILTER_STATE_KEY = "htcClientsSoftFilter";
export const CLIENTS_SOFT_YEAR_STATE_KEY = "htcClientsSoftYear";

export type ClientsSoftHistoryState = {
  [CLIENTS_SOFT_FILTER_STATE_KEY]?: ClientListFilterKey;
  /** Selected calendar year, or null for all years. */
  [CLIENTS_SOFT_YEAR_STATE_KEY]?: number | null;
};

/** Precedence for the active Clients list filter. */
export function resolveClientListFilter(args: {
  softCommitted: ClientListFilterKey | null;
  urlFilter: ClientListFilterKey | null;
  stickyFilter: ClientListFilterKey;
}): ClientListFilterKey {
  return args.softCommitted ?? args.urlFilter ?? args.stickyFilter;
}

/** Precedence for the secondary year filter (`null` = all years). */
export function resolveClientListYear(args: {
  softCommitted: number | null | undefined;
  urlYear: number | null;
}): number | null {
  if (args.softCommitted !== undefined) return args.softCommitted;
  return args.urlYear;
}

export type ClientsListHrefPatch = {
  filter?: ClientListFilterKey;
  /** Pass `null` to clear year (all years). Omit to leave unchanged. */
  year?: number | null;
};

/** Build Clients list href preserving unrelated query params. */
export function clientsListHref(
  pathname: string,
  currentSearch: string,
  patch: ClientsListHrefPatch,
): string {
  const params = new URLSearchParams(
    currentSearch.startsWith("?") ? currentSearch.slice(1) : currentSearch,
  );
  if (patch.filter !== undefined) {
    params.set("filter", patch.filter);
  }
  if (patch.year !== undefined) {
    if (patch.year == null) params.delete("year");
    else params.set("year", String(patch.year));
  }
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/** @deprecated Prefer clientsListHref — kept for existing call sites / tests. */
export function clientsFilterHref(
  pathname: string,
  currentSearch: string,
  next: ClientListFilterKey,
): string {
  return clientsListHref(pathname, currentSearch, { filter: next });
}

export function readFilterFromLocationSearch(search: string): ClientListFilterKey | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return parseClientListFilter(params.get("filter"));
}

export function readYearFromLocationSearch(search: string): number | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return parseClientListYear(params.get("year"));
}

export function shouldPersistStickyFilter(key: ClientListFilterKey): boolean {
  return !isPortalActivationFilter(key);
}

export function softClientsHistoryState(
  filter: ClientListFilterKey,
  year: number | null = null,
): ClientsSoftHistoryState {
  return {
    [CLIENTS_SOFT_FILTER_STATE_KEY]: filter,
    [CLIENTS_SOFT_YEAR_STATE_KEY]: year,
  };
}

export function filterFromPopState(
  eventState: unknown,
  locationSearch: string,
): ClientListFilterKey | null {
  const fromState =
    eventState &&
    typeof eventState === "object" &&
    CLIENTS_SOFT_FILTER_STATE_KEY in (eventState as object)
      ? parseClientListFilter(
          String((eventState as ClientsSoftHistoryState)[CLIENTS_SOFT_FILTER_STATE_KEY] ?? ""),
        )
      : null;
  return fromState ?? readFilterFromLocationSearch(locationSearch);
}

export function yearFromPopState(
  eventState: unknown,
  locationSearch: string,
): number | null {
  if (
    eventState &&
    typeof eventState === "object" &&
    CLIENTS_SOFT_YEAR_STATE_KEY in (eventState as object)
  ) {
    const raw = (eventState as ClientsSoftHistoryState)[CLIENTS_SOFT_YEAR_STATE_KEY];
    if (raw === null) return null;
    if (typeof raw === "number" && Number.isInteger(raw)) return raw;
  }
  return readYearFromLocationSearch(locationSearch);
}
