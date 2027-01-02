"use server";

import {
  acceptOfferByToken,
  approveOfferChoicesByToken,
  selectOfferChoicesByToken,
} from "@/lib/booking-journey/offer";
import type { ClientChoiceInput } from "@/lib/commercial-proposals/types";

async function refuseClosedOffer(token: string): Promise<{ ok: false; message: string } | null> {
  const { venueClosedForOfferToken } = await import("@/lib/venue/closed-client-surface");
  const { CLOSED_OFFER_TITLE } = await import("@/lib/venue/closed-public-intake");
  if (await venueClosedForOfferToken(token)) return { ok: false, message: CLOSED_OFFER_TITLE };
  return null;
}

export async function acceptOfferAction(
  token: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const closed = await refuseClosedOffer(token);
  if (closed) return closed;
  const result = await acceptOfferByToken(token);
  if (!result.ok) return result;
  return { ok: true };
}

export async function selectOfferChoicesAction(
  token: string,
  choices: ClientChoiceInput[],
): Promise<{ ok: true } | { ok: false; message: string }> {
  const closed = await refuseClosedOffer(token);
  if (closed) return closed;
  return selectOfferChoicesByToken(token, choices);
}

export async function approveOfferChoicesAction(
  token: string,
  choices: ClientChoiceInput[],
): Promise<
  | { ok: true; selectionId?: string; alreadyApproved?: boolean }
  | { ok: false; message: string }
> {
  const closed = await refuseClosedOffer(token);
  if (closed) return closed;
  return approveOfferChoicesByToken(token, choices);
}
