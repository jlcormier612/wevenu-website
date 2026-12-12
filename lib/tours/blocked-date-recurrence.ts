/**
 * Tour Blocked Dates — annual / floating recurrence helpers.
 * Fixed annual date math matches lib/calendar/recurrence.ts.
 * Floating holidays use lib/calendar/floating-holiday.ts.
 */
import {
  floatingHolidayCoversDate,
  normalizeFloatingHolidayRule,
  type FloatingHolidayRule,
} from "@/lib/calendar/floating-holiday";
import {
  describeRecurrence,
  durationInDays,
  expandOccurrenceStarts,
} from "@/lib/calendar/recurrence";

export type TourBlockedRecurrence = "none" | "annual" | "annual_floating";

export function normalizeTourBlockedRecurrence(value: unknown): TourBlockedRecurrence {
  if (value === "annual") return "annual";
  if (value === "annual_floating") return "annual_floating";
  return "none";
}

export function tourExceptionCoversDate(
  exception: {
    startDate: string;
    endDate: string;
    recurrenceRule?: TourBlockedRecurrence | null;
    floatingRule?: FloatingHolidayRule | null;
  },
  date: string,
): boolean {
  const rule = normalizeTourBlockedRecurrence(exception.recurrenceRule);
  if (rule === "annual_floating") {
    const floating = normalizeFloatingHolidayRule(exception.floatingRule)
      ?? exception.floatingRule
      ?? null;
    if (!floating) return false;
    return floatingHolidayCoversDate(date, floating);
  }
  const duration = durationInDays(exception.startDate, exception.endDate);
  const starts = expandOccurrenceStarts(
    exception.startDate,
    { rule: rule === "annual" ? "annual" : "none", interval: 1, endsOn: null, count: null },
    date,
    date,
    duration,
  );
  return starts.length > 0;
}

export function tourBlockedRecurrenceLabel(rule: TourBlockedRecurrence): string | null {
  if (rule === "none") return null;
  if (rule === "annual_floating") return "Every year on a floating holiday";
  return describeRecurrence({ rule: "annual", interval: 1, endsOn: null, count: null });
}

/** Display date/range for the list — month + day when annual, full ISO when one-time. */
export function formatTourBlockedDateSpan(
  startDate: string,
  endDate: string,
  recurrenceRule: TourBlockedRecurrence,
  floatingRule?: FloatingHolidayRule | null,
): string {
  if (recurrenceRule === "annual_floating" && floatingRule) {
    return describeFloatingRule(floatingRule);
  }
  if (recurrenceRule !== "annual") {
    return startDate === endDate ? startDate : `${startDate} – ${endDate}`;
  }
  const startLabel = formatMonthDay(startDate);
  const endLabel = formatMonthDay(endDate);
  return startDate === endDate ? startLabel : `${startLabel} – ${endLabel}`;
}

const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_LABELS = [
  "", "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
function nthLabel(nth: number): string {
  if (nth === -1) return "last";
  if (nth === 1) return "1st";
  if (nth === 2) return "2nd";
  if (nth === 3) return "3rd";
  if (nth === 4) return "4th";
  return String(nth);
}

function describeFloatingRule(rule: FloatingHolidayRule): string {
  const weekday = WEEKDAY_LABELS[rule.weekday] ?? "weekday";
  const month = MONTH_LABELS[rule.month] ?? "month";
  return `${nthLabel(rule.nth)} ${weekday} of ${month}`;
}

function formatMonthDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}
