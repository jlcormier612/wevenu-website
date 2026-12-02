"use client";

import { useEffect, useState } from "react";

type CustomerPresentation = {
  pricingKind: string;
  isPromotional: boolean;
  planDisplayName: string;
  monthlyRecurringCents: number;
  listAmountCents: number;
  monthlySavingsCents: number;
  savingsStatement: string | null;
  specialPricingHeading: string | null;
  specialPricingExplanations: string[];
  discountConditions: string[];
  whiteGlove: {
    included: boolean;
    complimentary: boolean;
    amountCents: number;
    label: string;
    description: string;
  } | null;
  dueTodayCents: number;
  dueTodayBreakdown: Array<{ label: string; amountCents: number }>;
  subsequentMonthlyNote: string | null;
};

type Preview = {
  planDisplayName: string;
  listAmountCents: number;
  monthlyRecurringCents: number;
  monthlySavingsCents: number;
  whiteGloveAmountCents: number;
  whiteGloveLabel: string;
  initialPaymentCents: number;
  futureMonthlyCents: number;
  afterIntroLabel: string;
  durationLabel: string;
  tierUpgradeLabel: string;
  expiresAt: string | null;
  promoNote: string;
  lines: string[];
  customerPresentation?: CustomerPresentation | null;
};

type OfferView = {
  status: string;
  venueName: string;
  recipientName: string | null;
  recipientEmail: string | null;
  customerMessage: string | null;
  expiresAt: string | null;
  preview: Preview | null;
};

function usd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

