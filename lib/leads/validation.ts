/**
 * Leads business logic: validation rules.
 * Pure functions — no side effects, no framework/database imports.
 */
import { LEAD_STATUSES } from "@/lib/leads/constants";
import type { LeadErrors, LeadInput, LeadStatus, TaskInput } from "@/lib/leads/types";

/** Prefer calendar years that browsers / JS Date will not remap (0–99 → 19xx). */
const MIN_LEAD_CALENDAR_YEAR = 1900;
const MAX_LEAD_CALENDAR_YEAR = 2100;

function isValidEmail(v: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

/**
 * True when `raw` is a real YYYY-MM-DD calendar day in a plausible event range.
 * Rejects 2-digit / zero-padded centuries like `0027-02-20` that display as 1927.
 */
export function isPlausibleLeadCalendarDate(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const y = Number(trimmed.slice(0, 4));
  const m = Number(trimmed.slice(5, 7));
  const d = Number(trimmed.slice(8, 10));
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(m) ||
    !Number.isInteger(d) ||
    y < MIN_LEAD_CALENDAR_YEAR ||
    y > MAX_LEAD_CALENDAR_YEAR
  ) {
    return false;
  }
  // Years are >= 1900, so Date.UTC will not apply the 0–99 → 1900+ remap.
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

export function validateLeadInput(input: LeadInput): LeadErrors {
  const errors: LeadErrors = {};

  if (!input.firstName.trim()) errors.firstName = "First name is required.";
  if (!input.lastName.trim()) errors.lastName = "Last name is required.";

  if (input.email.trim() && !isValidEmail(input.email))
    errors.email = "Enter a valid email address.";
  if (input.partnerEmail.trim() && !isValidEmail(input.partnerEmail))
    errors.partnerEmail = "Enter a valid email address.";

  if (input.guestCount.trim()) {
    const n = Number(input.guestCount);
    if (!Number.isInteger(n) || n < 0)
      errors.guestCount = "Guest count must be a whole number.";
    else if (n > 100_000) errors.guestCount = "That number looks too large.";
  }

  if (input.estimatedBudget.trim()) {
    const n = Number(input.estimatedBudget.replace(/[$,]/g, ""));
    if (isNaN(n) || n < 0)
      errors.estimatedBudget = "Enter a valid dollar amount.";
  }

  if (input.eventDate.trim() && !isPlausibleLeadCalendarDate(input.eventDate)) {
    errors.eventDate = "Enter a real preferred date.";
  }
  if (input.endDate.trim() && !isPlausibleLeadCalendarDate(input.endDate)) {
    errors.endDate = "Enter a real end date.";
  }
  if (input.inquiryDate.trim() && !isPlausibleLeadCalendarDate(input.inquiryDate)) {
    errors.inquiryDate = "Enter a real inquiry date.";
  }

  if (
    input.eventDate &&
    input.endDate &&
    !errors.eventDate &&
    !errors.endDate &&
    input.endDate < input.eventDate
  ) {
    errors.endDate = "End date must be on or after the event date.";
  }

  return errors;
}

export function validateStatus(status: string): status is LeadStatus {
  return LEAD_STATUSES.some((s) => s.value === status);
}

export function validateTaskInput(input: TaskInput): LeadErrors {
  const errors: LeadErrors = {};
  if (!input.title.trim()) errors.title = "Task title is required.";
  return errors;
}
