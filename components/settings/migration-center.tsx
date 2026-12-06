"use client";

/**
 * Migration Center — self-service V1 (docs/migration-cutover-architecture.md).
 *
 * Deliberately a simpler, separate flow from components/settings/
 * import-wizard.tsx rather than a rework of it — that wizard's one-shot,
 * synchronous, no-dedupe-review commit is exactly right for a venue adding
 * a handful of records today; this one is for "bring my whole business
 * over," where recognizing duplicates and reviewing them before anything
 * is created is the entire point. Both call the same canonical entity-
 * create functions underneath; neither is a second domain model.
 *
 * Migration is not a one-hour task — a venue may start it, leave, and come
 * back days later. Every session in history is independently resumable:
 * clicking one reads its actual current state (lib/migration/service.ts's
 * getOwnSessionResumeState) and renders exactly the next step, never a
 * blank slate and never a re-upload prompt.
 */
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import Papa from "papaparse";
import { AlertTriangle, CheckCircle2, Download, FileText, Loader2, Sparkles, Upload } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { removeStoragePaths, uploadFileToStorage } from "@/lib/storage/upload";
import {
  addMigrationRowsAction,
  attachMigrationSourceFileAction,
  commitMigrationSessionAction,
  commitReviewedActiveCommitmentAction,
  executeImportSessionCleanupAction,
  getMigrationSessionRecordsAction,
  getMigrationSessionResumeStateAction,
  getMigrationSessionSourceFilesAction,
  getMigrationVendorMatchLabelsAction,
  listMigrationSessionsAction,
  migrationArtifactUploadPathAction,
  previewImportSessionCleanupAction,
  proposeActiveCommitmentFromFileAction,
  proposeActiveCommitmentFromTextAction,
  proposeMigrationFieldMappingAction,
  retryMigrationRecordAction,
  reviewMigrationRecordAction,
  assignFinancialTargetAction,
  runMigrationDedupeAction,
  startMigrationSessionAction,
} from "@/app/(app)/settings/migration-actions";
import { ActiveCommitmentReview } from "@/components/settings/active-commitment-review";
import { FloorPlanMigrationImport } from "@/components/settings/floor-plan-migration-import";
import { venueFileHref } from "@/lib/documents/access";
import type { NormalizedActiveCommitment } from "@/lib/migration/active-commitment-model";
import { isHistoricalRecordEligibleError, isLiveAvailabilityConflictError, HISTORICAL_RECORD_ELIGIBLE, HISTORICAL_RECORD_LABEL } from "@/lib/migration/historical-record";
import {
  duplicateLikelyMatchLine,
  LEGACY_CONFLICT_BADGE_LABEL,
  needsReviewBadgeLabel,
} from "@/lib/migration/review-display";
import { formatPartialImportGuidance, formatSessionOutcomeSentence } from "@/lib/migration/session-accounting";
import {
  DEFAULT_SOURCE_SELECTION_LANE,
  IMPORT_HISTORY_COPY,
  MIGRATION_CENTER_INTRO,
  SOURCE_SELECTION_LANES,
  laneAllowsImport,
  laneFromSourceQuery,
  hasSourceSpecificAcceleration,
  sourceHistoryLabel,
  sourceKeyForLane,
  sourceSelectionGuidance,
  type SourceSelectionLane,
} from "@/lib/migration/source-selection";
import { autoMapHeaders } from "@/lib/migration/auto-map-headers";
import { recognizeSource } from "@/lib/migration/source-profiles";
import type {
  MigrationEntityType, MigrationRecord, MigrationSession, SessionResumeState, SessionSourceFile, SessionSummary, SourceKey, SourceProfile,
} from "@/lib/migration/types";
import type { CutoverPrerequisite } from "@/lib/setup-hub/bring-your-business";
import { BRING_YOUR_BUSINESS_ROUTES } from "@/lib/setup-hub/bring-your-business";

type CsvRow = Record<string, string>;

const ENTITY_LABEL: Record<MigrationEntityType, string> = {
  client: "Clients and their events",
  lead: "Leads (open inquiries)",
  vendor: "Vendors",
  event: "Standalone events",
  payment: "Payments (use Booked-event finances below)",
  document: "Documents (contracts & files on Events/Clients)",
  calendar_block: "Calendar blocks (incl. recurring)",
  date_hold: "Date holds",
  tour: "Tours / appointments",
  package: "Packages",
  key_date: "Key dates (historical — no longer importable)",
  active_commitment: "Booked-event finances (invoice, payments, signed agreement)",
  guest_list: "Guest list (client-owned — not importable via venue Migration Center)",
  event_vendor_assignment: "Event vendor assignments (photographer, caterer, …)",
  timeline_entry: "Timeline entries (near-event / finalized day-of)",
  floor_plan: "Floor plans (Space masters, event layouts, reference files)",
  planning_material: "Planning materials (tasks, timelines, questionnaires, selections)",
};

/** Short descriptions for import types that need extra clarity in the picker. */
const ENTITY_IMPORT_HINT: Partial<Record<MigrationEntityType, string>> = {
  client:
    "Import existing clients together with their associated events.",
  event:
    "Import event records without importing a client relationship as part of this import. Use the Clients import above when you want clients and their events together. Import booked-event invoices and signed agreements after the client and event exist.",
  active_commitment:
    "Import booked-event invoices and signed agreements after the client and event already exist.",
};
const COMMITTABLE_ENTITIES: MigrationEntityType[] = [
  "calendar_block", "date_hold", "client", "lead", "vendor", "package", "event", "tour",
  "document", "active_commitment", "event_vendor_assignment", "timeline_entry",
  "floor_plan", "planning_material",
];

