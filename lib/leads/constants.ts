/**
 * Leads reference data: statuses, event types, sources, and defaults.
 * Pure data — no imports beyond the types file.
 */
import type { ActivityType, Lead, LeadInput, LeadStatus, RelationshipInput } from "@/lib/leads/types";
import { SALES_STAGE_META, type SalesStage } from "@/lib/leads/sales-stages";
import {
  EVENT_TYPES as CANONICAL_EVENT_TYPES,
  eventTypeLabel as labelFromCanonical,
} from "@/lib/event-types/canonical";
import { formatMoneyDisplay } from "@/lib/money/format";
import { venueToday } from "@/lib/venue/timezone";

export type StatusMeta = {
  value: SalesStage;
  label: string;
  description: string;
};

/** Board / filter vocabulary — authoritative Sales Pipeline stages. */
export const LEAD_STATUSES: StatusMeta[] = SALES_STAGE_META.map((s) => ({
  value: s.value,
  label: s.label,
  description: s.description,
}));

export const ACTIVE_STATUSES: SalesStage[] = [
  "new_inquiry",
  "outreach_sent",
  "enrolled_in_sequence",
  "tour_scheduled",
  "tour_completed",
  "proposal_sent",
];

export type Option = { value: string; label: string };

/** Canonical HTC event types — see `lib/event-types/canonical.ts`. */
export const EVENT_TYPES: Option[] = CANONICAL_EVENT_TYPES;

export const LEAD_SOURCES: Option[] = [
  { value: "website",               label: "Website" },
  { value: "referral",              label: "Referral" },
  { value: "the_knot",              label: "The Knot" },
  { value: "wedding_wire",          label: "WeddingWire" },
  { value: "zola",                  label: "Zola" },
  { value: "here_comes_the_guide",  label: "Here Comes the Guide" },
  { value: "instagram",             label: "Instagram" },
  { value: "facebook",              label: "Facebook" },
  { value: "tiktok",                label: "TikTok" },
  { value: "google",                label: "Google" },
  { value: "chatgpt_ai",            label: "ChatGPT / AI" },
  { value: "email",                 label: "Direct Email" },
  { value: "phone",                 label: "Phone Call" },
  { value: "walk_in",               label: "Walk-in" },
  { value: "other",                 label: "Other" },
];

/**
 * Blank New Lead defaults. Inquiry date must be the venue's local calendar
 * day — never `toISOString().slice(0, 10)`, which is UTC and shows tomorrow
 * for Eastern venues every evening.
 */
export function createInitialLeadInput(
  venueTimezone?: string | null,
  now: Date = new Date(),
): LeadInput {
  return {
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    preferredCommunicationChannels: [],
    partnerFirstName: "",
    partnerLastName: "",
    partnerEmail: "",
    eventType: "",
    eventDate: "",
    endDate: "",
    guestCount: "",
    estimatedBudget: "",
    source: "",
    inquiryMessage: "",
    inquiryDate: venueToday(venueTimezone ?? null, now),
  };
}

/** Human-readable display name for a lead. */
export function leadDisplayName(
  firstName: string,
  lastName: string,
  partnerFirstName?: string | null,
  partnerLastName?: string | null,
): string {
  const primary = [firstName, lastName].filter(Boolean).join(" ");
  const partner =
    partnerFirstName || partnerLastName
      ? [partnerFirstName, partnerLastName].filter(Boolean).join(" ")
      : null;
  return partner ? `${primary} & ${partner}` : primary;
}

/** Look up a sales-stage label; falls back to the raw value. */
export function statusLabel(status: string): string {
  return LEAD_STATUSES.find((s) => s.value === status)?.label ?? status;
}

export { salesStageLabel } from "@/lib/leads/sales-stages";

export function eventTypeLabel(value: string | null): string {
  return labelFromCanonical(value);
}

/** Intake/registry keys that are not offered on the manual New Lead picker. */
const INTAKE_SOURCE_LABELS: Record<string, string> = {
  facebook_lead_ads: "Facebook Lead Ads",
  email_parsed_generic: "Email — source unknown",
  tour_scheduling: "Tour Request",
};

