/**
 * When a real tour is scheduled, the lead belongs on Tour Scheduled in both
 * sales_stage and the venue board column. A later sales stage stays put.
 */
import { resolveImportedTourStageId } from "@/lib/import/lead-import";
import {
  CANCELLED_RELATIONSHIP_STAGE,
  isForwardSalesStageMove,
  isSalesStage,
} from "@/lib/leads/sales-stages";
import type { CanonicalStage } from "@/lib/pipeline-templates/types";

export type TourPlacementStage = {
  id: string;
  name: string;
  canonicalStage: CanonicalStage | string;
  sortOrder: number;
};

function stageNameToken(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function isOpenTourScheduledColumn(stage: Pick<TourPlacementStage, "name" | "canonicalStage"> | null | undefined): boolean {
  if (!stage || stage.canonicalStage !== "tour") return false;
  return !stageNameToken(stage.name).includes("complete");
}

export function resolveTourScheduledColumnId(stages: readonly TourPlacementStage[]): string | null {
  return resolveImportedTourStageId(
    "Tour Scheduled",
    "scheduled",
    stages.map((stage) => ({
      id: stage.id,
      name: stage.name,
      canonicalStage: String(stage.canonicalStage),
      sortOrder: stage.sortOrder,
    })),
  );
}

export function tourScheduledPlacementDecision(opts: {
  salesStage: string | null | undefined;
  pipelineStageId: string | null | undefined;
  stages: readonly TourPlacementStage[];
}):
  | { action: "advance"; pipelineStageId: string | null }
  | { action: "repair_column"; pipelineStageId: string }
  | { action: "leave" } {
  const current = opts.salesStage;
  if (!current || current === CANCELLED_RELATIONSHIP_STAGE || !isSalesStage(current)) {
    return { action: "leave" };
  }
  if (current === "booked" || current === "lost") return { action: "leave" };

  const scheduledId = resolveTourScheduledColumnId(opts.stages);
  if (isForwardSalesStageMove(current, "tour_scheduled")) {
    return { action: "advance", pipelineStageId: scheduledId };
  }
  if (current !== "tour_scheduled" || !scheduledId) return { action: "leave" };
  if (opts.pipelineStageId === scheduledId) return { action: "leave" };

  const stored = opts.stages.find((stage) => stage.id === opts.pipelineStageId) ?? null;
  if (isOpenTourScheduledColumn(stored)) return { action: "leave" };
  return { action: "repair_column", pipelineStageId: scheduledId };
}
