#!/usr/bin/env node
/**
 * Production Supabase Storage → private S3 backup (object bytes).
 *
 * - Covers all buckets (including empty).
 * - Skips upload when content hash matches current S3 object metadata.
 * - On source deletion: S3 DeleteObject (versioned → delete marker; prior versions retained).
 * - Fail-closed: never writes deletion markers unless the full source inventory AND
 *   object-copy phase both completed without errors.
 * - Writes dated manifests under _manifests/<timestamp>.json
 * - Never logs object contents or credentials.
 *
 * Env (CLI):
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   BACKUP_S3_BUCKET
 *   AWS_REGION (default us-east-1)
 *   BACKUP_PREFIX (default production/)
 *   DRY_RUN=1 optional
 */
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { pathToFileURL } from "node:url";

export function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export function s3KeyFor(prefix, bucket, path) {
  const p = prefix.replace(/\/?$/, "/");
  return `${p}objects/${bucket}/${path}`;
}

/**
 * Tombstones (source-deletion markers) are allowed only when the entire source
 * inventory was enumerated and every object copy/skip completed without error.
 */
export function canReconcileDeletions({ inventoryComplete, copyPhaseComplete }) {
  return Boolean(inventoryComplete && copyPhaseComplete);
}

export function planTombstoneKeys(presentKeys, existingKeys) {
  const present = presentKeys instanceof Set ? presentKeys : new Set(presentKeys);
  const out = [];
  for (const key of existingKeys) {
    if (!present.has(key)) out.push(key);
  }
  return out;
}

/**
 * Core backup loop with injectable I/O for focused tests.
 *
 * @returns {Promise<{ ok: boolean, manifest: object, summary: object, tombstonesApplied: string[] }>}
 */
export async function runStorageBackup(deps) {
  const {
    listBuckets,
    listObjectsInBucket,
    downloadObject,
    headS3,
    putS3,
    deleteS3Current,
    listS3ObjectKeys,
    writeManifests,
    prefix,
    dryRun = false,
    supabaseUrlHost = "test.invalid",
    backupBucket = "test-backup",
    now = () => new Date().toISOString(),
  } = deps;

  const started = now();
  const manifest = {
    started,
    finished: null,
    supabaseUrlHost,
    backupBucket,
    prefix,
    dryRun: Boolean(dryRun),
    buckets: [],
    objectsBackedUp: 0,
    objectsSkippedUnchanged: 0,
    objectsDownloaded: 0,
    tombstones: 0,
    tombstonesSkippedReason: null,
    inventoryComplete: false,
    copyPhaseComplete: false,
    errors: [],
    integrity: [],
  };

  const presentKeys = new Set();
  const tombstonesApplied = [];

  let buckets;
  try {
    buckets = await listBuckets();
  } catch (e) {
    manifest.errors.push({ stage: "listBuckets", message: String(e.message || e) });
    manifest.finished = now();
    return failClosed(manifest, tombstonesApplied, writeManifests, dryRun);
  }

  let inventoryComplete = true;
  for (const b of buckets) {
    const bucketEntry = { id: b.id, name: b.name, public: !!b.public, objectCount: 0, bytes: 0 };
    let objects;
    try {
      objects = await listObjectsInBucket(b.id);
    } catch (e) {
      inventoryComplete = false;
      manifest.errors.push({ bucket: b.id, stage: "list", message: String(e.message || e) });
      manifest.buckets.push(bucketEntry);
      // Continue collecting list errors for diagnostics, but never tombstone.
      continue;
    }
    bucketEntry.objectCount = objects.length;
    for (const obj of objects) {
      const path = obj.name;
      const key = s3KeyFor(prefix, b.id, path);
      presentKeys.add(key);
      try {
        const body = await downloadObject(b.id, path);
        manifest.objectsDownloaded += 1;
        const hash = sha256(body);
        const size = body.length;
        bucketEntry.bytes += size;
        const existing = await headS3(key);
        const same =
          existing &&
          existing.Metadata?.sha256 === hash &&
          existing.ContentLength === size;
        if (same) {
          manifest.objectsSkippedUnchanged += 1;
          manifest.integrity.push({ bucket: b.id, path, sha256: hash, size, action: "skip_unchanged" });
          continue;
        }
        await putS3(key, body, {
          sha256: hash,
          sourceBucket: b.id,
          sourcePath: path,
          size,
          contentType: obj.metadata?.mimetype || undefined,
        });
        manifest.objectsBackedUp += 1;
        manifest.integrity.push({ bucket: b.id, path, sha256: hash, size, action: "put" });
      } catch (e) {
        manifest.errors.push({ bucket: b.id, path, stage: "object", message: String(e.message || e) });
      }
    }
    manifest.buckets.push(bucketEntry);
  }

  manifest.inventoryComplete = inventoryComplete;

  const objectErrors = manifest.errors.filter((e) => e.stage === "object");
  const copyPhaseComplete = objectErrors.length === 0;
  manifest.copyPhaseComplete = copyPhaseComplete;

  const allowTombstones = canReconcileDeletions({
    inventoryComplete: manifest.inventoryComplete,
    copyPhaseComplete: manifest.copyPhaseComplete,
  });

  if (!allowTombstones) {
    manifest.tombstonesSkippedReason = !manifest.inventoryComplete
      ? "incomplete_inventory"
      : "incomplete_copy_phase";
  } else {
    const existingKeys = await listS3ObjectKeys();
    for (const key of planTombstoneKeys(presentKeys, existingKeys)) {
      try {
        await deleteS3Current(key);
        manifest.tombstones += 1;
        tombstonesApplied.push(key);
      } catch (e) {
        manifest.errors.push({ key, stage: "tombstone", message: String(e.message || e) });
      }
    }
  }

  manifest.finished = now();
  const stamp = manifest.finished.replace(/[:.]/g, "-");
  const manifestKey = `${prefix.replace(/\/?$/, "/")}_manifests/${stamp}.json`;
  if (writeManifests && !dryRun) {
    await writeManifests(manifestKey, manifest);
  }

  const summary = {
    started: manifest.started,
    finished: manifest.finished,
    buckets: manifest.buckets.length,
    objectsListed: manifest.buckets.reduce((n, b) => n + b.objectCount, 0),
    objectsBackedUp: manifest.objectsBackedUp,
    objectsSkippedUnchanged: manifest.objectsSkippedUnchanged,
    tombstones: manifest.tombstones,
    inventoryComplete: manifest.inventoryComplete,
    copyPhaseComplete: manifest.copyPhaseComplete,
    tombstonesSkippedReason: manifest.tombstonesSkippedReason,
    errorCount: manifest.errors.length,
    manifestKey: dryRun ? null : manifestKey,
    ok: manifest.errors.length === 0 && manifest.inventoryComplete && manifest.copyPhaseComplete,
  };

  return {
    ok: summary.ok,
    manifest,
    summary,
    tombstonesApplied,
  };
}

