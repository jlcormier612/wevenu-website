/**
 * Inbox participant eligibility for client_contacts.
 *
 * Selectable: active, invited.
 * Excluded: inactive, removed.
 *
 * Does not reactivate or rewrite contact status.
 */

export const SELECTABLE_PARTICIPANT_CONTACT_STATUSES = ["active", "invited"] as const;

export type SelectableParticipantContactStatus =
  (typeof SELECTABLE_PARTICIPANT_CONTACT_STATUSES)[number];

export function isSelectableParticipantContactStatus(
  status: string | null | undefined,
): boolean {
  const normalized = (status ?? "active").trim().toLowerCase();
  return (
    normalized === "active"
    || normalized === "invited"
  );
}

export function filterSelectableParticipantContacts<T extends { status?: string | null }>(
  rows: T[],
): T[] {
  return rows.filter((row) => isSelectableParticipantContactStatus(row.status));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

/**
 * Server-side POST eligibility for contact participants.
 * Mirrors GET picker rules: active + invited only; same venue + relationship.
 */
export async function assertSelectableContactParticipant(
  client: AnyDb,
  args: {
    venueId: string;
    relationshipId: string;
    contactId: string;
  },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data: contact } = await client
    .from("client_contacts")
    .select("id, status, venue_id, client_id")
    .eq("id", args.contactId)
    .maybeSingle();

  if (!contact || contact.venue_id !== args.venueId) {
    return { ok: false, message: "Participant not found." };
  }
  if (!isSelectableParticipantContactStatus(contact.status)) {
    return { ok: false, message: "That contact is not available for messaging." };
  }

  const { data: clientRow } = await client
    .from("clients")
    .select("id, relationship_id, venue_id")
    .eq("id", contact.client_id)
    .maybeSingle();

  if (
    !clientRow
    || clientRow.venue_id !== args.venueId
    || clientRow.relationship_id !== args.relationshipId
  ) {
    return { ok: false, message: "Participant not found." };
  }

  return { ok: true };
}
