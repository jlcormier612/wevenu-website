import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Contract } from "@/lib/contracts/types";
import {
  CONTRACT_LIST_FILTERS,
  DEFAULT_CONTRACT_LIST_FILTER,
  contractMatchesListFilter,
  contractMatchesWorkflowSearch,
  contractSigningFilterKey,
  countVenueActionRequiredContracts,
  isVenueActionRequiredContract,
  parseContractListFilter,
  rollupContractsToCurrentAgreements,
} from "@/lib/contracts/list-filters";

const TODAY = "2026-12-15";

function contract(overrides: Partial<Contract> = {}): Contract {
  return {
    id: "c1",
    venueId: "v1",
    clientId: "cl1",
    eventId: null,
    templateId: null,
    title: "Venue Rental Agreement",
    status: "draft",
    content: "",
    notes: null,
    sentAt: null,
    signedAt: null,
    expiresAt: null,
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    amendsContractId: null,
    clientName: "Jane Smith",
    eventDate: null,
    venueSigned: false,
    requiredClientTotal: 1,
    requiredClientSigned: 0,
    ...overrides,
  } as Contract;
}

describe("contract list filters — venue action required", () => {
  it("All is first; Action Required is second; a fresh load selects All", () => {
    assert.deepEqual(
      CONTRACT_LIST_FILTERS.map((f) => f.value),
      [
        "all",
        "action_required",
        "draft",
        "sent_to_client",
        "awaiting_venue_signature",
        "fully_signed",
        "cancelled",
        "expired",
        "past",
      ],
    );
    assert.equal(CONTRACT_LIST_FILTERS[0]?.label, "All");
    assert.equal(CONTRACT_LIST_FILTERS[1]?.label, "Action Required");
    assert.equal(DEFAULT_CONTRACT_LIST_FILTER, "all");
    assert.equal(parseContractListFilter(undefined), "all");
    assert.equal(parseContractListFilter(""), "all");
  });

  it("preserves an explicit URL filter and falls back to All", () => {
    assert.equal(parseContractListFilter("action_required"), "action_required");
    assert.equal(parseContractListFilter("draft"), "draft");
    assert.equal(parseContractListFilter("fully_signed"), "fully_signed");
    assert.equal(parseContractListFilter("nope"), "all");
    assert.equal(parseContractListFilter("sent_to_client"), "sent_to_client");
  });

  it("All includes every status, and search still narrows that set", () => {
    const rows = [
      contract({ id: "d", status: "draft", title: "Draft Rental", clientName: "Ada" }),
      contract({
        id: "stc",
        status: "sent",
        title: "Sent Rental",
        clientName: "Bea",
        requiredClientSigned: 0,
      }),
      contract({ id: "fe", status: "signed", title: "Signed Rental", clientName: "Ada", venueSigned: true, requiredClientSigned: 1 }),
      contract({ id: "x", status: "cancelled", title: "Cancelled Rental", clientName: "Cy" }),
      contract({ id: "e", status: "expired", title: "Expired Rental", clientName: "Ada" }),
    ];
    assert.equal(rows.filter((row) => contractMatchesListFilter(row, "all", TODAY)).length, rows.length);
    const searched = rows.filter(
      (row) =>
        contractMatchesListFilter(row, "all", TODAY) &&
        contractMatchesWorkflowSearch({ ...row, listFamilyTitles: [] }, "Ada"),
    );
    assert.deepEqual(searched.map((row) => row.id), ["d", "fe", "e"]);
    assert.equal(
      rows.filter(
        (row) =>
          contractMatchesListFilter(row, "cancelled", TODAY) &&
          contractMatchesWorkflowSearch({ ...row, listFamilyTitles: [] }, "Ada"),
      ).length,
      0,
    );
  });

  it("counts only Draft and Awaiting Venue Signature", () => {
    const rows = [
      contract({ id: "d", status: "draft" }),
      contract({
        id: "avs",
        status: "sent",
        venueSigned: false,
        requiredClientTotal: 1,
        requiredClientSigned: 1,
      }),
      contract({
        id: "stc",
        status: "sent",
        venueSigned: false,
        requiredClientTotal: 1,
        requiredClientSigned: 0,
      }),
      contract({ id: "fe", status: "signed", venueSigned: true, requiredClientSigned: 1 }),
    ];
    assert.equal(isVenueActionRequiredContract(rows[0]), true);
    assert.equal(isVenueActionRequiredContract(rows[1]), true);
    assert.equal(isVenueActionRequiredContract(rows[2]), false);
    assert.equal(isVenueActionRequiredContract(rows[3]), false);
    assert.equal(countVenueActionRequiredContracts(rows, TODAY), 2);
    assert.equal(contractSigningFilterKey(rows[2]), "sent_to_client");
    assert.ok(contractMatchesListFilter(rows[0], "action_required", TODAY));
    assert.ok(!contractMatchesListFilter(rows[2], "action_required", TODAY));
    assert.ok(contractMatchesListFilter(rows[2], "sent_to_client", TODAY));
    assert.ok(contractMatchesListFilter(rows[2], "all", TODAY));
  });

  it("All is current/upcoming only; Past is its own historical bucket", () => {
    assert.equal(CONTRACT_LIST_FILTERS.at(-1)?.value, "past");
    const current = contract({ id: "cur", eventDate: "2027-06-01", status: "signed", venueSigned: true, requiredClientSigned: 1 });
    const past = contract({ id: "past", eventDate: "2026-05-01", status: "signed", venueSigned: true, requiredClientSigned: 1 });
    assert.equal(contractMatchesListFilter(current, "all", TODAY), true);
    assert.equal(contractMatchesListFilter(past, "all", TODAY), false);
    assert.equal(contractMatchesListFilter(past, "past", TODAY), true);
    assert.equal(contractMatchesListFilter(current, "past", TODAY), false);
    assert.equal(contractMatchesListFilter(past, "fully_signed", TODAY), false);
  });

  it("keeps Expired distinct from Cancelled", () => {
    const expired = contract({ id: "e", status: "expired" });
    assert.equal(contractSigningFilterKey(expired), "expired");
    assert.ok(contractMatchesListFilter(expired, "expired", TODAY));
    assert.ok(!contractMatchesListFilter(expired, "cancelled", TODAY));
    assert.ok(!isVenueActionRequiredContract(expired));
  });
});

