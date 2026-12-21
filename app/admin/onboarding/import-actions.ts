"use server";

/**
 * White-Glove Migration (Hospitality Success Platform §2.2a step 4) — the
 * staff-facing counterpart to app/(app)/settings/import/actions.ts. Same
 * wizard UI (components/settings/import-wizard.tsx), same validation, same
 * duplicate detection, same batch tracking — the only difference is the
 * venue is an explicit parameter (an HQ admin has no venue of their own)
 * and every write goes through createAdminClient() (service_role), gated
 * by requireAdminUser() inside each *ForVenue service function this calls.
 * "One migration engine, one data model, two entry points" — not a second
 * implementation.
 */
import { revalidatePath } from "next/cache";

import { createAdminClient } from "@/integrations/supabase/admin";
import { requireAdminUser } from "@/lib/hq/crm-service";
import { getOnboardingEngagement } from "@/lib/hq/onboarding-service";
import { commitImportedClientAndEvent, classifyClientImportRow } from "@/lib/clients/import-booked-client";
import { listImportClientEventRecordsForVenue } from "@/lib/clients/service";
import { isPastEventDate } from "@/lib/migration/historical-record";
import {
  type PersonMatchAction,
} from "@/lib/import/match-policy";
import {
  classifyClientEventMatch,
  clientEventMatchSkipMessage,
  incomingClientEventFromInput,
  importMatchRecordFromIncomingClient,
  importedClientIdentityDecision,
  rememberCreatedImportClientEvent,
  resolveConfirmedClientEventAction,
  type ClientEventMatchRecord,
} from "@/lib/import/client-event-match";
import {
  classifyVendorMatch,
  incomingVendorFromInput,
  importMatchRecordFromIncomingVendor,
  rememberCreatedImportVendor,
  resolveConfirmedVendorAction,
  vendorMatchSkipMessage,
  type VendorMatchRecord,
} from "@/lib/import/vendor-match";
import {
  classifyVenueControlledMatch,
  importedLeadIdentityDecision,
  incomingPersonFromLeadInput,
  importMatchRecordFromIncoming,
  rememberCreatedImportLead,
  resolveImportMatchAction,
  venueMatchSkipMessage,
  type ImportMatchRecord,
} from "@/lib/import/venue-controlled-match";
import { normalizeImportAmount, normalizeImportDate } from "@/lib/import/preview-integrity";
import { IMPORTED_TOUR_STAGE_NOTICE, importedLeadStatusHold, parseImportedLeadSalesStage } from "@/lib/import/lead-import";
import { resolveSpaceId } from "@/lib/migration/resolve-refs";
import { evaluateCutoverPrerequisites } from "@/lib/setup-hub/bring-your-business";
import { createLeadForVenue, listImportMatchRecordsForVenue } from "@/lib/leads/service";
import {
  createVendorForVenue,
  findGlobalVendorImportCandidates,
  listImportVendorRecordsForVenue,
} from "@/lib/vendors/service";
import {
  createItemForVenue, findActiveDuplicateInventoryItemForVenue,
  getCategoriesForVenue, createCategoryForVenue,
} from "@/lib/inventory/service";
import {
  addPackageItemsForVenue, createPackageForVenue, findActiveDuplicatePackageForVenue,
} from "@/lib/packages/service";
import { acceptCreatedImportRow, createImportBatchForVenue, finalizeImportBatch } from "@/lib/import/batches";
import { decideHistoricalImportDuplicate, haltUntrackedHistoricalImport } from "@/lib/import/historical-guard";
import {
  catalogNameWithinFileKey,
  normalizeImportVendorPricingTier,
} from "@/lib/import/preview-integrity";
import type { ClientInput } from "@/lib/clients/types";
import type { InventoryItemInput, InventoryShape } from "@/lib/inventory/types";
import type { LeadInput } from "@/lib/leads/types";
import type { PackageInput } from "@/lib/packages/types";
import type { VendorInput } from "@/lib/vendors/types";
import type { InventoryImportRow, PackageImportRow } from "@/lib/import/utils";
import type { ImportResult } from "@/lib/import/types";
import { DISPLAY_SHAPES } from "@/components/floor-plan/floor-plan-shapes";

function normalizeShape(raw: string): InventoryShape | null {
  const v = raw.trim().toLowerCase().replace(/\s+/g, "_");
  return (DISPLAY_SHAPES as string[]).includes(v) ? (v as InventoryShape) : null;
}

