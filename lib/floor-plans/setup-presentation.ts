/**
 * Setup-aware venue/client floor-plan presentation helpers.
 * Complementary setups are co-equal parts of an event — not competing
 * whole-event “working layout” alternatives.
 */
import { normalizeClientLayoutStatus } from "@/lib/floor-plans/client-layout-review";
import type { SetupWithMembers } from "@/lib/floor-plans/setups";
import type { FloorPlan } from "@/lib/floor-plans/types";

export type SetupPresentationStatus = {
  badge: string;
  nextStep: string;
};

function planById(
  floorPlans: FloorPlan[],
  id: string | null | undefined,
): FloorPlan | null {
  if (!id) return null;
  return floorPlans.find((p) => p.id === id) ?? null;
}

function setupWorkingPlan(
  setup: SetupWithMembers,
  floorPlans: FloorPlan[],
): FloorPlan | null {
  return (
    planById(floorPlans, setup.operationalFloorPlanId)
    ?? planById(floorPlans, setup.members[0]?.floorPlanId)
    ?? null
  );
}

/** Aggregate venue status when required setups exist. */
export function venueSetupPackageNextStep(input: {
  setups: SetupWithMembers[];
  floorPlans: FloorPlan[];
}): SetupPresentationStatus {
  const { setups, floorPlans } = input;
  if (setups.length === 0) {
    return {
      badge: "Not started",
      nextStep: "No layouts yet. Add a layout or inherit from Event Setup.",
    };
  }

  const named = setups.map((s) => s.name).filter(Boolean);
  const label =
    named.length <= 3
      ? named.join(" · ")
      : `${named.slice(0, 2).join(" · ")} · +${named.length - 2} more`;

  let proposed = 0;
  let submitted = 0;
  let approved = 0;
  let ready = 0;
  let missingWorking = 0;

  for (const setup of setups) {
    if (setup.couplePreferenceStatus === "proposed_replacement") proposed += 1;
    const working = setupWorkingPlan(setup, floorPlans);
    if (!working) {
      missingWorking += 1;
      continue;
    }
    if (working.finalizedAt) {
      ready += 1;
      continue;
    }
    const status = normalizeClientLayoutStatus(working.clientLayoutStatus);
    if (status === "submitted") submitted += 1;
    else if (status === "approved") approved += 1;
  }

  if (proposed > 0) {
    return {
      badge: "Replacement requested",
      nextStep: "A layout change was requested for one or more setups. Review below.",
    };
  }
  if (missingWorking > 0) {
    return {
      badge: "In progress",
      nextStep: `${label}: prepare a layout for each required setup.`,
    };
  }
  if (submitted > 0) {
    return {
      badge: "Awaiting review",
      nextStep: `${label}: one or more layouts are waiting for your review.`,
    };
  }
  if (ready === setups.length) {
    return {
      badge: "Ready",
      nextStep: `${label}: all setups are finalized.`,
    };
  }
  if (approved === setups.length) {
    return {
      badge: "Approved",
      nextStep: `${label}: layouts are approved. Mark Ready when everything is finalized.`,
    };
  }
  return {
    badge: "Prepared",
    nextStep: `${label}: each setup has its own layout — open a setup to edit, share, or review.`,
  };
}

/** Member floor-plan ids belonging to any required setup. */
export function setupMemberFloorPlanIds(setups: SetupWithMembers[]): Set<string> {
  const ids = new Set<string>();
  for (const setup of setups) {
    for (const m of setup.members) ids.add(m.floorPlanId);
    if (setup.operationalFloorPlanId) ids.add(setup.operationalFloorPlanId);
  }
  return ids;
}

/**
 * When setups exist, "Set as working layout" is only for alternatives
 * within a setup (not for competing complementary peers).
 */
export function shouldOfferSetAsWorkingLayout(input: {
  setups: SetupWithMembers[];
  planId: string;
  isOperationalForEvent: boolean;
}): boolean {
  const { setups, planId, isOperationalForEvent } = input;
  if (setups.length === 0) return !isOperationalForEvent;
  if (isOperationalForEvent) return false;

  const owning = setups.find(
    (s) =>
      s.members.some((m) => m.floorPlanId === planId)
      || s.operationalFloorPlanId === planId,
  );
  if (!owning) return true; // unassigned plan — legacy attach path
  // Already the setup's working layout — do not offer set-working as if it competes.
  if (owning.operationalFloorPlanId === planId) return false;
  // Alternative within the setup — may become that setup's working layout.
  return owning.members.some((m) => m.floorPlanId === planId);
}

export function plansUnassignedToSetups(
  floorPlans: FloorPlan[],
  setups: SetupWithMembers[],
): FloorPlan[] {
  const assigned = setupMemberFloorPlanIds(setups);
  return floorPlans.filter((p) => !assigned.has(p.id));
}
