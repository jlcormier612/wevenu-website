import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { salesOfferBlocksPermanentDeletion } from "../pricing/sales-offer-store.ts";
import {
  archiveRelationship,
  isArchivedRelationship,
  permanentlyDeleteRelationship,
  relationshipDeletionBlockers,
  restoreRelationship,
} from "./retention.ts";
import { clearLiveStoreMemoryCache, loadLiveStore, withLiveStore } from "./store.ts";
import type { Relationship } from "./types.ts";

const prevStore = process.env.HTC_CRM_STORE;
const prevPath = process.env.RELATIONSHIPS_DATA_PATH;
const prevEnv = process.env.HTC_ENVIRONMENT;
const dataDir = mkdtempSync(path.join(tmpdir(), "htc-crm-retention-"));

function prospect(id: string, patch: Partial<Relationship> = {}): Relationship {
  const now = "2026-12-07T12:00:00.000Z";
  return {
    id,
    venue: { name: id === "rel_keep" ? "Keep Venue" : "Disposable Prospect", city: "Austin", state: "TX" },
    owner: {
      id: `contact_${id}`,
      firstName: "Pat",
      lastName: "Prospect",
      email: `${id}@prospect.test`,
    },
    status: "inquiry",
    health: "good",
    salesStage: "inquiry",
    assignedTeamMemberId: "tm_jen",
    planId: "none",
    planName: "None",
    foundingMember: false,
    welcomeBackRequested: false,
    welcomeBackVerified: "none",
    onboardingType: "none",
    currentStageLabel: "Inquiry",
    lastContactAt: now,
    createdAt: now,
    updatedAt: now,
    notes: "Keep this note",
    supportOpenCount: 0,
    ...patch,
  };
}

before(() => {
  process.env.HTC_CRM_STORE = "file";
  delete process.env.HTC_ENVIRONMENT;
  process.env.RELATIONSHIPS_DATA_PATH = dataDir;
  clearLiveStoreMemoryCache();
});