export function CustomOfferClient({ token }: { token: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offer, setOffer] = useState<OfferView | null>(null);
  const [canAccept, setCanAccept] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/custom-offer/${encodeURIComponent(token)}`);
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error || "Offer not found.");
          setLoading(false);
          return;
        }
        setOffer(data.offer);
        setCanAccept(Boolean(data.canAccept));
        setBlocked(data.acceptBlocked?.message || null);
        if (
          data.offer?.status === "accepted" ||
          data.offer?.status === "checkout_pending" ||
          data.offer?.status === "paid"
        ) {
          setAccepted(true);
        }
        setLoading(false);
      } catch {
        if (!cancelled) {
          setError("Could not load this offer.");
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function acceptAndCheckout() {
    setBusy(true);
    setMessage(null);
    try {
      if (!accepted) {
        const acceptRes = await fetch(
          `/api/custom-offer/${encodeURIComponent(token)}/accept`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ accept: true }),
          },
        );
        const acceptData = await acceptRes.json();
        if (!acceptRes.ok) {
          setMessage(acceptData.error || "Could not accept offer.");
          setBusy(false);
          return;
        }
        setAccepted(true);
      }

      const checkoutRes = await fetch(
        `/api/custom-offer/${encodeURIComponent(token)}/checkout`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accept: true }),
        },
      );
      const checkoutData = await checkoutRes.json();
      if (!checkoutRes.ok || !checkoutData.url) {
        setMessage(checkoutData.error || "Could not start checkout.");
        setBusy(false);
        return;
      }
      window.location.href = checkoutData.url;
    } catch {
      setMessage("Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <p className="mt-8 text-sm text-[color:var(--color-muted,#5c5c5c)]">
        Loading offer…
      </p>
    );
  }
  if (error) {
    return (
      <div className="mt-8 rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-950">
        <p>{error}</p>
        <p className="mt-2">
          If you believe this is a mistake, contact Hello to Cheers and we will
          help.
        </p>
      </div>
    );
  }
  if (!offer?.preview) {
    return (
      <p className="mt-8 text-sm text-[color:var(--color-muted,#5c5c5c)]">
        This offer is unavailable.
      </p>
    );
  }

  const p = offer.preview;
  const cp = p.customerPresentation;
  const terminal =
    offer.status === "expired" ||
    offer.status === "revoked" ||
    offer.status === "superseded" ||
    offer.status === "paid";

  const planName = cp?.planDisplayName ?? p.planDisplayName;
  const monthly = cp?.monthlyRecurringCents ?? p.monthlyRecurringCents;
  const list = cp?.listAmountCents ?? p.listAmountCents;
  const isPromotional = cp?.isPromotional ?? p.monthlySavingsCents > 0;
  const savingsStatement =
    cp?.savingsStatement ??
    (p.monthlySavingsCents > 0
      ? `Save ${usd(p.monthlySavingsCents)} every month`
      : null);
  const expiresAt = offer.expiresAt ?? p.expiresAt;

  return (
    <div className="mt-8 space-y-8" data-testid="custom-offer-page">
      <header className="space-y-2">
        <h1 className="font-[family-name:var(--font-heading)] text-3xl tracking-tight text-[color:var(--color-forest,#1f3d2b)] sm:text-4xl">
          Your personalized offer
        </h1>
        <p className="text-sm text-[color:var(--color-muted,#5c5c5c)]">
          Prepared for {offer.venueName}
        </p>
      </header>

      <section
        className="rounded-xl border border-[color:rgba(31,61,43,0.15)] bg-[color:#faf8f4] p-6 shadow-sm"
        data-testid="offer-pricing-card"
      >
        <p className="text-xs uppercase tracking-[0.14em] text-[color:var(--color-muted,#5c5c5c)]">
          {planName}
        </p>
        <p className="mt-3 text-4xl font-medium text-[color:var(--color-forest,#1f3d2b)]">
          {usd(monthly)}
          <span className="text-base font-normal text-[color:var(--color-muted,#5c5c5c)]">
            /month
          </span>
        </p>
        {isPromotional && list > monthly ? (
          <p className="mt-2 text-sm text-[color:var(--color-muted,#5c5c5c)]">
            <span className="line-through">{usd(list)}/month</span>
            {savingsStatement ? (
              <span className="ml-2 text-[color:var(--color-forest,#1f3d2b)]">
                {savingsStatement}
              </span>
            ) : null}
          </p>
        ) : null}
      </section>

      {cp?.specialPricingHeading && cp.specialPricingExplanations.length > 0 ? (
        <section className="space-y-3" data-testid="special-pricing-section">
          <h2 className="font-[family-name:var(--font-heading)] text-xl text-[color:var(--color-forest,#1f3d2b)]">
            {cp.specialPricingHeading}
          </h2>
          <div className="space-y-2 text-sm leading-relaxed text-[color:var(--color-ink,#1a1a1a)]">
            {cp.specialPricingExplanations.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          {cp.discountConditions.length > 0 ? (
            <div className="space-y-1 text-xs leading-relaxed text-[color:var(--color-muted,#5c5c5c)]">
              {cp.discountConditions.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {cp?.whiteGlove ? (
        <section className="space-y-2" data-testid="white-glove-section">
          <h2 className="font-[family-name:var(--font-heading)] text-xl text-[color:var(--color-forest,#1f3d2b)]">
            White Glove onboarding
          </h2>
          <p className="text-sm leading-relaxed text-[color:var(--color-ink,#1a1a1a)]">
            {cp.whiteGlove.description}
          </p>
          <p className="text-sm font-medium text-[color:var(--color-forest,#1f3d2b)]">
            {cp.whiteGlove.complimentary
              ? "Complimentary"
              : `${usd(cp.whiteGlove.amountCents)} one-time`}
          </p>
        </section>
      ) : null}

      <section className="space-y-3" data-testid="due-today-section">
        <h2 className="font-[family-name:var(--font-heading)] text-xl text-[color:var(--color-forest,#1f3d2b)]">
          Due today
        </h2>
        <p className="text-3xl font-medium text-[color:var(--color-forest,#1f3d2b)]">
          {usd(cp?.dueTodayCents ?? p.initialPaymentCents)}
        </p>
        <p className="text-xs text-[color:var(--color-muted,#5c5c5c)]">
          Before applicable taxes.
        </p>
        {cp?.dueTodayBreakdown && cp.dueTodayBreakdown.length > 1 ? (
          <ul className="space-y-1 text-sm text-[color:var(--color-ink,#1a1a1a)]">
            {cp.dueTodayBreakdown.map((row) => (
              <li key={row.label} className="flex justify-between gap-4">
                <span>{row.label}</span>
                <span>{usd(row.amountCents)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {cp?.subsequentMonthlyNote ? (
          <p className="text-sm text-[color:var(--color-muted,#5c5c5c)]">
            {cp.subsequentMonthlyNote}
          </p>
        ) : null}
      </section>

      {offer.customerMessage ? (
        <section
          className="rounded-md border border-[color:rgba(31,61,43,0.12)] bg-white p-4"
          data-testid="personal-message-section"
        >
          <h2 className="text-xs uppercase tracking-wide text-[color:var(--color-muted,#5c5c5c)]">
            A note from Hello to Cheers
          </h2>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">
            {offer.customerMessage}
          </p>
        </section>
      ) : null}

      {expiresAt ? (
        <p className="text-sm text-[color:var(--color-muted,#5c5c5c)]">
          Offer acceptance expires: {new Date(expiresAt).toLocaleString()}
        </p>
      ) : null}

      {blocked || terminal ? (
        <div className="rounded-md border border-[color:rgba(31,61,43,0.15)] bg-white p-4 text-sm">
          <p>
            {blocked ||
              (offer.status === "paid"
                ? "This offer has already been completed. Thank you!"
                : "This offer is no longer available for acceptance.")}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              data-testid="accept-offer-terms"
            />
            <span>
              I accept these offer terms for {offer.venueName}, including the
              monthly subscription price, White Glove fee (if any), duration, and
              future billing terms described above.
            </span>
          </label>
          <button
            type="button"
            className="inline-flex w-full items-center justify-center rounded-md bg-[color:var(--color-forest,#1f3d2b)] px-5 py-3 text-sm font-medium text-white disabled:opacity-50 sm:w-auto"
            disabled={busy || !accepted || !canAccept}
            onClick={() => void acceptAndCheckout()}
            data-testid="accept-and-checkout"
          >
            {busy ? "Starting checkout…" : "Accept Offer & Continue to Checkout"}
          </button>
          <p className="text-xs text-[color:var(--color-muted,#5c5c5c)]">
            Nothing is charged until you complete secure checkout.
          </p>
          {message ? (
            <p className="text-sm text-red-700" role="alert">
              {message}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
