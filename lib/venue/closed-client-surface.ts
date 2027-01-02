/**
 * Closed-venue couple/client surfaces.
 *
 * A closed venue stops planning, signing, payment, questionnaire, offer,
 * order, guest, and leftover public-page use. Download/export of the
 * couple's own information stays open.
 */
import { createHash } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { createAdminClient } from "@/integrations/supabase/admin";
import { CLOSED_CLIENT_API_MESSAGE } from "@/lib/venue/closed-public-intake";
import { venueIsClosed } from "@/lib/venue/closed-venue";

const DOWNLOAD_API =
  /^\/api\/portal\/(?:export|documents\/[^/]+\/file|contracts\/[^/]+\/pdf|messages\/attachments\/[^/]+\/file)\/?$/;

export function isClosedVenueDownloadPath(pathname: string): boolean {
  if (DOWNLOAD_API.test(pathname)) return true;
  if (pathname.startsWith("/portal/invoices/") && pathname.endsWith("/print")) return true;
  return false;
}

function pathToken(pathname: string, prefix: string): string | null {
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length).split("/").filter(Boolean);
  return rest[0] ? decodeURIComponent(rest[0]) : null;
}

async function venueIdFromPortalToken(token: string): Promise<string | null> {
  if (!token.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin.rpc("_resolve_portal_ids", { p_token: token });
  const row = Array.isArray(data) ? data[0] : data;
  return row && typeof row === "object" && "venue_id" in row && row.venue_id
    ? String(row.venue_id)
    : null;
}

async function venueIdFromQuestionnaireKey(key: string): Promise<string | null> {
  if (!key.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("event_questionnaires")
    .select("venue_id")
    .eq("access_key", key)
    .maybeSingle<{ venue_id: string | null }>();
  return data?.venue_id ?? null;
}

async function venueIdFromSignToken(token: string): Promise<string | null> {
  if (!token.trim()) return null;
  const admin = createAdminClient();
  const { data: signer } = await admin
    .from("contract_signers")
    .select("venue_id")
    .eq("sign_token", token)
    .maybeSingle<{ venue_id: string | null }>();
  if (signer?.venue_id) return signer.venue_id;
  const { data: contract } = await admin
    .from("contracts")
    .select("venue_id")
    .eq("sign_token", token)
    .maybeSingle<{ venue_id: string | null }>();
  return contract?.venue_id ?? null;
}

async function venueIdFromOfferToken(token: string): Promise<string | null> {
  if (!token.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("commercial_proposals")
    .select("venue_id")
    .eq("accept_token", token)
    .maybeSingle<{ venue_id: string | null }>();
  if (data?.venue_id) return data.venue_id;
  const { data: selection } = await admin
    .from("commercial_selections")
    .select("venue_id")
    .eq("accept_token", token)
    .maybeSingle<{ venue_id: string | null }>();
  return selection?.venue_id ?? null;
}

async function venueIdFromOrderToken(token: string): Promise<string | null> {
  if (!token.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("event_orders")
    .select("venue_id")
    .eq("review_token", token)
    .maybeSingle<{ venue_id: string | null }>();
  return data?.venue_id ?? null;
}

async function venueIdFromBrochureToken(token: string): Promise<string | null> {
  if (!token.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("brochures")
    .select("venue_id")
    .eq("share_token", token)
    .maybeSingle<{ venue_id: string | null }>();
  return data?.venue_id ?? null;
}

async function venueIdFromRsvpToken(token: string): Promise<string | null> {
  if (!token.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("couple_guests")
    .select("venue_id")
    .eq("rsvp_token", token)
    .maybeSingle<{ venue_id: string | null }>();
  return data?.venue_id ?? null;
}

async function venueIdFromWebsiteSlug(slug: string): Promise<string | null> {
  if (!slug.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("couple_websites")
    .select("venue_id")
    .eq("slug", slug)
    .maybeSingle<{ venue_id: string | null }>();
  return data?.venue_id ?? null;
}

async function venueIdFromConfirmToken(token: string): Promise<string | null> {
  if (!token.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("tour_appointments")
    .select("venue_id")
    .eq("confirm_token", token)
    .maybeSingle<{ venue_id: string | null }>();
  return data?.venue_id ?? null;
}

async function venueIdFromEmbedKey(key: string): Promise<string | null> {
  if (!key.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("venues")
    .select("id")
    .eq("embed_key", key)
    .maybeSingle<{ id: string | null }>();
  return data?.id ?? null;
}

async function venueIdFromSmsConsentToken(token: string): Promise<string | null> {
  if (!token.trim()) return null;
  const admin = createAdminClient();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { data } = await admin
    .from("sms_consent_email_tokens")
    .select("venue_id")
    .eq("token_hash", tokenHash)
    .maybeSingle<{ venue_id: string | null }>();
  return data?.venue_id ?? null;
}

async function venueIdFromClientInviteToken(token: string): Promise<string | null> {
  if (!token.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("client_invitations")
    .select("venue_id")
    .eq("token", token)
    .maybeSingle<{ venue_id: string | null }>();
  if (data?.venue_id) return data.venue_id;
  const { data: participant } = await admin
    .from("couple_portal_participants")
    .select("client_id")
    .eq("invite_token", token)
    .maybeSingle<{ client_id: string | null }>();
  if (!participant?.client_id) return null;
  const { data: client } = await admin
    .from("clients")
    .select("venue_id")
    .eq("id", participant.client_id)
    .maybeSingle<{ venue_id: string | null }>();
  return client?.venue_id ?? null;
}

async function venueIdFromTeamInviteToken(token: string): Promise<string | null> {
  if (!token.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("venue_staff")
    .select("venue_id")
    .eq("invite_token", token)
    .maybeSingle<{ venue_id: string | null }>();
  return data?.venue_id ?? null;
}

async function venueIdFromVendorAssignment(assignmentId: string): Promise<string | null> {
  if (!assignmentId.trim()) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("event_vendor_assignments")
    .select("venue_id")
    .eq("id", assignmentId)
    .maybeSingle<{ venue_id: string | null }>();
  return data?.venue_id ?? null;
}

async function tokenFromRequest(request: NextRequest): Promise<{ token: string; rsvpToken: string }> {
  const queryToken = request.nextUrl.searchParams.get("token")?.trim()
    || request.nextUrl.searchParams.get("key")?.trim()
    || "";
  const queryRsvp = request.nextUrl.searchParams.get("rsvpToken")?.trim()
    ?? request.nextUrl.searchParams.get("rsvp_token")?.trim()
    ?? "";
  const pathRsvp = pathToken(request.nextUrl.pathname, "/rsvp/") ?? "";
  if (request.method === "GET" || request.method === "HEAD") {
    return { token: queryToken, rsvpToken: queryRsvp || pathRsvp };
  }
  try {
    const body = await request.clone().json() as Record<string, unknown>;
    const token = body.token ?? body.accessKey ?? body.p_token ?? body.slug ?? body.key;
    const rsvp = body.rsvpToken ?? body.rsvp_token ?? body.p_rsvp_token;
    return {
      token: typeof token === "string" ? token.trim() : queryToken,
      rsvpToken: typeof rsvp === "string" ? rsvp.trim() : (queryRsvp || pathRsvp),
    };
  } catch {
    return { token: queryToken, rsvpToken: queryRsvp || pathRsvp };
  }
}

async function closedForVenueId(venueId: string | null): Promise<boolean> {
  if (!venueId) return false;
  return venueIsClosed(venueId);
}

export async function venueClosedForPortalToken(token: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromPortalToken(token));
}

export async function venueClosedForQuestionnaireKey(key: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromQuestionnaireKey(key));
}

export async function venueClosedForSignToken(token: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromSignToken(token));
}

export async function venueClosedForOfferToken(token: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromOfferToken(token));
}

export async function venueClosedForOrderToken(token: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromOrderToken(token));
}

export async function venueClosedForBrochureToken(token: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromBrochureToken(token));
}

export async function venueClosedForRsvpToken(token: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromRsvpToken(token));
}

export async function venueClosedForWebsiteSlug(slug: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromWebsiteSlug(slug));
}

export async function venueClosedForConfirmToken(token: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromConfirmToken(token));
}

export async function venueClosedForEmbedKey(key: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromEmbedKey(key));
}

export async function venueClosedForSmsConsentToken(token: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromSmsConsentToken(token));
}

