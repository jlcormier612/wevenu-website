"use client";

import * as React from "react";

export type PortalBankVerification = { verifyUrl: string | null; arrivalDate: string | null };

function formatArrival(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

/** Replaces Pay while a typed-in bank account still needs its test deposits confirmed. */
export function BankVerificationNotice({
  token,
  itemId,
  label,
  amountLabel,
  verification,
  onChanged,
}: {
  token: string;
  itemId: string;
  label: string;
  amountLabel: string;
  verification: PortalBankVerification;
  onChanged: () => void | Promise<void>;
}) {
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function cancelPayment() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/portal/checkout/cancel-verification", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, itemId }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) setError(json.error ?? "Could not cancel this bank payment.");
      else await onChanged();
    } catch {
      setError("Could not cancel this bank payment.");
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <div
      className="space-y-3 rounded-2xl border border-border bg-white p-6 shadow-sm"
      data-testid="bank-verification-notice"
    >
      <p className="text-sm font-semibold text-heading">Verify your bank account</p>
      <p className="text-sm text-muted-foreground">
        {`Your ${amountLabel} bank payment for ${label} hasn't started yet. `}
        A small test deposit is on its way to your bank account{verification.arrivalDate ? `, expected by ${formatArrival(verification.arrivalDate)}` : ""}.
        When it arrives, finish verifying your account and the payment will go through.
      </p>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {verification.verifyUrl ? (
        <a
          href={verification.verifyUrl}
          className="flex min-h-10 w-full items-center justify-center rounded-lg px-4 py-2 text-center text-sm font-medium text-white"
          style={{ background: "var(--venue-primary, #5D6F5D)" }}
        >
          Finish verifying your bank account
        </a>
      ) : null}
      {confirming ? (
        <div className="space-y-2">
          <p className="text-sm text-foreground">Cancel this bank payment? Nothing has been taken from your account.</p>
          <div className="flex gap-4 text-sm">
            <button type="button" className="underline" disabled={busy} onClick={() => void cancelPayment()}>
              {busy ? "Canceling…" : "Yes, cancel it"}
            </button>
            <button type="button" className="underline" disabled={busy} onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="text-sm text-muted-foreground underline" onClick={() => setConfirming(true)}>
          Cancel and pay another way
        </button>
      )}
    </div>
  );
}
