import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("client seating presentation polish", () => {
  const src = readFileSync(join(process.cwd(), "components/portal/seating-section.tsx"), "utf8");

  it("uses portal content width and padding shell", () => {
    assert.match(src, /max-w-\[1440px\].*px-4 md:px-6/);
    assert.match(src, /seatingShellClass/);
    assert.match(src, /data-testid="seating-layout-picker"/);
  });

  it("uses event-neutral picker copy without Ceremony/Reception hardcoding", () => {
    assert.match(src, /Choose a layout to arrange seating\. Each setup is seated separately\./);
    assert.doesNotMatch(src, /Ceremony and Reception seating/);
  });

  it("handles zero-guest dashboard without false completion", () => {
    assert.match(src, /Add guests before seating/);
    assert.match(src, /No guests on your list yet|no guests on your list yet/i);
    assert.match(src, /totalAttending > 0/);
  });
});
