/**
 * Venue application service.
 *
 * Orchestrates the use cases that the UI and route gating depend on:
 * authentication, business-logic validation, and persistence via the
 * repository. Components and server actions call into here — never into the
 * repository or Supabase directly. Server-only.
 */
import { cache } from "react";
import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { normalizeVenuePhoneInput } from "@/lib/sms/phone";
import * as repository from "@/lib/venue/repository";
import type {
  Venue,
  VenueSetupErrors,
  VenueSetupInput,
} from "@/lib/venue/types";
import {
  isValidEmail,
  validateGeneralSettings,
  validateStep,
  validateVenueSetup,
} from "@/lib/venue/validation";
import type {
  ProductVenueProfileFields,
  SyncVenueProfileReason,
} from "@shared/product-sync";

export type SubmitSetupResult =
  | { ok: true; venueId: string }
  | { ok: false; errors: VenueSetupErrors; message?: string };

/** Result type returned by each settings section save. */
export type SaveSectionResult =
  | { ok: true }
  | { ok: false; errors: VenueSetupErrors; message?: string };

function streetAddressFromSetup(input: VenueSetupInput): string {
  return [input.addressLine1.trim(), input.addressLine2.trim()]
    .filter(Boolean)
    .join(", ");
}

function profileFieldsFromSetup(input: VenueSetupInput): ProductVenueProfileFields {
  const capacityRaw = input.capacity.trim();
  const capacity = capacityRaw ? parseInt(capacityRaw, 10) : null;
  return {
    name: input.name,
    city: input.city,
    state: input.stateRegion,
    website: input.website,
    address: streetAddressFromSetup(input),
    venueType: input.venueType,
    capacity: Number.isFinite(capacity) ? capacity : null,
    ownerFullName: input.ownerFullName,
    ownerEmail: input.ownerEmail || input.email,
    ownerTitle: input.ownerTitle,
    // Product setup collects venue phone; use it as owner contact when present.
    ownerPhone: input.phone,
  };
}

/**
 * Soft product → CRM write-back. Never blocks setup/settings on CRM failure.
 */
function pushVenueProfileToCrm(
  venueId: string,
  input: VenueSetupInput,
  reason: SyncVenueProfileReason,
): void {
  void (async () => {
    try {
      const { syncVenueProfileFromProduct } = await import("@shared/product-sync");
      const result = await syncVenueProfileFromProduct({
        venueId,
        profile: profileFieldsFromSetup(input),
        reason,
      });
      if (!result.ok) {
        console.error("[product→crm] write-back error:", result.error);
      }
    } catch (error) {
      console.error("[product→crm] write-back failed:", error);
    }
  })();
}

/**
 * The current user's venue, or null if none exists / not authenticated /
 * Supabase not configured. Used by route gating and the workspace.
 *
 * Work Package R3 — wrapped in React's request-scoped `cache()`: Reporting
 * found this called a dozen-plus times on a single Overview page render
 * (every `lib/metrics/*` function resolves its own venue independently).
 * `cache()` dedupes identical calls within one render pass only — never
 * across requests/users, so this carries none of the cross-venue-leakage
 * risk a module-level cache would (the exact hazard this codebase has
 * already been burned by elsewhere). The venue cannot change mid-request,
 * so memoizing it for the request's lifetime is simply correct, not a
 * shortcut.
 */
export const getCurrentVenue = cache(async (): Promise<Venue | null> => {
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const venue = await repository.getVenueForCurrentUser(supabase);
  const { decideOperatorContext, getHqOperatorVenueContext, readOperatorVenueCookie } =
    await import("@/lib/onboarding/operator-context");
  const decision = decideOperatorContext({
    cookieVenueId: await readOperatorVenueCookie(),
    contextActive: (await getHqOperatorVenueContext()).active,
    contextVenueId: (await getHqOperatorVenueContext()).venueId,
    resolvedVenueId: venue?.id ?? null,
  });
  if (decision.status === "invalid") return null;
  if (decision.status === "ready" && venue?.id !== decision.venueId) return null;
  return venue;
});

/**
 * The current user's role on their venue ('owner' | 'manager' | 'coordinator'
 * | 'staff'), or null if none. Mirrors the `current_user_role()` SQL helper
 * (same source of truth used by RLS) — server actions call this for early,
 * good-error-message rejections; RLS is the backstop if this check is ever
 * bypassed or forgotten. See docs/trust-risk-register.md TR-G1.
 *
 * Request-scoped `cache()` — layout + page both call this on the same
 * render; role cannot change mid-request. Never cross-request.
 */
