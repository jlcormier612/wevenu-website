"use client";

/**
 * Booking → Floor Plans operational workspace.
 *
 * Opens the event's working (operational) layout for editing and seating.
 * Offer management lives on Event Setup → Change for this event — not here.
 * When a working layout exists, this tab deep-links into that plan's editor.
 */

import * as React from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";

import {
  approveClientFloorPlanLayoutAction,
  applyTemplateAction,
  createFloorPlanAction,
  deleteFloorPlanAction,
  duplicateFloorPlanAction,
  ensureWorkingFloorPlanAction,
  listSetupsWithMembersAction,
  renameFloorPlanAction,
  requestClientFloorPlanChangesAction,
  setClientAccessAction,
  decideProposedLayoutReplacementAction,
  reopenClientFloorPlanLayoutAction,
  setCoupleShareAction,
  setFloorPlanCoupleMayAddTablesAction,
  setOperationalFloorPlanAction,
  setSeatingInUseFloorPlanAction,
  setVendorAccessAction,
} from "@/app/(app)/events/[id]/floor-plan-actions";
import {
  clientLayoutStatusLabel,
  normalizeClientLayoutStatus,
  venueMayReviewSubmission,
} from "@/lib/floor-plans/client-layout-review";
import {
  classifyPreferenceApprovalCase,
} from "@/lib/floor-plans/preference-lifecycle";
import {
  applyClientFloorPlanTemplateAction,
  createClientFloorPlanAction,
  duplicateClientFloorPlanAction,
} from "@/app/(app)/clients/planning-actions";
import {
  needsSeatingHostResolution,
  offeredLayoutsView,
  preferenceReviewIsActionable,
  venueFloorPlanNextStep,
} from "@/lib/floor-plans/workspace-status";
import {
  shouldOfferSetAsWorkingLayout,
  venueSetupPackageNextStep,
} from "@/lib/floor-plans/setup-presentation";
import type { SetupWithMembers } from "@/lib/floor-plans/setups";
import { FloorPlanFlipPanel } from "@/components/events/floor-plan-flip-panel";
import { FloorPlanRequiredStatus } from "@/components/events/floor-plan-required-status";
import {
  FloorPlanReviewFlagsPanel,
  LayoutRoomEditorInline,
} from "@/components/events/floor-plan-review-flags-panel";
import { FloorPlanSetupPackagePanel } from "@/components/events/floor-plan-setup-package";
import { FloorPlanSetupWorkspaceView } from "@/components/events/floor-plan-setup-workspace-view";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { VenueSpace } from "@/lib/availability/types";
import type { EventFloorPlanOfferWithTemplate } from "@/lib/floor-plan-offers/types";
import type { FloorPlan } from "@/lib/floor-plans/types";
import type { FloorPlanTemplate } from "@/lib/floor-plan-templates/types";
import { useOptimisticPermissionToggle } from "@/lib/floor-plans/use-optimistic-permission-toggle";
import type { InventoryUsage } from "@/lib/inventory/types";

const NO_SPACE = "__none__";

type Method = "apply" | "duplicate" | "blank";

function spaceName(spaces: VenueSpace[], spaceId: string | null): string | null {
  return spaceId ? spaces.find((s) => s.id === spaceId)?.name ?? null : null;
}

