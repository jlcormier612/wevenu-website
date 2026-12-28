/**
 * Phase 2 — payment-method fees (card + Venmo/Zelle).
 * Both settings start off. Rate stays blank until the venue enters it.
 * Fees are never part of the contracted installment / invoice balance.
 */

function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export type PaymentMethodFeeKind = "card" | "venmo_zelle";

export type VenuePaymentFeesPrefs = {
  cardFeeEnabled: boolean;
  /** Percent 0–100; null until the venue enters a rate. */
  cardFeePercent: number | null;
  /** ISO timestamp when the venue confirmed the shared responsibility checkbox for card fee. */
  cardFeeAcknowledgedAt: string | null;
  venmoZelleFeeEnabled: boolean;
  venmoZelleFeePercent: number | null;
  venmoZelleFeeAcknowledgedAt: string | null;
  /**
   * When false (default), method fees stay out of rental tax.
   * When true, a collected method fee is taxed at the invoice tax rate.
   * Fee tax is collected with the fee and is not added to the invoice balance.
   */
  feeTaxable: boolean;
};

export const DEFAULT_PAYMENT_FEES_PREFS: VenuePaymentFeesPrefs = {
  cardFeeEnabled: false,
  cardFeePercent: null,
  cardFeeAcknowledgedAt: null,
  venmoZelleFeeEnabled: false,
  venmoZelleFeePercent: null,
  venmoZelleFeeAcknowledgedAt: null,
  feeTaxable: false,
};

/** Exact confirmation copy required before either fee can be turned on. */
export const PAYMENT_FEES_RESPONSIBILITY_COPY = [
  "You may add a fee when a client pays by credit card, or when you record a Venmo or Zelle payment. Debit cards, prepaid cards, bank transfers, cash, and checks are not charged this fee unless you set a separate rule for that method.",
  "This is your choice. Hello to Cheers provides the setting and applies the process you turn on. Hello to Cheers does not decide whether a fee is allowed, what rate you may charge, or how the fee must be disclosed. You are responsible for following the laws, card-network rules, and disclosure requirements that apply to your business and your clients.",
  "Before you turn this on, confirm that you have checked those rules, that your payment instructions tell clients about the fee before they pay, and that the rate you enter is one you are allowed to charge.",
].join("\n\n");

export const PAYMENT_FEES_ACK_LABEL =
  "I understand that this fee is my business decision, and that I am responsible for following the rules that apply to my venue.";

function asBool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function asIsoOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** null / invalid → null; 0–100 inclusive with at most two decimal places. */
export function normalizeFeePercent(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.endsWith(".")) return null;
    if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 0 || n > 100) return null;
    return Math.round(n * 100) / 100;
  }
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  const hundredths = Math.round(n * 100);
  if (Math.abs(n * 100 - hundredths) > 1e-6) return null;
  return hundredths / 100;
}

export function formatFeePercentInput(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "";
  return String(value);
}

export function normalizePaymentFeesPrefs(raw: unknown): VenuePaymentFeesPrefs {
  const src =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const cardFeePercent = normalizeFeePercent(src.cardFeePercent);
  const venmoZelleFeePercent = normalizeFeePercent(src.venmoZelleFeePercent);
  const cardAck = asIsoOrNull(src.cardFeeAcknowledgedAt);
  const venmoAck = asIsoOrNull(src.venmoZelleFeeAcknowledgedAt);

  let cardFeeEnabled = asBool(src.cardFeeEnabled, false);
  let venmoZelleFeeEnabled = asBool(src.venmoZelleFeeEnabled, false);

  // Cannot be on without a rate and a responsibility acknowledgment.
  if (cardFeeEnabled && (cardFeePercent == null || !cardAck)) cardFeeEnabled = false;
  if (venmoZelleFeeEnabled && (venmoZelleFeePercent == null || !venmoAck)) {
    venmoZelleFeeEnabled = false;
  }

  return {
    cardFeeEnabled,
    cardFeePercent,
    cardFeeAcknowledgedAt: cardAck,
    venmoZelleFeeEnabled,
    venmoZelleFeePercent,
    venmoZelleFeeAcknowledgedAt: venmoAck,
    feeTaxable: asBool(src.feeTaxable, false),
  };
}

/** Fee dollars for an installment face amount at the given percent. */
export function computeMethodFeeAmount(
  installmentAmount: number,
  percent: number | null | undefined,
): number {
  if (!(installmentAmount > 0) || percent == null || !(percent > 0)) return 0;
  return roundMoney((installmentAmount * percent) / 100);
}

