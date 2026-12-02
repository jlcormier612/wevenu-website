import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  resolveCanonicalSaasPlanKey,
  shouldIgnoreStaleSubscriptionSync,
} from "./subscription-sync";

describe("resolveCanonicalSaasPlanKey", () => {
  it("prefers explicit plan key", () => {
    assert.equal(
      resolveCanonicalSaasPlanKey({
        explicitPlanKey: "growing",
        enrollmentOrMetaPlan: "gather",
        priceIdPlanKey: "professional",
      }),
      "growing",
    );
  });

  it("uses price id mapping before enrollment labels", () => {
    assert.equal(
      resolveCanonicalSaasPlanKey({
        enrollmentOrMetaPlan: "gather",
        priceIdPlanKey: "professional",
      }),
      "professional",
    );
  });

  it("parses gather/celebrate/flourish enrollment labels", () => {
    assert.equal(
      resolveCanonicalSaasPlanKey({ enrollmentOrMetaPlan: "celebrate" }),
      "growing",
    );
    assert.equal(
      resolveCanonicalSaasPlanKey({ enrollmentOrMetaPlan: "Flourish" }),
      "professional",
    );
  });

  it("does not invent starter for unknown plans", () => {
    assert.equal(
      resolveCanonicalSaasPlanKey({ enrollmentOrMetaPlan: "unknown" }),
      null,
    );
  });
});

describe("shouldIgnoreStaleSubscriptionSync", () => {
  it("ignores strictly older Stripe events for the same subscription", () => {
    assert.equal(
      shouldIgnoreStaleSubscriptionSync({
        existingSubscriptionId: "sub_1",
        incomingSubscriptionId: "sub_1",
        existingLastStripeEventCreatedAt: "2026-06-02T12:00:00.000Z",
        incomingEventCreatedAt: "2026-06-02T11:59:00.000Z",
      }),
      true,
    );
  });

  it("applies newer Stripe events", () => {
    assert.equal(
      shouldIgnoreStaleSubscriptionSync({
        existingSubscriptionId: "sub_1",
        incomingSubscriptionId: "sub_1",
        existingLastStripeEventCreatedAt: "2026-06-02T12:00:00.000Z",
        incomingEventCreatedAt: "2026-06-02T12:01:00.000Z",
      }),
      false,
    );
  });

  it("applies same-timestamp events (no silent drop)", () => {
    assert.equal(
      shouldIgnoreStaleSubscriptionSync({
        existingSubscriptionId: "sub_1",
        incomingSubscriptionId: "sub_1",
        existingLastStripeEventCreatedAt: "2026-06-02T12:00:00.000Z",
        incomingEventCreatedAt: "2026-06-02T12:00:00.000Z",
      }),
      false,
    );
  });

  it("does not use wall-clock sync time — missing last event created applies", () => {
    assert.equal(
      shouldIgnoreStaleSubscriptionSync({
        existingSubscriptionId: "sub_1",
        incomingSubscriptionId: "sub_1",
        existingLastStripeEventCreatedAt: null,
        incomingEventCreatedAt: "2026-06-02T11:00:00.000Z",
      }),
      false,
    );
  });

  it("applies a newer resubscription event for a different subscription id", () => {
    assert.equal(
      shouldIgnoreStaleSubscriptionSync({
        existingSubscriptionId: "sub_old",
        incomingSubscriptionId: "sub_new",
        existingLastStripeEventCreatedAt: "2026-06-02T12:00:00.000Z",
        incomingEventCreatedAt: "2026-06-02T12:30:00.000Z",
      }),
      false,
    );
  });

  it("ignores a delayed previous-subscription event after resubscription", () => {
    // Venue already on sub_new (last applied 12:30). Late sub_old event at 11:00
    // must not overwrite the current subscription.
    assert.equal(
      shouldIgnoreStaleSubscriptionSync({
        existingSubscriptionId: "sub_new",
        incomingSubscriptionId: "sub_old",
        existingLastStripeEventCreatedAt: "2026-06-02T12:30:00.000Z",
        incomingEventCreatedAt: "2026-06-02T11:00:00.000Z",
      }),
      true,
    );
  });

  it("applies an older-created event when it is still newer than last applied event", () => {
    // Event A created 11:00, sync wall-clock finishes 12:05.
    // Event B created 11:30 arrives after — must apply (not compare to wall clock).
    assert.equal(
      shouldIgnoreStaleSubscriptionSync({
        existingSubscriptionId: "sub_1",
        incomingSubscriptionId: "sub_1",
        existingLastStripeEventCreatedAt: "2026-06-02T11:00:00.000Z",
        incomingEventCreatedAt: "2026-06-02T11:30:00.000Z",
      }),
      false,
    );
  });
});
