/**
 * Clients list "Needs Attention" reasons.
 * Priority is intentional: payment → reply → task (most urgent money/inbox first).
 */

export const CLIENT_ATTENTION_REASON_PRIORITY = [
  "past_due_payment",
  "needs_reply",
  "task_overdue",
] as const;

export type ClientAttentionReason = (typeof CLIENT_ATTENTION_REASON_PRIORITY)[number];

export const CLIENT_ATTENTION_REASON_LABEL: Record<ClientAttentionReason, string> = {
  past_due_payment: "Past-due payment",
  needs_reply: "Needs reply",
  task_overdue: "Task overdue",
};

export type ClientAttentionSummary = {
  primary: ClientAttentionReason;
  /** Other distinct reasons beyond the primary (0–2). */
  extraCount: number;
};

export function summarizeClientAttention(
  reasons: ReadonlySet<ClientAttentionReason>,
): ClientAttentionSummary | null {
  if (reasons.size === 0) return null;
  const primary = CLIENT_ATTENTION_REASON_PRIORITY.find((reason) => reasons.has(reason));
  if (!primary) return null;
  return { primary, extraCount: reasons.size - 1 };
}

/** Single-line list label: "Past-due payment" or "Past-due payment + 1 more". */
export function formatClientAttentionPrimary(summary: ClientAttentionSummary): string {
  const label = CLIENT_ATTENTION_REASON_LABEL[summary.primary];
  if (summary.extraCount <= 0) return label;
  return `${label} + ${summary.extraCount} more`;
}