const FIELD_KEYS_BY_ENTITY: Record<MigrationEntityType, { key: string; label: string; required: boolean }[]> = {
  client: [
    { key: "firstName", label: "First name", required: true },
    { key: "lastName", label: "Last name", required: true },
    { key: "name", label: "Full name (only if your file has ONE combined name column instead of separate first/last)", required: false },
    { key: "partnerFirstName", label: "Partner first name", required: false },
    { key: "partnerLastName", label: "Partner last name", required: false },
    { key: "email", label: "Email", required: false },
    { key: "phone", label: "Phone", required: false },
    { key: "eventDate", label: "Event date (YYYY-MM-DD)", required: false },
    { key: "endDate", label: "Event end date (YYYY-MM-DD)", required: false },
    { key: "eventType", label: "Event type", required: false },
    { key: "guestCount", label: "Guest count", required: false },
    { key: "startTime", label: "Start time (HH:MM)", required: false },
    { key: "endTime", label: "End time (HH:MM)", required: false },
    { key: "setupTime", label: "Setup time (HH:MM)", required: false },
    { key: "teardownTime", label: "Teardown time (HH:MM)", required: false },
    { key: "spaceName", label: "Event space name", required: false },
    { key: "spaceId", label: "Event space id (if you have it)", required: false },
    { key: "internalNotes", label: "Internal notes", required: false },
    { key: "sourceId", label: "Their own record ID (if the export has one)", required: false },
  ],
  lead: [
    { key: "firstName", label: "First name", required: true },
    { key: "lastName", label: "Last name", required: true },
    { key: "name", label: "Full name (only if your file has ONE combined name column instead of separate first/last)", required: false },
    { key: "email", label: "Email", required: false },
    { key: "phone", label: "Phone", required: false },
    { key: "eventDate", label: "Event date (YYYY-MM-DD)", required: false },
    { key: "endDate", label: "Event end date (YYYY-MM-DD)", required: false },
    { key: "eventType", label: "Event type", required: false },
    { key: "estimatedBudget", label: "Budget", required: false },
    { key: "inquiryMessage", label: "Inquiry notes", required: false },
    { key: "sourceId", label: "Their own record ID (if the export has one)", required: false },
  ],
  vendor: [
    { key: "businessName", label: "Business name", required: true },
    { key: "category", label: "Category", required: false },
    { key: "contactName", label: "Contact name", required: false },
    { key: "email", label: "Email", required: false },
    { key: "phone", label: "Phone", required: false },
    { key: "websiteUrl", label: "Website", required: false },
    { key: "notes", label: "Notes", required: false },
    { key: "sourceId", label: "Their own record ID (if the export has one)", required: false },
  ],
  calendar_block: [
    { key: "title", label: "Title", required: true },
    { key: "type", label: "Type (blocked_time, tour, personal_appointment, …)", required: false },
    { key: "startDate", label: "Start date (YYYY-MM-DD)", required: true },
    { key: "endDate", label: "End date (YYYY-MM-DD)", required: false },
    { key: "isAllDay", label: "All day? (yes/no)", required: false },
    { key: "startTime", label: "Start time (HH:MM)", required: false },
    { key: "endTime", label: "End time (HH:MM)", required: false },
    { key: "recurrenceRule", label: "Recurrence (none/daily/weekly/monthly/annual)", required: false },
    { key: "recurrenceEndsOn", label: "Recurrence ends on (YYYY-MM-DD)", required: false },
    { key: "recurrenceInterval", label: "Every N (interval)", required: false },
    { key: "recurrenceCount", label: "Stop after N occurrences", required: false },
    { key: "notes", label: "Notes", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  date_hold: [
    { key: "title", label: "Title", required: true },
    { key: "holdDate", label: "Hold date (YYYY-MM-DD)", required: true },
    { key: "startTime", label: "Start time", required: false },
    { key: "endTime", label: "End time", required: false },
    { key: "leadEmail", label: "Lead email", required: false },
    { key: "spaceName", label: "Event space name", required: false },
    { key: "expiresAt", label: "Expires at", required: false },
    { key: "notes", label: "Notes", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  tour: [
    { key: "scheduledAt", label: "Scheduled at (ISO or YYYY-MM-DD HH:MM)", required: true },
    { key: "leadEmail", label: "Lead email", required: true },
    { key: "notes", label: "Notes", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  package: [
    { key: "name", label: "Package name", required: true },
    { key: "description", label: "Description", required: false },
    { key: "basePrice", label: "Base price", required: false },
    { key: "category", label: "Category", required: false },
    { key: "includedItems", label: "Included Items (desc|qty|unit; …)", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  event: [
    { key: "name", label: "Event name", required: true },
    { key: "eventDate", label: "Event date", required: true },
    { key: "eventEndDate", label: "Event end date", required: false },
    { key: "clientEmail", label: "Client email", required: true },
    { key: "startTime", label: "Start time", required: false },
    { key: "endTime", label: "End time", required: false },
    { key: "setupTime", label: "Setup time", required: false },
    { key: "teardownTime", label: "Teardown time", required: false },
    { key: "spaceName", label: "Event space name", required: false },
    { key: "guestCount", label: "Guest count", required: false },
    { key: "eventType", label: "Event type", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  key_date: [
    { key: "label", label: "Label", required: true },
    { key: "date", label: "Date", required: true },
    { key: "clientEmail", label: "Client email", required: true },
    { key: "note", label: "Note", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  payment: [],
  document: [
    { key: "name", label: "Document name", required: true },
    { key: "fileName", label: "File name", required: true },
    { key: "storagePath", label: "Storage path (from upload)", required: true },
    { key: "storageUrl", label: "Storage URL (from upload)", required: true },
    { key: "category", label: "Category (contract, insurance, …)", required: false },
    { key: "entityType", label: "Attach to (event or client)", required: false },
    { key: "eventId", label: "Event id", required: false },
    { key: "clientEmail", label: "Client email", required: false },
    { key: "eventDate", label: "Event date (with client email)", required: false },
    { key: "notes", label: "Notes", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  active_commitment: [
    { key: "recordKind", label: "Row kind (contract, invoice, movement, installment, vendor_agreement)", required: false },
    { key: "clientEmail", label: "Client email", required: false },
    { key: "eventDate", label: "Event date (YYYY-MM-DD)", required: false },
    { key: "eventId", label: "Event id", required: false },
    { key: "sourceEventId", label: "Source event id", required: false },
    { key: "eventSpace", label: "Event space", required: false },
    { key: "clientLevel", label: "Client-level invoice (yes/no)", required: false },
    { key: "contractedTotal", label: "Contracted total (single-commitment rows)", required: false },
    { key: "packageName", label: "Package / commitment name", required: false },
    { key: "paidAmount", label: "Already paid amount", required: false },
    { key: "paidDate", label: "Paid date", required: false },
    { key: "paidMethod", label: "Paid method (other, check, …)", required: false },
    { key: "remainingAmount1", label: "Remaining payment 1 amount", required: false },
    { key: "remainingDueDate1", label: "Remaining payment 1 due date", required: false },
    { key: "remainingAmount2", label: "Remaining payment 2 amount", required: false },
    { key: "remainingDueDate2", label: "Remaining payment 2 due date", required: false },
    { key: "scheduleLinesJson", label: "Full schedule JSON (overrides paid/remaining columns)", required: false },
    { key: "contractTitle", label: "Agreement title", required: false },
    { key: "contractSignedAt", label: "Signed date (outside HTC)", required: false },
    { key: "agreementValue", label: "Agreement value", required: false },
    { key: "amendsSourceId", label: "Amends agreement source id", required: false },
    { key: "invoiceNumber", label: "Invoice number", required: false },
    { key: "issuedAt", label: "Invoice issue date", required: false },
    { key: "invoiceStatus", label: "Invoice status", required: false },
    { key: "invoiceTotal", label: "Invoice total", required: false },
    { key: "subtotal", label: "Subtotal", required: false },
    { key: "discountAmount", label: "Discount", required: false },
    { key: "taxAmount", label: "Tax", required: false },
    { key: "linesJson", label: "Invoice lines JSON", required: false },
    { key: "lineDescription", label: "Line description", required: false },
    { key: "lineAmount", label: "Line amount", required: false },
    { key: "notes", label: "Notes", required: false },
    { key: "movementKind", label: "Activity kind", required: false },
    { key: "amount", label: "Activity or installment amount", required: false },
    { key: "method", label: "Payment method", required: false },
    { key: "reference", label: "Payment reference", required: false },
    { key: "occurredOn", label: "Activity date", required: false },
    { key: "invoiceSourceId", label: "Invoice source id", required: false },
    { key: "counterInvoiceSourceId", label: "Other invoice source id", required: false },
    { key: "relatedSourceId", label: "Related activity source id", required: false },
    { key: "adjustmentEffect", label: "Adjustment effect", required: false },
    { key: "dueDate", label: "Installment due date", required: false },
    { key: "installmentLabel", label: "Installment label", required: false },
    { key: "installmentSourceId", label: "Installment source id", required: false },
    { key: "vendorName", label: "Vendor name", required: false },
    { key: "executedFilePath", label: "Private file path", required: false },
    { key: "fileName", label: "Original file name", required: false },
    { key: "shareSignedAgreementWithCouple", label: "Share with couple? (yes/no)", required: false },
    { key: "documentFileName", label: "Signed PDF file name", required: false },
    { key: "documentStoragePath", label: "Signed PDF storage path", required: false },
    { key: "documentStorageUrl", label: "Signed PDF storage URL", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  guest_list: [
    { key: "clientEmail", label: "Client email (for Event resolution)", required: true },
    { key: "eventDate", label: "Event date (YYYY-MM-DD)", required: true },
    { key: "eventId", label: "Event id (optional)", required: false },
    { key: "firstName", label: "Guest first name", required: true },
    { key: "lastName", label: "Guest last name", required: false },
    { key: "guestEmail", label: "Guest email", required: false },
    { key: "phone", label: "Guest phone", required: false },
    { key: "household", label: "Household name", required: false },
    { key: "rsvpStatus", label: "RSVP (pending/attending/declined/maybe)", required: false },
    { key: "mealChoice", label: "Meal choice", required: false },
    { key: "dietaryRestrictions", label: "Dietary notes", required: false },
    { key: "isChild", label: "Child? (yes/no)", required: false },
    { key: "isWeddingParty", label: "Wedding party? (yes/no)", required: false },
    { key: "plusOne", label: "Has a plus one? (yes/no)", required: false },
    { key: "plusOneName", label: "Plus one's name", required: false },
    { key: "dietaryTags", label: "Dietary tags (vegetarian, vegan, gluten_free, dairy_free, nut_allergy, shellfish_allergy, kosher, halal)", required: false },
    { key: "accessibilityTags", label: "Accessibility tags (wheelchair, limited_mobility, hearing_assistance, vision_assistance, service_animal, special_seating)", required: false },
    { key: "accessibilityNotes", label: "Accessibility notes", required: false },
    { key: "age", label: "Age (children)", required: false },
    { key: "highChairRequired", label: "High chair required? (yes/no)", required: false },
    { key: "childNotes", label: "Child notes", required: false },
    { key: "isVendorMeal", label: "Vendor meal placeholder? (yes/no)", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  event_vendor_assignment: [
    { key: "clientEmail", label: "Client email (for Event resolution)", required: true },
    { key: "eventDate", label: "Event date (YYYY-MM-DD)", required: true },
    { key: "eventId", label: "Event id (optional)", required: false },
    { key: "vendorBusinessName", label: "Vendor business name", required: true },
    { key: "vendorId", label: "Vendor id (if already in HTC)", required: false },
    { key: "category", label: "Category (photographer, florist, …)", required: false },
    { key: "vendorEmail", label: "Vendor email", required: false },
    { key: "arrivalTime", label: "Arrival time (HH:MM)", required: false },
    { key: "setupLocation", label: "Setup location", required: false },
    { key: "loadInNotes", label: "Load-in notes", required: false },
    { key: "agreedFee", label: "Agreed fee", required: false },
    { key: "paymentStatus", label: "Payment status (pending/paid)", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  timeline_entry: [
    { key: "clientEmail", label: "Client email (for Event resolution)", required: true },
    { key: "eventDate", label: "Event date (YYYY-MM-DD)", required: true },
    { key: "eventId", label: "Event id (optional)", required: false },
    { key: "title", label: "Timeline item title", required: true },
    { key: "entryTime", label: "Start time (HH:MM)", required: false },
    { key: "dayOffset", label: "Day offset (0 = event day)", required: false },
    { key: "audiences", label: "Audiences (venue,vendors,wedding_party)", required: false },
    { key: "lockState", label: "Lock state (locked/editable)", required: false },
    { key: "timelineFinalized", label: "Finalized day-of timeline? (yes/no)", required: false },
    { key: "forceImport", label: "Force import even if >21 days? (yes/no)", required: false },
    { key: "sourceId", label: "Their own record ID", required: false },
  ],
  floor_plan: [
    { key: "fileName", label: "File name", required: true },
    { key: "storagePath", label: "Storage path (from upload)", required: true },
    { key: "storageUrl", label: "Storage URL (from upload)", required: true },
    { key: "renderableImageUrl", label: "Editor preview URL (image or PDF page-1)", required: false },
    { key: "scope", label: "Scope (space_master / event_specific / general_reference)", required: true },
    { key: "spaceId", label: "Space id", required: false },
    { key: "spaceName", label: "Space name", required: false },
    { key: "eventId", label: "Event id", required: false },
    { key: "eventName", label: "Event name", required: false },
    { key: "eventDate", label: "Event date (YYYY-MM-DD)", required: false },
    { key: "sourceId", label: "Stable source id", required: false },
  ],
  planning_material: [
    { key: "recordKind", label: "Record kind (task, timeline, questionnaire, document, floor_plan, event_order, vendor_assignment)", required: true },
    { key: "sourceId", label: "Their own record ID", required: true },
    { key: "eventId", label: "Event id", required: false },
    { key: "clientEmail", label: "Client email", required: false },
    { key: "eventDate", label: "Event date (YYYY-MM-DD)", required: false },
    { key: "title", label: "Title", required: false },
    { key: "description", label: "Description", required: false },
    { key: "notes", label: "Notes", required: false },
    { key: "dueDate", label: "Due date (YYYY-MM-DD)", required: false },
    { key: "completedAt", label: "Completed on (YYYY-MM-DD)", required: false },
    { key: "taskStatus", label: "Task status (pending or complete)", required: false },
    { key: "ownership", label: "Ownership (venue or client)", required: false },
    { key: "assigneeEmail", label: "Assignee email", required: false },
    { key: "timelineRole", label: "Timeline role (manual, client, or schedule)", required: false },
    { key: "entryTime", label: "Start time (HH:MM)", required: false },
    { key: "endTime", label: "End time (HH:MM)", required: false },
    { key: "occurredOn", label: "Occurred on (YYYY-MM-DD)", required: false },
    { key: "spaceName", label: "Space name", required: false },
    { key: "questions", label: "Questions", required: false },
    { key: "answers", label: "Answers", required: false },
    { key: "questionnaireStatus", label: "Questionnaire status (draft or submitted)", required: false },
    { key: "submittedAt", label: "Submitted on (YYYY-MM-DD)", required: false },
    { key: "fileName", label: "File name", required: false },
    { key: "storagePath", label: "Storage path", required: false },
    { key: "storageUrl", label: "Storage URL", required: false },
    { key: "category", label: "Document category", required: false },
    { key: "lineDescription", label: "Selected item", required: false },
    { key: "quantity", label: "Quantity", required: false },
    { key: "unitPrice", label: "Unit price", required: false },
    { key: "included", label: "Included (yes or no)", required: false },
    { key: "selected", label: "Selected (yes, or catalog)", required: false },
    { key: "vendorName", label: "Vendor name", required: false },
    { key: "arrivalTime", label: "Vendor arrival (HH:MM)", required: false },
  ],
};

/** Includes legacy "conflict" only so residual rows (Item 4 claim recovery) still appear. Writers do not produce that status. */
const NEEDS_DECISION_STATUSES = ["duplicate_likely", "conflict", "needs_review"] as const;

/** Plain-language status, computed from the session's actual current state — never the raw enum. */
function humanStatus(state: SessionResumeState | null, session: MigrationSession): { label: string; tone: "success" | "warning" | "destructive" | "outline" } {
  if (session.status === "failed" && state !== "partially_done") return { label: "Something went wrong", tone: "destructive" };
  if (session.status === "abandoned") return { label: "Stopped", tone: "outline" };
  switch (state) {
    case "empty":
    case "needs_processing": return { label: "Uploaded — not yet reviewed", tone: "outline" };
    case "needs_review": return { label: "Needs your attention", tone: "warning" };
    case "ready_to_commit": return { label: "Ready to import", tone: "outline" };
    case "partially_done": return { label: "Partly imported — some records need attention", tone: "warning" };
    case "done": return { label: "Complete", tone: "success" };
    default: return { label: "In progress", tone: "outline" };
  }
}

function formatBytes(n: number | null): string {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function StatusBadge({
  status,
  validationErrors,
  hasNormalizedPayload,
}: {
  status: string;
  validationErrors?: string[] | null;
  hasNormalizedPayload?: boolean;
}) {
  if (status === "needs_review") {
    return (
      <Badge variant="destructive">
        {needsReviewBadgeLabel(validationErrors, !!hasNormalizedPayload)}
      </Badge>
    );
  }
  if (status === "conflict") {
    return <Badge variant="warning">{LEGACY_CONFLICT_BADGE_LABEL}</Badge>;
  }
  const map: Record<string, { label: string; variant: "success" | "warning" | "destructive" | "outline" }> = {
    validated: { label: "Ready", variant: "success" },
    approved: { label: "Approved", variant: "success" },
    committed: { label: "Imported", variant: "success" },
    duplicate_exact: { label: "Already exists — will skip", variant: "outline" },
    duplicate_likely: { label: "Possible duplicate", variant: "warning" },
    rejected: { label: "Intentionally excluded", variant: "outline" },
    skipped: { label: "Already in Hello to Cheers", variant: "outline" },
  };
  const m = map[status] ?? { label: status, variant: "outline" as const };
  return <Badge variant={m.variant}>{m.label}</Badge>;
}

/** Plain-language outcome sentence for a summary's counts — the "did everything make it in?" answer. */
function outcomeSentence(summary: SessionSummary): string {
  return formatSessionOutcomeSentence(summary.counts);
}

function recordHeadline(r: MigrationRecord): string {
  const p = r.normalizedPayload ?? {};
  if (p.recordKind) {
    const kind = String(p.recordKind);
    const label = String(p.invoiceNumber ?? p.contractTitle ?? p.movementKind ?? p.installmentLabel ?? kind);
    return `${kind}: ${label}`;
  }
  const name =
    [p.firstName, p.lastName].filter(Boolean).join(" ")
    || String(p.businessName ?? p.name ?? p.title ?? "").trim()
    || r.sourceRowRef
    || "Record";
  const date = String(p.eventDate ?? p.holdDate ?? p.startDate ?? "").trim();

  if (r.targetEntityType === "floor_plan") {
    const scope = String(p.scope ?? "");
    if (scope === "space_master") {
      const space = String(p.spaceName ?? "").trim();
      return space
        ? `${name} · Floor plan → Space ${space}`
        : `${name} · Floor plan → Space`;
    }
    if (scope === "event_specific") {
      const event = String(p.eventName ?? "").trim();
      if (event && date) return `${name} · Floor plan → Event · ${event} · ${date}`;
      if (event) return `${name} · Floor plan → Event · ${event}`;
      if (date) return `${name} · Floor plan → Event · ${date}`;
      return `${name} · Floor plan → Event`;
    }
    if (scope === "general_reference") {
      return `${name} · Floor plan · Reference document`;
    }
    return `${name} · Floor plan`;
  }

  const entity = r.targetEntityType.replace(/_/g, " ");
  if (date) return `${name} · ${entity} · ${date}`;
  return `${name} · ${entity}`;
}

export function MigrationCenter({
  sourceProfiles,
  cutover,
  venueId,
  adminVenueId,
  initialSource = null,
  hideSourcePicker = false,
  embedded = false,
  initialEntityType,
  allowedEntityTypes,
  showFloorPlans = true,
}: {
  sourceProfiles: SourceProfile[];
  cutover: CutoverPrerequisite;
  venueId: string;
  /** When set, session reads and writes use the HQ admin actor for this venue. */
  adminVenueId?: string;
  /** URL `?source=` — customer-facing lanes only. */
  initialSource?: string | null;
  hideSourcePicker?: boolean;
  embedded?: boolean;
  initialEntityType?: MigrationEntityType;
  /** When set, limits the entity picker to these Migration Center types. */
  allowedEntityTypes?: MigrationEntityType[];
  /** Floor-plan uploader belongs on Planning — hide on Contracts & Finances. */
  showFloorPlans?: boolean;
}) {
  const selectableEntities = React.useMemo(
    () =>
      allowedEntityTypes && allowedEntityTypes.length > 0
        ? COMMITTABLE_ENTITIES.filter((e) => allowedEntityTypes.includes(e))
        : COMMITTABLE_ENTITIES,
    [allowedEntityTypes],
  );
  const [sessions, setSessions] = React.useState<MigrationSession[]>([]);
  const [activeSessionId, setActiveSessionId] = React.useState<string | null>(null);
  const [resume, setResume] = React.useState<{ state: SessionResumeState; summary: SessionSummary } | null>(null);
  const [decisionRecords, setDecisionRecords] = React.useState<MigrationRecord[]>([]);
  const [vendorMatchLabels, setVendorMatchLabels] = React.useState<Record<string, string>>({});
  const [sourceFiles, setSourceFiles] = React.useState<SessionSourceFile[]>([]);
  const [loading, startLoading] = React.useTransition();
  const [starting, setStarting] = React.useState(false);

  const router = useRouter();
  const pathname = usePathname();
  const scopeVenue = adminVenueId;
  const [lane, setLaneState] = React.useState<SourceSelectionLane>(() =>
    hideSourcePicker ? "another_system" : laneFromSourceQuery(initialSource),
  );
  const [recognizedSourceKey, setRecognizedSourceKey] = React.useState<SourceKey | null>(null);
  const allowsImport = laneAllowsImport(lane);
  const sourceKey = sourceKeyForLane(lane);
  const importSourceKey: SourceKey = recognizedSourceKey ?? sourceKey ?? "generic_csv";
  const [entityType, setEntityType] = React.useState<MigrationEntityType>(
    initialEntityType ?? "client",
  );
  const [headers, setHeaders] = React.useState<string[]>([]);
  const [rows, setRows] = React.useState<CsvRow[]>([]);
  const [pendingFile, setPendingFile] = React.useState<File | null>(null);
  const [mapping, setMapping] = React.useState<Record<string, string>>({});
  const [hydrated, setHydrated] = React.useState(false);
  React.useEffect(() => { setHydrated(true); }, []);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const pasteRef = React.useRef<HTMLTextAreaElement>(null);
  const [suggesting, startSuggest] = React.useTransition();
  const [smartText, setSmartText] = React.useState("");
  const [smartNotes, setSmartNotes] = React.useState<string[]>([]);
  const [smartWorking, setSmartWorking] = React.useState(false);
  const [commitmentDraft, setCommitmentDraft] = React.useState<NormalizedActiveCommitment | null>(null);
  const [cleanupPreview, setCleanupPreview] = React.useState<{
    eligibleCount: number;
    overridableCount: number;
    blockedCount: number;
    alreadyGoneCount: number;
    warnings: string[];
    targets: Array<{
      recordId: string;
      entityType: string;
      entityId: string;
      disposition: string;
      reason: string;
      nextStep: string;
      label: string;
      consequences: string[];
    }>;
  } | null>(null);
  const [cleanupOverrides, setCleanupOverrides] = React.useState<Set<string>>(new Set());
  const [cleanupResult, setCleanupResult] = React.useState<{
    deleted: number;
    blocked: number;
    skipped: number;
    alreadyGone: number;
    failed: number;
    unresolved: number;
    summary: string;
    items: Array<{ entityType: string; label?: string; outcome: string; message: string; entityId: string }>;
  } | null>(null);
  const [cleanupWorking, setCleanupWorking] = React.useState(false);
  const smartFileRef = React.useRef<HTMLInputElement>(null);

  const setLane = React.useCallback(
    (next: SourceSelectionLane) => {
      setLaneState(next);
      if (embedded || hideSourcePicker) return;
      if (next === DEFAULT_SOURCE_SELECTION_LANE) {
        router.replace(pathname, { scroll: false });
      } else {
        router.replace(`${pathname}?source=${encodeURIComponent(next)}`, { scroll: false });
      }
    },
    [pathname, router, embedded, hideSourcePicker],
  );

  React.useEffect(() => {
    if (hideSourcePicker) {
      setLaneState("another_system");
      return;
    }
    const fromQuery = laneFromSourceQuery(initialSource);
    setLaneState((current) => (current === fromQuery ? current : fromQuery));
  }, [initialSource, hideSourcePicker]);

  React.useEffect(() => {
    if (initialEntityType) setEntityType(initialEntityType);
  }, [initialEntityType]);

  React.useEffect(() => {
    if (!selectableEntities.includes(entityType) && selectableEntities[0]) {
      setEntityType(selectableEntities[0]);
    }
  }, [entityType, selectableEntities]);

  const selectedProfile =
    (sourceKey ? sourceProfiles.find((p) => p.key === sourceKey) : null) ??
    sourceProfiles.find((p) => p.key === "generic_csv") ??
    sourceProfiles[0];
  const guidance = sourceSelectionGuidance(lane, allowsImport ? selectedProfile ?? null : null);
  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  const refreshSessions = React.useCallback(() => {
    startLoading(async () => setSessions(await listMigrationSessionsAction(scopeVenue)));
  }, []);

  React.useEffect(() => { refreshSessions(); }, [refreshSessions]);

  const openSession = React.useCallback((sessionId: string) => {
    setActiveSessionId(sessionId);
    setCleanupPreview(null);
    setCleanupOverrides(new Set());
    startLoading(async () => {
      const [resumeState, files] = await Promise.all([
        getMigrationSessionResumeStateAction(sessionId, scopeVenue),
        getMigrationSessionSourceFilesAction(sessionId),
      ]);
      setResume(resumeState);
      setSourceFiles(files);
      if (resumeState && (resumeState.state === "needs_review" || resumeState.state === "partially_done")) {
        const [needsDecision, labels] = await Promise.all([
          Promise.all(NEEDS_DECISION_STATUSES.map((status) => getMigrationSessionRecordsAction(sessionId, status, scopeVenue))).then((parts) => parts.flat()),
          getMigrationVendorMatchLabelsAction(),
        ]);
        setDecisionRecords(needsDecision as MigrationRecord[]);
        setVendorMatchLabels(labels);
      } else {
        setDecisionRecords([]);
        setVendorMatchLabels({});
      }
      // Resume may have advanced a settled session (e.g. Don't import only) to
      // committed — refresh History so the badge matches Complete.
      setSessions(await listMigrationSessionsAction(scopeVenue));
    });
  }, []);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPendingFile(file);
    Papa.parse<CsvRow>(file, {
      header: true, skipEmptyLines: true,
      complete: (results) => {
        const hs = results.meta.fields ?? [];
        setHeaders(hs);
        setRows(results.data);
        const fields = FIELD_KEYS_BY_ENTITY[entityType];
        // Compact + alias match so Tripleseat first_name / HoneyBook Name /
        // third-party "E-mail Address" auto-map without forcing Luv or manual work.
        setMapping(autoMapHeaders(hs, fields));

        // Best-effort recognition only — adapters may accelerate mapping.
        // Named systems are never shown as a customer-facing source.
        const detected = recognizeSource(hs);
        if (detected && hasSourceSpecificAcceleration(detected)) {
          setRecognizedSourceKey(detected);
        }
        toast.success(`Read ${results.data.length} rows from ${file.name}.`);
      },
      error: () => toast.error("Could not read that file."),
    });
  }

  function applyPastedList(text: string) {
    const trimmed = text.trim();
    if (pasteRef.current) pasteRef.current.dataset.parse = trimmed ? `len-${trimmed.length}` : "empty";
    if (!trimmed) {
      toast.error("Paste a CSV or list first.");
      return;
    }
    Papa.parse<CsvRow>(trimmed, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        const hs = results.meta.fields ?? [];
        if (pasteRef.current) pasteRef.current.dataset.parse = `rows-${results.data.length}-headers-${hs.length}`;
        if (hs.length === 0 || results.data.length === 0) {
          toast.error("That list has no rows.");
          return;
        }
        setHeaders(hs);
        setRows(results.data);
        setPendingFile(null);
        setMapping(autoMapHeaders(hs, FIELD_KEYS_BY_ENTITY[entityType]));
        toast.success(`Read ${results.data.length} pasted row${results.data.length === 1 ? "" : "s"}.`);
      },
      error: () => toast.error("Could not read that list."),
    });
  }

  // Fills in whatever the exact-label auto-match (handleFile, above) couldn't
  // confidently resolve — an unfamiliar competitor-export header like
  // "Bride/Groom" instead of "First Name". A proposal only: it only ever
  // fills *unmapped* fields, never overwrites a mapping already set by the
  // auto-match or by the coordinator. Same lib/luv/import-assist.ts function
  // already used by the CSV Import wizard's own "Suggest with Luv" — no
  // second AI mapping system.
  function handleSuggestMapping() {
    startSuggest(async () => {
      const result = await proposeMigrationFieldMappingAction(headers, entityType);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      const next = { ...mapping };
      const usedHeaders = new Set(Object.values(next).filter(Boolean));
      let filled = 0;
      for (const [key, header] of Object.entries(result.mapping)) {
        // Never steal a header already mapped to another field (e.g. Luv
        // proposing Couple Name onto First name when Full name already has it).
        if (!next[key] && header && !usedHeaders.has(header)) {
          next[key] = header;
          usedHeaders.add(header);
          filled++;
        }
      }
      if (filled === 0) {
        toast.info("Luv didn't find any new matches beyond what's already mapped.");
        return;
      }
      setMapping(next);
      toast.success(`Luv suggested ${filled} mapping${filled === 1 ? "" : "s"} — review before continuing.`);
    });
  }

  // Keeps the original file the venue imported from, as an ordinary venue-level
  // Document linked to this session — not a parallel storage system.
  //
  // This reports back instead of toasting. Retaining the original and importing
  // the rows are two different promises: the rows were already parsed in the
  // browser before this runs, so a storage failure here says nothing about
  // whether the import worked. The old message asserted both at once, and
  // asserted the import half before the rows had even been sent.
  async function uploadSourceFile(
    sessionId: string,
    file: File,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      const pathResult = await migrationArtifactUploadPathAction(sessionId, file.name);
      if (!pathResult.ok) return pathResult;
      const fullPath = pathResult.storagePath;
      let uploaded;
      try {
        uploaded = await uploadFileToStorage({
          bucket: "documents",
          path: fullPath,
          file,
          contentType: file.type,
          upsert: false,
        });
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : "Upload failed." };
      }
      const attached = await attachMigrationSourceFileAction(sessionId, {
        fileName: file.name, fileSize: file.size, mimeType: file.type, storagePath: fullPath, storageUrl: uploaded.publicUrl,
      });
      if (!attached.ok) {
        // Same rollback the other document uploaders do — never leave a stored
        // object with no row pointing at it.
        await removeStoragePaths("documents", [fullPath]);
        return { ok: false, message: attached.message };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Unknown error." };
    }
  }

  async function handleStartAndUpload() {
    if (!allowsImport) {
      toast.error("Choose where you're moving from, or select I'm starting from scratch if you don't need to import yet.");
      return;
    }
    if (eventImportBlocked) {
      toast.error(cutover.message ?? "Add Event Spaces before importing dated Events.");
      return;
    }
    if (rows.length === 0) { toast.error("Add a CSV file or paste a list first."); return; }
    setStarting(true);
    try {
      const started = await startMigrationSessionAction(importSourceKey, scopeVenue);
      if (!started.ok) { toast.error(started.message); return; }
      const sourceFile = pendingFile;
      // Map + stage rows before source-file retention. Retention is a separate
      // promise (keep a copy in history); a slow/hung storage upload must not
      // block duplicate review or commit — white-glove operators were stuck on
      // "Working…" with zero sessions when documents upload stalled.
      const sourceRows = rows.map((row) => {
        const mapped: Record<string, string | null> = {};
        for (const [key, col] of Object.entries(mapping)) mapped[key] = (row[col] ?? "").trim() || null;
        return mapped;
      });
      const added = await addMigrationRowsAction(started.session.id, entityType, sourceRows, scopeVenue);
      if (!added.ok) { toast.error(added.message); return; }
      const deduped = await runMigrationDedupeAction(started.session.id, scopeVenue);
      if (!deduped.ok) { toast.error(deduped.message); return; }
      toast.success("Files recognized and checked for duplicates — review below.");
      const retained = sourceFile ? await uploadSourceFile(started.session.id, sourceFile) : null;
      // Said only now, when the import outcome is actually known, and only
      // about the half that failed. The reason goes to the console for support
      // rather than into a sentence a coordinator has to decode.
      if (sourceFile && retained && !retained.ok) {
        console.error("Migration source file retention failed:", retained.message);
        toast.warning(
          `Your rows were imported, but we couldn't keep a copy of ${sourceFile.name}. It won't be listed under "Original file", so hold on to your own copy.`,
        );
      }
      setRows([]); setHeaders([]); setMapping({}); setPendingFile(null);
      if (fileRef.current) fileRef.current.value = "";
      refreshSessions();
      openSession(started.session.id);
    } finally {
      setStarting(false);
    }
  }

  function handleContinueProcessing(sessionId: string) {
    startLoading(async () => {
      const result = await runMigrationDedupeAction(sessionId, scopeVenue);
      if (!result.ok) { toast.error(result.message); return; }
      openSession(sessionId);
      refreshSessions();
    });
  }

  function handleDecision(sessionId: string, recordId: string, decision: "approve" | "reject" | "approve_historical") {
    startLoading(async () => {
      const result = await reviewMigrationRecordAction(sessionId, recordId, decision, scopeVenue);
      if (result.ok) openSession(sessionId);
      else toast.error(result.message);
    });
  }

  function handleRetryRecord(sessionId: string, recordId: string) {
    startLoading(async () => {
      const result = await retryMigrationRecordAction(sessionId, recordId, scopeVenue);
      if (result.ok) {
        toast.success("Imported after retry.");
        openSession(sessionId);
        refreshSessions();
      } else {
        toast.error(result.message);
        openSession(sessionId);
      }
    });
  }

  function handleCommit(sessionId: string) {
    startLoading(async () => {
      const result = await commitMigrationSessionAction(sessionId, scopeVenue);
      if (!result.ok) { toast.error(result.message); return; }
      // Toast from the real post-commit session summary — never celebrate
      // "success" while unresolved records remain (including ones that were
      // already needs_review before this commit pass).
      const resumeState = await getMigrationSessionResumeStateAction(sessionId, scopeVenue);
      if (resumeState) {
        const guidance = formatPartialImportGuidance(resumeState.summary.counts);
        if (guidance.tone === "attention") toast.message(`${guidance.headline}. ${guidance.detail}`);
        else toast.success(guidance.detail);
      } else {
        const failedNote = result.outcome.failed
          ? `, ${result.outcome.failed} need another look`
          : "";
        const line = `Imported ${result.outcome.committed}, skipped ${result.outcome.skipped}${failedNote}.`;
        if (result.outcome.failed > 0) toast.message(line);
        else toast.success(line);
      }
      openSession(sessionId);
      refreshSessions();
    });
  }

  async function handlePreviewCleanup(sessionId: string) {
    setCleanupWorking(true);
    setCleanupResult(null);
    setCleanupOverrides(new Set());
    try {
      const result = await previewImportSessionCleanupAction(sessionId);
      if (!result.ok) {
        toast.error(result.message);
        setCleanupPreview(null);
        return;
      }
      setCleanupPreview(result.preview);
    } finally {
      setCleanupWorking(false);
    }
  }

  function toggleCleanupOverride(recordId: string) {
    setCleanupOverrides((prev) => {
      const next = new Set(prev);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
  }

  async function handleExecuteCleanup(sessionId: string) {
    if (!cleanupPreview) return;
    const removeCount = cleanupPreview.eligibleCount + cleanupOverrides.size;
    if (removeCount === 0) return;
    const blockedNote = cleanupPreview.blockedCount > 0
      ? `\n${cleanupPreview.blockedCount} blocked record${cleanupPreview.blockedCount === 1 ? "" : "s"} will stay — see the reasons listed.`
      : "";
    const overrideNote = cleanupOverrides.size > 0
      ? `\n${cleanupOverrides.size} warned record${cleanupOverrides.size === 1 ? "" : "s"} you selected will also be removed (including any later edits).`
      : "";
    const confirmed = window.confirm(
      `Remove ${removeCount} record${removeCount === 1 ? "" : "s"} from this import?${overrideNote}${blockedNote}\n\n` +
      `This is not a full Undo — only attributed records you chose are removed.`,
    );
    if (!confirmed) return;
    setCleanupWorking(true);
    try {
      const result = await executeImportSessionCleanupAction(sessionId, [...cleanupOverrides]);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setCleanupPreview(null);
      setCleanupOverrides(new Set());
      if (result.unresolved > 0 || result.failed > 0) toast.message(result.summary);
      else toast.success(result.summary);
      openSession(sessionId);
      refreshSessions();
      setCleanupResult(result);
    } finally {
      setCleanupWorking(false);
    }
  }

  async function handleSmartActiveCommitmentFromText() {
    if (!smartText.trim()) {
      toast.error("Paste the contract or booking text first, or upload a PDF/DOCX.");
      return;
    }
    setSmartWorking(true);
    try {
      const extracted = await proposeActiveCommitmentFromTextAction(smartText);
      if (!extracted.ok) {
        toast.error(extracted.message);
        return;
      }
      setSmartNotes(extracted.confidenceNotes);
      setCommitmentDraft(extracted.proposal);
      setEntityType("active_commitment");
      toast.success("Proposal ready — review every number before importing.");
    } finally {
      setSmartWorking(false);
    }
  }

  async function handleSmartActiveCommitmentFromFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setSmartWorking(true);
    try {
      const formData = new FormData();
      formData.set("file", file);
      const extracted = await proposeActiveCommitmentFromFileAction(formData);
      if (!extracted.ok) {
        toast.error(extracted.message);
        return;
      }
      setSmartNotes(extracted.confidenceNotes);
      setCommitmentDraft(extracted.proposal);
      setEntityType("active_commitment");
      toast.success("Original file retained. Review the proposed commitment before importing.");
    } finally {
      setSmartWorking(false);
      if (smartFileRef.current) smartFileRef.current.value = "";
    }
  }

  async function handleConfirmActiveCommitment() {
    if (!commitmentDraft) return;
    setSmartWorking(true);
    try {
      const result = await commitReviewedActiveCommitmentAction(importSourceKey, commitmentDraft);
      if (!result.ok) {
        toast.error("message" in result ? result.message : "Could not import this commitment.");
        return;
      }
      toast.success(
        result.outcome.committed > 0
          ? "Booked-event finances imported into Hello to Cheers."
          : `Imported ${result.outcome.committed}, skipped ${result.outcome.skipped}${result.outcome.failed ? `, ${result.outcome.failed} need another look` : ""}.`,
      );
      setCommitmentDraft(null);
      setSmartNotes([]);
      setSmartText("");
      refreshSessions();
    } finally {
      setSmartWorking(false);
    }
  }

  const pendingCommitCount = resume ? resume.summary.counts.validated + resume.summary.counts.approved : 0;
  const partialGuidance =
    resume && (resume.state === "needs_review" || resume.state === "partially_done")
      ? formatPartialImportGuidance(resume.summary.counts)
      : null;
  const datedEventsBlocked = !cutover.readyForDatedEvents && (entityType === "event" || entityType === "client");
  const eventImportBlocked = !cutover.readyForDatedEvents && entityType === "event";

  return (
    <div className="space-y-6">
      <Card>
        {embedded ? null : (
        <CardHeader>
          <CardTitle className="text-base">{MIGRATION_CENTER_INTRO.title}</CardTitle>
          <CardDescription>{MIGRATION_CENTER_INTRO.body}</CardDescription>
        </CardHeader>
        )}
        <CardContent className="space-y-4">
          {hideSourcePicker ? null : (
          <div className="space-y-2">
            <p className="text-xs font-medium text-heading">How do you want to start?</p>
            <RadioGroup
              value={lane}
              onValueChange={(v) => setLane(v as SourceSelectionLane)}
              className="gap-3"
            >
              {SOURCE_SELECTION_LANES.map((option) => (
                <label
                  key={option.id}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border border-border px-3 py-2.5 hover:bg-muted/20"
                >
                  <RadioGroupItem value={option.id} className="mt-0.5" />
                  <span className="min-w-0 space-y-0.5">
                    <span className="block text-sm font-medium text-heading">{option.label}</span>
                    <span className="block text-xs text-muted-foreground">{option.description}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </div>
          )}

          <div className="htc-surface-guidance space-y-1 px-3 py-2.5">
            <p className="text-sm font-medium text-heading">{guidance.headline}</p>
            <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{guidance.body}</p>
          </div>

          {allowsImport ? (
          <>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-heading">What are you bringing over?</p>
            <Select value={entityType} onValueChange={(v) => setEntityType(v as MigrationEntityType)} items={selectableEntities.map((e) => ({ value: e, label: ENTITY_LABEL[e] }))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{selectableEntities.map((e) => <SelectItem key={e} value={e}>{ENTITY_LABEL[e]}</SelectItem>)}</SelectContent>
            </Select>
            {ENTITY_IMPORT_HINT[entityType] ? (
              <p className="text-xs text-muted-foreground leading-relaxed" data-testid="byb-entity-import-hint">
                {ENTITY_IMPORT_HINT[entityType]}
              </p>
            ) : null}
          </div>

          {entityType === "active_commitment" ? (
            <div className="htc-surface-guidance space-y-3 px-3 py-3">
              <div className="space-y-1">
                <p className="text-sm font-medium text-heading">
                  Booked-event finances — invoice, payments, signed agreement
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Use this when a booking already has money terms or a signed agreement outside Hello to
                  Cheers. Upload the signed PDF/DOCX (preferred) or paste booking text. Hello to Cheers
                  proposes an invoice, payment schedule, and agreement for you to review — nothing is
                  created until you confirm. Import the client and event first if they are not already here.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={smartFileRef}
                  type="file"
                  accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                  onChange={handleSmartActiveCommitmentFromFile}
                  className="text-sm"
                  disabled={smartWorking}
                />
              </div>
              <textarea
                value={smartText}
                onChange={(e) => setSmartText(e.target.value)}
                rows={5}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                placeholder="Or paste contract / booking text here…"
              />
              <Button type="button" variant="outline" onClick={handleSmartActiveCommitmentFromText} disabled={smartWorking || starting}>
                {smartWorking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                Propose from pasted text
              </Button>
              {commitmentDraft ? (
                <ActiveCommitmentReview
                  proposal={commitmentDraft}
                  confidenceNotes={smartNotes}
                  onChange={setCommitmentDraft}
                  onConfirm={handleConfirmActiveCommitment}
                  onCancel={() => { setCommitmentDraft(null); setSmartNotes([]); }}
                  confirming={smartWorking}
                />
              ) : null}
            </div>
          ) : null}

          {datedEventsBlocked && cutover.message ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              {cutover.message}{" "}
              <Link href={BRING_YOUR_BUSINESS_ROUTES.calendarAvailability} className="font-medium underline">
                Open Calendar & Availability
              </Link>
              {entityType === "client" ? " You can still import clients that do not have an event date." : null}
            </div>
          ) : null}

          {entityType === "document" ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              Document CSV rows link files that are <span className="font-medium">already in Hello to Cheers storage</span>.
              Each row needs a file name and the storage location of a file already uploaded to Hello to Cheers. Missing files are rejected — a database
              row alone is not a migrated file. For contracts with booking financials, prefer{" "}
              <span className="font-medium">Booked-event finances</span> (upload PDF/DOCX).
              {showFloorPlans ? " Floor plans have their own uploader below." : " Floor plans belong in Planning."}
            </div>
          ) : null}

          <div className="rounded-lg border border-dashed border-border p-4 space-y-2" data-hydrated={hydrated ? "true" : "false"}>
            <p className="text-xs font-medium text-heading">CSV files</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={eventImportBlocked}
                onClick={() => fileRef.current?.click()}
              >
                <Upload className="mr-1.5 h-3.5 w-3.5" />
                Choose file
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".csv"
                onChange={handleFile}
                className="sr-only"
                disabled={eventImportBlocked}
              />
              <p className="text-xs text-muted-foreground">
                {pendingFile ? pendingFile.name : "CSV"}
              </p>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Upload a CSV export from {lane === "honeybook" || lane === "tripleseat" ? selectedProfile.displayName : "your current system"}.
              We&apos;ll keep a copy of this file with your import history. This never connects to or logs into another platform on your behalf.
            </p>
            <label className="block text-xs font-medium text-heading" htmlFor="migration-paste-list">
              Or paste a list
            </label>
            <textarea
              id="migration-paste-list"
              data-testid="migration-paste-list"
              ref={pasteRef}
              rows={4}
              className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs"
              placeholder="task, timeline, questionnaire — or paste rows with client email and event date…"
              disabled={eventImportBlocked}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={eventImportBlocked}
              data-testid="migration-use-pasted-list"
              onClick={() => applyPastedList(pasteRef.current?.value ?? "")}
            >
              Use this list
            </Button>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Have an Excel spreadsheet or another supported file?{" "}
              <Link
                href={BRING_YOUR_BUSINESS_ROUTES.spreadsheetImport}
                className="font-medium text-heading underline underline-offset-2"
              >
                Use Import Wizard
              </Link>
              {" "}for Excel (.xlsx/.xls), Word (.docx), or PDF.
            </p>
          </div>

          {headers.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Match your columns</p>
                <Button type="button" variant="outline" size="sm" onClick={handleSuggestMapping} disabled={suggesting} className="shrink-0">
                  <Sparkles className="h-3.5 w-3.5 mr-1.5" />
                  {suggesting ? "Asking Luv…" : "Suggest with Luv"}
                </Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {FIELD_KEYS_BY_ENTITY[entityType].map((f) => (
                  <div key={f.key} className="flex items-center gap-2">
                    <label className="w-40 shrink-0 text-xs text-muted-foreground">{f.label}{f.required && " *"}</label>
                    <Select value={mapping[f.key] ?? "__none__"} onValueChange={(v) => setMapping((m) => ({ ...m, [f.key]: v === "__none__" ? "" : v }))} items={[{ value: "__none__", label: "Don't import" }, ...headers.map((h) => ({ value: h, label: h }))]}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Don't import</SelectItem>
                        {headers.map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <Button size="sm" onClick={handleStartAndUpload} disabled={starting || eventImportBlocked}>
                  {starting ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Working…</> : <><Upload className="mr-1.5 h-3.5 w-3.5" />Bring in {rows.length} row{rows.length === 1 ? "" : "s"}</>}
                </Button>
              </div>
            </div>
          )}
          </>
          ) : null}
        </CardContent>
      </Card>

      {activeSession && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">
                {sourceHistoryLabel(
                  sourceProfiles.find((p) => p.key === activeSession.sourceKey),
                  activeSession.sourceKey,
                )}
              </CardTitle>
              {resume && <StatusPill state={resume.state} session={activeSession} />}
            </div>
            <CardDescription>
              Started {new Date(activeSession.startedAt).toLocaleDateString()} · last activity {new Date(activeSession.lastActivityAt).toLocaleDateString()}
              {resume && <> · {outcomeSentence(resume.summary)}</>}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {sourceFiles.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Original file{sourceFiles.length === 1 ? "" : "s"}</p>
                {sourceFiles.map((f) => (
                  // Through the authorized route, not the stored URL: the
                  // documents bucket is private, so the stored public URL
                  // resolves to nothing. Same href every other Documents
                  // surface uses.
                  <a key={f.documentId} href={venueFileHref(f.documentId)} target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted/20">
                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{f.fileName}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(f.fileSize)} · uploaded {new Date(f.uploadedAt).toLocaleDateString()}</span>
                    <Download className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  </a>
                ))}
              </div>
            )}

            {resume?.state === "needs_processing" && (
              <div className="rounded-lg border border-dashed border-border p-4 text-center">
                <p className="text-sm text-muted-foreground">We started reading this file but haven't finished checking it for duplicates yet.</p>
                <Button size="sm" className="mt-2" onClick={() => handleContinueProcessing(activeSession.id)} disabled={loading}>
                  {loading ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Checking…</> : "Continue checking this file"}
                </Button>
              </div>
            )}

            {resume?.state === "empty" && (
              <p className="text-sm text-muted-foreground">Nothing was recognized from this upload yet.</p>
            )}

            {partialGuidance && (
              <div
                className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-foreground"
                data-migration-outcome="needs-attention"
              >
                <p className="font-medium text-heading">{partialGuidance.headline}</p>
                <p className="mt-1 text-xs text-muted-foreground">{partialGuidance.detail}</p>
              </div>
            )}

            {(resume?.state === "needs_review" || resume?.state === "partially_done") && decisionRecords.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Needs your decision</p>
                <p className="text-xs text-muted-foreground">
                  These source records are still part of this migration. Resolve the underlying issue and try again, or intentionally exclude them — they will not disappear.
                </p>
                {decisionRecords.filter((r) => r.targetEntityType !== "floor_plan").map((r) => {
                  const historical = isHistoricalRecordEligibleError(r.validationErrors);
                  const liveConflict = isLiveAvailabilityConflictError(r.validationErrors);
                  const displayError = (r.validationErrors?.[0] ?? "").replace(`${HISTORICAL_RECORD_ELIGIBLE}: `, "");
                  const canRetry = !!r.normalizedPayload && (r.status === "needs_review" || r.status === "conflict");
                  const matchLine = duplicateLikelyMatchLine({
                    matchType: r.matchType,
                    matchedEntityId: r.matchedEntityId,
                    matchConfidence: r.matchConfidence,
                    matchedEntityLabel: r.matchedEntityId ? (vendorMatchLabels[r.matchedEntityId] ?? null) : null,
                    targetEntityType: r.targetEntityType,
                  });
                  return (
                  <div key={r.id} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-heading">
                        {recordHeadline(r)}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2">
                        <StatusBadge
                          status={r.status}
                          validationErrors={r.validationErrors}
                          hasNormalizedPayload={!!r.normalizedPayload}
                        />
                        {matchLine && <span className="text-[11px] text-muted-foreground">{matchLine}</span>}
                        {displayError && <span className="text-[11px] text-muted-foreground">{displayError}</span>}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => handleDecision(activeSession.id, r.id, "reject")} disabled={loading}>Don&apos;t bring this over</Button>
                      {historical ? (
                        <Button size="sm" onClick={() => handleDecision(activeSession.id, r.id, "approve_historical")} disabled={loading}>
                          {HISTORICAL_RECORD_LABEL}
                        </Button>
                      ) : r.status !== "needs_review" && !liveConflict ? (
                        <Button size="sm" onClick={() => handleDecision(activeSession.id, r.id, "approve")} disabled={loading}>Import anyway</Button>
                      ) : canRetry ? (
                        <div className="flex flex-col items-end gap-2">
                          {displayError.includes("HELD:") ? (
                            <form
                              className="flex flex-wrap items-center justify-end gap-2"
                              onSubmit={(event) => {
                                event.preventDefault();
                                const eventId = String(new FormData(event.currentTarget).get("eventId") ?? "");
                                startLoading(async () => {
                                  const result = await assignFinancialTargetAction(activeSession.id, r.id, { eventId }, scopeVenue);
                                  if (!result.ok) toast.error(result.message);
                                  openSession(activeSession.id);
                                });
                              }}
                            >
                              <input name="eventId" placeholder="Event id" className="h-8 w-40 rounded-md border border-border px-2 text-xs" />
                              <Button size="sm" type="submit" disabled={loading}>Use this event</Button>
                              <Button
                                size="sm"
                                type="button"
                                variant="outline"
                                disabled={loading}
                                onClick={() => {
                                  startLoading(async () => {
                                    const result = await assignFinancialTargetAction(activeSession.id, r.id, { clientLevel: true }, scopeVenue);
                                    if (!result.ok) toast.error(result.message);
                                    openSession(activeSession.id);
                                  });
                                }}
                              >
                                Keep on the client
                              </Button>
                            </form>
                          ) : null}
                          <Button size="sm" onClick={() => handleRetryRecord(activeSession.id, r.id)} disabled={loading}>Try again</Button>
                        </div>
                      ) : (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}

            {pendingCommitCount > 0 && (resume?.state === "ready_to_commit" || resume?.state === "partially_done" || resume?.state === "needs_review") && (
              <div className="flex items-center justify-between rounded-lg border border-dashed border-border p-3">
                <p className="text-xs text-muted-foreground">
                  Historical records import quietly — no invite emails, no automated messages, no "new lead" alerts. They'll simply appear in Hello to Cheers.
                </p>
                <Button size="sm" className="shrink-0" onClick={() => handleCommit(activeSession.id)} disabled={loading || pendingCommitCount === 0}>
                  {loading ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Importing…</> : <><CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />Import {pendingCommitCount} record{pendingCommitCount === 1 ? "" : "s"}</>}
                </Button>
              </div>
            )}

            {resume?.state === "done" && (
              <div className="rounded-lg border border-success/30 bg-success/5 p-3 text-sm text-foreground space-y-2">
                <p>Everything from this file has been resolved — {outcomeSentence(resume.summary)}.</p>
                <p className="text-xs text-muted-foreground">
                  Nothing was emailed, invited, or charged. Find booked clients under All Bookings, past clients under Past, events on Calendar, and continue from{" "}
                  <Link href={BRING_YOUR_BUSINESS_ROUTES.guidedExperience} className="font-medium text-primary hover:underline">
                    Bring Your Business
                  </Link>
                  .
                </p>
              </div>
            )}

            {(resume?.state === "done" || resume?.state === "partially_done") &&
              (activeSession?.status === "committed" || activeSession?.status === "partially_committed" || activeSession?.status === "failed") &&
              (resume.summary.counts.committed > 0) && (
              <div className="space-y-3 rounded-lg border border-dashed border-border p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-heading">Import cleanup</p>
                    <p className="text-xs text-muted-foreground">
                      Remove records this import created. Ready-to-remove rows go first; warned rows need your choice;
                      blocked rows stay with a clear next step. This is not a full Undo.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={cleanupWorking || loading}
                    onClick={() => handlePreviewCleanup(activeSession.id)}
                  >
                    {cleanupWorking && !cleanupPreview ? (
                      <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Reviewing…</>
                    ) : (
                      "Review what can be removed"
                    )}
                  </Button>
                </div>

                {cleanupPreview && (
                  <div className="space-y-2 text-xs">
                    <p className="text-foreground">
                      {cleanupPreview.eligibleCount} ready · {cleanupPreview.overridableCount} need your choice · {cleanupPreview.blockedCount} blocked · {cleanupPreview.alreadyGoneCount} already gone
                    </p>
                    {cleanupPreview.warnings.map((w) => (
                      <p key={w} className="text-muted-foreground">{w}</p>
                    ))}
                    <div className="max-h-64 space-y-2 overflow-y-auto rounded border border-border bg-muted/10 p-2">
                      {cleanupPreview.targets.map((t) => {
                        const selected = cleanupOverrides.has(t.recordId);
                        return (
                          <div key={t.recordId} className="space-y-1 border-b border-border/60 pb-2 last:border-0 last:pb-0">
                            <div className="flex items-start gap-2">
                              {t.disposition === "overridable" ? (
                                <input
                                  type="checkbox"
                                  className="mt-0.5"
                                  checked={selected}
                                  onChange={() => toggleCleanupOverride(t.recordId)}
                                  aria-label={`Also remove ${t.label}`}
                                />
                              ) : (
                                <span className="mt-0.5 w-3.5 shrink-0" />
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-foreground">
                                  <span className="font-medium">{t.label}</span>
                                  <span className="text-muted-foreground"> · {t.entityType}</span>
                                </p>
                                <p className="text-muted-foreground">{t.reason}</p>
                                {t.consequences.length > 0 && selected && (
                                  <ul className="mt-1 list-disc pl-4 text-amber-700 dark:text-amber-400">
                                    {t.consequences.map((c) => <li key={c}>{c}</li>)}
                                  </ul>
                                )}
                                {t.disposition === "blocked" && (
                                  <p className="mt-0.5 text-amber-700 dark:text-amber-400">Next: {t.nextStep}</p>
                                )}
                              </div>
                              <span className={
                                t.disposition === "eligible" ? "text-success shrink-0"
                                  : t.disposition === "already_gone" ? "text-muted-foreground shrink-0"
                                  : t.disposition === "overridable" ? "text-amber-600 shrink-0"
                                  : "text-destructive shrink-0"
                              }>
                                {t.disposition === "eligible" ? "Ready"
                                  : t.disposition === "already_gone" ? "Gone"
                                  : t.disposition === "overridable" ? (selected ? "Will remove" : "Your choice")
                                  : "Blocked"}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="ghost" disabled={cleanupWorking} onClick={() => { setCleanupPreview(null); setCleanupOverrides(new Set()); }}>
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={cleanupWorking || (cleanupPreview.eligibleCount + cleanupOverrides.size) === 0}
                        onClick={() => handleExecuteCleanup(activeSession.id)}
                      >
                        {cleanupWorking ? (
                          <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Removing…</>
                        ) : (
                          `Remove ${cleanupPreview.eligibleCount + cleanupOverrides.size}`
                        )}
                      </Button>
                    </div>
                  </div>
                )}

                {cleanupResult && (
                  <div className="space-y-1 text-xs text-foreground">
                    <p>{cleanupResult.summary}</p>
                    <p className="text-muted-foreground">
                      {cleanupResult.deleted} removed · {cleanupResult.blocked} blocked · {cleanupResult.skipped} left as chosen · {cleanupResult.failed} failed · {cleanupResult.alreadyGone} already gone
                    </p>
                    {cleanupResult.items.filter((i) => i.outcome === "failed" || i.outcome === "blocked").slice(0, 12).map((i) => (
                      <p key={`${i.entityId}-${i.outcome}`} className="text-muted-foreground">
                        {i.label ?? i.entityType}: {i.message}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {venueId && allowsImport && showFloorPlans ? (
        <FloorPlanMigrationImport
          venueId={venueId}
          sourceKey={importSourceKey}
          onSessionReady={(id) => {
            setActiveSessionId(id);
            openSession(id);
            refreshSessions();
          }}
          activeSessionId={activeSessionId}
          floorPlanRecords={decisionRecords.filter((r) => r.targetEntityType === "floor_plan")}
        />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{IMPORT_HISTORY_COPY.title}</CardTitle>
          <CardDescription>{IMPORT_HISTORY_COPY.description}</CardDescription>
        </CardHeader>
        <CardContent>
          {sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{IMPORT_HISTORY_COPY.empty}</p>
          ) : (
            <div className="space-y-1.5">
              {sessions.map((s) => {
                const profile = sourceProfiles.find((p) => p.key === s.sourceKey);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => openSession(s.id)}
                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted/20 ${s.id === activeSessionId ? "border-primary" : "border-border"}`}
                  >
                    <span>
                      <span className="font-medium text-heading">
                        {sourceHistoryLabel(profile, s.sourceKey)}
                      </span>
                      <span className="ml-2 text-xs text-muted-foreground">{new Date(s.createdAt).toLocaleDateString()}</span>
                    </span>
                    <SessionListBadge session={s} />
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatusPill({ state, session }: { state: SessionResumeState; session: MigrationSession }) {
  const { label, tone } = humanStatus(state, session);
  return <Badge variant={tone}>{label}</Badge>;
}

/**
 * The history list can't afford a resume-state fetch per row up front (N
 * sessions -> N calls) — it renders directly from the already-loaded
 * MigrationSession.status, mapped to the same plain-language vocabulary
 * humanStatus() uses for the open session, just without the extra
 * "ready to commit vs. needs review" nuance that requires per-record
 * counts. Opening a session (openSession) always fetches the precise
 * resume state for the detail view above.
 */
function SessionListBadge({ session }: { session: MigrationSession }) {
  const map: Record<MigrationSession["status"], { label: string; tone: "success" | "warning" | "destructive" | "outline" }> = {
    uploaded: { label: "Uploaded — not yet reviewed", tone: "outline" },
    recognizing: { label: "Processing…", tone: "outline" },
    mapping: { label: "Processing…", tone: "outline" },
    validating: { label: "Processing…", tone: "outline" },
    ready_for_review: { label: "Needs your attention", tone: "warning" },
    committing: { label: "Importing…", tone: "outline" },
    committed: { label: "Complete", tone: "success" },
    partially_committed: { label: "Partly imported", tone: "warning" },
    failed: { label: "Something went wrong", tone: "destructive" },
    abandoned: { label: "Stopped", tone: "outline" },
  };
  const m = map[session.status] ?? { label: session.status, tone: "outline" as const };
  return <Badge variant={m.tone}>{m.label}</Badge>;
}