function PlanSwitchRow({
  label, hint, on, pending, onToggle, testId,
}: {
  label: string; hint: string; on: boolean; pending: boolean; onToggle: (e: React.MouseEvent) => void; testId?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <div className="min-w-0">
        <p className="text-xs font-medium text-foreground">{label}</p>
        <p className="text-[11px] text-muted-foreground">{hint}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-busy={pending}
        aria-label={label}
        onClick={onToggle}
        data-testid={testId}
        data-pending={pending ? "true" : "false"}
        className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
          pending ? "opacity-80" : ""
        } ${on ? "bg-primary" : "bg-input"}`}
      >
        <span className={`block size-4 rounded-full bg-white shadow-sm transition-transform ${on ? "translate-x-4" : "translate-x-0"}`} />
      </button>
    </div>
  );
}

/**
 * Seating access toggle. Layout assignment/selection opens seating
 * automatically (client_access=view). This control remains as an override
 * to pause or re-enable seating — not a required post-selection step.
 */
function ShareForSeatingToggle({ eventId, plan }: { eventId: string; plan: FloorPlan }) {
  const router = useRouter();
  const seatingOpen = plan.clientAccess !== "hidden";
  const { value: shared, pending, toggle } = useOptimisticPermissionToggle(seatingOpen);

  function onToggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    void toggle(async (next) => {
      const result = await setClientAccessAction(plan.id, eventId, next ? "view" : "hidden");
      if (!result.ok) {
        toast.error(result.message ?? "Could not update sharing.");
        return result;
      }
      await router.refresh();
      return result;
    });
  }

  return (
    <PlanSwitchRow
      label="Couple can seat guests"
      hint={shared ? "Seating open — they can assign guests to tables." : "Seating paused."}
      on={shared}
      pending={pending}
      onToggle={onToggle}
      testId="floor-plan-switch-seating"
    />
  );
}

/** Phase 1 — Share Floor Plan (couple layout view). Independent of Enable Seating. */
function ShareFloorPlanToggle({ eventId, plan }: { eventId: string; plan: FloorPlan }) {
  const router = useRouter();
  const { value: shared, pending, toggle } = useOptimisticPermissionToggle(plan.sharedWithCouple);

  function onToggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    void toggle(async (next) => {
      const result = await setCoupleShareAction(plan.id, eventId, next);
      if (!result.ok) {
        toast.error(result.message ?? "Could not update Floor Plan sharing.");
        return result;
      }
      await router.refresh();
      return result;
    });
  }

  return (
    <PlanSwitchRow
      label="Couple can see it"
      hint="View only, in their portal under Floor Plan."
      on={shared}
      pending={pending}
      onToggle={onToggle}
      testId="floor-plan-switch-couple-view"
    />
  );
}

/** Phase 1 — venue sets the durable working-layout pointer for the event (not approval). */
function SetOperationalToggle({
  eventId, plan, isOperational,
}: {
  eventId: string; plan: FloorPlan; isOperational: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  function toggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    startTransition(async () => {
      const result = await setOperationalFloorPlanAction(eventId, isOperational ? null : plan.id);
      if (result.ok) router.refresh();
      else toast.error(result.message ?? "Could not update working layout.");
    });
  }

  return (
    <Tooltip>
      <TooltipTrigger render={
        <button type="button" onClick={toggle} disabled={pending}
          className={`self-start text-[10px] font-medium px-2 py-0.5 rounded-full border transition-colors ${
            isOperational ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:border-primary/40"
          }`}>
          {pending ? "…" : isOperational ? "Working layout" : "Set as working layout"}
        </button>
      } />
      <TooltipContent>
        {isOperational
          ? "This is the event's working layout pointer. Click to clear. Sharing and seating access stay separate."
          : "Mark this as the working layout for venue prep. This is not approval, and does not grant seating access."}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Vendor Event Assets (Sprint 1) — the only UI that sets shared_with_vendors.
 * A vendor assigned to this event sees this plan in their own "Floor Plans"
 * section the moment it's shared — no PDF export, no manual send required.
 */
function ShareWithVendorsToggle({ eventId, plan }: { eventId: string; plan: FloorPlan }) {
  const router = useRouter();
  const { value: shared, pending, toggle } = useOptimisticPermissionToggle(plan.sharedWithVendors);

  function onToggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    void toggle(async (next) => {
      const result = await setVendorAccessAction(plan.id, eventId, next);
      if (!result.ok) {
        toast.error(result.message ?? "Could not update sharing.");
        return result;
      }
      await router.refresh();
      return result;
    });
  }

  return (
    <PlanSwitchRow
      label="Vendors can see it"
      hint="Any vendor assigned to this event."
      on={shared}
      pending={pending}
      onToggle={onToggle}
      testId="floor-plan-switch-vendors"
    />
  );
}

type LayoutTool = "setups" | "flip";

function FloorPlanCard({
  eventId, planningClientId = null, plan, spaces, busy, isOperational, isCoupleSelected, canEdit, canDelete, onRename, onDelete,
  onOpenTool,
  offerSetWorking = true,
}: {
  eventId: string; planningClientId?: string | null; plan: FloorPlan; spaces: VenueSpace[]; busy: boolean;
  isOperational: boolean; isCoupleSelected: boolean;
  canEdit: boolean; canDelete: boolean;
  onRename: () => void; onDelete: () => void;
  onOpenTool?: (tool: LayoutTool) => void;
  /** When false, hide event-level “Set as working layout” (setup package mode). */
  offerSetWorking?: boolean;
}) {
  const router = useRouter();
  const preBooking = Boolean(planningClientId) && !eventId;
  function clearWorking() {
    void setOperationalFloorPlanAction(eventId, null).then((result) => {
      if (result.ok) router.refresh();
      else toast.error(result.message ?? "Could not update working layout.");
    });
  }
  return (
    <Link
      href={preBooking
        ? `/clients/${planningClientId}/floor-plans/${plan.id}`
        : `/events/${eventId}/floor-plans/${plan.id}`}
      className="flex flex-col gap-1.5 rounded-sm border border-border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/20"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium text-heading">{plan.name}</p>
        {(canEdit || canDelete) && (
          <div onClick={(e) => { e.preventDefault(); e.stopPropagation(); }} className="shrink-0">
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="h-7 w-7" disabled={busy} aria-label="Floor plan actions" />}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MoreHorizontal className="h-3.5 w-3.5" />}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canEdit && <DropdownMenuItem onClick={onRename}>Rename</DropdownMenuItem>}
                {canEdit && !preBooking && isOperational && (
                  <DropdownMenuItem onClick={clearWorking} data-testid="floor-plan-clear-working">Clear working layout</DropdownMenuItem>
                )}
                {canEdit && onOpenTool && (
                  <>
                    <DropdownMenuItem onClick={() => onOpenTool("setups")} data-testid="floor-plan-open-setups">
                      Organize setups…
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onOpenTool("flip")} data-testid="floor-plan-open-flip">
                      Link before/after layouts…
                    </DropdownMenuItem>
                  </>
                )}
                {canDelete && <DropdownMenuItem onClick={onDelete} className="text-destructive">Delete</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
      {canEdit && !preBooking ? (
        <LayoutRoomEditorInline eventId={eventId} plan={plan} spaces={spaces} canEdit={canEdit} />
      ) : (
        <p className="text-xs text-muted-foreground">{spaceName(spaces, plan.spaceId) ?? "No space assigned"}</p>
      )}
      {(isOperational || isCoupleSelected || plan.finalizedAt || plan.clientLayoutStatus !== "working") && (
        <div className="flex flex-col gap-1" data-testid="floor-plan-card-status">
          <div className="flex flex-wrap gap-1">
            {isCoupleSelected && (
              <span
                className="text-[10px] font-medium px-2 py-0.5 rounded-full border border-border text-muted-foreground"
                title="The couple selected this layout. This is not furniture-placement approval."
                data-testid="floor-plan-card-couple-preference"
              >
                Selected layout
              </span>
            )}
            {isOperational && (
              <span
                className="text-[10px] font-medium px-2 py-0.5 rounded-full border border-primary/40 bg-primary/10 text-primary"
                title="Venue working layout for prep. Separate from sharing, seating, and preference."
                data-testid="floor-plan-card-working"
              >
                Working layout
              </span>
            )}
            {plan.finalizedAt && (
              <span
                className="text-[10px] font-medium px-2 py-0.5 rounded-full border border-accent/40 bg-accent/10 text-accent-foreground"
                title="Marked Ready for print/setup. Couple furniture edits stay locked until you Make Changes."
                data-testid="floor-plan-card-ready"
              >
                Ready
              </span>
            )}
          </div>
          {plan.clientLayoutStatus !== "working" ? (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[9px] uppercase tracking-wide text-muted-foreground">
                Furniture placement
              </span>
              {plan.clientLayoutStatus === "submitted" && (
                <span
                  className="text-[10px] font-medium px-2 py-0.5 rounded-full border border-amber-300 bg-amber-50 text-amber-900"
                  title="Couple submitted furniture placement for venue review. Separate from layout preference."
                  data-testid="floor-plan-card-submitted"
                >
                  Submitted for review
                </span>
              )}
              {plan.clientLayoutStatus === "changes_requested" && (
                <span
                  className="text-[10px] font-medium px-2 py-0.5 rounded-full border border-border text-muted-foreground"
                  title="You asked the couple to update furniture placement."
                  data-testid="floor-plan-card-changes-requested"
                >
                  Changes requested
                </span>
              )}
              {plan.clientLayoutStatus === "approved" && (
                <span
                  className="text-[10px] font-medium px-2 py-0.5 rounded-full border border-primary/40 bg-primary/10 text-primary"
                  title="You approved the couple's furniture placement. Not the same as approving their layout preference."
                  data-testid="floor-plan-card-furniture-approved"
                >
                  Venue approved placement
                </span>
              )}
            </div>
          ) : null}
        </div>
      )}
      {canEdit && !preBooking && (
        <div
          className="mt-1 divide-y divide-border/60 border-t border-border/60 pt-1"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
          data-testid="floor-plan-card-switches"
        >
          <ShareFloorPlanToggle eventId={eventId} plan={plan} />
          <ShareForSeatingToggle eventId={eventId} plan={plan} />
          <CoupleMayAddTablesToggle eventId={eventId} plan={plan} />
          <ShareWithVendorsToggle eventId={eventId} plan={plan} />
          {offerSetWorking && !isOperational ? (
            <div className="pt-2">
              <SetOperationalToggle eventId={eventId} plan={plan} isOperational={isOperational} />
            </div>
          ) : null}
        </div>
      )}
      <span className="mt-1 text-xs font-medium text-primary">Open layout →</span>
    </Link>
  );
}

function CoupleMayAddTablesToggle({ eventId, plan }: { eventId: string; plan: FloorPlan }) {
  const router = useRouter();
  const serverAllowed = plan.coupleMayAddTables !== false;
  const { value: allowed, pending, toggle } = useOptimisticPermissionToggle(serverAllowed);
  return (
    <PlanSwitchRow
      label="Couple can add tables"
      hint={allowed ? "Client may add tables to this layout." : "Client cannot add tables."}
      on={allowed}
      pending={pending}
      testId="floor-plan-couple-may-add"
      onToggle={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void toggle(async (next) => {
          const result = await setFloorPlanCoupleMayAddTablesAction(plan.id, eventId, next);
          if (!result.ok) {
            toast.error(result.message ?? "Could not update add-furniture setting.");
            return result;
          }
          toast.success(next ? "Client table adds allowed." : "Client table adds turned off.");
          await router.refresh();
          return result;
        });
      }}
    />
  );
}

function ClientSubmissionReviewPanel({
  eventId,
  plan,
}: {
  eventId: string;
  plan: FloorPlan;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [note, setNote] = React.useState("");
  if (!venueMayReviewSubmission({ clientLayoutStatus: plan.clientLayoutStatus })) return null;

  return (
    <div
      className="rounded-md border border-amber-300 bg-amber-50/60 px-3 py-3 space-y-2"
      data-testid="floor-plan-client-submission-review"
    >
      <p className="text-sm font-medium text-heading">
        Submitted for review: <span className="font-semibold">{plan.name}</span>
      </p>
      <p className="text-xs text-muted-foreground">
        Your couple has submitted this arrangement
        {plan.clientSubmittedAt
          ? ` (${new Date(plan.clientSubmittedAt).toLocaleString()})`
          : ""}.
        Inspect the layout, then approve or request changes. Approving preserves this arrangement as a
        revision.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={pending}
          data-testid="floor-plan-approve-submission"
          onClick={() => {
            startTransition(async () => {
              const result = await approveClientFloorPlanLayoutAction(plan.id, eventId);
              if (!result.ok) {
                toast.error(result.message ?? "Could not approve.");
                return;
              }
              toast.success("Furniture placement approved and saved as a revision.");
              router.refresh();
            });
          }}
        >
          Approve layout
        </Button>
        <Link
          href={`/events/${eventId}/floor-plans/${plan.id}`}
          className="inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-xs font-medium"
          data-testid="floor-plan-open-submission"
        >
          Inspect layout
        </Link>
      </div>
      <div className="space-y-1.5 pt-1">
        <Label htmlFor={`fp-changes-${plan.id}`} className="text-xs">Request changes</Label>
        <Input
          id={`fp-changes-${plan.id}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="What should the couple update?"
          data-testid="floor-plan-changes-note-input"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pending || !note.trim()}
          data-testid="floor-plan-request-changes"
          onClick={() => {
            startTransition(async () => {
              const result = await requestClientFloorPlanChangesAction(plan.id, eventId, note);
              if (!result.ok) {
                toast.error(result.message ?? "Could not request changes.");
                return;
              }
              toast.success("Changes requested — couple can edit again.");
              setNote("");
              router.refresh();
            });
          }}
        >
          Request changes
        </Button>
      </div>
    </div>
  );
}

