import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { BillingAttentionBanner } from "@/components/billing/billing-attention-banner";
import { SupportSessionBanner } from "@/components/htc-support/support-session-banner";
import { OperatorConfigureBanner } from "@/components/hq/operator-configure-banner";
import { WorkspaceShell } from "@/components/shell/workspace-shell";
import { createClient } from "@/integrations/supabase/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import { isSupabaseConfigured } from "@/lib/env";
import { needsInitialOwnershipStep } from "@/lib/onboarding/initial-ownership";
import { getActiveVenueMembership } from "@/lib/authorization/membership";
import {
  layoutFbExtra,
  layoutFbSetVenue,
  layoutFbTime,
  withLayoutFirstByteTiming,
} from "@/lib/shell/layout-first-byte-timing";
import { bootstrapActiveVenueContext } from "@/lib/venue/active-context";
import { getCurrentUserRole, getCurrentVenue } from "@/lib/venue/service";
import { recordStaffActivity } from "@/lib/activation/service";

export const dynamic = "force-dynamic";

/**
 * Protected layout for the venue workspace.
 * Wave 2: bootstraps DB-backed active venue context before any venue-scoped work.
 * Ready to invite couples is a Setup Hub declaration, not a workspace wall.
 * White Glove customers without completed handoff/activation stay out of the
 * product workspace (waiting / intake is token-scoped outside this layout).
 *
 * NAV-PERF Wave 6: layout first-byte timing wraps the auth/venue path that
 * blocks streaming; bootstrap parallelizes independent post-clear_stale reads.
 */
export default async function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return withLayoutFirstByteTiming(() => workspaceLayoutInner(children));
}

