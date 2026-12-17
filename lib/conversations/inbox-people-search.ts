/**
 * Inbox people discovery — venue-scoped lead/client matches for partial search.
 * Pure helpers only; DB access lives in service.searchInboxPeople.
 */

export type InboxPersonKind = "lead" | "client";

export type InboxPersonResult = {
  kind: InboxPersonKind;
  id: string;
  relationshipId: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  /** Existing Couple (shared) thread id when one already exists. */
  conversationId: string | null;
};

export function inboxPeopleSearchMinLength(): number {
  return 2;
}

/** Normalize a typed query for people search; empty when too short. */
export function normalizeInboxPeopleQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function shouldRunInboxPeopleSearch(raw: string): boolean {
  return normalizeInboxPeopleQuery(raw).length >= inboxPeopleSearchMinLength();
}

/**
 * Prefer client over lead when both rows share a relationship (booked couples).
 * Stable order: clients first, then leads; within kind keep input order.
 */
export function mergeInboxPeopleResults(
  leads: InboxPersonResult[],
  clients: InboxPersonResult[],
): InboxPersonResult[] {
  const byRelationship = new Map<string, InboxPersonResult>();
  for (const lead of leads) {
    if (!lead.relationshipId) continue;
    byRelationship.set(lead.relationshipId, lead);
  }
  for (const client of clients) {
    if (!client.relationshipId) continue;
    byRelationship.set(client.relationshipId, client);
  }
  const merged = [...byRelationship.values()];
  merged.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "client" ? -1 : 1;
    return a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" });
  });
  return merged;
}

export function personDisplayName(parts: {
  firstName?: string | null;
  lastName?: string | null;
  partnerFirstName?: string | null;
  partnerLastName?: string | null;
  email?: string | null;
  fallback: string;
}): string {
  const primary = [parts.firstName, parts.lastName].filter(Boolean).join(" ").trim();
  const partner = [parts.partnerFirstName, parts.partnerLastName].filter(Boolean).join(" ").trim();
  if (primary && partner) return `${primary} & ${partner}`;
  if (primary) return primary;
  if (partner) return partner;
  if (parts.email?.trim()) return parts.email.trim();
  return parts.fallback;
}