export function cardFeeApplies(prefs: VenuePaymentFeesPrefs): boolean {
  return (
    prefs.cardFeeEnabled
    && prefs.cardFeePercent != null
    && prefs.cardFeePercent > 0
    && Boolean(prefs.cardFeeAcknowledgedAt)
  );
}

export function venmoZelleFeeApplies(prefs: VenuePaymentFeesPrefs): boolean {
  return (
    prefs.venmoZelleFeeEnabled
    && prefs.venmoZelleFeePercent != null
    && prefs.venmoZelleFeePercent > 0
    && Boolean(prefs.venmoZelleFeeAcknowledgedAt)
  );
}

/**
 * Portal / checkout: credit-card path may include fee; debit, prepaid, and
 * bank transfer never do under these settings.
 */
export function feeForOnlineCardChoice(
  prefs: VenuePaymentFeesPrefs,
  installmentAmount: number,
  choice: "credit_card" | "debit_or_prepaid" | "bank_transfer",
): { feeAmount: number; feeKind: PaymentMethodFeeKind | null; chargeTotal: number } {
  const installment = roundMoney(Math.max(0, installmentAmount));
  if (choice === "credit_card" && cardFeeApplies(prefs)) {
    const feeAmount = computeMethodFeeAmount(installment, prefs.cardFeePercent);
    return {
      feeAmount,
      feeKind: feeAmount > 0 ? "card" : null,
      chargeTotal: roundMoney(installment + feeAmount),
    };
  }
  return { feeAmount: 0, feeKind: null, chargeTotal: installment };
}

export type CardFunding = "credit" | "debit" | "prepaid" | "unknown";

export function cardFundingFrom(funding: string | null | undefined): CardFunding {
  return funding === "credit" || funding === "debit" || funding === "prepaid" ? funding : "unknown";
}

/** Only a card Stripe identifies as credit carries the card fee. */
export function feeForCardFunding(
  prefs: VenuePaymentFeesPrefs,
  installmentAmount: number,
  funding: string | null | undefined,
): { feeAmount: number; feeKind: PaymentMethodFeeKind | null; chargeTotal: number } {
  return feeForOnlineCardChoice(
    prefs,
    installmentAmount,
    cardFundingFrom(funding) === "credit" ? "credit_card" : "debit_or_prepaid",
  );
}

export function feeForOfflineMethod(
  prefs: VenuePaymentFeesPrefs,
  installmentAmount: number,
  method: string,
): { feeAmount: number; feeKind: PaymentMethodFeeKind | null; totalReceived: number } {
  const installment = roundMoney(Math.max(0, installmentAmount));
  if (method === "venmo" && venmoZelleFeeApplies(prefs)) {
    const feeAmount = computeMethodFeeAmount(installment, prefs.venmoZelleFeePercent);
    return {
      feeAmount,
      feeKind: feeAmount > 0 ? "venmo_zelle" : null,
      totalReceived: roundMoney(installment + feeAmount),
    };
  }
  return { feeAmount: 0, feeKind: null, totalReceived: installment };
}

export function methodFeeLabel(kind: PaymentMethodFeeKind | null | undefined): string {
  if (kind === "card") return "Card fee";
  if (kind === "venmo_zelle") return "Venmo / Zelle fee";
  return "Payment fee";
}

/** Tax on a method fee. Zero unless the venue marked fees taxable and the invoice has a percent tax rate. */
export function methodFeeTaxAmount(
  feeAmount: number,
  taxRatePercent: number | null | undefined,
  feeTaxable: boolean,
): number {
  const fee = roundMoney(Math.max(0, feeAmount));
  const rate = taxRatePercent == null ? 0 : Number(taxRatePercent);
  if (!feeTaxable || !(fee > 0) || !Number.isFinite(rate) || !(rate > 0)) return 0;
  return roundMoney((fee * rate) / 100);
}

/** Credit-card fee, its tax, and the total a client will be charged. Rounds the same way checkout does. */
export function creditCardChargePreview(
  installmentAmount: number,
  cardFeePercent: number | null | undefined,
  feeTaxRatePercent: number | null | undefined,
): { feeAmount: number; feeTaxAmount: number; total: number } {
  const installment = roundMoney(Math.max(0, installmentAmount));
  const feeAmount = computeMethodFeeAmount(installment, cardFeePercent);
  const feeTaxAmount = methodFeeTaxAmount(feeAmount, feeTaxRatePercent, feeTaxRatePercent != null);
  return { feeAmount, feeTaxAmount, total: roundMoney(installment + feeAmount + feeTaxAmount) };
}
