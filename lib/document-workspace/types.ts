/**
 * Canonical Document Workspace — data shapes.
 *
 * WorkspaceDocument normalizes existing, untouched producers
 * (documents / contracts / invoices / floor_plans / event_questionnaires /
 * event_orders, via get_venue_documents()) into one shape every canonical
 * component renders. Producer tables remain authoritative — this is a
 * read-model / experience layer only.
 */

/** Producer legs get_venue_documents() unions. Matches document_workspace_pins/interactions.doc_type. */
export type WorkspaceDocType = "document" | "contract" | "invoice" | "floor_plan" | "questionnaire" | "event_order" | "client_choices";

/** The brief's fixed, 12-value category list (Step 2, Section 3). No additional categories. */
export type WorkspaceCategory =
  | "Contracts"
  | "Invoices"
  | "Questionnaires"
  | "Planning"
  | "Floor Plans"
  | "Wedding Website"
  | "Photos"
  | "Vendor Documents"
  | "Financial"
  | "Communication"
  | "Exports"
  | "Other";

export const WORKSPACE_CATEGORIES: WorkspaceCategory[] = [
  "Contracts", "Invoices", "Questionnaires", "Planning", "Floor Plans",
  "Wedding Website", "Photos", "Vendor Documents", "Financial",
  "Communication", "Exports", "Other",
];

/** Normalized 3-tier status for the card/badge — each producer's own status maps down to this. Not a redesign of any producer's real status (still carried as rawStatus for the Preview panel). */
export type WorkspaceStatus = "action_needed" | "in_progress" | "complete" | "none";

/** Human-facing experience concepts — not a universal database enum. */
export type ExperienceStatus =
  | "draft"
  | "in_progress"
  | "with_someone"
  | "payment_processing"
  | "review"
  | "changes_requested"
  | "complete"
  | "final"
  | "voided"
  | "none";

export type NextActor = "venue" | "couple" | "vendor" | null;

export type WorkspaceOwnerType = "lead" | "client" | "event" | "vendor" | "venue";

export type WorkspaceDocument = {
  docType: WorkspaceDocType;
  id: string;
  name: string;
  category: WorkspaceCategory;
  /** The producer's own raw status string (e.g. "sent", "paid", "submitted") — shown in the Preview panel, not redesigned. */
  rawStatus: string | null;
  status: WorkspaceStatus;
  currentVersion: number;
  ownerType: WorkspaceOwnerType;
  leadId: string | null;
  clientId: string | null;
  eventId: string | null;
  vendorId: string | null;
  relationshipName: string | null;
  eventName: string | null;
  fileUrl: string | null;
  fileSize: number | null;
  mimeType: string | null;
  isCoupleVisible: boolean;
  isVendorVisible: boolean;
  uploadedByType: "venue" | "vendor";
  /**
   * Human origin label. Couple-shared insurance mirrors keep uploadedByType=venue
   * (DB CHECK) but originated as a client upload (client-media / tag).
   */
  originLabel?: "Venue" | "Vendor" | "Client";
  /** Type-specific extras the Preview panel's Representation section reads — never rendered generically. */
  amount?: number | null;
  balanceDue?: number | null;
  /** Secondary system identity for invoices (display name is primary in `name`). */
  invoiceNumber?: string | null;
  signToken?: string | null;
  signedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Contract BO lineage (amends_contract_id) — presentation only. */
  amendsContractId?: string | null;
  /** Real version family for contracts; empty/undefined for other producers. */
  versionFamily?: WorkspaceVersion[];
  /**
   * Generic uploaded file categorized as "contract" — not the Contracts BO
   * or finalized PDF. Surfaced so UI does not treat it as a second signed truth.
   */
  isCompanionUpload?: boolean;
  /** Human-facing experience status (not a producer DB enum). */
  experienceStatus?: ExperienceStatus;
  nextActor?: NextActor;
  nextActionLabel?: string | null;
  /** Deep link into the producer workspace. */
  producerHref?: string | null;
  /** Signed/final PDF (or shared Event Order PDF) exists for this producer row. */
  hasFinalArtifact?: boolean;
  artifactAuthority?: "producer_final" | "uploaded_file" | "working_record";
  /** Generic-upload prior files (replace history). Empty for other producers. */
  fileVersions?: WorkspaceVersion[];
};

export type WorkspaceScope = {
  leadId?: string;
  clientId?: string;
  eventId?: string;
  vendorId?: string;
};

export type WorkspaceFilters = {
  category?: WorkspaceCategory;
  status?: WorkspaceStatus;
  shared?: boolean;
  signed?: boolean;
};

export type WorkspaceSort = "recent" | "name" | "relationship" | "category" | "created" | "modified" | "status";

/** Version History — real producer lineage when available; otherwise a single honest current entry. */
export type WorkspaceVersion = {
  versionNumber: number;
  createdBy: string;
  createdAt: string;
  reason: string;
  current: boolean;
  locked: boolean;
  representation: string;
  href?: string | null;
};

/** Document Activity — Step 2, Section 5. */
export type WorkspaceActivityAction =
  | "generated" | "uploaded" | "edited" | "shared" | "viewed" | "signed" | "downloaded" | "archived";

export type WorkspaceActivityEntry = {
  id: string;
  action: WorkspaceActivityAction;
  occurredAt: string;
  actor?: string | null;
};

/** Step 11 — surfaced from existing authorization only, not redesigned. "Comment" is the brief's own future placeholder. */
export type WorkspacePermissions = {
  read: boolean;
  edit: boolean;
  comment: false;
  share: boolean;
  download: boolean;
  /** Generic uploads only — contracts/invoices/etc. are removed from their own producers. */
  delete: boolean;
  archive: boolean;
  lock: boolean;
};
