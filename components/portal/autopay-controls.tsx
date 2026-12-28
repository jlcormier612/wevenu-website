"use client";

import * as React from "react";

export type PortalAutopayRow = {
  scheduleId: string;
  status: "active" | "needs_acceptance" | "disabled" | "failed";
  methodType: "card" | "us_bank_account";
};

export function AutopayControls({
  token,
  scheduleId,
  offered,
  enrollment,
  onChanged,
}: {
  token: string;
  scheduleId: string;
  offered: boolean;
  enrollment: PortalAutopayRow | null;
  onChanged?: () => void;
}) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  if (!offered) return null;

  const status = enrollment?.status ?? null;
  const enrolled = status === "active" || status === "needs_acceptance";

  async function act(action: "off" | "accept" | "replace") {
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/portal/autopay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, scheduleId, action }),
      });
      const json = (await res.json()) as { error?: string; checkoutUrl?: string };
      if (!res.ok) {
        setError(json.error ?? "Could not update autopay.");
        return;
      }
      if (json.checkoutUrl) {
        window.location.href = json.checkoutUrl;
        return;
      }
      onChanged?.();
    } catch {
      setError("Could not update autopay.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3 space-y-2">
      <p className="text-sm font-medium text-heading">Autopay</p>
      {!enrolled ? (
        <p className="text-xs text-muted-foreground">
          You can turn on autopay while you pay. Future installments are then charged on their due dates.
        </p>
      ) : status === "needs_acceptance" ? (
        <p className="text-xs text-muted-foreground">
          An installment amount changed. Autopay will wait until you accept the new amount.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Autopay is on. Upcoming installments will be charged on their due dates.
        </p>
      )}
      {status === "failed" ? (
        <p className="text-xs text-muted-foreground">
          The last automatic payment did not go through. Pay this installment yourself. You can turn autopay on again while you pay.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {status === "needs_acceptance" ? (
          <button
            type="button"
            className="text-xs font-medium underline"
            disabled={pending}
            onClick={() => void act("accept")}
          >
            Accept the new amounts
          </button>
        ) : null}
        {enrolled ? (
          <>
            <button
              type="button"
              className="text-xs font-medium underline"
              disabled={pending}
              onClick={() => void act("replace")}
            >
              Replace saved method
            </button>
            <button
              type="button"
              className="text-xs font-medium underline"
              disabled={pending}
              onClick={() => void act("off")}
            >
              Turn autopay off
            </button>
          </>
        ) : null}
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

export function AutopayReplaceReturn({
  token,
  onChanged,
  onError,
}: {
  token: string;
  onChanged?: () => void;
  onError?: (message: string) => void;
}) {
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("autopay_replace") !== "1") return;
    const sessionId = params.get("session_id");
    if (!sessionId) {
      onError?.("The saved method could not be updated. Your previous method is unchanged.");
      return;
    }
    let cancelled = false;
    fetch("/api/portal/autopay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, action: "complete_replace", sessionId }),
    })
      .then(async (res) => {
        const json = (await res.json()) as { error?: string };
        if (cancelled) return;
        params.delete("autopay_replace");
        params.delete("session_id");
        const next = params.toString();
        window.history.replaceState(
          null,
          "",
          window.location.pathname + (next ? `?${next}` : "") + (window.location.hash || "#payments"),
        );
        if (!res.ok) {
          onError?.(json.error ?? "The saved method could not be updated. Your previous method is unchanged.");
          return;
        }
        onChanged?.();
      })
      .catch(() => {
        if (!cancelled) {
          onError?.("The saved method could not be updated. Your previous method is unchanged.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, onChanged, onError]);
  return null;
}

export function AutopayOptIn({
  offered,
  checked,
  onChange,
}: {
  offered: boolean;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  if (!offered) return null;
  return (
    <label className="mt-2 flex items-start gap-2 text-left text-xs text-muted-foreground">
      <input
        type="checkbox"
        className="mt-0.5"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>Save this payment method and turn on autopay for later installments.</span>
    </label>
  );
}