/** Post-approval proposed replacement + seating-in-use conflicts (not ordinary selection). */
function LayoutSelectionFollowUpPanel({
  eventId,
  floorPlans,
  operationalFloorPlanId,
  coupleSelectedFloorPlanId,
  couplePreferenceStatus,
  seatingInUseFloorPlanId,
  seatCounts,
  canEdit,
}: {
  eventId: string;
  floorPlans: FloorPlan[];
  operationalFloorPlanId: string | null;
  coupleSelectedFloorPlanId: string | null;
  couplePreferenceStatus: string | null;
  coupleApprovedFloorPlanId: string | null;
  seatingInUseFloorPlanId: string | null;
  seatCounts: Record<string, number>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [caseCChoice, setCaseCChoice] = React.useState<string>("");
  const [confirmB, setConfirmB] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const status = couplePreferenceStatus;
  const proposed = floorPlans.find((p) => p.id === coupleSelectedFloorPlanId) ?? null;
  const working = floorPlans.find((p) => p.id === operationalFloorPlanId) ?? null;
  const currentSeats = operationalFloorPlanId ? (seatCounts[operationalFloorPlanId] ?? 0) : 0;
  const proposedSeats = coupleSelectedFloorPlanId ? (seatCounts[coupleSelectedFloorPlanId] ?? 0) : 0;
  const isProposed = status === "proposed_replacement" && Boolean(proposed);
  const seatingCase =
    isProposed && coupleSelectedFloorPlanId
      ? classifyPreferenceApprovalCase({
          currentOperationalId: operationalFloorPlanId,
          preferredId: coupleSelectedFloorPlanId,
          currentHasSeats: currentSeats > 0,
          preferredHasSeats: proposedSeats > 0,
        })
      : null;
  const seatingInUseSeats = seatingInUseFloorPlanId
    ? (seatCounts[seatingInUseFloorPlanId] ?? 0)
    : 0;
  const seatingHostGap = needsSeatingHostResolution({
    operationalFloorPlanId,
    seatingInUseFloorPlanId,
    operationalSeatCount: currentSeats,
    seatingInUseSeatCount: seatingInUseSeats,
  });
  const multipleSeated = floorPlans.filter((p) => (seatCounts[p.id] ?? 0) > 0).length > 1 && canEdit;
  const needsSeatingResolution = seatingCase === "C" || seatingHostGap;

  if (!preferenceReviewIsActionable({
    status,
    hasPreferred: Boolean(proposed),
    multipleSeated,
    hasError: Boolean(error),
    needsSeatingResolution,
  })) {
    return null;
  }

  const seatingHostPlan = seatingInUseFloorPlanId
    ? floorPlans.find((p) => p.id === seatingInUseFloorPlanId) ?? null
    : null;

  function runDecision(
    input:
      | { decision: "decline" }
      | {
          decision: "accept";
          seatingChoice?: "start_on_proposed";
          seatingInUseFloorPlanId?: string;
        },
  ) {
    if (!canEdit || !eventId) return;
    setError(null);
    startTransition(async () => {
      const result = await decideProposedLayoutReplacementAction(eventId, input);
      if (!result.ok) {
        setError(result.message ?? "Could not save that decision.");
        toast.error(result.message ?? "Could not save that decision.");
        return;
      }
      setConfirmB(false);
      toast.success(
        input.decision === "accept"
          ? "Layout replacement accepted. Sharing and seating stay separate controls."
          : "Proposed layout change declined. Current working arrangement kept.",
      );
      router.refresh();
    });
  }

  return (
    <div
      className="rounded-md border border-primary/30 bg-card px-3 py-3 text-xs text-foreground space-y-2"
      data-testid="floor-plan-preference-review"
    >
      {isProposed && proposed && (
        <>
          <p className="text-sm font-medium text-heading" data-testid="floor-plan-preference-headline">
            A different layout has been requested
          </p>
          <p className="text-muted-foreground" data-testid="floor-plan-preference-detail">
            Your couple would like to use{" "}
            <span className="font-medium text-foreground">{proposed.name}</span>. Your current approved
            arrangement
            {working ? (
              <>
                , <span className="font-medium text-foreground">{working.name}</span>,
              </>
            ) : null}{" "}
            will stay in place until you accept the change.
          </p>
          <div
            className="rounded border border-border bg-background/80 px-2 py-2 space-y-1"
            data-testid="floor-plan-preference-summary"
          >
            <p data-testid="floor-plan-preference-working">
              <span className="text-muted-foreground">Current layout:</span>{" "}
              <span className="font-medium text-foreground">{working?.name ?? "Current arrangement"}</span>
            </p>
            <p>
              <span className="text-muted-foreground">Requested layout:</span>{" "}
              <span className="font-medium text-foreground">{proposed.name}</span>
            </p>
            <p>
              <span className="text-muted-foreground">Existing seating:</span>{" "}
              <span className="font-medium text-foreground">
                {currentSeats > 0
                  ? `${currentSeats} assignment${currentSeats === 1 ? "" : "s"}`
                  : "None on the current layout"}
                {seatingHostPlan
                  ? ` · host ${seatingHostPlan.name}`
                  : working && currentSeats > 0
                    ? ` · host ${working.name}`
                    : ""}
              </span>
            </p>
          </div>
          {canEdit && (
            <div className="space-y-2 pt-1" data-testid="floor-plan-preference-actions">
              {seatingCase === "B" && (
                <div className="rounded border border-border bg-background/80 px-2 py-2 space-y-2" data-testid="floor-plan-case-b">
                  <div className="space-y-2 text-muted-foreground">
                    <p>
                      <span className="font-medium text-foreground">Keep existing seating where it is</span>
                      {" — "}Guest assignments remain with{" "}
                      <span className="font-medium text-foreground">{working?.name ?? "the current layout"}</span>.
                    </p>
                    <p>
                      <span className="font-medium text-foreground">Use the new layout for seating</span>
                      {" — "}Guest assignments will not move automatically. You&apos;ll need to review seating
                      for{" "}
                      <span className="font-medium text-foreground">{proposed.name}</span>.
                    </p>
                  </div>
                  {!confirmB ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending}
                      data-testid="floor-plan-approve-b3-prompt"
                      onClick={() => setConfirmB(true)}
                    >
                      Accept new layout
                    </Button>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={pending}
                        data-testid="floor-plan-approve-b3-confirm"
                        onClick={() =>
                          runDecision({ decision: "accept", seatingChoice: "start_on_proposed" })
                        }
                      >
                        {pending ? "Saving…" : "Confirm accept"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={() => setConfirmB(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  )}
                </div>
              )}
              {seatingCase === "C" && operationalFloorPlanId && (
                <div className="rounded border border-border bg-background/80 px-2 py-2 space-y-2" data-testid="floor-plan-case-c">
                  <p className="text-muted-foreground">
                    Both layouts have seating. Choose which seating arrangement stays in use. Assignments are preserved on both.
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {[{ id: operationalFloorPlanId, name: working?.name ?? "Current working", seats: currentSeats },
                      { id: proposed.id, name: proposed.name, seats: proposedSeats }].map((opt) => (
                      <label key={opt.id} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="seating-in-use"
                          value={opt.id}
                          checked={caseCChoice === opt.id}
                          onChange={() => setCaseCChoice(opt.id)}
                          data-testid={`floor-plan-case-c-option-${opt.id}`}
                        />
                        <span>
                          {opt.name}
                          {opt.seats > 0 ? ` · ${opt.seats} seated` : ""}
                        </span>
                      </label>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending || !caseCChoice}
                    data-testid="floor-plan-approve-case-c"
                    onClick={() =>
                      runDecision({ decision: "accept", seatingInUseFloorPlanId: caseCChoice })
                    }
                  >
                    {pending ? "Saving…" : "Accept with this seating in use"}
                  </Button>
                </div>
              )}
              {seatingCase === "A" && (
                <Button
                  type="button"
                  size="sm"
                  disabled={pending}
                  data-testid="floor-plan-approve-preference"
                  onClick={() => runDecision({ decision: "accept" })}
                >
                  {pending ? "Saving…" : "Accept new layout"}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                data-testid="floor-plan-decline-preference"
                onClick={() => runDecision({ decision: "decline" })}
              >
                Keep current layout
              </Button>
            </div>
          )}
        </>
      )}

      {seatingHostGap && !isProposed && (
        <div
          className="rounded border border-border bg-background/80 px-2 py-2 space-y-2"
          data-testid="floor-plan-case-b-host"
        >
          <p className="text-sm font-medium text-heading">Seating still on a previous layout</p>
          <p className="text-muted-foreground">
            Working layout is{" "}
            <span className="font-medium text-foreground">{working?.name ?? "the new plan"}</span>
            , but seating assignments remain on{" "}
            <span className="font-medium text-foreground">
              {seatingHostPlan?.name ?? "the previous layout"}
            </span>
            . Assignments were not moved. Choose which seating arrangement is in use — this does not
            transfer or delete seats.
          </p>
        </div>
      )}

      {(multipleSeated || seatingHostGap) && (
        <div className="pt-2 border-t border-border/60 space-y-1.5" data-testid="floor-plan-seating-in-use">
          <p className="font-medium text-heading">Seating arrangement in use</p>
          <p className="text-muted-foreground">
            Designate which seating arrangement is currently in use. This does not move or clear assignments.
          </p>
          <div className="flex flex-wrap gap-2">
            {floorPlans
              .filter((p) =>
                (seatCounts[p.id] ?? 0) > 0
                || (seatingHostGap && p.id === operationalFloorPlanId),
              )
              .map((p) => {
                const active = seatingInUseFloorPlanId === p.id;
                const seats = seatCounts[p.id] ?? 0;
                return (
                  <Button
                    key={p.id}
                    type="button"
                    size="sm"
                    variant={active ? "default" : "outline"}
                    disabled={pending}
                    data-testid={`floor-plan-set-seating-in-use-${p.id}`}
                    onClick={() => {
                      startTransition(async () => {
                        const result = await setSeatingInUseFloorPlanAction(
                          eventId,
                          active ? null : p.id,
                        );
                        if (!result.ok) {
                          toast.error(result.message ?? "Could not update seating in use.");
                          return;
                        }
                        toast.success(
                          active
                            ? "Cleared seating-in-use designation."
                            : seats > 0
                              ? `Seating in use: ${p.name}`
                              : `New seating work starts on ${p.name} (prior seats stay on their layout)`,
                        );
                        router.refresh();
                      });
                    }}
                  >
                    {active
                      ? `In use: ${p.name}`
                      : seats > 0
                        ? `Use seating on ${p.name}`
                        : `Start seating on ${p.name}`}
                  </Button>
                );
              })}
          </div>
        </div>
      )}

      {error && (
        <p className="text-destructive" data-testid="floor-plan-preference-error">
          {error} You can retry — prior state was not partially rewritten.
        </p>
      )}
    </div>
  );
}

export function FloorPlanWorkspace({
  eventId, planningClientId = null, floorPlans, templates, offers = [], spaces, eventSpaceId,
  operationalFloorPlanId = null, coupleSelectedFloorPlanId = null,
  couplePreferenceStatus = null, coupleApprovedFloorPlanId = null, seatingInUseFloorPlanId = null,
  seatCounts = {},
  inventoryUsage = [],
  canEdit = true, canDelete = true,
}: {
  eventId: string;
  planningClientId?: string | null;
  floorPlans: FloorPlan[];
  templates: FloorPlanTemplate[];
  offers?: EventFloorPlanOfferWithTemplate[];
  spaces: VenueSpace[];
  eventSpaceId: string | null;
  /** Durable SoR pointer from events.operational_floor_plan_id (working layout). */
  operationalFloorPlanId?: string | null;
  /** Couple preference pointer — independent of working layout. */
  coupleSelectedFloorPlanId?: string | null;
  couplePreferenceStatus?: string | null;
  coupleApprovedFloorPlanId?: string | null;
  seatingInUseFloorPlanId?: string | null;
  /** guest_seat_assignments counts keyed by floor_plan_id (venue page). */
  seatCounts?: Record<string, number>;
  /** Reporting only (Inventory Foundation task) — never blocks or reserves anything. */
  inventoryUsage?: InventoryUsage[];
  /** Owner/Manager/Coordinator — create, edit, share. Staff: false. */
  canEdit?: boolean;
  /** Owner/Manager only — delete plan rows. */
  canDelete?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [method, setMethod] = React.useState<Method>("blank");
  const [name, setName] = React.useState("");
  const [spaceId, setSpaceId] = React.useState(eventSpaceId ?? NO_SPACE);
  const [templateIds, setTemplateIds] = React.useState<string[]>([]);
  const [sourcePlanId, setSourcePlanId] = React.useState("");
  const [pending, startTransition] = React.useTransition();
  const [busyPlanId, setBusyPlanId] = React.useState<string | null>(null);
  const [ensuring, setEnsuring] = React.useState(false);
  const ensureAttempted = React.useRef(false);
  const [setups, setSetups] = React.useState<SetupWithMembers[]>([]);
  const [setupsLoaded, setSetupsLoaded] = React.useState(false);

  React.useEffect(() => {
    if (!eventId) {
      setSetups([]);
      setSetupsLoaded(true);
      return;
    }
    let cancelled = false;
    void listSetupsWithMembersAction(eventId).then((rows) => {
      if (cancelled) return;
      setSetups(rows ?? []);
      setSetupsLoaded(true);
    }).catch(() => {
      if (cancelled) return;
      setSetups([]);
      setSetupsLoaded(true);
    });
    return () => { cancelled = true; };
  }, [eventId, floorPlans.length]);

  function reset() {
    setMethod("blank"); setName(""); setSpaceId(eventSpaceId ?? NO_SPACE); setTemplateIds([]); setSourcePlanId("");
  }

  function toggleTemplate(id: string) {
    setTemplateIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (next.length === 1) {
        const t = templates.find((x) => x.id === next[0]);
        if (t) {
          if (!name.trim()) setName(t.name);
          setSpaceId(t.spaceId ?? eventSpaceId ?? NO_SPACE);
        }
      } else if (next.length > 1) {
        setName("");
      }
      return next;
    });
  }

  function handleRenamePlan(plan: FloorPlan) {
    const next = window.prompt("Rename floor plan", plan.name);
    if (!next || !next.trim() || next.trim() === plan.name) return;
    setBusyPlanId(plan.id);
    startTransition(async () => {
      const result = await renameFloorPlanAction(plan.id, eventId || planningClientId || "", next.trim());
      setBusyPlanId(null);
      if (result.ok) { toast.success("Floor plan renamed."); router.refresh(); }
      else toast.error(result.message ?? "Could not rename floor plan.");
    });
  }

  function handleDeletePlan(plan: FloorPlan) {
    if (!confirm(`Delete "${plan.name}"? This removes every object on it and can't be undone.`)) return;
    setBusyPlanId(plan.id);
    startTransition(async () => {
      const result = await deleteFloorPlanAction(plan.id, eventId || planningClientId || "");
      setBusyPlanId(null);
      if (result.ok) { toast.success("Floor plan deleted."); router.refresh(); }
      else toast.error(result.message ?? "Could not delete floor plan.");
    });
  }

  function handleSourceChange(id: string) {
    setSourcePlanId(id);
    const p = floorPlans.find((x) => x.id === id);
    if (p) {
      if (!name.trim()) setName(`${p.name} (Copy)`);
      setSpaceId(p.spaceId ?? NO_SPACE);
    }
  }

  function handleSubmit() {
    if (method === "apply" && templateIds.length === 0) return;
    if (method === "apply" && templateIds.length === 1 && !name.trim()) return;
    if (method !== "apply" && !name.trim()) return;
    if (method === "duplicate" && !sourcePlanId) return;
    const resolvedSpaceId = spaceId === NO_SPACE ? null : spaceId;

    startTransition(async () => {
      const preBooking = Boolean(planningClientId) && !eventId;

      if (method === "apply") {
        const createdIds: string[] = [];
        for (const tid of templateIds) {
          const t = templates.find((x) => x.id === tid);
          const planName =
            templateIds.length === 1
              ? name.trim()
              : (t?.name?.trim() || "Floor Plan");
          const planSpace = templateIds.length === 1
            ? resolvedSpaceId
            : (t?.spaceId ?? resolvedSpaceId);
          const result = preBooking
            ? await applyClientFloorPlanTemplateAction(planningClientId!, tid, planName, planSpace)
            : await applyTemplateAction(eventId, tid, planName, planSpace);
          if (!result.ok) {
            toast.error(result.message ?? "Could not apply template.");
            if (createdIds.length > 0) router.refresh();
            return;
          }
          createdIds.push(result.floorPlanId);
        }
        setOpen(false);
        reset();
        if (createdIds.length === 1) {
          router.push(preBooking
            ? `/clients/${planningClientId}/floor-plans/${createdIds[0]}`
            : `/events/${eventId}/floor-plans/${createdIds[0]}`);
        } else {
          toast.success(`Applied ${createdIds.length} floor-plan templates.`);
          router.refresh();
        }
        return;
      }

      const result = method === "duplicate"
        ? (preBooking
          ? await duplicateClientFloorPlanAction(planningClientId!, sourcePlanId, name.trim(), resolvedSpaceId)
          : await duplicateFloorPlanAction(eventId, sourcePlanId, name.trim(), resolvedSpaceId))
        : (preBooking
          ? await createClientFloorPlanAction(planningClientId!, name.trim(), resolvedSpaceId)
          : await createFloorPlanAction(eventId, name.trim(), resolvedSpaceId));

      if (result.ok) {
        setOpen(false);
        reset();
        router.push(preBooking
          ? `/clients/${planningClientId}/floor-plans/${result.floorPlanId}`
          : `/events/${eventId}/floor-plans/${result.floorPlanId}`);
      } else {
        toast.error(result.message ?? "Could not create floor plan.");
      }
    });
  }

  const canSubmit =
    method === "apply"
      ? templateIds.length > 0 && (templateIds.length > 1 || !!name.trim())
      : !!name.trim() && (method !== "duplicate" || !!sourcePlanId);
  const submitLabel =
    method === "apply"
      ? (templateIds.length > 1 ? `Apply ${templateIds.length} templates` : "Apply")
      : method === "duplicate"
        ? "Duplicate"
        : "Create Floor Plan";
  const preBooking = Boolean(planningClientId) && !eventId;

  const sharedPlans = floorPlans.filter((p) => p.clientAccess !== "hidden");
  const activeOffers = offers.filter((o) => o.isOffered);
  const offeredLayouts = offeredLayoutsView(offers, floorPlans, coupleSelectedFloorPlanId);
  const [tool, setTool] = React.useState<LayoutTool | null>(null);
  const openTool = !preBooking && eventId && canEdit ? setTool : undefined;
  const workingPlan =
    (operationalFloorPlanId && floorPlans.find((p) => p.id === operationalFloorPlanId))
    || null;
  const otherPlans = floorPlans.filter((p) => p.id !== workingPlan?.id);
  const usesSetupPackage = setupsLoaded && setups.length > 0;
  /** Working layout per setup (not unselected alternatives) that is shared for seating. */
  const seatingRelevantSharedCount = usesSetupPackage
    ? setups.reduce((n, setup) => {
        const workingId = setup.operationalFloorPlanId ?? setup.members[0]?.floorPlanId ?? null;
        if (!workingId) return n;
        const plan = floorPlans.find((p) => p.id === workingId);
        if (!plan || plan.clientAccess === "hidden") return n;
        return n + 1;
      }, 0)
    : sharedPlans.length;

  // Stay on this workspace — do not auto-redirect into the designer.
  // Sole-offer path only: when offers exist but no operational plan yet, ensure once.
  // Skip when complementary setups already exist (no singular working-layout seed).
  React.useEffect(() => {
    if (preBooking || !eventId || !canEdit) return;
    if (!setupsLoaded) return;
    if (usesSetupPackage) return;
    if (operationalFloorPlanId) return;
    if (ensureAttempted.current) return;
    if (activeOffers.length === 0) return;
    ensureAttempted.current = true;
    setEnsuring(true);
    void (async () => {
      const result = await ensureWorkingFloorPlanAction(eventId, null);
      setEnsuring(false);
      if (!result.ok) {
        toast.error(result.message ?? "Could not initialize working layout.");
        return;
      }
      router.refresh();
    })();
  }, [
    preBooking,
    eventId,
    canEdit,
    setupsLoaded,
    usesSetupPackage,
    operationalFloorPlanId,
    activeOffers.length,
    router,
  ]);

  return (
    <div className="space-y-4" data-testid="floor-plan-operational-workspace">
      {!preBooking && eventId ? <FloorPlanRequiredStatus eventId={eventId} floorPlans={floorPlans} /> : null}

      {preBooking ? (
        <p className="text-sm text-muted-foreground" data-testid="floor-plan-workspace-intro">
          Sketch the room for this client. Sharing with the couple waits until this relationship is Booked.
        </p>
      ) : null}

      {!preBooking && (
        <div
          className="space-y-2 rounded-md border border-border bg-card px-3 py-3 sm:px-4"
          data-testid="floor-plan-selection-status"
        >
          {(() => {
            const next = usesSetupPackage
              ? venueSetupPackageNextStep({ setups, floorPlans })
              : venueFloorPlanNextStep({
                  couplePreferenceStatus,
                  workingPlan,
                });
            const selected = coupleSelectedFloorPlanId
              ? floorPlans.find((p) => p.id === coupleSelectedFloorPlanId)
              : null;
            return (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex text-[11px] font-medium px-2 py-0.5 rounded-full border border-border text-muted-foreground"
                    data-testid="floor-plan-workspace-status-badge"
                  >
                    {next.badge}
                  </span>
                  {usesSetupPackage ? (
                    <span className="text-[11px] text-muted-foreground" data-testid="floor-plan-setup-package-status">
                      {setups.length} required setup{setups.length === 1 ? "" : "s"}
                    </span>
                  ) : selected ? (
                    <span className="text-[11px] text-muted-foreground" data-testid="floor-plan-client-selected">
                      Selected layout: <span className="font-medium text-foreground">{selected.name}</span>
                    </span>
                  ) : activeOffers.length > 1 ? (
                    <span className="text-[11px] text-muted-foreground" data-testid="floor-plan-client-pending">
                      Waiting on couple selection among {activeOffers.length} offered layouts
                    </span>
                  ) : activeOffers.length === 1 ? (
                    <span className="text-[11px] text-muted-foreground" data-testid="floor-plan-sole-offer-working">
                      One offered layout
                      {workingPlan ? <> — preparing <span className="font-medium text-foreground">{workingPlan.name}</span></> : null}
                    </span>
                  ) : (
                    <span className="text-[11px] text-muted-foreground" data-testid="floor-plan-no-offers-status">
                      {workingPlan
                        ? <>Working layout: <span className="font-medium text-foreground">{workingPlan.name}</span></>
                        : "No layout yet — add one below."}
                    </span>
                  )}
                </div>
                <p className="text-sm text-foreground" data-testid="floor-plan-workspace-next-step">
                  {next.nextStep}
                </p>
                {couplePreferenceStatus === "proposed_replacement" ? (
                  <p className="sr-only" data-testid="floor-plan-next-review-preference">
                    Replacement requested — review below.
                  </p>
                ) : null}
                {workingPlan && normalizeClientLayoutStatus(workingPlan.clientLayoutStatus) === "submitted" ? (
                  <p className="sr-only" data-testid="floor-plan-next-review-submission">
                    Submitted for review — actions below.
                  </p>
                ) : null}
              </>
            );
          })()}
        </div>
      )}

      {!preBooking && eventId && offeredLayouts.length > 0 ? (
        <div className="space-y-1.5" data-testid="floor-plan-offered-layouts">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Offered layouts</p>
            <button
              type="button"
              className="text-xs font-medium text-foreground underline-offset-2 hover:underline"
              data-testid="floor-plan-edit-offers"
              onClick={() => {
                window.location.hash = "overview";
                window.setTimeout(() => {
                  document.getElementById("event-setup")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }, 80);
              }}
            >
              Edit options
            </button>
          </div>
          <ul className="flex flex-wrap gap-2">
            {offeredLayouts.map((o) => (
              <li
                key={o.id}
                className={`rounded-md border px-3 py-1.5 text-xs ${o.isCouplePick ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card text-foreground"}`}
                data-testid="floor-plan-offered-layout"
                data-couple-pick={o.isCouplePick ? "true" : "false"}
              >
                {o.label}
                {o.isCouplePick ? <span className="ml-1.5 font-semibold text-primary">· Selected layout</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!preBooking && eventId && (
        <LayoutSelectionFollowUpPanel
          eventId={eventId}
          floorPlans={floorPlans}
          operationalFloorPlanId={operationalFloorPlanId}
          coupleSelectedFloorPlanId={coupleSelectedFloorPlanId}
          couplePreferenceStatus={couplePreferenceStatus}
          coupleApprovedFloorPlanId={coupleApprovedFloorPlanId}
          seatingInUseFloorPlanId={seatingInUseFloorPlanId}
          seatCounts={seatCounts}
          canEdit={canEdit}
        />
      )}

      {!preBooking && eventId ? (
        <FloorPlanReviewFlagsPanel
          eventId={eventId}
          floorPlans={floorPlans}
          spaces={spaces}
          canEdit={canEdit}
          hideWhenEmpty
        />
      ) : null}

      {!preBooking && eventId ? (
        <Sheet open={tool !== null} onOpenChange={(next) => { if (!next) setTool(null); }}>
          <SheetContent className="w-full overflow-y-auto sm:max-w-xl" data-testid="floor-plan-tool-sheet">
            <SheetHeader>
              <SheetTitle>{tool === "flip" ? "Link before/after layouts" : "Organize setups"}</SheetTitle>
            </SheetHeader>
            <div className="px-4 pb-6">
              {tool === "setups" ? (
                <FloorPlanSetupPackagePanel
                  eventId={eventId}
                  floorPlans={floorPlans}
                  canEdit={canEdit}
                  seatCounts={seatCounts}
                />
              ) : tool === "flip" ? (
                <FloorPlanFlipPanel eventId={eventId} floorPlans={floorPlans} canEdit={canEdit} />
              ) : null}
            </div>
          </SheetContent>
        </Sheet>
      ) : null}

      {/* Singular-layout path only — setup package keeps review/reopen on each setup card. */}
      {!preBooking && eventId && !usesSetupPackage
        ? floorPlans
            .filter((p) => venueMayReviewSubmission({ clientLayoutStatus: p.clientLayoutStatus }))
            .map((submitted) => (
              <ClientSubmissionReviewPanel key={submitted.id} eventId={eventId} plan={submitted} />
            ))
        : null}

      {!preBooking && eventId && canEdit && !usesSetupPackage
        ? floorPlans
            .filter((p) => normalizeClientLayoutStatus(p.clientLayoutStatus) === "approved" && !p.finalizedAt)
            .map((approved) => (
              <div
                key={`reopen-${approved.id}`}
                className="rounded-md border border-border bg-card px-3 py-2.5 text-xs space-y-2"
                data-testid="floor-plan-approved-reopen"
              >
                <p className="text-sm font-medium text-heading">
                  Approved arrangement: <span className="font-semibold">{approved.name}</span>
                </p>
                <p className="text-muted-foreground">
                  Physical editing is locked so the approved arrangement stays intact. Reopen when the
                  couple (or you) should propose further furniture changes. The approved revision is kept.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="floor-plan-reopen-approved"
                  onClick={() => {
                    void (async () => {
                      const result = await reopenClientFloorPlanLayoutAction(approved.id, eventId);
                      if (!result.ok) {
                        toast.error(result.message ?? "Could not reopen.");
                        return;
                      }
                      toast.success("Physical editing reopened. Approved revision preserved.");
                      router.refresh();
                    })();
                  }}
                >
                  Reopen physical editing
                </Button>
              </div>
            ))
        : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {!preBooking && seatingRelevantSharedCount > 0 && (
          <Button type="button" variant="outline" render={<Link href={`/events/${eventId}/seating`} />}>
            Open Event Day Seating
          </Button>
        )}
        {canEdit ? (
          <Button
            type="button"
            variant="outline"
            data-testid="floor-plan-add-layout"
            onClick={() => { reset(); setOpen(true); }}
          >
            + Additional layout
          </Button>
        ) : null}
      </div>
      {!canEdit && (
        <p className="text-xs text-muted-foreground">
          View-only — ask an Owner, Manager, or Coordinator to create or edit floor plans.
        </p>
      )}

      {ensuring ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="floor-plan-ensuring-working">
          <Loader2 className="h-4 w-4 animate-spin" /> Opening this event&apos;s working layout…
        </p>
      ) : null}

      {seatingRelevantSharedCount > 1 && (
        <div
          className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-foreground"
          data-testid="floor-plan-seating-share-note"
        >
          {usesSetupPackage
            ? `${seatingRelevantSharedCount} setup working layouts are shared for seating. Unselected alternatives are not additional seating requirements. Seating on one setup does not replace another.`
            : `${seatingRelevantSharedCount} floor plans are shared for seating. Each plan is independent — sharing one does not replace another.`}
        </div>
      )}

      {!ensuring && !workingPlan && floorPlans.length === 0 ? (
        <div
          className="htc-surface-guidance flex flex-col items-center justify-center gap-2 py-12 px-4 text-center"
          data-testid="floor-plan-empty-no-working"
        >
          <p className="text-sm font-medium text-heading">No layout for this event yet</p>
          <p className="max-w-md text-xs text-muted-foreground">
            {activeOffers.length === 1
              ? "One layout is already offered. Refresh if it does not appear, or confirm the offer under Event setup."
              : activeOffers.length > 1
                ? "The couple is choosing from the layouts above. When they pick one, you'll review it here. You can also add a layout yourself."
                : "Add a layout to arrange the room. Share it when the couple should see it."}
          </p>
          {canEdit && activeOffers.length === 0 ? (
            <div className="mt-2 flex flex-col items-center gap-2">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  data-testid="floor-plan-first-additional-layout-cta"
                  onClick={() => { reset(); setOpen(true); }}
                >
                  + Add a layout
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="floor-plan-first-layout-setup-cta"
                  onClick={() => {
                    window.location.hash = "overview";
                    window.setTimeout(() => {
                      document.getElementById("event-setup")?.scrollIntoView({
                        behavior: "smooth",
                        block: "start",
                      });
                    }, 80);
                  }}
                >
                  Offer options in Event setup
                </Button>
              </div>
              <p className="max-w-md text-[11px] text-muted-foreground" data-testid="floor-plan-first-use-path-hint">
                Most events start with Add a layout here. Offer options in Event setup only when the couple should choose among layouts.
              </p>
            </div>
          ) : canEdit ? (
            <Button type="button" size="sm" className="mt-2" variant="outline" onClick={() => { reset(); setOpen(true); }}>
              + Add a layout
            </Button>
          ) : null}
        </div>
      ) : !ensuring && usesSetupPackage ? (
        <FloorPlanSetupWorkspaceView
          eventId={eventId}
          setups={setups}
          floorPlans={floorPlans}
          spaces={spaces}
          canEdit={canEdit}
          onOrganizeSetups={openTool ? () => openTool("setups") : undefined}
        />
      ) : !ensuring && workingPlan ? (
        <div className="space-y-3" data-testid="floor-plan-working-card">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Working layout</p>
          <FloorPlanCard
            eventId={eventId}
            planningClientId={planningClientId}
            plan={workingPlan}
            spaces={spaces}
            busy={busyPlanId === workingPlan.id}
            isOperational
            isCoupleSelected={coupleSelectedFloorPlanId === workingPlan.id}
            canEdit={canEdit}
            canDelete={canDelete}
            onRename={() => handleRenamePlan(workingPlan)}
            onDelete={() => handleDeletePlan(workingPlan)}
            onOpenTool={openTool}
            offerSetWorking={shouldOfferSetAsWorkingLayout({
              setups,
              planId: workingPlan.id,
              isOperationalForEvent: true,
            })}
          />
          {otherPlans.length > 0 ? (
            <div className="space-y-2" data-testid="floor-plan-other-layouts">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Additional layouts</p>
              <p className="text-[11px] text-muted-foreground" data-testid="floor-plan-multi-layout-note">
                These layouts are available on this event alongside the working layout. Open any layout to edit it.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {otherPlans.map((plan) => (
                  <FloorPlanCard
                    key={plan.id}
                    eventId={eventId}
                    planningClientId={planningClientId}
                    plan={plan}
                    spaces={spaces}
                    busy={busyPlanId === plan.id}
                    isOperational={operationalFloorPlanId === plan.id}
                    isCoupleSelected={coupleSelectedFloorPlanId === plan.id}
                    canEdit={canEdit}
                    canDelete={canDelete}
                    onRename={() => handleRenamePlan(plan)}
                    onDelete={() => handleDeletePlan(plan)}
                    onOpenTool={openTool}
                    offerSetWorking={shouldOfferSetAsWorkingLayout({
                      setups,
                      planId: plan.id,
                      isOperationalForEvent: operationalFloorPlanId === plan.id,
                    })}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : !ensuring && floorPlans.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {floorPlans.map((plan) => (
            <FloorPlanCard
              key={plan.id} eventId={eventId} planningClientId={planningClientId} plan={plan} spaces={spaces}
              busy={busyPlanId === plan.id}
              isOperational={operationalFloorPlanId === plan.id}
              isCoupleSelected={coupleSelectedFloorPlanId === plan.id}
              canEdit={canEdit}
              canDelete={canDelete}
              onRename={() => handleRenamePlan(plan)}
              onDelete={() => handleDeletePlan(plan)}
              onOpenTool={openTool}
              offerSetWorking={shouldOfferSetAsWorkingLayout({
                setups,
                planId: plan.id,
                isOperationalForEvent: operationalFloorPlanId === plan.id,
              })}
            />
          ))}
        </div>
      ) : null}

      {inventoryUsage.length > 0 && (
        <div className="space-y-2 rounded-sm border border-border bg-muted/20 p-4" data-testid="floor-plan-workspace-inventory-usage">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Inventory Usage</p>
          <p className="text-[11px] text-muted-foreground" data-testid="floor-plan-workspace-inventory-usage-legend">
            Available is venue inventory on hand. Used is peak concurrent demand across this
            event&apos;s working layouts (one per setup), after inventory sharing settings and
            activity times. Unselected alternatives are not counted. Missing activity times mean
            reuse is not assumed. Reporting only — does not block venue placement.
            Remaining = Available − Used.
          </p>
          {inventoryUsage.some((u) => u.reuseUncertain) ? (
            <p className="text-[11px] text-amber-900" data-testid="floor-plan-workspace-inventory-reuse-uncertain">
              Some setups are missing activity start/end times, so inventory reuse between them was
              not assumed. Set activity times on the booking to allow reuse accounting.
            </p>
          ) : null}
          <ul className="space-y-1">
            {inventoryUsage.map((u) => {
              const remaining = u.quantityAvailable - u.quantityUsed;
              return (
                <li key={u.itemId} className={`flex items-center justify-between text-sm ${remaining < 0 ? "text-destructive" : ""}`}>
                  <span className={remaining < 0 ? "" : "text-foreground"}>{u.name}</span>
                  <span className={remaining < 0 ? "" : "text-muted-foreground"}>
                    {u.quantityUsed} used on event · {u.quantityAvailable} available at venue · {remaining} remaining
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <Sheet open={open} onOpenChange={(v) => { setOpen(v); if (!v) reset(); }}>
        <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader className="mb-6">
            <SheetTitle>How would you like to start?</SheetTitle>
          </SheetHeader>

          <div className="space-y-4">
            <RadioGroup value={method} onValueChange={(v) => setMethod(v as Method)}>
              <label className="flex items-center gap-2 text-sm">
                <RadioGroupItem value="apply" disabled={templates.length === 0} />
                Apply Template
              </label>
              <label className="flex items-center gap-2 text-sm">
                <RadioGroupItem value="duplicate" disabled={floorPlans.length === 0} />
                Duplicate Existing Floor Plan
              </label>
              <label className="flex items-center gap-2 text-sm">
                <RadioGroupItem value="blank" />
                Blank Floor Plan
              </label>
            </RadioGroup>

            {method === "apply" && (
              <div className="space-y-2" data-testid="floor-plan-apply-templates">
                <Label className="text-xs">Templates</Label>
                <p className="text-[11px] text-muted-foreground">
                  Select one or more. Each template becomes its own independent floor plan on this booking.
                </p>
                {templates.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No templates in your library yet.</p>
                ) : (
                  <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-md border border-border p-2">
                    {templates.map((t) => (
                      <li key={t.id}>
                        <label className="flex cursor-pointer items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={templateIds.includes(t.id)}
                            onChange={() => toggleTemplate(t.id)}
                            data-testid={`floor-plan-template-${t.id}`}
                          />
                          <span className="min-w-0">
                            <span className="font-medium text-foreground">{t.name}</span>
                            {t.spaceId ? (
                              <span className="block text-[11px] text-muted-foreground">
                                {spaceName(spaces, t.spaceId) ?? "Linked space"}
                              </span>
                            ) : null}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {method === "duplicate" && (
              <div className="space-y-1.5">
                <Label className="text-xs">Existing floor plan</Label>
                <Select value={sourcePlanId} onValueChange={handleSourceChange} items={floorPlans.map((p) => ({ value: p.id, label: p.name }))}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue placeholder="Choose a floor plan" /></SelectTrigger>
                  <SelectContent>
                    {floorPlans.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}

            {(method !== "apply" || templateIds.length <= 1) && (
              <div className="space-y-1.5">
                <Label className="text-xs">Floor Plan Name</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Reception" className="h-9 text-sm" />
              </div>
            )}
            {method === "apply" && templateIds.length > 1 ? (
              <p className="text-[11px] text-muted-foreground">
                Each plan is named after its template. You can rename plans afterward.
              </p>
            ) : null}

            {(method !== "apply" || templateIds.length <= 1) && (
              <div className="space-y-1.5">
                <Label className="text-xs">Venue Space (optional if inherited)</Label>
                <Select value={spaceId} onValueChange={setSpaceId} items={[{ value: NO_SPACE, label: "No specific space" }, ...spaces.map((s) => ({ value: s.id, label: s.name }))]}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_SPACE}>No specific space</SelectItem>
                    {spaces.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <div className="mt-6 flex items-center justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => { setOpen(false); reset(); }} disabled={pending}>Cancel</Button>
            <Button type="button" disabled={!canSubmit || pending} onClick={handleSubmit}>
              {pending ? <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />Creating…</> : submitLabel}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
