/**
 * Optional guided resource setup preferences for Make HTC yours.
 *
 * Stored inside venue_setup_hub_state.operational_resource_choices under a
 * reserved nested key so we reuse the existing jsonb column (no migration).
 * Operational "using" / "not_using" keys remain unchanged; parsers ignore
 * this nested blob.
 *
 * Selections only personalize assistance — they never gate features, archive
 * resources, or change milestone completion.
 */

import { withSetupHubReturn } from "@/lib/setup-hub/phase-b1-routes";

export const GUIDED_RESOURCE_SETUP_KEY = "__guided_resource_setup" as const;

export const GUIDED_RESOURCE_CATEGORIES = [
  "furniture_equipment",
  "linens_decor",
  "food_catering",
  "bar_beverages",
  "services_enhancements",
] as const;

export type GuidedResourceCategory = (typeof GUIDED_RESOURCE_CATEGORIES)[number];

export type GuidedCategoryDisposition =
  | "configure"
  | "skip"
  | "already_done"
  | "later"
  | "not_applicable";

export type GuidedResourceSetupStatus =
  | "not_started"
  | "in_progress"
  | "completed"
  | "exited_not_applicable";

export const GUIDED_ACTIVITY_IDS = [
  "furniture",
  "linens",
  "catering",
  "bar",
  "services",
  "floor_plans",
  "event_order_templates",
] as const;

export type GuidedActivityId = (typeof GUIDED_ACTIVITY_IDS)[number];

export type GuidedActivityProgress = "pending" | "done" | "later";

export type GuidedResourceSetupState = {
  status: GuidedResourceSetupStatus;
  /** Categories the venue said they provide (derived from non-skip answers). */
  provides: GuidedResourceCategory[];
  /** Per-category assistance disposition. */
  dispositions: Partial<Record<GuidedResourceCategory, GuidedCategoryDisposition>>;
  /** Wizard step key last visited — resume support. */
  lastStep: string | null;
  updatedAt: string | null;
  /** User acknowledgment of recommended activities (not business readiness). */
  activityProgress: Partial<Record<GuidedActivityId, GuidedActivityProgress>>;
};

export const EMPTY_GUIDED_RESOURCE_SETUP: GuidedResourceSetupState = {
  status: "not_started",
  provides: [],
  dispositions: {},
  lastStep: null,
  updatedAt: null,
  activityProgress: {},
};

export const GUIDED_CATEGORY_LABELS: Record<GuidedResourceCategory, string> = {
  furniture_equipment: "Furniture & equipment",
  linens_decor: "Linens & décor",
  food_catering: "Food & catering",
  bar_beverages: "Bar & beverages",
  services_enhancements: "Services & enhancements",
};

/** Exact conversational questions — one per resource area. */
export const GUIDED_CATEGORY_QUESTIONS: Record<GuidedResourceCategory, string> = {
  furniture_equipment: "Do you provide tables, chairs or other equipment for events?",
  linens_decor: "Do you provide linens, table settings or decorations for events?",
  food_catering: "Do you provide food or catering for events?",
  bar_beverages: "Do you provide bar service or beverages for events?",
  services_enhancements:
    "Do you provide additional services or extras, such as coordination, lighting or special enhancements?",
};

/** Radio answers shown for every resource question. */
export const GUIDED_ANSWER_OPTIONS: {
  value: GuidedCategoryDisposition;
  label: string;
}[] = [
  { value: "configure", label: "Yes, help me set this up." },
  { value: "already_done", label: "Yes, I've already set this up." },
  { value: "skip", label: "No, this doesn't apply to my venue." },
  { value: "later", label: "I'll come back to this later." },
];

/** Inventory starter category keys most relevant to each guided category. */
export const GUIDED_TO_INVENTORY_STARTER_KEYS: Record<GuidedResourceCategory, readonly string[]> = {
  furniture_equipment: ["INV-CAT-tables", "INV-CAT-chairs", "INV-CAT-ceremony", "INV-CAT-reception"],
  linens_decor: ["INV-CAT-linens", "INV-CAT-tabletop"],
  food_catering: [],
  bar_beverages: [],
  services_enhancements: [],
};

