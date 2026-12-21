/**
 * Unified Bring Your Business — customer-facing copy and stage helpers.
 * Exact founder copy. Shell only: Import Data + Migration Center remain the engines.
 */
import {
  bringYourBusinessHref,
  type BringYourBusinessStage,
} from "@/lib/setup-hub/bring-your-business";
import type { GuideStepStatus } from "@/lib/setup-hub/bring-your-business-guide";

export const BYB_ENTRY_HEADLINE = "Bring your business with you.";

export const BYB_ENTRY_SUPPORTING =
  "Already managing clients, bookings, and events somewhere else? We'll help you bring your information into Hello to Cheers, keep everything connected, and get you ready to pick up where you left off.";

export const BYB_ENTRY_STAGES_NOTE =
  "You can complete this in stages and come back later. Nothing is invited, emailed, or charged just because you imported it.";

export const BYB_CONTINUE_LABEL = "Continue bringing your business over";

export const BYB_ENTRY_CHOICES = [
  {
    id: "import",
    title: "Import from another system",
    description:
      "Upload files you've exported from your current software. We'll help organize and match your information before anything is added.",
    href: bringYourBusinessHref("prepare", { entry: "import" }),
  },
  {
    id: "files",
    title: "I have spreadsheets or documents",
    description:
      "Bring over the lists, bookings, agreements, and planning information you already keep in files.",
    href: bringYourBusinessHref("prepare", { entry: "files" }),
  },
] as const;

export const BYB_STARTING_FRESH = {
  title: "I'm starting fresh",
  description: "Skip importing and start setting up your business in Hello to Cheers.",
  action: "Continue to Setup",
} as const;

export const BYB_CONTINUE_WITHOUT_MORE_IMPORTS = {
  title: "Continue setup without importing more",
  description:
    "Your imported records stay in Hello to Cheers. You can keep setting up now and bring more information over later.",
  action: "Back to Setup",
} as const;

export const BYB_STAGE_NAV_LABELS: Record<Exclude<BringYourBusinessStage, "entry">, string> = {
  prepare: "Prepare",
  leads: "Leads",
  clients: "Clients",
  vendors: "Vendors",
  people: "Clients",
  dates: "Clients",
  money: "Contracts & Finances",
  planning: "Planning",
  review: "Review",
};

export const BYB_PREPARE_INTRO_IMPORT =
  "This is an overview of what you can bring over — not a place to select categories yet. Importing is optional: bring over as much or as little as you want. Each category is handled in the guided steps that follow. Nothing is created until you map and review an import.";

export const BYB_PREPARE_INTRO_FILES =
  "This is an overview of the kinds of files you can bring over — not a place to select categories yet. Importing is optional: use as much or as little as you want. Each category is handled in the guided steps that follow. CSV, Excel, Word, and PDF are supported where noted. Nothing is created until you map and review an import.";

export const BYB_PREPARE_OVERVIEW_NOTE =
  "The list below is informational. Use Continue to begin with Leads, then move through each category in order.";

export const BYB_WORKSPACE_BEFORE_IMPORT =
  "Set up the receiving workspace before you bring data into it. Your Event Spaces, lead pipeline stages, and tour availability decide where imported leads, tours, and bookings will land. If those are not ready, rows can be held, land in the wrong stage, or stay off the calendar.";

export const BYB_IMPORT_LANDING_NOTE =
  "These records will land in the workspace as it is set up now. Review spaces, pipeline stages, and tour availability before you import.";

export const BYB_WORKSPACE_BEFORE_IMPORT_CHECKLIST: {
  label: string;
  href: string;
}[] = [
  { label: "Add your Event Spaces and capacity.", href: "/settings/availability" },
  { label: "Confirm your pipeline stages, including Tour Scheduled and Tour Completed if you use both.", href: "/library/pipeline-templates" },
  { label: "Set tour availability if you are bringing tours over.", href: "/settings/availability#tour-availability" },
  { label: "Then import.", href: "/setup-hub/bring-your-business?stage=leads" },
];

/** Overview cards — presentation only (not interactive). Step-level importers keep validation and limits. */
export const BYB_PREPARE_CHECKLIST: {
  label: string;
  detail: string;
}[] = [
  {
    label: "Leads",
    detail: "Prospective clients you're already talking with.",
  },
  {
    label: "Clients and their events",
    detail: "Existing clients together with their associated events (upcoming and past).",
  },
  {
    label: "Vendors",
    detail: "The trusted professionals you work with.",
  },
  {
    label: "Tours, date holds, and calendar blocks",
    detail: "Existing commitments that help keep your availability accurate.",
  },
  {
    label: "Packages and inventory templates",
    detail: "The offerings and resources you've already established.",
  },
  {
    label: "Contracts and financial records",
    detail: "Signed agreements, invoices, payments, and upcoming payment schedules.",
  },
  {
    label: "Planning documents and reusable templates",
    detail: "The resources you use to help bring events to life.",
  },
];

