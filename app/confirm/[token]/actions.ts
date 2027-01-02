"use server";

import { confirmTourByToken } from "@/lib/tours/service";

export async function confirmTourAction(token: string): Promise<{ ok: boolean; error?: string; alreadyConfirmed?: boolean }> {
  const { venueClosedForConfirmToken } = await import("@/lib/venue/closed-client-surface");
  const { CLOSED_TOUR_CONFIRM_TITLE } = await import("@/lib/venue/closed-public-intake");
  if (await venueClosedForConfirmToken(token)) {
    return { ok: false, error: CLOSED_TOUR_CONFIRM_TITLE };
  }
  return confirmTourByToken(token);
}
