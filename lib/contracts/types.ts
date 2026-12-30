/**
 * Contracts domain types (Sprint 15 — Contracts Foundation).
 */

import type { ContractBrandingSnapshot } from "@/lib/contracts/branding";

export type { ContractBrandingSnapshot };

export type ContractStatus = "draft" | "sent" | "signed" | "cancelled" | "expired";

/** Where the binding agreement was executed. external = outside HTC e-sign. */
export type ContractExecutionOrigin = "htc" | "external";

export type ContractTemplate = {
  id: string;
  venueId: string;
  name: string;
  description: string | null;
  content: string; // plain text with {{merge_field}} tokens
  isDefault: boolean;
  // Archive, not hard-delete, is the default removal path — matching
  // Planning/Timeline/Floor Plan Templates (Template Platform — Release
  // Readiness parity pass).
  isArchived: boolean;
  sourceMasterKey: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Contract = {
  id: string;
  venueId: string;
  clientId: string | null;
  eventId: string | null;
  templateId: string | null;
  title: string;
  content: string; // draft: authored tokens intact; sent/signed: customer-facing resolved text
  status: ContractStatus;
  /** htc = Hello to Cheers e-sign; external = recorded as executed elsewhere. */
  executionOrigin: ContractExecutionOrigin;
  signToken: string;
  signerName: string | null;
  signedAt: string | null;
  sentAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Work Package D4 — set only on a newly-created amendment; mirrors invoices.amendsInvoiceId exactly. */
  amendsContractId: string | null;
  /**
   * Presentation-only branding frozen at draft→sent (release). Never
   * overwritten. Pre-existing contracts without a snapshot fall back to
   * live venue branding (no silent backfill).
   */
  brandingSnapshot: ContractBrandingSnapshot | null;
  // Embedded from join
  clientName: string | null;
  clientEmail: string | null;
  eventDate: string | null;
  /**
   * Optional signing summary for progressive human-facing labels
   * (list + badge). Detail views usually derive this from `signers`.
   */
  venueSigned?: boolean;
  requiredClientTotal?: number;
  requiredClientSigned?: number;
  anyClientSigned?: boolean;
  // Venue Brand Experience Phase 1 — only populated by getContractByToken
  // (the public sign page's own read); every other Contract-producing
  // function leaves this undefined, since they don't join venues.
  venue?: {
    name: string | null;
    primaryColor: string | null;
    secondaryColor: string | null;
    accentColor: string | null;
    neutralColor: string | null;
    logoUrl: string | null;
  } | null;
};

export type ContractActivity = {
  id: string;
  venueId: string;
  contractId: string;
  type: string;
  title: string;
  description: string | null;
  actorId: string | null;
  actorLabel: string | null;
  createdAt: string;
};

export type ContractWithDetails = Contract & {
  activities: ContractActivity[];
  signers: import("@/lib/contracts/signers").ContractSigner[];
  /** Per-signer initials evidence for {{client_initials:…}} anchors (render-time fill). */
  initialsEvidence?: import("@/lib/contracts/initials-anchors").ContractInitialsEvidence[];
};

export type TemplateInput = {
  name: string;
  description: string;
  content: string;
  isDefault: boolean;
};

export type NewContractInput = {
  templateId: string;
  clientId: string;
  eventId: string;
  title: string;
  content: string; // may be pre-filled from template merge
  /** Work Package D4 — set only by createAmendmentFromContract. */
  amendsContractId?: string;
  /**
   * Required signer candidate ids: client_contact uuid, or
   * relationship:primary / relationship:partner. Empty/undefined → default
   * one required signer (primary with email). Never auto-assumes couple = 2.
   */
  clientSignerContactIds?: string[];
  /** Booking Journey — link contract to frozen Selected Package (CommercialSelection). */
  selectionId?: string;
  /** YYYY-MM-DD. Signature reminders queue only when this is set. */
  expiresAt?: string | null;
};

export type ContractErrors = Record<string, string>;

export type ContractActionResult =
  | {
      ok: true;
      /** Set when venue countersign caused bookClient to stamp booked_at for the first time. */
      newlyBooked?: boolean;
      clientId?: string | null;
      eventId?: string | null;
      /** Present after a draft content save — next edit must send this concurrency token. */
      updatedAt?: string;
    }
  /** reason:"stale" — Work Package D4's concurrency check — a save was rejected because someone else saved first; the UI should prompt a reload, never silently overwrite. */
  | {
      ok: false;
      errors?: ContractErrors;
      message?: string;
      reason?: "stale" | "not_editable" | "not_found";
      /** Structured send warning — currently only starter-policy placeholders. */
      code?: "STARTER_POLICY_PLACEHOLDERS";
    };

export type CreateContractResult =
  | { ok: true; contractId: string }
  | { ok: false; errors?: ContractErrors; message?: string };

export type CreateTemplateResult =
  | { ok: true; templateId: string }
  | { ok: false; errors?: ContractErrors; message?: string };
