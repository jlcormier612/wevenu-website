"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { creditIssuedInvoiceOverpaymentAction } from "@/app/(app)/invoices/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency } from "@/lib/invoices/constants";

export function CreditOverpaymentDialog({
  invoiceId,
  open,
  unresolved,
  onOpenChange,
  onCredited,
}: {
  invoiceId: string;
  open: boolean;
  unresolved: number;
  onOpenChange: (open: boolean) => void;
  onCredited: () => void;
}) {
  const [description, setDescription] = React.useState("");
  const [amount, setAmount] = React.useState(String(unresolved));
  const [pending, start] = React.useTransition();

  if (!open) return null;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    start(async () => {
      const result = await creditIssuedInvoiceOverpaymentAction(invoiceId, {
        amount: Number(amount),
        description,
      });
      if (!result.ok) {
        toast.error(result.message ?? "Could not credit this overpayment.");
        return;
      }
      toast.success("Overpayment credited. No refund was issued.");
      start(() => {
        onOpenChange(false);
        onCredited();
      });
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-5">
        <div>
          <h2 className="text-base font-semibold text-heading">Credit overpayment</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Records {formatCurrency(unresolved)} as a client credit. This does not refund money and does not email the client.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="overpayment-credit-description">Description</Label>
          <Input id="overpayment-credit-description" value={description} onChange={(e) => setDescription(e.target.value)} required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="overpayment-credit-amount">Amount</Label>
          <Input id="overpayment-credit-amount" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" disabled={pending}>
            {pending ? <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />Saving…</> : "Credit overpayment"}
          </Button>
        </div>
      </form>
    </div>
  );
}
