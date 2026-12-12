import { NextResponse } from "next/server";

import { safeInternalNextPath } from "@/lib/auth/portal-home";
import { endOperatorVenueSession } from "@/lib/onboarding/operator-session";
import { getHqOperatorVenueContext, readOperatorVenueCookie } from "@/lib/onboarding/operator-context";

export const dynamic = "force-dynamic";

function publicAppOrigin(request: Request): string {
  const fromEnv = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "");
  if (fromEnv) return fromEnv;
  return new URL(request.url).origin;
}

/**
 * End the HQ operator configuration context.
 * Default: return to that venue's HQ workspace.
 * Optional `next` (safe same-origin path): leave HQ for ordinary membership
 * (e.g. Meadowbrook dashboard) without sticky Oehme override.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = publicAppOrigin(request);
  const ctx = await getHqOperatorVenueContext();
  const cookieVenue = await readOperatorVenueCookie();
  const venueId =
    url.searchParams.get("venueId")?.trim() ||
    ctx.venueId ||
    cookieVenue ||
    "";
  const ordinaryCustomer = ctx.purpose === "customer_configure";
  const next = safeInternalNextPath(url.searchParams.get("next"));

  if (venueId) {
    await endOperatorVenueSession(venueId);
  } else {
    await endOperatorVenueSession("");
  }

  const dest =
    next ||
    (venueId
      ? ordinaryCustomer
        ? `/admin/venues/${encodeURIComponent(venueId)}`
        : `/admin/onboarding/${encodeURIComponent(venueId)}`
      : "/admin/onboarding");
  return NextResponse.redirect(new URL(dest, origin));
}

export async function POST(request: Request) {
  return GET(request);
}
