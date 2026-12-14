/**
 * Availability application service. Server-only.
 */
import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import * as repo from "@/lib/availability/repository";
import type {
  AvailabilityActionResult,
  AvailabilityStatus,
  CalendarBlock,
  CalendarBlockInput,
  CreateHoldResult,
  CreateSpaceResult,
  DateHold,
  DateHoldInput,
  DateHoldUpdateInput,
  SpaceInput,
  VenueCapacityRules,
  VenueSpace,
} from "@/lib/availability/types";
import { getCurrentVenue } from "@/lib/venue/service";
import { validateScheduleItemTimes } from "@/lib/calendar/schedule-item-times";
import { isLegacyOnlyManualScheduleType } from "@/lib/calendar/venue-calendar-scope";
import {
  isAppointmentCatalogBuiltinKey,
  resolveScheduleCatalogWrite,
} from "@/lib/calendar/schedule-item-catalog";
import {
  getBuiltinScheduleItemType,
  getScheduleItemTypeById,
} from "@/lib/calendar/schedule-item-catalog-repository";
import { isBookingPlaceholder } from "@/lib/availability/types";

function isCatalogOrSystemWritableType(type: import("@/lib/availability/types").ManualScheduleType): boolean {
  return isBookingPlaceholder(type)
    || type === "custom"
    || isAppointmentCatalogBuiltinKey(type);
}

/** After create/update: reschedule Wave 1 hold-release reminders from persisted flags. */
async function syncHoldRemindersAfterWrite(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  venueId: string,
  holdId: string,
  leadId: string | null | undefined,
): Promise<void> {
  const hold = await repo.getHold(supabase, venueId, holdId);
  if (!hold) return;
  const { getVenueTimezone } = await import("@/lib/venue/timezone");
  const { syncHoldReleaseReminders } = await import("@/lib/notifications/hold-reminders");
  const timezone = await getVenueTimezone(supabase, venueId);
  let leadHasEmail: boolean | undefined;
  if (leadId) {
    const { data: lead } = await supabase
      .from("leads")
      .select("email")
      .eq("id", leadId)
      .eq("venue_id", venueId)
      .maybeSingle();
    leadHasEmail = Boolean(
      lead && typeof lead.email === "string" ? lead.email.trim() : "",
    );
  } else {
    leadHasEmail = false;
  }
  await syncHoldReleaseReminders(
    supabase,
    {
      id: hold.id,
      venueId: hold.venueId,
      leadId: hold.leadId,
      status: hold.status,
      expiresAt: hold.expiresAt,
      remindProspectBeforeRelease: hold.remindProspectBeforeRelease,
      remindVenueBeforeRelease: hold.remindVenueBeforeRelease,
    },
    timezone,
    { leadHasEmail },
  );
}

async function gateResolvedBookingEventType(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  args: {
    isBooking: boolean;
    mode: "create" | "update";
    previousEventType?: string | null;
    nextEventType: string | null | undefined;
  },
): Promise<AvailabilityActionResult> {
  if (!args.isBooking) return { ok: true };
  const { data: venueRow } = await supabase
    .from("venues")
    .select("accepted_inquiry_event_types")
    .eq("id", venueId)
    .maybeSingle<{ accepted_inquiry_event_types: unknown }>();
  const { gateBookingPlaceholderEventType } = await import(
    "@/lib/event-types/assert-accepted"
  );
  const gated = gateBookingPlaceholderEventType({
    isBooking: true,
    mode: args.mode,
    previousEventType: args.previousEventType,
    nextEventType: args.nextEventType,
    acceptedRaw: venueRow?.accepted_inquiry_event_types,
  });
  if (!gated.ok) return { ok: false, message: gated.error };
  return { ok: true };
}

async function withVenue<T>(
  fn: (supabase: Awaited<ReturnType<typeof createClient>>, venueId: string) => Promise<T>,
): Promise<T | AvailabilityActionResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Session expired." };
  return fn(supabase, venue.id);
}

// ---- Spaces -----------------------------------------------------------------

export async function getSpaces(): Promise<VenueSpace[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getSpaces(await createClient(), venue.id);
}

export async function createSpace(input: SpaceInput): Promise<CreateSpaceResult> {
  if (!input.name.trim()) return { ok: false, message: "Space name is required." };
  const result = await withVenue(async (supabase, venueId) => {
    const spaceId = await repo.insertSpace(supabase, venueId, input);
    return { ok: true, spaceId } as CreateSpaceResult;
  });
  return result as CreateSpaceResult;
}

