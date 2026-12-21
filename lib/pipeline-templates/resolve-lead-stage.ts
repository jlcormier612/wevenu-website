/**
 * Resolve which venue pipeline stage a lead currently sits in.
 */
import { canonicalForSalesStage } from "@/lib/pipeline-templates/sales-stage-bridge";
import type { PipelineStage } from "@/lib/pipeline-templates/types";
import {
  CANCELLED_RELATIONSHIP_STAGE,
  isSalesStage,
  type SalesStage,
} from "@/lib/leads/sales-stages";

function stageById(stages: PipelineStage[], id: string | null | undefined): PipelineStage | null {
  if (!id) return null;
  return stages.find((s) => s.id === id) ?? null;
}

export function resolveVenuePipelineStageId(
  stages: PipelineStage[],
  opts: {
    pipelineStageId: string | null | undefined;
    salesStage: string;
  },
): string | null {
  if (stages.length === 0) return null;

  const explicit = stageById(stages, opts.pipelineStageId);

  if (opts.salesStage === CANCELLED_RELATIONSHIP_STAGE) {
    if (explicit?.canonicalStage === "cancelled") return explicit.id;
    return stages.find((s) => s.canonicalStage === "cancelled")?.id ?? null;
  }

  if (opts.salesStage === "lost") {
    if (
      explicit &&
      (explicit.canonicalStage === "lost" || explicit.canonicalStage === "cancelled")
    ) {
      return explicit.id;
    }
    return stages.find((s) => s.canonicalStage === "lost")?.id ?? null;
  }

  if (opts.salesStage === "booked") {
    if (explicit?.canonicalStage === "booked") return explicit.id;
    return stages.find((s) => s.canonicalStage === "booked")?.id ?? null;
  }

  if (!isSalesStage(opts.salesStage)) {
    return explicit?.id ?? stages[0]?.id ?? null;
  }

  const canonical = canonicalForSalesStage(opts.salesStage);
  // A leftover Booked/Lost stage id must not keep the lead in an open column.
  if (
    explicit &&
    explicit.canonicalStage !== "booked" &&
    explicit.canonicalStage !== "lost" &&
    explicit.canonicalStage !== "cancelled"
  ) {
    const explicitCompleted = explicit.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "").includes("complete");
    if (opts.salesStage === "tour_completed" && explicit.canonicalStage === "tour" && !explicitCompleted) {
      const completed = stages.find((s) =>
        s.canonicalStage === "tour" && s.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "").includes("complete"),
      );
      if (completed) return completed.id;
    }
    return explicit.id;
  }
  if (opts.salesStage === "tour_completed") {
    const completed = stages.find((s) =>
      s.canonicalStage === "tour" && s.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "").includes("complete"),
    );
    if (completed) return completed.id;
  }
  const match = stages.find((s) => s.canonicalStage === canonical);
  if (match) return match.id;
  return stages[0]?.id ?? null;
}

export function groupLeadsByVenueStage<T extends {
  id: string;
  pipelineStageId?: string | null;
  salesStage: SalesStage;
  status: SalesStage;
}>(
  stages: PipelineStage[],
  leads: T[],
): Map<string, T[]> {
  const cols = new Map<string, T[]>();
  for (const stage of stages) cols.set(stage.id, []);
  for (const lead of leads) {
    const stageId = resolveVenuePipelineStageId(stages, {
      pipelineStageId: lead.pipelineStageId,
      salesStage: lead.salesStage ?? lead.status,
    });
    if (stageId && cols.has(stageId)) {
      cols.get(stageId)!.push(lead);
    }
  }
  return cols;
}
