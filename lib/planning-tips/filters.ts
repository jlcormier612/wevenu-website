import type {
  PlanningTip,
  PlanningTipAudience,
  PlanningTipCategoryGroup,
  PublishedPlanningTip,
} from "@/lib/planning-tips/types";

const AUDIENCES = new Set<PlanningTipAudience>(["clients", "guests", "both"]);

export function normalizePlanningTipAudience(raw: unknown): PlanningTipAudience {
  if (typeof raw === "string" && AUDIENCES.has(raw as PlanningTipAudience)) {
    return raw as PlanningTipAudience;
  }
  return "clients";
}

/** Outbound visibility — drafts never leave the editor. */
export function isPlanningTipPublished(tip: Pick<PlanningTip, "published">): boolean {
  return tip.published === true;
}

export function isPlanningTipVisibleToClients(
  tip: Pick<PlanningTip, "published" | "audience">,
): boolean {
  if (!isPlanningTipPublished(tip)) return false;
  return tip.audience === "clients" || tip.audience === "both";
}

export function isPlanningTipVisibleToGuests(
  tip: Pick<PlanningTip, "published" | "audience">,
): boolean {
  if (!isPlanningTipPublished(tip)) return false;
  return tip.audience === "guests" || tip.audience === "both";
}

/** Nav / section gate: any published client-facing tip. */
export function couplePlanningTipsNavVisible(
  tips: ReadonlyArray<Pick<PlanningTip, "published" | "audience">> | null | undefined,
): boolean {
  if (!tips?.length) return false;
  return tips.some(isPlanningTipVisibleToClients);
}

export function toPublishedPlanningTip(
  tip: Pick<PlanningTip, "id" | "category" | "title" | "body" | "sortOrder">,
): PublishedPlanningTip {
  return {
    id: tip.id,
    category: tip.category.trim() || "General",
    title: tip.title,
    body: tip.body,
    sortOrder: tip.sortOrder,
  };
}

/** Group published tips by category; preserve first-seen category order then sort_order. */
export function groupPlanningTipsByCategory(
  tips: ReadonlyArray<PublishedPlanningTip>,
): PlanningTipCategoryGroup[] {
  const order: string[] = [];
  const map = new Map<string, PublishedPlanningTip[]>();
  const sorted = [...tips].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.title.localeCompare(b.title);
  });
  for (const tip of sorted) {
    const category = tip.category.trim() || "General";
    if (!map.has(category)) {
      map.set(category, []);
      order.push(category);
    }
    map.get(category)!.push({ ...tip, category });
  }
  return order.map((category) => ({
    category,
    tips: map.get(category) ?? [],
  }));
}

export function filterClientPortalTips(
  tips: ReadonlyArray<PlanningTip>,
): PublishedPlanningTip[] {
  return tips.filter(isPlanningTipVisibleToClients).map(toPublishedPlanningTip);
}