export async function updateSpace_(spaceId: string, input: SpaceInput): Promise<AvailabilityActionResult> {
  if (!input.name.trim()) return { ok: false, message: "Space name is required." };
  const result = await withVenue(async (supabase, venueId) => {
    await repo.updateSpace(supabase, venueId, spaceId, input);
    return { ok: true } as AvailabilityActionResult;
  });
  return result as AvailabilityActionResult;
}

export async function deleteSpace_(spaceId: string): Promise<AvailabilityActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    await repo.deleteSpace(supabase, venueId, spaceId);
    return { ok: true } as AvailabilityActionResult;
  });
  return result as AvailabilityActionResult;
}

// ---- Capacity Rules ---------------------------------------------------------

export async function getCapacityRules(): Promise<VenueCapacityRules | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  return repo.getCapacityRules(await createClient(), venue.id);
}

export async function saveCapacityRules(input: { maxSimultaneousEvents: number; maxSimultaneousTours: number; minTurnaroundHours: number }): Promise<AvailabilityActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    await repo.upsertCapacityRules(supabase, venueId, input);
    return { ok: true } as AvailabilityActionResult;
  });
  return result as AvailabilityActionResult;
}

// ---- Date Holds -------------------------------------------------------------

export async function getHolds(opts?: { leadId?: string; activeOnly?: boolean }): Promise<DateHold[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getHolds(await createClient(), venue.id, opts);
}

type HoldPlacementInput = {
  leadId: string;
  spaceIds?: string[];
  spaceId: string;
  holdDate: string;
  endDate?: string;
  startTime: string;
  endTime: string;
};

