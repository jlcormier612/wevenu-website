export type PlanningTipAudience = "clients" | "guests" | "both";

export type PlanningTip = {
  id: string;
  venueId: string;
  category: string;
  title: string;
  body: string;
  published: boolean;
  audience: PlanningTipAudience;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
};

/** Outbound portal/guest tip (no draft fields). */
export type PublishedPlanningTip = {
  id: string;
  category: string;
  title: string;
  body: string;
  sortOrder: number;
};

export type PlanningTipCategoryGroup = {
  category: string;
  tips: PublishedPlanningTip[];
};
