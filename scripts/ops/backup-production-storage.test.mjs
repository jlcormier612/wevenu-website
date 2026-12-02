/**
 * Focused fail-closed tests for Production Storage backup tombstone safety.
 * Run: node --test scripts/ops/backup-production-storage.test.mjs
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canReconcileDeletions,
  planTombstoneKeys,
  runStorageBackup,
  s3KeyFor,
  sha256,
} from "./backup-production-storage.mjs";

const PREFIX = "production/";

function memStore(initial = {}) {
  /** @type {Map<string, { body: Buffer, meta: object, versions: Array<{body: Buffer, meta: object}> }>} */
  const objects = new Map();
  for (const [k, v] of Object.entries(initial)) {
    const body = Buffer.isBuffer(v) ? v : Buffer.from(String(v));
    objects.set(k, {
      body,
      meta: { sha256: sha256(body), ContentLength: body.length },
      versions: [{ body, meta: { sha256: sha256(body) } }],
    });
  }
  return {
    objects,
    async headS3(key) {
      const o = objects.get(key);
      if (!o) return null;
      return { Metadata: { sha256: o.meta.sha256 }, ContentLength: o.body.length };
    },
    async putS3(key, body, metadata) {
      const prev = objects.get(key);
      const versions = prev ? [...prev.versions, { body, meta: { sha256: metadata.sha256 } }] : [{ body, meta: { sha256: metadata.sha256 } }];
      objects.set(key, {
        body,
        meta: { sha256: metadata.sha256, ContentLength: body.length },
        versions,
      });
    },
    async deleteS3Current(key) {
      const prev = objects.get(key);
      if (!prev) return;
      // Simulate versioned delete marker: keep versions, remove current.
      objects.delete(key);
      prev.deleted = true;
      objects.set(key + ".__deleted__", prev);
    },
    async listS3ObjectKeys() {
      return new Set([...objects.keys()].filter((k) => !k.endsWith(".__deleted__")));
    },
    versionsFor(key) {
      const cur = objects.get(key);
      if (cur) return cur.versions;
      const del = objects.get(key + ".__deleted__");
      return del ? del.versions : [];
    },
  };
}

describe("canReconcileDeletions", () => {
  it("requires complete inventory and copy phase", () => {
    assert.equal(canReconcileDeletions({ inventoryComplete: true, copyPhaseComplete: true }), true);
    assert.equal(canReconcileDeletions({ inventoryComplete: false, copyPhaseComplete: true }), false);
    assert.equal(canReconcileDeletions({ inventoryComplete: true, copyPhaseComplete: false }), false);
    assert.equal(canReconcileDeletions({ inventoryComplete: false, copyPhaseComplete: false }), false);
  });
});

describe("planTombstoneKeys", () => {
  it("selects only keys missing from present set", () => {
    assert.deepEqual(
      planTombstoneKeys(["a", "b"], ["a", "b", "c"]),
      ["c"],
    );
  });
});

