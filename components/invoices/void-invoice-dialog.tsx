"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { voidInvoiceWarning } from "@/lib/invoices/void-warning";

export function VoidInvoiceDialog({
  open,
  onOpenChange,
  onConfirm,
  pending,
  paid,
  balanceDue,
  processing,
  scheduleId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  pending: boolean;
  paid: number;
  balanceDue: number;
  processing: number;
  scheduleId: string | null;
}) {
  const { moneyPaid, lines } = voidInvoiceWarning({ paid, balanceDue, processing });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="void-invoice-dialog">
        <DialogHeader>
          <DialogTitle>Void this invoice?</DialogTitle>
          <DialogDescription className={moneyPaid ? "font-medium text-foreground" : undefined}>{lines[0]}</DialogDescription>
        </DialogHeader>
        {lines.slice(1).map((line) => (
          <p key={line} className="text-sm text-foreground">{line}</p>
        ))}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Keep invoice
          </Button>
          {moneyPaid && scheduleId && (
            <Button type="button" variant="outline" render={<Link href={`/payments/${scheduleId}`} />}>
              Go to refund
            </Button>
          )}
          <Button type="button" variant="destructive" onClick={onConfirm} disabled={pending} data-testid="confirm-void-invoice">
            {pending ? "Voiding…" : moneyPaid ? "Void without refunding" : "Void invoice"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