async function engagementIdFor(venueId: string): Promise<string | null> {
  const engagement = await getOnboardingEngagement(venueId);
  return engagement?.id ?? null;
}

export async function importCouplesForVenueAction(
  venueId: string,
  rows: ClientInput[],
  sourceLabel?: string,
  matchActions?: Array<PersonMatchAction | null>,
): Promise<ImportResult> {
  const actor = await requireAdminUser();
  if (!actor) return { imported: 0, errors: [{ row: 0, message: "Not signed in as an HQ admin.", kind: "error" }], batchId: null };

  const errors: ImportResult["errors"] = [];
  const createdIds: string[] = [];
  const admin = createAdminClient();
  const tracked = haltUntrackedHistoricalImport(
    venueId,
    await createImportBatchForVenue(admin, venueId, "couples", sourceLabel ?? null, rows.length, actor.userId, await engagementIdFor(venueId)),
  );
  if (!tracked.ok) return tracked.result;
  const batchId = tracked.batchId;
  const existing = await listImportClientEventRecordsForVenue(venueId);
  const priorInFile: ClientEventMatchRecord[] = [];
  const [{ count: spacesCount }, { data: rules }] = await Promise.all([
    admin.from("venue_spaces").select("id", { count: "exact", head: true }).eq("venue_id", venueId).eq("is_active", true),
    admin.from("venue_capacity_rules").select("max_simultaneous_events").eq("venue_id", venueId)
      .maybeSingle<{ max_simultaneous_events: number }>(),
  ]);
  const cutover = evaluateCutoverPrerequisites({
    spacesCount: spacesCount ?? 0,
    hasCapacityRules: !!rules,
    maxSimultaneousEvents: rules?.max_simultaneous_events ?? 1,
  });
  const requiresSpace = (rules?.max_simultaneous_events ?? 1) >= 2;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.firstName?.trim() || !row.lastName?.trim()) {
      errors.push({ row: i + 1, message: "Missing required fields: first name, last name", kind: "skipped" });
      continue;
    }
    const eventDateNorm = normalizeImportDate(row.eventDate ?? "");
    const endDateNorm = normalizeImportDate(row.endDate ?? "");
    if (!eventDateNorm.ok) {
      errors.push({ row: i + 1, message: eventDateNorm.message, kind: "error" });
      continue;
    }
    if (!endDateNorm.ok) {
      errors.push({ row: i + 1, message: endDateNorm.message, kind: "error" });
      continue;
    }
    const normalizedRow: ClientInput = {
      ...row,
      eventDate: eventDateNorm.value ?? "",
      endDate: endDateNorm.value ?? "",
    };
    if (row.guestCount?.trim() && !/^\d+$/.test(row.guestCount.trim())) {
      errors.push({ row: i + 1, message: `Guest count must be a whole number (got "${row.guestCount.trim()}").`, kind: "error" });
      continue;
    }
    if (!cutover.readyForDatedEvents && normalizedRow.eventDate && !isPastEventDate(normalizedRow.eventDate)) {
      errors.push({ row: i + 1, message: cutover.message ?? "Add Event Spaces before importing dated Events.", kind: "error" });
      continue;
    }
    const incoming = incomingClientEventFromInput(normalizedRow);
    const match = classifyClientEventMatch(incoming, existing, priorInFile);
    const action = resolveConfirmedClientEventAction(match, matchActions?.[i] ?? null);
    priorInFile.push(importMatchRecordFromIncomingClient(incoming, i + 1));
    if (action === "held" || action === "skip" || action === "use_existing") {
      errors.push({
        row: i + 1,
        message: clientEventMatchSkipMessage(match, action),
        kind: "skipped",
      });
      continue;
    }
    try {
      const raw = (normalizedRow.spaceId ?? "").trim();
      let spaceId = "";
      let spaceError: string | null = null;
      if (raw) {
        const uuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
        const resolved = await resolveSpaceId(admin, venueId, uuidLike ? raw : null, uuidLike ? null : raw);
        if (!resolved.ok) spaceError = resolved.error;
        else spaceId = resolved.spaceId ?? "";
      }
      const classified = classifyClientImportRow({
        eventDate: normalizedRow.eventDate,
        bookingStatus: normalizedRow.bookingStatus,
        spaceId,
        requiresSpace,
        spaceResolutionError: spaceError,
      });
      if (classified.kind === "hold") {
        errors.push({ row: i + 1, message: classified.message, kind: "error" });
        continue;
      }
      const result = await commitImportedClientAndEvent({
        supabase: admin,
        venueId,
        input: {
          ...normalizedRow,
          spaceId,
          identityDecision: importedClientIdentityDecision(match, action),
        },
        classification: classified,
        existingClientId: action === "create_same_person" ? match.matchedClientId : null,
        isAdmin: true,
        allowAdditionalEvent: action === "create_same_person",
      });
      if (!result.ok) {
        errors.push({ row: i + 1, message: result.message, kind: "error" });
        continue;
      }
      rememberCreatedImportClientEvent(
        existing,
        incoming,
        i + 1,
        result.clientId,
        result.eventId,
        match.relationshipId,
      );
      if (action === "create_same_person") {
        createdIds.push(result.eventId);
        continue;
      }
      const accepted = await acceptCreatedImportRow({
        entityType: "couples",
        batchId,
        createdId: result.clientId,
        venueId,
        rowNumber: i + 1,
        client: admin,
      });
      if (accepted.accepted) createdIds.push(result.clientId);
      else errors.push(accepted.error);
    } catch (e) {
      errors.push({ row: i + 1, message: e instanceof Error ? e.message : "Unknown error", kind: "error" });
    }
  }
  const skipped = errors.filter((e) => e.kind === "skipped").length;
  await finalizeImportBatch(batchId, { imported: createdIds.length, skipped, errors: errors.length - skipped }, admin);
  if (createdIds.length > 0) revalidatePath(`/admin/onboarding/${venueId}`);
  return { imported: createdIds.length, errors, batchId };
}

