import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  FLOATING_HOLIDAY_PRESETS,
  expandFloatingHolidayDates,
  floatingHolidayCoversDate,
  nthWeekdayOfMonth,
} from "@/lib/calendar/floating-holiday";

describe("nthWeekdayOfMonth — Mother's Day (2nd Sunday of May)", () => {
  const rule = FLOATING_HOLIDAY_PRESETS.mothers_day_us.rule;

  it("matches known US Mother's Days 2026–2030", () => {
    assert.equal(nthWeekdayOfMonth(2026, rule), "2026-05-10");
    assert.equal(nthWeekdayOfMonth(2027, rule), "2027-05-09");
    assert.equal(nthWeekdayOfMonth(2028, rule), "2028-05-14");
    assert.equal(nthWeekdayOfMonth(2029, rule), "2029-05-13");
    assert.equal(nthWeekdayOfMonth(2030, rule), "2030-05-12");
  });

  it("coversDate is true only on the holiday", () => {
    assert.equal(floatingHolidayCoversDate("2026-05-10", rule), true);
    assert.equal(floatingHolidayCoversDate("2026-05-11", rule), false);
    assert.equal(floatingHolidayCoversDate("2026-05-09", rule), false);
  });
});

describe("nthWeekdayOfMonth — other US presets", () => {
  it("Thanksgiving 2026–2028 (4th Thursday of November)", () => {
    const rule = FLOATING_HOLIDAY_PRESETS.thanksgiving_us.rule;
    assert.equal(nthWeekdayOfMonth(2026, rule), "2026-11-26");
    assert.equal(nthWeekdayOfMonth(2027, rule), "2027-11-25");
    assert.equal(nthWeekdayOfMonth(2028, rule), "2028-11-23");
  });

  it("Memorial Day last Monday of May", () => {
    const rule = FLOATING_HOLIDAY_PRESETS.memorial_day_us.rule;
    assert.equal(nthWeekdayOfMonth(2026, rule), "2026-05-25");
    assert.equal(nthWeekdayOfMonth(2027, rule), "2027-05-31");
  });

  it("Labor Day first Monday of September", () => {
    const rule = FLOATING_HOLIDAY_PRESETS.labor_day_us.rule;
    assert.equal(nthWeekdayOfMonth(2026, rule), "2026-09-07");
    assert.equal(nthWeekdayOfMonth(2027, rule), "2027-09-06");
  });
});

describe("expandFloatingHolidayDates", () => {
  it("returns Mother's Days inside a multi-year window", () => {
    const rule = FLOATING_HOLIDAY_PRESETS.mothers_day_us.rule;
    assert.deepEqual(
      expandFloatingHolidayDates(rule, "2026-01-01", "2028-12-31"),
      ["2026-05-10", "2027-05-09", "2028-05-14"],
    );
  });
});
