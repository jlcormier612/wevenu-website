/**
 * Split list rows by event date so current/upcoming work stays above
 * past/completed history.
 */

export type EventDateBucket = "upcoming" | "past" | "undated";

export function eventDateBucket(
  eventDate: string | null | undefined,
  today: string,
): EventDateBucket {
  const day = eventDate?.trim().slice(0, 10) || "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "undated";
  return day < today ? "past" : "upcoming";
}

export function partitionByEventDate<T extends { eventDate?: string | null }>(
  rows: readonly T[],
  today: string,
): { upcoming: T[]; past: T[]; undated: T[] } {
  const upcoming: T[] = [];
  const past: T[] = [];
  const undated: T[] = [];
  for (const row of rows) {
    const bucket = eventDateBucket(row.eventDate, today);
    if (bucket === "past") past.push(row);
    else if (bucket === "undated") undated.push(row);
    else upcoming.push(row);
  }
  upcoming.sort((a, b) => (a.eventDate ?? "").localeCompare(b.eventDate ?? ""));
  past.sort((a, b) => (b.eventDate ?? "").localeCompare(a.eventDate ?? ""));
  return { upcoming, past, undated };
}
