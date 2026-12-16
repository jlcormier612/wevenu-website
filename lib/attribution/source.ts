/**
 * Phase 2A — Reporting-safe acquisition attribution helpers.
 *
 * Historical attribution uses leads.acquisition_source (write-once at entry)
 * and lifecycle_booking_events.acquisition_source (stamped at first_booked).
 * Operational leads.source may change later and must NOT drive historical reports.
 *
 * Never invent Organic/Direct from blank UTM/referrer.
 * tour_scheduling rolls up to Website for display/grouping only — raw keys stay intact.
 * Explicit `other` is Other. Null / empty / unknown is Not recorded.
 */

import { sourceLabel } from "@/lib/leads/constants";

/** Aggregation key + UI for missing attribution. */
export const UNKNOWN_SOURCE_KEY = "unknown";
export const UNKNOWN_SOURCE_LABEL = "Not recorded";
export const OTHER_SOURCE_KEY = "other";
export const OTHER_SOURCE_LABEL = "Other";

/** Reporting labels for frozen acquisition keys. Operational dropdown labels may differ. */
const REPORTING_SOURCE_LABELS: Record<string, string> = {
  website: "Website",
  referral: "Referral",
  google: "Google",
  instagram: "Instagram",
  facebook: "Facebook",
  tiktok: "TikTok",
  chatgpt_ai: "ChatGPT / AI",
  the_knot: "The Knot",
  wedding_wire: "WeddingWire",
  zola: "Zola",
  here_comes_the_guide: "Here Comes the Guide",
  phone: "Phone",
  email: "Email",
  [OTHER_SOURCE_KEY]: OTHER_SOURCE_LABEL,
};

/**
 * Known for coverage: a stored attribution value that is not missing.
 * Explicit `other` counts as known. Null / empty / unknown do not.
 */
export function isKnownAcquisitionSource(raw: string | null | undefined): boolean {
  const t = raw?.trim();
  if (!t) return false;
  if (t === UNKNOWN_SOURCE_KEY) return false;
  return true;
}

/**
 * Reporting group key. Merges website + tour_scheduling → website.
 * Null / empty / unknown → unknown. Explicit other stays other.
 * Does not rewrite stored DB values.
 */
export function reportingSourceGroupKey(raw: string | null | undefined): string {
  const t = raw?.trim();
  if (!t || t === UNKNOWN_SOURCE_KEY) return UNKNOWN_SOURCE_KEY;
  if (t === "tour_scheduling") return "website";
  return t;
}

/** Customer-facing label for a raw or grouped acquisition source. */
export function reportingSourceDisplayLabel(raw: string | null | undefined): string {
  const key = reportingSourceGroupKey(raw);
  if (key === UNKNOWN_SOURCE_KEY) return UNKNOWN_SOURCE_LABEL;
  return REPORTING_SOURCE_LABELS[key] ?? (sourceLabel(key) || key);
}

/** Read-only Original inquiry source on Client records — same labels as reporting. */
export function originalInquirySourceDisplay(raw: string | null | undefined): string {
  return reportingSourceDisplayLabel(raw);
}

export type SourceCoverage = {
  known: number;
  total: number;
  /** Integer percent 0–100; 0 when total is 0. */
  percent: number;
};

export function computeSourceCoverage(sources: Array<string | null | undefined>): SourceCoverage {
  const total = sources.length;
  const known = sources.filter((s) => isKnownAcquisitionSource(s)).length;
  return {
    known,
    total,
    percent: total > 0 ? Math.round((100 * known) / total) : 0,
  };
}

/** Group counts by reporting key (Website rollup, Unknown bucket). */
export function groupCountsByReportingSource(
  rows: Array<{ source: string | null | undefined; weight?: number }>,
): { key: string; label: string; count: number }[] {
  const map = new Map<string, number>();
  for (const row of rows) {
    const key = reportingSourceGroupKey(row.source);
    map.set(key, (map.get(key) ?? 0) + (row.weight ?? 1));
  }
  return [...map.entries()]
    .map(([key, count]) => ({
      key,
      label: reportingSourceDisplayLabel(key === UNKNOWN_SOURCE_KEY ? null : key),
      count,
    }))
    .sort((a, b) => {
      if (a.key === UNKNOWN_SOURCE_KEY) return 1;
      if (b.key === UNKNOWN_SOURCE_KEY) return -1;
      return b.count - a.count;
    });
}

/** Median of a numeric list; null if empty. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1]! + sorted[mid]!) / 2;
  }
  return sorted[mid]!;
}

/**
 * Whole days from lead created → first lifecycle booking.
 * Returns null when either date is missing or ordering is invalid.
 */
export function timeToBookDays(
  leadCreatedAt: string | null | undefined,
  firstBookedAt: string | null | undefined,
): number | null {
  if (!leadCreatedAt || !firstBookedAt) return null;
  const start = Date.parse(leadCreatedAt);
  const end = Date.parse(firstBookedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return Math.round((end - start) / (1000 * 60 * 60 * 24));
}