export const getCurrentUserRole = cache(async (): Promise<string | null> => {
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  const { data } = await supabase.rpc("current_user_role");
  return (data as string | null) ?? null;
});

/** True when the current user has a venue with setup completed. */
export async function hasCompletedVenueSetup(): Promise<boolean> {
  const venue = await getCurrentVenue();
  return Boolean(venue?.setupCompleted);
}

/**
 * Validate and persist the Venue Setup wizard. Validation runs here
 * authoritatively (regardless of any client-side checks) before writing.
 */
export async function submitVenueSetup(
  input: VenueSetupInput,
): Promise<SubmitSetupResult> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      errors: {},
      message: "The data backend is not configured in this environment.",
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      errors: {},
      message: "Your session has expired. Please sign in again.",
    };
  }

  const errors = validateVenueSetup(input);
  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  // WP4 — finalize only after Legal Acceptance Engine is satisfied (Welcome Experience).
  try {
    const { legalAcceptanceService } = await import("@/lib/legal/acceptance-engine");
    const legal = await legalAcceptanceService.requiresAcceptance({
      userId: user.id,
      userType: "venue_owner",
    });
    if (legal.requiresAcceptance) {
      return {
        ok: false,
        errors: {},
        message:
          "Please review and accept the required documents before creating your venue workspace.",
      };
    }
  } catch (legalError) {
    console.error("[setup] legal acceptance check failed", legalError);
    return {
      ok: false,
      errors: {},
      message:
        "We couldn't verify legal acceptance. Please try again from the Welcome screen.",
    };
  }

  // Idempotency: if a completed venue already exists, treat as success —
  // but still ensure starters (progress-save / prior bypass may have skipped).
  const existing = await repository.getVenueForCurrentUser(supabase);
  if (existing?.setupCompleted) {
    const { ensureVenueStarters } = await import("@/lib/provisioning/starters");
    await ensureVenueStarters(existing.id);
    pushVenueProfileToCrm(existing.id, input, "setup_submit");
    return { ok: true, venueId: existing.id };
  }

  try {
    const venueId = await repository.insertVenueSetup(supabase, input);
    // Starters live in the shared provisioning layer — not owned by the wizard.
    const { ensureVenueStarters } = await import("@/lib/provisioning/starters");
    await ensureVenueStarters(venueId);
    pushVenueProfileToCrm(venueId, input, "setup_submit");
    return { ok: true, venueId };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "23505") {
      // Unique violation — a venue already exists for this owner (often via
      // progress-save). Ensure starters before returning success.
      const venue = await repository.getVenueForCurrentUser(supabase);
      if (venue) {
        const { ensureVenueStarters } = await import("@/lib/provisioning/starters");
        await ensureVenueStarters(venue.id);
        pushVenueProfileToCrm(venue.id, input, "setup_submit");
        return { ok: true, venueId: venue.id };
      }
    }
    const message =
      error instanceof Error
        ? error.message
        : "We couldn't save your venue. Please try again.";
    return { ok: false, errors: {}, message };
  }
}

/**
 * Guided Setup — save progress mid-wizard, before the venue exists as a
 * finished thing. Deliberately unvalidated (unlike submitVenueSetup): a
 * partial, in-progress save is not held to "is this a complete venue"
 * standards — whatever's filled in so far is written as-is, with
 * setup_completed:false, so a venue that's abandoned mid-flow and returned
 * to later resumes exactly where it left off instead of starting over.
 * Fire-and-forget from the wizard's perspective; never blocks navigation.
 */
export async function saveSetupProgress(
  input: VenueSetupInput,
  lastStep: string,
): Promise<{ ok: boolean; venueId?: string }> {
  if (!isSupabaseConfigured) return { ok: false };
  if (!input.name.trim()) return { ok: false }; // nothing to anchor a row to yet

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false };

  try {
    const venueId = await repository.insertVenueSetup(supabase, input, false, lastStep);
    // Durable owner-accessible venue — kick off starters without blocking the
    // progress-save response (wizard stays responsive). Idempotent; submit
    // and Restore paths still await completion.
    void import("@/lib/provisioning/starters")
      .then(({ ensureVenueStarters }) => ensureVenueStarters(venueId))
      .catch((err) => console.error("[setup] progress starter ensure failed", err));
    pushVenueProfileToCrm(venueId, input, "setup_progress");
    return { ok: true, venueId };
  } catch (error) {
    console.error("Could not save setup progress:", error);
    return { ok: false };
  }
}

