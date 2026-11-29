/**
 * Events business-logic: validation rules. Pure functions.
 */
import { EVENT_STATUSES } from "@/lib/events/constants";
import type { EventErrors, EventInput, EventStatus, TeamMemberInput } from "@/lib/events/types";

export function validateEventInput(input: EventInput): EventErrors {
  const errors: EventErrors = {};
  if (!input.name.trim()) errors.name = "Event name is required.";
  if (!input.eventDate) errors.eventDate = "Event date is required.";
  if (input.eventEndDate.trim() && input.eventEndDate < input.eventDate) {
    errors.eventEndDate = "End date must be on or after the start date.";
  }
  const end = input.eventEndDate.trim() || input.eventDate;
  const primary = (input.primaryEventDate ?? "").trim();
  const multi = Boolean(input.eventEndDate.trim() && input.eventEndDate !== input.eventDate);
  if (primary) {
    if (primary < input.eventDate || primary > end) {
      errors.primaryEventDate = "Primary event date must fall within the reservation dates.";
    }
  } else if (multi) {
    // Soft: allow save unset so venues are not silently assigned; UI prompts.
  }
  if (input.guestCount.trim()) {
    const n = Number(input.guestCount);
    if (!Number.isInteger(n) || n < 0) errors.guestCount = "Estimated guest count must be a whole number.";
  }
  if ((input.guaranteedGuestCount ?? "").trim()) {
    const n = Number(input.guaranteedGuestCount);
    if (!Number.isInteger(n) || n < 0) {
      errors.guaranteedGuestCount = "Guaranteed guest count must be a whole number.";
    }
  }
  if (input.startTime && input.endTime && input.endTime <= input.startTime)
    errors.endTime = "End time must be after start time.";
  return errors;
}

export function validateEventStatus(status: string): status is EventStatus {
  return EVENT_STATUSES.some((s) => s.value === status);
}

export function validateTeamMemberInput(input: TeamMemberInput): EventErrors {
  const errors: EventErrors = {};
  if (!input.fullName.trim()) errors.fullName = "Name is required.";
  return errors;
}
