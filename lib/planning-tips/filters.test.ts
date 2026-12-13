import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  couplePlanningTipsNavVisible,
  filterClientPortalTips,
  groupPlanningTipsByCategory,
  isPlanningTipVisibleToClients,
  isPlanningTipVisibleToGuests,
  normalizePlanningTipAudience,
} from "@/lib/planning-tips/filters";
import type { PlanningTip } from "@/lib/planning-tips/types";

function tip(partial: Partial<PlanningTip> & Pick<PlanningTip, "id" | "title">): PlanningTip {
  return {
    venueId: "v1",
    category: "Vendors",
    body: "Long advice…",
    published: false,
    audience: "clients",
    sortOrder: 0,
    ...partial,
  };
}

describe("normalizePlanningTipAudience", () => {
  it("defaults unknown values to clients", () => {
    assert.equal(normalizePlanningTipAudience("nope"), "clients");
    assert.equal(normalizePlanningTipAudience("guests"), "guests");
    assert.equal(normalizePlanningTipAudience("both"), "both");
  });
});

describe("audience + publish filters", () => {
  it("hides unpublished tips from clients and guests", () => {
    const draft = tip({ id: "1", title: "Draft", published: false, audience: "both" });
    assert.equal(isPlanningTipVisibleToClients(draft), false);
    assert.equal(isPlanningTipVisibleToGuests(draft), false);
  });

  it("clients see clients and both; not guests-only", () => {
    assert.equal(
      isPlanningTipVisibleToClients(tip({ id: "1", title: "A", published: true, audience: "clients" })),
      true,
    );
    assert.equal(
      isPlanningTipVisibleToClients(tip({ id: "2", title: "B", published: true, audience: "both" })),
      true,
    );
    assert.equal(
      isPlanningTipVisibleToClients(tip({ id: "3", title: "C", published: true, audience: "guests" })),
      false,
    );
  });

  it("guests see guests and both; not clients-only", () => {
    assert.equal(
      isPlanningTipVisibleToGuests(tip({ id: "1", title: "A", published: true, audience: "guests" })),
      true,
    );
    assert.equal(
      isPlanningTipVisibleToGuests(tip({ id: "2", title: "B", published: true, audience: "both" })),
      true,
    );
    assert.equal(
      isPlanningTipVisibleToGuests(tip({ id: "3", title: "C", published: true, audience: "clients" })),
      false,
    );
  });
});

describe("couplePlanningTipsNavVisible", () => {
  it("is false when empty or only drafts / guests-only", () => {
    assert.equal(couplePlanningTipsNavVisible([]), false);
    assert.equal(couplePlanningTipsNavVisible(null), false);
    assert.equal(
      couplePlanningTipsNavVisible([
        tip({ id: "1", title: "Draft", published: false }),
        tip({ id: "2", title: "Guest", published: true, audience: "guests" }),
      ]),
      false,
    );
  });

  it("is true when any published client-facing tip exists", () => {
    assert.equal(
      couplePlanningTipsNavVisible([
        tip({ id: "1", title: "Live", published: true, audience: "clients" }),
      ]),
      true,
    );
  });
});

describe("groupPlanningTipsByCategory", () => {
  it("groups by category and keeps accordion-friendly order", () => {
    const groups = groupPlanningTipsByCategory(
      filterClientPortalTips([
        tip({ id: "1", title: "B tip", category: "Vendors", published: true, sortOrder: 2 }),
        tip({ id: "2", title: "A tip", category: "Vendors", published: true, sortOrder: 1 }),
        tip({ id: "3", title: "Day tip", category: "Day-of", published: true, sortOrder: 0 }),
        tip({ id: "4", title: "Hidden", category: "Vendors", published: false }),
      ]),
    );
    assert.equal(groups.length, 2);
    // First-seen category follows lowest sort_order tip ("Day tip" → Day-of).
    assert.equal(groups[0]?.category, "Day-of");
    assert.equal(groups[1]?.category, "Vendors");
    assert.deepEqual(
      groups[1]?.tips.map((t) => t.title),
      ["A tip", "B tip"],
    );
  });
});