after(() => {
  if (prevStore === undefined) delete process.env.HTC_CRM_STORE;
  else process.env.HTC_CRM_STORE = prevStore;
  if (prevPath === undefined) delete process.env.RELATIONSHIPS_DATA_PATH;
  else process.env.RELATIONSHIPS_DATA_PATH = prevPath;
  if (prevEnv === undefined) delete process.env.HTC_ENVIRONMENT;
  else process.env.HTC_ENVIRONMENT = prevEnv;
  clearLiveStoreMemoryCache();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("CRM relationship archive and permanent delete", () => {
  it("archives without changing sales stage, keeps history, and restores", async () => {
    clearLiveStoreMemoryCache();
    await withLiveStore((store) => {
      store.relationships = [prospect("rel_archive"), prospect("rel_keep")];
      store.timelineEvents = [
        {
          id: "evt_note",
          relationshipId: "rel_archive",
          type: "note_added",
          title: "Note",
          body: "Original note",
          occurredAt: "2026-12-07T12:00:00.000Z",
        },
      ];
      store.communications = [
        {
          id: "com_1",
          relationshipId: "rel_archive",
          channel: "manual_note",
          subject: "Hello",
          body: "Message",
          direction: "internal",
          occurredAt: "2026-12-07T12:00:00.000Z",
        },
      ];
      store.tasks = [
        {
          id: "task_1",
          relationshipId: "rel_archive",
          title: "Follow up",
          ownerId: "tm_jen",
          dueDate: "2026-12-09",
          priority: "medium",
          status: "open",
          createdAt: "2026-12-07T12:00:00.000Z",
        },
      ];
    });

    const archived = await archiveRelationship("rel_archive", "tm_jen");
    assert.equal(archived.ok, true);
    const store = await loadLiveStore();
    const row = store.relationships.find((r) => r.id === "rel_archive");
    const other = store.relationships.find((r) => r.id === "rel_keep");
    assert.equal(isArchivedRelationship(row), true);
    assert.equal(row?.salesStage, "inquiry");
    assert.equal(row?.status, "inquiry");
    assert.equal(row?.notes, "Keep this note");
    assert.equal(store.communications.length, 1);
    assert.equal(store.tasks.length, 1);
    assert.ok(store.timelineEvents.some((e) => e.type === "note_added"));
    assert.ok(store.timelineEvents.some((e) => e.type === "relationship_archived"));
    assert.equal(other?.archivedAt ?? null, null);
    assert.equal(isArchivedRelationship(other), false);

    const active = store.relationships.filter((r) => !isArchivedRelationship(r));
    assert.deepEqual(active.map((r) => r.id), ["rel_keep"]);

    const restored = await restoreRelationship("rel_archive", "tm_jen");
    assert.equal(restored.ok, true);
    const after = await loadLiveStore();
    const back = after.relationships.find((r) => r.id === "rel_archive");
    assert.equal(isArchivedRelationship(back), false);
    assert.equal(back?.salesStage, "inquiry");
    assert.ok(after.timelineEvents.some((e) => e.type === "relationship_restored"));
    assert.equal(back?.notes, "Keep this note");
    assert.equal(after.relationships.find((r) => r.id === "rel_keep")?.salesStage, "inquiry");
  });

  it("permanently deletes CRM-only children and leaves the other relationship", async () => {
    clearLiveStoreMemoryCache();
    await withLiveStore((store) => {
      store.relationships = [prospect("rel_delete"), prospect("rel_keep")];
      store.timelineEvents = [
        {
          id: "evt_d",
          relationshipId: "rel_delete",
          type: "inquiry_received",
          title: "Imported",
          occurredAt: "2026-12-07T12:00:00.000Z",
        },
        {
          id: "evt_k",
          relationshipId: "rel_keep",
          type: "inquiry_received",
          title: "Keep",
          occurredAt: "2026-12-07T12:00:00.000Z",
        },
      ];
      store.communications = [
        {
          id: "com_d",
          relationshipId: "rel_delete",
          channel: "manual_note",
          subject: "Note",
          body: "Only this prospect",
          direction: "internal",
          occurredAt: "2026-12-07T12:00:00.000Z",
        },
      ];
      store.tasks = [
        {
          id: "task_d",
          relationshipId: "rel_delete",
          title: "Task",
          ownerId: "tm_jen",
          dueDate: "2026-12-09",
          priority: "low",
          status: "open",
          createdAt: "2026-12-07T12:00:00.000Z",
        },
      ];
      store.notifications = [
        {
          id: "note_d",
          type: "new_inquiry",
          relationshipId: "rel_delete",
          title: "New",
          body: "Inquiry",
          createdAt: "2026-12-07T12:00:00.000Z",
          read: false,
        },
      ];
      store.walkthroughs = [];
      store.supportInboxItems = [
        {
          id: "inbox_manual",
          surface: "client",
          type: "general",
          subject: "Internal",
          status: "open",
          createdAt: "2026-12-07T12:00:00.000Z",
          relatedRelationshipId: "rel_delete",
        },
      ];
    });

    const result = await permanentlyDeleteRelationship("rel_delete");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.removed?.timeline, 1);
      assert.equal(result.removed?.communications, 1);
      assert.equal(result.removed?.tasks, 1);
    }
    const store = await loadLiveStore();
    assert.equal(store.relationships.some((r) => r.id === "rel_delete"), false);
    assert.equal(store.relationships.some((r) => r.id === "rel_keep"), true);
    assert.equal(store.timelineEvents.some((e) => e.relationshipId === "rel_delete"), false);
    assert.equal(store.timelineEvents.some((e) => e.id === "evt_k"), true);
    assert.equal(store.communications.length, 0);
    assert.equal(store.tasks.length, 0);
    assert.equal(store.notifications.length, 0);
    assert.equal(
      (store.supportInboxItems ?? []).some((item) => item.relatedRelationshipId === "rel_delete"),
      false,
    );
  });

  it("blocks deletion when Stripe or a subscription record is attached", async () => {
    clearLiveStoreMemoryCache();
    await withLiveStore((store) => {
      store.relationships = [
        prospect("rel_stripe", { stripeCustomerId: "cus_protected" }),
        prospect("rel_keep"),
      ];
      store.timelineEvents = [
        {
          id: "evt_s",
          relationshipId: "rel_stripe",
          type: "note_added",
          title: "Note",
          occurredAt: "2026-12-07T12:00:00.000Z",
        },
      ];
    });

    const blocked = await permanentlyDeleteRelationship("rel_stripe");
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.code, "blocked");
      assert.match(blocked.message, /Stripe/);
    }
    const store = await loadLiveStore();
    assert.equal(store.relationships.some((r) => r.id === "rel_stripe"), true);
    assert.equal(store.timelineEvents.some((e) => e.id === "evt_s"), true);

    const withSub = prospect("rel_sub");
    const reasons = relationshipDeletionBlockers(withSub, {
      subscriptions: [
        {
          id: "sub_1",
          relationshipId: "rel_sub",
          planId: "gather",
          planName: "Gather",
          status: "active",
          mrrCents: 100,
          startedAt: "2026-12-07T12:00:00.000Z",
          foundingMember: false,
        },
      ],
      supportInboxItems: [],
    });
    assert.ok(reasons.some((reason) => /subscription/i.test(reason)));
    assert.equal(salesOfferBlocksPermanentDeletion({ status: "draft" }), false);
    assert.equal(salesOfferBlocksPermanentDeletion({ status: "sent" }), true);
    assert.equal(
      salesOfferBlocksPermanentDeletion({ status: "draft", venueId: "venue_1" }),
      true,
    );
  });
});