describe("runStorageBackup fail-closed tombstones", () => {
  it("does not tombstone when a bucket listing fails", async () => {
    const store = memStore({
      [s3KeyFor(PREFIX, "uploads", "keep.png")]: "keep-bytes",
      [s3KeyFor(PREFIX, "uploads", "stale.png")]: "stale-bytes",
    });
    const deleted = [];
    const result = await runStorageBackup({
      prefix: PREFIX,
      dryRun: false,
      listBuckets: async () => [{ id: "uploads", name: "uploads", public: false }],
      listObjectsInBucket: async () => {
        throw new Error("list failed");
      },
      downloadObject: async () => Buffer.from("x"),
      headS3: store.headS3,
      putS3: store.putS3,
      deleteS3Current: async (key) => {
        deleted.push(key);
        await store.deleteS3Current(key);
      },
      listS3ObjectKeys: store.listS3ObjectKeys,
      writeManifests: async () => {},
    });

    assert.equal(result.ok, false);
    assert.equal(result.manifest.inventoryComplete, false);
    assert.equal(result.manifest.tombstones, 0);
    assert.equal(result.manifest.tombstonesSkippedReason, "incomplete_inventory");
    assert.deepEqual(deleted, []);
    assert.equal(store.objects.has(s3KeyFor(PREFIX, "uploads", "keep.png")), true);
    assert.equal(store.objects.has(s3KeyFor(PREFIX, "uploads", "stale.png")), true);
  });

  it("does not tombstone when an object download/upload fails", async () => {
    const keepKey = s3KeyFor(PREFIX, "uploads", "keep.png");
    const goneKey = s3KeyFor(PREFIX, "uploads", "gone.png");
    const store = memStore({
      [keepKey]: "keep-bytes",
      [goneKey]: "gone-bytes",
    });
    const deleted = [];
    const result = await runStorageBackup({
      prefix: PREFIX,
      dryRun: false,
      listBuckets: async () => [{ id: "uploads", name: "uploads", public: false }],
      listObjectsInBucket: async () => [
        { name: "keep.png", metadata: {} },
        { name: "new.png", metadata: {} },
      ],
      downloadObject: async (_b, path) => {
        if (path === "new.png") throw new Error("download failed");
        return Buffer.from("keep-bytes");
      },
      headS3: store.headS3,
      putS3: store.putS3,
      deleteS3Current: async (key) => {
        deleted.push(key);
        await store.deleteS3Current(key);
      },
      listS3ObjectKeys: store.listS3ObjectKeys,
      writeManifests: async () => {},
    });

    assert.equal(result.ok, false);
    assert.equal(result.manifest.inventoryComplete, true);
    assert.equal(result.manifest.copyPhaseComplete, false);
    assert.equal(result.manifest.tombstones, 0);
    assert.equal(result.manifest.tombstonesSkippedReason, "incomplete_copy_phase");
    assert.deepEqual(deleted, []);
    // Orphan backup object must remain when copy phase failed.
    assert.equal(store.objects.has(goneKey), true);
  });

  it("processes legitimate deletions when inventory and copy succeed", async () => {
    const keepKey = s3KeyFor(PREFIX, "uploads", "keep.png");
    const goneKey = s3KeyFor(PREFIX, "uploads", "gone.png");
    const store = memStore({
      [keepKey]: "keep-bytes",
      [goneKey]: "gone-bytes",
    });
    const deleted = [];
    const result = await runStorageBackup({
      prefix: PREFIX,
      dryRun: false,
      listBuckets: async () => [{ id: "uploads", name: "uploads", public: false }],
      listObjectsInBucket: async () => [{ name: "keep.png", metadata: {} }],
      downloadObject: async () => Buffer.from("keep-bytes"),
      headS3: store.headS3,
      putS3: store.putS3,
      deleteS3Current: async (key) => {
        deleted.push(key);
        await store.deleteS3Current(key);
      },
      listS3ObjectKeys: store.listS3ObjectKeys,
      writeManifests: async () => {},
    });

    assert.equal(result.ok, true);
    assert.equal(result.manifest.inventoryComplete, true);
    assert.equal(result.manifest.copyPhaseComplete, true);
    assert.equal(result.manifest.tombstones, 1);
    assert.deepEqual(deleted, [goneKey]);
    assert.equal(store.objects.has(keepKey), true);
    assert.equal(store.objects.has(goneKey), false);
  });

  it("keeps previous backup versions recoverable after a legitimate replace", async () => {
    const key = s3KeyFor(PREFIX, "uploads", "doc.pdf");
    const store = memStore({ [key]: "version-one" });
    const result = await runStorageBackup({
      prefix: PREFIX,
      dryRun: false,
      listBuckets: async () => [{ id: "uploads", name: "uploads", public: false }],
      listObjectsInBucket: async () => [{ name: "doc.pdf", metadata: {} }],
      downloadObject: async () => Buffer.from("version-two"),
      headS3: store.headS3,
      putS3: store.putS3,
      deleteS3Current: store.deleteS3Current,
      listS3ObjectKeys: store.listS3ObjectKeys,
      writeManifests: async () => {},
    });

    assert.equal(result.ok, true);
    assert.equal(result.manifest.objectsBackedUp, 1);
    const versions = store.versionsFor(key);
    assert.equal(versions.length, 2);
    assert.equal(versions[0].body.toString(), "version-one");
    assert.equal(versions[1].body.toString(), "version-two");
    assert.equal(store.objects.get(key).body.toString(), "version-two");
  });
});
