import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

import {
  isManuallyAssignableSalesStage,
  SALES_PIPELINE_RETURN_STAGE,
  SALES_STAGE_META,
} from "@/lib/leads/sales-stages";

const root = resolve(process.cwd());
const service = readFileSync(resolve(root, "lib/leads/service.ts"), "utf8");
const detail = readFileSync(resolve(root, "components/leads/lead-detail.tsx"), "utf8");
const board = readFileSync(resolve(root, "components/leads/pipeline-board.tsx"), "utf8");
const actions = readFileSync(resolve(root, "app/(app)/leads/[id]/actions.ts"), "utf8");
const clientsSvc = readFileSync(resolve(root, "lib/clients/service.ts"), "utf8");

describe("Sales → Booking lifecycle product rules", () => {
  it("uses new_inquiry as the deliberate Sales Pipeline return destination", () => {
    assert.equal(SALES_PIPELINE_RETURN_STAGE, "new_inquiry");
  });

  it("Booked is not a free pipeline drag; confirmation is required", () => {
    assert.equal(isManuallyAssignableSalesStage("booked"), false);
    assert.equal(isManuallyAssignableSalesStage(SALES_PIPELINE_RETURN_STAGE), true);
    assert.match(service, /Move to Booked requires confirmation|allowBooked/);
  });

  it("pipeline booked means the canonical booking transition", () => {
    const booked = SALES_STAGE_META.find((s) => s.value === "booked");
    assert.ok(booked);
    assert.equal(booked!.label, "Booked");
    assert.match(booked!.description, /booking transition is complete/i);
  });

  it("server requires allowLeaveBooked to leave Booked for active pipeline stages", () => {
    assert.match(service, /allowLeaveBooked/);
    assert.match(service, /Use Move back to Sales Pipeline to leave Booked/);
    assert.match(service, /stage !== "lost"/);
  });

  it("moveLeadBackToSalesPipeline refuses a canonically booked client", () => {
    const fn = service.slice(service.indexOf("export async function moveLeadBackToSalesPipeline"));
    assert.match(fn, /SALES_PIPELINE_RETURN_STAGE/);
    assert.match(fn, /allowLeaveBooked:\s*true/);
    assert.match(fn, /booked_at/);
    assert.match(fn, /Cancel the event to leave Booked/);
  });

  it("returnLeadToBooked reuses bookClient", () => {
    const fn = service.slice(service.indexOf("export async function returnLeadToBooked"));
    assert.match(fn, /bookClient/);
    assert.match(fn, /source: "manual"/);
    assert.match(fn, /no client linked/i);
    assert.match(fn, /confirmedOccupancy: occupancy/);
    assert.match(fn, /Confirm the event date before booking this relationship/);
    assert.match(fn, /resolveBookedPipelineStageId/);
  });

  it("convertLeadToClient creates the workspace without pipeline Booked", () => {
    const convert = clientsSvc.slice(clientsSvc.indexOf("export async function convertLeadToClient"));
    assert.doesNotMatch(convert, /updateLeadSalesStage/);
    assert.match(convert, /existingClient/);
    assert.match(convert, /23505/);
    assert.match(convert, /markConvertedClientAsBookingFile/);
  });

  it("UI confirms Start booking file before mutation", () => {
    assert.match(detail, /Start booking file\?/);
    assert.match(detail, /It does not book them, and it does not reserve their date/);
    assert.match(detail, /setConfirmBookOpen\(true\)/);
    assert.match(detail, /confirmBookThisLead/);
    // Mutation runs only after confirm (and optional automation disclose), not on request.
    assert.doesNotMatch(
      detail.slice(detail.indexOf("function requestBookThisLead"), detail.indexOf("async function runStartBookingFile")),
      /startBookingFileAction/,
    );
  });

  it("UI exposes Mark as Booked through the same bookClient transition", () => {
    assert.match(detail, /Mark as Booked/);
    assert.match(detail, /PipelineBookedConfirmDialog/);
    assert.match(detail, /confirmMarkAsBooked\(occupancy/);
    assert.match(detail, /prefillBookingConfirmation/);
    assert.doesNotMatch(detail, /Return to Booked/);
    assert.doesNotMatch(detail, /Open booking file →/);
    assert.match(detail, /Continue booking/);
    assert.match(detail, /data-testid="continue-booking-setup-action"/);
    assert.match(detail, /View booking/);
    assert.match(detail, /data-testid="view-booking-workspace-action"/);
    assert.match(actions, /returnLeadToBookedAction/);
    assert.match(actions, /moveLeadBackToSalesPipelineAction/);
    assert.match(detail, /data-testid="move-back-to-sales-action"/);
    assert.match(detail, /setConfirmMoveBackOpen\(true\)/);
    assert.match(service, /customerMessages: "skip"/);
    assert.match(detail, /window\.location\.assign\(`\/clients\/\$\{result\.clientId\}\/booked/);
  });

  it("pipeline board confirms Mark as Booked before the canonical transition", () => {
    const confirm = actions.slice(actions.indexOf("export async function confirmPipelineBookedMoveAction"));
    assert.doesNotMatch(confirm.slice(0, confirm.indexOf("export async function moveLeadBackToSalesPipelineAction")), /redirect\(/);
    assert.match(board, /confirmPipelineBookedMoveAction/);
    assert.match(board, /window\.location\.assign/);
    assert.match(board, /finally/);
    assert.match(board, /PipelineBookedConfirmDialog/);
    assert.match(board, /newlyBooked/);
    assert.doesNotMatch(board, /from: "booked"/);
    assert.match(board, /dataTransfer\.setData\("text\/plain"/);
    assert.match(board, /draggingLeadIdRef/);
    assert.match(board, /isBookedColumn\(targetMeta\)/);
  });
});
