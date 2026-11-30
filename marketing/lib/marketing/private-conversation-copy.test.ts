import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { FEATURES_SHOWROOM } from "@/lib/marketing/features-showroom";
import { PRODUCT_PAGE } from "@/lib/marketing/product-page";
import { GETTING_STARTED_PAGE } from "@/lib/marketing/getting-started-page";

describe("private conversation marketing copy (gated tip)", () => {
  it("places private/group conversation bullets under Client portal messaging", () => {
    const communication = FEATURES_SHOWROOM.collections.find((c) => c.id === "communication");
    assert.ok(communication);
    const conversations = communication!.inventory.find((g) => g.heading === "Conversations");
    assert.ok(conversations);
    const items = conversations!.items;
    const portal = items.indexOf("Client portal messaging");
    assert.ok(portal >= 0);
    assert.equal(items[portal + 1], "Private, one-to-one conversations");
    assert.equal(items[portal + 2], "Group conversations with selected participants");
  });

  it("keeps approved Platform communications headline and body", () => {
    assert.equal(
      PRODUCT_PAGE.communications.headline,
      "Keep everyone connected. Not every conversation needs everyone.",
    );
    assert.equal(
      PRODUCT_PAGE.communications.body[0],
      "From couples and their families to planners and coordinators, every event brings different people together. Communicate privately with individuals or bring the right people into a shared conversation — all within one connected experience.",
    );
    assert.equal(
      PRODUCT_PAGE.communications.body[1],
      "Everyone stays informed, while personal conversations stay personal.",
    );
    const opening = readFileSync(
      resolve("components/marketing/product-opening.tsx"),
      "utf8",
    );
    assert.match(opening, /p\.communications\.headline/);
  });

  it("documents Setup Hub milestone order in Getting Started alt text", () => {
    assert.match(
      GETTING_STARTED_PAGE.makeItYours.setupAlt,
      /Make HTC yours, Protect your calendar, Bring your business over, and Take a look, then go live/,
    );
  });
});
