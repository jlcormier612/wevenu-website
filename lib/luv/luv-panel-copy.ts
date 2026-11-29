/**
 * Luv tab header copy.
 * Draft capability and proactive recommendation are independent gates.
 */
export const LUV_FOLLOW_UP_PROMISE =
  "Your venue assistant can help draft a follow-up. You review, edit, and send it yourself.";

/** Proactive empty-state / observation silence — not a drafting permission block. */
export const LUV_FOLLOW_UP_SILENCE =
  "There's nothing that needs a follow-up right now.";

/**
 * When Luv has no urgent proactive recommendation but the owner may still draft.
 */
export const LUV_FOLLOW_UP_OWNER_AVAILABLE =
  "No urgent follow-up right now. You can still ask Luv to draft a message when you want.";

export type LuvPanelDescriptionInput = {
  draftCapable: boolean;
  proactiveRecommended: boolean;
  capabilityBlockReason?: string | null;
};

/**
 * Venue-facing copy must never echo internal lifecycle guardrails
 * (e.g. "treating them as an unconverted sales prospect isn’t appropriate").
 * Those reasons remain available for draft gating / diagnostics only.
 */
export function isInternalLifecycleGuardrailCopy(reason: string | null | undefined): boolean {
  if (!reason?.trim()) return false;
  return /isn['’]t appropriate|unconverted sales prospect|treating them as|prospecting follow-ups|sales or tour follow-up/i
    .test(reason);
}

/** Presentation-ready Luv tab description when drafting is blocked. */
export const LUV_FOLLOW_UP_DRAFT_UNAVAILABLE =
  "Luv isn’t suggesting a sales follow-up for this relationship right now. You can still review their agreement, payments, and booking when you’re ready.";

export function luvPanelDescription(
  input: boolean | LuvPanelDescriptionInput,
): string {
  // Legacy boolean: treated as draftCapable with proactive assumed true when capable.
  if (typeof input === "boolean") {
    return input ? LUV_FOLLOW_UP_PROMISE : LUV_FOLLOW_UP_SILENCE;
  }
  if (!input.draftCapable) {
    const reason = input.capabilityBlockReason?.trim() || null;
    if (reason && !isInternalLifecycleGuardrailCopy(reason)) {
      return reason;
    }
    return LUV_FOLLOW_UP_DRAFT_UNAVAILABLE;
  }
  if (!input.proactiveRecommended) {
    return LUV_FOLLOW_UP_OWNER_AVAILABLE;
  }
  return LUV_FOLLOW_UP_PROMISE;
}
