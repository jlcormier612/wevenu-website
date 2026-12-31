import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { portalPreviewHeading } from "@/lib/client-portal-preview/preview-heading";

describe("portal preview heading", () => {
  it("does not repeat the couple name when the event uses that same name", () => {
    assert.equal(portalPreviewHeading("ScanThree Handoff", "ScanThree Handoff"), "ScanThree Handoff");
    assert.equal(portalPreviewHeading("ScanThree Handoff", "scanthree handoff"), "ScanThree Handoff");
  });

  it("keeps a distinct event name beside the couple name", () => {
    assert.equal(
      portalPreviewHeading("ScanThree Handoff", "October Wedding"),
      "ScanThree Handoff · October Wedding",
    );
  });
});
