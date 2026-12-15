"use server";

import { revalidatePath } from "next/cache";

import {
  startOnboardingEngagement,
  pauseOnboardingEngagement,
  resumeOnboardingEngagement,
  markOnboardingBlocked,
  completeOnboardingEngagement,
  assignOnboardingSpecialist,
  setOnboardingCurrentFocus,
} from "@/lib/hq/onboarding-service";
import { requireAdminUser } from "@/lib/hq/crm-service";
import { recordEngagementEvent } from "@/lib/activation/service";
import { sendEmail } from "@/lib/email/send";
import type { OnboardingActionResult } from "@/lib/hq/onboarding-types";

function revalidate(venueId: string) {
  revalidatePath(`/admin/onboarding/${venueId}`);
  revalidatePath("/admin/onboarding");
}

export async function startOnboardingAction(venueId: string): Promise<OnboardingActionResult> {
  const result = await startOnboardingEngagement(venueId);
  if (result.ok) revalidate(venueId);
  return result;
}

export async function pauseOnboardingAction(venueId: string): Promise<OnboardingActionResult> {
  const result = await pauseOnboardingEngagement(venueId);
  if (result.ok) revalidate(venueId);
  return result;
}

export async function resumeOnboardingAction(venueId: string): Promise<OnboardingActionResult> {
  const result = await resumeOnboardingEngagement(venueId);
  if (result.ok) revalidate(venueId);
  return result;
}

export async function markOnboardingBlockedAction(venueId: string): Promise<OnboardingActionResult> {
  const result = await markOnboardingBlocked(venueId);
  if (result.ok) revalidate(venueId);
  return result;
}

export async function completeOnboardingAction(venueId: string): Promise<OnboardingActionResult> {
  const result = await completeOnboardingEngagement(venueId);
  if (result.ok) revalidate(venueId);
  return result;
}

export async function assignOnboardingToMeAction(venueId: string, hqAdminId: string): Promise<OnboardingActionResult> {
  const result = await assignOnboardingSpecialist(venueId, hqAdminId);
  if (result.ok) revalidate(venueId);
  return result;
}

export async function unassignOnboardingAction(venueId: string): Promise<OnboardingActionResult> {
  const result = await assignOnboardingSpecialist(venueId, null);
  if (result.ok) revalidate(venueId);
  return result;
}

export async function setOnboardingFocusAction(venueId: string, currentFocus: string): Promise<OnboardingActionResult> {
  const result = await setOnboardingCurrentFocus(venueId, currentFocus);
  if (result.ok) revalidate(venueId);
  return result;
}

/**
 * §2.2a step 5 — "Communicate with the venue," scoped narrowly for v1: no
 * bidirectional in-app thread exists between HQ staff and a venue anywhere
 * in this codebase (Conversations is venue↔couple/vendor/lead only,
 * confirmed — building one is a separate messaging-infrastructure project,
 * not a checkbox here). This sends a real outbound email via the same
 * infra every other transactional email in this app already uses, and
 * logs it to the engagement's own activity trail
 * (recordEngagementEvent — the same audit mechanism View-As already
 * writes through) so it shows up in the venue's HQ activity timeline.
 */
export async function sendOnboardingUpdateAction(
  venueId: string, toEmail: string, subject: string, body: string,
): Promise<OnboardingActionResult> {
  const actor = await requireAdminUser();
  if (!actor) return { ok: false, message: "Not signed in as an HQ admin." };
  if (!toEmail.trim() || !subject.trim() || !body.trim()) {
    return { ok: false, message: "Recipient, subject, and message are all required." };
  }
  const result = await sendEmail({ to: toEmail, subject, text: body, html: body.replace(/\n/g, "<br />"), category: "onboarding_ops", priority: "critical" });
  if (!result.ok) return { ok: false, message: result.message };
  void recordEngagementEvent({ venueId, eventType: "hq.onboarding_update_sent", actorType: "hq_admin", actorId: actor.userId });
  revalidate(venueId);
  return { ok: true };
}

export async function finishWhiteGloveSetupAction(
  venueId: string,
): Promise<
  | { ok: true; alreadyHandedOff: boolean }
  | { ok: false; issues?: Array<{ code: string; message: string }>; error?: string }
> {
  const actor = await requireAdminUser();
  if (!actor) return { ok: false, error: "unauthorized" };

  const { finishWhiteGloveSetup } = await import("@/lib/onboarding/white-glove-handoff");
  const result = await finishWhiteGloveSetup(venueId);
  if (result.ok) revalidate(venueId);
  return result.ok
    ? { ok: true, alreadyHandedOff: result.alreadyHandedOff }
    : { ok: false, issues: result.issues, error: result.error };
}

export async function startOperatorConfigureAction(formData: FormData): Promise<void> {
  const venueId = String(formData.get("venueId") ?? "").trim();
  const { startOperatorVenueSession } = await import("@/lib/onboarding/operator-session");
  const result = await startOperatorVenueSession(venueId);
  if (!result.ok) {
    throw new Error(result.error);
  }
  const { redirect } = await import("next/navigation");
  redirect(`/setup-hub?hqVenue=${encodeURIComponent(venueId)}`);
}

/** Open the venue's real Bring Your Business / import path (not a CRM duplicate). */
export async function startOperatorImportAction(formData: FormData): Promise<void> {
  const venueId = String(formData.get("venueId") ?? "").trim();
  const stage = String(formData.get("stage") ?? "planning").trim() || "planning";
  const kind = String(formData.get("kind") ?? "").trim();
  const { startOperatorVenueSession } = await import("@/lib/onboarding/operator-session");
  const result = await startOperatorVenueSession(venueId);
  if (!result.ok) {
    throw new Error(result.error);
  }
  const params = new URLSearchParams();
  params.set("stage", stage);
  if (kind) params.set("kind", kind);
  params.set("hqVenue", venueId);
  const { redirect } = await import("next/navigation");
  redirect(`/setup-hub/bring-your-business?${params.toString()}`);
}

export async function startOrdinaryCustomerConfigureAction(formData: FormData): Promise<void> {
  const venueId = String(formData.get("venueId") ?? "").trim();
  const { startOrdinaryCustomerOperatorSession } = await import("@/lib/onboarding/operator-session");
  const result = await startOrdinaryCustomerOperatorSession(venueId);
  if (!result.ok) {
    throw new Error(result.error);
  }
  const { redirect } = await import("next/navigation");
  redirect(`/dashboard?hqVenue=${encodeURIComponent(venueId)}`);
}

export async function endOperatorConfigureAction(formData: FormData): Promise<void> {
  const venueId = String(formData.get("venueId") ?? "").trim();
  const { getHqOperatorVenueContext } = await import("@/lib/onboarding/operator-context");
  const current = await getHqOperatorVenueContext();
  const ordinaryCustomer = current.purpose === "customer_configure";
  const { endOperatorVenueSession } = await import("@/lib/onboarding/operator-session");
  const result = await endOperatorVenueSession(venueId);
  if (!result.ok) {
    throw new Error(result.error);
  }
  revalidate(venueId);
  const { redirect } = await import("next/navigation");
  redirect(
    ordinaryCustomer
      ? `/admin/venues/${venueId}`
      : `/admin/onboarding/${venueId}`,
  );
}
