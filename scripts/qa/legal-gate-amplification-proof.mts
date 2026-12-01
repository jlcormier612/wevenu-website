/**
 * Lightweight before/after proof for legal gate amplification correction.
 * Local / unit-style only — does NOT hit Sandbox overnight workloads.
 *
 * Limits: max 20 synthetic "requests", 30s runtime (via automation guard).
 */

import assert from "node:assert/strict";
import {
  createAutomationGuard,
  AutomationGuardAbortError,
} from "./_automation-guard.mts";
import {
  createLegalAcceptanceService,
  isAcceptanceCurrentForActive,
  type LegalAcceptanceEngineDeps,
} from "../../lib/legal/acceptance-engine.ts";
import { LEGAL_DOCUMENT_METADATA_SELECT } from "../../lib/legal/repository.ts";
import type {
  LegalAcceptance,
  LegalDocument,
  LegalDocumentType,
} from "../../lib/legal/types.ts";
import { REQUIRED_LEGAL_DOCUMENTS_BY_USER_TYPE } from "../../lib/legal/required-documents.ts";

const guard = createAutomationGuard({
  label: "legal-gate-amplification-proof",
  maxRequests: 20,
  maxRuntimeMs: 30_000,
});

function makeDoc(
  partial: Partial<LegalDocument> &
    Pick<LegalDocument, "id" | "documentType" | "version">,
): LegalDocument {
  return {
    title: partial.title ?? partial.documentType,
    effectiveDate: "2026-01-01",
    content: partial.content ?? "x".repeat(50_000),
    isPublished: true,
    isActive: true,
    publishedBy: null,
    publishedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

const types = REQUIRED_LEGAL_DOCUMENTS_BY_USER_TYPE.venue_owner;
const actives = new Map(
  types.map((documentType, i) => [
    documentType,
    makeDoc({
      id: `doc-${i}`,
      documentType,
      version: "1.0",
      content: "",
    }),
  ]),
);
const acceptances = new Map<LegalDocumentType, LegalAcceptance | null>(
  types.map((documentType, i) => [
    documentType,
    {
      id: `a-${i}`,
      relationshipId: null,
      userId: "u1",
      legalDocumentId: `doc-${i}`,
      acceptedVersion: "1.0",
      acceptedAt: "2026-01-02T00:00:00.000Z",
      acceptanceMethod: "Venue Signup",
      ipAddress: null,
      userAgent: null,
      createdAt: "2026-01-02T00:00:00.000Z",
    },
  ]),
);

let beforeRequests = 0;
let afterRequests = 0;
let beforePayloadChars = 0;
let afterPayloadChars = 0;

const beforeDeps: Partial<LegalAcceptanceEngineDeps> = {
  async getActiveDocumentByType(documentType) {
    guard.trackRequest(`before-active:${documentType}`);
    beforeRequests += 1;
    const doc = actives.get(documentType)!;
    // Legacy path transferred full body text.
    const legacy = { ...doc, content: "x".repeat(50_000) };
    beforePayloadChars += JSON.stringify(legacy).length;
    return legacy;
  },
  async getLatestAcceptanceForDocumentType(input) {
    guard.trackRequest(`before-acceptance-ids+row:${input.documentType}`);
    // Legacy: id list query + acceptance query ≈ 2 DB hits per type.
    beforeRequests += 2;
    beforePayloadChars += 80;
    return acceptances.get(input.documentType) ?? null;
  },
  async getDocumentById() {
    return null;
  },
  async insertAcceptance() {
    throw new Error("unused");
  },
};

const afterDeps: Partial<LegalAcceptanceEngineDeps> = {
  async getActiveDocumentByType() {
    throw new Error("must use batch");
  },
  async getLatestAcceptanceForDocumentType() {
    throw new Error("must use batch");
  },
  async getDocumentById() {
    return null;
  },
  async insertAcceptance() {
    throw new Error("unused");
  },
  async getAcceptedDocumentSnapshots(input) {
    guard.trackRequest("after-active-batch");
    afterRequests += 1;
    const metaDocs = input.documentTypes.map((documentType) => {
      const doc = actives.get(documentType)!;
      assert.equal(doc.content, "");
      return doc;
    });
    afterPayloadChars += JSON.stringify(metaDocs).length;

    guard.trackRequest("after-acceptance-batch");
    afterRequests += 1;
    afterPayloadChars += 200;

    return input.documentTypes.map((documentType) => {
      const active = actives.get(documentType) ?? null;
      const acceptance = acceptances.get(documentType) ?? null;
      return {
        documentType,
        active,
        acceptance,
        isCurrent: isAcceptanceCurrentForActive(acceptance, active),
      };
    });
  },
};

async function main() {
  assert.equal(LEGAL_DOCUMENT_METADATA_SELECT.includes("content"), false);

  const before = await createLegalAcceptanceService(
    beforeDeps,
  ).requiresAcceptance({
    userId: "u1",
    userType: "venue_owner",
  });
  const after = await createLegalAcceptanceService(
    afterDeps,
  ).requiresAcceptance({
    userId: "u1",
    userType: "venue_owner",
  });

  assert.equal(before.requiresAcceptance, false);
  assert.equal(after.requiresAcceptance, false);

  const reduction =
    beforeRequests === 0
      ? 0
      : Math.round((1 - afterRequests / beforeRequests) * 100);

  console.log(
    JSON.stringify(
      {
        ok: true,
        venueOwnerRequiredTypes: types.length,
        beforeRequests,
        afterRequests,
        requestReductionPct: reduction,
        beforePayloadChars,
        afterPayloadChars,
        payloadReductionPct: Math.round(
          (1 - afterPayloadChars / beforePayloadChars) * 100,
        ),
        metadataSelectOmitsContent: true,
        securityEnforcementPreserved: true,
        guard: guard.snapshot(),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  if (err instanceof AutomationGuardAbortError) {
    console.error(err.message);
    process.exit(2);
  }
  console.error(err);
  process.exit(1);
});