export const GUIDED_SETUP_PLAN_PATH = "/setup-hub/make-htc-yours/guided-resources";
export const GUIDED_SETUP_RETURN_LABEL = "Back to my setup plan";

export type GuidedPlanActivity = {
  id: GuidedActivityId;
  name: string;
  explanation: string;
  primaryLabel: string;
  href: string;
  secondaryHref?: string;
  secondaryLabel?: string;
  section: "active" | "later";
  progress: GuidedActivityProgress;
};

export type GuidedNextStep = {
  id: string;
  title: string;
  description: string;
  href: string;
};

function sanitizeActivityProgress(
  raw: unknown,
): Partial<Record<GuidedActivityId, GuidedActivityProgress>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Partial<Record<GuidedActivityId, GuidedActivityProgress>> = {};
  for (const key of GUIDED_ACTIVITY_IDS) {
    const v = (raw as Record<string, unknown>)[key];
    if (v === "pending" || v === "done" || v === "later") out[key] = v;
  }
  return out;
}

export function parseGuidedResourceSetup(raw: unknown): GuidedResourceSetupState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...EMPTY_GUIDED_RESOURCE_SETUP };
  }
  const bag = raw as Record<string, unknown>;
  const nested = bag[GUIDED_RESOURCE_SETUP_KEY];
  const source =
    nested && typeof nested === "object" && !Array.isArray(nested)
      ? (nested as Record<string, unknown>)
      : bag;

  const statusRaw = source.status;
  const status: GuidedResourceSetupStatus =
    statusRaw === "in_progress" ||
    statusRaw === "completed" ||
    statusRaw === "exited_not_applicable" ||
    statusRaw === "not_started"
      ? statusRaw
      : "not_started";

  const providesRaw = Array.isArray(source.provides) ? source.provides : [];
  const provides = providesRaw.filter((k): k is GuidedResourceCategory =>
    (GUIDED_RESOURCE_CATEGORIES as readonly string[]).includes(String(k)),
  );

  const dispositions: GuidedResourceSetupState["dispositions"] = {};
  const dispRaw =
    source.dispositions && typeof source.dispositions === "object" && !Array.isArray(source.dispositions)
      ? (source.dispositions as Record<string, unknown>)
      : {};
  for (const key of GUIDED_RESOURCE_CATEGORIES) {
    const v = dispRaw[key];
    if (
      v === "configure" ||
      v === "skip" ||
      v === "already_done" ||
      v === "later" ||
      v === "not_applicable"
    ) {
      dispositions[key] = v;
    }
  }

  return {
    status,
    provides,
    dispositions,
    lastStep: typeof source.lastStep === "string" ? source.lastStep : null,
    updatedAt: typeof source.updatedAt === "string" ? source.updatedAt : null,
    activityProgress: sanitizeActivityProgress(source.activityProgress),
  };
}

/** Merge guided blob into operational_resource_choices raw object. */
export function mergeGuidedIntoOperationalChoices(
  operationalChoices: Record<string, "using" | "not_using">,
  guided: GuidedResourceSetupState,
  existingRaw: unknown,
): Record<string, unknown> {
  const preserved: Record<string, unknown> = {};
  if (existingRaw && typeof existingRaw === "object" && !Array.isArray(existingRaw)) {
    for (const [k, v] of Object.entries(existingRaw as Record<string, unknown>)) {
      if (k === GUIDED_RESOURCE_SETUP_KEY) continue;
      if (v === "using" || v === "not_using") preserved[k] = v;
    }
  }
  for (const [k, v] of Object.entries(operationalChoices)) {
    preserved[k] = v;
  }
  preserved[GUIDED_RESOURCE_SETUP_KEY] = {
    status: guided.status,
    provides: guided.provides,
    dispositions: guided.dispositions,
    lastStep: guided.lastStep,
    updatedAt: guided.updatedAt ?? new Date().toISOString(),
    activityProgress: guided.activityProgress ?? {},
  };
  return preserved;
}

