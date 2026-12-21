export type EntityType = "couples" | "leads" | "vendors" | "inventory" | "packages";

export type ImportFieldDef = {
  key: string;
  label: string;
  required: boolean;
};

export const COUPLE_FIELDS: ImportFieldDef[] = [
  { key: "firstName",        label: "Partner 1 First Name",    required: true  },
  { key: "lastName",         label: "Partner 1 Last Name",     required: true  },
  { key: "partnerFirstName", label: "Partner 2 First Name",    required: false },
  { key: "partnerLastName",  label: "Partner 2 Last Name",     required: false },
  { key: "email",            label: "Email",                   required: false },
  { key: "phone",            label: "Phone",                   required: false },
  { key: "partnerEmail",     label: "Partner 2 Email",         required: false },
  { key: "eventDate",        label: "Event Date (YYYY-MM-DD)", required: false },
  { key: "endDate",          label: "Event End Date (YYYY-MM-DD)", required: false },
  { key: "eventType",        label: "Event Type",              required: false },
  { key: "guestCount",       label: "Guest Count",             required: false },
  { key: "ceremonyTime",     label: "Start Time (HH:MM)",      required: false },
  { key: "receptionTime",    label: "End Time (HH:MM)",        required: false },
  { key: "setupTime",        label: "Setup Time (HH:MM)",      required: false },
  { key: "teardownTime",     label: "Teardown Time (HH:MM)",   required: false },
  { key: "spaceName",        label: "Event Space Name",        required: false },
  { key: "bookingStatus",    label: "Booking Status (booked or past)", required: false },
  { key: "originalBookedOn", label: "Original Booking Date (YYYY-MM-DD)", required: false },
  { key: "internalNotes",    label: "Internal notes",          required: false },
  { key: "sourceClientId",   label: "Source client ID",        required: false },
  { key: "sourceEventId",    label: "Source event ID",         required: false },
];

export const LEAD_FIELDS: ImportFieldDef[] = [
  { key: "firstName",        label: "First Name",              required: true  },
  { key: "lastName",         label: "Last Name",               required: true  },
  { key: "partnerFirstName", label: "Partner First Name",      required: false },
  { key: "partnerLastName",  label: "Partner Last Name",       required: false },
  { key: "partnerEmail",     label: "Partner Email",           required: false },
  { key: "email",            label: "Email",                   required: false },
  { key: "phone",            label: "Phone",                   required: false },
  { key: "eventDate",        label: "Preferred Date (YYYY-MM-DD)", required: false },
  { key: "dateFlexibility",  label: "Date Flexibility",        required: false },
  { key: "eventType",        label: "Event Type",              required: false },
  { key: "guestCount",       label: "Guest Count",             required: false },
  { key: "estimatedBudget",  label: "Budget",                  required: false },
  { key: "source",           label: "Source",                  required: false },
  { key: "salesStage",       label: "Lead Status",             required: false },
  { key: "followUpDate",     label: "Follow-up Date (YYYY-MM-DD)", required: false },
  { key: "nextActionText",   label: "Next Action",             required: false },
  { key: "inquiryDate",      label: "Inquiry Date (YYYY-MM-DD)", required: false },
  { key: "inquiryMessage",   label: "Inquiry Notes",           required: false },
  { key: "sourceRecordId",   label: "Source record ID",        required: false },
];

export const VENDOR_FIELDS: ImportFieldDef[] = [
  { key: "businessName", label: "Vendor name", required: true  },
  { key: "category",     label: "Category",      required: false },
  { key: "contactName",  label: "Contact name",  required: false },
  { key: "email",        label: "Email",         required: false },
  { key: "phone",        label: "Phone",         required: false },
  { key: "websiteUrl",   label: "Website URL",   required: false },
  { key: "pricingTier",  label: "Pricing tier",  required: false },
  { key: "notes",        label: "Notes",         required: false },
  { key: "sourceVendorId", label: "Source vendor ID", required: false },
];

export const INVENTORY_FIELDS: ImportFieldDef[] = [
  { key: "name",           label: "Item Name",              required: true  },
  { key: "category",       label: "Category",               required: false },
  { key: "quantity",       label: "Quantity Available",     required: false },
  { key: "width",          label: "Width (in)",             required: false },
  { key: "length",         label: "Length (in)",            required: false },
  { key: "height",         label: "Height (in)",            required: false },
  { key: "shape",          label: "Shape",                  required: false },
  { key: "color",          label: "Color",                  required: false },
  { key: "printableName",  label: "Printable Name",         required: false },
];

export const PACKAGE_FIELDS: ImportFieldDef[] = [
  { key: "name",           label: "Package Name", required: true  },
  { key: "description",    label: "Description",  required: false },
  { key: "basePrice",      label: "Base Price",   required: false },
  { key: "category",       label: "Category",     required: false },
  {
    key: "includedItems",
    label: "Included Items (desc|qty|unit; …)",
    required: false,
  },
];

export const ENTITY_FIELDS: Record<EntityType, ImportFieldDef[]> = {
  couples:   COUPLE_FIELDS,
  leads:     LEAD_FIELDS,
  vendors:   VENDOR_FIELDS,
  inventory: INVENTORY_FIELDS,
  packages:  PACKAGE_FIELDS,
};

export type FieldMapping = Record<string, string | null>;

export type ImportRowError = { row: number; message: string; kind: "skipped" | "error" };

export type ImportResult = {
  imported: number;
  errors: ImportRowError[];
  /** Batch this run created. Null when the import did not produce durable history. */
  batchId: string | null;
  /** Customer-facing note after a successful import, such as tour stages with no tour date. */
  notice?: string | null;
};

/** Migration Center (Hospitality Success Platform §2.1) — one row per import run, unlocking history + conservative rollback. */
export type ImportBatch = {
  id: string;
  venueId: string;
  entityType: EntityType;
  sourceLabel: string | null;
  importedByType: "venue" | "hq_staff";
  importedBy: string | null;
  /** Set when the batch was produced by Migration Center; null for spreadsheet/HQ ad-hoc runs. */
  migrationSessionId: string | null;
  rowCount: number;
  importedCount: number;
  skippedCount: number;
  errorCount: number;
  rolledBackAt: string | null;
  createdAt: string;
};
