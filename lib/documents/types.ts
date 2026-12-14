export type DocumentCategory =
  | "contract"
  | "insurance"
  | "inspiration"
  | "floor_plan"
  | "menu"
  | "permit"
  | "questionnaire"
  | "invoice_copy"
  | "other";

export type DocumentEntityType = "lead" | "client" | "event" | "vendor";

export type Document = {
  id: string;
  venueId: string;
  leadId: string | null;
  clientId: string | null;
  eventId: string | null;
  vendorId: string | null;
  name: string;
  fileName: string;
  fileSize: number | null;
  mimeType: string | null;
  storagePath: string;
  storageUrl: string;
  category: DocumentCategory;
  notes: string | null;
  tags: string[];
  expiresAt: string | null;   // ISO date "YYYY-MM-DD"
  // Private by default — the venue explicitly shares it. Only meaningful
  // for client/event-scoped documents; mirrors contracts.is_couple_visible
  // / invoices.is_couple_visible exactly (Client Collaboration Workspace,
  // 2026-07-22). Once true, get_couple_documents() surfaces it automatically.
  isCoupleVisible: boolean;
  // Venue Library only (entity FKs null). When true, portal release copies
  // this file onto the event as a couple-visible Documents row.
  includeInClientPacket: boolean;
  // Event-scoped only. When true, vendor RPCs (get_vendor_event_detail /
  // get_vendor_documents) surface the file. Same flag floor plans use.
  sharedWithVendors: boolean;
  // Who wrote the row — venue coordinators vs vendor portal self-upload.
  uploadedByType: "venue" | "vendor";
  uploadedById: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DocumentInput = {
  name: string;
  category: DocumentCategory;
  notes: string;
  tags: string;        // comma-separated, parsed on save
  expiresAt: string;   // ISO date or empty
};

export type DocumentErrors = Record<string, string>;

export type DocumentActionResult =
  | { ok: true }
  | { ok: false; errors?: DocumentErrors; message?: string };

export type CreateDocumentResult =
  | { ok: true; documentId: string }
  | { ok: false; errors?: DocumentErrors; message?: string };

// What the client uploads — used in the client component before hitting the server action
export type DocumentUploadPayload = {
  // Omitted entirely for a venue-level (unscoped) document — a reusable file
  // that isn't about one specific lead/client/event/vendor (e.g. a Planning
  // Template attachment). See insertVenueDocument.
  entityType?: DocumentEntityType;
  entityId?: string;
  name: string;
  category: DocumentCategory;
  notes: string;
  tags: string;
  expiresAt: string;
  // Set by the client after uploading to storage
  fileName: string;
  fileSize: number;
  mimeType: string;
  storagePath: string;
  storageUrl: string;
};