export async function importLeadsForVenueAction(
  venueId: string,
  rows: LeadInput[],
  sourceLabel?: string,
  matchActions?: Array<PersonMatchAction | null>,
): Promise<ImportResult> {
  const actor = await requireAdminUser();
  if (!actor) return { imported: 0, errors: [{ row: 0, message: "Not signed in as an HQ admin.", kind: "error" }], batchId: null };

  const errors: ImportResult["errors"] = [];
  const createdIds: string[] = [];
  let importedTourStage = false;
  const admin = createAdminClient();
  const tracked = haltUntrackedHistoricalImport(
    venueId,
    await createImportBatchForVenue(admin, venueId, "leads", sourceLabel ?? null, rows.length, actor.userId, await engagementIdFor(venueId)),
  );
  if (!tracked.ok) return tracked.result;
  const batchId = tracked.batchId;
  const existing = await listImportMatchRecordsForVenue(venueId);
  const priorInFile: ImportMatchRecord[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.firstName?.trim() || !row.lastName?.trim()) {
      errors.push({ row: i + 1, message: "Missing required fields: first name, last name", kind: "skipped" });
      continue;
    }

    const eventDateNorm = normalizeImportDate(row.eventDate ?? "");
    if (!eventDateNorm.ok) {
      errors.push({ row: i + 1, message: eventDateNorm.message, kind: "error" });
      continue;
    }
    const followUpNorm = normalizeImportDate(row.followUpDate ?? "");
    if (!followUpNorm.ok) {
      errors.push({ row: i + 1, message: followUpNorm.message, kind: "error" });
      continue;
    }

    const budgetNorm = normalizeImportAmount(row.estimatedBudget ?? "");
    if (!budgetNorm.ok) {
      errors.push({ row: i + 1, message: budgetNorm.message, kind: "error" });
      continue;
    }
    if (row.guestCount?.trim() && !/^\d+$/.test(row.guestCount.trim())) {
      errors.push({ row: i + 1, message: `Guest count must be a whole number (got "${row.guestCount.trim()}").`, kind: "error" });
      continue;
    }
    const normalizedLead: LeadInput = {
      ...row,
      eventDate: eventDateNorm.value ?? "",
      followUpDate: followUpNorm.value ?? "",
      estimatedBudget: budgetNorm.value,
    };

    const statusHold = importedLeadStatusHold(normalizedLead.salesStage);
    if (statusHold) {
      errors.push({ row: i + 1, message: statusHold, kind: "error" });
      continue;
    }

    const incoming = incomingPersonFromLeadInput(normalizedLead);
    const match = classifyVenueControlledMatch(incoming, existing, priorInFile);
    const action = resolveImportMatchAction(match, matchActions?.[i] ?? null);
    priorInFile.push(importMatchRecordFromIncoming(incoming, i + 1));
    if (action === "held" || action === "skip" || action === "use_existing") {
      errors.push({
        row: i + 1,
        message: venueMatchSkipMessage(match, action),
        kind: "skipped",
      });
      continue;
    }
    try {
      const result = await createLeadForVenue(venueId, {
        ...normalizedLead,
        identityDecision: importedLeadIdentityDecision(match, action),
      });
      if (result.ok) {
        rememberCreatedImportLead(
          existing,
          incoming,
          i + 1,
          result.leadId,
          result.relationshipId ?? match.relationshipId,
        );
        const accepted = await acceptCreatedImportRow({
          entityType: "leads",
          batchId,
          createdId: result.leadId,
          venueId,
          rowNumber: i + 1,
          client: admin,
        });
        if (accepted.accepted) {
          createdIds.push(result.leadId);
          if (parseImportedLeadSalesStage(normalizedLead.salesStage).kind === "tour") importedTourStage = true;
        } else errors.push(accepted.error);
      } else {
        const msg = "message" in result ? result.message : "errors" in result ? Object.values(result.errors ?? {}).join(", ") : "Unknown error";
        errors.push({ row: i + 1, message: msg ?? "Unknown error", kind: "error" });
      }
    } catch (e) {
      errors.push({ row: i + 1, message: e instanceof Error ? e.message : "Unknown error", kind: "error" });
    }
  }
  const skipped = errors.filter((e) => e.kind === "skipped").length;
  await finalizeImportBatch(batchId, { imported: createdIds.length, skipped, errors: errors.length - skipped }, admin);
  if (createdIds.length > 0) revalidatePath(`/admin/onboarding/${venueId}`);
  return {
    imported: createdIds.length,
    errors,
    batchId,
    notice: importedTourStage ? IMPORTED_TOUR_STAGE_NOTICE : null,
  };
}

