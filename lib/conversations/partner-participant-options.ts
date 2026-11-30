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

function partnerLabel(p: PartnerSource): string {
  const name = [p.partnerFirstName, p.partnerLastName].filter(Boolean).join(" ");
  return name || p.partnerEmail?.trim() || "Partner";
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
    .select("id, first_name, last_name, email, relationship")
    .eq("client_id", source.id);

  const rows = (existing ?? []) as Array<{
    id: string;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    relationship: string | null;
  }>;

  const emailLc = email?.toLowerCase() ?? null;
  const match = rows.find((r) => {
    if (emailLc && r.email?.trim().toLowerCase() === emailLc) return true;
    const rel = (r.relationship ?? "").toLowerCase();
    if (rel.includes("partner") || rel.includes("fiancé") || rel.includes("fiance") || rel.includes("spouse")) {
      if (!emailLc) return true;
      if (!r.email) return true;
    }
    return false;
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
    // Surface silent insert failures in server logs; UI still shows primary client only.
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