export async function venueClosedForClientInviteToken(token: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromClientInviteToken(token));
}

export async function venueClosedForTeamInviteToken(token: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromTeamInviteToken(token));
}

export async function venueClosedForVendorAssignment(assignmentId: string): Promise<boolean> {
  return closedForVenueId(await venueIdFromVendorAssignment(assignmentId));
}

export async function closedClientApiResponse(request: NextRequest): Promise<NextResponse | null> {
  const pathname = request.nextUrl.pathname;
  if (isClosedVenueDownloadPath(pathname)) return null;

  const tokens = await tokenFromRequest(request);
  let closed = false;
  if (pathname.startsWith("/api/portal")) {
    closed = tokens.token ? await venueClosedForPortalToken(tokens.token) : false;
  } else if (pathname.startsWith("/api/public/questionnaire")) {
    closed = tokens.token ? await venueClosedForQuestionnaireKey(tokens.token) : false;
  } else if (pathname.startsWith("/api/public/inquiry-available-dates")) {
    closed = tokens.token ? await venueClosedForEmbedKey(tokens.token) : false;
  } else if (pathname.startsWith("/api/rsvp")) {
    closed = tokens.rsvpToken ? await venueClosedForRsvpToken(tokens.rsvpToken) : false;
  } else if (pathname.startsWith("/api/sms-consent")) {
    closed = tokens.token ? await venueClosedForSmsConsentToken(tokens.token) : false;
  } else if (pathname.startsWith("/api/brochures/public/")) {
    const brochureToken = pathToken(pathname, "/api/brochures/public/");
    closed = brochureToken ? await venueClosedForBrochureToken(brochureToken) : false;
  } else if (pathname.startsWith("/api/wedding-website/unlock")) {
    closed = tokens.token ? await venueClosedForWebsiteSlug(tokens.token) : false;
  } else {
    return null;
  }

  if (!closed) return null;
  return NextResponse.json(
    { ok: false, error: "closed_venue", message: CLOSED_CLIENT_API_MESSAGE },
    { status: 403 },
  );
}
