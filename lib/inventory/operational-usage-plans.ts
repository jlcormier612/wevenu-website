/**
 * Which floor plans count toward event-level Inventory Usage.
 *
 * Complementary setups are independent: each setup contributes its *working*
 * layout (operational → couple-selected → first member). Unselected alternatives
 * stay on the canvas for planning but must not inflate operational usage.
 *
 * Events without setups keep legacy behavior: every plan on the event counts.
 *
 * Reporting only — does not reserve, allocate, or mutate inventory / Event Orders.
 */

import { workingLayoutIdForSetup } from "@/lib/seating/multi-layout-completion";

export type UsageSetupInput = {
  operationalPlanId?: string | null;
  coupleSelectedPlanId?: string | null;
  /** Member plan ids in sort order (first is fallback working layout). */
  memberPlanIds: string[];
};

/**
 * Plan ids whose linked placements count in getUsageForEvent.
 * Deduplicated. Empty setups → empty list (caller should fall back to all plans).
 */
export function operationalPlanIdsForInventoryUsage(input: {
  setups: readonly UsageSetupInput[];
  /** All floor plan ids on the event (legacy fallback when no setups). */
  allPlanIds: readonly string[];
}): string[] {
  if (input.setups.length === 0) {
    return [...new Set(input.allPlanIds.filter(Boolean))];
  }
  const ids: string[] = [];
  for (const s of input.setups) {
    const working = workingLayoutIdForSetup({
      operationalPlanId: s.operationalPlanId,
      coupleSelectedPlanId: s.coupleSelectedPlanId,
      memberPlanIds: s.memberPlanIds,
    });
    if (working) ids.push(working);
  }
  return [...new Set(ids)];
}
