"use client";

import * as React from "react";

import { useRouter } from "next/navigation";
import { ArrowUpDown, Search, SlidersHorizontal } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { LostReasonDialog } from "@/components/leads/lost-reason-dialog";
import { PipelineAutomationConfirmDialog } from "@/components/leads/pipeline-automation-confirm";
import { PipelineBookedConfirmDialog } from "@/components/leads/pipeline-booked-confirm-dialog";
import { PipelineTourCompletedDialog } from "@/components/leads/pipeline-tour-completed-dialog";
import {
  BOARD_SORT_OPTIONS,
  DEFAULT_BOARD_FILTERS,
  boardFiltersAreActive,
  buildBoardEventTypeCounts,
  filterAndSortLeadsForBoard,
} from "@/lib/leads/board-filters";
import { eventTypeLabel, formatCurrency, formatDate, leadDisplayName } from "@/lib/leads/constants";
import type { LeadsListSort } from "@/lib/leads/list-query";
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
import {
  IDLE_CHIP,
  IDLE_CHIP_COUNT,
  SELECTED_CHIP,
  SELECTED_CHIP_COUNT,
} from "@/lib/ui/selected-state";
import { cn } from "@/lib/utils";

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

  const [query, setQuery] = React.useState(DEFAULT_BOARD_FILTERS.q);
  const [eventType, setEventType] = React.useState(DEFAULT_BOARD_FILTERS.eventType);
  const [sort, setSort] = React.useState<LeadsListSort>(DEFAULT_BOARD_FILTERS.sort);
  const eventTypeCounts = React.useMemo(() => buildBoardEventTypeCounts(leads), [leads]);
  const filters = React.useMemo(() => ({ q: query, eventType, sort }), [query, eventType, sort]);
  const visibleLeads = React.useMemo(
    () => filterAndSortLeadsForBoard(leads, filters),
    [leads, filters],
  );
  const filtersActive = boardFiltersAreActive(filters);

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
        visibleLeads.map((lead) => ({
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
    for (const lead of visibleLeads) {
      const stage = (overrides[lead.id] ?? lead.salesStage ?? lead.status) as SalesStage;
      if (cols.has(stage)) {
        cols.get(stage)!.push(lead);
        currentByLead[lead.id] = stage;
      }
    }
    return { columns: cols, currentKeyByLead: currentByLead };
  }, [visibleLeads, overrides, usingVenueStages, venueStages]);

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
      <div className="htc-hospitality-toolbar space-y-3" data-testid="pipeline-board-filters">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, email, event type…"
              className="border-[color:var(--htc-border-warm)] bg-card pl-9"
              aria-label="Search board leads"
            />
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground" />
            <Select
              value={sort}
              onValueChange={(value) => {
                if (value) setSort(value as LeadsListSort);
              }}
              items={BOARD_SORT_OPTIONS}
            >
              <SelectTrigger className="h-9 w-44 border-[color:var(--htc-border-warm)] bg-card text-sm text-muted-foreground">
                <SelectValue placeholder="Most Recent" />
              </SelectTrigger>
              <SelectContent>
                {BOARD_SORT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {eventTypeCounts.length > 1 && (
          <div className="flex flex-wrap gap-1.5 items-center">
            <span className="text-xs text-muted-foreground font-medium mr-0.5">
              <SlidersHorizontal className="inline h-3 w-3 mr-1" />Type:
            </span>
            <button
              type="button"
              onClick={() => setEventType("all")}
              className={cn(
                "inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                eventType === "all" ? SELECTED_CHIP : IDLE_CHIP,
              )}
            >
              All
            </button>
            {eventTypeCounts.map(([type, count]) => (
              <button
                key={type}
                type="button"
                onClick={() => setEventType(type)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  eventType === type ? SELECTED_CHIP : IDLE_CHIP,
                )}
              >
                {eventTypeLabel(type)}
                <span className={cn(
                  "rounded-full px-1.5 py-px text-[10px] font-semibold",
                  eventType === type ? SELECTED_CHIP_COUNT : IDLE_CHIP_COUNT,
                )}>{count}</span>
              </button>
            ))}
          </div>
        )}

        {filtersActive && (
          <button
            type="button"
            onClick={() => {
              setQuery(DEFAULT_BOARD_FILTERS.q);
              setEventType(DEFAULT_BOARD_FILTERS.eventType);
              setSort(DEFAULT_BOARD_FILTERS.sort);
            }}
            className="text-xs text-muted-foreground hover:text-foreground transition-colors underline-offset-2 hover:underline"
          >
            Clear filters
          </button>
        )}

        {filtersActive && visibleLeads.length === 0 && (
          <p className="text-xs text-muted-foreground" data-testid="pipeline-board-filter-empty">
            No leads match these filters.
          </p>
        )}
      </div>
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
