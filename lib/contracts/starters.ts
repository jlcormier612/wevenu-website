/**
 * Hello to Cheers — Wedding Venue Agreement starter (CTR-01).
 *
 * LEGAL SAFETY: Do not invent cancellation, liability, insurance, alcohol,
 * force majeure, dispute, governing-law, or other legally consequential
 * policy language. Venue-owned sections use explicit placeholders.
 *
 * Masters are code fixtures. Venue Library copies are independent rows.
 *
 * Smart Fields in this body must be a subset of MERGE_FIELDS (approved catalog).
 * Booking-backed fields (spaces, ceremony/reception space, package, totals,
 * payment) stay as tokens. Venue Access / Event Hours and policy sections use
 * venue-owned placeholders — no reliable SoT for those.
 */

import { extractTokens } from "@/lib/shared-merge/tokens";

export const CONTRACT_STARTER_MASTER_KEY = "CTR-01" as const;
export type ContractStarterMasterKey = typeof CONTRACT_STARTER_MASTER_KEY;

/** Distinctive phrase used to detect untouched venue-policy placeholders. */
export const VENUE_POLICY_PLACEHOLDER_MARKER = "Add your venue's approved";

export const WEDDING_VENUE_AGREEMENT_NAME = "Wedding Venue Agreement";
export const WEDDING_VENUE_AGREEMENT_DESCRIPTION =
  "A professionally structured starting point for your venue agreement. Add your venue's approved policies and terms, then customize it to make it your own.";

/**
 * Starter body. Tokens use only the approved customer-facing Smart Field catalog.
 * Policy sections deliberately use the same "Add your venue's approved … here."
 * pattern so send-time safety can warn on untouched placeholders.
 */
export const WEDDING_VENUE_AGREEMENT_CONTENT = `Wedding Venue Agreement

This Agreement is between {{venue_name}} and {{client_name}} for the celebration described below.

The purpose of this Agreement is to document the services, spaces, event details, payment arrangements, and responsibilities agreed upon by the parties.

────────────────────────────────
CLIENT & EVENT DETAILS
────────────────────────────────
Venue
{{venue_name}}
{{venue_address}}
{{venue_phone}}
{{venue_email}}

Client
{{client_name}}
{{client_email}}
{{client_phone}}

Event
{{event_name}}
Event Date: {{event_date}}
Event Type: {{event_type}}
Guest Count: {{guest_count}}

────────────────────────────────
EVENT SCHEDULE
────────────────────────────────
Event Date
{{event_date}}

Rehearsal Date
{{rehearsal_date}}

Venue Access / Event Hours
Add your venue's approved access hours and event-day timing language here.

Venue
{{venue_name}}

Ceremony
{{ceremony_space}}

Reception
{{reception_space}}

Additional Event Spaces
{{additional_event_spaces}}

────────────────────────────────
SERVICES & PACKAGE
────────────────────────────────
{{package_section}}

Total contracted amount
{{contract_total}}

────────────────────────────────
INCLUDED ITEMS & SERVICES
────────────────────────────────
Included
{{included_items_summary}}

Additional / Optional
{{additional_items_summary}}

────────────────────────────────
PAYMENT
────────────────────────────────
{{payment_schedule_summary}}

Total contracted amount
{{contract_total}}

Balance remaining
{{balance_remaining}}

────────────────────────────────
VENUE POLICIES
────────────────────────────────
Cancellation & Rescheduling
Venue policy
Add your venue's approved cancellation and rescheduling policy here.

Payment & Late Payment
Venue policy
Add your venue's approved payment and late-payment terms here.

Guest Count & Final Details
Venue policy
Add your venue's approved guest-count and final-details requirements here.

Event Changes
Venue policy
Add your venue's approved policy for changes to event details, services, spaces, or package selections here.

────────────────────────────────
CLIENT RESPONSIBILITIES
────────────────────────────────
Add your venue's approved client responsibilities and requirements here.

────────────────────────────────
VENUE RESPONSIBILITIES
────────────────────────────────
Add your venue's approved description of venue responsibilities and included services here.

────────────────────────────────
VENDORS & OUTSIDE SERVICES
────────────────────────────────
Add your venue's approved vendor and outside-service policy here.

────────────────────────────────
FOOD & BEVERAGE
────────────────────────────────
Add your venue's approved food and beverage requirements, catering policy, and related terms here.

────────────────────────────────
ALCOHOL
────────────────────────────────
Add your venue's approved alcohol policy and requirements here.

────────────────────────────────
DECOR, SETUP & PROPERTY
────────────────────────────────
Add your venue's approved decor, setup, cleanup, property-care, and damage terms here.

────────────────────────────────
INSURANCE
────────────────────────────────
Add your venue's approved insurance requirements here.

────────────────────────────────
EVENT-DAY REQUIREMENTS
────────────────────────────────
Add your venue's approved event-day requirements and procedures here.

────────────────────────────────
CANCELLATION & TERMINATION
────────────────────────────────
Add your venue's approved cancellation and termination language here.

────────────────────────────────
FORCE MAJEURE / UNFORESEEN CIRCUMSTANCES
────────────────────────────────
Add your venue's approved force majeure or unforeseen-circumstances language here.

────────────────────────────────
DISPUTE RESOLUTION
────────────────────────────────
Add your venue's approved dispute-resolution language here.

────────────────────────────────
GOVERNING LAW
────────────────────────────────
Add your venue's approved governing-law language here.

────────────────────────────────
ADDITIONAL TERMS
────────────────────────────────
Add any additional venue-approved terms that apply to this agreement here.

────────────────────────────────
ACKNOWLEDGMENT
────────────────────────────────
By signing this Agreement, the parties acknowledge that they have reviewed the information and terms presented in this Agreement and intend to enter into the agreement represented by this document.

────────────────────────────────
SIGNATURES
────────────────────────────────
Client
{{client_name}}

Signature: ________________________________
Date: ____________________________________

Venue
{{venue_name}}

Authorized Representative: ________________
Signature: ________________________________
Date: {{today_date}}
`;