function eachInclusiveDate(start: string, end: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${start}T12:00:00`);
  const stop = new Date(`${end}T12:00:00`);
  if (Number.isNaN(cur.getTime()) || Number.isNaN(stop.getTime()) || cur > stop) {
    return start ? [start] : [];
  }
  while (cur <= stop) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, "0");
    const d = String(cur.getDate()).padStart(2, "0");
    out.push(`${y}-${m}-${d}`);
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

async function assertHoldPlacement(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  input: HoldPlacementInput,
  opts?: { excludeHoldId?: string },
): Promise<AvailabilityActionResult> {
  const {
    holdProtectsAvailability,
    holdSpaceIds,
    holdsConflictWithEachOther,
    otherActiveHoldsForPlacement,
  } = await import("@/lib/availability/hold-occupancy");
  const { effectiveMaxSimultaneousEvents } = await import(
    "@/lib/availability/event-occupancy"
  );

  const endDate = input.endDate && input.endDate >= input.holdDate
    ? input.endDate
    : input.holdDate;
  const candidateSpaces = holdSpaceIds({
    spaceIds: input.spaceIds,
    spaceId: input.spaceId,
  });
  const candidate = {
    id: "candidate",
    leadId: input.leadId || null,
    holdDate: input.holdDate,
    endDate,
    startTime: input.startTime || null,
    endTime: input.endTime || null,
    spaceIds: candidateSpaces,
  };

  const rules = await repo.getCapacityRules(supabase, venueId);
  const effectiveMax = effectiveMaxSimultaneousEvents(rules);

  const activeOverlapping = otherActiveHoldsForPlacement(
    (await repo.getHolds(supabase, venueId, { activeOnly: true }))
      .filter((hold) => holdProtectsAvailability(hold)),
    input.holdDate,
    opts?.excludeHoldId,
    endDate,
  );
  for (const other of activeOverlapping) {
    if (holdsConflictWithEachOther(candidate, {
      id: other.id,
      leadId: other.leadId,
      holdDate: other.holdDate,
      endDate: other.endDate,
      startTime: other.startTime,
      endTime: other.endTime,
      spaceIds: other.spaceIds,
    }, effectiveMax)) {
      return {
        ok: false,
        message: "That space and date range overlaps another active hold.",
      };
    }
  }

  const spacesToCheck = candidateSpaces.length > 0 ? candidateSpaces : [undefined];
  for (const date of eachInclusiveDate(input.holdDate, endDate)) {
    for (const spaceId of spacesToCheck) {
      const status = await repo.checkAvailability(supabase, venueId, {
        date,
        startTime: input.startTime || undefined,
        endTime: input.endTime || undefined,
        spaceId,
        type: "event",
        purpose: spaceId ? "booking" : "preferred_date",
        excludeLeadId: input.leadId || undefined,
      });
      const hardEventConflict = status.conflicts.some(
        (c) => c.severity === "error" && (
          c.type === "event_capacity_full"
          || c.type === "event_occupancy"
          || c.type === "space_booked"
          || c.type === "calendar_blocked"
          || c.type === "event_turnaround"
        ),
      );
      if (hardEventConflict) {
        return {
          ok: false,
          message: status.conflicts.find((c) => c.severity === "error")?.message
            ?? "That date is not available for a hold.",
        };
      }
    }
  }

  return { ok: true };
}

async function holdInputWithVenueExpiration<T extends { expiresAt?: string | null }>(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  input: T,
): Promise<T> {
  if (input.expiresAt === undefined) return input;
  const { holdExpirationInstant } = await import("@/lib/availability/hold-expiration");
  const { getVenueTimezone } = await import("@/lib/venue/timezone");
  const timezone = await getVenueTimezone(supabase, venueId);
  return {
    ...input,
    expiresAt: holdExpirationInstant(input.expiresAt, timezone) ?? "",
  };
}

export async function createHold(input: DateHoldInput): Promise<CreateHoldResult> {
  if (!input.holdDate) return { ok: false, message: "Hold date is required." };
  if (!input.title.trim()) return { ok: false, message: "Title is required." };
  const endDate = input.endDate && input.endDate >= input.holdDate
    ? input.endDate
    : input.holdDate;
  if (input.endDate && input.endDate < input.holdDate) {
    return { ok: false, message: "End date must be on or after the start date." };
  }
  const result = await withVenue(async (supabase, venueId) => {
    const resolved = await holdInputWithVenueExpiration(supabase, venueId, {
      ...input,
      endDate,
    });
    const asserted = await assertHoldPlacement(supabase, venueId, resolved);
    if (!asserted.ok) return asserted as CreateHoldResult;
    const holdId = await repo.insertHold(supabase, venueId, resolved);
    await syncHoldRemindersAfterWrite(supabase, venueId, holdId, resolved.leadId);
    const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
    void enqueueGoogleCalendarSync(venueId, "date_hold", holdId, "upsert");
    return { ok: true, holdId } as CreateHoldResult;
  });
  return result as CreateHoldResult;
}

export async function updateHold(holdId: string, input: DateHoldUpdateInput): Promise<AvailabilityActionResult> {
  if (!input.holdDate) return { ok: false, message: "Hold date is required." };
  if (input.endDate && input.endDate < input.holdDate) {
    return { ok: false, message: "End date must be on or after the start date." };
  }
  if (input.title !== undefined && !input.title.trim()) {
    return { ok: false, message: "Title is required." };
  }
  const result = await withVenue(async (supabase, venueId) => {
    const existing = await repo.getHold(supabase, venueId, holdId);
    if (!existing) return { ok: false, message: "Hold not found." } as AvailabilityActionResult;
    const { holdProtectsAvailability } = await import("@/lib/availability/hold-occupancy");
    const currentlyProtects = existing.status === "active" && holdProtectsAvailability(existing);
    // Converted holds stay historical. Expired / released / elapsed-active rows
    // may be reactivated by saving a configuration that will protect again.
    if (existing.status === "converted") {
      return { ok: false, message: "A converted hold cannot be edited. Place a new hold if needed." } as AvailabilityActionResult;
    }
    if (!currentlyProtects && existing.status !== "expired" && existing.status !== "released" && existing.status !== "active") {
      return { ok: false, message: "Only an active or reactivatable hold can be edited." } as AvailabilityActionResult;
    }
    if ((existing.leadId || "") !== (input.leadId || "")) {
      return { ok: false, message: "That hold does not belong to this lead." } as AvailabilityActionResult;
    }
    const endDate = input.endDate && input.endDate >= input.holdDate
      ? input.endDate
      : input.holdDate;
    const resolved = await holdInputWithVenueExpiration(supabase, venueId, {
      ...input,
      endDate,
    });
    if (!currentlyProtects) {
      const expires = resolved.expiresAt?.trim() || null;
      const willProtect = !expires || Date.parse(expires) > Date.now();
      if (!willProtect) {
        return {
          ok: false,
          message: "Set a future auto-release date (or clear it) to reactivate this hold.",
        } as AvailabilityActionResult;
      }
    }
    const asserted = await assertHoldPlacement(supabase, venueId, resolved, { excludeHoldId: holdId });
    if (!asserted.ok) return asserted;
    await repo.updateHold(supabase, venueId, holdId, resolved);
    if (!currentlyProtects) {
      await repo.updateHoldStatus(supabase, venueId, holdId, "active");
    }
    await syncHoldRemindersAfterWrite(supabase, venueId, holdId, resolved.leadId);
    const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
    void enqueueGoogleCalendarSync(venueId, "date_hold", holdId, "upsert");
    return { ok: true } as AvailabilityActionResult;
  });
  return result as AvailabilityActionResult;
}

export async function releaseHold(holdId: string): Promise<AvailabilityActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    await repo.updateHoldStatus(supabase, venueId, holdId, "released");
    const { cancelPendingHoldReleaseReminders } = await import("@/lib/notifications/hold-reminders");
    await cancelPendingHoldReleaseReminders(supabase, holdId);
    const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
    void enqueueGoogleCalendarSync(venueId, "date_hold", holdId, "delete");
    return { ok: true } as AvailabilityActionResult;
  });
  return result as AvailabilityActionResult;
}

export async function deleteHold_(holdId: string): Promise<AvailabilityActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const { cancelPendingHoldReleaseReminders } = await import("@/lib/notifications/hold-reminders");
    await cancelPendingHoldReleaseReminders(supabase, holdId);
    await repo.deleteHold(supabase, venueId, holdId);
    const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
    void enqueueGoogleCalendarSync(venueId, "date_hold", holdId, "delete");
    return { ok: true } as AvailabilityActionResult;
  });
  return result as AvailabilityActionResult;
}

// ---- Calendar Blocks --------------------------------------------------------

export async function getBlocks(): Promise<CalendarBlock[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getBlocks(await createClient(), venue.id);
}

export async function getBlock(blockId: string): Promise<CalendarBlock | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  return repo.getBlock(await createClient(), venue.id, blockId);
}

export async function createBlock(input: CalendarBlockInput): Promise<{ ok: true; blockId: string } | AvailabilityActionResult> {
  if (!input.title.trim()) return { ok: false, message: "Title is required." };
  if (!input.startDate) return { ok: false, message: "Start date is required." };
  if (input.type === "tour") {
    return { ok: false, message: "That schedule item type can’t be created. Book tours from Tours." };
  }
  if (input.type === "custom") {
    if (!input.scheduleItemTypeId) {
      return { ok: false, message: "Choose a valid custom schedule item type." };
    }
  } else if (!isCatalogOrSystemWritableType(input.type)) {
    return { ok: false, message: "That schedule item type can’t be created. Book tours from Tours." };
  }
  const timeError = validateScheduleItemTimes(input);
  if (timeError) return timeError;
  const result = await withVenue(async (supabase, venueId) => {
    const catalog = input.type === "custom"
      ? await getScheduleItemTypeById(supabase, venueId, input.scheduleItemTypeId!)
      : isAppointmentCatalogBuiltinKey(input.type)
        ? await getBuiltinScheduleItemType(supabase, venueId, input.type)
        : null;
    const resolved = resolveScheduleCatalogWrite({
      type: input.type,
      catalog,
      scheduleItemTypeId: input.scheduleItemTypeId,
    });
    if (!resolved.ok) return resolved;
    const eventTypeGate = await gateResolvedBookingEventType(supabase, venueId, {
      isBooking: isBookingPlaceholder(resolved.resolved.type),
      mode: "create",
      nextEventType: input.eventType,
    });
    if (!eventTypeGate.ok) return eventTypeGate;
    const blockId = await repo.insertBlock(supabase, venueId, {
      ...input,
      type: resolved.resolved.type,
      scheduleItemTypeId: resolved.resolved.scheduleItemTypeId,
      blocksAvailability: resolved.resolved.blocksAvailability,
    });
    const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
    void enqueueGoogleCalendarSync(venueId, "calendar_block", blockId, "upsert");
    return { ok: true, blockId };
  });
  return result as { ok: true; blockId: string } | AvailabilityActionResult;
}

export async function updateBlock_(blockId: string, input: CalendarBlockInput): Promise<AvailabilityActionResult> {
  if (!input.title.trim()) return { ok: false, message: "Title is required." };
  if (!input.startDate) return { ok: false, message: "Start date is required." };
  const timeError = validateScheduleItemTimes(input);
  if (timeError) return timeError;
  const result = await withVenue(async (supabase, venueId) => {
    const existing = await repo.getBlock(supabase, venueId, blockId);
    if (!existing) return { ok: false, message: "Schedule item not found." } as AvailabilityActionResult;

    const preservingLegacy =
      isLegacyOnlyManualScheduleType(input.type) && existing.type === input.type;
    const preservingSameType = existing.type === input.type
      && (
        input.type !== "custom"
        || (input.scheduleItemTypeId ?? existing.scheduleItemTypeId) === existing.scheduleItemTypeId
      );

    if (!preservingLegacy) {
      if (input.type === "custom" && !(input.scheduleItemTypeId || existing.scheduleItemTypeId)) {
        return { ok: false, message: "Choose a valid custom schedule item type." } as AvailabilityActionResult;
      }
      if (
        input.type !== "custom"
        && !isCatalogOrSystemWritableType(input.type)
        && !preservingSameType
      ) {
        return { ok: false, message: "That schedule item type can’t be used for new or changed items." } as AvailabilityActionResult;
      }
    }

    const catalogTypeId = input.scheduleItemTypeId || existing.scheduleItemTypeId;
    const catalog = preservingLegacy
      ? null
      : input.type === "custom"
        ? (catalogTypeId ? await getScheduleItemTypeById(supabase, venueId, catalogTypeId) : null)
        : isAppointmentCatalogBuiltinKey(input.type)
          ? await getBuiltinScheduleItemType(supabase, venueId, input.type)
          : null;

    const resolved = resolveScheduleCatalogWrite({
      type: input.type,
      catalog,
      scheduleItemTypeId: catalogTypeId,
      preserveExisting: preservingLegacy || preservingSameType
        ? {
          scheduleItemTypeId: existing.scheduleItemTypeId,
          blocksAvailability: existing.blocksAvailability,
        }
        : null,
    });
    if (!resolved.ok) return resolved;

    const eventTypeGate = await gateResolvedBookingEventType(supabase, venueId, {
      isBooking: isBookingPlaceholder(resolved.resolved.type),
      mode: "update",
      previousEventType: isBookingPlaceholder(existing.type) ? existing.eventType : null,
      nextEventType: input.eventType,
    });
    if (!eventTypeGate.ok) return eventTypeGate;

    await repo.updateBlock(supabase, venueId, blockId, {
      ...input,
      type: resolved.resolved.type,
      scheduleItemTypeId: resolved.resolved.scheduleItemTypeId,
      blocksAvailability: resolved.resolved.blocksAvailability,
    });
    const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
    void enqueueGoogleCalendarSync(venueId, "calendar_block", blockId, "upsert");
    return { ok: true } as AvailabilityActionResult;
  });
  return result as AvailabilityActionResult;
}

export async function deleteBlock_(blockId: string): Promise<AvailabilityActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    await repo.deleteBlock(supabase, venueId, blockId);
    const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
    void enqueueGoogleCalendarSync(venueId, "calendar_block", blockId, "delete");
    return { ok: true } as AvailabilityActionResult;
  });
  return result as AvailabilityActionResult;
}

// "Convert to Booking" — Calendar never creates the Lead itself (that stays
// entirely lib/leads' own business logic, invoked the same way the New
// Inquiry form already does); this only records that a placeholder became
// one, once the Lead already exists.
export async function markBlockConverted_(blockId: string, leadId: string): Promise<AvailabilityActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    await repo.markBlockConverted(supabase, venueId, blockId, leadId);
    return { ok: true } as AvailabilityActionResult;
  });
  return result as AvailabilityActionResult;
}

// ---- Conflict detection (public — called from UI) --------------------------

export async function checkAvailability(opts: {
  date: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  setupTime?: string;
  teardownTime?: string;
  spaceId?: string;
  windows?: Array<{ spaceId: string; startTime?: string | null; endTime?: string | null }>;
  type: "event" | "tour";
  excludeId?: string;
  excludeLeadId?: string;
  purpose?: "booking" | "preferred_date";
}): Promise<AvailabilityStatus> {
  if (!isSupabaseConfigured) return { available: true, conflicts: [] };
  const venue = await getCurrentVenue();
  if (!venue) return { available: true, conflicts: [] };
  return repo.checkAvailability(await createClient(), venue.id, {
    ...opts,
    timezone: venue.timezone,
  });
}
