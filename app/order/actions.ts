"use server";

import type { ChoicesAnswers } from "@/lib/client-choices/types";
import {
  approveEventOrderDocument,
  saveEventOrderDocumentAnswers,
  type CoupleDocumentResult,
} from "@/lib/event-orders/couple-document";

async function refuseClosedOrder(token: string): Promise<CoupleDocumentResult | null> {
  const { venueClosedForOrderToken } = await import("@/lib/venue/closed-client-surface");
  const { CLOSED_ORDER_TITLE } = await import("@/lib/venue/closed-public-intake");
  if (await venueClosedForOrderToken(token)) return { ok: false, message: CLOSED_ORDER_TITLE };
  return null;
}

export async function saveEventOrderDocumentAnswersAction(
  token: string,
  choicesId: string,
  answers: ChoicesAnswers,
): Promise<CoupleDocumentResult> {
  const closed = await refuseClosedOrder(token);
  if (closed) return closed;
  return saveEventOrderDocumentAnswers(token, choicesId, answers);
}

export async function approveEventOrderDocumentAction(
  token: string,
  answers: ChoicesAnswers | null,
  expectedAdditionalTotal?: number | null,
): Promise<CoupleDocumentResult> {
  const closed = await refuseClosedOrder(token);
  if (closed) return closed;
  return approveEventOrderDocument(token, answers, { expectedAdditionalTotal });
}
