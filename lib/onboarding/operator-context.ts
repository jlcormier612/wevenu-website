/**
 * HQ White Glove operator configuration context.
 * Server-verified and venue-specific. Cookie is a hint only.
 */
import { cache } from "react";
import { cookies } from "next/headers";

import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import type { CapabilityKey } from "@/lib/authorization/types";
import type { VenueMembershipRow } from "@/lib/authorization/membership";

export const OPERATOR_VENUE_COOKIE = "htc_operator_venue";

/** Ownership changes stay with the designated customer owner. */
const OWNERSHIP_LOCKED_CAPABILITIES = new Set<string>([
  "ownership.add_owner",
  "ownership.remove_owner",
  "ownership.transfer",
  "ownership.close_venue",
]);

export type OperatorVenueContext = {
  active: boolean;
  venueId: string | null;
  venueName: string | null;
  expiresAt: string | null;
};

export function isOperatorBlockedCapability(capability: CapabilityKey | string): boolean {
  return OWNERSHIP_LOCKED_CAPABILITIES.has(capability);
}

export function isOperatorBlockedPath(pathname: string): boolean {
  const path = pathname.split("?", 1)[0] ?? pathname;
  return path === "/onboarding/ownership" || path.startsWith("/onboarding/ownership/");
}

export function operatorMutationBlocked(opts: {
  method: string;
  pathname: string;
  operatorCookie: string | null | undefined;
}): { blocked: boolean; reason?: string } {
  void opts;
  return { blocked: false };
}

export function operatorOwnerEquivalentMembership(
  venueId: string,
  email: string | null,
): VenueMembershipRow {
  return {
    staffId: "hq-operator",
    venueId,
    fullName: "Hello to Cheers",
    email,
    jobTitle: null,
    legacyRole: "owner",
    ownerInvitePending: false,
    isActive: true,
    isOwner: true,
    accessTitle: "administrator",
    titleBasis: "administrator",
    overrides: {},
  };
}

export function operatorVenueScopeAllows(
  requestedVenueId: string | null | undefined,
  authorizedVenueId: string | null | undefined,
): boolean {
  const requested = requestedVenueId?.trim() || null;
  const authorized = authorizedVenueId?.trim() || null;
  if (!authorized) return false;
  if (!requested) return true;
  return requested === authorized;
}

export type OperatorContextDecision =
  | { status: "inactive" }
  | { status: "ready"; venueId: string }
  | { status: "invalid"; venueId: string | null; reason: string };

/**
 * Fail closed when an operator session hint is present but the server
 * context is missing, expired, unauthorized, or bound to another venue.
 * Never falls back to the operator's ordinary venue.
 */
export function decideOperatorContext(input: {
  cookieVenueId: string | null;
  contextActive: boolean;
  contextVenueId: string | null;
  requestedVenueId?: string | null;
  resolvedVenueId?: string | null;
}): OperatorContextDecision {
  const cookieVenueId = input.cookieVenueId?.trim() || null;
  const contextVenueId = input.contextVenueId?.trim() || null;
  const requested = input.requestedVenueId?.trim() || null;
  const resolved = input.resolvedVenueId?.trim() || null;

  if (!cookieVenueId && !input.contextActive) {
    return { status: "inactive" };
  }

  if (!input.contextActive || !contextVenueId) {
    return {
      status: "invalid",
      venueId: cookieVenueId,
      reason: "operator_context_absent_or_expired",
    };
  }

  if (cookieVenueId && cookieVenueId !== contextVenueId) {
    return {
      status: "invalid",
      venueId: contextVenueId,
      reason: "operator_context_venue_mismatch",
    };
  }

  if (requested && requested !== contextVenueId) {
    return {
      status: "invalid",
      venueId: contextVenueId,
      reason: "requested_venue_mismatch",
    };
  }

  if (resolved && resolved !== contextVenueId) {
    return {
      status: "invalid",
      venueId: contextVenueId,
      reason: "resolved_venue_mismatch",
    };
  }

  return { status: "ready", venueId: contextVenueId };
}

export async function readOperatorVenueCookie(): Promise<string | null> {
  const jar = await cookies();
  const value = jar.get(OPERATOR_VENUE_COOKIE)?.value?.trim();
  return value || null;
}

export async function writeOperatorVenueCookie(venueId: string): Promise<void> {
  const jar = await cookies();
  jar.set(OPERATOR_VENUE_COOKIE, venueId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 7200,
  });
}

export async function clearOperatorVenueCookie(): Promise<void> {
  const jar = await cookies();
  jar.set(OPERATOR_VENUE_COOKIE, "", { path: "/", maxAge: 0 });
}

export const getHqOperatorVenueContext = cache(async (): Promise<OperatorVenueContext> => {
  if (!isSupabaseConfigured) {
    return { active: false, venueId: null, venueName: null, expiresAt: null };
  }
  const supabase = await createClient();
  const { data } = await supabase.rpc("hq_get_operator_venue_context");
  const payload = data as {
    ok?: boolean;
    active?: boolean;
    venue_id?: string | null;
    venue_name?: string | null;
    expires_at?: string | null;
  } | null;
  if (!payload?.ok || !payload.active || !payload.venue_id) {
    return { active: false, venueId: null, venueName: null, expiresAt: null };
  }
  return {
    active: true,
    venueId: String(payload.venue_id),
    venueName: payload.venue_name ? String(payload.venue_name) : null,
    expiresAt: payload.expires_at ? String(payload.expires_at) : null,
  };
});

export async function hqOperatorContextIsActive(): Promise<boolean> {
  const ctx = await getHqOperatorVenueContext();
  return ctx.active && Boolean(ctx.venueId);
}
