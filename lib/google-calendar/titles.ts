/**
 * Wave A short/safe Google event titles — no client names, phones, or emails.
 * Keeps busy blocks useful on a shared ops calendar without spilling PII.
 */

import type { GoogleCalendarSourceType } from "@/lib/google-calendar/types";

export type ShortTitleInput = {
  sourceType: GoogleCalendarSourceType;
  /** Optional space / room label already considered non-PII. */
  spaceLabel?: string | null;
  /** Manual schedule subtype for calendar_blocks (e.g. blocked_time, tasting). */
  blockKind?: string | null;
};

function withSpace(base: string, spaceLabel?: string | null): string {
  const space = spaceLabel?.trim();
  return space ? `${base} — ${space}` : base;
}

export function shortGoogleCalendarTitle(input: ShortTitleInput): string {
  switch (input.sourceType) {
    case "date_hold":
      return withSpace("Hold", input.spaceLabel);
    case "event":
      return withSpace("Event — Booked", input.spaceLabel);
    case "tour":
      return withSpace("Tour", input.spaceLabel);
    case "calendar_block": {
      const kind = (input.blockKind ?? "").toLowerCase();
      if (kind === "blocked_time" || kind === "block" || kind === "unavailable") {
        return withSpace("Blocked time", input.spaceLabel);
      }
      if (kind === "personal_appointment") return withSpace("Personal appointment", input.spaceLabel);
      if (kind === "consultation") return withSpace("Consultation", input.spaceLabel);
      if (kind === "client_meeting") return withSpace("Client meeting", input.spaceLabel);
      if (kind === "vendor_meeting") return withSpace("Vendor meeting", input.spaceLabel);
      if (kind === "walkthrough") return withSpace("Walkthrough", input.spaceLabel);
      if (kind === "tasting") return withSpace("Tasting", input.spaceLabel);
      if (kind === "booking" || kind === "booking_placeholder") {
        return withSpace("Booking hold", input.spaceLabel);
      }
      return withSpace("Schedule item", input.spaceLabel);
    }
    default:
      return "Hello to Cheers";
  }
}

/** Fixed description — reminds staff that Google is a mirror, not the book. */
export function shortGoogleCalendarDescription(): string {
  return (
    "Busy time mirrored from Hello to Cheers. " +
    "Editing or deleting this Google event does not change availability in Hello to Cheers. " +
    "Update the hold, booking, tour, or block in Hello to Cheers instead."
  );
}