async function workspaceLayoutInner(children: React.ReactNode) {
  if (!isSupabaseConfigured) {
    redirect("/login");
  }

  const supabase = await layoutFbTime("layout_create_client", () => createClient("venue"));
  const {
    data: { user },
  } = await layoutFbTime("layout_get_user", () => supabase.auth.getUser());

  if (!user) {
    redirect("/login");
  }

  // Proxy sets x-pathname on document navigations. Server Action / RSC refreshes
  // can omit it; fall back to Referer so ownership/intake/venue gates do not see ""
  // and fail closed while the user is still on a Lead Workspace URL.
  const headerList = await headers();
  const pathname = (() => {
    const direct = headerList.get("x-pathname")?.trim() ?? "";
    if (direct.startsWith("/")) return direct.split("?", 1)[0].split("#", 1)[0] ?? direct;
    const referer = headerList.get("referer");
    if (!referer) return "";
    try {
      const path = new URL(referer).pathname;
      return path.startsWith("/") ? path : "";
    } catch {
      return "";
    }
  })();
  const boot = await layoutFbTime("layout_bootstrap", () => bootstrapActiveVenueContext());

  if (boot.status === "unauthenticated") {
    redirect("/login");
  }
  if (boot.status === "operator_context_invalid") {
    const dest = boot.venueId
      ? `/admin/onboarding/${encodeURIComponent(boot.venueId)}`
      : "/admin/onboarding";
    redirect(dest);
  }
  if (boot.status === "no_memberships") {
    // Self-Setup entry for users with no venue yet. Do not redirect when already
    // on intake — that produced a 307 storm (pathname empty or self-target).
    if (!pathname.startsWith("/onboarding/intake")) {
      redirect("/onboarding/intake");
    }
    layoutFbExtra("layout_gate", "no_memberships");
    return <>{children}</>;
  }
  if (boot.status === "needs_selection") {
    // Case C/E — fail closed; no arbitrary venue. Minimal picker only.
    if (!pathname.startsWith("/select-venue")) {
      redirect("/select-venue");
    }
    layoutFbExtra("layout_gate", "needs_selection");
    return <>{children}</>;
  }

  const venue = await layoutFbTime("layout_get_current_venue", () => getCurrentVenue());
  const {
    clearOperatorVenueCookie,
    decideOperatorContext,
    getHqOperatorVenueContext,
    readOperatorVenueCookie,
  } = await import("@/lib/onboarding/operator-context");
  const operatorCtx = await getHqOperatorVenueContext();
  const operatorCookie = await readOperatorVenueCookie();
  if (operatorCookie && !operatorCtx.active) {
    await clearOperatorVenueCookie();
  }
  const requestedHqVenue = (() => {
    // Only honor hqVenue while an active operator session exists. A stale
    // query/header must not force Oehme after the session ended.
    if (!operatorCtx.active) return "";
    const direct = headerList.get("x-hq-venue")?.trim() || "";
    if (direct) return direct;
    const referer = headerList.get("referer");
    if (!referer) return "";
    try {
      return new URL(referer).searchParams.get("hqVenue")?.trim() || "";
    } catch {
      return "";
    }
  })();
  const operatorDecision = decideOperatorContext({
    cookieVenueId: operatorCookie && operatorCtx.active ? operatorCookie : null,
    contextActive: operatorCtx.active,
    contextVenueId: operatorCtx.venueId,
    requestedVenueId: requestedHqVenue || null,
    resolvedVenueId: venue?.id ?? null,
  });
  if (operatorDecision.status === "invalid") {
    const dest = operatorDecision.venueId
      ? `/admin/onboarding/${encodeURIComponent(operatorDecision.venueId)}`
      : "/admin/onboarding";
    redirect(dest);
  }
  if (!venue) {
    // Context claimed ready but venue row missing — fail closed to picker/intake.
    redirect("/select-venue");
  }
  if (operatorDecision.status === "ready" && venue.id !== operatorDecision.venueId) {
    redirect(`/admin/onboarding/${encodeURIComponent(operatorDecision.venueId)}`);
  }
  layoutFbSetVenue(venue.id);

  // White Glove + membership + staff role: independent after venue is known.
  const admin = createAdminClient();
  const [enrollmentResult, membership, staffRole] = await layoutFbTime(
    "layout_gates_parallel",
    () =>
      Promise.all([
        admin
          .from("venue_enrollments")
          .select("onboarding_type, status, white_glove_status, intake_token, owner_email, owner_first_name, owner_last_name, purchaser_is_owner, access_email_sent_at")
          .eq("venue_id", venue.id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle<{
            onboarding_type: string;
            status: string;
            white_glove_status: string | null;
            intake_token: string | null;
            owner_email: string;
            owner_first_name: string | null;
            owner_last_name: string | null;
            purchaser_is_owner: boolean | null;
            access_email_sent_at: string | null;
          }>(),
        getActiveVenueMembership(),
        getCurrentUserRole(),
      ]),
  );
  const enrollment = enrollmentResult.data;

  const inHtcSupportSession = boot.memberships.some(
    (m) => m.venueName === "Support session",
  );

  if (
    enrollment?.onboarding_type === "white_glove" &&
    enrollment.status !== "activated" &&
    !inHtcSupportSession
  ) {
    // Gate the venue owner only — HQ operators with temporary staff access
    // must reach Setup Hub on the real venue.
    const isOwnerCustomer =
      Boolean(user.email) &&
      user.email!.trim().toLowerCase() === enrollment.owner_email.trim().toLowerCase();

    if (isOwnerCustomer) {
      if (enrollment.intake_token) {
        const waiting =
          enrollment.white_glove_status === "waiting" ||
          enrollment.white_glove_status === "in_progress" ||
          enrollment.white_glove_status === "setup_complete_access_pending";
        redirect(
          waiting
            ? `/onboarding/white-glove/${encodeURIComponent(enrollment.intake_token)}/waiting`
            : `/onboarding/white-glove/${encodeURIComponent(enrollment.intake_token)}`,
        );
      }
      redirect("/login");
    }
  }

  if (
    enrollment &&
    membership &&
    !inHtcSupportSession &&
    operatorDecision.status !== "ready" &&
    !pathname.startsWith("/onboarding/ownership")
  ) {
    const { count: ownerCount } = await layoutFbTime("layout_owner_count", () =>
      admin
        .from("venue_staff")
        .select("id", { count: "exact", head: true })
        .eq("venue_id", venue.id)
        .eq("is_active", true)
        .or("is_owner.eq.true,owner_invite_pending.eq.true"),
    );
    if (
      needsInitialOwnershipStep({
        actorEmail: membership.email,
        enrollment: {
          id: "",
          owner_email: enrollment.owner_email,
          owner_first_name: enrollment.owner_first_name,
          owner_last_name: enrollment.owner_last_name,
          purchaser_is_owner: enrollment.purchaser_is_owner,
        },
        actorIsOwner: membership.isOwner,
        ownerCount: ownerCount ?? 0,
      })
    ) {
      redirect("/onboarding/ownership");
    }
  }

  // Self-Setup intake is optional guidance — not a workspace wall.
  // Activated venues reach the four-chapter Setup Hub without being forced
  // through /onboarding/intake first. White Glove remains gated above.
  // Intake remains available at /onboarding/intake when owners choose it.

  if (venue.accessDisabled || venue.accountStatus === "suspended") {
    redirect("/billing/suspended");
  }

  void recordStaffActivity(user.id);

  // The Documents viewer frames print pages; they must render without the
  // sidebar and header around them.
  if (headerList.get("sec-fetch-dest") === "iframe") {
    layoutFbExtra("layout_gate", "iframe");
    return <>{children}</>;
  }

  layoutFbExtra("layout_gate", "workspace_shell");
  return (
    <>
      <SupportSessionBanner />
      <BillingAttentionBanner />
      <WorkspaceShell
        email={user.email ?? ""}
        venueName={venue.name}
        venueLogo={venue.logoUrl}
        staffRole={staffRole}
        pathname={pathname}
        activeVenueId={boot.status === "ready" ? boot.venueId : venue.id}
        memberships={
          operatorDecision.status === "ready"
            ? [
                {
                  venueId: venue.id,
                  venueName: venue.name,
                  role: "owner",
                  isOwner: true,
                },
              ]
            : boot.memberships
        }
        banner={
          operatorDecision.status === "ready" ? (
            <OperatorConfigureBanner
              venueId={operatorDecision.venueId}
              venueName={venue.name}
              ordinaryCustomer={operatorCtx.purpose === "customer_configure"}
              managing={
                operatorCtx.purpose === "customer_configure" ||
                enrollment?.status === "activated" ||
                Boolean(enrollment?.access_email_sent_at) ||
                enrollment?.white_glove_status === "complete"
              }
            />
          ) : null
        }
      >
        {children}
      </WorkspaceShell>
    </>
  );
}
