/**
 * Venue customer correspondence From identity.
 *
 * Display name: configured venue name
 * Address: messages@hellotocheers.com (override via VENUE_CORRESPONDENCE_FROM_ADDRESS)
 *
 * Rule: every email to a venue's clients / guest counterparties presents as the
 * venue. Hello to Cheers From is only for mail where the venue (or HTC staff)
 * is our customer — team invites, venue notification alerts, digests, etc.
 * See isVenueCorrespondenceCategory / PLATFORM_FROM_CATEGORIES.
 */

import type { EmailSendCategory } from "@shared/email/pacing/priority";

export const DEFAULT_VENUE_CORRESPONDENCE_ADDRESS = "messages@hellotocheers.com";

/** Categories that present as the venue writing to a customer / counterparty. */
const VENUE_CORRESPONDENCE_CATEGORIES = new Set<EmailSendCategory>([
  "conversation_message",
  "tour_notice",
  "tour_reminder",
  "proposal",
  "brochure",
  "questionnaire",
  "contract_signature",
  "payment_notice",
  "booking_notice",
  "client_portal_invite",
  "client_choice",
  "inventory_choice",
  "event_order",
  "inquiry_ack",
  "participant_invite",
  "sms_consent",
  "obligation_reminder",
  "guest_rsvp_invite",
  "scheduled_sequence",
]);

/** Categories that must keep Hello to Cheers / platform From identity. */
const PLATFORM_FROM_CATEGORIES = new Set<EmailSendCategory>([
  "password_recovery",
  "account_invite",
  "team_invite",
  "vendor_invite",
  "enrollment_lifecycle",
  "ops_internal",
  "feedback_ops",
  "venue_notification",
  /** Public-form / inquiry alert emailed to the venue (our customer), not their clients. */
  "form_submission",
  "message_alert",
  "digest",
  "saved_report",
  "referral",
  "onboarding_ops",
  "readiness_test",
]);

export function venueCorrespondenceFromAddress(): string {
  const configured = process.env.VENUE_CORRESPONDENCE_FROM_ADDRESS?.trim();
  if (configured?.includes("@")) return configured;
  // Prefer messages@ when FROM_EMAIL still uses noreply@ during cutover prep.
  const fromEnv = process.env.FROM_EMAIL?.trim() ?? "";
  const angle = fromEnv.match(/<([^>]+)>/);
  const bare = angle?.[1] ?? (fromEnv.includes("@") ? fromEnv : "");
  if (bare.toLowerCase().startsWith("messages@")) return bare;
  return DEFAULT_VENUE_CORRESPONDENCE_ADDRESS;
}

export function formatVenueCorrespondenceFrom(venueName: string | null | undefined): string {
  const name = (venueName ?? "").trim() || "Your venue";
  // Strip characters that break RFC 5322 display-name / angle-addr parsing.
  const safeName = name.replace(/[<>\r\n"]/g, "").trim() || "Your venue";
  return `${safeName} <${venueCorrespondenceFromAddress()}>`;
}

export function isVenueCorrespondenceCategory(
  category: EmailSendCategory | undefined,
): boolean {
  if (!category) return false;
  if (PLATFORM_FROM_CATEGORIES.has(category)) return false;
  return VENUE_CORRESPONDENCE_CATEGORIES.has(category);
}

/**
 * Resolve the Resend `from` field for a send.
 * Explicit payload.from wins; else venue correspondence for every
 * client-facing category (venue display name required for a good From —
 * falls back to "Your venue" rather than Hello to Cheers branding);
 * else environment FROM_EMAIL / default for platform / venue-as-customer mail.
 */
export function resolveOutboundFrom(opts: {
  from?: string | null;
  venueName?: string | null;
  category?: EmailSendCategory;
  platformFrom?: string | null;
}): string {
  if (opts.from?.trim()) return opts.from.trim();
  // Client-facing categories must never present as Hello to Cheers — even when
  // a call site forgets venueName (formatVenueCorrespondenceFrom uses "Your venue").
  if (isVenueCorrespondenceCategory(opts.category)) {
    return formatVenueCorrespondenceFrom(opts.venueName);
  }
  return (
    opts.platformFrom?.trim()
    || process.env.FROM_EMAIL?.trim()
    || "Hello to Cheers <onboarding@resend.dev>"
  );
}
