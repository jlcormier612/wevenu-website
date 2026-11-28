/**
 * Staff-facing tour title/contact identity.
 *
 * When a tour is attached to a Lead, the authoritative customer identity is
 * the live Lead row (leadDisplayName). tour_appointments.contact_name is only
 * a denormalized snapshot for walk-ins / orphan rows and for consumers that
 * read the column after Lead edits sync it.
 */
import { leadDisplayName } from "@/lib/leads/constants";

export type TourLeadNameFields = {
  first_name?: string | null;
  last_name?: string | null;
  partner_first_name?: string | null;
  partner_last_name?: string | null;
};

/** Canonical contact label written onto tour_appointments.contact_name. */
export function tourContactNameFromLeadIdentity(input: {
  firstName: string;
  lastName: string;
  partnerFirstName?: string | null;
  partnerLastName?: string | null;
}): string {
  return leadDisplayName(
    input.firstName,
    input.lastName,
    input.partnerFirstName,
    input.partnerLastName,
  );
}

/**
 * Prefer live Lead identity when the appointment is attached to a usable Lead.
 * Fall back to the stored contact_name snapshot otherwise.
 */
export function resolveTourContactDisplayName(opts: {
  contactName: string | null | undefined;
  lead: TourLeadNameFields | null | undefined;
}): string | null {
  const lead = opts.lead;
  if (lead && (lead.first_name?.trim() || lead.last_name?.trim())) {
    return leadDisplayName(
      lead.first_name ?? "",
      lead.last_name ?? "",
      lead.partner_first_name,
      lead.partner_last_name,
    );
  }
  return opts.contactName ?? null;
}

/**
 * Tour confirmation / reminder recipient email.
 *
 * Prefer the tour snapshot when present (tour-specific contact). When the
 * snapshot is empty and the tour is attached to a Lead, use that Lead's email
 * — the same identity Contact Information shows. Never invent an address, never
 * use partner/venue/staff emails, and never fall back across unrelated records.
 */
export function resolveTourContactEmail(opts: {
  contactEmail: string | null | undefined;
  leadEmail: string | null | undefined;
}): string | null {
  const fromTour = opts.contactEmail?.trim() || "";
  if (fromTour) return fromTour;
  const fromLead = opts.leadEmail?.trim() || "";
  return fromLead || null;
}

/** Tour phone: snapshot first, then linked Lead. Same safety rules as email. */
export function resolveTourContactPhone(opts: {
  contactPhone: string | null | undefined;
  leadPhone: string | null | undefined;
}): string | null {
  const fromTour = opts.contactPhone?.trim() || "";
  if (fromTour) return fromTour;
  const fromLead = opts.leadPhone?.trim() || "";
  return fromLead || null;
}
