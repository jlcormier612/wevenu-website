/**
 * When a client pays the rest of a partly paid installment online, that payment
 * is saved on a second line. Matches record_online_payment_on_partial_installment.
 */
export const REMAINING_BALANCE_SUFFIX = " (remaining balance)";

export function remainingBalanceLine<T extends {
  label?: string | null;
  obligationKind?: string | null;
  status: string;
}>(line: T, lines: readonly T[]): T | null {
  if (line.label == null) return null;
  const label = `${line.label}${REMAINING_BALANCE_SUFFIX}`;
  return lines.find((other) =>
    other !== line
    && other.status !== "cancelled"
    && (other.obligationKind ?? null) === (line.obligationKind ?? null)
    && other.label === label) ?? null;
}
