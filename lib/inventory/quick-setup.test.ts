import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildQuickSetupRows,
  normalizeInventoryName,
  parseQuickSetupQuantity,
} from "@/lib/inventory/quick-setup";
import type { InventoryItemWithCategory } from "@/lib/inventory/types";

function item(partial: Partial<InventoryItemWithCategory> & { name: string }): InventoryItemWithCategory {
  return {
    id: partial.id ?? "i1",
    venueId: "v1",
    categoryId: null,
    name: partial.name,
    quantityAvailable: partial.quantityAvailable ?? 0,
    width: null,
    length: null,
    height: null,
    shape: null,
    color: null,
    imageUrl: null,
    printableName: null,
    isArchived: partial.isArchived ?? false,
    availableForFloorPlans: false,
    createdAt: "",
    updatedAt: "",
    categoryName: partial.categoryName ?? null,
  };
}

describe("quick inventory setup helpers", () => {
  it("normalizes names for matching", () => {
    assert.equal(normalizeInventoryName("  Chiavari   Chair "), "chiavari chair");
  });

  it("matches existing items by name and leaves blanks skippable", () => {
    const rows = buildQuickSetupRows(
      [item({ id: "chair-1", name: "Chiavari Chair", quantityAvailable: 120 })],
      ["INV-CAT-chairs"],
    );
    const chiavari = rows.find((r) => r.name === "Chiavari Chair");
    assert.ok(chiavari);
    assert.equal(chiavari.existingItemId, "chair-1");
    assert.equal(chiavari.existingQuantity, 120);
  });

  it("treats blank qty as skip and 0 as explicit zero", () => {
    assert.equal(parseQuickSetupQuantity(""), null);
    assert.equal(parseQuickSetupQuantity("  "), null);
    assert.equal(parseQuickSetupQuantity("0"), 0);
    assert.equal(parseQuickSetupQuantity("24"), 24);
    assert.equal(parseQuickSetupQuantity("-1"), null);
    assert.equal(parseQuickSetupQuantity("1.5"), null);
  });
});
