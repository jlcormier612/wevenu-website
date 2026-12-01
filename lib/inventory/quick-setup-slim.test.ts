import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildQuickSetupRows } from "@/lib/inventory/quick-setup";

describe("buildQuickSetupRows slim match DTO", () => {
  it("matches existing items by name using only id/name/qty/archived", () => {
    const rows = buildQuickSetupRows(
      [
        { id: "a", name: "60\" Round Table", quantityAvailable: 20, isArchived: false },
        { id: "b", name: "Chiavari Chair", quantityAvailable: 0, isArchived: false },
      ],
      ["INV-CAT-tables"] as const,
    );
    const table = rows.find((r) => /round table/i.test(r.name));
    assert.ok(table);
    assert.equal(table!.existingItemId, "a");
    assert.equal(table!.existingQuantity, 20);
  });

  it("ignores archived venue items for matching", () => {
    const rows = buildQuickSetupRows(
      [{ id: "x", name: "60\" Round Table", quantityAvailable: 5, isArchived: true }],
      ["INV-CAT-tables"] as const,
    );
    const table = rows.find((r) => /round table/i.test(r.name));
    assert.ok(table);
    assert.equal(table!.existingItemId, null);
  });
});
