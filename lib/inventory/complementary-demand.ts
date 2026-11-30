/**
 * Peak concurrent inventory demand across complementary working layouts.
 *
 * Reuses venue inventory_sharing_mode + turnaround (same semantics as
 * inter-event reservations) with activity windows from event_space_assignments
 * (scheduled_date + start_time/end_time), mapped from setup names via
 * useKeyForSetupName.
 *
 * Incomplete activity windows → conservative: treat as full-day occupancy on
 * the activity date (no silent reuse). Turnaround minutes is the clear time
 * required between activities before furniture may be reused — the established
 * proxy when per-activity setup/teardown fields do not exist.
 *
 * Pure — no I/O.
 */

import type { StockSharingMode, StockSharingSettings } from "@/lib/inventory/reservations";
import { useKeyForSetupName } from "@/lib/floor-plans/inherit-space";

export type ActivityWindowInput = {
  /** Working layout / setup identity for messaging. */
  setupKey: string;
  setupName?: string | null;
  /** Working floor plan id — used by live Inventory Usage preview. */
  floorPlanId?: string | null;
  /** YYYY-MM-DD — assignment scheduled_date or event_date fallback. */
  date: string;
  /** HH:MM or HH:MM:SS — null/empty = incomplete. */
  startTime?: string | null;
  endTime?: string | null;
  /** Placements of the item on this setup's working layout. */
  used: number;
};

export type ResolvedActivityWindow = {
  setupKey: string;
  setupName: string | null;
  floorPlanId: string | null;
  date: string;
  startMin: number;
  endMin: number;
  /** False when times were missing/unusable — reuse was not proven. */
  windowComplete: boolean;
  used: number;
};

const DAY = 24 * 60;

function dayMinutes(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y!, (m ?? 1) - 1, d ?? 1) / 60000;
}

function timeMinutes(time: string | null | undefined): number | null {
  if (!time) return null;
  const [h, m] = time.split(":").map(Number);
  if (!Number.isFinite(h)) return null;
  return h! * 60 + (m ?? 0);
}

/** Map setup display name → activity use key when known. */
export function activityUseKeyForSetup(setupName: string | null | undefined): string | null {
  return useKeyForSetupName(setupName);
}

/**
 * Resolve a furniture occupancy window for one complementary setup.
 * Complete only when both start and end times are present.
 * Incomplete → full calendar day (conservative — do not assume reuse).
 */
export function resolveActivityWindow(
  input: ActivityWindowInput,
  mode: StockSharingMode,
): ResolvedActivityWindow {
  const date = input.date;
  const startDay = dayMinutes(date);
  const t1 = timeMinutes(input.startTime);
  const t2 = timeMinutes(input.endTime);
  const complete = t1 != null && t2 != null;

  if (mode === "same_day" || !complete) {
    return {
      setupKey: input.setupKey,
      setupName: input.setupName ?? null,
      floorPlanId: input.floorPlanId?.trim() || null,
      date,
      startMin: startDay,
      endMin: startDay + DAY,
      windowComplete: complete && mode === "by_time",
      used: Math.max(0, input.used),
    };
  }

  let end = startDay + t2!;
  const start = startDay + t1!;
  if (t2! <= t1!) end += DAY; // overnight activity
  return {
    setupKey: input.setupKey,
    setupName: input.setupName ?? null,
    floorPlanId: input.floorPlanId?.trim() || null,
    date,
    startMin: start,
    endMin: end,
    windowComplete: true,
    used: Math.max(0, input.used),
  };
}

/** Minimal window fields required to recompute peak on the canvas. */
export type PeakWindowInput = Pick<
  ResolvedActivityWindow,
  "setupKey" | "floorPlanId" | "date" | "startMin" | "endMin" | "windowComplete" | "used"
>;

/**
 * Live Inventory Usage: recompute peak after replacing one plan's used count
 * (current canvas) while keeping other working-layout windows fixed.
 */