/** When saving only operational choices, keep any existing guided blob. */
export function preserveGuidedWhenSavingOperational(
  choices: Record<string, "using" | "not_using">,
  existingRaw: unknown,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...choices };
  if (existingRaw && typeof existingRaw === "object" && !Array.isArray(existingRaw)) {
    const guided = (existingRaw as Record<string, unknown>)[GUIDED_RESOURCE_SETUP_KEY];
    if (guided && typeof guided === "object" && !Array.isArray(guided)) {
      out[GUIDED_RESOURCE_SETUP_KEY] = guided;
    }
  }
  return out;
}

export function guidedSetupIsActive(state: GuidedResourceSetupState): boolean {
  return state.status === "in_progress" || state.status === "completed";
}

/** Categories that belong on the active or deferred plan (not omitted). */
export function categoriesOnPlan(state: GuidedResourceSetupState): GuidedResourceCategory[] {
  const fromDispositions = GUIDED_RESOURCE_CATEGORIES.filter((c) => {
    const d = state.dispositions[c];
    return d === "configure" || d === "already_done" || d === "later";
  });
  if (fromDispositions.length > 0) return fromDispositions;
  // Legacy: older saves used provides + dispositions separately.
  return state.provides.filter((c) => {
    const d = state.dispositions[c];
    return d !== "skip" && d !== "not_applicable";
  });
}

/** @deprecated Prefer categoriesOnPlan — kept for existing call sites/tests. */
export function categoriesNeedingAssistance(state: GuidedResourceSetupState): GuidedResourceCategory[] {
  return categoriesOnPlan(state);
}

/** Derive provides list from per-question answers (omit skip / not_applicable). */
export function providesFromDispositions(
  dispositions: Partial<Record<GuidedResourceCategory, GuidedCategoryDisposition>>,
): GuidedResourceCategory[] {
  return GUIDED_RESOURCE_CATEGORIES.filter((c) => {
    const d = dispositions[c];
    return d === "configure" || d === "already_done" || d === "later";
  });
}

export function guidedActivityHref(
  path: string,
  activityId: GuidedActivityId,
): string {
  const returnPath = `${GUIDED_SETUP_PLAN_PATH}?view=plan&activity=${encodeURIComponent(activityId)}`;
  return withSetupHubReturn(path, undefined, {
    returnPath,
    returnLabel: GUIDED_SETUP_RETURN_LABEL,
  });
}

export type GuidedDestinationCopy = {
  heading: string;
  body: string;
};

export const GUIDED_DESTINATION_COPY: Record<GuidedActivityId, GuidedDestinationCopy> = {
  furniture: {
    heading: "Setting up your furniture",
    body: "Enter the tables, chairs and equipment you have available so HTC can help you plan room layouts and keep track of inventory.",
  },
  linens: {
    heading: "Setting up linens & décor",
    body: "Enter the linens, table settings and decorations you have available. You can also prepare the styles and colors clients can choose from.",
  },
  catering: {
    heading: "Setting up your catering choices",
    body: "Start by adding the meals or menu choices you offer. You can group related choices, such as entrées and desserts, and use them later in your Event Order.",
  },
  bar: {
    heading: "Setting up your bar choices",
    body: "Prepare the bar services, drink options and beverage choices you offer your clients.",
  },
  services: {
    heading: "Setting up your additional services",
    body: "Prepare any additional services or extras clients can choose, such as coordination, lighting or special enhancements.",
  },
  floor_plans: {
    heading: "Reviewing your floor plans",
    body: "Create or review reusable room layouts so you don't have to start from scratch for every event.",
  },
  event_order_templates: {
    heading: "Preparing your Event Order",
    body: "Bring your included items and optional client choices together into a reusable planning experience.",
  },
};

export function parseGuidedActivityParam(raw: string | null | undefined): GuidedActivityId | null {
  if (!raw) return null;
  return (GUIDED_ACTIVITY_IDS as readonly string[]).includes(raw)
    ? (raw as GuidedActivityId)
    : null;
}

/**
 * Build the personalized setup plan from answers and existing venue state.
 * Omits not-applicable / skipped categories. Deferred answers go under "later".
 */