// ---- Settings ---------------------------------------------------------------

/**
 * Shared auth + venue guard for all settings saves. Calls `fn` only if the
 * current user is authenticated and has a venue.
 */
async function withVenue(
  fn: (
    supabase: Awaited<ReturnType<typeof createClient>>,
    venueId: string,
  ) => Promise<SaveSectionResult>,
): Promise<SaveSectionResult> {
  if (!isSupabaseConfigured)
    return { ok: false, errors: {}, message: "Backend not configured." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return { ok: false, errors: {}, message: "Session expired. Please sign in again." };
  const venue = await repository.getVenueForCurrentUser(supabase);
  if (!venue)
    return { ok: false, errors: {}, message: "Venue not found." };
  try {
    return await fn(supabase, venue.id);
  } catch (err) {
    return {
      ok: false,
      errors: {},
      message: err instanceof Error ? err.message : "Could not save venue settings.",
    };
  }
}

function normalizeUrl(value: string): string {
  const v = value.trim();
  if (!v) return "";
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
}

/**
 * Load the venue plus its hours and owner staff record, mapped to
 * VenueSetupInput so the settings form can reuse the wizard step components.
 */
export async function getVenueSettings(): Promise<{
  input: VenueSetupInput;
  venueId: string;
  setupLastStep: string | null;
} | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const details = await repository.getVenueFullDetails(supabase);
  if (!details) return null;
  const { venue, hours, ownerName, ownerTitle, ownerEmail } = details;
  const input: VenueSetupInput = {
    onboardingPersona: venue.onboardingPersona,
    name: venue.name,
    businessName: venue.businessName ?? "",
    email: venue.email ?? "",
    phone: venue.phone ? normalizeVenuePhoneInput(venue.phone) : "",
    website: venue.website ?? "",
    addressLine1: venue.addressLine1 ?? "",
    addressLine2: venue.addressLine2 ?? "",
    city: venue.city ?? "",
    stateRegion: venue.stateRegion ?? "",
    postalCode: venue.postalCode ?? "",
    country: venue.country ?? "",
    venueType: venue.venueType ?? "",
    capacity: venue.capacity != null ? String(venue.capacity) : "",
    timezone: venue.timezone,
    businessHours: hours,
    logoUrl: venue.logoUrl ?? "",
    heroImageUrl: venue.heroImageUrl ?? "",
    story: venue.story ?? "",
    primaryColor: venue.primaryColor,
    secondaryColor: venue.secondaryColor,
    accentColor: venue.accentColor ?? "#B8AEA1",
    neutralColor: venue.neutralColor ?? "#F7F5F1",
    ownerFullName: ownerName,
    ownerEmail: ownerEmail || venue.email || "",
    ownerTitle: ownerTitle || "Owner",
    currency: venue.currency,
    weekStartsOn: venue.weekStartsOn,
    stripeOnboardingStatus: venue.stripeOnboardingStatus,
  };
  return { input, venueId: venue.id, setupLastStep: venue.setupLastStep };
}

