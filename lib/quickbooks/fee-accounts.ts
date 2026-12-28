/**
 * The QuickBooks accounts and item that hold payment fees.
 *
 * Stripe payments post to a "Stripe" account rather than straight to the bank,
 * because Stripe keeps its charge first and pays out several payments at once.
 * Its balance is what Stripe is still holding, and each payout is a transfer
 * from it to the venue's bank account.
 *
 * These are always our own named accounts. Nothing here picks one of the
 * venue's existing accounts.
 */
import { createHash } from "node:crypto";

import { createAdminClient } from "@/integrations/supabase/admin";
import { quickBooksFetch } from "@/lib/quickbooks/client";
import * as repo from "@/lib/quickbooks/repository";

export const STRIPE_ACCOUNT_NAME = "Stripe (Hello to Cheers)";
export const STRIPE_CHARGES_ACCOUNT_NAME = "Stripe processing fees";
export const CLIENT_FEES_NAME = "Client payment fees";

type Failure = { ok: false; error: string; retryable: boolean; uncertain?: boolean };
export type EnsureRefResult = { ok: true; id: string } | Failure;

type RefKey = "stripeAccount" | "stripeCharges" | "clientFeesItem";
export type FeeAccountRefs = Partial<Record<RefKey, string>> & { company?: string };

function companyTag(realmId: string): string {
  return createHash("sha256").update(realmId).digest("hex").slice(0, 16);
}

/** Saved ids count only for the company they came from. */
export function refsForCompany(saved: FeeAccountRefs | null, realmId: string): FeeAccountRefs {
  const company = companyTag(realmId);
  return saved?.company === company ? saved : { company };
}

async function ensureRef(
  venueId: string,
  key: RefKey,
  create: () => Promise<EnsureRefResult>,
): Promise<EnsureRefResult> {
  const admin = createAdminClient();
  const connection = await repo.getConnectionWithTokens(admin, venueId);
  if (!connection) return { ok: false, error: "QuickBooks is not connected.", retryable: true };
  const refs = refsForCompany(connection.feeAccountRefs, connection.realmId);
  const saved = refs[key];
  if (saved) return { ok: true, id: saved };

  const result = await create();
  if (result.ok) await repo.setFeeAccountRefs(admin, venueId, { ...refs, [key]: result.id });
  return result;
}

async function findOrCreateAccount(
  venueId: string,
  account: { Name: string; AccountType: string; AccountSubType: string },
): Promise<EnsureRefResult> {
  const query = `select * from Account where Name = '${account.Name}'`;
  const found = await quickBooksFetch(venueId, `/query?query=${encodeURIComponent(query)}`);
  if (!found.ok) return { ok: false, error: found.error, retryable: found.retryable };
  const data = await found.response.json() as {
    QueryResponse?: { Account?: { Id: string; AccountType?: string }[] };
  };
  const existing = data.QueryResponse?.Account?.[0];
  if (existing) {
    if (existing.AccountType !== account.AccountType) {
      return {
        ok: false,
        error: `QuickBooks already has an account named "${account.Name}" of a different type. Rename it in QuickBooks, then retry.`,
        retryable: false,
      };
    }
    return { ok: true, id: existing.Id };
  }

  const created = await quickBooksFetch(venueId, "/account", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(account),
  });
  if (!created.ok) return { ok: false, error: created.error, retryable: created.retryable, uncertain: created.uncertain };
  const id = (await created.response.json() as { Account?: { Id: string } }).Account?.Id;
  return id ? { ok: true, id } : { ok: false, error: "QuickBooks did not return an Account id.", retryable: true };
}

export function ensureStripeAccount(venueId: string): Promise<EnsureRefResult> {
  return ensureRef(venueId, "stripeAccount", () => findOrCreateAccount(venueId, {
    Name: STRIPE_ACCOUNT_NAME, AccountType: "Bank", AccountSubType: "Checking",
  }));
}

export function ensureStripeChargesAccount(venueId: string): Promise<EnsureRefResult> {
  return ensureRef(venueId, "stripeCharges", () => findOrCreateAccount(venueId, {
    Name: STRIPE_CHARGES_ACCOUNT_NAME, AccountType: "Expense", AccountSubType: "BankCharges",
  }));
}

export function ensureClientFeesItem(venueId: string): Promise<EnsureRefResult> {
  return ensureRef(venueId, "clientFeesItem", async () => {
    const query = `select * from Item where Name = '${CLIENT_FEES_NAME}'`;
    const found = await quickBooksFetch(venueId, `/query?query=${encodeURIComponent(query)}`);
    if (!found.ok) return { ok: false, error: found.error, retryable: found.retryable };
    const data = await found.response.json() as { QueryResponse?: { Item?: { Id: string }[] } };
    const existing = data.QueryResponse?.Item?.[0]?.Id;
    if (existing) return { ok: true, id: existing };

    const income = await findOrCreateAccount(venueId, {
      Name: CLIENT_FEES_NAME, AccountType: "Income", AccountSubType: "ServiceFeeIncome",
    });
    if (!income.ok) return income;

    const created = await quickBooksFetch(venueId, "/item", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ Name: CLIENT_FEES_NAME, Type: "Service", IncomeAccountRef: { value: income.id } }),
    });
    if (!created.ok) return { ok: false, error: created.error, retryable: created.retryable, uncertain: created.uncertain };
    const id = (await created.response.json() as { Item?: { Id: string } }).Item?.Id;
    return id ? { ok: true, id } : { ok: false, error: "QuickBooks did not return an Item id.", retryable: true };
  });
}