export function buildGuidedSetupPlan(input: {
  dispositions: Partial<Record<GuidedResourceCategory, GuidedCategoryDisposition>>;
  activityProgress?: Partial<Record<GuidedActivityId, GuidedActivityProgress>>;
  hasConfiguredInventoryQty: boolean;
  hasConfiguredLinensQty?: boolean;
  hasOfferings: boolean;
  hasFloorPlanTemplates: boolean;
  hasEventOrderTemplates?: boolean;
}): GuidedPlanActivity[] {
  const progress = input.activityProgress ?? {};
  const activities: GuidedPlanActivity[] = [];

  const furniture = input.dispositions.furniture_equipment;
  const linens = input.dispositions.linens_decor;
  const food = input.dispositions.food_catering;
  const bar = input.dispositions.bar_beverages;
  const services = input.dispositions.services_enhancements;

  const sectionFor = (d: GuidedCategoryDisposition | undefined): "active" | "later" | null => {
    if (d === "later") return "later";
    if (d === "configure" || d === "already_done") return "active";
    return null;
  };

  const furnitureSection = sectionFor(furniture);
  if (furnitureSection) {
    const reviewing = furniture === "already_done" || input.hasConfiguredInventoryQty;
    activities.push({
      id: "furniture",
      name: "Furniture & equipment",
      explanation:
        "Enter the tables, chairs and equipment you have available so HTC can help you plan room layouts and keep track of inventory.",
      primaryLabel: reviewing ? "Review my furniture" : "Set up my furniture",
      href: guidedActivityHref("/library/inventory/quick-setup?focus=furniture", "furniture"),
      section: furnitureSection,
      progress: progress.furniture ?? (furniture === "later" ? "later" : "pending"),
    });
  }

  const linensSection = sectionFor(linens);
  if (linensSection) {
    const reviewing = linens === "already_done" || Boolean(input.hasConfiguredLinensQty);
    activities.push({
      id: "linens",
      name: "Linens & décor",
      explanation:
        "Enter the linens, table settings and decorations you have available. You can also prepare the styles and colors clients can choose from.",
      primaryLabel: reviewing ? "Review linens & décor" : "Set up linens & décor",
      href: guidedActivityHref("/library/inventory/quick-setup?focus=linens", "linens"),
      secondaryHref: guidedActivityHref("/library/offerings", "linens"),
      secondaryLabel: "Prepare client choices",
      section: linensSection,
      progress: progress.linens ?? (linens === "later" ? "later" : "pending"),
    });
  }

  const foodSection = sectionFor(food);
  if (foodSection) {
    activities.push({
      id: "catering",
      name: "Food & catering",
      explanation:
        "Prepare the meals, menu options and other food choices clients can select when planning their event.",
      primaryLabel: "Set up my catering choices",
      href: guidedActivityHref("/library/offerings", "catering"),
      section: foodSection,
      progress: progress.catering ?? (food === "later" ? "later" : "pending"),
    });
  }

  const barSection = sectionFor(bar);
  if (barSection) {
    activities.push({
      id: "bar",
      name: "Bar & beverages",
      explanation:
        "Prepare the bar services, drink options and beverage choices you offer your clients.",
      primaryLabel: "Set up my bar choices",
      href: guidedActivityHref("/library/offerings", "bar"),
      section: barSection,
      progress: progress.bar ?? (bar === "later" ? "later" : "pending"),
    });
  }

  const servicesSection = sectionFor(services);
  if (servicesSection) {
    activities.push({
      id: "services",
      name: "Services & enhancements",
      explanation:
        "Prepare any additional services or extras clients can choose, such as coordination, lighting or special enhancements.",
      primaryLabel: "Set up my additional services",
      href: guidedActivityHref("/library/offerings", "services"),
      section: servicesSection,
      progress: progress.services ?? (services === "later" ? "later" : "pending"),
    });
  }

  // Floor plans — useful when furniture is on the plan or templates already exist.
  if (furnitureSection === "active" || input.hasFloorPlanTemplates) {
    if (furnitureSection !== null || input.hasFloorPlanTemplates) {
      activities.push({
        id: "floor_plans",
        name: "Floor Plan Templates",
        explanation:
          "Create or review reusable room layouts so you don't have to start from scratch for every event.",
        primaryLabel: "Review my floor plans",
        href: guidedActivityHref("/library/floor-plan-templates", "floor_plans"),
        section: furnitureSection === "later" ? "later" : "active",
        progress: progress.floor_plans ?? "pending",
      });
    }
  }

  // Event Order templates — when client-choice activities are on the plan.
  const hasClientChoices =
    foodSection != null || barSection != null || servicesSection != null || furnitureSection === "active";
  if (hasClientChoices) {
    const anyLaterOnly =
      [foodSection, barSection, servicesSection, furnitureSection].every(
        (s) => s == null || s === "later",
      ) && foodSection !== "active" && barSection !== "active" && servicesSection !== "active";
    activities.push({
      id: "event_order_templates",
      name: "Event Order Templates",
      explanation:
        "Bring your included items and optional client choices together into a reusable planning experience.",
      primaryLabel: "Prepare my Event Order",
      href: guidedActivityHref("/library/event-order-templates", "event_order_templates"),
      section: anyLaterOnly ? "later" : "active",
      progress: progress.event_order_templates ?? (anyLaterOnly ? "later" : "pending"),
    });
  }

  return activities;
}

