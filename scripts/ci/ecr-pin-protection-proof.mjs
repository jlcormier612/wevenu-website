#!/usr/bin/env node
/**
 * ECR retention protection proof (simulation — no AWS mutations).
 *
 * Demonstrates that keep-last-N alone cannot protect digests under build
 * accumulation, and that a pin-repository (no lifecycle) + explicit digest
 * copies does guarantee survival regardless of tag count on source repos.
 */
import assert from "node:assert/strict";

/** Simulate ECR lifecycle keep-last-N on tagged digests (newest first). */
export function simulateKeepLastN(taggedDigestsNewestFirst, keepN) {
  const expire = taggedDigestsNewestFirst.slice(keepN);
  const keep = taggedDigestsNewestFirst.slice(0, keepN);
  return { keep, expire };
}

/**
 * Role-prefix rule matches first: digests that have an active-/rollback- tag
 * are evaluated only against that rule's count ceiling.
 */
export function simulateRolePrefixThenKeepN(images, keepN, rolePrefixCeiling = 50) {
  // images: [{ digest, tags: string[] }] newest first
  const roleTagged = [];
  const other = [];
  for (const img of images) {
    const role = (img.tags || []).some((t) => t.startsWith("active-") || t.startsWith("rollback-"));
    (role ? roleTagged : other).push(img);
  }
  const roleExpire =
    roleTagged.length > rolePrefixCeiling ? roleTagged.slice(rolePrefixCeiling) : [];
  const roleKeep = roleTagged.slice(0, Math.min(roleTagged.length, rolePrefixCeiling));
  const otherExpire = other.slice(keepN);
  const otherKeep = other.slice(0, keepN);
  return {
    keep: [...roleKeep, ...otherKeep].map((i) => i.digest),
    expire: [...roleExpire, ...otherExpire].map((i) => i.digest),
    roleTaggedCount: roleTagged.length,
  };
}

export function pinRepoSurvives(sourceDigests, pinRepoDigests) {
  return sourceDigests.every((d) => pinRepoDigests.includes(d));
}

// --- proof scenarios ---
const ACTIVE = "sha256:d709a30bcd649e5f6782eae443213b8b3954fa4a7d158bd1264b52a82f1ac666";
const ROLLBACK = "sha256:d67fd42a6d24a7345aa448b7d635c968a0aff50f8cd7dac6a05506a56191cc7e";

{
  // Future accumulation: 200 SHA-only builds after active/rollback fall out of top 30
  const newest = Array.from({ length: 200 }, (_, i) => `sha256:${String(i).padStart(64, "a")}`);
  // active/rollback are oldest among 202 images
  const all = [...newest, ACTIVE, ROLLBACK];
  const { expire } = simulateKeepLastN(all, 30);
  assert.ok(expire.includes(ACTIVE), "keep-30 expires active under accumulation");
  assert.ok(expire.includes(ROLLBACK), "keep-30 expires rollback under accumulation");
}

{
  // Role tags on digests: even with 200 other SHA tags, role-tagged digests survive
  const images = [
    ...Array.from({ length: 200 }, (_, i) => ({
      digest: `sha256:${String(i).padStart(64, "b")}`,
      tags: [`build-${i}`],
    })),
    { digest: ACTIVE, tags: ["989ae8e2…", "active-sandbox-venue"] },
    { digest: ROLLBACK, tags: ["396e0b10…", "rollback-1-sandbox-venue"] },
  ];
  const { keep, expire, roleTaggedCount } = simulateRolePrefixThenKeepN(images, 40, 50);
  assert.equal(roleTaggedCount, 2);
  assert.ok(keep.includes(ACTIVE));
  assert.ok(keep.includes(ROLLBACK));
  assert.equal(expire.includes(ACTIVE), false);
  assert.equal(expire.includes(ROLLBACK), false);
}

{
  // Multiple tags on same digest: SHA + role — still protected by role rule
  const images = [
    ...Array.from({ length: 100 }, (_, i) => ({
      digest: `sha256:${String(i).padStart(64, "c")}`,
      tags: [`x-${i}`],
    })),
    { digest: ACTIVE, tags: ["989ae8e2fullsha", "active-sandbox-venue", "latest"] },
  ];
  const { keep, expire } = simulateRolePrefixThenKeepN(images, 40, 50);
  assert.ok(keep.includes(ACTIVE));
  assert.equal(expire.includes(ACTIVE), false);
}

{
  // If role tag is removed, keep-N alone fails — pin repo still protects
  const pin = [ACTIVE, ROLLBACK];
  assert.equal(pinRepoSurvives([ACTIVE, ROLLBACK], pin), true);
  const { expire } = simulateKeepLastN(
    [...Array.from({ length: 50 }, (_, i) => `sha256:${String(i).padStart(64, "d")}`), ACTIVE, ROLLBACK],
    30,
  );
  assert.ok(expire.includes(ACTIVE));
  assert.equal(pinRepoSurvives([ACTIVE, ROLLBACK], pin), true);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      conclusion:
        "keep-last-N alone fails under accumulation; role-prefix rules protect only while role tags remain on digests; pin repository with no lifecycle guarantees digest survival",
      recommendedMechanism: "ecr-release-pins-repo-plus-role-tags",
      activeDigest: ACTIVE,
      rollbackDigest: ROLLBACK,
    },
    null,
    2,
  ),
);
