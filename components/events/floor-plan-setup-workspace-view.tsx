"use client";

/**
 * Setup-first venue Floor Plans overview for events with required setups.
 * Complementary setups are co-equal — not singular working vs “other.”
 */

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  approveClientFloorPlanLayoutAction,
  reopenClientFloorPlanLayoutAction,
  requestClientFloorPlanChangesAction,
  setSetupWorkingLayoutAction,
} from "@/app/(app)/events/[id]/floor-plan-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { VenueSpace } from "@/lib/availability/types";
import {
  normalizeClientLayoutStatus,
  venueMayReviewSubmission,
} from "@/lib/floor-plans/client-layout-review";
import type { SetupWithMembers } from "@/lib/floor-plans/setups";
import type { FloorPlan } from "@/lib/floor-plans/types";
import { plansUnassignedToSetups } from "@/lib/floor-plans/setup-presentation";

function spaceLabel(spaces: VenueSpace[], spaceId: string | null): string {
  if (!spaceId) return "No room assigned";
  return spaces.find((s) => s.id === spaceId)?.name ?? "No room assigned";
}

function layoutStatusLabel(plan: FloorPlan): string {
  if (plan.finalizedAt) return "Ready";
  const status = normalizeClientLayoutStatus(plan.clientLayoutStatus);
  if (status === "submitted") return "Submitted for review";
  if (status === "approved") return "Approved";
  if (status === "changes_requested") return "Changes requested";
  if (plan.sharedWithCouple) return "Shared with couple";
  return "In progress";
}

function visibilityBits(plan: FloorPlan): string {
  const parts: string[] = [];
  if (plan.sharedWithCouple) parts.push("Visible to couple");
  else parts.push("Not shared");
  if (plan.clientAccess === "view") parts.push("Seating open");
  else if (plan.clientAccess === "hidden") parts.push("Seating hidden");
  return parts.join(" · ");
}

