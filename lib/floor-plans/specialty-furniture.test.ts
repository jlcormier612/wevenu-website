import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  catalogItemShowsSeatingCapacity,
  guestSeatingCapacityForWrite,
  objectProvidesGuestSeating,
} from "@/lib/floor-plans/specialty-furniture";

describe("specialty furniture seating heuristics", () => {
  it("suppresses invented seats for cake/gift/dessert/signing", () => {
    assert.equal(
      catalogItemShowsSeatingCapacity({ name: "Cake Table", objectType: "table_rect", capacity: 8 }),
      false,
    );
    assert.equal(
      catalogItemShowsSeatingCapacity({ name: "Dessert Table", objectType: "table_rect", capacity: 8 }),
      false,
    );
    assert.equal(
      catalogItemShowsSeatingCapacity({ name: "Gift / Card Table", capacity: 8 }),
      false,
    );
  });

  it("keeps seats for guest banquet and round tables", () => {
    assert.equal(
      catalogItemShowsSeatingCapacity({ name: "6' Banquet Table", objectType: "table_rect", capacity: 8 }),
      true,
    );
    assert.equal(
      catalogItemShowsSeatingCapacity({ name: '60" Round Table', objectType: "table_round", capacity: 8 }),
      true,
    );
    assert.equal(
      catalogItemShowsSeatingCapacity({ name: "Sweetheart Table", objectType: "table_rect", capacity: 2 }),
      true,
    );
  });

  it("excludes specialty labels from seating capacity sums", () => {
    assert.equal(
      objectProvidesGuestSeating({ objectType: "table_rect", label: "Cake Table", capacity: 8 }),
      false,
    );
    assert.equal(
      objectProvidesGuestSeating({ objectType: "table_rect", label: "T1", capacity: 8 }),
      true,
    );
  });

  it("detects specialty via inventory name when canvas label is a placement ID", () => {
    assert.equal(
      objectProvidesGuestSeating({
        objectType: "table_rect",
        label: "T1",
        inventoryName: "Cake Table",
        capacity: 8,
      }),
      false,
    );
    assert.equal(
      guestSeatingCapacityForWrite({
        objectType: "table_rect",
        label: "T1",
        inventoryName: "Cake Table",
        capacity: 8,
      }),
      null,
    );
    assert.equal(
      guestSeatingCapacityForWrite({
        objectType: "table_rect",
        label: "T1",
        inventoryName: "6' Banquet Table",
        capacity: 8,
      }),
      8,
    );
  });
});