export async function importVendorsForVenueAction(
  venueId: string,
  rows: VendorInput[],
  sourceLabel?: string,
  matchActions?: Array<PersonMatchAction | null>,
): Promise<ImportResult> {
  const actor = await requireAdminUser();
  if (!actor) return { imported: 0, errors: [{ row: 0, message: "Not signed in as an HQ admin.", kind: "error" }], batchId: null };

  const errors: ImportResult["errors"] = [];
  const createdIds: string[] = [];
  const admin = createAdminClient();
  const tracked = haltUntrackedHistoricalImport(
    venueId,
    await createImportBatchForVenue(admin, venueId, "vendors", sourceLabel ?? null, rows.length, actor.userId, await engagementIdFor(venueId)),
  );
  if (!tracked.ok) return tracked.result;
  const batchId = tracked.batchId;
  const venueVendors = await listImportVendorRecordsForVenue(venueId);
  const globals = await findGlobalVendorImportCandidates(
    rows.map((row) => row.email ?? ""),
    rows.map((row) => row.businessName),
    new Set(venueVendors.map((row) => row.vendorId)),
    venueId,
  );
  const existing: VendorMatchRecord[] = [...venueVendors, ...globals];
  const priorInFile: VendorMatchRecord[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.businessName?.trim()) {
      errors.push({ row: i + 1, message: "Missing required field: business name", kind: "skipped" });
      continue;
    }
    const tierNorm = normalizeImportVendorPricingTier(row.pricingTier ?? "");
    if (!tierNorm.ok) {
      errors.push({ row: i + 1, message: tierNorm.message, kind: "error" });
      continue;
    }
    const normalizedVendor = { ...row, pricingTier: tierNorm.value };
    const incoming = incomingVendorFromInput(normalizedVendor);
    const match = classifyVendorMatch(incoming, existing, priorInFile);
    const action = resolveConfirmedVendorAction(match, matchActions?.[i] ?? null);
    priorInFile.push(importMatchRecordFromIncomingVendor(incoming, i + 1));
    if (action === "held" || action === "skip") {
      errors.push({
        row: i + 1,
        message: vendorMatchSkipMessage(match, action),
        kind: "skipped",
      });
      continue;
    }
    try {
      const confirmed = action === "use_existing" && match.matchedVendorId
        ? { action: "use_existing" as const, vendorId: match.matchedVendorId }
        : { action: "create_new" as const };
      const result = await createVendorForVenue(venueId, normalizedVendor, confirmed);
      if (result.ok) {
        rememberCreatedImportVendor(existing, incoming, i + 1, result.vendorId, null, true);
        if (action === "use_existing") {
          createdIds.push(result.vendorId);
          continue;
        }
        const accepted = await acceptCreatedImportRow({
          entityType: "vendors",
          batchId,
          createdId: result.vendorId,
          venueId,
          rowNumber: i + 1,
          client: admin,
        });
        if (accepted.accepted) createdIds.push(result.vendorId);
        else errors.push(accepted.error);
      } else {
        const msg = "message" in result ? result.message : "errors" in result ? Object.values(result.errors ?? {}).join(", ") : "Unknown error";
        errors.push({ row: i + 1, message: msg || "Unknown error", kind: "error" });
      }
    } catch (e) {
      const msg =
        e instanceof Error
          ? e.message
          : e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string"
            ? (e as { message: string }).message
            : "Unknown error";
      errors.push({ row: i + 1, message: msg, kind: "error" });
    }
  }
  const skipped = errors.filter((e) => e.kind === "skipped").length;
  await finalizeImportBatch(batchId, { imported: createdIds.length, skipped, errors: errors.length - skipped }, admin);
  if (createdIds.length > 0) revalidatePath(`/admin/onboarding/${venueId}`);
  return { imported: createdIds.length, errors, batchId };
}