export type ContractStarterMaster = {
  key: ContractStarterMasterKey;
  name: string;
  description: string;
  content: string;
  isDefault: boolean;
};

export const CONTRACT_STARTER_MASTERS: readonly ContractStarterMaster[] = [
  {
    key: CONTRACT_STARTER_MASTER_KEY,
    name: WEDDING_VENUE_AGREEMENT_NAME,
    description: WEDDING_VENUE_AGREEMENT_DESCRIPTION,
    content: WEDDING_VENUE_AGREEMENT_CONTENT,
    isDefault: true,
  },
];

export function getContractStarterMaster(key: string): ContractStarterMaster | undefined {
  return CONTRACT_STARTER_MASTERS.find((m) => m.key === key);
}

/** Detect untouched venue-policy placeholders, including stored unfinished policy sentences. */
export function findUntouchedPolicyPlaceholders(content: string): string[] {
  const starter = content.match(
    new RegExp(`${VENUE_POLICY_PLACEHOLDER_MARKER}[^.\\n]*\\.`, "gi"),
  ) ?? [];
  const unfinished = content.match(
    /[^\n]*no approved policy has been entered[^\n]*/gi,
  ) ?? [];
  return [...new Set([...starter, ...unfinished].map((m) => m.trim()).filter(Boolean))];
}

export const STARTER_POLICY_PLACEHOLDERS_CODE = "STARTER_POLICY_PLACEHOLDERS" as const;

export const STARTER_POLICY_PLACEHOLDERS_MESSAGE =
  "This agreement still contains starter policy placeholders. Replace them with your venue's approved language before sending to a client.";

/** Couple-facing hold when a sent agreement still contains unfinished venue policy language. */
export const CONTRACT_NOT_READY_FOR_CLIENT =
  "Your venue is still finishing this agreement. It is not ready to review or sign.";

export type CustomerSafeContractContentOptions = {
  /** Venue-acknowledged send: placeholders remain a warning, not a hard block. */
  allowPlaceholders?: boolean;
};

export type CustomerSafeContractContentResult =
  | { ok: true }
  | {
      ok: false;
      message: string;
      unresolvedTokens: string[];
      placeholders: string[];
      code?: typeof STARTER_POLICY_PLACEHOLDERS_CODE;
    };

export function assertCustomerSafeContractContent(
  content: string,
  options?: CustomerSafeContractContentOptions,
): CustomerSafeContractContentResult {
  const unresolvedTokens = extractTokens(content);
  const placeholders = findUntouchedPolicyPlaceholders(content);
  const allowPlaceholders = options?.allowPlaceholders === true;

  if (unresolvedTokens.length === 0 && (placeholders.length === 0 || allowPlaceholders)) {
    return { ok: true };
  }

  const parts: string[] = [];
  if (unresolvedTokens.length > 0) {
    parts.push(`Unresolved details still need values: ${unresolvedTokens.map((t) => `{{${t}}}`).join(", ")}.`);
  }
  if (placeholders.length > 0 && !allowPlaceholders) {
    parts.push(STARTER_POLICY_PLACEHOLDERS_MESSAGE);
  }
  return {
    ok: false,
    message: parts.join(" "),
    unresolvedTokens,
    placeholders,
    ...(unresolvedTokens.length === 0 ? { code: STARTER_POLICY_PLACEHOLDERS_CODE } : {}),
  };
}