/** Primary continue CTA label for a stage (points at the next guided step). */
export function bybContinueLabelForStage(
  stage: Exclude<BringYourBusinessStage, "entry" | "review">,
): string {
  const next = nextBringYourBusinessStage(stage);
  // nextBringYourBusinessStage's return type includes "entry", but that successor
  // is not produced for guided-stage inputs, and BYB_STAGE_NAV_LABELS omits "entry".
  if (next === "review") return "Continue to Review";
  if (next === "entry") return "Continue to Prepare";
  return `Continue to ${BYB_STAGE_NAV_LABELS[next]}`;
}

/** Kept for step-level guidance references; not shown on the prepare overview. */
export const BYB_CANNOT_IMPORT = [
  "Automations from another system",
  "Communication consent",
  "Guest lists (clients manage those in their portal)",
  "Staff accounts",
] as const;

export const BYB_STAGE_COPY: Record<
  Exclude<BringYourBusinessStage, "entry">,
  { title: string; summary: string }
> = {
  prepare: {
    title: "Let's bring your business together",
    summary:
      "An optional overview of what you can bring into Hello to Cheers. You'll handle each category in the steps that follow — nothing is created until you map and review.",
  },
  leads: {
    title: "Bring over your leads",
    summary:
      "Upload inquiries who have not booked. Preferred dates, partners, follow-up, and notes stay on the Lead. They do not create a booking or reserve the calendar.",
  },
  clients: {
    title: "Bring over your clients and their events",
    summary:
      "Import existing clients together with their associated events, plus tours, date holds, and calendar blocks when you have them. Clients and their events stay together in this step. Standalone events (without importing a client relationship here) are a separate import type. Upcoming bookings follow your calendar. Past events stay with Clients. A preferred date without a booking belongs on Leads. Import booked-event invoices and signed agreements after the client and event exist.",
  },
  vendors: {
    title: "Bring over your vendors",
    summary: "Import vendor relationships you already work with. Nothing is sent automatically.",
  },
  people: {
    title: "Bring over your clients and their events",
    summary:
      "Import existing clients together with their associated events. Upcoming bookings follow your calendar. Past events stay with Clients.",
  },
  dates: {
    title: "Bring over your clients and their events",
    summary:
      "Import existing clients together with their associated events, plus tours, date holds, and calendar blocks. Standalone events remain a separate import type. Upcoming bookings follow your calendar. Past events stay with Clients.",
  },
  money: {
    title: "Bring over your contracts and financial records",
    summary:
      "We'll help you review your invoices, payments and remaining balances so everything adds up before you bring it over. Import booked-event invoices and signed agreements after the client and event already exist in Hello to Cheers.",
  },
  planning: {
    title: "Bring over your planning resources",
    summary:
      "Bring over your existing floor plans and use them as a starting point for creating your layouts in Hello to Cheers. Also bring tasks, timelines, questionnaires, documents, package and inventory templates, selections, and vendor coordination. Nothing is released to the client automatically.",
  },
  review: {
    title: "See your business come together",
    summary:
      "See what was brought over, what you skipped for now, and what still needs setup. Client success means the customer and their event exist.",
  },
};

export const BYB_REVIEW_BROUGHT_OVER = "Brought over";
export const BYB_REVIEW_SKIPPED = "Skipped for now";
export const BYB_REVIEW_ATTENTION = "Needs attention or additional setup";
export const BYB_REVIEW_NOTE =
  "Lead success means a Lead exists. Client success means the customer and their event exist. Held rows are not successful imports. Contracts, payments, and planning attach later to the imported event.";

export type BringYourBusinessReviewGroups = {
  broughtOver: string[];
  skipped: string[];
  attention: string[];
};

const REVIEW_STAGE_LINES: { key: "leads" | "clients" | "vendors" | "money" | "planning"; label: string }[] = [
  { key: "leads", label: "Leads" },
  { key: "clients", label: "Clients and their events" },
  { key: "vendors", label: "Vendors" },
  { key: "money", label: "Contracts and financial records" },
  { key: "planning", label: "Planning resources" },
];

