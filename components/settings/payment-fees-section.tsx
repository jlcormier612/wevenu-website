"use client";

import * as React from "react";

import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { saveCommercialBookingPrefsAction } from "@/app/(app)/settings/commercial-booking-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { VenueCommercialBookingPrefs } from "@/lib/booking-journey/venue-prefs";
import {
  DEFAULT_PAYMENT_FEES_PREFS,
  PAYMENT_FEES_ACK_LABEL,
  PAYMENT_FEES_RESPONSIBILITY_COPY,
  formatFeePercentInput,
  normalizeFeePercent,
  normalizePaymentFeesPrefs,
  type VenuePaymentFeesPrefs,
} from "@/lib/payments/method-fees";

function FeeToggleBlock({
  title,
  enabled,
  percentText,
  acknowledged,
  onEnabledChange,
  onPercentChange,
  onAckChange,
}: {
  title: string;
  enabled: boolean;
  percentText: string;
  acknowledged: boolean;
  onEnabledChange: (next: boolean) => void;
  onPercentChange: (next: string) => void;
  onAckChange: (next: boolean) => void;
}) {
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-heading">{title}</p>
          <p className="text-xs text-muted-foreground">Starts off. Enter a rate before turning on.</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onEnabledChange(e.target.checked)}
          />
          On
        </label>
      </div>
      <div className="max-w-xs space-y-1.5">
        <Label htmlFor={`${title}-rate`}>Fee rate (%)</Label>
        <Input
          id={`${title}-rate`}
          inputMode="decimal"
          placeholder="Blank until you enter a rate"
          value={percentText}
          onChange={(e) => onPercentChange(e.target.value)}
        />
      </div>
      {enabled ? (
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            className="mt-1"
            checked={acknowledged}
            onChange={(e) => onAckChange(e.target.checked)}
          />
          <span>{PAYMENT_FEES_ACK_LABEL}</span>
        </label>
      ) : null}
    </div>
  );
}

export function PaymentFeesSection({
  initialPrefs,
}: {
  initialPrefs: VenueCommercialBookingPrefs;
}) {
  const router = useRouter();
  const initialFees = initialPrefs.paymentFees ?? DEFAULT_PAYMENT_FEES_PREFS;
  const [fees, setFees] = React.useState<VenuePaymentFeesPrefs>(initialFees);
  const [cardPercentText, setCardPercentText] = React.useState(
    formatFeePercentInput(initialFees.cardFeePercent),
  );
  const [venmoPercentText, setVenmoPercentText] = React.useState(
    formatFeePercentInput(initialFees.venmoZelleFeePercent),
  );
  const [cardAck, setCardAck] = React.useState(Boolean(initialFees.cardFeeAcknowledgedAt));
  const [venmoAck, setVenmoAck] = React.useState(Boolean(initialFees.venmoZelleFeeAcknowledgedAt));
  const [pending, startTransition] = React.useTransition();

  function save() {
    const cardPercent = normalizeFeePercent(cardPercentText.trim() ? cardPercentText : null);
    const venmoPercent = normalizeFeePercent(venmoPercentText.trim() ? venmoPercentText : null);
    if (cardPercentText.trim() && cardPercent == null) {
      toast.error("Enter a card fee rate between 0 and 100 with up to two decimal places.");
      return;
    }
    if (venmoPercentText.trim() && venmoPercent == null) {
      toast.error("Enter a Venmo/Zelle fee rate between 0 and 100 with up to two decimal places.");
      return;
    }
    if (fees.cardFeeEnabled && cardPercent == null) {
      toast.error("Enter a card fee rate before turning the card fee on.");
      return;
    }
    if (fees.cardFeeEnabled && !cardAck) {
      toast.error("Confirm the responsibility statement before turning the card fee on.");
      return;
    }
    if (fees.venmoZelleFeeEnabled && venmoPercent == null) {
      toast.error("Enter a Venmo/Zelle fee rate before turning that fee on.");
      return;
    }
    if (fees.venmoZelleFeeEnabled && !venmoAck) {
      toast.error("Confirm the responsibility statement before turning the Venmo/Zelle fee on.");
      return;
    }

    const now = new Date().toISOString();
    const nextFees = normalizePaymentFeesPrefs({
      ...fees,
      cardFeePercent: cardPercent,
      venmoZelleFeePercent: venmoPercent,
      cardFeeAcknowledgedAt: fees.cardFeeEnabled && cardAck
        ? (fees.cardFeeAcknowledgedAt ?? now)
        : null,
      venmoZelleFeeAcknowledgedAt: fees.venmoZelleFeeEnabled && venmoAck
        ? (fees.venmoZelleFeeAcknowledgedAt ?? now)
        : null,
    });

    startTransition(async () => {
      const result = await saveCommercialBookingPrefsAction({
        ...initialPrefs,
        paymentFees: nextFees,
      });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setFees(result.prefs.paymentFees);
      setCardPercentText(formatFeePercentInput(result.prefs.paymentFees.cardFeePercent));
      setVenmoPercentText(formatFeePercentInput(result.prefs.paymentFees.venmoZelleFeePercent));
      setCardAck(Boolean(result.prefs.paymentFees.cardFeeAcknowledgedAt));
      setVenmoAck(Boolean(result.prefs.paymentFees.venmoZelleFeeAcknowledgedAt));
      toast.success("Payment fees saved.");
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-medium text-heading">Payment fees</h2>
        <div className="mt-2 space-y-3 text-sm text-muted-foreground whitespace-pre-line">
          {PAYMENT_FEES_RESPONSIBILITY_COPY}
        </div>
      </div>

      <FeeToggleBlock
        title="Card fee"
        enabled={fees.cardFeeEnabled}
        percentText={cardPercentText}
        acknowledged={cardAck}
        onEnabledChange={(enabled) => setFees((f) => ({ ...f, cardFeeEnabled: enabled }))}
        onPercentChange={setCardPercentText}
        onAckChange={setCardAck}
      />

      <div className="space-y-2 text-sm text-muted-foreground">
        <p>
          After the client enters a card, a credit card shows the installment, the fee, and the new
          total before they submit. They can change method. Debit, prepaid, and bank transfer pay the
          installment only. The payment-plan amount stays the contracted installment. The receipt
          lists the fee separately. A full refund returns the whole fee. A partial refund returns a
          matching share of it.
        </p>
      </div>

      <FeeToggleBlock
        title="Venmo / Zelle fee"
        enabled={fees.venmoZelleFeeEnabled}
        percentText={venmoPercentText}
        acknowledged={venmoAck}
        onEnabledChange={(enabled) => setFees((f) => ({ ...f, venmoZelleFeeEnabled: enabled }))}
        onPercentChange={setVenmoPercentText}
        onAckChange={setVenmoAck}
      />

      <div className="space-y-2 text-sm text-muted-foreground">
        <p>
          Payment instructions tell the couple about the fee before they pay. When the venue records
          the payment, the screen shows the installment, the fee, and the total received. The
          installment is marked paid. The fee is stored separately. A full refund returns the whole
          fee. A partial refund returns a matching share of it. Cash and check do not get this fee.
        </p>
      </div>

      <label className="flex items-start gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          className="mt-1"
          checked={fees.feeTaxable}
          onChange={(e) => setFees((f) => ({ ...f, feeTaxable: e.target.checked }))}
        />
        <span>
          Mark payment-method fees as taxable. Leave unchecked to keep fees out of rental tax
          (default).
        </span>
      </label>

      <Button type="button" onClick={save} disabled={pending}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Save payment fees
      </Button>
    </div>
  );
}
