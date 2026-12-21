"use client";

import * as React from "react";

import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  completeTourFromPipelineAction,
  confirmPipelineBookedMoveAction,
  getBookingConfirmationDraftAction,
  getOccupyingToursForLeadAction,
  markLeadLostAction,
  updateLeadPipelineStageAction,
  wouldEnrollOnPipelineStageMoveAction,
} from "@/app/(app)/leads/[id]/actions";
import type { BookingConfirmationDraft } from "@/lib/booking-journey/confirmation-draft";
import type { ConfirmedBookingOccupancy } from "@/lib/booking-journey/confirmed-occupancy";
import { LostReasonDialog } from "@/components/leads/lost-reason-dialog";
import { PipelineAutomationConfirmDialog } from "@/components/leads/pipeline-automation-confirm";
import { PipelineBookedConfirmDialog } from "@/components/leads/pipeline-booked-confirm-dialog";
import { PipelineTourCompletedDialog } from "@/components/leads/pipeline-tour-completed-dialog";
import { eventTypeLabel, formatCurrency, formatDate, leadDisplayName } from "@/lib/leads/constants";
import type { LostReasonValue } from "@/lib/leads/lost-reasons";
import { resolveTransitionKind } from "@/lib/leads/pipeline-stage-transition";
import {
  isTourCompletedDropTarget,
  tourCompletedDragCopy,
  tourCompletedDragPrompt,
  type OccupyingTourForDrag,
} from "@/lib/leads/tour-completed-drag";
import { groupLeadsByVenueStage } from "@/lib/pipeline-templates/resolve-lead-stage";
import type { CanonicalStage, PipelineStage } from "@/lib/pipeline-templates/types";
import { SALES_STAGE_META, type SalesStage } from "@/lib/leads/sales-stages";
import type { Lead } from "@/lib/leads/types";
import type { StageChangeMessagePlan } from "@/lib/message-sequences/confirm-preview";

type BoardColumn = {
  key: string;
  label: string;
  /** Fixed seven-stage board */
  salesStage?: SalesStage;
  /** Active venue template column */
  canonicalStage?: CanonicalStage;
};

function fixedColumns(): BoardColumn[] {
  return SALES_STAGE_META.map((s) => ({
    key: s.value,
    label: s.label,
    salesStage: s.value,
  }));
}

function venueColumns(stages: PipelineStage[]): BoardColumn[] {
  return [...stages]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((stage) => ({
      key: stage.id,
      label: stage.name,
      canonicalStage: stage.canonicalStage,
    }));
}

function isBookedColumn(column: BoardColumn): boolean {
  return column.salesStage === "booked" || column.canonicalStage === "booked";
}

function isLostColumn(column: BoardColumn): boolean {
  return column.salesStage === "lost" || column.canonicalStage === "lost";
}

/**
 * Pipeline board — active venue template stages when provided, otherwise the
 * fixed seven sales_stage columns.
 */
