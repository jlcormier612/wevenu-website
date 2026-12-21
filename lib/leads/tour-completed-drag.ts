/**
 * Board drop onto Tour Completed.
 * The drag moves the pipeline. An occupying tour stays scheduled unless
 * staff explicitly mark that one tour completed.
 */
import { occupyingTour } from "@/lib/tours/occupancy";
import { salesStageForPipelineStage } from "@/lib/pipeline-templates/sales-stage-bridge";
import type { CanonicalStage } from "@/lib/pipeline-templates/types";

export type OccupyingTourForDrag = {
  id: string;
  status: "scheduled" | "confirmed";
  scheduledAt: string;
  dateLabel: string;
  timeLabel: string;
  stillAhead: boolean;
};

export type TourCompletedDragPrompt =
  | { kind: "none" }
  | { kind: "one"; tour: OccupyingTourForDrag }
  | { kind: "many"; tours: OccupyingTourForDrag[] };

export function isTourCompletedDropTarget(opts: {
  targetKey: string;
  venueStages?: { id: string; name: string; canonicalStage: CanonicalStage }[] | null;
}): boolean {
  if (opts.venueStages?.length) {
    const stage = opts.venueStages.find((row) => row.id === opts.targetKey);
    if (!stage) return false;
    return salesStageForPipelineStage(stage) === "tour_completed";
  }
  return opts.targetKey === "tour_completed";
}

export function occupyingToursForDrag(
  rows: Array<{
    id: string;
    status: string;
    scheduledAt: string | null;
    dateLabel: string;
    timeLabel: string;
    stillAhead: boolean;
  }>,
): OccupyingTourForDrag[] {
  return rows
    .filter((row): row is typeof row & { status: "scheduled" | "confirmed"; scheduledAt: string } =>
      occupyingTour(row.status, row.scheduledAt) && (row.status === "scheduled" || row.status === "confirmed") && Boolean(row.scheduledAt),
    )
    .map((row) => ({
      id: row.id,
      status: row.status,
      scheduledAt: row.scheduledAt,
      dateLabel: row.dateLabel,
      timeLabel: row.timeLabel,
      stillAhead: row.stillAhead,
    }))
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}

export function tourCompletedDragPrompt(tours: OccupyingTourForDrag[]): TourCompletedDragPrompt {
  if (tours.length === 0) return { kind: "none" };
  if (tours.length === 1) return { kind: "one", tour: tours[0]! };
  return { kind: "many", tours };
}

export function tourCompletedDragCopy(opts: {
  leadName: string;
  prompt: Exclude<TourCompletedDragPrompt, { kind: "none" }>;
}): { title: string; body: string; leaveLabel: string; completeLabel: string | null } {
  if (opts.prompt.kind === "many") {
    const count = opts.prompt.tours.length;
    return {
      title: "This lead still has scheduled tours",
      body: `${opts.leadName} still has ${count} tours on the calendar. Moving them to Tour Completed does not finish those tours. Leave the tours scheduled, then complete each one from the lead or Tours page.`,
      leaveLabel: "Leave tours scheduled",
      completeLabel: null,
    };
  }

  const tour = opts.prompt.tour;
  const when = `${tour.dateLabel} at ${tour.timeLabel}`;
  const statusWord = tour.status === "confirmed" ? "confirmed tour" : "scheduled tour";
  const ahead = tour.stillAhead
    ? " That tour is still coming up. Mark it completed only if the visit already happened."
    : "";
  return {
    title: "This lead still has a scheduled tour",
    body: `${opts.leadName} still has a ${statusWord} on ${when}. Moving them to Tour Completed does not finish that tour by itself.${ahead} Leave scheduled moves the lead and keeps the tour on the calendar. Mark completed records that the tour took place and starts the usual tour follow-up.`,
    leaveLabel: "Leave scheduled",
    completeLabel: "Mark completed",
  };
}