export function FloorPlanSetupWorkspaceView({
  eventId,
  setups,
  floorPlans,
  spaces,
  canEdit,
  onOrganizeSetups,
}: {
  eventId: string;
  setups: SetupWithMembers[];
  floorPlans: FloorPlan[];
  spaces: VenueSpace[];
  canEdit: boolean;
  onOrganizeSetups?: () => void;
}) {
  const router = useRouter();
  const [pendingId, setPendingId] = React.useState<string | null>(null);
  const [changeNotes, setChangeNotes] = React.useState<Record<string, string>>({});
  const unassigned = plansUnassignedToSetups(floorPlans, setups);

  async function setWorking(setupId: string, floorPlanId: string) {
    setPendingId(floorPlanId);
    const result = await setSetupWorkingLayoutAction(eventId, setupId, floorPlanId);
    setPendingId(null);
    if (!result.ok) {
      toast.error(result.message ?? "Could not update this setup’s working layout.");
      return;
    }
    toast.success("Working layout updated for this setup.");
    router.refresh();
  }

  async function approveLayout(planId: string) {
    setPendingId(planId);
    const result = await approveClientFloorPlanLayoutAction(planId, eventId);
    setPendingId(null);
    if (!result.ok) {
      toast.error(result.message ?? "Could not approve.");
      return;
    }
    toast.success("Furniture placement approved and saved as a revision.");
    router.refresh();
  }

  async function reopenLayout(planId: string) {
    setPendingId(planId);
    const result = await reopenClientFloorPlanLayoutAction(planId, eventId);
    setPendingId(null);
    if (!result.ok) {
      toast.error(result.message ?? "Could not reopen.");
      return;
    }
    toast.success("Physical editing reopened. Approved revision preserved.");
    router.refresh();
  }

  async function requestChanges(planId: string) {
    const note = (changeNotes[planId] ?? "").trim();
    if (!note) return;
    setPendingId(planId);
    const result = await requestClientFloorPlanChangesAction(planId, eventId, note);
    setPendingId(null);
    if (!result.ok) {
      toast.error(result.message ?? "Could not request changes.");
      return;
    }
    toast.success("Changes requested — couple can edit again.");
    setChangeNotes((prev) => ({ ...prev, [planId]: "" }));
    router.refresh();
  }

  return (
    <div className="space-y-4" data-testid="floor-plan-setup-workspace">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Required setups
        </p>
        {canEdit && onOrganizeSetups ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onOrganizeSetups}
            data-testid="floor-plan-organize-setups"
          >
            Organize setups
          </Button>
        ) : null}
      </div>

      <div className="space-y-3">
        {setups.map((setup) => {
          const members = setup.members
            .slice()
            .sort((a, b) => a.sortOrder - b.sortOrder);
          const workingId = setup.operationalFloorPlanId ?? members[0]?.floorPlanId ?? null;
          return (
            <section
              key={setup.id}
              className="rounded-md border border-border bg-card px-3 py-3 space-y-3"
              data-testid={`floor-plan-setup-section-${setup.id}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Setup
                  </p>
                  <h3 className="text-sm font-semibold text-heading">{setup.name}</h3>
                  {setup.couplePreferenceStatus === "proposed_replacement" ? (
                    <p className="text-xs text-amber-800 mt-1">
                      Layout change requested — review in Organize setups.
                    </p>
                  ) : null}
                </div>
              </div>

              {members.length === 0 ? (
                <p className="text-xs text-muted-foreground" data-testid={`floor-plan-setup-empty-${setup.id}`}>
                  No layout attached yet. Use Organize setups to attach one, or add a layout.
                </p>
              ) : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {members.map((m) => {
                    const plan = floorPlans.find((p) => p.id === m.floorPlanId);
                    if (!plan) return null;
                    const isWorking = workingId === m.floorPlanId;
                    const isAlt = !isWorking && members.length > 1;
                    const status = normalizeClientLayoutStatus(plan.clientLayoutStatus);
                    const needsReview = venueMayReviewSubmission({
                      clientLayoutStatus: plan.clientLayoutStatus,
                    });
                    const approvedLocked = status === "approved" && !plan.finalizedAt;
                    return (
                      <li
                        key={m.floorPlanId}
                        className="rounded-md border border-border bg-background p-3 space-y-2"
                        data-testid={`floor-plan-setup-layout-${setup.id}-${m.floorPlanId}`}
                      >
                        <div className="space-y-1">
                          <p className="text-sm font-medium text-heading truncate">{plan.name}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {spaceLabel(spaces, plan.spaceId)}
                            {" · "}
                            {isWorking
                              ? "Working layout for this setup"
                              : isAlt
                                ? "Alternative for this setup"
                                : "Layout for this setup"}
                          </p>
                          <p className="text-[11px] text-muted-foreground" data-testid={`floor-plan-setup-layout-status-${plan.id}`}>
                            {layoutStatusLabel(plan)}
                            {" · "}
                            {visibilityBits(plan)}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Link
                            href={`/events/${eventId}/floor-plans/${plan.id}`}
                            className="inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-xs font-medium text-heading hover:border-primary/40"
                            data-testid={`floor-plan-setup-open-${m.floorPlanId}`}
                          >
                            Open layout
                          </Link>
                          {canEdit && isAlt ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={pendingId === m.floorPlanId}
                              onClick={() => void setWorking(setup.id, m.floorPlanId)}
                              data-testid={`floor-plan-setup-set-working-${m.floorPlanId}`}
                            >
                              Use as working for {setup.name}
                            </Button>
                          ) : null}
                        </div>

                        {canEdit && needsReview ? (
                          <div
                            className="rounded-md border border-amber-300 bg-amber-50/60 px-2.5 py-2 space-y-2"
                            data-testid={`floor-plan-setup-review-${plan.id}`}
                          >
                            <p className="text-[11px] text-muted-foreground">
                              Couple submitted this arrangement for review.
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                size="sm"
                                disabled={pendingId === plan.id}
                                data-testid={`floor-plan-setup-approve-${plan.id}`}
                                onClick={() => void approveLayout(plan.id)}
                              >
                                Approve layout
                              </Button>
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor={`fp-chg-${plan.id}`} className="text-[11px]">
                                Request changes
                              </Label>
                              <Input
                                id={`fp-chg-${plan.id}`}
                                value={changeNotes[plan.id] ?? ""}
                                onChange={(e) =>
                                  setChangeNotes((prev) => ({ ...prev, [plan.id]: e.target.value }))
                                }
                                placeholder="What should the couple update?"
                                data-testid={`floor-plan-setup-changes-note-${plan.id}`}
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={pendingId === plan.id || !(changeNotes[plan.id] ?? "").trim()}
                                data-testid={`floor-plan-setup-request-changes-${plan.id}`}
                                onClick={() => void requestChanges(plan.id)}
                              >
                                Request changes
                              </Button>
                            </div>
                          </div>
                        ) : null}

                        {canEdit && approvedLocked ? (
                          <div
                            className="rounded-md border border-border bg-muted/20 px-2.5 py-2 space-y-2"
                            data-testid={`floor-plan-setup-approved-${plan.id}`}
                          >
                            <p className="text-[11px] text-muted-foreground">
                              Placement approved for this setup. Physical editing is locked; the approved
                              revision is kept if you reopen.
                            </p>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={pendingId === plan.id}
                              data-testid={`floor-plan-setup-reopen-${plan.id}`}
                              onClick={() => void reopenLayout(plan.id)}
                            >
                              Reopen physical editing
                            </Button>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      {unassigned.length > 0 ? (
        <div className="space-y-2" data-testid="floor-plan-unassigned-layouts">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Layouts not in a setup
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {unassigned.map((plan) => (
              <li key={plan.id} className="rounded-md border border-dashed border-border px-3 py-2">
                <p className="text-sm font-medium text-heading truncate">{plan.name}</p>
                <Link
                  href={`/events/${eventId}/floor-plans/${plan.id}`}
                  className="mt-1 inline-flex text-xs font-medium text-primary"
                >
                  Open layout →
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
