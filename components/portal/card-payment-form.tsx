"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import type { CardPaymentQuote } from "@/lib/stripe/card-payment";

type StripeError = { message?: string };
type PaymentElement = {
  mount: (node: HTMLElement) => void;
  destroy: () => void;
  on: (event: "ready" | "loaderror", handler: () => void) => void;
};
type Elements = {
  create: (type: "payment", options: Record<string, unknown>) => PaymentElement;
  submit: () => Promise<{ error?: StripeError }>;
};
type StripeJs = {
  elements: (options: Record<string, unknown>) => Elements;
  createConfirmationToken: (options: {
    elements: Elements;
    params: { return_url: string };
  }) => Promise<{ error?: StripeError; confirmationToken?: { id: string } }>;
  handleNextAction: (options: { clientSecret: string }) => Promise<{
    error?: StripeError;
    paymentIntent?: { status: string };
  }>;
};
type StripeFactory = (key: string, options: { stripeAccount: string }) => StripeJs;

let stripeJs: Promise<StripeFactory> | null = null;

function loadStripeJs(): Promise<StripeFactory> {
  const loaded = (window as unknown as { Stripe?: StripeFactory }).Stripe;
  if (loaded) return Promise.resolve(loaded);
  stripeJs ??= new Promise<StripeFactory>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://js.stripe.com/dahlia/stripe.js";
    script.async = true;
    script.onload = () => {
      const factory = (window as unknown as { Stripe?: StripeFactory }).Stripe;
      if (factory) resolve(factory);
      else reject(new Error("Stripe.js did not load."));
    };
    script.onerror = () => reject(new Error("Stripe.js did not load."));
    document.head.appendChild(script);
  }).catch((err) => {
    stripeJs = null;
    throw err;
  });
  return stripeJs;
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/portal/card-payment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "Something went wrong. Please try again.");
  return data;
}

function money(amount: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount);
}

const BRANDS: Record<string, string> = {
  visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover",
  diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay",
};

function cardName(quote: CardPaymentQuote): string {
  const brand = BRANDS[quote.brand ?? ""] ?? "Card";
  const kind = quote.funding === "unknown" ? "" : ` ${quote.funding}`;
  return `${brand}${kind}${quote.last4 ? ` ending in ${quote.last4}` : ""}`;
}

function successUrl(token: string, itemId: string): string {
  return `${window.location.origin}/p/${encodeURIComponent(token)}?item=${encodeURIComponent(itemId)}&payment=success#payments`;
}

