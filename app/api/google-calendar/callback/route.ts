import { type NextRequest, NextResponse } from "next/server";

import { isSupabaseConfigured, publicAppOrigin } from "@/lib/env";
import { connectGoogleCalendar } from "@/lib/google-calendar/service";
import { getCurrentVenue } from "@/lib/venue/service";

/**
 * Google OAuth callback for Wave A Calendar sync.
 * Mirrors /api/quickbooks/callback — 302 redirects, session venue must match state.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");
  const errorDescription = searchParams.get("error_description");

  const origin = publicAppOrigin();
  const destinationUrl = new URL("/settings/integrations", origin);
  destinationUrl.hash = "google-calendar";

  if (error) {
    destinationUrl.searchParams.set("google_calendar_error", errorDescription ?? error);
    return NextResponse.redirect(destinationUrl, 302);
  }

  if (!code) {
    destinationUrl.searchParams.set("google_calendar_error", "Missing authorization code.");
    return NextResponse.redirect(destinationUrl, 302);
  }

  if (!isSupabaseConfigured) {
    destinationUrl.searchParams.set("google_calendar_error", "Google Calendar is not configured.");
    return NextResponse.redirect(destinationUrl, 302);
  }

  const venue = await getCurrentVenue();
  if (!venue || venue.id !== state) {
    destinationUrl.searchParams.set(
      "google_calendar_error",
      "Session/venue mismatch. Please try connecting again.",
    );
    return NextResponse.redirect(destinationUrl, 302);
  }

  try {
    const result = await connectGoogleCalendar({ code });
    if (!result.ok) {
      destinationUrl.searchParams.set("google_calendar_error", result.message);
      return NextResponse.redirect(destinationUrl, 302);
    }
    destinationUrl.searchParams.set("google_calendar", "connected");
    return NextResponse.redirect(destinationUrl, 302);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not connect Google Calendar.";
    destinationUrl.searchParams.set("google_calendar_error", message);
    return NextResponse.redirect(destinationUrl, 302);
  }
}