async function failClosed(manifest, tombstonesApplied, writeManifests, dryRun) {
  manifest.inventoryComplete = false;
  manifest.copyPhaseComplete = false;
  manifest.tombstonesSkippedReason = "incomplete_inventory";
  const stamp = (manifest.finished || new Date().toISOString()).replace(/[:.]/g, "-");
  const prefix = (manifest.prefix || "production/").replace(/\/?$/, "/");
  const manifestKey = `${prefix}_manifests/${stamp}.json`;
  if (writeManifests && !dryRun) {
    await writeManifests(manifestKey, manifest);
  }
  return {
    ok: false,
    manifest,
    summary: {
      started: manifest.started,
      finished: manifest.finished,
      buckets: manifest.buckets.length,
      objectsListed: 0,
      objectsBackedUp: 0,
      objectsSkippedUnchanged: 0,
      tombstones: 0,
      inventoryComplete: false,
      copyPhaseComplete: false,
      tombstonesSkippedReason: manifest.tombstonesSkippedReason,
      errorCount: manifest.errors.length,
      manifestKey: dryRun ? null : manifestKey,
      ok: false,
    },
    tombstonesApplied,
  };
}

function required(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`missing_env ${name}`);
    process.exit(2);
  }
  return v;
}

async function buildLiveDeps() {
  const SUPABASE_URL = required("SUPABASE_URL");
  const SERVICE_KEY = required("SUPABASE_SERVICE_ROLE_KEY");
  const BUCKET = required("BACKUP_S3_BUCKET");
  const REGION = process.env.AWS_REGION || "us-east-1";
  const PREFIX = (process.env.BACKUP_PREFIX || "production/").replace(/\/?$/, "/");
  const DRY = process.env.DRY_RUN === "1";

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const s3 = new S3Client({ region: REGION });

  async function listPrefix(bucketId, prefix) {
    const rows = [];
    const pageSize = 100;
    let offset = 0;
    for (;;) {
      const { data, error } = await supabase.storage.from(bucketId).list(prefix, {
        limit: pageSize,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error) throw new Error(`list ${bucketId}/${prefix}: ${error.message}`);
      const batch = data ?? [];
      rows.push(...batch);
      if (batch.length < pageSize) break;
      offset += pageSize;
    }
    return rows;
  }

  async function listObjectsInBucket(bucketId) {
    const files = [];
    const queue = [""];
    const seenPrefixes = new Set();
    while (queue.length) {
      const folder = queue.shift();
      if (seenPrefixes.has(folder)) continue;
      seenPrefixes.add(folder);
      const entries = await listPrefix(bucketId, folder);
      for (const entry of entries) {
        const name = entry.name;
        if (!name || name === ".emptyFolderPlaceholder") continue;
        const fullPath = folder ? `${folder}/${name}` : name;
        if (entry.id == null) {
          queue.push(fullPath);
        } else {
          files.push({
            id: entry.id,
            bucket_id: bucketId,
            name: fullPath,
            metadata: entry.metadata || {},
            updated_at: entry.updated_at,
            created_at: entry.created_at,
          });
        }
      }
    }
    return files;
  }

  async function headS3(key) {
    try {
      return await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    } catch (e) {
      if (e?.$metadata?.httpStatusCode === 404 || e?.name === "NotFound" || e?.name === "NoSuchKey") {
        return null;
      }
      throw e;
    }
  }

  return {
    prefix: PREFIX,
    dryRun: DRY,
    supabaseUrlHost: new URL(SUPABASE_URL).host,
    backupBucket: BUCKET,
    listBuckets: async () => {
      const { data, error } = await supabase.storage.listBuckets();
      if (error) throw new Error(`listBuckets: ${error.message}`);
      return data ?? [];
    },
    listObjectsInBucket,
    downloadObject: async (bucketId, path) => {
      const { data, error } = await supabase.storage.from(bucketId).download(path);
      if (error) throw new Error(`download ${bucketId}/${path}: ${error.message}`);
      return Buffer.from(await data.arrayBuffer());
    },
    headS3,
    putS3: async (key, body, metadata) => {
      if (DRY) return;
      await s3.send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: key,
          Body: body,
          ContentType: metadata.contentType || "application/octet-stream",
          ServerSideEncryption: "AES256",
          Metadata: {
            sha256: metadata.sha256,
            sourcebucket: metadata.sourceBucket,
            sourcepath: encodeURIComponent(metadata.sourcePath),
            sourcesize: String(metadata.size),
          },
        }),
      );
    },
    deleteS3Current: async (key) => {
      if (DRY) return;
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    },
    listS3ObjectKeys: async () => {
      const keys = new Set();
      let token;
      const root = `${PREFIX}objects/`;
      do {
        const out = await s3.send(
          new ListObjectsV2Command({
            Bucket: BUCKET,
            Prefix: root,
            ContinuationToken: token,
          }),
        );
        for (const o of out.Contents ?? []) {
          if (o.Key) keys.add(o.Key);
        }
        token = out.IsTruncated ? out.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },
    writeManifests: async (manifestKey, manifest) => {
      const body = Buffer.from(JSON.stringify(manifest, null, 2));
      await s3.send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: manifestKey,
          Body: body,
          ContentType: "application/json",
          ServerSideEncryption: "AES256",
        }),
      );
      await s3.send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: `${PREFIX}_manifests/latest.json`,
          Body: body,
          ContentType: "application/json",
          ServerSideEncryption: "AES256",
        }),
      );
    },
  };
}

async function main() {
  const deps = await buildLiveDeps();
  const result = await runStorageBackup(deps);
  console.log(JSON.stringify(result.summary));
  if (!result.ok) {
    console.error(
      JSON.stringify({
        errors: result.manifest.errors.map((e) => ({
          stage: e.stage,
          bucket: e.bucket,
          path: e.path,
          key: e.key,
        })),
        tombstonesSkippedReason: result.manifest.tombstonesSkippedReason,
      }),
    );
    process.exit(1);
  }
}

const isDirect =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirect) {
  main().catch((e) => {
    console.error(JSON.stringify({ fatal: String(e.message || e) }));
    process.exit(1);
  });
}