export async function importInventoryForVenueAction(venueId: string, rows: InventoryImportRow[], sourceLabel?: string): Promise<ImportResult> {
  const actor = await requireAdminUser();
  if (!actor) return { imported: 0, errors: [{ row: 0, message: "Not signed in as an HQ admin.", kind: "error" }], batchId: null };

  const errors: ImportResult["errors"] = [];
  const createdIds: string[] = [];
  const admin = createAdminClient();
  const tracked = haltUntrackedHistoricalImport(
    venueId,
    await createImportBatchForVenue(admin, venueId, "inventory", sourceLabel ?? null, rows.length, actor.userId, await engagementIdFor(venueId)),
  );
  if (!tracked.ok) return tracked.result;
  const batchId = tracked.batchId;
  const seenInventoryKeys = new Set<string>();

  const existingCategories = await getCategoriesForVenue(venueId);
  const categoryIdByName = new Map(existingCategories.map((c) => [c.name.toLowerCase(), c.id]));

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.name.trim()) {
      errors.push({ row: i + 1, message: "Missing required field: item name", kind: "skipped" });
      continue;
    }
    const withinKey = catalogNameWithinFileKey(row.name);
    if (withinKey) {
      if (seenInventoryKeys.has(withinKey)) {
        errors.push({ row: i + 1, message: "Skipped — duplicate of an earlier row in this same file (same name)", kind: "skipped" });
        continue;
      }
      seenInventoryKeys.add(withinKey);
    }
    const dup = await decideHistoricalImportDuplicate(
      i + 1,
      () => findActiveDuplicateInventoryItemForVenue(venueId, row.name),
      "Skipped — matches an item already in this venue's inventory",
    );
    if (dup.action !== "create") {
      errors.push(dup.error);
      continue;
    }
    try {
      let categoryId: string | null = null;
      const categoryName = row.categoryName.trim();
      if (categoryName) {
        const key = categoryName.toLowerCase();
        categoryId = categoryIdByName.get(key) ?? null;
        if (!categoryId) {
          const created = await createCategoryForVenue(venueId, categoryName);
          if (created.ok) {
            categoryId = created.categoryId;
            categoryIdByName.set(key, categoryId);
          }
        }
      }
      const input: InventoryItemInput = {
        name: row.name.trim(),
        categoryId,
        quantityAvailable: parseInt(row.quantityAvailable, 10) || 0,
        width: row.width.trim() ? parseFloat(row.width) : null,
        length: row.length.trim() ? parseFloat(row.length) : null,
        height: row.height.trim() ? parseFloat(row.height) : null,
        shape: row.shape.trim() ? normalizeShape(row.shape) : null,
        color: row.color.trim() || null,
        printableName: row.printableName.trim() || null,
        availableForFloorPlans: true,
      };
      const result = await createItemForVenue(venueId, input);
      if (result.ok) {
        const accepted = await acceptCreatedImportRow({
          entityType: "inventory",
          batchId,
          createdId: result.itemId,
          venueId,
          rowNumber: i + 1,
          client: admin,
        });
        if (accepted.accepted) createdIds.push(result.itemId);
        else errors.push(accepted.error);
      } else {
        errors.push({ row: i + 1, message: "message" in result ? (result.message ?? "Unknown error") : "Unknown error", kind: "error" });
      }
    } catch (e) {
      errors.push({ row: i + 1, message: e instanceof Error ? e.message : "Unknown error", kind: "error" });
    }
  }
  const skipped = errors.filter((e) => e.kind === "skipped").length;
  await finalizeImportBatch(batchId, { imported: createdIds.length, skipped, errors: errors.length - skipped }, admin);
  if (createdIds.length > 0) revalidatePath(`/admin/onboarding/${venueId}`);
  return { imported: createdIds.length, errors, batchId };
}

