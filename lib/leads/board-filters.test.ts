import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  boardFiltersAreActive,
  buildBoardEventTypeCounts,
  filterAndSortLeadsForBoard,
} from "@/lib/leads/board-filters";
import type { Lead } from "@/lib/leads/types";

function lead(partial: Partial<Lead> & Pick<Lead, "id" | "firstName" | "salesStage">): Lead {
  return {
    venueId: "v1",
    status: partial.salesStage,
    pipelineStageId: null,
    source: null,
    lastName: "Test",
    email: `${partial.id}@example.com`,
    phone: null,
    preferredCommunicationChannels: [],
    partnerFirstName: null,
    partnerLastName: null,
    partnerEmail: null,
    eventType: null,
    eventDate: null,
    endDate: null,
    guestCount: null,
    estimatedBudget: null,
    inquiryMessage: null,
    inquiryDate: "2026-01-15",
    nextActionText: null,
    nextActionDue: null,
    followUpDate: null,
    lastContactedAt: null,
    tourDate: null,
    tourTime: null,
    tourCompleted: false,
    tourNotes: null,
    commitmentScore: 0,
    responsivenessScore: 0,
    interestScore: 0,
    scoresUpdatedAt: null,
    sourceData: null,
    relationshipId: `rel-${partial.id}`,
    intakeConfidence: null,
    lostReason: null,
    lostReasonDetail: null,
    lostAt: null,
    firstBookedAt: null,
    venueSeenAt: "2026-01-16T00:00:00.000Z",
    assignedStaffId: null,
    mergedIntoLeadId: null,
    mergedAt: null,
    createdAt: "2026-01-15T12:00:00.000Z",
    updatedAt: "2026-01-15T12:00:00.000Z",
    ...partial,
  };
}

const inventory = [
  lead({
    id: "older",
    firstName: "Ada",
    lastName: "Nguyen",
    salesStage: "new_inquiry",
    email: "ada@example.com",
    eventType: "wedding",
    inquiryDate: "2026-01-01",
    createdAt: "2026-01-01T12:00:00.000Z",
  }),
  lead({
    id: "newer",
    firstName: "Bea",
    lastName: "Cole",
    salesStage: "tour_scheduled",
    email: "bea@example.com",
    eventType: "corporate",
    inquiryDate: "2026-03-01",
    createdAt: "2026-03-01T12:00:00.000Z",
    partnerFirstName: "Chris",
  }),
  lead({
    id: "booked",
    firstName: "Cara",
    lastName: "Diaz",
    salesStage: "booked",
    email: "cara@example.com",
    eventType: "wedding",
    inquiryDate: "2026-02-01",
    createdAt: "2026-02-01T12:00:00.000Z",
  }),
];

describe("board filters", () => {
  it("defaults to newest inquiry first and keeps booked leads on the board", () => {
    const ids = filterAndSortLeadsForBoard(inventory, {
      q: "",
      eventType: "all",
      sort: "newest",
    }).map((row) => row.id);
    assert.deepEqual(ids, ["newer", "booked", "older"]);
  });

  it("sorts oldest inquiry first inside the same board population", () => {
    const ids = filterAndSortLeadsForBoard(inventory, {
      q: "",
      eventType: "all",
      sort: "oldest",
    }).map((row) => row.id);
    assert.deepEqual(ids, ["older", "booked", "newer"]);
  });

  it("searches name, email, partner name, and event type", () => {
    assert.deepEqual(
      filterAndSortLeadsForBoard(inventory, { q: "nguyen", eventType: "all", sort: "newest" }).map((row) => row.id),
      ["older"],
    );
    assert.deepEqual(
      filterAndSortLeadsForBoard(inventory, { q: "bea@example.com", eventType: "all", sort: "newest" }).map((row) => row.id),
      ["newer"],
    );
    assert.deepEqual(
      filterAndSortLeadsForBoard(inventory, { q: "chris", eventType: "all", sort: "newest" }).map((row) => row.id),
      ["newer"],
    );
    assert.deepEqual(
      filterAndSortLeadsForBoard(inventory, { q: "corporate", eventType: "all", sort: "newest" }).map((row) => row.id),
      ["newer"],
    );
  });

  it("filters by event type and counts every board lead of that type", () => {
    assert.deepEqual(buildBoardEventTypeCounts(inventory), [
      ["wedding", 2],
      ["corporate", 1],
    ]);
    assert.deepEqual(
      filterAndSortLeadsForBoard(inventory, { q: "", eventType: "wedding", sort: "newest" }).map((row) => row.id),
      ["booked", "older"],
    );
  });

  it("treats search, event type, and a non-default sort as active filters", () => {
    assert.equal(boardFiltersAreActive({ q: "", eventType: "all", sort: "newest" }), false);
    assert.equal(boardFiltersAreActive({ q: "ada", eventType: "all", sort: "newest" }), true);
    assert.equal(boardFiltersAreActive({ q: "", eventType: "wedding", sort: "newest" }), true);
    assert.equal(boardFiltersAreActive({ q: "", eventType: "all", sort: "oldest" }), true);
  });

  it("wires the board to the shared filter helper and keeps list stage chips off the board", () => {
    const board = readFileSync(resolve("components/leads/pipeline-board.tsx"), "utf8");
    assert.match(board, /filterAndSortLeadsForBoard/);
    assert.match(board, /Clear filters/);
    assert.match(board, /Search by name, email, event type/);
    assert.doesNotMatch(board, />Stage:</);
  });
});
