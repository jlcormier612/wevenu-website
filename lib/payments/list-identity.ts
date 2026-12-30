/**
 * Payments list presentation identity — client/couple name primary,
 * payment-plan title secondary. Does not change schedule semantics.
 */

export function paymentPlanDisplayName(title: string): string {
  const t = title.trim();
  return t.replace(/\s+payments$/i, "") || t;
}

export function paymentScheduleListPrimaryTitle(s: {
  clientName: string | null | undefined;
  title: string;
}): string {
  const name = s.clientName?.trim();
  if (name) return name;
  return s.title;
}

export function paymentScheduleListSecondaryLine(s: {
  title: string;
  overdueCount?: number;
  invoiceNumber?: string | null;
}): string {
  const plan = paymentPlanDisplayName(s.title);
  const overdue = s.overdueCount ?? 0;
  const invoice = s.invoiceNumber?.trim();
  const parts = [plan];
  if (invoice) parts.push(invoice);
  if (overdue > 0) {
    parts.push(`${overdue} overdue payment${overdue === 1 ? "" : "s"}`);
  }
  return parts.join(" · ");
}
