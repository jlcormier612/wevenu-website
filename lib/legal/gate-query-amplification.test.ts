/**
 * Regression: legal/bootstrap gate paths must not pull full document bodies
 * and must batch active + acceptance lookups (request + payload amplification).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createLegalAcceptanceService,
  isAcceptanceCurrentForActive,
  type LegalAcceptanceEngineDeps,
} from "./acceptance-engine";
import {
  LEGAL_DOCUMENT_METADATA_SELECT,
  mapLegalDocument,
} from "./repository";
import type { LegalAcceptance, LegalDocument, LegalDocumentType } from "./types";

function makeDoc(
  partial: Partial<LegalDocument> &
    Pick<LegalDocument, "id" | "documentType" | "version">,
): LegalDocument {
  return {
    title: partial.title ?? partial.documentType,
    effectiveDate: partial.effectiveDate ?? "2026-01-01",
    content: partial.content ?? "LARGE BODY TEXT THAT MUST NOT LOAD ON GATE",
    isPublished: partial.isPublished ?? true,
    isActive: partial.isActive ?? true,
    publishedBy: partial.publishedBy ?? null,
    publishedAt: partial.publishedAt ?? null,
    createdAt: partial.createdAt ?? "2026-01-01T00:00:00.000Z",
    updatedAt: partial.updatedAt ?? "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

describe("legal gate query amplification", () => {
  it("metadata select omits content column", () => {
    assert.equal(LEGAL_DOCUMENT_METADATA_SELECT.includes("content"), false);
    assert.ok(LEGAL_DOCUMENT_METADATA_SELECT.includes("version"));
    assert.ok(LEGAL_DOCUMENT_METADATA_SELECT.includes("document_type"));
  });

  it("mapLegalDocument tolerates missing content for metadata rows", () => {
    const mapped = mapLegalDocument({
      id: "d1",
      document_type: "terms_of_service",
      title: "TOS",
      version: "1.0",
      effective_date: "2026-01-01",
      is_published: true,
      is_active: true,
      published_by: null,
      published_at: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });
    assert.equal(mapped.content, "");
    assert.equal(mapped.version, "1.0");
  });

  it("batched gate path uses 2 lookups instead of 2N and preserves version enforcement", async () => {
    // Match REQUIRED_LEGAL_DOCUMENTS_BY_USER_TYPE.venue_owner
    const types: LegalDocumentType[] = [
      "terms_of_service",
      "privacy_policy",
      "cookie_policy",
      "acceptable_use_policy",
    ];
    const actives = new Map(
      types.map((documentType, i) => [
        documentType,
        makeDoc({
          id: `doc-${i}`,
          documentType,
          version: `v${i + 1}`,
          content: "",
        }),
      ]),
    );
    const acceptances = new Map<LegalDocumentType, LegalAcceptance | null>([
      [
        "terms_of_service",
        {
          id: "a0",
          relationshipId: null,
          userId: "u1",
          legalDocumentId: "doc-0",
          acceptedVersion: "v1",
          acceptedAt: "2026-01-02T00:00:00.000Z",
          acceptanceMethod: "Venue Signup",
          ipAddress: null,
          userAgent: null,
          createdAt: "2026-01-02T00:00:00.000Z",
        },
      ],
      [
        "privacy_policy",
        {
          id: "a1",
          relationshipId: null,
          userId: "u1",
          legalDocumentId: "doc-1",
          acceptedVersion: "stale",
          acceptedAt: "2026-01-02T00:00:00.000Z",
          acceptanceMethod: "Venue Signup",
          ipAddress: null,
          userAgent: null,
          createdAt: "2026-01-02T00:00:00.000Z",
        },
      ],
      ["cookie_policy", null],
      [
        "acceptable_use_policy",
        {
          id: "a3",
          relationshipId: null,
          userId: "u1",
          legalDocumentId: "doc-3",
          acceptedVersion: "v4",
          acceptedAt: "2026-01-02T00:00:00.000Z",
          acceptanceMethod: "Venue Signup",
          ipAddress: null,
          userAgent: null,
          createdAt: "2026-01-02T00:00:00.000Z",
        },
      ],
    ]);

    let activeBatchCalls = 0;
    let acceptanceBatchCalls = 0;
    let perTypeActiveCalls = 0;
    let perTypeAcceptanceCalls = 0;

    const beforeStyleDeps: Partial<LegalAcceptanceEngineDeps> = {
      async getActiveDocumentByType(documentType) {
        perTypeActiveCalls += 1;
        return actives.get(documentType) ?? null;
      },
      async getLatestAcceptanceForDocumentType(input) {
        perTypeAcceptanceCalls += 1;
        return acceptances.get(input.documentType) ?? null;
      },
      async getDocumentById() {
        return null;
      },
      async insertAcceptance() {
        throw new Error("not used");
      },
    };

    const afterStyleDeps: Partial<LegalAcceptanceEngineDeps> = {
      async getActiveDocumentByType() {
        throw new Error("per-type active must not run when batch is present");
      },
      async getLatestAcceptanceForDocumentType() {
        throw new Error(
          "per-type acceptance must not run when batch is present",
        );
      },
      async getDocumentById() {
        return null;
      },
      async insertAcceptance() {
        throw new Error("not used");
      },
      async getAcceptedDocumentSnapshots(input) {
        activeBatchCalls += 1;
        acceptanceBatchCalls += 1;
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

    const beforeSvc = createLegalAcceptanceService(beforeStyleDeps);
    const afterSvc = createLegalAcceptanceService(afterStyleDeps);

    const user = {
      userId: "u1",
      userType: "venue_owner" as const,
    };

    const before = await beforeSvc.requiresAcceptance(user);
    const after = await afterSvc.requiresAcceptance(user);

    assert.equal(perTypeActiveCalls, types.length);
    assert.equal(perTypeAcceptanceCalls, types.length);
    assert.equal(activeBatchCalls, 1);
    assert.equal(acceptanceBatchCalls, 1);

    // Before: 2N logical lookups. After: 2 batch lookups.
    const beforeLookups = perTypeActiveCalls + perTypeAcceptanceCalls;
    const afterLookups = activeBatchCalls + acceptanceBatchCalls;
    assert.equal(beforeLookups, 8);
    assert.equal(afterLookups, 2);
    assert.ok(afterLookups < beforeLookups);

    assert.deepEqual(
      before.outstanding.map((o) => o.documentType).sort(),
      after.outstanding.map((o) => o.documentType).sort(),
    );
    assert.equal(before.requiresAcceptance, true);
    assert.equal(after.requiresAcceptance, true);
    assert.deepEqual(
      after.outstanding.map((o) => o.documentType).sort(),
      ["cookie_policy", "privacy_policy"],
    );

    for (const snap of after.outstanding) {
      assert.equal(snap.active?.content ?? "", "");
    }
  });
});