describe("contracts page operational job", () => {
  it("states the Action Required job and keeps search", () => {
    const page = readFileSync(resolve("app/(app)/contracts/page.tsx"), "utf8");
    assert.match(page, /Which contracts need something from me\?/);
    assert.match(page, /getContractsForWorkflowList/);
    const list = readFileSync(resolve("components/contracts/contract-list.tsx"), "utf8");
    assert.match(list, /Search contracts/);
    assert.match(list, /parseContractListFilter/);
    assert.match(list, /listFamilySize/);
    const attention = readFileSync(resolve("lib/navigation/attention-service.ts"), "utf8");
    assert.match(attention, /rollupContractsToCurrentAgreements/);
    assert.match(attention, /countActionRequiredContracts|countVenueActionRequiredContracts/);
    // Wave 1: draft/sent only — still not the full catalog helpers.
    assert.match(attention, /\.in\("status",\s*\["draft",\s*"sent"\]\)/);
    assert.doesNotMatch(attention, /\bgetContracts\s*\(/);
    assert.doesNotMatch(attention, /\bgetAllLineItems\b/);
    assert.doesNotMatch(attention, /\bgetSchedules\s*\(/);
  });
});

describe("contract list rollup — explicit amends_contract_id only", () => {
  it("keeps a standalone contract as one row", () => {
    const rows = rollupContractsToCurrentAgreements([
      contract({ id: "alone", title: "Standalone", status: "draft" }),
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "alone");
    assert.equal(rows[0].listFamilySize, 1);
    assert.equal(rows[0].listVersionNumber, 1);
  });

  it("shows only the current tip of an amends chain", () => {
    const v1 = contract({
      id: "a",
      title: "Venue Rental Agreement",
      status: "signed",
      createdAt: "2026-09-01T00:00:00.000Z",
      venueSigned: true,
      requiredClientSigned: 1,
    });
    const v2 = contract({
      id: "b",
      title: "Venue Rental Agreement",
      status: "draft",
      amendsContractId: "a",
      createdAt: "2026-09-10T00:00:00.000Z",
    });
    const rows = rollupContractsToCurrentAgreements([v1, v2]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "b");
    assert.equal(rows[0].listVersionNumber, 2);
    assert.equal(rows[0].listFamilySize, 2);
    assert.ok(contractMatchesListFilter(rows[0], "action_required", TODAY));
    assert.ok(!contractMatchesListFilter(rows[0], "fully_signed", TODAY));
    assert.equal(countVenueActionRequiredContracts(rows, TODAY), 1);
  });

  it("does not infer a family from the same client, title, or event", () => {
    const rebecca = [
      "8df17edd-f960-44d4-9bc5-c2c1c348df46",
      "5a5f8117-4616-4935-82c7-ce58b75f721b",
      "0ef3f64d-540e-41e5-a936-602d2d87610f",
      "9884ea27-b99d-44bb-aeb7-599f99bd5d4a",
    ].map((id, i) =>
      contract({
        id,
        title: "Venue Rental Agreement",
        clientId: "rebecca",
        clientName: "Rebecca Sunshine",
        eventId: "same-event",
        status: "signed",
        createdAt: `2026-09-0${i + 1}T00:00:00.000Z`,
        amendsContractId: null,
        venueSigned: true,
        requiredClientSigned: 1,
      }),
    );
    const rows = rollupContractsToCurrentAgreements(rebecca);
    assert.equal(rows.length, 4);
    assert.deepEqual(new Set(rows.map((r) => r.id)), new Set(rebecca.map((r) => r.id)));
    assert.ok(rows.every((r) => r.listFamilySize === 1));
  });

  it("does not double-count a family in the venue-action badge", () => {
    const historicalDraft = contract({
      id: "old",
      status: "draft",
      createdAt: "2026-08-01T00:00:00.000Z",
    });
    const currentDraft = contract({
      id: "new",
      status: "draft",
      amendsContractId: "old",
      createdAt: "2026-09-01T00:00:00.000Z",
    });
    assert.equal(countVenueActionRequiredContracts([historicalDraft, currentDraft], TODAY), 2);
    assert.equal(
      countVenueActionRequiredContracts(
        rollupContractsToCurrentAgreements([historicalDraft, currentDraft]),
        TODAY,
      ),
      1,
    );
  });

  it("uses the latest descendant of a three-version chain as the list row", () => {
    const rows = rollupContractsToCurrentAgreements([
      contract({ id: "a", status: "signed", createdAt: "2026-01-01T00:00:00.000Z", venueSigned: true, requiredClientSigned: 1 }),
      contract({ id: "b", status: "signed", amendsContractId: "a", createdAt: "2026-02-01T00:00:00.000Z", venueSigned: true, requiredClientSigned: 1 }),
      contract({ id: "c", status: "draft", amendsContractId: "b", createdAt: "2026-03-01T00:00:00.000Z" }),
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "c");
    assert.equal(rows[0].listVersionNumber, 3);
    assert.equal(rows[0].listFamilySize, 3);
  });

  it("keeps a dangling amends pointer as its own current row", () => {
    const rows = rollupContractsToCurrentAgreements([
      contract({ id: "orphan", amendsContractId: "missing-parent", status: "draft" }),
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "orphan");
    assert.equal(rows[0].listFamilySize, 1);
  });

  it("does not hide cyclic lineage", () => {
    const rows = rollupContractsToCurrentAgreements([
      contract({ id: "loop-a", amendsContractId: "loop-b", status: "draft", createdAt: "2026-01-01T00:00:00.000Z" }),
      contract({ id: "loop-b", amendsContractId: "loop-a", status: "sent", createdAt: "2026-01-02T00:00:00.000Z" }),
    ]);
    assert.equal(rows.length, 2);
    assert.deepEqual(new Set(rows.map((r) => r.id)), new Set(["loop-a", "loop-b"]));
  });

  it("search finds the current agreement by a historical family title", () => {
    const rows = rollupContractsToCurrentAgreements([
      contract({ id: "a", title: "Original Rental", status: "signed", createdAt: "2026-01-01T00:00:00.000Z" }),
      contract({ id: "b", title: "Revised Rental", status: "draft", amendsContractId: "a", createdAt: "2026-02-01T00:00:00.000Z" }),
    ]);
    assert.equal(rows.length, 1);
    assert.ok(contractMatchesWorkflowSearch(rows[0], "Original Rental"));
    assert.ok(contractMatchesWorkflowSearch(rows[0], "Revised Rental"));
    assert.ok(!contractMatchesWorkflowSearch(rows[0], "Rebecca"));
  });

  it("does not count a superseded fully executed parent as action required", () => {
    const parent = contract({
      id: "signed-parent",
      status: "signed",
      venueSigned: true,
      requiredClientSigned: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const child = contract({
      id: "draft-child",
      status: "draft",
      amendsContractId: "signed-parent",
      createdAt: "2026-02-01T00:00:00.000Z",
    });
    const rows = rollupContractsToCurrentAgreements([parent, child]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "draft-child");
    assert.equal(countVenueActionRequiredContracts(rows, TODAY), 1);
    assert.ok(!contractMatchesListFilter(rows[0], "fully_signed", TODAY));
  });
});

describe("contract list deep links remain instance-level", () => {
  it("detail page still loads a contract by id, including historical versions", () => {
    const page = readFileSync(resolve("app/(app)/contracts/[id]/page.tsx"), "utf8");
    assert.match(page, /getContractDetail\(id\)/);
    assert.match(page, /getContractVersionFamily\(id\)/);
    const svc = readFileSync(resolve("lib/contracts/service.ts"), "utf8");
    assert.match(svc, /export async function getContractDetail/);
    assert.match(svc, /repo.getContract\(/);
    const getContractsFn = svc.slice(
      svc.indexOf("export async function getContracts()"),
      svc.indexOf("export async function getContractsForWorkflowList"),
    );
    assert.doesNotMatch(getContractsFn, /rollupContractsToCurrentAgreements/);
    assert.match(svc, /export async function getContractsForWorkflowList/);
  });
});
