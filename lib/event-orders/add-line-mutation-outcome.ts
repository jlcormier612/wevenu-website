/**
 * Client messaging / retry policy after Event Order add-line mutations.
 * Once the server reports success, never encourage a retry of the same add
 * (that would duplicate a persisted line). Refresh failure is reconcile-only.
 */

export type AddLineClientGuidance = {
  /** Whether the Add action may safely submit again for this attempt. */
  allowRetry: boolean;
  /** Primary toast / inline tone. */
  tone: "success" | "error" | "reconcile";
  message: string;
};

/**
 * Decide what the venue staff should see after an add attempt.
 * `serverOk: null` means the client never received a definitive response.
 */
export function guidanceAfterAddLineAttempt(input: {
  serverOk: boolean | null;
  serverMessage?: string | null;
  refreshFailed?: boolean;
}): AddLineClientGuidance {
  if (input.serverOk === true) {
    if (input.refreshFailed) {
      return {
        allowRetry: false,
        tone: "reconcile",
        message:
          "Item added. Refresh the page if it isn't visible yet — do not add it again.",
      };
    }
    return {
      allowRetry: false,
      tone: "success",
      message: "Item added",
    };
  }

  if (input.serverOk === false) {
    return {
      allowRetry: true,
      tone: "error",
      message: input.serverMessage?.trim() || "Couldn't add item. Please try again.",
    };
  }

  // Uncertain: no definitive server response. Reconcile before any retry.
  return {
    allowRetry: true,
    tone: "reconcile",
    message:
      "Couldn't confirm whether the item was saved. Check the Event Order before trying again.",
  };
}
