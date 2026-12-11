/**
 * White Glove handoff — Finish White Glove Setup.
 * Validates, mints activation token, sends access email once.
 *
 * Access state may be written before email delivery so retries are safe:
 * - reuse the same activation_token (never mint a second)
 * - send welcome_home only while access_email_sent_at is null
 * - write CRM handoff milestone only after email succeeds
 */
import { randomBytes } from "crypto";

import { activationUrlFromToken, sendWelcomeHomeEmail } from "@shared/email";
import { createAdminClient } from "@/integrations/supabase/admin";
import { isSupabaseConfigured } from "@/lib/env";
import { requireAdminUser } from "@/lib/hq/crm-service";

export type HandoffValidationIssue = {
  code: string;
  message: string;
};

export type FinishWhiteGloveResult =
  | { ok: true; alreadyHandedOff: boolean; activateUrl: string }
  | { ok: false; issues: HandoffValidationIssue[]; error?: string };

function newActivationToken(): string {
  return `act_${randomBytes(24).toString("hex")}`;
}

/** Idempotent email gate used by Finish White Glove Setup. */
export function shouldSendWhiteGloveAccessEmail(enrollment: {
  access_email_sent_at: string | null;
}): boolean {
  return !enrollment.access_email_sent_at;
}

/**
 * Reuse an existing activation token on retry after email failure.
 * Never mint a second token once one exists.
 */
export function resolveActivationTokenForHandoff(
  existingToken: string | null | undefined,
  mint: () => string = newActivationToken,
): { token: string; mintedNew: boolean } {
  const existing = existingToken?.trim();
  if (existing) return { token: existing, mintedNew: false };
  return { token: mint(), mintedNew: true };
}

export type WhiteGloveHandoffReadinessInput = {
  venueId: string;
  venue: { id: string; owner_user_id: string | null } | null;
  enrollment: {
    owner_email: string | null;
    onboarding_type: string;
    status: string;
    white_glove_status: string | null;
    venue_id: string | null;
  } | null;
  setupHubExists: boolean;
  ownerAuthUser: { id: string; email: string | null } | null;
  ownerMembership?: { user_id: string | null; email: string | null } | null;
  ownerMemberships?: Array<{
    user_id: string | null;
    email: string | null;
    is_active?: boolean | null;
  }> | null;
};

function emailsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Pre-handoff readiness. Owner membership is created later by customer
 * activation, so its absence is the expected White Glove state.
 */
export function evaluateWhiteGloveHandoffReadiness(
  input: WhiteGloveHandoffReadinessInput,
): HandoffValidationIssue[] {
  const issues: HandoffValidationIssue[] = [];

  if (!input.venue) {
    return [{ code: "venue_missing", message: "Venue does not exist." }];
  }

  const enrollment = input.enrollment;
  if (!enrollment || enrollment.onboarding_type !== "white_glove") {
    issues.push({
      code: "enrollment_missing",
      message: "Owner enrollment/account information is missing.",
    });
  } else {
    if (enrollment.venue_id && enrollment.venue_id !== input.venueId) {
      issues.push({
        code: "enrollment_venue_mismatch",
        message: "Owner enrollment is not linked to this venue.",
      });
    }
    if (!enrollment.owner_email?.includes("@")) {
      issues.push({
        code: "owner_email_missing",
        message: "Owner email is missing on the enrollment.",
      });
    }
    if (
      enrollment.white_glove_status === "setup_complete_access_pending" &&
      enrollment.status !== "activated"
    ) {
      // Valid for retry of email send — not a blocker
    } else if (enrollment.status === "activated") {
      issues.push({
        code: "already_activated",
        message: "Customer has already activated access.",
      });
    }
  }

  if (!input.setupHubExists) {
    issues.push({
      code: "setup_hub_missing",
      message: "Setup Hub state is missing.",
    });
  }

  if (!input.venue.owner_user_id) {
    issues.push({
      code: "owner_provisioning_missing",
      message: "Owner account provisioning is incomplete.",
    });
  } else if (!input.ownerAuthUser || input.ownerAuthUser.id !== input.venue.owner_user_id) {
    issues.push({
      code: "owner_identity_mismatch",
      message: "The provisioned owner account does not match the intended customer owner.",
    });
  } else if (
    enrollment?.owner_email?.includes("@") &&
    !emailsMatch(input.ownerAuthUser.email, enrollment.owner_email)
  ) {
    issues.push({
      code: "owner_identity_mismatch",
      message: "The provisioned owner account does not match the intended customer owner.",
    });
  }

  const ownerMemberships = (
    [
      ...(input.ownerMemberships ?? []),
      ...(input.ownerMembership ? [input.ownerMembership] : []),
    ] as Array<{
      user_id: string | null;
      email: string | null;
      is_active?: boolean | null;
    }>
  ).filter((membership) => membership.is_active !== false);

  const identityMismatch = ownerMemberships.some((membership) => {
    // A recorded owner that is not yet bound to an Auth user is not an identity mismatch.
    if (!membership.user_id) return false;

    const boundToDesignatedOwner =
      Boolean(input.venue?.owner_user_id) &&
      membership.user_id === input.venue?.owner_user_id;
    if (
      boundToDesignatedOwner &&
      enrollment?.owner_email &&
      membership.email &&
      !emailsMatch(membership.email, enrollment.owner_email)
    ) {
      return true;
    }

    const usesDesignatedEmail =
      Boolean(enrollment?.owner_email) &&
      Boolean(membership.email) &&
      emailsMatch(membership.email, enrollment?.owner_email);
    if (usesDesignatedEmail && membership.user_id !== input.venue?.owner_user_id) {
      return true;
    }

    return false;
  });

  if (identityMismatch) {
    issues.push({
      code: "owner_identity_mismatch",
      message: "The provisioned owner account does not match the intended customer owner.",
    });
  }

  return issues;
}

