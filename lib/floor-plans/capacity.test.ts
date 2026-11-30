import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatFloorPlanCapacityCompact,
  formatFloorPlanCapacitySentence,
  floorPlanCapacityNeedsAttention,
  summarizeFloorPlanCapacity,
} from "@/lib/floor-plans/capacity";

describe("summarizeFloorPlanCapacity", () => {
  it("sums table capacities and ignores non-table objects", () => {
    const s = summarizeFloorPlanCapacity({
      objects: [
        { objectType: "table_round", capacity: 8 },
        { objectType: "table_rect", capacity: 10 },
        { objectType: "dance_floor", capacity: null },
        { objectType: "stage", capacity: null },
      ],
      guestCount: 16,
    });
    assert.equal(s.tableCount, 2);
    assert.equal(s.seatingCapacity, 18);
    assert.equal(s.level, "ok");
    assert.equal(s.seatingSurplus, 2);
    assert.equal(floorPlanCapacityNeedsAttention(s), false);
  });

  it("does not count specialty table_rect labels (cake/gift) as guest seating", () => {
    const s = summarizeFloorPlanCapacity({
      objects: [
        { objectType: "table_rect", capacity: 8, label: "Cake Table" },
        { objectType: "table_round", capacity: 8, label: "T1" },
      ],
      guestCount: 8,
    });
    assert.equal(s.tableCount, 1);
    assert.equal(s.seatingCapacity, 8);
    assert.equal(s.level, "ok");
  });

  it("flags seating shortfall against the event guest count without blocking", () => {
    const s = summarizeFloorPlanCapacity({
      objects: [
        { objectType: "table_round", capacity: 8 },
        { objectType: "table_round", capacity: 8 },
      ],
      guestCount: 20,
    });
    assert.equal(s.level, "seating_short");
    assert.equal(s.seatingShortfall, 4);
    assert.equal(floorPlanCapacityNeedsAttention(s), true);
    assert.match(formatFloorPlanCapacitySentence(s), /short 4 seats vs the event guest count/);
  });

  it("surplus is layout seats minus event guest count — not Space capacity minus layout", () => {
    // Sandbox Joy & Buppy Robicheau / Standard Wedding — Ceremony + Reception
    // observed: 210 seats · 30 tables · 75 guests · Space 350 · "135 to spare"
    const s = summarizeFloorPlanCapacity({
      objects: Array.from({ length: 30 }, () => ({ objectType: "table_round" as const, capacity: 7 })),
      guestCount: 75,
      spaceCapacity: 350,
    });
    // 30 × 7 = 210
    assert.equal(s.seatingCapacity, 210);
    assert.equal(s.tableCount, 30);
    assert.equal(s.seatingSurplus, 135); // 210 − 75
    assert.notEqual(s.seatingSurplus, 350 - 210); // must not be 140
    const sentence = formatFloorPlanCapacitySentence(s);
    assert.match(sentence, /210 layout seats across 30 tables/);
    assert.match(sentence, /75 guests recorded on this event/);
    assert.match(sentence, /assigned Space capacity 350/);
    assert.match(sentence, /135 layout seats above the event guest count/);
    assert.doesNotMatch(sentence, /seats to spare/);
  });

  it("flags Space capacity when guest count exceeds the Space", () => {
    const s = summarizeFloorPlanCapacity({
      objects: [{ objectType: "table_round", capacity: 200 }],
      guestCount: 160,
      spaceCapacity: 150,
    });
    assert.equal(s.level, "space_short");
    assert.equal(s.spaceGuestShortfall, 10);
    assert.match(formatFloorPlanCapacitySentence(s), /over this Space's capacity/);
  });

  it("combines seating and Space shortfalls", () => {
    const s = summarizeFloorPlanCapacity({
      objects: [{ objectType: "table_round", capacity: 50 }],
      guestCount: 160,
      spaceCapacity: 150,
    });
    assert.equal(s.level, "both_short");
    assert.equal(s.seatingShortfall, 110);
    assert.equal(s.spaceGuestShortfall, 10);
  });

  it("treats tables without seat counts as incomplete when guests are known", () => {
    const s = summarizeFloorPlanCapacity({
      objects: [
        { objectType: "table_round", capacity: null },
        { objectType: "table_rect", capacity: null },
      ],
      guestCount: 80,
    });
    // No measurable seats + guest count → seating short (plan cannot seat them yet)
    assert.equal(s.level, "seating_short");
    assert.equal(s.seatingShortfall, 80);
  });

  it("flags incomplete when some tables lack capacity but seats still cover guests", () => {
    const s = summarizeFloorPlanCapacity({
      objects: [
        { objectType: "table_round", capacity: 100 },
        { objectType: "table_rect", capacity: null },
      ],
      guestCount: 80,
    });
    assert.equal(s.level, "incomplete");
    assert.equal(s.tablesMissingCapacity, 1);
    assert.match(formatFloorPlanCapacitySentence(s), /missing a seat count/);
  });

  it("stays ok with no guest count even when tables miss capacity", () => {
    const s = summarizeFloorPlanCapacity({
      objects: [{ objectType: "table_round", capacity: null }],
    });
    assert.equal(s.level, "incomplete");
    assert.equal(s.guestCount, null);
  });
});

describe("formatFloorPlanCapacityCompact", () => {
  it("renders the compact couple summary", () => {
    const s = summarizeFloorPlanCapacity({
      objects: [
        { objectType: "table_round", capacity: 8 },
      ],
      guestCount: 80,
    });
    assert.equal(formatFloorPlanCapacityCompact(s), "8 seats arranged · 80 guests expected");
  });
});
