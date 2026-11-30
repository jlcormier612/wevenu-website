/**
 * Couple partner lives on clients/leads as partner_* fields, not as a second
 * client row. Private Conversations selection needs a durable contact id so
 * staff can message Benjamin independently of Grace.
 *
 * Find-or-create a Partner contact when partner name/email is present.
 * Idempotent — safe to call from the relationship conversations GET.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

export type PartnerSource = {
  id: string;
  venueId: string;
  partnerFirstName: string | null;
  partnerLastName: string | null;
  partnerEmail: string | null;
};

export type ParticipantOptionRow = {
  participantType: "lead_or_client" | "contact";
  participantId: string;
  label: string;
};

type ContactRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  relationship: string | null;
};

function partnerLabel(p: PartnerSource): string {
  const name = [p.partnerFirstName, p.partnerLastName].filter(Boolean).join(" ");
  return name || p.partnerEmail?.trim() || "Partner";
}

function isPartnerRelationship(rel: string | null): boolean {
  const r = (rel ?? "").toLowerCase();
  return r.includes("partner") || r.includes("fiancé") || r.includes("fiance") || r.includes("spouse");
}

function namesMatch(row: ContactRow, first: string | null, last: string | null): boolean {
  if (!first) return false;
  const rowFirst = (row.first_name ?? "").trim().toLowerCase();
  const rowLast = (row.last_name ?? "").trim().toLowerCase();
  if (rowFirst !== first.toLowerCase()) return false;
  if (last && rowLast && rowLast !== last.toLowerCase()) return false;
  return true;
}

/**
 * Pure matcher used by ensure + tests.
 * - Prefer exact email match when partner email is known.
 * - Else reuse the partner-role contact matching partner first/last name.
 *   Contact email may have drifted (delivery tests, staff edits) — prefer
 *   reuse over inserting a second partner contact for the same person.
 * - Never reuse a differently named partner-role contact (wrong person).
 */
export function findExistingPartnerContact(
  rows: ContactRow[],
  source: Pick<PartnerSource, "partnerFirstName" | "partnerLastName" | "partnerEmail">,
): ContactRow | null {
  const email = source.partnerEmail?.trim() || null;
  const first = source.partnerFirstName?.trim() || null;
  const last = source.partnerLastName?.trim() || null;
  const emailLc = email?.toLowerCase() ?? null;

  if (emailLc) {
    const byEmail = rows.find((r) => r.email?.trim().toLowerCase() === emailLc) ?? null;
    if (byEmail) return byEmail;
  }

  if (!first) return null;

  return (
    rows.find(
      (r) => isPartnerRelationship(r.relationship) && namesMatch(r, first, last),
    )
    ?? null
  );
}

/**
 * Ensure the couple's partner is selectable as a contact participant.
 * Returns the contact option, or null when no partner identity exists.
 */
export async function ensurePartnerContactOption(
  client: AnyDb,
  source: PartnerSource,
): Promise<ParticipantOptionRow | null> {
  const email = source.partnerEmail?.trim() || null;
  const first = source.partnerFirstName?.trim() || null;
  const last = source.partnerLastName?.trim() || null;
  if (!email && !first) return null;

  const { data: existing } = await client
    .from("client_contacts")
    .select("id, first_name, last_name, email, relationship, status")
    .eq("client_id", source.id);

  const rows = ((existing ?? []) as Array<ContactRow & { status?: string | null }>).filter(
    (r) => (r.status ?? "active") === "active",
  );
  const match = findExistingPartnerContact(rows, {
    partnerFirstName: first,
    partnerLastName: last,
    partnerEmail: email,
  });

  if (match) {
    const label =
      [match.first_name, match.last_name].filter(Boolean).join(" ")
      || match.email
      || match.relationship
      || partnerLabel(source);
    return {
      participantType: "contact",
      participantId: match.id,
      label,
    };
  }

  const { data: created, error } = await client
    .from("client_contacts")
    .insert({
      venue_id: source.venueId,
      client_id: source.id,
      first_name: first || "Partner",
      last_name: last,
      email,
      relationship: "partner",
      status: "active",
    })
    .select("id, first_name, last_name, email")
    .single();

  if (error || !created?.id) {
    if (error) {
      console.error("[ensurePartnerContactOption] insert failed", error.message);
    }
    return null;
  }

  const label =
    [created.first_name, created.last_name].filter(Boolean).join(" ")
    || created.email
    || partnerLabel(source);

  return {
    participantType: "contact",
    participantId: created.id,
    label,
  };
}
