"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { saveCommercialBookingPrefsAction } from "@/app/(app)/settings/commercial-booking-actions";
import { Button } from "@/components/ui/button";
import type { VenueCommercialBookingPrefs } from "@/lib/booking-journey/venue-prefs";
import { DEFAULT_AUTOPAY_PREFS } from "@/lib/payments/autopay";

export function AutopaySection({
  initialPrefs,
}: {
  initialPrefs: VenueCommercialBookingPrefs;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = React.useState(
    Boolean((initialPrefs.autopay ?? DEFAULT_AUTOPAY_PREFS).enabled),
  );
  const [pending, startTransition] = React.useTransition();

  function save() {
    startTransition(async () => {
      const result = await saveCommercialBookingPrefsAction({
        ...initialPrefs,
        autopay: { enabled },
      });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setEnabled(Boolean(result.prefs.autopay?.enabled));
      toast.success("Autopay saved.");
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>
          Optional autopay starts off. Clients can choose it while they pay. Required autopay is not offered.
        </p>
        <p>
          If a client opts in, the card or bank account is saved on your Stripe account. On the due date, in your venue timezone, only that installment&apos;s remaining amount is charged. A credit card includes the card fee the client accepted when they enrolled, if your card fee is on. A debit card or bank account is charged the installment only.
        </p>
        <p>
          You and the client can each turn autopay off. A failed charge does not retry. That installment returns to manual payment, and you and the client are both told.
        </p>
      </div>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          className="mt-1"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        <span>Offer optional autopay</span>
      </label>
      <Button type="button" onClick={save} disabled={pending}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Save autopay
      </Button>
    </div>
  );
}