export function buildBringYourBusinessReview(input: {
  imported: number;
  skipped: number;
  errors: number;
  leads: GuideStepStatus;
  clients: GuideStepStatus;
  vendors: GuideStepStatus;
  money: GuideStepStatus;
  planning: GuideStepStatus;
}): BringYourBusinessReviewGroups {
  const broughtOver: string[] = [];
  const skipped: string[] = [];
  const attention: string[] = [];
  const statuses = {
    leads: input.leads,
    clients: input.clients,
    vendors: input.vendors,
    money: input.money,
    planning: input.planning,
  };

  if (input.imported > 0) {
    broughtOver.push(
      `${input.imported} record${input.imported === 1 ? "" : "s"} imported into Hello to Cheers`,
    );
  }
  if (input.skipped > 0) {
    broughtOver.push(
      `${input.skipped} import row${input.skipped === 1 ? " was" : "s were"} left out of a run (already in Hello to Cheers, missing fields, or skipped). That is not the same as skipping a whole category.`,
    );
  }

  for (const stage of REVIEW_STAGE_LINES) {
    const status = statuses[stage.key];
    if (status === "imported") {
      broughtOver.push(`${stage.label} — brought over`);
    } else if (status === "optional") {
      skipped.push(`${stage.label} — skipped for now. You can bring this over later.`);
    } else if (status === "needs_attention") {
      attention.push(`${stage.label} — held or incomplete rows still need a decision. Successful records already in Hello to Cheers stay there.`);
    } else {
      attention.push(`${stage.label} — not brought over yet.`);
    }
  }

  if (input.errors > 0) {
    attention.unshift(
      `${input.errors} imported row${input.errors === 1 ? " needs" : "s need"} attention.`,
    );
  }

  return { broughtOver, skipped, attention };
}

export const BYB_WORKFLOW_STAGES: Exclude<BringYourBusinessStage, "entry" | "people" | "dates">[] = [
  "prepare",
  "leads",
  "clients",
  "vendors",
  "money",
  "planning",
  "review",
];

export function nextBringYourBusinessStage(
  stage: BringYourBusinessStage,
): BringYourBusinessStage {
  if (stage === "entry") return "prepare";
  const index = (BYB_WORKFLOW_STAGES as readonly BringYourBusinessStage[]).indexOf(stage);
  if (index < 0 || index === BYB_WORKFLOW_STAGES.length - 1) return "review";
  return BYB_WORKFLOW_STAGES[index + 1];
}

export function previousBringYourBusinessStage(
  stage: BringYourBusinessStage,
): BringYourBusinessStage {
  if (stage === "entry" || stage === "prepare") return "entry";
  const index = (BYB_WORKFLOW_STAGES as readonly BringYourBusinessStage[]).indexOf(stage);
  if (index <= 0) return "entry";
  return BYB_WORKFLOW_STAGES[index - 1];
}

export function continueBringYourBusinessStage(progress: {
  leads: GuideStepStatus;
  clients: GuideStepStatus;
  vendors: GuideStepStatus;
  "packages-financials": GuideStepStatus;
  planning: GuideStepStatus;
}): BringYourBusinessStage {
  if (progress.leads === "not_started" || progress.leads === "needs_attention") return "leads";
  if (progress.clients === "not_started" || progress.clients === "needs_attention") return "clients";
  if (progress.vendors === "not_started" || progress.vendors === "needs_attention") return "vendors";
  if (
    progress["packages-financials"] === "not_started"
    || progress["packages-financials"] === "needs_attention"
  ) {
    return "money";
  }
  if (progress.planning === "not_started" || progress.planning === "needs_attention") return "planning";
  return "review";
}

export function hasBringYourBusinessWork(input: {
  spreadsheetImportedCount: number;
  hasMigrationImport: boolean;
  hasImportedActivity?: boolean;
}): boolean {
  return input.spreadsheetImportedCount > 0 || input.hasMigrationImport || Boolean(input.hasImportedActivity);
}

export function legacyImportRedirectHref(type?: string | null): string {
  const kind = type?.trim() || "";
  if (kind === "leads") return bringYourBusinessHref("leads");
  if (kind === "vendors") return bringYourBusinessHref("vendors");
  if (kind === "couples" || kind === "clients") return bringYourBusinessHref("clients");
  if (kind === "packages" || kind === "inventory") {
    return bringYourBusinessHref("planning", { kind });
  }
  return bringYourBusinessHref("prepare");
}

export function legacyMigrationRedirectHref(source?: string | null): string {
  const key = source?.trim() || "";
  if (key && key !== "starting_fresh") {
    return bringYourBusinessHref("clients", { source: "another_system" });
  }
  return bringYourBusinessHref("clients");
}