export function planHasUnresolvedDeferred(activities: GuidedPlanActivity[]): boolean {
  return activities.some((a) => a.progress === "later" || (a.section === "later" && a.progress !== "done"));
}

export function planAllAcknowledged(activities: GuidedPlanActivity[]): boolean {
  if (activities.length === 0) return true;
  return activities.every((a) => a.progress === "done" || a.progress === "later");
}

export function planFullyComplete(activities: GuidedPlanActivity[]): boolean {
  if (activities.length === 0) return true;
  return activities.every((a) => a.progress === "done");
}

/**
 * Active plan rows only — deferred progress must not appear here.
 */
export function guidedActivePlanActivities(activities: GuidedPlanActivity[]): GuidedPlanActivity[] {
  return activities.filter((a) => a.section === "active" && a.progress !== "later");
}

/**
 * Deferred / For later rows — each activity appears at most once.
 */
export function guidedLaterPlanActivities(activities: GuidedPlanActivity[]): GuidedPlanActivity[] {
  return activities.filter(
    (a) => a.progress === "later" || (a.section === "later" && a.progress !== "done"),
  );
}

/**
 * Next Recommended next activity among active, incomplete, non-deferred rows.
 * Optional focusActivity wins only when it is still pending in the active list.
 */
export function pickRecommendedGuidedActivityId(
  activities: GuidedPlanActivity[],
  focusActivity?: GuidedActivityId | null,
): GuidedActivityId | null {
  const active = guidedActivePlanActivities(activities);
  if (
    focusActivity
    && active.some((a) => a.id === focusActivity && a.progress === "pending")
  ) {
    return focusActivity;
  }
  return active.find((a) => a.progress === "pending")?.id ?? null;
}

/**
 * Legacy helper used by older tests — maps onto the new plan builder.
 */
export function buildGuidedNextSteps(input: {
  provides: GuidedResourceCategory[];
  hasInventoryItems: boolean;
  hasConfiguredInventoryQty: boolean;
  hasOfferings: boolean;
  hasPackages: boolean;
  hasFloorPlanTemplates: boolean;
}): GuidedNextStep[] {
  const dispositions: Partial<Record<GuidedResourceCategory, GuidedCategoryDisposition>> = {};
  for (const c of input.provides) dispositions[c] = "configure";
  const plan = buildGuidedSetupPlan({
    dispositions,
    hasConfiguredInventoryQty: input.hasConfiguredInventoryQty,
    hasOfferings: input.hasOfferings,
    hasFloorPlanTemplates: input.hasFloorPlanTemplates,
  });
  return plan
    .filter((a) => a.section === "active")
    .map((a) => ({
      id: a.id,
      title: a.name,
      description: a.explanation,
      href: a.href,
    }));
}