/**
 * Legacy / alternate identifiers that map onto lead_sources keys.
 * Migration Center uses `weddingwire`; leads.source uses `wedding_wire`.
 */
const SOURCE_KEY_ALIASES: Record<string, string> = {
  weddingwire: "wedding_wire",
  theknot: "the_knot",
  herecomestheguide: "here_comes_the_guide",
  hctg: "here_comes_the_guide",
  tik_tok: "tiktok",
  chatgpt: "chatgpt_ai",
  chat_gpt: "chatgpt_ai",
  chatgptai: "chatgpt_ai",
  chat_ai: "chatgpt_ai",
  ai_chat: "chatgpt_ai",
  personal_referral: "referral",
};

/**
 * Fuzzy / contains rules for import and free-text labels that are not exact
 * vocabulary matches. Order matters — more specific social/AI checks before
 * broad referral. Keep original wording when the raw label differs from the
 * canonical display name so reporting can still show the venue's phrasing
 * in source_data.original_source_label.
 */
function resolveLeadSourceKeyFuzzy(normalized: string): string | null {
  if (normalized.includes("tiktok") || normalized.includes("tik_tok")) return "tiktok";
  if (
    normalized.includes("chatgpt")
    || normalized.includes("chat_gpt")
    || normalized.includes("chat_ai")
    || normalized === "ai"
    || normalized === "openai"
    || normalized.includes("generative_ai")
  ) {
    return "chatgpt_ai";
  }
  if (normalized.includes("referral")) return "referral";
  if (normalized.includes("instagram") || normalized === "ig") return "instagram";
  if (normalized.includes("facebook") || normalized === "fb") return "facebook";
  if (normalized.includes("wedding_wire") || normalized.includes("weddingwire")) return "wedding_wire";
  if (normalized.includes("the_knot") || normalized.includes("theknot")) return "the_knot";
  if (normalized.includes("zola")) return "zola";
  if (normalized.includes("here_comes_the_guide") || normalized.includes("hctg")) {
    return "here_comes_the_guide";
  }
  if (normalized.includes("walk_in") || normalized.includes("walkin")) return "walk_in";
  if (normalized.includes("website") || normalized.includes("web_form") || normalized.includes("webform")) {
    return "website";
  }
  return null;
}

export function sourceLabel(value: string | null): string {
  if (!value) return "";
  const key = SOURCE_KEY_ALIASES[value] ?? value;
  return LEAD_SOURCES.find((s) => s.value === key)?.label
    ?? INTAKE_SOURCE_LABELS[key]
    ?? value;
}

/**
 * Resolves free-text source values (e.g. from a CSV export of another CRM —
 * "The Knot", "website-form", "Personal Referral") against the registered
 * source vocabulary. leads.source is a real FK — unrecognized values would
 * otherwise fail the import row. Falls back to "other" rather than dropping
 * the row, and never discards the original text: the caller stores it in
 * source_data so nothing is silently lost.
 *
 * Exact / alias match first, then contains-style family rules (referral,
 * TikTok, ChatGPT/AI, common marketplace variants).
 */
