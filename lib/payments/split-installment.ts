/**
 * When a client pays the rest of a partly paid installment online, that payment
 * is saved on a second line. Matches record_online_payment_on_partial_installment.
 */
export const SECOND_PAYMENT_SUFFIX = " (second payment)";
/** Name used by the first version of this split. */
const EARLIER_SUFFIX = " (remaining balance)";

export function remainingBalanceLine<T extends {
  label?: string | null;
  obligationKind?: string | null;
  status: string;
}>(line: T, lines: readonly T[]): T | null {
  if (line.label == null) return null;
  const labels = [`${line.label}${SECOND_PAYMENT_SUFFIX}`, `${line.label}${EARLIER_SUFFIX}`];
  return lines.find((other) =>
    other !== line
    && other.status !== "cancelled"
    && (other.obligationKind ?? null) === (line.obligationKind ?? null)
    && labels.includes(other.label ?? "")) ?? null;
}

/**
 * The lines that show whether a checkout for this installment went through.
 * The earlier payment keeps its own date, so the online one is on the second line.
 */
export function checkoutReturnLines<T extends {
  id: string;
  label?: string | null;
  obligationKind?: string | null;
  status: string;
}>(itemId: string, lines: readonly T[]): T[] {
  const line = lines.find((other) => other.id === itemId);
  if (!line) return [];
  const rest = remainingBalanceLine(line, lines);
  return rest ? [line, rest] : [line];
}
