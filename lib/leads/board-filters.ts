/**
 * Board View search, event-type filter, and in-column sort.
 * Stage chips stay on List View. Board columns are the stage filter.
 */

import { normalizeEventType } from "@/lib/event-types/canonical";
import type { LeadsListSort } from "@/lib/leads/list-query";
import { compareLeadsForListPage } from "@/lib/leads/list-page-query";
import type { Lead } from "@/lib/leads/types";

export const BOARD_SORT_OPTIONS: { value: LeadsListSort; label: string }[] = [
  { value: "newest", label: "Most Recent" },
  { value: "oldest", label: "Oldest" },
  { value: "az", label: "A → Z" },
  { value: "za", label: "Z → A" },
  { value: "event_asc", label: "Event Date (Soonest)" },
  { value: "event_desc", label: "Event Date (Latest)" },
  { value: "budget_high", label: "Budget (Highest)" },
  { value: "budget_low", label: "Budget (Lowest)" },
  { value: "last_contacted", label: "Last Contacted" },
  { value: "commitment_high", label: "Most Progress" },
];

export type BoardFilterState = {
  q: string;
  eventType: string;
  sort: LeadsListSort;
};

export const DEFAULT_BOARD_FILTERS: BoardFilterState = {
  q: "",
  eventType: "all",
  sort: "newest",
};

export function leadMatchesBoardSearch(lead: Lead, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return [
    lead.firstName,
    lead.lastName,
    lead.partnerFirstName,
    lead.partnerLastName,
    lead.email,
    lead.phone,
    lead.eventType,
    lead.source,
  ].some((value) => value?.toLowerCase().includes(needle));
}

/** Counts every lead on the board, including booked and lost columns. */
export function buildBoardEventTypeCounts(leads: readonly Lead[]): Array<[string, number]> {
  const seen = new Map<string, number>();
  for (const lead of leads) {
    const key = normalizeEventType(lead.eventType);
    if (!key) continue;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return [...seen.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function filterAndSortLeadsForBoard(
  leads: readonly Lead[],
  filters: BoardFilterState,
): Lead[] {
  const eventType = filters.eventType || "all";
  const matched = leads.filter((lead) => {
    if (eventType !== "all" && normalizeEventType(lead.eventType) !== eventType) return false;
    return leadMatchesBoardSearch(lead, filters.q);
  });
  return matched.sort((a, b) => compareLeadsForListPage(a, b, filters.sort));
}

export function boardFiltersAreActive(filters: BoardFilterState): boolean {
  return filters.q.trim() !== "" || filters.eventType !== "all" || filters.sort !== "newest";
}