export function peakWithPlanUsed(
  windows: readonly PeakWindowInput[],
  floorPlanId: string,
  usedOnPlan: number,
  settings: StockSharingSettings,
): number {
  const next: ResolvedActivityWindow[] = windows.map((w) => ({
    setupKey: w.setupKey,
    setupName: null,
    floorPlanId: w.floorPlanId,
    date: w.date,
    startMin: w.startMin,
    endMin: w.endMin,
    windowComplete: w.windowComplete,
    used: w.floorPlanId === floorPlanId ? Math.max(0, usedOnPlan) : w.used,
  }));
  // If this plan was missing from the snapshot (first placement of the item),
  // append a conservative full-day window so peak still accounts for it.
  if (!next.some((w) => w.floorPlanId === floorPlanId) && windows.length > 0) {
    const proto = windows[0]!;
    next.push({
      setupKey: floorPlanId,
      setupName: null,
      floorPlanId,
      date: proto.date,
      used: Math.max(0, usedOnPlan),
      windowComplete: false,
      startMin: dayMinutes(proto.date),
      endMin: dayMinutes(proto.date) + DAY,
    });
  }
  return peakConcurrentDemand(next, settings);
}

/** True when two setups need distinct physical stock (cannot reuse between them). */
export function activityWindowsCompete(
  a: ResolvedActivityWindow,
  b: ResolvedActivityWindow,
  settings: StockSharingSettings,
): boolean {
  if (a.used <= 0 && b.used <= 0) return false;
  const gap = settings.mode === "by_time" ? Math.max(0, settings.turnaroundMinutes) : 0;
  // same_day: full-day windows on equal dates always overlap; different dates do not.
  return a.startMin < b.endMin + gap && b.startMin < a.endMin + gap;
}

/**
 * Peak concurrent demand (weighted interval sweep).
 * Applies turnaround by extending each occupancy end by gap in by_time mode
 * so furniture cannot be reused until turnaround elapses after an activity.
 */
export function peakConcurrentDemand(
  windows: readonly ResolvedActivityWindow[],
  settings: StockSharingSettings,
): number {
  const gap = settings.mode === "by_time" ? Math.max(0, settings.turnaroundMinutes) : 0;
  type Ev = { t: number; d: number };
  const events: Ev[] = [];
  for (const w of windows) {
    if (w.used <= 0) continue;
    events.push({ t: w.startMin, d: w.used });
    // End exclusive for sweep; gap extends hold after activity ends.
    events.push({ t: w.endMin + gap, d: -w.used });
  }
  if (events.length === 0) return 0;
  events.sort((a, b) => a.t - b.t || a.d - b.d); // releases before acquires at same instant
  let cur = 0;
  let peak = 0;
  for (const e of events) {
    cur += e.d;
    if (cur > peak) peak = cur;
  }
  return peak;
}

/**
 * How many more units may be placed on `setupKey` without driving peak above `limit`.
 */
export function remainingForSetup(input: {
  setupKey: string;
  windows: readonly ResolvedActivityWindow[];
  settings: StockSharingSettings;
  limit: number;
}): number {
  const limit = Math.max(0, input.limit);
  const current = input.windows.find((w) => w.setupKey === input.setupKey);
  if (!current) return 0;
  const usedHere = current.used;
  // Max additional k such that peak with usedHere+k <= limit
  let lo = 0;
  let hi = limit; // cannot need more than limit more units
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const trial = input.windows.map((w) =>
      w.setupKey === input.setupKey ? { ...w, used: usedHere + mid } : w,
    );
    const peak = peakConcurrentDemand(trial, input.settings);
    if (peak <= limit) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export function anyWindowIncomplete(windows: readonly ResolvedActivityWindow[]): boolean {
  return windows.some((w) => w.used > 0 && !w.windowComplete);
}

/** Venue-facing note when reuse could not be proven from activity times. */
export const REUSE_REVIEW_MESSAGE =
  "Some setups are missing activity start/end times, so inventory reuse between them was not assumed. Set Ceremony/Reception times on the booking to allow reuse accounting, or review whether furniture is used at the same time.";