export function PipelineBoard({
  leads,
  venueStages = null,
}: {
  leads: Lead[];
  venueStages?: PipelineStage[] | null;
}) {
  const router = useRouter();
  const usingVenueStages = (venueStages?.length ?? 0) > 0;
  const columnsMeta = usingVenueStages ? venueColumns(venueStages!) : fixedColumns();

  const [overrides, setOverrides] = React.useState<Record<string, string>>({});
  const [pendingLeadIds, setPendingLeadIds] = React.useState<Set<string>>(new Set());
  const [draggingLeadId, setDraggingLeadId] = React.useState<string | null>(null);
  const draggingLeadIdRef = React.useRef<string | null>(null);
  const [dragOverStage, setDragOverStage] = React.useState<string | null>(null);
  const [confirmMove, setConfirmMove] = React.useState<{
    leadId: string;
    targetKey: string;
    plan: StageChangeMessagePlan | null;
  } | null>(null);
  const [lostMove, setLostMove] = React.useState<{ leadId: string; targetKey: string; label: string } | null>(null);
  const [bookedMove, setBookedMove] = React.useState<{ leadId: string; targetKey: string; label: string } | null>(null);
  const [bookingDraft, setBookingDraft] = React.useState<BookingConfirmationDraft | null>(null);
  const [bookingDraftError, setBookingDraftError] = React.useState<string | null>(null);
  const bookingDraftLeadRef = React.useRef<string | null>(null);
  const [lifecyclePending, setLifecyclePending] = React.useState(false);
  const [tourCompletedMove, setTourCompletedMove] = React.useState<{
    leadId: string;
    targetKey: string;
    leadName: string;
    tours: OccupyingTourForDrag[];
  } | null>(null);

  const tourCompletedCopy = React.useMemo(() => {
    if (!tourCompletedMove) return null;
    const prompt = tourCompletedDragPrompt(tourCompletedMove.tours);
    if (prompt.kind === "none") return null;
    return tourCompletedDragCopy({ leadName: tourCompletedMove.leadName, prompt });
  }, [tourCompletedMove]);

  const { columns, currentKeyByLead } = React.useMemo(() => {
    const currentByLead: Record<string, string> = {};
    if (usingVenueStages) {
      const grouped = groupLeadsByVenueStage(
        venueStages!,
        leads.map((lead) => ({
          ...lead,
          pipelineStageId: overrides[lead.id] ?? lead.pipelineStageId,
        })),
      );
      for (const [stageId, bucket] of grouped.entries()) {
        for (const lead of bucket) currentByLead[lead.id] = stageId;
      }
      return { columns: grouped, currentKeyByLead: currentByLead };
    }

    const cols = new Map<string, Lead[]>();
    for (const s of SALES_STAGE_META) cols.set(s.value, []);
    for (const lead of leads) {
      const stage = (overrides[lead.id] ?? lead.salesStage ?? lead.status) as SalesStage;
      if (cols.has(stage)) {
        cols.get(stage)!.push(lead);
        currentByLead[lead.id] = stage;
      }
    }
    return { columns: cols, currentKeyByLead: currentByLead };
  }, [leads, overrides, usingVenueStages, venueStages]);

  function commitMove(leadId: string, targetKey: string, customerMessages?: "send" | "skip") {
    setOverrides((p) => ({ ...p, [leadId]: targetKey }));
    setPendingLeadIds((p) => new Set(p).add(leadId));

    updateLeadPipelineStageAction(leadId, targetKey, customerMessages).then((result) => {
      setPendingLeadIds((p) => {
        const n = new Set(p);
        n.delete(leadId);
        return n;
      });
      if (!result.ok) {
        toast.error(result.message ?? "Could not move this lead.");
        setOverrides((p) => {
          const n = { ...p };
          delete n[leadId];
          return n;
        });
      } else {
        if (result.automationWarning) toast.warning(result.automationWarning);
        router.refresh();
      }
    });
  }

  function handleDrop(targetKey: string, droppedLeadId?: string) {
    const leadId = droppedLeadId || draggingLeadIdRef.current || draggingLeadId;
    draggingLeadIdRef.current = null;
    setDraggingLeadId(null);
    setDragOverStage(null);
    if (!leadId) return;
    if (currentKeyByLead[leadId] === targetKey) return;

    const targetMeta = columnsMeta.find((c) => c.key === targetKey);
    const currentMeta = columnsMeta.find((c) => c.key === currentKeyByLead[leadId]);
    if (!targetMeta) return;

    if (isBookedColumn(currentMeta ?? { key: "", label: "" }) && isBookedColumn(targetMeta)) {
      commitMove(leadId, targetKey, "skip");
      return;
    }

    if (isBookedColumn(currentMeta ?? { key: "", label: "" }) && !isLostColumn(targetMeta)) {
      toast.error("Open this lead and use Move back to Sales Pipeline.");
      return;
    }

    const kind = resolveTransitionKind({ targetKey, venueStages: usingVenueStages ? venueStages : null });

    if (kind === "booked") {
      setBookingDraft(null);
      setBookingDraftError(null);
      setBookedMove({ leadId, targetKey, label: targetMeta.label });
      bookingDraftLeadRef.current = leadId;
      void getBookingConfirmationDraftAction(leadId).then((loaded) => {
        if (bookingDraftLeadRef.current !== leadId) return;
        if (!loaded.ok) {
          setBookingDraftError(loaded.message);
          return;
        }
        setBookingDraft(loaded.draft);
      });
      return;
    }
    if (kind === "lost") {
      setLostMove({ leadId, targetKey, label: targetMeta.label });
      return;
    }

    if (isTourCompletedDropTarget({ targetKey, venueStages: usingVenueStages ? venueStages : null })) {
      const lead = leads.find((row) => row.id === leadId);
      setPendingLeadIds((p) => new Set(p).add(leadId));
      void getOccupyingToursForLeadAction(leadId).then((loaded) => {
        setPendingLeadIds((p) => {
          const n = new Set(p);
          n.delete(leadId);
          return n;
        });
        if (!loaded.ok) {
          toast.error(loaded.message ?? "Could not check this lead's tours.");
          return;
        }
        const prompt = tourCompletedDragPrompt(loaded.tours);
        if (prompt.kind === "none") {
          continueNormalMove(leadId, targetKey);
          return;
        }
        setTourCompletedMove({
          leadId,
          targetKey,
          leadName: lead
            ? leadDisplayName(lead.firstName, lead.lastName, lead.partnerFirstName, lead.partnerLastName)
            : "This lead",
          tours: loaded.tours,
        });
      });
      return;
    }

    continueNormalMove(leadId, targetKey);
  }

  function continueNormalMove(leadId: string, targetKey: string) {
    setPendingLeadIds((p) => new Set(p).add(leadId));
    wouldEnrollOnPipelineStageMoveAction(leadId, targetKey).then((check) => {
      setPendingLeadIds((p) => {
        const n = new Set(p);
        n.delete(leadId);
        return n;
      });
      if (!check.ok) {
        toast.error(check.message ?? "Could not check this move.");
        return;
      }
      if (check.wouldEnroll) {
        setConfirmMove({ leadId, targetKey, plan: check.plan });
        return;
      }
      commitMove(leadId, targetKey);
    });
  }

  async function confirmTourCompletedLeaveScheduled() {
    if (!tourCompletedMove) return;
    const { leadId, targetKey } = tourCompletedMove;
    setTourCompletedMove(null);
    continueNormalMove(leadId, targetKey);
  }

  async function confirmTourCompletedMarkCompleted() {
    if (!tourCompletedMove) return;
    const prompt = tourCompletedDragPrompt(tourCompletedMove.tours);
    if (prompt.kind !== "one") return;
    const { leadId, targetKey } = tourCompletedMove;
    setLifecyclePending(true);
    const result = await completeTourFromPipelineAction(leadId, prompt.tour.id, targetKey);
    setLifecyclePending(false);
    if (!result.ok) {
      toast.error(result.message ?? "Could not mark this tour completed.");
      if (result.message?.includes("could not be moved")) setTourCompletedMove(null);
      router.refresh();
      return;
    }
    setTourCompletedMove(null);
    setOverrides((p) => ({ ...p, [leadId]: targetKey }));
    toast.success("Tour marked completed.");
    router.refresh();
  }

  async function confirmLost(input: { reason: LostReasonValue; detail: string | null }) {
    if (!lostMove) return;
    const { leadId, targetKey } = lostMove;
    setLifecyclePending(true);
    const result = await markLeadLostAction(leadId, input, targetKey);
    setLifecyclePending(false);
    if (!result.ok) {
      toast.error(result.message ?? "Could not mark this lead Lost.");
      return;
    }
    setLostMove(null);
    setOverrides((p) => ({ ...p, [leadId]: targetKey }));
    toast.success("Marked as Lost.");
    router.refresh();
  }

  async function confirmBooked(occupancy: ConfirmedBookingOccupancy) {
    if (!bookedMove) return;
    const { leadId, targetKey } = bookedMove;
    setLifecyclePending(true);
    try {
      const result = await confirmPipelineBookedMoveAction(leadId, targetKey, { occupancy });
      if (!result.ok) {
        toast.error(result.message ?? "Could not move this lead to Booked.");
        return;
      }
      setBookedMove(null);
      if (result.warning) toast.warning(result.warning);
      if (!result.newlyBooked) {
        toast.success("Already booked.");
        router.refresh();
        return;
      }
      const qs = new URLSearchParams();
      if (result.eventId) qs.set("eventId", result.eventId);
      window.location.assign(`/clients/${result.clientId}/booked?${qs.toString()}`);
    } catch {
      toast.error("Could not move this lead to Booked.");
    } finally {
      setLifecyclePending(false);
    }
  }

  return (
    <>
      <div className="htc-pipeline-board" data-htc-pipeline-board="">
        {columnsMeta.map((stage) => {
          const stageLeads = columns.get(stage.key) ?? [];
          const stageValue = stageLeads.reduce((sum, l) => sum + (l.estimatedBudget ?? 0), 0);
          const isDragTarget = dragOverStage === stage.key;
          return (
            <div
              key={stage.key}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setDragOverStage(stage.key);
              }}
              onDragLeave={() => setDragOverStage((p) => (p === stage.key ? null : p))}
              onDrop={(e) => {
                e.preventDefault();
                handleDrop(stage.key, e.dataTransfer.getData("text/plain"));
              }}
              className="htc-pipeline-column"
              data-drag-target={isDragTarget ? "true" : undefined}
              data-pipeline-stage={stage.key}
            >
              <div className="htc-pipeline-column-header">
                <div className="flex min-w-0 items-center gap-2">
                  {isBookedColumn(stage) ? (
                    <a href="/clients?filter=all" className="htc-record-link truncate text-sm font-semibold text-heading">
                      {stage.label}
                    </a>
                  ) : isLostColumn(stage) ? (
                    <a href="/leads?view=lost" className="htc-record-link truncate text-sm font-semibold text-heading">
                      {stage.label}
                    </a>
                  ) : (
                    <p className="truncate text-sm font-semibold text-heading">{stage.label}</p>
                  )}
                </div>
                <span className="htc-badge-active shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold">
                  {stageLeads.length}
                </span>
              </div>
              <p className="htc-pipeline-column-value">{formatCurrency(stageValue)}</p>

              <div className="htc-pipeline-column-body">
                {stageLeads.length === 0 && (
                  <p className="px-1 py-6 text-center text-xs leading-relaxed text-muted-foreground">
                    {isBookedColumn(stage)
                      ? "No booked outcomes yet. Booked relationships are worked in Clients."
                      : isLostColumn(stage)
                        ? "No lost opportunities yet."
                        : `No leads in ${stage.label} yet.`}
                  </p>
                )}
                {stageLeads.map((lead) => (
                  <div
                    key={lead.id}
                    role="link"
                    tabIndex={0}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", lead.id);
                      e.dataTransfer.effectAllowed = "move";
                      draggingLeadIdRef.current = lead.id;
                      setDraggingLeadId(lead.id);
                    }}
                    onDragEnd={() => {
                      setDraggingLeadId(null);
                    }}
                    onClick={() => router.push(`/leads/${lead.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") router.push(`/leads/${lead.id}`);
                    }}
                    className={`htc-pipeline-lead-card${pendingLeadIds.has(lead.id) ? " opacity-50" : ""}`}
                    data-pipeline-lead-card=""
                  >
                    <p className="htc-record-link truncate text-sm font-medium text-foreground">
                      {leadDisplayName(lead.firstName, lead.lastName, lead.partnerFirstName, lead.partnerLastName)}
                    </p>
                    {lead.eventType && (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">{eventTypeLabel(lead.eventType)}</p>
                    )}
                    {lead.eventDate && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{formatDate(lead.eventDate)}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <PipelineAutomationConfirmDialog
        open={confirmMove != null}
        plan={confirmMove?.plan ?? null}
        onCancel={() => setConfirmMove(null)}
        onSend={() => {
          if (!confirmMove) return;
          const { leadId, targetKey } = confirmMove;
          setConfirmMove(null);
          commitMove(leadId, targetKey, "send");
        }}
        onSkip={() => {
          if (!confirmMove) return;
          const { leadId, targetKey } = confirmMove;
          setConfirmMove(null);
          commitMove(leadId, targetKey, "skip");
        }}
      />

      <LostReasonDialog
        open={lostMove != null}
        stageLabel={lostMove?.label}
        confirming={lifecyclePending}
        onCancel={() => setLostMove(null)}
        onConfirm={confirmLost}
      />

      <PipelineTourCompletedDialog
        open={tourCompletedMove != null && tourCompletedCopy != null}
        title={tourCompletedCopy?.title ?? ""}
        body={tourCompletedCopy?.body ?? ""}
        leaveLabel={tourCompletedCopy?.leaveLabel ?? "Leave scheduled"}
        completeLabel={tourCompletedCopy?.completeLabel ?? null}
        confirming={lifecyclePending}
        onCancel={() => { if (!lifecyclePending) setTourCompletedMove(null); }}
        onLeaveScheduled={() => { void confirmTourCompletedLeaveScheduled(); }}
        onMarkCompleted={() => { void confirmTourCompletedMarkCompleted(); }}
      />

      <PipelineBookedConfirmDialog
        open={bookedMove != null}
        confirming={lifecyclePending}
        draft={bookingDraft}
        loadError={bookingDraftError}
        onCancel={() => {
          bookingDraftLeadRef.current = null;
          setBookedMove(null);
          setBookingDraft(null);
          setBookingDraftError(null);
        }}
        onConfirm={confirmBooked}
        lockedBookedColumnId={bookedMove?.targetKey ?? null}
      />
    </>
  );
}
