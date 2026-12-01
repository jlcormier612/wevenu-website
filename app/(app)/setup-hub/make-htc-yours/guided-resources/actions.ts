"use server";

import { revalidatePath } from "next/cache";

import {
  EMPTY_GUIDED_RESOURCE_SETUP,
  GUIDED_ACTIVITY_IDS,
  GUIDED_RESOURCE_CATEGORIES,
  type GuidedActivityId,
  type GuidedActivityProgress,
  type GuidedCategoryDisposition,
  type GuidedResourceCategory,
  type GuidedResourceSetupState,
  type GuidedResourceSetupStatus,
} from "@/lib/setup-hub/guided-resource-setup";
import { saveGuidedResourceSetup } from "@/lib/setup-hub/service";
import { PHASE_B1_M02_ROUTES } from "@/lib/setup-hub/phase-b1-routes";

export type SaveGuidedResourceSetupResult = { ok: true } | { ok: false; message: string };

function sanitizeProvides(raw: unknown): GuidedResourceCategory[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((k): k is GuidedResourceCategory =>
    (GUIDED_RESOURCE_CATEGORIES as readonly string[]).includes(String(k)),
  );
}

function sanitizeDispositions(
  raw: unknown,
): Partial<Record<GuidedResourceCategory, GuidedCategoryDisposition>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Partial<Record<GuidedResourceCategory, GuidedCategoryDisposition>> = {};
  for (const key of GUIDED_RESOURCE_CATEGORIES) {
    const v = (raw as Record<string, unknown>)[key];
    if (
      v === "configure" ||
      v === "skip" ||
      v === "already_done" ||
      v === "later" ||
      v === "not_applicable"
    ) {
      out[key] = v;
    }
  }
  return out;
}

function sanitizeStatus(raw: unknown): GuidedResourceSetupStatus {
  if (
    raw === "not_started" ||
    raw === "in_progress" ||
    raw === "completed" ||
    raw === "exited_not_applicable"
  ) {
    return raw;
  }
  return "in_progress";
}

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

export async function saveGuidedResourceSetupAction(input: {
  status?: GuidedResourceSetupStatus;
  provides?: GuidedResourceCategory[];
  dispositions?: Partial<Record<GuidedResourceCategory, GuidedCategoryDisposition>>;
  lastStep?: string | null;
  activityProgress?: Partial<Record<GuidedActivityId, GuidedActivityProgress>>;
}): Promise<SaveGuidedResourceSetupResult> {
  const guided: GuidedResourceSetupState = {
    ...EMPTY_GUIDED_RESOURCE_SETUP,
    status: sanitizeStatus(input.status),
    provides: sanitizeProvides(input.provides),
    dispositions: sanitizeDispositions(input.dispositions),
    lastStep: typeof input.lastStep === "string" ? input.lastStep : null,
    updatedAt: new Date().toISOString(),
    activityProgress: sanitizeActivityProgress(input.activityProgress),
  };

  const result = await saveGuidedResourceSetup(guided);
  if (!result.ok) {
    return { ok: false, message: result.error ?? "Could not save your preferences." };
  }

  revalidatePath(PHASE_B1_M02_ROUTES.overview);
  revalidatePath(PHASE_B1_M02_ROUTES.guidedResources);
  return { ok: true };
}

export async function exitGuidedResourceSetupNotApplicableAction(): Promise<SaveGuidedResourceSetupResult> {
  return saveGuidedResourceSetupAction({
    status: "exited_not_applicable",
    provides: [],
    dispositions: {},
    lastStep: "exit",
    activityProgress: {},
  });
}

export async function acknowledgeGuidedActivityAction(input: {
  activityId: GuidedActivityId;
  progress: GuidedActivityProgress;
}): Promise<SaveGuidedResourceSetupResult> {
  if (!(GUIDED_ACTIVITY_IDS as readonly string[]).includes(input.activityId)) {
    return { ok: false, message: "Unknown activity." };
  }
  if (input.progress !== "done" && input.progress !== "later" && input.progress !== "pending") {
    return { ok: false, message: "Invalid progress." };
  }

  const { loadMilestone02Context } = await import("@/lib/setup-hub/phase-b1-load");
  const ctx = await loadMilestone02Context();
  if (!ctx) return { ok: false, message: "Could not load setup state." };
  const current = ctx.hubState?.guidedResourceSetup ?? EMPTY_GUIDED_RESOURCE_SETUP;
  const activityProgress = {
    ...(current.activityProgress ?? {}),
    [input.activityId]: input.progress,
  };

  return saveGuidedResourceSetupAction({
    status: current.status === "not_started" ? "in_progress" : current.status,
    provides: current.provides,
    dispositions: current.dispositions,
    lastStep: "plan",
    activityProgress,
  });
}
