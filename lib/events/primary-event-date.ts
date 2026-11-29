/**
 * Authoritative date resolution for countdowns and relative planning defaults.
 *
 * Three concepts (do not collapse):
 * 1. Reservation period — event_date … coalesce(event_end_date, event_date)
 * 2. Primary event date — venue-designated; optional until set on multi-day
 * 3. Activity-specific dates — space assignments / timeline offsets (elsewhere)
 *
 * Never infer multi-day primary from first or last reservation day.
 */

export type EventDateFields = {
  eventDate: string | null | undefined;
  eventEndDate?: string | null | undefined;
  primaryEventDate?: string | null | undefined;
};

export type ResolvedPrimaryEventDate = {
  /** Calendar day for countdown / relative defaults (YYYY-MM-DD). */
  anchorDate: string | null;
  /** True when multi-day and venue has not designated primary. */
  primaryUnset: boolean;
  /** True when reservation spans more than one calendar day. */
  isMultiDay: boolean;
  reservationStart: string | null;
  reservationEnd: string | null;
};

function day(value: string | null | undefined): string | null {
  const v = (value ?? "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

export function isMultiDayReservation(
  eventDate: string | null | undefined,
  eventEndDate?: string | null | undefined,
): boolean {
  const start = day(eventDate);
  const end = day(eventEndDate) ?? start;
  return Boolean(start && end && end > start);
}

/**
 * Resolve the relative-planning / countdown anchor without mutating records.
 * Multi-day without primary → primaryUnset; anchor falls back to reservation
 * start only so existing behavior does not silently jump to end_date.
 */
export function resolvePrimaryEventDate(input: EventDateFields): ResolvedPrimaryEventDate {
  const reservationStart = day(input.eventDate);
  const reservationEnd = day(input.eventEndDate) ?? reservationStart;
  const primary = day(input.primaryEventDate);
  const multi = isMultiDayReservation(reservationStart, reservationEnd);

  if (!reservationStart) {
    return {
      anchorDate: null,
      primaryUnset: false,
      isMultiDay: false,
      reservationStart: null,
      reservationEnd: null,
    };
  }

  if (primary) {
    return {
      anchorDate: primary,
      primaryUnset: false,
      isMultiDay: multi,
      reservationStart,
      reservationEnd,
    };
  }

  if (!multi) {
    return {
      anchorDate: reservationStart,
      primaryUnset: false,
      isMultiDay: false,
      reservationStart,
      reservationEnd,
    };
  }

  return {
    anchorDate: reservationStart,
    primaryUnset: true,
    isMultiDay: true,
    reservationStart,
    reservationEnd,
  };
}

/** True when a candidate primary lies inside the reservation period. */
export function isPrimaryWithinReservation(
  primaryEventDate: string | null | undefined,
  eventDate: string | null | undefined,
  eventEndDate?: string | null | undefined,
): boolean {
  const primary = day(primaryEventDate);
  const start = day(eventDate);
  if (!primary || !start) return false;
  const end = day(eventEndDate) ?? start;
  return primary >= start && primary <= end;
}
