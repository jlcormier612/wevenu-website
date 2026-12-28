import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { STATUS_LABEL } from "@/lib/payments/constants";
import type { PaymentItemStatus, PaymentScheduleStatus } from "@/lib/payments/types";

const VARIANT: Record<PaymentItemStatus, BadgeVariant> = {
  pending:            "muted",
  processing:         "default",
  overdue:            "destructive",
  partially_paid:     "warning",
  paid:               "success",
  cancelled:          "outline",
  partially_refunded: "warning",
  refunded:           "warning",
};

export function PaymentStatusBadge({ status }: { status: PaymentItemStatus }) {
  return <Badge variant={VARIANT[status]}>{STATUS_LABEL[status]}</Badge>;
}

export function ScheduleStatusBadge({ status, partiallyPaid = false }: {
  status: PaymentScheduleStatus;
  /** Money received and a balance left. Matches the Partially Paid filter. */
  partiallyPaid?: boolean;
}) {
  const map: Record<string, { label: string; variant: BadgeVariant }> = {
    complete:    { label: "Paid in Full", variant: "success" },
    attention:   { label: "Needs Attention", variant: "destructive" },
    processing:  { label: "Payment Processing", variant: "default" },
    on_track:    partiallyPaid
      ? { label: "Partially Paid", variant: "warning" }
      : { label: "On Track", variant: "default" },
    no_payments: { label: "No Payments", variant: "muted" },
    voided:      { label: "Voided", variant: "outline" },
  };
  const { label, variant } = map[status] ?? { label: status, variant: "muted" };
  return <Badge variant={variant}>{label}</Badge>;
}
