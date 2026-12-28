import type { CommercialSelection, CommercialSelectionItem } from "@/lib/commercial-selections/types";

/** Round money to cents (half-up). */
export function roundMoney(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

/**
 * Default deposit: venue override if provided, else 25% of total, rounded to cents.
 * Clamped to [0, total].
 * When collectInitialPayment / initialPaymentRequired is false, returns 0.
 */
export function suggestDepositAmount(
  totalAmount: number,
  venueDefaultDeposit?: number | null,
  opts?: { initialPaymentRequired?: boolean; collectInitialPayment?: boolean },
): number {
  const collect =
    opts?.collectInitialPayment
    ?? opts?.initialPaymentRequired
    ?? true;
  if (collect === false) return 0;
  if (!(totalAmount >= 0) || Number.isNaN(totalAmount)) return 0;
  if (venueDefaultDeposit != null && venueDefaultDeposit >= 0 && !Number.isNaN(venueDefaultDeposit)) {
    return roundMoney(Math.min(venueDefaultDeposit, totalAmount));
  }
  return roundMoney(totalAmount * 0.25);
}

export function remainingAmount(totalAmount: number, depositAmount: number): number {
  return roundMoney(Math.max(0, totalAmount - depositAmount));
}

/** Contract package amounts: thousands separators, always with cents ($34,500.00). */
export function contractMoney(amount: number): string {
  return `$${Number(amount).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export type PackageSectionFinancialOpts = {
  depositAmount?: number;
  packageAmount?: number;
  discountAmount?: number;
  discountType?: "fixed" | "percent" | null;
  discountValue?: number | null;
  taxApplied?: boolean;
  taxRatePercent?: number | null;
  taxAmount?: number;
  /** Final agreed total; defaults to totalAmount argument for backcompat. */
  finalTotal?: number;
  /**
   * When false, the initial payment is a booking retainer that must not reduce
   * the rental / agreed total (Oehme Oasis). Default true = deposit allocation.
   */
  initialPaymentAppliesToBalance?: boolean;
  /** Optional venue-written retainer language (shown when appliesToBalance is false). */
  initialPaymentCopy?: string | null;
};

/**
 * Contract merge package section — package price, optional discount/tax, final total,
 * and either a deposit allocation (toward rental) or a non-crediting booking retainer.
 */
export function formatPackageSection(
  name: string,
  totalAmount: number,
  items: CommercialSelectionItem[],
  opts?: PackageSectionFinancialOpts,
): string {
  const packageAmount = roundMoney(opts?.packageAmount ?? totalAmount);
  const discountAmount = roundMoney(opts?.discountAmount ?? 0);
  const taxAmount = roundMoney(opts?.taxAmount ?? 0);
  const taxApplied = Boolean(opts?.taxApplied && (opts.taxRatePercent != null || taxAmount > 0));
  const finalTotal = roundMoney(opts?.finalTotal ?? totalAmount);
  const lines = [`Selected package / services:`, `• ${name}`];
  if (items.length > 0) {
    lines.push("");
    lines.push("Included:");
    for (const item of items) {
      const qty = item.quantity ? ` × ${item.quantity}` : "";
      const unit = item.unit ? ` ${item.unit}` : "";
      const price =
        item.lineTotal != null
          ? ` — ${contractMoney(item.lineTotal)}`
          : item.unitPrice != null
            ? ` — ${contractMoney(item.unitPrice)}`
            : "";
      lines.push(`• ${item.description}${qty}${unit}${price}`);
    }
  }
  lines.push("");
  lines.push(`Package price: ${contractMoney(packageAmount)}`);
  if (discountAmount > 0) {
    const discLabel =
      opts?.discountType === "percent" && opts.discountValue != null
        ? `Discount (${opts.discountValue}%): −${contractMoney(discountAmount)}`
        : `Discount: −${contractMoney(discountAmount)}`;
    lines.push(discLabel);
  }
  if (taxApplied && opts?.taxRatePercent != null) {
    lines.push(`Tax (${opts.taxRatePercent}%): ${contractMoney(taxAmount)}`);
  } else if (taxAmount > 0) {
    lines.push(`Tax: ${contractMoney(taxAmount)}`);
  }
  lines.push(`Agreed total: ${contractMoney(finalTotal)}`);
  const deposit = opts?.depositAmount ?? 0;
  if (deposit > 0) {
    const appliesToBalance = opts?.initialPaymentAppliesToBalance !== false;
    if (appliesToBalance) {
      lines.push(`Deposit (payment allocation): ${contractMoney(deposit)}`);
      lines.push(`Remaining after deposit: ${contractMoney(remainingAmount(finalTotal, deposit))}`);
    } else {
      // Booking retainer — owed separately; must never invent "remaining after deposit".
      lines.push(
        `Booking retainer: ${contractMoney(deposit)} (does not apply toward venue rental)`,
      );
      const copy = opts?.initialPaymentCopy?.trim();
      if (copy) lines.push(copy);
    }
  }
  return lines.join("\n");
}

/** Build formatPackageSection opts from a CommercialSelection (+ optional venue prefs). */
export function packageSectionOptsFromSelection(
  selection: Pick<
    CommercialSelection,
    | "packageAmount"
    | "discountAmount"
    | "discountType"
    | "discountValue"
    | "taxApplied"
    | "taxRatePercent"
    | "taxAmount"
    | "totalAmount"
    | "depositAmount"
  >,
  prefs?: {
    initialPaymentAppliesToBalance?: boolean;
    initialPaymentCopy?: string | null;
  },
): PackageSectionFinancialOpts {
  return {
    packageAmount: selection.packageAmount,
    discountAmount: selection.discountAmount,
    discountType: selection.discountType,
    discountValue: selection.discountValue,
    taxApplied: selection.taxApplied,
    taxRatePercent: selection.taxRatePercent,
    taxAmount: selection.taxAmount,
    finalTotal: selection.totalAmount,
    depositAmount: selection.depositAmount,
    initialPaymentAppliesToBalance: prefs?.initialPaymentAppliesToBalance,
    initialPaymentCopy: prefs?.initialPaymentCopy,
  };
}

export const SELECTION_STATUS_LABEL: Record<string, string> = {
  draft: "Not sent",
  offered: "Share link created",
  accepted: "Accepted",
  superseded: "Replaced",
};
