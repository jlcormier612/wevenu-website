#!/usr/bin/env node
/**
 * Production Supabase Storage → private S3 backup (object bytes).
 *
 * - Covers all buckets (including empty).
 * - Skips upload when content hash matches current S3 object metadata.
 * - On source deletion: writes tombstone + S3 DeleteObject (versioned → delete marker; prior versions retained).
 * - Writes dated manifests under _manifests/YYYY-MM-DDTHH-mm-ssZ.json
 * - Never logs object contents or credentials.
 *
 * Env:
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

const SUPABASE_URL = required("SUPABASE_URL");
const SERVICE_KEY = required("SUPABASE_SERVICE_ROLE_KEY");
const BUCKET = required("BACKUP_S3_BUCKET");
const REGION = process.env.AWS_REGION || "us-east-1";
const PREFIX = (process.env.BACKUP_PREFIX || "production/").replace(/\/?$/, "/");
const DRY = process.env.DRY_RUN === "1";

function required(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`missing_env ${name}`);
    process.exit(2);
  }
  return v;
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function s3KeyFor(bucket, path) {
  return `${PREFIX}objects/${bucket}/${path}`;
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const s3 = new S3Client({ region: REGION });

async function listAllBuckets() {
  const { data, error } = await supabase.storage.listBuckets();
  if (error) throw new Error(`listBuckets: ${error.message}`);
  return data ?? [];
}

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

async function listAllObjectsInBucket(bucketId) {
  // Storage schema is not exposed via PostgREST; walk the Storage list API.
  // Entries with id === null are prefixes (folders); entries with id are objects.
  const files = [];
  const queue = [""];
  const seenPrefixes = new Set();
  while (queue.length) {
    const prefix = queue.shift();
    if (seenPrefixes.has(prefix)) continue;
    seenPrefixes.add(prefix);
    const entries = await listPrefix(bucketId, prefix);
    for (const entry of entries) {
      const name = entry.name;
      if (!name || name === ".emptyFolderPlaceholder") continue;
      const fullPath = prefix ? `${prefix}/${name}` : name;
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

async function downloadObject(bucketId, path) {
  const { data, error } = await supabase.storage.from(bucketId).download(path);
  if (error) throw new Error(`download ${bucketId}/${path}: ${error.message}`);
  const ab = await data.arrayBuffer();
  return Buffer.from(ab);
}

async function headS3(key) {
  try {
    const out = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    return out;
  } catch (e) {
    if (e?.$metadata?.httpStatusCode === 404 || e?.name === "NotFound" || e?.name === "NoSuchKey") {
      return null;
    }
    throw e;
  }
}

async function putS3(key, body, metadata) {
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
}

async function deleteS3Current(key) {
  if (DRY) return;
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
}

async function listS3ObjectKeys() {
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
}

async function main() {
  const started = new Date().toISOString();
  const buckets = await listAllBuckets();
  const manifest = {
    started,
    finished: null,
    supabaseUrlHost: new URL(SUPABASE_URL).host,
    backupBucket: BUCKET,
    prefix: PREFIX,
    dryRun: DRY,
    buckets: [],
    objectsBackedUp: 0,
    objectsSkippedUnchanged: 0,
    objectsDownloaded: 0,
    tombstones: 0,
    errors: [],
    integrity: [],
  };

  const presentKeys = new Set();

  for (const b of buckets) {
    const bucketEntry = { id: b.id, name: b.name, public: !!b.public, objectCount: 0, bytes: 0 };
    let objects;
    try {
      objects = await listAllObjectsInBucket(b.id);
    } catch (e) {
      manifest.errors.push({ bucket: b.id, stage: "list", message: String(e.message || e) });
      manifest.buckets.push(bucketEntry);
      continue;
    }
    bucketEntry.objectCount = objects.length;

    for (const obj of objects) {
      const path = obj.name;
      const key = s3KeyFor(b.id, path);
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

  // Tombstones for S3 keys no longer in source
  const existingKeys = await listS3ObjectKeys();
  for (const key of existingKeys) {
    if (presentKeys.has(key)) continue;
    try {
      await deleteS3Current(key);
      manifest.tombstones += 1;
    } catch (e) {
      manifest.errors.push({ key, stage: "tombstone", message: String(e.message || e) });
    }
  }

  manifest.finished = new Date().toISOString();
  const stamp = manifest.finished.replace(/[:.]/g, "-");
  const manifestKey = `${PREFIX}_manifests/${stamp}.json`;
  const manifestBody = Buffer.from(JSON.stringify(manifest, null, 2));
  if (!DRY) {
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: manifestKey,
        Body: manifestBody,
        ContentType: "application/json",
        ServerSideEncryption: "AES256",
      }),
    );
    // also write latest pointer (overwrite current; prior versions retained via versioning)
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: `${PREFIX}_manifests/latest.json`,
        Body: manifestBody,
        ContentType: "application/json",
        ServerSideEncryption: "AES256",
      }),
    );
  }

  const summary = {
    started: manifest.started,
    finished: manifest.finished,
    buckets: manifest.buckets.length,
    objectsListed: manifest.buckets.reduce((n, b) => n + b.objectCount, 0),
    objectsBackedUp: manifest.objectsBackedUp,
    objectsSkippedUnchanged: manifest.objectsSkippedUnchanged,
    tombstones: manifest.tombstones,
    errorCount: manifest.errors.length,
    manifestKey: DRY ? null : manifestKey,
  };
  console.log(JSON.stringify(summary));
  if (manifest.errors.length) {
    console.error(JSON.stringify({ errors: manifest.errors.map((e) => ({ stage: e.stage, bucket: e.bucket, path: e.path })) }));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(JSON.stringify({ fatal: String(e.message || e) }));
  process.exit(1);
});
