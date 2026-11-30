import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizeSeatingCapacityPayload } from "@/lib/seating/normalize-capacity";

describe("normalizeSeatingCapacityPayload", () => {
  it("nulls specialty table capacity and recounts guest seating stats", () => {
    const out = normalizeSeatingCapacityPayload({
      ok: true,
      tables: [
        { id: "1", label: "Cake Table", capacity: 8, displayShape: "rectangular", guests: [] },
        { id: "2", label: "T1", capacity: 8, displayShape: "round", guests: [] },
        { id: "3", label: "6' Banquet Table", capacity: 8, displayShape: "rectangular", guests: [] },
      ],
      stats: {
        totalAttending: 10,
        totalAssigned: 0,
        tableCount: 3,
        totalCapacity: 24,
      },
    });

    const tables = out.tables as Array<{ label?: string; capacity: number | null }>;
    assert.equal(tables.find((t) => t.label === "Cake Table")?.capacity, null);
    assert.equal(tables.find((t) => t.label === "T1")?.capacity, 8);
    assert.equal(tables.find((t) => t.label === "6' Banquet Table")?.capacity, 8);

    const stats = out.stats as { tableCount: number; totalCapacity: number };
    assert.equal(stats.tableCount, 2);
    assert.equal(stats.totalCapacity, 16);
  });

  it("leaves error payloads unchanged", () => {
    const err = { ok: false, error: "invalid_token" };
    assert.deepEqual(normalizeSeatingCapacityPayload(err), err);
  });

  it("keeps sweetheart and head tables as guest seating", () => {
    const out = normalizeSeatingCapacityPayload({
      tables: [
        { id: "s", label: "Sweetheart Table", capacity: 2, displayShape: "rectangular", guests: [] },
        { id: "h", label: "Head Table", capacity: 10, displayShape: "rectangular", guests: [] },
      ],
      stats: { tableCount: 2, totalCapacity: 12 },
    });
    const stats = out.stats as { tableCount: number; totalCapacity: number };
    assert.equal(stats.tableCount, 2);
    assert.equal(stats.totalCapacity, 12);
  });
});
