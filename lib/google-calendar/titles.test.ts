import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  shortGoogleCalendarDescription,
  shortGoogleCalendarTitle,
} from "@/lib/google-calendar/titles";

describe("Google Calendar Wave A short titles", () => {
  it("never includes client-like PII patterns in defaults", () => {
    const samples = [
      shortGoogleCalendarTitle({ sourceType: "date_hold", spaceLabel: "Ballroom" }),
      shortGoogleCalendarTitle({ sourceType: "event" }),
      shortGoogleCalendarTitle({ sourceType: "tour" }),
      shortGoogleCalendarTitle({ sourceType: "calendar_block", blockKind: "blocked_time" }),
      shortGoogleCalendarDescription(),
    ];
    for (const s of samples) {
      assert.doesNotMatch(s, /\d{3}[-.)]\d{3}/);
      assert.doesNotMatch(s, /@/);
      assert.doesNotMatch(s, /Smith|Jones|deposit/i);
    }
  });

  it("uses short safe hold and event labels", () => {
    assert.equal(
      shortGoogleCalendarTitle({ sourceType: "date_hold", spaceLabel: "Ballroom" }),
      "Hold — Ballroom",
    );
    assert.equal(shortGoogleCalendarTitle({ sourceType: "event" }), "Event — Booked");
  });

  it("description warns that Google edits do not free HTC dates", () => {
    assert.match(shortGoogleCalendarDescription(), /does not change availability in Hello to Cheers/i);
  });
});