/** Enter a card, review the total for that card, then pay. */
export function CardPaymentForm({
  token,
  itemId,
  enrollAutopay,
  brand,
  onCancel,
  onPaid,
  onVerifying,
}: {
  token: string;
  itemId: string;
  enrollAutopay: boolean;
  brand: string;
  onCancel: () => void;
  onPaid?: () => void;
  /** True while the bank's own verification window is open. */
  onVerifying?: (open: boolean) => void;
}) {
  const mountRef = React.useRef<HTMLDivElement>(null);
  const stripeRef = React.useRef<{ stripe: StripeJs; elements: Elements } | null>(null);
  // The autopay choice made before opening the form.
  const [saveForAutopay] = React.useState(enrollAutopay);
  const [ready, setReady] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [review, setReview] = React.useState<{ id: string; quote: CardPaymentQuote } | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    let element: PaymentElement | null = null;
    (async () => {
      try {
        const start = await call<{
          publishableKey: string; stripeAccount: string; amountCents: number; saveForAutopay: boolean;
        }>({ action: "start", token, itemId, enrollAutopay: saveForAutopay });
        const Stripe = await loadStripeJs();
        if (cancelled || !mountRef.current) return;
        const stripe = Stripe(start.publishableKey, { stripeAccount: start.stripeAccount });
        const elements = stripe.elements({
          mode: "payment",
          amount: start.amountCents,
          currency: "usd",
          paymentMethodTypes: ["card"],
          ...(start.saveForAutopay ? { setupFutureUsage: "off_session" } : {}),
        });
        element = elements.create("payment", {
          layout: "tabs",
          // A wallet window would show a total before the card type is known.
          wallets: { applePay: "never", googlePay: "never", link: "never" },
        });
        element.on("ready", () => { if (!cancelled) setReady(true); });
        element.on("loaderror", () => { if (!cancelled) setError("The card form couldn't load. Please try again."); });
        element.mount(mountRef.current);
        stripeRef.current = { stripe, elements };
      } catch (err) {
        if (!cancelled) setError(err instanceof Error && err.message !== "Stripe.js did not load."
          ? err.message
          : "The card form couldn't load. Please try again.");
      }
    })();
    return () => {
      cancelled = true;
      stripeRef.current = null;
      element?.destroy();
    };
  }, [token, itemId, saveForAutopay]);

  async function checkCard() {
    const current = stripeRef.current;
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      const submitted = await current.elements.submit();
      if (submitted.error) throw new Error(submitted.error.message ?? "Check your card details.");
      const created = await current.stripe.createConfirmationToken({
        elements: current.elements,
        params: { return_url: successUrl(token, itemId) },
      });
      if (created.error || !created.confirmationToken) {
        throw new Error(created.error?.message ?? "Check your card details.");
      }
      const { quote } = await call<{ quote: CardPaymentQuote }>({
        action: "quote", token, itemId, confirmationTokenId: created.confirmationToken.id,
      });
      setReview({ id: created.confirmationToken.id, quote });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Check your card details.");
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    const current = stripeRef.current;
    if (!current || !review) return;
    setBusy(true);
    setError(null);
    try {
      const result = await call<{ status: string; clientSecret?: string }>({
        action: "pay", token, itemId, enrollAutopay: saveForAutopay,
        confirmationTokenId: review.id, expectedTotal: review.quote.total,
      });
      if (result.status === "requires_action" && result.clientSecret) {
        onVerifying?.(true);
        const next = await current.stripe.handleNextAction({ clientSecret: result.clientSecret });
        onVerifying?.(false);
        const status = next.paymentIntent?.status;
        if (next.error || (status !== "succeeded" && status !== "processing")) {
          throw new Error(next.error?.message ?? "Your bank didn't approve this payment.");
        }
      }
      onPaid?.();
      window.location.href = successUrl(token, itemId);
    } catch (err) {
      onVerifying?.(false);
      setReview(null);
      setError(err instanceof Error ? err.message : "This payment didn't go through. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 text-left" data-testid="card-payment-form">
      <div className={review ? "hidden" : "space-y-3"}>
        {!ready && !error ? <p className="text-sm text-muted-foreground">Loading card form…</p> : null}
        <div ref={mountRef} />
        {ready ? (
          <Button
            type="button"
            className="w-full"
            style={{ backgroundColor: brand }}
            disabled={busy}
            onClick={() => void checkCard()}
          >
            {busy ? "Checking card…" : "Review payment"}
          </Button>
        ) : null}
      </div>

      {review ? (
        <div className="space-y-3">
          <p className="text-sm font-medium text-heading">{cardName(review.quote)}</p>
          <dl className="space-y-1 rounded-xl border border-border bg-muted/30 p-4 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Installment</dt>
              <dd>{money(review.quote.installment)}</dd>
            </div>
            {review.quote.feeAmount > 0 ? (
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Card fee ({review.quote.feePercent}%)</dt>
                <dd>{money(review.quote.feeAmount)}</dd>
              </div>
            ) : null}
            {review.quote.feeTaxAmount > 0 ? (
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Tax on card fee</dt>
                <dd>{money(review.quote.feeTaxAmount)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4 border-t border-border pt-2 font-semibold text-heading">
              <dt>Total</dt>
              <dd>{money(review.quote.total)}</dd>
            </div>
          </dl>
          {review.quote.feeAmount <= 0 ? (
            <p className="text-sm text-muted-foreground">No card fee applies to this card.</p>
          ) : null}
          {saveForAutopay ? (
            <p className="text-sm text-muted-foreground">This card will be saved for autopay.</p>
          ) : null}
          <Button
            type="button"
            className="w-full"
            style={{ backgroundColor: brand }}
            disabled={busy}
            onClick={() => void pay()}
            data-testid="card-payment-submit"
          >
            {busy ? "Paying…" : `Pay ${money(review.quote.total)}`}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={busy}
            onClick={() => { setReview(null); setError(null); }}
          >
            Use a different card
          </Button>
        </div>
      ) : null}

      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <button
        type="button"
        className="text-sm text-muted-foreground underline disabled:opacity-50"
        disabled={busy}
        onClick={onCancel}
      >
        Cancel
      </button>
    </div>
  );
}
