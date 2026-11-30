import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { catalogLimitLabel } from "@/lib/portal/floor-plan-catalog-limit";
import type { PortalFloorPlanCatalogItem } from "@/lib/portal/types";

function item(partial: Partial<PortalFloorPlanCatalogItem>): PortalFloorPlanCatalogItem {
  return {
    inventoryItemId: "i1",
    name: "72\" Round",
    shape: "round",
    objectType: "table_round",
    quantityAvailable: 10,
    quantityUsed: 0,
    remaining: 10,
    quantityConfigured: true,
    addable: true,
    ...partial,
  };
}

describe("catalogLimitLabel", () => {
  it("prefers shared Event Order quantities", () => {
    assert.equal(
      catalogLimitLabel(item({
        limitSource: "event_order",
        orderQuantity: 8,
        remaining: 3,
      })),
      "Your order includes 8 — 3 left to place",
    );
  });

  it("describes untracked venue inventory without order language", () => {
    assert.equal(
      catalogLimitLabel(item({
        limitSource: "untracked",
        remaining: 4,
        quantityConfigured: true,
      })),
      "Available from your venue’s inventory",
    );
  });

  it("does not say Not on your order for stock/untracked", () => {
    assert.equal(
      catalogLimitLabel(item({
        limitSource: "stock",
        remaining: 2,
        quantityConfigured: true,
      })),
      "2 more available",
    );
    assert.doesNotMatch(
      catalogLimitLabel(item({ limitSource: "untracked", remaining: 1 })),
      /Not on your order/i,
    );
  });
});
