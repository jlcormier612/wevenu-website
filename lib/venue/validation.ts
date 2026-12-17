/**
 * Venue Setup business logic: validation rules.
 *
 * Pure functions, no side effects, no framework/database imports. Run on the
 * client for per-step gating AND authoritatively on the server before any
 * write. Keeping the rules here (not in components or SQL) is the single source
 * of truth for "what makes a valid venue".
 */
import { TIME_ZONES, VENUE_TYPES } from "@/lib/venue/constants";
import type { VenueSetupErrors, VenueSetupInput } from "@/lib/venue/types";

// ---- primitive validators ---------------------------------------------------

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function isValidUrl(value: string): boolean {
  const v = value.trim();
  if (!v) return false;
  try {
    const url = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    return Boolean(url.hostname) && url.hostname.includes(".");
  } catch {
    return false;
  }
}

export function isValidHexColor(value: string): boolean {
  return /^#([0-9a-fA-F]{6})$/.test(value.trim());
}

export function isValidTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

// ---- wizard step model ------------------------------------------------------

export const SETUP_STEPS = [
  "venue-info",
  "venue-details",
  // Business hours removed from customer setup/settings — they do not drive
  // tours, messaging, or bookings. Rows may still exist in DB / HQ payloads.
  "brand",
  "owner",
  // Pre-Launch Commercial Readiness, Initiative 1 (2026-08-03) — Guided
  // Setup's business-sequence journey. These have no fields of their own (no
  // validation to run) — they're the Bring Your Business / Offerings /
  // Business Tools / Lead Capture / People stages, each either real-data-
  // driven (a status check against live counts) or an embedded flow
  // (Migration Center, Lead Capture) that writes through its own existing,
  // already-validated create paths.
  "bring-your-business",
  "your-offerings",
  "business-tools",
  "lead-capture",
  "your-people",
  "review",
] as const;

export type SetupStepId = (typeof SETUP_STEPS)[number];

/** Which fields each step is responsible for (drives per-step validation). */
export const STEP_FIELDS: Record<SetupStepId, string[]> = {
  "venue-info": [
    "name",
    "businessName",
    "email",
    "phone",
    "website",
    "addressLine1",
    "addressLine2",
    "city",
    "stateRegion",
    "postalCode",
    "country",
  ],
  "venue-details": ["venueType", "capacity", "timezone"],
  brand: ["primaryColor", "secondaryColor", "accentColor", "neutralColor"],
  owner: ["ownerFullName", "ownerEmail", "ownerTitle", "currency", "weekStartsOn"],
  "bring-your-business": [],
  "your-offerings": [],
  "business-tools": [],
  "lead-capture": [],
  "your-people": [],
  review: [],
};

/** The stage grouping Guided Setup presents in its header — "Your Venue"
 * bundles the 5 pre-existing settings steps under one umbrella, matching
 * what a venue actually experiences as one topic even though it's several
 * form steps internally. Business sequence (2026-08-17): Venue → Bring
 * Your Business → Your Offerings → Business Tools / Lead Capture → Your
 * People → Ready. Financial/accounting integrations (QuickBooks, Stripe)
 * are not part of initial setup — they remain available from Settings,
 * introduced later once the venue is actually ready to configure them. */
export const SETUP_STAGES = [
  { id: "venue", label: "Your Venue" },
  { id: "bring-your-business", label: "Bring Your Business" },
  { id: "your-offerings", label: "Your Offerings" },
  { id: "business-tools", label: "Business Tools / Lead Capture" },
  { id: "your-people", label: "Your People" },
  { id: "ready", label: "Ready to Go" },
] as const;

export type SetupStageId = (typeof SETUP_STAGES)[number]["id"];

export const STAGE_FOR_STEP: Record<SetupStepId, SetupStageId> = {
  "venue-info": "venue",
  "venue-details": "venue",
  brand: "venue",
  owner: "venue",
  "bring-your-business": "bring-your-business",
  "your-offerings": "your-offerings",
  "business-tools": "business-tools",
  "lead-capture": "business-tools",
  "your-people": "your-people",
  review: "ready",
};

// ---- field rules ------------------------------------------------------------

/**
 * Validate every field and return a flat map of errors. Business-hours errors
 * are keyed as `hours.<dayOfWeek>`.
 */
