/**
 * Occupancy the venue explicitly submitted on a manual Booked action.
 * Prefilled values are not confirmed until this object is submitted.
 * Storage stays on the Event: date, end date, times, space_id, and
 * event_space_assignments. This is not a second occupancy model.
 */
import {
  intraEventSpaceOverlapError,
  primarySpaceIdFromAssignments,
  type EventSpaceAssignmentInput,
} from "@/lib/venue-spaces/assignments";

export type ConfirmedBookingOccupancy = {
  eventDate: string;
  eventEndDate: string | null;
  startTime: string | null;
  endTime: string | null;
  spaceId: string | null;
  assignments: EventSpaceAssignmentInput[];
  /** This lead's active hold dates when confirmation opened. Not another lead's holds. */
  sourceHoldDates?: string[];
  /** Event assignee chosen at confirmation. Null leaves the event unassigned. */
  assignedStaffId?: string | null;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}(:\d{2})?$/;

function cleanTime(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return null;
  return trimmed.length >= 5 ? trimmed.slice(0, 5) : trimmed;
}

export function selectedSpaceIds(value: ConfirmedBookingOccupancy): string[] {
  const ids = new Set<string>();
  if (value.spaceId?.trim()) ids.add(value.spaceId.trim());
  for (const row of value.assignments) {
    const id = row.spaceId?.trim();
    if (id) ids.add(id);
  }
  return [...ids];
}

export type AssignmentRowIssues = { date?: string; start?: string; end?: string };

/** Per-field markers for an assigned row, matching the rules in bookingConfirmationError. */
export function assignmentRowIssues(
  row: EventSpaceAssignmentInput | undefined,
  range: { eventDate?: string; eventEndDate?: string } = {},
): AssignmentRowIssues {
  if (!row?.spaceId?.trim()) return {};
  const issues: AssignmentRowIssues = {};
  const start = cleanTime(row.startTime);
  const end = cleanTime(row.endTime);
  const scheduled = row.scheduledDate?.trim() ?? "";
  const first = range.eventDate?.trim() ?? "";
  const last = range.eventEndDate?.trim() || first;
  if (!DATE.test(scheduled)) issues.date = "Required";
  else if ((first && scheduled < first) || (last && scheduled > last)) issues.date = "Outside the event dates";
  if (!start) issues.start = "Required";
  if (!end) issues.end = "Required";
  else if (start && end <= start) issues.end = "Must be after start";
  return issues;
}

/**
 * Hard gate for booking confirmation. Only the event date is required.
 * Spaces and times may be empty — couples often book before details are set.
 * Incomplete spaces/times are a soft warning (see bookingConfirmationIncompleteWarning).
 * The database booking path remains the availability authority when spaces/times are present.
 */
export function bookingConfirmationError(
  value: ConfirmedBookingOccupancy,
  _maxSimultaneousEvents: number,
): string | null {
  const eventDate = value.eventDate.trim();
  if (!DATE.test(eventDate)) {
    return "A date is required before booking this relationship.";
  }
  const end = value.eventEndDate?.trim() ?? "";
  if (end && !DATE.test(end)) {
    return "Enter a valid end date.";
  }
  if (end && end < eventDate) {
    return "The end date cannot be before the event date.";
  }
  for (const time of [value.startTime, value.endTime]) {
    const trimmed = time?.trim() ?? "";
    if (trimmed && !TIME.test(trimmed)) {
      return "Enter a valid start and end time.";
    }
  }
  const eventWideStart = cleanTime(value.startTime);
  const eventWideEnd = cleanTime(value.endTime);
  if (eventWideStart && eventWideEnd && eventWideEnd <= eventWideStart) {
    return "The end time must be after the start time.";
  }
  for (const row of value.assignments) {
    if (!row.spaceId?.trim()) continue;
    const scheduled = row.scheduledDate?.trim() ?? "";
    if (scheduled && DATE.test(scheduled)) {
      if (scheduled < eventDate || scheduled > (end || eventDate)) {
        return "Each component date must fall within the overall event dates.";
      }
    } else if (scheduled && !DATE.test(scheduled)) {
      return "Enter a valid date for each event component.";
    }
    const start = cleanTime(row.startTime);
    const endTime = cleanTime(row.endTime);
    if (start && endTime && endTime <= start) {
      return "The end time must be after the start time.";
    }
    if ((start && !endTime) || (!start && endTime)) {
      return "Enter both a start and an end time, or leave both blank.";
    }
  }
  const timedAssignments = value.assignments.filter(
    (row) => row.spaceId?.trim() && cleanTime(row.startTime) && cleanTime(row.endTime),
  );
  const intra = intraEventSpaceOverlapError(timedAssignments);
  if (intra) return intra;
  return null;
}

/** Soft warning when spaces and/or times are still empty or incomplete. Override allowed. */
export function bookingConfirmationIncompleteWarning(
  value: ConfirmedBookingOccupancy,
): string | null {
  if (bookingConfirmationError(value, 1)) return null;
  const hasSpace = selectedSpaceIds(value).length > 0;
  const eventWideTimes = Boolean(cleanTime(value.startTime) && cleanTime(value.endTime));
  const assignedRows = value.assignments.filter((row) => row.spaceId?.trim());
  if (!hasSpace && !eventWideTimes) {
    return "You have not selected spaces and/or times. You can save now and come back to update when ready.";
  }
  for (const row of assignedRows) {
    const start = cleanTime(row.startTime);
    const end = cleanTime(row.endTime);
    const scheduled = row.scheduledDate?.trim() ?? "";
    if (!start || !end || !DATE.test(scheduled)) {
      return "You have not selected spaces and/or times. You can save now and come back to update when ready.";
    }
  }
  if (hasSpace && assignedRows.length === 0 && !eventWideTimes) {
    return "You have not selected spaces and/or times. You can save now and come back to update when ready.";
  }
  return null;
}

export function toConfirmedBookingOccupancy(input: {
  eventDate: string;
  eventEndDate: string;
  startTime: string;
  endTime: string;
  spaceId: string;
  assignments: EventSpaceAssignmentInput[];
  weddingFamily: boolean;
}): ConfirmedBookingOccupancy {
  const assignments = input.assignments
    .filter((row) => row.useKey.trim() && row.spaceId.trim())
    .map((row) => ({
      ...row,
      startTime: cleanTime(row.startTime),
      endTime: cleanTime(row.endTime),
      scheduledDate: row.scheduledDate?.trim() || null,
    }));
  const primary = assignments.length > 0
    ? primarySpaceIdFromAssignments(assignments, { weddingFamily: input.weddingFamily })
    : (input.spaceId.trim() || null);
  const timedStarts = assignments.map((row) => row.startTime).filter((time): time is string => !!time);
  const timedEnds = assignments.map((row) => row.endTime).filter((time): time is string => !!time);
  return {
    eventDate: input.eventDate.trim(),
    eventEndDate: input.eventEndDate.trim() || null,
    startTime: timedStarts.length > 0 ? [...timedStarts].sort()[0]! : cleanTime(input.startTime),
    endTime: timedEnds.length > 0 ? [...timedEnds].sort().at(-1)! : cleanTime(input.endTime),
    spaceId: primary,
    assignments,
  };
}
