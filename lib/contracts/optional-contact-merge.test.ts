/**
 * Optional contact merge fields omit instructional fallbacks and blank cleanly.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { omitEmptyOptionalContactLines } from "@/lib/contracts/event-spaces-merge";
import { buildMergeData, mergeContent } from "@/lib/contracts/merge";
import { WEDDING_VENUE_AGREEMENT_CONTENT } from "@/lib/contracts/starters";

describe("optional contact merge omission", () => {
  it("does not inject Phone on the client record when phone is missing", () => {
    const data = buildMergeData({
      venueName: "Meadowbrook Valley Venue",
      venueAddress: "1 Meadow Lane",
      venuePhone: null,
      venueEmail: "hello@meadowbrook.example",
      clientFirstName: "Grace",
      clientLastName: "Flowers",
      clientEmail: "grace@example.com",
      clientPhone: null,
      eventDate: "2027-06-12",
      eventType: "wedding",
      guestCount: 120,
      contractTitle: "Wedding Venue Agreement",
    });
    assert.equal(data.client_phone, "");
    assert.equal(data.venue_phone, "");
    const merged = omitEmptyOptionalContactLines(
      mergeContent(WEDDING_VENUE_AGREEMENT_CONTENT, data),
    );
    assert.doesNotMatch(merged, /Phone on the client record/);
    assert.doesNotMatch(merged, /Phone on file with the venue/);
    assert.doesNotMatch(merged, /\{\{client_phone\}\}/);
    assert.doesNotMatch(merged, /\{\{venue_phone\}\}/);
    assert.match(merged, /Grace Flowers/);
    assert.match(merged, /grace@example.com/);
  });
});
