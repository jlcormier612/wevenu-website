import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isPlausibleLeadCalendarDate,
  validateLeadInput,
} from "@/lib/leads/validation";
import type { LeadInput } from "@/lib/leads/types";

function baseInput(over: Partial<LeadInput> = {}): LeadInput {
  return {
    firstName: "Jennifer",
    lastName: "Cormier",
    email: "",
    phone: "",
    partnerFirstName: "",
    partnerLastName: "",
    partnerEmail: "",
    eventType: "Wedding",
    eventDate: "",
    endDate: "",
    guestCount: "",
    estimatedBudget: "",
    source: "",
    inquiryMessage: "",
    inquiryDate: "2026-12-15",
    ...over,
  };
}

describe("isPlausibleLeadCalendarDate", () => {
  it("accepts real preferred dates", () => {
    assert.equal(isPlausibleLeadCalendarDate("2027-10-12"), true);
    assert.equal(isPlausibleLeadCalendarDate("2026-12-15"), true);
  });

  it("rejects century-zero dates that JS would display as 19xx", () => {
    // Regression: Oehme fake lead stored 0027-02-20 → UI "Feb 20, 1927"
    assert.equal(isPlausibleLeadCalendarDate("0027-02-20"), false);
    assert.equal(isPlausibleLeadCalendarDate("0027-10-12"), false);
  });

  it("rejects non-calendar and out-of-range years", () => {
    assert.equal(isPlausibleLeadCalendarDate("2027-02-30"), false);
    assert.equal(isPlausibleLeadCalendarDate("1899-12-31"), false);
    assert.equal(isPlausibleLeadCalendarDate("2101-01-01"), false);
    assert.equal(isPlausibleLeadCalendarDate("10/12/2027"), false);
    assert.equal(isPlausibleLeadCalendarDate(""), false);
  });
});

describe("validateLeadInput preferred date", () => {
  it("blocks saving a corrupted preferred date", () => {
    const errors = validateLeadInput(baseInput({ eventDate: "0027-02-20" }));
    assert.equal(errors.eventDate, "Enter a real preferred date.");
  });

  it("allows a normal preferred date", () => {
    const errors = validateLeadInput(baseInput({ eventDate: "2027-10-12" }));
    assert.equal(errors.eventDate, undefined);
  });
});
