/**
 * The online payment methods a venue turned on in its Stripe settings.
 * Every client payment path offers only these.
 */
export type OnlinePaymentMethod = "card" | "us_bank_account";

export function onlinePaymentMethods(accepted: readonly string[] | null | undefined): OnlinePaymentMethod[] {
  const methods = (["card", "us_bank_account"] as const).filter((method) => accepted?.includes(method));
  return methods.length > 0 ? methods : ["card"];
}

/**
 * Methods for Stripe's checkout page, or null when that page can't be used.
 * With a card fee on, cards are paid on our own page, so only bank transfer is left here.
 */
export function hostedCheckoutMethods(
  accepted: readonly string[] | null | undefined,
  cardFeeOn: boolean,
  choice: string | null,
): OnlinePaymentMethod[] | null {
  const methods = onlinePaymentMethods(accepted);
  if (choice === "bank_transfer") {
    return methods.includes("us_bank_account") ? ["us_bank_account"] : null;
  }
  if (cardFeeOn && methods.includes("card")) return null;
  return methods;
}

/** The method a client actually paid with, when checkout offered more than one. */
export async function paidOnlineMethod(
  offered: readonly string[] | null | undefined,
  usedMethodType: () => Promise<string | null>,
): Promise<OnlinePaymentMethod> {
  const types = offered ?? [];
  if (types.includes("card") && types.includes("us_bank_account")) {
    const used = await usedMethodType().catch(() => null);
    return used === "us_bank_account" ? "us_bank_account" : "card";
  }
  return types[0] === "us_bank_account" ? "us_bank_account" : "card";
}
