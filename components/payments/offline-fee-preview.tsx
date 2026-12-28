import { formatCurrency } from "@/lib/invoices/constants";
import {
  feeForOfflineMethod,
  methodFeeLabel,
  methodFeeTaxAmount,
  type VenuePaymentFeesPrefs,
} from "@/lib/payments/method-fees";

/** The Venmo / Zelle fee on a payment the venue is recording. Hidden when there is none. */
export function OfflineFeePreview({ fees, amount, method, taxRatePercent }: {
  fees: VenuePaymentFeesPrefs;
  amount: number;
  method: string;
  /** Invoice percent tax rate, used only when fees are marked taxable. */
  taxRatePercent: number | null;
}) {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const fee = feeForOfflineMethod(fees, amount, method);
  if (fee.feeAmount <= 0 || !fee.feeKind) return null;
  const feeTax = methodFeeTaxAmount(fee.feeAmount, taxRatePercent, fees.feeTaxable);
  return (
    <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground space-y-1">
      <p>Installment: {formatCurrency(amount)}</p>
      <p>
        {methodFeeLabel(fee.feeKind)}: {formatCurrency(fee.feeAmount)}
      </p>
      {feeTax > 0 ? (
        <p>Tax on {methodFeeLabel(fee.feeKind).toLowerCase()}: {formatCurrency(feeTax)}</p>
      ) : null}
      <p className="font-medium">
        Total received: {formatCurrency(fee.totalReceived + feeTax)}
      </p>
      <p className="text-muted-foreground">
        The installment is marked paid for the installment amount. The fee is stored separately.
      </p>
    </div>
  );
}
