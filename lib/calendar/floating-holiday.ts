/**
 * Floating holiday / nth-weekday-of-month recurrence.
 * Used by tour blocked dates (and calendar blocks) for holidays that move
 * (Mother’s Day, Thanksgiving, etc.). Pure UTC calendar-date math.
 */

export type FloatingWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // Sun..Sat (UTC)
export type FloatingNth = 1 | 2 | 3 | 4 | -1; // -1 = last

export type FloatingHolidayRule = {
  /** 1–12 */
  month: number;
  weekday: FloatingWeekday;
  nth: FloatingNth;
};

export type FloatingHolidayPresetId =
  | "mothers_day_us"
  | "fathers_day_us"
  | "thanksgiving_us"
  | "memorial_day_us"
  | "labor_day_us";

export const FLOATING_HOLIDAY_PRESETS: Record<
  FloatingHolidayPresetId,
  { label: string; rule: FloatingHolidayRule }
> = {
  mothers_day_us: {
    label: "Mother's Day (US)",
    rule: { month: 5, weekday: 0, nth: 2 },
  },
  fathers_day_us: {
    label: "Father's Day (US)",
    rule: { month: 6, weekday: 0, nth: 3 },
  },
  thanksgiving_us: {
    label: "Thanksgiving (US)",
    rule: { month: 11, weekday: 4, nth: 4 },
  },
  memorial_day_us: {
    label: "Memorial Day (US)",
    rule: { month: 5, weekday: 1, nth: -1 },
  },
  labor_day_us: {
    label: "Labor Day (US)",
    rule: { month: 9, weekday: 1, nth: 1 },
  },
};

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** ISO YYYY-MM-DD for the nth weekday of month in year (UTC calendar). */
export function nthWeekdayOfMonth(
  year: number,
  rule: FloatingHolidayRule,
): string {
  const month = Math.trunc(rule.month);
  const weekday = rule.weekday;
  const nth = rule.nth;
  if (month < 1 || month > 12) {
    throw new Error("Floating holiday month must be 1–12.");
  }
  if (weekday < 0 || weekday > 6) {
    throw new Error("Floating holiday weekday must be 0–6.");
  }

  if (nth === -1) {
    const lastDay = daysInMonth(year, month);
    const lastMs = Date.UTC(year, month - 1, lastDay);
    const lastWd = new Date(lastMs).getUTCDay();
    const delta = (lastWd - weekday + 7) % 7;
    const day = lastDay - delta;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const firstMs = Date.UTC(year, month - 1, 1);
  const firstWd = new Date(firstMs).getUTCDay();
  const offset = (weekday - firstWd + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  const dim = daysInMonth(year, month);
  if (day > dim) {
    throw new Error(`No ${nth} occurrence of weekday ${weekday} in ${year}-${month}.`);
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Whether `date` (YYYY-MM-DD) matches the floating rule in its year. */
export function floatingHolidayCoversDate(
  date: string,
  rule: FloatingHolidayRule,
): boolean {
  const year = Number(date.slice(0, 4));
  if (!Number.isFinite(year)) return false;
  try {
    return nthWeekdayOfMonth(year, rule) === date;
  } catch {
    return false;
  }
}

/** Expand floating holiday dates that fall inside [windowStart, windowEnd]. */
export function expandFloatingHolidayDates(
  rule: FloatingHolidayRule,
  windowStart: string,
  windowEnd: string,
): string[] {
  const y0 = Number(windowStart.slice(0, 4));
  const y1 = Number(windowEnd.slice(0, 4));
  if (!Number.isFinite(y0) || !Number.isFinite(y1) || y1 < y0) return [];
  const out: string[] = [];
  for (let y = y0; y <= y1; y++) {
    try {
      const iso = nthWeekdayOfMonth(y, rule);
      if (iso >= windowStart && iso <= windowEnd) out.push(iso);
    } catch {
      // no occurrence that year
    }
  }
  return out;
}

export function normalizeFloatingHolidayRule(raw: unknown): FloatingHolidayRule | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const month = Number(src.month);
  const weekday = Number(src.weekday);
  const nth = Number(src.nth);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return null;
  if (!(nth === 1 || nth === 2 || nth === 3 || nth === 4 || nth === -1)) return null;
  return { month, weekday: weekday as FloatingWeekday, nth: nth as FloatingNth };
}
