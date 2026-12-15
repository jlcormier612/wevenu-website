import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { eventDateBucket, partitionByEventDate } from "@/lib/lists/event-date-buckets";

describe("eventDateBucket", () => {
  it("treats today and future as upcoming; earlier days as past", () => {
    assert.equal(eventDateBucket("2026-12-15", "2026-12-15"), "upcoming");
    assert.equal(eventDateBucket("2026-12-16", "2026-12-15"), "upcoming");
    assert.equal(eventDateBucket("2026-12-14", "2026-12-15"), "past");
    assert.equal(eventDateBucket(null, "2026-12-15"), "undated");
    assert.equal(eventDateBucket("", "2026-12-15"), "undated");
  });
});

describe("partitionByEventDate", () => {
  it("puts upcoming first (soonest), past below (most recent first)", () => {
    const rows = [
      { id: "a", eventDate: "2026-05-01" },
      { id: "b", eventDate: "2027-06-01" },
      { id: "c", eventDate: "2027-01-01" },
      { id: "d", eventDate: "2026-11-01" },
      { id: "e", eventDate: null },
    ];
    const { upcoming, past, undated } = partitionByEventDate(rows, "2026-12-15");
    assert.deepEqual(upcoming.map((r) => r.id), ["c", "b"]);
    assert.deepEqual(past.map((r) => r.id), ["d", "a"]);
    assert.deepEqual(undated.map((r) => r.id), ["e"]);
  });
});