export function validateVenueSetup(input: VenueSetupInput): VenueSetupErrors {
  const errors: VenueSetupErrors = {};

  // Venue information
  if (!input.name.trim()) {
    errors.name = "Venue name is required.";
  } else if (input.name.trim().length < 2) {
    errors.name = "Venue name is too short.";
  }
  if (input.email.trim() && !isValidEmail(input.email)) {
    errors.email = "Enter a valid email address.";
  }
  if (input.website.trim() && !isValidUrl(input.website)) {
    errors.website = "Enter a valid website URL.";
  }

  // Venue profile
  if (input.venueType && !VENUE_TYPES.some((t) => t.value === input.venueType)) {
    errors.venueType = "Choose a venue type from the list.";
  }
  if (input.capacity.trim()) {
    const n = Number(input.capacity);
    if (!Number.isInteger(n) || n < 0) {
      errors.capacity = "Capacity must be a whole number.";
    } else if (n > 1_000_000) {
      errors.capacity = "That capacity looks too large.";
    }
  }
  if (!input.timezone.trim()) {
    errors.timezone = "Select a time zone.";
  } else if (!TIME_ZONES.some((t) => t.value === input.timezone)) {
    errors.timezone = "Choose a time zone from the list.";
  }

  // Business hours
  for (const h of input.businessHours) {
    if (!h.isOpen) continue;
    if (!isValidTime(h.openTime) || !isValidTime(h.closeTime)) {
      errors[`hours.${h.dayOfWeek}`] = "Set both open and close times.";
    } else if (h.openTime >= h.closeTime) {
      errors[`hours.${h.dayOfWeek}`] = "Closing time must be after opening time.";
    }
  }

  // Brand
  if (!isValidHexColor(input.primaryColor)) {
    errors.primaryColor = "Use a 6-digit hex color (e.g. #5D6F5D).";
  }
  if (!isValidHexColor(input.secondaryColor)) {
    errors.secondaryColor = "Use a 6-digit hex color (e.g. #4F5F4F).";
  }
  if (!isValidHexColor(input.accentColor)) {
    errors.accentColor = "Use a 6-digit hex color.";
  }
  if (!isValidHexColor(input.neutralColor)) {
    errors.neutralColor = "Use a 6-digit hex color.";
  }

  // Owner + basic settings
  if (!input.ownerFullName.trim()) {
    errors.ownerFullName = "Owner name is required.";
  }
  if (input.ownerEmail.trim() && !isValidEmail(input.ownerEmail)) {
    errors.ownerEmail = "Enter a valid email address.";
  }

  return errors;
}

/** Validate only the fields owned by a given step. */
export function validateStep(
  step: SetupStepId,
  input: VenueSetupInput,
): VenueSetupErrors {
  const all = validateVenueSetup(input);
  const owned = STEP_FIELDS[step];
  const out: VenueSetupErrors = {};
  for (const [key, message] of Object.entries(all)) {
    const base = key.startsWith("hours.") ? "businessHours" : key;
    if (owned.includes(base)) out[key] = message;
  }
  return out;
}

export function isStepValid(step: SetupStepId, input: VenueSetupInput): boolean {
  return Object.keys(validateStep(step, input)).length === 0;
}

/**
 * Settings → Business & Brand → General settings.
 * That card only edits currency and week start. Owner name and email stay
 * on the owner step (`validateStep("owner")`) and the Owners card.
 */
export const GENERAL_SETTINGS_FIELDS = ["currency", "weekStartsOn"] as const;

export function validateGeneralSettings(input: VenueSetupInput): VenueSetupErrors {
  const all = validateVenueSetup(input);
  const out: VenueSetupErrors = {};
  for (const key of GENERAL_SETTINGS_FIELDS) {
    if (all[key]) out[key] = all[key];
  }
  return out;
}

/**
 * Section save notice. The toast always carries the validator's own
 * sentences. Focus only a key the section actually renders.
 */
export function sectionSaveNotice(
  errors: VenueSetupErrors | undefined,
  renders: (key: string) => boolean,
  message?: string,
): { toast: string; focusKey: string | null } {
  const entries = Object.entries(errors ?? {}).filter(([, text]) => text.trim());
  if (entries.length === 0) {
    return { toast: message?.trim() || "Could not save.", focusKey: null };
  }
  return {
    toast: entries.map(([, text]) => text).join(" "),
    focusKey: entries.find(([key]) => renders(key))?.[0] ?? null,
  };
}
