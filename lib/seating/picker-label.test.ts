import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { seatingPickerLabel } from "@/lib/seating/picker-label";

describe("seatingPickerLabel", () => {
  it("labels working and alternative using the actual layout name", () => {
    assert.equal(
      seatingPickerLabel({ name: "Garden Reception", isWorkingLayout: true }),
      "Garden Reception — Current layout",
    );
    assert.equal(
      seatingPickerLabel({ name: "Ballroom Reception", isWorkingLayout: false }),
      "Ballroom Reception — Alternative",
    );
    assert.equal(
      seatingPickerLabel({ name: "Wedding Ceremony", isWorkingLayout: true }),
      "Wedding Ceremony — Current layout",
    );
  });

  it("omits role suffix when the plan is outside setups", () => {
    assert.equal(seatingPickerLabel({ name: "Main Ballroom", isWorkingLayout: null }), "Main Ballroom");
    assert.equal(seatingPickerLabel({ name: "Main Ballroom" }), "Main Ballroom");
  });
});
