import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { LEAD_BOOKED_STATUS_HOLD, importedLeadStatusHold, parseImportedLeadSalesStage, resolveImportedTourStageId } from "./lead-import";

const csvImport = readFileSync(resolve("app/(app)/settings/import/actions.ts"), "utf8");
const csvLeads = csvImport.slice(
  csvImport.indexOf("export async function importLeadsAction"),
  csvImport.indexOf("export async function importVendorsAction"),
);

describe("parseImportedLeadSalesStage", () => {
  it("maps follow-up language onto an assignable pipeline stage", () => {
    const parsed = parseImportedLeadSalesStage("In follow-up");
    assert.deepEqual(parsed, { kind: "stage", stage: "enrolled_in_sequence" });
  });

  it("refuses booked as a Lead status", () => {
    assert.deepEqual(parseImportedLeadSalesStage("booked"), { kind: "booked" });
    assert.match(LEAD_BOOKED_STATUS_HOLD, /Import them in Clients/i);
  });

  it("does not invent a stage from unknown text", () => {
    assert.deepEqual(parseImportedLeadSalesStage("warm"), { kind: "unknown", raw: "warm" });
    assert.match(importedLeadStatusHold("warm") ?? "", /not a lead stage/);
    assert.match(importedLeadStatusHold("warm") ?? "", /Tour Completed/);
    assert.match(importedLeadStatusHold("warm") ?? "", /import this row again/);
    assert.equal(importedLeadStatusHold("booked"), LEAD_BOOKED_STATUS_HOLD);
    assert.equal(importedLeadStatusHold("New Inquiry"), null);
    assert.equal(importedLeadStatusHold("Tour Scheduled"), null);
    assert.deepEqual(parseImportedLeadSalesStage("Tour Completed"), { kind: "tour", phase: "completed" });
  });
});

describe("imported tour stage placement", () => {
  it("puts Tour Completed on the completed tour column when the venue has one", () => {
    const stageId = resolveImportedTourStageId("Tour Completed", "completed", [
      { id: "scheduled", name: "Tour Scheduled", canonicalStage: "tour", sortOrder: 3 },
      { id: "completed", name: "Tour Completed", canonicalStage: "tour", sortOrder: 4 },
    ]);
    assert.equal(stageId, "completed");
  });
});

describe("imported Tour Completed sales stage", () => {
  it("writes tour_completed and still does not invent a tour date", () => {
    const service = readFileSync(resolve("lib/leads/service.ts"), "utf8");
    const actions = readFileSync(resolve("app/(app)/settings/import/actions.ts"), "utf8");
    assert.match(service, /parsed\.phase === "completed" \? "tour_completed" : "tour_scheduled"/);
    assert.match(actions, /IMPORTED_TOUR_STAGE_NOTICE/);
    assert.match(
      readFileSync(resolve("lib/import/lead-import.ts"), "utf8"),
      /No tour date was included/,
    );
  });
});

describe("lead import status holds", () => {
  it("holds unknown and booked lead statuses before the row is saved", () => {
    assert.match(csvLeads, /importedLeadStatusHold/);
  });
});

describe("self-service Lead import extra inquiries", () => {
  it("holds same-person rows for a venue decision instead of auto-creating or auto-skipping", () => {
    assert.match(csvLeads, /classifyVenueControlledMatch/);
    assert.match(csvLeads, /resolveImportMatchAction/);
    assert.match(csvLeads, /Held for your decision|venueMatchSkipMessage/);
    assert.doesNotMatch(csvLeads, /leadInquiryRetryKey/);
    assert.doesNotMatch(csvLeads, /merge_leads_v1|confirmMergeLeads/);
  });
});