export async function validateWhiteGloveHandoff(
  venueId: string,
): Promise<{ ok: true } | { ok: false; issues: HandoffValidationIssue[] }> {
  const admin = createAdminClient();

  const { data: venue } = await admin
    .from("venues")
    .select("id, name, owner_user_id")
    .eq("id", venueId)
    .maybeSingle<{ id: string; name: string | null; owner_user_id: string | null }>();
  if (!venue) {
    return { ok: false, issues: [{ code: "venue_missing", message: "Venue does not exist." }] };
  }

  const { data: enrollment } = await admin
    .from("venue_enrollments")
    .select("id, owner_email, onboarding_type, status, white_glove_status, venue_id")
    .eq("venue_id", venueId)
    .eq("onboarding_type", "white_glove")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{
      id: string;
      owner_email: string | null;
      onboarding_type: string;
      status: string;
      white_glove_status: string | null;
      venue_id: string | null;
    }>();

  const { data: hub } = await admin
    .from("venue_setup_hub_state")
    .select("venue_id")
    .eq("venue_id", venueId)
    .maybeSingle();

  let ownerAuthUser: { id: string; email: string | null } | null = null;
  if (venue.owner_user_id) {
    const { data: authUser } = await admin.auth.admin.getUserById(venue.owner_user_id);
    if (authUser?.user) {
      ownerAuthUser = {
        id: authUser.user.id,
        email: authUser.user.email ?? null,
      };
    }
  }

  const { data: ownerMemberships, error: ownerMembershipError } = await admin
    .from("venue_staff")
    .select("user_id, email, is_active")
    .eq("venue_id", venueId)
    .eq("is_owner", true);

  if (ownerMembershipError) {
    return {
      ok: false,
      issues: [{
        code: "owner_membership_unreadable",
        message: "Owner membership could not be verified.",
      }],
    };
  }

  const issues = evaluateWhiteGloveHandoffReadiness({
    venueId,
    venue,
    enrollment: enrollment ?? null,
    setupHubExists: Boolean(hub),
    ownerAuthUser,
    ownerMemberships: ownerMemberships ?? [],
  });

  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

async function resolveCrmRelationshipIdForVenue(
  venueId: string,
  ownerEmail: string,
): Promise<string> {
  try {
    const { loadLiveStore } = await import("@shared/relationships");
    const store = await loadLiveStore();
    const byVenue = store.relationships.find(
      (r) => r.productSync?.venueId?.trim() === venueId,
    );
    if (byVenue?.id) return byVenue.id;
    const email = ownerEmail.trim().toLowerCase();
    const byEmail = store.relationships.find(
      (r) => r.owner.email?.trim().toLowerCase() === email,
    );
    if (byEmail?.id) return byEmail.id;
  } catch (err) {
    console.error("[white-glove/handoff] CRM relationship lookup failed", err);
  }
  return `venue:${venueId}`;
}

/**
 * Staff action: Finish White Glove Setup → Customer Access Pending → email.
 */
export async function finishWhiteGloveSetup(
  venueId: string,
  opts?: { relationshipId?: string | null; firstName?: string | null },
): Promise<FinishWhiteGloveResult> {
  if (!isSupabaseConfigured) {
    return { ok: false, issues: [], error: "not_configured" };
  }

  const actor = await requireAdminUser();
  if (!actor) {
    return { ok: false, issues: [], error: "unauthorized" };
  }

  const validation = await validateWhiteGloveHandoff(venueId);
  if (!validation.ok) {
    return { ok: false, issues: validation.issues };
  }

  const admin = createAdminClient();
  const { data: enrollment } = await admin
    .from("venue_enrollments")
    .select(
      "id, owner_email, venue_name, status, white_glove_status, activation_token, access_email_sent_at",
    )
    .eq("venue_id", venueId)
    .eq("onboarding_type", "white_glove")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{
      id: string;
      owner_email: string;
      venue_name: string;
      status: string;
      white_glove_status: string | null;
      activation_token: string | null;
      access_email_sent_at: string | null;
    }>();

  if (!enrollment) {
    return {
      ok: false,
      issues: [{ code: "enrollment_missing", message: "Enrollment missing." }],
    };
  }

  // Fully handed off only after access email was recorded — token alone means
  // "pending email delivery / safe to retry", not customer-access complete.
  const alreadyHandedOff = Boolean(enrollment.access_email_sent_at);

  const { token } = resolveActivationTokenForHandoff(enrollment.activation_token);

  const { error: updErr } = await admin
    .from("venue_enrollments")
    .update({
      activation_token: token,
      activation_token_created_at: new Date().toISOString(),
      white_glove_status: "setup_complete_access_pending",
      white_glove_handoff_at: new Date().toISOString(),
      white_glove_handoff_by: actor.userId,
    })
    .eq("id", enrollment.id);

  if (updErr) {
    return { ok: false, issues: [], error: updErr.message };
  }

  await admin
    .from("venue_onboarding_engagements")
    .update({
      status: "complete",
      completed_at: new Date().toISOString(),
      current_focus: "Handed off to customer",
    })
    .eq("venue_id", venueId);

  const activateUrl = activationUrlFromToken(token);

  // Idempotent email: skip if already sent for this handoff.
  if (shouldSendWhiteGloveAccessEmail(enrollment)) {
    const relationshipId =
      opts?.relationshipId?.trim() ||
      (await resolveCrmRelationshipIdForVenue(venueId, enrollment.owner_email));
    const emailResult = await sendWelcomeHomeEmail({
      relationshipId,
      customerEmail: enrollment.owner_email,
      venueName: enrollment.venue_name,
      firstName: opts?.firstName ?? null,
      activateUrl,
    });

    if (!emailResult?.ok) {
      console.error("[white-glove/handoff] access email failed", emailResult);
      try {
        await admin.from("venue_hq_tasks").insert({
          venue_id: venueId,
          title: "White Glove handoff: access email failed — retry Finish White Glove Setup",
          kind: "blocker",
          assigned_id: actor.userId,
          assigned_name: actor.name,
        });
      } catch {
        /* alert best-effort */
      }
      return {
        ok: false,
        issues: [
          {
            code: "access_email_failed",
            message:
              "Access is pending email delivery. The activation link was prepared, but welcome_home did not send. Retry Finish White Glove Setup — the same activation token will be reused and welcome_home will not duplicate after a successful send.",
          },
        ],
      };
    }

    await admin
      .from("venue_enrollments")
      .update({ access_email_sent_at: new Date().toISOString() })
      .eq("id", enrollment.id);
  }

  // Thin product → CRM sync: handoff complete only after access email success.
  try {
    const { recordCrmWhiteGloveHandoffComplete } = await import("@shared/relationships");
    await recordCrmWhiteGloveHandoffComplete({
      productVenueId: venueId,
      ownerEmail: enrollment.owner_email,
    });
  } catch (crmErr) {
    console.error("[white-glove/handoff] CRM milestone sync failed", crmErr);
  }

  return { ok: true, alreadyHandedOff, activateUrl };
}