/** Save: venue name, business name, contact details, and address. */
export async function saveVenueInfoSection(
  input: VenueSetupInput,
): Promise<SaveSectionResult> {
  const errors = validateStep("venue-info", input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return withVenue(async (supabase, venueId) => {
    await repository.updateVenueFields(supabase, venueId, {
      name: input.name.trim(),
      business_name: input.businessName.trim() || null,
      email: input.email.trim() || null,
      phone: normalizeVenuePhoneInput(input.phone) || null,
      website: normalizeUrl(input.website) || null,
      address_line1: input.addressLine1.trim() || null,
      address_line2: input.addressLine2.trim() || null,
      city: input.city.trim() || null,
      state_region: input.stateRegion.trim() || null,
      postal_code: input.postalCode.trim() || null,
      country: input.country.trim() || null,
    });
    pushVenueProfileToCrm(venueId, input, "settings");
    return { ok: true };
  });
}

/** Save: venue type, capacity, time zone. */
export async function saveVenueProfileSection(
  input: VenueSetupInput,
): Promise<SaveSectionResult> {
  const errors = validateStep("venue-details", input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return withVenue(async (supabase, venueId) => {
    await repository.updateVenueFields(supabase, venueId, {
      venue_type: input.venueType || null,
      capacity: input.capacity.trim() ? parseInt(input.capacity, 10) : null,
      timezone: input.timezone,
    });
    pushVenueProfileToCrm(venueId, input, "settings");
    return { ok: true };
  });
}

/**
 * Persist business-hours rows for authorized backend paths (e.g. HQ).
 * Not exposed in venue Settings / Setup Hub UI.
 */
export async function saveBusinessHoursSection(
  input: VenueSetupInput,
): Promise<SaveSectionResult> {
  const all = validateVenueSetup(input);
  const errors: VenueSetupErrors = {};
  for (const [key, message] of Object.entries(all)) {
    if (key.startsWith("hours.")) errors[key] = message;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return withVenue(async (supabase, venueId) => {
    await repository.upsertBusinessHours(supabase, venueId, input.businessHours);
    return { ok: true };
  });
}

/** Save: public review destination for Post-Event Feedback. */
export async function updatePublicReviewUrl(
  url: string | null,
): Promise<{ ok: boolean; message?: string }> {
  return withVenue(async (supabase, venueId) => {
    const trimmed = (url ?? "").trim();
    const normalized = trimmed
      ? (/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
      : null;
    await repository.updateVenueFields(supabase, venueId, {
      public_review_url: normalized,
    });
    return { ok: true };
  });
}

/** Save: logo URL and brand colors. */
export async function saveBrandSection(
  input: VenueSetupInput,
): Promise<SaveSectionResult> {
  const errors = validateStep("brand", input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return withVenue(async (supabase, venueId) => {
    await repository.updateVenueFields(supabase, venueId, {
      logo_url: input.logoUrl.trim() || null,
      primary_color: input.primaryColor,
      secondary_color: input.secondaryColor,
      accent_color: input.accentColor,
      neutral_color: input.neutralColor,
    });
    return { ok: true };
  });
}

/** Save the General settings card: currency and week start only. */
export async function saveOwnerSection(
  input: VenueSetupInput,
): Promise<SaveSectionResult> {
  const errors = validateGeneralSettings(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return withVenue(async (supabase, venueId) => {
    await repository.updateVenueFields(supabase, venueId, {
      currency: input.currency,
      week_starts_on: input.weekStartsOn,
    });
    pushVenueProfileToCrm(venueId, input, "settings");
    return { ok: true };
  });
}

/** Permanently hides the Getting Started card for this venue. */
export async function dismissOnboarding(): Promise<void> {
  if (!isSupabaseConfigured) return;
  const supabase = await createClient();
  const venue = await getCurrentVenue();
  if (!venue) return;
  await repository.updateVenueFields(supabase, venue.id, {
    onboarding_dismissed: true,
  });
}

/** Luv Experience Completion, Work Stream 5 — one-time intro, never shown again. */
export async function markLuvIntroSeen(): Promise<void> {
  if (!isSupabaseConfigured) return;
  const supabase = await createClient();
  const venue = await getCurrentVenue();
  if (!venue) return;
  await repository.updateVenueFields(supabase, venue.id, {
    luv_intro_seen_at: new Date().toISOString(),
  });
}

/** Update the venue logo URL (or clear it when url is null). */
export async function updateVenueLogo(url: string | null): Promise<void> {
  if (!isSupabaseConfigured) return;
  const supabase = await createClient();
  const venue = await getCurrentVenue();
  if (!venue) return;
  await repository.updateVenueFields(supabase, venue.id, { logo_url: url ?? null });
}

/**
 * Program 4, Initiative D (2026-07-23) — the same photo backs both the
 * Couple Workspace hero and the Venue Guide, so it's one upload here, not
 * two.
 */
export async function updateVenueHeroImage(url: string | null): Promise<void> {
  if (!isSupabaseConfigured) return;
  const supabase = await createClient();
  const venue = await getCurrentVenue();
  if (!venue) return;
  await repository.updateVenueFields(supabase, venue.id, { hero_image_url: url ?? null });
}

export async function updateVenueStory(story: string): Promise<void> {
  if (!isSupabaseConfigured) return;
  const supabase = await createClient();
  const venue = await getCurrentVenue();
  if (!venue) return;
  await repository.updateVenueFields(supabase, venue.id, { story: story.trim() || null });
}

/**
 * Optional venue-level contact representation (venues.email / venues.phone).
 * Does not change Owner membership, authenticated identity, or email signatures.
 */
export async function saveVenueContactRepresentation(input: {
  email: string;
  phone: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const email = input.email.trim().toLowerCase();
  const phone = normalizeVenuePhoneInput(input.phone);
  if (email && !isValidEmail(email)) {
    return { ok: false, error: "Enter a valid venue contact email, or leave it blank." };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Session expired. Please sign in again." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, error: "Venue not found." };
  await repository.updateVenueFields(supabase, venue.id, {
    email: email || null,
    phone: phone || null,
  });
  return { ok: true };
}

/** Save: plain-text email signature/footer for outbound client emails. */
export async function updateVenueEmailSignature(
  signature: string | null,
): Promise<{ ok: boolean; message?: string }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const supabase = await createClient();
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Venue not found." };
  const trimmed = (signature ?? "").trim();
  if (trimmed.length > 2000) {
    return { ok: false, message: "Signature is too long (max 2000 characters)." };
  }
  await repository.updateVenueFields(supabase, venue.id, {
    email_signature: trimmed || null,
  });
  return { ok: true };
}

/** Save: customer-facing email footer contact display preferences (active venue). */
export async function updateVenueEmailFooterContactPrefs(input: {
  signature?: string | null;
  showSignature: boolean;
  showEmail: boolean;
  showPhone: boolean;
}): Promise<{ ok: boolean; message?: string }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const supabase = await createClient();
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Venue not found." };
  const patch: Record<string, unknown> = {
    email_footer_show_signature: Boolean(input.showSignature),
    email_footer_show_email: Boolean(input.showEmail),
    email_footer_show_phone: Boolean(input.showPhone),
  };
  if (input.signature !== undefined) {
    const trimmed = (input.signature ?? "").trim();
    if (trimmed.length > 2000) {
      return { ok: false, message: "Signature is too long (max 2000 characters)." };
    }
    patch.email_signature = trimmed || null;
  }
  await repository.updateVenueFields(supabase, venue.id, patch);
  return { ok: true };
}

/** Which optional planning surfaces this venue offers (Timeline, Floor Plan, etc.). */
export async function updateVenuePlanningCapabilities(
  caps: import("@/lib/playbooks/capabilities").VenuePlanningCapabilities,
): Promise<{ ok: boolean; message?: string }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const supabase = await createClient();
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Venue not found." };
  await repository.updateVenueFields(supabase, venue.id, {
    planning_checklists_enabled: caps.checklists,
    planning_timeline_enabled: caps.timeline,
    planning_floor_plan_enabled: caps.floorPlan,
    planning_seating_enabled: caps.seating,
    planning_vendors_enabled: caps.vendors,
    planning_inventory_enabled: caps.inventory,
    planning_event_order_enabled: caps.eventOrder,
    planning_questionnaires_enabled: caps.questionnaires,
  });
  return { ok: true };
}

// connectStripeAccount()/disconnectStripeAccount() moved to
// lib/stripe/service.ts (Sprint 4 — Venue Payment Processing), which reads
// Stripe's real charges_enabled flag and calls Stripe's own deauthorize
// endpoint, instead of the placeholder local-only versions that lived here.

export type SetupReadyCounts = {
  packages: number;
  inventory: number;
  contractTemplates: number;
  communicationTemplates: number;
  questionnaireTemplates: number;
  playbookTemplates: number;
  vendorRelationships: number;
  contacts: number;
  upcomingEvents: number;
};

const EMPTY_SETUP_READY_COUNTS: SetupReadyCounts = {
  packages: 0, inventory: 0, contractTemplates: 0, communicationTemplates: 0, questionnaireTemplates: 0,
  playbookTemplates: 0, vendorRelationships: 0, contacts: 0, upcomingEvents: 0,
};

/**
 * Guided Setup — real counts only, queried live against the venue's own
 * RLS-scoped session. Never a fabricated or cached number: called when a
 * stage renders, straight off the same tables every other part of the
 * product reads. Feeds both the per-stage "you already have N of these"
 * checks (Offerings/Business Tools/People) and the "Ready to Go" summary.
 * A count of 0 for a domain is simply omitted by the caller, never shown as
 * a false "0 packages ready."
 *
 * Platform-seeded starter content (source_master_key IS NOT NULL) is
 * excluded everywhere the column exists (packages, contract_templates,
 * message_templates, questionnaire_templates) — otherwise every venue reads
 * as having already "configured" these domains purely from unconditional
 * starter-seeding at venue creation (seedPackageStarters/seedContractStarters/
 * seedStarterMessageTemplates, all called from submitVenueSetup), before
 * they've authored anything. Continuous Setup Experience plan §C.
 * playbook_templates has no starter-seeding path today at all, so any row
 * there is genuinely venue-authored — no filter needed for it (yet).
 *
 * inventory_items itself has no source_master_key column (only its parent
 * inventory_categories/inventory_templates do) — approximated here via the
 * category's own source_master_key. A one-off item a venue adds into an
 * existing starter category (e.g. a custom item under the seeded "Tables"
 * category) is undercounted by this approximation — a known, documented
 * limitation (plan §I #4's join-based option), not an oversight. A direct
 * schema column on inventory_items would resolve it precisely but needs a
 * migration + backfill; not done here to keep this the smallest correct fix.
 */
export async function getSetupReadyCounts(venueId: string): Promise<SetupReadyCounts> {
  if (!isSupabaseConfigured) return EMPTY_SETUP_READY_COUNTS;
  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);

  const [
    packages, inventoryRows, contractTemplates, communicationTemplates, questionnaireTemplates, playbookTemplates,
    vendorRelationships, clients, leads, upcomingEvents,
  ] = await Promise.all([
    supabase.from("packages").select("id", { count: "exact", head: true })
      .eq("venue_id", venueId).eq("is_active", true).is("source_master_key", null),
    // No source_master_key on inventory_items itself — approximated via the
    // category's own key (see doc comment above). head:false since the
    // exclusion has to be computed client-side from the embedded category.
    supabase.from("inventory_items").select("id, inventory_categories(source_master_key)")
      .eq("venue_id", venueId).eq("is_archived", false),
    supabase.from("contract_templates").select("id", { count: "exact", head: true })
      .eq("venue_id", venueId).eq("is_archived", false).is("source_master_key", null),
    supabase.from("message_templates").select("id", { count: "exact", head: true })
      .eq("venue_id", venueId).eq("is_archived", false).is("source_master_key", null),
    supabase.from("questionnaire_templates").select("id", { count: "exact", head: true })
      .eq("venue_id", venueId).eq("is_archived", false).is("source_master_key", null),
    supabase.from("playbook_templates").select("id", { count: "exact", head: true })
      .eq("venue_id", venueId).eq("is_archived", false),
    supabase.from("venue_vendor_relationships").select("id", { count: "exact", head: true })
      .eq("venue_id", venueId).eq("status", "active"),
    supabase.from("clients").select("id", { count: "exact", head: true })
      .eq("venue_id", venueId).neq("status", "cancelled"),
    supabase.from("leads").select("id", { count: "exact", head: true })
      .eq("venue_id", venueId).not("status", "in", "(won,lost,cancelled)"),
    supabase.from("events").select("id", { count: "exact", head: true })
      .eq("venue_id", venueId).neq("status", "cancelled").gte("event_date", today),
  ]);

  type InventoryRow = { id: string; inventory_categories: { source_master_key: string | null } | null };
  const inventoryData = (inventoryRows.data ?? []) as unknown as InventoryRow[];
  const nonStarterInventoryCount = inventoryData.filter(
    (r) => !r.inventory_categories?.source_master_key,
  ).length;

  return {
    packages: packages.count ?? 0,
    inventory: nonStarterInventoryCount,
    contractTemplates: contractTemplates.count ?? 0,
    communicationTemplates: communicationTemplates.count ?? 0,
    questionnaireTemplates: questionnaireTemplates.count ?? 0,
    playbookTemplates: playbookTemplates.count ?? 0,
    vendorRelationships: vendorRelationships.count ?? 0,
    contacts: (clients.count ?? 0) + (leads.count ?? 0),
    upcomingEvents: upcomingEvents.count ?? 0,
  };
}