export function resolveLeadSourceKey(rawValue: string | null | undefined): { key: string; originalLabel: string | null } {
  const trimmed = rawValue?.trim();
  if (!trimmed) return { key: "", originalLabel: null };
  const normalized = trimmed.toLowerCase().replace(/[\s\-./]+/g, "_").replace(/_+/g, "_");
  const aliased = SOURCE_KEY_ALIASES[normalized] ?? normalized;
  const exact = LEAD_SOURCES.find(
    (s) =>
      s.value === aliased
      || s.value === normalized
      || s.label.toLowerCase() === trimmed.toLowerCase(),
  );
  if (exact) {
    const canonicalLabel = exact.label.toLowerCase();
    const keepOriginal = trimmed.toLowerCase() !== canonicalLabel && trimmed.toLowerCase() !== exact.value;
    return { key: exact.value, originalLabel: keepOriginal ? trimmed : null };
  }
  const fuzzy = resolveLeadSourceKeyFuzzy(normalized);
  if (fuzzy) {
    const canonical = LEAD_SOURCES.find((s) => s.value === fuzzy);
    const keepOriginal =
      !canonical || trimmed.toLowerCase() !== canonical.label.toLowerCase();
    return { key: fuzzy, originalLabel: keepOriginal ? trimmed : null };
  }
  return { key: "other", originalLabel: trimmed };
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatCurrency(amount: number | null | undefined): string {
  return formatMoneyDisplay(amount, "USD");
}

/** Parse a typed money string into a storage-friendly numeric string (no $ / commas). */
export function parseMoneyInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const cleaned = trimmed.replace(/[$,\s]/g, "");
  if (!cleaned || cleaned === "." || cleaned === "-" || cleaned === "-.") return "";
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return trimmed.replace(/[$,\s]/g, "");
  return String(n);
}

/** Format a typed money field for display after blur; empty stays empty (not $0). */
export function formatMoneyInputDisplay(raw: string): string {
  const parsed = parseMoneyInput(raw);
  if (!parsed) return "";
  const n = Number(parsed);
  if (!Number.isFinite(n)) return raw;
  return formatCurrency(n);
}

/** Relative timestamp ("just now", "2 hours ago", "Jun 26") for activity feeds. */
export function formatRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(iso.slice(0, 10));
}

/** Today's date where this code runs. On the server, pass the venue's date instead. */
function localToday(): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * True when a due date is before today. Due dates are calendar days, so they
 * are compared as days: parsing one as a time makes it midnight UTC, which is
 * still the evening before in the US.
 */
export function isOverdue(iso: string | null | undefined, today: string = localToday()): boolean {
  if (!iso) return false;
  return iso.slice(0, 10) < today;
}

/** True when a due date is today. */
export function isDueToday(iso: string | null | undefined, today: string = localToday()): boolean {
  if (!iso) return false;
  return iso.slice(0, 10) === today;
}

/** Build the initial RelationshipInput from an existing lead (or blank). */
export function createInitialRelationshipInput(lead?: Lead | null): RelationshipInput {
  const scheduledDate = lead?.tourScheduledDate ?? (!lead?.tourCompleted ? lead?.tourDate : null) ?? "";
  const scheduledTime = lead?.tourScheduledTime ?? (!lead?.tourCompleted ? lead?.tourTime : null) ?? "";
  // Actual is a separate clock. Never copy the booked slot into it here —
  // a future appointment must not look like it already occurred.
  const actualDate = lead?.tourActualDate ?? "";
  const actualTime = lead?.tourActualTime ?? "";
  return {
    nextActionText: lead?.nextActionText ?? "",
    nextActionDue: lead?.nextActionDue ?? "",
    followUpDate: lead?.followUpDate ?? "",
    lastContactedAt: lead?.lastContactedAt ?? "",
    tourDate: scheduledDate || lead?.tourDate || "",
    tourTime: scheduledTime || lead?.tourTime || "",
    tourActualDate: actualDate || "",
    tourActualTime: actualTime || "",
    tourCompleted: lead?.tourCompleted ?? false,
    tourNotes: lead?.tourNotes ?? "",
  };
}

/** Human-readable label for an activity type. */
const ACTIVITY_LABELS: Partial<Record<ActivityType | string, string>> = {
  lead_created: "Inquiry received",
  status_changed: "Status updated",
  note_added: "Note added",
  note_updated: "Note edited",
  task_created: "Task added",
  task_completed: "Task completed",
  tour_scheduled: "Tour scheduled",
  follow_up_set: "Follow-up set",
  follow_up_completed: "Follow-up completed",
  last_contacted: "Marked as contacted",
  lead_updated: "Lead info updated",
  relationship_updated: "Relationship details updated",
};

export function activityLabel(type: string): string {
  return ACTIVITY_LABELS[type] ?? type;
}
