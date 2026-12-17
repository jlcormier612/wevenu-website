/**
 * Vendor category dropdown options.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { VENDOR_CATEGORIES, vendorCategoryLabel } from "@/lib/vendors/constants";

describe("VENDOR_CATEGORIES", () => {
  it("includes Insurance and Planner / Coordinator for the vendor dropdown", () => {
    const byValue = Object.fromEntries(VENDOR_CATEGORIES.map((c) => [c.value, c.label]));
    assert.equal(byValue.insurance, "Insurance");
    assert.equal(byValue.planner, "Planner / Coordinator");
    assert.equal(vendorCategoryLabel("insurance"), "Insurance");
    assert.equal(vendorCategoryLabel("planner"), "Planner / Coordinator");
  });

  it("keeps Other last so new specialty categories stay above the catch-all", () => {
    assert.equal(VENDOR_CATEGORIES.at(-1)?.value, "other");
  });
});
