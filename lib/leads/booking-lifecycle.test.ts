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
const bookedDialog = readFileSync(resolve(root, "components/leads/pipeline-booked-confirm-dialog.tsx"), "utf8");
const undoSql = readFileSync(resolve(root, "supabase/migrations/20270506010000_undo_accidental_booking.sql"), "utf8");
const undoDialog = readFileSync(resolve(root, "components/leads/accidental-booking-undo-dialog.tsx"), "utf8");

describe("Sales → Booking lifecycle product rules", () => {
  it("keeps new_inquiry only as a last-resort return stage constant", () => {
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
    assert.match(service, /Use Undo accidental booking to leave Booked/);
    assert.match(service, /stage !== "lost"/);
  });

  it("undoAccidentalBooking unbooks through the dedicated database step", () => {
    const fn = service.slice(service.indexOf("export async function undoAccidentalBooking"));
    assert.match(fn, /undo_accidental_booking/);
    assert.match(fn, /ownerKind: "lead"/);
    assert.doesNotMatch(fn, /Cancel the event to leave Booked/);
    assert.doesNotMatch(fn, /SALES_PIPELINE_RETURN_STAGE/);
    assert.match(undoSql, /set status = 'draft'/);
    assert.match(undoSql, /booked_at = null/);
    assert.match(undoSql, /pre_booking_sales_stage/);
    assert.match(undoSql, /Choose the sales stage this lead should return to/);
    assert.match(undoSql, /Does not cancel the relationship and does not send a message/);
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
    assert.doesNotMatch(
      detail.slice(detail.indexOf("function requestBookThisLead"), detail.indexOf("async function runStartBookingFile")),
      /startBookingFileAction/,
    );
  });

  it("Mark as Booked warns that booking reserves the date and leaves the sales pipeline", () => {
    assert.match(bookedDialog, /This is the real booking\. It reserves the date and takes this couple off the sales pipeline/);
    assert.doesNotMatch(bookedDialog, /cannot be undone/i);
  });

  it("undo dialog does not claim the date is always released when a hold can return", () => {
    assert.doesNotMatch(undoDialog, /the date will no longer be reserved/);
    assert.match(undoDialog, /This booking will no longer reserve the date/);
    assert.match(undoDialog, /If they already had a hold that has not expired, that hold will protect the date again/);
    assert.match(undoSql, /Restore holds this booking converted/);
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
    assert.match(actions, /undoAccidentalBookingAction/);
    assert.match(detail, /data-testid="undo-accidental-booking-action"/);
    assert.match(detail, /Undo accidental booking/);
    assert.match(detail, /leadDateCurrentlyBooked\(lead\)/);
    assert.match(detail, /booked: dateCurrentlyBooked/);
    assert.doesNotMatch(detail, /booked: Boolean\(lead\.linkedEventId\)/);
    assert.doesNotMatch(detail, /Move back to Sales Pipeline/);
    assert.match(detail, /window\.location\.assign\(`\/clients\/\$\{result\.clientId\}\/booked/);
  });

  it("pipeline board confirms Mark as Booked before the canonical transition", () => {
    const confirm = actions.slice(actions.indexOf("export async function confirmPipelineBookedMoveAction"));
    assert.doesNotMatch(confirm.slice(0, confirm.indexOf("export async function undoAccidentalBookingAction")), /redirect\(/);
    assert.match(board, /confirmPipelineBookedMoveAction/);
    assert.match(board, /window\.location\.assign/);
    assert.match(board, /finally/);
    assert.match(board, /PipelineBookedConfirmDialog/);
    assert.match(board, /newlyBooked/);
    assert.doesNotMatch(board, /from: "booked"/);
    assert.match(board, /dataTransfer\.setData\("text\/plain"/);
    assert.match(board, /draggingLeadIdRef/);
    assert.match(board, /isBookedColumn\(targetMeta\)/);
    assert.match(board, /Open this lead and use Undo accidental booking/);
  });
});