export async function importPackagesForVenueAction(venueId: string, rows: PackageImportRow[], sourceLabel?: string): Promise<ImportResult> {
  const actor = await requireAdminUser();
  if (!actor) return { imported: 0, errors: [{ row: 0, message: "Not signed in as an HQ admin.", kind: "error" }], batchId: null };

  const errors: ImportResult["errors"] = [];
  const createdIds: string[] = [];
  const admin = createAdminClient();
  const tracked = haltUntrackedHistoricalImport(
    venueId,
    await createImportBatchForVenue(admin, venueId, "packages", sourceLabel ?? null, rows.length, actor.userId, await engagementIdFor(venueId)),
  );
  if (!tracked.ok) return tracked.result;
  const batchId = tracked.batchId;
  const seenPackageKeys = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.name.trim()) {
      errors.push({ row: i + 1, message: "Missing required field: package name", kind: "skipped" });
      continue;
    }
    const withinKey = catalogNameWithinFileKey(row.name);
    if (withinKey) {
      if (seenPackageKeys.has(withinKey)) {
        errors.push({ row: i + 1, message: "Skipped — duplicate of an earlier row in this same file (same name)", kind: "skipped" });
        continue;
      }
      seenPackageKeys.add(withinKey);
    }
    const shell: PackageInput = {
      name: row.name,
      description: row.description,
      basePrice: row.basePrice,
      category: row.category,
      isActive: row.isActive,
    };
    const includedItems = row.includedItems ?? [];
    const dup = await decideHistoricalImportDuplicate(
      i + 1,
      () => findActiveDuplicatePackageForVenue(venueId, row.name),
      "Skipped — matches a package this venue already offers",
    );
    if (dup.action !== "create") {
      errors.push(dup.error);
      continue;
    }
    try {
      const result = await createPackageForVenue(venueId, shell);
      if (result.ok) {
        if (includedItems.length > 0) {
          const itemsResult = await addPackageItemsForVenue(venueId, result.packageId, includedItems);
          if (!itemsResult.ok) {
            errors.push({
              row: i + 1,
              message: itemsResult.message ?? "Package created but included items could not be saved.",
              kind: "error",
            });
          }
        }
        const accepted = await acceptCreatedImportRow({
          entityType: "packages",
          batchId,
          createdId: result.packageId,
          venueId,
          rowNumber: i + 1,
          client: admin,
        });
        if (accepted.accepted) createdIds.push(result.packageId);
        else errors.push(accepted.error);
      } else {
        const msg = "message" in result ? result.message : "errors" in result ? Object.values(result.errors ?? {}).join(", ") : "Unknown error";
        errors.push({ row: i + 1, message: msg ?? "Unknown error", kind: "error" });
      }
    } catch (e) {
      errors.push({ row: i + 1, message: e instanceof Error ? e.message : "Unknown error", kind: "error" });
    }
  }
  const skipped = errors.filter((e) => e.kind === "skipped").length;
  await finalizeImportBatch(batchId, { imported: createdIds.length, skipped, errors: errors.length - skipped }, admin);
  if (createdIds.length > 0) revalidatePath(`/admin/onboarding/${venueId}`);
  return { imported: createdIds.length, errors, batchId };
}
